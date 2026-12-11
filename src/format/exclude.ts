import path from 'node:path';

/**
 * What never goes with a TAU, whatever its `exclude` says
 * (docs/spec/directory.md).
 */
export const AUTHOR_DIR = '.tau';

/**
 * Whether a path in a TAU, relative to its directory and `/`-separated, is left
 * out of what goes with the TAU, as `exclude`'s patterns say
 * (docs/spec/metadata.md): it, or a directory it is in, matches one, or is
 * `.tau/`.
 */
export function excluder(
  patterns: readonly string[],
): (file: string) => boolean {
  const all = [AUTHOR_DIR, ...patterns];
  return file => {
    const parts = file.split('/');
    for (let end = 1; end <= parts.length; end++) {
      const at = parts.slice(0, end).join('/');
      if (all.some(pattern => path.posix.matchesGlob(at, pattern))) return true;
    }
    return false;
  };
}
