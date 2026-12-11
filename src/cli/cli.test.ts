import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {after, test} from 'node:test';
import {fileURLToPath} from 'node:url';
import {createDummyAdaptor} from '../adaptors/dummy.js';
import {createServer, type ServerHttp2Session} from 'node:http2';
import {connectNodeAdapter} from '@connectrpc/connect-node';
import {FakeBackend} from '../rpc/fake-backend.test.util.js';
import {runsRoutes} from '../rpc/index.js';
import type {WireAdaptor} from '../client/adaptor.js';
import {type CliContext, main} from './cli.js';

const tmp = mkdtempSync(path.join(os.tmpdir(), 'tau-cli-'));
after(() => rmSync(tmp, {recursive: true, force: true}));

/**
 * `backend` served on the socket `socket`, below `prefix`, closed after the
 * tests.
 */
async function serve(
  backend: FakeBackend,
  socket: string,
  prefix = '',
): Promise<void> {
  const server = createServer(
    connectNodeAdapter({
      routes: runsRoutes(() => backend),
      ...(prefix === '' ? {} : {requestPathPrefix: prefix}),
    }),
  );
  const sessions = new Set<ServerHttp2Session>();
  server.on('session', session => {
    sessions.add(session);
    session.once('close', () => sessions.delete(session));
  });
  await new Promise<void>(resolve => server.listen(socket, resolve));
  after(
    () =>
      new Promise<void>(resolve => {
        // Its clients' sessions too, which Node 22's close waits for.
        for (const session of sessions) {
          session.close();
        }
        server.close(() => resolve());
      }),
  );
}

function write(dir: string, files: Record<string, string>): string {
  const root = path.join(tmp, dir);
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, file)), {recursive: true});
    writeFileSync(path.join(root, file), text);
  }
  return root;
}

const home = write('home', {
  'greet/PROMPT.md': 'Greet ${name} in ${card}.\n',
  'greet/tau.json': JSON.stringify({
    description: 'Write a greeting card.',
    files: {card: {kind: 'file', mode: 'out', description: 'The card.'}},
    args: {
      type: 'object',
      properties: {name: {type: 'string'}},
      required: ['name'],
    },
    backends: {some: {image: 'cards'}},
  }),
  'call.json': JSON.stringify({files: {card: 'card.txt'}, args: {name: 'Ana'}}),
});

/**
 * Runs `argv` in the caller's folder, with the dummy backend, its state under
 * the test directory; gives its exit code and output.
 */
async function tau(
  argv: readonly string[],
  stdin = '',
): Promise<{code: number; stdout: string; stderr: string}> {
  let stdout = '';
  let stderr = '';
  const context: CliContext = {
    cwd: home,
    env: {
      TAU_STATE_DIR: path.join(tmp, 'state'),
      TAU_CONFIG: path.join(tmp, 'no-config.yaml'),
    },
    stdin: (async function* () {
      yield stdin;
    })(),
    stdout: text => void (stdout += text),
    stderr: text => void (stderr += text),
  };
  return {code: await main(argv, context), stdout, stderr};
}

test('tau check and tau describe read a tau, and check a call of it, without running it', async () => {
  assert.deepEqual(await tau(['check', 'greet']), {
    code: 0,
    stdout: `${home}/greet: a tau\n`,
    stderr: '',
  });
  assert.deepEqual(await tau(['check', 'greet', '--call', 'call.json']), {
    code: 0,
    stdout: `${home}/greet: the call fits the tau\n`,
    stderr: '',
  });
  const unfit = await tau([
    'check',
    'greet',
    '--call-json',
    '{"files": {"card": "card.txt"}}',
  ]);
  assert.equal(unfit.code, 3);
  assert.match(
    unfit.stderr,
    /^tau: the call does not fit the tau:\n {2}args: must have required property 'name'\n$/u,
  );
  const described = await tau(['describe', 'greet']);
  assert.deepEqual(JSON.parse(described.stdout), {
    dir: `${home}/greet`,
    description: 'Write a greeting card.',
    files: {card: {kind: 'file', mode: 'out', description: 'The card.'}},
    args: {
      type: 'object',
      properties: {name: {type: 'string'}},
      required: ['name'],
    },
    skills: [],
    backends: {some: {image: 'cards'}},
  });
});

