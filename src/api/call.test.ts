import assert from 'node:assert/strict';
import {test} from 'node:test';
import {
  type Call,
  checkEnvelope,
  readAgent,
  readCall,
  resolveCall,
  scopeOfCall,
} from './index.js';

const REPLACE = readAgent({
  name: 'replace',
  description:
    'Replace text in every file of a directory, and report what changed.',
  files: {
    site: {kind: 'dir', mode: 'replace', description: 'The files to edit.'},
    rules: {kind: 'file', mode: 'in', description: 'How to edit.'},
    report: {kind: 'file', mode: 'out', description: 'What changed.'},
    guides: {mode: 'in', description: 'Guides to follow.'},
  },
  args: {
    type: 'object',
    properties: {
      edits: {
        type: 'array',
        description: 'The replacements, made in order.',
        items: {
          type: 'object',
          properties: {
            old: {type: 'string', description: 'The text to replace.'},
            new: {type: 'string'},
          },
          required: ['old', 'new'],
          additionalProperties: false,
        },
      },
      opts: {
        type: 'object',
        description: 'How to go about it.',
        properties: {tone: {type: 'string'}, style: {type: 'string'}},
        required: ['tone'],
      },
    },
    required: ['edits', 'opts'],
  },
});

const cwd = '/home/u';
const CALL = {
  files: {
    site: 'site',
    rules: 'style.md',
    report: 'out/report.md',
    guides: '/guides/house',
  },
  args: {
    edits: [{old: 'colour', new: 'color'}],
    opts: {tone: 'dry', style: 'the house style, in ${guides}/style.md'},
  },
};

test("a call is resolved against the caller's directory, each file with its mode, kind and base name, in the agent's order", () => {
  assert.deepEqual(resolveCall(REPLACE, CALL, cwd), {
    files: {
      site: {mode: 'replace', kind: 'dir', base: 'site'},
      rules: {mode: 'in', kind: 'file', base: 'style.md'},
      report: {mode: 'out', kind: 'file', base: 'report.md'},
      guides: {mode: 'in', base: 'house'},
    },
    paths: {
      site: '/home/u/site',
      rules: '/home/u/style.md',
      report: '/home/u/out/report.md',
      guides: '/guides/house',
    },
    args: CALL.args,
  });
  const reordered = resolveCall(
    REPLACE,
    {...CALL, files: {guides: 'g', report: 'r', rules: 's', site: 't'}},
    cwd,
  );
  assert.deepEqual(Object.keys(reordered.files), [
    'site',
    'rules',
    'report',
    'guides',
  ]);
  assert.deepEqual(Object.keys(reordered.paths), [
    'site',
    'rules',
    'report',
    'guides',
  ]);
  assert.deepEqual(
    resolveCall(REPLACE, {...CALL, files: {...CALL.files, site: '../x/'}}, cwd)
      .paths.site,
    '/home/x',
  );
});

