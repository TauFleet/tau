import {randomUUID} from 'node:crypto';
import {readFileSync, writeFileSync} from 'node:fs';
import {mkdtemp} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {Code, ConnectError} from '@connectrpc/connect';
import type {
  Agent,
  Json,
  ListedRun,
  Outcome,
  Status,
  Trace,
} from '../api/model.js';
import {messageOf} from '../api/util.js';
import {
  type Admitted,
  admit,
  type Placed,
  placesUnder,
} from '../backend/backend.js';
import {removeAll} from '../transfer/deliver.js';
import {packResult, unpackCall} from '../wire-tar/archive.js';
import {writeFiles} from './serve.test.util.js';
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

/** A run whose files the fake backend placed, before its agent runs. */
export interface Started {
  readonly placed: Placed;
  /** Its trace's events before the agent ends. */
  readonly events: readonly Json[];
  /** Run its agent. */
  run(): Promise<Outcome>;
}

interface Kept {
  readonly agent: string;
  readonly placed: Placed;
  readonly events: readonly Json[];
  readonly work: string;
  /** How the agent ended, once it did, and the gate was open. */
  outcome?: Outcome;
}

export class FakeBackend implements Backend {
  /**
   * What started each run submitted, as it came, and, for a backend that runs
   * TAFs, whether its call brought its TAF.
   */
  readonly submitted: Array<{
    readonly agent: string;
    readonly project?: string;
    readonly brought?: boolean;
  }> = [];
  readonly released: string[] = [];
  /**
   * What a run's end waits for, besides its agent, as a run submitted takes it.
   */
  gate: Promise<void> = Promise.resolve();
  private readonly named: ReadonlyMap<string, FakeAgent>;
  private readonly kept = new Map<string, Kept>();

  /**
   * Its agents; and where it keeps what it keeps, by default the system's
   * temporary directory.
   */
  constructor(
    agents: readonly FakeAgent[],
    protected readonly root: string = os.tmpdir(),
  ) {
    this.named = new Map(agents.map(agent => [agent.agent.name, agent]));
  }

  /** In the order of their names. */
  async agents(): Promise<{agents: readonly Agent[]}> {
    return {
      agents: [...this.named.values()]
        .map(({agent}) => agent)
        .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0)),
    };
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
    return this.start(start.agent, async work => {
      let admitted: Admitted | undefined;
      let places: {readonly [name: string]: string} = {};
      await unpackCall(call, {
        place(envelope) {
          admitted = admit(envelope, agent.agent);
          places = placesUnder(work, admitted.envelope);
          return places;
        },
      });
      const placed = (admitted as Admitted).place(places);
      return {
        placed,
        events: [{type: 'placed', files: Object.keys(placed.places)}],
        run: () => agent.run(placed),
      };
    });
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
    const {events, outcome} = this.runOf(id);
    return {
      format: FAKE_TRACE,
      events: [
        ...events,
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

  async runs(): Promise<{runs: readonly ListedRun[]}> {
    return {
      runs: [...this.kept].map(([id, kept]) => ({
        id,
        agent: kept.agent,
        status: statusOf(kept),
      })),
    };
  }

  /** Where a run's files are placed. */
  places(id: string): {readonly [name: string]: string} {
    return this.runOf(id).placed.places;
  }

  /**
   * Start a run of the agent `name`, which `placing` places in a directory of
   * its own, refused, as {@link refusal} has it, for what it throws; gives its
   * id.
   */
  protected async start(
    name: string,
    placing: (work: string) => Promise<Started>,
  ): Promise<string> {
    const work = await mkdtemp(path.join(this.root, 'tau-fake-backend-'));
    let started: Started;
    try {
      started = await placing(work);
    } catch (error) {
      await removeAll(work);
      throw refusal(error);
    }
    const id = `session-${randomUUID()}`;
    const kept: Kept = {
      agent: name,
      placed: started.placed,
      events: started.events,
      work,
    };
    this.kept.set(id, kept);
    void Promise.all([started.run(), this.gate]).then(([outcome]) => {
      kept.outcome = outcome;
    });
    return id;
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

/** `error` as the backend's refusal of what it was sent. */
export function refusal(error: unknown): ConnectError {
  return error instanceof ConnectError
    ? error
    : new ConnectError(messageOf(error), Code.InvalidArgument);
}

function statusOf({outcome}: Kept): Status {
  if (outcome === undefined) return {state: 'running'};
  const {ok, failure} = outcome;
  return failure === undefined
    ? {state: 'ended', result: 1, ok}
    : {state: 'ended', result: 1, ok, failure};
}

/** An agent that writes a greeting card in the style it is given. */
export const GREET: Agent = {
  name: 'greet',
  description: 'Write a greeting card.',
  files: {
    style: {kind: 'file', mode: 'in', description: 'How.'},
    card: {kind: 'file', mode: 'out', description: 'The card.'},
  },
  args: {
    type: 'object',
    properties: {name: {type: 'string'}},
    required: ['name'],
  },
};

/** A call of {@link GREET}, from a caller's folder {@link home} made. */
export const CALL = {
  files: {style: 'style.md', card: 'card.txt'},
  args: {name: 'Ana'},
};

/** A caller's folder, `root`, with its style. */
export function home(root: string): string {
  return writeFiles(root, {'style.md': 'warmly\n'});
}

/**
 * What runs {@link GREET}: it writes the card from the style, for the name the
 * args give, saying how many times it was asked to.
 */
export function greeter(): (placed: Placed) => Promise<Outcome> {
  let written = 0;
  return async ({places, args}) => {
    const style = readFileSync(places.style as string, 'utf8');
    writeFileSync(
      places.card as string,
      `Hello, ${args.name as string}, ${style.trim()}. (${++written})\n`,
    );
    return {ok: true, text: `Wrote ${written}.`};
  };
}
