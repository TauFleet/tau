import type {Transport} from '@connectrpc/connect';
import {createClient, type TauClient} from '../client/client.js';
import type {RunStore} from '../client/store.js';
import {createRpcAdaptor} from './adaptor.js';
import {defaultRpcPlace, type RpcPlace, rpcTransport} from './transport.js';

/** Where an rpc client finds its backend, and what it tells it. */
export interface RpcClientOptions {
  /**
   * Where the backend is; by default `$TAU_RPC_SOCKET` below `$TAU_RPC_PATH`.
   */
  readonly place?: RpcPlace;
  /**
   * What carries the calls to the backend, in place of a transport to `place`,
   * such as fleet's `serviceTransport('tau')`.
   */
  readonly transport?: Transport;
  /**
   * The caller's folder, which the backend is told; by default the working
   * directory.
   */
  readonly project?: string;
  /** Where the client keeps the runs it started; by default in memory. */
  readonly runs?: RunStore;
}

/**
 * A client whose runs go through the rpc adaptor alone, over `transport`, or
 * to the backend at `place`.
 */
export function rpcClient({
  place,
  transport,
  project = process.cwd(),
  runs,
}: RpcClientOptions = {}): TauClient {
  const at = transport === undefined ? (place ?? defaultRpcPlace()) : undefined;
  if (transport === undefined && at === undefined) {
    throw new Error('the rpc adaptor has no backend: set $TAU_RPC_SOCKET');
  }
  return createClient({
    adaptors: {
      rpc: createRpcAdaptor({
        transport: transport ?? rpcTransport(at as RpcPlace),
        project,
      }),
    },
    ...(runs === undefined ? {} : {runs}),
  });
}
