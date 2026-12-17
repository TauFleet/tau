import assert from 'node:assert/strict';
import {
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {after, test} from 'node:test';
import {rootedLinkProblems} from './index.js';

const tmp = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'tau-links-')));
after(() => rmSync(tmp, {recursive: true, force: true}));

test('a symlink under where a walk starts leads, relative and through any further symlinks, to something in the root', () => {
  const root = path.join(tmp, 'root');
  for (const file of ['a/x.md', 'b/y.md', 'c/z.md']) {
    mkdirSync(path.dirname(path.join(root, file)), {recursive: true});
    writeFileSync(path.join(root, file), '');
  }
  writeFileSync(path.join(tmp, 'outside.md'), '');
  const at = (target: string, file: string) =>
    symlinkSync(target, path.join(root, file));
  // Fine: relative, and inside.
  at('x.md', 'a/alias.md');
  at('../b', 'a/b');
  at('alias.md', 'a/chain.md');
  // Reached through a/b, which leads to b.
  at('/usr', 'b/absolute');
  at('../../outside.md', 'b/outside.md');
  at('../c/chained', 'b/chained');
  at('/usr', 'c/chained');
  // Never reached from a.
  at('/usr', 'c/unreached');

  const scope = {inside: 'the root', outside: 'the root'};
  const label = (file: string) => path.relative(root, file);
  assert.deepEqual(
    rootedLinkProblems(
      root,
      [path.join(root, 'a'), path.join(root, 'gone')],
      scope,
      label,
    ),
    [
      'b/absolute: leads to the absolute path /usr; a symlink in the root is relative',
      'b/chained: leads through c/chained to the absolute path /usr; a symlink in the root is relative',
      `b/outside.md: leads outside the root, to ${tmp}/outside.md`,
    ],
  );
  assert.deepEqual(
    rootedLinkProblems(root, [path.join(root, 'c')], scope, label),
    [
      'c/chained: leads to the absolute path /usr; a symlink in the root is relative',
      'c/unreached: leads to the absolute path /usr; a symlink in the root is relative',
    ],
  );
  assert.deepEqual(
    rootedLinkProblems(root, [path.join(root, 'a', 'alias.md')], scope, label),
    [],
  );
});
