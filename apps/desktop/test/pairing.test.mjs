import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { testDirectory } from '../../../scripts/test-workspace.mjs';
import { Pairings } from '../src/main/pairings.ts';
import { startShare } from '../src/main/share.ts';
test('one-use invites protect all resources and remembered cookies survive a root change until reset', async () => {
  const temp = await testDirectory('pairing');
  let server;
  try {
    const second = path.join(temp, 'second');
    await mkdir(second);
    await writeFile(path.join(temp, 'example.txt'), 'fixture');
    server = await startShare(temp, 0, temp, '127.0.0.1', new Pairings(temp));
    for (const route of [
      '/',
      '/icon.svg',
      '/files',
      '/api/filelist',
      '/api/file/example.txt',
      '/api/file/example.txt?download=1',
    ]) {
      for (const method of ['GET', 'HEAD']) {
        const r = await fetch(server.url + route, { method, headers: { Range: 'bytes=0-1' } });
        assert.equal(r.status, 403);
        assert.equal(await r.text(), '');
      }
    }
    const invite = server.pairingUrl;
    assert.equal((await fetch(invite, { headers: { Purpose: 'prefetch' } })).status, 403);
    const cookies = [];
    for (let i = 0; i < 2; i++) {
      const r = await fetch(server.pairingUrl, { redirect: 'manual' });
      assert.equal(r.status, 303);
      assert.equal(r.headers.get('location'), '/');
      cookies.push(r.headers.get('set-cookie').split(';')[0]);
    }
    assert.equal((await fetch(invite)).status, 403);
    await server.stop();
    server = await startShare(second, 0, temp, '127.0.0.1', new Pairings(temp));
    for (const cookie of cookies)
      assert.equal(
        (await fetch(server.url + '/api/filelist', { headers: { cookie, connection: 'close' } }))
          .status,
        200,
      );
    const unused = server.pairingUrl;
    server.reset();
    for (const cookie of cookies)
      assert.equal(
        (await fetch(server.url + '/api/filelist', { headers: { cookie, connection: 'close' } }))
          .status,
        403,
      );
    assert.equal((await fetch(unused)).status, 403);
  } finally {
    await server?.stop();
    await rm(temp, { recursive: true, force: true });
  }
});
