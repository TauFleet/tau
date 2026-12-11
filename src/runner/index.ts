/**
 * `@sleepymug/tau/runner`: what a runner, a backend that runs TAUs, does with a
 * call of one (docs/spec/runner.md), on arun's backend helpers. It knows
 * nothing of how a call reaches the runner, how its files move, or how the
 * agent runs.
 */
export {
  type AdmittedTau,
  admitTau,
  type Context,
  initDecision,
  type PlacedTau,
  type Rendered,
} from './runner.js';