test('tau run runs a tau through the dummy adaptor, whose backend echoes the prompt it rendered and leaves what the call asks', async () => {
  const {code, stdout, stderr} = await tau(
    ['run', 'greet', '--call', '-'],
    readFileSync(path.join(home, 'call.json'), 'utf8'),
  );
  assert.equal(stderr, '');
  assert.equal(code, 0);
  const {ok, text} = JSON.parse(stdout) as {ok: boolean; text: string};
  assert.equal(ok, true);
  assert.match(text, /^Greet Ana in \S+\/card\/card\.txt\.\n$/u);
  assert.equal(readFileSync(path.join(home, 'card.txt'), 'utf8'), '');
});

test("tau start gives a run's id, which later commands finish, as often as asked, putting the outputs they are given pairs for, and release; finish --release does both", async () => {
  const started = await tau(['start', 'greet', 'name=Ana']);
  assert.equal(started.code, 0);
  const run = started.stdout.trim();
  assert.match(run, /^dummy:[0-9a-f-]+$/u);
  const second = (
    await tau(['start', 'greet', '--call', 'call.json'])
  ).stdout.trim();
  const finished = await tau(['finish', run, 'card=later/card.txt']);
  assert.equal(
    finished.stderr,
    'tau: the targets do not fit:\n  card: cannot go in ' +
      path.join(home, 'later') +
      ', which does not exist\n',
  );
  mkdirSync(path.join(home, 'later'));
  const again = await tau(['finish', run, 'card=later/card.txt']);
  assert.equal(again.code, 0);
  assert.equal(JSON.parse(again.stdout).ok, true);
  assert.equal(readFileSync(path.join(home, 'later', 'card.txt'), 'utf8'), '');
  assert.equal((await tau(['finish', run])).code, 0);
  assert.deepEqual(await tau(['release', run]), {
    code: 0,
    stdout: '',
    stderr: '',
  });
  assert.deepEqual(await tau(['finish', run]), {
    code: 3,
    stdout: '',
    stderr: `tau: no run ${run.slice('dummy:'.length)}\n`,
  });
  assert.equal(
    (await tau(['finish', second, 'card=second.txt', '--release'])).code,
    0,
  );
  assert.equal(readFileSync(path.join(home, 'second.txt'), 'utf8'), '');
  assert.equal((await tau(['status', second])).code, 3);
});

