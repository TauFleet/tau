/**
 * `@sleepymug/tau`: the client SDK (docs/spec/client.md). It checks a tau and a
 * call where the caller is, and hands the run to a wire adaptor, which carries
 * it to a backend and puts what comes back at the caller's paths; and the
 * default client, which the `tau` command runs on.
 */
export * from './client/index.js';
export * from './setup/index.js';
export {
  createDummyAdaptor,
  type DummyAgent,
  type DummyOptions,
  type DummyRun,
} from './adaptors/index.js';
export {
  type Call,
  type CallFile,
  type CallPaths,
  type Delivery,
  type Envelope,
  type FileDeclaration,
  type GivenFile,
  type Job,
  type Json,
  type Kind,
  type Mode,
  type Numbered,
  type Outcome,
  readCall,
  type Report,
  type ResolvedCall,
  type Status,
  type TauDescription,
  type Trace,
} from './core/index.js';
