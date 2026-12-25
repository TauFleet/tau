/**
 * What the rpc adaptors share of calling a backend: a call's options, a
 * submit's start, a call's answer with the backend's failure as its own, and a
 * breach of the protocol.
 */

import {Code, ConnectError} from '@connectrpc/connect';
import {BackendUnreachable} from '../adaptor/index.js';

/** The options of a call that `signal`, if any, aborts. */
export function options(signal: AbortSignal | undefined): {
  signal?: AbortSignal;
} {
  return signal === undefined ? {} : {signal};
}

/** A submit's start: the agent it runs, and the caller's project, if any. */
export function startOf(
  agent: string,
  project: string | undefined,
): {agent: string; project?: string} {
  return project === undefined ? {agent} : {agent, project};
}

/**
 * What the backend answers, its failure as an error whose message is the
 * backend's own.
 */
export async function backend<T>(call: Promise<T>): Promise<T> {
  try {
    return await call;
  } catch (error) {
    throw fromBackend(error);
  }
}

/**
 * The backend's failure as an error whose message is the backend's own; one
 * that could not be reached, {@link BackendUnreachable}.
 */
export function fromBackend(error: unknown): unknown {
  if (!(error instanceof ConnectError)) return error;
  return isLost(error)
    ? new BackendUnreachable(error.rawMessage, {cause: error})
    : new Error(error.rawMessage, {cause: error});
}

/**
 * The codes, beside `unavailable`, connect-node gives a call whose connection
 * was lost: `canceled` as its stream was closed with it, `internal` as its
 * answer was cut short.
 */
const CUT: ReadonlySet<Code> = new Set([Code.Canceled, Code.Internal]);

/**
 * Whether a call failed since its server could not be reached, as `error`
 * says: `unavailable`, or its connection not made, or lost on the way, which
 * is no answer of the server's. connect-node gives such a call one of several
 * codes, by how far it was, as a server may answer with too, so it is told
 * from an answer by Connect's own mark of what came over the wire. A call the
 * caller aborted is not one.
 */
export function isLost(error: unknown): boolean {
  if (!(error instanceof ConnectError)) return false;
  if (error.code === Code.Unavailable) return true;
  if (error.isWireError || !CUT.has(error.code)) return false;
  return error.code !== Code.Canceled || error.cause === undefined;
}

/** The error of a backend that broke the protocol, saying how. */
export function broke(problem: string): Error {
  return new Error(`the backend broke the protocol: ${problem}`);
}
