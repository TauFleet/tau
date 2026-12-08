import {registerHooks} from 'node:module';

/**
 * The hooks `tau exec` has its program run with, by `node --import`
 * (docs/spec/client.md#programs): an import of `@sleepymug/tau`, or of one of
 * its subpaths, is resolved as if this package imported itself, so it finds the
 * package the command is of, its exports and its own dependencies, wherever the
 * program is. Every other import resolves as it would.
 */

/** The package's name, as a program imports it. */
const PACKAGE = '@sleepymug/tau';

registerHooks({
  resolve(specifier, context, nextResolve) {
    return specifier === PACKAGE || specifier.startsWith(`${PACKAGE}/`)
      ? nextResolve(specifier, {...context, parentURL: import.meta.url})
      : nextResolve(specifier, context);
  },
});
