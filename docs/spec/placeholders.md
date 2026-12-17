# Placeholders

A **placeholder** is `${`, a name, or names separated by `.`, and `}`, on one line. Placeholders
are in every string of a call's args, at any depth, but not the names of an object's properties,
and a runtime **expands** each, replacing it, once for the run, after placing the files (see
[Calls](calls.md#places)). A backend may expand other text of its own by the same rules, such as
a prompt that names the call's files and args, giving it names of its own beside them.

## Scope

A call's **scope** is what its placeholders name, each by its first name: the files, extra files
included (see [Calls](calls.md)), and the args, those the schema declares in its top-level
`properties` (see [Agents](agents.md)) and those the call gives. A name names one thing: no file
has an arg's name. A file's name, and an arg's that the schema declares, matches
`^[A-Za-z_][A-Za-z0-9_]*$`.

## What a placeholder names

- `${name}`, naming a file, extra files included, becomes its place, the absolute path where the
  agent sees it;
- `${name}`, naming an arg, becomes its value, and `${name.field}` a value in it, through as many
  objects as it lies in, as `${dates.start}` does: a string as it is, and anything else as JSON,
  such as `["Lisbon","Porto"]`. What the args lack, such as an arg the call leaves out, or a field
  of what is not an object, becomes nothing.

A place is as it is. An arg's value is expanded first, each string in it, so a string arg may name
a file, as `"as in ${site}/about.html"` does, or another arg, or what lies in one, as
`"${page.name}.html"` does, and reaches the agent expanded. A value cannot name itself, through as
many others as it does: `{"a": "${b}", "b": "${a}"}` is refused, and so is `{"o": {"x": "${o}"}}`,
while `{"o": {"x": "${o.y}", "y": "hi"}}` is not.

## Escaping

A run of `$` before a `{` loses one when it is more than one, whatever follows: `$${trip}` becomes
a literal `${trip}`, and `$$${trip}` becomes `$${trip}`. Any other `$`, as in `$1`, `$@` or
`$name`, is text. To write any text as it is, add one `$` to each run of `$` before a `{`.

What expanding gives is text, and is not expanded again. So a placeholder meant for a run the
agent makes, which it passes on in that run's args, takes one `$` more for each run it passes
through, so that each expands it once, and the one it is meant for expands it to a place (see
[Calls](calls.md#passing-a-call-on)). Text that holds `${` as it is, such as a template or code,
is written with one `$` more.

## What each may name

Any other `${` is refused: one that is not closed on its line, whose first name is not in scope,
or that names what lies in a file. The args are checked with the call, before the run starts.

Nothing else is expanded: what a file holds is as it is.

With the files `notes`, placed at `/in/notes.md`, and `site`, at `/work/site`, the args

```json
{ "style": "as in ${site}/about.html", "task": "Add what ${notes} says, in a style ${style}." }
```

become

```json
{ "style": "as in /work/site/about.html", "task": "Add what /in/notes.md says, in a style as in /work/site/about.html." }
```
