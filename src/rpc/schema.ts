import {create} from '@bufbuild/protobuf';
import {
  type FileDescriptorSet,
  FileDescriptorSetSchema,
} from '@bufbuild/protobuf/wkt';
import {descriptors as arunDescriptors} from '@sleepymug/arun/rpc';
import {descriptors} from '../gen/descriptors.js';

/**
 * The schema of all that `routes` serves, arun's and tau's, with their
 * comments, each file once, for a backend that registers it where it is read.
 */
export function routesDescriptors(): FileDescriptorSet {
  const files = new Map(
    [...arunDescriptors().file, ...descriptors().file].map(file => [
      file.name,
      file,
    ]),
  );
  return create(FileDescriptorSetSchema, {file: [...files.values()]});
}
