import os from 'node:os';
import path from 'node:path';
import type {Adaptor} from '../adaptor/index.js';
import {createClient, type TauClient} from '../client/client.js';
import {createFleetAdaptor} from '../fleet/index.js';
import {rpcTransport} from '../rpc/index.js';
import type {TafAdaptor} from '../taf/adaptor/index.js';
import {createDummyAdaptor} from '../taf/dummy/index.js';
import {createTafRpcAdaptor} from '../taf/rpc/index.js';
import {type Config, configFile, loadConfig} from './config.js';
import {defaultRpcPlace} from './transport.js';

/**
 * The default client (docs/spec/client.md#the-default-client): the client the
 * `tau` command runs on, its adaptors, and the one a verb goes through, each
 * as the environment and the config file say, or the defaults.
 */

/** An environment, such as `process.env`. */
export interface Env {
  readonly [name: string]: string | undefined;
}

/**
 * Where the client keeps its state, the dummy runner's: `$TAU_STATE_DIR`, or
 * `tau` in `$XDG_STATE_HOME`, or in `~/.local/state`.
 */
export function stateDir(env: Env): string {
  if (env.TAU_STATE_DIR) return env.TAU_STATE_DIR;
  return path.join(
    env.XDG_STATE_HOME || path.join(os.homedir(), '.local', 'state'),
    'tau',
  );
}

/**
 * The adaptors built into tau, each made here, none loaded by name: `dummy`,
 * its state in `state`; `fleet`, at fleet's services `tau` and `taf`, as fleet
 * finds them; and `rpc`, at the backend's socket and path, `$TAU_RPC_SOCKET`
 * and `$TAU_RPC_PATH`, or the config's; each telling the backend the caller's
 * folder, `cwd`.
 */
export function defaultAdaptors(
  state: string,
  env: Env,
  cwd: string,
  config: Config = {adaptors: {}},
): {readonly [name: string]: TafAdaptor} {
  const place = defaultRpcPlace(env) ?? config.adaptors.rpc;
  return {
    dummy: createDummyAdaptor({state: path.join(state, 'dummy')}),
    fleet: createFleetAdaptor({project: path.resolve(cwd)}),
    rpc:
      place === undefined
        ? nowhere
        : createTafRpcAdaptor({
            transport: rpcTransport(place),
            project: path.resolve(cwd),
          }),
  };
}

/** The rpc adaptor when nothing names where its backend is. */
const nowhere: TafAdaptor = (() => {
  const fail = (): Promise<never> =>
    Promise.reject(
      new Error(
        'the rpc adaptor has no backend: set $TAU_RPC_SOCKET, or adaptors.rpc.socket in the config',
      ),
    );
  return {
    agents: fail,
    describe: fail,
    submit: fail,
    submitTaf: fail,
    status: fail,
    result: fail,
    trace: fail,
    release: fail,
    runs: fail,
    register: fail,
    unregister: fail,
  };
})();

/**
 * What the default client is made of, each by default as the command has it.
 */
export interface DefaultClientOptions {
  /**
   * The adaptor a verb goes through; by default `$TAU_ADAPTOR`, or the
   * config's, or `dummy`.
   */
  readonly adaptor?: string;
  /**
   * The caller's folder, the backend's project; by default `process.cwd()`.
   */
  readonly cwd?: string;
  /** The environment; by default `process.env`. */
  readonly env?: Env;
  /** The adaptors, by name; by default {@link defaultAdaptors}. */
  readonly adaptors?: {readonly [name: string]: Adaptor | TafAdaptor};
}

/** The default client, and the adaptor its verbs go through by default. */
export interface DefaultClient extends TauClient {
  /** The adaptor a verb goes through when it names none. */
  readonly adaptor: string;
}

/**
 * The client the `tau` command runs on, as the environment and the config
 * file say: its config read from `$TAU_CONFIG`, or `tau/config.yaml` in
 * `$XDG_CONFIG_HOME`, or in `~/.config`, which fails, saying where and why, for
 * one that is not one.
 */
export async function defaultClient({
  adaptor,
  cwd = process.cwd(),
  env = process.env,
  adaptors,
}: DefaultClientOptions = {}): Promise<DefaultClient> {
  const config = await loadConfig(configFile(env));
  const chosen = adaptor ?? env.TAU_ADAPTOR ?? config.adaptor ?? 'dummy';
  const client = createClient({
    adaptors: adaptors ?? defaultAdaptors(stateDir(env), env, cwd, config),
    adaptor: chosen,
  });
  return {...client, adaptor: chosen};
}
