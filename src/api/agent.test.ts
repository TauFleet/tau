import assert from 'node:assert/strict';
import {test} from 'node:test';
import {declaredOf} from './agent.js';
import {type Agent, readAgent, resolveCall} from './index.js';

const REPLACE = {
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
      edits: {type: 'array', items: {type: 'string'}},
      opts: {type: 'object', properties: {tone: {type: 'string'}}},
    },
    required: ['edits'],
  },
};

test("an agent's description is read as its backend gives it", () => {
  const agent = readAgent(REPLACE);
  assert.deepEqual(agent, REPLACE);
  assert.deepEqual(Object.keys(agent.files), [
    'site',
    'rules',
    'report',
    'guides',
  ]);
});

test('an agent may give only its name, and then takes no files and no args', () => {
  for (const name of ['hello', 'a', '0', 'Sum.v2', 'best-of_n']) {
    assert.deepEqual(readAgent({name}), {name, files: {}}, name);
  }
  assert.deepEqual(readAgent({name: 'hello', description: 'Says hi.'}), {
    name: 'hello',
    description: 'Says hi.',
    files: {},
  });
});

test('a description outside the spec is refused, naming the agent and the reason', () => {
  const file = {kind: 'file', mode: 'in', description: 'A file.'};
  const object = {type: 'object'};
  const refused: Array<[unknown, RegExp]> = [
    [
      [],
      /^TypeError: the description of an agent breaks the spec: it must be an object$/u,
    ],
    [
      {files: {}},
      /^TypeError: the description of an agent breaks the spec: it needs a `name`$/u,
    ],
    [
      {name: '-x'},
      /the agent -x breaks the spec: `name` "-x" is not an agent's name, which matches \^\(\?:\[A-Za-z0-9\]\[A-Za-z0-9\._-\]\*:\)\*\[A-Za-z0-9\]\[A-Za-z0-9\._-\]\*\$$/u,
    ],
    [{name: 'a/b'}, /`name` "a\/b" is not an agent's name/u],
    [{name: ''}, /`name` "" is not an agent's name/u],
    [{name: 7}, /an agent breaks the spec: `name` 7 is not an agent's name/u],
    [
      {name: 'a', shell: 'bash'},
      /the agent a breaks the spec: it: unknown key "shell"$/u,
    ],
    [{name: 'a', description: ['hi']}, /`description` must be a string$/u],
    [
      {name: 'a', files: []},
      /`files` must be an object, from each file's name to what it is$/u,
    ],
    [
      {name: 'a', files: {'2nd': file}},
      /`files`: "2nd" is not a file's name, which matches \^\[A-Za-z_\]\[A-Za-z0-9_\]\*\$$/u,
    ],
    [
      {name: 'a', files: {a: 'in'}},
      /`files`: a must be an object, with its `mode` and `description`$/u,
    ],
    [
      {name: 'a', files: {a: {mode: 'in'}}},
      /`files`: a: needs a `description`, saying what it is$/u,
    ],
    [
      {name: 'a', files: {a: {...file, description: ' '}}},
      /a: needs a `description`/u,
    ],
    [
      {name: 'a', files: {a: {description: 'A.'}}},
      /a: needs a `mode`, one of in, out, replace$/u,
    ],
    [
      {name: 'a', files: {a: {...file, mode: 'share'}}},
      /a: `mode` "share" is not one of in, out, replace$/u,
    ],
    [
      {name: 'a', files: {a: {...file, kind: 'path'}}},
      /a: `kind` "path" is not one of file, dir$/u,
    ],
    [
      {name: 'a', files: {a: {...file, at: 'a'}}},
      /`files`: a: unknown key "at"$/u,
    ],
    [
      {name: 'a', args: {properties: {}}},
      /`args` must be a JSON Schema of an object, whose `type` is "object"$/u,
    ],
    [
      {name: 'a', args: {type: 'array'}},
      /`args` must be a JSON Schema of an object/u,
    ],
    [
      {name: 'a', args: {...object, properties: {'b-c': {}}}},
      /`args`: "b-c" is not an arg's name, which matches/u,
    ],
    [
      {name: 'a', files: {a: file}, args: {...object, properties: {a: {}}}},
      /`args`: a is a file's name, which no arg has$/u,
    ],
    [
      {
        name: 'a',
        args: {...object, properties: {a: {type: 'string', widget: 'box'}}},
      },
      /`args` is not a JSON Schema the spec takes: strict mode: unknown keyword: "widget"$/u,
    ],
    [
      {name: 'a', args: {...object, required: 'a'}},
      /`args` is not a JSON Schema the spec takes: schema is invalid: data\/required must be array/u,
    ],
    [
      {
        name: 'a',
        args: {
          ...object,
          properties: {a: {$ref: 'https://example.com/a.json'}},
        },
      },
      /`args` is not a JSON Schema the spec takes: can't resolve reference https:\/\/example\.com\/a\.json/u,
    ],
  ];
  for (const [json, reason] of refused) {
    assert.throws(() => readAgent(json), reason, JSON.stringify(json));
  }
});

test('a schema may refer to what it defines, and say what a string is, which is not checked', () => {
  const agent = readAgent({
    name: 'defs',
    args: {
      type: 'object',
      $defs: {day: {type: 'string', format: 'date'}},
      properties: {start: {$ref: '#/$defs/day'}},
    },
  });
  assert.deepEqual(resolveCall(agent, {args: {start: 'soon'}}, '/').args, {
    start: 'soon',
  });
  assert.throws(
    () => resolveCall(agent, {args: {start: 1}}, '/'),
    /args\.start: must be string/u,
  );
});

test('what an agent declares is read once, and an agent not read is read when a call is first checked against it', () => {
  const agent = readAgent(REPLACE);
  const declared = declaredOf(agent);
  assert.equal(declaredOf(agent), declared);
  assert.equal(declared.agent, agent);
  assert.deepEqual([...declared.declaredArgs], ['edits', 'opts']);
  assert.equal(declared.validate?.({edits: ['a']}), true);
  assert.equal(declared.validate?.({edits: 'a'}), false);

  const hello = declaredOf(readAgent({name: 'hello'}));
  assert.deepEqual([...hello.declaredArgs], []);
  assert.equal(hello.validate, undefined);

  // What a schema without properties takes, it declares no arg of.
  const open = declaredOf(readAgent({name: 'open', args: {type: 'object'}}));
  assert.deepEqual([...open.declaredArgs], []);
  assert.equal(open.validate?.({any: 1}), true);

  const plain: Agent = {
    name: 'plain',
    files: {notes: {mode: 'in', description: 'Notes.'}},
  };
  assert.deepEqual(declaredOf(plain).agent, plain);
  assert.equal(declaredOf(plain), declaredOf(plain));
  assert.throws(
    () => declaredOf({name: 'bad name', files: {}}),
    /^TypeError: the description of the agent bad name breaks the spec: `name` "bad name" is not an agent's name/u,
  );
});
