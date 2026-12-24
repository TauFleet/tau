/**
 * The setup, in `@sleepymug/tau`: the default clients, which the `tau` command
 * runs on, and their parts: the config file, the state directory, and the
 * adaptors built into tau (docs/spec/client.md#the-default-client).
 */
export {
  CONFIG_KEYS,
  type Config,
  configFile,
  loadConfig,
  parseConfig,
} from './config.js';
export {
  type DefaultClient,
  type DefaultClientOptions,
  type DefaultTafClient,
  type DefaultTafClientOptions,
  defaultAdaptors,
  defaultClient,
  defaultTafAdaptors,
  defaultTafClient,
  type Env,
  stateDir,
} from './defaults.js';
export {defaultRpcPlace} from './transport.js';
