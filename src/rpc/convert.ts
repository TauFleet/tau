import {create, type JsonObject} from '@bufbuild/protobuf';
import type {Agent, FileDeclaration, Kind, Mode, Status} from '../api/model.js';
import {
  type Agent as AgentMessage,
  AgentSchema,
  Kind as KindEnum,
  Mode as ModeEnum,
} from '../gen/tau/v1/agents_pb.js';
import {type State, StateSchema} from '../gen/tau/v1/runs_pb.js';

/**
 * tau's JSON as `tau.v1`'s messages, and back: an agent's description, and a
 * run's state. What comes back is given as JSON, for whoever takes it to check
 * as it comes from the other side.
 */

const MODES: {readonly [mode in Mode]: ModeEnum} = {
  in: ModeEnum.IN,
  out: ModeEnum.OUT,
  replace: ModeEnum.REPLACE,
};
const KINDS: {readonly [kind in Kind]: KindEnum} = {
  file: KindEnum.FILE,
  dir: KindEnum.DIR,
};

/** `agent` as a `tau.v1.Agent`. */
export function agentMessage(agent: Agent): AgentMessage {
  const message = create(AgentSchema, {
    name: agent.name,
    files: Object.entries(agent.files).map(([name, file]) => ({
      name,
      mode: MODES[file.mode],
      kind: file.kind === undefined ? KindEnum.UNSPECIFIED : KINDS[file.kind],
      description: file.description,
    })),
  });
  if (agent.description !== undefined) message.description = agent.description;
  if (agent.args !== undefined) message.args = agent.args as JsonObject;
  return message;
}

/** A `T` as it came from the other side, its keys not yet checked. */
type Unchecked<T> = {-readonly [key in keyof T]?: unknown};

/**
 * A `tau.v1.Agent` as an agent's description, JSON, not yet checked: a mode
 * or a kind it does not know becomes what no description holds. Throws
 * TypeError for a file it names twice, which JSON cannot hold.
 */
export function agentJson(message: AgentMessage): unknown {
  const files: {[name: string]: unknown} = {};
  for (const file of message.files) {
    if (Object.hasOwn(files, file.name)) {
      throw new TypeError(`it names the file ${file.name} twice`);
    }
    files[file.name] = fileJson(file);
  }
  const json: Unchecked<Agent> = {name: message.name};
  if (message.description !== undefined) json.description = message.description;
  json.files = files;
  if (message.args !== undefined) json.args = message.args;
  return json;
}

/** A file an agent declares, as its description has it. */
function fileJson({
  mode,
  kind,
  description,
}: AgentMessage['files'][number]): unknown {
  const json: Unchecked<FileDeclaration> = {
    mode: nameOf(MODES, mode) ?? `unknown mode ${mode}`,
  };
  if (kind !== KindEnum.UNSPECIFIED) {
    json.kind = nameOf(KINDS, kind) ?? `unknown kind ${kind}`;
  }
  json.description = description;
  return json;
}

/** The name of `value`, an enum's, in `values`; none for one not in it. */
function nameOf<E>(
  values: {readonly [name: string]: E},
  value: E,
): string | undefined {
  return Object.keys(values).find(name => values[name] === value);
}

/** `status` as a `tau.v1.State`. */
export function stateOf(status: Status): State {
  if (status.state === 'running') {
    return create(StateSchema, {state: {case: 'running', value: {}}});
  }
  const {result, ok, failure} = status;
  const value = failure === undefined ? {result, ok} : {result, ok, failure};
  return create(StateSchema, {state: {case: 'ended', value}});
}

/** A `tau.v1.State` as a status, JSON, not yet checked. */
export function statusJson(state: State | undefined): unknown {
  const at = state?.state;
  if (at?.case === 'running') return {state: 'running'};
  if (at?.case !== 'ended') return undefined;
  const {result, ok, failure} = at.value;
  return failure === undefined
    ? {state: 'ended', result, ok}
    : {state: 'ended', result, ok, failure};
}
