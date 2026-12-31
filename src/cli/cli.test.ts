import assert from 'node:assert/strict';
import {execFileSync, spawnSync} from 'node:child_process';
import {
  closeSync,
  constants,
  mkdirSync,
  mkdtempSync,
  openSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {after, test} from 'node:test';
import {fileURLToPath} from 'node:url';
import type {Agent} from '../api/index.js';
import {type Adaptor, BackendUnreachable} from '../adaptor/index.js';
import {
  createLoopbackAdaptor,
  LOOPBACK_TRACE,
  type LoopbackAgent,
} from '../loopback/index.js';
import {FakeBackend} from '../rpc/fake-backend.test.util.js';
import {routes} from '../rpc/index.js';
import {serveRoutes, testDir, writeFiles} from '../rpc/serve.test.util.js';
import {type CliContext, main} from './cli.js';

const tmp = testDir('tau-cli-');

function write(dir: string, files: Record<string, string>): string {
  return writeFiles(path.join(tmp, dir), files);
}

const GREET: Agent = {
  name: 'greet',
  description: 'Write a greeting card.',
  files: {card: {kind: 'file', mode: 'out', description: 'The card.'}},
  args: {
    type: 'object',
    properties: {name: {type: 'string'}},
    required: ['name'],
  },
};

/** greet's agent: it writes the card, and says whom it greeted. */
const greeter: LoopbackAgent = {
  agent: GREET,
  async run({placed, trace}) {
    const name = placed.args.name as string;
    writeFileSync(placed.places.card as string, `Hello, ${name}.\n`);
    trace({type: 'wrote', file: 'card'});
    return {ok: true, text: `Greeted ${name}.`};
  },
};

/**
 * sort's agent: it writes what it was given to sort, the files of its notes,
 * into its out, and says what it was asked, its notes' place as `<notes>`.
 */
const sorter: LoopbackAgent = {
  agent: {
    name: 'sort',
    description: 'Sort notes.',
    files: {
      notes: {mode: 'in', description: 'What to sort.'},
      out: {kind: 'file', mode: 'out', description: 'Sorted.'},
    },
    args: {
      type: 'object',
      properties: {
        count: {type: 'integer', description: 'How many at most.'},
        style: {type: 'string'},
        tags: {type: 'array', items: {type: 'string'}},
      },
      required: ['count'],
    },
  },
  async run({placed}) {
    const notes = placed.places.notes as string;
    const given = statSync(notes).isDirectory()
      ? readdirSync(notes).sort()
      : [path.basename(notes)];
    writeFileSync(placed.places.out as string, `${given.join(',')}\n`);
    const {count, style, tags} = placed.args;
    return {
      ok: true,
      text: JSON.stringify({count, style, tags}).replaceAll(notes, '<notes>'),
    };
  },
};

/** fail's agent: it fails, saying what it tried. */
const failer: LoopbackAgent = {
  agent: {name: 'fail', files: {}},
  run: async () => ({ok: false, text: 'Tried.', failure: 'no luck'}),
};

/** hold's agent: it runs until its run is stopped. */
const holder: LoopbackAgent = {
  agent: {name: 'hold', description: 'Wait.', files: {}},
  run: ({signal}) =>
    new Promise(resolve =>
      signal.addEventListener(
        'abort',
        () => resolve({ok: true, text: 'Stopped.'}),
        {once: true},
      ),
    ),
};

/** The loopback adaptor, its backend running the tests' agents. */
function loopback(): Adaptor {
  return createLoopbackAdaptor({agents: [greeter, sorter, failer, holder]});
}

const home = write('home', {
  'call.json': JSON.stringify({files: {card: 'card.txt'}, args: {name: 'Ana'}}),
  'a.md': 'a\n',
  'b.md': 'b\n',
});

/** No config file: none is there. */
const NO_CONFIG = path.join(tmp, 'no-config.yaml');
/** The command's state, the dummy adaptor's. */
const STATE = path.join(tmp, 'state');

interface Ran {
  code: number;
  stdout: string;
  stderr: string;
}

/**
 * Runs `argv` in `options.cwd`, by default the caller's folder, through
 * `options.adaptor`, by default a loopback adaptor of its own, as
 * `$TAU_ADAPTOR` names it; gives its exit code and output.
 */
async function tau(
  argv: readonly string[],
  options: {
    adaptor?: Adaptor;
    stdin?: string;
    cwd?: string;
    env?: CliContext['env'];
    signal?: AbortSignal;
  } = {},
): Promise<Ran> {
  let stdout = '';
  let stderr = '';
  const {signal} = options;
  const context: CliContext = {
    cwd: options.cwd ?? home,
    env: {
      TAU_CONFIG: NO_CONFIG,
      TAU_STATE_DIR: STATE,
      TAU_ADAPTOR: 'loopback',
      ...options.env,
    },
    stdin: (async function* () {
      yield options.stdin ?? '';
    })(),
    stdout: text => void (stdout += text),
    stderr: text => void (stderr += text),
    adaptors: {loopback: options.adaptor ?? loopback()},
  };
  const interrupted = signal === undefined ? context : {...context, signal};
  return {code: await main(argv, interrupted), stdout, stderr};
}

test('tau agents lists the agents of the backend, a line each, its name and what it does', async () => {
  assert.deepEqual(await tau(['agents']), {
    code: 0,
    stdout: [
      'fail',
      'greet  Write a greeting card.',
      'hold   Wait.',
      'sort   Sort notes.',
      '',
    ].join('\n'),
    stderr: '',
  });
  const none = createLoopbackAdaptor({agents: []});
  assert.deepEqual(await tau(['agents'], {adaptor: none}), {
    code: 0,
    stdout: '',
    stderr: '',
  });
});

test('tau describe gives what an agent takes, and tau check checks a call of it, without running it', async () => {
  const described = await tau(['describe', 'greet']);
  assert.equal(described.code, 0);
  assert.deepEqual(JSON.parse(described.stdout), GREET);
  assert.deepEqual(await tau(['describe', 'nope']), {
    code: 3,
    stdout: '',
    stderr: 'tau: no agent nope\n',
  });
  assert.deepEqual(await tau(['check', 'greet', '--call', 'call.json']), {
    code: 0,
    stdout: 'greet: the call fits the agent\n',
    stderr: '',
  });
  assert.deepEqual(await tau(['check', 'greet', 'card=card.txt', 'name=Ana']), {
    code: 0,
    stdout: 'greet: the call fits the agent\n',
    stderr: '',
  });
  const unfit = await tau([
    'check',
    'greet',
    '--call-json',
    '{"files": {"card": "card.txt"}}',
  ]);
  assert.equal(unfit.code, 3);
  assert.equal(unfit.stdout, '');
  assert.match(
    unfit.stderr,
    /^tau: .*\n {2}args: must have required property 'name'\n$/su,
  );
  // Checking runs nothing.
  const adaptor = loopback();
  await tau(['check', 'greet', '--call', 'call.json'], {adaptor});
  assert.deepEqual(await adaptor.runs(), {runs: [], missing: []});
});

test('tau usage shows how to run an agent, its files and its top-level args as pairs', async () => {
  assert.deepEqual(await tau(['usage', 'greet']), {
    code: 0,
    stdout: [
      'Write a greeting card.',
      '',
      'usage: tau run greet card=<path> name=<string>',
      '',
      'Files:',
      '  card=<path>  out, a file: The card.',
      '',
      'Args:',
      '  name=<string>  string, required',
      '',
      '`tau describe greet` gives the whole schema of its args.',
      '',
    ].join('\n'),
    stderr: '',
  });
  assert.deepEqual(await tau(['usage', 'sort']), {
    code: 0,
    stdout: [
      'Sort notes.',
      '',
      'usage: tau run sort notes=<path> out=<path> count:=<json> [style=<string>] [tags:=<json>]',
      '',
      'Files:',
      '  notes=<path>  in, a file or a directory, or several paths, each its own pair: What to sort.',
      '  out=<path>    out, a file: Sorted.',
      '',
      'Args:',
      '  count:=<json>   integer, required: How many at most.',
      '  style=<string>  string',
      '  tags:=<json>    array',
      '',
      '`tau describe sort` gives the whole schema of its args.',
      '',
    ].join('\n'),
    stderr: '',
  });
  assert.deepEqual(await tau(['usage', 'fail']), {
    code: 0,
    stdout: 'usage: tau run fail\n',
    stderr: '',
  });
});

test("tau run runs an agent, puts its outputs at the call's paths, releases the run, and prints its result", async () => {
  const caller = write('run', {
    'call.json': JSON.stringify({
      files: {card: 'card.txt'},
      args: {name: 'Ana'},
    }),
  });
  const adaptor = loopback();
  assert.deepEqual(
    await tau(['run', 'greet', '--call', '-'], {
      adaptor,
      cwd: caller,
      stdin: readFileSync(path.join(caller, 'call.json'), 'utf8'),
    }),
    {
      code: 0,
      stdout: '{"result":1,"ok":true,"text":"Greeted Ana."}\n',
      stderr: '',
    },
  );
  assert.equal(
    readFileSync(path.join(caller, 'card.txt'), 'utf8'),
    'Hello, Ana.\n',
  );
  assert.deepEqual(await adaptor.runs(), {runs: [], missing: []});
  assert.deepEqual(
    await tau(['run', 'greet', 'card=other.txt', 'name=Bo', '--text'], {
      cwd: caller,
    }),
    {code: 0, stdout: 'Greeted Bo.\n', stderr: ''},
  );
  assert.equal(
    readFileSync(path.join(caller, 'other.txt'), 'utf8'),
    'Hello, Bo.\n',
  );
});

test('a run that failed exits with 1, --text printing its text, and why it failed on stderr', async () => {
  assert.deepEqual(await tau(['run', 'fail']), {
    code: 1,
    stdout: '{"result":1,"ok":false,"text":"Tried.","failure":"no luck"}\n',
    stderr: '',
  });
  assert.deepEqual(await tau(['run', 'fail', '--text']), {
    code: 1,
    stdout: 'Tried.\n',
    stderr: 'tau: no luck\n',
  });
});

test("tau start gives a run's id, which later commands finish, as often as asked, putting the outputs they are given pairs for, and release; finish --release does both", async () => {
  // One backend, across the commands.
  const adaptor = loopback();
  const started = await tau(['start', 'greet', 'name=Ana'], {adaptor});
  assert.equal(started.code, 0);
  const run = started.stdout.trim();
  assert.match(run, /^loopback:[0-9a-f-]+$/u);
  const id = run.slice('loopback:'.length);
  const second = (
    await tau(['start', 'greet', '--call', 'call.json'], {adaptor})
  ).stdout.trim();
  const finished = await tau(['finish', run, 'card=later/card.txt'], {
    adaptor,
  });
  assert.deepEqual(finished, {
    code: 3,
    stdout: '',
    stderr:
      'tau: the targets do not fit:\n  card: cannot go in ' +
      path.join(home, 'later') +
      ', which does not exist\n',
  });
  mkdirSync(path.join(home, 'later'));
  assert.deepEqual(
    await tau(['finish', run, 'card=later/card.txt'], {adaptor}),
    {
      code: 0,
      stdout: '{"result":1,"ok":true,"text":"Greeted Ana."}\n',
      stderr: '',
    },
  );
  assert.equal(
    readFileSync(path.join(home, 'later', 'card.txt'), 'utf8'),
    'Hello, Ana.\n',
  );
  // Without pairs, it puts nothing.
  assert.equal((await tau(['finish', run], {adaptor})).code, 0);
  assert.deepEqual(await tau(['release', run], {adaptor}), {
    code: 0,
    stdout: '',
    stderr: '',
  });
  assert.deepEqual(await tau(['finish', run], {adaptor}), {
    code: 3,
    stdout: '',
    stderr: `tau: no run ${id}\n`,
  });
  assert.equal(
    (
      await tau(['finish', second, 'card=second.txt', '--release'], {
        adaptor,
      })
    ).code,
    0,
  );
  assert.equal(
    readFileSync(path.join(home, 'second.txt'), 'utf8'),
    'Hello, Ana.\n',
  );
  assert.equal((await tau(['status', second], {adaptor})).code, 3);
  assert.deepEqual(await adaptor.runs(), {runs: [], missing: []});
});

test('a call is given as pairs, a declared file its path, or its paths, an arg a string or JSON, over the JSON of a call', async () => {
  const pairs = write('pairs', {
    'a.md': 'a\n',
    'b.md': 'b\n',
    'call.json': JSON.stringify({
      files: {notes: 'a.md', out: 'old.txt'},
      args: {count: 1, style: 'plain'},
    }),
  });
  const ran = await tau(
    [
      'run',
      'sort',
      'notes=a.md',
      'notes=b.md',
      'out=sorted.txt',
      'count:=3',
      'tags:=["x","y"]',
      'style=terse, as in ${notes}/a.md',
      '--text',
    ],
    {cwd: pairs},
  );
  assert.deepEqual(ran, {
    code: 0,
    stdout:
      '{"count":3,"style":"terse, as in <notes>/a.md","tags":["x","y"]}\n',
    stderr: '',
  });
  assert.equal(
    readFileSync(path.join(pairs, 'sorted.txt'), 'utf8'),
    'a.md,b.md\n',
  );
  // The pairs replace what the call's JSON gives their names.
  const over = await tau(
    ['run', 'sort', '--call', 'call.json', 'out=new.txt', '--text'],
    {cwd: pairs},
  );
  assert.deepEqual(over, {
    code: 0,
    stdout: '{"count":1,"style":"plain"}\n',
    stderr: '',
  });
  assert.equal(readFileSync(path.join(pairs, 'new.txt'), 'utf8'), 'a.md\n');
  // A file's value that begins with a scheme is a reference; after ./, a path.
  const asked = ['check', 'sort', 'out=x', 'count:=1'];
  const ref = await tau([...asked, 'notes=vol:a.md'], {cwd: pairs});
  assert.deepEqual(ref, {
    code: 0,
    stdout: 'sort: the call fits the agent\n',
    stderr: '',
  });
  const colon = await tau([...asked, 'notes=./vol:a.md'], {cwd: pairs});
  assert.equal(colon.code, 3);
  assert.match(colon.stderr, /notes: \S+\/pairs\/vol:a\.md does not exist/u);
  // A string where the schema asks a number is the call's, refused.
  const unfit = await tau(['check', 'sort', 'notes=a.md', 'out=x', 'count=3'], {
    cwd: pairs,
  });
  assert.equal(unfit.code, 3);
  assert.match(unfit.stderr, /args\.count: must be integer/u);
  const notJson = await tau(['check', 'sort', '--call-json', '{'], {
    cwd: pairs,
  });
  assert.equal(notJson.code, 3);
  assert.match(notJson.stderr, /^tau: the call is not JSON: /u);
  for (const argv of [
    ['run', 'sort', 'notes=a.md', 'out=x', 'count:=1', 'count:=2'],
    ['run', 'sort', 'notes=a.md', 'notes:=["b.md"]', 'out=x', 'count:=1'],
    ['run', 'sort', 'notes=a.md', 'notes=vol:b', 'out=x', 'count:=1'],
    ['run', 'sort', 'count:=nope'],
    ['run', 'sort', '=a'],
    ['run', 'sort', 'a'],
    ['run', 'sort', '--call', 'call.json', '--call-json', '{}'],
  ]) {
    const refused = await tau(argv, {cwd: pairs});
    assert.equal(refused.code, 2, argv.join(' '));
    assert.match(refused.stderr, /^tau: [^]*\nusage: tau agents/u);
  }
});

test('tau status, result and trace look into a run without waiting for it; --trace writes its trace as run and finish finish it', async () => {
  const adaptor = loopback();
  const run = (
    await tau(['start', 'greet', '--call', 'call.json'], {adaptor})
  ).stdout.trim();
  // Once it finished, without pairs, putting nothing.
  assert.equal((await tau(['finish', run], {adaptor})).code, 0);
  assert.deepEqual(await tau(['status', run], {adaptor}), {
    code: 0,
    stdout: '{"state":"ended","result":1,"ok":true}\n',
    stderr: '',
  });
  assert.deepEqual(await tau(['result', run, '--text'], {adaptor}), {
    code: 0,
    stdout: 'Greeted Ana.\n',
    stderr: '',
  });
  assert.deepEqual(await tau(['result', run, 'card=result.txt'], {adaptor}), {
    code: 0,
    stdout: '{"result":1,"ok":true,"text":"Greeted Ana."}\n',
    stderr: '',
  });
  assert.equal(
    readFileSync(path.join(home, 'result.txt'), 'utf8'),
    'Hello, Ana.\n',
  );
  const traced = await tau(['trace', run], {adaptor});
  assert.equal(traced.code, 0);
  const lines = traced.stdout
    .trimEnd()
    .split('\n')
    .map(line => JSON.parse(line) as {type?: string});
  assert.deepEqual(lines[0], {format: LOOPBACK_TRACE});
  assert.deepEqual(
    lines.slice(1).map(event => event.type),
    ['admitted', 'wrote', 'ended'],
  );
  assert.equal(
    (
      await tau(['finish', run, '--release', '--trace', 'traces/wait.jsonl'], {
        adaptor,
      })
    ).code,
    0,
  );
  assert.equal(
    readFileSync(path.join(home, 'traces', 'wait.jsonl'), 'utf8'),
    traced.stdout,
  );
  assert.deepEqual(await tau(['status', run], {adaptor}), {
    code: 3,
    stdout: '',
    stderr: `tau: no run ${run.slice('loopback:'.length)}\n`,
  });
  assert.equal(
    (
      await tau([
        'run',
        'greet',
        '--call',
        'call.json',
        '--trace',
        'traces/run.jsonl',
      ])
    ).code,
    0,
  );
  assert.match(
    readFileSync(path.join(home, 'traces', 'run.jsonl'), 'utf8'),
    /^\{"format":"tau-loopback"\}\n\{"type":"admitted",.*\n\{"type":"wrote","file":"card"\}\n\{"type":"ended",/u,
  );
});

test('a run without a result yet has none to give, and tau runs lists the runs the backend knows, a line of JSON each', async () => {
  const adaptor = loopback();
  assert.deepEqual(await tau(['runs'], {adaptor}), {
    code: 0,
    stdout: '',
    stderr: '',
  });
  const held = (await tau(['start', 'hold'], {adaptor})).stdout.trim();
  const id = held.slice('loopback:'.length);
  assert.deepEqual(await tau(['status', held], {adaptor}), {
    code: 0,
    stdout: '{"state":"running"}\n',
    stderr: '',
  });
  assert.deepEqual(await tau(['result', held], {adaptor}), {
    code: 3,
    stdout: '',
    stderr: `tau: the run ${id} has no result yet\n`,
  });
  assert.deepEqual(await tau(['runs'], {adaptor}), {
    code: 0,
    stdout: `${JSON.stringify({id: held, agent: 'hold', status: {state: 'running'}})}\n`,
    stderr: '',
  });
  assert.equal((await tau(['release', held], {adaptor})).code, 0);
  assert.equal((await tau(['runs'], {adaptor})).stdout, '');
});

test('an adaptor is chosen by name, among those the command is given', async () => {
  const unknown = await tau([
    'run',
    'greet',
    '--call',
    'call.json',
    '--adaptor',
    'elsewhere',
  ]);
  assert.deepEqual(unknown, {
    code: 3,
    stdout: '',
    stderr: 'tau: no adaptor "elsewhere"; there are loopback\n',
  });
  let stdout = '';
  const context: CliContext = {
    cwd: home,
    env: {TAU_CONFIG: NO_CONFIG, TAU_ADAPTOR: 'quiet'},
    stdin: (async function* () {})(),
    stdout: text => void (stdout += text),
    stderr: () => {},
    adaptors: {
      loud: loopback(),
      quiet: createLoopbackAdaptor({
        agents: [
          {
            agent: GREET,
            run: async ({placed}) => (
              writeFileSync(placed.places.card as string, 'Hi.\n'),
              {ok: true, text: ''}
            ),
          },
        ],
      }),
    },
  };
  assert.equal(await main(['run', 'greet', '--call', 'call.json'], context), 0);
  assert.deepEqual(JSON.parse(stdout), {result: 1, ok: true, text: ''});
  assert.equal(readFileSync(path.join(home, 'card.txt'), 'utf8'), 'Hi.\n');
  stdout = '';
  assert.equal(
    await main(
      ['run', 'greet', '--call', 'call.json', '--adaptor', 'loud'],
      context,
    ),
    0,
  );
  assert.equal(JSON.parse(stdout).text, 'Greeted Ana.');
  // A run's id names its adaptor.
  stdout = '';
  assert.equal(
    await main(['start', 'greet', 'name=Bo', '--adaptor', 'loud'], context),
    0,
  );
  const run = stdout.trim();
  assert.match(run, /^loud:/u);
  assert.equal(await main(['release', run], context), 0);
});

/**
 * A backend of the rpc adaptor running greet, which writes `text` in the card.
 */
function rpcBackend(text: string): FakeBackend {
  return new FakeBackend(
    [
      {
        agent: GREET,
        run: async ({places}) => {
          writeFileSync(places.card as string, `${text}\n`);
          return {ok: true, text: 'Sent.'};
        },
      },
    ],
    tmp,
  );
}

test('tau --adaptor rpc runs on the backend at $TAU_RPC_SOCKET, below $TAU_RPC_PATH, telling it the working directory', async () => {
  const backend = rpcBackend('From the backend.');
  const socket = path.join(tmp, 'backend.sock');
  await serveRoutes(
    socket,
    routes(() => backend),
    '/services/taf',
  );
  let stdout = '';
  const context: CliContext = {
    cwd: home,
    env: {
      TAU_CONFIG: NO_CONFIG,
      TAU_RPC_SOCKET: socket,
      TAU_RPC_PATH: '/services/taf',
    },
    stdin: (async function* () {})(),
    stdout: text => void (stdout += text),
    stderr: () => {},
  };
  assert.equal(await main(['agents', '--adaptor', 'rpc'], context), 0);
  assert.equal(stdout, 'greet  Write a greeting card.\n');
  stdout = '';
  assert.equal(
    await main(
      ['run', 'greet', '--call', 'call.json', '--adaptor', 'rpc'],
      context,
    ),
    0,
  );
  assert.deepEqual(JSON.parse(stdout), {result: 1, ok: true, text: 'Sent.'});
  assert.equal(
    readFileSync(path.join(home, 'card.txt'), 'utf8'),
    'From the backend.\n',
  );
  assert.deepEqual(backend.submitted, [{agent: 'greet', project: home}]);
  assert.equal(backend.released.length, 1);
  let stderr = '';
  assert.equal(
    await main(['run', 'greet', '--call', 'call.json', '--adaptor', 'rpc'], {
      ...context,
      env: {...context.env, TAU_RPC_SOCKET: undefined},
      stderr: text => void (stderr += text),
    }),
    3,
  );
  assert.equal(
    stderr,
    'tau: the rpc adaptor has no backend: set $TAU_RPC_SOCKET, or adaptors.rpc.socket in the config\n',
  );
});

test("the config file chooses the adaptor, and the backend's socket, a path relative to its folder, and its calls' path; the command line and the environment come first", async () => {
  const backend = rpcBackend('Configured.');
  const rpc =
    'adaptors:\n  rpc:\n    socket: sockets/tau.sock\n    path: /services/taf/\n';
  const configDir = write('config', {
    'rpc.yaml': `# Runs go to the backend.\nadaptor: rpc\n${rpc}`,
    'fleet.yaml': `adaptor: fleet\n${rpc}`,
  });
  mkdirSync(path.join(configDir, 'sockets'));
  await serveRoutes(
    path.join(configDir, 'sockets', 'tau.sock'),
    routes(() => backend),
    '/services/taf',
  );
  const run = async (
    config: string,
    env: CliContext['env'],
    argv: readonly string[] = [],
  ): Promise<number> =>
    main(['run', 'greet', '--call', 'call.json', ...argv], {
      cwd: home,
      env: {TAU_CONFIG: path.join(configDir, config), ...env},
      stdin: (async function* () {})(),
      stdout: () => {},
      stderr: () => {},
    });
  assert.equal(await run('rpc.yaml', {}), 0);
  assert.equal(
    readFileSync(path.join(home, 'card.txt'), 'utf8'),
    'Configured.\n',
  );
  assert.equal(backend.submitted.length, 1);
  // --adaptor, and $TAU_ADAPTOR, before the config's adaptor; --adaptor
  // first.
  assert.equal(await run('fleet.yaml', {}, ['--adaptor', 'rpc']), 0);
  assert.equal(await run('fleet.yaml', {TAU_ADAPTOR: 'rpc'}), 0);
  assert.equal(
    await run('fleet.yaml', {TAU_ADAPTOR: 'elsewhere'}, ['--adaptor', 'rpc']),
    0,
  );
  assert.equal(backend.submitted.length, 4);
  // $TAU_RPC_SOCKET before the config's socket.
  assert.equal(
    await run('rpc.yaml', {TAU_RPC_SOCKET: path.join(tmp, 'nothing.sock')}),
    3,
  );
  assert.equal(backend.submitted.length, 4);
});

test('a config file that is not one fails the command, saying where and why', async () => {
  const cases: Array<[string, RegExp]> = [
    [
      'adaptor: rpc\npath: x\n',
      /config\.yaml: it has no "path"; it has adaptor, adaptors\n$/u,
    ],
    [
      'adaptors:\n  loopback: {}\n',
      /config\.yaml: adaptors has no "loopback"; it has rpc\n$/u,
    ],
    [
      'adaptors:\n  rpc: { socket: 3 }\n',
      /config\.yaml: adaptors\.rpc\.socket is not a path\n$/u,
    ],
    [
      'adaptors:\n  rpc: { socket: s.sock, path: services/taf }\n',
      /config\.yaml: adaptors\.rpc\.path is not a path from the root, such as \/services\/taf\n$/u,
    ],
    ['adaptor: [rpc]\n', /config\.yaml: adaptor is not a name\n$/u],
    ['- rpc\n', /config\.yaml: it is not a mapping\n$/u],
    ['adaptor: : :\n', /config\.yaml: /u],
  ];
  for (const [text, expected] of cases) {
    const dir = write('broken', {'config.yaml': text});
    const {code, stdout, stderr} = await tau(['agents'], {
      env: {TAU_CONFIG: path.join(dir, 'config.yaml')},
    });
    assert.equal(code, 3, text);
    assert.equal(stdout, '', text);
    assert.match(stderr, expected, text);
    assert.ok(
      stderr.startsWith(`tau: the config ${dir}/config.yaml: `),
      stderr,
    );
  }
});

test('tau config sets a key though the environment names no place of a backend that can be', () => {
  const dir = write('misplaced', {});
  const file = path.join(dir, 'config.yaml');
  const env = {
    ...process.env,
    TAU_CONFIG: file,
    TAU_RPC_SOCKET: '/a.sock',
    TAU_RPC_PATH: ':x',
  };
  const command = fileURLToPath(new URL('./main.js', import.meta.url));
  for (const [key, value] of [
    ['adaptors.rpc.socket', '/b.sock'],
    ['adaptor', 'fleet'],
  ] as const) {
    const args = [command, 'config', key, value];
    const ran = spawnSync(process.execPath, args, {env, encoding: 'utf8'});
    assert.deepEqual([ran.status, ran.stderr], [0, '']);
  }
  assert.equal(
    readFileSync(file, 'utf8'),
    'adaptors:\n  rpc:\n    socket: /b.sock\nadaptor: fleet\n',
  );
});

test('tau config prints the config, and a key of it; sets a key, keeping the rest of the file, and drops one', async () => {
  const dir = write('configured', {});
  const file = path.join(dir, 'tau', 'config.yaml');
  const env = {TAU_CONFIG: file};
  assert.deepEqual(await tau(['config'], {env}), {
    code: 0,
    stdout: `# ${file}\n`,
    stderr: '',
  });
  assert.deepEqual(await tau(['config', 'adaptor', 'loopback'], {env}), {
    code: 0,
    stdout: '',
    stderr: '',
  });
  assert.equal(readFileSync(file, 'utf8'), 'adaptor: loopback\n');
  writeFileSync(file, '# Mine.\nadaptor: loopback # the one\n');
  // A socket's path is the working directory's, a leading ~ kept.
  assert.equal(
    (await tau(['config', 'adaptors.rpc.socket', 'b.sock'], {env})).code,
    0,
  );
  assert.equal(
    (await tau(['config', 'adaptors.rpc.path', '/taf'], {env})).code,
    0,
  );
  assert.deepEqual(await tau(['config', 'adaptors.rpc.socket'], {env}), {
    code: 0,
    stdout: `${path.join(home, 'b.sock')}\n`,
    stderr: '',
  });
  assert.equal(
    (await tau(['config', 'adaptors.rpc.socket', '~/a.sock'], {env})).code,
    0,
  );
  assert.equal(
    (await tau(['config'], {env})).stdout,
    `# ${file}\n# Mine.\nadaptor: loopback # the one\nadaptors:\n  rpc:\n    socket: ~/a.sock\n    path: /taf\n`,
  );
  // The default client reads what it wrote.
  assert.equal(
    (await tau(['agents'], {env: {...env, TAU_ADAPTOR: undefined}})).code,
    0,
  );
  assert.equal(
    (await tau(['config', 'adaptors.rpc.path', '--unset'], {env})).code,
    0,
  );
  assert.equal(
    (await tau(['config', 'adaptors.rpc.socket', '--unset'], {env})).code,
    0,
  );
  assert.deepEqual(await tau(['config', 'adaptors.rpc.path'], {env}), {
    code: 0,
    stdout: '',
    stderr: '',
  });
  assert.equal(
    readFileSync(file, 'utf8'),
    '# Mine.\nadaptor: loopback # the one\n',
  );
});

test('a config file is found in $XDG_CONFIG_HOME, and an empty one says nothing', async () => {
  const xdg = write('xdg', {'tau/config.yaml': ''});
  const env = {TAU_CONFIG: undefined, XDG_CONFIG_HOME: xdg};
  assert.equal((await tau(['agents'], {env})).code, 0);
  writeFileSync(path.join(xdg, 'tau', 'config.yaml'), 'adaptor: elsewhere\n');
  assert.deepEqual(
    await tau(['agents'], {env: {...env, TAU_ADAPTOR: undefined}}),
    {
      code: 3,
      stdout: '',
      stderr: 'tau: no adaptor "elsewhere"; there are loopback\n',
    },
  );
});

test('a command line that is not one gives the usage', async () => {
  for (const argv of [
    [],
    ['run'],
    ['status'],
    ['frobnicate', 'x'],
    ['toString', 'loopback:1'],
    ['run', 'a', 'b'],
    ['run', 'greet', '--nope'],
    ['agents', 'greet'],
    ['describe', 'greet', 'name=Ana'],
    ['describe', 'greet', '--call', 'call.json'],
    ['status', 'loopback:1', '--trace', 't.jsonl'],
    ['status', 'loopback:1', 'a=b'],
    ['status', 'loopback:1', '--adaptor', 'loopback'],
    ['result', 'loopback:1', '--release'],
    ['finish', 'loopback:1', 'a:="b"'],
    ['finish', 'loopback:1', 'a=b', 'a=c'],
    ['exec'],
    ['exec', '--inspect'],
  ]) {
    const {code, stdout, stderr} = await tau(argv);
    assert.equal(code, 2, argv.join(' '));
    assert.equal(stdout, '', argv.join(' '));
    assert.match(stderr, /^tau: [^]*\nusage: tau agents/u, argv.join(' '));
  }
  const help = await tau(['--help']);
  assert.equal(help.code, 0);
  assert.match(help.stdout, /^usage: tau agents/u);
  assert.deepEqual(await tau(['run', 'greet', '-h']), help);
});

test('an interrupted command exits with 130, tau run releasing its run, and tau finish keeping it', async () => {
  const adaptor = loopback();
  const interrupt = new AbortController();
  const running = tau(['run', 'hold'], {adaptor, signal: interrupt.signal});
  setTimeout(() => interrupt.abort(new Error('interrupted by SIGINT')), 50);
  assert.deepEqual(await running, {
    code: 130,
    stdout: '',
    stderr: 'tau: interrupted by SIGINT\n',
  });
  assert.deepEqual(await adaptor.runs(), {runs: [], missing: []});

  const held = (await tau(['start', 'hold'], {adaptor})).stdout.trim();
  const waiting = new AbortController();
  const finishing = tau(['finish', held, '--release'], {
    adaptor,
    signal: waiting.signal,
  });
  setTimeout(() => waiting.abort(new Error('interrupted by SIGTERM')), 50);
  assert.deepEqual(await finishing, {
    code: 130,
    stdout: '',
    stderr: 'tau: interrupted by SIGTERM\n',
  });
  assert.deepEqual(await tau(['status', held], {adaptor}), {
    code: 0,
    stdout: '{"state":"running"}\n',
    stderr: '',
  });
  assert.equal((await tau(['release', held], {adaptor})).code, 0);
});

test('tau run and tau finish wait for a backend that cannot be reached, saying so once', async () => {
  const lost = (): Adaptor => {
    const adaptor = loopback();
    let failures = 2;
    return {
      ...adaptor,
      status: async (id, signal) => {
        if (failures-- > 0) throw new BackendUnreachable('no backend');
        return adaptor.status(id, signal);
      },
    };
  };
  const waited = {
    code: 1,
    stdout: '{"result":1,"ok":false,"text":"Tried.","failure":"no luck"}\n',
    stderr: 'tau: no backend; waiting until the backend can be reached\n',
  };
  assert.deepEqual(await tau(['run', 'fail'], {adaptor: lost()}), waited);
  const adaptor = lost();
  const id = (await tau(['start', 'fail'], {adaptor})).stdout.trim();
  assert.deepEqual(await tau(['finish', id], {adaptor}), waited);
});

test('a command whose reader is gone ends at once, saying nothing, 141, as SIGPIPE ends a program', t => {
  // A named pipe opened at both ends, its reading end closed, as `| head`
  // leaves it once it read its lines.
  const fifo = path.join(mkdtempSync(path.join(tmp, 'epipe-')), 'pipe');
  execFileSync('mkfifo', [fifo]);
  const reader = openSync(fifo, constants.O_RDONLY | constants.O_NONBLOCK);
  const writer = openSync(fifo, constants.O_WRONLY);
  closeSync(reader);
  t.after(() => closeSync(writer));
  const main = fileURLToPath(new URL('./main.js', import.meta.url));
  const ran = spawnSync(process.execPath, [main, '--help'], {
    stdio: ['ignore', writer, 'pipe'],
  });
  assert.equal(ran.stderr.toString(), '');
  assert.equal(ran.status, 141);
});

test("tau exec runs a node program, its imports of @sleepymug/tau finding the command's, wherever it is, with its args, and exits as it exits", () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'tau-exec-'));
  after(() => rmSync(dir, {recursive: true, force: true}));
  writeFileSync(
    path.join(dir, 'program.mts'),
    [
      'import {readCall} from "@sleepymug/tau";',
      'import {loadTaf} from "@sleepymug/tau/taf";',
      'const call: {args: {n: number}} = {args: {n: 1}};',
      'console.log(typeof loadTaf, JSON.stringify(readCall(call)), process.argv.slice(2).join(" "));',
      'process.exit(7);',
      '',
    ].join('\n'),
  );
  writeFileSync(
    path.join(dir, 'killed.mjs'),
    'process.kill(process.pid, "SIGTERM");\n',
  );
  const main = fileURLToPath(new URL('./main.js', import.meta.url));
  const ran = spawnSync(
    process.execPath,
    [main, 'exec', 'program.mts', 'a', '--b'],
    {cwd: dir, encoding: 'utf8'},
  );
  assert.equal(ran.stderr, '');
  assert.equal(ran.stdout, 'function {"files":{},"args":{"n":1}} a --b\n');
  assert.equal(ran.status, 7);
  // A program a signal ended: 128 and the signal's number.
  const killed = spawnSync(process.execPath, [main, 'exec', 'killed.mjs'], {
    cwd: dir,
    encoding: 'utf8',
  });
  assert.equal(killed.status, 128 + os.constants.signals.SIGTERM);
});

