import {create} from '@bufbuild/protobuf';
import {
  type FileDescriptorSet,
  FileDescriptorSetSchema,
} from '@bufbuild/protobuf/wkt';
import {descriptors as tauDescriptors} from '../../rpc/index.js';
import {descriptors} from '../../gen/taf/descriptors.js';

/**
 * The schema of all that `routes` serves, tau's and TAF's, with their
 * comments, each file once, for a backend that registers it where it is read.
 */
export function routesDescriptors(): FileDescriptorSet {
  const files = new Map(
    [...tauDescriptors().file, ...descriptors().file].map(file => [
      file.name,
      file,
    ]),
  );
  return create(FileDescriptorSetSchema, {file: [...files.values()]});
}
