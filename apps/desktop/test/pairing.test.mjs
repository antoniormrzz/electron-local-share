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
      assert.match(r.headers.get('set-cookie'), /SameSite=Lax/i);
      cookies.push(r.headers.get('set-cookie').split(';')[0]);
    }
    assert.equal((await fetch(invite)).status, 403);
    const fresh = server.pairingUrl;
    const reopened = await fetch(invite, { redirect: 'manual', headers: { cookie: cookies[0] } });
    assert.equal(reopened.status, 303);
    assert.equal(reopened.headers.get('set-cookie'), null);
    assert.equal(server.pairingUrl, fresh);
    assert.equal(reopened.headers.get('x-frame-options'), 'DENY');
    const malformed = await fetch(server.url + '/api/document-lease', {
      method: 'POST',
      headers: { cookie: cookies[0], origin: server.url, 'content-type': 'application/json' },
      body: '{',
    });
    assert.equal(malformed.status, 400);
    const body = await malformed.text();
    assert(!body.includes(process.cwd()) && !body.includes('SyntaxError'));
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

test('two idle sockets receive current permissions, reconnect gets a snapshot, and reset closes them', async () => {
  const { WebSocket } = await import('ws');
  const { once } = await import('node:events');
  const temp = await testDirectory('live');
  const server = await startShare(temp, 0, temp, '127.0.0.1');
  async function pair() {
    const r = await fetch(server.pairingUrl, { redirect: 'manual' });
    return r.headers.get('set-cookie').split(';')[0];
  }
  async function connect(cookie) {
    const ws = new WebSocket(server.url.replace('http:', 'ws:') + '/events', {
      origin: server.url,
      headers: { cookie },
    });
    const [data] = await once(ws, 'message');
    return { ws, policy: JSON.parse(data).policy };
  }
  try {
    const c1 = await pair(),
      c2 = await pair();
    const a = await connect(c1),
      b = await connect(c2);
    assert.equal(a.policy.rename, false);
    const updates = Promise.all([once(a.ws, 'message'), once(b.ws, 'message')]);
    server.setPolicy({ rename: true, delete: false, hideDotfiles: true });
    for (const [data] of await updates) assert.equal(JSON.parse(data).policy.rename, true);
    a.ws.close();
    await once(a.ws, 'close');
    server.setPolicy({ rename: false, delete: true, hideDotfiles: true });
    const again = await connect(c1);
    assert.equal(again.policy.delete, true);
    const closed = Promise.all([once(again.ws, 'close'), once(b.ws, 'close')]);
    server.reset();
    await closed;
    await assert.rejects(connect(c1), /403/);
  } finally {
    await server.stop();
    await rm(temp, { recursive: true, force: true });
  }
});
test('network loss persists Automatic and closes only the listener whose address disappeared', async (t) => {
  const { chooseAdapter, reconcileNetwork } = await import('../src/main/network.ts');
  const { loadSettings } = await import('../src/main/settings.ts');
  const dir = await testDirectory('network');
  t.after(() => rm(dir, { recursive: true, force: true }));
  const wired = { name: 'en0', address: '127.0.0.1' },
    wifi = { name: 'en1', address: '192.0.2.2' };
  const server = await startShare(dir, 0, dir, wired.address);
  let running = true;
  const stop = async () => {
    await server.stop();
    running = false;
  };
  t.after(async () => {
    if (running) await stop();
  });
  const state = {
    settings: { folder: dir, port: 3220, adapter: wired.name, policy: { upload: true } },
    url: server.url,
    issue: null,
  };
  await reconcileNetwork(state, [wifi, wired], wired, stop, dir);
  assert(running);
  await reconcileNetwork(state, [wifi], wired, stop, dir);
  assert(!running);
  await assert.rejects(fetch(server.url));
  assert.equal(state.settings.adapter, '');
  assert.equal(state.settings.policy.upload, true);
  assert.equal((await loadSettings(dir, dir, dir)).settings.adapter, undefined);
  assert.deepEqual(chooseAdapter(wired.name, [wifi]), wifi);
  await reconcileNetwork(state, [wifi, wired], undefined, stop, dir);
  assert.equal(state.settings.adapter, '');
  state.settings.adapter = wifi.name;
  let stopped = false;
  await reconcileNetwork(
    state,
    [{ ...wifi, address: '192.0.2.9' }],
    wifi,
    async () => {
      stopped = true;
    },
    dir,
  );
  assert(stopped);
  assert.equal(state.settings.adapter, '');
  assert.throws(() => chooseAdapter('', []), /Connect/);
});
