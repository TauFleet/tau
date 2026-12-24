import {Buffer} from 'node:buffer';
import {mkdir} from 'node:fs/promises';
import path from 'node:path';
import {
  inputKinds,
  outputKinds,
  readEnvelope,
  readReport,
} from '../api/forms.js';
import {
  type Envelope,
  type Job,
  type Kind,
  NAME,
  type Report,
  type Targets,
} from '../api/model.js';
import {article, messageOf} from '../api/util.js';
import {
  type Content,
  type ContentEntry,
  ContentTree,
  extractContent,
  jobContents,
  keptOpen,
  readContents,
} from '../transfer/content.js';
import {deliver} from '../transfer/deliver.js';
import {
  ArchiveError,
  readTar,
  type TarEntry,
  type WriteEntry,
  writeTar,
} from './tar.js';

/**
 * Calls and results as tar archives (docs/spec/serialization.md): JSON, then
 * the contents it names, written in one pass, and read in one pass, checked as
 * they come, never held whole.
 */

export {ArchiveError};

/** An archive, read: its JSON, checked, and its contents, read as they come. */
export interface Archive<T> {
  readonly json: T;
  readonly contents: AsyncIterable<Content>;
}

/** Where each file's content is, under its name. */
const FILES = 'files';
const CALL = 'call.json';
const RESULT = 'result.json';

/**
 * A job's archive: its envelope, then each `in` and `replace` file, read from
 * the caller's paths as it is read.
 */
export function packCall(job: Job): AsyncGenerator<Uint8Array> {
  return encodeCall(job.envelope, jobContents(job));
}

/**
 * Read a call's archive onto the file system: `layout.place` is given the
 * envelope, and may refuse the call, before any file's content is read, or
 * give each file's place, absolute and not there yet, where each `in` and
 * `replace` file's content then goes, the directories it lies in made, as they
 * are for each `out` file's. Throws {@link ArchiveError} for an archive that
 * breaks the spec.
 * @returns the envelope.
 */
export async function unpackCall(
  bytes: AsyncIterable<Uint8Array>,
  layout: {
    place(
      envelope: Envelope,
    ):
      | {readonly [name: string]: string}
      | Promise<{readonly [name: string]: string}>;
  },
): Promise<Envelope> {
  const {json, contents} = await decodeCall(bytes);
  const places = await layout.place(json);
  for (const name of Object.keys(json.files)) {
    const place = places[name];
    if (place === undefined) throw new Error(`${name}: has no place`);
    await mkdir(path.dirname(place), {recursive: true});
  }
  for await (const content of contents) {
    await extractContent(content, places[content.file] as string);
  }
  return json;
}

/**
 * A result's archive: `report`, then the content of each output, read from
 * `sources`, a path by its file's name, as it is read.
 */
export function packResult(
  report: Report,
  sources: {readonly [name: string]: string},
): AsyncGenerator<Uint8Array> {
  return encodeResult(
    report,
    readContents(
      Object.keys(report.outputs).map(file => ({
        file,
        from: sources[file] as string,
      })),
    ),
  );
}

/**
 * Read a result's archive, and put its outputs at `targets`, as `deliver`, of
 * the transfer helpers, does: nothing put unless all of it fits.
 * @returns its report; or, when the archive breaks the spec, a run that failed,
 *     with why.
 * @throws when the run succeeded, but gave nothing back for a target.
 */
export async function unpackResult(
  bytes: AsyncIterable<Uint8Array>,
  targets: Targets,
): Promise<Report> {
  try {
    const {json, contents} = await decodeResult(bytes);
    return await deliver(json, contents, targets);
  } catch (error) {
    if (!(error instanceof ArchiveError)) throw error;
    return {ok: false, text: '', failure: error.message, outputs: {}};
  }
}

/**
 * A call's archive: `envelope`, as `call.json`, then `contents`, each `in` and
 * `replace` file's.
 */
export function encodeCall(
  envelope: Envelope,
  contents: AsyncIterable<Content>,
): AsyncGenerator<Uint8Array> {
  return encode(CALL, envelope, contents);
}

