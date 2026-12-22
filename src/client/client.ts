import path from 'node:path';
import {
  type Agent,
  type AgentList,
  type Call,
  type CallFile,
  type CallPaths,
  checkInputs,
  checkReportTargets,
  checkTargets,
  kindAt,
  type RunList,
  type Outcome,
  type ResolvedCall,
  resolveCall,
  type Status,
  type Targets,
  type Trace,
} from '../api/index.js';
import {type Adaptor, BackendUnreachable} from '../adaptor/index.js';
import type {TafAdaptor} from '../taf/adaptor/adaptor.js';
import {
  checkTafCall,
  describeTaf,
  loadTaf,
  type Taf,
} from '../taf/format/taf.js';
import {messageOf} from '../api/util.js';

/**
 * The client (docs/spec/client.md): it lists and describes the agents of a
 * backend, and reads TAFs where the caller is; checks a caller's call of an
 * agent or a TAF where the caller is, against its description and the
 * caller's paths; and hands the run to an adaptor, which carries it to its
 * backend, with the TAF, and puts what comes back at the caller's paths. It
 * registers TAFs with a backend, each as its agent of a name. Every adaptor is
 * injected; none is loaded by name.
 */

/**
 * What a run is of: an agent of the backend's, by its name; or a TAF, by its
 * directory, which goes with the call.
 */
export type AgentRef = string | {readonly taf: string};

/** What a client is built on: its adaptors. */
export interface ClientOptions {
  /**
   * The adaptors a verb may go through, by name: tau's adaptors, or TAF
   * adaptors, which run TAFs too.
   */
  readonly adaptors: {readonly [name: string]: Adaptor | TafAdaptor};
  /**
   * The adaptor a verb goes through when it names none; by default the first.
   */
  readonly adaptor?: string;
}

/** What may stop a verb that does not end at once. */
export interface AbortOptions {
  /** Aborting it stops the verb, which throws its reason. */
  readonly signal?: AbortSignal;
}

/** Which backend a verb asks. */
export interface AdaptorOptions extends AbortOptions {
  /** The adaptor to the backend, by name. */
  readonly adaptor?: string;
}

/** How a call is checked. */
export interface CheckOptions extends AdaptorOptions {
  /** What the call's paths are relative to; by default `process.cwd()`. */
  readonly cwd?: string;
}

/** Where a run's result is put (docs/spec/client.md#later-results). */
export interface ResultOptions extends AbortOptions {
  /**
   * The caller's path of each `out` and `replace` file whose output it wants,
   * by the file's name, relative to `cwd`; by default those the run holds, its
   * call's.
   */
  readonly targets?: {readonly [name: string]: string};
  /** What `targets` are relative to; by default `process.cwd()`. */
  readonly cwd?: string;
}

/** What is told while a verb waits for a backend that cannot be reached. */
export interface WaitOptions {
  /**
   * Told why the backend cannot be reached, once each time it is lost, while
   * the verb asks it again until it answers.
   */
  readonly unreachable?: (error: BackendUnreachable) => void;
}

/** How a run is waited for, and where its result is put. */
export interface FinishOptions extends ResultOptions, WaitOptions {}

/** How a run is started, finished and released, at once. */
export interface RunOptions extends CheckOptions, WaitOptions {
  /**
   * Given the run's trace once it finished, before it is released; what it
   * throws, the run throws, released.
   */
  readonly trace?: (trace: Trace) => void | Promise<void>;
}

/** How a TAF is registered. */
export interface RegisterOptions extends AdaptorOptions {
  /**
   * The name of the agent it is to be; by default the base name of its
   * directory.
   */
  readonly name?: string;
}

/**
 * A run's result, as the client put its outputs at the caller's paths: how it
 * ended, and its number, as the run's status counts them, from 1.
 */
export interface Result extends Outcome {
  readonly result: number;
}

/**
 * A run the client started, as {@link TauClient.start} and
 * {@link TauClient.hydrate} give it, until it is released; then each of its
 * verbs throws.
 */
