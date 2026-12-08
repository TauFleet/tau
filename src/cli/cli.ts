import {mkdir, readFile, writeFile} from 'node:fs/promises';
import path from 'node:path';
import {parseArgs} from 'node:util';
import type {WireAdaptor} from '../client/adaptor.js';
import {traceLines} from '../client/trace.js';
import type {RunStore} from '../client/store.js';
import type {Result, TauRun} from '../client/client.js';
import {readCall} from '../core/call.js';
import type {Call, Trace} from '../core/model.js';
import {messageOf} from '../core/util.js';
import {defaultClient} from '../setup/index.js';

/** The `tau` command (docs/spec/client.md#the-tau-command). */

const USAGE = [
  'usage: tau check <dir> [call]             check a tau, and a call of it, without running it',
  '       tau describe <dir>                 what a tau takes, as JSON',
  '       tau run <dir> [call] [--adaptor <name>] [--trace <file>]',
  '                                          run a tau, wait for it, and print how it ended',
  '       tau start <dir> [call] [--adaptor <name>]',
  '                                          start a run, and print its id',
  '       tau status <run>                   whether a run is running or ended, and how its latest result ended',
  "       tau result <run>                   put the outputs of a run's latest result, and print how it ended,",
  '                                          at once; the run is kept',
  "       tau trace <run>                    print what a run's agent did so far: a line of JSON naming its",
  '                                          format, then each event, a line each',
  "       tau finish <run>                   wait for a run's result, put its outputs, and print how it",
  '                                          ended; the run is kept, and may finish again',
  '       tau release <run>                  drop a run, stopping it if it has not ended',
  '       tau wait <run> [--trace <file>]',
  '                                          finish a run, then release it',
  '',
  'A call is JSON, {"files": {...}, "args": {...}}: --call <file>, - for stdin, or --call-json \'<json>\'.',
  'Its paths are relative to the working directory. Without one, the call is {}.',
  "How a run ended is printed as JSON, {result, ok, text, failure}: the result's number, whether it succeeded,",
  'its final text, and why it failed, if it did; status prints the status as JSON. A run that failed exits 1.',
  "--trace writes the run's trace to the file, as tau trace prints it, once it finished, before it is released.",
  '',
  "A run goes through --adaptor, or $TAU_ADAPTOR, or the config's adaptor, or dummy: dummy, a dry run in",
  'this process; fleet, the tau service of fleet, as fleet finds it; or rpc, a backend that serves tau.v1.Runs',
  "on a Unix socket, at $TAU_RPC_SOCKET, its calls below $TAU_RPC_PATH, or at the config's. Interrupting run",
  'releases the run; interrupting finish or wait stops the waiting.',
  '',
  'The config is YAML, at $TAU_CONFIG, or tau/config.yaml in $XDG_CONFIG_HOME, or in ~/.config:',
  '  adaptor: fleet',
  '  adaptors:',
  '    rpc: { socket: /run/backend.sock, path: /tau }',
].join('\n');

/** What the command reads and writes, and what it runs on. */
export interface CliContext {
  readonly cwd: string;
  readonly env: {readonly [name: string]: string | undefined};
  readonly stdin: AsyncIterable<Uint8Array | string>;
  readonly stdout: (text: string) => void;
  readonly stderr: (text: string) => void;
  /** The wire adaptors, by name; by default the setup's `defaultAdaptors`. */
  readonly adaptors?: {readonly [name: string]: WireAdaptor};
  /**
   * Where runs are kept between commands; by default files in the state
   * directory.
   */
  readonly runs?: RunStore;
  /**
   * Aborted when the command is interrupted: a run started by `run` is
   * released, and `finish` and `wait` stop waiting.
   */
  readonly signal?: AbortSignal;
}

