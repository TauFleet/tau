# Calling agents, and TAFs

An **agent** does a task for a **caller**, a person, a program or another agent, with the files and
args the caller gives it. A **backend** runs agents, each by its name; the `tau` command calls them.
A **TAF** (Transportable Agent Format) is an agent packaged as a directory, a prompt and what it
takes, which `tau` runs by its directory, or by its name once a backend keeps it. This says what an
agent takes, and what a run of one promises; TAF_DEV.md says how to make a TAF.

## What an agent takes

`tau agents` lists the backend's agents, and `tau describe <agent>` says what one takes, as JSON:

```json
{
  "name": "plan-trip",
  "description": "Plan a trip for a group, and write its itinerary.",
  "files": {
    "wishes": { "kind": "file", "mode": "in", "description": "What the group likes and avoids." },
    "trip": { "kind": "dir", "mode": "replace", "description": "The trip's bookings." },
    "itinerary": { "kind": "file", "mode": "out", "description": "The plan, day by day." }
  },
  "args": {
    "type": "object",
    "properties": {
      "cities": { "type": "array", "items": { "type": "string" }, "description": "Where to go, in order." },
      "travelers": { "type": "array", "items": { "type": "string" }, "description": "Who goes, and from where." }
    },
    "required": ["cities", "travelers"]
  }
}
```

- **Files** are the caller's files and directories the agent works with, each by name, with its
  `mode`: `in`, the agent reads it; `out`, it leaves one there; `replace`, it starts from it and
  leaves what replaces it. Its `kind` is `file` or `dir`, or, without one, either.
- **Args** are JSON that fits `args`, a JSON Schema (draft 2020-12) of an object.

A TAF declares the same in its directory's `taf.json`, beside its prompt, and is described by its
directory's base name.

## A call

A **call** gives a path of the caller's for each file, and the args:

```json
{
  "files": { "wishes": "wishes.md", "trip": "portugal", "itinerary": "itinerary.md" },
  "args": {
    "cities": ["Lisbon", "Porto"],
    "travelers": ["Ana, from Madrid", "Ben, from Toronto, who booked his flight: ${trip}/ben.pdf"]
  }
}
```

- A relative path is the caller's working directory's. An `out` file's directory must exist.
- An `in` file may be given a list of paths, which the agent sees as one directory holding each
  under its base name. Files do not nest.
- **Extra files**, which the agent does not declare, are given with their mode, and optionally their
  kind, as `"notes": {"mode": "in", "path": "notes.md"}`, for the args to name.
- The agent sees none of the caller's paths: it sees each file at its **place**, which the runtime
  chooses. So an arg names a file only by a **placeholder**: `${trip}` becomes the place of the file
  `trip`, and `${trip}/ben.pdf` a path in it. `${cities}` becomes that arg's value, a string as it
  is, anything else as JSON, and `${a.b}` the value at `b` in an object arg `a`. A run of `$` before
  a `{` loses one, so `$${trip}` is a literal `${trip}`, and any other `${` is refused. A TAF's
  prompt's placeholders expand the same way.

## A run

- **It succeeds** if the agent finishes on its own, neither stopped nor failing, or a TAF's init
  does the run in its place (TAF_DEV.md), and leaves a file or a directory, as declared, at each
  `out` and `replace` file's place. The caller's paths then hold what it left, which replaces what
  was there whole: what the agent removed from a directory is gone there too.
- **The caller gets** whether it succeeded, why if not, and the agent's final text, or init's.
  Success says the agent finished, not that it did well: an agent that must say so does it in its
  outputs or its text. Beside them, the run has a **trace**, what its agent did, as its runtime
  records it, for a person looking into the run: nothing may rely on what it holds.
- **Its effects** are its final text, its `out` and `replace` files, and what it did through what
  its runtime gives it, such as a command that reaches a service, which takes effect when done, and
  stays if the run fails. What the agent writes anywhere else is scratch. The agent learns of the
  caller only what the call gives it, and cannot ask the caller anything.

An agent's description says what it needs, never how: where it runs, which model and tools drive it,
and what else it finds, such as commands or the network, are its backend's, as is what a TAF asks of
particular backends, in `taf.json`'s `backends` (TAF_DEV.md), which others ignore. So are the
places, and whether a file is the caller's own or a copy, so a caller relies on nothing that sets
them apart: whether its later changes reach the agent, what an `out` holds at first, and what a
failed run leaves at its paths. An isolated runtime keeps these promises whatever the agent does;
one that runs the agent with the caller's access, only as far as the agent keeps to its files.

## Running one

The `tau` command runs one, given the agent and its call as pairs: `name=value`, a declared file's
path or a string arg; `name:=json`, any JSON; a declared `in` file named again, a list of paths. It
prints the result as JSON, `{result, ok, text, failure}`, and exits with 0 only when the run
succeeded:

```sh
tau run plan-trip wishes=wishes.md trip=portugal itinerary=itinerary.md \
    cities:='["Lisbon", "Porto"]' travelers:='["Ana, from Madrid", "Ben, who booked his flight: ${trip}/ben.pdf"]'
```

The agent is a name, as `plan-trip`, or a TAF's directory, an argument that is `.` or `..`, or has a
`/`, as `./plan-trip`, whose TAF goes with the call. `tau usage <agent>` shows the pairs an agent
takes. Extra files, or anything else of a call, go as its JSON, `--call-json '<call>'`. Several go
at once as several `tau run`s, `tau run … & tau run … & wait`, or with `tau start`, which starts a
run and prints its id, for `tau finish <id>`, which takes where the outputs go as pairs,
`tau finish <id> itinerary=itinerary.md`; `tau --help` says the rest.

More than that, several runs, runs that depend on one another, or calls made from data, is a
script's, on the SDK, written for the task at hand and run with `tau exec`, where it imports
`@sleepymug/tau` wherever it is, `defaultClient()` for agents by name, and `defaultTafClient()` for
TAFs by their directories, `tafs.run("./plan-trip", call)`:

```sh
cat > trips.mts <<'EOF'
import { defaultClient } from "@sleepymug/tau";

const tau = await defaultClient();
const results = await Promise.all(
  ["Lisbon", "Porto"].map(city =>
    tau.run("plan-trip", {
      files: { wishes: "wishes.md", trip: city.toLowerCase(), itinerary: `${city}.md` },
      args: { cities: [city], travelers: ["Ana", "Ben"] },
    }),
  ),
);
console.log(results);
EOF
tau exec trips.mts
```
