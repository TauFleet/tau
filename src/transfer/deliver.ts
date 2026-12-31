import {
  chmod,
  cp,
  lstat,
  mkdtemp,
  readdir,
  realpath,
  rm,
} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {checkReportTargets, outputKinds, readReport} from '../api/forms.js';
import type {Report, Targets} from '../api/model.js';
import {messageOf} from '../api/util.js';
import {type Content, checkContents, extractContent} from './content.js';

/**
 * Putting a run's outputs at the caller's paths, as docs/spec/results.md has
 * it, for an adaptor to use.
 */

/**
 * What a backend gave back that breaks the protocol, or does not fit the run.
 */
class Unfit extends Error {}

/**
 * Put what a backend gave back at the caller's paths: `json`, its report, as it
 * came, and `contents`, the content of each output, as they come. The report is
 * checked, and each content whole, before anything is put; then the output of
 * each of `targets` is put there (see {@link putOutputs}), and no other.
 * @returns the report; or, when what came breaks the protocol, a run that
 *     failed, with why, which puts nothing.
 * @throws when the run succeeded, but gave nothing back for a target, before
 *     anything is put.
 */
export async function deliver(
  json: unknown,
  contents: AsyncIterable<Content>,
  targets: Targets,
): Promise<Report> {
  let report: Report;
  try {
    report = readReport(json);
  } catch (error) {
    const failure = `the report breaks the protocol: ${messageOf(error)}`;
    return {ok: false, text: '', failure, outputs: {}};
  }
  checkReportTargets(report, targets);
  const scratch = await mkdtemp(path.join(os.tmpdir(), 'tau-result-'));
  try {
    const staged = await stage(report, contents, targets, scratch);
    await putOutputs(staged, targets);
  } catch (error) {
    if (!(error instanceof Unfit)) throw error;
    const failure = error.message;
    return {ok: false, text: report.text, failure, outputs: {}};
  } finally {
    await removeAll(scratch);
  }
  return report;
}

/**
 * Make each of `contents` that has a target in the directory `scratch`, by its
 * file's name, all of them checked against `report`.
 * @returns where each is, by its file's name.
 * @throws {@link Unfit} for contents that break the protocol.
 */
async function stage(
  report: Report,
  contents: AsyncIterable<Content>,
  targets: Targets,
  scratch: string,
): Promise<Record<string, string>> {
  const refuse = (problem: string): never => {
    throw new Unfit(`the result breaks the protocol: ${problem}`);
  };
  const staged: Record<string, string> = {};
  const checked = checkContents(contents, outputKinds(report), refuse);
  for await (const content of checked) {
    // What has no target is checked, and left.
    if (!Object.hasOwn(targets, content.file)) continue;
    const at = path.join(scratch, content.file);
    staged[content.file] = at;
    await extractContent(content, at);
  }
  return staged;
}

/**
 * Put each output, `staged` at a path of its own, by its file's name, at its
 * target, replacing whatever is there, all a directory holds included, with a
 * copy that keeps modes and symlinks, a directory put at one keeping the one
 * there; a target's symlinks are followed,
 * and targets that lie in one another are put outer first. What is staged is
 * not checked here; see `checkOutputs`, of the API, for that.
 * @throws for an output with no target, before anything is put.
 */
export async function putOutputs(
  staged: {readonly [name: string]: string},
  targets: {readonly [name: string]: string},
): Promise<void> {
  const given = Object.keys(staged).map(name => {
    const to = targets[name];
    if (to === undefined) throw new Error(`${name}: has no target`);
    return {from: staged[name] as string, to};
  });
  given.sort((a, b) => depth(a.to) - depth(b.to));
  for (const {from, to} of given) {
    await put(from, await realpath(to).catch(() => to));
  }
}

function depth(file: string): number {
  return path.resolve(file).split(path.sep).length;
}

async function put(from: string, to: string): Promise<void> {
  const staged = await lstat(from);
  const there = await lstat(to).catch(() => undefined);
  if (staged.isDirectory() && there?.isDirectory() === true) {
    await refill(to, from);
    if (there.mode !== staged.mode) await chmod(to, staged.mode & 0o777);
    return;
  }
  await rm(to, {recursive: true, force: true});
  await cp(from, to, {recursive: true, verbatimSymlinks: true});
}

/**
 * Have the directory `dir` hold what `from` does, and nothing else. It is not
 * removed itself: it may be a mount point, which cannot be, as a volume in the
 * box of an agent that has another change it.
 */
async function refill(dir: string, from: string): Promise<void> {
  for (const name of await readdir(dir)) {
    await rm(path.join(dir, name), {recursive: true, force: true});
  }
  await cp(from, dir, {recursive: true, verbatimSymlinks: true});
}

/**
 * Remove a directory and all it holds, directories that are not writable
 * included.
 */
export async function removeAll(dir: string): Promise<void> {
  const open = async (file: string): Promise<void> => {
    const stats = await lstat(file).catch(() => undefined);
    if (stats?.isDirectory() !== true) return;
    await chmod(file, 0o700);
    for (const name of await readdir(file)) {
      await open(path.join(file, name));
    }
  };
  await open(dir);
  await rm(dir, {recursive: true, force: true});
}
