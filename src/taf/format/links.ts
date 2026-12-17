import {lstatSync, readdirSync, realpathSync} from 'node:fs';
import path from 'node:path';
import {rootedLinkProblems} from '../../api/index.js';

/** What a runtime reads of a TAF (docs/taf/directory.md). */
const READ = ['PROMPT.md', 'taf.json', 'skills'];

/**
 * The symlinks of what a runtime reads of the TAF at `dir` that break the spec:
 * each is relative, and leads, through any further symlinks, all relative, to
 * something that exists in the TAF and goes with it, which `excluded`, given a
 * path relative to `dir`, says it does not. A symlink to a directory is
 * followed, and what it leads to is checked the same way. One problem per
 * symlink.
 */
export function linkProblems(
  dir: string,
  excluded: (file: string) => boolean = () => false,
): string[] {
  const root = realpathSync(dir);
  const relative = (file: string): string =>
    path.relative(root, file).split(path.sep).join('/');
  return rootedLinkProblems(
    root,
    READ.map(part => path.join(root, part)),
    {inside: 'a TAF', outside: 'the TAF'},
    file => path.relative(root, file) || '.',
    end => excluded(relative(end)),
  );
}

/**
 * What a runtime reads of the TAF at `dir` that `excluded`, given a path
 * relative to `dir`, says does not go with it: one problem for each, a
 * directory's naming it alone.
 */
export function excludedProblems(
  dir: string,
  excluded: (file: string) => boolean,
): string[] {
  const problems: string[] = [];
  const visit = (file: string): void => {
    const at = path.join(dir, ...file.split('/'));
    let stats;
    try {
      stats = lstatSync(at);
    } catch {
      // A part the TAF does not have.
      return;
    }
    if (excluded(file)) {
      problems.push(
        `${file}: a runtime reads it, so \`exclude\` cannot leave it out`,
      );
    } else if (stats.isDirectory()) {
      for (const name of readdirSync(at).sort()) {
        visit(`${file}/${name}`);
      }
    }
  };
  for (const part of READ) {
    visit(part);
  }
  return problems;
}
