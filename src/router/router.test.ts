import assert from 'node:assert/strict';
import {readFileSync, writeFileSync} from 'node:fs';
import path from 'node:path';
import {test} from 'node:test';
import {Code, createRouterTransport, type Transport} from '@connectrpc/connect';
import type {Agent, ListedRun, Status, Trace} from '../api/model.js';
import {type Adaptor, BackendUnreachable} from '../adaptor/index.js';
import {createClient, type TauClient} from '../client/index.js';
import {
  FAKE_TRACE,
  type FakeAgent,
  FakeBackend,
  home as homeAt,
} from '../rpc/fake-backend.test.util.js';
import {type Backend, createRpcAdaptor, routes} from '../rpc/index.js';
import {refused as failed, testDir} from '../rpc/serve.test.util.js';
import {router, type Upstream} from './index.js';

const tmp = testDir('tau-router-');

/** A caller's folder, with its style. */
function home(dir: string): string {
  return homeAt(path.join(tmp, dir));
}

/** An agent that writes a card from the style, saying `who` wrote it. */
function greet(who: string): FakeAgent {
  return {
    agent: {
      name: 'greet',
      description: `Write a greeting card, as ${who} does.`,
      files: {
        style: {kind: 'file', mode: 'in', description: 'How.'},
        card: {kind: 'file', mode: 'out', description: 'The card.'},
      },
    },
    run: async placed => {
      const style = readFileSync(placed.places.style as string, 'utf8');
      writeFileSync(
        placed.places.card as string,
        `Hello, ${style.trim()}, from ${who}.\n`,
      );
      return {ok: true, text: `${who} wrote it.`};
    },
  };
}

/** An agent of `name` that takes nothing, and does nothing. */
function idle(name: string): FakeAgent {
  return {
    agent: {name, description: `Do nothing, as ${name}.`, files: {}},
    run: async () => ({ok: true, text: ''}),
  };
}

const CALL = {files: {style: 'style.md', card: 'card.txt'}, args: {}};

/** `backend`'s routes in this process. */
function loopback(backend: Backend): Transport {
  return createRouterTransport(routes(() => backend));
}

/** The upstream `name`, `backend` in this process. */
function upstream(name: string, backend: Backend): Upstream {
  return {name, transport: loopback(backend)};
}

/** The rpc adaptor to a router in front of `upstreams`, served as tau's. */
function routed(upstreams: readonly Upstream[], project?: string): Adaptor {
  const transport = loopback(router(async () => upstreams));
  return createRpcAdaptor(
    project === undefined ? {transport} : {transport, project},
  );
}

/** A client of `adaptor`, as the adaptor `rpc`. */
function clientOf(adaptor: Adaptor): TauClient {
  return createClient({adaptors: {rpc: adaptor}});
}

test("a router's agents are its upstreams', and each run goes to the upstream of its agent, its id prefixed with the upstream's name", async () => {
  const caller = home('home-routed');
  const alpha = new FakeBackend([greet('alpha')]);
  const beta = new FakeBackend([idle('nap')]);
  const adaptor = routed(
    [upstream('alpha', alpha), upstream('beta', beta)],
    caller,
  );
  assert.deepEqual(
    (await adaptor.agents()).agents.map(({name}) => name),
    ['greet', 'nap'],
  );
  assert.equal(
    (await adaptor.describe('greet')).description,
    'Write a greeting card, as alpha does.',
  );

  const run = await clientOf(adaptor).start('greet', CALL, {cwd: caller});
  assert.match(run.id, /^rpc:alpha\/session-[0-9a-f-]+$/u);
  const here = run.id.slice('rpc:'.length);
  const there = here.slice('alpha/'.length);
  assert.deepEqual(alpha.submitted, [{agent: 'greet', project: caller}]);
  assert.deepEqual(beta.submitted, []);
  assert.deepEqual(await run.finish(), {
    result: 1,
    ok: true,
    text: 'alpha wrote it.',
  });
  assert.equal(
    readFileSync(path.join(caller, 'card.txt'), 'utf8'),
    'Hello, warmly, from alpha.\n',
  );
  assert.deepEqual(await run.status(), {state: 'ended', result: 1, ok: true});
  assert.equal((await run.trace()).format, FAKE_TRACE);

  const nothing = {files: {}, args: {}};
  const napping = await clientOf(adaptor).start('nap', nothing, {
    cwd: caller,
  });
  assert.match(napping.id, /^rpc:beta\/session-/u);
  await napping.finish();
  assert.deepEqual(
    (await adaptor.runs()).runs.map(({id, agent}) => [id, agent]),
    [
      [here, 'greet'],
      [napping.id.slice('rpc:'.length), 'nap'],
    ],
  );

  await run.release();
  assert.deepEqual(alpha.released, [there]);
  assert.deepEqual(beta.released, []);
  // What the upstream says of a run it does not know is the call's.
  await assert.rejects(run.status(), failed(`no run ${there}`, Code.NotFound));
  for (const id of ['session-1', '/session-1', 'gamma/session-1']) {
    await assert.rejects(
      adaptor.status(id),
      failed(`no run ${id}`, Code.NotFound),
    );
  }
  await napping.release();
});

