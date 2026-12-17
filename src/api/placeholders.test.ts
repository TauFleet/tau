import assert from 'node:assert/strict';
import {test} from 'node:test';
import {
  type Agent,
  checkEnvelope,
  expand,
  expansion,
  type Json,
  parseTemplate,
  placeholderProblem,
  readAgent,
  type ResolvedCall,
  resolveCall,
  scopeOf,
  scopeOfCall,
} from './index.js';

const cwd = '/home/u';

/**
 * The args of `call`, expanded with `places`, where the agent sees each file;
 * by default, at its path.
 */
function argsOf(
  agent: Agent,
  call: ResolvedCall,
  places: {readonly [name: string]: string} = call.paths as {
    readonly [name: string]: string;
  },
) {
  const expanded = expansion(
    call.args,
    scopeOfCall(agent, call),
    name => places[name] ?? '',
  );
  assert.deepEqual(expanded.problems, []);
  return expanded.args;
}

test('the args are expanded with where the agent sees each file: at its path, or wherever the backend placed it', () => {
  const agent = readAgent({
    name: 'replace',
    files: {
      site: {kind: 'dir', mode: 'replace', description: 'The site.'},
      guides: {mode: 'in', description: 'Guides to follow.'},
    },
    args: {
      type: 'object',
      properties: {
        edits: {type: 'array'},
        opts: {type: 'object', properties: {style: {type: 'string'}}},
      },
    },
  });
  const args = {
    edits: [{old: 'colour', new: 'color'}],
    opts: {tone: 'dry', style: 'the house style, in ${guides}/style.md'},
  };
  const resolved = resolveCall(
    agent,
    {files: {site: 'site', guides: '/guides/house'}, args},
    cwd,
  );
  assert.deepEqual(resolved.args, args);
  assert.deepEqual(argsOf(agent, resolved), {
    edits: [{old: 'colour', new: 'color'}],
    opts: {tone: 'dry', style: 'the house style, in /guides/house/style.md'},
  });
  assert.deepEqual(
    argsOf(agent, resolved, {site: '/work/1/site', guides: '/work/2/house'}),
    {
      edits: [{old: 'colour', new: 'color'}],
      opts: {tone: 'dry', style: 'the house style, in /work/2/house/style.md'},
    },
  );
});

test("an arg's placeholders name files and args, at any depth, each expanding to its value's expansion, and `$`s before a `{` lose one", () => {
  const agent = readAgent({
    name: 'site',
    files: {site: {kind: 'dir', mode: 'replace', description: 'The site.'}},
    args: {type: 'object', properties: {later: {type: 'string'}}},
  });
  const args = {
    start: '${site}/index.html',
    nested: [
      {
        deep: 'after ${start}, not $${site}, $${other}, $$${site}, $${ alone, $1 or $PATH',
      },
      3,
      true,
      null,
    ],
    page: {
      name: 'about',
      path: '${site}/${page.name}.html',
      copy: '${page.path}',
    },
    whole: '${page}|${start.x}|${later}|${page.missing}|${nested}',
    '${site}': 'keys stay',
  };
  const page = {
    name: 'about',
    path: '/work/s/about.html',
    copy: '/work/s/about.html',
  };
  const nested: Json = [
    {
      deep: 'after /work/s/index.html, not ${site}, ${other}, $${site}, ${ alone, $1 or $PATH',
    },
    3,
    true,
    null,
  ];
  assert.deepEqual(
    argsOf(agent, resolveCall(agent, {files: {site: 's'}, args}, cwd), {
      site: '/work/s',
    }),
    {
      start: '/work/s/index.html',
      nested,
      page,
      whole: `${JSON.stringify(page)}||||${JSON.stringify(nested)}`,
      '${site}': 'keys stay',
    },
  );

  const refused = {
    unknown: '${other}',
    open: '${site',
    field: '${site.x}',
    dots: '${start..x}',
    empty: '${}',
    loop: '${loop}',
    a: {b: '${c}'},
    c: ['${a.b}'],
    o: {x: '${o}'},
    start: 'x',
  };
  assert.throws(
    () => resolveCall(agent, {files: {site: 's'}, args: refused}, cwd),
    (error: Error) => {
      assert.deepEqual(error.message.split('\n'), [
        'the call does not fit the agent site:',
        '  args.unknown: ${other} names neither a file nor an arg; write $${ for a literal ${',
        '  args.open: ${site is not closed; write $${ for a literal ${',
        '  args.field: ${site.x} names what lies in the file site, which is a path',
        '  args.dots: ${start..x} names nothing between its dots; write $${ for a literal ${',
        '  args.empty: ${} names nothing between its dots; write $${ for a literal ${',
        '  args.loop: names itself',
        '  args.a.b: names itself, through args.c.0',
        '  args.o.x: names itself',
      ]);
      return true;
    },
  );
  const site = {mode: 'replace', kind: 'dir', base: 's'} as const;
  assert.throws(
    () => checkEnvelope(agent, {files: {site}, args: {loop: '${loop}'}}),
    /^TypeError: the call does not fit the agent site:\n {2}args\.loop: names itself$/u,
  );
});

