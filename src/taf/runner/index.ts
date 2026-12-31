/**
 * `@sleepymug/tau/taf/runner`: what a runner, a backend that runs TAFs, does
 * with a call of one (docs/taf/runner.md), on tau's backend helpers. It knows
 * nothing of how a call reaches the runner, how its files move, or how the
 * agent runs.
 */
export {
  type AdmittedTafCall,
  admitTafCall,
  type Context,
  initDecision,
  type PlacedTaf,
  type Rendered,
} from './runner.js';
