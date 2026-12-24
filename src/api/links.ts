import {
  type Dirent,
  lstatSync,
  readdirSync,
  readlinkSync,
  realpathSync,
  type Stats,
  statSync,
} from 'node:fs';
import path from 'node:path';
import {compareText, messageOf} from './util.js';

/** More links in a row than this is a loop; Linux gives up at 40 too. */
const MAX_HOPS = 40;

/**
 * The symlinks in the directory `dir`, the value of an `in` or an `out`
 * (docs/spec/paths.md), that break the spec: each is relative, and leads,
 * through any further symlinks, all relative, to something that exists in
 * `dir`. One problem per symlink, naming it under `dir` as given.
 */
export function valueLinkProblems(dir: string): string[] {
  const root = realpathSync(dir);
  return rootedLinkProblems(root, [root], {inside: dir, outside: dir}, file =>
    path.join(dir, path.relative(root, file)),
  );
}

/**
 * The symlinks under `starts` that do not lead, relative and through any
 * further symlinks, all relative, to something that exists in `root`, which is
 * real. A symlink to a directory is followed, and what it leads to is checked
 * the same way. `scope` names `root` in the problems, as what a symlink is in
 * and what it leads outside of, and `label` names each file; `left` says what
 * of `root` is left out, as by an `exclude`, which no symlink leads to.
 */
export function rootedLinkProblems(
  root: string,
  starts: readonly string[],
  scope: {readonly inside: string; readonly outside: string},
  label: (file: string) => string,
  left: (end: string) => boolean = () => false,
): string[] {
  const walk = new LinkWalk(root, scope, label, left);
  for (const start of starts) {
    walk.visit(start);
  }
  return walk.problems;
}

/**
 * Where a symlink leads by its own target, `to`, itself a symlink or not; or
 * why it leads nowhere it may, as `problem` says after "leads".
 */
type Hop =
  {readonly to: string; readonly isLink: boolean} | {readonly problem: string};

/** A walk for {@link rootedLinkProblems}, each directory walked once. */
class LinkWalk {
  readonly problems: string[] = [];
  private readonly walked = new Set<string>();

  constructor(
    private readonly root: string,
    private readonly scope: {readonly inside: string; readonly outside: string},
    private readonly label: (file: string) => string,
    private readonly left: (end: string) => boolean,
  ) {}

  /** Check `file`, which `entry` describes, if given, and all it leads to. */
  visit(file: string, entry?: Dirent): void {
    const found = entry ?? statsAt(file);
    // A start that is not there.
    if (found === undefined) return;
    if (found.isSymbolicLink()) {
      const end = this.follow(file);
      if (end !== undefined && statSync(end).isDirectory()) this.walk(end);
    } else if (found.isDirectory()) {
      this.walk(file);
    }
  }

  private walk(directory: string): void {
    if (this.walked.has(directory)) return;
    this.walked.add(directory);
    let entries: Dirent[];
    try {
      entries = readdirSync(directory, {withFileTypes: true});
    } catch (error) {
      this.problems.push(
        `${this.label(directory)}: cannot be read: ${messageOf(error)}`,
      );
      return;
    }
    // In order of name, so that the problems are listed the same way on every
    // file system.
    entries.sort((x, y) => compareText(x.name, y.name));
    for (const entry of entries) {
      this.visit(path.join(directory, entry.name), entry);
    }
  }

  /** Where `link` finally leads, or undefined once its problem is recorded. */
  private follow(link: string): string | undefined {
    let at = link;
    for (let hops = 0; hops < MAX_HOPS; hops++) {
      const hop = this.hopFrom(at);
      if ('problem' in hop) {
        const via = at === link ? '' : ` through ${this.label(at)}`;
        return this.fail(link, `leads${via} ${hop.problem}`);
      }
      if (!hop.isLink) return hop.to;
      at = hop.to;
    }
    return this.fail(link, 'is a loop of symlinks');
  }

  private fail(link: string, problem: string): undefined {
    this.problems.push(`${this.label(link)}: ${problem}`);
    return undefined;
  }

  /** Where the symlink at `at` leads by its own target. */
  private hopFrom(at: string): Hop {
    const target = readlinkSync(at);
    if (path.isAbsolute(target)) {
      return {
        problem: `to the absolute path ${target}; a symlink in ${this.scope.inside} is relative`,
      };
    }
    const base = realParent(at);
    if (base === undefined) return this.missing(at);
    const to = path.resolve(base, target);
    if (!inside(to, this.root)) return this.outside(to);
    const stats = statsAt(to);
    if (stats === undefined) return this.missing(to);
    if (stats.isSymbolicLink()) return {to, isLink: true};
    const end = realpathSync(to);
    if (!inside(end, this.root)) return this.outside(end);
    if (this.left(end)) {
      return {problem: `to ${this.label(end)}, which is left out`};
    }
    return {to: end, isLink: false};
  }

  private missing(file: string): Hop {
    return {problem: `to ${this.label(file)}, which does not exist`};
  }

  private outside(file: string): Hop {
    return {problem: `outside ${this.scope.outside}, to ${file}`};
  }
}

/** What is at `file`, itself a symlink or not; undefined when it cannot say. */
function statsAt(file: string): Stats | undefined {
  try {
    return lstatSync(file);
  } catch {
    return undefined;
  }
}

/** The directory `file` is in, no symlink in its path; undefined for none. */
function realParent(file: string): string | undefined {
  try {
    return realpathSync(path.dirname(file));
  } catch {
    return undefined;
  }
}

/**
 * Whether `file` is `directory` or lies inside it; both absolute and
 * normalized.
 */
export function inside(file: string, directory: string): boolean {
  return (
    file === directory ||
    file.startsWith(
      directory.endsWith(path.sep) ? directory : directory + path.sep,
    )
  );
}
