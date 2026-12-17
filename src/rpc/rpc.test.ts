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
import type {Agent, ListedRun, Status, Trace} from '../api/model.js';
import type {Adaptor} from '../adaptor/adaptor.js';
import {type Kind, Mode} from '../gen/tau/v1/agents_pb.js';
import {packResult} from '../wire-tar/archive.js';
import {drive} from './drive.test.util.js';
import {FAKE_TRACE, FakeBackend} from './fake-backend.test.util.js';
import {
  Agents,
  type Backend,
  createRpcAdaptor,
  routes,
  Runs,
  rpcTransport,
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

const GREET: Agent = {
  name: 'greet',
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
};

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
  return new FakeBackend([
    {
      agent: GREET,
      run: async placed => {
        const style = readFileSync(placed.places.style as string, 'utf8');
        writeFileSync(
          placed.places.card as string,
          `Hello, ${placed.args.name as string}, ${style.trim()}. (${++written})\n`,
        );
        return {ok: true, text: `Wrote ${written}.`};
      },
    },
  ]);
}

/** `backend`'s routes in this process. */
function loopback(backend: Backend): Transport {
  return createRouterTransport(routes(() => backend));
}

/**
 * `backend`'s routes served on a socket of the test's, below `prefix`, if
 * any, closed after the tests.
 */
async function listening(
  backend: Backend,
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

async function serving(backend: Backend): Promise<Transport> {
  return rpcTransport(await listening(backend, '/services/tau'));
}

function rpc(transport: Transport, project?: string): Adaptor {
  return createRpcAdaptor({
    transport,
    ...(project === undefined ? {} : {project}),
  });
}

function clientOf(transport: Transport, project?: string) {
  return drive(rpc(transport, project));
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
  ['in this process', (backend: Backend) => Promise.resolve(loopback(backend))],
  ['on a socket, below a path', serving],
  [
    'on a socket, at its root',
    async (backend: Backend) => rpcTransport(await listening(backend)),
  ],
] as const) {
  test(`a run goes to the backend ${name}, and its outputs come back to the caller's paths`, async () => {
    const caller = home(`home-${name.replaceAll(/\W+/gu, '-')}`);
    const backend = writer();
    const adaptor = rpc(await transport(backend), caller);
    assert.deepEqual(await adaptor.agents(), [GREET]);
    assert.deepEqual(await adaptor.describe('greet'), GREET);
    const run = await drive(adaptor).start('greet', CALL, {cwd: caller});
    const {id} = run;
    assert.match(id, /^session-[0-9a-f-]+$/u);
    // The backend is told which agent runs, and where its caller is; never the
    // caller's paths.
    assert.deepEqual(backend.submitted, [{agent: 'greet', project: caller}]);
    assert.deepEqual(await run.finish(), {
      result: 1,
      ok: true,
      text: 'Wrote 1.',
    });
    assert.equal(
      readFileSync(path.join(caller, 'card.txt'), 'utf8'),
      'Hello, Ana, warmly. (1)\n',
    );
    assert.deepEqual(await run.status(), {
      state: 'ended',
      result: 1,
      ok: true,
    });
    assert.deepEqual(await run.trace(), {
      format: FAKE_TRACE,
      events: [
        {type: 'placed', files: ['style', 'card']},
        {type: 'ended', ok: true, text: 'Wrote 1.'},
      ],
    });
    assert.deepEqual(await adaptor.runs(), [
      {id, agent: 'greet', status: {state: 'ended', result: 1, ok: true}},
    ]);
    await run.release();
    assert.deepEqual(backend.released, [id]);
    assert.deepEqual(await adaptor.runs(), []);
    await assert.rejects(run.finish(), refused(`no run ${id}`, Code.NotFound));
  });
}