test('an upstream that is away is waited for, by describe and by its runs, and is missing from the lists', async () => {
  const caller = home('home-away');
  const alpha = new FakeBackend([idle('nap')]);
  const beta = new FakeBackend([greet('beta')]);
  let there = true;
  const adaptor = createRpcAdaptor({
    transport: loopback(
      router(async () => [
        upstream('alpha', alpha),
        there ? upstream('beta', beta) : {name: 'beta'},
      ]),
    ),
  });
  const client = clientOf(adaptor);
  const run = await client.start('greet', CALL, {cwd: caller});
  const here = run.id.slice('rpc:'.length);

  there = false;
  assert.deepEqual(await adaptor.agents(), {
    agents: [idle('nap').agent],
    missing: ['the agents of the upstream beta: it is not there now'],
  });
  assert.deepEqual(await adaptor.runs(), {
    runs: [],
    missing: ['the runs of the upstream beta: it is not there now'],
  });
  assert.equal((await adaptor.describe('nap')).name, 'nap');
  await assert.rejects(adaptor.describe('greet'), BackendUnreachable);
  await assert.rejects(adaptor.describe('beta:greet'), BackendUnreachable);
  await assert.rejects(adaptor.status(here), BackendUnreachable);

  const finished = run.finish();
  there = true;
  assert.equal((await finished).text, 'beta wrote it.');
  assert.deepEqual((await adaptor.agents()).missing, []);
  await run.release();
});

test('an agent whose name more than one upstream gives is listed, described and run by its qualified name', async () => {
  const caller = home('home-twice');
  const alpha = new FakeBackend([greet('alpha')]);
  const beta = new FakeBackend([greet('beta'), idle('nap')]);
  const adaptor = routed(
    [upstream('alpha', alpha), upstream('beta', beta)],
    caller,
  );
  const {agents, missing} = await adaptor.agents();
  assert.deepEqual(
    agents.map(({name, description}) => [name, description]),
    [
      ['alpha:greet', 'Write a greeting card, as alpha does.'],
      ['beta:greet', 'Write a greeting card, as beta does.'],
      ['nap', idle('nap').agent.description],
    ],
  );
  assert.deepEqual(missing, []);
  assert.deepEqual(await adaptor.describe('beta:greet'), agents[1]);

  const run = await clientOf(adaptor).start('beta:greet', CALL, {cwd: caller});
  assert.match(run.id, /^rpc:beta\/session-/u);
  assert.equal((await run.finish()).text, 'beta wrote it.');
  assert.deepEqual(alpha.submitted, []);
  assert.deepEqual(beta.submitted, [{agent: 'greet', project: caller}]);
  await run.release();

  // A name that is one upstream's alone may be qualified too.
  assert.equal((await adaptor.describe('beta:nap')).name, 'beta:nap');
  await assert.rejects(
    adaptor.describe('greet'),
    failed(
      'greet names more than one agent: call one by its qualified name, alpha:greet or beta:greet',
      Code.FailedPrecondition,
    ),
  );
  for (const name of ['nope', 'alpha:nap', 'gamma:greet']) {
    await assert.rejects(
      clientOf(adaptor).start(name, CALL, {cwd: caller}),
      failed(`no agent ${name}`, Code.NotFound),
    );
  }
});

test('a router behind another has its qualified names qualified again', async () => {
  const caller = home('home-nested');
  const alpha = new FakeBackend([greet('alpha')]);
  const beta = new FakeBackend([greet('beta'), idle('nap')]);
  const inner = router(async () => [
    upstream('alpha', alpha),
    upstream('beta', beta),
  ]);
  const adaptor = routed([upstream('inner', inner)]);
  assert.deepEqual(
    (await adaptor.agents()).agents.map(({name}) => name),
    ['inner:alpha:greet', 'inner:beta:greet', 'nap'],
  );
  const run = await clientOf(adaptor).start('inner:beta:greet', CALL, {
    cwd: caller,
  });
  assert.match(run.id, /^rpc:inner\/beta\/session-/u);
  assert.equal((await run.finish()).text, 'beta wrote it.');
  await run.release();
});

