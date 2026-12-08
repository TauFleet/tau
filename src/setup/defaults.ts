import os from 'node:os';
import path from 'node:path';
import {createDummyAdaptor} from '../adaptors/dummy.js';
import type {WireAdaptor} from '../client/adaptor.js';
import {createClient, type TauClient} from '../client/client.js';
import type {RunStore} from '../client/store.js';
import {
  createFleetAdaptor,
  createRpcAdaptor,
  defaultRpcPlace,
  rpcTransport,
} from '../rpc/index.js';
import {type Config, configFile, loadConfig} from './config.js';

/**
 * The default client (docs/spec/client.md#the-default-client): the client the
 * `tau` command runs on, its adaptors, the one a run goes through, and its run
 * store, each as the environment and the config file say, or the defaults.
 */

/** An environment, such as `process.env`. */
export interface Env {
  readonly [name: string]: string | undefined;
}

/**
 * Where the client keeps its state, its runs and the dummy backend's:
 * `$TAU_STATE_DIR`, or `tau` in `$XDG_STATE_HOME`, or in `~/.local/state`.
 */
export function stateDir(env: Env): string {
  if (env.TAU_STATE_DIR) return env.TAU_STATE_DIR;
  return path.join(
    env.XDG_STATE_HOME || path.join(os.homedir(), '.local', 'state'),
    'tau',
  );
}

/**
 * Where the `tau` command keeps the runs `start` starts, in the state
 * directory, for any process to finish: `runs` in {@link stateDir}.
 */
export function runsDir(env: Env): string {
  return path.join(stateDir(env), 'runs');
}

/**
 * The wire adaptors built into tau, each made here, none loaded by name:
 * `dummy`, its spool in `state`; `rpc`, at the backend's socket and path,
 * `$TAU_RPC_SOCKET` and `$TAU_RPC_PATH`, or the config's; and `fleet`, at
 * fleet's service `tau`, as fleet finds it; each telling the backend the
 * caller's folder, `cwd`.
 */
export function defaultAdaptors(
  state: string,
  env: Env,
  cwd: string,
  config: Config = {adaptors: {}},
): {readonly [name: string]: WireAdaptor} {
  const place = defaultRpcPlace(env) ?? config.adaptors.rpc;
  return {
    dummy: createDummyAdaptor({spool: path.join(state, 'dummy')}),
    fleet: createFleetAdaptor({project: path.resolve(cwd)}),
    rpc:
      place === undefined
        ? nowhere
        : createRpcAdaptor({
            transport: rpcTransport(place),
            project: path.resolve(cwd),
          }),
  };
}

/** The rpc adaptor when nothing names where its backend is. */
const nowhere: WireAdaptor = (() => {
  const fail = (): Promise<never> =>
    Promise.reject(
      new Error(
        'the rpc adaptor has no backend: set $TAU_RPC_SOCKET, or adaptors.rpc.socket in the config',
      ),
    );
  return {
    submit: fail,
    status: fail,
    result: fail,
    trace: fail,
    release: fail,
  };
})();

/**
 * What the default client is made of, each by default as the command has it.
 */
export interface DefaultClientOptions {
  /**
   * The wire adaptor a run goes through; by default `$TAU_ADAPTOR`, or the
   * config's, or `dummy`.
   */
  readonly adaptor?: string;
  /**
   * The caller's folder, the rpc backend's project; by default `process.cwd()`.
   */
  readonly cwd?: string;
  /** The environment; by default `process.env`. */
  readonly env?: Env;
  /** The wire adaptors, by name; by default {@link defaultAdaptors}. */
  readonly adaptors?: {readonly [name: string]: WireAdaptor};
  /**
   * Where runs are kept; by default in memory, the program's own. The `tau`
   * command keeps the runs `start` starts in `fileRunStore(runsDir(env))`.
   */
  readonly runs?: RunStore;
}

/** The default client, and the wire adaptor its runs go through by default. */
export interface DefaultClient extends TauClient {
  /** The adaptor a run goes through when it names none. */
  readonly adaptor: string;
}

/**
 * The client the `tau` command runs on, as the environment and the config file
 * say: its config read from `$TAU_CONFIG`, or `tau/config.yaml` in
 * `$XDG_CONFIG_HOME`, or in `~/.config`, which fails, saying where and why, for
 * one that is not one.
 */
export async function defaultClient({
  adaptor,
  cwd = process.cwd(),
  env = process.env,
  adaptors,
  runs,
}: DefaultClientOptions = {}): Promise<DefaultClient> {
  const config = await loadConfig(configFile(env));
  const state = stateDir(env);
  const chosen = adaptor ?? env.TAU_ADAPTOR ?? config.adaptor ?? 'dummy';
  const client = createClient({
    adaptors: adaptors ?? defaultAdaptors(state, env, cwd, config),
    adaptor: chosen,
    ...(runs === undefined ? {} : {runs}),
  });
  return {...client, adaptor: chosen};
}