test("agents' descriptions cross the wire as the backend gives them, each file in its order", async () => {
  const every: Agent = {
    name: 'every.kind_1',
    files: {
      d: {mode: 'replace', description: 'Replaced, a file or a directory.'},
      a: {mode: 'in', description: 'Read, a file or a directory.'},
      b: {mode: 'in', kind: 'dir', description: 'Read, a directory.'},
      c: {mode: 'out', kind: 'file', description: 'Left, a file.'},
    },
    args: {
      type: 'object',
      properties: {
        n: {type: ['integer', 'null'], minimum: 1, default: null},
        tags: {type: 'array', items: {type: 'string'}},
        deep: {type: 'object', properties: {on: {type: 'boolean'}}},
      },
      additionalProperties: false,
    },
  };
  const bare: Agent = {name: 'bare', files: {}};
  const adaptor = rpc(
    loopback(
      new FakeBackend(
        [GREET, every, bare].map(agent => ({
          agent,
          run: async () => ({ok: true, text: ''}),
        })),
      ),
    ),
  );
  assert.deepEqual(await adaptor.agents(), [bare, every, GREET]);
  const described = await adaptor.describe('every.kind_1');
  assert.deepEqual(described, every);
  assert.deepEqual(Object.keys(described.files), ['d', 'a', 'b', 'c']);
  assert.deepEqual(await adaptor.describe('bare'), bare);
  await assert.rejects(
    adaptor.describe('nope'),
    refused('no agent nope', Code.NotFound),
  );
});

/**
 * A backend that answers each call as `answers` says, and refuses what it does
 * not; it runs the agent greet.
 */
function answering(answers: Partial<Backend>): Backend {
  const no = async (): Promise<never> => {
    throw new ConnectError('not here', Code.Unimplemented);
  };
  return {
    agents: async () => [GREET],
    describe: async () => GREET,
    submit: no,
    status: no,
    result: no,
    trace: no,
    release: no,
    runs: no,
    ...answers,
  };
}

test('what a backend gives of its agents that breaks the protocol is refused', async () => {
  const broke = (problem: string) =>
    new RegExp(`^Error: the backend broke the protocol: ${problem}`, 'u');
  const blank: Agent = {
    name: 'greet',
    files: {card: {mode: 'out', description: ' '}},
  };
  await assert.rejects(
    rpc(loopback(answering({agents: async () => [blank]}))).agents(),
    broke(
      'the description of the agent greet breaks the spec: `files`: card: needs a `description`, saying what it is$',
    ),
  );
  await assert.rejects(
    rpc(loopback(answering({agents: async () => [GREET, GREET]}))).agents(),
    broke('it lists the agent greet twice$'),
  );
  const notObject: Agent = {name: 'greet', files: {}, args: {type: 'string'}};
  await assert.rejects(
    rpc(loopback(answering({describe: async () => notObject}))).describe(
      'greet',
    ),
    broke(
      'the description of the agent greet breaks the spec: `args` must be a JSON Schema of an object',
    ),
  );
  const other = {...GREET, name: 'other'};
  await assert.rejects(
    rpc(loopback(answering({describe: async () => other}))).describe('greet'),
    broke('asked for greet, it described other$'),
  );

  // What no backend served by the routes gives, but one may.
  const raw = rpc(
    createRouterTransport(router =>
      router.service(Agents, {
        list: () => ({
          agents: [
            {
              name: 'twice',
              files: [
                {name: 'card', mode: Mode.OUT, description: 'A card.'},
                {name: 'card', mode: Mode.IN, description: 'A card.'},
              ],
            },
          ],
        }),
        describe: ({name}) =>
          name === 'nothing'
            ? {}
            : {
                agent: {
                  name,
                  files: [
                    name === 'modeless'
                      ? {name: 'card', description: 'A card.'}
                      : {
                          name: 'card',
                          mode: Mode.OUT,
                          kind: 7 as Kind,
                          description: 'A card.',
                        },
                  ],
                },
              },
      }),
    ),
  );
  await assert.rejects(raw.agents(), broke('it names the file card twice$'));
  await assert.rejects(
    raw.describe('nothing'),
    broke('it described nothing as nothing$'),
  );
  await assert.rejects(
    raw.describe('modeless'),
    broke(
      'the description of the agent modeless breaks the spec: `files`: card: `mode` "unknown mode 0" is not one of in, out, replace$',
    ),
  );
  await assert.rejects(
    raw.describe('kinds'),
    broke(
      'the description of the agent kinds breaks the spec: `files`: card: `kind` "unknown kind 7" is not one of file, dir$',
    ),
  );
});

test("a run the backend refuses does not start, and the backend's error reaches the caller", async () => {
  const caller = home('home-refused');
  const refusing = answering({
    submit: async (_call, {agent}) => {
      throw new ConnectError(`backend: no box for ${agent}`, Code.Unavailable);
    },
  });
  const client = clientOf(await serving(refusing));
  await assert.rejects(
    client.start('greet', CALL, {cwd: caller}),
    refused('backend: no box for greet', Code.Unavailable),
  );
});

