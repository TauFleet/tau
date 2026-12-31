import {
  type CallFile,
  type Envelope,
  hasInput,
  hasOutput,
  type Json,
  type Kind,
  NAME,
  REFERENCE,
  type Report,
  type Status,
  type Targets,
  type Trace,
} from './model.js';
import {article, isKind, isMode, isObject, refuseKeys} from './util.js';

/**
 * The forms of what the client and the backend send each other
 * (docs/spec/protocol.md), checked as one side must check what comes from the
 * other, before anything else is checked.
 */

/**
 * `json` as an envelope that is sent: `files`, each by a file's name, with its
 * `mode`, its `base`, its `ref`, if it is given as a reference, and its `kind`,
 * which an `in` and a `replace` given no `ref` have, the kind of their content;
 * and `args`, an object. Throws TypeError for the first
 * problem.
 */
export function readEnvelope(json: unknown): Envelope {
  const {files, args, ...rest} = record(json, 'it');
  refuseKeys(rest, 'it');
  for (const [name, file] of Object.entries(record(files, '`files`'))) {
    checkFileName(name, '`files`');
    checkFile(file, `\`files\`.${name}`);
  }
  record(args, '`args`');
  return json as {files: Envelope['files']; args: {[name: string]: Json}};
}

/**
 * `json` as a report: `ok`, `text`, `failure`, only when the run failed, and
 * `outputs`, each by a file's name, with its `kind`. Throws TypeError for the
 * first problem.
 */
export function readReport(json: unknown): Report {
  const {ok, text, failure, outputs, ...rest} = record(json, 'it');
  refuseKeys(rest, 'it');
  if (typeof ok !== 'boolean') throw new TypeError('`ok` is true or false');
  if (typeof text !== 'string') throw new TypeError('`text` is a string');
  if (failure !== undefined && (ok || typeof failure !== 'string')) {
    throw new TypeError('`failure` is a string, only when the run failed');
  }
  for (const [name, output] of Object.entries(record(outputs, '`outputs`'))) {
    checkFileName(name, '`outputs`');
    const at = `\`outputs\`.${name}`;
    const {kind, ...others} = record(output, at);
    refuseKeys(others, at);
    checkKind(kind, at);
  }
  return json as unknown as Report;
}

/**
 * `json` as a run's status: `state`, `running`, with nothing else, or `ended`,
 * with `result`, the latest result's number, a whole number from 1, `ok`, and
 * `failure`, only when that result failed. Throws TypeError for the first
 * problem.
 */
export function readStatus(json: unknown): Status {
  const {state, result, ok, failure, ...rest} = record(json, 'it');
  refuseKeys(rest, 'it');
  if (state === 'running') {
    if (result !== undefined || ok !== undefined || failure !== undefined) {
      throw new TypeError('a running run has no `result`, `ok` or `failure`');
    }
    return {state};
  }
  if (state !== 'ended') throw new TypeError('`state` is "running" or "ended"');
  if (!Number.isSafeInteger(result) || (result as number) < 1) {
    throw new TypeError('`result` is a whole number, from 1');
  }
  if (typeof ok !== 'boolean') throw new TypeError('`ok` is true or false');
  if (failure !== undefined && (ok || typeof failure !== 'string')) {
    throw new TypeError('`failure` is a string, only when the result failed');
  }
  return json as Status;
}

/**
 * `json` as a run's trace: `format`, a string, not empty, and `events`, an
 * array of anything. Throws TypeError for the first problem.
 */
export function readTrace(json: unknown): Trace {
  const {format, events, ...rest} = record(json, 'it');
  refuseKeys(rest, 'it');
  if (typeof format !== 'string' || format.trim() === '') {
    throw new TypeError('`format` is a string, not empty');
  }
  if (!Array.isArray(events)) throw new TypeError('`events` is an array');
  return json as unknown as Trace;
}

/**
 * Whether a report fits the run of `files`: each output an `out` or `replace`
 * file's, not given as a reference, of the kind it is, if it has one; and if
 * the run succeeded, every such file has one. Throws, listing every problem.
 */
