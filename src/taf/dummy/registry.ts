import {mkdir, mkdtemp, readdir, rename, rm} from 'node:fs/promises';
import path from 'node:path';
import {type Agent, AGENT_NAME} from '../../api/index.js';
import {notAgentName} from '../../api/model.js';
import {removeAll} from '../../transfer/index.js';
import {packTaf, unpackTaf} from '../format/bundle.js';
import {describeTaf, loadTaf, type Taf} from '../format/taf.js';

/**
 * The TAFs registered with the dummy runner, each in the directory of its name
 * in `dir`.
 */
export class Registry {
  constructor(private readonly dir: string) {}

  /** The agents they are, described, in the order of their names. */
  async agents(): Promise<Agent[]> {
    const files = await readdir(this.dir).catch(() => []);
    const names = files.filter(name => AGENT_NAME.test(name)).sort();
    return names.map(name => describeTaf(this.taf(name), name));
  }

  /** The TAF registered as `name`. */
  taf(name: string): Taf {
    try {
      return loadTaf(this.at(name));
    } catch (error) {
      throw new Error(`no agent ${name}`, {cause: error});
    }
  }

  /** Keep `taf` as `name`, whole, replacing what was. */
  async register(name: string, taf: Taf): Promise<void> {
    const at = this.at(name);
    await mkdir(this.dir, {recursive: true, mode: 0o700});
    const staged = await mkdtemp(path.join(this.dir, '.registering-'));
    try {
      await unpackTaf(packTaf(taf), path.join(staged, 'taf'));
      await rm(at, {recursive: true, force: true});
      await rename(path.join(staged, 'taf'), at);
    } finally {
      await removeAll(staged);
    }
  }

  async unregister(name: string): Promise<void> {
    // Throws for a name none is registered as.
    this.taf(name);
    await removeAll(this.at(name));
  }

  /** Where the TAF registered as `name` is. */
  private at(name: string): string {
    if (!AGENT_NAME.test(name)) {
      throw new Error(notAgentName(name));
    }
    return path.join(this.dir, name);
  }
}
