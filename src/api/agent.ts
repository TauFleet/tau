import {Ajv2020, type ValidateFunction} from 'ajv/dist/2020.js';
import {
  AGENT_NAME,
  type Agent,
  type FileDeclaration,
  type Json,
  KINDS,
  type Kind,
  MODES,
  type Mode,
  NAME,
} from './model.js';
import {isObject, messageOf, refuseKeys} from './util.js';

/**
 * An agent's description (docs/spec/agents.md): read and checked, as a backend
 * gives it, and what a call of it is checked against.
 */

/** What an agent declares that a call is checked against. */
export interface Declared {
  readonly agent: Agent;
  /** The args the schema declares in its properties. */
  readonly declaredArgs: ReadonlySet<string>;
  /** What checks args against the schema; undefined when it takes none. */
  readonly validate: ValidateFunction | undefined;
}

/** What each agent declares, once read, so its schema compiles once. */
const known = new WeakMap<Agent, Declared>();

/**
 * `json` as an agent's description: `name`, what an agent may be named;
 * `description`, a string, if any; `files`, each by a name a file may have,
 * with its `mode`, its `kind`, if any, and its `description`, not blank; and
 * `args`, a JSON Schema the spec takes, if any; and no other key. Throws
 * TypeError for the first problem.
 */
export function readAgent(json: unknown): Agent {
  const label =
    isObject(json) && typeof json.name === 'string'
      ? `the agent ${json.name}`
      : 'an agent';
  try {
    return checkAgent(json);
  } catch (error) {
    throw new TypeError(
      `the description of ${label} breaks the spec: ${messageOf(error)}`,
    );
  }
}

/**
 * `json` as an agent's description, read and checked as {@link readAgent}
 * reads it, its first problem thrown bare, for a caller that names the
 * description its own way, such as by the file it is read from.
 */
export function checkAgent(json: unknown): Agent {
  return declare(json).agent;
}

/**
 * What `agent` declares, which a call is checked against, its description
 * checked as {@link readAgent} checks it.
 */
export function declaredOf(agent: Agent): Declared {
  const declared = known.get(agent);
  if (declared !== undefined) return declared;
  readAgent(agent);
  return known.get(agent) as Declared;
}

function declare(json: unknown): Declared {
  if (!isObject(json)) throw new TypeError('it must be an object');
  const {name, description, files = {}, args, ...rest} = json;
  refuseKeys(rest, 'it');
  if (name === undefined) throw new TypeError('it needs a `name`');
  if (typeof name !== 'string' || !AGENT_NAME.test(name)) {
    throw new TypeError(
      `\`name\` ${JSON.stringify(name)} is not an agent's name, which matches ${AGENT_NAME.source}`,
    );
  }
  if (description !== undefined && typeof description !== 'string') {
    throw new TypeError('`description` must be a string');
  }
  if (!isObject(files)) {
    throw new TypeError(
      "`files` must be an object, from each file's name to what it is",
    );
  }
  const declared: {[name: string]: FileDeclaration} = {};
  for (const [file, value] of Object.entries(files)) {
    checkName(file, '`files`', 'a file');
    declared[file] = readDeclaration(value, `\`files\`: ${file}`);
  }
  const validate = args === undefined ? undefined : readSchema(args, declared);
  const agent: Agent = {
    name,
    ...(description === undefined ? {} : {description}),
    files: declared,
    ...(args === undefined
      ? {}
      : {args: args as {readonly [keyword: string]: Json}}),
  };
  const result: Declared = {
    agent,
    declaredArgs: new Set(
      Object.keys(
        isObject(agent.args?.properties) ? agent.args.properties : {},
      ),
    ),
    validate,
  };
  known.set(agent, result);
  if (isObject(json)) known.set(json as unknown as Agent, result);
  return result;
}

/** Refuses a name that a file, or an arg the schema declares, cannot have. */
function checkName(name: string, where: string, what: string): void {
  if (!NAME.test(name)) {
    throw new TypeError(
      `${where}: ${JSON.stringify(name)} is not ${what}'s name, which matches ${NAME.source}`,
    );
  }
}

/** A file as the description declares it at `at`. */
function readDeclaration(value: unknown, at: string): FileDeclaration {
  if (!isObject(value)) {
    throw new TypeError(
      `${at} must be an object, with its \`mode\` and \`description\``,
    );
  }
  const {mode, kind, description, ...rest} = value;
  refuseKeys(rest, at);
  if (mode === undefined) {
    throw new TypeError(`${at}: needs a \`mode\`, one of ${MODES.join(', ')}`);
  }
  if (
    typeof mode !== 'string' ||
    !(MODES as readonly string[]).includes(mode)
  ) {
    throw new TypeError(
      `${at}: \`mode\` ${JSON.stringify(mode)} is not one of ${MODES.join(', ')}`,
    );
  }
  if (
    kind !== undefined &&
    (typeof kind !== 'string' || !(KINDS as readonly string[]).includes(kind))
  ) {
    throw new TypeError(
      `${at}: \`kind\` ${JSON.stringify(kind)} is not one of ${KINDS.join(', ')}`,
    );
  }
  if (typeof description !== 'string' || description.trim() === '') {
    throw new TypeError(`${at}: needs a \`description\`, saying what it is`);
  }
  return {
    mode: mode as Mode,
    ...(kind === undefined ? {} : {kind: kind as Kind}),
    description,
  };
}

/**
 * `args` as the description declares it: a JSON Schema, draft 2020-12, of an
 * object, that JSON Schema's meta-schema takes, with no keyword the draft does
 * not define, and every `$ref` resolved in it; its top-level properties named
 * as files are, and none a file's. Gives what checks args against it.
 */
function readSchema(
  args: unknown,
  files: {readonly [name: string]: FileDeclaration},
): ValidateFunction {
  if (!isObject(args) || args.type !== 'object') {
    throw new TypeError(
      '`args` must be a JSON Schema of an object, whose `type` is "object"',
    );
  }
  if (args.properties !== undefined && isObject(args.properties)) {
    for (const name of Object.keys(args.properties)) {
      checkName(name, '`args`', 'an arg');
      if (Object.hasOwn(files, name)) {
        throw new TypeError(
          `\`args\`: ${name} is a file's name, which no arg has`,
        );
      }
    }
  }
  // Formats say what a string is, and are not checked, as draft 2020-12 has it
  // by default.
  const ajv = new Ajv2020({
    allErrors: true,
    strictSchema: true,
    strictTypes: false,
    strictTuples: false,
    strictRequired: false,
    validateFormats: false,
  });
  try {
    return ajv.compile(args);
  } catch (error) {
    throw new TypeError(
      `\`args\` is not a JSON Schema the spec takes: ${messageOf(error)}`,
    );
  }
}
