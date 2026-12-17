/**
 * `@sleepymug/tau/taf/rpc`: the rpc adaptor for TAFs (docs/taf/rpc.md), agents
 * of a backend that serves `tau.v1.Agents` and `tau.v1.Runs` over Connect, as
 * the core's rpc adaptor reaches them, and `taf.v1.Tafs` and `taf.v1.Registry`:
 * the adaptor for a client, over a transport, and the routes for a backend;
 * and TAF's schema, generated, with its comments, and that of all the routes
 * serve, tau's too, for a backend that registers it.
 */
export {createTafRpcAdaptor} from './adaptor.js';
export {routes, type TafBackend} from './routes.js';
export {Registry} from '../../gen/taf/v1/registry_pb.js';
export {Tafs} from '../../gen/taf/v1/tafs_pb.js';
export {descriptors} from '../../gen/taf/descriptors.js';
export {routesDescriptors} from './schema.js';
