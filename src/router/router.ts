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
import type {Agent, ListedRun} from '../api/model.js';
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
 * a backend that serves `tau.v1`, their agents one catalog by name, and each
 * run carried to the upstream it is for, its id `<upstream>/<id>`.
 */

/** A backend the router is in front of. */
export interface Upstream {
  /** Its name, not empty, with no `/`: the prefix of its runs' ids. */
  readonly name: string;
  /**
   * A Connect transport to a backend that serves `tau.v1`, which adds what
   * the upstream must be told, such as headers saying who calls.
   */
  readonly transport: Transport;
}

/** An upstream, with its clients. */
interface Reached {
  readonly name: string;
  readonly agents: Client<typeof Agents>;
  readonly runs: Client<typeof Runs>;
}

/**
 * A `Backend`, as `routes` of `@sleepymug/tau/rpc` serves it, in front of the
 * upstreams `upstreams` gives, asked again for each call, as those the call's
 * caller reaches.
 */
export function router(
  upstreams: (signal: AbortSignal) => Promise<readonly Upstream[]>,
): Backend {
  const reached = async (signal: AbortSignal): Promise<Reached[]> => {
    const all = await upstreams(signal);
    const names = new Set<string>();
    for (const {name} of all) {
      if (name === '' || name.includes('/') || names.has(name)) {
        throw new TypeError(
          `the upstreams are named once each, not empty and without '/': ${JSON.stringify(name)}`,
        );
      }
      names.add(name);
    }
    return all.map(({name, transport}) => ({
      name,
      agents: createClient(Agents, transport),
      runs: createClient(Runs, transport),
    }));
  };

  /** Each upstream that describes the agent `name`, and its description. */
  const sourcesOf = async (
    name: string,
    signal: AbortSignal,
  ): Promise<Array<{upstream: Reached; agent: Agent}>> => {
    const found = await Promise.all(
      (await reached(signal)).map(async upstream => {
        let message;
        try {
          ({agent: message} = await answer(
            upstream,
            upstream.agents.describe({name}, options(signal)),
          ));
        } catch (error) {
          if (error instanceof ConnectError && error.code === Code.NotFound) {
            return [];
          }
          throw error;
        }
        if (message === undefined) {
          throw broke(upstream, `it described ${name} as nothing`);
        }
        const agent = checked(upstream, () => readAgent(agentJson(message)));
        if (agent.name !== name) {
          throw broke(
            upstream,
            `asked for ${name}, it described ${agent.name}`,
          );
        }
        return [{upstream, agent}];
      }),
    );
    return found.flat();
  };

  /** The one upstream that describes the agent `name`. */
  const sourceOf = async (
    name: string,
    signal: AbortSignal,
  ): Promise<{upstream: Reached; agent: Agent}> => {
    const sources = await sourcesOf(name, signal);
    const [source] = sources;
    if (source === undefined) {
      throw new ConnectError(`no agent ${name}`, Code.NotFound);
    }
    if (sources.length > 1) {
      throw new ConnectError(
        `${name} names an agent of ${sources.map(({upstream}) => `the upstream ${upstream.name}`).join(' and of ')}, so it calls none of them`,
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
    const upstream = (await reached(signal)).find(one => one.name === name);
    if (upstream === undefined) {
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
      const listed = await Promise.all(
        (await reached(signal)).map(async upstream => {
          const {agents} = await answer(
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
          return all;
        }),
      );
      const all = listed.flat();
      const count = new Map<string, number>();
      for (const {name} of all) {
        count.set(name, (count.get(name) ?? 0) + 1);
      }
      return all
        .filter(({name}) => count.get(name) === 1)
        .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    },

    async describe(name, signal) {
      return (await sourceOf(name, signal)).agent;
    },

    async submit(call, start, signal) {
      const {upstream} = await sourceOf(start.agent, signal);
      async function* requests() {
        yield {request: {case: 'start' as const, value: start}};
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
      const listed = await Promise.all(
        (await reached(signal)).map(async upstream => {
          const {runs} = await answer(
            upstream,
            upstream.runs.list({}, options(signal)),
          );
          return runs.map((run): ListedRun => {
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
        }),
      );
      return listed.flat();
    },
  };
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
