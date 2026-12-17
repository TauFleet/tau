import assert from 'node:assert/strict';
import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {after, test} from 'node:test';
import {
  checkInputs,
  checkOutputs,
  checkPlaced,
  checkTargets,
  kindAt,
  readAgent,
  type ResolvedCall,
  resolveCall,
} from './index.js';

const tmp = mkdtempSync(path.join(os.tmpdir(), 'tau-paths-'));
after(() => rmSync(tmp, {recursive: true, force: true}));

/**
 * Writes `files` under `dir` (relative to the test directory) and returns its
 * absolute path.
 */
function write(dir: string, files: Record<string, string>): string {
  const root = path.join(tmp, dir);
  mkdirSync(root, {recursive: true});
  for (const [file, contents] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, file)), {recursive: true});
    writeFileSync(path.join(root, file), contents);
  }
  return root;
}

const REPLACE = readAgent({
  name: 'replace',
  files: {
    site: {kind: 'dir', mode: 'replace', description: 'The files to edit.'},
    rules: {kind: 'file', mode: 'in', description: 'How to edit.'},
    report: {kind: 'file', mode: 'out', description: 'What changed.'},
    guides: {mode: 'in', description: 'Guides to follow.'},
  },
});

/** A call of REPLACE. */
function callAt(
  site: string,
  rules: string,
  report: string,
  guides: string | string[] = 'guide',
) {
  return {files: {site, rules, report, guides}};
}

/** Resolves a call of REPLACE for a caller in `home`. */
function resolverIn(home: string) {
  return (...argv: Parameters<typeof callAt>) =>
    resolveCall(REPLACE, callAt(...argv), home);
}

/**
 * Where a backend that does not copy has the agent see each file: at its path.
 */
function atPaths(call: ResolvedCall) {
  return call.paths as {readonly [name: string]: string};
}

test("the files' paths are checked when the run starts, and ends, listing every problem", () => {
  const home = write('home', {
    'site/index.md': 'foo',
    'style.md': 'rules',
    'guide/a.md': 'a',
    'out/.keep': '',
  });
  const resolve = resolverIn(home);

  const run = resolve('site', 'style.md', 'out/report.md');
  checkInputs(run);
  assert.throws(
    () => checkOutputs(run, atPaths(run)),
    (error: Error) =>
      error.message ===
      `the run did not leave what the call asks:\n  report: ${home}/out/report.md does not exist`,
  );
  writeFileSync(path.join(home, 'out/report.md'), 'index.md: 1');
  checkOutputs(run, atPaths(run));
  // An `out` may be there already, when it is of its kind.
  checkInputs(run);
  // Each path of a list is a file or a directory.
  checkInputs(
    resolve('site', 'style.md', 'out/report.md', ['guide/a.md', 'site']),
  );

  assert.throws(
    () =>
      checkInputs(resolve('style.md', 'site', 'nowhere/report.md', 'missing')),
    (error: Error) =>
      error.message ===
      [
        "the caller's paths do not fit the call:",
        `  site: ${home}/style.md is not a directory`,
        `  rules: ${home}/site is not a file`,
        `  report: cannot go in ${home}/nowhere, which does not exist`,
        `  guides: ${home}/missing does not exist`,
      ].join('\n'),
  );
  assert.throws(
    () =>
      checkInputs(resolve('site', 'style.md', 'out/r.md', ['guide', 'gone'])),
    /guides: \S+\/home\/gone does not exist/u,
  );
  assert.throws(
    () => checkInputs(resolve('site', 'style.md', 'site/../out')),
    /report: \S+\/out is not a file/u,
  );
  assert.throws(
    () => checkInputs(resolve('site', 'style.md', 'style.md/report.md')),
    /report: cannot go in \S+\/home\/style\.md, which is not a directory/u,
  );
  rmSync(path.join(home, 'site'), {recursive: true});
  writeFileSync(path.join(home, 'site'), '');
  assert.throws(
    () => checkOutputs(run, atPaths(run)),
    /site: \S+\/home\/site is not a directory/u,
  );
});

