import {spawn} from 'node:child_process';
import {mkdir, readFile, writeFile} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {parseArgs} from 'node:util';
import {
  type Agent,
  type Call,
  type Json,
  NAME,
  isReference,
  readCall,
  type Trace,
} from '../api/index.js';
import type {Adaptor} from '../adaptor/index.js';
import type {TafAdaptor} from '../taf/adaptor/adaptor.js';
import type {
  Result,
  ResultOptions,
  RunOptions,
  TauClient,
  TauRun,
} from '../client/client.js';
import type {RegisterOptions, TafClient} from '../taf/client/index.js';
import {traceLines} from '../client/trace.js';
import {messageOf} from '../api/util.js';
import {
  defaultClient,
  defaultTafClient,
  type DefaultTafClientOptions,
} from '../setup/index.js';
import {config, type ConfigCommand, ConfigUsageError} from './config.js';
import {usageOf} from './usage.js';

/** The `tau` command (docs/spec/client.md#the-tau-command). */

const USAGE = [
  'usage: tau agents [--adaptor <name>]      list the agents of the backend, a line each: its name, and what it does',
  '       tau describe <agent> [--adaptor <name>]',
  '                                          what an agent takes, as JSON',
  '       tau usage <agent> [--adaptor <name>]',
  '                                          how to run an agent, as text',
  '       tau check <agent> [call] [--adaptor <name>]',
  '                                          check an agent, and a call of it, without running it',
  '       tau run <agent> [call] [--adaptor <name>] [--trace <file>] [--text]',
  '                                          run an agent, wait for it, release it, and print its result',
  '       tau exec <program> [arg …]         run a node program, its imports of @sleepymug/tau finding this',
  "                                          command's; and exit as it exits",
  '       tau start <agent> [call] [--adaptor <name>]',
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
  '       tau runs [--adaptor <name>]        list the runs the backend knows, a line of JSON each',
  '       tau register <dir> [--name <name>] [--adaptor <name>]',
  '                                          have the backend keep a TAF as its agent, by the name, or its',
  "                                          directory's base name; and print the name",
  '       tau unregister <name> [--adaptor <name>]',
  '                                          have the backend drop the TAF it keeps as its agent of the name',
  '       tau config [<key> [<value>]] [--unset]',
  "                                          print the config, or a key's value; or set a key, or drop it",
  '',
  "An agent is the backend's, by its name, or a TAF, by its directory: an argument that is . or .., or",
  'has a /, such as ./plan-trip, is a directory, whose TAF goes with the call.',
  "A call is pairs after the agent: name=value, a declared file's path, or a string arg; name:=json, any",
  'JSON; a declared file named again, a list of paths. The rest of a call, such as an extra file, goes',
  'as JSON, {"files": {...}, "args": {...}}: --call <file>, - for stdin, or --call-json \'<json>\',',
  'which the pairs add to. Its paths are relative to the working directory.',
  "A declared file's value <scheme>:<rest>, such as repo=vol:data, is no path but a reference, to what",
  'the backend has; a path that begins so is given as ./<path>.',
  'result and finish keep nothing of the call: they put the outputs of the files they are given pairs',
  'for, name=path, out or replace, and no other.',
  '`tau usage <agent>` shows the pairs an agent takes. Several runs, or calls made from data, are a',
  "script's, written for the task at hand, on the SDK, @sleepymug/tau, which tau exec runs.",
  '',
  'A result is printed as JSON, {result, ok, text, failure}: its number, whether it succeeded, its final',
  'text, and why it failed, if it did; --text prints the text alone, and why it failed on stderr.',
  "--trace writes the run's trace to the file, as tau trace prints it, once it finished.",
  'It exits with 0 when it did what it was asked, and the run succeeded; 1 when the run failed;',
  '2 for a command line that is not one; 3 when it could not do what it was asked; 130 interrupted;',
  '141 when the reader of its output was gone, as `tau … | head` leaves it, ending at once, saying nothing.',
  '',
  "A verb goes through --adaptor, or $TAU_ADAPTOR, or the config's adaptor, or dummy: dummy, a dry run",
  'in this process, echoing the prompt, its TAFs and runs kept in $TAU_STATE_DIR; fleet, the agents',
  "and runs of fleet's tau service, and TAFs at its taf service, as fleet finds them; or rpc, a",
  'backend that serves tau.v1 and taf.v1 on a Unix socket, at $TAU_RPC_SOCKET, its calls below',
  "$TAU_RPC_PATH, or at the config's. A run's id names its adaptor. An interrupt releases the run of",
  'run, and stops the waiting of finish; a second ends the command at once. Both wait for a backend that',
  'cannot be reached, saying so on stderr, until it answers.',
  '',
  'The config is YAML, at $TAU_CONFIG, or tau/config.yaml in $XDG_CONFIG_HOME, or in ~/.config:',
  '  adaptor: fleet',
  '  adaptors:',
  '    rpc: { socket: /run/backend.sock, path: /taf }',
  'tau config adaptor fleet sets its adaptor; its keys are adaptor, adaptors.rpc.socket and',
  'adaptors.rpc.path.',
].join('\n');

