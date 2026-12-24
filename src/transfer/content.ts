import {createReadStream, createWriteStream} from 'node:fs';
import {
  chmod,
  lstat,
  mkdir,
  readdir,
  readlink,
  symlink,
} from 'node:fs/promises';
import path from 'node:path';
import {pipeline} from 'node:stream/promises';
import type {CallPaths, Job, Kind} from '../api/model.js';
import {kindAt} from '../api/paths.js';
import {article, compareText} from '../api/util.js';

/**
 * Contents, for an adaptor and a backend to use as they will
 * (docs/spec/protocol.md): a file or a directory as a stream of entries, an
 * input's or an output's, each by its file's name. Read from the file system,
 * checked as they come from elsewhere, and made on the file system again.
 */

/**
 * What an entry is: all a content holds, and all a tar archive of
 * docs/spec/serialization.md, as `@sleepymug/tau/wire-tar` writes and reads it.
 */
export type EntryType = 'file' | 'dir' | 'symlink';

/** An entry of a content. */
export interface ContentEntry {
  /**
   * Where it is in the content, `/`-separated; empty for the content itself.
   */
  readonly path: string;
  readonly type: EntryType;
  /** Its permission bits, `mode & 0o777`. */
  readonly mode: number;
  /** A file's size in bytes, which its body holds; 0 for anything else. */
  readonly size: number;
  /** A symlink's target. */
  readonly target?: string;
  /** A file's bytes, read once; nothing for anything else. */
  readonly body: AsyncIterable<Uint8Array>;
}

/**
 * A content: a file's, by its name; its entries, each directory before what it
 * holds, read once, before the next content, which skips those left unread.
 */
export interface Content {
  readonly file: string;
  readonly kind: Kind;
  readonly entries: AsyncIterable<ContentEntry>;
}

/**
 * A content to read: a file's, by its name; read from `from`, a file or a
 * directory, not a symlink, or several, which make a directory holding each
 * under its base name.
 */
export interface ContentSource {
  readonly file: string;
  readonly from: CallPaths;
  /**
   * What a directory at `from` holds that its content leaves out, given its
   * path in the content, `/`-separated.
   */
  readonly leave?: (path: string) => boolean;
}

/** More links in a row than this is a loop, as Linux has it. */
const MAX_HOPS = 40;

const NOTHING: AsyncIterable<Uint8Array> = {
  [Symbol.asyncIterator]: async function* () {},
};

/**
 * The contents of `sources`, in their order, each read from the file system as
 * its entries are: a directory's in order of name, each with its permission
 * bits, and its symlinks as they are.
 */
export async function* readContents(
  sources: readonly ContentSource[],
): AsyncGenerator<Content> {
  for (const {file, from, leave} of sources) {
    const entries =
      typeof from === 'string'
        ? walkSource(from, '', leave)
        : walkSources(from);
    yield {
      file,
      kind: typeof from === 'string' ? kindAt(from) : 'dir',
      entries,
    };
  }
}

/** The entries of `source`, not a symlink, at `at` in its content. */
async function* walkSource(
  source: string,
  at: string,
  leave?: (path: string) => boolean,
): AsyncGenerator<ContentEntry> {
  const stats = await lstat(source);
  if (stats.isSymbolicLink()) {
    throw new Error(`${source} is a symlink, which a content is not`);
  }
  yield* walk(source, at, leave);
}

/** Several paths: a directory holding each under its base name. */
async function* walkSources(
  sources: readonly string[],
): AsyncGenerator<ContentEntry> {
  yield {path: '', type: 'dir', mode: 0o755, size: 0, body: NOTHING};
  const sorted = [...sources].sort((a, b) =>
    compareText(path.basename(a), path.basename(b)),
  );
  for (const source of sorted) {
    yield* walkSource(source, path.basename(source));
  }
}

/**
 * The entries of `file`, at `at` in its content, and of all a directory holds,
 * in order of name, but what `leave` leaves out, and all it holds.
 */
async function* walk(
  file: string,
  at: string,
  leave: (path: string) => boolean = () => false,
): AsyncGenerator<ContentEntry> {
  const stats = await lstat(file);
  const mode = stats.mode & 0o777;
  if (stats.isSymbolicLink()) {
    yield {
      path: at,
      type: 'symlink',
      mode,
      size: 0,
      target: await readlink(file),
      body: NOTHING,
    };
  } else if (stats.isFile()) {
    yield {
      path: at,
      type: 'file',
      mode,
      size: stats.size,
      body: {
        [Symbol.asyncIterator]: () =>
          createReadStream(file)[Symbol.asyncIterator](),
      },
    };
  } else if (stats.isDirectory()) {
    yield {path: at, type: 'dir', mode, size: 0, body: NOTHING};
    const entries = await readdir(file);
    for (const entry of entries.sort()) {
      const inner = at === '' ? entry : `${at}/${entry}`;
      if (!leave(inner)) yield* walk(path.join(file, entry), inner, leave);
    }
  } else {
    throw new Error(
      `${file} is neither a file, a directory nor a symlink, which a content holds`,
    );
  }
}

