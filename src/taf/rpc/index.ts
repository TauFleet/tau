/**
 * `@sleepymug/tau/taf/rpc`: the rpc adaptor for TAFs (docs/taf/rpc.md), to a
 * backend that serves `taf.v1.Tafs` and `taf.v1.Registry` over Connect, beside
 * `tau.v1.Agents` and `tau.v1.Runs`, which the core's rpc adaptor reaches: the
 * adaptor for a TAF client, over a transport, and the routes for a backend;
 * and the schema of all the routes serve, TAF's and tau's, generated, with its
 * comments, for a backend that registers it.
 */
export {createTafRpcAdaptor} from './adaptor.js';
export {routes, type TafBackend} from './routes.js';
export {Registry} from '../../gen/taf/v1/registry_pb.js';
export {Tafs} from '../../gen/taf/v1/tafs_pb.js';
export {routesDescriptors} from '../../gen/taf/descriptors.js';
