import {create, fromJson} from '@bufbuild/protobuf';
import {ValueSchema} from '@bufbuild/protobuf/wkt';
import type {
  ConnectRouter,
  HandlerContext,
  ServiceImpl,
} from '@connectrpc/connect';
import type {Agent, ListedRun, Status, Trace} from '../api/model.js';
import {Agents} from '../gen/tau/v1/agents_pb.js';
import {
  ResultResponseSchema,
  Runs,
  type SubmitRequest,
} from '../gen/tau/v1/runs_pb.js';
import {agentMessage, stateOf} from './convert.js';
import {calledName, invalid, submitStart} from './requests.js';

/**
 * A backend of the rpc adaptor (docs/spec/rpc.md), as its routes serve it: its
 * agents, and a run's life, each call checked as from a client the backend does
 * not trust before it gets here. Who calls is the transport's to say, as the
 * context of each call carries it, never the request's.
 *
 * A failure is a `ConnectError`: a call refused as `invalid_argument`, an agent
 * or a run not known as `not_found`, a result asked of a run without one as
 * `failed_precondition`; any other error is the backend's own, `internal`.
 */
export interface Backend {
  /** Every agent it runs, described, and what the list is missing, if any. */
  agents(signal: AbortSignal): Promise<{
    readonly agents: readonly Agent[];
    readonly missing?: readonly string[];
  }>;
  /** The agent `name`, described. */
  describe(name: string, signal: AbortSignal): Promise<Agent>;
  /**
   * Start a run of the agent `start.agent` for `call`, a tar archive; gives its
   * id.
   */
  submit(
    call: AsyncIterable<Uint8Array>,
    start: {readonly agent: string; readonly project?: string},
    signal: AbortSignal,
  ): Promise<string>;
  /** Where the run `id` is, at once. */
  status(id: string, signal: AbortSignal): Promise<Status>;
  /**
   * The run `id`'s latest result: its number, and the result, as a tar archive.
   */
  result(
    id: string,
    signal: AbortSignal,
  ): Promise<{
    readonly result: number;
    readonly archive: AsyncIterable<Uint8Array>;
  }>;
  /** What the run `id`'s agent did so far. */
  trace(id: string, signal: AbortSignal): Promise<Trace>;
  /** Drop the run `id`, stopping it if it has not ended. */
  release(id: string): Promise<void>;
  /**
   * Every run it knows, until it is released, and what the list is missing, if
   * any.
   */
  runs(signal: AbortSignal): Promise<{
    readonly runs: readonly ListedRun[];
    readonly missing?: readonly string[];
  }>;
}

/**
 * The protobuf services of tau's API, `tau.v1.Agents` and `tau.v1.Runs`, by
 * their full names, which a tau backend serves.
 */
export const TAU_API: readonly string[] = [Agents.typeName, Runs.typeName];

/**
 * Whether a service is a tau backend: whether the protobuf services it serves,
 * by their full names, include tau's API, {@link TAU_API}.
 */
export function isTauBackend(services: readonly string[]): boolean {
  return TAU_API.every(name => services.includes(name));
}

/** Gives the backend that serves a call, for its context. */
type BackendOf = (context: HandlerContext) => Backend | Promise<Backend>;

/**
 * `tau.v1.Agents` and `tau.v1.Runs`, served from the backend `backendOf`
 * gives for each call's context, as by who calls.
 */
export function routes(backendOf: BackendOf): (router: ConnectRouter) => void {
  return router => {
    router.service(Agents, agentsFrom(backendOf));
    router.service(Runs, runsFrom(backendOf));
  };
}

function agentsFrom(backendOf: BackendOf): ServiceImpl<typeof Agents> {
  return {
    async list(_, context) {
      const backend = await backendOf(context);
      const {agents, missing = []} = await backend.agents(context.signal);
      return {agents: agents.map(agentMessage), missing: [...missing]};
    },
    async describe({name}, context) {
      const backend = await backendOf(context);
      const agent = await backend.describe(calledName(name), context.signal);
      return {agent: agentMessage(agent)};
    },
  };
}

function runsFrom(backendOf: BackendOf): ServiceImpl<typeof Runs> {
  return {
    async submit(requests, context) {
      const iterator = requests[Symbol.asyncIterator]();
      const start = await submitStart(iterator, calledName);
      const backend = await backendOf(context);
      const id = await backend.submit(call(iterator), start, context.signal);
      return {id};
    },
    async status({id}, context) {
      const backend = await backendOf(context);
      const status = await backend.status(known(id), context.signal);
      return {state: stateOf(status)};
    },
    async *result({id}, context) {
      const backend = await backendOf(context);
      const {result, archive} = await backend.result(known(id), context.signal);
      yield create(ResultResponseSchema, {
        response: {case: 'result', value: result},
      });
      for await (const chunk of archive) {
        yield create(ResultResponseSchema, {
          response: {case: 'chunk', value: chunk},
        });
      }
    },
    async trace({id}, context) {
      const backend = await backendOf(context);
      const {format, events} = await backend.trace(known(id), context.signal);
      return {
        format,
        events: events.map(event => fromJson(ValueSchema, event as never)),
      };
    },
    async release({id}, context) {
      const backend = await backendOf(context);
      await backend.release(known(id));
      return {};
    },
    async list(_, context) {
      const backend = await backendOf(context);
      const {runs, missing = []} = await backend.runs(context.signal);
      const listed = runs.map(({id, agent, status}) => ({
        id,
        agent,
        state: stateOf(status),
      }));
      return {runs: listed, missing: [...missing]};
    },
  };
}

/** The call a submit carries after its first request. */
async function* call(
  iterator: AsyncIterator<SubmitRequest>,
): AsyncGenerator<Uint8Array> {
  for (
    let next = await iterator.next();
    next.done !== true;
    next = await iterator.next()
  ) {
    if (next.value.request.case !== 'chunk') {
      throw invalid('a submit names its agent once');
    }
    yield next.value.request.value;
  }
}

function known(id: string): string {
  if (id === '') throw invalid("the run's id is missing");
  return id;
}
