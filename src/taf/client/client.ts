import path from 'node:path';
import type {Agent, Call, ResolvedCall} from '../../api/index.js';
import type {
  AbortOptions,
  AdaptorOptions,
  Brought,
  CheckOptions,
  Result,
  RunOptions,
  TauClient,
  TauRun,
} from '../../client/index.js';
import type {TafAdaptor} from '../adaptor/index.js';
import {checkTafCall, describeTaf, loadTaf} from '../format/taf.js';

/**
 * The TAF client (docs/spec/client.md#the-taf-client): it runs TAFs by their
 * directories, each read where the caller is and brought to tau's client,
 * which checks the call and has the run; and registers them with a backend,
 * each as its agent of a name, which tau's client then calls.
 */

/** What a TAF client is built on. */
export interface TafClientOptions {
  /** tau's client, which the runs are of. */
  readonly client: TauClient;
  /**
   * The TAF adaptors, each to the backend that `client` has an adaptor to by
   * the same name.
   */
  readonly adaptors: {readonly [name: string]: TafAdaptor};
  /**
   * The adaptor a verb goes through when it names none; by default the first.
   */
  readonly adaptor?: string;
}

/** How a TAF is registered. */
export interface RegisterOptions extends AdaptorOptions {
  /**
   * The name of the agent it is to be; by default the base name of its
   * directory.
   */
  readonly name?: string;
}

/** The TAF client, as {@link createTafClient} gives it. */
export interface TafClient {
  /**
   * The TAF at `dir` described, as its run is: what a call of it takes; no
   * backend is asked.
   * @throws when the TAF breaks the spec.
   */
  describe(dir: string, options?: AbortOptions): Promise<Agent>;
  /**
   * `call` of the TAF at `dir`, resolved and checked as `TauClient.check` does,
   * no backend asked.
   */
  check(dir: string, call: Call, options?: CheckOptions): Promise<ResolvedCall>;
  /**
   * Start a run of the TAF at `dir`, which goes with `call`, as
   * `TauClient.start` does.
   */
  start(dir: string, call: Call, options?: CheckOptions): Promise<TauRun>;
  /**
   * Start a run of the TAF at `dir`, finish it and release it, as
   * `TauClient.run` does.
   */
  run(dir: string, call: Call, options?: RunOptions): Promise<Result>;
  /**
   * Have the backend keep the TAF at `dir` as its agent `options.name`, by
   * default the base name of its directory, replacing a TAF it kept by that
   * name.
   * @returns the agent, described.
   */
  register(dir: string, options?: RegisterOptions): Promise<Agent>;
  /** Have the backend drop the TAF it keeps as its agent `name`. */
  unregister(name: string, options?: AdaptorOptions): Promise<void>;
}

/** A TAF client on `options.client`. */
export function createTafClient(options: TafClientOptions): TafClient {
  const {client, adaptors} = options;
  const fallback = options.adaptor ?? Object.keys(adaptors)[0];
  /** The TAF adaptor `name`, or the default, with its name. */
  const adaptorOf = (
    name = fallback,
  ): {readonly name: string; readonly adaptor: TafAdaptor} => {
    const adaptor = name === undefined ? undefined : adaptors[name];
    if (name === undefined || adaptor === undefined) {
      throw new Error(`the adaptor ${String(name)} runs no TAFs`);
    }
    return {name, adaptor};
  };
  /** The TAF at `dir`, as a caller brings it to tau's client, by `adaptor`. */
  const brought = (dir: string, adaptor: TafAdaptor): Brought => {
    const taf = loadTaf(dir);
    return {
      agent: describeTaf(taf),
      check: checkTafCall,
      submit: (job, signal) => adaptor.submitTaf({...job, taf}, signal),
    };
  };
  return {
    async describe(dir, {signal} = {}) {
      signal?.throwIfAborted();
      return describeTaf(loadTaf(dir));
    },
    async check(dir, call, options) {
      return client.check(
        {agent: describeTaf(loadTaf(dir)), check: checkTafCall},
        call,
        options,
      );
    },
    async start(dir, call, options = {}) {
      const {name, adaptor} = adaptorOf(options.adaptor);
      return client.start(brought(dir, adaptor), call, {
        ...options,
        adaptor: name,
      });
    },
    async run(dir, call, options = {}) {
      const {name, adaptor} = adaptorOf(options.adaptor);
      return client.run(brought(dir, adaptor), call, {
        ...options,
        adaptor: name,
      });
    },
    async register(dir, {name, adaptor: named, signal} = {}) {
      signal?.throwIfAborted();
      const {adaptor} = adaptorOf(named);
      const taf = loadTaf(dir);
      const agent = describeTaf(taf, name ?? path.basename(taf.dir));
      await adaptor.register(agent.name, taf, signal);
      return agent;
    },
    async unregister(name, {adaptor: named, signal} = {}) {
      signal?.throwIfAborted();
      await adaptorOf(named).adaptor.unregister(name, signal);
    },
  };
}
