import {type FileDeclaration, type Json, NAME} from './model.js';
import {isObject, messageOf} from './util.js';

/**
 * Placeholders (docs/spec/placeholders.md): `${...}` in the args, the scope
 * they name in, and what each becomes; and the same rules for any other text
 * that names a call's files and args, such as a prompt.
 */

/** What a placeholder's first name names: a file, or an arg. */
export type Named = 'file' | 'arg';

/** The names a call's placeholders start with, and what each names. */
export type Scope = ReadonlyMap<string, Named>;

/**
 * A string of the args, or other text, as text around placeholders: `text`
 * has one more entry than `names`, each a path of names.
 */
export interface Template {
  readonly text: readonly string[];
  readonly names: ReadonlyArray<readonly string[]>;
}

/**
 * `$`s before a `{`: one opens a placeholder; more are text, with one `$` less.
 */
const OPENING = /(\$+)\{/gu;
/**
 * What follows a placeholder's `${`: its names, and the `}` that closes it on
 * its line.
 */
const INSIDE = /([^}\n]*)(\}?)/uy;
/**
 * What a placeholder in the args names when the scope does not have its name.
 */
const ARG_UNKNOWN = 'neither a file nor an arg';

/**
 * The scope of a call: the files the agent declares, the args, those the
 * schema declares and those `args` gives, and the other files the call gives,
 * `given`, its extra files, one name naming one thing. A given arg that a
 * declared file names, and an extra file named as no file can be, or as an arg
 * is, are problems, and out of the scope.
 */
export function scopeOf(
  files: {readonly [name: string]: FileDeclaration},
  declaredArgs: ReadonlySet<string>,
  args: object,
  given: readonly string[],
  problems: string[],
): Scope {
  const scope = new Map<string, Named>();
  for (const name of Object.keys(files)) {
    scope.set(name, 'file');
  }
  for (const name of [...declaredArgs, ...Object.keys(args)]) {
    if (scope.get(name) === 'file') {
      problems.push(`args.${name}: is a file's name, which no arg has`);
    } else {
      scope.set(name, 'arg');
    }
  }
  for (const name of given.filter(name => !Object.hasOwn(files, name))) {
    if (!NAME.test(name)) {
      problems.push(
        `${name}: is not a file's name, which matches ${NAME.source}`,
      );
    } else if (scope.get(name) === 'arg') {
      problems.push(`${name}: is an arg's name, which no file has`);
    } else {
      scope.set(name, 'file');
    }
  }
  return scope;
}

/** Where a value lies in the args: a property's name, or an item's index. */
type Step = string | number;

/**
 * A call's placeholders expanded, each naming what `scope` says: a file
 * becomes `placeOf` it, and an arg, or `${name.field}` what lies in one, the
 * expansion of its value, a string as it is and anything else as JSON, and
 * nothing for what the args lack. `args` are the args expanded, each string,
 * and `text` expands another template, such as a prompt, whose names not in
 * `scope` become `placeOf` them too; each placeholder in the args that names
 * what `scope` does not, and each value that names itself, through as many
 * others as it does, is one of `problems`, and expands to nothing.
 */
export function expansion(
  args: {readonly [name: string]: Json},
  scope: Scope,
  placeOf: (name: string) => string,
): {
  args: {readonly [name: string]: Json};
  text: (template: Template) => string;
  problems: string[];
} {
  const expander = new Expander(args, scope, placeOf);
  return {
    args: expander.expandArgs(),
    text: template => expander.expandTemplate(template),
    problems: expander.problems,
  };
}

/** An {@link expansion} as it goes, each string of the args expanded once. */
class Expander {
  readonly problems: string[] = [];
  /** Each string of the args expanded, by where it lies. */
  private readonly done = new Map<string, string>();
  /** Those being expanded, each for a placeholder of the one before it. */
  private readonly expanding: Array<{key: string; where: string}> = [];

  constructor(
    private readonly args: {readonly [name: string]: Json},
    private readonly scope: Scope,
    private readonly placeOf: (name: string) => string,
  ) {}

  expandArgs(): {readonly [name: string]: Json} {
    return this.valueAt([], this.args) as {readonly [name: string]: Json};
  }

  expandTemplate(template: Template): string {
    return expand(template, names => this.named(names));
  }

  /** What a placeholder of `names` becomes. */
  private named(names: readonly string[]): string {
    const [first = ''] = names;
    if (this.scope.get(first) !== 'arg') return this.placeOf(first);
    const found = lookup(this.args, names);
    return found === undefined ? '' : textOf(this.valueAt(names, found));
  }

