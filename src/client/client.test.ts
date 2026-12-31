import assert from 'node:assert/strict';
import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {performance} from 'node:perf_hooks';
import {after, test} from 'node:test';
import type {
  Agent,
  AgentList,
  Call,
  CallFile,
  Job,
  ListedRun,
  Numbered,
  Outcome,
  Report,
  RunList,
  Status,
  Targets,
  Trace,
} from '../api/index.js';
import {type Adaptor, BackendUnreachable} from '../adaptor/index.js';
import {
  createLoopbackAdaptor,
  LOOPBACK_TRACE,
  type LoopbackAgent,
  type LoopbackRun,
} from '../loopback/index.js';
import {createClient} from './client.js';
import {CALL, EDIT, editor, homeAt} from './edit.test.util.js';

const tmp = mkdtempSync(path.join(os.tmpdir(), 'tau-client-'));
after(() => rmSync(tmp, {recursive: true, force: true}));

/** The caller's folder `dir`, as {@link homeAt} fills it. */
function home(dir: string): string {
  return homeAt(path.join(tmp, dir));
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
};

const WAIT: Agent = {name: 'wait', files: {}};

const FAIL: Agent = {name: 'fail', files: {}};

const SHOUT_CALL: Call = {files: {text: 'text.txt', loud: 'out/loud.txt'}};

/** An agent that writes its text, uppercased, to its loud file. */
const shouter: LoopbackAgent = {
  agent: SHOUT,
  async run({placed}): Promise<Outcome> {
    const text = readFileSync(placed.places.text as string, 'utf8');
    writeFileSync(placed.places.loud as string, text.toUpperCase());
    return {ok: true, text: 'Shouted.'};
  },
};

/** An agent that fails. */
const failer: LoopbackAgent = {
  agent: FAIL,
  async run() {
    throw new Error('no model');
  },
};

/**
 * An agent that waits until its run is stopped: `started` resolves with its run
 * once it began, and `stopped` once it gave up, after its signal aborted.
 */
function waiter(): {
  agent: LoopbackAgent;
  started: Promise<LoopbackRun>;
  stopped: Promise<void>;
} {
  const started = deferred<LoopbackRun>();
  const stopped = deferred();
  return {
    agent: {
      agent: WAIT,
      run(run) {
        started.resolve(run);
        return new Promise(resolve => {
          run.signal.addEventListener(
            'abort',
            () =>
              void setImmediate(() => {
                stopped.resolve();
                resolve({ok: false, text: 'Stopped.'});
              }),
            {once: true},
          );
        });
      },
    },
    started: started.promise,
    stopped: stopped.promise,
  };
}

function loopback(...agents: LoopbackAgent[]): Adaptor {
  return createLoopbackAdaptor({agents});
}

/** An adaptor that records each job, and hands it to `inner`. */
function recording(inner: Adaptor, jobs: Job[]): Adaptor {
  return {
    ...inner,
    submit: (job, signal) => (jobs.push(job), inner.submit(job, signal)),
  };
}

test("the client lists the backend's agents, and describes each by its name", async () => {
  const client = createClient({
    adaptors: {
      main: loopback(shouter, editor(), failer),
      other: loopback(waiter().agent),
    },
  });
  assert.deepEqual(await client.agents(), {
    agents: [EDIT, FAIL, SHOUT],
    missing: [],
  });
  assert.deepEqual(await client.describe('shout'), SHOUT);
  await assert.rejects(client.describe('nope'), /^Error: no agent nope$/u);
  // A verb asks the adaptor it names.
  assert.deepEqual(await client.agents({adaptor: 'other'}), {
    agents: [WAIT],
    missing: [],
  });
  assert.deepEqual(await client.describe('wait', {adaptor: 'other'}), WAIT);
  await assert.rejects(
    client.agents({adaptor: 'third'}),
    /^Error: no adaptor "third"; there are main, other$/u,
  );
});

test('a client is made of its adaptors, its verbs going through the first unless it names another', async () => {
  assert.throws(
    () => createClient({adaptors: {}}),
    /^Error: a client needs an adaptor$/u,
  );
  const adaptors = {first: loopback(shouter), second: loopback(failer)};
  assert.throws(
    () => createClient({adaptors, adaptor: 'third'}),
    /^Error: no adaptor "third"; there are first, second$/u,
  );
  assert.deepEqual(await createClient({adaptors}).agents(), {
    agents: [SHOUT],
    missing: [],
  });
  assert.deepEqual(await createClient({adaptors, adaptor: 'second'}).agents(), {
    agents: [FAIL],
    missing: [],
  });
});

