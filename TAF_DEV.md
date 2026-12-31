# Making a TAF

TAF.md says what a TAF takes, and what a run of one promises; this says what else its directory
holds:

```
plan-trip/
├── PROMPT.md                   the prompt, the only file required
├── taf.json                    its files and args, and its init
├── init.mts                    run first: writes the itinerary itself if the trip is booked
├── skills/visas/SKILL.md       a skill the agent can use
├── tests/                      its author's, which taf.json excludes
└── .taf/                       its author's tools', never carried
```

`taf.json` is the description TAF.md shows, but for its `name`, which is the TAF's directory's, or
the one a backend keeps it by, and keys more, such as:

```json
{
  "init": "node ${self}/init.mts",
  "exclude": ["tests"]
}
```

`PROMPT.md`:

```
Plan a trip through ${cities} for ${travelers}, keeping to ${wishes}, from the bookings in ${trip},
and write the plan, day by day, to ${itinerary}.
```

`init.mts`:

```ts
import { readdirSync, readFileSync, writeFileSync } from "node:fs";

const { files } = JSON.parse(readFileSync(process.env.TAF_CONTEXT as string, "utf8"));
const bookings = readdirSync(files.trip).filter((name) => name.endsWith(".pdf")).sort();
if (bookings.length === 0) process.exit(100); // TAF_RUN: nothing booked yet, so the agent plans the trip
writeFileSync(files.itinerary, bookings.map((booking, day) => `Day ${day + 1}: ${booking}\n`).join(""));
// Ending normally exits 0, TAF_SKIP: the agent does not run, and this is the run's final text.
console.log(`The trip was booked already; wrote its itinerary, from ${bookings.length} bookings.`);
```

- **The prompt** names the files and the args by placeholders, as the args do (TAF.md), and
  `${self}` names the TAF's own directory, which the agent reads but does not change. It names no
  extra file, which the TAF cannot know of.
- **Programs**, init's and the agent's, run with `node`, Node.js 22.18 or later: JavaScript, or
  TypeScript that Node.js runs as is, its types stripped. `bash` is on the `PATH` too, for scripts.
- **The run context**: init and the agent's programs read `TAF_CONTEXT`, a JSON file, `{ self,
  files, args }`: the TAF's directory, the place of each file, extra files included, by its name,
  and the args, their placeholders expanded.
- **At a file's place**, change what a directory holds, but never remove or rename the directory
  itself, and write nothing in an `in`: either may be mounted there.
- **What else it needs** is its runtime's: a command, a service, the network. The TAF says so in
  its prompt, and runs only where it is there.
- **exclude**, optional, lists what of the directory does not go with it: paths relative to it,
  or globs of them, such as `tests` or `**/*.draft.md`, but none of what a runtime reads. `.taf/`
  never goes.
- **backends**, optional, is what the TAF asks of particular backends, from a backend's name to an
  object, such as the container image to run it on: what each takes is that backend's to say, at
  the end of this primer, where the backend gives it to you. Other backends ignore it, so the
  prompt still says what the TAF relies on.
- **A skill** is `skills/<name>/SKILL.md`, which starts with YAML frontmatter giving its `name`, its
  directory's, and its `description`, by which the agent tells when to use it.
- **init**, optional, is a command the runtime runs before the agent, in the agent's working
  directory. Its placeholders name `self` and the files, each one word for `sh`, and no arg: it
  reads the args from the run context. Exiting 0, `TAF_SKIP`, it did the run, its stdout the final
  text, and the agent does not run; 100, `TAF_RUN`, the agent runs as it would without it; 101,
  `TAF_FALLBACK`, or any other ending, such as a throw, it failed, and the agent runs, told so,
  with what it wrote.

Write for any runtime: name each file by its placeholder, never by where a runtime places it, and
rely on nothing TAF.md leaves to the runtime but what the prompt says the TAF needs.

`tau check ./plan-trip` checks a TAF, and `tau run ./plan-trip --adaptor dummy …` runs it dry, its
agent giving back the prompt, expanded. `tau register ./plan-trip` has a backend keep it as its
agent `plan-trip`, or `--name`'s, which `tau run plan-trip …` then runs; registering again replaces
it, and `tau unregister plan-trip` drops it. Who may do either is the backend's to say.
