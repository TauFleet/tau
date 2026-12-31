import path from 'node:path';
import {checkEnvelope, scopeOfCall} from '../api/call.js';
import {readEnvelope} from '../api/forms.js';
import {
  type Agent,
  type CallFile,
  type Envelope,
  hasOutput,
  type Json,
  type Outcome,
  type Output,
  type Report,
} from '../api/model.js';
import {
  checkOutputs,
  checkPlaced,
  fittingOutputs,
  kindAt,
} from '../api/paths.js';
import {expansion} from '../api/placeholders.js';
import {messageOf} from '../api/util.js';

/**
 * What a backend needs to check what it is sent, and what it sends back
 * (docs/spec/backend.md), whatever carried the call, however its files
 * reached the backend, and however the agent runs: it admits a call against
 * its agent, before any file arrives; checks the files once the backend placed
 * them, and expands the args with their places; and collects the run's
 * report, with where each output is. Paths alone: moving the files is the
 * backend's, which the transfer helpers can do for it.
 */

/**
 * Each file at `<dir>/<name>/<base>`: a place for each file of `envelope`, by
 * its name.
 */
export function placesUnder(
  dir: string,
  envelope: Envelope,
): {[name: string]: string} {
  return Object.fromEntries(
    Object.entries(envelope.files).map(([name, file]: [string, CallFile]) => [
      name,
      path.join(path.resolve(dir), name, file.base),
    ]),
  );
}

/**
 * A call the backend admitted: checked against its agent, before any file
 * arrives.
 */
export interface Admitted {
  readonly agent: Agent;
  /** The call, checked against the agent. */
  readonly envelope: Envelope;
  /**
   * The run, once the backend placed its files: each `in` and `replace` file's
   * content at its place, and each `out` file's place in a directory that
   * exists, each place absolute and ending in its file's base name. What is at
   * the place of a file given as a reference is the backend's. Throws,
   * listing every problem, when they are not placed as the call asks.
   */
  place(places: {readonly [name: string]: string}): Placed;
}

/** A run whose files are where the agent sees them. */
export interface Placed {
  readonly agent: Agent;
  readonly envelope: Envelope;
  /** Where each file is, by its name. */
  readonly places: {readonly [name: string]: string};
  /**
   * The args, their placeholders expanded with the places
   * (docs/spec/placeholders.md): what the agent is given.
   */
  readonly args: {readonly [name: string]: Json};
  /**
   * The run's report, once it ended as `outcome` says: if it succeeded, the
   * kind of what the agent left at each `out` and `replace` file's place, but
   * one given as a reference, checked as docs/spec/paths.md asks, and where
   * each is, for the backend to send; if that does not fit, or the run failed,
   * a run that failed, with why, giving back each output the agent left that
   * fits. It may be collected again, as the run goes on, each time giving the
   * latest.
   */
  collect(outcome: Outcome): Collected;
}

/** A run's report, and where each output it gives back is. */
export interface Collected {
  readonly report: Report;
  /** The place of each output, by its file's name. */
  readonly sources: {readonly [name: string]: string};
}

/**
 * Admit a call: `envelope`, as it came, its form checked, and checked against
 * `agent`, the description of the agent it names, as from a client the backend
 * does not trust. Throws when the call cannot run as declared, before the
 * backend need take any file.
 */
export function admitCall(envelope: unknown, agent: Agent): Admitted {
  let given: Envelope;
  try {
    given = readEnvelope(envelope);
  } catch (error) {
    throw new TypeError(`the call breaks the protocol: ${messageOf(error)}`);
  }
  const checked = checkEnvelope(agent, given);
  return {
    agent,
    envelope: checked,
    place(places) {
      checkPlaced(checked, places);
      return placed(agent, checked, {...places});
    },
  };
}

function placed(
  agent: Agent,
  envelope: Envelope,
  places: {readonly [name: string]: string},
): Placed {
  // `admitCall` refused args whose placeholders do not expand.
  const expanded = expansion(
    envelope.args,
    scopeOfCall(agent, envelope),
    name => places[name] as string,
  );
  return {
    agent,
    envelope,
    places,
    args: expanded.args,
    collect(outcome) {
      let result: Outcome = outcome.ok
        ? {ok: true, text: outcome.text}
        : outcome;
      if (result.ok) {
        try {
          checkOutputs(envelope, places);
        } catch (error) {
          result = {ok: false, text: result.text, failure: messageOf(error)};
        }
      }
      // Every output of a run that succeeded, and each that fits of one
      // that failed.
      const given = result.ok
        ? Object.entries(envelope.files)
            .filter(([, file]) => hasOutput(file))
            .map(([name]) => name)
        : fittingOutputs(envelope, places);
      const outputs: Record<string, Output> = {};
      const sources: Record<string, string> = {};
      for (const name of given) {
        sources[name] = places[name] as string;
        outputs[name] = {kind: kindAt(sources[name])};
      }
      return {report: {...result, outputs}, sources};
    },
  };
}
