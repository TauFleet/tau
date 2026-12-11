# Metadata

`tau.json` declares what a TAU takes from its caller, its files and its args, its init, what of its
directory does not go with a call, and what it asks of particular backends. Without it, a TAU takes
no files and no args.

```json
{
  "description": "Replace text in every file of a directory, and report what changed.",
  "files": {
    "site": { "kind": "dir", "mode": "replace", "description": "The files to edit." },
    "rules": { "kind": "file", "mode": "in", "description": "How to edit." },
    "report": { "kind": "file", "mode": "out", "description": "What changed." }
  },
  "args": {
    "type": "object",
    "properties": {
      "edits": {
        "type": "array",
        "description": "The replacements, made in order.",
        "items": {
          "type": "object",
          "properties": {
            "old": { "type": "string", "description": "The text to replace." },
            "new": { "type": "string", "description": "What replaces it." }
          },
          "required": ["old", "new"]
        }
      }
    },
    "required": ["edits"]
  },
  "init": "node ${self}/init.mts",
  "exclude": ["tests", "**/*.draft.md"]
}
```

Each key is optional, and any other is refused:
- **`description`** says what the TAU does, for whoever runs it. A runtime can show it as usage, or
  offer the TAU to another agent as a tool.
- **`files`** declares the files the TAU needs, which its prompt and init name, from each one's name
  to what it is (see [Files and args](#files-and-args)). A call gives a path for every one, and may
  give others, with their modes (see
  [Calls](https://github.com/TauFleet/arun/blob/dev/docs/spec/calls.md)).
- **`args`** is the **schema** of the args (see [Files and args](#files-and-args)).
- **`init`** is a command, a string that is not blank, that a runtime runs before the agent, and
  which may do the run without it (see [Init](init.md)).
- **`exclude`** lists what of the TAU's directory does not go with a call, beside `.tau/` (see
  [Directory](directory.md)): patterns, each a path relative to the directory, `/`-separated, or a
  glob of such paths, as Node.js's `path.matchesGlob` matches them. A pattern that matches a
  directory leaves out all it holds. None may match what a runtime reads.
- **`backends`** is what the TAU asks of particular backends (see [Protocol](protocol.md)), from a
  backend's name, a string that is not blank, to an object. What that object may hold, and what the
  backend does with it, is not this spec's but the backend's, which says so in its own
  documentation, and adds it to the primers, TAU.md and TAU_DEV.md, where it gives them. A backend
  reads its own, and ignores the others': a TAU runs on a backend it asks nothing of, and says in
  its prompt what it relies on, as for anything else of the runtime's (see [Running](running.md)).


## Files and args

`description`, `files` and `args` are an agent's description's, as [arun's
Agents](https://github.com/TauFleet/arun/blob/dev/docs/spec/agents.md) has them, each file with its
`mode`, its `kind`, if any, and its `description`, and `args` a JSON Schema, draft 2020-12, of an
object, whole in itself; the TAU's description is made of them (see
[Protocol](protocol.md#a-taus-description)). Without `args`, a TAU takes no args: a call's args are
empty. No file, and no arg the schema declares, is named `self`, which names the TAU's own directory
(see [Placeholders](placeholders.md)).
