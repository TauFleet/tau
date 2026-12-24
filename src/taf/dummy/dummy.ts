import {randomUUID} from 'node:crypto';
import {createReadStream, createWriteStream} from 'node:fs';
import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rename,
  rm,
  writeFile,
} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {pipeline} from 'node:stream/promises';
import {
  AGENT_NAME,
  type Agent,
  type Json,
  type ListedRun,
  type Outcome,
  type Status,
  type Trace,
} from '../../api/index.js';
import {placesUnder} from '../../backend/index.js';
import {removeAll} from '../../transfer/index.js';
import {
  packCall,
  packResult,
  unpackCall,
  unpackResult,
} from '../../wire-tar/index.js';
import type {Adaptor} from '../../adaptor/index.js';
import type {TafAdaptor} from '../adaptor/adaptor.js';
import {packTaf, unpackTaf} from '../format/bundle.js';
import {describeTaf, loadTaf, type Taf} from '../format/taf.js';
import {notAgentName} from '../../api/model.js';
import {messageOf} from '../../api/util.js';
import {
  type AdmittedTaf,
  admitTaf,
  type PlacedTaf,
  type Rendered,
} from '../runner/runner.js';

/**
 * The dummy adaptor: a loopback to a dummy runner of its own, in this process,
 * which keeps what it keeps on the file system, so that another process finds
 * it. It runs TAFs alone: those a call brings, and those registered with it,
 * each its agent of a name. It packs a job as tar archives, the TAF's and the
 * call's (docs/spec/serialization.md), and the dummy runner unpacks them with
 * the runner's helpers, runs a dummy agent, and keeps the result, a tar
 * archive too, with the run's status and its trace beside it, until the run is
 * released; its result unpacks the archive at the caller's paths. A run ends,
 * with its one result, before `submit` gives its id.
 */

/**
 * The format of the dummy runner's traces: its own events, `admitted`,
 * `rendered` and `ended`, and the agent's, in between.
 */
export const DUMMY_TRACE = 'tau-dummy';

/** A run, as the dummy agent is given it. */
export interface DummyRun {
  readonly placed: PlacedTaf;
  readonly rendered: Rendered;
  readonly signal: AbortSignal;
  /**
   * Add an event to the run's trace, after the runner's own, before its end.
   */
  readonly trace: (event: Json) => void;
}

/** The dummy agent: does the run, as it will, and says how it ended. */
export type DummyAgent = (run: DummyRun) => Promise<Outcome>;

/** How the dummy runner runs: its agent, and where it keeps what it keeps. */
export interface DummyOptions {
  /** By default {@link echoAgent}. */
  readonly agent?: DummyAgent;
  /**
   * Where the dummy runner keeps the TAFs registered with it, `agents/`, and
   * its runs, `runs/`; by default under the system's temporary directory.
   */
  readonly state?: string;
}

/**
 * An agent that does nothing but leave something where the call asks it to, an
 * empty file or directory at each `out` file's place, and gives back the
 * prompt, rendered, as its final text.
 */
export async function echoAgent({
  placed,
  rendered,
}: DummyRun): Promise<Outcome> {
  for (const [name, {mode, kind}] of Object.entries(placed.envelope.files)) {
    if (mode !== 'out') continue;
    const place = placed.places[name] as string;
    if (kind === 'dir') {
      await mkdir(place, {recursive: true});
    } else {
      await writeFile(place, '', {flag: 'a'});
    }
  }
  return {ok: true, text: rendered.prompt};
}

/** What the dummy runner keeps of a run beside its result's archive. */
interface About {
  readonly agent: string;
  readonly status: Status;
  readonly trace: Trace;
}

/**
 * The dummy adaptor, its runner running `options.agent`: tau's adaptor to it,
 * and its TAF adaptor.
 */