test("a run goes from the caller's paths, through the adaptor, to the backend, and its outputs back to the paths", async () => {
  const caller = home('home-run');
  const seen: LoopbackRun[] = [];
  const jobs: Job[] = [];
  const client = createClient({
    adaptors: {loopback: recording(loopback(editor(seen)), jobs)},
  });
  assert.deepEqual(await client.run('edit', CALL, {cwd: caller}), {
    result: 1,
    ok: true,
    text: 'Done.',
  });

  // The client hands over the call without the caller's paths, each input with
  // the kind of what is at its path.
  const [job] = jobs as [Job];
  assert.equal(job.agent, 'edit');
  assert.deepEqual(job.envelope, {
    files: {
      site: {mode: 'replace', base: 'site', kind: 'dir'},
      rules: {mode: 'in', base: 'style.md', kind: 'file'},
      report: {mode: 'out', kind: 'file', base: 'report.md'},
      pages: {mode: 'out', kind: 'dir', base: 'pages'},
      extras: {mode: 'in', base: 'extras', kind: 'dir'},
    },
    args: {tone: 'dry, as ${rules} says,'},
  });
  assert.deepEqual(job.inputs, {
    site: path.join(caller, 'site'),
    rules: path.join(caller, 'style.md'),
    extras: [path.join(caller, 'style.md'), path.join(caller, 'site/kept.md')],
  });

  // The backend places each file, keeping its base name, and expands the args
  // with where it placed them.
  const [{placed}] = seen as [LoopbackRun];
  const at = (name: string) => placed.places[name] as string;
  assert.deepEqual(
    Object.fromEntries(
      Object.keys(job.envelope.files).map(name => [
        name,
        path.basename(at(name)),
      ]),
    ),
    {
      site: 'site',
      rules: 'style.md',
      report: 'report.md',
      pages: 'pages',
      extras: 'extras',
    },
  );
  assert.deepEqual(placed.args, {tone: `dry, as ${at('rules')} says,`});

  assert.deepEqual(readdirSync(path.join(caller, 'site')).sort(), [
    'index.md',
    'kept.md',
    'new',
  ]);
  assert.equal(
    readFileSync(path.join(caller, 'site', 'index.md'), 'utf8'),
    'new\n',
  );
  assert.equal(
    readFileSync(path.join(caller, 'site', 'new', 'page.md'), 'utf8'),
    'page\n',
  );
  assert.equal(
    readFileSync(path.join(caller, 'out', 'report.md'), 'utf8'),
    'rules: rules\n',
  );
  assert.deepEqual(readdirSync(path.join(caller, 'out', 'pages')), ['a.md']);
});

test('an `in` given several paths is a directory holding each, extra files travel with the modes the call gives them, and the args name them all', async () => {
  const caller = home('home-extras');
  const call: Call = {
    files: {
      ...CALL.files,
      notes: {mode: 'in', path: 'site/kept.md'},
      log: {mode: 'out', kind: 'file', path: 'out/log.md'},
    },
    args: {
      tone: 'dry',
      also: '${tone}, reading ${extras}',
      call: {files: {notes: '${notes}'}, args: {start: '$${notes}'}},
    },
  };
  const seen: LoopbackRun[] = [];
  const edit = editor(seen);
  const agent: LoopbackAgent = {
    agent: EDIT,
    async run(run) {
      const at = (name: string) => run.placed.places[name] as string;
      assert.deepEqual(readdirSync(at('extras')).sort(), [
        'kept.md',
        'style.md',
      ]);
      writeFileSync(at('log'), `read ${readFileSync(at('notes'), 'utf8')}`);
      return edit.run(run);
    },
  };
  assert.deepEqual(
    await createClient({adaptors: {loopback: loopback(agent)}}).run(
      'edit',
      call,
      {cwd: caller},
    ),
    {result: 1, ok: true, text: 'Done.'},
  );
  const [{placed}] = seen as [LoopbackRun];
  assert.deepEqual(Object.keys(placed.envelope.files).slice(5), [
    'notes',
    'log',
  ]);
  assert.deepEqual(placed.envelope.files.notes, {
    mode: 'in',
    kind: 'file',
    base: 'kept.md',
  });
  assert.deepEqual(placed.args, {
    tone: 'dry',
    also: `dry, reading ${placed.places.extras}`,
    call: {files: {notes: placed.places.notes}, args: {start: '${notes}'}},
  });
  assert.equal(
    readFileSync(path.join(caller, 'out', 'log.md'), 'utf8'),
    'read kept\n',
  );
});

