import {toJson} from '@bufbuild/protobuf';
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
import {type Agent, AGENT_NAME, type ListedRun} from '../api/model.js';
import {messageOf} from '../api/util.js';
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

/**
 * A `Backend`, as `routes` of `@sleepymug/tau/rpc` serves it, in front of the
 * upstreams `upstreams` gives, asked again for each call, as those the call's
 * caller reaches, those away among them.
 */
export function router(
  upstreams: (signal: AbortSignal) => Promise<readonly Upstream[]>,
): Backend {
  const reached = async (signal: AbortSignal): Promise<Upstreams> => {
    const all = await upstreams(signal);
    const names = new Set<string>();
    for (const {name} of all) {
      if (!AGENT_NAME.test(name) || names.has(name)) {
        throw new TypeError(
          `the upstreams are named once each, as an agent may be: ${JSON.stringify(name)}`,
        );
      }
      names.add(name);
    }
    return {
      there: all.flatMap(({name, transport}) =>
        transport === undefined
          ? []
          : [
              {
                name,
                agents: createClient(Agents, transport),
                runs: createClient(Runs, transport),
              },
            ],
      ),
      away: all
        .filter(({transport}) => transport === undefined)
        .map(({name}) => name),
    };
  };

  /**
   * What each upstream lists, as `list` asks one there now, and what is
   * missing: `what`, of each that is away, or whose list fails.
   */
  const listed = async <T>(
    what: string,
    list: (
      upstream: Reached,
    ) => Promise<{all: readonly T[]; missing: readonly string[]}>,
    signal: AbortSignal,
  ): Promise<{
    lists: Array<{name: string; all: readonly T[]}>;
    missing: string[];
  }> => {
    const {there, away} = await reached(signal);
    const missing = away.map(
      name => `${what} of the upstream ${name}: it is not there now`,
    );
    const lists = await Promise.all(
      there.map(async upstream => {
        const {name} = upstream;
        try {
          const {all, missing: its} = await list(upstream);
          missing.push(...its.map(each => `${each}, of the upstream ${name}`));
          return {name, all};
        } catch (error) {
          signal.throwIfAborted();
          missing.push(
            `${what} of the upstream ${name}: ${ConnectError.from(error).rawMessage}`,
          );
          return {name, all: []};
        }
      }),
    );
    return {lists, missing: missing.sort()};
  };

  /**
   * The agent `name` of `upstream`, as it describes it; none for a name it runs
   * no agent of. Fails `unavailable` for one that is away after all.
   */
  const agentOf = async (
    upstream: Reached,
    name: string,
    signal: AbortSignal,
  ): Promise<Agent | undefined> => {
    let message;
    try {
      ({agent: message} = await answer(
        upstream,
        upstream.agents.describe({name}, options(signal)),
      ));
    } catch (error) {
      if (error instanceof ConnectError && error.code === Code.NotFound) {
        return undefined;
      }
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
  };

  /**
   * The one upstream whose agent a call names by `name`, and the agent, as it
   * names it: by its qualified name, the upstream's that it begins with; else
   * the only one there is of that name.
   */
  const sourceOf = async (
    name: string,
    signal: AbortSignal,
  ): Promise<{upstream: Reached; agent: Agent}> => {
    const {there, away} = await reached(signal);
    const none = (): ConnectError =>
      new ConnectError(`no agent ${name}`, Code.NotFound);
    const at = name.indexOf(':');
    if (at >= 0) {
      const of = name.slice(0, at);
      const upstream = there.find(one => one.name === of);
      if (upstream === undefined) {
        if (!away.includes(of)) throw none();
        throw new ConnectError(
          `the upstream ${of}, whose agent ${name} would be, is not there now`,
          Code.Unavailable,
        );
      }
      const agent = await agentOf(upstream, name.slice(at + 1), signal);
      if (agent === undefined) throw none();
      return {upstream, agent};
    }
    const lost = [...away];
    const sources = (
      await Promise.all(
        there.map(async upstream => {
          try {
            const agent = await agentOf(upstream, name, signal);
            return agent === undefined ? [] : [{upstream, agent}];
          } catch (error) {
            if (
              !(error instanceof ConnectError) ||
              error.code !== Code.Unavailable
            ) {
              throw error;
            }
            lost.push(upstream.name);
            return [];
          }
        }),
      )
    ).flat();
    const [source] = sources;
    if (source === undefined) {
      throw lost.length === 0
        ? none()
        : new ConnectError(
            `no agent ${name}, unless it is of ${upstreamsNamed(lost.sort())}, not there now`,
            Code.Unavailable,
          );
    }
    if (sources.length > 1) {
      throw new ConnectError(
        `${name} names more than one agent: call one by its qualified name, ${sources
          .map(({upstream}) => qualified(upstream.name, name))
          .join(' or ')}`,
        Code.FailedPrecondition,
      );
    }
    return source;
  };

  /** The upstream that runs the run `id`, and the run's id there. */
  const runOf = async (
    id: string,
    signal: AbortSignal,
  ): Promise<{upstream: Reached; id: string}> => {
    const at = id.indexOf('/');
    if (at <= 0) throw new ConnectError(`no run ${id}`, Code.NotFound);
    const name = id.slice(0, at);
    const {there, away} = await reached(signal);
    const upstream = there.find(one => one.name === name);
    if (upstream === undefined) {
      if (!away.includes(name)) {
        throw new ConnectError(`no run ${id}`, Code.NotFound);
      }
      // It may be there again, as once it restarted, and knows its runs.
      throw new ConnectError(
        `the upstream ${name}, whose run ${id} is, is not there now`,
        Code.Unavailable,
      );
    }
    return {upstream, id: id.slice(at + 1)};
  };

  return {
    async agents(signal) {
      const {lists, missing} = await listed(
        'the agents',
        async upstream => {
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
        },
        signal,
      );
      const givers = new Map<string, number>();
      for (const {name} of lists.flatMap(({all}) => all)) {
        givers.set(name, (givers.get(name) ?? 0) + 1);
      }
      return {
        agents: lists
          .flatMap(({name: upstream, all}) =>
            all.map(agent =>
              // One qualified already is of a router's behind this one.
              givers.get(agent.name) === 1 && !agent.name.includes(':')
                ? agent
                : {...agent, name: qualified(upstream, agent.name)},
            ),
          )
          .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0)),
        missing,
      };
    },

    async describe(name, signal) {
      return {...(await sourceOf(name, signal)).agent, name};
    },

    async submit(call, start, signal) {
      const {upstream, agent} = await sourceOf(start.agent, signal);
      const there = {...start, agent: agent.name};
      async function* requests() {
        yield {request: {case: 'start' as const, value: there}};
        for await (const chunk of call) {
          yield {request: {case: 'chunk' as const, value: chunk}};
        }
      }
      const {id} = await answer(
        upstream,
        upstream.runs.submit(requests(), options(signal)),
      );
      if (id === '') throw broke(upstream, 'submit gave no id');
      return `${upstream.name}/${id}`;
    },

    async status(id, signal) {
      const run = await runOf(id, signal);
      const {state} = await answer(
        run.upstream,
        run.upstream.runs.status({id: run.id}, options(signal)),
      );
      return checked(run.upstream, () => readStatus(statusJson(state)), {
        what: `the status of ${id}`,
      });
    },

    async result(id, signal) {
      const {upstream, id: there} = await runOf(id, signal);
      const responses = upstream.runs
        .result({id: there}, options(signal))
        [Symbol.asyncIterator]();
      const first = await answer(upstream, responses.next());
      const result = first.done === true ? undefined : first.value.response;
      if (result?.case !== 'result' || result.value < 1) {
        throw broke(
          upstream,
          `the result of ${id} did not first give the result's number`,
        );
      }
      async function* archive(): AsyncGenerator<Uint8Array> {
        for (
          let next = await answer(upstream, responses.next());
          next.done !== true;
          next = await answer(upstream, responses.next())
        ) {
          if (next.value.response.case !== 'chunk') {
            throw broke(upstream, `the result of ${id} gave its number twice`);
          }
          yield next.value.response.value;
        }
      }
      return {result: result.value, archive: archive()};
    },

    async trace(id, signal) {
      const run = await runOf(id, signal);
      const {format, events} = await answer(
        run.upstream,
        run.upstream.runs.trace({id: run.id}, options(signal)),
      );
      return checked(
        run.upstream,
        () =>
          readTrace({
            format,
            events: events.map(event => toJson(ValueSchema, event)),
          }),
        {what: `the trace of ${id}`},
      );
    },

    async release(id) {
      const run = await runOf(id, new AbortController().signal);
      await answer(run.upstream, run.upstream.runs.release({id: run.id}));
    },

    async runs(signal) {
      const {lists, missing} = await listed(
        'the runs',
        async upstream => {
          const {runs, missing} = await answer(
            upstream,
            upstream.runs.list({}, options(signal)),
          );
          const all = runs.map((run): ListedRun => {
            if (run.id === '' || run.agent === '') {
              throw broke(
                upstream,
                'it listed a run without its id or its agent',
              );
            }
            return {
              id: `${upstream.name}/${run.id}`,
              agent: run.agent,
              status: checked(
                upstream,
                () => readStatus(statusJson(run.state)),
                {
                  what: `the status of its run ${run.id}`,
                },
              ),
            };
          });
          return {all, missing};
        },
        signal,
      );
      return {runs: lists.flatMap(({all}) => all), missing};
    },
  };
}

/** The qualified name of `upstream`'s agent `name`. */
function qualified(upstream: string, name: string): string {
  return `${upstream}:${name}`;
}

/** The upstreams `names`, as a message names them. */
function upstreamsNamed(names: readonly string[]): string {
  return names.map(name => `the upstream ${name}`).join(' and of ');
}

function options(signal: AbortSignal): CallOptions {
  return {signal};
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
    throw new ConnectError(
      `the upstream ${upstream.name} could not be reached: ${ConnectError.from(error).rawMessage}`,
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
    throw broke(
      upstream,
      what === undefined ? messageOf(error) : `${what}: ${messageOf(error)}`,
    );
  }
}

/** A failure: `upstream` broke tau's protocol, as `problem` says. */
function broke(upstream: Reached, problem: string): ConnectError {
  return new ConnectError(
    `the upstream ${upstream.name} broke tau's protocol: ${problem}`,
    Code.Internal,
  );
}
