import {mkdir, readdir, readFile, rm, writeFile} from 'node:fs/promises';
import path from 'node:path';
import type {Delivery} from '../core/model.js';

/**
 * What the client keeps of each run it started, until it is released, so that
 * whoever finishes it, in this process or another, can have its outputs put at
 * the caller's paths.
 */
export interface RunRecord extends Delivery {
  /** The name of the wire adaptor that carries it. */
  readonly adaptor: string;
  /** The run's id, as the adaptor knows it. */
  readonly id: string;
  /** When it started, as an ISO 8601 date and time. */
  readonly started: string;
}

/** Where the client keeps its runs, by the id it gives each. */
export interface RunStore {
  put(run: string, record: RunRecord): Promise<void>;
  get(run: string): Promise<RunRecord | undefined>;
  delete(run: string): Promise<void>;
  /** The id of every run it keeps, the one that started first first. */
  list(): Promise<string[]>;
}

/** The ids of `records`, kept by them, the one that started first first. */
function byStart(records: Iterable<readonly [string, RunRecord]>): string[] {
  return [...records]
    .sort(([, a], [, b]) => a.started.localeCompare(b.started))
    .map(([run]) => run);
}

/** Runs kept in memory, for those finished in the process that starts them. */
export function memoryRunStore(): RunStore {
  const runs = new Map<string, RunRecord>();
  return {
    put: async (run, record) => void runs.set(run, record),
    get: async run => runs.get(run),
    delete: async run => void runs.delete(run),
    list: async () => byStart(runs),
  };
}

/** Runs kept as files in `dir`, one each, for any process to finish. */
export function fileRunStore(dir: string): RunStore {
  const file = (run: string): string =>
    path.join(dir, `${encodeURIComponent(run)}.json`);
  const get = async (run: string): Promise<RunRecord | undefined> => {
    try {
      return JSON.parse(await readFile(file(run), 'utf8')) as RunRecord;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
      throw error;
    }
  };
  return {
    async put(run, record) {
      await mkdir(dir, {recursive: true});
      await writeFile(file(run), `${JSON.stringify(record, undefined, 2)}\n`, {
        mode: 0o600,
      });
    },
    get,
    async delete(run) {
      await rm(file(run), {force: true});
    },
    async list() {
      let names: string[];
      try {
        names = await readdir(dir);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
        throw error;
      }
      const records: Array<[string, RunRecord]> = [];
      for (const name of names.filter(name => name.endsWith('.json'))) {
        const run = decodeURIComponent(name.slice(0, -'.json'.length));
        const record = await get(run);
        // Unless it was released since the folder was read.
        if (record !== undefined) records.push([run, record]);
      }
      return byStart(records);
    },
  };
}