test("a call's form is read before any agent, listing every problem", () => {
  assert.throws(
    () =>
      readCall({
        files: {
          site: 'site',
          rules: '',
          notes: {mode: 'share', path: 'x'},
          report: 7,
          pages: ['a', ''],
          draft: {mode: 'in'},
          kept: {mode: 'in', path: 'k', kind: 'link'},
          more: {mode: 'in', path: 'm', at: 'x'},
          blank: {mode: 'out', path: ''},
          nothing: {},
          both: {path: 'b', ref: 'vol:b'},
          bare: {ref: 'vol:'},
          meant: 'vol:data',
        },
        args: {},
        more: 1,
      }),
    (error: Error) => {
      assert.deepEqual(error.message.split('\n'), [
        'the call is malformed:',
        '  the call has no "more", only "files" and "args"',
        '  rules: a path cannot be empty',
        '  notes: {"mode":"share","path":"x"} is neither a path, a list of paths, nor a file, {mode, path, kind} or {mode, ref, kind}, whose path only an `out` may leave out',
        '  report: 7 is not a path',
        '  pages: a path cannot be empty',
        '  draft: {"mode":"in"} is neither a path, a list of paths, nor a file, {mode, path, kind} or {mode, ref, kind}, whose path only an `out` may leave out',
        '  kept: {"mode":"in","path":"k","kind":"link"} is neither a path, a list of paths, nor a file, {mode, path, kind} or {mode, ref, kind}, whose path only an `out` may leave out',
        '  more: {"mode":"in","path":"m","at":"x"} is neither a path, a list of paths, nor a file, {mode, path, kind} or {mode, ref, kind}, whose path only an `out` may leave out',
        '  blank: a path cannot be empty',
        '  nothing: {} is neither a path, a list of paths, nor a file, {mode, path, kind} or {mode, ref, kind}, whose path only an `out` may leave out',
        '  both: is given both a path and a reference, of which it has one',
        '  bare: "vol:" is not a reference, <scheme>:<rest>',
        '  meant: "vol:data" is a reference, given as {"ref": "vol:data"}; a path that begins so is given as "./vol:data"',
      ]);
      return true;
    },
  );
  assert.throws(
    () => readCall([]),
    /the call must be an object, \{"files": \{\.\.\.\}, "args": \{\.\.\.\}\}/u,
  );
  assert.throws(
    () => readCall({files: [], args: 'x'}),
    (error: Error) => {
      assert.match(
        error.message,
        /`files` must be an object, from each file's name to its path/u,
      );
      assert.match(error.message, /`args` must be an object/u);
      return true;
    },
  );
  assert.deepEqual(readCall({}), {files: {}, args: {}});
  const call = {
    files: {
      site: 's',
      pages: ['a', '/b'],
      best: {mode: 'out', kind: 'file', path: 'best.md'},
      later: {mode: 'out'},
    },
    args: {n: 1},
  };
  assert.deepEqual(readCall(call), call);
});

test('a call must fit the agent, listing every problem', () => {
  assert.throws(
    () =>
      resolveCall(
        REPLACE,
        {
          files: {site: 'site', extra: 'x'},
          args: {site: 'x', opts: {tone: 1}},
        },
        cwd,
      ),
    (error: Error) => {
      assert.deepEqual(error.message.split('\n'), [
        'the call does not fit the agent replace:',
        "  args.site: is a file's name, which no arg has",
        '  no path for rules, report, guides',
        '  extra: is no file the agent declares, so the call gives its mode, as {"mode":"in","path":"x"}',
        "  args: must have required property 'edits'",
        '  args.opts.tone: must be string',
      ]);
      return true;
    },
  );
  const files = {...CALL.files, site: ['a', 'b']};
  const args = {
    edits: [{old: 'a'}, {old: 'a', new: 'b', why: 'c'}, 'x'],
    opts: {tone: 'dry'},
  };
  assert.throws(
    () => resolveCall(REPLACE, {files, args}, cwd),
    (error: Error) => {
      assert.deepEqual(error.message.split('\n'), [
        'the call does not fit the agent replace:',
        '  site: is given a list of paths, which only an `in` that may be a directory takes',
        "  args.edits.0: must have required property 'new'",
        '  args.edits.1: must NOT have additional properties: why',
        '  args.edits.2: must be object',
      ]);
      return true;
    },
  );
  assert.throws(
    () => resolveCall(REPLACE, {files: {...CALL.files, rules: ''}}, cwd),
    /^TypeError: the call is malformed:\n {2}rules: a path cannot be empty$/u,
  );
});

test('an `in` given a list of paths is a directory holding each under its base name', () => {
  const agent = readAgent({
    name: 'list',
    files: {
      pages: {mode: 'in', description: 'The pages.'},
      book: {kind: 'dir', mode: 'in', description: 'The book.'},
      cover: {kind: 'file', mode: 'in', description: 'The cover.'},
    },
  });
  const call = {
    files: {pages: ['a.md', '/b/b.md'], book: [], cover: 'cover.png'},
  };
  const resolved = resolveCall(agent, call, cwd);
  assert.deepEqual(resolved.files, {
    pages: {mode: 'in', kind: 'dir', base: 'pages'},
    book: {mode: 'in', kind: 'dir', base: 'book'},
    cover: {mode: 'in', kind: 'file', base: 'cover.png'},
  });
  assert.deepEqual(resolved.paths, {
    pages: ['/home/u/a.md', '/b/b.md'],
    book: [],
    cover: '/home/u/cover.png',
  });
  assert.throws(
    () =>
      resolveCall(
        agent,
        {
          files: {
            ...call.files,
            pages: ['a/x.md', 'b/x.md', 'x.md', 'c'],
            cover: ['c.png'],
          },
        },
        cwd,
      ),
    (error: Error) => {
      assert.deepEqual(error.message.split('\n'), [
        'the call does not fit the agent list:',
        '  pages: is given several paths named x.md, which one directory cannot hold',
        '  cover: is given a list of paths, which only an `in` that may be a directory takes',
      ]);
      return true;
    },
  );
  assert.throws(
    () => resolveCall(agent, {files: {...call.files, pages: ['a', '']}}, cwd),
    /pages: a path cannot be empty/u,
  );
});

