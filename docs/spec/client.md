# Client

The client runs a tau for a caller, where the caller is (see [Protocol](protocol.md)): it checks
the tau and the call there, and hands the run to a wire adaptor, which carries it to a backend and
puts what comes back at the caller's paths. It is `@sleepymug/tau`: the client SDK, and the
default client, which puts the SDK and the adaptors built into tau together as the environment and
a config file say; and the `tau` command, built on the default client.

## The SDK

```ts
import { createClient, createDummyAdaptor } from "@sleepymug/tau";

const client = createClient({
  adaptors: { dummy: createDummyAdaptor() },        // each wire adaptor, by name, made by the caller
  adaptor: "dummy",                                 // the one a run goes through when it names none
});

const result = await client.run("plan-trip", call, { cwd, signal });    // start, finish, release

const run = await client.start("plan-trip", call, { cwd });             // or start a run …
const { state } = await run.status();                                   // … look in, at once …
const first = await run.finish();                                       // … finish, as often as asked …
const { format, events } = await run.trace();                           // … see what its agent did …
await run.release();                                                    // … and release

const same = client.hydrate(run.id);                // the run again, from its id, in any process …
await same.finish({ targets: { itinerary: "itinerary.md" } });  // … given where its outputs go
```

A **call** is typed as `Call`, `{ files?, args? }`, each file a path, a list of paths, or a
`GivenFile`, `{ mode, path, kind? }`, whose `path` an `out` may leave out, as [Calls](calls.md) has it. `readCall(json)` reads any JSON
as one, such as what a command line or a model gives, its form checked, not yet against a tau,
throwing, listing every problem. The client reads every call so before it checks it against its
tau, whatever its type says, so a call parsed from JSON may be passed as it is.

The client:

- `describe(dir)` reads and checks the tau at `dir`, as [Directory](directory.md),
  [Metadata](metadata.md) and [Placeholders](placeholders.md) have it, and gives what it takes and
  needs, as JSON, as `tau describe` prints it: its `dir`, and its `description`, `files`, `args`,
  the names of its `skills`, its `init` and its `backends`, each it has; for whoever runs it, such
  as to show its usage, or offer it as a tool. It reads nothing of `.tau/`, and loads no
  TypeScript. The core's `loadTau(dir)` gives the tau itself, and `describeTau(tau)` the same of
  it.
- `check(dir, call, { cwd })` reads the tau, resolves `call` against it, its paths against `cwd`,
  and checks the args against the schema and their placeholders (see [Calls](calls.md)), and the
  caller's paths, as a run's are when it starts (see [Paths](paths.md)), without starting it. It
  gives the call resolved: each file's mode, kind and base, its path, absolute, and the args, from
  which a caller lists the run's targets before it starts. It throws, listing every problem it
  finds.
