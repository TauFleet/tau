import assert from 'node:assert/strict';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {after, test} from 'node:test';
import type {Adaptor} from '../adaptor/adaptor.js';
import type {Agent, Job, Status} from '../api/model.js';
import {
  createLoopbackAdaptor,
  LOOPBACK_TRACE,
  type LoopbackAgent,
  type LoopbackRun,
} from './loopback.js';

const tmp = mkdtempSync(path.join(os.tmpdir(), 'tau-loopback-test-'));
after(() => rmSync(tmp, {recursive: true, force: true}));

/** A folder of the test's, made fresh, holding a text to shout. */
function home(name: string): string {
  const root = path.join(tmp, name);
  mkdirSync(root, {recursive: true});
  writeFileSync(path.join(root, 'text.txt'), 'hello\n');
  return root;
}

/** A promise, and what resolves it. */
function deferred<T = void>(): {
  promise: Promise<T>;
  resolve: (value: T) => void;
} {
  let resolve: (value: T) => void = () => {};
  const promise = new Promise<T>(given => {
    resolve = given;
  });
  return {promise, resolve};
}

const SHOUT: Agent = {
  name: 'shout',
  description: 'Shouts a text.',
  files: {
    text: {kind: 'file', mode: 'in', description: 'What to shout.'},
    loud: {kind: 'file', mode: 'out', description: 'It, shouted.'},
  },
  args: {
    type: 'object',
    properties: {mark: {type: 'string', description: 'What ends it.'}},
  },
};

const ECHO: Agent = {name: 'echo', files: {}};

/** A job of {@link SHOUT}, its text from `root`, ending it with `mark`. */
function shoutJob(root: string, mark = '!'): Job {
  return {
    agent: 'shout',
    envelope: {
      files: {
        text: {mode: 'in', kind: 'file', base: 'text.txt'},
        loud: {mode: 'out', kind: 'file', base: 'loud.txt'},
      },
      args: {mark},
    },
    inputs: {text: path.join(root, 'text.txt')},
  };
}

/**
 * An agent that writes its text, uppercased, then its mark, to its loud file,
 * once `gate`, if given, resolves, and records each run it is given.
 */
function shouter(
  seen: LoopbackRun[] = [],
  gate: Promise<void> = Promise.resolve(),
): LoopbackAgent {
  return {
    agent: SHOUT,
    async run(run) {
      seen.push(run);
      run.trace({type: 'reading'});
      await gate;
      const {places, args} = run.placed;
      const text = readFileSync(places.text as string, 'utf8').trim();
      writeFileSync(
        places.loud as string,
        `${text.toUpperCase()}${String(args.mark)}\n`,
      );
      return {ok: true, text: 'Shouted.'};
    },
  };
}

/** The run `id`'s status, once it ended. */
async function ended(adaptor: Adaptor, id: string): Promise<Status> {
  for (;;) {
    const status = await adaptor.status(id);
    if (status.state === 'ended') return status;
    await new Promise(resolve => setTimeout(resolve, 5));
  }
}

test('the loopback backend lists its agents by name, and describes each as it was given', async () => {
  const adaptor = createLoopbackAdaptor({
    agents: [shouter(), {agent: ECHO, run: async () => ({ok: true, text: ''})}],
  });
  assert.deepEqual(await adaptor.agents(), {
    agents: [ECHO, SHOUT],
    missing: [],
  });
  assert.deepEqual(await adaptor.describe('shout'), SHOUT);
  await assert.rejects(adaptor.describe('nope'), /^Error: no agent nope$/u);
  const signal = AbortSignal.abort(new Error('stop'));
  await assert.rejects(adaptor.agents(signal), /^Error: stop$/u);
  await assert.rejects(adaptor.describe('shout', signal), /^Error: stop$/u);
});

test('an agent given twice, or whose description breaks the spec, is refused as the adaptor is made', () => {
  assert.throws(
    () => createLoopbackAdaptor({agents: [shouter(), shouter()]}),
    /^Error: the agent shout is given twice$/u,
  );
  assert.throws(
    () =>
      createLoopbackAdaptor({
        agents: [
          {
            agent: {
              name: 'odd',
              files: {text: {mode: 'both' as 'in', description: 'Text.'}},
            },
            run: async () => ({ok: true, text: ''}),
          },
        ],
      }),
    /^TypeError: the description of the agent odd breaks the spec: `files`: text: `mode` "both" is not one of in, out, replace$/u,
  );
});