test('an `out` left out of a run whose result is asked for later has no path to check', () => {
  const home = write('later', {'site/index.md': 'foo', 'style.md': 'rules'});
  const run = resolveCall(
    REPLACE,
    {files: {site: 'site', rules: 'style.md', guides: 'site'}},
    home,
    {later: true},
  );
  checkInputs(run);
});

test("the caller's paths may overlap, through its symlinks too, but a file's path is never one itself", () => {
  const home = write('home3', {
    'site/index.md': 'foo',
    'style.md': 'rules',
    'guide/a.md': 'a',
  });
  symlinkSync('site', path.join(home, 'link'));
  symlinkSync('style.md', path.join(home, 'rules.md'));
  const resolve = resolverIn(home);
  checkInputs(resolve('site', 'site/index.md', 'link/report.md', 'site'));
  // Where an `out` goes, a symlink is followed, as it is in any path.
  checkInputs(resolve('site', 'style.md', 'rules.md'));
  assert.throws(
    () => checkInputs(resolve('site', 'style.md', 'link')),
    /report: \S+\/link is not a file/u,
  );
  assert.throws(
    () => checkInputs(resolve('link', 'rules.md', 'r.md', ['guide', 'link'])),
    (error: Error) =>
      error.message ===
      [
        "the caller's paths do not fit the call:",
        `  site: ${home}/link is a symlink, which a file's path cannot be`,
        `  rules: ${home}/rules.md is a symlink, which a file's path cannot be`,
        `  guides: ${home}/link is a symlink, which a file's path cannot be`,
      ].join('\n'),
  );
});

test("a symlink in a file's directory is relative, and stays in it", () => {
  const home = write('home4', {
    'site/index.md': 'foo',
    'site/docs/a.md': 'a',
    'style.md': 'rules',
    'guide/a.md': 'a',
    secret: 's',
  });
  const site = path.join(home, 'site');
  symlinkSync('docs/a.md', path.join(site, 'inner'));
  symlinkSync('../docs', path.join(site, 'docs/self'));
  symlinkSync('inner', path.join(site, 'chain'));
  const run = () => resolverIn(home)('site', 'style.md', 'r.md');
  checkInputs(run());

  symlinkSync('../secret', path.join(site, 'out'));
  symlinkSync(path.join(site, 'index.md'), path.join(site, 'docs/absolute'));
  symlinkSync('gone', path.join(site, 'dangling'));
  symlinkSync('loop', path.join(site, 'loop'));
  assert.throws(
    () => checkInputs(run()),
    (error: Error) =>
      error.message ===
      [
        "the caller's paths do not fit the call:",
        `  site: ${site}/dangling: leads to ${site}/gone, which does not exist`,
        `  site: ${site}/docs/absolute: leads to the absolute path ${site}/index.md; a symlink in ${site} is relative`,
        `  site: ${site}/loop: is a loop of symlinks`,
        `  site: ${site}/out: leads outside ${site}, to ${home}/secret`,
      ].join('\n'),
  );
});

test('a backend whose agent works on copies checks what it left where it has each place', () => {
  const stage = write('stage', {
    'work/report': 'done',
    'work/site/index.md': 'bar',
  });
  const home = write('home2', {
    'site/index.md': 'foo',
    'style.md': 'rules',
    'guide/a.md': 'a',
    'out/.keep': '',
  });
  const run = resolverIn(home)('site', 'style.md', 'out/report.md');
  checkInputs(run);
  const places = {
    site: `${stage}/work/site`,
    rules: `${stage}/work/rules`,
    report: `${stage}/work/report`,
    guides: `${stage}/work/guide`,
  };
  // What the agent leaves is all that is checked.
  checkOutputs(run, places);
  assert.throws(
    () => checkOutputs(run, {site: `${stage}/work/site`}),
    /^Error: the run did not leave what the call asks:\n {2}report: has no place$/u,
  );
  rmSync(path.join(stage, 'work/report'));
  mkdirSync(path.join(stage, 'work/report'));
  symlinkSync('index.md', path.join(stage, 'work/site/kept'));
  symlinkSync('../../work', path.join(stage, 'work/site/up'));
  assert.throws(
    () => checkOutputs(run, places),
    (error: Error) => {
      assert.deepEqual(error.message.split('\n'), [
        'the run did not leave what the call asks:',
        `  site: ${stage}/work/site/up: leads outside ${stage}/work/site, to ${stage}/work`,
        `  report: ${stage}/work/report is not a file`,
      ]);
      return true;
    },
  );
  rmSync(path.join(stage, 'work/report'), {recursive: true});
  symlinkSync('site/index.md', path.join(stage, 'work/report'));
  assert.throws(
    () => checkOutputs(run, places),
    /report: \S+\/stage\/work\/report is a symlink, which a file's path cannot be/u,
  );
});

