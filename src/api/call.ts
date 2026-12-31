import path from 'node:path';
import type {ErrorObject, ValidateFunction} from 'ajv/dist/2020.js';
import {type Declared, declaredOf} from './agent.js';
import {
  type Agent,
  type Call,
  type CallFile,
  type CallPaths,
  type Envelope,
  type FileDeclaration,
  type GivenFile,
  type Json,
  type Kind,
  type Mode,
  type ResolvedCall,
} from './model.js';
import {expansion, type Scope, scopeOf} from './placeholders.js';
import {article, isKind, isMode, isObject, isReference} from './util.js';

/**
 * A call checked against its agent (docs/spec/calls.md): a caller's, its form
 * read, then resolved, with its paths, on the client; and an envelope from a
 * client not trusted, on the backend.
 */

/** How a caller's call is resolved. */
export interface ResolveOptions {
  /**
   * Whether it starts a run whose result is asked for later, given its targets
   * then, so that it may leave out the paths of `out` files
   * (docs/spec/calls.md#later-results).
   */
  readonly later?: boolean;
}

/**
 * `json` as a call (docs/spec/calls.md), its form checked, not yet against an
 * agent: an object of `files`, each a path, a list of paths, or a file as an
 * object, `{mode, path, kind}`, its path left out only for an `out`, or `{mode,
 * ref, kind}`, and `args`, an object; either `{}` when left out. Throws
 * TypeError, listing every problem.
 */
export function readCall(json: unknown): Call {
  const problems: string[] = [];
  const {files, args} = callParts(json, problems);
  for (const [name, given] of Object.entries(files ?? {})) {
    const problem = givenProblem(given);
    if (problem !== undefined) problems.push(`${name}: ${problem}`);
  }
  if (problems.length > 0) {
    throw new TypeError(`the call is malformed:\n  ${problems.join('\n  ')}`);
  }
  // Each is an object, or its problem was refused above.
  return {
    files: files as NonNullable<Call['files']>,
    args: args as NonNullable<Call['args']>,
  };
}

/**
 * `call`, as a caller gives it, its form read as {@link readCall} reads it,
 * then checked against `agent`, each path resolved against `cwd`; with
 * `later`, the paths of `out` files may be left out. Throws TypeError, listing
 * every problem.
 */
export function resolveCall(
  agent: Agent,
  call: Call,
  cwd: string,
  {later = false}: ResolveOptions = {},
): ResolvedCall {
  const declared = declaredOf(agent);
  const {files} = declared.agent;
  const {files: given = {}, args: givenArgs = {}} = readCall(call);
  const problems: string[] = [];
  const scope = scopeOf(
    files,
    declared.declaredArgs,
    givenArgs,
    Object.keys(given),
    problems,
  );
  const resolved: Record<string, CallFile> = {};
  const paths: Record<string, CallPaths> = {};
  const all = later ? withLaterOuts(files, given) : given;
  const names = fileNames(
    files,
    all,
    problems,
    missing => `no path for ${missing}`,
  );
  for (const name of names) {
    if (scope.get(name) !== 'file') continue;
    const file = resolveFile(
      name,
      files[name],
      all[name] as CallPaths | GivenFile,
      cwd,
      later,
      problem => void problems.push(`${name}: ${problem}`),
    );
    if (file === undefined) continue;
    resolved[name] = file.file;
    if (file.paths !== undefined) paths[name] = file.paths;
  }
  refuseUnfit(declared, [
    ...problems,
    ...argsProblems(givenArgs, scope, declared.validate),
  ]);
  return {files: resolved, paths, args: givenArgs};
}

/**
 * `envelope`, its form checked, checked against `agent`, as one from a client
 * not trusted must be: each file's mode and kind, each extra file's name, and
 * the args. Gives it with its files in the order {@link resolveCall} gives,
 * each with the kind the agent declares where it gives none. Throws TypeError,
 * listing every problem.
 */
