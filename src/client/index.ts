/**
 * The client (docs/spec/client.md): it lists and describes a backend's agents,
 * checks a call of one where the caller is, and hands the run to an adaptor.
 */
export {
  type AbortOptions,
  type AdaptorOptions,
  type Brought,
  type CheckOptions,
  type ClientOptions,
  createClient,
  type FinishOptions,
  type Result,
  type ResultOptions,
  type RunOptions,
  type TauClient,
  type TauRun,
  type WaitOptions,
} from './client.js';
export {traceLines} from './trace.js';
