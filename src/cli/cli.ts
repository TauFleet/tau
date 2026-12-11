import {spawn} from 'node:child_process';
import {mkdir, readFile, writeFile} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {parseArgs} from 'node:util';
import type {WireAdaptor} from '../client/adaptor.js';
import type {Result, TauClient} from '../client/client.js';
import {traceLines} from '../client/trace.js';
import {readCall} from '../core/call.js';
import {type Call, type Json, NAME, type Trace} from '../core/model.js';
import {messageOf} from '../core/util.js';
import {defaultClient} from '../setup/index.js';
import {usageOf} from './usage.js';

/** The `tau` command (docs/spec/client.md#the-tau-command). */

const USAGE = [
  'usage: tau check <dir> [call]             check a tau, and a call of it, without running it',
  '       tau describe <dir>                 what a tau takes and needs, as JSON',
  '       tau usage <dir>                    how to run a tau, as text',
  '       tau run <dir> [call] [--adaptor <name>] [--trace <file>] [--text]',
  '                                          run a tau, wait for it, release it, and print its result',
  '       tau exec <program> [arg …]         run a node program, its imports of @sleepymug/tau finding this',
  "                                          command's; and exit as it exits",
  '       tau start <dir> [call] [--adaptor <name>]',
  '                                          start a run, and print its id; the call may leave out its out files',
  '       tau status <run>                   whether a run is running or ended, and how its latest result ended',
  '       tau result <run> [name=path …] [--text]',
  "                                          put the outputs of a run's latest result at the paths, and print it,",
  '                                          at once; the run is kept',
  "       tau trace <run>                    print what a run's agent did so far: a line of JSON naming its",
  '                                          format, then each event, a line each',
  '       tau finish <run> [name=path …] [--release] [--trace <file>] [--text]',
  "                                          wait for a run's result, put its outputs at the paths, and print it;",
  '                                          the run is kept, unless --release',
  '       tau release <run>                  drop a run, stopping it if it has not ended',
  '',
  "A call is pairs after the tau's directory: name=value, a declared file's path, or a string arg;",
  'name:=json, any JSON; a declared file named again, a list of paths. The rest of a call, such as an',
  'extra file, goes as JSON, {"files": {...}, "args": {...}}: --call <file>, - for stdin, or',
  "--call-json '<json>', which the pairs add to. Its paths are relative to the working directory.",
  'result and finish keep nothing of the call: they put the outputs of the files they are given pairs',
  'for, name=path, out or replace, and no other.',
  '`tau usage <dir>` shows the pairs a tau takes. Several runs, or calls made from data, are a',
  "script's, written for the task at hand, on the SDK, @sleepymug/tau, which tau exec runs.",
  '',
  'A result is printed as JSON, {result, ok, text, failure}: its number, whether it succeeded, its final',
  'text, and why it failed, if it did; --text prints the text alone, and why it failed on stderr.',
  "--trace writes the run's trace to the file, as tau trace prints it, once it finished.",
  'It exits with 0 when it did what it was asked, and the run succeeded; 1 when the run failed;',
  '2 for a command line that is not one; 3 when it could not do what it was asked; 130 interrupted.',
  '',
  "A run goes through --adaptor, or $TAU_ADAPTOR, or the config's adaptor, or dummy: dummy, a dry run in",
  'this process; fleet, the tau service of fleet, as fleet finds it; or rpc, a backend that serves tau.v1.Runs',
  "on a Unix socket, at $TAU_RPC_SOCKET, its calls below $TAU_RPC_PATH, or at the config's. An interrupt",
  'releases the run of run, and stops the waiting of finish; a second ends the command at once.',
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
   * Aborted when the command is interrupted: a run started by `run` is
   * released, and `finish` stops waiting; `exec` leaves it to its program,
   * whose stdio is the process's own.
   */
  readonly signal?: AbortSignal;
}

/** The options a verb may take, beside a call's. */
type Option = 'adaptor' | 'trace' | 'text' | 'release';

