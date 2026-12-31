import assert from 'node:assert/strict';
import {mkdirSync, mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {after, test} from 'node:test';
import type {Envelope} from '../../api/index.js';
import {placesUnder} from '../../backend/index.js';
import {loadTaf} from '../format/taf.js';
import {admitTafCall, initDecision} from './index.js';

const tmp = mkdtempSync(path.join(os.tmpdir(), 'taf-runner-'));
after(() => rmSync(tmp, {recursive: true, force: true}));

function write(dir: string, files: Record<string, string>): string {
  const root = path.join(tmp, dir);
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, file)), {recursive: true});
    writeFileSync(path.join(root, file), text);
  }
  return root;
}

const TAF = loadTaf(
  write('sum', {
    'PROMPT.md': 'Sum ${numbers} into ${total}, in ${style}.\n',
    'taf.json': JSON.stringify({
      files: {
        numbers: {kind: 'file', mode: 'in', description: 'The numbers.'},
        total: {kind: 'file', mode: 'out', description: 'Their sum.'},
      },
      args: {type: 'object', properties: {style: {type: 'string'}}},
      init: 'node ${self}/init.mjs ${numbers}',
    }),
    'skills/add/SKILL.md': 'Add.\n',
  }),
);

const ENVELOPE: Envelope = {
  files: {
    numbers: {mode: 'in', kind: 'file', base: 'numbers.txt'},
    total: {mode: 'out', base: 'total.txt'},
  },
  args: {style: 'words'},
};

let runs = 0;
/** A fresh work directory, as a runner would make for a run. */
function workspace(): string {
  return path.join(tmp, `work-${runs++}`);
}
/**
 * Places the numbers under `work`, as a runner would, and gives each file's
 * place.
 */
function placeFiles(work: string, envelope: Envelope) {
  const places = placesUnder(path.join(work, 'files'), envelope);
  for (const place of Object.values(places)) {
    mkdirSync(path.dirname(place), {recursive: true});
  }
  writeFileSync(places.numbers as string, '1 2 3\n');
  return places;
}

test('a call is admitted against its TAF; then placed, rendered, and collected, as often as the run goes on', () => {
  const work = workspace();
  const admitted = admitTafCall(TAF, ENVELOPE, 'sum');
  assert.equal(admitted.taf, TAF);
  assert.equal(admitted.agent.name, 'sum');
  assert.deepEqual(admitted.envelope, {
    files: {
      numbers: {mode: 'in', kind: 'file', base: 'numbers.txt'},
      total: {mode: 'out', kind: 'file', base: 'total.txt'},
    },
    args: {style: 'words'},
  });
  // Without a name, the TAF is described by its directory's.
  assert.equal(admitTafCall(TAF, ENVELOPE).agent.name, 'sum');

  const places = placeFiles(work, admitted.envelope);
  const numbers = path.join(work, 'files', 'numbers', 'numbers.txt');
  const total = path.join(work, 'files', 'total', 'total.txt');
  assert.deepEqual(places, {numbers, total});
  const placed = admitted.place(places);
  assert.equal(placed.taf, TAF);
  assert.deepEqual(placed.args, {style: 'words'});
  const rendered = placed.render();
  assert.equal(rendered.prompt, `Sum ${numbers} into ${total}, in words.\n`);
  assert.equal(rendered.init, `node ${TAF.dir}/init.mjs ${numbers}`);
  assert.equal(rendered.self, TAF.dir);
  assert.deepEqual(rendered.args, {style: 'words'});
  assert.deepEqual(
    rendered.skills.map(({name}) => name),
    ['add'],
  );
  assert.deepEqual(rendered.context, {
    self: TAF.dir,
    files: {numbers, total},
    args: {style: 'words'},
  });
  assert.deepEqual(placed.render('/agent/taf').context.self, '/agent/taf');
  assert.equal(
    placed.render('/agent/taf').init,
    `node /agent/taf/init.mjs ${numbers}`,
  );

  const failed = placed.collect({ok: true, text: 'Six.'});
  assert.equal(failed.report.ok, false);
  assert.match(
    failed.report.failure ?? '',
    /^the run did not leave what the call asks:\n {2}total: \S+ does not exist$/u,
  );
  assert.deepEqual([failed.report.outputs, failed.sources], [{}, {}]);

  writeFileSync(total, '6\n');
  assert.deepEqual(placed.collect({ok: true, text: 'Six.'}), {
    report: {ok: true, text: 'Six.', outputs: {total: {kind: 'file'}}},
    sources: {total},
  });
  // A run that failed gives back what the agent left that fits.
  assert.deepEqual(
    placed.collect({ok: false, text: '', failure: 'stopped'}).report,
    {ok: false, text: '', failure: 'stopped', outputs: {total: {kind: 'file'}}},
  );
});

test('a call that cannot run as declared is refused before any file is taken', () => {
  const refused = (envelope: unknown, pattern: RegExp) =>
    assert.throws(() => admitTafCall(TAF, envelope, 'sum'), pattern);
  refused(
    {...ENVELOPE, taf: true},
    /^TypeError: the call breaks the protocol: it: unknown key "taf"$/u,
  );
  refused(
    {...ENVELOPE, args: {style: 3}},
    /^TypeError: the call does not fit the agent sum:\n {2}args\.style: must be string$/u,
  );
  refused(
    {
      files: {
        ...ENVELOPE.files,
        total: {mode: 'replace', kind: 'file', base: 'total.txt'},
      },
      args: {},
    },
    /total: is a `replace` in the call, and an `out` to the agent/u,
  );
  // `self` names the TAF's own directory, which no file of its call does.
  refused(
    {
      files: {
        ...ENVELOPE.files,
        self: {mode: 'in', kind: 'file', base: 'self.txt'},
      },
      args: {},
    },
    /^TypeError: the call does not fit the TAF: self: names the TAF's own directory, which no file does$/u,
  );
});

test('files are placed as the call asks: each where its base name is kept, an input as it was, an output in a directory that exists', () => {
  const work = workspace();
  const admitted = admitTafCall(TAF, ENVELOPE);
  assert.throws(
    () =>
      admitted.place({
        numbers: path.join(work, 'numbers'),
        total: 'total.txt',
      }),
    (error: Error) => {
      assert.deepEqual(error.message.split('\n'), [
        'the files are not placed as the call asks:',
        `  numbers: its place, ${work}/numbers, is not absolute, or does not end in its base name, numbers.txt`,
        '  total: its place, total.txt, is not absolute, or does not end in its base name, total.txt',
      ]);
      return true;
    },
  );
  assert.throws(
    () =>
      admitted.place({
        numbers: path.join(work, 'a', 'numbers.txt'),
        total: path.join(work, 'b', 'total.txt'),
      }),
    /numbers: \S+ does not exist\n {2}total: cannot go in \S+\/b, which does not exist$/u,
  );
});

test("init's ending says whether the agent runs", () => {
  assert.equal(initDecision(0), 'skip');
  assert.equal(initDecision(100), 'run');
  assert.equal(initDecision(101), 'fallback');
  assert.equal(initDecision(1), 'fallback');
  assert.equal(initDecision(undefined), 'fallback');
});