test('a backend admits a call with its helpers, refusing an agent it does not run, and a call that does not fit its agent', async () => {
  const backend = writer();
  const adaptor = rpc(loopback(backend));
  await assert.rejects(
    adaptor.submit({
      agent: 'nope',
      envelope: {files: {}, args: {}},
      inputs: {},
    }),
    refused('no agent nope', Code.NotFound),
  );
  await assert.rejects(
    adaptor.submit({
      agent: 'greet',
      envelope: {files: {}, args: {name: 'Ana'}},
      inputs: {},
    }),
    (error: Error) => {
      assert.match(error.message, /style/u);
      assert.ok(error.cause instanceof ConnectError);
      assert.equal(error.cause.code, Code.InvalidArgument);
      return true;
    },
  );
  assert.deepEqual(
    backend.submitted.map(({agent}) => agent),
    ['nope', 'greet'],
  );
});

test('the routes refuse a request that is not one before the backend sees it', async () => {
  const backend = writer();
  const transport = loopback(backend);
  const invalid = (message: string) => refused(message, Code.InvalidArgument);
  const adaptor = rpc(transport, '/home/ana');
  const pattern = '^[A-Za-z0-9][A-Za-z0-9._-]*$';
  await assert.rejects(
    adaptor.describe('../greet'),
    invalid(`"../greet" is not an agent's name, which matches ${pattern}`),
  );
  await assert.rejects(
    adaptor.submit({agent: '', envelope: {files: {}, args: {}}, inputs: {}}),
    invalid(`"" is not an agent's name, which matches ${pattern}`),
  );
  await assert.rejects(
    rpc(transport, 'home/ana').submit({
      agent: 'greet',
      envelope: {files: {}, args: {}},
      inputs: {},
    }),
    invalid("a submit's project is an absolute path, if anything"),
  );
  const missing = invalid("the run's id is missing");
  await assert.rejects(adaptor.status(''), missing);
  await assert.rejects(adaptor.result('', {}), missing);
  await assert.rejects(adaptor.trace(''), missing);
  await assert.rejects(adaptor.release(''), missing);
  assert.deepEqual(backend.submitted, []);

  // A submit's requests: the agent first, and once.
  const runs = connectClient(Runs, transport);
  const submit = (
    ...requests: Array<
      | {case: 'start'; value: {agent: string}}
      | {case: 'chunk'; value: Uint8Array}
    >
  ) =>
    runs.submit(
      (async function* () {
        for (const request of requests) {
          yield {request};
        }
      })(),
    );
  const unstarted = (error: ConnectError): boolean => {
    assert.equal(error.code, Code.InvalidArgument);
    assert.equal(error.rawMessage, 'a submit starts with the agent it runs');
    return true;
  };
  await assert.rejects(submit(), unstarted);
  await assert.rejects(
    submit({case: 'chunk', value: new Uint8Array(512)}),
    unstarted,
  );
  assert.deepEqual(backend.submitted, []);
  await assert.rejects(
    submit(
      {case: 'start', value: {agent: 'greet'}},
      {case: 'start', value: {agent: 'greet'}},
    ),
    (error: ConnectError) => {
      assert.equal(error.code, Code.InvalidArgument);
      assert.equal(error.rawMessage, 'a submit names its agent once');
      return true;
    },
  );
});

test('what the backend gives back that does not fit the run is refused, and puts nothing', async () => {
  const caller = home('home-unfit');
  const stray = path.join(tmp, 'stray.txt');
  writeFileSync(stray, 'stray\n');
  const ended: Status = {state: 'ended', result: 1, ok: true};
  const lying = answering({
    submit: async call => {
      for await (const _ of call) {
        // The call is read through, and dropped.
      }
      return 'session-1';
    },
    status: async () => ended,
    result: async () => ({
      result: 1,
      archive: packResult(
        {ok: true, text: '', outputs: {style: {kind: 'file'}}},
        {style: stray},
      ),
    }),
    release: async () => {},
  });
  await assert.rejects(
    clientOf(loopback(lying)).run('greet', CALL, {cwd: caller}),
    /^Error: the run gave nothing back for card; it gave back style$/u,
  );
  assert.equal(readFileSync(path.join(caller, 'style.md'), 'utf8'), 'warmly\n');

  const empty = answering({
    ...lying,
    result: async () => ({result: 1, archive: (async function* () {})()}),
  });
  const unanswered = await clientOf(loopback(empty)).run('greet', CALL, {
    cwd: caller,
  });
  assert.equal(unanswered.ok, false);
  assert.match(unanswered.failure ?? '', /breaks the spec/u);
  const nameless = answering({...lying, submit: async () => ''});
  await assert.rejects(
    clientOf(loopback(nameless)).start('greet', CALL, {cwd: caller}),
    /^Error: the backend broke the protocol: submit gave no id$/u,
  );
});