/** Run the command line `argv`, without the program; gives its exit code. */
export async function main(
  argv: readonly string[],
  context: CliContext,
): Promise<number> {
  let parsed: ReturnType<typeof parse>;
  try {
    parsed = parse(argv);
  } catch (error) {
    context.stderr(`tau: ${messageOf(error)}\n${USAGE}\n`);
    return 2;
  }
  const {values, positionals} = parsed;
  const [command, target, ...rest] = positionals;
  if (values.help === true) {
    context.stdout(`${USAGE}\n`);
    return 0;
  }
  const arity: Readonly<Record<string, number>> = {
    check: 1,
    describe: 1,
    run: 1,
    start: 1,
    status: 1,
    result: 1,
    trace: 1,
    finish: 1,
    release: 1,
    wait: 1,
  };
  if (
    command === undefined ||
    arity[command] === undefined ||
    target === undefined ||
    rest.length > 0 ||
    (values.trace !== undefined && command !== 'run' && command !== 'wait')
  ) {
    context.stderr(`${USAGE}\n`);
    return 2;
  }
  try {
    const client = await defaultClient({
      cwd: context.cwd,
      env: context.env,
      ...(values.adaptor === undefined ? {} : {adaptor: values.adaptor}),
      ...(context.adaptors === undefined ? {} : {adaptors: context.adaptors}),
      ...(context.runs === undefined ? {} : {runs: context.runs}),
    });
    const dir = path.resolve(context.cwd, target);
    const call = async (): Promise<Call> => givenCall(values, context);
    const signal = context.signal === undefined ? {} : {signal: context.signal};
    const ended = (result: Result): number => {
      context.stdout(`${JSON.stringify(result)}\n`);
      return result.ok ? 0 : 1;
    };
    const tracing =
      values.trace === undefined
        ? {}
        : {
            trace: async (trace: Trace) => {
              const file = path.resolve(context.cwd, values.trace as string);
              await mkdir(path.dirname(file), {recursive: true});
              await writeFile(file, traceLines(trace));
            },
          };
    const run = async (): Promise<TauRun> => client.hydrate(target);
    switch (command) {
      case 'check': {
        const given =
          values.call !== undefined || values['call-json'] !== undefined;
        if (given) {
          client.check(dir, await call(), {cwd: context.cwd});
        } else {
          client.describe(dir);
        }
        context.stdout(
          `${dir}: ${given ? 'the call fits the tau' : 'a tau'}\n`,
        );
        return 0;
      }
      case 'describe':
        context.stdout(
          `${JSON.stringify(client.describe(dir), undefined, 2)}\n`,
        );
        return 0;
      case 'run':
        return ended(
          await client.run(dir, await call(), {
            cwd: context.cwd,
            ...signal,
            ...tracing,
          }),
        );
      case 'start':
        context.stdout(
          `${(await client.start(dir, await call(), {cwd: context.cwd})).id}\n`,
        );
        return 0;
      case 'status': {
        const status = await (await run()).status(signal);
        context.stdout(`${JSON.stringify(status)}\n`);
        return 0;
      }
      case 'result':
        return ended(await (await run()).result(signal));
      case 'trace':
        context.stdout(traceLines(await (await run()).trace(signal)));
        return 0;
      case 'finish':
        return ended(await (await run()).finish(signal));
      case 'wait': {
        // Finish, then, if asked, write the trace, then release, even when
        // the trace could not be written; what stops the finishing releases
        // nothing.
        const waited = await run();
        const result = await waited.finish(signal);
        try {
          if (tracing.trace !== undefined) {
            await tracing.trace(await waited.trace(signal));
          }
        } finally {
          await waited.release();
        }
        return ended(result);
      }
      default:
        await (await run()).release();
        return 0;
    }
  } catch (error) {
    context.stderr(`tau: ${messageOf(error)}\n`);
    return 1;
  }
}

function parse(argv: readonly string[]) {
  return parseArgs({
    args: [...argv],
    allowPositionals: true,
    strict: true,
    options: {
      call: {type: 'string'},
      'call-json': {type: 'string'},
      adaptor: {type: 'string'},
      trace: {type: 'string'},
      help: {type: 'boolean', short: 'h'},
    },
  });
}

/**
 * The call the command line gives: `--call`'s file, or stdin for `-`, or
 * `--call-json`, read as a call, or else `{}`.
 */
async function givenCall(
  values: ReturnType<typeof parse>['values'],
  context: CliContext,
): Promise<Call> {
  if (values.call !== undefined && values['call-json'] !== undefined) {
    throw new Error('give a call once: --call or --call-json');
  }
  let text: string;
  if (values['call-json'] !== undefined) {
    text = values['call-json'];
  } else if (values.call === '-') {
    text = '';
    for await (const chunk of context.stdin) {
      text +=
        typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString('utf8');
    }
  } else if (values.call !== undefined) {
    text = await readFile(path.resolve(context.cwd, values.call), 'utf8');
  } else {
    return {};
  }
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch (error) {
    throw new Error(`the call is not JSON: ${messageOf(error)}`);
  }
  return readCall(json);
}
