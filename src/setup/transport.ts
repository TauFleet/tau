import type {RpcPlace} from '../rpc/index.js';

/**
 * Where the rpc adaptor's backend is, as `$TAU_RPC_SOCKET` and `$TAU_RPC_PATH`
 * name it (docs/spec/client.md#the-default-client), for the default client;
 * undefined when the socket is unset or blank.
 */
export function defaultRpcPlace(
  env: {readonly [name: string]: string | undefined} = process.env,
): RpcPlace | undefined {
  const socket = env.TAU_RPC_SOCKET ?? '';
  if (socket.trim() === '') return undefined;
  const path = env.TAU_RPC_PATH ?? '';
  return path.trim() === '' ? {socket} : {socket, path};
}
