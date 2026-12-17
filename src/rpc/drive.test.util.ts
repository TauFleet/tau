import {resolveCall} from '../api/call.js';
import type {
  Call,
  CallFile,
  CallPaths,
  Outcome,
  Status,
  Trace,
} from '../api/model.js';
import {checkInputs, kindAt} from '../api/paths.js';
import type {Adaptor} from '../adaptor/adaptor.js';

/**
 * What a client does with an adaptor, as far as the tests need it: a call of
 * an agent, resolved against its description, handed to the adaptor, and its
 * result asked for until it has one.
 */

/** A result, as the driver gives it. */
export interface DrivenResult extends Outcome {
  readonly result: number;
}

/** A run the driver started, by the adaptor's id of it. */
export interface DrivenRun {
  readonly id: string;
  status(): Promise<Status>;
  /** Its latest result, its outputs put at its call's paths. */
  result(): Promise<DrivenResult>;
  trace(): Promise<Trace>;
  /** Its result, once it has one; aborting stops the waiting. */
  finish(options?: {readonly signal?: AbortSignal}): Promise<DrivenResult>;
  release(): Promise<void>;
}

interface Options {
  readonly cwd: string;
  readonly signal?: AbortSignal;
}

/** The driver of `adaptor`. */
export function drive(adaptor: Adaptor): {
  start(name: string, call: Call, options: Options): Promise<DrivenRun>;
  /** Start a run, finish it, and release it, whatever stops it. */
  run(name: string, call: Call, options: Options): Promise<DrivenResult>;
} {
  const start = async (
    name: string,
    call: Call,
    {cwd, signal}: Options,
  ): Promise<DrivenRun> => {
    const resolved = resolveCall(
      await adaptor.describe(name, signal),
      call,
      cwd,
    );
    checkInputs(resolved);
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
    const id = await adaptor.submit(
      {agent: name, envelope: {files, args: resolved.args}, inputs},
      signal,
    );
    const run: DrivenRun = {
      id,
      status: () => adaptor.status(id),
      async result() {
        const {result, report} = await adaptor.result(id, targets);
        const {ok, text, failure} = report;
        return failure === undefined
          ? {result, ok, text}
          : {result, ok, text, failure};
      },
      trace: () => adaptor.trace(id),
      async finish({signal} = {}) {
        while ((await adaptor.status(id, signal)).state !== 'ended') {
          await sleep(20, signal);
        }
        return run.result();
      },
      release: () => adaptor.release(id),
    };
    return run;
  };
  return {
    start,
    async run(name, call, options) {
      const run = await start(name, call, options);
      try {
        return await run.finish(options);
      } finally {
        await run.release();
      }
    },
  };
}

/** Wait `ms`; aborting `signal` rejects with its reason. */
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
