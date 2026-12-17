/**
 * `@sleepymug/tau/format`: TAF, the format (docs/spec/index.md): a TAF's
 * directory, read and checked; its description, as arun has an agent's; what
 * its agent is given, its prompt, args and init expanded; and the TAF as a tar
 * archive, as it goes with a call or to a registry.
 */
export {packTaf, unpackTaf} from './bundle.js';
export {AUTHOR_DIR, excluder} from './exclude.js';
export {SELF, TAF_FALLBACK, TAF_RUN, TAF_SKIP} from './model.js';
export {type Expanded, shellWord} from './placeholders.js';
export {
  checkTafCall,
  describeTaf,
  loadTaf,
  type Skill,
  type Taf,
  tafName,
} from './taf.js';
