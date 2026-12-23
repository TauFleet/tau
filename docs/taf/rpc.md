# The rpc adaptor for TAFs

The rpc adaptor for TAFs carries the client's verbs to a backend that serves [tau's
services](../spec/rpc.md), `tau.v1.Agents` and `tau.v1.Runs`, over Connect, and, for TAFs,
`taf.v1.Tafs` and `taf.v1.Registry`, such as a runner of TAFs. `createTafRpcAdaptor`, of
`@sleepymug/tau/taf/rpc`, makes it for a client, over a **transport** the caller gives, tau's rpc
adaptor beside `taf.v1`'s services; the `tau` command has it as `rpc`, and the fleet adaptor carries
the same verbs over fleet's transports (see [The fleet
adaptor](../spec/client.md#the-fleet-adaptor)).

## The services

A backend's agents and a run's life are tau's. `taf.v1.Tafs` (`proto/taf/v1/tafs.proto`) is a run
of a TAF a call brings (see [TAFs in the protocol](protocol.md)):

| Method | Takes | Gives |
|---|---|---|
| `Submit` | first `{start: {agent, project?}}`, then the TAF, `{taf}`, as a tar archive (see [A TAF's archive](serialization.md)), in chunks, then the call, `{call}`, as tau's `Runs.Submit` carries it, in chunks | `{id}`, the run's, as `tau.v1.Runs` knows it |

`agent` is the name the TAF is described by, which the run is listed by; `project`, absolute, is the
caller's folder, as in tau's `Submit`. The backend refuses a TAF that breaks the spec, and a call
that does not fit it, as `invalid_argument`.

`taf.v1.Registry` (`proto/taf/v1/registry.proto`) is the TAFs a backend keeps as its agents:

| Method | Takes | Gives |
|---|---|---|
| `Register` | first `{name}`, then the TAF, `{taf}`, as a tar archive, in chunks | nothing |
| `Unregister` | `{name}` | nothing |

- **Register** keeps the TAF as the agent `name`, replacing a TAF kept by that name. The backend
  refuses a name another agent of its has as `already_exists`, and a TAF that breaks the spec as
  `invalid_argument`.
- **Unregister** drops the TAF kept as the agent `name`; runs of it already started go on. A name
  the backend keeps no TAF of is `not_found`.
- A caller the backend does not let register or unregister is refused as `permission_denied`.

A backend without a registry, or that runs no TAFs, answers what it does not do as `unimplemented`.
A failed call is an error, its message the backend's.

Who the caller is, the backend learns from the transport, not from the request: it is no field of
the services. `routes(backendOf)`, of `@sleepymug/tau/taf/rpc`, serves all four services for a
backend, `backendOf` giving the `TafBackend`, tau's `Backend` and `submitTaf`, `register` and
`unregister`, that serves each call from the call's context; each request is checked as from a
client the backend does not trust, a submit's start first, then its TAF, then its call, a
register's name first, and each agent's name an agent's, before the backend gets it.
`routesDescriptors()` gives the schema of all `routes` serves, `taf.v1`'s and `tau.v1`'s, each
file once, with its comments, as tau's `descriptors()` gives `tau.v1`'s, for a backend that
registers it where they are read.

Any Connect transport carries the calls, as [tau's](../spec/rpc.md#transports) do, such as
`rpcTransport({ socket, path? })` below `/services/taf` on a gateway.