export function checkReport(
  report: Report,
  files: {readonly [name: string]: CallFile},
): void {
  const problems: string[] = [];
  const given = new Map(
    Object.entries(files).filter(([, file]) => hasOutput(file)),
  );
  for (const [name, {kind}] of Object.entries(report.outputs)) {
    const file = given.get(name);
    if (file === undefined) {
      problems.push(
        `${name}: is no \`out\` or \`replace\` file the run gives back`,
      );
    } else if (file.kind !== undefined && kind !== file.kind) {
      problems.push(
        `${name}: is ${article(file.kind)}, given back as ${article(kind)}`,
      );
    }
  }
  if (report.ok) {
    for (const name of missingOutputs(report, [...given.keys()])) {
      problems.push(`${name}: the run succeeded, but gave nothing back for it`);
    }
  }
  if (problems.length > 0) {
    throw new Error(
      `the report does not fit the run:\n  ${problems.join('\n  ')}`,
    );
  }
}

/**
 * Whether `report` gives back an output for each of `targets`, when the run
 * succeeded (docs/spec/calls.md#later-results). Throws, naming each it does
 * not.
 */
export function checkReportTargets(report: Report, targets: Targets): void {
  if (!report.ok) return;
  const missing = missingOutputs(report, Object.keys(targets));
  if (missing.length > 0) {
    const outputs = Object.keys(report.outputs);
    const given = outputs.length === 0 ? 'nothing' : outputs.join(', ');
    throw new Error(
      `the run gave nothing back for ${missing.join(', ')}; it gave back ${given}`,
    );
  }
}

/** Those of the files `names` that `report` gives no output for. */
function missingOutputs(report: Report, names: readonly string[]): string[] {
  return names.filter(name => !Object.hasOwn(report.outputs, name));
}

/**
 * The kind of what each file of an envelope whose content goes with it holds,
 * by its name.
 */
export function inputKinds(envelope: Envelope): Map<string, Kind> {
  const kinds = new Map<string, Kind>();
  for (const [name, file] of Object.entries(envelope.files)) {
    if (hasInput(file)) kinds.set(name, file.kind as Kind);
  }
  return kinds;
}

/** The kind of each output of a report, by its file's name. */
export function outputKinds(report: Report): Map<string, Kind> {
  return new Map(
    Object.entries(report.outputs).map(([name, {kind}]) => [name, kind]),
  );
}

function checkFileName(name: string, at: string): void {
  if (!NAME.test(name)) {
    throw new TypeError(
      `${at}: ${JSON.stringify(name)} is not a file's name, which matches ${NAME.source}`,
    );
  }
}

/** A file of an envelope: its `mode`, its `base`, its `ref` and its `kind`. */
function checkFile(file: unknown, at: string): void {
  const {mode, base, ref, kind, ...others} = record(file, at);
  refuseKeys(others, at);
  if (!isMode(mode)) {
    throw new TypeError(`${at}: \`mode\` is "in", "out" or "replace"`);
  }
  checkBase(base, at);
  if (ref !== undefined) checkRef(ref, at);
  // Without content, its kind is what the agent, or the call, says it is, if
  // either does.
  const isSent = mode !== 'out' && ref === undefined;
  if (isSent || kind !== undefined) checkKind(kind, at);
}

function checkRef(ref: unknown, at: string): void {
  if (typeof ref !== 'string' || !REFERENCE.test(ref)) {
    throw new TypeError(`${at}: \`ref\` is a reference, <scheme>:<rest>`);
  }
}

function checkKind(kind: unknown, at: string): void {
  if (!isKind(kind)) {
    throw new TypeError(`${at}: \`kind\` is "file" or "dir"`);
  }
}

/** A base name: not empty, not `.` or `..`, with no `/` and no NUL. */
function checkBase(base: unknown, at: string): void {
  const isBase =
    typeof base === 'string' &&
    !['', '.', '..'].includes(base) &&
    !/[/\0]/u.test(base);
  if (!isBase) {
    throw new TypeError(
      `${at}: \`base\` is a base name, not empty, \`.\` or \`..\`, with no / and no NUL`,
    );
  }
}

function record(value: unknown, at: string): Record<string, unknown> {
  if (!isObject(value)) throw new TypeError(`${at}: is an object`);
  return value;
}
