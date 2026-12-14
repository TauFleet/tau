# The rpc adaptor

The **rpc** adaptor carries the client's verbs to a backend that serves [arun's
services](https://github.com/TauFleet/arun/blob/dev/docs/spec/rpc.md), `arun.v1.Agents` and
`arun.v1.Runs`, over Connect, and, for TAUs, `tau.v1.Taus` and `tau.v1.Registry`, such as fleet's
gateway, which lists the agents of the backends behind it, keeps TAUs, and carries each run to the
one that runs its agent. It is built in: the `tau` command has it as `rpc`, and `createRpcAdaptor`,
of `@sleepymug/tau/rpc`, makes it for a client, over a **transport** the caller gives, arun's rpc
adaptor beside tau's services; the **fleet** adaptor is it over fleet's (see [The fleet
adaptor](#the-fleet-adaptor)).

## The services

A backend's agents and a run's life are arun's. `tau.v1.Taus` (`proto/tau/v1/taus.proto`) is a run
of a TAU a call brings (see [Protocol](protocol.md)):

| Method | Takes | Gives |
|---|---|---|
| `Submit` | first `{start: {agent, project?}}`, then the TAU, `{tau}`, as a tar archive (see [Serialization](serialization.md)), in chunks, then the call, `{call}`, as arun's `Runs.Submit` carries it, in chunks | `{id}`, the run's, as `arun.v1.Runs` knows it |

`agent` is the name the TAU is described by, which the run is listed by; `project`, absolute, is the
caller's folder, as in arun's `Submit`. The backend refuses a TAU that breaks the spec, and a call
that does not fit it, as `invalid_argument`.

`tau.v1.Registry` (`proto/tau/v1/registry.proto`) is the TAUs a backend keeps as its agents:

| Method | Takes | Gives |
|---|---|---|
| `Register` | first `{name}`, then the TAU, `{tau}`, as a tar archive, in chunks | nothing |
| `Unregister` | `{name}` | nothing |

- **Register** keeps the TAU as the agent `name`, replacing a TAU kept by that name. The backend
  refuses a name another agent of its has as `already_exists`, and a TAU that breaks the spec as
  `invalid_argument`.
- **Unregister** drops the TAU kept as the agent `name`; runs of it already started go on. A name
  the backend keeps no TAU of is `not_found`.

A backend without a registry, or that runs no TAUs, answers what it does not do as `unimplemented`.
A failed call is an error, its message the backend's.

Who the caller is, the backend learns from the transport, not from the request: it is no field of
the services. `routes(backendOf)` serves all four services for a backend, `backendOf` giving the
`TauBackend`, arun's `Backend` and `submitTau`, `register` and `unregister`, that serves each call
from the call's context; each request is checked as from a client the backend does not trust, a
submit's start first, then its TAU, then its call, a register's name first, and each agent's name an
agent's, before the backend gets it. `descriptors()` gives tau's schema with its comments, as arun's
gives arun's, and `routesDescriptors()` both, each file once, the schema of all `routes` serves, for a
backend that registers them where they are read.

## Transports

Any Connect transport carries the calls, as in arun: `rpcTransport({ socket, path? })`, which
`@sleepymug/tau/rpc` gives from arun's, over HTTP/2 on a Unix socket, the calls below `path`, such
as `/services/tau` on a gateway; `createRouterTransport(routes(...))`, a backend's routes in the
caller's process; or any other.

For the `tau` command, the backend is at `$TAU_RPC_SOCKET`, its calls below `$TAU_RPC_PATH`
(`defaultRpcPlace`), or where its config file says (see [The config
file](client.md#the-config-file)).

## The fleet adaptor

The **fleet** adaptor is the rpc adaptor, its transport fleet's to its gateway's service `tau`
(`FLEET_SERVICE`), which serves arun's services and tau's for the agents and TAUs registered with
it: `createFleetAdaptor({ project })`, of `@sleepymug/tau/rpc`, which the `tau` command has as
`fleet`. tau names no socket nor path of fleet's: fleet's `@sleepymug/fleet-service-client` gives
the transport, `serviceTransport("tau")`, which finds the service itself, in a box of fleet's
through the box's services socket, elsewhere at fleet's gateway's address, and which the backend
learns the caller from. It is an optional dependency of tau's, loaded as the adaptor is first used:
without it, tau runs on its other adaptors, and the fleet adaptor's verbs fail, saying so.
