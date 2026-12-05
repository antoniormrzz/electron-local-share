import assert from 'node:assert/strict';
import { mkdir, writeFile, rename, unlink, symlink, utimes, rm, readFile } from 'node:fs/promises';
import { testDirectory } from '../../../scripts/test-workspace.mjs';
import path from 'node:path';
import test from 'node:test';
import { startShare } from '../src/main/share.ts';
import { loadSettings, saveSettings } from '../src/main/settings.ts';
import { searchFiles } from '../../../libs/protocol/src/index.ts';

async function fixture(t) {
  const temp = await testDirectory('sharing');
  const folder = path.join(temp, 'share'),
    assets = path.join(temp, 'assets');
  await mkdir(folder);
  await mkdir(assets);
  await writeFile(path.join(assets, 'index.html'), 'Givetron browser');
  t.after(() => rm(temp, { recursive: true, force: true }));
  let listener, cookie;
  async function start(port = 0) {
    listener = await startShare(folder, port, assets, '127.0.0.1');
    cookie = (await fetch(listener.pairingUrl, { redirect: 'manual' })).headers
      .get('set-cookie')
      .split(';')[0];
    return listener.url;
  }
  async function stop() {
    await listener?.stop();
    listener = undefined;
  }
  t.after(stop);
  return {
    folder,
    assets,
    temp,
    start,
    stop,
    fetch: (url, options = {}) =>
      fetch(url, { ...options, headers: { ...options.headers, cookie } }),
  };
}
test('flat sorted listing, literal encoded names, search, range and explicit download', async (t) => {
  const f = await fixture(t);
  const url = await f.start();
  assert.deepEqual(await (await f.fetch(url + '/api/filelist')).json(), []);
  const name = 'Notes %20 + café #.txt';
  await mkdir(path.join(f.folder, 'A folder'));
  await mkdir(path.join(f.folder, 'Z folder'));
  await utimes(path.join(f.folder, 'A folder'), 2, 2);
  await utimes(path.join(f.folder, 'Z folder'), 3, 3);
  await writeFile(path.join(f.folder, 'older.html'), '<title>notes</title>');
  await utimes(path.join(f.folder, 'older.html'), 1, 1);
  const bytes = Buffer.from('A recorded note.');
  await writeFile(path.join(f.folder, name), bytes);
  const list = await (await f.fetch(url + '/api/filelist')).json();
  assert.deepEqual(
    list.map((f) => f.name),
    ['A folder', 'Z folder', name, 'older.html'],
  );
  const item = list.find((f) => f.name === name);
  assert.deepEqual(searchFiles(list, 'NOtEs'), [item]);
  assert.equal(item.url, encodeURIComponent(name));
  const link = url + '/api/file/' + item.url;
  const response = await f.fetch(link);
  assert.equal(response.status, 200);
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), bytes);
  assert.match(
    (await f.fetch(link + '?download=1', { method: 'HEAD' })).headers.get('content-disposition'),
    /^attachment/,
  );
  assert.match(
    (await f.fetch(url + '/api/file/older.html')).headers.get('content-disposition'),
    /^attachment/,
  );
  for (const [range, start, end] of [
    ['bytes=2-5', 2, 5],
    ['bytes=-3', bytes.length - 3, bytes.length - 1],
    ['bytes=3-', 3, bytes.length - 1],
  ]) {
    const chunk = await f.fetch(link, { headers: { range } });
    assert.equal(chunk.status, 206);
    assert.equal(chunk.headers.get('content-range'), `bytes ${start}-${end}/${bytes.length}`);
    assert.deepEqual(Buffer.from(await chunk.arrayBuffer()), bytes.subarray(start, end + 1));
  }
  const unsatisfied = await f.fetch(link, { headers: { range: 'bytes=200-300' } });
  assert.equal(unsatisfied.status, 416);
  assert.equal(unsatisfied.headers.get('content-range'), `bytes */${bytes.length}`);
  await unlink(path.join(f.folder, name));
  assert.equal((await f.fetch(link)).status, 404);
  const legacy = await f.fetch(url + '/settings', { redirect: 'manual' });
  assert.equal(legacy.headers.get('location'), '/files');
});

