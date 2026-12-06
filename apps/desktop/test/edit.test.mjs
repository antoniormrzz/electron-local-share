import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile, rm, rename, symlink, truncate } from 'node:fs/promises';
import path from 'node:path';
import { once } from 'node:events';
import { get } from 'node:http';
import { WebSocket } from 'ws';
import test from 'node:test';
import { startShare } from '../src/main/share.ts';
import { defaultPolicy, portableName } from '../../../libs/protocol/src/index.ts';
import { testDirectory } from '../../../scripts/test-workspace.mjs';

async function fixture(t, prepare) {
  const work = await testDirectory('edits');
  const root = path.join(work, 'share');
  await mkdir(path.join(root, 'album'), { recursive: true });
  await writeFile(path.join(root, 'album', 'sample.txt'), 'sample');
  await writeFile(path.join(work, 'sentinel'), 'keep');
  await prepare?.(root);
  const assets = path.join(work, 'viewer');
  await mkdir(assets);
  const server = await startShare(root, 0, assets, '127.0.0.1');
  t.after(async () => {
    await server.stop();
    await rm(work, { recursive: true, force: true });
  });
  const cookie = (await fetch(server.pairingUrl, { redirect: 'manual' })).headers
    .get('set-cookie')
    .split(';')[0];
  const list = async (dir = 'album') =>
    (
      await fetch(server.url + '/api/filelist?dir=' + encodeURIComponent(dir), {
        headers: { cookie },
      })
    ).json();
  const edit = async (action, entry, details = {}, origin = server.url) =>
    fetch(server.url + '/api/' + action, {
      method: 'POST',
      headers: { cookie, origin, 'content-type': 'application/json' },
      body: JSON.stringify({ relative: entry.relative, version: entry.version, ...details }),
    });
  return { work, root, server, list, edit, cookie };
}
test('portable filename and length limits', () => {
  for (const value of [
    '',
    '.',
    '..',
    'a/b',
    'a\\b',
    'c:',
    'CON',
    'NUL .txt',
    'LPT².txt',
    'a.',
    'a ',
    'x'.repeat(256),
    'é'.repeat(128),
    '\uD800',
  ])
    assert.equal(portableName(value), false, value);
  for (const value of ['Home 01.mp4', '🎵.txt', 'é'.repeat(127), 'x'.repeat(255)])
    assert.equal(portableName(value), true, value);
});
test('rename checks live permission, origin, version and destination atomically', async (t) => {
  const f = await fixture(t);
  const [entry] = await f.list();
  const rename = (name, origin) => f.edit('rename', entry, { name }, origin);
  assert.equal((await rename('moved')).status, 403);
  f.server.setPolicy({ ...defaultPolicy, rename: true });
  assert.equal((await rename('moved', 'http://unrelated.invalid')).status, 403);
  for (const name of ['../move', 'CON', 'unavailable.', '.hidden'])
    assert.equal((await rename(name)).status, 400);
  await writeFile(path.join(f.root, 'album', 'taken'), 'keep');
  assert.equal((await rename('taken')).status, 409);
  assert.equal(await readFile(path.join(f.root, 'album', 'taken'), 'utf8'), 'keep');
  const responses = await Promise.all([rename('renamed café.txt'), rename('other')]);
  assert.deepEqual(responses.map((r) => r.status).sort(), [204, 409]);
  await writeFile(path.join(f.root, 'album', 'sample.txt'), 'replacement');
  assert.equal((await rename('later')).status, 409);
  assert.equal(await readFile(path.join(f.root, 'album', 'sample.txt'), 'utf8'), 'replacement');
  assert.equal(await readFile(path.join(f.work, 'sentinel'), 'utf8'), 'keep');
});
test('delete requires the current permission and entry, and preserves directories and replacement files', async (t) => {
  const f = await fixture(t);
  const [entry] = await f.list();
  assert.equal((await f.edit('delete', entry)).status, 403);
  f.server.setPolicy({ ...defaultPolicy, delete: true });
  assert.equal((await f.edit('rename', entry, { name: 'other' })).status, 403);
  assert.equal((await f.edit('delete', entry, {}, 'http://unrelated.invalid')).status, 403);
  const [folder] = await f.list('');
  assert.equal((await f.edit('delete', folder)).status, 409);
  const statuses = await Promise.all([f.edit('delete', entry), f.edit('delete', entry)]);
  assert.deepEqual(statuses.map((r) => r.status).sort(), [204, 409]);
  await writeFile(path.join(f.root, 'album', 'sample.txt'), 'replacement');
  assert.equal((await f.edit('delete', entry)).status, 409);
  assert.equal(await readFile(path.join(f.root, 'album', 'sample.txt'), 'utf8'), 'replacement');
});
test('deleting a shortcut removes only the entry and preserves the outside sentinel', async (t) => {
  const f = await fixture(t);
  f.server.setPolicy({ ...defaultPolicy, delete: true });
  const album = path.join(f.root, 'album');
  await writeFile(path.join(album, 'desktop.lnk'), 'fixture shortcut');
  await symlink(
    f.work,
    path.join(album, 'linked directory'),
    process.platform === 'win32' ? 'junction' : 'dir',
  );
  if (process.platform !== 'win32') {
    await symlink(path.join(f.work, 'sentinel'), path.join(album, 'linked file'));
    await symlink(path.join(f.work, 'missing'), path.join(album, 'broken link'));
  }
  for (const entry of (await f.list()).filter((e) => e.kind === 'link')) {
    assert.equal((await f.edit('delete', entry)).status, 204, entry.name);
    assert.equal(await readFile(path.join(f.work, 'sentinel'), 'utf8'), 'keep');
  }
  assert.deepEqual(
    (await f.list()).map((e) => e.name),
    ['sample.txt'],
  );
});
test('a replaced parent cannot redirect a browser operation', async (t) => {
  const f = await fixture(t);
  const [entry] = await f.list();
  f.server.setPolicy({ ...defaultPolicy, delete: true, rename: true });
  await writeFile(path.join(f.work, 'sample.txt'), 'outside');
  await rename(path.join(f.root, 'album'), path.join(f.root, 'saved'));
  await symlink(
    f.work,
    path.join(f.root, 'album'),
    process.platform === 'win32' ? 'junction' : 'dir',
  );
  for (const action of ['rename', 'delete'])
    assert.equal((await f.edit(action, entry, { name: 'another.txt' })).status, 409);
  assert.equal(await readFile(path.join(f.work, 'sample.txt'), 'utf8'), 'outside');
  assert.equal(await readFile(path.join(f.root, 'saved', 'sample.txt'), 'utf8'), 'sample');
});

