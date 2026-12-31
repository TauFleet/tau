import assert from 'node:assert/strict';
import {test} from 'node:test';
import {
  checkReport,
  checkReportTargets,
  type Envelope,
  inputKinds,
  outputKinds,
  readEnvelope,
  readReport,
  readStatus,
  readTrace,
  type Report,
} from './index.js';

const ENVELOPE: Envelope = {
  files: {
    site: {mode: 'replace', kind: 'dir', base: 'site'},
    rules: {mode: 'in', kind: 'file', base: 'style.md'},
    report: {mode: 'out', kind: 'file', base: 'report.md'},
    notes: {mode: 'out', base: 'notes'},
  },
  args: {tone: 'dry'},
};

/** Asserts that `read` refuses each of `refused` with its message. */
function refuses(
  read: (json: unknown) => unknown,
  refused: Array<[unknown, string]>,
) {
  for (const [json, message] of refused) {
    assert.throws(
      () => read(json),
      (error: Error) => {
        assert.ok(error instanceof TypeError);
        assert.equal(error.message, message);
        return true;
      },
      JSON.stringify(json),
    );
  }
}

test("an envelope's form is its files, each with its mode, base name and the kind of its content, and its args", () => {
  assert.equal(readEnvelope(ENVELOPE), ENVELOPE);
  assert.deepEqual(readEnvelope({files: {}, args: {}}), {files: {}, args: {}});
  const file = (fields: object) => ({
    files: {a: {mode: 'in', kind: 'file', base: 'a.md', ...fields}},
    args: {},
  });
  const BASE =
    '`files`.a: `base` is a base name, not empty, `.` or `..`, with no / and no NUL';
  refuses(readEnvelope, [
    [[], 'it: is an object'],
    [{files: {}, args: {}, agent: 'x'}, 'it: unknown key "agent"'],
    [{files: [], args: {}}, '`files`: is an object'],
    [{files: {}}, '`args`: is an object'],
    [{files: {}, args: []}, '`args`: is an object'],
    [
      {files: {'a-b': {}}, args: {}},
      '`files`: "a-b" is not a file\'s name, which matches ^[A-Za-z_][A-Za-z0-9_]*$',
    ],
    [{files: {a: 'a.md'}, args: {}}, '`files`.a: is an object'],
    [file({path: '/a'}), '`files`.a: unknown key "path"'],
    [file({mode: 'share'}), '`files`.a: `mode` is "in", "out" or "replace"'],
    [file({mode: undefined}), '`files`.a: `mode` is "in", "out" or "replace"'],
    [file({base: ''}), BASE],
    [file({base: '.'}), BASE],
    [file({base: '..'}), BASE],
    [file({base: 'a/b'}), BASE],
    [file({base: 'a\0b'}), BASE],
    [file({base: 1}), BASE],
    [file({kind: undefined}), '`files`.a: `kind` is "file" or "dir"'],
    [
      file({mode: 'replace', kind: undefined}),
      '`files`.a: `kind` is "file" or "dir"',
    ],
    [file({mode: 'out', kind: 'link'}), '`files`.a: `kind` is "file" or "dir"'],
    [file({ref: 'data'}), '`files`.a: `ref` is a reference, <scheme>:<rest>'],
  ]);
  // An `out`, or a file given as a reference, has no content, so it may leave
  // its kind out.
  readEnvelope(file({mode: 'out', kind: undefined}));
  readEnvelope(file({kind: undefined, ref: 'vol:data'}));
  readEnvelope(file({base: '..a'}));
});

test("a report's form is how the run ended and the kind of each output", () => {
  const done = {ok: true, text: 'Done.', outputs: {report: {kind: 'file'}}};
  assert.equal(readReport(done), done);
  const failed = {ok: false, text: '', failure: 'stopped', outputs: {}};
  assert.equal(readReport(failed), failed);
  readReport({ok: false, text: 'Hm.', outputs: {}});
  refuses(readReport, [
    ['done', 'it: is an object'],
    [{...done, result: 1}, 'it: unknown key "result"'],
    [{...done, ok: 'yes'}, '`ok` is true or false'],
    [{...done, text: undefined}, '`text` is a string'],
    [
      {...done, failure: 'no'},
      '`failure` is a string, only when the run failed',
    ],
    [
      {...failed, failure: 1},
      '`failure` is a string, only when the run failed',
    ],
    [{...done, outputs: undefined}, '`outputs`: is an object'],
    [
      {...done, outputs: {'1st': {kind: 'file'}}},
      '`outputs`: "1st" is not a file\'s name, which matches ^[A-Za-z_][A-Za-z0-9_]*$',
    ],
    [{...done, outputs: {a: 'file'}}, '`outputs`.a: is an object'],
    [{...done, outputs: {a: {}}}, '`outputs`.a: `kind` is "file" or "dir"'],
    [
      {...done, outputs: {a: {kind: 'file', base: 'a'}}},
      '`outputs`.a: unknown key "base"',
    ],
  ]);
});

