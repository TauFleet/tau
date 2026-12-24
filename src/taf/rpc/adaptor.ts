import {create} from '@bufbuild/protobuf';
import {createClient} from '@connectrpc/connect';
import type {RpcOptions} from '../../rpc/index.js';
import {packCall} from '../../wire-tar/index.js';
import type {TafAdaptor, TafJob} from '../adaptor/adaptor.js';
import {packTaf} from '../format/bundle.js';
import type {Taf} from '../format/taf.js';
import {
  type RegisterRequest,
  RegisterRequestSchema,
  Registry,
} from '../../gen/taf/v1/registry_pb.js';
import {
  type SubmitRequest,
  SubmitRequestSchema,
  Tafs,
} from '../../gen/taf/v1/tafs_pb.js';
import {backend, broke, options, startOf} from '../../rpc/calls.js';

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
      const requests = submitRequests(job, project);
      const {id} = await backend(tafs.submit(requests, options(signal)));
      if (id === '') throw broke('submit gave no id');
      return id;
    },
    async register(name, taf, signal) {
      const requests = registerRequests(name, taf);
      await backend(registry.register(requests, options(signal)));
    },
    async unregister(name, signal) {
      await backend(registry.unregister({name}, options(signal)));
    },
  };
}

/**
 * What a submit of `job` sends: its start, then its TAF's archive, then its
 * call's.
 */
async function* submitRequests(
  job: TafJob,
  project: string | undefined,
): AsyncGenerator<SubmitRequest> {
  yield create(SubmitRequestSchema, {
    request: {case: 'start', value: startOf(job.agent, project)},
  });
  for await (const chunk of packTaf(job.taf)) {
    yield create(SubmitRequestSchema, {request: {case: 'taf', value: chunk}});
  }
  for await (const chunk of packCall(job)) {
    yield create(SubmitRequestSchema, {request: {case: 'call', value: chunk}});
  }
}

/** What a register of `taf` as `name` sends: the name, then its archive. */
async function* registerRequests(
  name: string,
  taf: Taf,
): AsyncGenerator<RegisterRequest> {
  yield create(RegisterRequestSchema, {request: {case: 'name', value: name}});
  for await (const chunk of packTaf(taf)) {
    yield create(RegisterRequestSchema, {request: {case: 'taf', value: chunk}});
  }
}