test('a file given as a reference goes to the backend as it is given, with nothing of it, and nothing of it comes back', async () => {
  const caller = home('home-refs');
  const jobs: Job[] = [];
  const agent: LoopbackAgent = {
    agent: {
      name: 'fix',
      files: {
        repo: {kind: 'dir', mode: 'replace', description: 'What to fix.'},
        loud: {kind: 'file', mode: 'out', description: 'What changed.'},
      },
    },
    async run({placed}) {
      // What the backend knows by the reference.
      const {ref} = placed.envelope.files.repo as CallFile;
      writeFileSync(placed.places.loud as string, `fixed ${ref}`);
      return {ok: true, text: ''};
    },
  };
  const adaptors = {loopback: recording(loopback(agent), jobs)};
  const client = createClient({adaptors});
  const call: Call = {
    files: {repo: {ref: 'vol:data'}, loud: 'out/loud.txt'},
  };
  const run = await client.start('fix', call, {cwd: caller});
  assert.deepEqual(await run.finish(), {result: 1, ok: true, text: ''});
  assert.equal(
    readFileSync(path.join(caller, 'out', 'loud.txt'), 'utf8'),
    'fixed vol:data',
  );
  const [job] = jobs as [Job];
  assert.deepEqual(job.envelope.files.repo, {
    mode: 'replace',
    kind: 'dir',
    base: 'repo',
    ref: 'vol:data',
  });
  assert.deepEqual(job.inputs, {});
  // It has no output to put anywhere.
  await assert.rejects(
    run.result({targets: {repo: 'out/repo'}, cwd: caller}),
    /the run gave nothing back for repo; it gave back loud$/u,
  );
  await assert.rejects(
    run.result({targets: {loud: 'vol:logs'}, cwd: caller}),
    /^Error: loud: vol:logs is a reference, which only the call that starts a run gives; a path that begins so is given as \.\/vol:logs$/u,
  );
  await run.release();
});

test('a run whose agent fails, or does not leave what the call asks, fails, and puts nothing', async () => {
  const caller = home('home-fails');
  const lazy: LoopbackAgent = {
    agent: EDIT,
    run: async () => ({ok: true, text: 'Done.'}),
  };
  const outcome = await createClient({
    adaptors: {loopback: loopback(lazy)},
  }).run('edit', CALL, {cwd: caller});
  assert.equal(outcome.ok, false);
  assert.equal(outcome.text, 'Done.');
  assert.match(
    outcome.failure ?? '',
    /^the run did not leave what the call asks:\n {2}report: \S+\/report\.md does not exist\n {2}pages: /u,
  );
  assert.deepEqual(readdirSync(path.join(caller, 'out')), []);
  assert.equal(
    readFileSync(path.join(caller, 'site', 'index.md'), 'utf8'),
    'old\n',
  );

  assert.deepEqual(
    await createClient({adaptors: {loopback: loopback(failer)}}).run(
      'fail',
      {},
    ),
    {
      result: 1,
      ok: false,
      text: '',
      failure: 'the agent failed: no model',
    },
  );
});

test('check resolves a call that fits the agent, its paths against cwd, and starts nothing', async () => {
  const caller = home('home-check');
  const adaptor = loopback(editor());
  const client = createClient({adaptors: {loopback: adaptor}});
  assert.deepEqual(await client.check('edit', CALL, {cwd: caller}), {
    files: {
      site: {mode: 'replace', kind: 'dir', base: 'site'},
      rules: {mode: 'in', kind: 'file', base: 'style.md'},
      report: {mode: 'out', kind: 'file', base: 'report.md'},
      pages: {mode: 'out', kind: 'dir', base: 'pages'},
      extras: {mode: 'in', kind: 'dir', base: 'extras'},
    },
    paths: {
      site: path.join(caller, 'site'),
      rules: path.join(caller, 'style.md'),
      report: path.join(caller, 'out/report.md'),
      pages: path.join(caller, 'out/pages'),
      extras: [
        path.join(caller, 'style.md'),
        path.join(caller, 'site/kept.md'),
      ],
    },
    args: {tone: 'dry, as ${rules} says,'},
  });
  assert.deepEqual(await adaptor.runs(), {runs: [], missing: []});
});

