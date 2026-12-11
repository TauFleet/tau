# Running

The agent works in a **view**: the file system as it sees it, with a **working directory**, where
its commands start. Each file of the call (see
[Calls](https://github.com/TauFleet/arun/blob/dev/docs/spec/calls.md)) is in the view at a **place**
of its own, which keeps the base name of the caller's path, or, for an `in` file given a list of
paths, or an `out` file given no path (see [Later results](client.md#later-results)), the file's
name: the caller's own file or directory, at its path or wherever the runtime gives it, or a copy.
The TAU's own directory is in the view too, whole, where `${self}` names it (see
[Placeholders](placeholders.md)), for the agent to read but not change. Where the working directory,
each place, and the TAU's directory are, is up to the runtime. Init and the agent's programs find
each place, and the args, in the run's context (see [The run context](context.md)).

Init and the agent run **programs** with `node`, Node.js 22.18 or later: JavaScript, or TypeScript
that Node.js runs as is, stripping its types. They have `bash` too, on the `PATH`, for scripts.

What the agent writes anywhere but at its files' places is scratch (see
[Results](https://github.com/TauFleet/arun/blob/dev/docs/spec/results.md)). A TAU needs nothing of
its caller's but its call, so a runtime can run it wherever it can give it its files, inside another
run included. What else the agent reaches is up to the runtime too:
- **Unisolated**, the agent runs as the caller does, with the caller's access. Nothing keeps it to
  its files, or to their modes, so the runtime keeps this spec's promises only as far as the agent
  keeps to them.
- **Isolated**, in a sandbox or a container, the agent reaches nothing of the caller's but its files
  and what the runtime gives it, such as its commands, and the runtime may hold it to each file's
  mode, giving an `in` read-only.

A runtime says what it gives the agent, such as the commands it puts on the `PATH`, to the model.
What the agent does through it, such as a command that reaches a service, takes effect when done,
and stays if the run fails.

## Runs that nest

A runtime may let the agent run agents: it gives it the `tau` command (see
[Client](client.md#the-tau-command)), whose runs are the agent's, as with
`tau run plan-trip name=value`, an agent of the backend's by its name, or
`tau run ${self}/plan-trip name=value`, a TAU by its directory, such as one the TAU holds; and the
SDK, for a program of the agent's that makes several, or makes its calls from data. The agent is the
new run's caller: the paths it gives are in its own view, such as its files' places, and the run may
change only those it gives for `out` and `replace` files. Runs share nothing but the caller's files
and what the runtime gives each, so an agent can make several at once. A runtime that gives the
command says so to the model, and which backend its runs go to; a TAU that runs agents needs one
that does, and says so in its prompt.
