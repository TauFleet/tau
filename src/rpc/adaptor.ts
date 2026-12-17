import {create} from '@bufbuild/protobuf';
import {ConnectError, createClient, type Transport} from '@connectrpc/connect';
import {createRpcAdaptor as createArunAdaptor} from '@sleepymug/arun/rpc';
import {packCall} from '@sleepymug/arun/wire-tar';
import type {TafAdaptor} from '../adaptor/adaptor.js';
import {packTaf} from '../format/bundle.js';
import {RegisterRequestSchema, Registry} from '../gen/taf/v1/registry_pb.js';
import {SubmitRequestSchema, Tafs} from '../gen/taf/v1/tafs_pb.js';

/**
 * The rpc adaptor (docs/spec/rpc.md): agents of a backend that serves
 * `arun.v1.Agents` and `arun.v1.Runs`, arun's rpc adaptor's, and, for TAFs,
 * `taf.v1.Tafs` and `taf.v1.Registry`, over one Connect transport, such as
 * {@link rpcTransport}'s to a socket, a gateway's that carries the calls to the
 * backend, or a backend's own routes in the caller's process.
 */

/** Where the rpc adaptor reaches its backend, and what it tells it. */
export interface RpcOptions {
  readonly transport: Transport;
  /**
   * The caller's folder, absolute, such as its working directory, which the
   * backend may use, as for where it lists the run.
   */
  readonly project?: string;
}

/** The rpc adaptor, over `transport`. */
export function createRpcAdaptor({transport, project}: RpcOptions): TafAdaptor {
  const arun = createArunAdaptor({
    transport,
    ...(project === undefined ? {} : {project}),
  });
  const tafs = createClient(Tafs, transport);
  const registry = createClient(Registry, transport);
  return {
    ...arun,
    async submitTaf(job, signal) {
      async function* requests() {
        yield create(SubmitRequestSchema, {
          request: {
            case: 'start',
            value: {
              agent: job.agent,
              ...(project === undefined ? {} : {project}),
            },
          },
        });
        for await (const chunk of packTaf(job.taf)) {
          yield create(SubmitRequestSchema, {
            request: {case: 'taf', value: chunk},
          });
        }
        for await (const chunk of packCall(job)) {
          yield create(SubmitRequestSchema, {
            request: {case: 'call', value: chunk},
          });
        }
      }
      const {id} = await backend(tafs.submit(requests(), options(signal)));
      if (id === '') throw broke('submit gave no id');
      return id;
    },
    async register(name, taf, signal) {
      async function* requests() {
        yield create(RegisterRequestSchema, {
          request: {case: 'name', value: name},
        });
        for await (const chunk of packTaf(taf)) {
          yield create(RegisterRequestSchema, {
            request: {case: 'taf', value: chunk},
          });
        }
      }
      await backend(registry.register(requests(), options(signal)));
    },
    async unregister(name, signal) {
      await backend(registry.unregister({name}, options(signal)));
    },
  };
}

function options(signal: AbortSignal | undefined): {signal?: AbortSignal} {
  return signal === undefined ? {} : {signal};
}

/**
 * What the backend answers, its failure as an error whose message is the
 * backend's own.
 */
async function backend<T>(call: Promise<T>): Promise<T> {
  try {
    return await call;
  } catch (error) {
    throw error instanceof ConnectError
      ? new Error(error.rawMessage, {cause: error})
      : error;
  }
}

function broke(problem: string): Error {
  return new Error(`the backend broke the protocol: ${problem}`);
}
