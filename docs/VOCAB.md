# Vocabulary

The names tau gives things, what each means, and the names it no longer uses. [TAU.md](../TAU.md),
[TAU_DEV.md](../TAU_DEV.md), the [spec](spec/index.md) and the code use these, and no others. What
an agent, a call and a run are is [arun's](https://github.com/TauFleet/arun/blob/dev/docs/VOCAB.md):
its names are tau's too, the agent, its name and description, a file, its mode and kind, the args
and the schema, a call, an extra file, a path, a place, a placeholder, a result, a trace, the
outputs, the targets, a job, an envelope, a report, a status, a listed run.

## A TAU

| Name | What it is |
|---|---|
| **TAU** | An agent packaged as a directory: Transportable Agent Unit. **tau** is the software, its command and its SDK. |
| **prompt** | `PROMPT.md`, what the agent is asked, with its placeholders. |
| **metadata** | `tau.json`: the TAU's description, files, args, its init, what it excludes, and what it asks of backends. |
| **self** | The TAU's own directory, as `${self}` names it in the prompt and in init. |
| **skill** | `skills/<name>/`, with a `SKILL.md`, which the agent can use. |
| **init** | A command a runner runs before the agent, which may **skip** it, doing the run itself, **run** it, or **fall back** to it, having failed; its exit codes, `TAU_SKIP`, 0, `TAU_RUN`, 100, and `TAU_FALLBACK`, 101. |
| **`.tau/`** | For the tools of a TAU's author: no runtime reads it; it never goes with the TAU. |
| **exclude** | `exclude` in `tau.json`: patterns of what of the TAU's directory does not go with it, beside `.tau/`. |
| **backends** | `backends` in `tau.json`: what the TAU asks of particular backends, by each one's name, which each backend defines for its own and the others ignore. |
| **a TAU's description** | The TAU as arun describes an agent: by its name, the one it is registered by, or its directory's base name, its `description`, `files` and `args`. |
| **archive** | A TAU as a tar file, under `tau/`, as it goes with a call or to a registry. |

## A run of a TAU

| Name | What it is |
|---|---|
| **runtime** | What runs an agent for a caller: a client, with its adaptor, and a backend, together. |
| **agent** | The model a runner runs on a TAU's prompt. |
| **program** | Code init or the agent runs with `node`, Node.js 22.18 or later; `bash` is there too, for scripts. |
| **run context** | A JSON file `TAU_CONTEXT` names for init and the agent's processes: `self`, each file's place, and the args, expanded. |
| **view** | The file system as the agent sees it. |
| **working directory** | Where the agent's commands, and init, start. |
| **scratch** | What the agent writes anywhere but at its files' places: nothing after the run relies on it. |
| **isolated**, **unisolated** | A runtime that keeps the agent to its files and what it gives it, or one that runs it with the caller's access. |

## The runtime

| Name | What it is |
|---|---|
| **client** | What calls agents where the caller is, the `tau` command or the SDK: it lists and describes a backend's agents, reads TAUs, checks a call and its paths, hands the run to an adaptor, and registers TAUs. |
| **agent reference** | What names the agent of a verb, an `AgentRef`: its name, an agent of the backend's, or `{tau: dir}`, a TAU by its directory, which goes with the call; on the command line, an argument that is `.` or `..`, or has a `/`, is a directory. |
| **default client** | The client the `tau` command runs on, `defaultClient()`: the adaptors built into tau, and the one a verb goes through, as the environment and the config file say. |
| **adaptor** | arun's: the part of the client that talks to one backend, given to it by name. |
| **TAU adaptor** | An adaptor that runs TAUs too: `submitTau`, a run of a TAU the call brings, and `register` and `unregister`, a registry's. |
| **dummy adaptor** | A TAU adaptor built in: a runner of its own, in the client's process, its TAUs and runs kept in the state directory, whose agent gives back the prompt, for dry runs. |
| **rpc adaptor** | A TAU adaptor built in: agents of a backend that serves `arun.v1` and `tau.v1` over Connect. |
| **fleet adaptor** | A TAU adaptor built in: the rpc adaptor's verbs, over the transports fleet gives to its services, which fleet finds, in a box of its or at its gateway's address: agents and runs to the gateway's service `arun`, arun's router in front of the arun backends the caller reaches, and TAUs to the service `tau`, a runner's, whose run `<id>` is `tau/<id>` at `arun`. |
| **transport** | What carries the rpc adaptor's calls to the backend, and their answers back: Connect's over a socket, a backend's routes in its process, or another, such as a gateway's. |
| **backend** | arun's: what runs agents, wherever it is: its own, or, as arun's router, those of the backends behind it. |
| **runner** | A backend that runs TAUs, with `@sleepymug/tau/runner`: it **admits** a call of a TAU, checks its files once **placed**, **renders** what the agent is given, and **collects** the run's report. |
| **registry** | The TAUs a backend keeps, each as its agent of a name: **register**, keep one; **unregister**, drop one. |
| **TAU's job** | A job, as arun has it, of the agent a TAU is described as, with the TAU. |
| **finish** | The client's verb, a run's in the SDK, and the `tau` command's: its status, asked again, a longer pause each time, until it has ended, then its result; no adaptor or backend sees it. |
| **hydrate** | The client's verb: a run made again from its id alone, in any process, holding no targets. |
| **pair** | How the `tau` command takes a call's declared files and top-level args: `name=value`, a path or a string, and `name:=json`, any JSON; the rest of a call it takes as JSON. |
| **exec** | The `tau` command's verb: run a program, such as a script written for the task at hand, with `node`, its imports of `@sleepymug/tau` finding the command's own. |

## Names no longer used

| Name | What took its place |
|---|---|
| parameter, `params` | A file, or an arg. |
| value, values | A file's path, or the args. |
| `inout`, a mode whose directory merged into the caller's | `replace`, whose output replaces what is at the path whole, as every output does. |
| handle, `{"$in": path}`, `{"$out": path}`, `{"$inout": path}` | A file: the call gives its path, and `tau.json` its mode. |
| type, `text`, `list`, `record`, `of`, `fields` | A file's kind and mode, or the schema: JSON Schema's `string`, `array` and `object`. |
| `path`, as a kind | A file declared without a kind. |
| JSON Pointer, blob id | A file's name, which keys outputs and names content in an archive. |
| `bind`, `BoundFile`, `Placing`, a file's `host` and `view` | `resolve`, a call on the caller's side, with its paths; `check`, an envelope on the backend's; `expand`, with each file's place. |
| an API's name, an API declared for its tau; `api/<alias>/`, an alias, `@api/<alias>`; an implementation that fits an API, `checkImplementation`, `loadApis`, `loadExposed` | Contracts, then nothing in the format, as API, below. |
| the library, `Runtime`, `runTau`, `placeCall`, `applyResult`, `CheckedCall`, `call.json`'s `tau` | The client and its wire adaptors, `client.run`, the backend SDK's `admit` and `place`, an adaptor's `result`; an envelope, which always comes with its tau. |
| finish, as an adaptor's verb, which waited for a run's result | The client's finish: the adaptor's status, until the run ended, then its result. |
| history, fleet's `history` op and `fleet history` | A run's trace: `tau trace`, and the adaptor's `trace`. |
| backend, as the client's link; remote service; server SDK | A wire adaptor; a backend; the backend SDK. |
| API, `apis` in `tau.json`, a package's `tau.apis`; contract, declarations, version, range, implementation, implementation catalog; the tau API, `@sleepymug/tau-api`; `tau api add`, `remove` and `sync`, `.tau/`'s contracts and lock, a source, the provider; contract, as an adaptor's verb | Nothing in the format: what a tau's code needs beyond the tau is the runtime's, such as its commands; the run context, for a run's files and args; the `tau` command, for runs that nest; init's exit codes, as numbers. |
| the fleet service, `$TAU_FLEET_SOCKET` | The fleet adaptor, at fleet's services `arun` and `tau`, which fleet finds; the rpc adaptor, at `$TAU_RPC_SOCKET` and `$TAU_RPC_PATH`. |
| `FLEET_SERVICE`, fleet's service `tau` as the gateway's, which listed agents, ran them and kept TAUs | `FLEET_ARUN_SERVICE`, the gateway's service `arun`, which lists and runs the agents of every arun backend; `FLEET_TAU_SERVICE`, the service `tau`, a runner's, which runs the TAUs a call brings and keeps those registered with it. |
| socket adaptor, its line protocol, `$TAU_SOCKET`, `socketTransport`, `loopbackTransport`, `listenSocket`, `serveConnection`, `readRunRequest` | The rpc adaptor: `tau.v1.Runs`, `rpcTransport`, a router transport, `runsRoutes`, which checks each call. |
| parcel, a call or a result as JSON with its contents | An envelope or a report, and the paths of a job or the targets: contents are the adaptor's and the backend's, with the transfer helpers. |
| cancel | Release, which stops a run that has not ended. |
| `@sleepymug/tau-dev`: `tau check` type-checking a tau, `tau add`, `tau update`, `tau contract` | The `tau` command, which checks a tau without TypeScript. |
| `@packageDocumentation`, as what describes a package | Its `package.json`'s `description`. |
| package, the tau's `node_modules/`, `exposes`, `exposed`, `Exposed`; program directory | Nothing in the format: anything in a tau's directory but its prompt, metadata and skills is its author's, which init and the agent may read at `${self}`; what else the agent's programs reach is the runtime's. |
| `at`, `share`, `role`, `vars`, `paths`; `args` as a positional list | Earlier designs: places were declared, then are the runtime's; `share` and `role` became modes; texts and paths became files and args. |
| `rpcClient`, a client of the rpc adaptor alone | The default client, `defaultClient()`, or `createClient` given `createRpcAdaptor`. |
| the client's `load` | The client's `describe`; the core's `loadTau`, for the tau itself. |
| `Delivered`, a result with its number, beside an outcome without, from `finish`, `wait` and `run` | `Result`, `{result, ok, text, failure}`, from each of them. |
| the client's verbs on a run's id, `client.status(id)` and the rest; the client's `wait` | A run, `TauRun`, as `start` and `hydrate` give it, with its own verbs; the client's `run`, which finishes and releases a run it starts. |
| `tau wait`, finish, then the trace, then release | `tau finish --release`, with `--trace` if asked. |
| wire adaptor; the dummy backend | An adaptor, arun's, or a TAU adaptor; the dummy adaptor's runner. |
| the backend SDK, `createBackendSdk`, `admit(envelope, tauDir)`; `@sleepymug/tau/backend` | The runner's helpers, `admitTau(tau, envelope, name)`, on arun's backend helpers; `@sleepymug/tau/runner`. |
| `@sleepymug/tau/core`, `/transfer`, `/wire-tar`; a tau's `resolve` and `check` | The TAU format, `@sleepymug/tau/format`, and arun's API, transfer helpers and archives; arun's `resolveCall` and `checkEnvelope`, against the TAU's description. |
| `tau.v1.Runs`, its `title`; `runsRoutes`, `RunBackend`; a call's archive carrying its tau, at `tau/` | `arun.v1.Runs`, and `tau.v1.Taus.Submit`, its `agent`; `routes`, `TauBackend`; the TAU's archive, before the call's. |
| `TauDescription`, its `dir`, `skills`, `init` and `backends`; `tau describe <dir>` printing them | A TAU's description, arun's `Agent`; `tau describe` printing it. |
| a job's `tau` and `exclude`, the tau's directory and its patterns | A TAU's job's `tau`, the TAU read. |
| `tau check <dir>`, `tau run <dir>`, a run of a tau's directory alone | `tau check <agent>`, `tau run <agent>`: an agent by its name, or a TAU by its directory. |