test("the call and the caller's paths are checked before the run goes anywhere", async () => {
  const caller = home('home-unfit');
  const jobs: Job[] = [];
  const client = createClient({
    adaptors: {loopback: recording(loopback(editor()), jobs)},
  });
  // Parsed from JSON, as the command reads one, so that it may be malformed.
  const files = (more: object): Call =>
    JSON.parse(JSON.stringify({...CALL, files: {...CALL.files, ...more}}));
  for (const verb of [client.check, client.start]) {
    await assert.rejects(
      verb('edit', files({rules: 'missing.md'}), {cwd: caller}),
      /^Error: the caller's paths do not fit the call:\n {2}rules: \S+\/missing\.md does not exist$/u,
    );
  }
  await assert.rejects(
    client.start('edit', files({rules: {$in: 'style.md'}}), {cwd: caller}),
    /^TypeError: the call is malformed:\n {2}rules: \{"\$in":"style\.md"\} is neither a path, a list of paths, nor a file, \{mode, path, kind\} or \{mode, ref, kind\}, whose path only an `out` may leave out$/u,
  );
  await assert.rejects(
    client.start('edit', {files: CALL.files}, {cwd: caller}),
    /^TypeError: the call does not fit the agent edit:\n {2}args: must have required property 'tone'$/u,
  );
  await assert.rejects(
    client.start('edit', files({rules: {mode: 'out', path: 'style.md'}}), {
      cwd: caller,
    }),
    /^TypeError: the call does not fit the agent edit:\n {2}rules: is an `out` in the call, and an `in` to the agent$/u,
  );
  await assert.rejects(
    client.start('edit', files({report: 'nowhere/report.md'}), {cwd: caller}),
    /^Error: the caller's paths do not fit the call:\n {2}report: cannot go in \S+\/nowhere, which does not exist$/u,
  );
  await assert.rejects(
    client.start('edit', files({extras: ['style.md', 'out/style.md']}), {
      cwd: caller,
    }),
    /extras: is given several paths named style\.md, which one directory cannot hold$/u,
  );
  // Only a run whose result is asked for later leaves out an `out`'s path.
  const {report: _report, ...rest} = CALL.files;
  await assert.rejects(
    client.check('edit', {files: rest, args: CALL.args}, {cwd: caller}),
    /^TypeError: the call does not fit the agent edit:\n {2}no path for report$/u,
  );
  await assert.rejects(
    client.check('edit', files({report: {mode: 'out'}}), {cwd: caller}),
    /report: has no path, which only a run whose result is asked for later leaves out$/u,
  );
  await assert.rejects(
    client.start('nope', {}, {cwd: caller}),
    /^Error: no agent nope$/u,
  );
  assert.equal(jobs.length, 0);
});

test('a run started without the paths of its `out` files is finished as often as asked, from its id alone, each time putting the outputs it is given targets for, until it is released', async () => {
  const caller = home('home-later');
  const jobs: Job[] = [];
  const adaptor = loopback({
    agent: EDIT,
    async run(run) {
      writeFileSync(run.placed.places.log as string, 'log\n');
      return editor().run(run);
    },
  });
  const {report: _report, pages: _pages, ...inputs} = CALL.files;
  const run = await createClient({
    adaptors: {loopback: recording(adaptor, jobs)},
  }).start(
    'edit',
    {files: {...inputs, log: {mode: 'out', kind: 'file'}}, args: CALL.args},
    {cwd: caller},
  );
  assert.match(run.id, /^loopback:/u);
  // An `out` given no path has a place named after it.
  const {files} = (jobs[0] as Job).envelope;
  assert.deepEqual(
    [files.report, files.pages, files.log],
    [
      {mode: 'out', kind: 'file', base: 'report'},
      {mode: 'out', kind: 'dir', base: 'pages'},
      {mode: 'out', kind: 'file', base: 'log'},
    ],
  );

  // Another client, on the same backend, finishes it from its id.
  const same = createClient({adaptors: {loopback: adaptor}}).hydrate(run.id);
  assert.equal(same.id, run.id);
  const targets = {report: 'out/report.md'};
  assert.deepEqual(await same.finish({targets, cwd: caller}), {
    result: 1,
    ok: true,
    text: 'Done.',
  });
  assert.deepEqual(readdirSync(path.join(caller, 'out')), ['report.md']);
  assert.equal(
    readFileSync(path.join(caller, 'out', 'report.md'), 'utf8'),
    'rules: rules\n',
  );
  // The site, a `replace` given no target, is left as it is.
  assert.equal(
    readFileSync(path.join(caller, 'site', 'index.md'), 'utf8'),
    'old\n',
  );

  writeFileSync(path.join(caller, 'out', 'report.md'), 'changed since\n');
  assert.deepEqual(
    await same.result({
      targets: {...targets, site: path.join(caller, 'site'), log: 'out/log.md'},
      cwd: caller,
    }),
    {result: 1, ok: true, text: 'Done.'},
  );
  assert.equal(
    readFileSync(path.join(caller, 'out', 'report.md'), 'utf8'),
    'rules: rules\n',
  );
  assert.equal(
    readFileSync(path.join(caller, 'out', 'log.md'), 'utf8'),
    'log\n',
  );
  assert.equal(
    readFileSync(path.join(caller, 'site', 'index.md'), 'utf8'),
    'new\n',
  );
  assert.deepEqual(await same.status(), {
    state: 'ended',
    result: 1,
    ok: true,
  });
  await same.release();
  await assert.rejects(same.finish(), /^Error: no run /u);
  await assert.rejects(run.status(), /^Error: no run /u);
});