/** A folder with a TAF, greet, which writes a card, and a call of it. */
const tafs = write('tafs', {
  'greet/PROMPT.md': 'Greet ${name} in ${card}.\n',
  'greet/taf.json': JSON.stringify({
    description: 'Write a greeting card.',
    files: {card: {kind: 'file', mode: 'out', description: 'The card.'}},
    args: {
      type: 'object',
      properties: {name: {type: 'string'}},
      required: ['name'],
    },
  }),
  'greet/notes/about.md': 'What greet is for.\n',
  'call.json': JSON.stringify({files: {card: 'card.txt'}, args: {name: 'Ana'}}),
});

/**
 * Runs `argv` in `cwd`, by default the folder of the TAFs, through the dummy
 * adaptor, as the command has it, its state in `state`; gives its exit code
 * and output.
 */
async function dry(
  argv: readonly string[],
  {
    cwd = tafs,
    state = path.join(tmp, 'dry'),
    stdin = '',
  }: {cwd?: string; state?: string; stdin?: string} = {},
): Promise<Ran> {
  let stdout = '';
  let stderr = '';
  const code = await main(argv, {
    cwd,
    env: {TAU_CONFIG: NO_CONFIG, TAU_STATE_DIR: state, TAU_ADAPTOR: 'dummy'},
    stdin: (async function* () {
      yield stdin;
    })(),
    stdout: text => void (stdout += text),
    stderr: text => void (stderr += text),
  });
  return {code, stdout, stderr};
}

