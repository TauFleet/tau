import {mkdir} from 'node:fs/promises';
import path from 'node:path';
import {
  type ContentEntry,
  ContentTree,
  extractContent,
  readContents,
} from '../../transfer/index.js';
import {
  ArchiveError,
  readTar,
  type WriteEntry,
  writeTar,
} from '../../wire-tar/index.js';
import {excluder} from './exclude.js';
import {loadTaf, type Taf} from './taf.js';

/**
 * A TAF as a tar archive (docs/spec/serialization.md), as it goes with a call
 * or to a registry: its directory, but `.taf/` and what its `exclude` leaves
 * out, under `taf/`, written in one pass, and read in one pass, checked as it
 * comes, never held whole.
 */

/** Where the TAF's directory is in its archive. */
const TAF = 'taf';

/** The archive of `taf`, read from its directory as it is read. */
export async function* packTaf(
  taf: Pick<Taf, 'dir' | 'exclude'>,
): AsyncGenerator<Uint8Array> {
  yield* writeTar(entriesOf(taf));
}

/** The entries of `taf`'s archive. */
async function* entriesOf(
  taf: Pick<Taf, 'dir' | 'exclude'>,
): AsyncGenerator<WriteEntry> {
  const source = {file: TAF, from: taf.dir, leave: excluder(taf.exclude)};
  for await (const content of readContents([source])) {
    for await (const entry of content.entries) {
      yield tarEntry(entry);
    }
  }
}

/** An entry of a TAF's directory, as its archive holds it. */
function tarEntry(entry: ContentEntry): WriteEntry {
  const {path: at, type, mode, size, target, body} = entry;
  const name = at === '' ? TAF : `${TAF}/${at}`;
  if (type === 'symlink') {
    return {name, type, mode, size: 0, target: target as string};
  }
  if (type === 'dir') return {name, type, mode, size: 0};
  return {name, type, mode, size, body: () => body};
}

/**
 * Read a TAF's archive into `dir`, which is not there yet, in a directory made
 * if it is not, and give the TAF, loaded from it. Throws {@link ArchiveError}
 * for an archive that breaks the spec, and, as `loadTaf` does, for a TAF that
 * does.
 */
export async function unpackTaf(
  bytes: AsyncIterable<Uint8Array>,
  dir: string,
): Promise<Taf> {
  const absolute = path.resolve(dir);
  await mkdir(path.dirname(absolute), {recursive: true});
  const entries = checkedEntries(bytes);
  await extractContent({file: TAF, kind: 'dir', entries}, absolute);
  return loadTaf(absolute);
}

/** The entries of the TAF's directory that its archive holds, each checked. */
async function* checkedEntries(
  bytes: AsyncIterable<Uint8Array>,
): AsyncGenerator<ContentEntry> {
  const tree = new ContentTree(TAF);
  let empty = true;
  for await (const entry of readTar(bytes, 'the TAF')) {
    const {name, type, mode, size, target, body} = entry;
    const at = pathIn(name);
    const problem = tree.add(at, type, target);
    if (problem !== undefined) throw breach(problem);
    if (at === '' && type !== 'dir') throw breach(`${TAF} is not a directory`);
    empty = false;
    const content = {path: at, type, mode, size, body};
    yield target === undefined ? content : {...content, target};
  }
  if (empty) throw breach(`it holds no ${TAF}/`);
  const problems = tree.linkProblems();
  if (problems.length > 0) throw breach(problems.join('; '));
}

/** Where the entry `name` of a TAF's archive is in the TAF's directory. */
function pathIn(name: string): string {
  if (name === TAF) return '';
  if (name.startsWith(`${TAF}/`)) return name.slice(TAF.length + 1);
  throw breach(`${name} is not in ${TAF}/`);
}

function breach(problem: string): ArchiveError {
  return new ArchiveError(`the TAF breaks the spec: ${problem}`);
}