test("a run holds its call's targets, and a run made from its id none", async () => {
  const caller = home('home-held');
  const client = createClient({adaptors: {loopback: loopback(shouter)}});
  const run = await client.start('shout', SHOUT_CALL, {cwd: caller});
  const hydrated = client.hydrate(run.id);
  assert.deepEqual(await hydrated.finish(), {
    result: 1,
    ok: true,
    text: 'Shouted.',
  });
  assert.deepEqual(readdirSync(path.join(caller, 'out')), []);
  assert.deepEqual(await run.finish(), {
    result: 1,
    ok: true,
    text: 'Shouted.',
  });
  assert.equal(
    readFileSync(path.join(caller, 'out', 'loud.txt'), 'utf8'),
    'HELLO\n',
  );
  await run.release();
});

test('targets are checked before anything is put: each a path, in a directory that exists, and each given back by a run that succeeded', async () => {
  const caller = home('home-targets');
  const run = await createClient({
    adaptors: {loopback: loopback(editor())},
  }).start(
    'edit',
    {
      files: {site: 'site', rules: 'style.md', extras: 'style.md'},
      args: {tone: 'dry'},
    },
    {cwd: caller},
  );
  await assert.rejects(
    run.finish({targets: {report: ''}, cwd: caller}),
    /^Error: report: a path cannot be empty$/u,
  );
  await assert.rejects(
    run.finish({targets: {report: 'nowhere/report.md'}, cwd: caller}),
    /^Error: the targets do not fit:\n {2}report: cannot go in \S+\/nowhere, which does not exist$/u,
  );
  await assert.rejects(
    run.finish({
      targets: {report: 'out/report.md', notes: 'out/notes.md'},
      cwd: caller,
    }),
    /^Error: the run gave nothing back for notes; it gave back site, report, pages$/u,
  );
  assert.deepEqual(readdirSync(path.join(caller, 'out')), []);
  await run.release();
});

test("a run's id names its adaptor; the runs the backend knows are listed by such ids, until each is released", async () => {
  const caller = home('home-runs');
  const wait = waiter();
  const client = createClient({
    adaptors: {loopback: loopback(shouter, wait.agent)},
  });
  const shouted = await client.start('shout', SHOUT_CALL, {cwd: caller});
  await shouted.finish();
  const waiting = await client.start('wait', {});
  await wait.started;
  const listed: ListedRun[] = [
    {
      id: shouted.id,
      agent: 'shout',
      status: {state: 'ended', result: 1, ok: true},
    },
    {id: waiting.id, agent: 'wait', status: {state: 'running'}},
  ];
  assert.deepEqual(await client.runs(), {runs: listed, missing: []});
  for (const {id} of listed) {
    assert.match(id, /^loopback:./u);
  }
  assert.deepEqual(await client.hydrate(waiting.id).status(), {
    state: 'running',
  });
  await client.hydrate(shouted.id).release();
  assert.deepEqual(await client.runs(), {runs: listed.slice(1), missing: []});
  await waiting.release();
  assert.deepEqual(await client.runs(), {runs: [], missing: []});
});

test('a run is made from an id that names an adaptor of the client', () => {
  const client = createClient({adaptors: {loopback: loopback(shouter)}});
  for (const id of ['run-1', ':run-1']) {
    assert.throws(
      () => client.hydrate(id),
      new Error(`no run ${id}: a run's id is <adaptor>:<its id>`),
    );
  }
  assert.throws(
    () => client.hydrate('other:run-1'),
    /^Error: no adaptor "other"; there are loopback$/u,
  );
  // The rest of the id is the adaptor's, colons and all.
  assert.equal(client.hydrate('loopback:a:b').id, 'loopback:a:b');
});