test('a call may give extra files, each with its mode, and a declared file with its mode too', () => {
  const agent = readAgent({
    name: 'extras',
    files: {site: {kind: 'dir', mode: 'replace', description: 'The site.'}},
    args: {type: 'object', properties: {call: {type: 'object'}}},
  });
  const call: Call = {
    files: {
      notes: {mode: 'in', path: 'notes.md'},
      site: {mode: 'replace', path: 's', kind: 'dir'},
      drafts: {mode: 'in', path: ['a.md', 'b.md']},
      best: {mode: 'out', kind: 'file', path: 'out/best.md'},
      sketch: {mode: 'replace', path: 'sketch'},
    },
    args: {call: {files: {notes: '${notes}', best: '${best}'}}},
  };
  const resolved = resolveCall(agent, call, cwd);
  // Declared files first, in the agent's order, then extra files, in the
  // call's.
  assert.deepEqual(resolved.files, {
    site: {mode: 'replace', kind: 'dir', base: 's'},
    notes: {mode: 'in', base: 'notes.md'},
    drafts: {mode: 'in', kind: 'dir', base: 'drafts'},
    best: {mode: 'out', kind: 'file', base: 'best.md'},
    sketch: {mode: 'replace', base: 'sketch'},
  });
  assert.deepEqual(Object.keys(resolved.files), [
    'site',
    'notes',
    'drafts',
    'best',
    'sketch',
  ]);
  assert.deepEqual(resolved.paths, {
    site: '/home/u/s',
    notes: '/home/u/notes.md',
    drafts: ['/home/u/a.md', '/home/u/b.md'],
    best: '/home/u/out/best.md',
    sketch: '/home/u/sketch',
  });

  const files: Call['files'] = {
    site: {mode: 'in', path: 's'},
    x: 'x.md',
    z: {mode: 'out', path: ['a', 'b']},
    call: {mode: 'in', path: 'c'},
    'no-name': {mode: 'in', path: 'n'},
    taken: {mode: 'in', path: 't'},
  };
  assert.throws(
    () => resolveCall(agent, {files, args: {taken: 1}}, cwd),
    (error: Error) => {
      assert.deepEqual(error.message.split('\n'), [
        'the call does not fit the agent extras:',
        "  call: is an arg's name, which no file has",
        "  no-name: is not a file's name, which matches ^[A-Za-z_][A-Za-z0-9_]*$",
        "  taken: is an arg's name, which no file has",
        '  site: is an `in` in the call, and a `replace` to the agent',
        '  x: is no file the agent declares, so the call gives its mode, as {"mode":"in","path":"x.md"}',
        '  z: is given a list of paths, which only an `in` that may be a directory takes',
      ]);
      return true;
    },
  );
  assert.throws(
    () =>
      resolveCall(
        agent,
        {files: {site: {mode: 'replace', kind: 'file', path: 's'}}},
        cwd,
      ),
    /^TypeError: the call does not fit the agent extras:\n {2}site: holds a file, where a directory goes$/u,
  );
});

