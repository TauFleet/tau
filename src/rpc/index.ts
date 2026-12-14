/**
 * `@sleepymug/tau/rpc`: the rpc adaptor (docs/spec/rpc.md), agents of a
 * backend that serves `arun.v1.Agents` and `arun.v1.Runs` over Connect, and,
 * for TAUs, `tau.v1.Taus` and `tau.v1.Registry`: the adaptor for a client,
 * over a transport, the fleet adaptor, over fleet's to its services `arun`
 * and `tau`, and the routes for a backend; and tau's schema, generated, with
 * its comments, and that of all the routes serve, arun's too, for a backend
 * that registers it.
 */
export {createRpcAdaptor, type RpcOptions} from './adaptor.js';
export {
  createFleetAdaptor,
  FLEET_ARUN_SERVICE,
  FLEET_TAU_SERVICE,
  type FleetOptions,
} from './fleet.js';
export {routes, type TauBackend} from './routes.js';
export {defaultRpcPlace} from './transport.js';
export {type RpcPlace, rpcTransport} from '@sleepymug/arun/rpc';
export {Registry} from '../gen/tau/v1/registry_pb.js';
export {Taus} from '../gen/tau/v1/taus_pb.js';
export {descriptors} from '../gen/descriptors.js';
export {routesDescriptors} from './schema.js';
