/**
 * What TAF names beside arun's API (docs/spec/index.md): the TAF's
 * own directory, as its prompt and its init name it, and how init's ending
 * says whether the agent runs.
 */

/**
 * What `${self}` names in the prompt and in init: the TAF's own directory, so
 * no file and no arg of a TAF has this name.
 */
export const SELF = 'self';

/**
 * Init's exit code when it did the run: the agent does not run, and init's
 * stdout is its text.
 */
export const TAF_SKIP = 0;
/**
 * Init's exit code when the agent is to run on the prompt, as it would without
 * init.
 */
export const TAF_RUN = 100;
/**
 * Init's exit code when it failed: the agent runs, told so, as with any other
 * ending.
 */
export const TAF_FALLBACK = 101;
