import assert from 'node:assert/strict';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import {createServer, type ServerHttp2Session} from 'node:http2';
import os from 'node:os';
import path from 'node:path';
import {after, test} from 'node:test';
import {
  Code,
  ConnectError,
  createClient as connectClient,
  createRouterTransport,
  type Transport,
} from '@connectrpc/connect';
import {connectNodeAdapter} from '@connectrpc/connect-node';
import type {Agent} from '@sleepymug/arun';
import {packCall} from '@sleepymug/arun/wire-tar';
import {createClient} from '../client/client.js';
import {packTau} from '../format/bundle.js';
import {loadTau} from '../format/tau.js';
import {FAKE_TRACE, FakeBackend} from './fake-backend.test.util.js';
import {
  createFleetAdaptor,
  createRpcAdaptor,
  defaultRpcPlace,
  Registry,
  routes,
  rpcTransport,
  type TauBackend,
  Taus,
} from './index.js';

const tmp = mkdtempSync(path.join(os.tmpdir(), 'tau-rpc-'));
after(() => rmSync(tmp, {recursive: true, force: true}));

function write(dir: string, files: Record<string, string>): string {
  const root = path.join(tmp, dir);
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, file)), {recursive: true});
    writeFileSync(path.join(root, file), text);
  }
  return root;
}

const METADATA = {
  description: 'Write a greeting card.',
  files: {
    style: {kind: 'file', mode: 'in', description: 'How.'},
    card: {kind: 'file', mode: 'out', description: 'The card.'},
  },
  args: {
    type: 'object',
    properties: {name: {type: 'string'}},
    required: ['name'],
  },
} as const;

const TAU = write('greet', {
  'PROMPT.md': 'Greet ${name} in ${card}, as ${style} says.\n',
  'tau.json': JSON.stringify(METADATA),
});

/** The TAU's description, as the agent `name`. */
function greet(name: string): Agent {
  const agent: Agent = {name, ...METADATA};
  return agent;
}

/** A caller's folder, with its style. */
function home(dir: string): string {
  return write(dir, {'style.md': 'warmly\n'});
}

const CALL = {
  files: {style: 'style.md', card: 'card.txt'},
  args: {name: 'Ana'},
};

/**
 * A backend whose agent writes the card from the style, and says how many
 * times it was asked to.
 */
function writer(): FakeBackend {
  let written = 0;
  return new FakeBackend(async (placed, rendered) => {
    const style = readFileSync(placed.places.style as string, 'utf8');
    writeFileSync(
      placed.places.card as string,
      `Hello, ${rendered.args.name as string}, ${style.trim()}. (${++written})\n`,
    );
    return {ok: true, text: `Wrote ${written}.`};
  }, tmp);
}

/** `backend`'s routes in this process. */
function loopback(backend: TauBackend): Transport {
  return createRouterTransport(routes(() => backend));
}

/**
 * `backend`'s routes served on a socket of the test's, below `prefix`, if
 * any, closed after the tests.
 */
