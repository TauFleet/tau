import {create} from '@bufbuild/protobuf';
import {createClient} from '@connectrpc/connect';
import type {RpcOptions} from '../../rpc/index.js';
import {packCall} from '../../wire-tar/index.js';
import type {TafAdaptor} from '../adaptor/adaptor.js';
import {packTaf} from '../format/bundle.js';
import {RegisterRequestSchema, Registry} from '../../gen/taf/v1/registry_pb.js';
import {SubmitRequestSchema, Tafs} from '../../gen/taf/v1/tafs_pb.js';
import {backend, broke, options} from '../../rpc/calls.js';

/**
 * The rpc adaptor for TAFs (docs/taf/rpc.md): the TAF adaptor to a backend that
 * serves `taf.v1.Tafs` and `taf.v1.Registry`, over a Connect transport, such as
 * `rpcTransport`'s to a socket, a gateway's that carries the calls to the
 * backend, or a backend's own routes in the caller's process; the core's rpc
 * adaptor, over the same, is tau's to it.
 */

/** The rpc adaptor for TAFs, over `transport`. */
export function createTafRpcAdaptor({
  transport,
  project,
}: RpcOptions): TafAdaptor {
  const tafs = createClient(Tafs, transport);
  const registry = createClient(Registry, transport);
  return {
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