test('a file given as a reference has no path, keeps its name as its base name, and is checked as any other', () => {
  const agent = readAgent({
    name: 'fix',
    files: {
      repo: {kind: 'dir', mode: 'replace', description: 'What to fix.'},
      rules: {mode: 'in', description: 'How.'},
      log: {kind: 'file', mode: 'out', description: 'What changed.'},
    },
  });
  const files: Call['files'] = {
    repo: {ref: 'vol:data'},
    rules: {path: 'style.md'},
    log: {mode: 'out', ref: 's3://logs/fix'},
    cache: {mode: 'in', kind: 'dir', ref: 'vol:cache'},
  };
  const resolved = resolveCall(agent, {files}, cwd);
  assert.deepEqual(resolved, {
    files: {
      repo: {mode: 'replace', kind: 'dir', base: 'repo', ref: 'vol:data'},
      rules: {mode: 'in', base: 'style.md'},
      log: {mode: 'out', kind: 'file', base: 'log', ref: 's3://logs/fix'},
      cache: {mode: 'in', kind: 'dir', base: 'cache', ref: 'vol:cache'},
    },
    paths: {rules: '/home/u/style.md'},
    args: {},
  });
  const envelope = {files: resolved.files, args: {}};
  assert.deepEqual(checkEnvelope(agent, envelope), envelope);
  assert.throws(
    () =>
      resolveCall(
        agent,
        {
          files: {
            ...files,
            repo: {mode: 'in', ref: 'vol:data'},
            log: {kind: 'dir', ref: 'vol:logs'},
            cache: {ref: 'vol:cache'},
          },
        },
        cwd,
      ),
    (error: Error) => {
      assert.deepEqual(error.message.split('\n'), [
        'the call does not fit the agent fix:',
        '  repo: is an `in` in the call, and a `replace` to the agent',
        '  log: holds a directory, where a file goes',
        '  cache: is no file the agent declares, so the call gives its mode, as {"mode":"in","ref":"vol:cache"}',
      ]);
      return true;
    },
  );
});

test('an agent that declares no files and no args takes a call of nothing but extra files', () => {
  const agent = readAgent({name: 'hello'});
  const empty = {files: {}, paths: {}, args: {}};
  assert.deepEqual(resolveCall(agent, {}, cwd), empty);
  assert.deepEqual(resolveCall(agent, {files: {}, args: {}}, cwd), empty);
  assert.deepEqual(
    resolveCall(agent, {files: {x: {mode: 'in', path: 'x'}}}, cwd),
    {
      files: {x: {mode: 'in', base: 'x'}},
      paths: {x: '/home/u/x'},
      args: {},
    },
  );
  assert.throws(
    () => resolveCall(agent, {args: {x: '1', y: 2}}, cwd),
    /^TypeError: the call does not fit the agent hello:\n {2}the agent takes no args, but is given x, y$/u,
  );
  assert.throws(
    () => resolveCall(agent, {files: {x: '1'}}, cwd),
    /x: is no file the agent declares, so the call gives its mode/u,
  );
});

test('a run whose result is asked for later may leave out the paths of its `out` files, each keeping its name as its base name', () => {
  const agent = readAgent({
    name: 'later',
    files: {
      site: {kind: 'dir', mode: 'replace', description: 'The site.'},
      report: {kind: 'file', mode: 'out', description: 'The report.'},
      notes: {mode: 'out', description: 'Notes.'},
    },
  });
  const later = {later: true};
  assert.deepEqual(resolveCall(agent, {files: {site: 's'}}, cwd, later), {
    files: {
      site: {mode: 'replace', kind: 'dir', base: 's'},
      report: {mode: 'out', kind: 'file', base: 'report'},
      notes: {mode: 'out', base: 'notes'},
    },
    paths: {site: '/home/u/s'},
    args: {},
  });
  const call: Call = {
    files: {
      best: {mode: 'out', kind: 'dir'},
      notes: {mode: 'out'},
      report: 'r/report.md',
      site: 's',
    },
  };
  const resolved = resolveCall(agent, call, cwd, later);
  assert.deepEqual(resolved.files, {
    site: {mode: 'replace', kind: 'dir', base: 's'},
    report: {mode: 'out', kind: 'file', base: 'report.md'},
    notes: {mode: 'out', base: 'notes'},
    best: {mode: 'out', kind: 'dir', base: 'best'},
  });
  assert.deepEqual(resolved.paths, {
    site: '/home/u/s',
    report: '/home/u/r/report.md',
  });

  assert.throws(
    () => resolveCall(agent, {}, cwd, later),
    /^TypeError: the call does not fit the agent later:\n {2}no path for site$/u,
  );
  assert.throws(
    () => resolveCall(agent, {files: {site: 's'}}, cwd),
    /^TypeError: the call does not fit the agent later:\n {2}no path for report, notes$/u,
  );
  assert.throws(
    () => resolveCall(agent, call, cwd),
    (error: Error) => {
      assert.deepEqual(error.message.split('\n'), [
        'the call does not fit the agent later:',
        '  notes: has no path, which only a run whose result is asked for later leaves out',
        '  best: has no path, which only a run whose result is asked for later leaves out',
      ]);
      return true;
    },
  );
});

