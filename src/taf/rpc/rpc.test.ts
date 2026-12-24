import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import path from 'node:path';
import {test} from 'node:test';
import {
  Code,
  type ConnectError,
  createClient as connectClient,
  createRouterTransport,
  type Transport,
} from '@connectrpc/connect';
import {createClient, type TauClient} from '../../client/index.js';
import {
  CALL,
  FAKE_TRACE,
  home as homeAt,
} from '../../rpc/fake-backend.test.util.js';
import {createRpcAdaptor, rpcTransport} from '../../rpc/index.js';
import {
  refused,
  serveRoutes,
  testDir,
  writeFiles,
} from '../../rpc/serve.test.util.js';
import {packCall} from '../../wire-tar/index.js';
import {createTafClient, type TafClient} from '../client/index.js';
import {packTaf} from '../format/bundle.js';
import {loadTaf} from '../format/taf.js';
import {
  type FakeTafBackend,
  greet,
  greetTaf,
  METADATA,
  writer as writerAt,
} from './fake-backend.test.util.js';
import {
  createTafRpcAdaptor,
  Registry,
  routes,
  type TafBackend,
  Tafs,
} from './index.js';

const tmp = testDir('tau-taf-rpc-');

const TAF = greetTaf(path.join(tmp, 'greet'));

/** A caller's folder, with its style. */
function home(dir: string): string {
  return homeAt(path.join(tmp, dir));
}

/**
 * A runner whose agent writes the card from the style, and says how many
 * times it was asked to.
 */
function writer(): FakeTafBackend {
  return writerAt(tmp);
}

/** `backend`'s routes in this process. */
function loopback(backend: TafBackend): Transport {
  return createRouterTransport(routes(() => backend));
}

/**
 * `backend`'s routes served on a socket of the test's, below `prefix`, if
 * any.
 */
async function listening(backend: TafBackend, prefix = ''): Promise<Transport> {
  const socket = path.join(tmp, `${Math.random().toString(36).slice(2)}.sock`);
  return rpcTransport(
    await serveRoutes(
      socket,
      routes(() => backend),
      prefix,
    ),
  );
}

/** tau's client of the backend at `transport`, and the TAF client on it. */
function clientsOf(
  transport: Transport,
  project?: string,
): {client: TauClient; tafs: TafClient} {
  const options = project === undefined ? {transport} : {transport, project};
  const client = createClient({adaptors: {rpc: createRpcAdaptor(options)}});
  return {
    client,
    tafs: createTafClient({
      client,
      adaptors: {rpc: createTafRpcAdaptor(options)},
    }),
  };
}

for (const [name, transport] of [
  [
    'in this process',
    (backend: TafBackend) => Promise.resolve(loopback(backend)),
  ],
  [
    'on a socket, below a path',
    (backend: TafBackend) => listening(backend, '/services/taf'),
  ],
  ['on a socket, at its root', (backend: TafBackend) => listening(backend)],
] as const) {
  test(`a run of a TAF goes to the backend ${name}, the TAF with its call, and its outputs come back to the caller's paths`, async () => {
    const caller = home(`home-${name.replaceAll(/\W+/gu, '-')}`);
    const backend = writer();
    const {client, tafs} = clientsOf(await transport(backend), caller);
    const run = await tafs.start(TAF, CALL, {cwd: caller});
    assert.match(run.id, /^rpc:session-[0-9a-f-]+$/u);
    const id = run.id.slice('rpc:'.length);
    // The backend is told the name the TAF is described by, and where its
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
    // A run of a TAF the call brought is a run as any other of the backend's.
    assert.deepEqual(await client.runs(), {
      runs: [
        {
          id: run.id,
          agent: 'greet',
          status: {state: 'ended', result: 1, ok: true},
        },
      ],
      missing: [],
    });
    assert.deepEqual(await client.agents(), {agents: [], missing: []});
    await run.release();
    assert.deepEqual(backend.released, [id]);
    assert.deepEqual(await client.runs(), {runs: [], missing: []});
  });
}