test('a call is given as pairs, a declared file its path, or its paths, an arg a string or JSON, over the JSON of a call', async () => {
  const pairs = write('pairs', {
    'sort/PROMPT.md':
      'Sort ${notes} into ${out}, ${count} at most, as ${style}.\n',
    'sort/tau.json': JSON.stringify({
      files: {
        notes: {mode: 'in', description: 'What to sort.'},
        out: {kind: 'file', mode: 'out', description: 'Sorted.'},
      },
      args: {
        type: 'object',
        properties: {count: {type: 'integer'}, style: {type: 'string'}},
        required: ['count'],
      },
    }),
    'a.md': 'a\n',
    'b.md': 'b\n',
    'call.json': JSON.stringify({
      files: {notes: 'a.md', out: 'old.txt'},
      args: {count: 1, style: 'plain'},
    }),
  });
  const at = async (argv: readonly string[]) => {
    let stdout = '';
    let stderr = '';
    const code = await main(argv, {
      cwd: pairs,
      env: {
        TAU_STATE_DIR: path.join(tmp, 'state'),
        TAU_CONFIG: path.join(tmp, 'no-config.yaml'),
      },
      stdin: (async function* () {})(),
      stdout: text => void (stdout += text),
      stderr: text => void (stderr += text),
    });
    return {code, stdout, stderr};
  };
  const ran = await at([
    'run',
    'sort',
    'notes=a.md',
    'notes=b.md',
    'out=sorted.txt',
    'count:=3',
    'style=terse, as in ${notes}/a.md',
    '--text',
  ]);
  assert.deepEqual(
    {...ran, stdout: ran.stdout.replaceAll(/\S+?\/(notes|out)\//gu, '<$1>/')},
    {
      code: 0,
      stdout:
        'Sort <notes>/notes into <out>/sorted.txt, 3 at most, as terse, as in <notes>/notes/a.md.\n',
      stderr: '',
    },
  );
  assert.equal(readFileSync(path.join(pairs, 'sorted.txt'), 'utf8'), '');
  // The pairs replace what the call's JSON gives their names.
  const over = await at(['run', 'sort', '--call', 'call.json', 'out=new.txt']);
  assert.equal(over.code, 0);
  assert.match(
    JSON.parse(over.stdout).text,
    /new\.txt, 1 at most, as plain\.$/mu,
  );
  // A string where the schema asks a number is the call's, refused.
  const unfit = await at(['check', 'sort', 'notes=a.md', 'out=x', 'count=3']);
  assert.equal(unfit.code, 3);
  assert.match(unfit.stderr, /args\.count: must be integer/u);
  for (const argv of [
    ['run', 'sort', 'notes=a.md', 'out=x', 'count:=1', 'count:=2'],
    ['run', 'sort', 'count:=nope'],
    ['run', 'sort', '=a'],
  ]) {
    const refused = await at(argv);
    assert.equal(refused.code, 2, argv.join(' '));
    assert.match(refused.stderr, /usage: tau check/u);
  }
});

test('tau usage shows how to run a tau, its files and its top-level args as pairs', async () => {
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
});

test('tau status, result and trace look into a run without waiting for it; --trace writes its trace as run and finish finish it', async () => {
  const run = (
    await tau(['start', 'greet', '--call', 'call.json'])
  ).stdout.trim();
  assert.deepEqual(JSON.parse((await tau(['status', run])).stdout), {
    state: 'ended',
    result: 1,
    ok: true,
  });
  const result = await tau(['result', run]);
  assert.equal(result.code, 0);
  assert.deepEqual(
    {...JSON.parse(result.stdout), text: ''},
    {result: 1, ok: true, text: ''},
  );
  const traced = await tau(['trace', run]);
  assert.equal(traced.code, 0);
  const lines = traced.stdout
    .trimEnd()
    .split('\n')
    .map(line => JSON.parse(line) as {type?: string});
  assert.deepEqual(lines[0], {format: 'tau-dummy'});
  assert.deepEqual(
    lines.slice(1).map(event => event.type),
    ['admitted', 'rendered', 'ended'],
  );
  assert.equal(
    (await tau(['finish', run, '--release', '--trace', 'traces/wait.jsonl']))
      .code,
    0,
  );
  assert.equal(
    readFileSync(path.join(home, 'traces', 'wait.jsonl'), 'utf8'),
    traced.stdout,
  );
  assert.deepEqual(await tau(['status', run]), {
    code: 3,
    stdout: '',
    stderr: `tau: no run ${run.slice('dummy:'.length)}\n`,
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
    /^\{"format":"tau-dummy"\}\n\{"type":"admitted",/u,
  );
});

test('a wire adaptor is chosen by name, among those the command is given', async () => {
  const unknown = await tau([
    'run',
    'greet',
    '--call',
    'call.json',
    '--adaptor',
    'elsewhere',
  ]);
  assert.equal(unknown.code, 3);
  assert.equal(
    unknown.stderr,
    'tau: no wire adaptor "elsewhere"; there are dummy, fleet, rpc\n',
  );
  let stdout = '';
  const context: CliContext = {
    cwd: home,
    env: {
      TAU_STATE_DIR: path.join(tmp, 'state'),
      TAU_CONFIG: path.join(tmp, 'no-config.yaml'),
      TAU_ADAPTOR: 'quiet',
    },
    stdin: (async function* () {})(),
    stdout: text => void (stdout += text),
    stderr: () => {},
    adaptors: {
      quiet: createDummyAdaptor({
        spool: path.join(tmp, 'quiet'),
        agent: async ({placed}) => (
          writeFileSync(placed.places.card as string, 'Hi.\n'),
          {ok: true, text: ''}
        ),
      }),
    },
  };
  assert.equal(await main(['run', 'greet', '--call', 'call.json'], context), 0);
  assert.deepEqual(JSON.parse(stdout), {result: 1, ok: true, text: ''});
  assert.equal(readFileSync(path.join(home, 'card.txt'), 'utf8'), 'Hi.\n');
});

test('tau run --adaptor rpc runs on the backend at $TAU_RPC_SOCKET, below $TAU_RPC_PATH, telling it the working directory', async () => {
  const backend = new FakeBackend(
    async placed => (
      writeFileSync(placed.places.card as string, 'From the backend.\n'),
      {ok: true, text: 'Sent.'}
    ),
  );
  const socket = path.join(tmp, 'backend.sock');
  await serve(backend, socket, '/services/tau');
  let stdout = '';
  const context: CliContext = {
    cwd: home,
    env: {
      TAU_STATE_DIR: path.join(tmp, 'state'),
      TAU_CONFIG: path.join(tmp, 'no-config.yaml'),
      TAU_RPC_SOCKET: socket,
      TAU_RPC_PATH: '/services/tau',
    },
    stdin: (async function* () {})(),
    stdout: text => void (stdout += text),
    stderr: () => {},
  };
  assert.equal(
    await main(
      ['run', 'greet', '--call', 'call.json', '--adaptor', 'rpc'],
      context,
    ),
    0,
  );
  assert.deepEqual(JSON.parse(stdout), {
    result: 1,
    ok: true,
    text: 'Sent.',
  });
  assert.equal(
    readFileSync(path.join(home, 'card.txt'), 'utf8'),
    'From the backend.\n',
  );
  assert.deepEqual(backend.submitted, [{title: 'greet', project: home}]);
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
  const backend = new FakeBackend(
    async placed => (
      writeFileSync(placed.places.card as string, 'Configured.\n'),
      {ok: true, text: 'Sent.'}
    ),
  );
  const configDir = write('config', {
    'config.yaml':
      '# Runs go to the backend.\nadaptor: rpc\nadaptors:\n  rpc:\n    socket: sockets/tau.sock\n    path: /services/tau\n',
  });
  mkdirSync(path.join(configDir, 'sockets'));
  await serve(
    backend,
    path.join(configDir, 'sockets', 'tau.sock'),
    '/services/tau',
  );
  const run = async (
    env: CliContext['env'],
    argv: readonly string[] = [],
  ): Promise<number> =>
    main(['run', 'greet', '--call', 'call.json', ...argv], {
      cwd: home,
      env: {
        TAU_STATE_DIR: path.join(tmp, 'state'),
        TAU_CONFIG: path.join(configDir, 'config.yaml'),
        ...env,
      },
      stdin: (async function* () {})(),
      stdout: () => {},
      stderr: () => {},
    });
  assert.equal(await run({}), 0);
  assert.equal(
    readFileSync(path.join(home, 'card.txt'), 'utf8'),
    'Configured.\n',
  );
  assert.equal(backend.submitted.length, 1);
  // --adaptor, and $TAU_ADAPTOR, before the config's adaptor.
  assert.equal(await run({}, ['--adaptor', 'dummy']), 0);
  assert.equal(await run({TAU_ADAPTOR: 'dummy'}), 0);
  assert.equal(backend.submitted.length, 1);
  // $TAU_RPC_SOCKET before the config's socket.
  assert.equal(await run({TAU_RPC_SOCKET: path.join(tmp, 'nothing.sock')}), 3);
  assert.equal(backend.submitted.length, 1);
});

test('a config file that is not one fails the command, saying where and why', async () => {
  const cases: Array<[string, RegExp]> = [
    [
      'adaptor: rpc\npath: x\n',
      /config\.yaml: it has no "path"; it has adaptor, adaptors\n$/u,
    ],
    [
      'adaptors:\n  dummy: {}\n',
      /config\.yaml: adaptors has no "dummy"; it has rpc\n$/u,
    ],
    [
      'adaptors:\n  rpc: { socket: 3 }\n',
      /config\.yaml: adaptors\.rpc\.socket is not a path\n$/u,
    ],
    [
      'adaptors:\n  rpc: { socket: s.sock, path: services/tau }\n',
      /config\.yaml: adaptors\.rpc\.path is not a path from the root, such as \/services\/tau\n$/u,
    ],
    ['adaptor: [rpc]\n', /config\.yaml: adaptor is not a name\n$/u],
    ['- rpc\n', /config\.yaml: it is not a mapping\n$/u],
    ['adaptor: : :\n', /config\.yaml: /u],
  ];
  for (const [text, expected] of cases) {
    const dir = write('broken', {'config.yaml': text});
    let stderr = '';
    const code = await main(['check', 'greet'], {
      cwd: home,
      env: {
        TAU_STATE_DIR: path.join(tmp, 'state'),
        TAU_CONFIG: path.join(dir, 'config.yaml'),
      },
      stdin: (async function* () {})(),
      stdout: () => {},
      stderr: text => void (stderr += text),
    });
    assert.equal(code, 3, text);
    assert.match(stderr, expected, text);
    assert.ok(
      stderr.startsWith(`tau: the config ${dir}/config.yaml: `),
      stderr,
    );
  }
});

test('a config file is found in $XDG_CONFIG_HOME, and an empty one says nothing', async () => {
  const xdg = write('xdg', {'tau/config.yaml': ''});
  let stdout = '';
  const code = await main(['run', 'greet', '--call', 'call.json'], {
    cwd: home,
    env: {TAU_STATE_DIR: path.join(tmp, 'state'), XDG_CONFIG_HOME: xdg},
    stdin: (async function* () {})(),
    stdout: text => void (stdout += text),
    stderr: () => {},
  });
  assert.equal(code, 0);
  assert.match(JSON.parse(stdout).text, /^Greet Ana in /u);
  writeFileSync(path.join(xdg, 'tau', 'config.yaml'), 'adaptor: elsewhere\n');
  let stderr = '';
  assert.equal(
    await main(['run', 'greet', '--call', 'call.json'], {
      cwd: home,
      env: {TAU_STATE_DIR: path.join(tmp, 'state'), XDG_CONFIG_HOME: xdg},
      stdin: (async function* () {})(),
      stdout: () => {},
      stderr: text => void (stderr += text),
    }),
    3,
  );
  assert.equal(
    stderr,
    'tau: no wire adaptor "elsewhere"; there are dummy, fleet, rpc\n',
  );
});

test('a command line that is not one gives the usage', async () => {
  for (const argv of [
    [],
    ['run'],
    ['frobnicate', 'x'],
    ['run', 'a', 'b'],
    ['run', 'greet', '--nope'],
    ['status', 'dummy:1', '--trace', 't.jsonl'],
    ['status', 'dummy:1', 'a=b'],
    ['finish', 'dummy:1', 'a:="b"'],
  ]) {
    const {code, stderr} = await tau(argv);
    assert.equal(code, 2, argv.join(' '));
    assert.match(stderr, /usage: tau check/u);
  }
  assert.match((await tau(['--help'])).stdout, /^usage: tau check/u);
});

test('an interrupted command exits with 130, tau run releasing its run', async () => {
  const released: string[] = [];
  const held: WireAdaptor = {
    submit: async () => 'held-1',
    status: async (_id, signal) => {
      signal?.throwIfAborted();
      return {state: 'running'};
    },
    result: () => Promise.reject(new Error('no result yet')),
    trace: async () => ({format: 'held', events: []}),
    release: async id => void released.push(id),
  };
  const interrupt = new AbortController();
  let stderr = '';
  const running = main(
    ['run', 'greet', '--call', 'call.json', '--adaptor', 'held'],
    {
      cwd: home,
      env: {
        TAU_STATE_DIR: path.join(tmp, 'state'),
        TAU_CONFIG: path.join(tmp, 'no-config.yaml'),
      },
      stdin: (async function* () {})(),
      stdout: () => {},
      stderr: text => void (stderr += text),
      adaptors: {held},
      signal: interrupt.signal,
    },
  );
  setTimeout(() => interrupt.abort(new Error('interrupted by SIGINT')), 50);
  assert.equal(await running, 130);
  assert.equal(stderr, 'tau: interrupted by SIGINT\n');
  assert.deepEqual(released, ['held-1']);
});

test('the command keeps no record of a run, so it runs, starts and finishes where the state directory cannot be written', async () => {
  const plain = write('plain', {'hi/PROMPT.md': 'Say hi.\n', state: ''});
  const released: string[] = [];
  const done: WireAdaptor = {
    submit: async () => 'done-1',
    status: async () => ({state: 'ended', result: 1, ok: true}),
    result: async () => ({
      result: 1,
      report: {ok: true, text: 'Hi.', outputs: {}},
    }),
    trace: async () => ({format: 'done', events: []}),
    release: async id => void released.push(id),
  };
  const at = async (argv: readonly string[]) => {
    let stdout = '';
    const code = await main(argv, {
      cwd: plain,
      // A file, where the state directory would be.
      env: {
        TAU_STATE_DIR: path.join(plain, 'state'),
        TAU_CONFIG: path.join(tmp, 'no-config.yaml'),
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

test("tau exec runs a node program, its imports of @sleepymug/tau finding the command's, wherever it is, with its args, and exits as it exits", () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'tau-exec-'));
  after(() => rmSync(dir, {recursive: true, force: true}));
  writeFileSync(
    path.join(dir, 'program.mts'),
    [
      'import {readCall} from "@sleepymug/tau";',
      'import {loadTau} from "@sleepymug/tau/core";',
      'const call: {args: {n: number}} = {args: {n: 1}};',
      'console.log(typeof loadTau, JSON.stringify(readCall(call)), process.argv.slice(2).join(" "));',
      'process.exit(7);',
      '',
    ].join('\n'),
  );
  const {status, stdout, stderr} = spawnSync(
    process.execPath,
    [
      fileURLToPath(new URL('./main.js', import.meta.url)),
      'exec',
      'program.mts',
      'a',
      '--b',
    ],
    {cwd: dir, encoding: 'utf8'},
  );
  assert.equal(stderr, '');
  assert.equal(stdout, 'function {"files":{},"args":{"n":1}} a --b\n');
  assert.equal(status, 7);
});
