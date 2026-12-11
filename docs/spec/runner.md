# Runner

A **runner** is a backend that runs TAUs. `@sleepymug/tau/runner` does for it what this spec asks of
every runner alike, on [arun's backend
helpers](https://github.com/TauFleet/arun/blob/dev/docs/spec/backend.md), whatever carried the call,
however its files and the TAU reached the runner, and however the agent runs. It works on JSON and
paths: moving the files is the runner's, which arun's transfer helpers can do for it.

```ts
import { unpackTau } from "@sleepymug/tau/format";
import { admitTau, initDecision } from "@sleepymug/tau/runner";
import { placesUnder } from "@sleepymug/arun/backend";

const tau = await unpackTau(bytes, `${work}/tau`);     // or loadTau(dir), for one the runner keeps
const admitted = admitTau(tau, envelope, name);         // or refuse, before any file comes
const places = placesUnder(`${work}/files`, admitted.envelope);
// … each `in` and `replace` file's content goes to its place, as it comes …
const placed = admitted.place(places);
const rendered = placed.render();        // prompt, args, init, context, self, skills
// … run init, and decide by initDecision(code); run the agent on rendered.prompt …
const { report, sources } = placed.collect({ ok, text, failure });   // send these back
```

- **Read the TAU.** `unpackTau(bytes, dir)` reads a TAU's archive into `dir` (see
  [Serialization](serialization.md)), and `loadTau(dir)` a TAU's directory, each checked as the
  client checks it, refusing one that breaks the spec.
- **Admit a call.** `admitTau(tau, envelope, name)` checks the envelope against the TAU's
  description, by `name`, by default its directory's (see
  [Protocol](protocol.md#a-taus-description)), as arun's `admit` checks a call, as from a client the
  runner does not trust, and refuses an extra file named `self`. It throws when the call cannot run
  as declared, before the runner need take any file.
- **Place the files.** As arun has it: the runner chooses each file's place, absolute and ending in
  its file's base name, and `admitted.place(places)` checks that it put each there.
- **Render.** `placed.render(self)` gives what the agent is given, its placeholders expanded with
  the places, and `self`, where the agent sees the TAU's directory, by default where it is (see
  [Placeholders](placeholders.md)): the `prompt`; the `args`; `init`, each placeholder one word for
  `sh`; `context`, the run's context, `self`, the place of each file, `files`, and the `args`, which
  the runner writes where `TAU_CONTEXT` names it (see [The run context](context.md)); and the TAU's
  `skills`, for the runner to present to the model.
- **Init.** `initDecision(code)` says what init's exit code means (see [Init](init.md)): `skip`,
  `run` or `fallback`, which an ending without a code, such as by a signal, is too.
- **Collect.** `placed.collect(outcome)` gives the run's `report`, and the place of each output it
  gives back, its `sources`, for the runner to send, as arun's helpers have it: if the agent ended
  well, or init skipped it, what it left at each `out` and `replace` file's place, checked; if that
  does not fit, or the run failed, a run that failed, giving back nothing. It may be collected again
  as the run goes on.

What the helpers do not do is the runner's: carry calls and results, keep the TAUs registered with
it, choose where a run works, move its files, give the agent its run's context, run init and the
agent, present skills to the model, keep each run's status, its result, numbered, and its trace
until it is released, and stop a run released before it ended.