/**
 * What each verb takes: its target, whether pairs, a call's or targets, and
 * which options.
 */
const VERBS: {
  readonly [verb: string]: {
    readonly target: 'dir' | 'run';
    readonly pairs?: 'call' | 'targets';
    readonly options: readonly Option[];
  };
} = {
  check: {target: 'dir', pairs: 'call', options: []},
  describe: {target: 'dir', options: []},
  usage: {target: 'dir', options: []},
  run: {target: 'dir', pairs: 'call', options: ['adaptor', 'trace', 'text']},
  start: {target: 'dir', pairs: 'call', options: ['adaptor']},
  status: {target: 'run', options: []},
  result: {target: 'run', pairs: 'targets', options: ['text']},
  trace: {target: 'run', options: []},
  finish: {
    target: 'run',
    pairs: 'targets',
    options: ['release', 'trace', 'text'],
  },
  release: {target: 'run', options: []},
};

/** A command line that is not one: the command exits with 2. */
class UsageError extends Error {}

/** A pair of the command line, `name=value` or `name:=json`. */
interface Pair {
  readonly name: string;
  readonly json: boolean;
  readonly value: Json;
}

/** A command line, read. */
interface Command {
  readonly verb: string;
  /** The tau's directory, or the run's id, as the command line gives it. */
  readonly target: string;
  readonly pairs: readonly Pair[];
  readonly values: ReturnType<typeof parse>['values'];
}

/** Run the command line `argv`, without the program; gives its exit code. */
export async function main(
  argv: readonly string[],
  context: CliContext,
): Promise<number> {
  if (argv[0] === 'exec') return exec(argv.slice(1), context);
  let command: Command | 'help';
  try {
    command = commandOf(argv);
  } catch (error) {
    context.stderr(`tau: ${messageOf(error)}\n${USAGE}\n`);
    return 2;
  }
  if (command === 'help') {
    context.stdout(`${USAGE}\n`);
    return 0;
  }
  try {
    const client = await defaultClient({
      cwd: context.cwd,
      env: context.env,
      ...(command.values.adaptor === undefined
        ? {}
        : {adaptor: command.values.adaptor}),
      ...(context.adaptors === undefined ? {} : {adaptors: context.adaptors}),
    });
    return await execute(command, client, context);
  } catch (error) {
    if (context.signal?.aborted === true) {
      context.stderr(`tau: ${messageOf(error)}\n`);
      return 130;
    }
    if (error instanceof UsageError) {
      context.stderr(`tau: ${error.message}\n${USAGE}\n`);
      return 2;
    }
    context.stderr(`tau: ${messageOf(error)}\n`);
    return 3;
  }
}

/**
 * `tau exec <program> [arg …]`: run `program` with this `node`, its args after
 * it, its imports of `@sleepymug/tau` finding this package (./sdk-hooks.ts),
 * its stdio the command's; gives its exit code, or, for one a signal ended,
 * 128 and the signal's number. An interrupt is the program's, which a
 * terminal sends it too: the command waits for it to end.
 */
async function exec(
  argv: readonly string[],
  context: CliContext,
): Promise<number> {
  const [program, ...args] = argv;
  if (program === undefined || program.startsWith('-')) {
    context.stderr(`tau: tau exec takes a program\n${USAGE}\n`);
    return 2;
  }
  const hooks = new URL('./sdk-hooks.js', import.meta.url).href;
  const child = spawn(process.execPath, ['--import', hooks, program, ...args], {
    cwd: context.cwd,
    env: context.env,
    stdio: 'inherit',
  });
  return await new Promise<number>(resolve => {
    child.once('error', error => {
      context.stderr(`tau: could not run ${program}: ${messageOf(error)}\n`);
      resolve(3);
    });
    child.once('exit', (code, signal) =>
      resolve(
        code ?? 128 + (signal === null ? 0 : os.constants.signals[signal]),
      ),
    );
  });
}

