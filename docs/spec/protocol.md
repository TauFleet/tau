# Protocol

tau speaks [arun's protocol](https://github.com/TauFleet/arun/blob/dev/docs/spec/protocol.md): a
client, where the caller is, and a backend, which runs agents, its adaptor between them carrying a
backend's agents and a run's life, `agents`, `describe`, `submit`, `status`, `result`, `trace`,
`release` and `runs`, as JSON and paths, the files' contents as the adaptor and its backend will.
What tau adds is for TAUs, and a backend that runs none need not know it:

```
 caller ──► client: tau, or its SDK ═══ wire ═══► backend: runs its agents;
            its adaptor packs, carries          a runner runs TAUs
```

- **A run of a TAU the call brings.** The client reads the TAU where the caller is, describes it,
  and checks the call against that description, as against any agent's. Its adaptor hands the
  backend the TAU with the call, `submitTau`; the run that starts is one of the backend's runs, as
  any other, its status, its result, its trace, its release and its listing arun's.
- **A registry of TAUs.** A backend may keep TAUs, each as its agent of a name: `register` gives it
  one, `unregister` has it drop one. From then on, the TAU is one of the agents the backend lists
  and describes, and a run of it is one by its name, as of any agent's.

A **runner** is a backend that runs TAUs, its own and those calls bring: it admits a call against
the TAU, places the files, gives the agent the run's context (see [The run context](context.md)),
runs init and the agent (see [Init](init.md) and [Running](running.md)), and checks what the agent
left, with `@sleepymug/tau/runner` (see [Runner](runner.md)). A backend may be in front of others,
as [arun's router](https://github.com/TauFleet/arun/blob/dev/docs/spec/router.md) is, which lists
the agents of the backends behind it, a runner's among them, and carries each run to the backend
that runs its agent: to a client, it is one backend.

## A TAU's description

A TAU is described as arun has an agent described (see
[Agents](https://github.com/TauFleet/arun/blob/dev/docs/spec/agents.md)): by a name, its
`description`, its `files` and its `args`, as `tau.json` gives them (see [Metadata](metadata.md)).
Registered, its name is the one it is registered by. Brought by a call, it is the base name of its
directory, or `tau` where that is not an agent's name, by which its run is listed. Nothing else of
the TAU is in its description: its prompt, its init and its skills are its runner's to read.

## What is modelled

Beside arun's, the protocol models:

- **The TAU**: a TAU's directory, but `.tau/` and what its `exclude` leaves out (see
  [Directory](directory.md)), which goes with a call of it, or to a registry. How its content
  travels is the adaptor's and its backend's, as for a file's; [Serialization](serialization.md)
  gives one way.
- **The TAU's job**: a job, as arun has it, of the agent the TAU is described as, and the TAU.

## What an adaptor does with TAUs

```ts
interface TauAdaptor extends Adaptor {  // arun's Adaptor
  submitTau(job: TauJob, signal?: AbortSignal): Promise<string>;
  register(name: string, tau: Tau, signal?: AbortSignal): Promise<void>;
  unregister(name: string, signal?: AbortSignal): Promise<void>;
}
```

- **Submit a TAU.** The adaptor hands the run to its backend, the TAU with the call, which the
  backend may refuse: a TAU that breaks the spec, a call that does not fit it, or one it cannot run.
  It gives the run's **id**, which arun's verbs take, as any other run's.
- **Register.** The backend keeps the TAU as its agent `name`, replacing a TAU it kept by that name.
  It may refuse a name another agent of its has, and the TAU.
- **Unregister.** The backend drops the TAU it keeps as its agent `name`; runs of it already started
  go on.

An adaptor whose backend runs no TAUs is an arun adaptor: the client runs no TAU through it.

## Trust

As in arun, neither side trusts what the other sends. The runner reads a TAU it is sent as the
client does, refusing one that breaks the spec, and checks a call of it against its description, and
refuses an extra file named `self` (see [Placeholders](placeholders.md)), before it takes any file.
It reads the TAU's archive as it comes, and never holds it whole. A TAU holds no credentials, and
the agent learns of the caller only what the call gives it: what a runner gives the agent besides,
such as commands or services, it gives as it would to any TAU of the caller's.

## Open

- A TAU a runner already holds, which a call could name by a digest rather than carry.
- Who may register a TAU, and see it, which is a backend's, as it learns who calls from what carries
  the call.