test('playback protects an entry between range requests until the last player disconnects', async (t) => {
  const f = await fixture(t);
  f.server.setPolicy({ ...defaultPolicy, rename: true, delete: true });
  await writeFile(path.join(f.root, 'album', 'sample.webm'), '0123456789');
  const entry = (await f.list()).find((e) => e.media === 'video');
  const other = (await fetch(f.server.pairingUrl, { redirect: 'manual' })).headers
    .get('set-cookie')
    .split(';')[0];
  async function play(cookie) {
    const url = new URL('/playback', f.server.url);
    url.protocol = 'ws:';
    url.search = new URLSearchParams({ file: entry.relative, version: entry.version });
    const ws = new WebSocket(url, { origin: f.server.url, headers: { cookie } });
    assert.equal(String((await once(ws, 'message'))[0]), 'ready');
    return ws;
  }
  const a = await play(f.cookie),
    b = await play(other);
  const media = f.server.url + '/api/file/' + entry.url;
  const chunk = await fetch(media, { headers: { cookie: f.cookie, range: 'bytes=0-2' } });
  assert.equal(await chunk.text(), '012');
  assert.equal((await f.edit('rename', entry, { name: 'other.webm' })).status, 423);
  a.close();
  await once(a, 'close');
  assert.equal((await f.edit('delete', entry)).status, 423);
  assert.equal((await f.list()).find((e) => e.media === 'video').inUse, true);
  assert.equal(
    await (await fetch(media, { headers: { cookie: other, range: 'bytes=7-9' } })).text(),
    '789',
  );
  b.terminate();
  await once(b, 'close');
  await t.waitFor(async () => assert(!(await f.list()).find((e) => e.media === 'video').inUse));
  assert.equal((await f.edit('rename', entry, { name: 'other.webm' })).status, 204);
});