/** greet, described, as its directory's base name names it. */
const GREET_TAF: Agent = {...GREET, name: 'greet'};

test('an agent named by its directory is a TAF, read where the caller is: . and .., or what has a /; tau check, describe and usage read it, and check a call of it', async () => {
  assert.deepEqual(await dry(['check', './greet']), {
    code: 0,
    stdout: './greet: a TAF\n',
    stderr: '',
  });
  assert.deepEqual(await dry(['check', '.'], {cwd: path.join(tafs, 'greet')}), {
    code: 0,
    stdout: '.: a TAF\n',
    stderr: '',
  });
  assert.deepEqual(
    await dry(['check', '..'], {cwd: path.join(tafs, 'greet', 'notes')}),
    {code: 0, stdout: '..: a TAF\n', stderr: ''},
  );
  const absolute = path.join(tafs, 'greet');
  assert.deepEqual(await dry(['check', absolute, '--call', 'call.json']), {
    code: 0,
    stdout: `${absolute}: the call fits the agent\n`,
    stderr: '',
  });
  const unfit = await dry([
    'check',
    './greet',
    '--call-json',
    '{"files": {"card": "card.txt"}}',
  ]);
  assert.equal(unfit.code, 3);
  assert.match(
    unfit.stderr,
    /^tau: the call does not fit the agent greet:\n {2}args: must have required property 'name'\n$/u,
  );
  const described = await dry(['describe', './greet']);
  assert.equal(described.code, 0);
  assert.deepEqual(JSON.parse(described.stdout), GREET_TAF);
  assert.equal(
    (await dry(['usage', './greet'])).stdout.split('\n')[2],
    'usage: tau run ./greet card=<path> name=<string>',
  );
});

