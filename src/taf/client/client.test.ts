import assert from 'node:assert/strict';
import {existsSync, readFileSync, writeFileSync} from 'node:fs';
import path from 'node:path';
import {test} from 'node:test';
import type {Adaptor} from '../../adaptor/index.js';
import type {Agent} from '../../api/index.js';
import {CALL, EDIT, editor, homeAt} from '../../client/edit.test.util.js';
import {createClient} from '../../client/index.js';
import {createLoopbackAdaptor} from '../../loopback/index.js';
import {testDir, writeFiles} from '../../rpc/serve.test.util.js';
import type {TafAdaptor, TafJob} from '../adaptor/index.js';
import {
  createDummyAdaptor,
  DUMMY_TRACE,
  type DummyAgent,
  type DummyRun,
} from '../dummy/index.js';
import {createTafClient} from './index.js';

const tmp = testDir('tau-taf-client-');

/** The caller's folder `dir`, as {@link homeAt} fills it. */
function home(dir: string): string {
  return homeAt(path.join(tmp, dir));
}

/** A TAF that edits a site, as {@link EDIT} does, in a directory of its own. */
function editTaf(dir: string): string {
  return writeFiles(path.join(tmp, dir), {
    'PROMPT.md':
      'Edit ${site} by ${rules}, in a ${tone} tone, with ${extras}; report to ${report}, and write ${pages}. Your notes are in ${self}/notes.md.\n',
    'taf.json': JSON.stringify({
      description: 'Edits a site by its rules.',
      files: EDIT.files,
      args: EDIT.args,
      exclude: ['tests'],
    }),
    'notes.md': 'Be brief.\n',
    'skills/edit/SKILL.md': 'Edit.\n',
    'tests/case.md': 'not for the run\n',
  });
}

/**
 * A dummy agent that edits as {@link editor} does, and records each run it is
 * given, and what the TAF it was given holds.
 */
function tafEditor(
  seen: Array<{run: DummyRun; notes: string; tests: boolean}> = [],
): DummyAgent {
  const edit = editor();
  return async run => {
    seen.push({
      run,
      notes: readFileSync(path.join(run.rendered.self, 'notes.md'), 'utf8'),
      tests: existsSync(path.join(run.rendered.self, 'tests')),
    });
    return edit.run({
      placed: run.placed,
      signal: run.signal,
      trace: run.trace,
    });
  };
}

/** A dummy adaptor of its own, keeping what it keeps under `state`. */
function dummy(state: string, agent: DummyAgent): Adaptor & TafAdaptor {
  return createDummyAdaptor({agent, state: path.join(tmp, state)});
}

/** A TAF adaptor that records each job of a TAF, and hands it to `inner`. */
function recordingTafs(inner: TafAdaptor, jobs: TafJob[]): TafAdaptor {
  return {
    ...inner,
    submitTaf: (job, signal) => (jobs.push(job), inner.submitTaf(job, signal)),
  };
}

test('a TAF is run by its directory: described and checked where the caller is, and its TAF, but what it leaves out, goes with the call', async () => {
  const taf = editTaf('taf-anonymous');
  const caller = home('home-taf');
  const seen: Array<{run: DummyRun; notes: string; tests: boolean}> = [];
  const jobs: TafJob[] = [];
  const adaptor = dummy('state-anonymous', tafEditor(seen));
  const client = createClient({adaptors: {dummy: adaptor}});
  const tafs = createTafClient({
    client,
    adaptors: {dummy: recordingTafs(adaptor, jobs)},
  });

  // Read where the caller is; the backend is not asked, and knows no agent.
  const described: Agent = {...EDIT, name: 'taf-anonymous'};
  assert.deepEqual(await tafs.describe(taf), described);
  assert.deepEqual(
    (await tafs.check(taf, CALL, {cwd: caller})).paths.site,
    path.join(caller, 'site'),
  );
  assert.deepEqual(await client.agents(), {agents: [], missing: []});
  assert.deepEqual(await client.runs(), {runs: [], missing: []});

  const run = await tafs.start(taf, CALL, {cwd: caller});
  assert.match(run.id, /^dummy:/u);
  assert.deepEqual(await client.runs(), {
    runs: [
      {
        id: run.id,
        agent: 'taf-anonymous',
        status: {state: 'ended', result: 1, ok: true},
      },
    ],
    missing: [],
  });
  assert.deepEqual(await run.finish(), {
    result: 1,
    ok: true,
    text: 'Done.',
  });
  assert.equal(
    readFileSync(path.join(caller, 'out', 'report.md'), 'utf8'),
    'rules: rules\n',
  );

  // The TAF goes with the call, as the agent its name gives.
  const [job] = jobs as [TafJob];
  assert.equal(job.agent, 'taf-anonymous');
  assert.equal(job.taf.dir, taf);
  assert.deepEqual(job.inputs.rules, path.join(caller, 'style.md'));

  // The runner has its own copy of the TAF, without what `exclude` leaves out,
  // and renders the prompt with its places and where the TAF is.
  const [{run: given, notes, tests}] = seen as [
    {run: DummyRun; notes: string; tests: boolean},
  ];
  const {placed, rendered} = given;
  const at = (name: string) => placed.places[name] as string;
  assert.notEqual(rendered.self, taf);
  assert.equal(notes, 'Be brief.\n');
  assert.equal(tests, false);
  assert.equal(
    rendered.prompt,
    `Edit ${at('site')} by ${at('rules')}, in a dry, as ${at('rules')} says, tone, with ${at('extras')}; report to ${at('report')}, and write ${at('pages')}. Your notes are in ${rendered.self}/notes.md.\n`,
  );
  assert.deepEqual(rendered.context, {
    self: rendered.self,
    files: placed.places,
    args: {tone: `dry, as ${at('rules')} says,`},
  });
  assert.deepEqual(
    rendered.skills.map(({name}) => name),
    ['edit'],
  );
  assert.deepEqual((await run.trace()).format, DUMMY_TRACE);
  await run.release();
  assert.deepEqual(await client.runs(), {runs: [], missing: []});
});

