/**
 * What the rpc adaptors' routes share of checking a request, as from a client
 * the backend does not trust, before the backend gets it: a refusal, an
 * agent's name, and the start of a submit.
 */

import path from 'node:path';
import {Code, ConnectError} from '@connectrpc/connect';
import {AGENT_NAME, CALLED_NAME, notAgentName} from '../api/model.js';

/** A request refused as not one, saying why. */
export function invalid(message: string): ConnectError {
  return new ConnectError(message, Code.InvalidArgument);
}

/** `name`, refused unless it is an agent's name. */
export function agentName(name: string): string {
  if (!AGENT_NAME.test(name)) throw invalid(notAgentName(name));
  return name;
}

/** `name`, refused unless a call may name an agent by it, qualified or not. */
export function calledName(name: string): string {
  if (!CALLED_NAME.test(name)) throw invalid(notAgentName(name, CALLED_NAME));
  return name;
}

/** A request of a submit, tau's or TAF's, as far as its start is read. */
interface Submitted {
  readonly request: {
    readonly case: string | undefined;
    readonly value?: unknown;
  };
}

/**
 * The start of a submit, its first request, read from `requests`: the agent
 * it runs, by its name, which `named` checks, and the caller's project,
 * absolute, if any. Refuses a submit that does not start with it.
 */
export async function submitStart(
  requests: AsyncIterator<Submitted>,
  named: (name: string) => string,
): Promise<{agent: string; project?: string}> {
  const first = await requests.next();
  if (first.done === true || first.value.request.case !== 'start') {
    throw invalid('a submit starts with the agent it runs');
  }
  const {agent, project} = first.value.request.value as {
    readonly agent: string;
    readonly project?: string;
  };
  if (project !== undefined && !path.isAbsolute(project)) {
    throw invalid("a submit's project is an absolute path, if anything");
  }
  return project === undefined
    ? {agent: named(agent)}
    : {agent: named(agent), project};
}