export interface TauRun {
  /**
   * Its id, `<adaptor>:<the adaptor's id>`, all another process needs of it,
   * which {@link TauClient.hydrate} gives it again from.
   */
  readonly id: string;
  /**
   * Where it is, at once: running, or ended, with its latest result's number
   * and how that result ended.
   */
  status(options?: AbortOptions): Promise<Status>;
  /**
   * Put the outputs of its latest result at `options.targets`, those alone,
   * and give the result, at once. Throws while it has no result yet, and,
   * putting nothing, for targets that do not lie in a directory that exists,
   * or that the result gives nothing back for, when the run succeeded. The run
   * is kept: asking again gives the latest result, which need not be the same,
   * and puts its outputs again.
   */
  result(options?: ResultOptions): Promise<Result>;
  /**
   * What its agent did so far, in its backend's format, for a person to look
   * into.
   */
  trace(options?: AbortOptions): Promise<Trace>;
  /**
   * Wait for it to have a result, asking its status until it has ended, then
   * give its result, as {@link TauRun.result} does: the client's own verb, made
   * of the two, asking again while its backend cannot be reached. Aborting
   * stops the waiting, not the run.
   */
  finish(options?: FinishOptions): Promise<Result>;
  /** Drop it on its backend, stopping it if it has not ended. */
  release(): Promise<void>;
}

/** The client, as {@link createClient} gives it. */
export interface TauClient {
  /** Every agent the backend runs, described, and what the list is missing. */
  agents(options?: AdaptorOptions): Promise<AgentList>;
  /**
   * `agent` described: what a call of it takes; a TAF's read where the caller
   * is, its backend not asked.
   * @throws when the backend runs no agent of that name, or the TAF breaks the
   *     spec.
   */
  describe(agent: AgentRef, options?: AdaptorOptions): Promise<Agent>;
  /**
   * `call` of `agent`, resolved against its description and its paths against
   * `cwd`, checked as a run's is when it starts (docs/spec/paths.md),
   * without starting it. Throws, listing every problem.
   */
  check(
    agent: AgentRef,
    call: Call,
    options?: CheckOptions,
  ): Promise<ResolvedCall>;
  /**
   * Check a run of `agent` for `call`, which may leave out the paths of `out`
   * files, and hand it to an adaptor, with the TAF, for a TAF.
   * @returns the run, holding the targets the call gave.
   * @throws when the run cannot start: the call does not fit the agent, or the
   *     backend refuses it.
   */
  start(agent: AgentRef, call: Call, options?: CheckOptions): Promise<TauRun>;
  /**
   * The run of `id` made again, from its id alone, holding no targets: started
   * by this client or another, in this process or another. Throws for an id
   * that names no adaptor of the client's; whether the backend knows the run,
   * its verbs find out.
   */
  hydrate(id: string): TauRun;
  /**
   * Start a run, finish it, give its trace to `options.trace`, if asked, then
   * release it, and give its result. Once it started, whatever stops it,
   * aborting included, releases it; a backend that cannot be reached does not
   * stop it, but is asked again.
   */
  run(agent: AgentRef, call: Call, options?: RunOptions): Promise<Result>;
  /**
   * Every run the backend knows, until it is released, each by its id, as
   * {@link TauClient.hydrate} takes it, and what the list is missing.
   */
  runs(options?: AdaptorOptions): Promise<RunList>;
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

/**
 * Wait `ms`; aborting `signal` rejects with its reason, as the rest of the
 * client does.
 */
function sleep(ms: number, signal: AbortSignal | undefined): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted === true) return reject(signal.reason);
    const stop = (): void => {
      clearTimeout(timer);
      reject(signal?.reason);
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', stop);
      resolve();
    }, ms);
    signal?.addEventListener('abort', stop, {once: true});
  });
}

/**
 * `targets`, as a caller gives them, each path resolved against `cwd`. Throws
 * for an empty path, as a call does.
 */
function targetsOf(
  targets: {readonly [name: string]: string},
  cwd: string,
): Targets {
  const empty = Object.keys(targets).filter(name => targets[name] === '');
  if (empty.length > 0) {
    throw new Error(`${empty.join(', ')}: a path cannot be empty`);
  }
  return Object.fromEntries(
    Object.entries(targets).map(([name, file]) => [
      name,
      path.resolve(cwd, file),
    ]),
  );
}

/**
 * The first pause between asking a run's status, in milliseconds, which doubles
 * each time, up to {@link MOST_PAUSE}.
 */
