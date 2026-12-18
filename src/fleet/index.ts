/**
 * `@sleepymug/tau/fleet`: the fleet adaptor
 * (docs/spec/client.md#the-fleet-adaptor), the rpc adaptors' verbs over fleet's
 * transports to its services {@link FLEET_TAU_SERVICE}, the gateway's router,
 * and {@link FLEET_TAF_SERVICE}, a runner of TAFs; and what the gateway gives a
 * box of tau, its service's client, {@link FLEET_BOX_CLIENT}.
 */
export {
  createFleetAdaptor,
  FLEET_BOX_CLIENT,
  type FleetBoxClient,
  FLEET_TAF_SERVICE,
  FLEET_TAU_SERVICE,
  type FleetOptions,
} from './fleet.js';
