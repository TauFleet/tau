import assert from 'node:assert/strict';
import {readdirSync, readFileSync} from 'node:fs';
import path from 'node:path';
import {test} from 'node:test';
import {fileURLToPath} from 'node:url';

/**
 * Which modules each module may import, besides arun's, test helpers aside
 * (docs/spec/client.md#modules): the format none; the runner, the format; the
 * adaptor the format; the client the format and the adaptor, so that it knows
 * nothing of how files move; the adaptors built in, any of those, the rpc
 * adaptor its generated code too; the setup, which puts the client and its
 * adaptors together as the default client; and the command, on the default
 * client.
 */
const ALLOWED: Readonly<Record<string, readonly string[]>> = {
  format: [],
  runner: ['format'],
  adaptor: ['format'],
  client: ['format', 'adaptor'],
  adaptors: ['format', 'runner', 'adaptor'],
  rpc: ['format', 'adaptor', 'gen'],
  setup: ['format', 'adaptor', 'client', 'adaptors', 'rpc'],
  cli: ['format', 'adaptor', 'client', 'setup'],
};

test('each module imports only what it may', () => {
  // The sources, from the tests built into dist/.
  const src = path.join(
    path.dirname(fileURLToPath(import.meta.url)),
    '..',
    'src',
  );
  const problems: string[] = [];
  for (const [module, allowed] of Object.entries(ALLOWED)) {
    for (const file of readdirSync(path.join(src, module)).filter(
      name => name.endsWith('.ts') && !name.includes('.test.'),
    )) {
      const text = readFileSync(path.join(src, module, file), 'utf8');
      for (const [, specifier] of text.matchAll(
        /^(?:import|export)[^;]*? from '(\.\.?\/[^']+)';$/gmu,
      )) {
        const [top] = path
          .relative(src, path.resolve(src, module, specifier as string))
          .split(path.sep);
        if (top !== module && !allowed.includes(top as string)) {
          problems.push(`${module}/${file} imports ${specifier}`);
        }
      }
    }
  }
  assert.deepEqual(problems, []);
});
