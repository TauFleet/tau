/**
 * `@sleepymug/tau/taf`: TAF, the format (docs/taf/index.md): a TAF's
 * directory, read and checked; its description, as tau has an agent's; what
 * its agent is given, its prompt, args and init expanded; and the TAF as a tar
 * archive, as it goes with a call or to a registry.
 */
export {packTaf, unpackTaf} from './format/bundle.js';
export {AUTHOR_DIR, excluder} from './format/exclude.js';
export {SELF, TAF_FALLBACK, TAF_RUN, TAF_SKIP} from './format/model.js';
export {type Expanded, shellWord} from './format/placeholders.js';
export {
  checkTafCall,
  describeTaf,
  loadTaf,
  type Skill,
  type Taf,
  tafName,
} from './format/taf.js';