test("a run's trace holds the backend's events and the agent's, in order, and run gives it before it releases the run", async () => {
  const caller = home('home-trace');
  const jobs: Job[] = [];
  const adaptor = recording(loopback(editor()), jobs);
  const traces: Trace[] = [];
  const client = createClient({adaptors: {loopback: adaptor}});
  await client.run('edit', CALL, {
    cwd: caller,
    trace: trace => void traces.push(trace),
  });
  assert.deepEqual(traces, [
    {
      format: LOOPBACK_TRACE,
      events: [
        {type: 'admitted', envelope: (jobs[0] as Job).envelope},
        {type: 'edited'},
        {type: 'ended', ok: true, text: 'Done.'},
      ],
    },
  ]);
  assert.deepEqual(await client.runs(), {runs: [], missing: []});
});

test('a run whose trace cannot be taken is released, and the run throws why', async () => {
  const adaptor = loopback(shouter);
  await assert.rejects(
    createClient({adaptors: {loopback: adaptor}}).run('shout', SHOUT_CALL, {
      cwd: home('home-trace-fails'),
      trace: () => {
        throw new Error('disk full');
      },
    }),
    /^Error: disk full$/u,
  );
  assert.deepEqual(await adaptor.runs(), {runs: [], missing: []});
});

test('releasing a running run stops its agent, and waits for it', async () => {
  const wait = waiter();
  const client = createClient({adaptors: {loopback: loopback(wait.agent)}});
  const run = await client.start('wait', {});
  const {signal} = await wait.started;
  assert.deepEqual(await run.status(), {state: 'running'});
  await assert.rejects(run.result(), /^Error: the run \S+ has no result yet$/u);
  let stopped = false;
  void wait.stopped.then(() => {
    stopped = true;
  });
  await run.release();
  assert.equal(stopped, true);
  assert.equal(signal.aborted, true);
  assert.deepEqual(await client.runs(), {runs: [], missing: []});
  await assert.rejects(run.status(), /^Error: no run /u);
});

test('aborting a run releases it, stopping its agent, and the run throws the reason', async () => {
  const wait = waiter();
  const adaptor = loopback(wait.agent);
  const controller = new AbortController();
  const running = createClient({adaptors: {loopback: adaptor}}).run(
    'wait',
    {},
    {signal: controller.signal},
  );
  const {signal} = await wait.started;
  controller.abort(new Error('stop'));
  await assert.rejects(running, /^Error: stop$/u);
  assert.equal(signal.aborted, true);
  assert.deepEqual(await adaptor.runs(), {runs: [], missing: []});
});

test('aborting finish stops the waiting, not the run', async () => {
  const wait = waiter();
  const client = createClient({adaptors: {loopback: loopback(wait.agent)}});
  const run = await client.start('wait', {});
  await wait.started;
  const controller = new AbortController();
  const finishing = run.finish({signal: controller.signal});
  controller.abort(new Error('stop'));
  await assert.rejects(finishing, /^Error: stop$/u);
  assert.deepEqual(await run.status(), {state: 'running'});
  await run.release();
});

test('a verb given an aborted signal throws its reason, and starts nothing', async () => {
  const adaptor = loopback(shouter);
  const client = createClient({adaptors: {loopback: adaptor}});
  const signal = AbortSignal.abort(new Error('stop'));
  const caller = home('home-aborted');
  await assert.rejects(client.agents({signal}), /^Error: stop$/u);
  await assert.rejects(client.describe('shout', {signal}), /^Error: stop$/u);
  await assert.rejects(
    client.check('shout', SHOUT_CALL, {cwd: caller, signal}),
    /^Error: stop$/u,
  );
  await assert.rejects(
    client.run('shout', SHOUT_CALL, {cwd: caller, signal}),
    /^Error: stop$/u,
  );
  await assert.rejects(client.runs({signal}), /^Error: stop$/u);
  assert.deepEqual(await adaptor.runs(), {runs: [], missing: []});
  assert.equal(existsSync(path.join(caller, 'out', 'loud.txt')), false);
});

/**
 * An adaptor in this process whose runs of {@link SHOUT} say they are running
 * for the first {@link FakeAdaptor.running} times their status is asked, then
 * ended with result {@link FakeAdaptor.results}, which a test moves on, as when
 * a run's agent was asked to do better.
 */
