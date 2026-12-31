# Calls

A run takes a **call** of an agent: a path, or a reference, for each of the files its description
declares, and for any other the caller gives the agent, and the args (see [Agents](agents.md)). It
gives back the agent's final text and, if it succeeds, what the agent left at its `out` and
`replace` files (see [Results](results.md)).

## Syntax

A call is JSON:

```
call  := {"files": {name: file, …}, "args": {name: json, …}}
file  := paths | {"mode": mode?, "path": paths?, "kind": kind?} | {"mode": mode?, "ref": ref, "kind": kind?}
paths := path | [path, …]
ref   := "<scheme>:<rest>"
```

- `files` gives a path for each file the agent declares, and may give others, **extra files**. A
  **path** is the caller's, not empty: relative to the caller's working directory, or absolute,
  and with a base name, which its place keeps, as the root has none.
  An `in` file whose kind is not `file` may be given a list of paths instead, whose base names
  differ: the agent sees one directory, holding what is at each path under its base name.
- A **reference**, `ref`, in place of a path, names what the backend finds itself, such as a volume
  it keeps (see [References](#references)). A string alone is a path, and one that begins as a reference
  does is refused, since its caller may have meant one: a path that begins so is given after `./`.
- A call that starts a run whose result is asked for later (see [Later results](#later-results))
  may leave out the path of an `out` file: a declared one it leaves out altogether, an extra one
  it gives without its `path`.
- An extra file is given as an object, with its `mode`, `in`, `out` or `replace`, its `path` or
  paths, or its `ref`, and, optionally, its `kind`, `file` or `dir`; without one, it may be either.
  A declared file may be given so too, its `mode`, if given, the one the agent declares, and its
  `kind`, if given, the declared one, or either when the agent declares none.
- An extra file is named as any file is, in the call's scope, where no arg, declared or given,
  has its name (see [Placeholders](placeholders.md)).
- `args` are any JSON object that fits the schema (see [Agents](agents.md)). They hold no file:
  a string in them names one only with a placeholder (see [Placeholders](placeholders.md)).

Either key may be left out when it would be empty. This runs the agent of [Agents](agents.md):

```json
{
  "files": { "site": "site", "rules": "style.md", "report": "out/report.md" },
  "args": { "edits": [{ "old": "colour", "new": "color" }, { "old": "grey", "new": "gray" }] }
}
```

How a caller writes a call, on a command line for instance, is the runtime's to choose: any form
that converts to this one.

## Files

A file's mode, which the agent declares, or the call, for an extra file, says what the agent does
with it:
- `in`: the agent reads what is at the path when the run starts.
- `out`: the agent leaves at the file's place what goes at the path. What the place holds at
  first, nothing or what is at the path, is not specified, so the agent makes what it leaves.
- `replace`: the agent starts from what is at the path when the run starts, and what it leaves at
  the file's place replaces it whole.

A runtime gives the agent either the caller's own file or directory, or a copy, which it puts at
the path once the run succeeds (see [Results](results.md)). Both are allowed, so an agent relies
on nothing that sets them apart:
- whether what the caller does at a path after the run starts reaches the agent;
- whether what the agent does at an `out` or `replace` file's place reaches the path as it does it,
  or once the run succeeds, and so what a run that fails leaves there;
- what writing at an `in` file's place does to the path: the agent does not write one.

The files the agent declares are what it needs, by name. A caller may give more: the agent reaches
an extra file through the args, which name it with a placeholder, and the runtime places and puts
it as any other.

The paths of the `out` and `replace` files are every path of the caller's the run may change: a run
writes nowhere its caller has not given it as such a file, and a runtime can list them all, from
the call and the description, before the run starts, or, for a result asked for later, from what
asks for it, before it puts anything. Anything else a run changes, it changes through what its
backend gives the agent, such as a service it reaches, which takes effect when done, and stays if
the run fails.

## References

A file may be given as a reference, `<scheme>:<rest>`, in place of a path: the scheme letters,
digits, `+`, `.` and `-`, starting with a letter, and the rest not empty.

```json
{ "files": { "repo": { "ref": "vol:data" }, "rules": "style.md" } }
```

What it names, and which schemes there are, is the backend's to say. The client passes it on as it
is: it neither looks for what it names nor copies it, either way. The backend gives the agent what
it names, at the file's place, or refuses the call, as for a scheme it does not know.

- To the agent it is a file as any other: it sees it at its place, and does with it what its mode
  says.
- What the agent does at the place of an `out` or a `replace` file given so, it does to what the
  reference names, as it does it: nothing is replaced whole as the run succeeds, and what is done
  stays if the run fails. The result gives nothing back for it, so it has no target. Whether an
  `out` file may be given what holds something already is the backend's to say.
- What a path may hold (see [Paths](paths.md)) is not asked of what a reference names.

## Places

The agent sees each file of the call at a **place** of its own, which keeps the base name of the
caller's path, or, for an `in` file given a list of paths, an `out` file given no path (see
[Later results](#later-results)), or a file given as a [reference](#references), the file's name:
the caller's own file or directory, at its path or wherever the runtime gives it, or a copy. Where
each place is, is the backend's to choose, and the agent learns it from the backend: the args name places, once expanded (see
[Placeholders](placeholders.md)), and how else the agent finds them is the backend's.

## Later results

A run may be started, and its result asked for later, by whoever has its id, in the process that
started it or another, as a client may (see [Protocol](protocol.md#a-runs-life)). What starts it needs what the agent reads: the call, but for the paths of its
`out` files, which it may leave out. What asks for its result needs only where the outputs go, its
**targets**: a path for each `out` or `replace` file whose output it wants, by the file's name,
which need not be what the call gave. It puts the outputs it is given targets for, and no other,
and refuses, before it puts anything, a target the result gives nothing back for, when the run
succeeded. An `out` file given no path when the run starts has a place of the runtime's own, named
after the file, and its output is a copy, put at its target when it is asked for.

## Args

The args are the caller's data. A runtime checks them against the schema, as JSON Schema does,
before the run starts, and their placeholders, and refuses a call whose args do not fit, or name
what they cannot, or themselves (see [Placeholders](placeholders.md)). Once the files are placed,
it expands the args' placeholders, and that is how the agent is given them.

## Passing a call on

An agent that calls another is that run's caller, and its paths are in its own view: it gives a
file of its own by its place. An arg that named one of its files reaches it expanded, as a place in
its view; to point the new run's agent there, it names the new run's file with a placeholder, in
that run's args, as in `"${src}/index.html"`, and gives `src` the place.

A caller may hand an agent a whole call to make, as an arg, such as to an agent that makes several
runs of another and keeps the best. The call's paths are the agent's to give, so the caller writes
each as a placeholder naming a file it gives the agent, which expanding makes that file's place in
the agent's view. A placeholder meant for the new run takes one `$` more, which expanding drops,
so that the agent passes it on as the new run expands it (see [Placeholders](placeholders.md)). The
caller gives the agent what the new run takes as extra files, here the call's files, to an agent
whose schema declares `agent`, `runs` and `call`:

```json
{
  "files": {
    "wishes": { "mode": "in", "path": "wishes.md" },
    "trip": { "mode": "replace", "path": "portugal" }
  },
  "args": {
    "agent": "plan-trip",
    "runs": 3,
    "call": {
      "files": { "wishes": "${wishes}", "trip": "${trip}" },
      "args": { "notes": "Ben booked his flight: $${trip}/ben.pdf" }
    }
  }
}
```

The agent sees the call as `{"files": {"wishes": "/in/wishes.md", "trip": "/work/portugal"},
"args": {"notes": "Ben booked his flight: ${trip}/ben.pdf"}}`, with its own places: it gives each
run a copy of `trip` of its own, and leaves the best at `/work/portugal`.

## Open

- Whether an agent may name a file as its working directory, such as the `replace` project of a
  coding agent.