/** What the command reads and writes, and what it runs on. */
export interface CliContext {
  readonly cwd: string;
  readonly env: {readonly [name: string]: string | undefined};
  readonly stdin: AsyncIterable<Uint8Array | string>;
  readonly stdout: (text: string) => void;
  readonly stderr: (text: string) => void;
  /** The adaptors, by name; by default the setup's `defaultAdaptors`. */
  readonly adaptors?: {readonly [name: string]: Adaptor};
  /**
   * The TAF adaptors, by name; by default the setup's `defaultTafAdaptors`, or,
   * for `adaptors` given, none.
   */
  readonly tafAdaptors?: {readonly [name: string]: TafAdaptor};
  /**
   * Aborted when the command is interrupted: a run started by `run` is
   * released, and `finish` stops waiting; `exec` leaves it to its program,
   * whose stdio is the process's own.
   */
  readonly signal?: AbortSignal;
}

/** The options a verb may take, beside a call's. */
type Option = 'adaptor' | 'trace' | 'text' | 'release' | 'name';

/** What each kind of target is, as the command line names it. */
const TARGETS = {
  agent: "an agent's name, or a TAF's directory",
  run: "a run's id",
  dir: "a TAF's directory",
  name: "an agent's name",
} as const;

/**
 * What a verb takes: its target, an agent, a run's id, a TAF's directory, an
 * agent's name, or nothing; whether pairs, a call's or targets; and which
 * options.
 */
interface Takes {
  readonly target: keyof typeof TARGETS | 'none';
  readonly pairs?: 'call' | 'targets';
  readonly options: readonly Option[];
}