class FakeAdaptor implements Adaptor {
  readonly released: string[] = [];
  readonly deliveries: Targets[] = [];
  /** When each status was asked, in milliseconds. */
  readonly asked: number[] = [];
  submitted = 0;
  results = 1;
  running = 0;

  constructor(
    private readonly report: (result: number) => Report = result => ({
      ok: true,
      text: `result ${result}`,
      outputs: {loud: {kind: 'file'}},
    }),
    /** What the trace waits for before it is given. */
    private readonly traced: Promise<void> = Promise.resolve(),
  ) {}

  private get ended(): boolean {
    return this.asked.length > this.running;
  }

  async agents(): Promise<AgentList> {
    return {agents: [SHOUT], missing: []};
  }

  async describe(name: string): Promise<Agent> {
    if (name !== SHOUT.name) throw new Error(`no agent ${name}`);
    return SHOUT;
  }

  async submit(): Promise<string> {
    return `run-${this.submitted++}`;
  }

  async status(_id: string, signal?: AbortSignal): Promise<Status> {
    signal?.throwIfAborted();
    this.asked.push(performance.now());
    if (!this.ended) return {state: 'running'};
    const {ok, failure} = this.report(this.results);
    return failure === undefined
      ? {state: 'ended', result: this.results, ok}
      : {state: 'ended', result: this.results, ok, failure};
  }

  async result(
    _id: string,
    targets: Targets,
    signal?: AbortSignal,
  ): Promise<Numbered> {
    signal?.throwIfAborted();
    if (!this.ended) throw new Error('no result yet');
    this.deliveries.push(targets);
    return {result: this.results, report: this.report(this.results)};
  }

  async trace(_id: string, signal?: AbortSignal): Promise<Trace> {
    await new Promise<void>((resolve, reject) => {
      signal?.addEventListener('abort', () => reject(signal.reason), {
        once: true,
      });
      void this.traced.then(resolve);
    });
    return {format: 'fake', events: [{results: this.results}]};
  }

  async release(id: string): Promise<void> {
    this.released.push(id);
  }

  async runs(): Promise<RunList> {
    return {runs: [], missing: []};
  }
}

test('finishing again gives the latest result, as often as asked, until the run is released', async () => {
  const caller = home('home-follow');
  const adaptor = new FakeAdaptor();
  const run = await createClient({adaptors: {fake: adaptor}}).start(
    'shout',
    SHOUT_CALL,
    {cwd: caller},
  );
  assert.equal(run.id, 'fake:run-0');
  const first = {result: 1, ok: true, text: 'result 1'};
  assert.deepEqual(await run.finish(), first);
  assert.deepEqual(await run.finish(), first);
  adaptor.results = 2;
  assert.deepEqual(await run.status(), {state: 'ended', result: 2, ok: true});
  const second = {result: 2, ok: true, text: 'result 2'};
  assert.deepEqual(await run.result(), second);
  assert.deepEqual(await run.finish(), second);
  assert.deepEqual(adaptor.released, []);
  assert.deepEqual(await run.trace(), {
    format: 'fake',
    events: [{results: 2}],
  });
  await run.release();
  assert.deepEqual(adaptor.released, ['run-0']);
  // The adaptor is told where each output goes: the call's targets.
  assert.deepEqual(adaptor.deliveries[0], {
    loud: path.join(caller, 'out/loud.txt'),
  });
});

test("finishing asks a running run's status, pausing longer each time, until it ended; its result is refused till then", async () => {
  const adaptor = new FakeAdaptor();
  adaptor.running = 4;
  const run = await createClient({adaptors: {fake: adaptor}}).start(
    'shout',
    SHOUT_CALL,
    {cwd: home('home-poll')},
  );
  assert.deepEqual(await run.status(), {state: 'running'});
  await assert.rejects(run.result(), /^Error: no result yet$/u);
  assert.deepEqual(await run.finish(), {
    result: 1,
    ok: true,
    text: 'result 1',
  });
  // Asked once by the test, then at once, and after 100 ms, 200 and 400 more.
  const pauses = adaptor.asked.slice(1).map((at, index) => {
    return at - (adaptor.asked[index] as number);
  });
  assert.equal(pauses.length, 4);
  for (const [index, least] of [0, 100, 200, 400].entries()) {
    assert.ok(
      (pauses[index] as number) >= least - 5,
      `paused ${pauses.join(', ')} ms`,
    );
  }
  await run.release();
});

