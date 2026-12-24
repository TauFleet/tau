import type {Job} from '../../api/index.js';
import type {Taf} from '../format/taf.js';

/**
 * A TAF adaptor (docs/taf/protocol.md#what-a-taf-adaptor-does): what a client
 * has done with TAFs by a backend that runs them, beside tau's adaptor to the
 * same backend (see `@sleepymug/tau/adaptor`): a run of a TAF the call brings,
 * and a registry of TAFs, each the agent of a name. The runs and the agents are
 * then reached through tau's.
 */
export interface TafAdaptor {
  /**
   * Hand a run of `job.taf` to the backend, the TAF going with the call, as
   * the agent `job.agent`. Aborting `signal` stops the handing over.
   * @returns the run's id, by which tau's adaptor to the backend knows it, from
   *     any process, as any other run of its.
   * @throws when the backend refuses the TAF, or the call.
   */
  submitTaf(job: TafJob, signal?: AbortSignal): Promise<string>;
  /**
   * Have the backend keep `taf` as its agent `name`, replacing a TAF it kept
   * by that name.
   * @throws when the backend refuses the name, or the TAF.
   */
  register(name: string, taf: Taf, signal?: AbortSignal): Promise<void>;
  /**
   * Have the backend drop the TAF it keeps as its agent `name`; its runs
   * already started go on.
   * @throws when it keeps no TAF of that name.
   */
  unregister(name: string, signal?: AbortSignal): Promise<void>;
}

/** A run of a TAF the call brings, as the client hands it to its adaptor. */
export interface TafJob extends Job {
  /** The TAF, which goes with the call, but what its `exclude` leaves out. */
  readonly taf: Taf;
}
