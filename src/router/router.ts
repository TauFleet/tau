import {type MessageShape, toJson} from '@bufbuild/protobuf';
import {ValueSchema} from '@bufbuild/protobuf/wkt';
import {
  type CallOptions,
  type Client,
  Code,
  ConnectError,
  createClient,
  type Transport,
} from '@connectrpc/connect';
import {readAgent} from '../api/agent.js';
import {readStatus, readTrace} from '../api/forms.js';
import {
  type Agent,
  AGENT_NAME,
  type ListedRun,
  type Status,
  type Trace,
} from '../api/model.js';
import {compareText, messageOf} from '../api/util.js';
import {
  agentJson,
  Agents,
  type Backend,
  isLost,
  Runs,
  statusJson,
} from '../rpc/index.js';

/**
 * The router (docs/spec/router.md): a backend in front of named upstreams, each
 * a backend that serves `tau.v1`, their agents one catalog by name, one whose
 * name several upstreams give by its qualified name, `<upstream>:<name>`, and
 * each run carried to the upstream it is for, its id `<upstream>/<id>`.
 */

/** A backend the router is in front of. */
export interface Upstream {
  /**
   * Its name, one an agent may have: what qualifies its agents' names, and the
   * prefix of its runs' ids.
   */
  readonly name: string;
  /**
   * A Connect transport to a backend that serves `tau.v1`, which adds what
   * the upstream must be told, such as headers saying who calls; none while the
   * upstream is away, not there now, as while it restarts, though its caller
   * reaches it.
   */
  readonly transport?: Transport;
}

/** An upstream that is there, with its clients. */
interface Reached {
  readonly name: string;
  readonly agents: Client<typeof Agents>;
  readonly runs: Client<typeof Runs>;
}

/** The upstreams a call reaches: those there now, and the others' names. */
interface Upstreams {
  readonly there: readonly Reached[];
  readonly away: readonly string[];
}

/** Gives the upstreams a call reaches; aborting `signal` gives up asking. */
type Reach = (signal: AbortSignal) => Promise<Upstreams>;

/** What an upstream gives of a run's result, a message at a time. */
type ResultResponse = MessageShape<typeof Runs.method.result.output>;

/** An agent, as the upstream that runs it describes it. */
interface Source {
  readonly upstream: Reached;
  readonly agent: Agent;
}

/** What one upstream lists, and what its list is missing. */
interface Listing<T> {
  readonly all: readonly T[];
  readonly missing: readonly string[];
}

/** What each upstream there lists, by its name, and what is missing. */
interface Listings<T> {
  readonly lists: ReadonlyArray<{
    readonly name: string;
    readonly all: readonly T[];
  }>;
  readonly missing: readonly string[];
}

/**
 * A `Backend`, as `routes` of `@sleepymug/tau/rpc` serves it, in front of the
 * upstreams `upstreams` gives, asked again for each call, as those the call's
 * caller reaches, those away among them.
 */
export function router(
  upstreams: (signal: AbortSignal) => Promise<readonly Upstream[]>,
): Backend {
  const reach: Reach = async signal => reached(await upstreams(signal));
  return {
    agents: signal => listAgents(reach, signal),
    async describe(name, signal) {
      const {agent} = await sourceOf(reach, name, signal);
      return {...agent, name};
    },
    submit: (call, start, signal) => submit(reach, call, start, signal),
    status: (id, signal) => statusOf(reach, id, signal),
    result: (id, signal) => resultOf(reach, id, signal),
    trace: (id, signal) => traceOf(reach, id, signal),
    async release(id) {
      const run = await runOf(reach, id, new AbortController().signal);
      await answer(run.upstream, run.upstream.runs.release({id: run.id}));
    },
    runs: signal => listRuns(reach, signal),
  };
}

// The upstreams.

/**
 * `upstreams`, those there with their clients. Throws for a name that no agent
 * may have, or that two have.
 */
function reached(upstreams: readonly Upstream[]): Upstreams {
  const names = new Set<string>();
  const there: Reached[] = [];
  const away: string[] = [];
  for (const {name, transport} of upstreams) {
    if (!AGENT_NAME.test(name) || names.has(name)) {
      throw new TypeError(
        `the upstreams are named once each, as an agent may be: ${JSON.stringify(name)}`,
      );
    }
    names.add(name);
    if (transport === undefined) {
      away.push(name);
    } else {
      const agents = createClient(Agents, transport);
      const runs = createClient(Runs, transport);
      there.push({name, agents, runs});
    }
  }
  return {there, away};
}

