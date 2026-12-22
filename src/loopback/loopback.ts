import {randomUUID} from 'node:crypto';
import {mkdtemp} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {readAgent} from '../api/agent.js';
import type {
  Agent,
  Json,
  ListedRun,
  Outcome,
  Report,
  Status,
} from '../api/model.js';
import {messageOf} from '../api/util.js';
import {
  type Admitted,
  admit,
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
  const agents = new Map<string, LoopbackAgent>();
  for (const given of options.agents) {
    const agent = readAgent(given.agent);
    if (agents.has(agent.name)) {
      throw new Error(`the agent ${agent.name} is given twice`);
    }
    agents.set(agent.name, {agent, run: run => given.run(run)});
  }
  const runs = new Map<string, Kept>();
  const known = (id: string): Kept => {
    const run = runs.get(id);
    if (run === undefined) throw new Error(`no run ${id}`);
    return run;
  };
  const agentNamed = (name: string): LoopbackAgent => {
    const agent = agents.get(name);
    if (agent === undefined) throw new Error(`no agent ${name}`);
    return agent;
  };

  /** Run `placed` with `agent`, in `work`, keeping what it gives in `kept`. */
  const serve = async (
    agent: LoopbackAgent,
    placed: Placed,
    kept: Kept,
    work: string,
  ): Promise<void> => {
    const {signal} = kept.stop;
    let archive: Uint8Array[];
    let report: Report;
    try {
      let outcome: Outcome;
      try {
        outcome = await agent.run({
          placed,
          signal,
          trace: event => void kept.events.push(event),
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
      let collected = placed.collect(outcome);
      try {
        archive = await gather(packResult(collected.report, collected.sources));
      } catch (error) {
        collected = {
          report: {
            ok: false,
            text: outcome.text,
            failure: `its outputs could not be read: ${messageOf(error)}`,
            outputs: {},
          },
          sources: {},
        };
        archive = await gather(packResult(collected.report, {}));
      }
      report = collected.report;
    } finally {
      await removeAll(work);
    }
    // Ended once its files are gone, its result kept.
    const {ok, text, failure} = report;
    kept.events.push(
      failure === undefined
        ? {type: 'ended', ok, text}
        : {type: 'ended', ok, text, failure},
    );
    kept.archive = archive;
    kept.status =
      failure === undefined
        ? {state: 'ended', result: 1, ok}
        : {state: 'ended', result: 1, ok, failure};
  };

  return {
    async agents(signal) {
      signal?.throwIfAborted();
      return {
        agents: [...agents.values()]
          .map(({agent}) => agent)
          .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0)),
        missing: [],
      };
    },
    async describe(name, signal) {
      signal?.throwIfAborted();
      return agentNamed(name).agent;
    },
    async submit(job, signal) {
      signal?.throwIfAborted();
      const agent = agentNamed(job.agent);
      const work = await mkdtemp(path.join(os.tmpdir(), 'tau-loopback-'));
      let placed: Placed;
      try {
        let admitted: Admitted | undefined;
        let places: {readonly [name: string]: string} = {};
        await unpackCall(packCall(job), {
          place(envelope) {
            admitted = admit(envelope, agent.agent);
            places = placesUnder(work, admitted.envelope);
            return places;
          },
        });
        placed = (admitted as Admitted).place(places);
      } catch (error) {
        await removeAll(work);
        throw error;
      }
      const id = randomUUID();
      const stop = new AbortController();
      const events: Json[] = [
        {type: 'admitted', envelope: placed.envelope as unknown as Json},
      ];
      const kept: Kept = {
        agent: agent.agent.name,
        status: {state: 'running'},
        events,
        stop,
        done: Promise.resolve(),
      };
      runs.set(id, kept);
      kept.done = serve(agent, placed, kept, work);
      return id;
    },
    async status(id, signal) {
      signal?.throwIfAborted();
      return known(id).status;
    },
    async result(id, targets, signal) {
      signal?.throwIfAborted();
      const {archive} = known(id);
      if (archive === undefined) {
        throw new Error(`the run ${id} has no result yet`);
      }
      return {
        result: 1,
        report: await unpackResult(
          (async function* () {
            yield* archive;
          })(),
          targets,
        ),
      };
    },
    async trace(id, signal) {
      signal?.throwIfAborted();
      return {format: LOOPBACK_TRACE, events: [...known(id).events]};
    },
    async release(id) {
      const run = known(id);
      runs.delete(id);
      run.stop.abort(new Error('the run was released'));
      await run.done;
    },
    async runs(signal) {
      signal?.throwIfAborted();
      return {
        runs: [...runs].map(([id, {agent, status}]): ListedRun => ({
          id,
          agent,
          status,
        })),
        missing: [],
      };
    },
  };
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
