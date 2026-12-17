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
import {type Call, type ResolvedCall, resolveCall} from '../../api/index.js';
import {
  checkTafCall,
  describeTaf,
  loadTaf,
  shellWord,
  type Taf,
  tafName,
} from '../index.js';

const tmp = mkdtempSync(path.join(os.tmpdir(), 'tau-format-'));
after(() => rmSync(tmp, {recursive: true, force: true}));

/**
 * Writes `files` under `dir` (relative to the test directory) and returns its
 * absolute path.
 */
function write(dir: string, files: Record<string, string | object>): string {
  const root = path.join(tmp, dir);
  mkdirSync(root, {recursive: true});
  for (const [file, contents] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, file)), {recursive: true});
    writeFileSync(
      path.join(root, file),
      typeof contents === 'string' ? contents : JSON.stringify(contents),
    );
  }
  return root;
}

const PROMPT = `Make the replacements in \${site}, following \${rules} and \${opts.style}, in a \${opts.tone} tone: \${edits}.
Then write each changed file, and how many replacements it got, to \${report}.
`;

const REPLACE = {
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
};

const cwd = '/home/u';
/**
 * Where a runtime that does not copy has the agent see each file: at its path.
 */
function atPaths(call: ResolvedCall) {
  return call.paths as {readonly [name: string]: string};
}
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

/** A TAF of `taf.json` and `prompt`, written under `dir`. */
function tafOf(dir: string, json: object, prompt = 'Go.'): Taf {
  return loadTaf(write(dir, {'PROMPT.md': prompt, 'taf.json': json}));
}
function replace(): Taf {
  return tafOf('replace', REPLACE, PROMPT);
}
/** `call` of `taf`, resolved against its description, for a caller at `cwd`. */
function resolve(taf: Taf, call: Call): ResolvedCall {
  return resolveCall(describeTaf(taf), call, cwd);
}

test('a TAF is described as an agent, and a call of it expanded with where the agent sees each file', () => {
  const taf = replace();
  assert.equal(taf.description, REPLACE.description);
  assert.deepEqual(taf.files, REPLACE.files);
  assert.deepEqual(taf.args, REPLACE.args);
  assert.deepEqual(describeTaf(taf), {name: 'replace', ...REPLACE});
  const resolved = resolve(taf, CALL);

  // A runtime that does not copy has the agent see each file at its path.
  const run = taf.expand(resolved, atPaths(resolved));
  assert.equal(
    run.prompt,
    `Make the replacements in /home/u/site, following /home/u/style.md and the house style, in /guides/house/style.md, in a dry tone: [{"old":"colour","new":"color"}].
Then write each changed file, and how many replacements it got, to /home/u/out/report.md.
`,
  );
  assert.deepEqual(run.args, {
    edits: [{old: 'colour', new: 'color'}],
    opts: {tone: 'dry', style: 'the house style, in /guides/house/style.md'},
  });
  assert.equal(run.init, undefined);

  // A runtime that copies places each file where it likes.
  const placed = taf.expand(resolved, {
    site: '/work/1/site',
    rules: '/work/2/style.md',
    report: '/work/3/report.md',
    guides: '/work/4/house',
  });
  assert.match(
    placed.prompt,
    /^Make the replacements in \/work\/1\/site, following \/work\/2\/style\.md and the house style, in \/work\/4\/house\/style\.md,/u,
  );
  assert.equal(
    (placed.args.opts as {style: string}).style,
    'the house style, in /work/4/house/style.md',
  );
  assert.throws(
    () => taf.expand(resolved, {site: '/work/site'}),
    /^TypeError: rules: has no place$/u,
  );
});

test("a TAF is described by the name it is given, or by its directory's base name, or `taf` where that is no agent's name", () => {
  const taf = tafOf('plan-trip', {description: 'Plan a trip.'});
  assert.deepEqual(describeTaf(taf), {
    name: 'plan-trip',
    description: 'Plan a trip.',
    files: {},
  });
  assert.equal(describeTaf(taf, 'trips.v2').name, 'trips.v2');
  assert.equal(tafName(taf.dir), 'plan-trip');
  assert.equal(tafName(path.join(tmp, 'my trip')), 'taf');
  assert.equal(tafName(path.join(tmp, '.hidden')), 'taf');
  assert.equal(describeTaf(tafOf('my trip', {})).name, 'taf');
});