test("a result's number comes first, and once", async () => {
  const chunk = {case: 'chunk', value: new Uint8Array(0)} as const;
  const adaptor = rpc(
    createRouterTransport(router =>
      router.service(Runs, {
        async *result({id}) {
          if (id === 'none') return;
          if (id === 'zero') yield {response: {case: 'result', value: 0}};
          if (id === 'twice') {
            yield {response: {case: 'result', value: 1}};
            yield {response: {case: 'result', value: 2}};
          }
          yield {response: chunk};
        },
      }),
    ),
  );
  for (const id of ['none', 'zero', 'chunk']) {
    await assert.rejects(
      adaptor.result(id, {}),
      /^Error: the backend broke the protocol: result did not first give the result's number$/u,
      id,
    );
  }
  await assert.rejects(
    adaptor.result('twice', {}),
    /^Error: the backend broke the protocol: result gave its number twice$/u,
  );
});

test("a run's status, trace and listing are checked as from a backend the adaptor does not trust", async () => {
  const caller = home('home-checked');
  const started = async (answers: Partial<Backend>) => {
    const backend = answering({
      submit: async call => {
        for await (const _ of call) {
          // The call is read through, and dropped.
        }
        return 'session-1';
      },
      ...answers,
    });
    return clientOf(loopback(backend)).start('greet', CALL, {cwd: caller});
  };
  for (const [status, problem] of [
    [
      {state: 'ended', result: 0, ok: true},
      '`result` is a whole number, from 1',
    ],
    [
      {state: 'ended', result: 1, ok: true, failure: 'no'},
      '`failure` is a string, only when the result failed',
    ],
  ] as const) {
    const run = await started({status: async () => status as Status});
    await assert.rejects(
      run.status(),
      (error: Error) =>
        error.message.startsWith(
          'the backend broke the protocol: status gave no status: ',
        ) && error.message.includes(problem),
    );
  }
  const run = await started({
    trace: async (): Promise<Trace> => ({format: '', events: []}),
  });
  await assert.rejects(
    run.trace(),
    /trace gave what is no trace: `format` is a string, not empty/u,
  );
  const stateless = rpc(
    createRouterTransport(router => router.service(Runs, {status: () => ({})})),
  );
  await assert.rejects(
    stateless.status('session-1'),
    /^Error: the backend broke the protocol: status gave no status: /u,
  );

  const listing = (runs: readonly ListedRun[]) =>
    rpc(loopback(answering({runs: async () => runs}))).runs();
  const running: Status = {state: 'running'};
  await assert.rejects(
    listing([{id: '', agent: 'greet', status: running}]),
    /^Error: the backend broke the protocol: it listed a run without its id or its agent$/u,
  );
  await assert.rejects(
    listing([{id: 'session-1', agent: '', status: running}]),
    /it listed a run without its id or its agent$/u,
  );
  await assert.rejects(
    listing([
      {
        id: 'session-1',
        agent: 'greet',
        status: {state: 'ended', result: 0, ok: false},
      },
    ]),
    /^Error: the backend broke the protocol: it listed session-1 with no status: `result` is a whole number, from 1$/u,
  );
  assert.deepEqual(
    await listing([
      {id: 'session-1', agent: 'greet', status: running},
      {
        id: 'session-2',
        agent: 'greet',
        status: {state: 'ended', result: 2, ok: false, failure: 'no'},
      },
    ]),
    [
      {id: 'session-1', agent: 'greet', status: running},
      {
        id: 'session-2',
        agent: 'greet',
        status: {state: 'ended', result: 2, ok: false, failure: 'no'},
      },
    ],
  );
});

