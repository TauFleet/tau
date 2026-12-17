# TAF: the Transportable Agent Format

A **TAF**, Transportable Agent Format, is an agent packaged as a directory, which carries what its
agent needs: its prompt and its skills. It declares what it takes, its files and its args, as an
agent's description does in [tau's spec](../spec/index.md), so that it is an agent too: tau runs one
by its directory, which goes with the call, to a backend that runs TAFs, or by its name, once a
backend keeps it as its agent (see [TAFs in the protocol](protocol.md)). It holds no credentials,
and names nothing of where it runs, but what it asks of particular backends, which is theirs (see
[Metadata](metadata.md)). The **agent** of a run of a TAF is the model its **runner**, the backend
that runs it, runs on the TAF's prompt.

What else the agent reaches, such as commands of the runtime's or the network, is the runtime's: a
TAF that relies on any says so in its prompt, and runs only where it is there.

This spec defines a **compiled format**: a TAF as runtimes read and run it, as a built package is
what gets installed, not the sources it is built from. A TAF holds everything it uses, so a skill
that two TAFs share is a copy in each. A source format, in which TAFs could share such parts and
from which they would be built into this one, is a work in progress.

[TAF.md](../../TAF.md) introduces calling agents in brief, by name or as TAFs, and what a run
promises, [TAF_DEV.md](../../TAF_DEV.md) how to make a TAF, and [VOCAB.md](../VOCAB.md) names their
parts. A call, its placeholders, its paths and its result are tau's ([Calls](../spec/calls.md),
[Placeholders](../spec/placeholders.md), [Paths](../spec/paths.md),
[Results](../spec/results.md)), as is the client that calls a TAF ([Client](../spec/client.md)),
whatever runs the agent. This spec is the reference for the rest:

- The TAF:
  - [Directory](directory.md): its layout, and the symlinks it may hold.
  - [Metadata](metadata.md): `taf.json`, its files and args, its init, and what it asks of backends.
  - [Prompt](prompt.md): `PROMPT.md`.
  - [Placeholders in a TAF](placeholders.md): `${...}` in the prompt and init, and `${self}`.
- A run of a TAF:
  - [Running](running.md): the agent's view, the programs it runs, what else it reaches, and runs
    that nest.
  - [The run context](context.md): where init and the agent's programs read the run's files and
    args.
  - [Init](init.md): a command run before the agent, which may do the run without it.
- The runtime:
  - [TAFs in the protocol](protocol.md): what TAFs add to tau's protocol: a run of a TAF the call
    brings, and a registry of TAFs.
  - [Runner](runner.md): what a runner does with a call of a TAF, on tau's backend helpers.
  - [The rpc adaptor for TAFs](rpc.md): `taf.v1`, which a backend that runs TAFs serves beside
    `tau.v1` over Connect, and the rpc adaptor for TAFs.
  - [A TAF's archive](serialization.md): a TAF as a tar archive, as it goes with a call or to a
    registry.