async function listening(
  backend: TauBackend,
  prefix = '',
): Promise<{socket: string; path?: string}> {
  const socket = path.join(tmp, `${Math.random().toString(36).slice(2)}.sock`);
  const server = createServer(
    connectNodeAdapter({
      routes: routes(() => backend),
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
  return prefix === '' ? {socket} : {socket, path: prefix};
}

function clientOf(transport: Transport, project?: string) {
  return createClient({
    adaptors: {
      rpc: createRpcAdaptor({
        transport,
        ...(project === undefined ? {} : {project}),
      }),
    },
  });
}

/** Whether `error` is the backend's refusal, `message`, with its `code`. */
function refused(message: string, code: Code) {
  return (error: Error): boolean => {
    assert.equal(error.message, message);
    assert.ok(error.cause instanceof ConnectError);
    assert.equal(error.cause.code, code);
    return true;
  };
}

for (const [name, transport] of [
  [
    'in this process',
    (backend: TauBackend) => Promise.resolve(loopback(backend)),
  ],
  [
    'on a socket, below a path',
    async (backend: TauBackend) =>
      rpcTransport(await listening(backend, '/services/tau')),
  ],
  [
    'on a socket, at its root',
    async (backend: TauBackend) => rpcTransport(await listening(backend)),
  ],
] as const) {
  test(`a run of a TAU goes to the backend ${name}, the TAU with its call, and its outputs come back to the caller's paths`, async () => {
    const caller = home(`home-${name.replaceAll(/\W+/gu, '-')}`);
    const backend = writer();
    const client = clientOf(await transport(backend), caller);
    const run = await client.start({tau: TAU}, CALL, {cwd: caller});
    assert.match(run.id, /^rpc:session-[0-9a-f-]+$/u);
    const id = run.id.slice('rpc:'.length);
    // The backend is told the name the TAU is described by, and where its
    // caller is; never the caller's paths.
    assert.deepEqual(backend.submitted, [
      {agent: 'greet', project: caller, brought: true},
    ]);
    assert.deepEqual(await run.finish(), {
      result: 1,
      ok: true,
      text: 'Wrote 1.',
    });
    assert.equal(
      readFileSync(path.join(caller, 'card.txt'), 'utf8'),
      'Hello, Ana, warmly. (1)\n',
    );
    const places = backend.places(id);
    assert.deepEqual(await run.trace(), {
      format: FAKE_TRACE,
      events: [
        {
          type: 'rendered',
          prompt: `Greet Ana in ${places.card}, as ${places.style} says.\n`,
        },
        {type: 'ended', ok: true, text: 'Wrote 1.'},
      ],
    });
    // A run of a TAU the call brought is a run as any other of the backend's.
    assert.deepEqual(await client.runs(), [
      {
        id: run.id,
        agent: 'greet',
        status: {state: 'ended', result: 1, ok: true},
      },
    ]);
    assert.deepEqual(await client.agents(), []);
    await run.release();
    assert.deepEqual(backend.released, [id]);
    assert.deepEqual(await client.runs(), []);
  });
}

test('a TAU registered with the backend is its agent of a name, listed, described and run by it, until it is unregistered', async () => {
  const caller = home('home-registered');
  const backend = writer();
  const client = clientOf(
    rpcTransport(await listening(backend, '/services/tau')),
    caller,
  );
  assert.deepEqual(await client.register(TAU), greet('greet'));
  assert.deepEqual(await client.register(TAU, {name: 'hello'}), greet('hello'));
  assert.deepEqual(await client.agents(), [greet('greet'), greet('hello')]);
  assert.deepEqual(await client.describe('hello'), greet('hello'));
  assert.deepEqual(await client.run('hello', CALL, {cwd: caller}), {
    result: 1,
    ok: true,
    text: 'Wrote 1.',
  });
  assert.equal(
    readFileSync(path.join(caller, 'card.txt'), 'utf8'),
    'Hello, Ana, warmly. (1)\n',
  );
  // Run by name, the TAU does not go with the call.
  assert.deepEqual(backend.submitted, [
    {agent: 'hello', project: caller, brought: false},
  ]);

  // Registered again by a name, a TAU replaces the one before.
  const terse = write('terse', {
    'PROMPT.md': 'Greet ${name}.\n',
    'tau.json': JSON.stringify({
      description: 'Write a terse card.',
      files: METADATA.files,
      args: METADATA.args,
    }),
  });
  await client.register(terse, {name: 'hello'});
  assert.equal(
    (await client.describe('hello')).description,
    'Write a terse card.',
  );

  await client.unregister('hello');
  assert.deepEqual(await client.agents(), [greet('greet')]);
  await assert.rejects(
    client.describe('hello'),
    refused('no agent hello', Code.NotFound),
  );
  await assert.rejects(
    client.unregister('hello'),
    refused('no agent hello', Code.NotFound),
  );
});

test("the routes refuse a TAU's request that is not one before the backend sees it", async () => {
  const backend = writer();
  const transport = loopback(backend);
  const pattern = '^[A-Za-z0-9][A-Za-z0-9._-]*$';
  const invalid = (message: string) => (error: ConnectError) => {
    assert.equal(error.code, Code.InvalidArgument);
    assert.equal(error.rawMessage, message);
    return true;
  };
  type Request =
    | {case: 'start'; value: {agent: string; project?: string}}
    | {case: 'tau'; value: Uint8Array}
    | {case: 'call'; value: Uint8Array};
  const taus = connectClient(Taus, transport);
  const submit = (requests: AsyncIterable<Request> | Request[]) =>
    taus.submit(
      (async function* () {
        for await (const request of requests) {
          yield {request};
        }
      })(),
    );
  const start: Request = {case: 'start', value: {agent: 'greet'}};
  await assert.rejects(
    submit([{case: 'tau', value: new Uint8Array(512)}]),
    invalid('a submit starts with the agent it runs'),
  );
  await assert.rejects(
    submit([{case: 'start', value: {agent: '../greet'}}]),
    invalid(`"../greet" is not an agent's name, which matches ${pattern}`),
  );
  await assert.rejects(
    submit([{case: 'start', value: {agent: 'greet', project: 'home/ana'}}]),
    invalid("a submit's project is an absolute path, if anything"),
  );
  assert.deepEqual(backend.submitted, []);
  await assert.rejects(
    submit([start, start]),
    invalid('a submit names its agent once'),
  );

  // The TAU, then the call, whole, then the TAU again.
  const caller = home('home-order');
  const job = {
    agent: 'greet',
    envelope: {
      files: {
        style: {mode: 'in', kind: 'file', base: 'style.md'},
        card: {mode: 'out', kind: 'file', base: 'card.txt'},
      },
      args: {name: 'Ana'},
    },
    inputs: {style: path.join(caller, 'style.md')},
  } as const;
  async function* ordered(): AsyncGenerator<Request> {
    yield start;
    for await (const chunk of packTau(loadTau(TAU))) {
      yield {case: 'tau', value: chunk};
    }
    for await (const chunk of packCall(job)) {
      yield {case: 'call', value: chunk};
    }
    yield {case: 'tau', value: new Uint8Array(512)};
  }
  await assert.rejects(
    submit(ordered()),
    invalid('a submit carries the TAU before the call'),
  );

  const registry = connectClient(Registry, transport);
  await assert.rejects(
    registry.register(
      (async function* () {
        yield {request: {case: 'tau' as const, value: new Uint8Array(512)}};
      })(),
    ),
    invalid('a register starts with the name of the agent'),
  );
  await assert.rejects(
    registry.unregister({name: ''}),
    invalid(`"" is not an agent's name, which matches ${pattern}`),
  );
});

test('the backend serving a TAU is the one its context gives, as by who calls', async () => {
  const caller = home('home-who');
  const backends = new Map<string, FakeBackend>([
    ['ana', writer()],
    ['bo', writer()],
  ]);
  const transport = createRouterTransport(
    routes(
      async context =>
        backends.get(context.requestHeader.get('x-who') ?? '') as FakeBackend,
    ),
    {
      transport: {
        interceptors: [
          next => request => {
            request.header.set('x-who', 'bo');
            return next(request);
          },
        ],
      },
    },
  );
  const client = clientOf(transport);
  await client.run({tau: TAU}, CALL, {cwd: caller});
  await client.register(TAU);
  assert.deepEqual(backends.get('ana')?.submitted, []);
  assert.deepEqual(await backends.get('ana')?.agents(), []);
  assert.equal(backends.get('bo')?.submitted.length, 1);
  assert.deepEqual(await backends.get('bo')?.agents(), [greet('greet')]);
});

test('the fleet adaptor reaches the backend as fleet\'s service "tau"', async () => {
  const caller = home('home-fleet');
  const backend = writer();
  const {socket} = await listening(backend, '/services/tau');
  const before = process.env.FLEET_SERVICES_SOCKET;
  process.env.FLEET_SERVICES_SOCKET = socket;
  after(() => {
    if (before === undefined) {
      delete process.env.FLEET_SERVICES_SOCKET;
    } else {
      process.env.FLEET_SERVICES_SOCKET = before;
    }
  });
  const client = createClient({
    adaptors: {fleet: createFleetAdaptor({project: caller})},
  });
  assert.deepEqual(await client.register(TAU), greet('greet'));
  assert.deepEqual(await client.agents(), [greet('greet')]);
  const result = await client.run({tau: TAU}, CALL, {cwd: caller});
  assert.deepEqual(result, {result: 1, ok: true, text: 'Wrote 1.'});
  assert.equal(
    readFileSync(path.join(caller, 'card.txt'), 'utf8'),
    'Hello, Ana, warmly. (1)\n',
  );
  assert.deepEqual(backend.submitted, [
    {agent: 'greet', project: caller, brought: true},
  ]);
  assert.equal(backend.released.length, 1);
});

test("the backend's place is $TAU_RPC_SOCKET, and the path its calls go below $TAU_RPC_PATH", () => {
  assert.equal(defaultRpcPlace({}), undefined);
  assert.equal(
    defaultRpcPlace({TAU_RPC_SOCKET: ' ', TAU_RPC_PATH: '/a'}),
    undefined,
  );
  assert.deepEqual(defaultRpcPlace({TAU_RPC_SOCKET: '/run/backend.sock'}), {
    socket: '/run/backend.sock',
  });
  assert.deepEqual(
    defaultRpcPlace({TAU_RPC_SOCKET: '/s.sock', TAU_RPC_PATH: ' '}),
    {socket: '/s.sock'},
  );
  assert.deepEqual(
    defaultRpcPlace({TAU_RPC_SOCKET: '/s.sock', TAU_RPC_PATH: '/services/tau'}),
    {socket: '/s.sock', path: '/services/tau'},
  );
});
