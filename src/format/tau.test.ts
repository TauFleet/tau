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
import {type Call, type ResolvedCall, resolveCall} from '@sleepymug/arun';
import {
  checkTauCall,
  describeTau,
  loadTau,
  shellWord,
  type Tau,
  tauName,
} from './index.js';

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

/** A TAU of `tau.json` and `prompt`, written under `dir`. */
function tauOf(dir: string, json: object, prompt = 'Go.'): Tau {
  return loadTau(write(dir, {'PROMPT.md': prompt, 'tau.json': json}));
}
function replace(): Tau {
  return tauOf('replace', REPLACE, PROMPT);
}
/** `call` of `tau`, resolved against its description, for a caller at `cwd`. */
function resolve(tau: Tau, call: Call): ResolvedCall {
  return resolveCall(describeTau(tau), call, cwd);
}

test('a TAU is described as an agent, and a call of it expanded with where the agent sees each file', () => {
  const tau = replace();
  assert.equal(tau.description, REPLACE.description);
  assert.deepEqual(tau.files, REPLACE.files);
  assert.deepEqual(tau.args, REPLACE.args);
  assert.deepEqual(describeTau(tau), {name: 'replace', ...REPLACE});
  const resolved = resolve(tau, CALL);

  // A runtime that does not copy has the agent see each file at its path.
  const run = tau.expand(resolved, atPaths(resolved));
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
  const placed = tau.expand(resolved, {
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
    () => tau.expand(resolved, {site: '/work/site'}),
    /^TypeError: rules: has no place$/u,
  );
});

test("a TAU is described by the name it is given, or by its directory's base name, or `tau` where that is no agent's name", () => {
  const tau = tauOf('plan-trip', {description: 'Plan a trip.'});
  assert.deepEqual(describeTau(tau), {
    name: 'plan-trip',
    description: 'Plan a trip.',
    files: {},
  });
  assert.equal(describeTau(tau, 'trips.v2').name, 'trips.v2');
  assert.equal(tauName(tau.dir), 'plan-trip');
  assert.equal(tauName(path.join(tmp, 'my trip')), 'tau');
  assert.equal(tauName(path.join(tmp, '.hidden')), 'tau');
  assert.equal(describeTau(tauOf('my trip', {})).name, 'tau');
});

test("the args' placeholders expand as arun has them, with the places of the TAU's call", () => {
  const tau = tauOf('argsplaceholders', {
    files: {site: {kind: 'dir', mode: 'replace', description: 'The site.'}},
    args: {type: 'object', properties: {later: {type: 'string'}}},
  });
  const args = {
    start: '${site}/index.html',
    nested: [{deep: 'after ${start}, not $${site}, $$${site}, $1 or $PATH'}, 3],
    page: {name: 'about', path: '${site}/${page.name}.html'},
  };
  assert.deepEqual(
    tau.expand(
      resolve(tau, {files: {site: 's'}, args}),
      {site: '/work/s'},
      '/tau',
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
    () => resolve(tau, {files: {site: 's'}, args: {x: '${self}/a'}}),
    /args\.x: \$\{self\} names neither a file nor an arg/,
  );
  const site = {mode: 'replace', kind: 'dir', base: 's'} as const;
  assert.throws(
    () =>
      tau.expand({files: {site}, args: {loop: '${loop}'}}, {site: '/work/s'}),
    /^TypeError: the args do not expand:\n {2}args\.loop: names itself$/u,
  );
});

test('a TAU without tau.json takes no files and no args', () => {
  const tau = loadTau(
    write('plain', {
      'PROMPT.md': 'Say hi. Costs $1, and $${x} stays as it is.',
    }),
  );
  assert.deepEqual(
    [tau.description, tau.files, tau.args, tau.init, tau.exclude, tau.skills],
    [undefined, {}, undefined, undefined, [], []],
  );
  assert.deepEqual(describeTau(tau), {name: 'plain', files: {}});
  const empty = {files: {}, args: {}};
  assert.deepEqual(tau.expand(empty, {}), {
    prompt: 'Say hi. Costs $1, and ${x} stays as it is.',
    args: {},
    init: undefined,
  });
  assert.throws(() => loadTau(tmp), /not a TAU \(no PROMPT\.md\)/);
});

test("a TAU's init is the command tau.json gives, its placeholders the TAU's own directory and the files, each one word for sh", () => {
  const tau = tauOf('init', {
    files: {notes: {kind: 'file', mode: 'in', description: 'Notes.'}},
    init: 'node ${self}/init.mts ${notes} $${HOME}',
  });
  assert.equal(tau.init, 'node ${self}/init.mts ${notes} $${HOME}');
  const call = resolve(tau, {files: {notes: 'my notes.md'}});
  assert.equal(
    tau.expand(call, atPaths(call)).init,
    `node ${tau.dir}/init.mts '/home/u/my notes.md' \${HOME}`,
  );
  assert.equal(
    tau.expand(call, {notes: '/tau/in/n.md'}, '/tau/self').init,
    'node /tau/self/init.mts /tau/in/n.md ${HOME}',
  );
  assert.equal(
    tau.expand(call, {notes: '/n.md'}, "/my taus/it's").init,
    "node '/my taus/it'\\''s'/init.mts /n.md ${HOME}",
  );
  assert.equal(
    tauOf('noinit', {}).expand({files: {}, args: {}}, {}).init,
    undefined,
  );
  // It names no arg: a program reads the args from the run context.
  const refused = (init: string) => () =>
    tauOf('initnames', {
      args: {
        type: 'object',
        properties: {term: {type: 'string', description: 'A term.'}},
      },
      init,
    });
  assert.throws(
    refused('node ${self}/init.mts ${term}'),
    /tau\.json: `init`: \$\{term\} names neither \$\{self\} nor a file: init reads the args from the run context/,
  );
  assert.throws(
    refused('node ${self'),
    /tau\.json: `init`: \$\{self is not closed/,
  );
});

test("what a TAU asks of particular backends is kept as tau.json gives it, each backend's own", () => {
  const backends = {
    'dsh-tau': {image: 'python'},
    other: {anything: [1, {nested: true}]},
  };
  assert.deepEqual(tauOf('backends', {backends}).backends, backends);
  assert.deepEqual(tauOf('nobackends', {}).backends, {});
});

test('tau.json outside the spec is refused, naming the file and the reason', () => {
  const file = {kind: 'file', mode: 'in', description: 'A file.'};
  const object = {type: 'object'};
  const refused: Array<[string, unknown, RegExp]> = [
    ['syntax', '{', /tau\.json: is not JSON/],
    ['array', [], /tau\.json: must be an object/],
    ['unknown', {files: {}, shell: 'bash'}, /tau\.json: unknown key "shell"/],
    ['params', {params: {}}, /tau\.json: unknown key "params"/],
    [
      'description',
      {description: ['hi']},
      /tau\.json: `description` must be a string/,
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
      /`files`: `self` names the TAU's own directory, so a file cannot have that name/,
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
      /`args`: `self` names the TAU's own directory, so an arg cannot have that name/,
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
      'tau.json': typeof json === 'string' ? json : JSON.stringify(json),
    };
    assert.throws(() => loadTau(write(`refused/${name}`, files)), reason, name);
    assert.throws(
      () => loadTau(path.join(tmp, 'refused', name)),
      /refused\/\w+\/tau\.json: /,
      name,
    );
  }
  // A schema may refer to what it defines, and say what a string is, which is
  // not checked.
  const defs = tauOf('defs', {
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

test("the prompt names files, args the schema declares, what lies in them, and the TAU's own directory", () => {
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
      /\$\{self\.x\} names what lies in the TAU's own directory, which is a path/,
    ],
    ['${opts..tone}', /\$\{opts\.\.tone\} names nothing between its dots/],
    ['${opts.}', /\$\{opts\.\} names nothing between its dots/],
  ];
  for (const [index, [prompt, reason]] of refused.entries()) {
    assert.throws(
      () => tauOf(`prompts/${index}`, REPLACE, prompt),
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
  const tau = tauOf(
    'prompts/ok',
    json,
    '${a}${a} $${a} $$${a}|${n}|${o}|${o.x.y}|${o.missing}|${l}|${b}|${z}|${o.x.y.z}',
  );
  // An arg is expanded once: what it expands to, an escaped placeholder
  // included, is not expanded again.
  const prompt = (call: object) => {
    const resolved = resolve(tau, call);
    return tau.expand(resolved, atPaths(resolved)).prompt;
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

test("${self} is where the agent sees the TAU's own directory: where it is, unless the runtime puts it elsewhere", () => {
  const dir = write('self', {
    'PROMPT.md': 'Run ${self}/agents/counter on ${text}; $${self} stays.',
    'tau.json': {
      files: {text: {kind: 'file', mode: 'in', description: 'The text.'}},
    },
  });
  const tau = loadTau(dir);
  const call = resolve(tau, {files: {text: 'a.txt'}});
  assert.equal(
    tau.expand(call, atPaths(call)).prompt,
    `Run ${dir}/agents/counter on /home/u/a.txt; \${self} stays.`,
  );
  assert.equal(
    tau.expand(call, {text: '/work/a.txt'}, '/agent').prompt,
    'Run /agent/agents/counter on /work/a.txt; ${self} stays.',
  );
});

test("a TAU's call is arun's, but no file of it is named `self`, which names the TAU's own directory", () => {
  const envelope = {
    files: {notes: {mode: 'in', kind: 'file', base: 'n.md'}},
    args: {},
  } as const;
  assert.equal(checkTauCall(envelope), envelope);
  assert.throws(
    () =>
      checkTauCall({
        files: {self: {mode: 'in', kind: 'file', base: 'n.md'}},
        args: {},
      }),
    /^TypeError: the call does not fit the TAU: self: names the TAU's own directory, which no file does$/u,
  );
});

test('a path is one word for sh: as it is, unless something in it is special', () => {
  assert.equal(shellWord('/tau/in/n.md'), '/tau/in/n.md');
  assert.equal(shellWord("/my taus/it's"), "'/my taus/it'\\''s'");
});

test('a symlink in what a runtime reads is relative, and stays in the TAU', () => {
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
    () => loadTau(dir),
    (error: Error) => {
      assert.deepEqual(
        error.message
          .split('\n')
          .slice(1)
          .map(line => line.trim())
          .sort(),
        [
          'lib/deep/absolute: leads to the absolute path /usr; a symlink in a TAU is relative',
          'skills/absolute: leads to the absolute path /usr; a symlink in a TAU is relative',
          'skills/chain: leads through lib/chain to the absolute path /usr; a symlink in a TAU is relative',
          'skills/dangling: leads to skills/nowhere, which does not exist',
          'skills/loop-a: is a loop of symlinks',
          'skills/loop-b: is a loop of symlinks',
          'skills/notes/outside.d.ts: leads outside the TAU, to ' +
            path.join(tmp, 'outside.d.ts'),
        ],
      );
      return true;
    },
  );
});

test('`exclude` leaves out of what goes with a TAU nothing a runtime reads, and no symlink of it leads to what it leaves out', () => {
  const dir = write('excluded', {
    'PROMPT.md': 'Hi.',
    'tau.json': {exclude: ['skills/drafts', 'notes']},
    'skills/drafts/SKILL.md': '',
    'notes/a.md': '',
  });
  symlinkSync('../notes/a.md', path.join(dir, 'skills', 'a.md'));
  assert.throws(
    () => loadTau(dir),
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
