/**
 * `@sleepymug/tau/rpc`: the rpc adaptor (docs/spec/rpc.md), agents of a
 * backend that serves `tau.v1.Agents` and `tau.v1.Runs` over Connect: the
 * adaptor for a client, over a transport, such as to a socket, and the routes
 * for a backend; whether a call's failure is a server that could not be
 * reached; the services a tau backend serves, by their full names; and
 * the schema, generated, with its comments, for a backend that registers it.
 */
export {isLost} from './calls.js';
export {createRpcAdaptor, type RpcOptions} from './adaptor.js';
export {agentJson, agentMessage, stateOf, statusJson} from './convert.js';
export {type Backend, isTauBackend, routes, TAU_API} from './routes.js';
export {type RpcPlace, rpcTransport} from './transport.js';
export {Agents} from '../gen/tau/v1/agents_pb.js';
export {Runs} from '../gen/tau/v1/runs_pb.js';
export {descriptors} from '../gen/tau/descriptors.js';