test('tau run runs a TAF through the dummy adaptor, the TAF going with the call, whose runner echoes the prompt it rendered and leaves what the call asks', async () => {
  const {code, stdout, stderr} = await dry(['run', './greet', '--call', '-'], {
    stdin: readFileSync(path.join(tafs, 'call.json'), 'utf8'),
  });
  assert.equal(stderr, '');
  assert.equal(code, 0);
  const {ok, text} = JSON.parse(stdout) as {ok: boolean; text: string};
  assert.equal(ok, true);
  assert.match(text, /^Greet Ana in \S+\/card\/card\.txt\.\n$/u);
  assert.equal(readFileSync(path.join(tafs, 'card.txt'), 'utf8'), '');
});

test("tau register has the backend keep a TAF as its agent, by its directory's name or --name, which runs by name, as others do, until tau unregister", async () => {
  const state = path.join(tmp, 'registry');
  const at = (argv: readonly string[]) => dry(argv, {state});
  assert.deepEqual(await at(['agents']), {code: 0, stdout: '', stderr: ''});
  assert.deepEqual(await at(['register', './greet']), {
    code: 0,
    stdout: 'greet\n',
    stderr: '',
  });
  assert.deepEqual(await at(['register', 'greet', '--name', 'cards']), {
    code: 0,
    stdout: 'cards\n',
    stderr: '',
  });
  // The dummy adaptor keeps them in the state directory.
  assert.equal(
    readFileSync(
      path.join(state, 'dummy', 'agents', 'cards', 'PROMPT.md'),
      'utf8',
    ),
    'Greet ${name} in ${card}.\n',
  );
  assert.deepEqual(await at(['agents']), {
    code: 0,
    stdout: 'cards  Write a greeting card.\ngreet  Write a greeting card.\n',
    stderr: '',
  });
  assert.deepEqual(await at(['check', 'greet']), {
    code: 0,
    stdout: 'greet: an agent\n',
    stderr: '',
  });
  assert.deepEqual(JSON.parse((await at(['describe', 'cards'])).stdout), {
    ...GREET,
    name: 'cards',
  });
  const ran = await at(['run', 'greet', 'name=Bo', 'card=named.txt', '--text']);
  assert.equal(ran.code, 0);
  assert.match(ran.stdout, /^Greet Bo in \S+\/card\/named\.txt\.\n$/u);
  assert.equal(readFileSync(path.join(tafs, 'named.txt'), 'utf8'), '');
  const run = (await at(['start', 'cards', 'name=Cy'])).stdout.trim();
  assert.match(run, /^dummy:[0-9a-f-]+$/u);
  assert.deepEqual(await at(['runs']), {
    code: 0,
    stdout: `${JSON.stringify({id: run, agent: 'cards', status: {state: 'ended', result: 1, ok: true}})}\n`,
    stderr: '',
  });
  assert.equal(
    (await at(['finish', run, 'card=cards.txt', '--release'])).code,
    0,
  );
  assert.equal((await at(['runs'])).stdout, '');
  assert.deepEqual(await at(['unregister', 'cards']), {
    code: 0,
    stdout: '',
    stderr: '',
  });
  assert.equal(
    (await at(['agents'])).stdout,
    'greet  Write a greeting card.\n',
  );
});