export function checkEnvelope(agent: Agent, envelope: Envelope): Envelope {
  const declared = declaredOf(agent);
  const {files} = declared.agent;
  const problems: string[] = [];
  const scope = scopeOf(
    files,
    declared.declaredArgs,
    envelope.args,
    Object.keys(envelope.files),
    problems,
  );
  const checked: Record<string, CallFile> = {};
  const names = fileNames(
    files,
    envelope.files,
    problems,
    missing => `no file ${missing}, which the agent declares`,
  );
  for (const name of names) {
    if (scope.get(name) !== 'file') continue;
    const declaredFile = files[name];
    const {mode, kind, base, ref} = envelope.files[name] as CallFile;
    const misfit = fitProblem(declaredFile, mode, kind);
    if (misfit !== undefined) {
      problems.push(`${name}: ${misfit}`);
      continue;
    }
    checked[name] = callFile(mode, kind ?? declaredFile?.kind, base, ref);
  }
  refuseUnfit(declared, [
    ...problems,
    ...argsProblems(envelope.args, scope, declared.validate),
  ]);
  return {files: checked, args: envelope.args};
}

/** The scope the placeholders of a call of `agent`, checked, name in. */
export function scopeOfCall(agent: Agent, call: Envelope): Scope {
  const declared = declaredOf(agent);
  return scopeOf(
    declared.agent.files,
    declared.declaredArgs,
    call.args,
    Object.keys(call.files),
    [],
  );
}

/**
 * The call's files and args, each undefined, its problem recorded, when it is
 * not an object.
 */
function callParts(
  call: unknown,
  problems: string[],
): {files?: Record<string, unknown>; args?: {[name: string]: Json}} {
  if (!isObject(call)) {
    problems.push(
      'the call must be an object, {"files": {...}, "args": {...}}',
    );
    return {};
  }
  const {files = {}, args = {}, ...rest} = call;
  for (const key of Object.keys(rest)) {
    problems.push(
      `the call has no ${JSON.stringify(key)}, only "files" and "args"`,
    );
  }
  const parts: {
    files?: Record<string, unknown>;
    args?: {[name: string]: Json};
  } = {};
  if (isObject(files)) {
    parts.files = files;
  } else {
    problems.push(
      "`files` must be an object, from each file's name to its path",
    );
  }
  if (isObject(args)) {
    parts.args = args as {[name: string]: Json};
  } else {
    problems.push('`args` must be an object');
  }
  return parts;
}

/**
 * The files `given`, and each `out` of those `declared` that they leave out,
 * without its path, as a run whose result is asked for later may.
 */
function withLaterOuts(
  declared: {readonly [name: string]: FileDeclaration},
  given: {readonly [name: string]: CallPaths | GivenFile},
): {readonly [name: string]: CallPaths | GivenFile} {
  const files: {[name: string]: CallPaths | GivenFile} = {...given};
  for (const [name, {mode}] of Object.entries(declared)) {
    if (mode === 'out' && !Object.hasOwn(given, name)) files[name] = {mode};
  }
  return files;
}

/**
 * A file of a call, checked, with no `kind` while it may be either, and with
 * its reference, if it is given as one.
 */
function callFile(
  mode: Mode,
  kind: Kind | undefined,
  base: string,
  ref?: string,
): CallFile {
  const file = kind === undefined ? {mode, base} : {mode, kind, base};
  return ref === undefined ? file : {...file, ref};
}

/**
 * The names of the files `given`: those the agent declares, in its order, then
 * the extra files, in the call's; a declared file not given is a problem.
 */
function fileNames(
  declared: {readonly [name: string]: FileDeclaration},
  given: object,
  problems: string[],
  missingIs: (names: string) => string,
): string[] {
  const missing = Object.keys(declared).filter(
    name => !Object.hasOwn(given, name),
  );
  if (missing.length > 0) problems.push(missingIs(missing.join(', ')));
  return [
    ...Object.keys(declared).filter(name => Object.hasOwn(given, name)),
    ...Object.keys(given).filter(name => !Object.hasOwn(declared, name)),
  ];
}

/** A mode with its article, as in "an `in`". */
function aMode(mode: Mode): string {
  const an = mode === 'replace' ? 'a' : 'an';
  return `${an} \`${mode}\``;
}

/**
 * Why a file of `mode` and `kind`, if given, does not fit what the agent
 * declares, if it declares it.
 */