  /** `value`, which lies at `at` in the args, expanded. */
  private valueAt(at: readonly Step[], value: Json): Json {
    if (typeof value === 'string') return this.stringAt(at, value);
    if (Array.isArray(value)) {
      return value.map((item, index) => this.valueAt([...at, index], item));
    }
    if (!isObject(value)) return value;
    const fields = Object.entries(value).map(([key, field]) => [
      key,
      this.valueAt([...at, key], field as Json),
    ]);
    return Object.fromEntries(fields) as Json;
  }

  /** The string `text`, which lies at `at` in the args, expanded. */
  private stringAt(at: readonly Step[], text: string): string {
    const key = JSON.stringify(at);
    const known = this.done.get(key);
    if (known !== undefined) return known;
    const where = ['args', ...at].join('.');
    const cycle = this.expanding.findIndex(entry => entry.key === key);
    if (cycle !== -1) {
      const others = this.expanding.slice(cycle + 1).map(entry => entry.where);
      const through =
        others.length === 0 ? '' : `, through ${others.join(', ')}`;
      this.problems.push(`${where}: names itself${through}`);
      return '';
    }
    this.expanding.push({key, where});
    let expanded = '';
    try {
      const template = parseTemplate(
        text,
        inside => placeholderProblem(inside, this.scope, ARG_UNKNOWN),
        () => where,
      );
      expanded = this.expandTemplate(template);
    } catch (error) {
      this.problems.push(messageOf(error));
    }
    this.expanding.pop();
    this.done.set(key, expanded);
    return expanded;
  }
}

/**
 * What `names` finds in the args: through as many objects as it lies in;
 * undefined for what they lack.
 */
function lookup(
  args: {readonly [name: string]: Json},
  names: readonly string[],
): Json | undefined {
  let value: Json | undefined = args;
  for (const name of names) {
    value =
      isObject(value) && Object.hasOwn(value, name)
        ? (value[name] as Json)
        : undefined;
  }
  return value;
}

/**
 * A value as a placeholder becomes it: a string as it is, anything else as
 * JSON.
 */
function textOf(value: Json): string {
  return typeof value === 'string' ? value : JSON.stringify(value);
}

/**
 * `source` as a template, each placeholder checked by `problemOf`, and named in
 * what it throws as `where` says from its line.
 */
export function parseTemplate(
  source: string,
  problemOf: (inside: string) => string | undefined,
  where: (line: number) => string,
): Template {
  const text: string[] = [];
  const names: string[][] = [];
  let chunk = '';
  let last = 0;
  const opening = new RegExp(OPENING);
  for (
    let match = opening.exec(source);
    match !== null;
    match = opening.exec(source)
  ) {
    const dollars = match[1] as string;
    chunk += source.slice(last, match.index);
    last = opening.lastIndex;
    if (dollars.length > 1) {
      chunk += `${dollars.slice(1)}{`;
      continue;
    }
    INSIDE.lastIndex = last;
    const [rest, inside = '', closed] = INSIDE.exec(source) as RegExpExecArray;
    const placeholder = `\${${rest}`;
    const at = where(source.slice(0, match.index).split('\n').length);
    if (closed === '') {
      throw new TypeError(
        `${at}: ${placeholder} is not closed; write $\${ for a literal \${`,
      );
    }
    const problem = problemOf(inside);
    if (problem !== undefined) {
      throw new TypeError(`${at}: ${placeholder} ${problem}`);
    }
    last += rest.length;
    opening.lastIndex = last;
    text.push(chunk);
    names.push(inside.split('.'));
    chunk = '';
  }
  text.push(chunk + source.slice(last));
  return {text, names};
}

/**
 * Why `${inside}` cannot be a placeholder in `scope`, if it cannot: its first
 * name is not in it, which `unknown` says, or it names what lies in anything
 * but an arg: a file, or another name a text that is not the args has in its
 * scope, each a path.
 */
export function placeholderProblem(
  inside: string,
  scope: ReadonlyMap<string, string>,
  unknown: string,
): string | undefined {
  const [first = '', ...rest] = inside.split('.');
  if ([first, ...rest].some(name => name === '')) {
    return 'names nothing between its dots; write $${ for a literal ${';
  }
  const named = scope.get(first);
  if (named === undefined) {
    return `names ${unknown}; write $\${ for a literal \${`;
  }
  if (named !== 'arg' && rest.length > 0) {
    const holder = named === 'file' ? `the file ${first}` : first;
    return `names what lies in ${holder}, which is a path`;
  }
  return undefined;
}

/**
 * `template` with each placeholder replaced by what `valueOf` gives for its
 * names.
 */
export function expand(
  template: Template,
  valueOf: (names: readonly string[]) => string,
): string {
  return template.names.reduce(
    (text, names, index) => text + valueOf(names) + template.text[index + 1],
    template.text[0] as string,
  );
}
