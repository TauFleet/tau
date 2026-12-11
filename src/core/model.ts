/**
 * What the client, its wire adaptor and the backend share
 * (docs/spec/protocol.md): what a tau declares, the envelope of a call, how a
 * run ended, and what the client hands its adaptor. JSON and paths alone: how
 * the files' contents travel is the adaptor's.
 */

/**
 * What the agent does with a file (docs/spec/calls.md): `in`, reads it; `out`,
 * leaves something there; `replace`, changes it in place.
 */
export type Mode = 'in' | 'out' | 'replace';

/** What a file is: a file, or a directory. */
export type Kind = 'file' | 'dir';

/** A JSON value. */
export type Json =
  | string
  | number
  | boolean
  // null is one of JSON's values, not an absent Json.
  // eslint-disable-next-line no-restricted-syntax
  | null
  | readonly Json[]
  | {readonly [key: string]: Json};

/**
 * A file a tau takes, as tau.json declares it (docs/spec/metadata.md); without
 * a kind, it may be either.
 */
export interface FileDeclaration {
  readonly mode: Mode;
  readonly kind?: Kind;
  readonly description: string;
}

/**
 * A file's path, as a caller gives it, or, for an `in` file whose kind is not
 * `file`, a list of paths, whose base names differ (docs/spec/calls.md).
 */
export type CallPaths = string | readonly string[];

/**
 * A file a caller gives with its mode (docs/spec/calls.md): an extra file,
 * which must be given so, or a declared one, its mode, and its kind, if given,
 * those tau.json declares.
 */
export interface GivenFile {
  readonly mode: Mode;
  /**
   * Left out only of an `out` file of a run whose result is asked for later
   * (docs/spec/calls.md#later-results).
   */
  readonly path?: CallPaths;
  /** What it is; without it, it may be either. */
  readonly kind?: Kind;
}

/**
 * A call as a caller gives it (docs/spec/calls.md): a path for each file
 * tau.json declares, and for any extra file, by name, and the args, either left
 * out when it would be empty. Its paths are relative to the caller's working
 * directory, or absolute. Whatever takes one checks it as it is given, so a
 * call parsed from JSON may be passed as it is.
 */
export interface Call {
  readonly files?: {readonly [name: string]: CallPaths | GivenFile};
  readonly args?: {readonly [name: string]: Json};
}

/** A file of a call, checked against the tau. */
export interface CallFile {
  readonly mode: Mode;
  /**
   * What it is, as tau.json declares it, or the call gives it; for an `in`
   * given a list of paths, `dir`; undefined while it may be either.
   */
  readonly kind?: Kind;
  /**
   * The base name its place keeps: its path's, or its name, for an `in` given a
   * list of paths, or an `out` given none.
   */
  readonly base: string;
}

/**
 * A call, checked against its tau, without the caller's paths: what the client
 * sends the backend (docs/spec/protocol.md). In an envelope that is sent, each
 * `in` and `replace` file has the kind of its content.
 */
export interface Envelope {
  /**
   * Each file, by name: those tau.json declares, in its order, then the extra
   * files, in the call's.
   */
  readonly files: {readonly [name: string]: CallFile};
  /** The args, as the caller gave them, their placeholders not yet expanded. */
  readonly args: {readonly [name: string]: Json};
}

/** A call as a caller gives it, checked, with the caller's paths. */
export interface ResolvedCall extends Envelope {
  /**
   * Each file's path, by name, absolute, or, for an `in` given a list, each of
   * its paths; none for an `out` given none.
   */
  readonly paths: {readonly [name: string]: CallPaths};
}

/** How a run ended (docs/spec/results.md). */
export interface Outcome {
  readonly ok: boolean;
  /** The agent's final text, or init's; empty when it gave none. */
  readonly text: string;
  /** Why the run failed, when it did. */
  readonly failure?: string;
}

/** What a run left at an `out` or `replace` file. */
export interface Output {
  readonly kind: Kind;
}

/**
 * How a run ended, and what it gives back: what the backend sends the client.
 */
export interface Report extends Outcome {
  /** By the name of each `out` and `replace` file it gives back. */
  readonly outputs: {readonly [name: string]: Output};
}

/**
 * Where a run is (docs/spec/protocol.md#a-runs-life): `running` until it has a
 * result; then `ended`, with its latest result's number, counting from 1, and
 * how that result ended.
 */
export type Status =
  | {readonly state: 'running'}
  | {
      readonly state: 'ended';
      readonly result: number;
      readonly ok: boolean;
      readonly failure?: string;
    };

/**
 * A run's result, as its wire adaptor gives it: its number, as {@link Status}
 * counts them, and its report.
 */
export interface Numbered {
  readonly result: number;
  readonly report: Report;
}

/**
 * What a run's agent did, for a person looking into the run: `events`, in
 * order, in the backend's `format`, which the backend names, and nothing relies
 * on (docs/spec/protocol.md#traces).
 */
export interface Trace {
  readonly format: string;
  readonly events: readonly Json[];
}

/**
 * A run, as the client hands it to its wire adaptor, checked against the tau
 * and the caller's paths.
 */
export interface Job {
  /**
   * The call, without the caller's paths, each `in` and `replace` file with the
   * kind of what is at its path.
   */
  readonly envelope: Envelope;
  /** The tau's directory, absolute, which always goes with the call. */
  readonly tau: string;
  /**
   * The patterns of what of the tau's directory does not go with the call,
   * beside `.tau/`, as its tau.json gives them.
   */
  readonly exclude: readonly string[];
  /**
   * The caller's path of each `in` and `replace` file, absolute, by its name,
   * or, for an `in`, its paths.
   */
  readonly inputs: {readonly [name: string]: CallPaths};
}

/**
 * Where a run's outputs go, as the client asks its wire adaptor to put them:
 * the caller's path, absolute, of each `out` and `replace` file whose output it
 * wants, by its name (docs/spec/calls.md#later-results).
 */
export interface Targets {
  readonly [name: string]: string;
}

/**
 * Init's exit code when it did the run: the agent does not run, and init's
 * stdout is its text.
 */
export const TAU_SKIP = 0;
/**
 * Init's exit code when the agent is to run on the prompt, as it would without
 * init.
 */
export const TAU_RUN = 100;
/**
 * Init's exit code when it failed: the agent runs, told so, as with any other
 * ending.
 */
export const TAU_FALLBACK = 101;

/** What a file, or an arg the schema declares, may be named. */
export const NAME: RegExp = /^[A-Za-z_][A-Za-z0-9_]*$/u;
/**
 * What `${self}` names: the tau's own directory, so no file and no arg has this
 * name.
 */
export const SELF = 'self';
/** Every mode a file may have. */
export const MODES: readonly Mode[] = ['in', 'out', 'replace'];
/** Every kind a file may be. */
export const KINDS: readonly Kind[] = ['file', 'dir'];