- `start(dir, call, { cwd, adaptor, signal })` checks the run as `check` does, but for the paths
  of `out` files, which it may leave out (see [Later results](calls.md#later-results)), then hands
  the adaptor its job (see [Protocol](protocol.md#what-is-modelled)), and gives the **run**, a
  handle on it, which holds the targets the call gave. It throws when the run cannot start: the
  call does not fit the tau, or the backend refuses it.
- `hydrate(id)` makes the run of `id` again, from its id alone: a run started by this client or
  another, in this process or another, which holds no targets. It throws for an id that names no
  adaptor of the client's, at once: whether its backend knows the run, its verbs find out.
- `run(dir, call, { cwd, adaptor, signal, trace })` starts a run, finishes it, gives its trace to
  `trace`, if given, then releases it, and gives its result. Once it started, whatever stops it,
  aborting `signal`, the finishing failing, or `trace` throwing, releases it, and `run` throws
  why. Its call gives every path, as `check` asks.

A run, as `start` and `hydrate` give it:

- `id` is the run's id, `<adaptor>:<the adaptor's id>`, all that another process needs of it.
- `status({ signal })` gives where the run is, at once, as its adaptor says: `{ state:
  "running" }`, or `{ state: "ended", result, ok, failure }`, with its latest result's number (see
  [Protocol](protocol.md#what-is-modelled)).
- `result({ targets, cwd, signal })` has the adaptor put the outputs of the run's latest result at
  its targets, at once, and gives the **result**, `{ result, ok, text, failure }`: its number,
  whether it succeeded, the agent's final text, and why it failed, when it did. `targets` are
  paths by file name, relative to `cwd`, by default the working directory, as
  [Later results](calls.md#later-results) has them; by default those the run holds. It throws for
  a run that has no result yet, and, putting nothing, for targets that do not fit (see
  [Paths](paths.md)), or that the result gives nothing back for, when the run succeeded. The run
  is kept: asking again gives the latest result, which need not be the same, and puts its outputs
  again (see [Protocol](protocol.md#a-runs-life)). A report that does not fit the run is a result
  that failed.
- `trace({ signal })` gives the run's trace, what its agent did so far, `{ format, events }`, as
  its backend records it (see [Protocol](protocol.md#traces)).
- `finish({ targets, cwd, signal })` asks the run's status until it has ended, pausing between, at
  first for a tenth of a second, each pause twice the last, up to two seconds; then gives its
  result, as `result` does: the client's own verb, which the adaptor never sees.
- `release()` drops the run on its backend, stopping it if it has not ended; then the run's every
  verb throws, as its backend knows it no more.

Aborting `signal` stops the verb it is given to, which throws its reason: it stops the waiting,
not the run, but for the client's `run`, which releases it.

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
[The rpc adaptor](rpc.md)).

The **fleet** adaptor, `createFleetAdaptor({ project })`, is the rpc adaptor over fleet's transport
to its service `tau`, which fleet finds, so that tau names nothing of fleet's (see
[The fleet adaptor](rpc.md#the-fleet-adaptor)).

## The default client

```ts
import { defaultClient } from "@sleepymug/tau";

const tau = await defaultClient();              // as the tau command makes its client
const result = await tau.run("plan-trip", call);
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
- The state directory, `stateDir(env)`, where the dummy adaptor keeps its results, is
  `$TAU_STATE_DIR`, by default `tau` in `$XDG_STATE_HOME`, or in `~/.local/state`.

It reads the config file as it is made (see [The config file](#the-config-file)), which fails
for one that is not one; `loadConfig(configFile(env))` reads it alone.

## The `tau` command

```
tau check <dir> [call]                          check a tau, and a call of it, without running it
tau describe <dir>                              what a tau takes and needs, as JSON
tau usage <dir>                                 how to run a tau, as text
tau run <dir> [call] [--adaptor <name>] [--trace <file>] [--text]
tau exec <program> [arg …]                      run a node program on the SDK
tau start <dir> [call] [--adaptor <name>]
tau status <run>
tau result <run> [name=path …] [--text]
tau trace <run>
tau finish <run> [name=path …] [--release] [--trace <file>] [--text]
tau release <run>
```

The command is the SDK on the default client, its working directory the caller's folder: a
verb of the client's, or of a run's, by its id. It is made for one run with simple inputs, as
a person or an agent types it: what is more, several runs, runs that depend on one another, or
a call made from data, is a program's, on the SDK.

### The call

A call is given as **pairs**, after the tau's directory, each a name, and its value:

```
tau run plan-trip wishes=wishes.md trip=portugal itinerary=itinerary.md \
    cities:='["Lisbon", "Porto"]' notes='Ben booked his flight: ${trip}/ben.pdf'
```

- `name=value` gives `value`, a string: to a file `tau.json` declares, as its path, relative to the
  working directory; to anything else, as an arg.
- `name:=json` gives the JSON `json`, parsed: to a declared file, as it is given in a call, a path,
  a list of paths, or the file with its mode; to anything else, as an arg.
- A declared file given `=` more than once is given the list of its paths, in order. Any other
  name given more than once is refused.
- Pairs give the top-level args alone, and the declared files: an extra file, or anything else of a
  call, the call gives as JSON, `--call <file>`, `-` for stdin, or `--call-json '<json>'`, which
  the pairs then add to, each replacing what the JSON gives its name.

A name is split from its value at its first `=`, and a `:` before it makes the value JSON. The
command reads the tau before the call, to tell a file from an arg, then reads the call as
`readCall` does, and checks it as `check` does. Without pairs or JSON, the call is `{}`.

`start` may leave out the `out` files' pairs, and gives its run's id to the verbs that take it
later, which keep nothing of the call: `result` and `finish` take the targets as pairs after the
run's id, `name=path`, relative to the working directory, and put the outputs of those files
alone (see [Later results](calls.md#later-results)):

```
id=$(tau start plan-trip wishes=wishes.md trip=portugal cities:='["Lisbon"]')
tau finish "$id" trip=portugal itinerary=itinerary.md --release
```

### Programs

`tau exec <program> [arg …]` runs `program`, such as a script written for the task at hand, a file
of JavaScript, or of TypeScript that Node.js runs as is, with the `node` that runs the command,
given the args after it as its own, and exits as it exits. Its imports of `@sleepymug/tau`, and of
its subpaths, find the package the command is of, wherever the program is and whatever is around
it, so a script on the SDK needs no `node_modules` of its own, and is of the command's version. Its
runs are its own: the default client keeps them in memory, unless the program asks it otherwise.

```sh
cat > trips.mts <<'EOF'
import { defaultClient } from "@sleepymug/tau";

const tau = await defaultClient();
console.log(await Promise.all(["Lisbon", "Porto"].map(city =>
  tau.run("plan-trip", {
    files: { wishes: "wishes.md", trip: city.toLowerCase(), itinerary: `${city}.md` },
    args: { cities: [city], travelers: ["Ana", "Ben"] },
  }))));
EOF
tau exec trips.mts
```

### What it prints

- `start` prints the run's id.
- `run`, `result` and `finish` print the result as JSON, `{result, ok, text, failure}`; with
  `--text`, the agent's final text alone, and why the run failed, if it did, on stderr.
- `status` prints the status as JSON; `describe`, the tau's description, as JSON; `usage`, how to
  run the tau, for whoever types it: its description, the pairs of its files, with their modes,
  kinds and descriptions, and of its top-level args, with their types and descriptions, and where
  the rest of its schema is, `tau describe`.
- `trace` prints the trace as JSON Lines: a line `{"format": …}`, then each event, a line each.
  `--trace <file>` has `run` and `finish` write it so to the file, relative to the working
  directory, once the run finished.
- `finish --release` releases the run once it finished, and its trace, if asked, is written, even
  when the trace could not be: what stops the finishing releases nothing.

It exits with:

| Code | When |
|---|---|
| 0 | it did what it was asked; for `run`, `result` and `finish`, the run succeeded |
| 1 | the run failed |
| 2 | the command line is not one: a verb, an option, or a pair it does not take |
| 3 | it could not do what it was asked: the tau or the call does not fit, the backend refuses or cannot be reached, or does not know the run, or the targets do not fit |
| 130 | it was interrupted |

`exec` exits as its program does, or, for a program a signal ended, with 128 and the signal's
number.

The command keeps nothing of a run between commands, so it runs where it may write nothing but
the run's targets, as in a sandbox, through an adaptor that writes nothing else either, as fleet's.

A run goes through `--adaptor`, or as the default client chooses. An interrupt stops what the
command waits for: `run` releases its run, and `finish` stops waiting, leaving the run as it is;
a second interrupt ends the command at once, releasing nothing. `exec` leaves an interrupt to its
program, which a terminal sends it too, and waits for it to end.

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
