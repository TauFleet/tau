import type {Transport} from '@connectrpc/connect';
import {createRpcAdaptor as createArunAdaptor} from '@sleepymug/arun/rpc';
import type {TafAdaptor} from '../adaptor/adaptor.js';
import {createRpcAdaptor} from './adaptor.js';

/**
 * The fleet adaptor (docs/spec/rpc.md#the-fleet-adaptor): the rpc adaptor's
 * verbs over fleet's transports, as fleet finds them, in a box of fleet's or
 * as a client of fleet's gateway: agents and runs to the gateway's service
 * {@link FLEET_ARUN_SERVICE}, arun's router in front of the arun backends the
 * caller reaches, and TAFs to the service {@link FLEET_TAF_SERVICE}, a
 * runner's, which the router has behind it by that name. tau names no socket
 * nor path of fleet's: fleet's `@sleepymug/fleet-service-client` gives the
 * transports, loaded as the adaptor is first used, so that tau runs without
 * fleet, and fails this adaptor's verbs alone.
 */

/**
 * The gateway's own service, which lists and runs the agents of every arun
 * backend.
 */
export const FLEET_ARUN_SERVICE = 'arun';

/**
 * The service of the runner of TAFs, by convention, which runs the TAFs a
 * call brings and keeps those registered with it; an arun backend too, which
 * {@link FLEET_ARUN_SERVICE} knows by this name.
 */
export const FLEET_TAF_SERVICE = 'taf';

/** The fleet package that gives the transports. */
const FLEET_CLIENT = '@sleepymug/fleet-service-client';

/** What tau uses of {@link FLEET_CLIENT}. */
interface FleetClient {
  serviceTransport(name: string): Transport;
}

/** What the fleet adaptor tells the backends. */
export interface FleetOptions {
  /**
   * The caller's folder, absolute, such as its working directory, which the
   * backend may use, as for where it lists the run.
   */
  readonly project?: string;
  /**
   * The transport to each service of fleet's, by its name, such as one a
   * program made itself for a gateway of its own; by default
   * {@link FLEET_CLIENT}'s `serviceTransport`.
   */
  readonly transport?: (service: string) => Transport;
}

/**
 * The fleet adaptor, over fleet's transports to its services
 * {@link FLEET_ARUN_SERVICE} and {@link FLEET_TAF_SERVICE}.
 */
export function createFleetAdaptor({
  project,
  transport,
}: FleetOptions = {}): TafAdaptor {
  let made: Promise<TafAdaptor> | undefined;
  const adaptor = (): Promise<TafAdaptor> => {
    made ??= (async () => {
      let fleet: FleetClient;
      if (transport !== undefined) {
        fleet = {serviceTransport: transport};
      } else {
        try {
          fleet = (await import(FLEET_CLIENT)) as FleetClient;
        } catch (error) {
          made = undefined;
          throw new Error(
            `the fleet adaptor needs ${FLEET_CLIENT}, which is not installed beside tau`,
            {cause: error},
          );
        }
      }
      const told = project === undefined ? {} : {project};
      const runner = createRpcAdaptor({
        transport: fleet.serviceTransport(FLEET_TAF_SERVICE),
        ...told,
      });
      return {
        ...createArunAdaptor({
          transport: fleet.serviceTransport(FLEET_ARUN_SERVICE),
          ...told,
        }),
        submitTaf: async (job, signal) =>
          `${FLEET_TAF_SERVICE}/${await runner.submitTaf(job, signal)}`,
        register: runner.register,
        unregister: runner.unregister,
      };
    })();
    return made;
  };
  return {
    agents: async signal => (await adaptor()).agents(signal),
    describe: async (name, signal) => (await adaptor()).describe(name, signal),
    submit: async (job, signal) => (await adaptor()).submit(job, signal),
    status: async (id, signal) => (await adaptor()).status(id, signal),
    result: async (...args) => (await adaptor()).result(...args),
    trace: async (id, signal) => (await adaptor()).trace(id, signal),
    release: async id => (await adaptor()).release(id),
    runs: async signal => (await adaptor()).runs(signal),
    submitTaf: async (job, signal) => (await adaptor()).submitTaf(job, signal),
    register: async (...args) => (await adaptor()).register(...args),
    unregister: async (name, signal) =>
      (await adaptor()).unregister(name, signal),
  };
}
