# The rpc adaptor

The **rpc** adaptor carries a client's verbs to a backend that serves `tau.v1`, two Connect
services, such as a gateway's that lists the agents of the backends behind it, and carries each run
to the one that runs its agent, as a router does (see [The router](router.md)). `createRpcAdaptor`,
of `@sleepymug/tau/rpc`, makes it for a client, over a **transport** the client gives; for a backend
that runs TAFs too, TAF's rpc adaptor adds `taf.v1` to it (see [The rpc adaptor for
TAFs](../taf/rpc.md)).

## The service

`tau.v1.Agents` (`proto/tau/v1/agents.proto`) is a backend's agents (see
[Agents](agents.md)):

| Method | Takes | Gives |
|---|---|---|
| `List` | nothing | `{agents, missing}`, each agent an `Agent`, in the order of their names, and what the list is missing, a sentence each |
| `Describe` | `{name}` | `{agent}` |

An `Agent` is a description: `name`; `description`, if any; `files`, in their order, each with its
`name`, `mode`, `kind`, unspecified when it may be either, and `description`; and `args`, the
schema, as a `google.protobuf.Struct`, if any. `Describe` refuses a name the backend runs no agent
of as `not_found`.

`tau.v1.Runs` (`proto/tau/v1/runs.proto`) is a run's life, as [Protocol](protocol.md#a-runs-life)
has it:

| Method | Takes | Gives |
|---|---|---|
| `Submit` | first `{start: {agent, project?}}`, then the call, as a tar archive (see [Serialization](serialization.md)), in chunks | `{id}`, the run's |
| `Status` | `{id}` | `{state}`: `{running}`, or `{ended: {result, ok, failure?}}` |
| `Result` | `{id}` | first `{result}`, the latest result's number, then the result, as a tar archive, in chunks |
| `Trace` | `{id}` | `{format, events}`, the events as JSON values |
| `Release` | `{id}` | nothing |
| `List` | nothing | `{runs, missing}`, each run `{id, agent, state}`, and what the list is missing, a sentence each |

- **Submit** starts a run of the agent `agent` for the call, and gives its id. `project`, absolute,
  is the caller's folder, such as its working directory, which the backend may use, as for where it
  lists the run, or the backend's to choose without it. The backend refuses an agent it does not
  run as `not_found`, and a call that does not fit it as `invalid_argument`.
- **Status** gives where the run is, at once.
- **Result** gives the run's latest result, at once, each time it is asked, and refuses a run that
  has none yet, as `failed_precondition`.
- **Trace** gives what the run's agent did so far, its format the backend's.
- **Release** drops the run, stopping it if it has not ended.
- **List** gives every run the backend knows, until it is released, and what the list is missing.

A run the backend does not know is `not_found`. The adaptor checks each description as a
description, and as the agent asked for, a status, a result's number, a trace and a listed run as
forms, and a result as [Protocol](protocol.md#trust) asks of every adaptor, with `unpackResult`,
before it puts anything at the caller's paths: what breaks the protocol is a run that failed. A
failed call is an error, its message the backend's; one that is
`unavailable`, or whose connection was not made, or was lost before the backend answered, is
`BackendUnreachable`.

Who the caller is, the backend learns from the transport, not from the request: it is no field of
the services. `routes(backendOf)` serves both services for a backend, `backendOf` giving the
`Backend` that serves each call from the call's context, as from who the headers of a gateway that
carries the call say it is; each request is checked as from a client the backend does not trust,
an agent's name and a run's id given, a project absolute, before the `Backend` gets it.
`descriptors()` gives the schema with its comments, for a backend that registers it where they are
read, such as fleet's gateway, which makes a client of it for each box. `agentMessage` and
`agentJson` turn a description into its message and back, and `stateOf` and `statusJson` a
status, the way back as JSON to check, for a backend that serves the services otherwise, or a
gateway that carries them on.

A backend that serves both services is a **tau backend**. `TAU_API`, of `@sleepymug/tau/rpc`,
names them by their full names, `tau.v1.Agents` and `tau.v1.Runs`, and `isTauBackend(services)`
says whether the protobuf services a service serves, by their full names, include both, as for a
gateway that finds the tau backends among its services.

## Transports

Any Connect transport carries the calls:

- `rpcTransport({ socket, path? })`: Connect's protocol, in protobuf's binary form, over HTTP/2 on
  a Unix socket, the calls below `path`, such as `/services/tau` on a gateway that carries them to
  the backend;
- `createRouterTransport(routes(...))`, of `@connectrpc/connect`: a backend's routes in the
  caller's process, as the backend itself is to a caller beside it;
- any other, such as one over TCP, or one whose interceptors add headers.
