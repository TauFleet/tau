# Client

The client runs a tau for a caller, where the caller is (see [Protocol](protocol.md)): it checks
the tau and the call there, and hands the run to a wire adaptor, which carries it to a backend and
puts what comes back at the caller's paths. It is `@sleepymug/tau`, the client SDK; the default
client, `@sleepymug/tau/setup`, which puts the SDK and the adaptors built into tau together as the
environment and a config file say; and the `tau` command, built on the default client.

## The SDK

```ts
import { createClient, createDummyAdaptor, fileRunStore } from "@sleepymug/tau";

const client = createClient({
  adaptors: { dummy: createDummyAdaptor() },        // each wire adaptor, by name, made by the caller
  adaptor: "dummy",                                 // the one a run goes through when it names none
  runs: fileRunStore("state/runs"),                 // where runs are kept; by default in memory
});

const outcome = await client.run("plan-trip", call, { cwd, signal });   // start, and wait
const run = await client.start("plan-trip", call, { cwd });             // or start …
const { state } = await client.status(run);                             // … look in, at once …
const first = await client.finish(run);                                 // … finish, as often as asked …
const { format, events } = await client.trace(run);                     // … see what its agent did …
await client.release(run);                                              // … and release
```

- `load(dir)` reads and checks the tau at `dir`, as [Directory](directory.md),
  [Metadata](metadata.md) and [Placeholders](placeholders.md) have it, and gives its
  `description`, `files`, `args`, `skills`, `init` and `backends`. It reads nothing of `.tau/`, and
  loads no TypeScript.
- `describe(dir)` gives what the tau at `dir` takes and needs, as JSON, as `tau describe` prints it:
  its `dir`, and its `description`, `files`, `args`, the names of its `skills`, its `init` and its
  `backends`, each it has; for whoever runs it, such as to show its usage, or offer it as a tool.
  The core's `describeTau(tau)` gives it of a tau loaded.
- `check(dir, call, cwd)` reads the tau, resolves `call` against it, its paths against `cwd`, and
  checks the args against the schema and their placeholders (see [Calls](calls.md)), and the
  caller's paths, as a run's are when it starts (see [Paths](paths.md)), without starting it.
  Each check throws, listing every problem it finds.