const VERBS: {readonly [verb: string]: Takes} = {
  agents: {target: 'none', options: ['adaptor']},
  describe: {target: 'agent', options: ['adaptor']},
  usage: {target: 'agent', options: ['adaptor']},
  check: {target: 'agent', pairs: 'call', options: ['adaptor']},
  run: {target: 'agent', pairs: 'call', options: ['adaptor', 'trace', 'text']},
  start: {target: 'agent', pairs: 'call', options: ['adaptor']},
  status: {target: 'run', options: []},
  result: {target: 'run', pairs: 'targets', options: ['text']},
  trace: {target: 'run', options: []},
  finish: {
    target: 'run',
    pairs: 'targets',
    options: ['release', 'trace', 'text'],
  },
  release: {target: 'run', options: []},
  runs: {target: 'none', options: ['adaptor']},
  register: {target: 'dir', options: ['adaptor', 'name']},
  unregister: {target: 'name', options: ['adaptor']},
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
  /** The verb's target, as the command line gives it. */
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
  if (argv[0] === 'config') return configure(argv.slice(1), context);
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
    const options = clientOptions(command, context);
    const client = await defaultClient(options);
    const tafs = await defaultTafClient(options);
    return await new Execution(command, client, tafs, context).perform();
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

/** What the clients `command` runs on are made of, as it and `context` say. */
function clientOptions(
  {values}: Command,
  {cwd, env, adaptors, tafAdaptors}: CliContext,
): DefaultTafClientOptions {
  const options: Writable<DefaultTafClientOptions> = {cwd, env};
  if (values.adaptor !== undefined) options.adaptor = values.adaptor;
  if (adaptors !== undefined) options.adaptors = adaptors;
  if (tafAdaptors !== undefined) options.tafAdaptors = tafAdaptors;
  return options;
}

/** A `T` whose keys can be set. */
type Writable<T> = {-readonly [key in keyof T]: T[key]};

/**
 * `tau exec <program> [arg …]`: run `program` with this `node`, its args
 * after it, its imports of `@sleepymug/tau` finding this package
 * (./sdk-hooks.ts), its stdio the command's; gives its exit code, or, for one a
 * signal ended, 128 and the signal's number. An interrupt is the program's,
 * which a terminal sends it too: the command waits for it to end.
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

/**
 * `tau config [<key> [<value>]] [--unset]`: print the config file, or a key's
 * value; or set a key, or drop it (./config.ts); gives the exit code.
 */
async function configure(
  argv: readonly string[],
  context: CliContext,
): Promise<number> {
  try {
    const adaptors =
      context.adaptors === undefined
        ? undefined
        : Object.keys(context.adaptors);
    context.stdout(await config(configCommandOf(argv), context, adaptors));
    return 0;
  } catch (error) {
    if (error instanceof ConfigUsageError) {
      context.stderr(`tau: ${error.message}\n${USAGE}\n`);
      return 2;
    }
    context.stderr(`tau: ${messageOf(error)}\n`);
    return 3;
  }
}

/** The command line `argv` of `tau config`, read. Throws what is not one. */
function configCommandOf(argv: readonly string[]): ConfigCommand {
  let parsed;
  try {
    parsed = parseArgs({
      args: [...argv],
      allowPositionals: true,
      strict: true,
      options: {unset: {type: 'boolean'}},
    });
  } catch (error) {
    throw new ConfigUsageError(messageOf(error));
  }
  const [key, value, ...more] = parsed.positionals;
  if (more.length > 0) {
    throw new ConfigUsageError(`tau config takes no ${more.join(' ')}`);
  }
  const command: Writable<ConfigCommand> = {
    unset: parsed.values.unset === true,
  };
  if (key !== undefined) command.key = key;
  if (value !== undefined) command.value = value;
  return command;
}

/**
 * A command, done by `client`, or, for a TAF, by `tafs`; each verb gives the
 * exit code.
 */
class Execution {
  /** What a verb is stopped by: the command's interrupt, if it has one. */
  private readonly abort: {readonly signal?: AbortSignal};
  /** The directory of the TAF the command names; none for an agent's name. */
  private readonly dir: string | undefined;
  /** The agent, as `agents` names it. */
  private readonly agent: string;
  /**
   * An agent by its name is the client's, a TAF by its directory the TAF
   * client's, whose verbs are the same.
   */
  private readonly agents: Pick<
    TafClient,
    'describe' | 'check' | 'start' | 'run'
  >;

  constructor(
    private readonly command: Command,
    private readonly client: TauClient,
    private readonly tafs: TafClient,
    private readonly context: CliContext,
  ) {
    const {signal, cwd} = context;
    this.abort = signal === undefined ? {} : {signal};
    this.dir = tafDirOf(command.target, cwd);
    this.agent = this.dir ?? command.target;
    this.agents = this.dir === undefined ? client : tafs;
  }

  /** Do what the command asks. */
  async perform(): Promise<number> {
    switch (this.command.verb) {
      case 'agents':
        return this.listAgents();
      case 'describe':
        return this.describe();
      case 'usage':
        return this.usage();
      case 'check':
        return this.check();
      case 'run':
        return this.run();
      case 'start':
        return this.start();
      case 'status':
        return this.status();
      case 'result':
        return this.result();
      case 'trace':
        return this.trace();
      case 'finish':
        return this.finish();
      case 'runs':
        return this.listRuns();
      case 'register':
        return this.register();
      case 'unregister':
        return this.unregister();
      default:
        return this.release();
    }
  }

  // The verbs of the backend.

  private async listAgents(): Promise<number> {
    const {agents, missing} = await this.client.agents(this.abort);
    this.context.stdout(agentLines(agents));
    this.context.stderr(missingLines(missing));
    return 0;
  }

  private async listRuns(): Promise<number> {
    const {runs, missing} = await this.client.runs(this.abort);
    for (const run of runs) {
      this.context.stdout(`${JSON.stringify(run)}\n`);
    }
    this.context.stderr(missingLines(missing));
    return 0;
  }

  private async register(): Promise<number> {
    const {target, values} = this.command;
    const dir = path.resolve(this.context.cwd, target);
    const options: Writable<RegisterOptions> = {...this.abort};
    if (values.name !== undefined) options.name = values.name;
    const {name} = await this.tafs.register(dir, options);
    this.context.stdout(`${name}\n`);
    return 0;
  }

  private async unregister(): Promise<number> {
    await this.tafs.unregister(this.command.target, this.abort);
    return 0;
  }

  // The verbs of an agent.

  private async describe(): Promise<number> {
    const agent = await this.described();
    this.context.stdout(`${JSON.stringify(agent, undefined, 2)}\n`);
    return 0;
  }

  private async usage(): Promise<number> {
    const agent = await this.described();
    this.context.stdout(usageOf(agent, this.command.target));
    return 0;
  }

  private async check(): Promise<number> {
    const {command, context, agent} = this;
    const {target} = command;
    const {files} = await this.described();
    if (!givesCall(command)) {
      const what = this.dir === undefined ? 'an agent' : 'a TAF';
      context.stdout(`${target}: ${what}\n`);
      return 0;
    }
    const call = await callOf(command, context, files);
    await this.agents.check(agent, call, {cwd: context.cwd, ...this.abort});
    context.stdout(`${target}: the call fits the agent\n`);
    return 0;
  }

  private async run(): Promise<number> {
    const {files} = await this.described();
    const call = await callOf(this.command, this.context, files);
    const options: Writable<RunOptions> = {
      cwd: this.context.cwd,
      ...this.abort,
      unreachable: error => this.sayUnreachable(error),
    };
    const file = this.command.values.trace;
    if (file !== undefined) {
      options.trace = trace => this.writeTrace(file, trace);
    }
    return this.print(await this.agents.run(this.agent, call, options));
  }

  private async start(): Promise<number> {
    const {cwd} = this.context;
    const {files} = await this.described();
    const call = await callOf(this.command, this.context, files);
    const options = {cwd, ...this.abort};
    const {id} = await this.agents.start(this.agent, call, options);
    this.context.stdout(`${id}\n`);
    return 0;
  }

  private described(): Promise<Agent> {
    return this.agents.describe(this.agent, this.abort);
  }

  // The verbs of a run.

  private async status(): Promise<number> {
    const status = await this.hydrated().status(this.abort);
    this.context.stdout(`${JSON.stringify(status)}\n`);
    return 0;
  }

  private async result(): Promise<number> {
    const run = this.hydrated();
    return this.print(await run.result(this.resultOptions()));
  }

  private async trace(): Promise<number> {
    const trace = await this.hydrated().trace(this.abort);
    this.context.stdout(traceLines(trace));
    return 0;
  }

  /**
   * What stops the finishing releases nothing; once it finished, its trace, if
   * asked, is written, and then, if asked, it is released, even when the trace
   * could not be.
   */
  private async finish(): Promise<number> {
    const {trace: file, release} = this.command.values;
    const run = this.hydrated();
    const result = await run.finish({
      ...this.resultOptions(),
      unreachable: error => this.sayUnreachable(error),
    });
    try {
      if (file !== undefined) {
        await this.writeTrace(file, await run.trace(this.abort));
      }
    } finally {
      if (release === true) await run.release();
    }
    return this.print(result);
  }

  private async release(): Promise<number> {
    await this.hydrated().release();
    return 0;
  }

  private hydrated(): TauRun {
    return this.client.hydrate(this.command.target);
  }

  /** Where the command has a result's outputs put, and what stops it. */
  private resultOptions(): ResultOptions {
    const {cwd} = this.context;
    return {...targetsOf(this.command), cwd, ...this.abort};
  }

  // What they print and write.

  /** Print `result`, as the command asks; gives the exit code it means. */
  private print(result: Result): number {
    const {text, failure, ok} = result;
    const {context} = this;
    if (this.command.values.text !== true) {
      context.stdout(`${JSON.stringify(result)}\n`);
    } else {
      if (text !== '') {
        context.stdout(text.endsWith('\n') ? text : `${text}\n`);
      }
      if (failure !== undefined) context.stderr(`tau: ${failure}\n`);
    }
    return ok ? 0 : 1;
  }

  private async writeTrace(name: string, trace: Trace): Promise<void> {
    const file = path.resolve(this.context.cwd, name);
    await mkdir(path.dirname(file), {recursive: true});
    await writeFile(file, traceLines(trace));
  }

  private sayUnreachable(error: Error): void {
    this.context.stderr(
      `tau: ${messageOf(error)}; waiting until the backend can be reached\n`,
    );
  }
}

/** Each agent's name, and what it does, if it says, a line each. */
function agentLines(agents: readonly Agent[]): string {
  const width = Math.max(0, ...agents.map(({name}) => name.length));
  return agents
    .map(({name, description}) =>
      description === undefined
        ? `${name}\n`
        : `${name.padEnd(width)}  ${description}\n`,
    )
    .join('');
}

/** What a list is missing, a line each. */
function missingLines(missing: readonly string[]): string {
  return missing.map(what => `tau: missing ${what}\n`).join('');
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
      name: {type: 'string'},
      help: {type: 'boolean', short: 'h'},
    },
  });
}

