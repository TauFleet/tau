/**
 * `@sleepymug/tau/rpc`: the rpc adaptor (docs/spec/rpc.md), agents of a
 * backend that serves `arun.v1.Agents` and `arun.v1.Runs` over Connect, and,
 * for TAFs, `taf.v1.Tafs` and `taf.v1.Registry`: the adaptor for a client,
 * over a transport, the fleet adaptor, over fleet's to its services `arun`
 * and `taf`, and the routes for a backend; and tau's schema, generated, with
 * its comments, and that of all the routes serve, arun's too, for a backend
 * that registers it.
 */
export {createRpcAdaptor, type RpcOptions} from './adaptor.js';
export {
  createFleetAdaptor,
  FLEET_ARUN_SERVICE,
  FLEET_TAF_SERVICE,
  type FleetOptions,
} from './fleet.js';
export {routes, type TafBackend} from './routes.js';
export {defaultRpcPlace} from './transport.js';
export {type RpcPlace, rpcTransport} from '@sleepymug/arun/rpc';
export {Registry} from '../gen/taf/v1/registry_pb.js';
export {Tafs} from '../gen/taf/v1/tafs_pb.js';
export {descriptors} from '../gen/descriptors.js';
export {routesDescriptors} from './schema.js';
