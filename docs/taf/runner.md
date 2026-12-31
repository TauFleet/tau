# Runner

A **runner** is a backend that runs TAFs. `@sleepymug/tau/taf/runner` does for it what this spec
asks of every runner alike, on [tau's backend helpers](../spec/backend.md), whatever carried the
call, however its files and the TAF reached the runner, and however the agent runs. It works on JSON
and paths: moving the files is the runner's, which tau's transfer helpers can do for it.

```ts
import { unpackTaf } from "@sleepymug/tau/taf";
import { admitTafCall, initDecision } from "@sleepymug/tau/taf/runner";
import { placesUnder } from "@sleepymug/tau/backend";

const taf = await unpackTaf(bytes, `${work}/taf`);     // or loadTaf(dir), for one the runner keeps
const admitted = admitTafCall(taf, envelope, name);     // or refuse, before any file comes
const places = placesUnder(`${work}/files`, admitted.envelope);
// … each `in` and `replace` file's content goes to its place, as it comes …
const placed = admitted.place(places);
const rendered = placed.render();        // prompt, args, init, context, self, skills
// … run init, and decide by initDecision(code); run the agent on rendered.prompt …
const { report, sources } = placed.collect({ ok, text, failure });   // send these back
```

- **Read the TAF.** `unpackTaf(bytes, dir)` reads a TAF's archive into `dir` (see
  [A TAF's archive](serialization.md)), and `loadTaf(dir)` a TAF's directory, each checked as the
  client checks it, refusing one that breaks the spec.
- **Admit a call.** `admitTafCall(taf, envelope, name)` checks the envelope against the TAF's
  description, by `name`, by default its directory's (see [TAFs in the
  protocol](protocol.md#a-tafs-description)), as tau's `admitCall` checks a call, as from a client the
  runner does not trust, and refuses an extra file named `self`. It throws when the call cannot run
  as declared, before the runner need take any file.
- **Place the files.** As tau has it: the runner chooses each file's place, absolute and ending in
  its file's base name, and `admitted.place(places)` checks that it put each there.
- **Render.** `placed.render(self)` gives what the agent is given, its placeholders expanded with
  the places, and `self`, where the agent sees the TAF's directory, by default where it is (see
  [Placeholders in a TAF](placeholders.md)): the `prompt`; the `args`; `init`, each placeholder one
  word for `sh`; `context`, the run's context, `self`, the place of each file, `files`, and the
  `args`, which the runner writes where `TAF_CONTEXT` names it (see [The run context](context.md));
  and the TAF's `skills`, for the runner to present to the model.
- **Init.** `initDecision(code)` says what init's exit code means (see [Init](init.md)): `skip`,
  `run` or `fallback`, which an ending without a code, such as by a signal, is too.
- **Collect.** `placed.collect(outcome)` gives the run's `report`, and the place of each output it
  gives back, its `sources`, for the runner to send, as tau's helpers have it: if the agent ended
  well, or init skipped it, what it left at each `out` and `replace` file's place, checked; if that
  does not fit, or the run failed, a run that failed, giving back each output the agent left that
  fits. It may be collected again
  as the run goes on.

What the helpers do not do is the runner's: carry calls and results, keep the TAFs registered with
it, choose where a run works, move its files, give the agent its run's context, run init and the
agent, present skills to the model, keep each run's status, its result, numbered, and its trace
until it is released, and stop a run released before it ended.
