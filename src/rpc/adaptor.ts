import {create, toJson} from '@bufbuild/protobuf';
import {ValueSchema} from '@bufbuild/protobuf/wkt';
import {type Client, createClient, type Transport} from '@connectrpc/connect';
import {readAgent} from '../api/agent.js';
import {readStatus, readTrace} from '../api/forms.js';
import type {
  Agent,
  AgentList,
  Job,
  ListedRun,
  Numbered,
  RunList,
  Status,
  Targets,
  Trace,
} from '../api/model.js';
import {compareText, messageOf} from '../api/util.js';
import type {Adaptor} from '../adaptor/adaptor.js';
import {packCall, unpackResult} from '../wire-tar/archive.js';
import {type Agent as AgentMessage, Agents} from '../gen/tau/v1/agents_pb.js';
import {
  type ResultResponse,
  type Run as RunMessage,
  Runs,
  type SubmitRequest,
  SubmitRequestSchema,
} from '../gen/tau/v1/runs_pb.js';
import {agentJson, statusJson} from './convert.js';
import {backend, broke, fromBackend, options, startOf} from './calls.js';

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
  return {
    agents: signal => listAgents(agents, signal),
    describe: (name, signal) => describe(agents, name, signal),
    submit: (job, signal) => submit(runs, job, project, signal),
    status: (id, signal) => statusOf(runs, id, signal),
    result: (id, targets, signal) => resultOf(runs, id, targets, signal),
    trace: (id, signal) => traceOf(runs, id, signal),
    async release(id) {
      await backend(runs.release({id}));
    },
    runs: signal => listRuns(runs, signal),
  };
}

async function listAgents(
  client: Client<typeof Agents>,
  signal: AbortSignal | undefined,
): Promise<AgentList> {
  const listed = await backend(client.list({}, options(signal)));
  const agents = listed.agents.map(described);
  const names = agents.map(({name}) => name);
  const twice = names.find((name, index) => names.indexOf(name) !== index);
  if (twice !== undefined) throw broke(`it lists the agent ${twice} twice`);
  agents.sort((a, b) => compareText(a.name, b.name));
  return {agents, missing: listed.missing};
}

async function describe(
  client: Client<typeof Agents>,
  name: string,
  signal: AbortSignal | undefined,
): Promise<Agent> {
  const {agent} = await backend(client.describe({name}, options(signal)));
  if (agent === undefined) throw broke(`it described ${name} as nothing`);
  const description = described(agent);
  if (description.name !== name) {
    throw broke(`asked for ${name}, it described ${description.name}`);
  }
  return description;
}

/** A description the backend gave, checked. */
function described(message: AgentMessage): Agent {
  try {
    return readAgent(agentJson(message));
  } catch (error) {
    throw broke(messageOf(error));
  }
}

async function submit(
  client: Client<typeof Runs>,
  job: Job,
  project: string | undefined,
  signal: AbortSignal | undefined,
): Promise<string> {
  const requests = submitRequests(job, project);
  const {id} = await backend(client.submit(requests, options(signal)));
  if (id === '') throw broke('submit gave no id');
  return id;
}

/** What a submit of `job` sends: its start, then its call's archive. */
async function* submitRequests(
  job: Job,
  project: string | undefined,
): AsyncGenerator<SubmitRequest> {
  yield create(SubmitRequestSchema, {
    request: {case: 'start', value: startOf(job.agent, project)},
  });
  for await (const chunk of packCall(job)) {
    yield create(SubmitRequestSchema, {
      request: {case: 'chunk', value: chunk},
    });
  }
}

async function statusOf(
  client: Client<typeof Runs>,
  id: string,
  signal: AbortSignal | undefined,
): Promise<Status> {
  const {state} = await backend(client.status({id}, options(signal)));
  try {
    return readStatus(statusJson(state));
  } catch (error) {
    throw broke(`status gave no status: ${messageOf(error)}`);
  }
}

async function resultOf(
  client: Client<typeof Runs>,
  id: string,
  targets: Targets,
  signal: AbortSignal | undefined,
): Promise<Numbered> {
  const answered = client.result({id}, options(signal));
  const responses = answered[Symbol.asyncIterator]();
  const first = await backend(responses.next());
  const response = first.done === true ? undefined : first.value.response;
  if (response?.case !== 'result' || response.value < 1) {
    throw broke("result did not first give the result's number");
  }
  const report = await unpackResult(archiveOf(responses), targets);
  return {result: response.value, report};
}

/** The result's archive, which `responses` gives after the result's number. */
async function* archiveOf(
  responses: AsyncIterator<ResultResponse>,
): AsyncGenerator<Uint8Array> {
  try {
    for (
      let next = await responses.next();
      next.done !== true;
      next = await responses.next()
    ) {
      const {response} = next.value;
      if (response.case !== 'chunk') {
        throw broke('result gave its number twice');
      }
      yield response.value;
    }
  } catch (error) {
    throw fromBackend(error);
  }
}

async function traceOf(
  client: Client<typeof Runs>,
  id: string,
  signal: AbortSignal | undefined,
): Promise<Trace> {
  const {format, events} = await backend(client.trace({id}, options(signal)));
  try {
    return readTrace({
      format,
      events: events.map(event => toJson(ValueSchema, event)),
    });
  } catch (error) {
    throw broke(`trace gave what is no trace: ${messageOf(error)}`);
  }
}

async function listRuns(
  client: Client<typeof Runs>,
  signal: AbortSignal | undefined,
): Promise<RunList> {
  const {runs, missing} = await backend(client.list({}, options(signal)));
  return {runs: runs.map(listedRun), missing};
}

/** A run the backend listed, checked. */
function listedRun({id, agent, state}: RunMessage): ListedRun {
  if (id === '' || agent === '') {
    throw broke('it listed a run without its id or its agent');
  }
  try {
    return {id, agent, status: readStatus(statusJson(state))};
  } catch (error) {
    throw broke(`it listed ${id} with no status: ${messageOf(error)}`);
  }
}