export function createDummyAdaptor(
  options: DummyOptions = {},
): Adaptor & TafAdaptor {
  const {agent: dummy = echoAgent} = options;
  const state =
    options.state ?? path.join(os.tmpdir(), `tau-dummy-${os.userInfo().uid}`);
  const agents = path.join(state, 'agents');
  const spool = path.join(state, 'runs');
  /** Where the TAF registered as `name` is. */
  const registered = (name: string): string => {
    if (!AGENT_NAME.test(name)) {
      throw new Error(notAgentName(name));
    }
    return path.join(agents, name);
  };
  /** The TAF registered as `name`. */
  const tafNamed = (name: string): Taf => {
    let taf: Taf;
    try {
      taf = loadTaf(registered(name));
    } catch (error) {
      throw new Error(`no agent ${name}`, {cause: error});
    }
    return taf;
  };
  const kept = (id: string, extension: 'tar' | 'json'): string => {
    if (!/^[0-9a-f-]+$/u.test(id)) throw new Error(`no run ${id}`);
    return path.join(spool, `${id}.${extension}`);
  };
  const about = async (id: string): Promise<About> => {
    const text = await readFile(kept(id, 'json'), 'utf8').catch(
      () => undefined,
    );
    if (text === undefined) throw new Error(`no run ${id}`);
    return JSON.parse(text) as About;
  };
  /** Write `content` to `file` whole, or not at all. */
  const keep = async (
    file: string,
    content: AsyncIterable<Uint8Array> | string,
  ): Promise<void> => {
    const partial = `${file}.${randomUUID()}.part`;
    if (typeof content === 'string') {
      await writeFile(partial, content, {mode: 0o600});
    } else {
      await pipeline(content, createWriteStream(partial, {mode: 0o600}));
    }
    await rename(partial, file);
  };

  /**
   * The dummy runner: takes in a call's archive, of the TAF `taf` gives, once
   * the run's directory is made, as the agent `name`; runs it; and keeps its
   * result's.
   */
  const serve = async (
    name: string,
    taf: (work: string) => Promise<Taf>,
    call: AsyncIterable<Uint8Array>,
    signal: AbortSignal,
  ): Promise<string> => {
    const id = randomUUID();
    const work = await mkdtemp(path.join(os.tmpdir(), 'tau-dummy-run-'));
    try {
      const loaded = await taf(work);
      let admitted: AdmittedTaf | undefined;
      let places: {readonly [name: string]: string} = {};
      await unpackCall(call, {
        place(envelope) {
          admitted = admitTaf(loaded, envelope, name);
          places = placesUnder(path.join(work, 'files'), admitted.envelope);
          return places;
        },
      });
      const placed = (admitted as AdmittedTaf).place(places);
      const rendered = placed.render();
      const events: Json[] = [
        {type: 'admitted', envelope: placed.envelope as unknown as Json},
        {type: 'rendered', prompt: rendered.prompt},
      ];
      let outcome: Outcome;
      try {
        outcome = await dummy({
          placed,
          rendered,
          signal,
          trace: event => events.push(event),
        });
        if (signal.aborted) {
          outcome = {
            ok: false,
            text: outcome.text,
            failure: 'the run was stopped',
          };
        }
      } catch (error) {
        outcome = {
          ok: false,
          text: '',
          failure: `the agent failed: ${messageOf(error)}`,
        };
      }
      const {report, sources} = placed.collect(outcome);
      const {ok, text, failure} = report;
      events.push(
        failure === undefined
          ? {type: 'ended', ok, text}
          : {type: 'ended', ok, text, failure},
      );
      const status: Status =
        failure === undefined
          ? {state: 'ended', result: 1, ok}
          : {state: 'ended', result: 1, ok, failure};
      await mkdir(spool, {recursive: true, mode: 0o700});
      await keep(kept(id, 'tar'), packResult(report, sources));
      const record: About = {
        agent: name,
        status,
        trace: {format: DUMMY_TRACE, events},
      };
      await keep(kept(id, 'json'), JSON.stringify(record));
    } finally {
      await removeAll(work);
    }
    return id;
  };

  return {
    async agents(signal) {
      signal?.throwIfAborted();
      const names = await readdir(agents).catch(() => []);
      return {
        agents: names
          .filter(name => AGENT_NAME.test(name))
          .sort()
          .map(name => describeTaf(tafNamed(name), name)),
        missing: [],
      };
    },
    async describe(name, signal): Promise<Agent> {
      signal?.throwIfAborted();
      return describeTaf(tafNamed(name), name);
    },
    async submit(job, signal) {
      signal?.throwIfAborted();
      const taf = tafNamed(job.agent);
      return serve(
        job.agent,
        async () => taf,
        packCall(job),
        signal ?? new AbortController().signal,
      );
    },
    async submitTaf(job, signal) {
      signal?.throwIfAborted();
      return serve(
        job.agent,
        work => unpackTaf(packTaf(job.taf), path.join(work, 'taf')),
        packCall(job),
        signal ?? new AbortController().signal,
      );
    },
    async status(id, signal) {
      signal?.throwIfAborted();
      return (await about(id)).status;
    },
    async result(id, targets, signal) {
      signal?.throwIfAborted();
      // Every run has ended by now, with its one result.
      await about(id);
      return {
        result: 1,
        report: await unpackResult(createReadStream(kept(id, 'tar')), targets),
      };
    },
    async trace(id, signal) {
      signal?.throwIfAborted();
      return (await about(id)).trace;
    },
    async release(id) {
      // Every run has ended by now: there is nothing to stop.
      await rm(kept(id, 'json'), {force: true});
      await rm(kept(id, 'tar'), {force: true});
    },
    async runs(signal) {
      signal?.throwIfAborted();
      const files = await readdir(spool).catch(() => []);
      const listed: ListedRun[] = [];
      for (const file of files.filter(name => name.endsWith('.json')).sort()) {
        const id = file.slice(0, -'.json'.length);
        const {agent, status} = await about(id).catch(() => ({
          agent: '',
          status: undefined,
        }));
        // A run released as it was listed is no longer known.
        if (status !== undefined) listed.push({id, agent, status});
      }
      return {runs: listed, missing: []};
    },
    async register(name, taf, signal) {
      signal?.throwIfAborted();
      const at = registered(name);
      await mkdir(agents, {recursive: true, mode: 0o700});
      const staged = await mkdtemp(path.join(agents, '.registering-'));
      try {
        await unpackTaf(packTaf(taf), path.join(staged, 'taf'));
        await rm(at, {recursive: true, force: true});
        await rename(path.join(staged, 'taf'), at);
      } finally {
        await removeAll(staged);
      }
    },
    async unregister(name, signal) {
      signal?.throwIfAborted();
      tafNamed(name);
      await removeAll(registered(name));
    },
  };
}