test("the args' placeholders expand as tau has them, with the places of the TAF's call", () => {
  const taf = tafOf('argsplaceholders', {
    files: {site: {kind: 'dir', mode: 'replace', description: 'The site.'}},
    args: {type: 'object', properties: {later: {type: 'string'}}},
  });
  const args = {
    start: '${site}/index.html',
    nested: [{deep: 'after ${start}, not $${site}, $$${site}, $1 or $PATH'}, 3],
    page: {name: 'about', path: '${site}/${page.name}.html'},
  };
  assert.deepEqual(
    taf.expand(
      resolve(taf, {files: {site: 's'}, args}),
      {site: '/work/s'},
      '/taf',
    ).args,
    {
      start: '/work/s/index.html',
      nested: [
        {deep: 'after /work/s/index.html, not ${site}, $${site}, $1 or $PATH'},
        3,
      ],
      page: {name: 'about', path: '/work/s/about.html'},
    },
  );
  // `self` is the prompt's and init's: the args do not name it.
  assert.throws(
    () => resolve(taf, {files: {site: 's'}, args: {x: '${self}/a'}}),
    /args\.x: \$\{self\} names neither a file nor an arg/,
  );
  const site = {mode: 'replace', kind: 'dir', base: 's'} as const;
  assert.throws(
    () =>
      taf.expand({files: {site}, args: {loop: '${loop}'}}, {site: '/work/s'}),
    /^TypeError: the args do not expand:\n {2}args\.loop: names itself$/u,
  );
});

test('a TAF without taf.json takes no files and no args', () => {
  const taf = loadTaf(
    write('plain', {
      'PROMPT.md': 'Say hi. Costs $1, and $${x} stays as it is.',
    }),
  );
  assert.deepEqual(
    [taf.description, taf.files, taf.args, taf.init, taf.exclude, taf.skills],
    [undefined, {}, undefined, undefined, [], []],
  );
  assert.deepEqual(describeTaf(taf), {name: 'plain', files: {}});
  const empty = {files: {}, args: {}};
  assert.deepEqual(taf.expand(empty, {}), {
    prompt: 'Say hi. Costs $1, and ${x} stays as it is.',
    args: {},
    init: undefined,
  });
  assert.throws(() => loadTaf(tmp), /not a TAF \(no PROMPT\.md\)/);
});

