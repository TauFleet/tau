import {create, type JsonObject} from '@bufbuild/protobuf';
import type {
  Agent,
  FileDeclaration,
  Json,
  Kind,
  Mode,
  Status,
} from '../api/model.js';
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
  return create(AgentSchema, {
    name: agent.name,
    ...(agent.description === undefined
      ? {}
      : {description: agent.description}),
    files: Object.entries(agent.files).map(([name, file]) => ({
      name,
      mode: MODES[file.mode],
      kind: file.kind === undefined ? KindEnum.UNSPECIFIED : KINDS[file.kind],
      description: file.description,
    })),
    ...(agent.args === undefined ? {} : {args: agent.args as JsonObject}),
  });
}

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
    const mode = Object.entries(MODES).find(
      ([, value]) => value === file.mode,
    )?.[0];
    const kind = Object.entries(KINDS).find(
      ([, value]) => value === file.kind,
    )?.[0];
    files[file.name] = {
      mode: mode ?? `unknown mode ${file.mode}`,
      ...(file.kind === KindEnum.UNSPECIFIED
        ? {}
        : {kind: kind ?? `unknown kind ${file.kind}`}),
      description: file.description,
    } satisfies {[key in keyof FileDeclaration]: unknown};
  }
  return {
    name: message.name,
    ...(message.description === undefined
      ? {}
      : {description: message.description}),
    files,
    ...(message.args === undefined ? {} : {args: message.args as Json}),
  };
}

/** `status` as a `tau.v1.State`. */
export function stateOf(status: Status): State {
  return create(StateSchema, {
    state:
      status.state === 'running'
        ? {case: 'running', value: {}}
        : {
            case: 'ended',
            value: {
              result: status.result,
              ok: status.ok,
              ...(status.failure === undefined
                ? {}
                : {failure: status.failure}),
            },
          },
  });
}

/** A `tau.v1.State` as a status, JSON, not yet checked. */
export function statusJson(state: State | undefined): unknown {
  const value = state?.state;
  return value?.case === 'running'
    ? {state: 'running'}
    : value?.case === 'ended'
      ? {
          state: 'ended',
          result: value.value.result,
          ok: value.value.ok,
          ...(value.value.failure === undefined
            ? {}
            : {failure: value.value.failure}),
        }
      : undefined;
}
