/**
 * `@sleepymug/tau/api`: tau's API as JSON and paths, which a client and
 * a backend share: an agent's description, a call and its paths, the
 * placeholders of its args, the envelope, the job, the targets, the report, a
 * run's status and trace; and nothing of how a run's files travel
 * (docs/spec/protocol.md).
 */
export {checkAgent, readAgent} from './agent.js';
export {
  checkEnvelope,
  isPaths,
  readCall,
  type ResolveOptions,
  resolveCall,
  scopeOfCall,
} from './call.js';
export {
  checkReport,
  checkReportTargets,
  inputKinds,
  outputKinds,
  readEnvelope,
  readReport,
  readStatus,
  readTrace,
} from './forms.js';
export {jobOf} from './job.js';
export {rootedLinkProblems} from './links.js';
export {
  AGENT_NAME,
  CALLED_NAME,
  type Agent,
  type AgentList,
  type Call,
  type CallFile,
  type CallPaths,
  type Envelope,
  type FileDeclaration,
  type GivenFile,
  hasInput,
  hasOutput,
  type Job,
  type Json,
  KINDS,
  type Kind,
  type ListedRun,
  MODES,
  type Mode,
  NAME,
  type Numbered,
  type Outcome,
  type Output,
  outputNames,
  type Report,
  type ResolvedCall,
  type RunList,
  type Status,
  type Targets,
  type Trace,
} from './model.js';
export {
  checkInputs,
  checkOutputs,
  fittingOutputs,
  checkPlaced,
  checkTargets,
  kindAt,
} from './paths.js';
export {
  expand,
  expansion,
  type Named,
  parseTemplate,
  placeholderProblem,
  type Scope,
  scopeOf,
  type Template,
} from './placeholders.js';
export {isReference} from './util.js';