test('an active download blocks edits until the response is cancelled', async (t) => {
  const f = await fixture(t);
  f.server.setPolicy({ ...defaultPolicy, rename: true, delete: true });
  const file = path.join(f.root, 'album', 'transfer.bin');
  await writeFile(file, '');
  await truncate(file, 32 * 1024 * 1024);
  const entry = (await f.list()).find((e) => e.name === 'transfer.bin');
  const request = get(f.server.url + '/api/file/' + entry.url + '?download=1', {
    headers: { cookie: f.cookie },
  });
  const [response] = await once(request, 'response');
  try {
    assert.equal((await f.list()).find((e) => e.name === entry.name).inUse, true);
    assert.equal((await f.edit('rename', entry, { name: 'complete.bin' })).status, 423);
    assert.equal((await f.edit('delete', entry)).status, 423);
  } finally {
    response.destroy();
  }
  await t.waitFor(async () => assert(!(await f.list()).find((e) => e.name === entry.name).inUse));
  assert.equal((await f.edit('rename', entry, { name: 'complete.bin' })).status, 204);
});

test('a pending thumbnail emits no lock changes and permits edits', async (t) => {
  const f = await fixture(t, async (root) => {
    const video = path.join(root, 'album', 'preview.webm');
    await writeFile(video, '');
    await truncate(video, 32 * 1024 * 1024);
  });
  const ws = new WebSocket(f.server.url.replace('http:', 'ws:') + '/events', {
    origin: f.server.url,
    headers: { cookie: f.cookie },
  });
  t.after(() => ws.terminate());
  const notices = [];
  ws.on('message', (message) => notices.push(JSON.parse(message.toString())));
  // The watcher sends one initial revision when it finishes scanning the fixture.
  await t.waitFor(() => assert(notices.some((notice) => notice.revision > 0)));
  f.server.setPolicy({ ...defaultPolicy, rename: true });
  await t.waitFor(() => assert(notices.at(-1)?.policy.rename));
  const entry = (await f.list()).find((e) => e.media === 'video');
  const url = f.server.url + '/api/thumbnail/' + entry.url + '?version=' + entry.version;
  assert.equal((await fetch(url)).status, 403);
  const headers = { cookie: f.cookie, range: 'bytes=0-' };
  assert.equal((await fetch(url + '&download=1', { headers })).status, 404);
  assert.equal((await fetch(url.replace(entry.version, 'stale'), { headers })).status, 409);
  const baseline = notices.length;
  const [response] = await once(get(url, { headers }), 'response');
  try {
    assert.equal(response.statusCode, 206);
    assert.equal((await f.list()).find((e) => e.media === 'video').inUse, false);
  } finally {
    response.destroy();
  }
  await new Promise((resolve) => setTimeout(resolve, 100));
  // Filesystem invalidations can arrive independently from a playback lock.
  assert.equal(notices.slice(baseline).filter((notice) => notice.change === 'usage').length, 0);
  const [pending] = await once(get(url, { headers }), 'response');
  try {
    assert.equal(pending.statusCode, 206);
    assert.equal((await f.edit('rename', entry, { name: 'renamed.webm' })).status, 204);
  } finally {
    pending.destroy();
  }
});

test('a movie preview can seek to a distant index within a single byte allowance', async (t) => {
  const size = 16 * 1024 * 1024;
  const f = await fixture(t, async (root) => {
    const video = path.join(root, 'album', 'indexed.mp4');
    await writeFile(video, '');
    await truncate(video, size);
  });
  const entry = (await f.list()).find((e) => e.media === 'video');
  const url =
    f.server.url +
    '/api/thumbnail/' +
    entry.url +
    '?version=' +
    entry.version +
    '&preview=' +
    'a'.repeat(24);
  const read = (range) => fetch(url, { headers: { cookie: f.cookie, range } });
  const head = await read('bytes=0-');
  assert.equal(head.status, 206);
  const chunk = (await head.arrayBuffer()).byteLength;
  assert.equal(chunk, 256 * 1024);
  const tail = await read('bytes=-' + chunk);
  assert.equal(tail.headers.get('content-range'), `bytes ${size - chunk}-${size - 1}/${size}`);
  assert.equal((await tail.arrayBuffer()).byteLength, chunk);
  for (let used = chunk * 2; used < 4 * 1024 * 1024; used += chunk) {
    const response = await read('bytes=' + used + '-');
    assert.equal((await response.arrayBuffer()).byteLength, chunk);
  }
  assert.equal((await read('bytes=0-1')).status, 429);
  const playback = await fetch(f.server.url + '/api/file/' + entry.url, {
    headers: { cookie: f.cookie, range: 'bytes=0-1' },
  });
  assert.equal(playback.status, 206);
  assert.equal((await playback.arrayBuffer()).byteLength, 2);
});

