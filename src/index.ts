/**
 * `@sleepymug/tau`: the client (docs/spec/client.md). It lists and describes
 * the agents of a backend, checks a call of one where the caller is, and hands
 * the run to an adaptor, which carries it to the backend, and puts what comes
 * back at the caller's paths; the TAF client, on it, which runs TAFs by their
 * directories, and registers them with a backend; and the default clients,
 * which the `tau` command runs on.
 */
export * from './client/index.js';
export * from './setup/index.js';
export type {TafAdaptor, TafJob} from './taf/adaptor/index.js';
export * from './taf/client/index.js';
export {
  type Agent,
  type AgentList,
  type Call,
  type CallFile,
  type CallPaths,
  type FileDeclaration,
  type GivenFile,
  type Job,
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
