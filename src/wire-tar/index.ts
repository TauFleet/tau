/**
 * `@sleepymug/tau/wire-tar`: calls and results as tar archives
 * (docs/spec/serialization.md), a format an adaptor and its backend may share;
 * nothing in the protocol asks for it. The tar codec they are written with is
 * here too, for other archives of the same restricted form.
 */
export {
  type Archive,
  ArchiveError,
  decodeCall,
  decodeResult,
  encodeCall,
  encodeResult,
  packCall,
  packResult,
  unpackCall,
  unpackResult,
} from './archive.js';
export type {EntryType} from '../transfer/content.js';
export {
  readTar,
  type TarEntry,
  type TarHeader,
  type WriteEntry,
  writeTar,
} from './tar.js';
