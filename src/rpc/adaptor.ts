import {create, toJson} from '@bufbuild/protobuf';
import {ValueSchema} from '@bufbuild/protobuf/wkt';
import {ConnectError, createClient, type Transport} from '@connectrpc/connect';
import {readAgent} from '../api/agent.js';
import {readStatus, readTrace} from '../api/forms.js';
import type {Agent, ListedRun} from '../api/model.js';
import {messageOf} from '../api/util.js';
import type {Adaptor} from '../adaptor/adaptor.js';
import {packCall, unpackResult} from '../wire-tar/archive.js';
import {type Agent as AgentMessage, Agents} from '../gen/tau/v1/agents_pb.js';
import {Runs, SubmitRequestSchema} from '../gen/tau/v1/runs_pb.js';
import {agentJson, statusJson} from './convert.js';

/**
 * The rpc adaptor (docs/spec/rpc.md): agents of a backend that serves
 * `tau.v1.Agents` and `tau.v1.Runs` over a Connect transport, such as
 * {@link rpcTransport}'s to a socket, a gateway's that carries the calls to the
 * backend, or a backend's own routes in the caller's process.
 */

/** Where the rpc adaptor reaches its backend, and what it tells it. */
export interface RpcOptions {
  readonly transport: Transport;
  /**
   * The caller's folder, absolute, such as its working directory, which the
   * backend may use, as for where it lists the run.
   */
  readonly project?: string;
}

/** The rpc adaptor, over `transport`. */
export function createRpcAdaptor({transport, project}: RpcOptions): Adaptor {
  const agents = createClient(Agents, transport);
  const runs = createClient(Runs, transport);
  /** A description the backend gave, checked. */
  const described = (message: AgentMessage): Agent => {
    try {
      return readAgent(agentJson(message));
    } catch (error) {
      throw broke(messageOf(error));
    }
  };
  return {
    async agents(signal) {
      const listed = await backend(agents.list({}, options(signal)));
      const all = listed.agents.map(described);
      const names = all.map(({name}) => name);
      const twice = names.find((name, index) => names.indexOf(name) !== index);
      if (twice !== undefined) throw broke(`it lists the agent ${twice} twice`);
      return all.sort((a, b) =>
        a.name < b.name ? -1 : a.name > b.name ? 1 : 0,
      );
    },
    async describe(name, signal) {
      const {agent} = await backend(agents.describe({name}, options(signal)));
      if (agent === undefined) throw broke(`it described ${name} as nothing`);
      const description = described(agent);
      if (description.name !== name) {
        throw broke(`asked for ${name}, it described ${description.name}`);
      }
      return description;
    },
    async submit(job, signal) {
      async function* requests() {
        yield create(SubmitRequestSchema, {
          request: {
            case: 'start',
            value: {
              agent: job.agent,
              ...(project === undefined ? {} : {project}),
            },
          },
        });
        for await (const chunk of packCall(job)) {
          yield create(SubmitRequestSchema, {
            request: {case: 'chunk', value: chunk},
          });
        }
      }
      const {id} = await backend(runs.submit(requests(), options(signal)));
      if (id === '') throw broke('submit gave no id');
      return id;
    },
    async status(id, signal) {
      const {state} = await backend(runs.status({id}, options(signal)));
      try {
        return readStatus(statusJson(state));
      } catch (error) {
        throw broke(`status gave no status: ${messageOf(error)}`);
      }
    },
    async result(id, targets, signal) {
      const responses = runs
        .result({id}, options(signal))
        [Symbol.asyncIterator]();
      const first = await backend(responses.next());
      const result = first.done === true ? undefined : first.value.response;
      if (result?.case !== 'result' || result.value < 1) {
        throw broke("result did not first give the result's number");
      }
      async function* archive() {
        try {
          for (
            let next = await responses.next();
            next.done !== true;
            next = await responses.next()
          ) {
            if (next.value.response.case !== 'chunk') {
              throw broke('result gave its number twice');
            }
            yield next.value.response.value;
          }
        } catch (error) {
          throw fromBackend(error);
        }
      }
      return {
        result: result.value,
        report: await unpackResult(archive(), targets),
      };
    },
    async trace(id, signal) {
      const {format, events} = await backend(runs.trace({id}, options(signal)));
      try {
        return readTrace({
          format,
          events: events.map(event => toJson(ValueSchema, event)),
        });
      } catch (error) {
        throw broke(`trace gave what is no trace: ${messageOf(error)}`);
      }
    },
    async release(id) {
      await backend(runs.release({id}));
    },
    async runs(signal) {
      const listed = await backend(runs.list({}, options(signal)));
      return listed.runs.map((run): ListedRun => {
        if (run.id === '' || run.agent === '') {
          throw broke('it listed a run without its id or its agent');
        }
        try {
          return {
            id: run.id,
            agent: run.agent,
            status: readStatus(statusJson(run.state)),
          };
        } catch (error) {
          throw broke(
            `it listed ${run.id} with no status: ${messageOf(error)}`,
          );
        }
      });
    },
  };
}

function options(signal: AbortSignal | undefined): {signal?: AbortSignal} {
  return signal === undefined ? {} : {signal};
}

/**
 * What the backend answers, its failure as an error whose message is the
 * backend's own.
 */
async function backend<T>(call: Promise<T>): Promise<T> {
  try {
    return await call;
  } catch (error) {
    throw fromBackend(error);
  }
}

function fromBackend(error: unknown): unknown {
  return error instanceof ConnectError
    ? new Error(error.rawMessage, {cause: error})
    : error;
}

function broke(problem: string): Error {
  return new Error(`the backend broke the protocol: ${problem}`);
}