test('new folders require permission and create one portable child without replacing an entry', async (t) => {
  const f = await fixture(t);
  const create = async (dir, name, origin = f.server.url) =>
    fetch(f.server.url + '/api/folders', {
      method: 'POST',
      headers: { cookie: f.cookie, origin, 'content-type': 'application/json' },
      body: JSON.stringify({
        dir,
        name,
        folderKey: (
          await fetch(f.server.url + '/api/filelist?dir=' + encodeURIComponent(dir), {
            headers: { cookie: f.cookie },
          })
        ).headers.get('x-givetron-folder'),
      }),
    });
  assert.equal((await create('', 'First')).status, 403);
  f.server.setPolicy({ ...defaultPolicy, createFolder: true });
  assert.equal((await create('', 'First', 'http://other.invalid')).status, 403);
  assert.equal((await create('album', 'CON.txt')).status, 400);
  assert.equal((await create('album', 'é'.repeat(128))).status, 400);
  assert.equal((await create('', 'First')).status, 201);
  const results = await Promise.all([create('First', 'Café'), create('First', 'Café')]);
  assert.deepEqual(results.map((r) => r.status).sort(), [201, 409]);
  assert.equal((await f.list('First'))[0].kind, 'folder');
  assert.equal((await create('album', 'sample.txt')).status, 409);
});

test('restricted entries expose no content, media or player lease; name-only operations preserve the sibling', async (t) => {
  const f = await fixture(t);
  const { link, stat } = await import('node:fs/promises');
  const outside = path.join(f.work, 'sentinel');
  const mode = (await stat(outside)).mode;
  const names = ['shared.mp4', 'shared.srt', 'shared.md', 'shared.png', 'shared.mp3'];
  for (const name of names) await link(outside, path.join(f.root, 'album', name));
  const entries = (await f.list()).filter((e) => names.includes(e.name));
  assert.equal(entries.length, names.length);
  for (const e of entries) {
    assert.equal(e.kind, 'restricted');
    assert.equal(e.size, 'Restricted file');
    for (const key of ['preview', 'audioType', 'media', 'mediaId', 'musicId'])
      assert.equal(e[key], undefined);
    for (const [route, method] of [
      ['file/', 'GET'],
      ['file/', 'HEAD'],
      ['document/', 'GET'],
      ['thumbnail/', 'GET'],
    ]) {
      const response = await fetch(
        f.server.url + '/api/' + route + e.url + '?version=' + e.version,
        { method, headers: { cookie: f.cookie, range: 'bytes=0-1' } },
      );
      assert.equal(response.status, 404);
      assert(!(await response.text()).includes('keep'));
    }
    const download = await fetch(f.server.url + '/api/file/' + e.url + '?download=1', {
      headers: { cookie: f.cookie },
    });
    assert.equal(download.status, 404);
  }
  const video = entries.find((e) => e.name === 'shared.mp4');
  const playback = new URL('/playback', f.server.url);
  playback.protocol = 'ws:';
  playback.search = new URLSearchParams({ file: video.relative, version: video.version });
  const ws = new WebSocket(playback, { origin: f.server.url, headers: { cookie: f.cookie } });
  const [code] = await once(ws, 'close');
  assert.equal(code, 1008);
  assert.equal((await f.edit('delete', video)).status, 403);
  f.server.setPolicy({ ...defaultPolicy, rename: true, delete: true });
  assert.equal((await f.edit('rename', video, { name: 'renamed.mp4' })).status, 204);
  const moved = (await f.list()).find((e) => e.name === 'renamed.mp4');
  assert.equal(moved.kind, 'restricted');
  assert.equal((await f.edit('delete', moved)).status, 204);
  assert.equal(await readFile(outside, 'utf8'), 'keep');
  assert.equal((await stat(outside)).mode, mode);
});
