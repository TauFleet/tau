import {mkdir, readFile, writeFile} from 'node:fs/promises';
import path from 'node:path';
import {isMap, parseDocument} from 'yaml';
import {
  CONFIG_KEYS,
  configFile,
  defaultAdaptors,
  type Env,
  parseConfig,
  stateDir,
} from '../setup/index.js';

/**
 * `tau config [<key> [<value>]] [--unset]`
 * (docs/spec/client.md#the-config-file):
 * the config file read, a key of it, or a key set or dropped.
 */

/** What `tau config` is asked. */
export interface ConfigCommand {
  readonly key?: string;
  readonly value?: string;
  readonly unset: boolean;
}

/** A command line of `tau config` that is not one. */
export class ConfigUsageError extends Error {}

/**
 * Do what `command` asks of the config file the environment names; gives
 * what to print. `adaptors` are the names a verb may go through.
 */
export async function config(
  command: ConfigCommand,
  context: {readonly cwd: string; readonly env: Env},
  adaptors: readonly string[] | undefined,
): Promise<string> {
  const {key, value, unset} = command;
  const file = configFile(context.env);
  const text = await readText(file);
  if (key === undefined) {
    if (unset) throw new ConfigUsageError('tau config --unset takes a key');
    return `# ${file}\n${text}`;
  }
  if (!CONFIG_KEYS.includes(key)) {
    throw new ConfigUsageError(
      `the config has no key ${key}; it has ${CONFIG_KEYS.join(', ')}`,
    );
  }
  if (unset && value !== undefined) {
    throw new ConfigUsageError('tau config --unset takes no value');
  }
  const document = parseDocument(text);
  if (document.errors.length > 0) {
    // As the default client reads it, saying where and why.
    parseConfig(text, file);
  }
  const keyPath = key.split('.');
  if (value === undefined && !unset) {
    const current: unknown = document.getIn(keyPath);
    return current === undefined || current === null ? '' : `${current}\n`;
  }
  if (unset) {
    document.deleteIn(keyPath);
    // Each mapping it leaves empty, too.
    for (let at = keyPath.length - 1; at > 0; at--) {
      const above = document.getIn(keyPath.slice(0, at));
      if (!isMap(above) || above.items.length > 0) break;
      document.deleteIn(keyPath.slice(0, at));
    }
  } else {
    const adaptorNames =
      adaptors ??
      Object.keys(
        defaultAdaptors(stateDir(context.env), context.env, context.cwd),
      );
    if (key === 'adaptor' && !adaptorNames.includes(value as string)) {
      throw new Error(
        `no adaptor ${JSON.stringify(value)}; there are ${adaptorNames.join(', ')}`,
      );
    }
    document.setIn(
      keyPath,
      key === 'adaptors.rpc.socket' && !(value as string).startsWith('~')
        ? path.resolve(context.cwd, value as string)
        : value,
    );
  }
  const written = document.toString();
  parseConfig(written, file);
  await mkdir(path.dirname(file), {recursive: true});
  await writeFile(file, written);
  return '';
}

/** The text of the config file at `file`, empty when there is none. */
async function readText(file: string): Promise<string> {
  try {
    return await readFile(file, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return '';
    throw error;
  }
}
