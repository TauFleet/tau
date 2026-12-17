import {randomUUID} from 'node:crypto';
import {mkdtemp} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {Code, ConnectError} from '@connectrpc/connect';
import type {Agent, ListedRun, Outcome, Status, Trace} from '../api/model.js';
import {messageOf} from '../api/util.js';
import {
  type Admitted,
  admit,
  type Placed,
  placesUnder,
} from '../backend/backend.js';
import {removeAll} from '../transfer/deliver.js';
import {packResult, unpackCall} from '../wire-tar/archive.js';
import type {Backend} from './routes.js';

/**
 * A backend for the tests, in this process, built on the backend helpers: each
 * run's agent runs as it is submitted, and the run has ended once the agent has
 * and the gate is open; its result is collected again each time it is asked
 * for, so that what the agent left since shows. Its traces are its own, {@link
 * FAKE_TRACE}.
 */
export const FAKE_TRACE = 'fake-backend';

/** An agent of the fake backend: its description, and what runs it. */
export interface FakeAgent {
  readonly agent: Agent;
  run(placed: Placed): Promise<Outcome>;
}

interface Kept {
  readonly agent: string;
  readonly placed: Placed;
  readonly work: string;
  /** How the agent ended, once it did, and the gate was open. */
  outcome?: Outcome;
}

export class FakeBackend implements Backend {
  /** What started each run submitted, as it came. */
  readonly submitted: Array<{
    readonly agent: string;
    readonly project?: string;
  }> = [];
  readonly released: string[] = [];
  /**
   * What a run's end waits for, besides its agent, as a run submitted takes it.
   */
  gate: Promise<void> = Promise.resolve();
  private readonly named: ReadonlyMap<string, FakeAgent>;
  private readonly kept = new Map<string, Kept>();

  constructor(agents: readonly FakeAgent[]) {
    this.named = new Map(agents.map(agent => [agent.agent.name, agent]));
  }

  /** In the order of their names. */
  async agents(): Promise<readonly Agent[]> {
    return [...this.named.values()]
      .map(({agent}) => agent)
      .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  }

  async describe(name: string): Promise<Agent> {
    return this.agentNamed(name).agent;
  }

  async submit(
    call: AsyncIterable<Uint8Array>,
    start: {readonly agent: string; readonly project?: string},
  ): Promise<string> {
    this.submitted.push(start);
    const agent = this.agentNamed(start.agent);
    const work = await mkdtemp(path.join(os.tmpdir(), 'tau-fake-backend-'));
    let placed: Placed;
    try {
      let admitted: Admitted | undefined;
      let places: {readonly [name: string]: string} = {};
      await unpackCall(call, {
        place(envelope) {
          admitted = admit(envelope, agent.agent);
          places = placesUnder(work, admitted.envelope);
          return places;
        },
      });
      placed = (admitted as Admitted).place(places);
    } catch (error) {
      await removeAll(work);
      throw error instanceof ConnectError
        ? error
        : new ConnectError(messageOf(error), Code.InvalidArgument);
    }
    const id = `session-${randomUUID()}`;
    const kept: Kept = {agent: agent.agent.name, placed, work};
    this.kept.set(id, kept);
    void Promise.all([agent.run(placed), this.gate]).then(([outcome]) => {
      kept.outcome = outcome;
    });
    return id;
  }

  async status(id: string): Promise<Status> {
    return statusOf(this.runOf(id));
  }

  async result(id: string): ReturnType<Backend['result']> {
    const {placed, outcome} = this.runOf(id);
    if (outcome === undefined) {
      throw new ConnectError(
        `${id} has no result yet`,
        Code.FailedPrecondition,
      );
    }
    const {report, sources} = placed.collect(outcome);
    return {result: 1, archive: packResult(report, sources)};
  }

  async trace(id: string): Promise<Trace> {
    const {placed, outcome} = this.runOf(id);
    return {
      format: FAKE_TRACE,
      events: [
        {type: 'placed', files: Object.keys(placed.places)},
        ...(outcome === undefined ? [] : [{type: 'ended', ...outcome}]),
      ],
    };
  }

  async release(id: string): Promise<void> {
    const kept = this.runOf(id);
    this.kept.delete(id);
    this.released.push(id);
    await removeAll(kept.work);
  }

  async runs(): Promise<readonly ListedRun[]> {
    return [...this.kept].map(([id, kept]) => ({
      id,
      agent: kept.agent,
      status: statusOf(kept),
    }));
  }

  /** Where a run's files are placed. */
  places(id: string): {readonly [name: string]: string} {
    return this.runOf(id).placed.places;
  }

  private agentNamed(name: string): FakeAgent {
    const agent = this.named.get(name);
    if (agent === undefined) {
      throw new ConnectError(`no agent ${name}`, Code.NotFound);
    }
    return agent;
  }

  private runOf(id: string): Kept {
    const kept = this.kept.get(id);
    if (kept === undefined) {
      throw new ConnectError(`no run ${id}`, Code.NotFound);
    }
    return kept;
  }
}

function statusOf({outcome}: Kept): Status {
  if (outcome === undefined) return {state: 'running'};
  const {ok, failure} = outcome;
  return failure === undefined
    ? {state: 'ended', result: 1, ok}
    : {state: 'ended', result: 1, ok, failure};
}
