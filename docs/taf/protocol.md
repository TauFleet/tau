# TAFs in the protocol

A TAF runs on [tau's protocol](../spec/protocol.md): a client, where the caller is, and a backend,
which runs agents, its adaptor between them carrying a backend's agents and a run's life, `agents`,
`describe`, `submit`, `status`, `result`, `trace`, `release` and `runs`, as JSON and paths, the
files' contents as the adaptor and its backend will. What this spec adds to it is [a way of its
own](../spec/protocol.md#agents-and-runs-made-otherwise) to make agents and runs, which are tau's
from then on: only a runner of TAFs and a client of it, the TAF client, need know it, and no router,
adaptor or other client of tau's:

```
 caller ──► client: tau, or its SDK ═══ wire ═══► backend: runs its agents;
            its adaptor packs, carries          a runner runs TAFs
```

- **A run of a TAF the call brings.** The TAF client reads the TAF where the caller is, describes it,
  and checks the call against that description, as against any agent's. Its TAF adaptor hands the
  backend the TAF with the call, `submitTaf`; the run that starts is one of the backend's runs, as
  any other, its status, its result, its trace, its release and its listing tau's.
- **A registry of TAFs.** A backend may keep TAFs, each as its agent of a name: `register` gives it
  one, `unregister` has it drop one. From then on, the TAF is one of the agents the backend lists
  and describes, and a run of it is one by its name, as of any agent's.

A **runner** is a backend that runs TAFs, its own and those calls bring: it admits a call against
the TAF, places the files, gives the agent the run's context (see [The run context](context.md)),
runs init and the agent (see [Init](init.md) and [Running](running.md)), and checks what the agent
left, with `@sleepymug/tau/taf/runner` (see [Runner](runner.md)). A backend may be in front of
others, as [tau's router](../spec/router.md) is, which lists the agents of the backends behind it, a
runner's among them, and carries each run to the backend that runs its agent: to a client, it is
one backend.

## A TAF's description

A TAF is described as tau has an agent described (see [Agents](../spec/agents.md)): by a name, its
`description`, its `files` and its `args`, as `taf.json` gives them (see [Metadata](metadata.md)).
Registered, its name is the one it is registered by. Brought by a call, it is the base name of its
directory, or `taf` where that is not an agent's name, by which its run is listed. Nothing else of
the TAF is in its description: its prompt, its init and its skills are its runner's to read.

## What is modelled

Beside tau's, the protocol models:

- **The TAF**: a TAF's directory, but `.taf/` and what its `exclude` leaves out (see
  [Directory](directory.md)), which goes with a call of it, or to a registry. How its content
  travels is the adaptor's and its backend's, as for a file's; [A TAF's archive](serialization.md)
  gives one way.
- **The TAF's job**: a job, as tau has it, of the agent the TAF is described as, and the TAF.

## What a TAF adaptor does

```ts
interface TafAdaptor {
  submitTaf(job: TafJob, signal?: AbortSignal): Promise<string>;
  register(name: string, taf: Taf, signal?: AbortSignal): Promise<void>;
  unregister(name: string, signal?: AbortSignal): Promise<void>;
}
```

A **TAF adaptor** goes to a backend that a client has tau's adaptor to as well, which every run it
starts, and every TAF it registers, is reached through.

- **Submit a TAF.** The adaptor hands the run to its backend, the TAF with the call, which the
  backend may refuse: a TAF that breaks the spec, a call that does not fit it, or one it cannot run.
  It gives the run's **id**, as
  tau's adaptor to the backend knows it, whose verbs take it as any other run's.
- **Register.** The backend keeps the TAF as its agent `name`, replacing a TAF it kept by that name.
  It may refuse a name another agent of its has, and the TAF.
- **Unregister.** The backend drops the TAF it keeps as its agent `name`; runs of it already started
  go on.

Who may register and unregister, and which names, is the backend's to decide: it refuses a caller
that may not. Whoever reaches the backend's agents may call an agent a TAF registered, as any other
of its agents.

A backend that runs no TAFs has tau's adaptor alone: the TAF client runs nothing there.

## Trust

As in tau's protocol, neither side trusts what the other sends. The runner reads a TAF it is sent
as the client does, refusing one that breaks the spec, and checks a call of it against its
description, its extra files' names included (see [Placeholders in a
TAF](placeholders.md#what-a-placeholder-names)), before it takes any file. It reads the TAF's
archive as it comes, and never holds it whole. A TAF holds no credentials, and the agent learns of
the caller only what the call gives it: what a runner gives the agent besides, such as commands or
services, it gives as it would to any TAF of the caller's.

## Open

- A TAF a runner already holds, which a call could name by a digest rather than carry.
