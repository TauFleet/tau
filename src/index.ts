/**
 * `@sleepymug/tau`: the client (docs/spec/client.md). It lists and describes
 * the agents of a backend, reads TAFs, checks a call of either where the caller
 * is, and hands the run to an adaptor, which carries it to the backend, with
 * the TAF, and puts what comes back at the caller's paths; it registers TAFs
 * with a backend; and the default client, which the `tau` command runs on.
 */
export * from './client/index.js';
export * from './setup/index.js';
export type {TafAdaptor, TafJob} from './taf/adaptor/index.js';
export {
  type Agent,
  type AgentList,
  type Call,
  type CallFile,
  type CallPaths,
  type FileDeclaration,
  type GivenFile,
  type Json,
  type Kind,
  type ListedRun,
  type Mode,
  type Outcome,
  readCall,
  type ResolvedCall,
  type RunList,
  type Status,
  type Trace,
} from './api/index.js';
export {type Adaptor, BackendUnreachable} from './adaptor/index.js';
