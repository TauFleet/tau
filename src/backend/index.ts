/**
 * `@sleepymug/tau/backend`: what a backend needs to check what it is sent,
 * and what it sends back (docs/spec/backend.md). It knows nothing of how a
 * call reaches the backend, how its files move, or how the agent runs.
 */
export {
  type Admitted,
  admitCall,
  type Collected,
  type Placed,
  placesUnder,
} from './backend.js';
