import path from 'node:path';
import {checkReportTargets} from '../core/forms.js';
import type {
  Call,
  CallFile,
  CallPaths,
  Outcome,
  ResolvedCall,
  Status,
  Targets,
  Trace,
} from '../core/model.js';
import {checkInputs, checkTargets, kindAt} from '../core/paths.js';
import {
  describeTau,
  loadTau,
  type Tau,
  type TauDescription,
} from '../core/tau.js';
import {messageOf} from '../core/util.js';
import type {WireAdaptor} from './adaptor.js';

/**
 * The client (docs/spec/client.md): it reads and checks a tau and a caller's
 * call where the caller is, and hands the run to a wire adaptor, which carries
 * it to its backend and puts what comes back at the caller's paths. Every
 * adaptor is injected; none is loaded by name.
 */

/** What a client is built on: its adaptors. */
export interface ClientOptions {
  /** The wire adaptors a run may go through, by name. */
  readonly adaptors: {readonly [name: string]: WireAdaptor};
  /**
   * The adaptor a run goes through when it names none; by default the first.
   */
  readonly adaptor?: string;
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

/** Where a run's result is put (docs/spec/calls.md#later-results). */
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
   * of the two. Aborting stops the waiting, not the run.
   */
  finish(options?: ResultOptions): Promise<Result>;
  /**
   * Drop it on its backend, stopping it if it has not ended.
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
   * Check a run of the tau at `dir` for `call`, which may leave out the paths
   * of `out` files, and hand it to a wire adaptor.
   * @returns the run, holding the targets the call gave.
   * @throws when the run cannot start: the call does not fit the tau, or the
   *     backend refuses it.
   */
  start(dir: string, call: Call, options?: StartOptions): Promise<TauRun>;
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

/** A client of `options.adaptors`. */
export function createClient(options: ClientOptions): TauClient {
  const {adaptors} = options;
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
            failure: `the wire adaptor ${name} broke the protocol: ${messageOf(error)}`,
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
        for (
          let pause = FIRST_PAUSE;
          (await run.status(options)).state !== 'ended';
          pause = Math.min(pause * 2, MOST_PAUSE)
        ) {
          await sleep(pause, options.signal);
        }
        return run.result(options);
      },
      release: () => adaptor.release(their),
    };
    return run;
  };

  /** The tau at `dir`, and `call` resolved against it, as a run checks them. */
  const resolve = (
    dir: string,
    call: Call,
    cwd = process.cwd(),
    later = false,
  ): {tau: Tau; call: ResolvedCall} => {
    const tau = loadTau(dir);
    const resolved = tau.resolve(call, cwd, {later});
    checkInputs(resolved);
    return {tau, call: resolved};
  };

  /**
   * Start a run of the tau at `dir` for `call`, which, `later`, may leave out
   * the paths of `out` files.
   */
  const begin = async (
    dir: string,
    call: Call,
    {cwd, adaptor: name = fallback, signal}: StartOptions,
    later: boolean,
  ): Promise<TauRun> => {
    signal?.throwIfAborted();
    const adaptor = adaptorNamed(name);
    const {tau, call: resolved} = resolve(dir, call, cwd, later);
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
    const their = await adaptor.submit(
      {
        envelope: {files, args: resolved.args},
        tau: tau.dir,
        exclude: tau.exclude,
        inputs,
      },
      signal,
    );
    return runOf(`${name}:${their}`, name, their, targets);
  };

  const client: TauClient = {
    describe: dir => describeTau(loadTau(dir)),
    check: (dir, call, {cwd} = {}) => resolve(dir, call, cwd).call,
    start: (dir, call, options = {}) => begin(dir, call, options, true),
    hydrate(id) {
      const at = id.indexOf(':');
      if (at <= 0) {
        throw new Error(`no run ${id}: a run's id is <adaptor>:<its id>`);
      }
      return runOf(id, id.slice(0, at), id.slice(at + 1), {});
    },
    async run(dir, call, {trace, ...options} = {}) {
      const run = await begin(dir, call, options, false);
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
