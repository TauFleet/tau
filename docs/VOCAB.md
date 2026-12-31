# Vocabulary

The names tau gives things, what each means, and the names it no longer uses. **tau**,
transportable agent usage, calls agents with files and JSON: its API, what implements it, and its
client, the `tau` command and its SDK; a **TAF** is an agent in its format. [TAF.md](../TAF.md),
[TAF_DEV.md](../TAF_DEV.md), [tau's spec](spec/index.md), [the TAF spec](taf/index.md) and the code
use these, and no others.

## An agent

| Name | What it is |
|---|---|
| **agent** | What a backend runs for a call, by its name: a model on a prompt, a program, or a service of its own, as the backend makes it. |
| **name** | What a call names an agent by, one agent's of a backend: letters, digits, `.`, `_` and `-`, starting with a letter or a digit. |
| **description** | What a backend says of an agent: its name, what it does, its files and its args' schema, as JSON; an `Agent` in the code. |
| **file** | A file or a directory of the caller's that an agent takes, by its **name**, which the description declares, with its mode, its kind and a description. A file of kind `dir` is a directory: file as Unix means it. Files do not nest. |
| **mode** | What the agent does with a file: `in`, reads it; `out`, leaves something there; `replace`, starts from what is there and leaves what replaces it. |
| **kind** | What a file is: `file` or `dir`; a file declared without one may be either. |
| **args** | The JSON a run takes beside its files: an object, nesting to any depth. **An arg** is one of its properties. |
| **schema** | `args` in a description: a JSON Schema (draft 2020-12) that a call's args fit. |

## A run

| Name | What it is |
|---|---|
| **runtime** | What runs an agent for a caller: a client, with its adaptor, and a backend, together. |
| **caller** | Who calls an agent: a person, a program, or another agent. |
| **run** | One run of an agent, for one call. |
| **submitter** | The caller that submitted a run, whose run it is: it, and whomever it acts for, reach the run. |
| **acts for** | What a caller does on another's behalf, as the adaptor says: whom it acts for reaches what it starts, such as a box, for the boxes made for it, or a person, for its programs; a run's agent acts for the run's submitter. |
| **call** | What a caller gives a run: a path, or a reference, for each file, extra files, and the args. |
| **extra file** | A file a call gives the agent that its description does not declare, with its mode, and its kind if any, which the args name. |
| **path** | Where the caller has a file, relative to its working directory or absolute. |
| **reference** | What a call may give a file as, in place of a path: `<scheme>:<rest>`, `ref`, which the backend alone understands, such as a volume it keeps; nothing of what it names travels with the call or the result. |
| **place** | Where the agent sees a file, which the backend chooses, keeping the base name of the file's path. |
| **placeholder** | `${name}` or `${a.b}`, in a string of the args, which **expanding** replaces: a file by its place, an arg by its value, expanded. |
| **scope** | What a call's placeholders name, each by its first name: its files and its args, one name naming one thing. |
| **escaped** | A placeholder preceded by `$`: expanding drops one `$` from each run of `$` before a `{`, so `$${name}` is a literal `${name}`, which an agent passes on to a run it makes. |
| **result** | How a run ended: whether it succeeded, its final text, and why it failed, if it did; numbered, from 1, a later one the next number. |
| **trace** | What a run's agent did, so far, in a format its backend names, for a person looking into the run: no result, and nothing relies on it. |
| **outputs** | What a run leaves at its `out` and `replace` files' places, which the caller's paths hold once it succeeds. |
| **targets** | The caller's paths of a run's `out` and `replace` files, by name, where its outputs go: its call's, or, for a **later result**, those given whoever asks for it. |
| **archive** | A call or a result as a tar file, one way to carry it: its JSON, then each file's content under its name. |

## The runtime

| Name | What it is |
|---|---|
| **client** | What calls agents where the caller is, a command or an SDK, such as tau's, the `tau` command and its SDK: it lists and describes a backend's agents, checks a call and its paths, and hands the run to an adaptor. |
| **TAF client** | What runs TAFs by their directories, on a client: it reads one where the caller is, brings it to the client, its TAF adaptor handing it over with the call, and registers TAFs with a backend. |
| **brought**, of an agent | One a caller has itself, in place of naming a backend's, a `Brought`: its description, and its own way to start a run, such as a TAF; the run is tau's from then on. |
| **default client** | The client the `tau` command runs on, `defaultClient()`: the adaptors built into tau, and the one a verb goes through, as the environment and the config file say; and the default TAF client, `defaultTafClient()`, on it. |
| **adaptor** | The part of a client that talks to one backend: it asks for the backend's agents, packages a run, carries it, checks what comes back, and puts the outputs at the targets. |
| **TAF adaptor** | What a TAF client has beside the adaptor to the same backend: `submitTaf`, a run of a TAF the call brings, and `register` and `unregister`, a registry's. |
| **rpc adaptor** | The adaptor to a backend that serves `tau.v1` over Connect, and the TAF adaptor to one that serves `taf.v1` too. |
| **loopback adaptor** | The adaptor to a backend of its own, in the client's process, running agents given to it as functions, for tests. |
| **dummy adaptor** | An adaptor and a TAF adaptor built in: a runner of its own, in the client's process, its TAFs and runs kept in the state directory, whose agent gives back the prompt, for dry runs. |
| **fleet adaptor** | The rpc adaptors built in over the transports fleet gives to its services, which fleet finds, in a box of its or at its gateway's address: to the gateway's service `tau`, a router in front of the tau backends the caller reaches, for agents and runs; and, the TAF adaptor, to the service `taf`, a runner's, whose run `<id>` is `taf/<id>` at `tau`. |
| **transport** | What carries the rpc adaptor's calls to the backend, and their answers back: Connect's over a socket, a backend's routes in its process, or another, such as a gateway's. |
| **backend** | What runs agents, wherever it is, and serves tau's API for them: its own, or, as a router, those of the backends behind it. |
| **qualified name** | An agent's name after that of the router's upstream it is of, `<upstream>:<name>`, which calls it whatever names other upstreams give. |
| **router** | A backend in front of others, its upstreams, by name: their agents as one catalog, by name, and each run carried to its upstream, its id `<upstream>/<id>`. |
| **upstream** | A backend a router is in front of, by its name, which prefixes the ids of its runs; **away** while the caller reaches it but it is not there, as while it restarts. |
| **missing** | What a list of agents or runs is without, and why, a sentence each, such as an upstream that is away. |
| **runner** | A backend that runs TAFs, with `@sleepymug/tau/taf/runner`: it **admits** a call of a TAF, checks its files once **placed**, **renders** what the agent is given, and **collects** the run's report. |
| **registry** | The TAFs a backend keeps, each as its agent of a name: **register**, keep one; **unregister**, drop one. |
| **job** | A run as the client hands it to its adaptor: its agent's name, its envelope, and the paths of its inputs. |
| **TAF's job** | A job of the agent a TAF is described as, with the TAF. |
| **envelope** | A call, checked, without the caller's paths: each file's mode, base name and kind, and its reference, if it is given as one, and the args. |
| **report** | How a run ended, and the kind of each output it gives back. |
| **status** | Where a run is: running, until it has a result; then ended, with its latest result's number and how it ended. |
| **listed run** | A run as its backend lists it: its id, its agent's name, and its status. |
| **agents**, **describe** | A backend's agents, the whole contract of them: every agent it runs, described; the agent of a name, described. |
| **submit**, **status**, **result**, **trace**, **release**, **runs** | A run's life, the whole contract of a run, of an adaptor and its backend, none of which waits: hand it over; where it is; have its latest result put at the targets, as often as asked, refused till it has one; what its agent did so far; drop it, stopping it if it has not ended; every run the backend knows. |
| **admit**, **place**, **collect** | What every backend does alike, with `@sleepymug/tau/backend`: check a call against its agent's description; check its files once placed, and expand its args; and give back the run's report, and where each output is. |
| **finish** | The client's verb, a run's in the SDK, and the `tau` command's: its status, asked again, a longer pause each time, until it has ended, a backend that cannot be reached asked again too, then its result; no adaptor or backend sees it. |
| **hydrate** | The client's verb: a run made again from its id alone, in any process, holding no targets. |
| **pair** | How the `tau` command takes a call's declared files and top-level args: `name=value`, a path or a string, and `name:=json`, any JSON; the rest of a call it takes as JSON. |
| **agent argument** | What a verb of the `tau` command names its agent by: a name, or, for an argument that is `.` or `..`, or has a `/`, a TAF's directory. |
| **exec** | The `tau` command's verb: run a program, such as a script written for the task at hand, with `node`, its imports of `@sleepymug/tau` finding the command's own. |
| **content** | A file or a directory as a stream of entries, which the transfer helpers read, check and make: an input's, or an output's. |

## A TAF

| Name | What it is |
|---|---|
| **TAF** | An agent packaged as a directory, and its format: Transportable Agent Format. |
| **prompt** | `PROMPT.md`, what the agent is asked, with its placeholders. |
| **metadata** | `taf.json`: the TAF's description, files, args, its init, what it excludes, and what it asks of backends. |
| **self** | The TAF's own directory, as `${self}` names it in the prompt and in init. |
| **skill** | `skills/<name>/`, with a `SKILL.md`, which the agent can use. |
| **init** | A command a runner runs before the agent, which may **skip** it, doing the run itself, **run** it, or **fall back** to it, having failed; its exit codes, `TAF_SKIP`, 0, `TAF_RUN`, 100, and `TAF_FALLBACK`, 101. |
| **`.taf/`** | For the tools of a TAF's author: no runtime reads it; it never goes with the TAF. |
| **exclude** | `exclude` in `taf.json`: patterns of what of the TAF's directory does not go with it, beside `.taf/`. |
| **backends** | `backends` in `taf.json`: what the TAF asks of particular backends, by each one's name, which each backend defines for its own and the others ignore. |
| **a TAF's description** | The TAF as tau describes an agent: by its name, the one it is registered by, or its directory's base name, its `description`, `files` and `args`. |
| **archive** | A TAF as a tar file, under `taf/`, as it goes with a call or to a registry. |

## A run of a TAF

| Name | What it is |
|---|---|
| **a TAF's agent** | The model a runner runs on a TAF's prompt. |
| **program** | Code init or the agent runs with `node`, Node.js 22.18 or later; `bash` is there too, for scripts. |
| **run context** | A JSON file `TAF_CONTEXT` names for init and the agent's processes: `self`, each file's place, and the args, expanded. |
| **view** | The file system as the agent sees it. |
| **working directory** | Where the agent's commands, and init, start. |
| **scratch** | What the agent writes anywhere but at its files' places: nothing after the run relies on it. |
| **isolated**, **unisolated** | A runtime that keeps the agent to its files and what it gives it, or one that runs it with the caller's access. |

## Names no longer used

| Name | What took its place |
|---|---|
| parameter, `params` | A file, or an arg. |
| value, values | A file's path, or the args. |
| `inout`, a mode whose directory merged into the caller's | `replace`, whose output replaces what is at the path whole, as every output does. |
| handle, `{"$in": path}`, `{"$out": path}`, `{"$inout": path}` | A file: the call gives its path, and `taf.json` its mode. |
| type, `text`, `list`, `record`, `of`, `fields` | A file's kind and mode, or the schema: JSON Schema's `string`, `array` and `object`. |
| `path`, as a kind | A file declared without a kind. |
| JSON Pointer, blob id | A file's name, which keys outputs and names content in an archive. |
| `bind`, `BoundFile`, `Placing`, a file's `host` and `view` | `resolveCall`, a call on the caller's side, with its paths; `checkEnvelope`, an envelope on the backend's; `expand`, with each file's place. |
| an API's name, an API declared for its tau; `api/<alias>/`, an alias, `@api/<alias>`; an implementation that fits an API, `checkImplementation`, `loadApis`, `loadExposed` | Contracts, then nothing in the format, as API, below. |
| the library, `Runtime`, `runTau`, `placeCall`, `applyResult`, `CheckedCall`, `call.json`'s `tau` | The client and its adaptors, `client.run`, the backend helpers' `admitCall` and `place`, an adaptor's `result`; an envelope, with its TAF when the call brings one. |
| finish, as an adaptor's verb, which waited for a run's result | The client's finish: the adaptor's status, until the run ended, then its result. |
| history, fleet's `history` op and `fleet history` | A run's trace: `tau trace`, and the adaptor's `trace`. |
| backend, as the client's link; remote service; server SDK | An adaptor; a backend; tau's backend helpers, `@sleepymug/tau/backend`. |
| API, `apis` in `tau.json`, a package's `tau.apis`; contract, declarations, version, range, implementation, implementation catalog; the tau API, `@sleepymug/tau-api`; `tau api add`, `remove` and `sync`, `.tau/`'s contracts and lock, a source, the provider; contract, as an adaptor's verb | Nothing in the format: what a TAF's code needs beyond the TAF is the runtime's, such as its commands; the run context, for a run's files and args; the `tau` command, for runs that nest; init's exit codes, as numbers. |
| the fleet service, `$TAU_FLEET_SOCKET` | The fleet adaptor, at fleet's services `tau` and `taf`, which fleet finds; the rpc adaptor, at `$TAU_RPC_SOCKET` and `$TAU_RPC_PATH`. |
| `FLEET_SERVICE`, a gateway's service `tau` that listed agents, ran them and kept TAFs | `FLEET_TAU_SERVICE`, the gateway's service `tau`, which lists and runs the agents of every tau backend; `FLEET_TAF_SERVICE`, the service `taf`, a runner's, which runs the TAFs a call brings and keeps those registered with it. |
| socket adaptor, its line protocol, `$TAU_SOCKET`, `socketTransport`, `loopbackTransport`, `listenSocket`, `serveConnection`, `readRunRequest` | The rpc adaptor: `tau.v1.Runs`, `rpcTransport`, a router transport, `routes`, which checks each call. |
| parcel, a call or a result as JSON with its contents | An envelope or a report, and the paths of a job or the targets: contents are the adaptor's and the backend's, with the transfer helpers. |
| cancel | Release, which stops a run that has not ended. |
| `@sleepymug/tau-dev`: `tau check` type-checking a tau, `tau add`, `tau update`, `tau contract` | The `tau` command, which checks a TAF without TypeScript. |
| `@packageDocumentation`, as what describes a package | Its `package.json`'s `description`. |
| package, the tau's `node_modules/`, `exposes`, `exposed`, `Exposed`; program directory | Nothing in the format: anything in a TAF's directory but its prompt, metadata and skills is its author's, which init and the agent may read at `${self}`; what else the agent's programs reach is the runtime's. |
| `at`, `share`, `role`, `vars`, `paths`; `args` as a positional list | Earlier designs: places were declared, then are the runtime's; `share` and `role` became modes; texts and paths became files and args. |
| `rpcClient`, a client of the rpc adaptor alone | The default client, `defaultClient()`, or `createClient` given `createTafRpcAdaptor`. |
| the client's `load` | The client's `describe`; `loadTaf`, of `@sleepymug/tau/taf`, for the TAF itself. |
| `Delivered`, a result with its number, beside an outcome without, from `finish`, `wait` and `run` | `Result`, `{result, ok, text, failure}`, from each of them. |
| the client's verbs on a run's id, `client.status(id)` and the rest; the client's `wait` | A run, `TauRun`, as `start` and `hydrate` give it, with its own verbs; the client's `run`, which finishes and releases a run it starts. |
| `tau wait`, finish, then the trace, then release | `tau finish --release`, with `--trace` if asked. |
| wire adaptor; the dummy backend | An adaptor, or a TAF adaptor; the dummy adaptor's runner. |
| the backend SDK, `createBackendSdk`, `admit(envelope, tauDir)`, as a `@sleepymug/tau/backend` for taus | The runner's helpers, `admitTafCall(taf, envelope, name)`, of `@sleepymug/tau/taf/runner`, on tau's backend helpers, `@sleepymug/tau/backend`. |
| `@sleepymug/tau/core`; a tau's `resolve` and `check` | TAF, `@sleepymug/tau/taf`, and tau's API, `@sleepymug/tau/api`; its `resolveCall` and `checkEnvelope`, against the TAF's description. |
| a `tau.v1.Runs` that ran taus, its `title`; `runsRoutes`, `RunBackend`; a call's archive carrying its tau, at `tau/` | The core's `tau.v1.Runs`, and `taf.v1.Tafs.Submit`, its `agent`; `routes`, `TafBackend`; the TAF's archive, before the call's. |
| `TauDescription`, its `dir`, `skills`, `init` and `backends`; `tau describe <dir>` printing them | A TAF's description, tau's `Agent`; `tau describe` printing it. |
| a job's `tau` and `exclude`, the tau's directory and its patterns | A TAF's job's `taf`, the TAF read. |
| `tau check <dir>`, `tau run <dir>`, a run of a tau's directory alone | `tau check <agent>`, `tau run <agent>`: an agent by its name, or a TAF by its directory. |
| arun, its API, an arun backend, an arun adaptor; the package `@sleepymug/arun`, `@sleepymug/arun/<module>`, and its repository | tau, its API, a tau backend, an adaptor; `@sleepymug/tau/api`, `@sleepymug/tau/<module>`, in this package, its core. |
| `arun.v1`, `proto/arun/v1/`; the gateway's service `arun`, `/services/arun`, `FLEET_ARUN_SERVICE` | `tau.v1`, `proto/tau/v1/`; the service `tau`, `/services/tau`, `FLEET_TAU_SERVICE`. |
| TAU, Transportable Agent Unit; a tau, an agent packaged as a directory; `tau.json`, `.tau/`, `TAU_CONTEXT`, `TAU_SKIP`, `TAU_RUN`, `TAU_FALLBACK`; TAU.md, TAU_DEV.md; the TAU runner | TAF, Transportable Agent Format; a TAF; `taf.json`, `.taf/`, `TAF_CONTEXT`, `TAF_SKIP`, `TAF_RUN`, `TAF_FALLBACK`; TAF.md, TAF_DEV.md; the TAF runner. |
| `tau.v1.Taus`, `tau.v1.Registry`; the runner's service `tau`, `FLEET_TAU_SERVICE` naming it | `taf.v1.Tafs`, `taf.v1.Registry`; the service `taf`, `FLEET_TAF_SERVICE`. `tau.v1` and `FLEET_TAU_SERVICE` now name the core's API and the gateway's service (above). |
| `@sleepymug/tau/format`, `/runner`, `/adaptors`; the TAF adaptor of `@sleepymug/tau`; `/rpc`'s `createRpcAdaptor` for TAFs, and its fleet adaptor | `@sleepymug/tau/taf`, `/taf/runner`, `/taf/dummy`, `/taf/adaptor`; `/taf/rpc`'s `createTafRpcAdaptor`; `@sleepymug/tau/fleet`. |
| agent reference, `AgentRef`, `{taf: dir}`; `register` and `unregister` of `TauClient`; a TAF adaptor that is an adaptor too | An agent's name, or a `Brought`; the TAF client, `TafClient`, by a TAF's directory; an adaptor and a TAF adaptor to one backend. |
