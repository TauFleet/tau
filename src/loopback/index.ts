/**
 * `@sleepymug/tau/loopback`: the loopback adaptor, a backend in the client's
 * process running agents given as functions, for a backend's or a client's
 * tests.
 */
export {
  createLoopbackAdaptor,
  LOOPBACK_TRACE,
  type LoopbackAgent,
  type LoopbackOptions,
  type LoopbackRun,
} from './loopback.js';
