import {
  type Agent,
  type CallFile,
  type CallPaths,
  hasInput,
  type Job,
  type ResolvedCall,
  type Targets,
} from './model.js';
import {kindAt} from './paths.js';

/**
 * `call` of `agent`, resolved and checked, as a job for an adaptor
 * (docs/spec/protocol.md), and where the call wants its outputs.
 */
export function jobOf(
  agent: Agent,
  call: ResolvedCall,
): {job: Job; targets: Targets} {
  const files: Record<string, CallFile> = {};
  const inputs: Record<string, CallPaths> = {};
  const targets: Record<string, string> = {};
  for (const [name, file] of Object.entries(call.files)) {
    // None for a reference, or an `out` whose target is given later.
    const at = call.paths[name];
    if (file.mode !== 'in' && at !== undefined) targets[name] = at as string;
    if (!hasInput(file)) {
      files[name] = file;
      continue;
    }
    const kind = typeof at === 'string' ? kindAt(at) : 'dir';
    files[name] = {...file, kind};
    inputs[name] = at as CallPaths;
  }
  const envelope = {files, args: call.args};
  return {job: {agent: agent.name, envelope, inputs}, targets};
}
