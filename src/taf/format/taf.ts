import {existsSync, readdirSync, readFileSync, statSync} from 'node:fs';
import path from 'node:path';
import {
  AGENT_NAME,
  type Agent,
  type Envelope,
  type FileDeclaration,
  type Json,
  readAgent,
  type Template,
} from '../../api/index.js';
import {notAgentName} from '../../api/model.js';
import {excluder} from './exclude.js';
import {excludedProblems, linkProblems} from './links.js';
import {readMetadata} from './metadata.js';
import {SELF} from './model.js';
import {
  type Expanded,
  expandCall,
  initTemplate,
  promptTemplate,
} from './placeholders.js';
import {messageOf} from '../../api/util.js';

/**
 * A skill of a TAF: `skills/<name>/`, with its `SKILL.md`
 * (docs/taf/directory.md).
 */
export interface Skill {
  readonly name: string;
  /** `skills/<name>/`, absolute. */
  readonly dir: string;
}

/** A TAF, read and checked: `PROMPT.md`, `taf.json`, and its skills. */
export interface Taf {
  readonly dir: string;
  /** What the TAF does, for whoever runs it. */
  readonly description: string | undefined;
  /** PROMPT.md as written. */
  readonly prompt: string;
  /** Each file, by name, in the order `taf.json` declares them. */
  readonly files: {readonly [name: string]: FileDeclaration};
  /**
   * The schema of the args, a JSON Schema (draft 2020-12) of an object;
   * undefined when the TAF takes none.
   */
  readonly args: {readonly [keyword: string]: Json} | undefined;
  /**
   * Each directory in `skills/` that holds a `SKILL.md`, in the order of their
   * names.
   */
  readonly skills: readonly Skill[];
  /**
   * The command the backend runs, with `sh -c`, before the agent, which may do
   * the run without it (docs/taf/init.md), as taf.json gives it; undefined
   * without one. `expand` expands it.
   */
  readonly init: string | undefined;
  /**
   * The patterns of what of its directory does not go with it, beside
   * `.taf/`, as taf.json gives them.
   */
  readonly exclude: readonly string[];
  /**
   * What the TAF asks of particular backends, by each one's name, as taf.json
   * gives it: what each holds is its backend's to define and check, which
   * reads its own and ignores the others'.
   */
  readonly backends: {
    readonly [backend: string]: {readonly [key: string]: Json};
  };
  /**
   * What the agent is given: the args, the prompt and init of `call`, a call
   * checked against the TAF (see {@link checkTafCall}), their placeholders
   * expanded (docs/spec/placeholders.md), with `places`, where the agent sees
   * each file, by name, and `self`, where it sees the TAF's own directory, by
   * default `dir`. Throws TypeError for a file with no place, or args whose
   * placeholders do not expand, which checking the call refuses.
   */
  expand(
    call: Envelope,
    places: {readonly [name: string]: string},
    self?: string,
  ): Expanded;
}

/**
 * The TAF at `dir`: its PROMPT.md, and its taf.json if it has one (without it,
 * the TAF takes no files and no args). Throws, naming the file and the reason,
 * when taf.json breaks the spec or the prompt names what it cannot, and,
 * listing every one, for what a runtime reads that `exclude` leaves out, and
 * for a symlink that breaks the spec in it.
 */
export function loadTaf(dir: string): Taf {
  const absolute = path.resolve(dir);
  const promptFile = path.join(absolute, 'PROMPT.md');
  if (!existsSync(promptFile)) {
    throw new Error(`${absolute}: not a TAF (no PROMPT.md)`);
  }
  const metadataFile = path.join(absolute, 'taf.json');
  const metadata = existsSync(metadataFile)
    ? readMetadata(metadataFile)
    : undefined;
  const {
    description,
    files = {},
    args,
    init,
    exclude = [],
    backends = {},
  } = metadata ?? {};
  const prompt = readFileSync(promptFile, 'utf8');
  const taf = {
    dir: absolute,
    description,
    prompt,
    files,
    args,
    init,
    exclude,
    backends,
  };
  const agent = describeTaf(taf);
  let promptT: Template;
  try {
    promptT = promptTemplate(prompt, agent);
  } catch (error) {
    throw new Error(`${promptFile}: ${messageOf(error)}`);
  }
  let initT: Template | undefined;
  try {
    initT = init === undefined ? undefined : initTemplate(init, agent);
  } catch (error) {
    throw new Error(`${metadataFile}: ${messageOf(error)}`);
  }
  const excluded = excluder(exclude);
  const problems = [
    ...excludedProblems(absolute, excluded),
    ...linkProblems(absolute, excluded),
  ];
  if (problems.length > 0) {
    throw new Error(
      `${absolute}: breaks the spec:\n  ${problems.join('\n  ')}`,
    );
  }
  // Its skills are read once its symlinks are known to lead where they may.
  return {
    ...taf,
    skills: readSkills(absolute),
    expand: (call, places, self = absolute) =>
      expandCall(agent, {prompt: promptT, init: initT}, call, places, self),
  };
}

function readSkills(dir: string): Skill[] {
  const skillsDir = path.join(dir, 'skills');
  if (!existsSync(skillsDir)) return [];
  return readdirSync(skillsDir)
    .sort()
    .map(name => ({name, dir: path.join(skillsDir, name)}))
    .filter(
      skill =>
        statSync(path.join(skill.dir, 'SKILL.md'), {
          throwIfNoEntry: false,
        })?.isFile() === true,
    );
}

/**
 * The name a TAF is described by when nothing else names it, as a run of the
 * TAF at `dir` brought by its call is: the base name of its directory, or
 * `taf` when that is not an agent's name.
 */
export function tafName(dir: string): string {
  const base = path.basename(path.resolve(dir));
  return AGENT_NAME.test(base) ? base : 'taf';
}

/**
 * The TAF's description, as tau has an agent's (docs/taf/index.md), by
 * `name`, by default {@link tafName}'s: what a call of it takes. Throws for a
 * name that is not an agent's.
 */
export function describeTaf(
  taf: Pick<Taf, 'dir' | 'description' | 'files' | 'args'>,
  name: string = tafName(taf.dir),
): Agent {
  if (!AGENT_NAME.test(name)) throw new TypeError(notAgentName(name));
  const {description, files, args} = taf;
  const agent: {-readonly [key in keyof Agent]: Agent[key]} = {name, files};
  if (description !== undefined) agent.description = description;
  if (args !== undefined) agent.args = args;
  return readAgent(agent);
}

/**
 * `envelope`, checked against its agent, as a TAF's call is besides: no extra
 * file of it is named `self`, which names the TAF's own directory. Throws
 * TypeError.
 */
export function checkTafCall(envelope: Envelope): Envelope {
  if (Object.hasOwn(envelope.files, SELF)) {
    throw new TypeError(
      `the call does not fit the TAF: ${SELF}: names the TAF's own directory, which no file does`,
    );
  }
  return envelope;
}