test('a TAF registered with the backend is its agent of a name, listed, described and run by it, until it is unregistered', async () => {
  const caller = home('home-registered');
  const backend = writer();
  const {client, tafs} = clientsOf(
    await listening(backend, '/services/taf'),
    caller,
  );
  assert.deepEqual(await tafs.register(TAF), greet('greet'));
  assert.deepEqual(await tafs.register(TAF, {name: 'hello'}), greet('hello'));
  assert.deepEqual(await client.agents(), {
    agents: [greet('greet'), greet('hello')],
    missing: [],
  });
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
  // Run by name, the TAF does not go with the call.
  assert.deepEqual(backend.submitted, [
    {agent: 'hello', project: caller, brought: false},
  ]);

  // Registered again by a name, a TAF replaces the one before.
  const terse = writeFiles(path.join(tmp, 'terse'), {
    'PROMPT.md': 'Greet ${name}.\n',
    'taf.json': JSON.stringify({
      description: 'Write a terse card.',
      files: METADATA.files,
      args: METADATA.args,
    }),
  });
  await tafs.register(terse, {name: 'hello'});
  assert.equal(
    (await client.describe('hello')).description,
    'Write a terse card.',
  );

  await tafs.unregister('hello');
  assert.deepEqual(await client.agents(), {
    agents: [greet('greet')],
    missing: [],
  });
  await assert.rejects(
    client.describe('hello'),
    refused('no agent hello', Code.NotFound),
  );
  await assert.rejects(
    tafs.unregister('hello'),
    refused('no agent hello', Code.NotFound),
  );
});

test("the routes refuse a TAF's request that is not one before the backend sees it", async () => {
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
    | {case: 'taf'; value: Uint8Array}
    | {case: 'call'; value: Uint8Array};
  const tafs = connectClient(Tafs, transport);
  const submit = (requests: AsyncIterable<Request> | Request[]) =>
    tafs.submit(
      (async function* () {
        for await (const request of requests) {
          yield {request};
        }
      })(),
    );
  const start: Request = {case: 'start', value: {agent: 'greet'}};
  await assert.rejects(
    submit([{case: 'taf', value: new Uint8Array(512)}]),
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

  // The TAF, then the call, whole, then the TAF again.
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
    for await (const chunk of packTaf(loadTaf(TAF))) {
      yield {case: 'taf', value: chunk};
    }
    for await (const chunk of packCall(job)) {
      yield {case: 'call', value: chunk};
    }
    yield {case: 'taf', value: new Uint8Array(512)};
  }
  await assert.rejects(
    submit(ordered()),
    invalid('a submit carries the TAF before the call'),
  );

  const registry = connectClient(Registry, transport);
  await assert.rejects(
    registry.register(
      (async function* () {
        yield {request: {case: 'taf' as const, value: new Uint8Array(512)}};
      })(),
    ),
    invalid('a register starts with the name of the agent'),
  );
  await assert.rejects(
    registry.unregister({name: ''}),
    invalid(`"" is not an agent's name, which matches ${pattern}`),
  );
});

test('the backend serving a TAF is the one its context gives, as by who calls', async () => {
  const caller = home('home-who');
  const backends = new Map<string, FakeTafBackend>([
    ['ana', writer()],
    ['bo', writer()],
  ]);
  const transport = createRouterTransport(
    routes(
      async context =>
        backends.get(
          context.requestHeader.get('x-who') ?? '',
        ) as FakeTafBackend,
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
  const {tafs} = clientsOf(transport);
  await tafs.run(TAF, CALL, {cwd: caller});
  await tafs.register(TAF);
  assert.deepEqual(backends.get('ana')?.submitted, []);
  assert.deepEqual(await backends.get('ana')?.agents(), {agents: []});
  assert.equal(backends.get('bo')?.submitted.length, 1);
  assert.deepEqual(await backends.get('bo')?.agents(), {
    agents: [greet('greet')],
  });
});