test('an envelope is checked against the agent, as one from a client not trusted, listing every problem', () => {
  const files = {
    notes: {mode: 'in', base: 'notes.md', kind: 'file'},
    report: {mode: 'out', base: 'report.md'},
    guides: {mode: 'in', base: 'house', kind: 'dir'},
    site: {mode: 'replace', base: 'site', kind: 'dir'},
    rules: {mode: 'in', base: 'style.md', kind: 'file'},
  } as const;
  const checked = checkEnvelope(REPLACE, {files, args: CALL.args});
  // Declared files first, in the agent's order, each with the kind it
  // declares, then extra files.
  assert.deepEqual(checked, {
    files: {
      site: {mode: 'replace', kind: 'dir', base: 'site'},
      rules: {mode: 'in', kind: 'file', base: 'style.md'},
      report: {mode: 'out', kind: 'file', base: 'report.md'},
      guides: {mode: 'in', kind: 'dir', base: 'house'},
      notes: {mode: 'in', kind: 'file', base: 'notes.md'},
    },
    args: CALL.args,
  });
  assert.deepEqual(Object.keys(checked.files), [
    'site',
    'rules',
    'report',
    'guides',
    'notes',
  ]);
  const wrong = {
    site: {mode: 'in', base: 'site', kind: 'dir'},
    rules: {mode: 'in', base: 'style.md', kind: 'dir'},
    report: {mode: 'out', base: 'r', kind: 'dir'},
    edits: {mode: 'in', base: 'e', kind: 'file'},
    'a-b': {mode: 'in', base: 'ab', kind: 'file'},
  } as const;
  assert.throws(
    () =>
      checkEnvelope(REPLACE, {
        files: wrong,
        args: {edits: 1, opts: {tone: 'dry', style: '${nothing}'}},
      }),
    (error: Error) => {
      assert.deepEqual(error.message.split('\n'), [
        'the call does not fit the agent replace:',
        "  edits: is an arg's name, which no file has",
        "  a-b: is not a file's name, which matches ^[A-Za-z_][A-Za-z0-9_]*$",
        '  no file guides, which the agent declares',
        '  site: is an `in` in the call, and a `replace` to the agent',
        '  rules: holds a directory, where a file goes',
        '  report: holds a directory, where a file goes',
        '  args.edits: must be array',
        '  args.opts.style: ${nothing} names neither a file nor an arg; write $${ for a literal ${',
      ]);
      return true;
    },
  );
});

test("a call's placeholders name, one name naming one thing, the declared files, the declared args and those given, and the extra files", () => {
  const resolved = resolveCall(
    REPLACE,
    {
      files: {...CALL.files, notes: {mode: 'in', path: 'n'}},
      args: {...CALL.args, more: 1},
    },
    cwd,
  );
  assert.deepEqual(
    scopeOfCall(REPLACE, resolved),
    new Map([
      ['site', 'file'],
      ['rules', 'file'],
      ['report', 'file'],
      ['guides', 'file'],
      ['edits', 'arg'],
      ['opts', 'arg'],
      ['more', 'arg'],
      ['notes', 'file'],
    ]),
  );
});

test('a path with no base name, as the root has none, is refused', () => {
  const copy = readAgent({
    name: 'copy',
    files: {
      from: {mode: 'in', description: 'What to copy.'},
      to: {mode: 'out', description: 'Where the copy goes.'},
    },
  });
  assert.throws(
    () => resolveCall(copy, {files: {from: '/', to: 'out'}}, '/tmp'),
    /^TypeError: the call does not fit the agent copy:\n {2}from: \/ has no base name, which its place keeps$/u,
  );
  assert.throws(
    () => resolveCall(copy, {files: {from: ['..', 'a'], to: 'out'}}, '/x'),
    /^TypeError: the call does not fit the agent copy:\n {2}from: is given \/, which has no base name, which its place keeps$/u,
  );
});