test('a TAF registered with a backend is its agent, by its name, until it is unregistered', async () => {
  const taf = editTaf('edit-site');
  const caller = home('home-registered');
  const seen: Array<{run: DummyRun; notes: string; tests: boolean}> = [];
  const adaptors = {dummy: dummy('state-registered', tafEditor(seen))};
  const client = createClient({adaptors});
  const tafs = createTafClient({client, adaptors});
  const named: Agent = {...EDIT, name: 'edit-site'};
  const renamed: Agent = {...EDIT, name: 'editor'};
  assert.deepEqual(await tafs.register(taf), named);
  assert.deepEqual(await tafs.register(taf, {name: 'editor'}), renamed);
  assert.deepEqual(await client.agents(), {
    agents: [named, renamed],
    missing: [],
  });
  assert.deepEqual(await client.describe('editor'), renamed);

  // The backend keeps its own copy: what changes in the directory since does
  // not reach it, until it is registered again.
  writeFileSync(path.join(taf, 'notes.md'), 'Be thorough.\n');
  assert.deepEqual(await client.run('editor', CALL, {cwd: caller}), {
    result: 1,
    ok: true,
    text: 'Done.',
  });
  assert.equal(seen[0]?.notes, 'Be brief.\n');
  assert.equal(seen[0]?.tests, false);
  assert.equal(
    readFileSync(path.join(caller, 'out', 'report.md'), 'utf8'),
    'rules: rules\n',
  );
  await tafs.register(taf, {name: 'editor'});
  await client.run('editor', CALL, {cwd: home('home-registered-again')});
  assert.equal(seen[1]?.notes, 'Be thorough.\n');

  await tafs.unregister('edit-site');
  assert.deepEqual(await client.agents(), {agents: [renamed], missing: []});
  await assert.rejects(
    client.describe('edit-site'),
    /^Error: no agent edit-site$/u,
  );
});

test('a verb goes through the TAF adaptor it names, to the backend the client has by that name', async () => {
  const caller = home('home-mixed');
  const taf = editTaf('taf-mixed');
  const [first, second] = ['state-first', 'state-second'].map(state =>
    dummy(state, tafEditor()),
  ) as [Adaptor & TafAdaptor, Adaptor & TafAdaptor];
  const loopback = createLoopbackAdaptor({agents: []});
  const client = createClient({adaptors: {loopback, first, second}});
  const tafs = createTafClient({client, adaptors: {first, second}});
  const run = await tafs.start(taf, CALL, {cwd: caller});
  assert.match(run.id, /^first:/u);
  await run.release();
  assert.deepEqual(
    await tafs.run(taf, CALL, {cwd: caller, adaptor: 'second'}),
    {result: 1, ok: true, text: 'Done.'},
  );
  assert.equal(
    readFileSync(path.join(caller, 'out', 'report.md'), 'utf8'),
    'rules: rules\n',
  );
  await assert.rejects(
    tafs.run(taf, CALL, {cwd: caller, adaptor: 'loopback'}),
    /^Error: the adaptor loopback runs no TAFs$/u,
  );
});
