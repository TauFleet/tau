import {
  type Agent,
  type Envelope,
  expand,
  expansion,
  type Json,
  parseTemplate,
  placeholderProblem,
  scopeOf,
  scopeOfCall,
  type Template,
} from '../../api/index.js';
import {SELF} from './model.js';
import {isObject} from '../../api/util.js';

/**
 * The placeholders of a TAF (docs/taf/placeholders.md): its prompt's and its
 * init's, which name the TAF's own directory, `${self}`, beside what tau's
 * placeholders name; and the args', as tau has them.
 */

/** What a placeholder of the prompt or of init names, by its first name. */
type Scope = ReadonlyMap<string, 'self' | 'file' | 'arg'>;

/**
 * The prompt's scope: `self`, the files the TAF declares, and the args its
 * schema declares in its properties.
 */
function promptScope(agent: Agent): Scope {
  return new Map([
    [SELF, 'self'],
    ...scopeOf(
      agent.files,
      new Set(
        Object.keys(
          isObject(agent.args?.properties) ? agent.args.properties : {},
        ),
      ),
      {},
      [],
      [],
    ),
  ]);
}

/** Init's scope: `self`, and the files the TAF declares. */
function initScope(agent: Agent): Scope {
  return new Map([
    [SELF, 'self'],
    ...scopeOf(agent.files, new Set(), {}, [], []),
  ]);
}

/** Why `${inside}` cannot be a placeholder in `scope`, if it cannot. */
function problemIn(
  inside: string,
  scope: Scope,
  unknown: string,
): string | undefined {
  const [first, ...rest] = inside.split('.');
  if (first === SELF && rest.length > 0 && !rest.includes('')) {
    return "names what lies in the TAF's own directory, which is a path";
  }
  return placeholderProblem(inside, scope, unknown);
}

/**
 * `prompt` as a template, its placeholders checked against what `agent`, the
 * TAF's description, declares. Throws, naming the line, for one that names
 * what it cannot.
 */
export function promptTemplate(prompt: string, agent: Agent): Template {
  const scope = promptScope(agent);
  return parseTemplate(
    prompt,
    inside =>
      problemIn(
        inside,
        scope,
        `neither \${${SELF}}, a file, nor an arg the schema declares in its properties`,
      ),
    line => `line ${line}`,
  );
}

/**
 * `init` as a template, its placeholders checked against the files `agent`,
 * the TAF's description, declares. Throws for one that names what it cannot.
 */
export function initTemplate(init: string, agent: Agent): Template {
  const scope = initScope(agent);
  return parseTemplate(
    init,
    inside =>
      problemIn(
        inside,
        scope,
        `neither \${${SELF}} nor a file: init reads the args from the run context`,
      ),
    () => '`init`',
  );
}

/** What the agent is given, once each file has its place. */
export interface Expanded {
  /** PROMPT.md, its placeholders expanded. */
  readonly prompt: string;
  /**
   * The args, their placeholders expanded: what the agent's programs are given.
   */
  readonly args: {readonly [name: string]: Json};
  /**
   * The TAF's init, its placeholders expanded, each one word for `sh`;
   * undefined without one.
   */
  readonly init: string | undefined;
}

/**
 * The prompt, the args and init of `call` of `agent`, a TAF's description,
 * their placeholders expanded with `places`, where the agent sees each file,
 * and `self`, where it sees the TAF's own directory. Throws TypeError for a
 * file with no place, or args whose placeholders do not expand, which checking
 * the call refuses.
 */
export function expandCall(
  agent: Agent,
  templates: {readonly prompt: Template; readonly init: Template | undefined},
  call: Envelope,
  places: {readonly [name: string]: string},
  self: string,
): Expanded {
  for (const name of Object.keys(call.files)) {
    if (typeof places[name] !== 'string') {
      throw new TypeError(`${name}: has no place`);
    }
  }
  // `self` is no file of a TAF's call, and its args do not name it: the
  // prompt and init do.
  const placeOf = (name: string): string =>
    name === SELF ? self : (places[name] as string);
  const run = expansion(call.args, scopeOfCall(agent, call), placeOf);
  if (run.problems.length > 0) {
    throw new TypeError(
      `the args do not expand:\n  ${run.problems.join('\n  ')}`,
    );
  }
  return {
    prompt: run.text(templates.prompt),
    args: run.args,
    init:
      templates.init === undefined
        ? undefined
        : expand(templates.init, ([first = '']) => shellWord(placeOf(first))),
  };
}

/**
 * A path as one word for `sh`: as it is when nothing in it is special, else in
 * single quotes.
 */
export function shellWord(text: string): string {
  return /^[A-Za-z0-9_@%+=:,./-]+$/u.test(text)
    ? text
    : `'${text.replaceAll("'", "'\\''")}'`;
}