test('the args name extra files as they name declared ones, and an escaped placeholder is passed on as one', () => {
  const agent = readAgent({
    name: 'best',
    args: {type: 'object', properties: {call: {type: 'object'}}},
  });
  const resolved = resolveCall(
    agent,
    {
      files: {
        notes: {mode: 'in', path: 'notes.md'},
        best: {mode: 'out', kind: 'file', path: 'out/best.md'},
      },
      args: {
        call: {
          files: {notes: '${notes}', best: '${best}'},
          args: {start: '$${notes}', deeper: '$$${notes}'},
        },
      },
    },
    cwd,
  );
  assert.deepEqual(
    argsOf(agent, resolved, {notes: '/work/notes.md', best: '/work/best.md'}),
    {
      call: {
        files: {notes: '/work/notes.md', best: '/work/best.md'},
        args: {start: '${notes}', deeper: '$${notes}'},
      },
    },
  );
});

test('another text, such as a prompt, names the files, the args the schema declares, and what lies in them, as the args do', () => {
  const agent = readAgent({
    name: 'text',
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
  });
  const problems: string[] = [];
  const declared = scopeOf(
    agent.files,
    new Set(Object.keys(agent.args?.properties ?? {})),
    {},
    [],
    problems,
  );
  assert.deepEqual(problems, []);
  const parse = (source: string) =>
    parseTemplate(
      source,
      inside =>
        placeholderProblem(
          inside,
          declared,
          'neither a file nor an arg the schema declares',
        ),
      line => `line ${line}`,
    );
  const refused: Array<[string, string]> = [
    [
      'Look at ${missing}.',
      'line 1: ${missing} names neither a file nor an arg the schema declares; write $${ for a literal ${',
    ],
    [
      'Hi\n${1:-you}',
      'line 2: ${1:-you} names neither a file nor an arg the schema declares; write $${ for a literal ${',
    ],
    ['Hi\n\n${f', 'line 3: ${f is not closed; write $${ for a literal ${'],
    ['${a}\n${f\n}', 'line 2: ${f is not closed; write $${ for a literal ${'],
    ['${f.x}', 'line 1: ${f.x} names what lies in the file f, which is a path'],
    [
      '${o..x}',
      'line 1: ${o..x} names nothing between its dots; write $${ for a literal ${',
    ],
    [
      '${o.}',
      'line 1: ${o.} names nothing between its dots; write $${ for a literal ${',
    ],
  ];
  for (const [source, reason] of refused) {
    assert.throws(
      () => parse(source),
      (error: Error) => {
        assert.ok(error instanceof TypeError);
        assert.equal(error.message, reason);
        return true;
      },
      source,
    );
  }

  const template = parse(
    '${a}${a} $${a} $$${a}|${n}|${o}|${o.x.y}|${o.missing}|${l}|${b}|${z}|${o.x.y.z}',
  );
  const text = (call: object) => {
    const resolved = resolveCall(agent, call, cwd);
    return expansion(
      resolved.args,
      scopeOfCall(agent, resolved),
      name => (resolved.paths[name] as string | undefined) ?? '',
    ).text(template);
  };
  // An arg is expanded once: what it expands to, an escaped placeholder
  // included, is not expanded again.
  assert.equal(
    text({
      files: {f: 'f.md'},
      args: {
        a: '$${a}:${f}',
        n: 1.5,
        o: {x: {y: '${n} deep'}},
        l: ['a, b', 'say "hi"'],
        b: false,
        z: null,
      },
    }),
    '${a}:/home/u/f.md${a}:/home/u/f.md ${a} $${a}|1.5|{"x":{"y":"1.5 deep"}}|1.5 deep||["a, b","say \\"hi\\""]|false|null|',
  );
  // What the args lack is nothing, as an arg the call leaves out.
  assert.equal(text({files: {f: 'f.md'}}), ' ${a} $${a}||||||||');
});

