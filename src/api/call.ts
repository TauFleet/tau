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
  KINDS,
  type Kind,
  MODES,
  type Mode,
  type ResolvedCall,
} from './model.js';
import {expansion, type Scope, scopeOf} from './placeholders.js';
import {isObject} from './util.js';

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
 * agent: an object of `files`, each a path, a list of paths, or a file with its
 * mode, `{mode, path, kind}`, its path left out only for an `out`, and `args`,
 * an object; either `{}` when left out. Throws TypeError, listing every
 * problem.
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
  // A declared `out` left out, of a run whose result is asked for later, is
  // given without its path.
  const withOuts: {[name: string]: CallPaths | GivenFile} = {...given};
  if (later) {
    for (const [name, {mode}] of Object.entries(files)) {
      if (mode === 'out' && !Object.hasOwn(given, name)) {
        withOuts[name] = {mode};
      }
    }
  }
  for (const name of fileNames(
    files,
    withOuts,
    problems,
    names => `no path for ${names}`,
  )) {
    if (scope.get(name) !== 'file') continue;
    const file = resolveFile(
      name,
      files[name],
      withOuts[name] as CallPaths | GivenFile,
      cwd,
      later,
      text => void problems.push(`${name}: ${text}`),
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
  for (const name of fileNames(
    files,
    envelope.files,
    problems,
    names => `no file ${names}, which the agent declares`,
  )) {
    if (scope.get(name) !== 'file') continue;
    const declaredFile = files[name];
    const {mode, kind, base} = envelope.files[name] as CallFile;
    const misfit = fitProblem(declaredFile, mode, kind);
    if (misfit !== undefined) {
      problems.push(`${name}: ${misfit}`);
      continue;
    }
    const known = kind ?? declaredFile?.kind;
    checked[name] = {mode, ...(known === undefined ? {} : {kind: known}), base};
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
  if (!isObject(files)) {
    problems.push(
      "`files` must be an object, from each file's name to its path",
    );
  }
  if (!isObject(args)) problems.push('`args` must be an object');
  return {
    ...(isObject(files) ? {files} : {}),
    ...(isObject(args) ? {args: args as {[name: string]: Json}} : {}),
  };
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
  return `${mode === 'replace' ? 'a' : 'an'} \`${mode}\``;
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
 * paths; or a file with its mode, `{mode, path, kind}`, its path one of those.
 * Undefined when it is one.
 */
function givenProblem(given: unknown): string | undefined {
  if (!isObject(given)) return pathsProblem(given);
  const {mode, path: paths, kind, ...rest} = given;
  if (
    Object.keys(rest).length > 0 ||
    (paths === undefined && mode !== 'out') ||
    !MODES.includes(mode as Mode) ||
    (kind !== undefined && !KINDS.includes(kind as Kind))
  ) {
    return `${JSON.stringify(given)} is neither a path, a list of paths, nor a file with its mode, {mode, path, kind}, whose path only an \`out\` may leave out`;
  }
  return paths === undefined ? undefined : pathsProblem(paths);
}

/** Why `paths` is neither a path nor a list of paths; undefined when it is. */
function pathsProblem(paths: unknown): string | undefined {
  if (paths === '') return 'a path cannot be empty';
  if (typeof paths === 'string') return undefined;
  if (!Array.isArray(paths)) return `${JSON.stringify(paths)} is not a path`;
  const odd = paths.find(item => typeof item !== 'string' || item === '');
  return odd === undefined ? undefined : `${JSON.stringify(odd)} is not a path`;
}

/**
 * The file `name`, as `given` in a call, its form read: a path; for an `in`
 * whose kind is not `file`, a list of paths whose base names differ; or the
 * file with its mode, which an extra file is given as, and, `later`, an `out`
 * without its path. For a file the agent declares, `declared`, the mode and
 * kind given fit it. Undefined once its problem is recorded.
 */
function resolveFile(
  name: string,
  declared: FileDeclaration | undefined,
  given: CallPaths | GivenFile,
  cwd: string,
  later: boolean,
  problem: (text: string) => void,
): {file: CallFile; paths?: CallPaths} | undefined {
  let paths: CallPaths | undefined;
  let mode = declared?.mode;
  let kind = declared?.kind;
  if (typeof given === 'string' || Array.isArray(given)) {
    paths = given as CallPaths;
  } else {
    const stated = given as GivenFile;
    const misfit = fitProblem(declared, stated.mode, stated.kind);
    if (misfit !== undefined) return void problem(misfit);
    mode = stated.mode;
    kind = stated.kind ?? kind;
    paths = stated.path;
  }
  if (mode === undefined) {
    return void problem(
      `is no file the agent declares, so the call gives its mode, as {"mode": "in", "path": ${JSON.stringify(given)}}`,
    );
  }
  if (paths === undefined) {
    if (!later) {
      return void problem(
        'has no path, which only a run whose result is asked for later leaves out',
      );
    }
    return {
      file: {mode, ...(kind === undefined ? {} : {kind}), base: name},
    };
  }
  if (typeof paths === 'string') {
    const host = path.resolve(cwd, paths);
    if (path.basename(host) === '') {
      return void problem(`${host} has no base name, which its place keeps`);
    }
    return {
      file: {
        mode,
        ...(kind === undefined ? {} : {kind}),
        base: path.basename(host),
      },
      paths: host,
    };
  }
  if (mode !== 'in' || kind === 'file') {
    return void problem(
      'is given a list of paths, which only an `in` that may be a directory takes',
    );
  }
  const hosts = paths.map(item => path.resolve(cwd, item));
  const root = hosts.find(host => path.basename(host) === '');
  if (root !== undefined) {
    return void problem(
      `is given ${root}, which has no base name, which its place keeps`,
    );
  }
  const bases = hosts.map(host => path.basename(host));
  const twice = bases.filter((base, index) => bases.indexOf(base) !== index);
  if (twice.length > 0) {
    return void problem(
      `is given several paths named ${[...new Set(twice)].join(', ')}, which one directory cannot hold`,
    );
  }
  return {file: {mode, kind: 'dir', base: name}, paths: hosts};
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
  const extra =
    keyword === 'additionalProperties'
      ? `: ${String((params as {additionalProperty?: unknown}).additionalProperty)}`
      : '';
  return `${['args', ...at].join('.')}: ${message ?? 'does not fit the schema'}${extra}`;
}

/** A kind with its article, as a problem names it: `a file`, `a directory`. */
export function article(kind: Kind): string {
  return kind === 'dir' ? 'a directory' : 'a file';
}
