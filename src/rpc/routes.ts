import path from 'node:path';
import {
  Code,
  type ConnectRouter,
  ConnectError,
  type HandlerContext,
} from '@connectrpc/connect';
import {AGENT_NAME} from '@sleepymug/arun';
import {type Backend, routes as arunRoutes} from '@sleepymug/arun/rpc';
import {Registry} from '../gen/tau/v1/registry_pb.js';
import {type SubmitRequest, Taus} from '../gen/tau/v1/taus_pb.js';

/**
 * A backend of the rpc adaptor that runs TAUs (docs/spec/rpc.md), as its
 * routes serve it: arun's `Backend`, its agents and a run's life, and a run of
 * a TAU a call brings, and its registry; each call checked as from a client
 * the backend does not trust before it gets here. Who calls is the transport's
 * to say, as the context of each call carries it, never the request's.
 *
 * A failure is a `ConnectError`, as arun's `Backend` has it; a name another
 * agent has, which a TAU cannot be registered as, is `already_exists`; and
 * what the backend does not do, as a backend without a registry, is
 * `unimplemented`.
 */
export interface TauBackend extends Backend {
  /**
   * Start a run of the TAU `tau` carries, a tar archive, as the agent
   * `start.agent`, for `call`, a tar archive, which is read once the TAU is;
   * gives its id, as arun's `Runs` knows it.
   */
  submitTau(
    tau: AsyncIterable<Uint8Array>,
    call: AsyncIterable<Uint8Array>,
    start: {readonly agent: string; readonly project?: string},
    signal: AbortSignal,
  ): Promise<string>;
  /**
   * Keep the TAU `tau` carries, a tar archive, as the agent `name`, replacing
   * a TAU kept by that name.
   */
  register(
    name: string,
    tau: AsyncIterable<Uint8Array>,
    signal: AbortSignal,
  ): Promise<void>;
  /** Drop the TAU kept as the agent `name`. */
  unregister(name: string, signal: AbortSignal): Promise<void>;
}

/**
 * `arun.v1.Agents`, `arun.v1.Runs`, `tau.v1.Taus` and `tau.v1.Registry`,
 * served from the backend `backendOf` gives for each call's context, as by who
 * calls.
 */
export function routes(
  backendOf: (context: HandlerContext) => TauBackend | Promise<TauBackend>,
): (router: ConnectRouter) => void {
  return router => {
    arunRoutes(backendOf)(router);
    router.service(Taus, {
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
        const {tau, call} = split(iterator);
        const backend = await backendOf(context);
        return {
          id: await backend.submitTau(
            tau,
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
        async function* tau(): AsyncGenerator<Uint8Array> {
          for (
            let next = await iterator.next();
            next.done !== true;
            next = await iterator.next()
          ) {
            if (next.value.request.case !== 'tau') {
              throw invalid('a register names its agent once');
            }
            yield next.value.request.value;
          }
        }
        await (await backendOf(context)).register(name, tau(), context.signal);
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
 * What a submit carries after its first request: the TAU, then the call, which
 * is read once the TAU is.
 */
function split(iterator: AsyncIterator<SubmitRequest>): {
  tau: AsyncIterable<Uint8Array>;
  call: AsyncIterable<Uint8Array>;
} {
  /** The call's first chunk, once the TAU's chunks have given way to it. */
  let first: Uint8Array | undefined;
  let read = false;
  async function* tau(): AsyncGenerator<Uint8Array> {
    for (
      let next = await iterator.next();
      next.done !== true;
      next = await iterator.next()
    ) {
      const {request} = next.value;
      if (request.case === 'tau') {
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
    if (!read) throw new Error('the call is read once the TAU is');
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
          request.case === 'tau'
            ? 'a submit carries the TAU before the call'
            : 'a submit names its agent once',
        );
      }
      yield request.value;
    }
  }
  return {tau: tau(), call: call()};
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
