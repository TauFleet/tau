/**
 * `@sleepymug/tau/router`: the router (docs/spec/router.md), a backend in
 * front of named upstreams, each a backend that serves `tau.v1`, as the
 * routes of `@sleepymug/tau/rpc` serve it.
 */
export {router, type Upstream} from './router.js';