test('a run runs in the background: it is submitted while it runs, and its result is kept, to be put as often as asked, until it is released', async () => {
  const root = home('background');
  const gate = deferred();
  const adaptor = createLoopbackAdaptor({
    agents: [shouter([], gate.promise)],
  });
  const id = await adaptor.submit(shoutJob(root));
  assert.deepEqual(await adaptor.status(id), {state: 'running'});
  assert.deepEqual(await adaptor.runs(), {
    runs: [{id, agent: 'shout', status: {state: 'running'}}],
    missing: [],
  });
  await assert.rejects(
    adaptor.result(id, {}),
    new Error(`the run ${id} has no result yet`),
  );

  gate.resolve();
  assert.deepEqual(await ended(adaptor, id), {
    state: 'ended',
    result: 1,
    ok: true,
  });
  const loud = path.join(root, 'loud.txt');
  assert.deepEqual(await adaptor.result(id, {loud}), {
    result: 1,
    report: {ok: true, text: 'Shouted.', outputs: {loud: {kind: 'file'}}},
  });
  assert.equal(readFileSync(loud, 'utf8'), 'HELLO!\n');
  // Again, elsewhere; and with no targets, nothing is put.
  const again = path.join(root, 'again.txt');
  await adaptor.result(id, {loud: again});
  assert.equal(readFileSync(again, 'utf8'), 'HELLO!\n');
  rmSync(loud);
  assert.equal((await adaptor.result(id, {})).report.ok, true);
  assert.equal(existsSync(loud), false);
  assert.deepEqual(await adaptor.runs(), {
    runs: [{id, agent: 'shout', status: {state: 'ended', result: 1, ok: true}}],
    missing: [],
  });

  await adaptor.release(id);
  assert.deepEqual(await adaptor.runs(), {runs: [], missing: []});
  for (const verb of [
    () => adaptor.status(id),
    () => adaptor.result(id, {}),
    () => adaptor.trace(id),
    () => adaptor.release(id),
  ]) {
    await assert.rejects(verb(), new Error(`no run ${id}`));
  }
});

test("a run's trace holds the backend's events and the agent's, in order", async () => {
  const root = home('trace');
  const job = shoutJob(root);
  const adaptor = createLoopbackAdaptor({agents: [shouter()]});
  const id = await adaptor.submit(job);
  await ended(adaptor, id);
  assert.deepEqual(await adaptor.trace(id), {
    format: LOOPBACK_TRACE,
    events: [
      {type: 'admitted', envelope: job.envelope},
      {type: 'reading'},
      {type: 'ended', ok: true, text: 'Shouted.'},
    ],
  });
  await adaptor.release(id);
});

test('the agent is given each file at a place of its own that keeps its base name, and its args expanded with the places', async () => {
  const root = home('places');
  const seen: LoopbackRun[] = [];
  const adaptor = createLoopbackAdaptor({agents: [shouter(seen)]});
  const id = await adaptor.submit(shoutJob(root, ' from ${text} to ${loud}'));
  await ended(adaptor, id);
  const [{placed}] = seen as [LoopbackRun];
  const {text, loud} = placed.places as {text: string; loud: string};
  assert.deepEqual(
    [text, loud].map(place => [
      path.isAbsolute(place),
      path.basename(path.dirname(place)),
      path.basename(place),
    ]),
    [
      [true, 'text', 'text.txt'],
      [true, 'loud', 'loud.txt'],
    ],
  );
  assert.deepEqual(placed.args, {mark: ` from ${text} to ${loud}`});
  const target = path.join(root, 'loud.txt');
  await adaptor.result(id, {loud: target});
  assert.equal(readFileSync(target, 'utf8'), `HELLO from ${text} to ${loud}\n`);
  // Its files are gone once it is released.
  await adaptor.release(id);
  assert.equal(existsSync(path.dirname(path.dirname(text))), false);
});

test('a run whose agent throws, or does not leave what the call asks, fails, and gives back nothing', async () => {
  const root = home('fails');
  const adaptor = createLoopbackAdaptor({
    agents: [
      {
        agent: SHOUT,
        async run({placed}) {
          if (placed.args.mark === 'dir') {
            mkdirSync(placed.places.loud as string);
            return {ok: true, text: 'A directory.'};
          }
          if (placed.args.mark === 'none') return {ok: true, text: 'Done.'};
          throw new Error('no model');
        },
      },
    ],
  });
  const failures = [];
  for (const mark of ['throw', 'none', 'dir']) {
    const id = await adaptor.submit(shoutJob(root, mark));
    const status = await ended(adaptor, id);
    assert.equal(status.state === 'ended' && status.ok, false);
    const {report} = await adaptor.result(id, {
      loud: path.join(root, 'loud.txt'),
    });
    assert.deepEqual(report.outputs, {});
    assert.equal(status.state === 'ended' && status.failure, report.failure);
    const {events} = await adaptor.trace(id);
    assert.deepEqual(events.at(-1), {
      type: 'ended',
      ok: false,
      text: report.text,
      failure: report.failure as string,
    });
    failures.push(report.failure);
    await adaptor.release(id);
  }
  assert.equal(failures[0], 'the agent failed: no model');
  assert.match(
    failures[1] ?? '',
    /^the run did not leave what the call asks:\n {2}loud: \S+\/loud\.txt does not exist$/u,
  );
  assert.match(
    failures[2] ?? '',
    /^the run did not leave what the call asks:\n {2}loud: \S+\/loud\.txt is not a file$/u,
  );
  assert.equal(existsSync(path.join(root, 'loud.txt')), false);
});

