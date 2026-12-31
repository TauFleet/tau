import assert from 'node:assert/strict';
import {
  chmodSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {after, test} from 'node:test';
import type {Output} from '../api/model.js';
import {readContents} from './content.js';
import {deliver, putOutputs} from './deliver.js';

const tmp = mkdtempSync(path.join(os.tmpdir(), 'tau-deliver-'));
after(() => rmSync(tmp, {recursive: true, force: true}));

/**
 * Writes `files` under `dir`, made fresh in the test directory, and returns its
 * absolute path.
 */
function write(dir: string, files: Record<string, string>): string {
  const root = path.join(tmp, dir);
  mkdirSync(root, {recursive: true});
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, file)), {recursive: true});
    writeFileSync(path.join(root, file), text);
  }
  return root;
}

/**
 * Deliver `outputs`, each from a directory or file of `staged`, by its name, to
 * `targets`.
 */
function deliverFrom(
  outputs: Record<string, Output>,
  staged: string,
  targets: Record<string, string>,
) {
  const contents = readContents(
    Object.keys(outputs).map(name => ({
      file: name,
      from: path.join(staged, name),
    })),
  );
  return deliver({ok: true, text: '', outputs}, contents, targets);
}

test("what is given back replaces what is at the caller's path whole, a directory and all it holds included", async () => {
  const caller = write('home4', {
    'site/kept.md': 'kept\n',
    'site/index.md': 'old\n',
    'site/old/x.md': 'x\n',
    'outside.md': "not the run's\n",
    'report.md': 'an old report\n',
  });
  symlinkSync('../outside.md', path.join(caller, 'site', 'link.md'));
  const staged = write('staged4', {
    'site/index.md': 'new\n',
    'site/old': 'a file now\n',
    'site/link.md': 'mine\n',
    'site/new/run.sh': '#!/bin/sh\n',
    report: 'report\n',
  });
  chmodSync(path.join(staged, 'site/new/run.sh'), 0o750);
  chmodSync(path.join(staged, 'site'), 0o700);
  const site = lstatSync(path.join(caller, 'site'));
  symlinkSync('run.sh', path.join(staged, 'site/new/latest'));
  const report = await deliverFrom(
    {site: {kind: 'dir'}, report: {kind: 'file'}},
    staged,
    {site: path.join(caller, 'site'), report: path.join(caller, 'report.md')},
  );
  assert.equal(report.ok, true);
  assert.deepEqual(readdirSync(path.join(caller, 'site')).sort(), [
    'index.md',
    'link.md',
    'new',
    'old',
  ]);
  assert.equal(
    readFileSync(path.join(caller, 'site', 'index.md'), 'utf8'),
    'new\n',
  );
  assert.equal(
    readFileSync(path.join(caller, 'site', 'old'), 'utf8'),
    'a file now\n',
  );
  // The directory itself is the one it was, as one mounted there must stay,
  // with the mode of what is given back.
  const now = lstatSync(path.join(caller, 'site'));
  assert.equal(now.ino, site.ino);
  assert.equal(now.mode & 0o777, 0o700);
  // The caller's link was removed, not followed.
  assert.ok(lstatSync(path.join(caller, 'site', 'link.md')).isFile());
  assert.equal(
    readFileSync(path.join(caller, 'outside.md'), 'utf8'),
    "not the run's\n",
  );
  assert.equal(
    lstatSync(path.join(caller, 'site', 'new', 'run.sh')).mode & 0o777,
    0o750,
  );
  assert.equal(
    readlinkSync(path.join(caller, 'site', 'new', 'latest')),
    'run.sh',
  );
  assert.equal(
    readFileSync(path.join(caller, 'report.md'), 'utf8'),
    'report\n',
  );
});

test("a target's symlink is followed, an inner target is put last, and an output with no target is refused before anything is put", async () => {
  const caller = write('home5', {'real/kept.md': 'kept\n'});
  symlinkSync('real', path.join(caller, 'pages'));
  const staged = write('staged5', {
    a: 'from the inner file\n',
    'pages/a.md': 'from the outer file\n',
  });
  await putOutputs(
    {a: path.join(staged, 'a'), pages: path.join(staged, 'pages')},
    {a: path.join(caller, 'pages', 'a.md'), pages: path.join(caller, 'pages')},
  );
  assert.equal(readlinkSync(path.join(caller, 'pages')), 'real');
  assert.deepEqual(readdirSync(path.join(caller, 'real')), ['a.md']);
  assert.equal(
    readFileSync(path.join(caller, 'real', 'a.md'), 'utf8'),
    'from the inner file\n',
  );

  await assert.rejects(
    putOutputs(
      {a: path.join(staged, 'a'), pages: path.join(staged, 'pages')},
      {a: path.join(caller, 'b.md')},
    ),
    /^Error: pages: has no target$/u,
  );
  assert.deepEqual(readdirSync(caller).sort(), ['pages', 'real']);
});

test('what breaks the protocol is a run that failed, and a target given nothing back is refused; either puts nothing', async () => {
  const caller = write('home6', {'site/index.md': 'old\n'});
  const targets = {
    site: path.join(caller, 'site'),
    report: path.join(caller, 'report.md'),
  };
  const staged = write('staged6', {
    'site/index.md': 'new\n',
    'report/x': 'x\n',
  });
  symlinkSync('../../outside', path.join(staged, 'site', 'escape'));

  assert.deepEqual(await deliver({ok: 'yes'}, readContents([]), targets), {
    ok: false,
    text: '',
    failure: 'the report breaks the protocol: `ok` is true or false',
    outputs: {},
  });
  await assert.rejects(
    deliverFrom({site: {kind: 'dir'}}, staged, targets),
    /^Error: the run gave nothing back for report; it gave back site$/u,
  );
  const lying = await deliverFrom(
    {site: {kind: 'dir'}, report: {kind: 'file'}},
    staged,
    targets,
  );
  assert.equal(
    lying.failure,
    'the result breaks the protocol: site/escape: leads outside its content',
  );
  assert.deepEqual([lying.ok, lying.outputs], [false, {}]);
  assert.equal(
    readFileSync(path.join(caller, 'site', 'index.md'), 'utf8'),
    'old\n',
  );
  assert.deepEqual(readdirSync(caller), ['site']);
});

test('an output with no target is checked, and left where it is', async () => {
  const caller = write('home7', {'report.md': 'an old report\n'});
  const staged = write('staged7', {
    'site/index.md': 'new\n',
    report: 'report\n',
  });
  const targets = {report: path.join(caller, 'report.md')};
  const outputs = {site: {kind: 'dir'}, report: {kind: 'file'}} as const;

  assert.deepEqual(await deliverFrom(outputs, staged, targets), {
    ok: true,
    text: '',
    outputs,
  });
  assert.deepEqual(readdirSync(caller), ['report.md']);
  assert.equal(
    readFileSync(path.join(caller, 'report.md'), 'utf8'),
    'report\n',
  );

  symlinkSync('/etc', path.join(staged, 'site', 'escape'));
  writeFileSync(path.join(staged, 'report'), 'a newer report\n');
  const lying = await deliverFrom(outputs, staged, targets);
  assert.equal(
    lying.failure,
    'the result breaks the protocol: site/escape: leads to the absolute path /etc; a symlink in a content is relative',
  );
  assert.equal(
    readFileSync(path.join(caller, 'report.md'), 'utf8'),
    'report\n',
  );
});
