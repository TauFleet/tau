import {mkdir} from 'node:fs/promises';
import path from 'node:path';
import {
  type ContentEntry,
  ContentTree,
  extractContent,
  readContents,
} from '@sleepymug/arun/transfer';
import {
  ArchiveError,
  readTar,
  type WriteEntry,
  writeTar,
} from '@sleepymug/arun/wire-tar';
import {excluder} from './exclude.js';
import {loadTau, type Tau} from './tau.js';

/**
 * A TAU as a tar archive (docs/spec/serialization.md), as it goes with a call
 * or to a registry: its directory, but `.tau/` and what its `exclude` leaves
 * out, under `tau/`, written in one pass, and read in one pass, checked as it
 * comes, never held whole.
 */

/** Where the TAU's directory is in its archive. */
const TAU = 'tau';

/** The archive of `tau`, read from its directory as it is read. */
export async function* packTau(
  tau: Pick<Tau, 'dir' | 'exclude'>,
): AsyncGenerator<Uint8Array> {
  async function* entries(): AsyncGenerator<WriteEntry> {
    for await (const content of readContents([
      {file: TAU, from: tau.dir, leave: excluder(tau.exclude)},
    ])) {
      for await (const {
        path: at,
        type,
        mode,
        size,
        target,
        body,
      } of content.entries) {
        const name = at === '' ? TAU : `${TAU}/${at}`;
        yield type === 'symlink'
          ? {name, type, mode, size: 0, target: target as string}
          : type === 'dir'
            ? {name, type, mode, size: 0}
            : {name, type, mode, size, body: () => body};
      }
    }
  }
  yield* writeTar(entries());
}

/**
 * Read a TAU's archive into `dir`, which is not there yet, in a directory made
 * if it is not, and give the TAU, loaded from it. Throws {@link ArchiveError}
 * for an archive that breaks the spec, and, as `loadTau` does, for a TAU that
 * does.
 */
export async function unpackTau(
  bytes: AsyncIterable<Uint8Array>,
  dir: string,
): Promise<Tau> {
  const refuse = (problem: string): never => {
    throw new ArchiveError(`the TAU breaks the spec: ${problem}`);
  };
  const tree = new ContentTree(TAU);
  async function* entries(): AsyncGenerator<ContentEntry> {
    let empty = true;
    for await (const entry of readTar(bytes, 'the TAU')) {
      const at =
        entry.name === TAU
          ? ''
          : entry.name.startsWith(`${TAU}/`)
            ? entry.name.slice(TAU.length + 1)
            : refuse(`${entry.name} is not in ${TAU}/`);
      const problem = tree.add(at, entry.type, entry.target);
      if (problem !== undefined) refuse(problem);
      if (at === '' && entry.type !== 'dir') {
        refuse(`${TAU} is not a directory`);
      }
      empty = false;
      yield {
        path: at,
        type: entry.type,
        mode: entry.mode,
        size: entry.size,
        body: entry.body,
        ...(entry.target === undefined ? {} : {target: entry.target}),
      };
    }
    if (empty) refuse(`it holds no ${TAU}/`);
    const problems = tree.linkProblems();
    if (problems.length > 0) refuse(problems.join('; '));
  }
  const absolute = path.resolve(dir);
  await mkdir(path.dirname(absolute), {recursive: true});
  await extractContent({file: TAU, kind: 'dir', entries: entries()}, absolute);
  return loadTau(absolute);
}