/**
 * The upstream `name`, which must be there now: `none` is thrown when no
 * upstream has the name, and `whose` says what is its, for one that is away.
 */
function upstreamNamed(
  {there, away}: Upstreams,
  name: string,
  none: ConnectError,
  whose: string,
): Reached {
  const upstream = there.find(one => one.name === name);
  if (upstream !== undefined) return upstream;
  if (!away.includes(name)) throw none;
  // It may be there again, as once it restarted, and knows its runs.
  throw new ConnectError(
    `the upstream ${name}, whose ${whose}, is not there now`,
    Code.Unavailable,
  );
}

/**
 * What each upstream lists, as `list` asks one there now, and what is
 * missing: `what`, of each that is away, or whose list fails.
 */
async function listed<T>(
  reach: Reach,
  what: string,
  list: (upstream: Reached) => Promise<Listing<T>>,
  signal: AbortSignal,
): Promise<Listings<T>> {
  const {there, away} = await reach(signal);
  const missing = away.map(
    name => `${what} of the upstream ${name}: it is not there now`,
  );
  const listOf = async (upstream: Reached) => {
    const {name} = upstream;
    try {
      const {all, missing: its} = await list(upstream);
      missing.push(...its.map(each => `${each}, of the upstream ${name}`));
      return {name, all};
    } catch (error) {
      signal.throwIfAborted();
      const {rawMessage} = ConnectError.from(error);
      missing.push(`${what} of the upstream ${name}: ${rawMessage}`);
      return {name, all: []};
    }
  };
  const lists = await Promise.all(there.map(listOf));
  return {lists, missing: missing.sort()};
}

// Their agents.

async function listAgents(
  reach: Reach,
  signal: AbortSignal,
): ReturnType<Backend['agents']> {
  const {lists, missing} = await listed(
    reach,
    'the agents',
    upstream => agentsOf(upstream, signal),
    signal,
  );
  const givers = new Map<string, number>();
  for (const {name} of lists.flatMap(({all}) => all)) {
    givers.set(name, (givers.get(name) ?? 0) + 1);
  }
  const agents: Agent[] = [];
  for (const {name: upstream, all} of lists) {
    for (const agent of all) {
      // One qualified already is of a router's behind this one.
      const isPlain = givers.get(agent.name) === 1 && !agent.name.includes(':');
      const name = qualified(upstream, agent.name);
      agents.push(isPlain ? agent : {...agent, name});
    }
  }
  agents.sort((a, b) => compareText(a.name, b.name));
  return {agents, missing};
}

/** The agents `upstream` lists, checked, each listed once. */
async function agentsOf(
  upstream: Reached,
  signal: AbortSignal,
): Promise<Listing<Agent>> {
  const {agents, missing} = await answer(
    upstream,
    upstream.agents.list({}, options(signal)),
  );
  const all = agents.map(message =>
    checked(upstream, () => readAgent(agentJson(message))),
  );
  const names = all.map(({name}) => name);
  const twice = names.find((name, at) => names.indexOf(name) !== at);
  if (twice !== undefined) {
    throw broke(upstream, `it lists the agent ${twice} twice`);
  }
  return {all, missing};
}

/**
 * The agent `name` of `upstream`, as it describes it; none for a name it runs
 * no agent of. Fails `unavailable` for one that is away after all.
 */
async function agentOf(
  upstream: Reached,
  name: string,
  signal: AbortSignal,
): Promise<Agent | undefined> {
  let message;
  try {
    ({agent: message} = await answer(
      upstream,
      upstream.agents.describe({name}, options(signal)),
    ));
  } catch (error) {
    if (isOf(error, Code.NotFound)) return undefined;
    throw error;
  }
  if (message === undefined) {
    throw broke(upstream, `it described ${name} as nothing`);
  }
  const agent = checked(upstream, () => readAgent(agentJson(message)));
  if (agent.name !== name) {
    throw broke(upstream, `asked for ${name}, it described ${agent.name}`);
  }
  return agent;
}

/**
 * The one upstream whose agent a call names by `name`, and the agent, as it
 * names it: by its qualified name, the upstream's that it begins with; else
 * the only one there is of that name.
 */
