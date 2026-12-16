# tau

**tau** calls agents as a service, with files and JSON, on [arun](https://github.com/TauFleet/arun):
the `tau` command, or its SDK, lists and describes a backend's agents, checks a call of one where
the caller is, and hands the run to an **adaptor**, which carries it to the backend, and puts what
comes back at the caller's paths. An agent is the backend's, by its name, or a **TAU**
(Transportable Agent Unit), an agent packaged as a directory, its prompt, the files and args it
takes, and its skills, which goes with the call to a backend that runs TAUs, its **runner**, or
which a backend keeps as its agent of a name.

- [TAU.md](TAU.md): calling agents in brief, for a model, by name or as TAUs, and what a run
  promises; and [TAU_DEV.md](TAU_DEV.md): how to make a TAU. The package exports them as
  `@sleepymug/tau/TAU.md` and `@sleepymug/tau/TAU_DEV.md`, for a runtime to give its agents.
- [docs/spec/](docs/spec/index.md): the spec; [client.md](docs/spec/client.md) has the client, the
  command and the modules, and [protocol.md](docs/spec/protocol.md) what tau adds to arun's.
- [docs/VOCAB.md](docs/VOCAB.md): the names of things, and those no longer used.

| Module | Import | What it is |
|---|---|---|
| `src/format` | `@sleepymug/tau/format` | The TAU format: a TAU read and checked, its description, what its agent is given, its archive |
| `src/runner` | `@sleepymug/tau/runner` | What a runner does with a call of a TAU: `admitTau`, `place`, `render`, `collect` ([runner.md](docs/spec/runner.md)) |
| `src/adaptor` | `@sleepymug/tau` | The TAU adaptor, arun's adaptor and what it does with TAUs: `submitTau`, `register`, `unregister` |
| `src/client` | `@sleepymug/tau` | The SDK: `createClient`, agents by name or as TAUs ([client.md](docs/spec/client.md)) |
| `src/adaptors` | `@sleepymug/tau/adaptors` | The dummy adaptor, a runner in the same process, for dry runs |
| `src/rpc` | `@sleepymug/tau/rpc` | The rpc adaptor, agents of a backend that serves `arun.v1` and `tau.v1` over Connect, the fleet adaptor, to fleet's services `arun` and `tau`, and the routes for such a backend ([rpc.md](docs/spec/rpc.md)) |
| `src/setup` | `@sleepymug/tau` | The default client, `defaultClient()`, as the `tau` command makes its client: its adaptors, the config file, the state directory ([client.md](docs/spec/client.md#the-default-client)) |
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
| `pnpm gen` | generate `src/gen` from `proto/` with buf: `tau.v1.Taus` and `tau.v1.Registry`, and the schema with its comments |
| `pnpm typecheck` | type-check the sources and tests |
| `pnpm test` | build into `dist/`, then run the tests from it |
| `pnpm test:node-floor` | run the tests on the oldest Node tau runs on, its engines' floor, in Docker |
| `pnpm lint` | check the code against Google's [TypeScript style guide](https://google.github.io/styleguide/tsguide.html): gts's ESLint and Prettier, with the guide's rules (eslint.config.js) |
| `pnpm fix` | format the code, and fix what the linter can |
| `node dist/cli/main.js run ./examples/demo --adaptor dummy --call call.json` | run a TAU through the dummy adaptor, whose runner prints the prompt it rendered |