test('a trace carries any JSON its backend records', async () => {
  const events = [
    {type: 'said', text: 'Hi.', at: 1.5, tags: ['a', 'b'], none: null},
    'a line',
    3,
    true,
    null,
    [],
  ];
  const adaptor = rpc(
    loopback(answering({trace: async () => ({format: 'raw', events})})),
  );
  assert.deepEqual(await adaptor.trace('session-1'), {format: 'raw', events});
});

test('a run is running until it ended, with no result, and its trace is what its agent did so far', async () => {
  const caller = home('home-running');
  const backend = writer();
  let open = (): void => {};
  backend.gate = new Promise(resolve => (open = resolve));
  const adaptor = rpc(await serving(backend));
  const run = await drive(adaptor).start('greet', CALL, {cwd: caller});
  assert.deepEqual(await run.status(), {state: 'running'});
  assert.deepEqual(await adaptor.runs(), [
    {id: run.id, agent: 'greet', status: {state: 'running'}},
  ]);
  await assert.rejects(
    run.result(),
    refused(`${run.id} has no result yet`, Code.FailedPrecondition),
  );
  assert.deepEqual(await run.trace(), {
    format: FAKE_TRACE,
    events: [{type: 'placed', files: ['style', 'card']}],
  });
  open();
  assert.deepEqual(await run.finish(), {
    result: 1,
    ok: true,
    text: 'Wrote 1.',
  });
  assert.deepEqual(await run.result(), {
    result: 1,
    ok: true,
    text: 'Wrote 1.',
  });
  await run.release();
});

test('finishing again gives the latest result, which puts its outputs again', async () => {
  const caller = home('home-again');
  const backend = new FakeBackend([
    {
      agent: GREET,
      run: async placed => {
        writeFileSync(placed.places.card as string, 'first\n');
        return {ok: true, text: 'Done.'};
      },
    },
  ]);
  const client = clientOf(await serving(backend));
  const run = await client.start('greet', CALL, {cwd: caller});
  assert.deepEqual(await run.finish(), {result: 1, ok: true, text: 'Done.'});
  assert.equal(readFileSync(path.join(caller, 'card.txt'), 'utf8'), 'first\n');
  // As if the run's agent were asked to do better: what it left since is
  // collected again.
  writeFileSync(backend.places(run.id).card as string, 'second\n');
  assert.deepEqual(await run.finish(), {result: 1, ok: true, text: 'Done.'});
  assert.equal(readFileSync(path.join(caller, 'card.txt'), 'utf8'), 'second\n');
  // Without a project, the backend is told none.
  assert.deepEqual(backend.submitted, [{agent: 'greet'}]);
  await run.release();
});

test('aborting a finish stops the waiting, and not the run', async () => {
  const caller = home('home-abort');
  const backend = writer();
  let open = (): void => {};
  backend.gate = new Promise(resolve => (open = resolve));
  const client = clientOf(await serving(backend));
  const run = await client.start('greet', CALL, {cwd: caller});
  const waiting = new AbortController();
  const finishing = run.finish({signal: waiting.signal});
  await new Promise(resolve => setTimeout(resolve, 50));
  waiting.abort(new Error('enough'));
  await assert.rejects(finishing, /^Error: enough$/u);
  assert.deepEqual(backend.released, []);
  open();
  assert.deepEqual(await run.finish(), {
    result: 1,
    ok: true,
    text: 'Wrote 1.',
  });
  await run.release();
});

test('aborting a run once it started releases it', async () => {
  const caller = home('home-stopped');
  const backend = writer();
  backend.gate = new Promise(() => {});
  const client = clientOf(loopback(backend));
  const stopping = new AbortController();
  const running = client.run('greet', CALL, {
    cwd: caller,
    signal: stopping.signal,
  });
  await new Promise(resolve => setTimeout(resolve, 50));
  stopping.abort(new Error('stop'));
  await assert.rejects(running, /^Error: stop$/u);
  assert.equal(backend.released.length, 1);
});

test('the backend serving a call is the one its context gives, as by who calls', async () => {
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
  await clientOf(transport).run('greet', CALL, {cwd: caller});
  assert.equal(backends.get('ana')?.submitted.length, 0);
  assert.equal(backends.get('bo')?.submitted.length, 1);
});