/** The command line `argv`, read, or `help`. Throws what is not one. */
function commandOf(argv: readonly string[]): Command | 'help' {
  const {values, positionals} = parse(argv);
  if (values.help === true) return 'help';
  const [verb, ...rest] = positionals;
  if (verb === undefined) throw new UsageError('no command');
  const takes = Object.hasOwn(VERBS, verb) ? VERBS[verb] : undefined;
  if (takes === undefined) throw new UsageError(`no command ${verb}`);
  const [target = '', ...pairs] =
    takes.target === 'none' ? ['', ...rest] : rest;
  if (takes.target !== 'none' && target === '') {
    throw new UsageError(`tau ${verb} takes ${TARGETS[takes.target]}`);
  }
  if (pairs.length > 0 && takes.pairs === undefined) {
    throw new UsageError(`tau ${verb} takes no ${pairs.join(' ')}`);
  }
  for (const option of Object.keys(values) as Array<keyof typeof values>) {
    if (values[option] !== undefined && !takesOption(takes, option)) {
      throw new UsageError(`tau ${verb} takes no --${option}`);
    }
  }
  if (values.call !== undefined && values['call-json'] !== undefined) {
    throw new UsageError('give a call as JSON once: --call or --call-json');
  }
  return {verb, target, pairs: pairs.map(pairOf), values};
}

