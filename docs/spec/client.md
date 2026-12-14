# Client

The client calls agents for a caller, where the caller is: it lists and describes a backend's
agents, reads TAUs, checks a call of either there, and hands the run to an adaptor, which carries it
to the backend, with the TAU, and puts what comes back at the caller's paths; and it registers TAUs
with a backend (see [Protocol](protocol.md)). It is `@sleepymug/tau`: the SDK, and the default
client, which puts the SDK and the adaptors built into tau together as the environment and a config
file say; and the `tau` command, built on the default client. What it checks, and what a run
promises, is [arun's](https://github.com/TauFleet/arun/blob/dev/docs/spec/index.md), whatever the
agent.

## The SDK

```ts
import { createClient } from "@sleepymug/tau";
import { createRpcAdaptor, rpcTransport } from "@sleepymug/tau/rpc";

const client = createClient({
  adaptors: { rpc: createRpcAdaptor({ transport }) },  // each adaptor, by name, made by the caller
  adaptor: "rpc",                                      // the one a verb goes through when it names none
});

const agents = await client.agents();                                  // what the backend runs
const planTrip = await client.describe("plan-trip");                   // what a call of one takes

const result = await client.run("plan-trip", call, { cwd, signal });    // start, finish, release
const dry = await client.run({ tau: "./plan-trip" }, call, { cwd });    // a TAU, which goes with it

const run = await client.start("plan-trip", call, { cwd });             // or start a run …
const { state } = await run.status();                                   // … look in, at once …
const first = await run.finish();                                       // … finish, as often as asked …
const { format, events } = await run.trace();                           // … see what its agent did …
await run.release();                                                    // … and release

const same = client.hydrate(run.id);                // the run again, from its id, in any process …
await same.finish({ targets: { itinerary: "itinerary.md" } });  // … given where its outputs go
const all = await client.runs();                    // every run the backend knows

await client.register("./plan-trip", { name: "plan-trip" });    // the backend keeps it as its agent
await client.unregister("plan-trip");                           // … until it drops it
```

An **agent** is given to the client's verbs as an `AgentRef`: a string, the name of an agent of the
backend's, or `{ tau: dir }`, the TAU at `dir`, which the client reads where the caller is,
describes as [Protocol](protocol.md#a-taus-description) has it, by the base name of its directory,
and sends with the call, the backend not asked for its description.

A **call** is typed as `Call`, `{ files?, args? }`, each file a path, a list of paths, or a
`GivenFile`, `{ mode, path, kind? }`, whose `path` an `out` may leave out, as [arun's
calls](https://github.com/TauFleet/arun/blob/dev/docs/spec/calls.md) have it. `readCall(json)` reads
any JSON as one, such as what a command line or a model gives, its form checked, not yet against an
agent, throwing, listing every problem. The client reads every call so before it checks it against
its agent, whatever its type says, so a call parsed from JSON may be passed as it is.

The client's verbs each go through `adaptor`, an adaptor's name, by default the client's:

- `agents({ adaptor, signal })` gives every agent the backend runs, described, in the order of their
  names, the TAUs it keeps among them.
- `describe(agent, { adaptor, signal })` gives the agent described, and throws for a name the
  backend runs no agent of, or a TAU that breaks the spec.
- `check(agent, call, { cwd, adaptor, signal })` describes the agent, resolves `call` against it,
  its paths against `cwd`, and checks the args against the schema and their placeholders, and the
  caller's paths, as a run's are when it starts, without starting it, refusing, for a TAU, an extra
  file named `self` (see [Placeholders](placeholders.md)). It gives the call resolved: each file's
  mode, kind and base, its path, absolute, and the args, from which a caller lists the run's targets
  before it starts. It throws, listing every problem it finds.
- `start(agent, call, { cwd, adaptor, signal })` checks the run as `check` does, but for the paths
  of `out` files, which it may leave out (see [Later results](#later-results)), then hands the
  adaptor its job, with the TAU, for a TAU, and gives the **run**, a handle on it, which holds the
  targets the call gave. It throws when the run cannot start: the call does not fit the agent, the
  adaptor runs no TAUs, for a TAU, or the backend refuses it.
- `hydrate(id)` makes the run of `id` again, from its id alone: a run started by this client or
  another, in this process or another, which holds no targets. It throws for an id that names no
  adaptor of the client's, at once: whether its backend knows the run, its verbs find out.
- `run(agent, call, { cwd, adaptor, signal, trace })` starts a run, finishes it, gives its trace to
  `trace`, if given, then releases it, and gives its result. Once it started, whatever stops it,
  aborting `signal`, the finishing failing, or `trace` throwing, releases it, and `run` throws why.
  Its call gives every path, as `check` asks.
- `runs({ adaptor, signal })` gives every run the backend knows, until it is released: its `id`, as
  `hydrate` takes it, its `agent`'s name, and its `status`.
- `register(dir, { name, adaptor, signal })` reads the TAU at `dir`, and has the backend keep it as
  its agent `name`, by default the base name of its directory, replacing a TAU it kept by that name;
  it gives the agent, described. `unregister(name, { adaptor, signal })` has the backend drop the
  TAU it keeps as its agent `name`.

A run, as `start` and `hydrate` give it:

- `id` is the run's id, `<adaptor>:<the adaptor's id>`, all that another process needs of it.
- `status({ signal })` gives where the run is, at once, as its adaptor says: `{ state: "running" }`,
  or `{ state: "ended", result, ok, failure }`, with its latest result's number.
- `result({ targets, cwd, signal })` has the adaptor put the outputs of the run's latest result at
  its targets, at once, and gives the **result**, `{ result, ok, text, failure }`: its number,
  whether it succeeded, the agent's final text, and why it failed, when it did. `targets` are paths
  by file name, relative to `cwd`, by default the working directory, as [Later
  results](#later-results) has them; by default those the run holds. It throws for a run that has no
  result yet, and, putting nothing, for targets that do not fit, or that the result gives nothing
  back for, when the run succeeded. The run is kept: asking again gives the latest result, which
  need not be the same, and puts its outputs again. A report that does not fit the run is a result
  that failed.
- `trace({ signal })` gives the run's trace, what its agent did so far, `{ format, events }`, as its
  backend records it.
- `finish({ targets, cwd, signal })` asks the run's status until it has ended, pausing between, at
  first for a tenth of a second, each pause twice the last, up to two seconds; then gives its
  result, as `result` does: the client's own verb, which the adaptor never sees.
- `release()` drops the run on its backend, stopping it if it has not ended; then the run's every
  verb throws, as its backend knows it no more.

Aborting `signal` stops the verb it is given to, which throws its reason: it stops the waiting, not
the run, but for the client's `run`, which releases it.

### Later results

A run may be started, and its result asked for later, by whoever has its id, in the process that
started it or another, as [arun's later
results](https://github.com/TauFleet/arun/blob/dev/docs/spec/calls.md#later-results) have it:
`start` may leave out the paths of `out` files, and `result` and `finish`, of a run that `hydrate`
gave, take the targets.

## Adaptors

An **adaptor** is arun's: anything with `agents`, `describe`, `submit`, `status`, `result`, `trace`,
`release` and `runs`, which the client is given, never loads, and which checks what its backend
sends before it gives it on, or puts anything at the caller's paths (see [arun's
protocol](https://github.com/TauFleet/arun/blob/dev/docs/spec/protocol.md#a-runs-life)). A **TAU
adaptor** has `submitTau`, `register` and `unregister` too, for a backend that runs TAUs (see
[Protocol](protocol.md#what-an-adaptor-does-with-taus)). The client takes either, and runs TAUs
through a TAU adaptor alone.

The **rpc** adaptor, `createRpcAdaptor({ transport, project })`, of `@sleepymug/tau/rpc`, carries
the verbs to a backend that serves `arun.v1` and `tau.v1`, over a Connect transport, such as
`rpcTransport({ socket, path })`'s (see [The rpc adaptor](rpc.md)).

The **fleet** adaptor, `createFleetAdaptor({ project })`, carries the same verbs over fleet's
transports, which fleet finds, so that tau names nothing of fleet's: agents and runs to its
gateway's service `arun`, and TAUs to the service `tau`, a runner's (see [The fleet
adaptor](rpc.md#the-fleet-adaptor)).

The **dummy** adaptor, `createDummyAdaptor({ agent, state })`, of `@sleepymug/tau/adaptors`, is a
runner of its own, in the client's process, which runs TAUs alone, those a call brings and those
registered with it, kept in `state`'s `agents/`, each as its agent of a name. It packs a job as tar
archives, the TAU's and the call's (see [Serialization](serialization.md)), its runner unpacks them,
admits and places the call with the runner's helpers (see [Runner](runner.md)), in a folder of its
own, runs its agent, by default one that leaves an empty file or directory at each `out` file's
place and gives back the prompt, rendered, as its final text, and keeps the result, as an archive
too, with the run's status and trace, in `state`'s `runs/`, until the run is released, so that
another process finds it. A run ends, with its one result, before `submit` gives its id. Its trace's
format is `tau-dummy`: its own events, `admitted`, with the envelope, `rendered`, with the prompt,
and `ended`, with how the run ended, and between them what the agent adds. It is for dry runs, such
as of a TAU being written, and tests.

## The default client

```ts
import { defaultClient } from "@sleepymug/tau";

const tau = await defaultClient();             // as the tau command makes its client
const result = await tau.run("plan-trip", call);
tau.adaptor;                                   // the adaptor its verbs go through, such as "fleet"
```

`defaultClient({ adaptor, cwd, env, adaptors })` is the client the `tau` command runs on, each part
as the environment, `env`, by default `process.env`, and the config file say, unless given:

- Its adaptors are the ones built into tau, `defaultAdaptors(state, env, cwd, config)`: `dummy`, its
  state in `dummy/` of the state directory, `$TAU_STATE_DIR`, or `tau` in `$XDG_STATE_HOME`, or in
  `~/.local/state` (`stateDir(env)`); `fleet`, fleet's services `arun` and `tau`, as fleet finds
  them; and `rpc`, the backend at its socket, `$TAU_RPC_SOCKET`, its calls below `$TAU_RPC_PATH`, or
  the config file's; each told `cwd`, by default the working directory, as the run's `project`.
- A verb goes through `adaptor`, or `$TAU_ADAPTOR`, or the config file's `adaptor`, or `dummy`,
  which the client's `adaptor` says.

It reads the config file as it is made (see [The config file](#the-config-file)), which fails for
one that is not one; `loadConfig(configFile(env))` reads it alone.

## The `tau` command

```
tau agents [--adaptor <name>]                   the agents of the backend, a line each
tau describe <agent> [--adaptor <name>]         what an agent takes, as JSON
tau usage <agent> [--adaptor <name>]            how to run an agent, as text
tau check <agent> [call] [--adaptor <name>]     check an agent, and a call of it, without running it
tau run <agent> [call] [--adaptor <name>] [--trace <file>] [--text]
tau exec <program> [arg …]                      run a node program on the SDK
tau start <agent> [call] [--adaptor <name>]
tau status <run>
tau result <run> [name=path …] [--text]
tau trace <run>
tau finish <run> [name=path …] [--release] [--trace <file>] [--text]
tau release <run>
tau runs [--adaptor <name>]
tau register <dir> [--name <name>] [--adaptor <name>]
tau unregister <name> [--adaptor <name>]
tau config [<key> [<value>]] [--unset]          read or write the config file
```

The command is the SDK on the default client, its working directory the caller's folder: a verb of
the client's, or of a run's, by its id. It is made for one run with simple inputs, as a person or an
agent types it: what is more, several runs, runs that depend on one another, or a call made from
data, is a program's, on the SDK.

An `<agent>` is a TAU's directory when it is `.` or `..`, or holds a `/`, as `./plan-trip` or
`/home/ana/taus/plan-trip` do, relative to the working directory; anything else is the name of an
agent of the backend's, as `plan-trip` is.

### The call

A call is given as **pairs**, after the agent, each a name, and its value:

```
tau run plan-trip wishes=wishes.md trip=portugal itinerary=itinerary.md \
    cities:='["Lisbon", "Porto"]' notes='Ben booked his flight: ${trip}/ben.pdf'
```

- `name=value` gives `value`, a string: to a file the agent declares, as its path, relative to the
  working directory; to anything else, as an arg.
- `name:=json` gives the JSON `json`, parsed: to a declared file, as it is given in a call, a path,
  a list of paths, or the file with its mode; to anything else, as an arg.
- A declared file given `=` more than once is given the list of its paths, in order. Any other name
  given more than once is refused.
- Pairs give the top-level args alone, and the declared files: an extra file, or anything else of a
  call, the call gives as JSON, `--call <file>`, `-` for stdin, or `--call-json '<json>'`, which the
  pairs then add to, each replacing what the JSON gives its name.

A name is split from its value at its first `=`, and a `:` before it makes the value JSON. The
command describes the agent before it reads the call, to tell a file from an arg, then reads the
call as `readCall` does, and checks it as `check` does. Without pairs or JSON, the call is `{}`, but
for `check`, which then checks the agent alone: a TAU, as read, or an agent, as the backend
describes it.

`start` may leave out the `out` files' pairs, and gives its run's id to the verbs that take it
later, which keep nothing of the call: `result` and `finish` take the targets as pairs after the
run's id, `name=path`, relative to the working directory, and put the outputs of those files alone
(see [Later results](#later-results)):

```
id=$(tau start plan-trip wishes=wishes.md trip=portugal cities:='["Lisbon"]')
tau finish "$id" trip=portugal itinerary=itinerary.md --release
```

### Programs

`tau exec <program> [arg …]` runs `program`, such as a script written for the task at hand, a file
of JavaScript, or of TypeScript that Node.js runs as is, with the `node` that runs the command,
given the args after it as its own, and exits as it exits. Its imports of `@sleepymug/tau`, and of
its subpaths, find the package the command is of, wherever the program is and whatever is around it,
so a script on the SDK needs no `node_modules` of its own, and is of the command's version.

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

- `agents` prints each agent a line, its name, and what it does, if its description says.
- `describe` prints the agent's description, as JSON; `usage`, how to run the agent, for whoever
  types it: its description, the pairs of its files, with their modes, kinds and descriptions, and
  of its top-level args, with their types and descriptions, and where the rest of its schema is,
  `tau describe`.
- `check` prints that the call fits the agent, or, without a call, what the agent is.
- `start` prints the run's id; `register`, the name the TAU is registered by.
- `run`, `result` and `finish` print the result as JSON, `{result, ok, text, failure}`; with
  `--text`, the agent's final text alone, and why the run failed, if it did, on stderr.
- `status` prints the status as JSON; `runs`, each run the backend knows, a line of JSON each,
  `{id, agent, status}`.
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
| 3 | it could not do what it was asked: the backend runs no such agent, the TAU breaks the spec, the call does not fit the agent, the backend refuses or cannot be reached, or does not know the run, or the targets do not fit |
| 130 | it was interrupted |

`exec` exits as its program does, or, for a program a signal ended, with 128 and the signal's
number.

The command keeps nothing of a run between commands, so it runs where it may write nothing but the
run's targets, as in a sandbox, through an adaptor that writes nothing else either, as fleet's.

A verb goes through `--adaptor`, or as the default client chooses; a run's verbs, through the
adaptor its id names. An interrupt stops what the command waits for: `run` releases its run, and
`finish` stops waiting, leaving the run as it is; a second interrupt ends the command at once,
releasing nothing. `exec` leaves an interrupt to its program, which a terminal sends it too, and
waits for it to end.

### The config file

The default client, and so the command, reads its config file, YAML, at `$TAU_CONFIG`, or
`tau/config.yaml` in `$XDG_CONFIG_HOME`, or in `~/.config`. None there, or an empty one, says
nothing; one with anything else in it than the following fails the default client, and so every
command, saying where and why:

```yaml
# The adaptor a verb goes through, unless --adaptor or $TAU_ADAPTOR names one.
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

The command line, or the default client's options, come first, then the environment, then the file,
then the defaults.

`tau config` reads and writes the file, its keys named by their path, `adaptor`,
`adaptors.rpc.socket` and `adaptors.rpc.path`:

- `tau config` prints where the file is, as a comment, `# <path>`, then what it holds.
- `tau config <key>` prints the key's value, or nothing when the file does not set it.
- `tau config <key> <value>` sets the key, and `tau config <key> --unset` drops it, a mapping it
  leaves empty too, keeping the rest of the file, its comments as well; it writes the file, and the
  folders above it, only when the file it makes is one, and, for `adaptor`, names an adaptor the
  command has. A socket's path it is given is relative to the working directory: it is written
absolute, unless it starts with `~`.

So `tau config adaptor fleet` makes the fleet adaptor the one a verb goes through.

## Modules

`@sleepymug/tau` is built on `@sleepymug/arun`, and of modules that know of one another only as
follows, each taking what it uses as arguments, never loading it by name:

| Module | What it is | What it uses, beside arun |
|---|---|---|
| `format` (`@sleepymug/tau/format`) | The TAU format: a TAU read and checked, its description, what its agent is given, and its archive | nothing |
| `runner` (`@sleepymug/tau/runner`) | What a runner does with a call of a TAU | `format` |
| `adaptor` | The TAU adaptor, which the client takes | `format` |
| `client` (`@sleepymug/tau`) | The SDK | `format`, `adaptor` |
| `adaptors` (`@sleepymug/tau/adaptors`) | The dummy adaptor | `format`, `runner`, `adaptor` |
| `rpc` (`@sleepymug/tau/rpc`) | The rpc adaptor, the fleet adaptor, the routes for a backend, and `tau.v1`, generated | `format`, `adaptor` |
| `setup` (`@sleepymug/tau`) | The default client, which puts the client and its adaptors together as the environment and the config file say | `format`, `adaptor`, `client`, `adaptors`, `rpc` |
| `cli` | The `tau` command, on the default client | `format`, `adaptor`, `client`, `setup` |

The client knows nothing of how files move, nor of how a TAU runs.
