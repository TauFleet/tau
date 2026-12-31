import {type Json} from '../../api/index.js';
import {type Admitted, admitCall, type Placed} from '../../backend/index.js';
import {TAF_RUN, TAF_SKIP} from '../format/model.js';
import type {Expanded} from '../format/placeholders.js';
import {
  checkTafCall,
  describeTaf,
  type Skill,
  type Taf,
} from '../format/taf.js';

/**
 * What a runner, a backend that runs TAFs, does with a call of one
 * (docs/taf/runner.md), on tau's backend helpers: it admits the call against
 * the TAF, before any file arrives; checks the files once the runner placed
 * them; renders what the agent is given; and collects the run's report. Paths
 * alone: moving the files is the runner's, which tau's transfer helpers can
 * do for it.
 */

/**
 * A call of a TAF the runner admitted: checked against the TAF, before any file
 * arrives.
 */
export interface AdmittedTafCall extends Admitted {
  readonly taf: Taf;
  place(places: {readonly [name: string]: string}): PlacedTaf;
}

/** A run of a TAF whose files are where the agent sees them. */
export interface PlacedTaf extends Placed {
  readonly taf: Taf;
  /**
   * What the agent is given, its placeholders expanded with the places, and
   * `self`, where the agent sees the TAF's directory, by default where the TAF
   * is.
   */
  render(self?: string): Rendered;
}

/**
 * A run's context (docs/taf/context.md): where the agent sees the TAF's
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
   * The run's context, which the runner writes where `TAF_CONTEXT` names it,
   * for init and the agent's programs.
   */
  readonly context: Context;
  /** Where the agent sees the TAF's own directory. */
  readonly self: string;
  readonly skills: readonly Skill[];
}

/**
 * Admit a call of `taf`, the agent `name`, by default the name its description
 * has without one: `envelope`, as it came, its form checked, and checked
 * against the TAF, as from a client the runner does not trust. Throws when the
 * call cannot run as declared, before the runner need take any file.
 */
export function admitTafCall(
  taf: Taf,
  envelope: unknown,
  name?: string,
): AdmittedTafCall {
  const admitted = admitCall(envelope, describeTaf(taf, name));
  checkTafCall(admitted.envelope);
  return {
    ...admitted,
    taf,
    place(places) {
      const placed = admitted.place(places);
      return {
        ...placed,
        taf,
        render(self = taf.dir) {
          const expanded = taf.expand(placed.envelope, placed.places, self);
          return {
            ...expanded,
            context: {self, files: placed.places, args: expanded.args},
            self,
            skills: taf.skills,
          };
        },
      };
    },
  };
}

/**
 * What init's ending says (docs/taf/init.md): `skip`, it did the run, and its
 * stdout is the final text; `run`, the agent runs as it would without it;
 * `fallback`, it failed, and the agent runs, told so. `code` is undefined when
 * init did not exit, such as when a signal ended it.
 */
export function initDecision(
  code: number | undefined,
): 'skip' | 'run' | 'fallback' {
  if (code === TAF_SKIP) return 'skip';
  if (code === TAF_RUN) return 'run';
  return 'fallback';
}