function fitProblem(
  declared: FileDeclaration | undefined,
  mode: Mode,
  kind: Kind | undefined,
): string | undefined {
  if (declared === undefined) return undefined;
  if (mode !== declared.mode) {
    return `is ${aMode(mode)} in the call, and ${aMode(declared.mode)} to the agent`;
  }
  if (
    declared.kind !== undefined &&
    kind !== undefined &&
    kind !== declared.kind
  ) {
    return `holds ${article(kind)}, where ${article(declared.kind)} goes`;
  }
  return undefined;
}

/**
 * The problems of `args`: what the agent's schema finds, and what their
 * placeholders name but cannot, in `scope`.
 */
function argsProblems(
  args: {readonly [name: string]: Json},
  scope: Scope,
  validate: ValidateFunction | undefined,
): string[] {
  const problems: string[] = [];
  if (validate === undefined) {
    if (Object.keys(args).length > 0) {
      problems.push(
        `the agent takes no args, but is given ${Object.keys(args).join(', ')}`,
      );
    }
  } else if (!validate(args)) {
    problems.push(...(validate.errors ?? []).map(schemaProblem));
  }
  return [...problems, ...expansion(args, scope, () => '').problems];
}

/** Refuses a call of the agent `declared` with `problems`, listing each. */
function refuseUnfit(declared: Declared, problems: readonly string[]): void {
  if (problems.length > 0) {
    throw new TypeError(
      `the call does not fit the agent ${declared.agent.name}:\n  ${problems.join('\n  ')}`,
    );
  }
}

/**
 * Why `given`, a file in a call, is not one: a path, not empty; a list of such
 * paths; or a file as an object, `{mode, path, kind}`, its path one of those,
 * or `{mode, ref, kind}`. Undefined when it is one.
 */
function givenProblem(given: unknown): string | undefined {
  if (!isObject(given)) return pathsProblem(given);
  const {mode, path: paths, ref, kind, ...rest} = given;
  if (paths !== undefined && ref !== undefined) {
    return 'is given both a path and a reference, of which it has one';
  }
  const isKnown =
    (mode === undefined || isMode(mode)) &&
    (kind === undefined || isKind(kind));
  const hasSource = paths !== undefined || ref !== undefined || mode === 'out';
  if (!isKnown || !hasSource || Object.keys(rest).length > 0) {
    return `${JSON.stringify(given)} is neither a path, a list of paths, nor a file, {mode, path, kind} or {mode, ref, kind}, whose path only an \`out\` may leave out`;
  }
  if (ref !== undefined && !isReference(ref)) {
    return `${JSON.stringify(ref)} is not a reference, <scheme>:<rest>`;
  }
  return paths === undefined ? undefined : pathsProblem(paths);
}

/** Why `paths` is neither a path nor a list of paths; undefined when it is. */
function pathsProblem(paths: unknown): string | undefined {
  if (!Array.isArray(paths)) return pathProblem(paths);
  return paths.map(pathProblem).find(problem => problem !== undefined);
}

/**
 * Why `value` is not a path; undefined when it is. One that reads as a
 * reference is refused, since it would name a file of the caller's where its
 * caller meant what the backend has.
 */
function pathProblem(value: unknown): string | undefined {
  if (value === '') return 'a path cannot be empty';
  const given = JSON.stringify(value);
  if (typeof value !== 'string') return `${given} is not a path`;
  if (!isReference(value)) return undefined;
  const asPath = JSON.stringify(`./${value}`);
  return `${given} is a reference, given as {"ref": ${given}}; a path that begins so is given as ${asPath}`;
}

/**
 * The file `name`, as `given` in a call, its form read: a path; for an `in`
 * whose kind is not `file`, a list of paths whose base names differ; or the
 * file as an object, which an extra file is given as, a file given as a
 * reference, and, `later`, an `out` without its path. For a file the agent
 * declares, `declared`, the mode and kind given fit it. Undefined once `refuse`
 * has its problem.
 */
