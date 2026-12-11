import assert from 'node:assert/strict';
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {after, test} from 'node:test';
import {
  ArchiveError,
  type WriteEntry,
  writeTar,
} from '@sleepymug/arun/wire-tar';
import {describeTau, loadTau, packTau, unpackTau} from './index.js';

const tmp = mkdtempSync(path.join(os.tmpdir(), 'tau-bundle-'));
after(() => rmSync(tmp, {recursive: true, force: true}));

function write(dir: string, files: Record<string, string>): string {
  const root = path.join(tmp, dir);
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, file)), {recursive: true});
    writeFileSync(path.join(root, file), text);
  }
  return root;
}

/** Every path under `dir`, relative, `/`-separated, in order. */
function tree(dir: string): string[] {
  return (readdirSync(dir, {recursive: true}) as string[])
    .map(file => file.split(path.sep).join('/'))
    .sort();
}

test('a TAU goes as its directory, but `.tau/` and what its `exclude` leaves out, and comes back as it was: its files, their modes, its symlinks and its skills', async () => {
  const dir = write('plan-trip', {
    'PROMPT.md': 'Plan a trip to ${place}, using ${self}/tools.\n',
    'tau.json': JSON.stringify({
      description: 'Plan a trip.',
      args: {type: 'object', properties: {place: {type: 'string'}}},
      exclude: ['tests', '**/*.draft.md'],
      init: 'sh ${self}/tools/init.sh',
    }),
    'tools/init.sh': 'exit 100\n',
    'skills/maps/SKILL.md': 'Maps.\n',
    'notes/plan.draft.md': 'Draft.\n',
    'tests/init.test.mjs': '',
    '.tau/notes.md': 'Mine.\n',
  });
  chmodSync(path.join(dir, 'tools', 'init.sh'), 0o755);
  symlinkSync('../tools', path.join(dir, 'skills', 'tools'));
  const tau = loadTau(dir);

  const to = path.join(tmp, 'unpacked', 'run-1', 'tau');
  const unpacked = await unpackTau(packTau(tau), to);
  assert.deepEqual(tree(to), [
    'PROMPT.md',
    'notes',
    'skills',
    'skills/maps',
    'skills/maps/SKILL.md',
    'skills/tools',
    // Through the symlink.
    'skills/tools/init.sh',
    'tau.json',
    'tools',
    'tools/init.sh',
  ]);
  assert.equal(statSync(path.join(to, 'tools', 'init.sh')).mode & 0o777, 0o755);
  assert.equal(readlinkSync(path.join(to, 'skills', 'tools')), '../tools');
  assert.equal(
    readFileSync(path.join(to, 'PROMPT.md'), 'utf8'),
    'Plan a trip to ${place}, using ${self}/tools.\n',
  );

  // What comes back is the TAU, loaded where it is.
  assert.equal(unpacked.dir, to);
  assert.deepEqual(describeTau(unpacked, 'plan-trip'), describeTau(tau));
  assert.deepEqual(
    unpacked.skills.map(({name}) => name),
    ['maps'],
  );
  assert.deepEqual(unpacked.exclude, tau.exclude);
  assert.equal(
    unpacked.expand({files: {}, args: {place: 'Porto'}}, {}).init,
    `sh ${to}/tools/init.sh`,
  );
});

test('an archive that breaks the spec is refused, naming why', async () => {
  const archive = (entries: WriteEntry[]) => writeTar(entries);
  await assert.rejects(
    unpackTau(
      archive([
        {name: 'tau', type: 'dir', mode: 0o755, size: 0},
        {
          name: 'tau/escape',
          type: 'symlink',
          mode: 0o777,
          size: 0,
          target: '../..',
        },
      ]),
      path.join(tmp, 'refused', 'tau'),
    ),
    (error: Error) => {
      assert.ok(error instanceof ArchiveError);
      assert.match(
        error.message,
        /^the TAU breaks the spec: tau\/escape: leads outside its content$/u,
      );
      return true;
    },
  );
});