test("a status's form is a run running, or ended with its latest result's number and how it ended", () => {
  assert.deepEqual(readStatus({state: 'running'}), {state: 'running'});
  const ended = {state: 'ended', result: 2, ok: false, failure: 'stopped'};
  assert.equal(readStatus(ended), ended);
  readStatus({state: 'ended', result: 1, ok: true});
  readStatus({state: 'ended', result: 1, ok: false});
  refuses(readStatus, [
    [null, 'it: is an object'],
    [{state: 'running', since: 1}, 'it: unknown key "since"'],
    [
      {state: 'running', result: 1},
      'a running run has no `result`, `ok` or `failure`',
    ],
    [
      {state: 'running', ok: true},
      'a running run has no `result`, `ok` or `failure`',
    ],
    [{state: 'done'}, '`state` is "running" or "ended"'],
    [{}, '`state` is "running" or "ended"'],
    [{...ended, result: 0}, '`result` is a whole number, from 1'],
    [{...ended, result: 1.5}, '`result` is a whole number, from 1'],
    [{...ended, result: '1'}, '`result` is a whole number, from 1'],
    [{...ended, ok: undefined}, '`ok` is true or false'],
    [
      {...ended, ok: true},
      '`failure` is a string, only when the result failed',
    ],
    [
      {...ended, failure: false},
      '`failure` is a string, only when the result failed',
    ],
  ]);
});

test("a trace's form is its format, which the backend names, and its events, anything", () => {
  const trace = {format: 'pi-session', events: [1, 'two', {three: [3]}, null]};
  assert.equal(readTrace(trace), trace);
  readTrace({format: 'x', events: []});
  refuses(readTrace, [
    [[], 'it: is an object'],
    [{...trace, run: 'r'}, 'it: unknown key "run"'],
    [{...trace, format: ''}, '`format` is a string, not empty'],
    [{...trace, format: ' '}, '`format` is a string, not empty'],
    [{...trace, format: 1}, '`format` is a string, not empty'],
    [{...trace, events: {}}, '`events` is an array'],
  ]);
});

test('a report fits its run when it gives back only what the `out` and `replace` files are, of their kinds, and, when the run succeeded, all of them', () => {
  const report = (fields: Partial<Report>): Report => ({
    ok: true,
    text: '',
    outputs: {},
    ...fields,
  });
  const outputs = {
    site: {kind: 'dir'},
    report: {kind: 'file'},
    notes: {kind: 'dir'},
  } as const;
  checkReport(report({outputs}), ENVELOPE.files);
  checkReport(
    report({outputs: {...outputs, notes: {kind: 'file'}}}),
    ENVELOPE.files,
  );
  // A run that failed may give back nothing, or some of it.
  checkReport(report({ok: false}), ENVELOPE.files);
  checkReport(
    report({ok: false, outputs: {site: {kind: 'dir'}}}),
    ENVELOPE.files,
  );
  assert.throws(
    () =>
      checkReport(
        report({
          outputs: {
            rules: {kind: 'file'},
            site: {kind: 'file'},
            extra: {kind: 'dir'},
          },
        }),
        ENVELOPE.files,
      ),
    (error: Error) => {
      assert.deepEqual(error.message.split('\n'), [
        'the report does not fit the run:',
        '  rules: is no `out` or `replace` file the run gives back',
        '  site: is a directory, given back as a file',
        '  extra: is no `out` or `replace` file the run gives back',
        '  report: the run succeeded, but gave nothing back for it',
        '  notes: the run succeeded, but gave nothing back for it',
      ]);
      return true;
    },
  );
  assert.throws(
    () =>
      checkReport(
        report({ok: false, outputs: {report: {kind: 'dir'}}}),
        ENVELOPE.files,
      ),
    /^Error: the report does not fit the run:\n {2}report: is a file, given back as a directory$/u,
  );
});

test('a file given as a reference sends no content, and is given none back', () => {
  const files = {
    ...ENVELOPE.files,
    site: {mode: 'replace', kind: 'dir', base: 'site', ref: 'vol:site'},
    rules: {mode: 'in', base: 'rules', ref: 'vol:rules'},
  } as const;
  assert.deepEqual(inputKinds({files, args: {}}), new Map());
  const outputs = {report: {kind: 'file'}, notes: {kind: 'dir'}} as const;
  checkReport({ok: true, text: '', outputs}, files);
  assert.throws(
    () =>
      checkReport(
        {ok: true, text: '', outputs: {...outputs, site: {kind: 'dir'}}},
        files,
      ),
    /site: is no `out` or `replace` file the run gives back$/u,
  );
});

test('a report of a run that succeeded gives back an output for each of the targets', () => {
  const outputs = {site: {kind: 'dir'}} as const;
  checkReportTargets({ok: true, text: '', outputs}, {site: '/home/u/site'});
  checkReportTargets({ok: true, text: '', outputs}, {});
  checkReportTargets(
    {ok: false, text: '', failure: 'stopped', outputs: {}},
    {site: '/home/u/site', report: '/home/u/report.md'},
  );
  assert.throws(
    () =>
      checkReportTargets(
        {ok: true, text: '', outputs},
        {site: '/s', report: '/r', notes: '/n'},
      ),
    /^Error: the run gave nothing back for report, notes; it gave back site$/u,
  );
  assert.throws(
    () => checkReportTargets({ok: true, text: '', outputs: {}}, {site: '/s'}),
    /^Error: the run gave nothing back for site; it gave back nothing$/u,
  );
});

test('the kinds of what an envelope sends and a report gives back are known by each file', () => {
  assert.deepEqual(
    inputKinds(ENVELOPE),
    new Map([
      ['site', 'dir'],
      ['rules', 'file'],
    ]),
  );
  assert.deepEqual(
    outputKinds({
      ok: true,
      text: '',
      outputs: {site: {kind: 'dir'}, report: {kind: 'file'}},
    }),
    new Map([
      ['site', 'dir'],
      ['report', 'file'],
    ]),
  );
});
