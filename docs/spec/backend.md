# Backend

A backend runs its agents however it will; `@sleepymug/tau/backend` does for it what this spec asks
of every backend alike (see [Protocol](protocol.md)), whatever carried the call, however its files
reached the backend, and however the agent runs: it checks what the backend is sent, and what it
sends back. It works on JSON and paths: moving the files is the backend's, which the transfer
helpers can do for it (see [Protocol](protocol.md#transfer)).

```ts
import { admitCall, placesUnder } from "@sleepymug/tau/backend";

const admitted = admitCall(envelope, agent);       // or refuse, before any file comes
const places = placesUnder(`${work}/files`, admitted.envelope);
// … each `in` and `replace` file's content goes to its place, as it comes …
const placed = admitted.place(places);
// … run the agent, given placed.places and placed.args …
const { report, sources } = placed.collect({ ok, text, failure });   // send these back
```

- **Admit a call.** `admitCall(envelope, agent)` checks the envelope's form, and checks it against
  `agent`, the description of the agent the call names, as from a client the backend does not
  trust: each file's mode and kind against what the description declares, each extra file's name,
  the args against the schema, and their placeholders (see [Calls](calls.md)). It throws when the
  call cannot run as declared, before the backend need take any file.
- **Find what the references name.** A file of the admitted envelope with a `ref` came with no
  content (see [References](calls.md#references)). What it names is the backend's to find, and to
  give the agent at the file's place, such as by mounting it; a backend refuses a reference it
  cannot, or its agent finds nothing there. The other helpers pass such a file by: they check that
  it has a place, not what is there, and collect nothing from it.
- **Place the files.** The backend chooses each file's place, absolute and ending in its file's base
  name (`placesUnder(dir, envelope)` gives `<dir>/<name>/<base>`), puts each `in` and `replace`
  file's content there, and makes the directory of each `out` file's place.
  `admitted.place(places)` checks that it did, each content of its kind and holding what a path may
  (see [Paths](paths.md)), and throws, listing every problem, when it did not. The run, placed,
  holds its `places`, and its `args`, their placeholders expanded with the places (see
  [Placeholders](placeholders.md)): what the agent is given.
- **Collect.** `placed.collect(outcome)` gives the run's `report`, and the place of each output it
  gives back, its `sources`, for the backend to send: if the agent ended well, what it left at each
  `out` and `replace` file's place, checked as [Paths](paths.md) asks; if that does not fit, or the
  run failed, a run that failed, giving back each output the agent left that fits, as [Paths](paths.md)
  asks of it. It may be collected again as the run goes on,
  each time giving the latest, for a client that asks for its result again (see
  [Protocol](protocol.md#a-runs-life)).

What these do not do is the backend's: list and describe its agents, carry calls and results,
choose where a run works, move its files, give the agent its places and its args, run the agent,
keep each run's status, its result, numbered, and its trace until it is released (see
[Protocol](protocol.md#a-runs-life)), and stop a run released before it ended. A backend that
serves `tau.v1` has its routes from `@sleepymug/tau/rpc` (see [The rpc adaptor](rpc.md)), and
a call's and a result's archives from `@sleepymug/tau/wire-tar` (see
[Serialization](serialization.md)).
