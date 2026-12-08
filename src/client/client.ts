import {checkReport} from '../core/forms.js';
import type {
  Call,
  CallFile,
  CallPaths,
  Outcome,
  ResolvedCall,
  Status,
  Trace,
} from '../core/model.js';
import {checkInputs, kindAt} from '../core/paths.js';
import {
  describeTau,
  loadTau,
  type Tau,
  type TauDescription,
} from '../core/tau.js';
import {messageOf} from '../core/util.js';
import type {WireAdaptor} from './adaptor.js';
import {memoryRunStore, type RunStore} from './store.js';

/**
 * The client (docs/spec/client.md): it reads and checks a tau and a caller's
 * call where the caller is, and hands the run to a wire adaptor, which carries
 * it to its backend and puts what comes back at the caller's paths. Every
 * adaptor is injected; none is loaded by name.
 */

/** What a client is built on: its adaptors, and where it keeps its runs. */
export interface ClientOptions {
  /** The wire adaptors a run may go through, by name. */
  readonly adaptors: {readonly [name: string]: WireAdaptor};
  /**
   * The adaptor a run goes through when it names none; by default the first.
   */
  readonly adaptor?: string;
  /**
   * Where the client keeps the runs it started, until they are released; by
   * default in memory.
   */
  readonly runs?: RunStore;
}

/** What may stop a verb that does not end at once. */
export interface AbortOptions {
  /** Aborting it stops the verb, which throws its reason. */
  readonly signal?: AbortSignal;
}

/** How a call is checked. */
export interface CheckOptions {
  /** What the call's paths are relative to; by default `process.cwd()`. */
  readonly cwd?: string;
}

/** How a run is started. */
export interface StartOptions extends CheckOptions, AbortOptions {
  /** The wire adaptor to hand the run to, by name. */
  readonly adaptor?: string;
}

