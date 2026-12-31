import {randomUUID} from 'node:crypto';
import {mkdtemp} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {readAgent} from '../api/agent.js';
import type {
  Agent,
  Job,
  Json,
  ListedRun,
  Outcome,
  Report,
  Status,
} from '../api/model.js';
import {compareText, messageOf} from '../api/util.js';
import {
  type Admitted,
  admitCall,
  type Placed,
  placesUnder,
} from '../backend/backend.js';
import type {Adaptor} from '../adaptor/adaptor.js';
import {removeAll} from '../transfer/deliver.js';
import {
  packCall,
  packResult,
  unpackCall,
  unpackResult,
} from '../wire-tar/archive.js';

/**
 * The loopback adaptor: a backend of its own, in this process, which runs the
 * agents it is given, each a function. It packs a job as a tar archive
 * (docs/spec/serialization.md), and its backend unpacks it, admitted and
 * placed with the backend's helpers, runs the agent on it, and keeps the
 * result, a tar archive too, with the run's status and its trace, in memory,
 * until the run is released; its result unpacks the archive at the caller's
 * paths. For tests, and for a program that serves its own agents to itself.
 */

/**
 * The format of the loopback backend's traces: its own events, `admitted` and
 * `ended`, and the agent's, in between.
 */
export const LOOPBACK_TRACE = 'tau-loopback';

/** A run, as a loopback agent is given it. */
export interface LoopbackRun {
  /** The call, its files at their places, and its args expanded. */
  readonly placed: Placed;
  /** Aborted when the run is released before it ended. */
  readonly signal: AbortSignal;
  /**
   * Add an event to the run's trace, after the backend's own, before its end.
   */
  readonly trace: (event: Json) => void;
}

/** An agent of the loopback backend: its description, and what runs it. */
export interface LoopbackAgent {
  readonly agent: Agent;
  /** Does the run, as it will, and says how it ended. */
  run(run: LoopbackRun): Promise<Outcome>;
}

/** What the loopback backend runs. */
export interface LoopbackOptions {
  /** Its agents, each by the name its description gives. */
  readonly agents: readonly LoopbackAgent[];
}

/** A run the loopback backend keeps until it is released. */
interface Kept {
  readonly agent: string;
  status: Status;
  readonly events: Json[];
  /** Its result's archive, once it ended. */
  archive?: Uint8Array[];
  readonly stop: AbortController;
  /** Settled once it ended, and its files are gone. */
  done: Promise<void>;
}

/** The loopback adaptor, its backend running `options.agents`. */
export function createLoopbackAdaptor(options: LoopbackOptions): Adaptor {
  const agents = agentsByName(options.agents);
  const runs = new Map<string, Kept>();
  return {
    async agents(signal) {
      signal?.throwIfAborted();
      const all = [...agents.values()].map(({agent}) => agent);
      all.sort((a, b) => compareText(a.name, b.name));
      return {agents: all, missing: []};
    },
    async describe(name, signal) {
      signal?.throwIfAborted();
      return agentNamed(agents, name).agent;
    },
    async submit(job, signal) {
      signal?.throwIfAborted();
      const agent = agentNamed(agents, job.agent);
      const {placed, work} = await takeIn(job, agent.agent);
      const id = randomUUID();
      const kept = keptOf(agent.agent.name, placed);
      runs.set(id, kept);
      kept.done = serve(agent, placed, kept, work);
      return id;
    },
    async status(id, signal) {
      signal?.throwIfAborted();
      return runOf(runs, id).status;
    },
    async result(id, targets, signal) {
      signal?.throwIfAborted();
      const {archive} = runOf(runs, id);
      if (archive === undefined) {
        throw new Error(`the run ${id} has no result yet`);
      }
      return {result: 1, report: await unpackResult(each(archive), targets)};
    },
    async trace(id, signal) {
      signal?.throwIfAborted();
      return {format: LOOPBACK_TRACE, events: [...runOf(runs, id).events]};
    },
    async release(id) {
      const run = runOf(runs, id);
      runs.delete(id);
      run.stop.abort(new Error('the run was released'));
      await run.done;
    },
    async runs(signal) {
      signal?.throwIfAborted();
      const listed = [...runs].map(([id, {agent, status}]): ListedRun => ({
        id,
        agent,
        status,
      }));
      return {runs: listed, missing: []};
    },
  };
}

