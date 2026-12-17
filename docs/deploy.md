# Deploying tau

tau's command, `tau`, and its SDK, `@sleepymug/tau`, call agents through an
adaptor (docs/spec/client.md): `dummy`, a dry run in the same process;
`fleet`, the agents of fleet's gateway (https://github.com/TauFleet/fleet);
or `rpc`, a backend that serves tau's and TAF's APIs, `tau.v1` and `taf.v1`, on
a Unix socket. The command runs nothing itself: wherever the backend runs the
agents, the command is a client of it.

## Installing it

With Node 22.18 or later:

```
npm install --global @sleepymug/tau
```

pnpm's `pnpm add --global` installs it the same. The fleet adaptor's client
of the gateway, `@sleepymug/fleet-service-client`, is an optional
dependency of tau's, which each installs beside it; a program that imports
the SDK installs tau as its own dependency, the same.

## Choosing the adaptor

A command goes through `--adaptor`, else `$TAU_ADAPTOR`, else the config
file's `adaptor`, else `dummy`. The config file is YAML, `$TAU_CONFIG`, or
`tau/config.yaml` in `$XDG_CONFIG_HOME`, or in `~/.config`, which `tau
config` writes:

```
tau config adaptor fleet
```

```yaml
adaptor: fleet
adaptors:
  rpc: {socket: /run/backend.sock, path: /taf}
```

`$TAU_ADAPTOR` suits a container, or a service that runs `tau` for its own
users, whose environment says it once for every command.

## Reaching fleet's gateway

The fleet adaptor reaches the gateway as every client of the gateway's
does, with nothing of tau's own: `$FLEET_ADDRESS` and `$FLEET_TOKEN`, else
the client config file, `$FLEET_CONFIG`, or `~/.config/fleet/config.yaml`,
a user's token in it
(https://github.com/TauFleet/fleet/blob/dev/docs/deploy.md#clients-elsewhere).
On the gateway's machine, `fleet-gateway init` wrote it; elsewhere, the
gateway's admin makes a user and a token, and the gateway serves a TCP port.
Then:

```
tau agents                 # the agents the gateway's service tau reaches
tau usage <agent>
```

## The dummy adaptor's state

The dummy adaptor keeps the TAFs registered with it and its runs in `dummy/`
of the state directory, `$TAU_STATE_DIR`, or `tau` in `$XDG_STATE_HOME`, or
in `~/.local/state`; the fleet and rpc adaptors keep nothing on the
client's side, a run being the backend's, by its id.