/** How a run is started, finished and released, at once. */
export interface RunOptions extends StartOptions {
  /**
   * Given the run's trace once it finished, before it is released; what it
   * throws, the run throws, released.
   */
  readonly trace?: (trace: Trace) => void | Promise<void>;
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
 * {@link TauClient.hydrate} give it, kept in the client's run store until it is
 * released; then each of its verbs throws.
 */
export interface TauRun {
  /**
   * Its id, `<adaptor>:<the adaptor's id>`, by which the run store keeps it,
   * and {@link TauClient.hydrate} gives it again.
   */
  readonly id: string;
  /**
   * Where it is, at once: running, or ended, with its latest result's number
   * and how that result ended.
   */
  status(options?: AbortOptions): Promise<Status>;
  /**
   * Put the outputs of its latest result at the caller's paths, and give the
   * result, at once. Throws while it has no result yet. The run is kept: asking
   * again gives the latest result, which need not be the same, and puts its
   * outputs again.
   */
  result(options?: AbortOptions): Promise<Result>;
  /**
   * What its agent did so far, in its backend's format, for a person to look
   * into.
   */
  trace(options?: AbortOptions): Promise<Trace>;
  /**
   * Wait for it to have a result, asking its status until it has ended, then
   * give its result, as {@link TauRun.result} does: the client's own verb, made
   * of the two. Aborting stops the waiting, not the run.
   */
  finish(options?: AbortOptions): Promise<Result>;
  /**
   * Drop it, here and on its backend, stopping it if it has not ended.
   */
  release(): Promise<void>;
}

/** The client, as {@link createClient} gives it. */
export interface TauClient {
  /** What the tau at `dir` takes, and what it needs, read and checked. */
  describe(dir: string): TauDescription;
  /**
   * `call` of the tau at `dir`, resolved against the tau and its paths against
   * `cwd`, checked as a run's is when it starts (docs/spec/paths.md), without
   * starting it. Throws, listing every problem.
   */
  check(dir: string, call: Call, options?: CheckOptions): ResolvedCall;
  /**
   * Check a run of the tau at `dir` for `call`, and hand it to a wire adaptor.
   * @returns the run, kept in the run store.
   * @throws when the run cannot start: the call does not fit the tau, the
   *     backend refuses it, or the run store cannot keep it, which releases it
   *     first.
   */
  start(dir: string, call: Call, options?: StartOptions): Promise<TauRun>;
  /**
   * The run of `id` made again, as {@link TauClient.start} gave it, from what
   * the run store keeps of it: started by this client or another sharing its
   * store. Throws for one it does not keep.
   */
  hydrate(id: string): Promise<TauRun>;
  /**
   * Every run the run store keeps, as {@link TauClient.hydrate} gives each,
   * the one that started first first.
   */
  list(): Promise<TauRun[]>;
  /**
   * Start a run, finish it, give its trace to `options.trace`, if asked, then
   * release it, and give its result. Once it started, whatever stops it,
   * aborting included, releases it.
   */
  run(dir: string, call: Call, options?: RunOptions): Promise<Result>;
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
 * The first pause between asking a run's status, in milliseconds, which doubles
 * each time, up to {@link MOST_PAUSE}.
 */
const FIRST_PAUSE = 100;
const MOST_PAUSE = 2000;

/** A client of `options.adaptors`, keeping its runs in `options.runs`. */
export function createClient(options: ClientOptions): TauClient {
  const {adaptors, runs = memoryRunStore()} = options;
  const fallback = options.adaptor ?? Object.keys(adaptors)[0];
  if (fallback === undefined) throw new Error('a client needs a wire adaptor');
  const adaptorNamed = (name: string): WireAdaptor => {
    const adaptor = adaptors[name];
    if (adaptor === undefined) {
      throw new Error(
        `no wire adaptor ${JSON.stringify(name)}; there are ${Object.keys(adaptors).join(', ')}`,
      );
    }
    return adaptor;
  };
  adaptorNamed(fallback);
  const recordOf = async (id: string) => {
    const record = await runs.get(id);
    if (record === undefined) throw new Error(`no run ${id}`);
    return record;
  };

  /** The run kept by `id`, each verb finding it in the store as it is asked. */
  const runOf = (id: string): TauRun => {
    const run: TauRun = {
      id,
      async status({signal} = {}) {
        signal?.throwIfAborted();
        const {adaptor, id: their} = await recordOf(id);
        return adaptorNamed(adaptor).status(their, signal);
      },
      async result({signal} = {}) {
        signal?.throwIfAborted();
        const {adaptor, id: their, files, targets} = await recordOf(id);
        const {result, report} = await adaptorNamed(adaptor).result(
          their,
          {files, targets},
          signal,
        );
        // The adaptor checked what the backend gave back; this checks the
        // adaptor.
        try {
          checkReport(report, files);
        } catch (error) {
          return {
            result,
            ok: false,
            text: report.text,
            failure: `the wire adaptor ${adaptor} broke the protocol: ${messageOf(error)}`,
          };
        }
        const {ok, text, failure} = report;
        return failure === undefined
          ? {result, ok, text}
          : {result, ok, text, failure};
      },
      async trace({signal} = {}) {
        signal?.throwIfAborted();
        const {adaptor, id: their} = await recordOf(id);
        return adaptorNamed(adaptor).trace(their, signal);
      },
      async finish(options = {}) {
        for (
          let pause = FIRST_PAUSE;
          (await run.status(options)).state !== 'ended';
          pause = Math.min(pause * 2, MOST_PAUSE)
        ) {
          await sleep(pause, options.signal);
        }
        return run.result(options);
      },
      async release() {
        const {adaptor, id: their} = await recordOf(id);
        await adaptorNamed(adaptor).release(their);
        await runs.delete(id);
      },
    };
    return run;
  };

  /** The tau at `dir`, and `call` resolved against it, as a run checks them. */
  const resolve = (
    dir: string,
    call: Call,
    cwd = process.cwd(),
  ): {tau: Tau; call: ResolvedCall} => {
    const tau = loadTau(dir);
    const resolved = tau.resolve(call, cwd);
    checkInputs(resolved);
    return {tau, call: resolved};
  };

  const client: TauClient = {
    describe: dir => describeTau(loadTau(dir)),
    check: (dir, call, {cwd} = {}) => resolve(dir, call, cwd).call,
    async start(dir, call, {cwd, adaptor: name = fallback, signal} = {}) {
      signal?.throwIfAborted();
      const adaptor = adaptorNamed(name);
      const {tau, call: resolved} = resolve(dir, call, cwd);
      const files: Record<string, CallFile> = {};
      const inputs: Record<string, CallPaths> = {};
      const targets: Record<string, string> = {};
      for (const [file, given] of Object.entries(resolved.files)) {
        const from = resolved.paths[file] as CallPaths;
        if (given.mode !== 'in') targets[file] = from as string;
        if (given.mode === 'out') {
          files[file] = given;
          continue;
        }
        files[file] = {
          ...given,
          kind: typeof from === 'string' ? kindAt(from) : 'dir',
        };
        inputs[file] = from;
      }
      const their = await adaptor.submit(
        {
          envelope: {files, args: resolved.args},
          tau: tau.dir,
          exclude: tau.exclude,
          inputs,
        },
        signal,
      );
      const id = `${name}:${their}`;
      try {
        await runs.put(id, {
          adaptor: name,
          id: their,
          files,
          targets,
          started: new Date().toISOString(),
        });
      } catch (error) {
        // A run the store cannot keep is released, so that none is left that
        // nothing knows.
        try {
          await adaptor.release(their);
        } catch (releasing) {
          throw new AggregateError(
            [error, releasing],
            `the run ${id} could not be kept, nor released: ${messageOf(error)}`,
          );
        }
        throw error;
      }
      return runOf(id);
    },
    async hydrate(id) {
      await recordOf(id);
      return runOf(id);
    },
    list: async () => (await runs.list()).map(runOf),
    async run(dir, call, {trace, ...options} = {}) {
      const run = await client.start(dir, call, options);
      let result: Result;
      try {
        result = await run.finish(options);
        if (trace !== undefined) await trace(await run.trace(options));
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
      await run.release();
      return result;
    },
  };
  return client;
}
