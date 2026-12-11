# Placeholders

A **placeholder** is `${`, a name, or names separated by `.`, and `}`, on one line, as [arun's
placeholders](https://github.com/TauFleet/arun/blob/dev/docs/spec/placeholders.md) have it in a
call's args. A TAU has them in two places more, its prompt, `PROMPT.md`, and its init, which a
runner **expands** once for the run, after placing the files (see [Running](running.md)), by the
same rules, escaping included, and with one name more: `self`.

## What a placeholder names

- `${self}` becomes where the agent sees the TAU's own directory, so that the TAU can name what it
  holds, such as a file to read or another TAU to run;
- `${name}`, naming a file the TAU declares, becomes its place, the absolute path where the agent
  sees it;
- in the prompt, `${name}`, naming an arg the schema declares in its top-level `properties`, becomes
  its value, expanded, and `${name.field}` a value in it, as in the args.

No file or arg of a TAU is named `self` (see [Metadata](metadata.md)), nor any extra file a call of
it gives, which a runner refuses. The args name a call's files and args alone, as arun has them:
`${self}` is the prompt's and init's.

## What each may name

The prompt and init are checked when the TAU is read, in what `tau.json` declares, and any other
`${` is refused: one that is not closed on its line, whose first name is not theirs, or that names
what lies in `self` or in a file. The prompt names no extra file, which the TAU cannot know of, but
an arg does, and the prompt names the arg. Init names no arg, since an arg in a command would break
its quoting, and could run commands of the caller's choosing, but reads the args from the run
context (see [The run context](context.md)). Each placeholder in init becomes one word for `sh`,
quoted if need be.

Nothing else is expanded: what a file holds is as it is.

With the files `notes`, placed at `/in/notes.md`, and `site`, at `/work/site`, and the args
`{"style": "as in ${site}/about.html"}`, the prompt

```
Add what ${notes} says to the pages of ${site}, in a style ${style}.
```

becomes

```
Add what /in/notes.md says to the pages of /work/site, in a style as in /work/site/about.html.
```
