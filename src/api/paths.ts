import {lstatSync, type Stats, statSync} from 'node:fs';
import path from 'node:path';
import {valueLinkProblems} from './links.js';
import {
  type CallFile,
  type Envelope,
  hasOutput,
  type Kind,
  type ResolvedCall,
  type Targets,
} from './model.js';
import {messageOf} from './util.js';

/**
 * What a runtime promises of the caller's paths, and asks of what the agent
 * leaves (docs/spec/paths.md).
 */

const MISSING = 'does not exist';

/**
 * What is at `file`, as its content would be: a file or a directory, never a
 * symlink.
 */
export function kindAt(file: string): Kind {
  const stats = lstatSync(file);
  if (stats.isFile()) return 'file';
  if (stats.isDirectory()) return 'dir';
  throw new Error(`${file} is neither a file nor a directory`);
}

/**
 * Before a run, on the client: whether the caller's paths fit the call. Each
 * `in` and `replace` path is a file or a directory as its kind says, and each
 * of a list's either, and holds what a path may (see `valueProblems`); each
 * `out` path lies in a directory that exists, and is not there yet, or is
 * of its kind, symlinks followed. Paths may overlap. Throws, listing every
 * problem.
 */
export function checkInputs(call: ResolvedCall): void {
  const problems: string[] = [];
  for (const [name, {mode, kind}] of Object.entries(call.files)) {
    const host = call.paths[name];
    if (host === undefined) continue;
    if (typeof host !== 'string') {
      for (const item of host) {
        problems.push(...named(name, valueProblems(item, undefined)));
      }
    } else if (mode !== 'out') {
      problems.push(...named(name, valueProblems(host, kind)));
    } else {
      const problem = parentProblem(host) ?? targetProblem(host, kind);
      if (problem !== undefined) problems.push(`${name}: ${problem}`);
    }
  }
  if (problems.length > 0) {
    throw new Error(
      `the caller's paths do not fit the call:\n  ${problems.join('\n  ')}`,
    );
  }
}

/**
 * Before a result is put at `targets`, on the client: whether each lies in a
 * directory that exists (docs/spec/paths.md). Throws, listing every problem.
 */
export function checkTargets(targets: Targets): void {
  const problems: string[] = [];
  for (const [name, target] of Object.entries(targets)) {
    const problem = parentProblem(target);
    if (problem !== undefined) problems.push(`${name}: ${problem}`);
  }
  if (problems.length > 0) {
    throw new Error(`the targets do not fit:\n  ${problems.join('\n  ')}`);
  }
}

/**
 * Before a run, on the backend: whether `places`, where the backend placed each
 * file of `call`, fit it. Each place is absolute and ends in its file's base
 * name; each `in` and `replace` place holds what its path did, a file or a
 * directory as its kind says, which holds what a path may (see
 * `valueProblems`); and each `out` place lies in a directory that exists. What
 * is at the place of a file given as a reference is the backend's to know.
 * Throws, listing every problem.
 */
export function checkPlaced(
  call: Pick<Envelope, 'files'>,
  places: {readonly [name: string]: string},
): void {
  const problems: string[] = [];
  for (const [name, {mode, kind, base, ref}] of Object.entries(call.files)) {
    const place = places[name];
    if (place === undefined) {
      problems.push(`${name}: has no place`);
      continue;
    }
    if (!path.isAbsolute(place) || path.basename(place) !== base) {
      problems.push(
        `${name}: its place, ${place}, is not absolute, or does not end in its base name, ${base}`,
      );
      continue;
    }
    if (ref !== undefined) continue;
    if (mode !== 'out') {
      problems.push(...named(name, valueProblems(place, kind)));
      continue;
    }
    const problem = parentProblem(place);
    if (problem !== undefined) problems.push(`${name}: ${problem}`);
  }
  if (problems.length > 0) {
    throw new Error(
      `the files are not placed as the call asks:\n  ${problems.join('\n  ')}`,
    );
  }
}

