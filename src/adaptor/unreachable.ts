/**
 * What an adaptor's verb throws when its backend cannot be reached, as while it
 * restarts (docs/spec/protocol.md#a-runs-life): it says nothing of the run, so
 * the verb may be asked again, but for `submit`, which the backend may have
 * taken.
 */
export class BackendUnreachable extends Error {
  override readonly name = 'BackendUnreachable';
}
