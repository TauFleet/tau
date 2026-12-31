import {randomUUID} from 'node:crypto';
import {mkdir, mkdtemp, writeFile} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type {
  Agent,
  Job,
  Json,
  Outcome,
  Report,
  Status,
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
import {describeTaf, type Taf} from '../format/taf.js';
import {messageOf} from '../../api/util.js';
import {
  type AdmittedTafCall,
  admitTafCall,
  type PlacedTaf,
  type Rendered,
} from '../runner/runner.js';
import {Registry} from './registry.js';
import {Spool} from './spool.js';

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
  const registry = new Registry(path.join(state, 'agents'));
  const spool = new Spool(path.join(state, 'runs'));
  return {
    async agents(signal) {
      signal?.throwIfAborted();
      return {agents: await registry.agents(), missing: []};
    },
    async describe(name, signal): Promise<Agent> {
      signal?.throwIfAborted();
      return describeTaf(registry.taf(name), name);
    },
    async submit(job, signal) {
      signal?.throwIfAborted();
      const taf = registry.taf(job.agent);
      return serve(spool, dummy, job, async () => taf, signal);
    },
    async submitTaf(job, signal) {
      signal?.throwIfAborted();
      const unpacked = (work: string): Promise<Taf> =>
        unpackTaf(packTaf(job.taf), path.join(work, 'taf'));
      return serve(spool, dummy, job, unpacked, signal);
    },
    async status(id, signal) {
      signal?.throwIfAborted();
      const {status} = await spool.about(id);
      return status;
    },
    async result(id, targets, signal) {
      signal?.throwIfAborted();
      // Every run has ended by now, with its one result.
      await spool.about(id);
      return {result: 1, report: await unpackResult(spool.read(id), targets)};
    },
    async trace(id, signal) {
      signal?.throwIfAborted();
      const {trace} = await spool.about(id);
      return trace;
    },
    // Every run has ended by now: there is nothing to stop.
    release: id => spool.drop(id),
    async runs(signal) {
      signal?.throwIfAborted();
      return {runs: await spool.runs(), missing: []};
    },
    async register(name, taf, signal) {
      signal?.throwIfAborted();
      await registry.register(name, taf);
    },
    async unregister(name, signal) {
      signal?.throwIfAborted();
      await registry.unregister(name);
    },
  };
}

/**
 * The dummy runner: takes in the archive of `job`'s call, of the TAF `taf`
 * gives, once the run's directory is made, as the agent the job names; has
 * `dummy` run it; and keeps its result's archive in `spool`. Gives the run's
 * id.
 */
async function serve(
  spool: Spool,
  dummy: DummyAgent,
  job: Job,
  taf: (work: string) => Promise<Taf>,
  signal: AbortSignal = new AbortController().signal,
): Promise<string> {
  const id = randomUUID();
  const work = await mkdtemp(path.join(os.tmpdir(), 'tau-dummy-run-'));
  try {
    const placed = await takeIn(job, await taf(work), path.join(work, 'files'));
    const rendered = placed.render();
    const events: Json[] = [
      {type: 'admitted', envelope: placed.envelope as unknown as Json},
      {type: 'rendered', prompt: rendered.prompt},
    ];
    const outcome = await outcomeOf(dummy, {
      placed,
      rendered,
      signal,
      trace: event => void events.push(event),
    });
    const {report, sources} = placed.collect(outcome);
    events.push(endedEvent(report));
    await spool.keep(id, packResult(report, sources), {
      agent: job.agent,
      status: endedStatus(report),
      trace: {format: DUMMY_TRACE, events},
    });
  } finally {
    await removeAll(work);
  }
  return id;
}

/** Take in the archive of `job`'s call, of `taf`, its files placed in `dir`. */
async function takeIn(job: Job, taf: Taf, dir: string): Promise<PlacedTaf> {
  let admitted: AdmittedTafCall | undefined;
  let places: {readonly [name: string]: string} = {};
  await unpackCall(packCall(job), {
    place(envelope) {
      admitted = admitTafCall(taf, envelope, job.agent);
      places = placesUnder(dir, admitted.envelope);
      return places;
    },
  });
  return (admitted as AdmittedTafCall).place(places);
}

/** How `agent` ended `run`: failed, if it threw, or the run was stopped. */
async function outcomeOf(agent: DummyAgent, run: DummyRun): Promise<Outcome> {
  try {
    const outcome = await agent(run);
    if (!run.signal.aborted) return outcome;
    return {ok: false, text: outcome.text, failure: 'the run was stopped'};
  } catch (error) {
    const failure = `the agent failed: ${messageOf(error)}`;
    return {ok: false, text: '', failure};
  }
}

/** The last event of the trace of a run that ended with `report`. */
function endedEvent({ok, text, failure}: Report): Json {
  return failure === undefined
    ? {type: 'ended', ok, text}
    : {type: 'ended', ok, text, failure};
}

/** The status of a run that ended with `report`. */
function endedStatus({ok, failure}: Report): Status {
  return failure === undefined
    ? {state: 'ended', result: 1, ok}
    : {state: 'ended', result: 1, ok, failure};
}
