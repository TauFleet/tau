/**
 * The setup, in `@sleepymug/tau`: the default client, which the `tau` command
 * runs on, and its parts: the config file, the state directory, and the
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
  defaultAdaptors,
  defaultClient,
  type Env,
  stateDir,
} from './defaults.js';
export {defaultRpcPlace} from './transport.js';