test('declines linked entries and a replaced root', async (t) => {
  const f = await fixture(t);
  const url = await f.start();
  if (process.platform !== 'win32') {
    await symlink(path.join(f.assets, 'index.html'), path.join(f.folder, 'shortcut'));
    assert.equal((await (await f.fetch(url + '/api/filelist')).json())[0].kind, 'link');
    assert.equal((await f.fetch(url + '/api/file/shortcut')).status, 404);
  }
  await rename(f.folder, f.folder + '-old');
  await mkdir(f.folder);
  await writeFile(path.join(f.folder, 'later.txt'), 'new');
  assert.equal((await f.fetch(url + '/api/filelist')).status, 503);
  assert.equal((await f.fetch(url + '/api/file/later.txt')).status, 404);
});

test('conflict, retry, cancelled transfer, stop and restart on same port', async (t) => {
  const f = await fixture(t);
  const url = await f.start();
  const port = Number(new URL(url).port);
  await assert.rejects(startShare(f.folder, port, f.assets, '127.0.0.1'), { code: 'EADDRINUSE' });
  await writeFile(path.join(f.folder, 'stream.bin'), Buffer.alloc(12 * 1024 * 1024));
  const link = url + '/api/file/stream.bin';
  const controller = new AbortController();
  const client = await f.fetch(link, { signal: controller.signal });
  controller.abort();
  await assert.rejects(client.arrayBuffer());
  const next = await f.fetch(link);
  await f.stop();
  await assert.rejects(next.arrayBuffer());
  await assert.rejects(f.fetch(url));
  assert.equal(await f.start(port), url);
  assert.equal((await f.fetch(url)).status, 200);
});

test('fresh defaults, upgrade, persistence and invalid legacy preferences', async (t) => {
  const f = await fixture(t);
  const home = path.join(f.temp, 'home');
  await mkdir(home);
  const appData = path.join(f.temp, 'appdata'),
    user = path.join(appData, 'Givetron'),
    legacy = path.join(appData, 'Givetron Home');
  const fresh = await loadSettings(user, appData, home);
  assert.deepEqual(fresh.settings, { port: 3000, folder: path.join(home, 'givetronshare') });
  assert.equal(fresh.url, null);
  await rm(user, { recursive: true });
  await mkdir(legacy, { recursive: true });
  const old = path.join(legacy, 'givetronhome.json');
  await writeFile(
    old,
    JSON.stringify({ settings: { filesPath: [{ path: f.folder }], port: 4567 } }),
  );
  assert.deepEqual((await loadSettings(user, appData, home)).settings, {
    port: 4567,
    folder: f.folder,
  });
  await saveSettings(user, { port: 4568, folder: f.folder });
  assert.equal((await loadSettings(user, appData, home)).settings.port, 4568);
  assert.equal(JSON.parse(await readFile(old)).settings.port, 4567);
  await rename(f.folder, f.folder + '-moved');
  const missing = await loadSettings(user, appData, home);
  assert(missing.issue);
  assert.equal(missing.settings.folder, f.folder);
  await rm(user, { recursive: true });
  await writeFile(old, '{"settings":{}}');
  const invalid = await loadSettings(user, appData, home);
  assert(invalid.issue);
  assert.equal(invalid.settings.folder, '');
});

test('lowercase legacy profile and concurrent writes preserve complete settings', async (t) => {
  const f = await fixture(t);
  const oldProfile = path.join(f.temp, 'givetron');
  const newProfile = path.join(f.temp, 'Givetron profile');
  await mkdir(oldProfile);
  await writeFile(
    path.join(oldProfile, 'givetronhome.json'),
    JSON.stringify({ settings: { port: 4082, filesPath: [{ path: f.folder }] } }),
  );
  assert.deepEqual((await loadSettings(newProfile, f.temp, f.temp)).settings, {
    port: 4082,
    folder: f.folder,
  });
  const alternatives = [
    { port: 3124, folder: f.folder },
    { port: 4123, folder: f.assets },
  ];
  await Promise.all(alternatives.map((settings) => saveSettings(newProfile, settings)));
  const saved = (await loadSettings(newProfile, f.temp, f.temp)).settings;
  assert(
    alternatives.some(
      (settings) => settings.port === saved.port && settings.folder === saved.folder,
    ),
  );
});

