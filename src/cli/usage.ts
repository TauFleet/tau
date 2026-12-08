import type {FileDeclaration, Json} from '../core/model.js';
import type {TauDescription} from '../core/tau.js';

/**
 * How to run a tau, as `tau usage` prints it
 * (docs/spec/client.md#what-it-prints): its description, then the command
 * line that runs it, a pair for each of its files and its top-level args, then
 * what each is, and where the rest of its schema is.
 */

/** A pair as the usage shows it, what it is, and whether a call needs it. */
interface Shown {
  readonly pair: string;
  readonly about: string;
  readonly required: boolean;
}

/** How to run `tau`, which the command line names `dir`. */
export function usageOf(tau: TauDescription, dir: string): string {
  const files = Object.entries(tau.files).map(([name, file]) =>
    filePair(name, file),
  );
  const args = argPairs(tau.args);
  const line = [...files, ...args]
    .map(({pair, required}) => (required ? pair : `[${pair}]`))
    .join(' ');
  const lines = [
    ...(tau.description === undefined ? [] : [tau.description, '']),
    `usage: tau run ${dir}${line === '' ? '' : ` ${line}`}`,
  ];
  for (const [heading, shown] of [
    ['Files', files],
    ['Args', args],
  ] as const) {
    if (shown.length === 0) continue;
    const width = Math.max(...shown.map(({pair}) => pair.length));
    lines.push('', `${heading}:`);
    for (const {pair, about} of shown) {
      lines.push(`  ${pair.padEnd(width)}  ${about}`);
    }
  }
  if (args.length > 0) {
    lines.push(
      '',
      `\`tau describe ${dir}\` gives the whole schema of its args.`,
    );
  }
  return `${lines.join('\n')}\n`;
}

/** A declared file's pair, and what it is. */
function filePair(name: string, file: FileDeclaration): Shown {
  const what =
    file.kind === 'file'
      ? 'a file'
      : file.kind === 'dir'
        ? 'a directory'
        : 'a file or a directory';
  // An `in` that may be a directory may be given several paths.
  const several = file.mode === 'in' && file.kind !== 'file';
  return {
    pair: `${name}=<path>`,
    about: `${file.mode}, ${what}${several ? ', or several paths, each its own pair' : ''}: ${file.description}`,
    required: true,
  };
}

/**
 * The pair of each arg the schema's top-level properties declare: a string's
 * `name=<string>`, anything else's `name:=<json>`.
 */
function argPairs(
  schema: {readonly [keyword: string]: Json} | undefined,
): Shown[] {
  const properties = objectOf(schema?.properties);
  const required = new Set(
    Array.isArray(schema?.required)
      ? schema.required.filter(name => typeof name === 'string')
      : [],
  );
  return Object.entries(properties).map(([name, property]) => {
    const {type, description} = objectOf(property);
    const types = Array.isArray(type) ? type.join(' or ') : type;
    return {
      pair: type === 'string' ? `${name}=<string>` : `${name}:=<json>`,
      about: [
        typeof types === 'string' ? types : 'any JSON',
        ...(required.has(name) ? ['required'] : []),
      ]
        .join(', ')
        .concat(typeof description === 'string' ? `: ${description}` : ''),
      required: required.has(name),
    };
  });
}

/** `value`, if it is a JSON object; else an empty one. */
function objectOf(value: Json | undefined): {readonly [key: string]: Json} {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as {readonly [key: string]: Json})
    : {};
}
