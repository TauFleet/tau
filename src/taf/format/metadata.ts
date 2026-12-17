import {readFileSync} from 'node:fs';
import {checkAgent, type FileDeclaration, type Json} from '../../api/index.js';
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
    let json: unknown;
    try {
      json = JSON.parse(readFileSync(file, 'utf8'));
    } catch (error) {
      throw new TypeError(`is not JSON: ${messageOf(error)}`);
    }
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
    if (
      init !== undefined &&
      (typeof init !== 'string' || init.trim() === '')
    ) {
      throw new TypeError(
        '`init` must be a command, a string that is not blank',
      );
    }
    if (
      !Array.isArray(exclude) ||
      exclude.some(
        pattern =>
          typeof pattern !== 'string' ||
          pattern.trim() === '' ||
          pattern.startsWith('/'),
      )
    ) {
      throw new TypeError(
        '`exclude` must be an array of patterns, each a relative path or glob that is not blank',
      );
    }
    if (
      !isObject(backends) ||
      Object.entries(backends).some(
        ([backend, asked]) => backend.trim() === '' || !isObject(asked),
      )
    ) {
      throw new TypeError(
        "`backends` must be an object, from each backend's name to an object of what the TAF asks of it",
      );
    }
    if (isObject(files) && Object.hasOwn(files, SELF)) {
      throw new TypeError(
        `\`files\`: \`${SELF}\` names the TAF's own directory, so a file cannot have that name`,
      );
    }
    if (
      isObject(args) &&
      isObject(args.properties) &&
      Object.hasOwn(args.properties, SELF)
    ) {
      throw new TypeError(
        `\`args\`: \`${SELF}\` names the TAF's own directory, so an arg cannot have that name`,
      );
    }
    // Any name: what tau's description has of `files` and `args` is checked
    // here, as the TAF's description is made of them.
    const agent = checkAgent({
      name: 'taf',
      ...(description === undefined ? {} : {description}),
      files,
      ...(args === undefined ? {} : {args}),
    });
    return {
      description: agent.description,
      files: agent.files,
      args: agent.args,
      init,
      exclude: exclude as string[],
      backends: backends as {[backend: string]: {[key: string]: Json}},
    };
  } catch (error) {
    throw new Error(`${file}: ${messageOf(error)}`);
  }
}