test('a run that failed gives back what its agent left that fits, which is put at its target', async () => {
  const root = home('failed-output');
  const adaptor = createLoopbackAdaptor({
    agents: [
      {
        agent: SHOUT,
        async run({placed}) {
          writeFileSync(placed.places.loud as string, 'out of words\n');
          return {ok: false, text: '', failure: 'the model gave up'};
        },
      },
    ],
  });
  const id = await adaptor.submit(shoutJob(root));
  await ended(adaptor, id);
  const loud = path.join(root, 'loud.txt');
  const {report} = await adaptor.result(id, {loud});
  assert.deepEqual(report, {
    ok: false,
    text: '',
    failure: 'the model gave up',
    outputs: {loud: {kind: 'file'}},
  });
  assert.equal(readFileSync(loud, 'utf8'), 'out of words\n');
  await adaptor.release(id);
});

test('a result is refused for a target a run that succeeded gives nothing back for, and puts nothing', async () => {
  const root = home('targets');
  const adaptor = createLoopbackAdaptor({agents: [shouter()]});
  const id = await adaptor.submit(shoutJob(root));
  await ended(adaptor, id);
  await assert.rejects(
    adaptor.result(id, {
      loud: path.join(root, 'loud.txt'),
      notes: path.join(root, 'notes.txt'),
    }),
    /^Error: the run gave nothing back for notes; it gave back loud$/u,
  );
  assert.equal(existsSync(path.join(root, 'loud.txt')), false);
  await adaptor.release(id);
});

test('releasing a running run aborts its signal, waits for its agent, and removes its files', async () => {
  const root = home('release');
  const started = deferred<LoopbackRun>();
  let stopped = false;
  const adaptor = createLoopbackAdaptor({
    agents: [
      {
        agent: SHOUT,
        async run(run) {
          started.resolve(run);
          await new Promise(resolve =>
            run.signal.addEventListener('abort', resolve, {once: true}),
          );
          await new Promise(resolve => setImmediate(resolve));
          stopped = true;
          return {ok: true, text: 'Stopped.'};
        },
      },
    ],
  });
  const id = await adaptor.submit(shoutJob(root));
  const {signal, placed} = await started.promise;
  const work = path.dirname(path.dirname(placed.places.text as string));
  assert.equal(existsSync(work), true);
  await adaptor.release(id);
  assert.equal(stopped, true);
  assert.equal(signal.aborted, true);
  assert.equal((signal.reason as Error).message, 'the run was released');
  assert.equal(existsSync(work), false);
  assert.deepEqual(await adaptor.runs(), {runs: [], missing: []});
});

test('a job the backend cannot run is refused, and nothing runs', async () => {
  const root = home('refused');
  const seen: LoopbackRun[] = [];
  const adaptor = createLoopbackAdaptor({agents: [shouter(seen)]});
  const job = shoutJob(root);
  await assert.rejects(
    adaptor.submit({...job, agent: 'nope'}),
    /^Error: no agent nope$/u,
  );
  await assert.rejects(
    adaptor.submit({
      ...job,
      envelope: {
        ...job.envelope,
        files: {
          ...job.envelope.files,
          loud: {mode: 'replace', kind: 'file', base: 'loud.txt'},
        },
      },
      inputs: {...job.inputs, loud: path.join(root, 'text.txt')},
    }),
    /^TypeError: the call does not fit the agent shout:\n {2}loud: is a `replace` in the call, and an `out` to the agent$/u,
  );
  await assert.rejects(
    adaptor.submit({...job, envelope: {...job.envelope, args: {mark: 1}}}),
    /^TypeError: the call does not fit the agent shout:\n {2}args\.mark: must be string$/u,
  );
  await assert.rejects(
    adaptor.submit(job, AbortSignal.abort(new Error('stop'))),
    /^Error: stop$/u,
  );
  assert.deepEqual(seen, []);
  assert.deepEqual(await adaptor.runs(), {runs: [], missing: []});
});