/** Whether a verb, as `takes` says, takes `option`, its own or a call's. */
function takesOption(takes: Takes, option: string): boolean {
  if (option === 'call' || option === 'call-json') {
    return takes.pairs === 'call';
  }
  return takes.options.includes(option as Option);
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
 * The directory, in `cwd`, of the TAF `target` names, as the command line gives
 * it: for `.`, `..`, or what has a `/`; none for an agent's name.
 */
function tafDirOf(target: string, cwd: string): string | undefined {
  return target === '.' || target === '..' || target.includes('/')
    ? path.resolve(cwd, target)
    : undefined;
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

/**
 * The call `command` gives, of an agent that declares `files`: its JSON, if
 * any, and then its pairs, each replacing what the JSON gives its name: a
 * declared file's in `files`, given a path or a reference, or, named more than
 * once, a list of paths, or its JSON; anything else's in `args`. Read as
 * `readCall` reads a call.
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
    const [pair] = pairs as [Pair];
    const isFile = Object.hasOwn(declared, name);
    if (!isFile && pairs.length === 1) {
      more[name] = pair.value;
    } else if (pairs.length === 1) {
      given[name] = fileOf(pair);
    } else if (isFile && pairs.every(isPath)) {
      given[name] = pairs.map(({value}) => value);
    } else {
      throw new UsageError(
        `${name} is given more than once, as only a declared file's paths may be, each ${name}=<path>`,
      );
    }
  }
  return readCall({files: given, args: more});
}

/** Whether a declared file's `pair` gives a path, not JSON or a reference. */
function isPath({json, value}: Pair): boolean {
  return !json && !isReference(value);
}

/** A declared file as its `pair` gives it: a path, a reference, or its JSON. */
function fileOf(pair: Pair): Json {
  if (pair.json || isPath(pair)) return pair.value;
  return {ref: pair.value};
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
