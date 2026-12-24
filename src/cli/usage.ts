import type {Agent, FileDeclaration, Json, Kind} from '../api/index.js';

/**
 * How to run an agent, as `tau usage` prints it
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

/** How to run `agent`, which the command line names `target`. */
export function usageOf(agent: Agent, target: string): string {
  const files = Object.entries(agent.files).map(([name, file]) =>
    filePair(name, file),
  );
  const args = argPairs(agent.args);
  const line = [...files, ...args]
    .map(({pair, required}) => (required ? pair : `[${pair}]`))
    .join(' ');
  const lines: string[] = [];
  if (agent.description !== undefined) lines.push(agent.description, '');
  const command = `usage: tau run ${target}`;
  lines.push(line === '' ? command : `${command} ${line}`);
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
      `\`tau describe ${target}\` gives the whole schema of its args.`,
    );
  }
  return `${lines.join('\n')}\n`;
}

/** A declared file's pair, and what it is. */
function filePair(name: string, file: FileDeclaration): Shown {
  const {mode, kind, description} = file;
  // An `in` that may be a directory may be given several paths.
  const isSeveral = mode === 'in' && kind !== 'file';
  const several = isSeveral ? ', or several paths, each its own pair' : '';
  return {
    pair: `${name}=<path>`,
    about: `${mode}, ${kindShown(kind)}${several}: ${description}`,
    required: true,
  };
}

function kindShown(kind: Kind | undefined): string {
  if (kind === undefined) return 'a file or a directory';
  return kind === 'file' ? 'a file' : 'a directory';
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
