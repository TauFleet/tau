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
import {defaultClient} from './index.js';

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

test("the default client runs as the tau command does: its adaptor the environment's, or the config's; a run it starts, another finishes, from its id", async () => {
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
  const run = await client.start(path.join(root, 'greet'), {}, {cwd: root});
  // Another, as the tau command makes one, finishes the run.
  const again = (await defaultClient({cwd: root, env})).hydrate(run.id);
  assert.equal(
    (await again.finish({targets: {card: 'card.txt'}, cwd: root})).ok,
    true,
  );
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
