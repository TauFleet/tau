import type {Job} from '@sleepymug/arun';
import type {Adaptor} from '@sleepymug/arun/adaptor';
import type {Tau} from '../format/tau.js';

/**
 * A TAU adaptor (docs/spec/client.md#adaptors): arun's adaptor to a backend
 * (see `@sleepymug/arun/adaptor`), and what it does with TAUs, if its backend
 * runs them: a run of a TAU the call brings, and a registry of TAUs, each the
 * agent of a name, which the backend's agents then list and describe, and its
 * runs run.
 */
export interface TauAdaptor extends Adaptor {
  /**
   * Hand a run of `job.tau` to the backend, the TAU going with the call, as
   * the agent `job.agent`. Aborting `signal` stops the handing over.
   * @returns the run's id, by which this adaptor knows it, from any process,
   *     as any other run of its.
   * @throws when the backend refuses the TAU, or the call.
   */
  submitTau(job: TauJob, signal?: AbortSignal): Promise<string>;
  /**
   * Have the backend keep `tau` as its agent `name`, replacing a TAU it kept
   * by that name.
   * @throws when the backend refuses the name, or the TAU.
   */
  register(name: string, tau: Tau, signal?: AbortSignal): Promise<void>;
  /**
   * Have the backend drop the TAU it keeps as its agent `name`; its runs
   * already started go on.
   * @throws when it keeps no TAU of that name.
   */
  unregister(name: string, signal?: AbortSignal): Promise<void>;
}

/** A run of a TAU the call brings, as the client hands it to its adaptor. */
export interface TauJob extends Job {
  /** The TAU, which goes with the call, but what its `exclude` leaves out. */
  readonly tau: Tau;
}
