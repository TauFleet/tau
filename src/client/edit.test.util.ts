import {mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import path from 'node:path';
import type {Agent} from '../api/index.js';
import type {LoopbackAgent, LoopbackRun} from '../loopback/index.js';
import {writeFiles} from '../rpc/serve.test.util.js';

/**
 * What the clients' tests share: an agent that edits a site, its call, and the
 * caller's folder it is called in.
 */

/**
 * The caller's folder `dir`, made: a site, its rules, a text to shout, and
 * somewhere for the outputs.
 */
export function homeAt(dir: string): string {
  return writeFiles(dir, {
    'site/index.md': 'old\n',
    'site/kept.md': 'kept\n',
    'style.md': 'rules\n',
    'text.txt': 'hello\n',
    'out/': '',
  });
}

export const EDIT: Agent = {
  name: 'edit',
  description: 'Edits a site by its rules.',
  files: {
    site: {kind: 'dir', mode: 'replace', description: 'The site.'},
    rules: {kind: 'file', mode: 'in', description: 'How.'},
    report: {kind: 'file', mode: 'out', description: 'What changed.'},
    pages: {kind: 'dir', mode: 'out', description: 'New pages.'},
    extras: {mode: 'in', description: 'Anything else to read.'},
  },
  args: {
    type: 'object',
    properties: {tone: {type: 'string', description: 'How it reads.'}},
    required: ['tone'],
  },
};

export const CALL: {
  files: Record<string, string | string[]>;
  args: {tone: string};
} = {
  files: {
    site: 'site',
    rules: 'style.md',
    report: 'out/report.md',
    pages: 'out/pages',
    extras: ['style.md', 'site/kept.md'],
  },
  args: {tone: 'dry, as ${rules} says,'},
};

/**
 * An agent that edits the site, writes the report and a page, and records each
 * run it is given.
 */
export function editor(seen: LoopbackRun[] = []): LoopbackAgent {
  return {
    agent: EDIT,
    async run(run) {
      seen.push(run);
      const at = (name: string) => run.placed.places[name] as string;
      writeFileSync(path.join(at('site'), 'index.md'), 'new\n');
      mkdirSync(path.join(at('site'), 'new'));
      writeFileSync(path.join(at('site'), 'new', 'page.md'), 'page\n');
      writeFileSync(
        at('report'),
        `rules: ${readFileSync(at('rules'), 'utf8')}`,
      );
      mkdirSync(at('pages'));
      writeFileSync(path.join(at('pages'), 'a.md'), 'a\n');
      run.trace({type: 'edited'});
      return {ok: true, text: 'Done.'};
    },
  };
}