test('agents and runs print what a list is missing on stderr, a line each', async () => {
  const partial: Adaptor = {
    ...createLoopbackAdaptor({agents: []}),
    agents: async () => ({
      agents: [{name: 'hi', files: {}}],
      missing: ['the agents of the upstream there: it is not there now'],
    }),
    runs: async () => ({
      runs: [],
      missing: ['the runs of the upstream there: it is not there now'],
    }),
  };
  assert.deepEqual(await tau(['agents'], {adaptor: partial}), {
    code: 0,
    stdout: 'hi\n',
    stderr:
      'tau: missing the agents of the upstream there: it is not there now\n',
  });
  assert.deepEqual(await tau(['runs'], {adaptor: partial}), {
    code: 0,
    stdout: '',
    stderr:
      'tau: missing the runs of the upstream there: it is not there now\n',
  });
});

test('the command keeps no record of a run, so it runs, starts and finishes where the state directory cannot be written', async () => {
  const plain = write('plain', {state: ''});
  const released: string[] = [];
  const done: Adaptor = {
    agents: async () => ({agents: [{name: 'hi', files: {}}], missing: []}),
    describe: async name => ({name, files: {}}),
    submit: async () => 'done-1',
    status: async () => ({state: 'ended', result: 1, ok: true}),
    result: async () => ({
      result: 1,
      report: {ok: true, text: 'Hi.', outputs: {}},
    }),
    trace: async () => ({format: 'done', events: []}),
    release: async id => void released.push(id),
    runs: async () => ({runs: [], missing: []}),
  };
  const at = async (argv: readonly string[]) => {
    let stdout = '';
    const code = await main(argv, {
      cwd: plain,
      // A file, where the state directory would be.
      env: {
        TAU_STATE_DIR: path.join(plain, 'state'),
        TAU_CONFIG: NO_CONFIG,
        TAU_ADAPTOR: 'done',
      },
      stdin: (async function* () {})(),
      stdout: text => void (stdout += text),
      stderr: () => {},
      adaptors: {done},
    });
    return {code, stdout};
  };
  const ran = await at(['run', 'hi']);
  assert.equal(ran.code, 0);
  assert.deepEqual(JSON.parse(ran.stdout), {result: 1, ok: true, text: 'Hi.'});
  assert.deepEqual(released, ['done-1']);
  assert.deepEqual(await at(['start', 'hi']), {
    code: 0,
    stdout: 'done:done-1\n',
  });
  const finished = await at(['finish', 'done:done-1', '--release']);
  assert.equal(finished.code, 0);
  assert.deepEqual(released, ['done-1', 'done-1']);
});
