/**
 * `@sleepymug/tau/taf/dummy`: the dummy adaptor, a dry run in the caller's
 * process, which runs agents by name and the TAFs a call brings.
 */
export {
  createDummyAdaptor,
  DUMMY_TRACE,
  type DummyAgent,
  type DummyOptions,
  type DummyRun,
  echoAgent,
} from './dummy.js';
