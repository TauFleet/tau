# tau

**tau** calls agents with files and JSON. A backend runs agents, each by its name, and describes
what a call of each takes: the caller's files, each one the agent reads, writes, or both, and JSON
args a JSON Schema describes. A **client**, where the caller is, lists and describes a backend's
agents, checks a call of one, and hands the run to an **adaptor**, which carries it to the backend,
and puts what comes back at the caller's paths. How an agent is made, and how it runs, is its
backend's: tau's API is what every caller relies on of any of them.

An agent may be a **TAF** (Transportable Agent Format), an agent packaged as a directory, its
prompt, the files and args it takes, and its skills, which goes with the call to a backend that
runs TAFs, its **runner**, or which a backend keeps as its agent of a name.

This package is tau's API and what implements it, for a client and for a backend, the TAF and what
a client and a runner do with one, and tau's client, its SDK and the `tau` command. A backend uses
the core alone; a runner of TAFs, TAF's modules too.

- [TAF.md](TAF.md): calling agents in brief, for a model, by name or as TAFs, and what a run
  promises; and [TAF_DEV.md](TAF_DEV.md): how to make a TAF. The package exports them as
  `@sleepymug/tau/TAF.md` and `@sleepymug/tau/TAF_DEV.md`, for a runtime to give its agents.
- [docs/spec/](docs/spec/index.md): tau's spec; [protocol.md](docs/spec/protocol.md) has the parts
  of the runtime, and the modules, and [client.md](docs/spec/client.md) the client and the command.
- [docs/taf/](docs/taf/index.md): the TAF spec.
- [docs/VOCAB.md](docs/VOCAB.md): the names of things, and those no longer used.

| Module | Import | What it is |
|---|---|---|
| `src/api` | `@sleepymug/tau/api` | tau's API as JSON and paths: a description, a call, its paths, placeholders, envelopes, jobs, reports, statuses, traces |
| `src/adaptor` | `@sleepymug/tau/adaptor` | The `Adaptor`, the part of a client that talks to one backend ([protocol.md](docs/spec/protocol.md)) |
| `src/backend` | `@sleepymug/tau/backend` | What a backend needs to check what it is sent: `admitCall`, `place`, `collect` ([backend.md](docs/spec/backend.md)) |
| `src/transfer` | `@sleepymug/tau/transfer` | Helpers for moving files: contents, checked as they come, and outputs put at their targets |
| `src/wire-tar` | `@sleepymug/tau/wire-tar` | Calls and results as tar archives, and the tar codec ([serialization.md](docs/spec/serialization.md)) |
| `src/loopback` | `@sleepymug/tau/loopback` | The loopback adaptor, a backend in the same process running agents given as functions |
| `src/rpc` | `@sleepymug/tau/rpc` | The rpc adaptor, agents of a backend that serves `tau.v1` over Connect, its transport, the routes for such a backend, and what makes a service one ([rpc.md](docs/spec/rpc.md)); its schema alone, for a browser, is `@sleepymug/tau/rpc/schema` |
| `src/router` | `@sleepymug/tau/router` | The router, a backend in front of named upstreams, each a backend that serves `tau.v1`: their agents as one catalog, and each run carried to its upstream ([router.md](docs/spec/router.md)) |
| `src/taf/format` | `@sleepymug/tau/taf` | TAF: a TAF read and checked, its description, what its agent is given, its archive |
| `src/taf/runner` | `@sleepymug/tau/taf/runner` | What a runner does with a call of a TAF: `admitTafCall`, `place`, `render`, `collect` ([runner.md](docs/taf/runner.md)) |
| `src/taf/adaptor` | `@sleepymug/tau/taf/adaptor` | The TAF adaptor, what the TAF client takes beside the adaptor to the same backend: `submitTaf`, `register`, `unregister` |
| `src/taf/rpc` | `@sleepymug/tau/taf/rpc` | The rpc adaptor for TAFs, to a backend that serves `taf.v1` beside `tau.v1` over Connect, and the routes for such a backend ([rpc.md](docs/taf/rpc.md)) |
| `src/taf/dummy` | `@sleepymug/tau/taf/dummy` | The dummy adaptor, a runner in the same process, for dry runs |
| `src/taf/client` | `@sleepymug/tau` | The TAF client: `createTafClient`, TAFs run by their directories, and registered ([client.md](docs/spec/client.md#the-taf-client)) |
| `src/client` | `@sleepymug/tau` | The client: `createClient`, agents by name, and those a caller brings ([client.md](docs/spec/client.md)) |
| `src/setup` | `@sleepymug/tau` | The default clients, `defaultClient()` and `defaultTafClient()`, as the `tau` command makes them: their adaptors, the config file, the state directory ([client.md](docs/spec/client.md#the-default-client)) |
| `src/fleet` | `@sleepymug/tau/fleet` | The fleet adaptor, to fleet's service `tau`, and its TAF adaptor, to `taf` ([client.md](docs/spec/client.md#the-fleet-adaptor)) |
| `src/cli` | the `tau` command, and `@sleepymug/tau/cli`, which runs it | `agents`, `describe`, `usage`, `check`, `run`, `exec`, `start`, `status`, `result`, `trace`, `finish`, `release`, `runs`, `register`, `unregister`, `config` |

## Deploying

```
npm install --global @sleepymug/tau
tau config adaptor fleet
```

`tau` then calls agents through fleet's gateway (https://github.com/TauFleet/fleet), as fleet's
client config reaches it; without the config, through its dummy adaptor, a dry run. The adaptors,
the config file, and reaching a gateway on another machine: [docs/deploy.md](docs/deploy.md).

## Commands

| Command | What it does |
|---|---|
| `pnpm install` | install |
| `pnpm gen` | generate `src/gen` from `proto/` with buf: `tau.v1.Agents`, `tau.v1.Runs`, `taf.v1.Tafs` and `taf.v1.Registry`, and the schema with its comments |
| `pnpm typecheck` | type-check the sources and tests |
| `pnpm test` | build into `dist/`, then run the tests from it |
| `pnpm test:node-floor` | run the tests on the oldest Node tau runs on, its engines' floor, in Docker |
| `pnpm lint` | check the code against Google's [TypeScript style guide](https://google.github.io/styleguide/tsguide.html): gts's ESLint and Prettier, with the guide's rules (eslint.config.js) |
| `pnpm fix` | format the code, and fix what the linter can |
| `node dist/cli/main.js run ./examples/demo --adaptor dummy --call call.json` | run a TAF through the dummy adaptor, whose runner prints the prompt it rendered |
