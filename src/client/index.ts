/**
 * The client (docs/spec/client.md): it lists and describes a backend's agents,
 * reads TAUs, checks a call of either where the caller is, hands the run to an
 * adaptor, and registers TAUs with a backend.
 */
export {
  type AbortOptions,
  type AdaptorOptions,
  type AgentRef,
  type CheckOptions,
  type ClientOptions,
  createClient,
  type RegisterOptions,
  type Result,
  type ResultOptions,
  type RunOptions,
  type TauClient,
  type TauRun,
} from './client.js';
export {traceLines} from './trace.js';
