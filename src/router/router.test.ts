import assert from 'node:assert/strict';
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
import {
  Code,
  ConnectError,
  createRouterTransport,
  type Transport,
} from '@connectrpc/connect';
import type {Agent, Status, Trace} from '../api/model.js';
import type {Adaptor} from '../adaptor/adaptor.js';
import {drive} from '../rpc/drive.test.util.js';
import {
  FAKE_TRACE,
  type FakeAgent,
  FakeBackend,
} from '../rpc/fake-backend.test.util.js';
import {type Backend, createRpcAdaptor, routes} from '../rpc/index.js';
import {router, type Upstream} from './index.js';

const tmp = mkdtempSync(path.join(os.tmpdir(), 'tau-router-'));
after(() => rmSync(tmp, {recursive: true, force: true}));

/** A caller's folder, with its style. */
function home(dir: string): string {
  const root = path.join(tmp, dir);
  mkdirSync(root, {recursive: true});
  writeFileSync(path.join(root, 'style.md'), 'warmly\n');
  return root;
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
  return createRpcAdaptor({
    transport: loopback(router(async () => upstreams)),
    ...(project === undefined ? {} : {project}),
  });
}

/** Whether `error` is the call's failure, `message`, with its `code`. */
function failed(message: string | RegExp, code: Code) {
  return (error: Error): boolean => {
    if (typeof message === 'string') {
      assert.equal(error.message, message);
    } else {
      assert.match(error.message, message);
    }
    assert.ok(error.cause instanceof ConnectError);
    assert.equal(error.cause.code, code);
    return true;
  };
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
    (await adaptor.agents()).map(({name}) => name),
    ['greet', 'nap'],
  );
  assert.equal(
    (await adaptor.describe('greet')).description,
    'Write a greeting card, as alpha does.',
  );

  const run = await drive(adaptor).start('greet', CALL, {cwd: caller});
  assert.match(run.id, /^alpha\/session-[0-9a-f-]+$/u);
  const there = run.id.slice('alpha/'.length);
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
  const napping = await drive(adaptor).start('nap', nothing, {cwd: caller});
  assert.match(napping.id, /^beta\/session-/u);
  await napping.finish();
  assert.deepEqual(
    (await adaptor.runs()).map(({id, agent}) => [id, agent]),
    [
      [run.id, 'greet'],
      [napping.id, 'nap'],
    ],
  );

  await run.release();
  assert.deepEqual(alpha.released, [there]);
  assert.deepEqual(beta.released, []);
  // What the upstream says of a run it does not know is the call's.
  await assert.rejects(run.status(), failed(`no run ${there}`, Code.NotFound));
  for (const id of ['gamma/session-1', 'session-1', '/session-1']) {
    await assert.rejects(
      adaptor.status(id),
      failed(`no run ${id}`, Code.NotFound),
    );
  }
  await napping.release();
});

test('a name more than one upstream gives calls none of them, and is left out of the list', async () => {
  const caller = home('home-twice');
  const alpha = new FakeBackend([greet('alpha')]);
  const beta = new FakeBackend([greet('beta'), idle('nap')]);
  const adaptor = routed([upstream('alpha', alpha), upstream('beta', beta)]);
  assert.deepEqual(
    (await adaptor.agents()).map(({name}) => name),
    ['nap'],
  );
  const twice = failed(
    'greet names an agent of the upstream alpha and of the upstream beta, so it calls none of them',
    Code.FailedPrecondition,
  );
  await assert.rejects(adaptor.describe('greet'), twice);
  await assert.rejects(
    adaptor.submit({
      agent: 'greet',
      envelope: {files: {}, args: {}},
      inputs: {},
    }),
    twice,
  );
  assert.deepEqual([...alpha.submitted, ...beta.submitted], []);
  await assert.rejects(
    drive(adaptor).start('nope', CALL, {cwd: caller}),
    failed('no agent nope', Code.NotFound),
  );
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
    drive(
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
    agents: async () => [nap],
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
    runs: async () => [{id: 'session-1', agent: 'nap', status: ended}],
    ...answers,
  };
}

test('what an upstream sends that breaks the protocol fails the call, naming the upstream', async () => {
  const via = (answers: Partial<Backend>) =>
    routed([
      upstream('good', answering({})),
      upstream('bad', answering(answers)),
    ]);
  const broke = (problem: string) =>
    failed(`the upstream bad broke tau's protocol: ${problem}`, Code.Internal);
  const blank: Agent = {
    name: 'blank',
    files: {card: {mode: 'out', description: ' '}},
  };
  await assert.rejects(
    via({agents: async () => [blank]}).agents(),
    broke(
      'the description of the agent blank breaks the spec: `files`: card: needs a `description`, saying what it is',
    ),
  );
  const nap = idle('nap').agent;
  await assert.rejects(
    via({agents: async () => [nap, nap]}).agents(),
    broke('it lists the agent nap twice'),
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
  await assert.rejects(
    via({
      runs: async () => [{id: '', agent: 'nap', status: {state: 'running'}}],
    }).runs(),
    broke('it listed a run without its id or its agent'),
  );
  await assert.rejects(
    via({
      runs: async () => [
        {
          id: 'session-2',
          agent: 'nap',
          status: {state: 'ended', result: 1, ok: true, failure: 'no'},
        },
      ],
    }).runs(),
    broke(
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
