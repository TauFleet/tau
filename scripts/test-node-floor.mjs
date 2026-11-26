#!/usr/bin/env node
// Runs tau's tests on the oldest Node it runs on, the floor its engines
// says, in Docker's node:<floor>-slim, as the user running this, in a UTF-8
// locale, the repository mounted read-only at its own path, and the folder
// its dependencies are installed in, if another: the built tests, which
// `pnpm build` makes, since tau runs in boxes too.
import {spawnSync} from 'node:child_process';
import {readFileSync, realpathSync} from 'node:fs';
import {join} from 'node:path';

const root = join(import.meta.dirname, '..');
const range = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
  .engines.node;
const floor = /^>=\s*(\d+(?:\.\d+){0,2})$/u.exec(range)?.[1];
if (floor === undefined) {
  throw new Error(`tau's engines.node is not >=<version>: ${range}`);
}
const version = [...floor.split('.'), '0', '0'].slice(0, 3).join('.');
const image = `node:${version}-slim`;
// Where pnpm keeps the dependencies: below the repository, or the root of a
// workspace it is a part of.
const installed = realpathSync(
  join(root, 'node_modules/@bufbuild/protobuf'),
).split('/node_modules/.pnpm/')[0];
const volumes = [
  root,
  ...(installed === root || installed.startsWith(`${root}/`)
    ? []
    : [installed]),
].flatMap(dir => ['--volume', `${dir}:${dir}:ro`]);
console.log(`== tau on ${image}`);
const {status} = spawnSync(
  'docker',
  [
    'run',
    '--rm',
    '--user',
    `${process.getuid()}:${process.getgid()}`,
    // So that a system tar, which a test reads, lists names as they are.
    '--env',
    'LC_ALL=C.UTF-8',
    ...volumes,
    '--workdir',
    root,
    image,
    'node',
    '--test',
    '--test-reporter=dot',
    'dist/**/*.test.js',
  ],
  {stdio: 'inherit'},
);
process.exitCode = status === 0 ? 0 : 1;
