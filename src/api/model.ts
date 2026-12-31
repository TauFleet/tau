/**
 * What the client, its adaptor and the backend share (docs/spec/protocol.md):
 * what an agent takes, the envelope of a call, how a run ended, and what the
 * client hands its adaptor. JSON and paths alone: how the files' contents
 * travel is the adaptor's.
 */

/**
 * What the agent does with a file (docs/spec/calls.md): `in`, reads it; `out`,
 * leaves something there; `replace`, starts from what is there and leaves what
 * replaces it.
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
 * A file an agent takes, as its description declares it (docs/spec/agents.md);
 * without a kind, it may be either.
 */
export interface FileDeclaration {
  readonly mode: Mode;
  readonly kind?: Kind;
  readonly description: string;
}

/**
 * An agent, as its backend describes it (docs/spec/agents.md): its name, what
 * it does, and what a call of it takes, its files and its args.
 */
export interface Agent {
  /** What a call names it by. */
  readonly name: string;
  /** What it does, for whoever calls it. */
  readonly description?: string;
  /** Each file it takes, by name, in its order. */
  readonly files: {readonly [name: string]: FileDeclaration};
  /**
   * The schema of its args, a JSON Schema (draft 2020-12) of an object; none
   * when it takes no args.
   */
  readonly args?: {readonly [keyword: string]: Json};
}

/**
 * A file's path, as a caller gives it, or, for an `in` file whose kind is not
 * `file`, a list of paths, whose base names differ (docs/spec/calls.md).
 */
export type CallPaths = string | readonly string[];

/**
 * A file a caller gives as an object (docs/spec/calls.md): an extra file,
 * which must be given so, with its mode, or a declared one, its mode and its
 * kind, if given, those the agent declares. It has a path or a reference.
 */
export interface GivenFile {
  /** Left out only of a file the agent declares. */
  readonly mode?: Mode;
  /**
   * Left out of a file given as a reference, or of an `out` file of a run whose
   * result is asked for later (docs/spec/calls.md#later-results).
   */
  readonly path?: CallPaths;
  /**
   * What the backend finds itself, `<scheme>:<rest>`, in place of a path
   * (docs/spec/calls.md#references).
   */
  readonly ref?: string;
  /** What it is; without it, it may be either. */
  readonly kind?: Kind;
}

/**
 * A call as a caller gives it (docs/spec/calls.md): a path, or a reference, for
 * each file the agent declares, and for any extra file, by name, and the args,
 * either left out when it would be empty. Its paths are relative to the
 * caller's working directory, or absolute. Whatever takes one checks it as it
 * is given, so a call parsed from JSON may be passed as it is.
 */
export interface Call {
  readonly files?: {readonly [name: string]: CallPaths | GivenFile};
  readonly args?: {readonly [name: string]: Json};
}

/** A file of a call, checked against the agent. */
export interface CallFile {
  readonly mode: Mode;
  /**
   * What it is, as the agent declares it, or the call gives it; for an `in`
   * given a list of paths, `dir`; undefined while it may be either.
   */
  readonly kind?: Kind;
  /**
   * The base name its place keeps: its path's, or its name, for an `in` given a
   * list of paths, an `out` given none, or a file given as a reference.
   */
  readonly base: string;
  /**
   * What the backend finds itself, as the caller gave it, for a file given as a
   * reference: nothing of it travels, either way
   * (docs/spec/calls.md#references).
   */
  readonly ref?: string;
}

/** What of a file says whether its content travels. */
interface Travels {
  readonly mode: Mode;
  readonly ref?: string | undefined;
}

/** Whether a file's content goes with the call. */
export function hasInput({mode, ref}: Travels): boolean {
  return mode !== 'out' && ref === undefined;
}

/** Whether a run gives back, in its result, what is at a file's place. */
export function hasOutput({mode, ref}: Travels): boolean {
  return mode !== 'in' && ref === undefined;
}

/** The names of those of `files` that a run gives back in its result. */
export function outputNames(files: {
  readonly [name: string]: CallFile;
}): string[] {
  return Object.entries(files)
    .filter(([, file]) => hasOutput(file))
    .map(([name]) => name);
}