const FIRST_PAUSE = 100;
const MOST_PAUSE = 2000;

/** What pauses, longer each time, until `signal` aborts, which throws. */
function pauses(signal: AbortSignal | undefined): () => Promise<void> {
  let pause = FIRST_PAUSE;
  return async () => {
    const ms = pause;
    pause = Math.min(pause * 2, MOST_PAUSE);
    await sleep(ms, signal);
  };
}

/**
 * What `verb` gives, asked again, after `pause`, while its backend cannot be
 * reached, which `unreachable` is told once.
 */
async function answered<T>(
  verb: () => Promise<T>,
  {signal, unreachable}: AbortOptions & WaitOptions,
  pause: () => Promise<void>,
): Promise<T> {
  for (let told = false; ; told = true) {
    try {
      return await verb();
    } catch (error) {
      if (!(error instanceof BackendUnreachable)) throw error;
      signal?.throwIfAborted();
      if (!told) unreachable?.(error);
    }
    await pause();
  }
}

/** What `agent` is, once it is read: its description, and the TAF, if any. */
interface Described {
  readonly agent: Agent;
  readonly taf?: Taf;
}

/** A client of `options.adaptors`. */
export function createClient(options: ClientOptions): TauClient {
  const {adaptors} = options;
  const fallback = options.adaptor ?? Object.keys(adaptors)[0];
  if (fallback === undefined) throw new Error('a client needs an adaptor');
  const adaptorNamed = (name: string): Adaptor | TafAdaptor => {
    const adaptor = adaptors[name];
    if (adaptor === undefined) {
      throw new Error(
        `no adaptor ${JSON.stringify(name)}; there are ${Object.keys(adaptors).join(', ')}`,
      );
    }
    return adaptor;
  };
  adaptorNamed(fallback);
  /** The adaptor `name`, which must run TAFs. */
  const tafAdaptorNamed = (name: string): TafAdaptor => {
    const adaptor = adaptorNamed(name);
    if (!('submitTaf' in adaptor)) {
      throw new Error(`the adaptor ${name} runs no TAFs`);
    }
    return adaptor;
  };

  /**
   * The run `their` of the adaptor `name`, by its id, `id`, holding `held`, the
   * targets its call gave.
   */
  const runOf = (
    id: string,
    name: string,
    their: string,
    held: Targets,
  ): TauRun => {
    const adaptor = adaptorNamed(name);
    const run: TauRun = {
      id,
      async status({signal} = {}) {
        signal?.throwIfAborted();
        return adaptor.status(their, signal);
      },
      async result({targets, cwd = process.cwd(), signal} = {}) {
        signal?.throwIfAborted();
        const at = targets === undefined ? held : targetsOf(targets, cwd);
        checkTargets(at);
        const {result, report} = await adaptor.result(their, at, signal);
        // The adaptor checked what the backend gave back; this checks the
        // adaptor.
        try {
          checkReportTargets(report, at);
        } catch (error) {
          return {
            result,
            ok: false,
            text: report.text,
            failure: `the adaptor ${name} broke the protocol: ${messageOf(error)}`,
          };
        }
        const {ok, text, failure} = report;
        return failure === undefined
          ? {result, ok, text}
          : {result, ok, text, failure};
      },
      async trace({signal} = {}) {
        signal?.throwIfAborted();
        return adaptor.trace(their, signal);
      },
      async finish(options = {}) {
        const pause = pauses(options.signal);
        const status = () => run.status(options);
        while ((await answered(status, options, pause)).state !== 'ended') {
          await pause();
        }
        return answered(() => run.result(options), options, pause);
      },
      release: () => adaptor.release(their),
    };
    return run;
  };

  /**
   * `agent` described: by the backend of the adaptor `name`, or, a TAF, read
   * where the caller is.
   */
  const describe = async (
    agent: AgentRef,
    name: string,
    signal: AbortSignal | undefined,
  ): Promise<Described> => {
    signal?.throwIfAborted();
    if (typeof agent === 'string') {
      return {agent: await adaptorNamed(name).describe(agent, signal)};
    }
    const taf = loadTaf(agent.taf);
    return {agent: describeTaf(taf), taf};
  };

  /** `call` of `agent` resolved against its description, as a run checks it. */
  const resolve = (
    {agent, taf}: Described,
    call: Call,
    cwd = process.cwd(),
    later = false,
  ): ResolvedCall => {
    const resolved = resolveCall(agent, call, cwd, {later});
    if (taf !== undefined) checkTafCall(resolved);
    checkInputs(resolved);
    return resolved;
  };

  /**
   * Start a run of `agent` for `call`, which, `later`, may leave out the paths
   * of `out` files.
   */
  const begin = async (
    agent: AgentRef,
    call: Call,
    {cwd, adaptor: name = fallback, signal}: CheckOptions,
    later: boolean,
  ): Promise<TauRun> => {
    const adaptor =
      typeof agent === 'string' ? adaptorNamed(name) : tafAdaptorNamed(name);
    const described = await describe(agent, name, signal);
    const resolved = resolve(described, call, cwd, later);
    const files: Record<string, CallFile> = {};
    const inputs: Record<string, CallPaths> = {};
    const targets: Record<string, string> = {};
    for (const [file, given] of Object.entries(resolved.files)) {
      const from = resolved.paths[file];
      if (given.mode !== 'in' && from !== undefined) {
        targets[file] = from as string;
      }
      if (given.mode === 'out') {
        files[file] = given;
        continue;
      }
      files[file] = {
        ...given,
        kind: typeof from === 'string' ? kindAt(from) : 'dir',
      };
      inputs[file] = from as CallPaths;
    }
    const job = {
      agent: described.agent.name,
      envelope: {files, args: resolved.args},
      inputs,
    };
    const their =
      described.taf === undefined
        ? await adaptor.submit(job, signal)
        : await (adaptor as TafAdaptor).submitTaf(
            {...job, taf: described.taf},
            signal,
          );
    return runOf(`${name}:${their}`, name, their, targets);
  };

  const client: TauClient = {
    async agents({adaptor = fallback, signal} = {}) {
      signal?.throwIfAborted();
      return adaptorNamed(adaptor).agents(signal);
    },
    async describe(agent, {adaptor = fallback, signal} = {}) {
      return (await describe(agent, adaptor, signal)).agent;
    },
    async check(agent, call, {cwd, adaptor = fallback, signal} = {}) {
      return resolve(await describe(agent, adaptor, signal), call, cwd);
    },
    start: (agent, call, options = {}) => begin(agent, call, options, true),
    hydrate(id) {
      const at = id.indexOf(':');
      if (at <= 0) {
        throw new Error(`no run ${id}: a run's id is <adaptor>:<its id>`);
      }
      return runOf(id, id.slice(0, at), id.slice(at + 1), {});
    },
    async run(agent, call, {trace, ...options} = {}) {
      const run = await begin(agent, call, options, false);
      let result: Result;
      try {
        result = await run.finish(options);
        if (trace !== undefined) {
          await trace(
            await answered(
              () => run.trace(options),
              options,
              pauses(options.signal),
            ),
          );
        }
      } catch (error) {
        try {
          await run.release();
        } catch (releasing) {
          throw new AggregateError(
            [error, releasing],
            `the run ${run.id} failed, and could not be released: ${messageOf(releasing)}`,
          );
        }
        throw error;
      }
      try {
        await run.release();
      } catch (error) {
        // Its result is had: the run is left to its backend.
        if (!(error instanceof BackendUnreachable)) throw error;
      }
      return result;
    },
    async runs({adaptor = fallback, signal} = {}) {
      signal?.throwIfAborted();
      const {runs, missing} = await adaptorNamed(adaptor).runs(signal);
      return {
        runs: runs.map(run => ({...run, id: `${adaptor}:${run.id}`})),
        missing,
      };
    },
    async register(dir, {name, adaptor = fallback, signal} = {}) {
      signal?.throwIfAborted();
      const registry = tafAdaptorNamed(adaptor);
      const taf = loadTaf(dir);
      const agent = describeTaf(taf, name ?? path.basename(taf.dir));
      await registry.register(agent.name, taf, signal);
      return agent;
    },
    async unregister(name, {adaptor = fallback, signal} = {}) {
      signal?.throwIfAborted();
      await tafAdaptorNamed(adaptor).unregister(name, signal);
    },
  };
  return client;
}
