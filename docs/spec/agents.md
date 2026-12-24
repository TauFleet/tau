# Agents

A backend runs **agents**, each by its **name**, and gives each one's **description**: what it does,
and what a call of it takes, its files and its args. A caller reads a description to call the agent
(see [Calls](calls.md)), a person or a model to tell what the agent is for.

```json
{
  "name": "edit-site",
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
  }
}
```

A description is JSON, with these keys, and no other:
- **`name`**, what a call names the agent by: letters, digits, `.`, `_` and `-`, starting with a
  letter or a digit, as `^[A-Za-z0-9][A-Za-z0-9._-]*$` matches. A backend runs one agent of a name.
  One in front of others, a router, may describe an agent by its **qualified name**, its name after
  the name of the backend it is of and a `:`, as `<backend>:<name>` (see [The router](router.md)).
- **`description`**, optional, says what the agent does, for whoever calls it. A runtime can show it
  as usage, or offer the agent to another agent as a tool.
- **`files`**, optional, declares the files the agent takes, from each one's name to what it is
  (see [Files](#files)), in an order a runtime keeps. A call gives a path for every one, and may
  give others, with their modes (see [Calls](calls.md)). Without it, the agent takes no files but
  those a call gives it.
- **`args`**, optional, is the **schema** of the args (see [Args](#args)).

Files and the args the schema declares are named as a call's scope has them (see
[Placeholders](placeholders.md)): a placeholder names each, and one name names one thing.

## Files

A file is an object with these keys, and no other:
- `mode`: what the agent does with it, `in`, `out` or `replace` (see [Calls](calls.md)).
- `kind`: optional, `file` or `dir`, what it is; without it, it may be either.
- `description`: what it is, a string that is not blank.

A file's name matches `^[A-Za-z_][A-Za-z0-9_]*$`.

## Args

`args` is a JSON Schema, draft 2020-12, of an object: its `type` is `"object"`, and a call's args
fit it (see [Calls](calls.md)). It is the agent's whole schema: whatever `$ref` resolves, it finds
in `args` itself, such as in its `$defs`, never by fetching. A schema that JSON Schema's
meta-schema refuses, or that holds a keyword the draft does not define, is refused with the
description. A `format` says what a string is, and is not checked. The top-level `properties`
declare the args that may be named (see [Placeholders](placeholders.md)), each named as a file is,
and none as a file of the agent is; their `description`s say what each is.

Without `args`, the agent takes no args: a call's args are empty.

## Listing and describing

A backend **lists** its agents, each described, in the order of their names, and **describes** one,
given its name, or refuses a name it runs no agent of. What it lists may change as it goes on, as
agents come and go; a run is of the agent its call named, as described when it was submitted.

The client checks each description it is given as one from a backend it does not trust, before it
checks a call against it, or gives it on (see [Protocol](protocol.md#trust)).
