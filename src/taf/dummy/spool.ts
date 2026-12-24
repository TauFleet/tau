import {randomUUID} from 'node:crypto';
import {createReadStream, createWriteStream} from 'node:fs';
import {
  mkdir,
  readdir,
  readFile,
  rename,
  rm,
  writeFile,
} from 'node:fs/promises';
import path from 'node:path';
import {pipeline} from 'node:stream/promises';
import type {ListedRun, Status, Trace} from '../../api/index.js';

/** What the dummy runner keeps of a run beside its result's archive. */
export interface About {
  readonly agent: string;
  readonly status: Status;
  readonly trace: Trace;
}

/**
 * The runs the dummy runner keeps, in `dir`: of each, `<id>.tar`, its result's
 * archive, and `<id>.json`, what else it keeps of it.
 */
export class Spool {
  constructor(private readonly dir: string) {}

  /** Keep the run `id`: its result's archive, `result`, and `about` it. */
  async keep(
    id: string,
    result: AsyncIterable<Uint8Array>,
    about: About,
  ): Promise<void> {
    await mkdir(this.dir, {recursive: true, mode: 0o700});
    await writeWhole(this.file(id, 'tar'), result);
    await writeWhole(this.file(id, 'json'), JSON.stringify(about));
  }

  /** What is kept of the run `id` beside its result's archive. */
  async about(id: string): Promise<About> {
    const file = this.file(id, 'json');
    const text = await readFile(file, 'utf8').catch(() => undefined);
    if (text === undefined) throw new Error(`no run ${id}`);
    return JSON.parse(text) as About;
  }

  /** The archive of the run `id`'s result. */
  read(id: string): AsyncIterable<Uint8Array> {
    return createReadStream(this.file(id, 'tar'));
  }

  async drop(id: string): Promise<void> {
    await rm(this.file(id, 'json'), {force: true});
    await rm(this.file(id, 'tar'), {force: true});
  }

  /** Every run kept, in the order of their ids. */
  async runs(): Promise<ListedRun[]> {
    const files = await readdir(this.dir).catch(() => []);
    const listed: ListedRun[] = [];
    for (const file of files.filter(name => name.endsWith('.json')).sort()) {
      const id = file.slice(0, -'.json'.length);
      const {agent, status} = await this.about(id).catch(() => ({
        agent: '',
        status: undefined,
      }));
      // A run released as it was listed is no longer known.
      if (status !== undefined) listed.push({id, agent, status});
    }
    return listed;
  }

  private file(id: string, extension: 'tar' | 'json'): string {
    if (!/^[0-9a-f-]+$/u.test(id)) throw new Error(`no run ${id}`);
    return path.join(this.dir, `${id}.${extension}`);
  }
}

/** Write `content` to `file` whole, or not at all. */
async function writeWhole(
  file: string,
  content: AsyncIterable<Uint8Array> | string,
): Promise<void> {
  const partial = `${file}.${randomUUID()}.part`;
  if (typeof content === 'string') {
    await writeFile(partial, content, {mode: 0o600});
  } else {
    await pipeline(content, createWriteStream(partial, {mode: 0o600}));
  }
  await rename(partial, file);
}
