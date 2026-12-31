import assert from 'node:assert/strict';
import {mkdirSync, mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {after, test} from 'node:test';
import {type Envelope, readAgent} from '../api/index.js';
import {admitCall, placesUnder} from './index.js';

const tmp = mkdtempSync(path.join(os.tmpdir(), 'tau-backend-'));
after(() => rmSync(tmp, {recursive: true, force: true}));

const AGENT = readAgent({
  name: 'sum',
  description: 'Sum numbers.',
  files: {
    numbers: {kind: 'file', mode: 'in', description: 'The numbers.'},
    total: {kind: 'file', mode: 'out', description: 'Their sum.'},
  },
  args: {
    type: 'object',
    properties: {style: {type: 'string'}, task: {type: 'string'}},
  },
});

const ENVELOPE: Envelope = {
  files: {
    numbers: {mode: 'in', kind: 'file', base: 'numbers.txt'},
    total: {mode: 'out', base: 'total.txt'},
  },
  args: {style: 'words', task: 'Sum ${numbers} into ${total}; $${style}.'},
};

let runs = 0;
/** A fresh work directory, as a backend would have for a run. */
function workspace(): string {
  return path.join(tmp, `work-${runs++}`);
}

/**
 * Places the files of `envelope` under `work`, as a backend would, each input
 * holding `inputs[name]`, and gives each file's place.
 */
function placeFiles(
  work: string,
  envelope: Envelope,
  inputs: {[name: string]: string} = {numbers: '1 2 3\n'},
) {
  const places = placesUnder(path.join(work, 'files'), envelope);
  for (const place of Object.values(places)) {
    mkdirSync(path.dirname(place), {recursive: true});
  }
  for (const [name, text] of Object.entries(inputs)) {
    writeFileSync(places[name] as string, text);
  }
  return places;
}

test('a call is admitted against its agent; then placed, its args expanded with the places, and collected, as often as the run goes on', () => {
  const work = workspace();
  const admitted = admitCall(ENVELOPE, AGENT);
  assert.equal(admitted.agent, AGENT);
  assert.deepEqual(admitted.envelope, {
    files: {
      numbers: {mode: 'in', kind: 'file', base: 'numbers.txt'},
      total: {mode: 'out', kind: 'file', base: 'total.txt'},
    },
    args: ENVELOPE.args,
  });

  const places = placeFiles(work, admitted.envelope);
  const numbers = path.join(work, 'files', 'numbers', 'numbers.txt');
  const total = path.join(work, 'files', 'total', 'total.txt');
  assert.deepEqual(places, {numbers, total});
  const placed = admitted.place(places);
  assert.equal(placed.agent, AGENT);
  assert.equal(placed.envelope, admitted.envelope);
  assert.deepEqual(placed.places, {numbers, total});
  assert.deepEqual(placed.args, {
    style: 'words',
    task: `Sum ${numbers} into ${total}; \${style}.`,
  });

  const failed = placed.collect({ok: true, text: 'Six.'});
  assert.equal(failed.report.ok, false);
  assert.equal(failed.report.text, 'Six.');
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
  assert.deepEqual(placed.collect({ok: false, text: '', failure: 'stopped'}), {
    report: {
      ok: false,
      text: '',
      failure: 'stopped',
      outputs: {total: {kind: 'file'}},
    },
    sources: {total},
  });
});

test('extra files are placed and named in the args as declared ones are, and an output of no kind is given back as what the agent left', () => {
  const work = workspace();
  const envelope: Envelope = {
    files: {
      notes: {mode: 'out', base: 'notes'},
      draft: {mode: 'replace', kind: 'file', base: 'draft.md'},
      total: {mode: 'out', base: 'total.txt'},
      numbers: {mode: 'in', kind: 'file', base: 'numbers.txt'},
    },
    args: {task: 'Keep notes in ${notes}, after ${draft}.'},
  };
  const admitted = admitCall(envelope, AGENT);
  assert.deepEqual(Object.keys(admitted.envelope.files), [
    'numbers',
    'total',
    'notes',
    'draft',
  ]);
  const places = placeFiles(work, admitted.envelope, {
    numbers: '1 2 3\n',
    draft: 'Six?\n',
  });
  const placed = admitted.place(places);
  assert.deepEqual(placed.args, {
    task: `Keep notes in ${places.notes}, after ${places.draft}.`,
  });
  writeFileSync(places.total as string, '6\n');
  writeFileSync(places.draft as string, 'Six.\n');
  mkdirSync(places.notes as string);
  assert.deepEqual(placed.collect({ok: true, text: ''}), {
    report: {
      ok: true,
      text: '',
      outputs: {
        total: {kind: 'file'},
        notes: {kind: 'dir'},
        draft: {kind: 'file'},
      },
    },
    sources: {
      total: places.total,
      notes: places.notes,
      draft: places.draft,
    },
  });
});

test('a file given as a reference has a place the args name, where the backend alone knows what is, and is not collected', () => {
  const work = workspace();
  const envelope: Envelope = {
    files: {
      numbers: {mode: 'in', kind: 'file', base: 'numbers', ref: 'vol:numbers'},
      total: {mode: 'out', kind: 'file', base: 'total.txt'},
      kept: {mode: 'replace', kind: 'dir', base: 'kept', ref: 'vol:kept'},
    },
    args: {task: 'Sum ${numbers} into ${kept}.'},
  };
  const admitted = admitCall(envelope, AGENT);
  assert.deepEqual(admitted.envelope, envelope);
  const places = placeFiles(work, admitted.envelope, {});
  const placed = admitted.place(places);
  assert.deepEqual(placed.args, {
    task: `Sum ${places.numbers} into ${places.kept}.`,
  });
  writeFileSync(places.total as string, '6\n');
  const total = {total: {kind: 'file'}};
  assert.deepEqual(placed.collect({ok: true, text: ''}), {
    report: {ok: true, text: '', outputs: total},
    sources: {total: places.total},
  });
  // As much of a run that failed.
  const failed = placed.collect({ok: false, text: '', failure: 'stopped'});
  assert.deepEqual(failed.report.outputs, total);
});

test('a call that cannot run as declared is refused before any file is taken', () => {
  const refused = (envelope: unknown, pattern: RegExp) =>
    assert.throws(() => admitCall(envelope, AGENT), pattern);
  refused(
    {...ENVELOPE, agent: 'sum'},
    /^TypeError: the call breaks the protocol: it: unknown key "agent"$/u,
  );
  refused(
    {...ENVELOPE, files: {...ENVELOPE.files, numbers: {mode: 'in', base: 'n'}}},
    /^TypeError: the call breaks the protocol: `files`\.numbers: `kind` is "file" or "dir"$/u,
  );
  refused(
    {...ENVELOPE, args: {style: 3}},
    /^TypeError: the call does not fit the agent sum:\n {2}args\.style: must be string$/u,
  );
  refused(
    {...ENVELOPE, args: {task: '${sum}'}},
    /^TypeError: the call does not fit the agent sum:\n {2}args\.task: \$\{sum\} names neither a file nor an arg; write \$\$\{ for a literal \$\{$/u,
  );
  refused(
    {
      files: {
        ...ENVELOPE.files,
        total: {mode: 'replace', kind: 'file', base: 'total.txt'},
      },
      args: {},
    },
    /^TypeError: the call does not fit the agent sum:\n {2}total: is a `replace` in the call, and an `out` to the agent$/u,
  );
  refused(
    {files: {total: ENVELOPE.files.total}, args: {}},
    /^TypeError: the call does not fit the agent sum:\n {2}no file numbers, which the agent declares$/u,
  );
});

test('files are placed as the call asks: each where its base name is kept, an input as it was, an output in a directory that exists', () => {
  const work = workspace();
  const admitted = admitCall(ENVELOPE, AGENT);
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

test("each file's place is under its own directory, named as the file, keeping its base name", () => {
  const envelope: Envelope = {
    files: {
      site: {mode: 'replace', kind: 'dir', base: 'site'},
      rules: {mode: 'in', kind: 'file', base: 'style.md'},
      report: {mode: 'out', base: 'report.md'},
    },
    args: {},
  };
  assert.deepEqual(placesUnder('/work/run/', envelope), {
    site: '/work/run/site/site',
    rules: '/work/run/rules/style.md',
    report: '/work/run/report/report.md',
  });
  assert.deepEqual(
    placesUnder('run', envelope).rules,
    path.join(process.cwd(), 'run', 'rules', 'style.md'),
  );
});
