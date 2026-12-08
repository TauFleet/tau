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
import {fileRunStore} from '../client/store.js';
import {defaultClient, runsDir} from './index.js';

const tmp = mkdtempSync(path.join(os.tmpdir(), 'tau-setup-'));
after(() => rmSync(tmp, {recursive: true, force: true}));

/** A folder with a tau that writes a card, and a config file. */
function home(name: string, config: string): string {
  const root = path.join(tmp, name);
  mkdirSync(path.join(root, 'greet'), {recursive: true});
  writeFileSync(path.join(root, 'greet', 'PROMPT.md'), 'Write ${card}.\n');
  writeFileSync(
    path.join(root, 'greet', 'tau.json'),
    JSON.stringify({
      files: {card: {kind: 'file', mode: 'out', description: 'The card.'}},
    }),
  );
  writeFileSync(path.join(root, 'config.yaml'), config);
  return root;
}

test("the default client runs as the tau command does: its adaptor the environment's, or the config's; its runs its own, in memory, unless it keeps them in the state directory, as the command does, for another to find", async () => {
  const root = home('chosen', 'adaptor: rpc\n');
  const env = {
    TAU_CONFIG: path.join(root, 'config.yaml'),
    TAU_STATE_DIR: path.join(root, 'state'),
  };
  // The config's adaptor, unless the environment names another.
  assert.equal((await defaultClient({cwd: root, env})).adaptor, 'rpc');
  const client = await defaultClient({
    cwd: root,
    env: {...env, TAU_ADAPTOR: 'dummy'},
  });
  assert.equal(client.adaptor, 'dummy');
  const greet = path.join(root, 'greet');
  const own = await client.start(
    greet,
    {files: {card: 'card.txt'}},
    {
      cwd: root,
    },
  );
  await assert.rejects(
    (await defaultClient({cwd: root, env})).hydrate(own.id),
    /^Error: no run dummy:/u,
  );
  await own.release();
  const runs = fileRunStore(runsDir(env));
  const run = await (
    await defaultClient({cwd: root, env: {...env, TAU_ADAPTOR: 'dummy'}, runs})
  ).start(greet, {files: {card: 'card.txt'}}, {cwd: root});
  // Another, as the tau command makes one, finds the run.
  const again = await (
    await defaultClient({cwd: root, env, runs})
  ).hydrate(run.id);
  assert.equal((await again.finish()).ok, true);
  assert.equal(readFileSync(path.join(root, 'card.txt'), 'utf8'), '');
  await again.release();
});

test('the default client takes its adaptor from its options first, and dummy without any', async () => {
  const root = home('plain', '');
  const env = {
    TAU_CONFIG: path.join(root, 'config.yaml'),
    TAU_STATE_DIR: path.join(root, 'state'),
    TAU_ADAPTOR: 'rpc',
  };
  assert.equal(
    (await defaultClient({cwd: root, env, adaptor: 'dummy'})).adaptor,
    'dummy',
  );
  const {TAU_ADAPTOR: _, ...unnamed} = env;
  assert.equal(
    (await defaultClient({cwd: root, env: unnamed})).adaptor,
    'dummy',
  );
});