/**
 * A job's contents: each `in` and `replace` file's, in the envelope's order,
 * each read as it is read.
 */
export function jobContents(job: Job): AsyncGenerator<Content> {
  return readContents(
    Object.keys(job.envelope.files)
      .filter(name => Object.hasOwn(job.inputs, name))
      .map(file => ({file, from: job.inputs[file] as CallPaths})),
  );
}

/**
 * Make a content's file or directory at `to`, which is not there yet, in a
 * directory that is, with each entry's mode, and its symlinks last, once the
 * content is read whole, and so checked, when it comes from elsewhere (see
 * {@link checkContents}).
 */
export async function extractContent(
  content: Content,
  to: string,
): Promise<void> {
  const links: Array<[string, string]> = [];
  const dirs: Array<[string, number]> = [];
  for await (const entry of content.entries) {
    const at = entry.path === '' ? to : path.join(to, ...entry.path.split('/'));
    if (entry.type === 'dir') {
      await mkdir(at, {mode: 0o700});
      dirs.push([at, entry.mode]);
    } else if (entry.type === 'file') {
      await pipeline(
        entry.body,
        createWriteStream(at, {flags: 'wx', mode: 0o600}),
      );
      await chmod(at, entry.mode);
    } else {
      links.push([at, entry.target as string]);
    }
  }
  for (const [at, target] of links) {
    await symlink(target, at);
  }
  // Innermost first, so that a directory that is not writable is made so after
  // what it holds.
  for (const [at, mode] of dirs.reverse()) {
    await chmod(at, mode);
  }
}

/**
 * The entries of a content, as they come, checked: each once, each directory
 * before what it holds, every name relative with no empty, `.` or `..`
 * component, and, once all are read, each symlink relative, leading, through
 * any further symlinks, all relative, to something in the content, never
 * leaving it on the way (docs/spec/paths.md). `label` names the content in each
 * problem.
 */
export class ContentTree {
  private readonly tree = new Map<string, {type: EntryType; target?: string}>();

  constructor(private readonly label: string) {}

  /**
   * Why the next entry does not fit, if it does not; the content's own entry
   * comes first.
   */
  add(at: string, type: EntryType, target?: string): string | undefined {
    const problem =
      this.tree.size === 0 ? this.rootProblem(at, type) : this.innerProblem(at);
    if (problem !== undefined) return problem;
    this.tree.set(at, target === undefined ? {type} : {type, target});
    return undefined;
  }

  /** The symlinks that break the spec, once every entry is added. */
  linkProblems(): string[] {
    const problems: string[] = [];
    for (const [at, {type, target}] of this.tree) {
      if (type !== 'symlink') continue;
      const problem = this.linkProblem(at, target as string);
      if (problem !== undefined) {
        problems.push(`${this.label}/${at}: ${problem}`);
      }
    }
    return problems;
  }

  /** Why the first entry is not the content's own. */
  private rootProblem(at: string, type: EntryType): string | undefined {
    if (at !== '') return `${this.label}/${at} does not follow its content`;
    if (type === 'symlink') {
      return `${this.label} is a symlink, which a content is not`;
    }
    return undefined;
  }

  /** Why an entry after the first does not fit those before it. */
  private innerProblem(at: string): string | undefined {
    const name = at === '' ? this.label : `${this.label}/${at}`;
    const steps = at.split('/');
    if (steps.some(step => ['', '.', '..'].includes(step))) {
      return `${name}: an entry's name has no empty, \`.\` or \`..\` component`;
    }
    if (this.tree.has(at)) return `${name} appears twice`;
    const parent = steps.slice(0, -1).join('/');
    if (this.tree.get(parent)?.type !== 'dir') {
      return `${name} does not follow its directory`;
    }
    return undefined;
  }

