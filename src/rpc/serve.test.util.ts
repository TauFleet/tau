import assert from 'node:assert/strict';
import {mkdirSync, mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import {
  createServer,
  type Http2ServerRequest,
  type Http2ServerResponse,
  type ServerHttp2Session,
} from 'node:http2';
import os from 'node:os';
import path from 'node:path';
import {after} from 'node:test';
import {type Code, type ConnectRouter, ConnectError} from '@connectrpc/connect';
import {connectNodeAdapter} from '@connectrpc/connect-node';
import type {RpcPlace} from './transport.js';

/**
 * What the tests share of serving routes and of the files they serve: a
 * directory of the test's, files written in it, routes served over HTTP/2 on a
 * socket, and a backend's refusal as a caller sees it.
 */

/** A directory of the test's, made fresh, removed after the tests. */
export function testDir(prefix: string): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), prefix));
  after(() => rmSync(dir, {recursive: true, force: true}));
  return dir;
}

/**
 * Writes `files` under `root`, by their paths relative to it, and returns
 * `root`; a path ending in `/` is a directory.
 */
export function writeFiles(
  root: string,
  files: Readonly<Record<string, string>>,
): string {
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, file)), {recursive: true});
    if (file.endsWith('/')) {
      mkdirSync(path.join(root, file), {recursive: true});
    } else {
      writeFileSync(path.join(root, file), text);
    }
  }
  return root;
}

/**
 * `handler` served over HTTP/2 on the Unix socket `socket`, closed after the
 * tests.
 */
export async function serveHttp2(
  socket: string,
  handler: (request: Http2ServerRequest, response: Http2ServerResponse) => void,
): Promise<void> {
  const server = createServer(handler);
  const sessions = new Set<ServerHttp2Session>();
  server.on('session', session => {
    sessions.add(session);
    session.once('close', () => sessions.delete(session));
  });
  await new Promise<void>(resolve => server.listen(socket, resolve));
  after(
    () =>
      new Promise<void>(resolve => {
        // Its clients' sessions too, which Node 22's close waits for.
        for (const session of sessions) {
          session.close();
        }
        server.close(() => resolve());
      }),
  );
}

/**
 * `routes` served on the Unix socket `socket`, below `prefix`, if any, closed
 * after the tests; gives where a client reaches them.
 */
export async function serveRoutes(
  socket: string,
  routes: (router: ConnectRouter) => void,
  prefix = '',
): Promise<RpcPlace> {
  if (prefix === '') {
    await serveHttp2(socket, connectNodeAdapter({routes}));
    return {socket};
  }
  const handler = connectNodeAdapter({routes, requestPathPrefix: prefix});
  await serveHttp2(socket, handler);
  return {socket, path: prefix};
}

/**
 * `routes` served on the Unix socket `socket` until the function given back,
 * which ends it as a server killed ends, its connections and the calls on them
 * cut, its socket gone.
 */
export async function serveUntilCut(
  socket: string,
  routes: (router: ConnectRouter) => void,
): Promise<() => Promise<void>> {
  const server = createServer(connectNodeAdapter({routes}));
  const sessions = new Set<ServerHttp2Session>();
  server.on('session', session => sessions.add(session));
  await new Promise<void>(resolve => server.listen(socket, resolve));
  return () =>
    new Promise<void>(resolve => {
      server.close(() => resolve());
      for (const session of sessions) {
        session.destroy();
      }
    });
}

/**
 * Whether an error is the call's failure, `message`, or what matches it, as
 * the backend gave it, with its `code`.
 */
export function refused(message: string | RegExp, code: Code) {
  return (error: Error): boolean => {
    if (typeof message === 'string') {
      assert.equal(error.message, message);
    } else {
      assert.match(error.message, message);
    }
    assert.ok(error.cause instanceof ConnectError);
    assert.equal(error.cause.code, code);
    return true;
  };
}