/** Do what `command` asks of `client`; gives the exit code. */
async function execute(
  command: Command,
  client: TauClient,
  context: CliContext,
): Promise<number> {
  const {verb, target, values} = command;
  const dir = path.resolve(context.cwd, target);
  const signal = context.signal === undefined ? {} : {signal: context.signal};
  const print = (result: Result): number => {
    if (values.text === true) {
      if (result.text !== '') {
        context.stdout(
          result.text.endsWith('\n') ? result.text : `${result.text}\n`,
        );
      }
      if (result.failure !== undefined) {
        context.stderr(`tau: ${result.failure}\n`);
      }
    } else {
      context.stdout(`${JSON.stringify(result)}\n`);
    }
    return result.ok ? 0 : 1;
  };
  const writeTrace =
    values.trace === undefined
      ? undefined
      : async (trace: Trace): Promise<void> => {
          const file = path.resolve(context.cwd, values.trace as string);
          await mkdir(path.dirname(file), {recursive: true});
          await writeFile(file, traceLines(trace));
        };
  switch (verb) {
    case 'check': {
      const {files} = client.describe(dir);
      if (!givesCall(command)) {
        context.stdout(`${dir}: a tau\n`);
        return 0;
      }
      client.check(dir, await callOf(command, context, files), {
        cwd: context.cwd,
      });
      context.stdout(`${dir}: the call fits the tau\n`);
      return 0;
    }
    case 'describe':
      context.stdout(`${JSON.stringify(client.describe(dir), undefined, 2)}\n`);
      return 0;
    case 'usage':
      context.stdout(usageOf(client.describe(dir), target));
      return 0;
    case 'run': {
      const call = await callOf(command, context, client.describe(dir).files);
      return print(
        await client.run(dir, call, {
          cwd: context.cwd,
          ...signal,
          ...(writeTrace === undefined ? {} : {trace: writeTrace}),
        }),
      );
    }
    case 'start': {
      const call = await callOf(command, context, client.describe(dir).files);
      const run = await client.start(dir, call, {cwd: context.cwd});
      context.stdout(`${run.id}\n`);
      return 0;
    }
    case 'status': {
      const status = await client.hydrate(target).status(signal);
      context.stdout(`${JSON.stringify(status)}\n`);
      return 0;
    }
    case 'result':
      return print(
        await client
          .hydrate(target)
          .result({...targetsOf(command), cwd: context.cwd, ...signal}),
      );
    case 'trace':
      context.stdout(traceLines(await client.hydrate(target).trace(signal)));
      return 0;
    case 'finish': {
      // What stops the finishing releases nothing; once it finished, its
      // trace, if asked, is written, and then, if asked, it is released, even
      // when the trace could not be.
      const run = client.hydrate(target);
      const result = await run.finish({
        ...targetsOf(command),
        cwd: context.cwd,
        ...signal,
      });
      try {
        if (writeTrace !== undefined) await writeTrace(await run.trace(signal));
      } finally {
        if (values.release === true) await run.release();
      }
      return print(result);
    }
    default:
      await client.hydrate(target).release();
      return 0;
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
      text: {type: 'boolean'},
      release: {type: 'boolean'},
      help: {type: 'boolean', short: 'h'},
    },
  });
}

/** The command line `argv`, read, or `help`. Throws what is not one. */
function commandOf(argv: readonly string[]): Command | 'help' {
  const {values, positionals} = parse(argv);
  if (values.help === true) return 'help';
  const [verb, ...rest] = positionals;
  const takes = verb === undefined ? undefined : VERBS[verb];
  if (verb === undefined || takes === undefined) {
    throw new UsageError(
      verb === undefined ? 'no command' : `no command ${verb}`,
    );
  }
  const [target = '', ...pairs] = rest;
  if (target === '') {
    throw new UsageError(
      `tau ${verb} takes ${takes.target === 'dir' ? "a tau's directory" : "a run's id"}`,
    );
  }
  if (pairs.length > 0 && takes.pairs === undefined) {
    throw new UsageError(`tau ${verb} takes no ${pairs.join(' ')}`);
  }
  for (const option of Object.keys(values) as Array<keyof typeof values>) {
    if (values[option] === undefined) continue;
    const call = option === 'call' || option === 'call-json';
    if (
      call ? takes.pairs !== 'call' : !takes.options.includes(option as Option)
    ) {
      throw new UsageError(`tau ${verb} takes no --${option}`);
    }
  }
  if (values.call !== undefined && values['call-json'] !== undefined) {
    throw new UsageError('give a call as JSON once: --call or --call-json');
  }
  return {verb, target, pairs: pairs.map(pairOf), values};
}

