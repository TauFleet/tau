/**
 * What the rpc adaptors share of calling a backend: a call's options, its
 * answer with the backend's failure as its own, and a breach of the protocol.
 */

import {ConnectError} from '@connectrpc/connect';

/** The options of a call that `signal`, if any, aborts. */
export function options(signal: AbortSignal | undefined): {
  signal?: AbortSignal;
} {
  return signal === undefined ? {} : {signal};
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

/** The backend's failure as an error whose message is the backend's own. */
export function fromBackend(error: unknown): unknown {
  return error instanceof ConnectError
    ? new Error(error.rawMessage, {cause: error})
    : error;
}

/** The error of a backend that broke the protocol, saying how. */
export function broke(problem: string): Error {
  return new Error(`the backend broke the protocol: ${problem}`);
}