test("a TAF's init is the command taf.json gives, its placeholders the TAF's own directory and the files, each one word for sh", () => {
  const taf = tafOf('init', {
    files: {notes: {kind: 'file', mode: 'in', description: 'Notes.'}},
    init: 'node ${self}/init.mts ${notes} $${HOME}',
  });
  assert.equal(taf.init, 'node ${self}/init.mts ${notes} $${HOME}');
  const call = resolve(taf, {files: {notes: 'my notes.md'}});
  assert.equal(
    taf.expand(call, atPaths(call)).init,
    `node ${taf.dir}/init.mts '/home/u/my notes.md' \${HOME}`,
  );
  assert.equal(
    taf.expand(call, {notes: '/taf/in/n.md'}, '/taf/self').init,
    'node /taf/self/init.mts /taf/in/n.md ${HOME}',
  );
  assert.equal(
    taf.expand(call, {notes: '/n.md'}, "/my tafs/it's").init,
    "node '/my tafs/it'\\''s'/init.mts /n.md ${HOME}",
  );
  assert.equal(
    tafOf('noinit', {}).expand({files: {}, args: {}}, {}).init,
    undefined,
  );
  // It names no arg: a program reads the args from the run context.
  const refused = (init: string) => () =>
    tafOf('initnames', {
      args: {
        type: 'object',
        properties: {term: {type: 'string', description: 'A term.'}},
      },
      init,
    });
  assert.throws(
    refused('node ${self}/init.mts ${term}'),
    /taf\.json: `init`: \$\{term\} names neither \$\{self\} nor a file: init reads the args from the run context/,
  );
  assert.throws(
    refused('node ${self'),
    /taf\.json: `init`: \$\{self is not closed/,
  );
});

test("what a TAF asks of particular backends is kept as taf.json gives it, each backend's own", () => {
  const backends = {
    'dsh-taf': {image: 'python'},
    other: {anything: [1, {nested: true}]},
  };
  assert.deepEqual(tafOf('backends', {backends}).backends, backends);
  assert.deepEqual(tafOf('nobackends', {}).backends, {});
});

test('taf.json outside the spec is refused, naming the file and the reason', () => {
  const file = {kind: 'file', mode: 'in', description: 'A file.'};
  const object = {type: 'object'};
  const refused: Array<[string, unknown, RegExp]> = [
    ['syntax', '{', /taf\.json: is not JSON/],
    ['array', [], /taf\.json: must be an object/],
    ['unknown', {files: {}, shell: 'bash'}, /taf\.json: unknown key "shell"/],
    ['params', {params: {}}, /taf\.json: unknown key "params"/],
    [
      'description',
      {description: ['hi']},
      /taf\.json: `description` must be a string/,
    ],
    [
      'fileslist',
      {files: []},
      /`files` must be an object, from each file's name to what it is/,
    ],
    [
      'badname',
      {files: {'2nd': file}},
      /`files`: "2nd" is not a file's name, which matches/,
    ],
    [
      'self',
      {files: {self: file}},
      /`files`: `self` names the TAF's own directory, so a file cannot have that name/,
    ],
    [
      'value',
      {files: {a: 'in'}},
      /`files`: a must be an object, with its `mode` and `description`/,
    ],
    [
      'undescribed',
      {files: {a: {mode: 'in'}}},
      /a: needs a `description`, saying what it is/,
    ],
    [
      'blank',
      {files: {a: {...file, description: ' '}}},
      /a: needs a `description`/,
    ],
    [
      'modeless',
      {files: {a: {description: 'A.'}}},
      /a: needs a `mode`, one of in, out, replace/,
    ],
    [
      'mode',
      {files: {a: {...file, mode: 'share'}}},
      /a: `mode` "share" is not one of in, out, replace/,
    ],
    [
      'kind',
      {files: {a: {...file, kind: 'path'}}},
      /a: `kind` "path" is not one of file, dir/,
    ],
    ['key', {files: {a: {...file, at: 'a'}}}, /a: unknown key "at"/],
    [
      'argstype',
      {args: {properties: {}}},
      /`args` must be a JSON Schema of an object, whose `type` is "object"/,
    ],
    [
      'argsarray',
      {args: {type: 'array'}},
      /`args` must be a JSON Schema of an object/,
    ],
    [
      'argname',
      {args: {...object, properties: {'b-c': {}}}},
      /`args`: "b-c" is not an arg's name, which matches/,
    ],
    [
      'argself',
      {args: {...object, properties: {self: {}}}},
      /`args`: `self` names the TAF's own directory, so an arg cannot have that name/,
    ],
    [
      'argfile',
      {files: {a: file}, args: {...object, properties: {a: {}}}},
      /`args`: a is a file's name, which no arg has/,
    ],
    [
      'keyword',
      {args: {...object, properties: {a: {type: 'string', widget: 'box'}}}},
      /`args` is not a JSON Schema the spec takes: strict mode: unknown keyword: "widget"/,
    ],
    [
      'meta',
      {args: {...object, required: 'a'}},
      /`args` is not a JSON Schema the spec takes: schema is invalid: data\/required must be array/,
    ],
    [
      'ref',
      {
        args: {
          ...object,
          properties: {a: {$ref: 'https://example.com/a.json'}},
        },
      },
      /`args` is not a JSON Schema the spec takes: can't resolve reference https:\/\/example\.com\/a\.json/,
    ],
    [
      'init',
      {init: ['node', 'init.ts']},
      /`init` must be a command, a string that is not blank/,
    ],
    ['initblank', {init: ' '}, /`init` must be a command/],
  ];
  for (const [name, json, reason] of refused) {
    const files = {
      'PROMPT.md': 'hi',
      'taf.json': typeof json === 'string' ? json : JSON.stringify(json),
    };
    assert.throws(() => loadTaf(write(`refused/${name}`, files)), reason, name);
    assert.throws(
      () => loadTaf(path.join(tmp, 'refused', name)),
      /refused\/\w+\/taf\.json: /,
      name,
    );
  }
  // A schema may refer to what it defines, and say what a string is, which is
  // not checked.
  const defs = tafOf('defs', {
    args: {
      type: 'object',
      $defs: {day: {type: 'string', format: 'date'}},
      properties: {start: {$ref: '#/$defs/day'}},
    },
  });
  assert.deepEqual(resolve(defs, {args: {start: 'soon'}}).args, {
    start: 'soon',
  });
  assert.throws(
    () => resolve(defs, {args: {start: 1}}),
    /args\.start: must be string/,
  );
});

test("the prompt names files, args the schema declares, what lies in them, and the TAF's own directory", () => {
  const refused: Array<[string, RegExp]> = [
    [
      'Look at ${missing}.',
      /PROMPT\.md: line 1: \$\{missing\} names neither \$\{self\}, a file, nor an arg the schema declares in its properties/,
    ],
    ['Hi\n${1:-you}', /line 2: \$\{1:-you\} names neither/],
    ['Hi ${site', /line 1: \$\{site is not closed/],
    [
      '${site.x}',
      /\$\{site\.x\} names what lies in the file site, which is a path/,
    ],
    [
      '${self.x}',
      /\$\{self\.x\} names what lies in the TAF's own directory, which is a path/,
    ],
    ['${opts..tone}', /\$\{opts\.\.tone\} names nothing between its dots/],
    ['${opts.}', /\$\{opts\.\} names nothing between its dots/],
  ];
  for (const [index, [prompt, reason]] of refused.entries()) {
    assert.throws(
      () => tafOf(`prompts/${index}`, REPLACE, prompt),
      reason,
      prompt,
    );
  }
  const json = {
    files: {f: {mode: 'in', description: 'A file.'}},
    args: {
      type: 'object',
      properties: {
        a: {type: 'string'},
        n: {type: 'number'},
        o: {type: 'object'},
        l: {type: 'array'},
        b: {type: 'boolean'},
        z: {},
      },
    },
  };
  const taf = tafOf(
    'prompts/ok',
    json,
    '${a}${a} $${a} $$${a}|${n}|${o}|${o.x.y}|${o.missing}|${l}|${b}|${z}|${o.x.y.z}',
  );
  // An arg is expanded once: what it expands to, an escaped placeholder
  // included, is not expanded again.
  const prompt = (call: object) => {
    const resolved = resolve(taf, call);
    return taf.expand(resolved, atPaths(resolved)).prompt;
  };
  const call = {
    files: {f: 'f.md'},
    args: {
      a: '$${a}:${f}',
      n: 1.5,
      o: {x: {y: '${n} deep'}},
      l: ['a, b', 'say "hi"'],
      b: false,
      z: null,
    },
  };
  assert.equal(
    prompt(call),
    '${a}:/home/u/f.md${a}:/home/u/f.md ${a} $${a}|1.5|{"x":{"y":"1.5 deep"}}|1.5 deep||["a, b","say \\"hi\\""]|false|null|',
  );
  // What the args lack is nothing, as an arg the call leaves out.
  assert.equal(prompt({files: {f: 'f.md'}}), ' ${a} $${a}||||||||');
});

test("${self} is where the agent sees the TAF's own directory: where it is, unless the runtime puts it elsewhere", () => {
  const dir = write('self', {
    'PROMPT.md': 'Run ${self}/agents/counter on ${text}; $${self} stays.',
    'taf.json': {
      files: {text: {kind: 'file', mode: 'in', description: 'The text.'}},
    },
  });
  const taf = loadTaf(dir);
  const call = resolve(taf, {files: {text: 'a.txt'}});
  assert.equal(
    taf.expand(call, atPaths(call)).prompt,
    `Run ${dir}/agents/counter on /home/u/a.txt; \${self} stays.`,
  );
  assert.equal(
    taf.expand(call, {text: '/work/a.txt'}, '/agent').prompt,
    'Run /agent/agents/counter on /work/a.txt; ${self} stays.',
  );
});

test("a TAF's call is tau's, but no file of it is named `self`, which names the TAF's own directory", () => {
  const envelope = {
    files: {notes: {mode: 'in', kind: 'file', base: 'n.md'}},
    args: {},
  } as const;
  assert.equal(checkTafCall(envelope), envelope);
  assert.throws(
    () =>
      checkTafCall({
        files: {self: {mode: 'in', kind: 'file', base: 'n.md'}},
        args: {},
      }),
    /^TypeError: the call does not fit the TAF: self: names the TAF's own directory, which no file does$/u,
  );
});

test('a path is one word for sh: as it is, unless something in it is special', () => {
  assert.equal(shellWord('/taf/in/n.md'), '/taf/in/n.md');
  assert.equal(shellWord("/my tafs/it's"), "'/my tafs/it'\\''s'");
});

test('a symlink in what a runtime reads is relative, and stays in the TAF', () => {
  const dir = write('links', {
    'PROMPT.md': 'Hi.',
    'skills/notes/types.d.ts': '',
    'lib/clock/index.d.ts': '',
    'lib/skill/SKILL.md': '',
    'lib/deep/SKILL.md': '',
    'src/notes/index.ts': '',
  });
  const at = (target: string, file: string) => {
    mkdirSync(path.dirname(path.join(dir, file)), {recursive: true});
    symlinkSync(target, path.join(dir, file));
  };
  // Fine: relative, and inside.
  at('../lib/skill', 'skills/ok');
  at('types.d.ts', 'skills/notes/alias.d.ts');
  at('../lib/clock', 'skills/clock');
  // What no runtime reads is the author's.
  at('/usr', 'src/notes/node_modules');
  // Refused.
  at('/usr', 'skills/absolute');
  at('../../../outside.d.ts', 'skills/notes/outside.d.ts');
  at('nowhere', 'skills/dangling');
  at('loop-b', 'skills/loop-a');
  at('loop-a', 'skills/loop-b');
  at('../lib/chain', 'skills/chain');
  at('/usr', 'lib/chain');
  at('../lib/deep', 'skills/deep');
  at('/usr', 'lib/deep/absolute');
  assert.throws(
    () => loadTaf(dir),
    (error: Error) => {
      assert.deepEqual(
        error.message
          .split('\n')
          .slice(1)
          .map(line => line.trim())
          .sort(),
        [
          'lib/deep/absolute: leads to the absolute path /usr; a symlink in a TAF is relative',
          'skills/absolute: leads to the absolute path /usr; a symlink in a TAF is relative',
          'skills/chain: leads through lib/chain to the absolute path /usr; a symlink in a TAF is relative',
          'skills/dangling: leads to skills/nowhere, which does not exist',
          'skills/loop-a: is a loop of symlinks',
          'skills/loop-b: is a loop of symlinks',
          'skills/notes/outside.d.ts: leads outside the TAF, to ' +
            path.join(tmp, 'outside.d.ts'),
        ],
      );
      return true;
    },
  );
});

test('`exclude` leaves out of what goes with a TAF nothing a runtime reads, and no symlink of it leads to what it leaves out', () => {
  const dir = write('excluded', {
    'PROMPT.md': 'Hi.',
    'taf.json': {exclude: ['skills/drafts', 'notes']},
    'skills/drafts/SKILL.md': '',
    'notes/a.md': '',
  });
  symlinkSync('../notes/a.md', path.join(dir, 'skills', 'a.md'));
  assert.throws(
    () => loadTaf(dir),
    (error: Error) => {
      assert.deepEqual(
        error.message
          .split('\n')
          .slice(1)
          .map(line => line.trim()),
        [
          'skills/drafts: a runtime reads it, so `exclude` cannot leave it out',
          'skills/a.md: leads to notes/a.md, which is left out',
        ],
      );
      return true;
    },
  );
});