/**
 * A call, checked against its agent, without the caller's paths: what the
 * client sends the backend (docs/spec/protocol.md). In an envelope that is
 * sent, each file whose content goes with it has the kind of that content.
 */
export interface Envelope {
  /**
   * Each file, by name: those the agent declares, in its order, then the extra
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
   * its paths; none for an `out` given none, or a file given as a reference.
   */
  readonly paths: {readonly [name: string]: CallPaths};
}

/** How a run ended (docs/spec/results.md). */
export interface Outcome {
  readonly ok: boolean;
  /** The agent's final text; empty when it gave none. */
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
  /**
   * By the name of each `out` and `replace` file it gives back, none given as
   * a reference.
   */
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
 * A run's result, as its adaptor gives it: its number, as {@link Status}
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

/** A run, as its backend lists it: its id, its agent's name, and its status. */
export interface ListedRun {
  readonly id: string;
  readonly agent: string;
  readonly status: Status;
}

/**
 * The agents a backend runs, described, in the order of their names, and what
 * the list is `missing`: what it is without, and why, each for a person to
 * read, as the agents of a backend behind a router that is not there now; none
 * for a list that is whole (docs/spec/protocol.md#a-backends-agents).
 */
export interface AgentList {
  readonly agents: readonly Agent[];
  readonly missing: readonly string[];
}

/**
 * The runs a backend knows, until each is released, and what the list is
 * `missing`, as {@link AgentList} has it.
 */
export interface RunList {
  readonly runs: readonly ListedRun[];
  readonly missing: readonly string[];
}

/**
 * A run, as the client hands it to its adaptor, checked against the agent and
 * the caller's paths.
 */
export interface Job {
  /** The agent's name. */
  readonly agent: string;
  /**
   * The call, without the caller's paths, each `in` and `replace` file that has
   * a path with the kind of what is there.
   */
  readonly envelope: Envelope;
  /**
   * The caller's path of each `in` and `replace` file, absolute, by its name,
   * or, for an `in`, its paths; none for a file given as a reference.
   */
  readonly inputs: {readonly [name: string]: CallPaths};
}

/**
 * Where a run's outputs go, as the client asks its adaptor to put them: the
 * caller's path, absolute, of each `out` and `replace` file whose output it
 * wants, by its name (docs/spec/calls.md#later-results).
 */
export interface Targets {
  readonly [name: string]: string;
}

/** What begins a reference: its scheme, and that it has more. */
export const REFERENCE: RegExp = /^[A-Za-z][A-Za-z0-9+.-]*:./su;
/** What a file, or an arg the schema declares, may be named. */
export const NAME: RegExp = /^[A-Za-z_][A-Za-z0-9_]*$/u;
/**
 * What an agent may be named: letters, digits, `.`, `_` and `-`, starting with
 * a letter or a digit.
 */
export const AGENT_NAME: RegExp = /^[A-Za-z0-9][A-Za-z0-9._-]*$/u;
/**
 * What a call may name an agent by: its name, or its **qualified name**, its
 * name after that of the router's upstream it is of, and a `:`, and so on for
 * each router behind another (docs/spec/router.md#agents).
 */
export const CALLED_NAME: RegExp =
  /^(?:[A-Za-z0-9][A-Za-z0-9._-]*:)*[A-Za-z0-9][A-Za-z0-9._-]*$/u;
/**
 * What refuses `name`, which is not an agent's name, says: as `pattern` has
 * it, {@link AGENT_NAME}, or {@link CALLED_NAME} where it may be qualified.
 */
export function notAgentName(
  name: unknown,
  pattern: RegExp = AGENT_NAME,
): string {
  return `${JSON.stringify(name)} is not an agent's name, which matches ${pattern.source}`;
}
/** Every mode a file may have. */
export const MODES: readonly Mode[] = ['in', 'out', 'replace'];
/** Every kind a file may be. */
export const KINDS: readonly Kind[] = ['file', 'dir'];
