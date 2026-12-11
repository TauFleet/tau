import assert from 'node:assert/strict';
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {after, test} from 'node:test';
import {
  createDummyAdaptor,
  type DummyAgent,
  type DummyRun,
} from '../adaptors/dummy.js';
import type {
  Call,
  Job,
  Numbered,
  Report,
  Status,
  Targets,
  Trace,
} from '../core/model.js';
import type {WireAdaptor} from './adaptor.js';
import {createClient} from './client.js';

const tmp = mkdtempSync(path.join(os.tmpdir(), 'tau-client-'));
after(() => rmSync(tmp, {recursive: true, force: true}));

/**
 * Writes `files` under `dir`, made fresh in the test directory, and returns its
 * absolute path.
 */
function write(dir: string, files: Record<string, string>): string {
  const root = path.join(tmp, dir);
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, file)), {recursive: true});
    if (file.endsWith('/')) {
      mkdirSync(path.join(root, file), {recursive: true});
    } else {
      writeFileSync(path.join(root, file), text);
    }
  }
  return root;
}

const TAU = write('tau', {
  'PROMPT.md':
    'Edit ${site} by ${rules}, in a ${tone} tone, with ${extras}; report to ${report}, and write ${pages}.\n',
  'tau.json': JSON.stringify({
    files: {
      site: {kind: 'dir', mode: 'replace', description: 'The site.'},
      rules: {kind: 'file', mode: 'in', description: 'How.'},
      report: {kind: 'file', mode: 'out', description: 'What changed.'},
      pages: {kind: 'dir', mode: 'out', description: 'New pages.'},
      extras: {mode: 'in', description: 'Anything else to read.'},
    },
    args: {
      type: 'object',
      properties: {tone: {type: 'string', description: 'How it reads.'}},
      required: ['tone'],
    },
    exclude: ['tests'],
  }),
  'skills/edit/SKILL.md': 'Edit.\n',
});

/**
 * The caller's folder: a site, its rules, and somewhere for the report and the
 * pages.
 */
function home(dir: string): string {
  return write(dir, {
    'site/index.md': 'old\n',
    'site/kept.md': 'kept\n',
    'style.md': 'rules\n',
    'out/': '',
  });
}

const CALL = {
  files: {
    site: 'site',
    rules: 'style.md',
    report: 'out/report.md',
    pages: 'out/pages',
    extras: ['style.md', 'site/kept.md'],
  },
  args: {tone: 'dry, as ${rules} says,'},
};

/**
 * An agent that edits the site, writes the report and a page, and records what
 * it was given.
 */
function editor(seen: DummyRun[] = []): DummyAgent {
  return async run => {
    seen.push(run);
    const view = (name: string) => run.placed.places[name] as string;
    writeFileSync(path.join(view('site'), 'index.md'), 'new\n');
    mkdirSync(path.join(view('site'), 'new'));
    writeFileSync(path.join(view('site'), 'new', 'page.md'), 'page\n');
    writeFileSync(
      view('report'),
      `rules: ${readFileSync(view('rules'), 'utf8')}`,
    );
    mkdirSync(view('pages'));
    writeFileSync(path.join(view('pages'), 'a.md'), 'a\n');
    return {ok: true, text: 'Done.'};
  };
}

function dummy(agent: DummyAgent) {
  return createDummyAdaptor({agent, spool: path.join(tmp, 'spool')});
}

/** An adaptor that records each job, and hands it to `inner`. */
function recording(inner: WireAdaptor, jobs: Job[]): WireAdaptor {
  return {
    ...inner,
    submit: (job, signal) => (jobs.push(job), inner.submit(job, signal)),
  };
}