/** `agents`, each by the name its description, checked, gives. */
function agentsByName(
  agents: readonly LoopbackAgent[],
): ReadonlyMap<string, LoopbackAgent> {
  const named = new Map<string, LoopbackAgent>();
  for (const given of agents) {
    const agent = readAgent(given.agent);
    if (named.has(agent.name)) {
      throw new Error(`the agent ${agent.name} is given twice`);
    }
    named.set(agent.name, {agent, run: run => given.run(run)});
  }
  return named;
}

function agentNamed(
  agents: ReadonlyMap<string, LoopbackAgent>,
  name: string,
): LoopbackAgent {
  const agent = agents.get(name);
  if (agent === undefined) throw new Error(`no agent ${name}`);
  return agent;
}

function runOf(runs: ReadonlyMap<string, Kept>, id: string): Kept {
  const run = runs.get(id);
  if (run === undefined) throw new Error(`no run ${id}`);
  return run;
}

/**
 * Take in `job`, a call of `agent`, as an archive: its files placed in a
 * directory of its own, `work`, which is removed when the call is refused.
 */
async function takeIn(
  job: Job,
  agent: Agent,
): Promise<{placed: Placed; work: string}> {
  const work = await mkdtemp(path.join(os.tmpdir(), 'tau-loopback-'));
  try {
    let admitted: Admitted | undefined;
    let places: {readonly [name: string]: string} = {};
    await unpackCall(packCall(job), {
      place(envelope) {
        admitted = admitCall(envelope, agent);
        places = placesUnder(work, admitted.envelope);
        return places;
      },
    });
    return {placed: (admitted as Admitted).place(places), work};
  } catch (error) {
    await removeAll(work);
    throw error;
  }
}

/** What is kept of a run of the agent `agent` as it starts. */
function keptOf(agent: string, placed: Placed): Kept {
  return {
    agent,
    status: {state: 'running'},
    events: [{type: 'admitted', envelope: placed.envelope as unknown as Json}],
    stop: new AbortController(),
    done: Promise.resolve(),
  };
}

/** Run `placed` with `agent`, in `work`, keeping what it gives in `kept`. */
async function serve(
  agent: LoopbackAgent,
  placed: Placed,
  kept: Kept,
  work: string,
): Promise<void> {
  let packed: Packed;
  try {
    const outcome = await outcomeOf(agent, {
      placed,
      signal: kept.stop.signal,
      trace: event => void kept.events.push(event),
    });
    packed = await pack(placed, outcome);
  } finally {
    await removeAll(work);
  }
  // Ended once its files are gone, its result kept.
  const {ok, text, failure} = packed.report;
  if (failure === undefined) {
    kept.events.push({type: 'ended', ok, text});
    kept.status = {state: 'ended', result: 1, ok};
  } else {
    kept.events.push({type: 'ended', ok, text, failure});
    kept.status = {state: 'ended', result: 1, ok, failure};
  }
  kept.archive = packed.archive;
}

/** How `agent` ended `run`: failed, if it threw, or the run was stopped. */
async function outcomeOf(
  agent: LoopbackAgent,
  run: LoopbackRun,
): Promise<Outcome> {
  try {
    const outcome = await agent.run(run);
    if (!run.signal.aborted) return outcome;
    return {ok: false, text: outcome.text, failure: 'the run was stopped'};
  } catch (error) {
    const failure = `the agent failed: ${messageOf(error)}`;
    return {ok: false, text: '', failure};
  }
}

/** A run's report, and its result's archive. */
interface Packed {
  readonly report: Report;
  readonly archive: Uint8Array[];
}

/**
 * The result of the run `placed`, which ended as `outcome` says: failed, giving
 * nothing back, when its outputs cannot be read.
 */
async function pack(placed: Placed, outcome: Outcome): Promise<Packed> {
  const {report, sources} = placed.collect(outcome);
  try {
    return {report, archive: await gather(packResult(report, sources))};
  } catch (error) {
    const failed: Report = {
      ok: false,
      text: outcome.text,
      failure: `its outputs could not be read: ${messageOf(error)}`,
      outputs: {},
    };
    return {report: failed, archive: await gather(packResult(failed, {}))};
  }
}

/** Each of `chunks`, as an archive is read. */
async function* each(
  chunks: readonly Uint8Array[],
): AsyncGenerator<Uint8Array> {
  yield* chunks;
}

/** All `chunks`, read. */
async function gather(
  chunks: AsyncIterable<Uint8Array>,
): Promise<Uint8Array[]> {
  const all: Uint8Array[] = [];
  for await (const chunk of chunks) {
    all.push(chunk);
  }
  return all;
}
