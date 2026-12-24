# The router

A **router** is a backend in front of others, its **upstreams**, each a backend that serves
`tau.v1` (see [The rpc adaptor](rpc.md)), by a name: to a client, it is one backend, whose agents
are its upstreams' and whose runs are theirs, each carried to the upstream it is for. It keeps
nothing of its own: each call asks the upstreams again. `router(upstreams)`, of
`@sleepymug/tau/router`, makes it, a `Backend` that `routes` of `@sleepymug/tau/rpc` serves.

```ts
interface Upstream {
  readonly name: string;          // qualifies its agents' names, and prefixes its runs' ids
  readonly transport?: Transport; // to a backend that serves tau.v1; none while it is away
}
function router(upstreams: (signal: AbortSignal) => Promise<readonly Upstream[]>): Backend;
```

- **The upstreams.** `upstreams` gives the upstreams a call reaches, asked again for each call:
  which they are, as for who calls, is for whoever serves the router to say, as it learns who calls
  from what carries the call (see [Protocol](protocol.md#a-runs-life)). An upstream's name is one
  an agent may have (see [Agents](agents.md)), and no two upstreams of a call have one name. One that the caller reaches
  but that is not there now, as while it restarts, is **away**: `upstreams` gives it still, without
  a transport, so that the router tells it from one the caller does not reach. One whose connection
  is not made, or is lost before it answers, is away for that call too. An upstream's transport
  carries what the router asks of it, and whoever makes it adds what the upstream must be told,
  such as headers saying who calls: the router tells it nothing of its own.

## Agents

The agents are one catalog, by name, of every upstream's:

- **An agent is called** by its name, when one upstream alone gives that name, or by its **qualified
  name**, `<upstream>:<name>`, the upstream's name before it, whether or not another gives the name:
  so no upstream, by what it names its agents, keeps another's from being called.
- **List** gives every agent an upstream lists, in the order of their names, each by its name, or,
  for a name that more than one upstream gives, by its qualified name. The list is missing each
  upstream that is away, or whose list fails or breaks the protocol, saying why: one upstream's
  failure fails no other's list.
- **Describe** gives the agent a name calls, described by the name asked for. A qualified name asks
  the upstream it begins with alone: `unavailable` while that is away, and `not_found` if the caller
  reaches none of that name, or it runs no such agent. Another name asks every upstream, whichever
  are away: one that no upstream describes is `not_found`, or, while one is away, which may have it,
  `unavailable`, naming those away; one that more than one does is refused as `failed_precondition`,
  giving the qualified names to call instead, since which is meant is the caller's to say.

An upstream that is a router itself lists some of its agents by their qualified names, which this
router qualifies again, `<upstream>:<its upstream>:<name>`.

## Runs

- **Submit** finds the agent as describe does, refused as it would be, then carries the call, as it
  comes, to the one upstream that has it, naming the agent as that upstream does, and gives the
  run's id there, prefixed with the upstream's name: `<upstream>/<id>`.
- **Status**, **result**, **trace** and **release** go to the upstream whose name a run's id starts
  with, before its first `/`, each with its id there, what follows; an id without such a prefix is
  `not_found`, as a run the router does not know, and so is one whose prefix names no upstream the
  caller reaches. One whose upstream is away is `unavailable`, since it may be there again, as once
  it restarted, and only it knows its runs. A result's archive comes through as the upstream gives
  it, part by part.
- **List** gives the runs of every upstream, each id prefixed as submit prefixes it, its agent named
  as the upstream names it, and is missing
  each upstream that is away, or whose list fails or breaks the protocol, as for agents.

But for a list, an upstream's failure, a refusal or another, is the call's, as the upstream gave it;
a call whose connection to its upstream is lost before it answers is `unavailable`, naming the
upstream. A run's id is the router's for as long as its upstream is the caller's by that name, so a
caller that keeps it reaches the run again; a client that knows the router is in front of the
upstreams may make a run's id from an upstream's own the same way.

## Trust

The router checks what each upstream sends as from a backend it does not trust, as an adaptor does
(see [Protocol](protocol.md#trust)): each description, as a description, and, for describe, as the
agent asked for; a run's id, not empty; a status; a result's number, first and once; a trace; and
each listed run, its id, its agent and its status. What breaks the protocol fails the call as
`internal`, naming the upstream, or, of a list, is what the list is missing. A result's archive it
carries as it is: the client's adaptor checks it, as it checks any backend's.