test('browser media metadata agrees with the streamed content type', async (t) => {
  const f = await fixture(t);
  await writeFile(path.join(f.folder, 'recording.aac'), Buffer.alloc(0));
  await writeFile(path.join(f.folder, 'clip.webm'), Buffer.alloc(0));
  const url = await f.start();
  const files = await (await f.fetch(url + '/api/filelist')).json();
  for (const [name, kind] of [
    ['recording.aac', 'audio'],
    ['clip.webm', 'video'],
  ]) {
    const file = files.find((entry) => entry.name === name);
    assert.equal(file.media, kind);
    const head = await f.fetch(url + '/api/file/' + file.url, { method: 'HEAD' });
    assert.equal(head.headers.get('content-type').split('/')[0], kind);
    assert.equal(head.headers.get('content-length'), '0');
  }
});
test('nested lists and direct files respect dotfiles and directory links', async (t) => {
  const f = await fixture(t);
  const url = await f.start();
  await mkdir(path.join(f.folder, 'Music', '.notes'), { recursive: true });
  await writeFile(path.join(f.folder, 'Music', '100% mix.txt'), 'listen');
  await writeFile(path.join(f.folder, 'Music', '.notes', 'title.txt'), 'private');
  await writeFile(path.join(f.folder, '.DS_Store'), 'hidden');
  const list = async (dir) =>
    (await f.fetch(url + '/api/filelist?dir=' + encodeURIComponent(dir))).json();
  assert.deepEqual(
    (await list('')).map((f) => f.name),
    ['Music'],
  );
  const [entry] = await list('Music');
  assert.equal(entry.relative, 'Music/100% mix.txt');
  assert.equal(await (await f.fetch(url + '/api/file/' + entry.url)).text(), 'listen');
  assert.equal((await f.fetch(url + '/api/file/Music/.notes/title.txt')).status, 404);
  if (process.platform !== 'win32') {
    await symlink(f.assets, path.join(f.folder, 'linked-folder'));
    assert.equal((await f.fetch(url + '/api/file/linked-folder/index.html')).status, 404);
  }
});

