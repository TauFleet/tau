import {readFileSync} from 'node:fs';
import {
  type Agent,
  checkAgent,
  type FileDeclaration,
  type Json,
} from '../../api/index.js';
import {SELF} from './model.js';
import {isObject, messageOf, refuseKeys} from '../../api/util.js';

/** `taf.json`, read and checked (docs/taf/metadata.md). */
export interface Metadata {
  readonly description: string | undefined;
  readonly files: {readonly [name: string]: FileDeclaration};
  readonly args: {readonly [keyword: string]: Json} | undefined;
  readonly init: string | undefined;
  /**
   * The patterns of what of the TAF's directory does not go with it; none
   * without them.
   */
  readonly exclude: readonly string[];
  /**
   * What the TAF asks of particular backends, by each one's name, each
   * backend's own to read; none without it.
   */
  readonly backends: {
    readonly [backend: string]: {readonly [key: string]: Json};
  };
}

/**
 * The taf.json at `file`. Throws, naming the file and the reason, when it
 * breaks the spec: `description`, `files` and `args` as tau's description has
 * them, none of them named `self`.
 */
export function readMetadata(file: string): Metadata {
  try {
    return metadataOf(readJson(file));
  } catch (error) {
    throw new Error(`${file}: ${messageOf(error)}`);
  }
}

function readJson(file: string): unknown {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch (error) {
    throw new TypeError(`is not JSON: ${messageOf(error)}`);
  }
}

/** `json` as taf.json holds it, checked. Throws TypeError for what is not. */
function metadataOf(json: unknown): Metadata {
  if (!isObject(json)) throw new TypeError('must be an object');
  const {
    description,
    files = {},
    args,
    init,
    exclude = [],
    backends = {},
    ...rest
  } = json;
  refuseKeys(rest, 'taf.json');
  checkInit(init);
  checkExclude(exclude);
  checkBackends(backends);
  refuseSelf(files, args);
  // Any name: what tau's description has of `files` and `args` is checked
  // here, as the TAF's description is made of them.
  const described: {-readonly [key in keyof Agent]?: unknown} = {
    name: 'taf',
    files,
  };
  if (description !== undefined) described.description = description;
  if (args !== undefined) described.args = args;
  const agent = checkAgent(described);
  return {
    description: agent.description,
    files: agent.files,
    args: agent.args,
    init,
    exclude,
    backends,
  };
}

function checkInit(init: unknown): asserts init is string | undefined {
  if (init === undefined) return;
  if (typeof init !== 'string' || init.trim() === '') {
    throw new TypeError('`init` must be a command, a string that is not blank');
  }
}

function checkExclude(exclude: unknown): asserts exclude is string[] {
  const isPattern = (pattern: unknown): boolean =>
    typeof pattern === 'string' &&
    pattern.trim() !== '' &&
    !pattern.startsWith('/');
  if (!Array.isArray(exclude) || !exclude.every(isPattern)) {
    throw new TypeError(
      '`exclude` must be an array of patterns, each a relative path or glob that is not blank',
    );
  }
}

function checkBackends(
  backends: unknown,
): asserts backends is Metadata['backends'] {
  const isAsked = ([backend, asked]: [string, unknown]): boolean =>
    backend.trim() !== '' && isObject(asked);
  if (!isObject(backends) || !Object.entries(backends).every(isAsked)) {
    throw new TypeError(
      "`backends` must be an object, from each backend's name to an object of what the TAF asks of it",
    );
  }
}

/** Refuses a file, or an arg the schema `args` declares, named `self`. */
function refuseSelf(files: unknown, args: unknown): void {
  if (isObject(files) && Object.hasOwn(files, SELF)) {
    throw new TypeError(
      `\`files\`: \`${SELF}\` names the TAF's own directory, so a file cannot have that name`,
    );
  }
  const properties = isObject(args) ? args.properties : undefined;
  if (isObject(properties) && Object.hasOwn(properties, SELF)) {
    throw new TypeError(
      `\`args\`: \`${SELF}\` names the TAF's own directory, so an arg cannot have that name`,
    );
  }
}