function resolveFile(
  name: string,
  declared: FileDeclaration | undefined,
  given: CallPaths | GivenFile,
  cwd: string,
  later: boolean,
  refuse: Refuse,
): ResolvedFile | undefined {
  const stated = statedFile(given, declared);
  if (stated === undefined) {
    return refuse(
      `is no file the agent declares, so the call gives its mode, as ${withMode(given)}`,
    );
  }
  const {mode, path: paths, ref} = stated;
  const misfit = fitProblem(declared, mode, stated.kind);
  if (misfit !== undefined) return refuse(misfit);
  const kind = stated.kind ?? declared?.kind;
  if (ref !== undefined) return {file: callFile(mode, kind, name, ref)};
  if (paths === undefined) {
    if (later) return {file: callFile(mode, kind, name)};
    return refuse(
      'has no path, which only a run whose result is asked for later leaves out',
    );
  }
  if (typeof paths === 'string') {
    return resolvePath(mode, kind, path.resolve(cwd, paths), refuse);
  }
  if (mode !== 'in' || kind === 'file') {
    return refuse(
      'is given a list of paths, which only an `in` that may be a directory takes',
    );
  }
  const hosts = paths.map(item => path.resolve(cwd, item));
  return resolveList(name, hosts, refuse);
}

/** A file of a call, resolved, and its path or paths, absolute, if given. */
interface ResolvedFile {
  readonly file: CallFile;
  readonly paths?: CallPaths;
}

/** Records the problem of a file, which then resolves to nothing. */
type Refuse = (problem: string) => undefined;

/** Whether a file is given as a path, or a list of paths, and no object. */
export function isPaths(given: CallPaths | GivenFile): given is CallPaths {
  return typeof given === 'string' || Array.isArray(given);
}

/** `given` as an object: a path, or a list of paths, becomes its `path`. */
function fileOf(given: CallPaths | GivenFile): GivenFile {
  return isPaths(given) ? {path: given} : given;
}

/**
 * `given` as a file with its mode, the one it gives, or else the one
 * `declared`; undefined when nothing says its mode.
 */
function statedFile(
  given: CallPaths | GivenFile,
  declared: FileDeclaration | undefined,
): (GivenFile & {readonly mode: Mode}) | undefined {
  const file = fileOf(given);
  const mode = file.mode ?? declared?.mode;
  return mode === undefined ? undefined : {...file, mode};
}

/** `given`, which lacks its mode, as a call may give it, as JSON. */
function withMode(given: CallPaths | GivenFile): string {
  return JSON.stringify({mode: 'in', ...fileOf(given)});
}

/** A file given the path `host`, absolute, whose base name its place keeps. */
function resolvePath(
  mode: Mode,
  kind: Kind | undefined,
  host: string,
  refuse: Refuse,
): ResolvedFile | undefined {
  const base = path.basename(host);
  if (base === '') {
    return refuse(`${host} has no base name, which its place keeps`);
  }
  return {file: callFile(mode, kind, base), paths: host};
}

/**
 * The `in` file `name` given a list of paths, `hosts`, absolute: a directory
 * that holds each by its base name.
 */
function resolveList(
  name: string,
  hosts: readonly string[],
  refuse: Refuse,
): ResolvedFile | undefined {
  const root = hosts.find(host => path.basename(host) === '');
  if (root !== undefined) {
    return refuse(
      `is given ${root}, which has no base name, which its place keeps`,
    );
  }
  const bases = hosts.map(host => path.basename(host));
  const twice = bases.filter((base, index) => bases.indexOf(base) !== index);
  if (twice.length > 0) {
    const repeated = [...new Set(twice)].join(', ');
    return refuse(
      `is given several paths named ${repeated}, which one directory cannot hold`,
    );
  }
  return {file: {mode: 'in', kind: 'dir', base: name}, paths: hosts};
}

/** A problem JSON Schema found in the args, where it is in them. */
function schemaProblem({
  instancePath,
  message,
  keyword,
  params,
}: ErrorObject): string {
  const at = instancePath
    .split('/')
    .slice(1)
    .map(step => step.replaceAll('~1', '/').replaceAll('~0', '~'));
  const where = ['args', ...at].join('.');
  const problem = message ?? 'does not fit the schema';
  if (keyword !== 'additionalProperties') return `${where}: ${problem}`;
  const {additionalProperty} = params as {additionalProperty?: unknown};
  return `${where}: ${problem}: ${String(additionalProperty)}`;
}
