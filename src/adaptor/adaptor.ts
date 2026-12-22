import type {
  Agent,
  AgentList,
  Job,
  Numbered,
  RunList,
  Status,
  Targets,
  Trace,
} from '../api/model.js';

/**
 * An adaptor: the part of the client that talks to one backend
 * (docs/spec/protocol.md). It lists and describes the backend's agents; the
 * client gives it a job, checked, and where the outputs go; how it packages the
 * files, carries them, and puts the outputs is its own, which the transfer
 * helpers can do for it. It is part of the client, and checks what the backend
 * gives back before it gives it on, or puts anything.
 */
export interface Adaptor {
  /**
   * Every agent the backend runs, described, each description checked as from
   * a backend the adaptor does not trust, and what the list is missing.
   * Aborting `signal` gives up asking.
   */
  agents(signal?: AbortSignal): Promise<AgentList>;
  /**
   * The agent `name`, described, its description checked as from a backend the
   * adaptor does not trust.
   * @throws when the backend runs no agent of that name.
   */
  describe(name: string, signal?: AbortSignal): Promise<Agent>;
  /**
   * Hand a run to the backend. Aborting `signal` stops the handing over.
   * @returns the run's id, by which this adaptor knows it, from any process.
   * @throws when the backend refuses the run, such as when the call does not
   *     fit the agent.
   */
  submit(job: Job, signal?: AbortSignal): Promise<string>;
  /**
   * Where the run `id` is, at once: running until it has a result, then ended,
   * with its latest result's number and how that result ended, as from a
   * backend the adaptor does not trust. Aborting `signal` gives up asking.
   */
  status(id: string, signal?: AbortSignal): Promise<Status>;
  /**
   * Put the outputs of the run `id`'s latest result at `targets`, as
   * docs/spec/results.md has it, those alone, and give the result's number and
   * its report, at once. It refuses a run that has no result yet, and, putting
   * nothing, a target the result gives nothing back for, when the run
   * succeeded; and may be called again: each call gives a whole result, the
   * latest, which need not be the same, and puts its outputs again. What breaks
   * the protocol is a result that failed, which puts nothing.
   */
  result(id: string, targets: Targets, signal?: AbortSignal): Promise<Numbered>;
  /**
   * What the run `id`'s agent did so far, as the backend records it, in a
   * format it names, for a person looking into the run: nothing relies on what
   * it holds (docs/spec/protocol.md#traces).
   */
  trace(id: string, signal?: AbortSignal): Promise<Trace>;
  /**
   * Let the backend drop the run `id`, stopping it if it has not ended; then
   * nothing else knows it.
   */
  release(id: string): Promise<void>;
  /**
   * Every run the backend knows, until it is released, each by this adaptor's
   * id of it, and what the list is missing.
   */
  runs(signal?: AbortSignal): Promise<RunList>;
  // No `finish` or `wait`: the client's are its status until it ended, then its
  // result, and then its release.
}
