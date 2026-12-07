import assert from 'node:assert/strict';
import { mkdir, open, readdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { get } from 'node:http';
import { once } from 'node:events';
import test from 'node:test';
import sharp from 'sharp';
import { ImageDecoder, ImagePreviews } from '../src/main/image-previews.ts';
import { startShare } from '../src/main/share.ts';
import { testDirectory } from '../../../scripts/test-workspace.mjs';

test('five viewers coalesce work, bound the queue and skip abandoned previews', async () => {
  const queue = new ImagePreviews();
  const gate = Promise.withResolvers();
  let calls = 0;
  const tile = Buffer.alloc(4096);
  const generate = async () => {
    calls++;
    await gate.promise;
    return tile;
  };
  const get = (key) => queue.get(key, () => true, generate);
  const joined = Array.from({ length: 5 }, () => get('same photo'));
  const others = Array.from({ length: 10 }, (_, i) => get(String(i)));
  const abandoned = queue.get('offscreen', () => false, generate);
  assert.equal(get('full queue'), null);
  await Promise.resolve();
  assert.equal(calls, 1);
  gate.resolve();
  assert((await Promise.all([...joined, ...others])).every((result) => result === tile));
  assert.equal(await abandoned, null);
  assert.equal(await get('same photo'), tile);
  assert.equal(calls, 11);
  await queue.clear();
  await get('same photo');
  assert.equal(calls, 12);
});

test('the desktop evicts least recently used bytes and discards results from a cleared share', async () => {
  const queue = new ImagePreviews();
  const tile = Buffer.alloc(3 * 1024 * 1024);
  let calls = 0;
  const get = (key) =>
    queue.get(
      key,
      () => true,
      async () => {
        calls++;
        return tile;
      },
    );
  for (const key of ['a', 'b', 'a', 'c', 'a', 'b']) await get(key);
  assert.equal(calls, 4);
  const gate = Promise.withResolvers();
  const active = queue.get(
    'held',
    () => true,
    () => gate.promise,
  );
  const waiting = get('cancelled');
  await Promise.resolve();
  const draining = queue.clear();
  gate.resolve(tile);
  assert.equal(await active, null);
  assert.equal(await waiting, null);
  await draining;
  await get('held');
  assert.equal(calls, 5);
});

test('five paired sessions browse while the desktop serves small photo previews', async (t) => {
  const work = await testDirectory('image-previews');
  t.after(() => rm(work, { recursive: true, force: true }));
  const root = path.join(work, 'photos');
  await mkdir(root);
  const names = Array.from({ length: 5 }, (_, i) => 'photo-' + i + '.png');
  const bytes = await sharp({
    create: { width: 3000, height: 2000, channels: 3, background: 'orange' },
  })
    .png()
    .toBuffer();
  await Promise.all(names.map((name) => writeFile(path.join(root, name), bytes)));
  const server = await startShare(root, 0, work, '127.0.0.1');
  try {
    const cookies = [];
    for (let i = 0; i < names.length; i++) {
      const response = await fetch(server.pairingUrl, { redirect: 'manual' });
      cookies.push(response.headers.get('set-cookie').split(';')[0]);
    }
    assert.equal(new Set(cookies).size, 5);
    const list = async (cookie) => {
      const response = await fetch(server.url + '/api/filelist', { headers: { cookie } });
      assert.equal(response.status, 200);
      return response.json();
    };
    const entries = await list(cookies[0]);
    const url = (entry) => server.url + '/api/thumbnail/' + entry.url + '?version=' + entry.version;
    const read = async (entry, cookie) => {
      const response = await fetch(url(entry), { headers: { cookie } });
      assert.equal(response.status, 200);
      assert.equal(response.headers.get('content-type'), 'image/webp');
      return Buffer.from(await response.arrayBuffer());
    };
    let completed = 0;
    const started = performance.now();
    const allTiles = Promise.all(
      cookies.map(async (cookie, i) => {
        const tile = await read(entries[i], cookie);
        completed++;
        return tile;
      }),
    );
    const listingStart = performance.now();
    const listings = await Promise.all(cookies.map(list));
    const listingTime = Math.round(performance.now() - listingStart);
    const completedWhileBrowsing = completed;
    const tiles = await allTiles;
    t.diagnostic(
      'Five cold thumbnails: ' +
        Math.round(performance.now() - started) +
        ' ms. Five concurrent folder listings: ' +
        listingTime +
        ' ms.',
    );
    assert(completedWhileBrowsing < 5);
    assert(listings.every((listing) => listing.every((entry) => !entry.inUse)));
    const warm = await Promise.all(cookies.map((cookie) => read(entries[0], cookie)));
    assert(warm.every((tile) => tile.equals(tiles[0])));
    for (const tile of tiles) {
      const info = await sharp(tile).metadata();
      assert.deepEqual([info.format, info.width, info.height], ['webp', 80, 80]);
      assert(tile.byteLength < bytes.length / 10);
    }
    assert.deepEqual((await readdir(root)).sort(), names);
    const headers = { cookie: cookies[0] };
    assert.deepEqual(
      Buffer.from(
        await (await fetch(server.url + '/api/file/' + entries[0].url, { headers })).arrayBuffer(),
      ),
      bytes,
    );
    assert.equal((await fetch(url(entries[0]))).status, 403);
    await writeFile(path.join(root, entries[0].name), await sharp(bytes).negate().png().toBuffer());
    assert.equal((await fetch(url(entries[0]), { headers })).status, 409);
    const updated = (await list(cookies[0])).find((entry) => entry.name === entries[0].name);
    assert(!(await read(updated, cookies[0])).equals(tiles[0]));
    server.reset();
    // Reset closes every existing socket, so use a fresh TCP connection.
    const [denied] = await once(get(url(updated), { headers, agent: false }), 'response');
    assert.equal(denied.statusCode, 403);
    denied.resume();
  } finally {
    await server.stop();
  }
});

test('decoder previews supported raster formats and recovers after an unreadable file', async () => {
  const work = await testDirectory('image-formats');
  const script = path.resolve('apps/desktop/image-previews/worker.cjs');
  const decoder = new ImageDecoder();
  try {
    const file = path.join(work, 'source');
    async function render(bytes) {
      await writeFile(file, bytes);
      const handle = await open(file);
      try {
        return await decoder.render(script, handle, bytes.length);
      } finally {
        await handle.close();
      }
    }
    assert.equal(await render(Buffer.from('unreadable')), null);
    assert.equal(
      await render(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="80" height="80"/>')),
      null,
    );
    for (const format of ['jpeg', 'png', 'webp', 'gif', 'avif']) {
      const input = await sharp({
        create: { width: 160, height: 120, channels: 3, background: 'teal' },
      })
        .toFormat(format)
        .toBuffer();
      const tile = await render(input);
      assert(tile, format);
      const info = await sharp(tile).metadata();
      assert.deepEqual([info.format, info.width, info.height], ['webp', 80, 80]);
    }
  } finally {
    decoder.close();
    await rm(work, { recursive: true, force: true });
  }
});