  /** Why the symlink at `at`, to `target`, breaks the spec, if it does. */
  private linkProblem(at: string, target: string): string | undefined {
    if (target.startsWith('/')) {
      return `leads to the absolute path ${target}; a symlink in a content is relative`;
    }
    let hops = 1;
    // The directory it has led to so far, and the steps left from there.
    const directory = at.split('/').slice(0, -1);
    let steps = stepsOf(target);
    for (let step = steps.shift(); step !== undefined; step = steps.shift()) {
      if (step === '..') {
        if (directory.length === 0) return 'leads outside its content';
        directory.pop();
        continue;
      }
      const next = [...directory, step].join('/');
      const problem = this.stepProblem(next, hops, steps.length === 0);
      if (problem !== undefined) return problem;
      const found = this.tree.get(next);
      if (found?.type === 'symlink') {
        hops++;
        steps = [...stepsOf(found.target as string), ...steps];
      } else {
        directory.push(step);
      }
    }
    return undefined;
  }

  /**
   * Why a symlink cannot lead to what is at `at`, `hops` symlinks followed
   * before, or, when that is not the `last` step, through it.
   */
  private stepProblem(
    at: string,
    hops: number,
    last: boolean,
  ): string | undefined {
    const name = `${this.label}/${at}`;
    const found = this.tree.get(at);
    if (found === undefined) return `leads to ${name}, which does not exist`;
    if (found.type === 'file' && !last) {
      return `leads into ${name}, which is a file`;
    }
    if (found.type !== 'symlink') return undefined;
    if (hops === MAX_HOPS) return 'is a loop of symlinks';
    const target = found.target as string;
    if (target.startsWith('/')) {
      return `leads through ${name} to the absolute path ${target}; a symlink in a content is relative`;
    }
    return undefined;
  }
}

/** The steps of a symlink's target, but those that stay where they are. */
function stepsOf(target: string): string[] {
  return target.split('/').filter(step => step !== '' && step !== '.');
}

/**
 * `contents` from elsewhere, checked as they are read, against `named`, the
 * kind of each content the JSON before them names, by its file's name: each
 * content is named, of its kind, and comes once; its entries are as
 * {@link ContentTree} has them; and every content named comes. `refuse` throws
 * a problem.
 */
export async function* checkContents(
  contents: AsyncIterable<Content>,
  named: ReadonlyMap<string, Kind>,
  refuse: (problem: string) => never,
): AsyncGenerator<Content> {
  const seen = new Set<string>();
  for await (const content of contents) {
    const label = content.file;
    if (seen.has(content.file)) refuse(`the content of ${label} comes twice`);
    seen.add(content.file);
    const kind = named.get(content.file);
    if (kind === undefined) {
      refuse(`the content of ${label} is not one it names`);
    }
    if (content.kind !== kind) {
      refuse(
        `${label} is ${article(content.kind)}, where ${article(kind)} goes`,
      );
    }
    const reading = checkedEntries(content, kind, refuse);
    yield {...content, entries: keptOpen(reading)};
    for await (const _ of reading) {
      // What was not read of it, so that it is checked whole before the next.
    }
  }
  const missing = [...named.keys()].filter(file => !seen.has(file));
  if (missing.length > 0) {
    refuse(`the content of ${missing.join(', ')} does not come`);
  }
}

/** The entries of `content`, of `kind`, as they come, each checked. */
async function* checkedEntries(
  content: Content,
  kind: Kind,
  refuse: (problem: string) => never,
): AsyncGenerator<ContentEntry> {
  const label = content.file;
  const tree = new ContentTree(label);
  let empty = true;
  for await (const entry of content.entries) {
    empty = false;
    const problem =
      tree.add(entry.path, entry.type, entry.target) ??
      kindProblem(label, kind, entry);
    if (problem !== undefined) refuse(problem);
    yield entry;
  }
  if (empty) refuse(`the content of ${label} has no entries`);
  const problems = tree.linkProblems();
  if (problems.length > 0) refuse(problems.join('; '));
}

/** Why `entry` is not one of the content `label`, which is of `kind`. */
function kindProblem(
  label: string,
  kind: Kind,
  {path: at, type}: ContentEntry,
): string | undefined {
  if (at === '' && type !== kind) {
    const other = kind === 'dir' ? 'file' : 'dir';
    return `${label} is ${article(other)}, where ${article(kind)} goes`;
  }
  if (at !== '' && kind === 'file') {
    return `${label} is a file, which holds no ${at}`;
  }
  return undefined;
}

/**
 * `reading` for a reader that may stop early: without its `return`, so that
 * what is left of it can still be read.
 */
export function keptOpen<T>(reading: AsyncGenerator<T>): AsyncIterable<T> {
  return {[Symbol.asyncIterator]: () => ({next: () => reading.next()})};
}
