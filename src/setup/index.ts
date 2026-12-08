/**
 * The setup, in `@sleepymug/tau`: the default client, which the `tau` command
 * runs on, and its parts: the config file, the state directory, and the wire
 * adaptors built into tau (docs/spec/client.md#the-default-client).
 */
export {type Config, configFile, loadConfig} from './config.js';
export {
  type DefaultClient,
  type DefaultClientOptions,
  defaultAdaptors,
  defaultClient,
  type Env,
  runsDir,
  stateDir,
} from './defaults.js';