test("a text's scope may name more than the call's, each a path that the text's own placeholders become", () => {
  const files = {f: {mode: 'in', description: 'A file.'}} as const;
  const scope = scopeOf(files, new Set(['a']), {a: 'x'}, ['f'], []);
  const wider = new Map<string, string>([...scope, ['home', 'home']]);
  const parse = (source: string) =>
    parseTemplate(
      source,
      inside => placeholderProblem(inside, wider, 'nothing known'),
      () => 'the text',
    );
  const {text} = expansion({a: '${f}!'}, scope, name => `/places/${name}`);
  assert.equal(
    text(parse('${home}/${f}: ${a}')),
    '/places/home//places/f: /places/f!',
  );
  assert.throws(
    () => parse('${home.x}'),
    /^TypeError: the text: \$\{home\.x\} names what lies in home, which is a path$/u,
  );
  assert.throws(
    () => parse('${elsewhere}'),
    /^TypeError: the text: \$\{elsewhere\} names nothing known; write \$\$\{ for a literal \$\{$/u,
  );
});

test('a template is the text around its placeholders, each a path of names, which expand replaces', () => {
  const template = parseTemplate(
    'a ${x} b $${y} $$${z} ${z.w}${x}',
    () => undefined,
    () => 'here',
  );
  assert.deepEqual(template, {
    text: ['a ', ' b ${y} $${z} ', '', ''],
    names: [['x'], ['z', 'w'], ['x']],
  });
  assert.equal(
    expand(template, names => `<${names.join('/')}>`),
    'a <x> b ${y} $${z} <z/w><x>',
  );
  assert.deepEqual(
    parseTemplate(
      'no placeholders, $1 or $',
      () => undefined,
      () => '',
    ),
    {text: ['no placeholders, $1 or $'], names: []},
  );
});

test('the scope of a call names each thing once: the declared files, the args declared and given, then the extra files', () => {
  const files = {
    site: {kind: 'dir', mode: 'replace', description: 'The site.'},
  } as const;
  const problems: string[] = [];
  const scope = scopeOf(
    files,
    new Set(['tone']),
    {site: 1, more: 2},
    ['site', 'notes', 'tone', 'bad-name', 'more'],
    problems,
  );
  assert.deepEqual(
    scope,
    new Map([
      ['site', 'file'],
      ['tone', 'arg'],
      ['more', 'arg'],
      ['notes', 'file'],
    ]),
  );
  assert.deepEqual(problems, [
    "args.site: is a file's name, which no arg has",
    "tone: is an arg's name, which no file has",
    "bad-name: is not a file's name, which matches ^[A-Za-z_][A-Za-z0-9_]*$",
    "more: is an arg's name, which no file has",
  ]);
});