/**
 * A result's archive: `report`, as `result.json`, then `contents`, each
 * output's.
 */
export function encodeResult(
  report: Report,
  contents: AsyncIterable<Content>,
): AsyncGenerator<Uint8Array> {
  return encode(RESULT, report, contents);
}

/**
 * Read a call: its envelope at once, checked, and then its contents. Throws
 * {@link ArchiveError} for one that breaks the spec.
 */
export function decodeCall(
  bytes: AsyncIterable<Uint8Array>,
): Promise<Archive<Envelope>> {
  return decode(bytes, CALL, 'the call', callContents);
}

/**
 * Read a result: its report at once, checked, and then its contents. Throws
 * {@link ArchiveError} for one that breaks the spec.
 */
export function decodeResult(
  bytes: AsyncIterable<Uint8Array>,
): Promise<Archive<Report>> {
  return decode(bytes, RESULT, 'the result', resultContents);
}

async function* encode(
  first: string,
  json: object,
  contents: AsyncIterable<Content>,
): AsyncGenerator<Uint8Array> {
  const data = Buffer.from(`${JSON.stringify(json, undefined, 2)}\n`);
  async function* entries(): AsyncGenerator<WriteEntry> {
    yield {
      name: first,
      type: 'file',
      mode: 0o644,
      size: data.length,
      body: async function* () {
        yield data;
      },
    };
    for await (const content of contents) {
      const root = `${FILES}/${content.file}`;
      for await (const entry of content.entries) {
        yield writeEntry(
          entry,
          entry.path === '' ? root : `${root}/${entry.path}`,
        );
      }
    }
  }
  yield* writeTar(entries());
}

function writeEntry(
  {type, mode, size, target, body}: ContentEntry,
  name: string,
): WriteEntry {
  if (type === 'symlink') {
    return {name, type, mode, size: 0, target: target as string};
  }
  if (type === 'dir') return {name, type, mode, size: 0};
  return {name, type, mode, size, body: () => body};
}

/**
 * The JSON read, checked, and the contents it names: what each is, by where it
 * is in the archive, `files/<name>`. Throws a problem, which the archive's
 * reader names.
 */
type Parse<T> = (json: unknown) => {value: T; named: Map<string, Kind>};

/** Throws the problem of an archive that breaks the spec. */
type Refuse = (problem: string) => never;