test('the upstreams are asked for each call, and each transport tells its upstream what its maker adds', async () => {
  const caller = home('home-who');
  const seen: string[] = [];
  const alpha = new FakeBackend([greet('alpha')]);
  const beta = new FakeBackend([greet('beta')]);
  /** The upstream `name`, told who calls in the header `x-caller`. */
  const told = (name: string, backend: Backend, who: string): Upstream => ({
    name,
    transport: createRouterTransport(
      routes(context => {
        seen.push(`${name}: ${context.requestHeader.get('x-caller') ?? ''}`);
        return backend;
      }),
      {
        transport: {
          interceptors: [
            next => request => {
              request.header.set('x-caller', who);
              return next(request);
            },
          ],
        },
      },
    ),
  });
  // Each caller, as the header `x-who` says it, reaches an upstream of its
  // own, by one name.
  const served = routes(context => {
    const who = context.requestHeader.get('x-who') ?? '';
    return router(async () => [
      told('mine', who === 'ana' ? alpha : beta, who),
    ]);
  });
  const as = (who: string) =>
    clientOf(
      createRpcAdaptor({
        transport: createRouterTransport(served, {
          transport: {
            interceptors: [
              next => request => {
                request.header.set('x-who', who);
                return next(request);
              },
            ],
          },
        }),
      }),
    );
  assert.equal(
    (await as('ana').run('greet', CALL, {cwd: caller})).text,
    'alpha wrote it.',
  );
  assert.equal(
    (await as('bo').run('greet', CALL, {cwd: caller})).text,
    'beta wrote it.',
  );
  assert.deepEqual(new Set(seen), new Set(['mine: ana', 'mine: bo']));
});

/**
 * A backend that answers each call as `answers` says; it runs the agent nap,
 * whose run `session-1` has ended.
 */
function answering(answers: Partial<Backend>): Backend {
  const nap = idle('nap').agent;
  const ended: Status = {state: 'ended', result: 1, ok: true};
  return {
    agents: async () => ({agents: [nap]}),
    describe: async () => nap,
    submit: async call => {
      for await (const _ of call) {
        // The call is read through, and dropped.
      }
      return 'session-1';
    },
    status: async () => ended,
    result: async () => ({result: 1, archive: (async function* () {})()}),
    trace: async () => ({format: 'raw', events: []}),
    release: async () => {},
    runs: async () => ({
      runs: [{id: 'session-1', agent: 'nap', status: ended}],
    }),
    ...answers,
  };
}

test('what an upstream sends that breaks the protocol fails the call, naming the upstream, or is missing from a list', async () => {
  const via = (answers: Partial<Backend>) =>
    routed([
      upstream('good', answering({})),
      upstream('bad', answering(answers)),
    ]);
  const broke = (problem: string) =>
    failed(`the upstream bad broke tau's protocol: ${problem}`, Code.Internal);
  const without = (what: string, problem: string) => [
    `${what} of the upstream bad: the upstream bad broke tau's protocol: ${problem}`,
  ];
  const blank: Agent = {
    name: 'blank',
    files: {card: {mode: 'out', description: ' '}},
  };
  assert.deepEqual(
    (await via({agents: async () => ({agents: [blank]})}).agents()).missing,
    without(
      'the agents',
      'the description of the agent blank breaks the spec: `files`: card: needs a `description`, saying what it is',
    ),
  );
  const nap = idle('nap').agent;
  assert.deepEqual(
    await via({agents: async () => ({agents: [nap, nap]})}).agents(),
    {
      agents: [nap],
      missing: without('the agents', 'it lists the agent nap twice'),
    },
  );
  const other = idle('other').agent;
  await assert.rejects(
    via({describe: async () => other}).describe('nap'),
    broke('asked for nap, it described other'),
  );
  const job = {agent: 'nap', envelope: {files: {}, args: {}}, inputs: {}};
  await assert.rejects(
    routed([
      upstream(
        'bad',
        answering({
          submit: async call => {
            for await (const _ of call) {
              // Read through.
            }
            return '';
          },
        }),
      ),
    ]).submit(job),
    broke('submit gave no id'),
  );
  await assert.rejects(
    via({
      status: async (): Promise<Status> => ({
        state: 'ended',
        result: 0,
        ok: true,
      }),
    }).status('bad/session-1'),
    broke('the status of bad/session-1: `result` is a whole number, from 1'),
  );
  await assert.rejects(
    via({trace: async (): Promise<Trace> => ({format: '', events: []})}).trace(
      'bad/session-1',
    ),
    broke('the trace of bad/session-1: `format` is a string, not empty'),
  );
  const runs = async (run: ListedRun) =>
    (await via({runs: async () => ({runs: [run]})}).runs()).missing;
  assert.deepEqual(
    await runs({id: '', agent: 'nap', status: {state: 'running'}}),
    without('the runs', 'it listed a run without its id or its agent'),
  );
  assert.deepEqual(
    await runs({
      id: 'session-2',
      agent: 'nap',
      status: {state: 'ended', result: 1, ok: true, failure: 'no'},
    }),
    without(
      'the runs',
      'the status of its run session-2: `failure` is a string, only when the result failed',
    ),
  );
  // What the good one gives is as it gave it.
  assert.deepEqual(await via({}).status('good/session-1'), {
    state: 'ended',
    result: 1,
    ok: true,
  });
});