async function sourceOf(
  reach: Reach,
  name: string,
  signal: AbortSignal,
): Promise<Source> {
  const upstreams = await reach(signal);
  return name.includes(':')
    ? sourceQualified(upstreams, name, signal)
    : sourceAlone(upstreams, name, signal);
}

/** The agent of the qualified name `name`. */
async function sourceQualified(
  upstreams: Upstreams,
  name: string,
  signal: AbortSignal,
): Promise<Source> {
  const at = name.indexOf(':');
  const none = new ConnectError(`no agent ${name}`, Code.NotFound);
  const upstream = upstreamNamed(
    upstreams,
    name.slice(0, at),
    none,
    `agent ${name} would be`,
  );
  const agent = await agentOf(upstream, name.slice(at + 1), signal);
  if (agent === undefined) throw none;
  return {upstream, agent};
}

/** The agent `name` of the only upstream that runs one of that name. */
async function sourceAlone(
  {there, away}: Upstreams,
  name: string,
  signal: AbortSignal,
): Promise<Source> {
  const lost = [...away];
  const sourceIn = async (upstream: Reached): Promise<Source | undefined> => {
    try {
      const agent = await agentOf(upstream, name, signal);
      return agent === undefined ? undefined : {upstream, agent};
    } catch (error) {
      if (!isOf(error, Code.Unavailable)) throw error;
      lost.push(upstream.name);
      return undefined;
    }
  };
  const found = await Promise.all(there.map(sourceIn));
  const sources = found.filter(source => source !== undefined);
  const [source] = sources;
  if (source === undefined) throw noAgent(name, lost);
  if (sources.length > 1) {
    const names = sources.map(({upstream}) => qualified(upstream.name, name));
    throw new ConnectError(
      `${name} names more than one agent: call one by its qualified name, ${names.join(' or ')}`,
      Code.FailedPrecondition,
    );
  }
  return source;
}

/** The failure of no upstream there running an agent `name`, `lost` not. */
function noAgent(name: string, lost: readonly string[]): ConnectError {
  if (lost.length === 0) {
    return new ConnectError(`no agent ${name}`, Code.NotFound);
  }
  const named = [...lost].sort().map(upstream => `the upstream ${upstream}`);
  return new ConnectError(
    `no agent ${name}, unless it is of ${named.join(' and of ')}, not there now`,
    Code.Unavailable,
  );
}

// Their runs.

async function submit(
  reach: Reach,
  call: AsyncIterable<Uint8Array>,
  start: Parameters<Backend['submit']>[1],
  signal: AbortSignal,
): Promise<string> {
  const {upstream, agent} = await sourceOf(reach, start.agent, signal);
  const requests = submitRequests({...start, agent: agent.name}, call);
  const {id} = await answer(
    upstream,
    upstream.runs.submit(requests, options(signal)),
  );
  if (id === '') throw broke(upstream, 'submit gave no id');
  return `${upstream.name}/${id}`;
}

/** What a submit sends: `start`, then `call`, the archive as it came. */
async function* submitRequests(
  start: Parameters<Backend['submit']>[1],
  call: AsyncIterable<Uint8Array>,
) {
  yield {request: {case: 'start' as const, value: start}};
  for await (const chunk of call) {
    yield {request: {case: 'chunk' as const, value: chunk}};
  }
}

/** The upstream that runs the run `id`, and the run's id there. */
async function runOf(
  reach: Reach,
  id: string,
  signal: AbortSignal,
): Promise<{upstream: Reached; id: string}> {
  const none = new ConnectError(`no run ${id}`, Code.NotFound);
  const at = id.indexOf('/');
  if (at <= 0) throw none;
  const upstream = upstreamNamed(
    await reach(signal),
    id.slice(0, at),
    none,
    `run ${id} is`,
  );
  return {upstream, id: id.slice(at + 1)};
}

async function statusOf(
  reach: Reach,
  id: string,
  signal: AbortSignal,
): Promise<Status> {
  const {upstream, id: there} = await runOf(reach, id, signal);
  const {state} = await answer(
    upstream,
    upstream.runs.status({id: there}, options(signal)),
  );
  return checked(upstream, () => readStatus(statusJson(state)), {
    what: `the status of ${id}`,
  });
}