async function decode<T>(
  bytes: AsyncIterable<Uint8Array>,
  first: string,
  what: string,
  parse: Parse<T>,
): Promise<Archive<T>> {
  const refuse: Refuse = problem => {
    throw new ArchiveError(`${what} breaks the spec: ${problem}`);
  };
  const entries = readTar(bytes, what)[Symbol.asyncIterator]();
  const head = await entries.next();
  if (
    head.done === true ||
    head.value.name !== first ||
    head.value.type !== 'file'
  ) {
    return refuse(`its first entry is not the file ${first}`);
  }
  const chunks: Uint8Array[] = [];
  for await (const chunk of head.value.body) {
    chunks.push(chunk);
  }
  let json: unknown;
  try {
    json = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch (error) {
    return refuse(`${first} is not JSON: ${messageOf(error)}`);
  }
  let parsed: {value: T; named: Map<string, Kind>};
  try {
    parsed = parse(json);
  } catch (error) {
    return refuse(`${first}: ${messageOf(error)}`);
  }
  const reader = new ContentsReader(entries, first, parsed.named, refuse);
  return {json: parsed.value, contents: reader.contents()};
}

/**
 * The contents that follow the JSON, `first`, which names each of
 * `contentKinds`, by where it is in the archive: each checked as its entries
 * are read, and each one named there. Read once.
 */
class ContentsReader {
  /** The contents read, by where each is. */
  private readonly seen = new Set<string>();
  /** The entry after those read; undefined at the archive's end. */
  private next: TarEntry | undefined;

  constructor(
    private readonly entries: AsyncIterator<TarEntry>,
    private readonly first: string,
    private readonly contentKinds: ReadonlyMap<string, Kind>,
    private readonly refuse: Refuse,
  ) {}

  async *contents(): AsyncGenerator<Content> {
    await this.advance();
    while (this.next !== undefined) {
      const root = this.next;
      const {file, kind} = this.contentAt(root);
      const reading = this.contentEntries(root, kind);
      yield {file, kind, entries: keptOpen(reading)};
      for await (const _ of reading) {
        // What was not read of it, so that the next content is checked from its
        // start, and this one whole.
      }
    }
    this.checkAllSeen();
  }

  private async advance(): Promise<void> {
    const {done, value} = await this.entries.next();
    this.next = done === true ? undefined : value;
  }

  /** The content whose own entry `root` is, one named, and not read yet. */
  private contentAt(root: TarEntry): {file: string; kind: Kind} {
    const [top, file, ...rest] = root.name.split('/');
    if (top !== FILES || file === undefined || !NAME.test(file)) {
      return this.refuse(
        `${root.name} is in no content, which is at files/<name>`,
      );
    }
    if (rest.length > 0) {
      return this.refuse(
        `${root.name} is not in the content before it, whose entries are together`,
      );
    }
    if (this.seen.has(root.name)) {
      return this.refuse(`the content ${root.name} appears twice`);
    }
    this.seen.add(root.name);
    const kind = this.contentKinds.get(root.name);
    if (kind === undefined) {
      return this.refuse(`${this.first} names no content ${root.name}`);
    }
    if (root.type === 'symlink') {
      return this.refuse(`${root.name} is a symlink, which a content is not`);
    }
    if (root.type !== kind) {
      return this.refuse(
        `${root.name} is ${article(root.type)}, but ${this.first} says it is ${article(kind)}`,
      );
    }
    return {file, kind};
  }

  /** The entries of the content of `kind` whose own entry is `root`. */
  private async *contentEntries(
    root: TarEntry,
    kind: Kind,
  ): AsyncGenerator<ContentEntry> {
    const prefix = `${root.name}/`;
    const tree = new ContentTree(root.name);
    tree.add('', root.type);
    yield contentEntry(root, '');
    await this.advance();
    if (kind === 'file') return;
    while (this.next?.name.startsWith(prefix)) {
      const entry = this.next;
      const inContent = entry.name.slice(prefix.length);
      const problem = tree.add(inContent, entry.type, entry.target);
      if (problem !== undefined) this.refuse(problem);
      yield contentEntry(entry, inContent);
      await this.advance();
    }
    const problems = tree.linkProblems();
    if (problems.length > 0) this.refuse(problems.join('; '));
  }

  private checkAllSeen(): void {
    const roots = [...this.contentKinds.keys()];
    const missing = roots.filter(root => !this.seen.has(root));
    if (missing.length === 0) return;
    const them = missing.length > 1 ? 'them' : 'it';
    this.refuse(
      `${this.first} names ${missing.join(', ')}, but the archive does not hold ${them}`,
    );
  }
}

/** The archive's `entry`, as a content's, `path` where it is in it. */
function contentEntry(
  {type, mode, size, target, body}: TarEntry,
  path: string,
): ContentEntry {
  if (target === undefined) return {path, type, mode, size, body};
  return {path, type, mode, size, body, target};
}

/** `call.json`: an envelope, and each `in` and `replace` file's content. */
function callContents(json: unknown): {
  value: Envelope;
  named: Map<string, Kind>;
} {
  const envelope = readEnvelope(json);
  return {value: envelope, named: rooted(inputKinds(envelope))};
}

/** `result.json`: a report, and each output's content. */
function resultContents(json: unknown): {
  value: Report;
  named: Map<string, Kind>;
} {
  const report = readReport(json);
  return {value: report, named: rooted(outputKinds(report))};
}

/** Each content by where it is in the archive. */
function rooted(named: ReadonlyMap<string, Kind>): Map<string, Kind> {
  return new Map([...named].map(([file, kind]) => [`${FILES}/${file}`, kind]));
}
