import path from 'node:path';
import {
  Code,
  type ConnectRouter,
  ConnectError,
  type HandlerContext,
} from '@connectrpc/connect';
import {AGENT_NAME} from '../../api/index.js';
import {type Backend, routes as tauRoutes} from '../../rpc/index.js';
import {Registry} from '../../gen/taf/v1/registry_pb.js';
import {type SubmitRequest, Tafs} from '../../gen/taf/v1/tafs_pb.js';

/**
 * A backend of the rpc adaptor that runs TAFs (docs/taf/rpc.md), as its
 * routes serve it: tau's `Backend`, its agents and a run's life, and a run of
 * a TAF a call brings, and its registry; each call checked as from a client
 * the backend does not trust before it gets here. Who calls is the transport's
 * to say, as the context of each call carries it, never the request's.
 *
 * A failure is a `ConnectError`, as tau's `Backend` has it; a name another
 * agent has, which a TAF cannot be registered as, is `already_exists`; and
 * what the backend does not do, as a backend without a registry, is
 * `unimplemented`.
 */
export interface TafBackend extends Backend {
  /**
   * Start a run of the TAF `taf` carries, a tar archive, as the agent
   * `start.agent`, for `call`, a tar archive, which is read once the TAF is;
   * gives its id, as tau's `Runs` knows it.
   */
  submitTaf(
    taf: AsyncIterable<Uint8Array>,
    call: AsyncIterable<Uint8Array>,
    start: {readonly agent: string; readonly project?: string},
    signal: AbortSignal,
  ): Promise<string>;
  /**
   * Keep the TAF `taf` carries, a tar archive, as the agent `name`, replacing
   * a TAF kept by that name.
   */
  register(
    name: string,
    taf: AsyncIterable<Uint8Array>,
    signal: AbortSignal,
  ): Promise<void>;
  /** Drop the TAF kept as the agent `name`. */
  unregister(name: string, signal: AbortSignal): Promise<void>;
}

/**
 * `tau.v1.Agents`, `tau.v1.Runs`, `taf.v1.Tafs` and `taf.v1.Registry`,
 * served from the backend `backendOf` gives for each call's context, as by who
 * calls.
 */
export function routes(
  backendOf: (context: HandlerContext) => TafBackend | Promise<TafBackend>,
): (router: ConnectRouter) => void {
  return router => {
    tauRoutes(backendOf)(router);
    router.service(Tafs, {
      async submit(requests, context) {
        const iterator = requests[Symbol.asyncIterator]();
        const first = await iterator.next();
        if (first.done === true || first.value.request.case !== 'start') {
          throw invalid('a submit starts with the agent it runs');
        }
        const {agent, project} = first.value.request.value;
        if (project !== undefined && !path.isAbsolute(project)) {
          throw invalid("a submit's project is an absolute path, if anything");
        }
        const {taf, call} = split(iterator);
        const backend = await backendOf(context);
        return {
          id: await backend.submitTaf(
            taf,
            call,
            project === undefined
              ? {agent: agentName(agent)}
              : {agent: agentName(agent), project},
            context.signal,
          ),
        };
      },
    });
    router.service(Registry, {
      async register(requests, context) {
        const iterator = requests[Symbol.asyncIterator]();
        const first = await iterator.next();
        if (first.done === true || first.value.request.case !== 'name') {
          throw invalid('a register starts with the name of the agent');
        }
        const name = agentName(first.value.request.value);
        async function* taf(): AsyncGenerator<Uint8Array> {
          for (
            let next = await iterator.next();
            next.done !== true;
            next = await iterator.next()
          ) {
            if (next.value.request.case !== 'taf') {
              throw invalid('a register names its agent once');
            }
            yield next.value.request.value;
          }
        }
        await (await backendOf(context)).register(name, taf(), context.signal);
        return {};
      },
      async unregister({name}, context) {
        await (
          await backendOf(context)
        ).unregister(agentName(name), context.signal);
        return {};
      },
    });
  };
}

/**
 * What a submit carries after its first request: the TAF, then the call, which
 * is read once the TAF is.
 */
function split(iterator: AsyncIterator<SubmitRequest>): {
  taf: AsyncIterable<Uint8Array>;
  call: AsyncIterable<Uint8Array>;
} {
  /** The call's first chunk, once the TAF's chunks have given way to it. */
  let first: Uint8Array | undefined;
  let read = false;
  async function* taf(): AsyncGenerator<Uint8Array> {
    for (
      let next = await iterator.next();
      next.done !== true;
      next = await iterator.next()
    ) {
      const {request} = next.value;
      if (request.case === 'taf') {
        yield request.value;
        continue;
      }
      if (request.case !== 'call') {
        throw invalid('a submit names its agent once');
      }
      first = request.value;
      break;
    }
    read = true;
  }
  async function* call(): AsyncGenerator<Uint8Array> {
    if (!read) throw new Error('the call is read once the TAF is');
    if (first === undefined) return;
    yield first;
    for (
      let next = await iterator.next();
      next.done !== true;
      next = await iterator.next()
    ) {
      const {request} = next.value;
      if (request.case !== 'call') {
        throw invalid(
          request.case === 'taf'
            ? 'a submit carries the TAF before the call'
            : 'a submit names its agent once',
        );
      }
      yield request.value;
    }
  }
  return {taf: taf(), call: call()};
}

function agentName(name: string): string {
  if (!AGENT_NAME.test(name)) {
    throw invalid(
      `${JSON.stringify(name)} is not an agent's name, which matches ${AGENT_NAME.source}`,
    );
  }
  return name;
}

function invalid(message: string): ConnectError {
  return new ConnectError(message, Code.InvalidArgument);
}