/**
 * When the run ends, on the backend, if the agent returned normally: whether it
 * left what the call asks. What is at the place, in `places`, of each `out` and
 * `replace` file, but one given as a reference, is a file or a directory as its
 * kind says, and holds what a path may (see `valueProblems`). Throws, listing
 * every problem.
 */
export function checkOutputs(
  call: Pick<Envelope, 'files'>,
  places: {readonly [name: string]: string},
): void {
  const problems: string[] = [];
  for (const [name, file] of Object.entries(call.files)) {
    if (!hasOutput(file)) continue;
    const place = places[name];
    if (place === undefined) {
      problems.push(`${name}: has no place`);
    } else {
      problems.push(...named(name, valueProblems(place, file.kind)));
    }
  }
  if (problems.length > 0) {
    throw new Error(
      `the run did not leave what the call asks:\n  ${problems.join('\n  ')}`,
    );
  }
}

/**
 * When a run that failed ends, on the backend: which `out` and `replace`
 * files' places, in `places`, hold what `checkOutputs` asks, so that the run
 * may give them back.
 * @returns their names.
 */
export function fittingOutputs(
  call: Pick<Envelope, 'files'>,
  places: {readonly [name: string]: string},
): string[] {
  const fits = (name: string, file: CallFile): boolean => {
    const place = places[name];
    if (!hasOutput(file) || place === undefined) return false;
    return valueProblems(place, file.kind).length === 0;
  };
  return Object.entries(call.files)
    .filter(([name, file]) => fits(name, file))
    .map(([name]) => name);
}

/** The `problems` of the file `name`, each naming it. */
function named(name: string, problems: readonly string[]): string[] {
  return problems.map(problem => `${name}: ${problem}`);
}

/**
 * Why `file`, an `in` or `replace` file's path, or what the agent left at an
 * `out` or `replace` one's place, is not of `kind`, either when undefined: it
 * is not a symlink, and each symlink in a directory is relative, and leads,
 * through any further symlinks, all relative, to something that exists in it.
 */
function valueProblems(file: string, kind: Kind | undefined): string[] {
  let stats: Stats;
  try {
    stats = lstatSync(file);
  } catch (error) {
    return [`${file} ${statProblem(error)}`];
  }
  if (stats.isSymbolicLink()) {
    return [`${file} is a symlink, which a file's path cannot be`];
  }
  const problem = kindProblem(stats, kind);
  if (problem !== undefined) return [`${file} ${problem}`];
  return stats.isDirectory() ? valueLinkProblems(file) : [];
}

/** Why nothing can be put at `file`: the directory it lies in is none. */
function parentProblem(file: string): string | undefined {
  const parent = path.dirname(file);
  const problem = shapeProblem(parent, 'dir');
  if (problem === undefined) return undefined;
  return `cannot go in ${parent}, which ${problem}`;
}

/** Why what is at `file`, if anything, is not the `kind` that goes there. */
function targetProblem(
  file: string,
  kind: Kind | undefined,
): string | undefined {
  const problem = shapeProblem(file, kind);
  if (problem === undefined || problem === MISSING) return undefined;
  return `${file} ${problem}`;
}

/** Why `file` is not of `kind`, following symlinks; undefined when it is. */
function shapeProblem(
  file: string,
  kind: Kind | undefined,
): string | undefined {
  try {
    return kindProblem(statSync(file), kind);
  } catch (error) {
    return statProblem(error);
  }
}

function kindProblem(stats: Stats, kind: Kind | undefined): string | undefined {
  if (kind === 'file') return stats.isFile() ? undefined : 'is not a file';
  if (kind === 'dir') {
    return stats.isDirectory() ? undefined : 'is not a directory';
  }
  return stats.isFile() || stats.isDirectory()
    ? undefined
    : 'is neither a file nor a directory';
}

function statProblem(error: unknown): string {
  const code = (error as NodeJS.ErrnoException).code;
  return code === 'ENOENT' || code === 'ENOTDIR'
    ? MISSING
    : `cannot be read: ${messageOf(error)}`;
}
