import type {Transport} from '@connectrpc/connect';
import type {WireAdaptor} from '../client/adaptor.js';
import {createRpcAdaptor} from './adaptor.js';

/**
 * The fleet wire adaptor (docs/spec/rpc.md#the-fleet-adaptor): the rpc
 * adaptor, its transport fleet's to its service `tau`, as fleet finds it, in
 * a box of fleet's or as a client of fleet's gateway. tau names no socket nor
 * path of fleet's: fleet's `@sleepymug/fleet-service-client` gives the
 * transport, loaded as the adaptor is first used, so that tau runs without
 * fleet, and fails this adaptor's runs alone.
 */

/** The fleet service tau's runs go to. */
export const FLEET_SERVICE = 'tau';

/** The fleet package that gives the transport. */
const FLEET_CLIENT = '@sleepymug/fleet-service-client';

/** What tau uses of {@link FLEET_CLIENT}. */
interface FleetClient {
  serviceTransport(name: string): Transport;
}

/** What the fleet adaptor tells the backend. */
export interface FleetOptions {
  /**
   * The caller's folder, absolute, such as its working directory, which the
   * backend may use, as for where it lists the run.
   */
  readonly project?: string;
}

/** The fleet wire adaptor, over fleet's transport to its service `tau`. */
export function createFleetAdaptor({project}: FleetOptions = {}): WireAdaptor {
  let made: Promise<WireAdaptor> | undefined;
  const adaptor = (): Promise<WireAdaptor> => {
    made ??= (async () => {
      let fleet: FleetClient;
      try {
        fleet = (await import(FLEET_CLIENT)) as FleetClient;
      } catch (error) {
        made = undefined;
        throw new Error(
          `the fleet adaptor needs ${FLEET_CLIENT}, which is not installed beside tau`,
          {cause: error},
        );
      }
      return createRpcAdaptor({
        transport: fleet.serviceTransport(FLEET_SERVICE),
        ...(project === undefined ? {} : {project}),
      });
    })();
    return made;
  };
  return {
    submit: async (job, signal) => (await adaptor()).submit(job, signal),
    status: async (id, signal) => (await adaptor()).status(id, signal),
    result: async (...args) => (await adaptor()).result(...args),
    trace: async (id, signal) => (await adaptor()).trace(id, signal),
    release: async id => (await adaptor()).release(id),
  };
}
