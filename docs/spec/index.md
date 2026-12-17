# tau: agents as a service, and the TAF

tau calls agents with files and JSON, as [arun's
API](https://github.com/TauFleet/arun/blob/dev/docs/spec/index.md) has it: a **backend** runs
agents, each by its **name**, whose **description** says what a call of it takes, **files**, the
caller's files and directories, each saying whether the agent reads it, writes it, or both, and
**args**, JSON that a JSON Schema describes. tau is a **client** on it, where the caller is: the
`tau` command, and its SDK, which list and describe a backend's agents, check a call of one, and
hand the run to an **adaptor**, which carries it to the backend, and puts what comes back at the
caller's paths (see [Client](client.md)).

A **TAF**, Transportable Agent Format, is an agent packaged as a directory, which carries what its
agent needs: its prompt and its skills. It declares what it takes, its files and its args, as a
description does, so that it is an agent too: tau runs one by its directory, which goes with the
call, to a backend that runs TAFs, or by its name, once a backend keeps it as its agent (see
[Protocol](protocol.md)). It holds no credentials, and names nothing of where it runs, but what it
asks of particular backends, which is theirs (see [Metadata](metadata.md)). The **agent** of a run
of a TAF is the model its **runner**, the backend that runs it, runs on the TAF's prompt.

What else the agent reaches, such as commands of the runtime's or the network, is the runtime's: a
TAF that relies on any says so in its prompt, and runs only where it is there.

This spec defines a **compiled format**: a TAF as runtimes read and run it, as a built package is
what gets installed, not the sources it is built from. A TAF holds everything it uses, so a skill
that two TAFs share is a copy in each. A source format, in which TAFs could share such parts and
from which they would be built into this one, is a work in progress.

[TAF.md](../../TAF.md) introduces calling agents in brief, by name or as TAFs, and what a run
promises, [TAF_DEV.md](../../TAF_DEV.md) how to make a TAF, and [VOCAB.md](../VOCAB.md) names their
parts. A call, its placeholders, its paths and its result are arun's
([Calls](https://github.com/TauFleet/arun/blob/dev/docs/spec/calls.md),
[Placeholders](https://github.com/TauFleet/arun/blob/dev/docs/spec/placeholders.md),
[Paths](https://github.com/TauFleet/arun/blob/dev/docs/spec/paths.md),
[Results](https://github.com/TauFleet/arun/blob/dev/docs/spec/results.md)), whatever runs the agent.
This spec is the reference for the rest:

- The TAF:
  - [Directory](directory.md): its layout, and the symlinks it may hold.
  - [Metadata](metadata.md): `taf.json`, its files and args, its init, and what it asks of backends.
  - [Prompt](prompt.md): `PROMPT.md`.
  - [Placeholders](placeholders.md): `${...}` in the prompt and init, and `${self}`.
- A run of a TAF:
  - [Running](running.md): the agent's view, the programs it runs, what else it reaches, and runs
    that nest.
  - [The run context](context.md): where init and the agent's programs read the run's files and
    args.
  - [Init](init.md): a command run before the agent, which may do the run without it.
- The runtime:
  - [Client](client.md): the SDK, its adaptors, the `tau` command, and the modules of
    `@sleepymug/tau`.
  - [Protocol](protocol.md): what tau adds to arun's protocol: a run of a TAF the call brings, and a
    registry of TAFs.
  - [Runner](runner.md): what a runner does with a call of a TAF, on arun's backend helpers.
  - [The rpc adaptor](rpc.md): a backend that serves `arun.v1` and `taf.v1` over Connect, the fleet
    adaptor, to fleet's services `arun` and `taf`, and the transports that carry their calls.
  - [Serialization](serialization.md): a TAF as a tar archive, as it goes with a call or to a
    registry.
