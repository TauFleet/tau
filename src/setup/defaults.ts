import os from 'node:os';
import path from 'node:path';
import type {Adaptor} from '../adaptor/index.js';
import {createClient, type TauClient} from '../client/client.js';
import {createFleetAdaptor, createFleetTafAdaptor} from '../fleet/index.js';
import {createRpcAdaptor, rpcTransport} from '../rpc/index.js';
import type {TafAdaptor} from '../taf/adaptor/index.js';
import {createTafClient, type TafClient} from '../taf/client/index.js';
import {createDummyAdaptor} from '../taf/dummy/index.js';
import {createTafRpcAdaptor} from '../taf/rpc/index.js';
import {type Config, configFile, loadConfig} from './config.js';
import {defaultRpcPlace} from './transport.js';

/**
 * The default clients (docs/spec/client.md#the-default-client): the client and
 * the TAF client the `tau` command runs on, their adaptors, and the one a verb
 * goes through, each as the environment and the config file say, or the
 * defaults.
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

/** The names of the adaptors built into tau. */
export const DEFAULT_ADAPTORS = ['dummy', 'fleet', 'rpc'] as const;

/**
 * The adaptors built into tau, each made here, none loaded by name: `dummy`,
 * its state in `state`; `fleet`, at fleet's service `tau`, as fleet finds it;
 * and `rpc`, at the backend's socket and path, `$TAU_RPC_SOCKET`
 * and `$TAU_RPC_PATH`, or the config's; each telling the backend the caller's
 * folder, `cwd`.
 */
export function defaultAdaptors(
  state: string,
  env: Env,
  cwd: string,
  config: Config = {adaptors: {}},
): {readonly [name: string]: Adaptor} {
  const place = defaultRpcPlace(env) ?? config.adaptors.rpc;
  const adaptors: {
    readonly [name in (typeof DEFAULT_ADAPTORS)[number]]: Adaptor;
  } = {
    dummy: createDummyAdaptor({state: path.join(state, 'dummy')}),
    fleet: createFleetAdaptor({project: path.resolve(cwd)}),
    rpc:
      place === undefined
        ? nowhere
        : createRpcAdaptor({
            transport: rpcTransport(place),
            project: path.resolve(cwd),
          }),
  };
  return adaptors;
}

/**
 * The TAF adaptors built into tau, each to the backend of the adaptor
 * {@link defaultAdaptors} gives by its name: `dummy`'s runner; fleet's service
 * `taf`; and `rpc`'s backend.
 */
export function defaultTafAdaptors(
  state: string,
  env: Env,
  cwd: string,
  config: Config = {adaptors: {}},
): {readonly [name: string]: TafAdaptor} {
  const place = defaultRpcPlace(env) ?? config.adaptors.rpc;
  return {
    dummy: createDummyAdaptor({state: path.join(state, 'dummy')}),
    fleet: createFleetTafAdaptor({project: path.resolve(cwd)}),
    rpc:
      place === undefined
        ? nowhere
        : createTafRpcAdaptor({
            transport: rpcTransport(place),
            project: path.resolve(cwd),
          }),
  };
}

/** The rpc adaptors when nothing names where their backend is. */
const nowhere: Adaptor & TafAdaptor = (() => {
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
  readonly adaptors?: {readonly [name: string]: Adaptor};
}

/** What the default TAF client is made of, beside its client's. */
export interface DefaultTafClientOptions extends DefaultClientOptions {
  /**
   * The TAF adaptors, by the names of the adaptors to the same backends; by
   * default {@link defaultTafAdaptors}, or, for `adaptors` given, none.
   */
  readonly tafAdaptors?: {readonly [name: string]: TafAdaptor};
}

/** The default client, and the adaptor its verbs go through by default. */
export interface DefaultClient extends TauClient {
  /** The adaptor a verb goes through when it names none. */
  readonly adaptor: string;
}

/** The default TAF client, and the adaptor its verbs go through by default. */
export interface DefaultTafClient extends TafClient {
  /** The adaptor a verb goes through when it names none. */
  readonly adaptor: string;
}

/**
 * The client the `tau` command runs on, as the environment and the config
 * file say: its config read from `$TAU_CONFIG`, or `tau/config.yaml` in
 * `$XDG_CONFIG_HOME`, or in `~/.config`, which fails, saying where and why, for
 * one that is not one.
 */
export async function defaultClient(
  options: DefaultClientOptions = {},
): Promise<DefaultClient> {
  return clientOf(await chosenOf(options), options);
}

/**
 * The TAF client the `tau` command runs on, on the {@link defaultClient} of the
 * same options, as the environment and the config file say.
 */
export async function defaultTafClient(
  options: DefaultTafClientOptions = {},
): Promise<DefaultTafClient> {
  const chosen = await chosenOf(options);
  const {adaptor, config, cwd, env} = chosen;
  const tafs = createTafClient({
    client: clientOf(chosen, options),
    adaptors:
      options.tafAdaptors ??
      (options.adaptors === undefined
        ? defaultTafAdaptors(stateDir(env), env, cwd, config)
        : {}),
    adaptor,
  });
  return {...tafs, adaptor};
}

/** What `options`, the environment and the config file say. */
interface Chosen {
  readonly adaptor: string;
  readonly config: Config;
  readonly cwd: string;
  readonly env: Env;
}

async function chosenOf({
  adaptor,
  cwd = process.cwd(),
  env = process.env,
}: DefaultClientOptions): Promise<Chosen> {
  const config = await loadConfig(configFile(env));
  return {
    adaptor: adaptor ?? env.TAU_ADAPTOR ?? config.adaptor ?? 'dummy',
    config,
    cwd,
    env,
  };
}

function clientOf(
  {adaptor, config, cwd, env}: Chosen,
  {adaptors}: DefaultClientOptions,
): DefaultClient {
  const client = createClient({
    adaptors: adaptors ?? defaultAdaptors(stateDir(env), env, cwd, config),
    adaptor,
  });
  return {...client, adaptor};
}
