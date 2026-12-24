import type {Transport} from '@connectrpc/connect';
import type {Adaptor} from '../adaptor/index.js';
import {createRpcAdaptor, type RpcOptions} from '../rpc/index.js';
import type {TafAdaptor} from '../taf/adaptor/index.js';
import {createTafRpcAdaptor} from '../taf/rpc/index.js';

/**
 * The fleet adaptor (docs/spec/client.md#the-fleet-adaptor): the rpc adaptor
 * over fleet's transports, as fleet finds them, in a box of fleet's or as a
 * client of fleet's gateway, to the gateway's service
 * {@link FLEET_TAU_SERVICE}, tau's router in front of the tau backends the
 * caller reaches; and its TAF adaptor, the rpc one for TAFs, to the service
 * {@link FLEET_TAF_SERVICE}, a runner's, which the router has behind it by that
 * name. tau names no socket nor path of fleet's: fleet's
 * `@sleepymug/fleet-service-client` gives the transports, loaded as an adaptor
 * is first used, so that tau runs without fleet, and fails these adaptors'
 * verbs alone.
 */

/**
 * The gateway's own service, which lists and runs the agents of every tau
 * backend.
 */
export const FLEET_TAU_SERVICE = 'tau';

/**
 * The service of the runner of TAFs, by convention, which runs the TAFs a
 * call brings and keeps those registered with it; a tau backend too, which
 * {@link FLEET_TAU_SERVICE} knows by this name.
 */
export const FLEET_TAF_SERVICE = 'taf';

/**
 * What fleet's gateway gives a box holding the call of its service
 * {@link FLEET_TAU_SERVICE}, whose client tau's package is: the box's
 * environment, which makes the default client's adaptor `fleet`; what the
 * package's command does; and how a program uses the package, for the box's
 * README.
 */
export interface FleetBoxClient {
  readonly env: Readonly<Record<string, string>>;
  readonly commands: Readonly<Record<string, string>>;
  readonly client: string;
}

/** tau, as the client of fleet's service {@link FLEET_TAU_SERVICE} in a box. */
export const FLEET_BOX_CLIENT: FleetBoxClient = {
  env: {TAU_ADAPTOR: 'fleet'},
  commands: {
    tau:
      'Calls an agent and waits for it, `tau run <agent> name=value name:=json …`, the agent by its name, as `tau agents` ' +
      'lists them, or a TAF by its directory, such as `./plan-trip`, run by the service `taf`, a pair for each file and ' +
      'arg, as `tau usage <agent>` shows them, printing its result as JSON; or starts it, `tau start`, so that several ' +
      'run at once, for `tau finish <id> name=path …`, given where the outputs go; `tau register <dir>` keeps a TAF as ' +
      'an agent of `taf`, by its name; `tau exec <script>` runs a script on its SDK; `tau --help` says the rest.',
  },
  client:
    '`defaultClient()` calls agents, as the `tau` command does, in a script written for the task at hand that ' +
    '`tau exec <script>` runs: `const tau = await defaultClient(); await tau.run(agent, call)` runs one and waits, ' +
    'giving its result, `{ result, ok, text, failure }`, the agent by its name; `start` gives a run, whose `finish` ' +
    'and `release` let several run at once. `defaultTafClient()` does the same with TAFs, each by its directory: ' +
    '`const tafs = await defaultTafClient(); await tafs.run("./plan-trip", call)`. ' +
    "What a TAF's call is, and what a run promises: " +
    "TAF.md, at the package's root.",
};

/** The fleet package that gives the transports. */
const FLEET_CLIENT = '@sleepymug/fleet-service-client';

/** What tau uses of {@link FLEET_CLIENT}. */
interface FleetClient {
  serviceTransport(name: string): Transport;
}

/** What the fleet adaptors tell the backends. */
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

/** The transport to fleet's service `service`, as fleet's package gives it. */
async function fleetTransport(service: string): Promise<Transport> {
  let fleet: FleetClient;
  try {
    fleet = (await import(FLEET_CLIENT)) as FleetClient;
  } catch (error) {
    throw new Error(
      `the fleet adaptor needs ${FLEET_CLIENT}, which is not installed beside tau`,
      {cause: error},
    );
  }
  return fleet.serviceTransport(service);
}

/**
 * What calls a verb of the rpc adaptor `make` makes over the transport to
 * fleet's service `service`, made as a verb is first called, and again once it
 * could not be.
 */
function lazily<T>(
  service: string,
  {project, transport}: FleetOptions,
  make: (options: RpcOptions) => T,
): <R>(verb: (adaptor: T) => Promise<R>) => Promise<R> {
  const transportTo = async (): Promise<Transport> =>
    transport === undefined ? fleetTransport(service) : transport(service);
  const makeOver = (to: Transport): T =>
    make(project === undefined ? {transport: to} : {transport: to, project});
  let made: Promise<T> | undefined;
  return async verb => {
    made ??= transportTo().then(makeOver, (error: unknown) => {
      made = undefined;
      throw error;
    });
    return verb(await made);
  };
}

/** The fleet adaptor, to fleet's service {@link FLEET_TAU_SERVICE}. */
export function createFleetAdaptor(options: FleetOptions = {}): Adaptor {
  const call = lazily(FLEET_TAU_SERVICE, options, createRpcAdaptor);
  return {
    agents: signal => call(rpc => rpc.agents(signal)),
    describe: (name, signal) => call(rpc => rpc.describe(name, signal)),
    submit: (job, signal) => call(rpc => rpc.submit(job, signal)),
    status: (id, signal) => call(rpc => rpc.status(id, signal)),
    result: (...args) => call(rpc => rpc.result(...args)),
    trace: (id, signal) => call(rpc => rpc.trace(id, signal)),
    release: id => call(rpc => rpc.release(id)),
    runs: signal => call(rpc => rpc.runs(signal)),
  };
}

/**
 * The fleet adaptor's TAF adaptor, to fleet's service
 * {@link FLEET_TAF_SERVICE}, whose runs {@link FLEET_TAU_SERVICE} knows, as any
 * service's, by its name and their ids there.
 */
export function createFleetTafAdaptor(options: FleetOptions = {}): TafAdaptor {
  const call = lazily(FLEET_TAF_SERVICE, options, createTafRpcAdaptor);
  return {
    submitTaf: async (job, signal) => {
      const id = await call(rpc => rpc.submitTaf(job, signal));
      return `${FLEET_TAF_SERVICE}/${id}`;
    },
    register: (...args) => call(rpc => rpc.register(...args)),
    unregister: (name, signal) => call(rpc => rpc.unregister(name, signal)),
  };
}