/** `arg` as a pair, `name=value` or `name:=json`. Throws what is not one. */
function pairOf(arg: string): Pair {
  const at = arg.indexOf('=');
  const json = at > 0 && arg[at - 1] === ':';
  const name = arg.slice(0, json ? at - 1 : at);
  if (at < 0 || !NAME.test(name)) {
    throw new UsageError(
      `${arg} is no pair, name=value or name:=json, its name matching ${NAME.source}`,
    );
  }
  const text = arg.slice(at + 1);
  if (!json) return {name, json, value: text};
  try {
    return {name, json, value: JSON.parse(text) as Json};
  } catch (error) {
    throw new UsageError(`${name}:= is not given JSON: ${messageOf(error)}`);
  }
}

/**
 * The targets `command` gives, by file name, each a pair `name=path`, relative
 * to the working directory, as a result's options take them; none without one.
 */
function targetsOf(command: Command): {targets?: {[name: string]: string}} {
  if (command.pairs.length === 0) return {};
  const targets: {[name: string]: string} = {};
  for (const {name, json, value} of command.pairs) {
    if (json) {
      throw new UsageError(
        `tau ${command.verb} takes where outputs go as name=path, not ${name}:=`,
      );
    }
    if (Object.hasOwn(targets, name)) {
      throw new UsageError(`${name} is given more than once`);
    }
    targets[name] = value as string;
  }
  return {targets};
}

/** Whether `command` gives a call: pairs, or its JSON. */
function givesCall({pairs, values}: Command): boolean {
  return (
    pairs.length > 0 ||
    values.call !== undefined ||
    values['call-json'] !== undefined
  );
}

/**
 * The call `command` gives, of a tau that declares `files`: its JSON, if any,
 * and then its pairs, each replacing what the JSON gives its name: a declared
 * file's in `files`, given a path, or, named more than once, a list of paths,
 * or its JSON; anything else's in `args`. Read as `readCall` reads a call.
 */
async function callOf(
  command: Command,
  context: CliContext,
  declared: {readonly [name: string]: unknown},
): Promise<Call> {
  const json = await callJson(command.values, context);
  const {files = {}, args = {}} = json === undefined ? {} : readCall(json);
  const given: {[name: string]: unknown} = {...files};
  const more: {[name: string]: Json} = {...args};
  const named = new Map<string, Pair[]>();
  for (const pair of command.pairs) {
    named.set(pair.name, [...(named.get(pair.name) ?? []), pair]);
  }
  for (const [name, pairs] of named) {
    const file = Object.hasOwn(declared, name);
    if (pairs.length === 1) {
      (file ? given : more)[name] = (pairs[0] as Pair).value;
    } else if (file && pairs.every(pair => !pair.json)) {
      given[name] = pairs.map(pair => pair.value);
    } else {
      throw new UsageError(
        `${name} is given more than once, as only a declared file's paths may be, each ${name}=<path>`,
      );
    }
  }
  return readCall({files: given, args: more});
}

/**
 * The call's JSON the command line gives: `--call`'s file, or stdin for `-`,
 * or `--call-json`; undefined without one.
 */
async function callJson(
  values: Command['values'],
  context: CliContext,
): Promise<unknown> {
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
    return undefined;
  }
  try {
    return JSON.parse(text);
  } catch (error) {
    throw new Error(`the call is not JSON: ${messageOf(error)}`);
  }
}
