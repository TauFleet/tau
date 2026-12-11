import {type Json} from '@sleepymug/arun';
import {type Admitted, admit, type Placed} from '@sleepymug/arun/backend';
import {TAU_RUN, TAU_SKIP} from '../format/model.js';
import type {Expanded} from '../format/placeholders.js';
import {
  checkTauCall,
  describeTau,
  type Skill,
  type Tau,
} from '../format/tau.js';

/**
 * What a runner, a backend that runs TAUs, does with a call of one
 * (docs/spec/runner.md), on arun's backend helpers: it admits the call against
 * the TAU, before any file arrives; checks the files once the runner placed
 * them; renders what the agent is given; and collects the run's report. Paths
 * alone: moving the files is the runner's, which arun's transfer helpers can
 * do for it.
 */

/**
 * A call of a TAU the runner admitted: checked against the TAU, before any file
 * arrives.
 */
export interface AdmittedTau extends Admitted {
  readonly tau: Tau;
  place(places: {readonly [name: string]: string}): PlacedTau;
}

/** A run of a TAU whose files are where the agent sees them. */
export interface PlacedTau extends Placed {
  readonly tau: Tau;
  /**
   * What the agent is given, its placeholders expanded with the places, and
   * `self`, where the agent sees the TAU's directory, by default where the TAU
   * is.
   */
  render(self?: string): Rendered;
}

/**
 * A run's context (docs/spec/context.md): where the agent sees the TAU's
 * directory and each file, and the args, expanded.
 */
export interface Context {
  readonly self: string;
  readonly files: {readonly [name: string]: string};
  readonly args: {readonly [name: string]: Json};
}

/** What the agent is given, for the runner to present it as it will. */
export interface Rendered extends Expanded {
  /**
   * The run's context, which the runner writes where `TAU_CONTEXT` names it,
   * for init and the agent's programs.
   */
  readonly context: Context;
  /** Where the agent sees the TAU's own directory. */
  readonly self: string;
  readonly skills: readonly Skill[];
}

/**
 * Admit a call of `tau`, the agent `name`, by default the name its description
 * has without one: `envelope`, as it came, its form checked, and checked
 * against the TAU, as from a client the runner does not trust. Throws when the
 * call cannot run as declared, before the runner need take any file.
 */
export function admitTau(
  tau: Tau,
  envelope: unknown,
  name?: string,
): AdmittedTau {
  const admitted = admit(envelope, describeTau(tau, name));
  checkTauCall(admitted.envelope);
  return {
    ...admitted,
    tau,
    place(places) {
      const placed = admitted.place(places);
      return {
        ...placed,
        tau,
        render(self = tau.dir) {
          const expanded = tau.expand(placed.envelope, placed.places, self);
          return {
            ...expanded,
            context: {self, files: placed.places, args: expanded.args},
            self,
            skills: tau.skills,
          };
        },
      };
    },
  };
}

/**
 * What init's ending says (docs/spec/init.md): `skip`, it did the run, and its
 * stdout is the final text; `run`, the agent runs as it would without it;
 * `fallback`, it failed, and the agent runs, told so. `code` is undefined when
 * init did not exit, such as when a signal ended it.
 */
export function initDecision(
  code: number | undefined,
): 'skip' | 'run' | 'fallback' {
  if (code === TAU_SKIP) return 'skip';
  if (code === TAU_RUN) return 'run';
  return 'fallback';
}