- `start(dir, call, { cwd, adaptor, signal })` checks the run as `check` does, then hands the
  adaptor its job (see [Protocol](protocol.md#what-is-modelled)), keeps the run in the run store,
  and gives its id, `<adaptor>:<the adaptor's id>`. It throws when the run cannot start: the call
  does not fit the tau, or the backend refuses it.
- `status(run, { signal })` gives where the run is, at once, as its adaptor says: `{ state:
  "running" }`, or `{ state: "ended", result, ok, failure }`, with its latest result's number (see
  [Protocol](protocol.md#what-is-modelled)).
- `result(run, { signal })` has the adaptor put the outputs of the run's latest result at the
  caller's paths, at once, and gives how it ended: `result`, its number, `ok`, `text`, and
  `failure`, when it failed. It throws for a run that has no result yet. The run is kept: asking
  again gives the latest result, which need not be the same, and puts its outputs again (see
  [Protocol](protocol.md#a-runs-life)). A report that does not fit the run is a result that
  failed.
- `trace(run, { signal })` gives the run's trace, what its agent did so far, `{ format, events }`,
  as its backend records it (see [Protocol](protocol.md#traces)).
- `finish(run, { signal })` asks the run's status until it has ended, pausing between, at first for
  a tenth of a second, each pause twice the last, up to two seconds; then gives its result, as
  `result` does, without the number: `ok`, `text`, and `failure`. Aborting `signal` stops the
  waiting, not the run.
- `release(run)` drops the run, here and on its backend, stopping it if it has not ended.
- `wait(run, { signal, trace })` finishes the run, then gives its trace to `trace`, if given, then
  releases it: the client's own verb, which the adaptor never sees. What `trace` throws, or the
  adaptor does while giving it, `wait` throws, once the run is released.
- `run(dir, call, { cwd, adaptor, signal, trace })` starts a run and waits for it; aborting `signal`
  once it started releases it, and it fails.

## Wire adaptors

A **wire adaptor** is anything with `submit`, `status`, `result`, `trace` and `release` (see
[Protocol](protocol.md#a-runs-life)), which the client is given, never loads. It is the part of
the client that takes in what its backend sends, and checks it before it puts anything at the
caller's paths, with the transfer helpers or as it will (see [Protocol](protocol.md#transfer)).

The **dummy** adaptor, `createDummyAdaptor({ agent, spool })`, packs a job as a
tar archive (see [Serialization](serialization.md)), and a backend of its own, in the same process,
built on the backend SDK (see [Backend](backend.md)), unpacks it, runs `agent` on it, and keeps the
result, as an archive too, with the run's status and trace, in `spool`, until the run is released;
its result unpacks the archive at the caller's paths. A run ends, with its one result, before
`submit` gives its id. Its trace's format is `tau-dummy`: its own events, `admitted`, with the
envelope, `rendered`, with the prompt, and `ended`, with how the run ended, and between them what
`agent` adds, with `trace(event)`. By default, its agent, `echoAgent`, leaves an empty file or
directory at each `out` file's place, and gives back the prompt, rendered, as its text: a dry run.

The **rpc** adaptor, `createRpcAdaptor({ transport, project })`, carries a run to a backend that
serves `tau.v1.Runs`, over a Connect transport, such as `rpcTransport({ socket, path })`'s (see
[The rpc adaptor](rpc.md)). `rpcClient({ place, transport, project, runs })` is a client of it
alone, over `transport`, or its backend at `place`, by default `$TAU_RPC_SOCKET` below
`$TAU_RPC_PATH`, and its project the working directory, unless given, its runs in memory: for a
program where a runtime sets those, which reads no config file.

The **fleet** adaptor, `createFleetAdaptor({ project })`, is the rpc adaptor over fleet's transport
to its service `tau`, which fleet finds, so that tau names nothing of fleet's (see
[The fleet adaptor](rpc.md#the-fleet-adaptor)).

## The default client

```ts
import { defaultClient } from "@sleepymug/tau/setup";

const tau = await defaultClient();              // as the tau command makes its client
const outcome = await tau.run("plan-trip", call);
tau.adaptor;                                    // the adaptor its runs go through, such as "rpc"
```

`defaultClient({ adaptor, cwd, env, adaptors, runs })` is the client the `tau` command runs on,
each part as the environment, `env`, by default `process.env`, and the config file say, unless
given:

- Its adaptors are the ones built into tau, `defaultAdaptors(state, env, cwd, config)`: `dummy`, its
  results in the state directory; `fleet`, fleet's service `tau`, as fleet finds it; and `rpc`, the
  backend at its socket, `$TAU_RPC_SOCKET`, its calls below `$TAU_RPC_PATH`, or the config
  file's; each told `cwd`, by default the working directory, as the run's `project`.
- A run goes through `adaptor`, or `$TAU_ADAPTOR`, or the config file's `adaptor`, or `dummy`,
  which the client's `adaptor` says, so that a program can tell a dry run.
- Its runs are kept in the state directory, `stateDir(env)`: `$TAU_STATE_DIR`, by default `tau` in
  `$XDG_STATE_HOME`, or in `~/.local/state`; so the `tau` command finds the runs it started, and it
  the command's.

It reads the config file as it is made (see [The config file](#the-config-file)), which fails
for one that is not one; `loadConfig(configFile(env))` reads it alone.

## The `tau` command

```
tau check <dir> [call]                    check a tau, and a call of it, without running it
tau describe <dir>                        what a tau takes, as JSON
tau run <dir> [call] [--adaptor <name>] [--trace <file>]
tau start <dir> [call] [--adaptor <name>]
tau status <run>
tau result <run>
tau trace <run>
tau finish <run>
tau release <run>
tau wait <run> [--trace <file>]
```

A call is JSON, `{"files": {...}, "args": {...}}`: `--call <file>`, `-` for stdin, or
`--call-json '<json>'`; without one, `{}`. Its paths are relative to the working directory. `run`,
`result`, `finish` and `wait` print how the run ended as JSON, `{ok, text, failure}`, and for
`result` its number too, `{result, ok, text, failure}`, exiting 1 when it failed; `status` prints
the status as JSON. `trace` prints the trace as JSON Lines: a line `{"format": …}`, then
each event, a line each; `--trace <file>` has `run` and `wait` write it so to the file, relative
to the working directory, once the run finished, before they release it. The command runs on the
default client, its working directory the caller's folder: a run goes through `--adaptor`, or as
the default client chooses. Interrupting `run` releases the run, which then fails; interrupting
`finish` or `wait` stops the waiting, not the run.

### The config file

The default client, and so the command, reads its config file, YAML, at `$TAU_CONFIG`, or
`tau/config.yaml` in `$XDG_CONFIG_HOME`, or in `~/.config`. None there, or an empty one, says
nothing; one with anything else in it than the following fails the default client, and so every
command, saying where and why:

```yaml
# The adaptor a run goes through, unless --adaptor or $TAU_ADAPTOR names one.
adaptor: fleet
# The options of the adaptors built into tau, each optional.
adaptors:
  rpc:
    # The backend's socket, unless $TAU_RPC_SOCKET names one: relative to the file's folder, a
    # leading ~ the user's home.
    socket: ~/backend.sock
    # What its calls' paths start with, if anything.
    path: /tau
```

The command line, or the default client's options, come first, then the environment, then the
file, then the defaults.