test("a run goes from the caller's paths, through a wire adaptor, to a backend, and its outputs back to the paths", async () => {
  const caller = home('home1');
  const seen: DummyRun[] = [];
  const jobs: Job[] = [];
  const client = createClient({
    adaptors: {dummy: recording(dummy(editor(seen)), jobs)},
  });
  assert.deepEqual(await client.run(TAU, CALL, {cwd: caller}), {
    result: 1,
    ok: true,
    text: 'Done.',
  });

  // The client hands over the call without the caller's paths, each input with
  // the kind of what is at its path.
  const [job] = jobs as [Job];
  assert.equal(job.tau, TAU);
  assert.deepEqual(job.exclude, ['tests']);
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

  // The backend places each file, and renders the prompt with where it placed
  // them.
  const [{placed, rendered}] = seen as [DummyRun];
  const at = (name: string) => placed.places[name] as string;
  assert.equal(
    rendered.prompt,
    `Edit ${at('site')} by ${at('rules')}, in a dry, as ${at('rules')} says, tone, with ${at('extras')}; report to ${at('report')}, and write ${at('pages')}.\n`,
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
  assert.equal(path.basename(at('extras')), 'extras');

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

test('an `in` given several paths is a directory holding each, and extra files travel with the modes the call gives them', async () => {
  const caller = home('home-extras');
  const call: Call = {
    files: {
      ...CALL.files,
      notes: {mode: 'in', path: 'site/kept.md'},
      log: {mode: 'out', kind: 'file', path: 'out/log.md'},
    },
    args: {
      tone: 'dry',
      call: {files: {notes: '${notes}'}, args: {start: '$${notes}'}},
    },
  };
  const seen: DummyRun[] = [];
  const agent: DummyAgent = async run => {
    const view = (name: string) => run.placed.places[name] as string;
    assert.deepEqual(readdirSync(view('extras')).sort(), [
      'kept.md',
      'style.md',
    ]);
    writeFileSync(view('log'), `read ${readFileSync(view('notes'), 'utf8')}`);
    return editor(seen)(run);
  };
  assert.deepEqual(
    await createClient({adaptors: {dummy: dummy(agent)}}).run(TAU, call, {
      cwd: caller,
    }),
    {result: 1, ok: true, text: 'Done.'},
  );
  const [{placed, rendered}] = seen as [DummyRun];
  assert.deepEqual(Object.keys(placed.envelope.files).slice(5), [
    'notes',
    'log',
  ]);
  assert.deepEqual(rendered.args.call, {
    files: {notes: placed.places.notes},
    args: {start: '${notes}'},
  });
  assert.equal(
    readFileSync(path.join(caller, 'out', 'log.md'), 'utf8'),
    'read kept\n',
  );
});

test('a run whose agent did not leave what the call asks fails, and gives back nothing', async () => {
  const caller = home('home2');
  const outcome = await createClient({
    adaptors: {dummy: dummy(async () => ({ok: true, text: 'Done.'}))},
  }).run(TAU, CALL, {cwd: caller});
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

  const failing = createClient({
    adaptors: {
      dummy: dummy(async () => {
        throw new Error('no model');
      }),
    },
  });
  assert.deepEqual(await failing.run(TAU, CALL, {cwd: caller}), {
    result: 1,
    ok: false,
    text: '',
    failure: 'the agent failed: no model',
  });
});

test("the call and the caller's paths are checked before the run goes anywhere", async () => {
  const caller = home('home3');
  const jobs: Job[] = [];
  const client = createClient({
    adaptors: {dummy: recording(dummy(editor()), jobs)},
  });
  // Parsed from JSON, as the command reads one, so that it may be malformed.
  const files = (rules: unknown): Call =>
    JSON.parse(JSON.stringify({...CALL, files: {...CALL.files, rules}}));
  await assert.rejects(
    client.start(TAU, files('missing.md'), {cwd: caller}),
    /^Error: the files do not fit the tau:\n {2}rules: \S+\/missing\.md does not exist$/u,
  );
  await assert.rejects(
    client.start(TAU, files({$in: 'style.md'}), {cwd: caller}),
    /rules: \{"\$in":"style\.md"\} is neither a path, a list of paths, nor a file with its mode, \{mode, path, kind\}, whose path only an `out` may leave out$/mu,
  );
  await assert.rejects(
    client.start(TAU, {files: CALL.files}, {cwd: caller}),
    /args: must have required property 'tone'/u,
  );
  assert.throws(
    () => client.check(TAU, files('missing.md'), {cwd: caller}),
    /rules: \S+\/missing\.md does not exist/u,
  );
  assert.equal(
    client.check(TAU, CALL, {cwd: caller}).paths.report,
    path.join(caller, 'out/report.md'),
  );
  assert.equal(jobs.length, 0);
});

test('a run started without the paths of its `out` files is finished as often as asked, from its id alone, each time putting the outputs it is given targets for, until it is released', async () => {
  const caller = home('home-detached');
  const jobs: Job[] = [];
  const {report: _report, pages: _pages, ...inputs} = CALL.files;
  const logging: DummyAgent = async run => {
    writeFileSync(run.placed.places.log as string, 'log\n');
    return editor()(run);
  };
  const run = await createClient({
    adaptors: {dummy: recording(dummy(logging), jobs)},
  }).start(
    TAU,
    {
      files: {...inputs, log: {mode: 'out', kind: 'file'}},
      args: CALL.args,
    },
    {cwd: caller},
  );
  assert.match(run.id, /^dummy:/u);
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
  const same = createClient({adaptors: {dummy: dummy(editor())}}).hydrate(
    run.id,
  );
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
      targets: {...targets, site: path.join(caller, 'site')},
      cwd: caller,
    }),
    {result: 1, ok: true, text: 'Done.'},
  );
  assert.equal(
    readFileSync(path.join(caller, 'out', 'report.md'), 'utf8'),
    'rules: rules\n',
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
  const {format, events} = await same.trace();
  assert.equal(format, 'tau-dummy');
  assert.deepEqual(
    events.map(event => (event as {type: string}).type),
    ['admitted', 'rendered', 'ended'],
  );
  await same.release();
  await assert.rejects(same.finish(), /^Error: no run /u);
  await assert.rejects(run.status(), /^Error: no run /u);
});

test('targets are checked before anything is put: each in a directory that exists, and each given back by a run that succeeded', async () => {
  const caller = home('home-targets');
  const run = await createClient({adaptors: {dummy: dummy(editor())}}).start(
    TAU,
    {
      files: {site: 'site', rules: 'style.md', extras: 'style.md'},
      args: {tone: 'dry'},
    },
    {cwd: caller},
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

/**
 * An adaptor in this process whose runs end once `ready` resolves, with result
 * {@link results}, which a test moves on, as when a run's agent was asked to do
 * better.
 */
class FollowedAdaptor implements WireAdaptor {
  readonly released: string[] = [];
  readonly deliveries: Targets[] = [];
  submitted = 0;
  statuses = 0;
  results = 1;
  private ended = false;

  constructor(
    private readonly report: (result: number) => Report = result => ({
      ok: true,
      text: `result ${result}`,
      outputs: {
        report: {kind: 'file'},
        pages: {kind: 'dir'},
        site: {kind: 'dir'},
      },
    }),
    ready: Promise<void> = Promise.resolve(),
    /** What the trace waits for before it is given. */
    private readonly traced: Promise<void> = Promise.resolve(),
  ) {
    void ready.then(() => {
      this.ended = true;
    });
  }

  async submit(): Promise<string> {
    return `run-${this.submitted++}`;
  }

  async status(_id: string, signal?: AbortSignal): Promise<Status> {
    signal?.throwIfAborted();
    this.statuses++;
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
    return {format: 'followed', events: [{results: this.results}]};
  }

  async release(id: string): Promise<void> {
    this.released.push(id);
  }
}

test('finishing again gives the latest result, as often as asked, until the run is released', async () => {
  const caller = home('home-follow');
  const adaptor = new FollowedAdaptor();
  const client = createClient({adaptors: {followed: adaptor}});
  const run = await client.start(TAU, CALL, {cwd: caller});
  assert.equal(run.id, 'followed:run-0');
  assert.deepEqual(await run.finish(), {
    result: 1,
    ok: true,
    text: 'result 1',
  });
  assert.deepEqual(await run.finish(), {
    result: 1,
    ok: true,
    text: 'result 1',
  });
  adaptor.results = 2;
  assert.deepEqual(await run.status(), {
    state: 'ended',
    result: 2,
    ok: true,
  });
  assert.deepEqual(await run.result(), {
    result: 2,
    ok: true,
    text: 'result 2',
  });
  assert.deepEqual(await run.finish(), {
    result: 2,
    ok: true,
    text: 'result 2',
  });
  assert.deepEqual(adaptor.released, []);
  assert.deepEqual(await run.trace(), {
    format: 'followed',
    events: [{results: 2}],
  });
  await run.release();
  assert.deepEqual(adaptor.released, ['run-0']);
  // The adaptor is told where each output goes: the call's targets.
  assert.deepEqual(adaptor.deliveries[0], {
    site: path.join(caller, 'site'),
    report: path.join(caller, 'out/report.md'),
    pages: path.join(caller, 'out/pages'),
  });
});

test("finishing asks a running run's status, pausing longer each time, until it ended; its result is refused till then", async () => {
  const caller = home('home-poll');
  let ready = (): void => {};
  const adaptor = new FollowedAdaptor(
    undefined,
    new Promise(resolve => (ready = resolve)),
  );
  const client = createClient({adaptors: {followed: adaptor}});
  const run = await client.start(TAU, CALL, {cwd: caller});
  assert.deepEqual(await run.status(), {state: 'running'});
  await assert.rejects(run.result(), /^Error: no result yet$/u);
  const finishing = run.finish();
  setTimeout(ready, 150);
  assert.deepEqual(await finishing, {result: 1, ok: true, text: 'result 1'});
  // Asked at once, after 100 ms, and after 200 more, at most.
  assert.ok(
    adaptor.statuses >= 3 && adaptor.statuses <= 4,
    `asked ${adaptor.statuses} times`,
  );
  await run.release();
});

test('a run whose trace cannot be taken is released, and the run throws why', async () => {
  const adaptor = new FollowedAdaptor();
  const client = createClient({adaptors: {followed: adaptor}});
  await assert.rejects(
    client.run(TAU, CALL, {
      cwd: home('home-trace-fails'),
      trace: () => {
        throw new Error('disk full');
      },
    }),
    /^Error: disk full$/u,
  );
  assert.deepEqual(adaptor.released, ['run-0']);
});

test('aborting a run while its trace is fetched releases it once, and the run throws the reason', async () => {
  const adaptor = new FollowedAdaptor(
    undefined,
    undefined,
    new Promise(() => {}),
  );
  const controller = new AbortController();
  const running = createClient({adaptors: {held: adaptor}}).run(TAU, CALL, {
    cwd: home('home-abort-trace'),
    signal: controller.signal,
    trace: () => {},
  });
  while (adaptor.deliveries.length === 0) {
    await new Promise(resolve => setImmediate(resolve));
  }
  controller.abort(new Error('stop'));
  await assert.rejects(running, /^Error: stop$/u);
  assert.deepEqual(adaptor.released, ['run-0']);
});

test('aborting a run releases it, and the run throws the reason', async () => {
  const caller = home('home-abort');
  const adaptor = new FollowedAdaptor(undefined, new Promise(() => {}));
  const controller = new AbortController();
  const running = createClient({adaptors: {held: adaptor}}).run(TAU, CALL, {
    cwd: caller,
    signal: controller.signal,
  });
  while (adaptor.submitted === 0) {
    await new Promise(resolve => setImmediate(resolve));
  }
  controller.abort(new Error('stop'));
  await assert.rejects(running, /^Error: stop$/u);
  assert.deepEqual(adaptor.released, ['run-0']);
});

test('a run whose waiting fails is released, and the run throws why', async () => {
  const adaptor = new FollowedAdaptor();
  adaptor.status = async () => {
    throw new Error('the backend is gone');
  };
  await assert.rejects(
    createClient({adaptors: {gone: adaptor}}).run(TAU, CALL, {
      cwd: home('home-gone'),
    }),
    /^Error: the backend is gone$/u,
  );
  assert.deepEqual(adaptor.released, ['run-0']);
});

test('a report from an adaptor that does not fit the run is a run that failed', async () => {
  const adaptor = new FollowedAdaptor(() => ({
    ok: true,
    text: 'Done.',
    outputs: {site: {kind: 'file'}},
  }));
  const outcome = await createClient({adaptors: {odd: adaptor}}).run(
    TAU,
    CALL,
    {cwd: home('home-odd')},
  );
  assert.equal(
    outcome.failure,
    'the wire adaptor odd broke the protocol: the run gave nothing back for report, pages; it gave back site',
  );
  assert.equal(outcome.ok, false);
});