test('music listings identify the file across renames and reject stale media ranges', async (t) => {
  const f = await fixture(t);
  const url = await f.start();
  const list = async () => (await f.fetch(url + '/api/filelist')).json();
  for (const ext of [
    'mp3',
    'm4a',
    'aac',
    'wav',
    'ogg',
    'oga',
    'opus',
    'flac',
    'weba',
    'm3u',
    'mp4',
  ]) {
    await writeFile(path.join(f.folder, 'sample.' + ext), 'fixture');
  }
  const files = await list();
  for (const file of files) {
    if (file.name.endsWith('.m3u') || file.name.endsWith('.mp4'))
      assert.equal(file.musicId, undefined);
    else {
      assert(file.musicId);
      assert.match(file.audioType, /^audio\//);
    }
  }
  const original = files.find((f) => f.name === 'sample.mp3');
  await rename(path.join(f.folder, original.name), path.join(f.folder, 'moved.mp3'));
  await writeFile(path.join(f.folder, original.name), 'replacement');
  const latest = await list();
  assert.equal(latest.find((f) => f.name === 'moved.mp3').musicId, original.musicId);
  assert.notEqual(latest.find((f) => f.name === original.name).musicId, original.musicId);
  assert.equal(
    (
      await f.fetch(url + '/api/file/' + original.url + '?version=' + original.version, {
        headers: { range: 'bytes=0-2' },
      })
    ).status,
    409,
  );
});

test('viewer media identity survives restart and changes with file or root replacement', async (t) => {
  const f = await fixture(t);
  const movie = path.join(f.folder, 'Film.mp4');
  await writeFile(movie, 'first');
  let url = await f.start();
  const list = async () => (await (await f.fetch(url + '/api/filelist')).json())[0];
  const first = await list();
  assert.match(first.mediaId, /^[\w-]{43}$/);
  await f.stop();
  url = await f.start();
  const again = await list();
  assert.equal(again.mediaId, first.mediaId);
  assert.notEqual(again.version, first.version);
  await rename(movie, path.join(f.temp, 'old.mp4'));
  await writeFile(movie, 'other');
  const replaced = await list();
  assert.notEqual(replaced.mediaId, first.mediaId);
  await f.stop();
  await rename(f.folder, f.folder + '-old');
  await mkdir(f.folder);
  await rename(path.join(f.folder + '-old', 'Film.mp4'), movie);
  url = await f.start();
  assert.notEqual((await list()).mediaId, replaced.mediaId);
});

test('text reader bounds decoded bytes and accepts only regular TXT and Markdown', async (t) => {
  const f = await fixture(t);
  const url = await f.start();
  const read = (name) => f.fetch(url + '/api/document/' + name);
  for (const [name, bytes, status] of [
    ['Notes.MD', Buffer.from('\uFEFFhello\r\n'), 200],
    ['full.txt', Buffer.alloc(1048576, 97), 200],
    ['large.txt', Buffer.alloc(1048577), 413],
    ['binary.md', Buffer.from([0]), 415],
    ['legacy.txt', Buffer.from([255]), 415],
    ['page.txt.html', Buffer.from('hello'), 404],
  ]) {
    await writeFile(path.join(f.folder, name), bytes);
    const res = await read(name);
    assert.equal(res.status, status, name);
    if (status === 200) assert.equal((await res.json()).text, bytes.toString());
  }
  assert.equal((await fetch(url + '/api/document/Notes.MD')).status, 403);
});

test('paired editor lease blocks another tab and file edits but permits readers and downloads', async (t) => {
  const f = await fixture(t);
  await writeFile(path.join(f.folder, 'a.txt'), 'hello');
  const server = await startShare(f.folder, 0, f.assets, '127.0.0.1');
  t.after(() => server.stop());
  const cookie = (await fetch(server.pairingUrl, { redirect: 'manual' })).headers
    .get('set-cookie')
    .split(';')[0];
  const req = (route, body) =>
    fetch(server.url + '/api/' + route, {
      method: body ? 'POST' : 'GET',
      headers: { cookie, origin: server.url, 'Content-Type': 'application/json' },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
  const doc = await (await req('document/a.txt')).json();
  const args = { relative: 'a.txt', version: doc.version, tab: '1'.repeat(32) };
  assert.equal((await req('document-lease', args)).status, 403);
  const policy = { editText: true, rename: true, delete: true, hideDotfiles: true };
  server.setPolicy(policy);
  const res = await req('document-lease', args);
  assert.equal(res.status, 200);
  const { token } = await res.json();
  assert.equal((await req('document-lease', { ...args, tab: '2'.repeat(32) })).status, 423);
  assert.equal((await (await req('document/a.txt')).json()).editing, true);
  assert.equal(await (await req('file/a.txt?download=1')).text(), 'hello');
  const [item] = await (await req('filelist')).json();
  assert(item.inUse);
  assert.equal((await req('delete', { relative: 'a.txt', version: item.version })).status, 423);
  await req('document-release', { token });
  assert.equal((await (await req('document/a.txt')).json()).editing, false);
  await req('document-lease', args);
  server.setPolicy({ ...policy, editText: false });
  assert.equal((await (await req('document/a.txt')).json()).editing, false);
});

test('private application directories stay inaccessible when an ancestor is shared', async (t) => {
  const dir = await testDirectory('private-folders');
  t.after(() => rm(dir, { recursive: true, force: true }));
  const root = path.join(dir, 'share');
  const priv = path.join(root, 'profile'),
    child = path.join(priv, 'nested');
  await mkdir(child, { recursive: true });
  await writeFile(path.join(child, 'private.txt'), 'private fixture');
  const assets = path.join(dir, 'viewer');
  await mkdir(assets);
  const args = [
    0,
    assets,
    '127.0.0.1',
    undefined,
    undefined,
    undefined,
    undefined,
    { privateDirectories: [priv] },
  ];
  await assert.rejects(startShare(child, ...args), /Choose a share outside/);
  const share = await startShare(root, ...args);
  t.after(() => share.stop());
  const cookie = (await fetch(share.pairingUrl, { redirect: 'manual' })).headers
    .get('set-cookie')
    .split(';')[0];
  const get = (route) => fetch(share.url + route, { headers: { cookie } });
  assert.deepEqual(await (await get('/api/filelist')).json(), []);
  for (const route of [
    '/api/filelist?dir=profile/nested',
    '/api/file/profile/nested/private.txt',
    '/api/document/profile/nested/private.txt',
  ]) {
    const response = await get(route);
    assert(response.status >= 400);
    assert(!(await response.text()).includes('private fixture'));
  }
});
test('Linux mount metadata includes same-device submounts and decodes escaped path components', async () => {
  const { mountPoints } = await import('../src/main/share-boundary.ts');
  const mounts = mountPoints(String.raw`1 0 8:1 / / rw - ext4 /dev/test rw
2 1 8:1 /example /shared/two\040words rw - ext4 /dev/test rw`);
  assert.deepEqual([...mounts], ['/', '/shared/two words']);
  assert.throws(() => mountPoints(''), /mount boundaries/);
});