async function resultOf(
  reach: Reach,
  id: string,
  signal: AbortSignal,
): ReturnType<Backend['result']> {
  const {upstream, id: there} = await runOf(reach, id, signal);
  const answered = upstream.runs.result({id: there}, options(signal));
  const responses = answered[Symbol.asyncIterator]();
  const first = await answer(upstream, responses.next());
  const response = first.done === true ? undefined : first.value.response;
  if (response?.case !== 'result' || response.value < 1) {
    throw broke(
      upstream,
      `the result of ${id} did not first give the result's number`,
    );
  }
  const archive = archiveOf(upstream, id, responses);
  return {result: response.value, archive};
}

/**
 * The archive of the result of the run `id`, which `responses` of `upstream`
 * give after the result's number.
 */
async function* archiveOf(
  upstream: Reached,
  id: string,
  responses: AsyncIterator<ResultResponse>,
): AsyncGenerator<Uint8Array> {
  for (
    let next = await answer(upstream, responses.next());
    next.done !== true;
    next = await answer(upstream, responses.next())
  ) {
    const {response} = next.value;
    if (response.case !== 'chunk') {
      throw broke(upstream, `the result of ${id} gave its number twice`);
    }
    yield response.value;
  }
}

async function traceOf(
  reach: Reach,
  id: string,
  signal: AbortSignal,
): Promise<Trace> {
  const {upstream, id: there} = await runOf(reach, id, signal);
  const {format, events} = await answer(
    upstream,
    upstream.runs.trace({id: there}, options(signal)),
  );
  const read = (): Trace =>
    readTrace({
      format,
      events: events.map(event => toJson(ValueSchema, event)),
    });
  return checked(upstream, read, {what: `the trace of ${id}`});
}

async function listRuns(
  reach: Reach,
  signal: AbortSignal,
): ReturnType<Backend['runs']> {
  const {lists, missing} = await listed(
    reach,
    'the runs',
    upstream => runsOf(upstream, signal),
    signal,
  );
  return {runs: lists.flatMap(({all}) => all), missing};
}

/** The runs `upstream` lists, checked, each by its id of the router's. */
async function runsOf(
  upstream: Reached,
  signal: AbortSignal,
): Promise<Listing<ListedRun>> {
  const {runs, missing} = await answer(
    upstream,
    upstream.runs.list({}, options(signal)),
  );
  const all = runs.map(({id, agent, state}): ListedRun => {
    if (id === '' || agent === '') {
      throw broke(upstream, 'it listed a run without its id or its agent');
    }
    const status = checked(upstream, () => readStatus(statusJson(state)), {
      what: `the status of its run ${id}`,
    });
    return {id: `${upstream.name}/${id}`, agent, status};
  });
  return {all, missing};
}

// What they all share.

/** The qualified name of `upstream`'s agent `name`. */
function qualified(upstream: string, name: string): string {
  return `${upstream}:${name}`;
}

function options(signal: AbortSignal): CallOptions {
  return {signal};
}

/** Whether `error` is a call's failure with the code `code`. */
function isOf(error: unknown, code: Code): boolean {
  return error instanceof ConnectError && error.code === code;
}

/**
 * What `upstream` answers `call`; a call it could not be reached for, or that
 * was lost before it answered, fails `unavailable`, not as its answer.
 */
async function answer<T>(upstream: Reached, call: Promise<T>): Promise<T> {
  try {
    return await call;
  } catch (error) {
    if (!isLost(error)) throw error;
    const {rawMessage} = ConnectError.from(error);
    throw new ConnectError(
      `the upstream ${upstream.name} could not be reached: ${rawMessage}`,
      Code.Unavailable,
      undefined,
      undefined,
      error,
    );
  }
}

/**
 * What `read` gives of what `upstream` sent, checked as it reads it; `what`
 * names what it sent, for the failure.
 */
function checked<T>(
  upstream: Reached,
  read: () => T,
  {what}: {what?: string} = {},
): T {
  try {
    return read();
  } catch (error) {
    const problem = messageOf(error);
    throw broke(upstream, what === undefined ? problem : `${what}: ${problem}`);
  }
}

/** A failure: `upstream` broke tau's protocol, as `problem` says. */
function broke(upstream: Reached, problem: string): ConnectError {
  return new ConnectError(
    `the upstream ${upstream.name} broke tau's protocol: ${problem}`,
    Code.Internal,
  );
}
