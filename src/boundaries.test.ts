import assert from 'node:assert/strict';
import {readdirSync, readFileSync} from 'node:fs';
import path from 'node:path';
import {test} from 'node:test';
import {fileURLToPath} from 'node:url';

/**
 * The core's modules (docs/spec/protocol.md#modules), which a backend may use
 * alone: the API; the adaptor, the backend's helpers and the transfer helpers;
 * the tar codec; the adaptors built in; and the router.
 */
const CORE = [
  'api',
  'adaptor',
  'backend',
  'transfer',
  'wire-tar',
  'loopback',
  'rpc',
  'router',
] as const;

/**
 * Which modules each module may import, test helpers aside, by its folder in
 * src/, `.` the package's root, `gen/<name>` a package of generated code.
 *
 * The core's: the API none; the adaptor, the backend's helpers and the
 * transfer helpers the API alone, none of them another, so that neither a
 * client nor a backend knows how files move; the tar codec the transfer
 * helpers too; the adaptors built in, any of those, the rpc adaptor tau.v1's
 * generated code too; the router the API and the rpc adaptor's; and the client
 * the API and the adaptor alone, so that it knows nothing of how files move,
 * nor of TAFs.
 *
 * TAF's (docs/taf/index.md), each any of the core's too: the format none of
 * TAF's; the runner, the format; the TAF adaptor the format; the dummy adaptor
 * any of those; the rpc adaptor for TAFs the format and the TAF adaptor, and
 * taf.v1's generated code; and the TAF client tau's client, the format and the
 * TAF adaptor, so that it knows nothing of how a TAF runs.
 *
 * The setup's (docs/spec/protocol.md#modules), each any of the core's too: the
 * fleet adaptors, over the rpc adaptors; the setup, which puts the clients and
 * their adaptors together as the default clients; the command, on those; and
 * the root, the clients' and the setup's.
 */
const ALLOWED: Readonly<Record<string, readonly string[]>> = {
  api: [],
  adaptor: ['api'],
  backend: ['api'],
  transfer: ['api'],
  'wire-tar': ['api', 'transfer'],
  loopback: ['api', 'adaptor', 'backend', 'transfer', 'wire-tar'],
  rpc: ['api', 'adaptor', 'backend', 'transfer', 'wire-tar', 'gen/tau'],
  router: ['api', 'rpc'],
  client: ['api', 'adaptor'],

  taf: [...CORE, 'taf/format'],
  'taf/format': [...CORE],
  'taf/runner': [...CORE, 'taf/format'],
  'taf/adaptor': [...CORE, 'taf/format'],
  'taf/dummy': [...CORE, 'taf/format', 'taf/runner', 'taf/adaptor'],
  'taf/rpc': [...CORE, 'taf/format', 'taf/adaptor', 'gen/taf'],
  'taf/client': ['api', 'adaptor', 'client', 'taf/format', 'taf/adaptor'],

  fleet: [...CORE, 'taf/adaptor', 'taf/rpc'],
  setup: [
    ...CORE,
    'client',
    'taf/adaptor',
    'taf/client',
    'taf/dummy',
    'taf/rpc',
    'fleet',
  ],
  cli: [...CORE, 'client', 'taf/adaptor', 'taf/client', 'setup'],
  '.': [...CORE, 'client', 'taf/adaptor', 'taf/client', 'setup'],
};

/**
 * The layers, each importing only its own and those before it: the core, tau's
 * client in it, neither TAF's nor the setup's, so that it is used without TAFs;
 * TAF's the core's alone; and the setup any.
 */
const LAYERS = ['core', 'taf', 'setup'] as const;

function layerOf(module: string): (typeof LAYERS)[number] {
  if (module === 'taf' || module.startsWith('taf/') || module === 'gen/taf') {
    return 'taf';
  }
  if (['.', 'fleet', 'setup', 'cli'].includes(module)) {
    return 'setup';
  }
  return 'core';
}

// The sources, from the tests built into dist/.
const src = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
  'src',
);

/** The module of the source `file`, absolute: its folder, or its package's. */
function moduleOf(file: string): string {
  const folder = path.relative(src, path.dirname(file)).split(path.sep);
  return folder[0] === 'gen'
    ? folder.slice(0, 2).join('/')
    : folder.join('/') || '.';
}

/**
 * What each source in `folder`, tests and their helpers aside, imports by a
 * path relative to it.
 */
function importsIn(folder: string): Array<{file: string; specifier: string}> {
  const sources = readdirSync(folder).filter(
    name => name.endsWith('.ts') && !name.includes('.test.'),
  );
  return sources.flatMap(file => {
    const text = readFileSync(path.join(folder, file), 'utf8');
    const imports = text.matchAll(
      /^(?:import|export)[^;]*? from '(\.\.?\/[^']+)';$/gmu,
    );
    return [...imports].map(([, specifier]) => ({
      file,
      specifier: specifier as string,
    }));
  });
}

test('each module imports only what it may', () => {
  const problems: string[] = [];
  for (const [module, allowed] of Object.entries(ALLOWED)) {
    const folder = path.join(src, module);
    for (const {file, specifier} of importsIn(folder)) {
      const imported = moduleOf(path.resolve(folder, specifier));
      if (imported !== module && !allowed.includes(imported)) {
        problems.push(`${module}/${file} imports ${specifier}`);
      }
    }
  }
  assert.deepEqual(problems, []);
});

test('the modules keep the layers, and every folder of sources is a module', () => {
  const problems: string[] = [];
  for (const [module, allowed] of Object.entries(ALLOWED)) {
    const layer = LAYERS.indexOf(layerOf(module));
    for (const imported of allowed) {
      if (LAYERS.indexOf(layerOf(imported)) > layer) {
        problems.push(`${module} may import ${imported}`);
      }
    }
  }
  for (const entry of readdirSync(src, {recursive: true, encoding: 'utf8'})) {
    const module = moduleOf(path.join(src, entry));
    if (
      entry.endsWith('.ts') &&
      !module.startsWith('gen/') &&
      !(module in ALLOWED)
    ) {
      problems.push(`${entry} is in no module`);
    }
  }
  assert.deepEqual(problems, []);
});
