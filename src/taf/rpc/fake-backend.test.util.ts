import {mkdtemp} from 'node:fs/promises';
import path from 'node:path';
import {Code, ConnectError} from '@connectrpc/connect';
import type {Agent, Outcome} from '../../api/index.js';
import {placesUnder} from '../../backend/index.js';
import {
  FakeBackend,
  GREET,
  greeter,
  refusal,
} from '../../rpc/fake-backend.test.util.js';
import {writeFiles} from '../../rpc/serve.test.util.js';
import {removeAll} from '../../transfer/index.js';
import {unpackCall} from '../../wire-tar/index.js';
import {unpackTaf} from '../format/bundle.js';
import {describeTaf, type Taf} from '../format/taf.js';
import {
  type AdmittedTafCall,
  admitTafCall,
  type PlacedTaf,
  type Rendered,
} from '../runner/runner.js';
import type {TafBackend} from './routes.js';

/**
 * A runner for the tests, in this process: the core's fake backend, whose
 * agents are the TAFs registered with it, built on the runner's helpers, and a
 * call may bring a TAF of its own. Each run's agent, the one the runner has,
 * runs as it is submitted, its trace first the prompt it is given.
 */
export class FakeTafBackend extends FakeBackend implements TafBackend {
  private readonly registered = new Map<string, Taf>();

  /**
   * What runs each TAF, `agent`; and where it keeps what it keeps, by default
   * the system's temporary directory.
   */
  constructor(
    private readonly agent: (
      placed: PlacedTaf,
      rendered: Rendered,
    ) => Promise<Outcome>,
    root?: string,
  ) {
    super([], root);
  }

  /** In the order of their names. */
  override async agents(): Promise<{agents: readonly Agent[]}> {
    return {
      agents: [...this.registered.keys()]
        .sort()
        .map(name => describeTaf(this.tafNamed(name), name)),
    };
  }

  override async describe(name: string): Promise<Agent> {
    return describeTaf(this.tafNamed(name), name);
  }

  override async submit(
    call: AsyncIterable<Uint8Array>,
    start: {readonly agent: string; readonly project?: string},
  ): Promise<string> {
    this.submitted.push({...start, brought: false});
    const taf = this.tafNamed(start.agent);
    return this.startTaf(start.agent, call, async () => taf);
  }

  async submitTaf(
    taf: AsyncIterable<Uint8Array>,
    call: AsyncIterable<Uint8Array>,
    start: {readonly agent: string; readonly project?: string},
  ): Promise<string> {
    this.submitted.push({...start, brought: true});
    return this.startTaf(start.agent, call, work =>
      unpackTaf(taf, path.join(work, 'taf')),
    );
  }

  async register(name: string, taf: AsyncIterable<Uint8Array>): Promise<void> {
    const work = await mkdtemp(path.join(this.root, 'tau-fake-registry-'));
    try {
      this.registered.set(name, await unpackTaf(taf, path.join(work, 'taf')));
    } catch (error) {
      await removeAll(work);
      throw refusal(error);
    }
  }

  async unregister(name: string): Promise<void> {
    this.tafNamed(name);
    this.registered.delete(name);
  }

  /**
   * Start a run of the agent `name`, the TAF `tafOf` gives once the run's
   * directory is made, for `call`.
   */
  private startTaf(
    name: string,
    call: AsyncIterable<Uint8Array>,
    tafOf: (work: string) => Promise<Taf>,
  ): Promise<string> {
    return this.start(name, async work => {
      const taf = await tafOf(work);
      let admitted: AdmittedTafCall | undefined;
      let places: {readonly [name: string]: string} = {};
      await unpackCall(call, {
        place(envelope) {
          admitted = admitTafCall(taf, envelope, name);
          places = placesUnder(path.join(work, 'files'), admitted.envelope);
          return places;
        },
      });
      const placed = (admitted as AdmittedTafCall).place(places);
      const rendered = placed.render();
      return {
        placed,
        events: [{type: 'rendered', prompt: rendered.prompt}],
        run: () => this.agent(placed, rendered),
      };
    });
  }

  private tafNamed(name: string): Taf {
    const taf = this.registered.get(name);
    if (taf === undefined) {
      throw new ConnectError(`no agent ${name}`, Code.NotFound);
    }
    return taf;
  }
}

/** {@link GREET}'s description, but its name, as a TAF's metadata has it. */
export const METADATA: Omit<Agent, 'name'> = (({name: _, ...rest}) => rest)(
  GREET,
);

/** A TAF of {@link METADATA}, `greet`, written at `root`. */
export function greetTaf(root: string): string {
  return writeFiles(root, {
    'PROMPT.md': 'Greet ${name} in ${card}, as ${style} says.\n',
    'taf.json': JSON.stringify(METADATA),
  });
}

/** The TAF of {@link greetTaf} described as the agent `name`. */
export function greet(name: string): Agent {
  return {name, ...METADATA};
}

/**
 * A runner whose agent writes the card from the style, and says how many times
 * it was asked to, keeping what it keeps at `root`.
 */
export function writer(root?: string): FakeTafBackend {
  const write = greeter();
  return new FakeTafBackend(placed => write(placed), root);
}
