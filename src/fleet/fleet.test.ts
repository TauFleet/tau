import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import path from 'node:path';
import {after, test} from 'node:test';
import {createRouterTransport} from '@connectrpc/connect';
import {connectNodeAdapter} from '@connectrpc/connect-node';
import {createClient} from '../client/index.js';
import {
  CALL,
  FAKE_TRACE,
  home as homeAt,
} from '../rpc/fake-backend.test.util.js';
import {routes as tauRoutes, rpcTransport} from '../rpc/index.js';
import {serveHttp2, testDir} from '../rpc/serve.test.util.js';
import {router} from '../router/index.js';
import {createTafClient} from '../taf/client/index.js';
import {greet, greetTaf, writer} from '../taf/rpc/fake-backend.test.util.js';
import {routes, type TafBackend} from '../taf/rpc/index.js';
import {
  createFleetAdaptor,
  createFleetTafAdaptor,
  FLEET_TAF_SERVICE,
  FLEET_TAU_SERVICE,
} from './index.js';

const tmp = testDir('tau-fleet-');

const TAF = greetTaf(path.join(tmp, 'greet'));

/** A caller's folder, with its style. */
function home(dir: string): string {
  return homeAt(path.join(tmp, dir));
}

/**
 * A gateway of fleet's, as the fleet adaptor reaches it, on a socket of the
 * test's: its service `tau`, tau's router in front of `runner` alone, which it
 * has as the upstream `taf`, and the service `taf`, `runner`; the path of each
 * call it is sent kept in `calls`, in order.
 */
async function gateway(
  runner: TafBackend,
): Promise<{socket: string; calls: string[]}> {
  const calls: string[] = [];
  const served = routes(() => runner);
  const handler = connectNodeAdapter({
    routes: tauRoutes(() =>
      router(async () => [
        {name: FLEET_TAF_SERVICE, transport: createRouterTransport(served)},
      ]),
    ),
    requestPathPrefix: `/services/${FLEET_TAU_SERVICE}`,
    fallback: connectNodeAdapter({
      routes: served,
      requestPathPrefix: `/services/${FLEET_TAF_SERVICE}`,
    }),
  });
  const socket = path.join(tmp, `${Math.random().toString(36).slice(2)}.sock`);
  await serveHttp2(socket, (request, response) => {
    calls.push(request.url);
    handler(request, response);
  });
  return {socket, calls};
}

test("the fleet adaptor goes to fleet's service tau for agents and runs, and to its service taf for TAFs, whose runs tau knows as taf/<id>", async () => {
  const caller = home('home-fleet');
  const runner = writer(tmp);
  const {socket, calls} = await gateway(runner);
  const before = process.env.FLEET_ADDRESS;
  process.env.FLEET_ADDRESS = socket;
  after(() => {
    if (before === undefined) {
      delete process.env.FLEET_ADDRESS;
    } else {
      process.env.FLEET_ADDRESS = before;
    }
  });
  const client = createClient({
    adaptors: {fleet: createFleetAdaptor({project: caller})},
  });
  const tafs = createTafClient({
    client,
    adaptors: {fleet: createFleetTafAdaptor({project: caller})},
  });
  assert.deepEqual(await tafs.register(TAF), greet('greet'));
  assert.deepEqual(await client.agents(), {
    agents: [greet('greet')],
    missing: [],
  });
  const run = await tafs.start(TAF, CALL, {cwd: caller});
  const [listed] = (await runner.runs()).runs;
  assert.ok(listed !== undefined);
  const {id} = listed;
  assert.equal(run.id, `fleet:taf/${id}`);
  assert.deepEqual(runner.submitted, [
    {agent: 'greet', project: caller, brought: true},
  ]);
  // Another process finds the run by its id alone, through tau's router.
  const other = createClient({adaptors: {fleet: createFleetAdaptor()}});
  const same = other.hydrate(run.id);
  assert.deepEqual(
    await same.finish({targets: {card: 'card.txt'}, cwd: caller}),
    {result: 1, ok: true, text: 'Wrote 1.'},
  );
  assert.equal(
    readFileSync(path.join(caller, 'card.txt'), 'utf8'),
    'Hello, Ana, warmly. (1)\n',
  );
  assert.deepEqual(await other.runs(), {
    runs: [
      {
        id: run.id,
        agent: 'greet',
        status: {state: 'ended', result: 1, ok: true},
      },
    ],
    missing: [],
  });
  assert.equal((await same.trace()).format, FAKE_TRACE);
  await same.release();
  assert.deepEqual(runner.released, [id]);
  assert.deepEqual(
    [...new Set(calls)],
    [
      '/services/taf/taf.v1.Registry/Register',
      '/services/tau/tau.v1.Agents/List',
      '/services/taf/taf.v1.Tafs/Submit',
      '/services/tau/tau.v1.Runs/Status',
      '/services/tau/tau.v1.Runs/Result',
      '/services/tau/tau.v1.Runs/List',
      '/services/tau/tau.v1.Runs/Trace',
      '/services/tau/tau.v1.Runs/Release',
    ],
  );
});

test("the fleet adaptor given its transports goes to fleet's services through them, by their names", async () => {
  const caller = home('home-fleet-transport');
  const runner = writer(tmp);
  const {socket, calls} = await gateway(runner);
  const named: string[] = [];
  const options = {
    project: caller,
    transport: (service: string) => {
      named.push(service);
      return rpcTransport({socket, path: `/services/${service}`});
    },
  };
  const tafs = createTafClient({
    client: createClient({adaptors: {fleet: createFleetAdaptor(options)}}),
    adaptors: {fleet: createFleetTafAdaptor(options)},
  });
  const run = await tafs.start(TAF, CALL, {cwd: caller});
  assert.match(run.id, /^fleet:taf\//u);
  assert.equal((await run.finish({cwd: caller})).ok, true);
  assert.deepEqual(named.sort(), ['taf', 'tau']);
  assert.ok(calls.includes('/services/taf/taf.v1.Tafs/Submit'));
  assert.ok(calls.includes('/services/tau/tau.v1.Runs/Result'));
});
