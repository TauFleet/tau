# Results

A run succeeds when the agent **returns normally**, running to its end without being stopped or
failing, and leaves at the place of each `out` and `replace` file what [Paths](paths.md) asks. What
returning normally is, is the backend's to say of its agents: a model that finishes on its own, a
program that exits as it says it succeeded. By the time the caller learns that the run succeeded,
the path of each holds what the agent left there: as the agent left it, at a place that is the
caller's own, or else put there from a copy, which replaces whatever is at the path, a directory
and all it holds included, so what the agent removed is gone there too; for a result asked for
later, the path is its target, as what asks for it gives it (see
[Later results](calls.md#later-results)). What a run that fails leaves at those paths is not
specified (see [Calls](calls.md)): a caller that needs all or nothing gives fresh paths for its
`out` files, and moves them once the run succeeds.

Either way, the caller gets whether the run succeeded, why if it failed, and the agent's final
text; and a run that failed may give back some of its outputs, such as what tells why it failed,
which are put at their paths as a run's that succeeded are (see [Protocol](protocol.md)). Nothing else comes out of a run: a runtime builds no structure from what the agent does. Its
trace, what its agent did, is no result: it is for a person looking into the run, in a form the
backend chooses, which nothing relies on (see [Protocol](protocol.md#traces)).

Anything else the agent writes is the backend's: nothing after the run may rely on it. Whether the
agent did what it was asked is not the runtime's to judge: an agent that needs to say so defines
how, in its description, its `out` files, and its final text.

Run as a command, a runtime exits with 0 only when the run succeeded, and gives the caller what it
gets on stdout.