test('aborting a run while its trace is fetched releases it once, and the run throws the reason', async () => {
  const adaptor = new FakeAdaptor(undefined, new Promise(() => {}));
  const controller = new AbortController();
  const running = createClient({adaptors: {fake: adaptor}}).run(
    'shout',
    SHOUT_CALL,
    {
      cwd: home('home-abort-trace'),
      signal: controller.signal,
      trace: () => {},
    },
  );
  while (adaptor.deliveries.length === 0) {
    await new Promise(resolve => setImmediate(resolve));
  }
  controller.abort(new Error('stop'));
  await assert.rejects(running, /^Error: stop$/u);
  assert.deepEqual(adaptor.released, ['run-0']);
});

test('a run whose waiting fails is released, and the run throws why, and why it could not be released, if it could not', async () => {
  const adaptor = new FakeAdaptor();
  adaptor.status = async () => {
    throw new Error('the backend is gone');
  };
  const client = createClient({adaptors: {fake: adaptor}});
  const caller = home('home-gone');
  await assert.rejects(
    client.run('shout', SHOUT_CALL, {cwd: caller}),
    /^Error: the backend is gone$/u,
  );
  assert.deepEqual(adaptor.released, ['run-0']);

  adaptor.release = async () => {
    throw new Error('the backend is still gone');
  };
  await assert.rejects(
    client.run('shout', SHOUT_CALL, {cwd: caller}),
    (error: AggregateError) => {
      assert.equal(
        error.message,
        'the run fake:run-1 failed, and could not be released: the backend is still gone',
      );
      assert.deepEqual(
        error.errors.map(({message}: Error) => message),
        ['the backend is gone', 'the backend is still gone'],
      );
      return true;
    },
  );
});

test('a run that ended gives its result when its backend cannot be reached to release it', async () => {
  const adaptor = new FakeAdaptor();
  adaptor.release = async () => {
    throw new BackendUnreachable('no backend');
  };
  assert.deepEqual(
    await createClient({adaptors: {fake: adaptor}}).run('shout', SHOUT_CALL, {
      cwd: home('home-unreleased'),
    }),
    {result: 1, ok: true, text: 'result 1'},
  );
});

test('a report from an adaptor that does not give back what its targets ask is a run that failed', async () => {
  const adaptor = new FakeAdaptor(() => ({
    ok: true,
    text: 'Done.',
    outputs: {},
  }));
  assert.deepEqual(
    await createClient({adaptors: {odd: adaptor}}).run('shout', SHOUT_CALL, {
      cwd: home('home-odd'),
    }),
    {
      result: 1,
      ok: false,
      text: 'Done.',
      failure:
        'the adaptor odd broke the protocol: the run gave nothing back for loud; it gave back nothing',
    },
  );
});

test("an agent the caller brings is checked by its description and its own check, and handed over its own way, its run then the adaptor's", async () => {
  const caller = home('home-brought');
  const inner = loopback(shouter);
  const own: Job[] = [];
  const named: Job[] = [];
  // The backend's own way to take a run of it, beside tau's submit.
  const brought = {
    agent: {...SHOUT, name: 'brought'},
    check: ({args}: {args: object}) => {
      if ('quiet' in args) throw new Error('it is never quiet');
    },
    submit: (job: Job) => (
      own.push(job),
      inner.submit({...job, agent: 'shout'})
    ),
  };
  const client = createClient({
    adaptors: {loopback: recording(inner, named)},
  });
  assert.equal(
    (await client.check(brought, SHOUT_CALL, {cwd: caller})).paths.text,
    path.join(caller, 'text.txt'),
  );
  const run = await client.start(brought, SHOUT_CALL, {cwd: caller});
  assert.match(run.id, /^loopback:/u);
  assert.deepEqual(
    (await client.runs()).runs.map(({id}) => id),
    [run.id],
  );
  const again = client.hydrate(run.id);
  assert.equal((await again.finish({targets: {}})).text, 'Shouted.');
  await again.release();
  assert.deepEqual(await client.run(brought, SHOUT_CALL, {cwd: caller}), {
    result: 1,
    ok: true,
    text: 'Shouted.',
  });
  assert.equal(
    readFileSync(path.join(caller, 'out', 'loud.txt'), 'utf8'),
    'HELLO\n',
  );
  assert.deepEqual(
    own.map(({agent}) => agent),
    ['brought', 'brought'],
  );
  assert.deepEqual(named, []);
});