test("a backend's places are absolute, each ending in its file's base name, an input holding what its path did, and an output in a directory that exists", () => {
  const stage = write('placed', {
    'in/style.md': 'rules',
    'in/guide/a.md': 'a',
    'site/index.md': 'foo',
    'out/.keep': '',
  });
  const files = {
    site: {mode: 'replace', kind: 'dir', base: 'site'},
    rules: {mode: 'in', kind: 'file', base: 'style.md'},
    report: {mode: 'out', kind: 'file', base: 'report.md'},
    guides: {mode: 'in', base: 'guide'},
  } as const;
  const places = {
    site: `${stage}/site`,
    rules: `${stage}/in/style.md`,
    report: `${stage}/out/report.md`,
    guides: `${stage}/in/guide`,
  };
  checkPlaced({files}, places);
  assert.throws(
    () =>
      checkPlaced(
        {files},
        {
          site: 'site',
          rules: `${stage}/in/rules.md`,
          report: `${stage}/nowhere/report.md`,
        },
      ),
    (error: Error) => {
      assert.deepEqual(error.message.split('\n'), [
        'the files are not placed as the call asks:',
        '  site: its place, site, is not absolute, or does not end in its base name, site',
        `  rules: its place, ${stage}/in/rules.md, is not absolute, or does not end in its base name, style.md`,
        `  report: cannot go in ${stage}/nowhere, which does not exist`,
        '  guides: has no place',
      ]);
      return true;
    },
  );
  assert.throws(
    () =>
      checkPlaced(
        {files},
        {
          ...places,
          site: `${stage}/in/guide/site`,
          rules: `${stage}/site/style.md`,
        },
      ),
    (error: Error) => {
      assert.deepEqual(error.message.split('\n'), [
        'the files are not placed as the call asks:',
        `  site: ${stage}/in/guide/site does not exist`,
        `  rules: ${stage}/site/style.md does not exist`,
      ]);
      return true;
    },
  );
});

test('the targets of a result asked for later each lie in a directory that exists', () => {
  const home = write('targets', {'out/.keep': '', 'file.md': ''});
  checkTargets({});
  checkTargets({report: `${home}/out/report.md`, site: `${home}/out`});
  assert.throws(
    () =>
      checkTargets({
        report: `${home}/nowhere/report.md`,
        site: `${home}/file.md/site`,
        notes: `${home}/notes.md`,
      }),
    (error: Error) => {
      assert.deepEqual(error.message.split('\n'), [
        'the targets do not fit:',
        `  report: cannot go in ${home}/nowhere, which does not exist`,
        `  site: cannot go in ${home}/file.md, which is not a directory`,
      ]);
      return true;
    },
  );
});

test('what is at a path is a file or a directory, never a symlink', () => {
  const home = write('kinds', {'a.md': 'a', 'dir/b.md': 'b'});
  symlinkSync('a.md', path.join(home, 'link'));
  assert.equal(kindAt(path.join(home, 'a.md')), 'file');
  assert.equal(kindAt(path.join(home, 'dir')), 'dir');
  assert.throws(
    () => kindAt(path.join(home, 'link')),
    (error: Error) =>
      error.message === `${home}/link is neither a file nor a directory`,
  );
  assert.throws(() => kindAt(path.join(home, 'gone')), {code: 'ENOENT'});
});
