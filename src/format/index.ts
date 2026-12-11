/**
 * `@sleepymug/tau/format`: the TAU format (docs/spec/index.md): a TAU's
 * directory, read and checked; its description, as arun has an agent's; what
 * its agent is given, its prompt, args and init expanded; and the TAU as a tar
 * archive, as it goes with a call or to a registry.
 */
export {packTau, unpackTau} from './bundle.js';
export {AUTHOR_DIR, excluder} from './exclude.js';
export {SELF, TAU_FALLBACK, TAU_RUN, TAU_SKIP} from './model.js';
export {type Expanded, shellWord} from './placeholders.js';
export {
  checkTauCall,
  describeTau,
  loadTau,
  type Skill,
  type Tau,
  tauName,
} from './tau.js';
