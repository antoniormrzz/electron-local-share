import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdir, readdir, rm, readFile, writeFile, rename, stat, lstat } from 'node:fs/promises';
import { request } from 'node:http';
import path from 'node:path';
import test from 'node:test';
import { startShare } from '../src/main/share.ts';
import { UploadStages } from '../src/main/upload-stage.ts';
import {
  uploadNames,
  uploadLimits,
  selectionError,
  portableName,
  defaultPolicy,
} from '../../../libs/protocol/src/index.ts';
import { testDirectory } from '../../../scripts/test-workspace.mjs';

async function setup(t, options = {}) {
  const work = await testDirectory('upload'),
    root = path.join(work, 'share'),
    profile = path.join(work, 'profile');
  await mkdir(path.join(root, 'Album'), { recursive: true });
  const server = await startShare(
    root,
    0,
    work,
    '127.0.0.1',
    undefined,
    undefined,
    { ...defaultPolicy, upload: true },
    undefined,
    { profile, ...options },
  );
  const pair = async () =>
    (await fetch(server.pairingUrl, { redirect: 'manual' })).headers
      .get('set-cookie')
      .split(';')[0];
  const cookie = await pair();
  let stopped;
  const stop = () => (stopped ??= server.stop());
  t.after(async () => {
    await stop();
    await rm(work, { recursive: true, force: true });
  });
  const headers = { cookie, origin: server.url };
  const manifest = async (files, dir = 'Album', sender = headers) =>
    fetch(server.url + '/api/uploads', {
      method: 'POST',
      headers: { ...sender, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        dir,
        files,
        folderKey: (
          await fetch(server.url + '/api/filelist?dir=' + encodeURIComponent(dir), { headers })
        ).headers.get('x-givetron-folder'),
      }),
    });
  async function batch(files, dir) {
    const r = await manifest(files, dir);
    assert.equal(r.status, 201);
    return (await r.json()).id;
  }
  const send = async (id, index, data, sender = headers) => {
    const form = new FormData();
    form.append('file', new Blob([data]), 'upload');
    // Send these tiny fixtures in one write so an early rejection can be read
    // before fetch attempts another multipart write on a closed connection.
    const multipart = new Response(form);
    return fetch(server.url + '/api/uploads/' + id + '/' + index, {
      method: 'POST',
      headers: { ...sender, 'Content-Type': multipart.headers.get('content-type') },
      body: await multipart.arrayBuffer(),
    });
  };
  return { server, stop, root, work, profile, pair, headers, manifest, batch, send };
}
test('upload limits use decimal GB and collision names remain portable', () => {
  assert.equal(selectionError([{ name: 'x', size: 5_000_000_000 }]), '');
  assert(selectionError([{ size: 5_000_000_001 }]));
  assert(selectionError(Array.from({ length: 101 }, () => ({ size: 0 }))));
  assert.equal(uploadLimits.files, 100);
  for (const name of [
    'report.txt',
    'é'.repeat(125) + '.png',
    'a.' + 'x'.repeat(253),
    'no extension',
  ]) {
    const names = uploadNames(name);
    assert.equal(names[0], name);
    assert.equal(new Set(names).size, names.length);
    assert(names.every((n) => portableName(n)));
    assert.equal(names.length, 20);
  }
});
test('native helper publishes a staged file into a subfolder', async (t) => {
  const work = await testDirectory('native-publish');
  t.after(() => rm(work, { recursive: true, force: true }));
  const dest = path.join(work, 'Album');
  await mkdir(dest);
  const stage = '.givetron-upload-12345678-1234-1234-1234-123456789012';
  await writeFile(path.join(work, stage), 'demo');
  const [root, parent, source] = await Promise.all(
    [work, dest, path.join(work, stage)].map((dir) => stat(dir, { bigint: true })),
  );
  const helper = path.resolve(
    'apps/desktop/resources',
    process.platform === 'win32' ? 'givetron-edit.exe' : 'givetron-edit',
  );
  const result = spawnSync(
    helper,
    [
      work,
      String(root.dev),
      String(root.ino),
      'Album/demo.txt',
      String(parent.ino),
      'publish',
      stage,
      String(source.ino),
      String(source.size),
    ],
    { encoding: 'utf8' },
  );
  assert.equal(result.status, 0, result.stderr || result.error?.message);
  assert.deepEqual(await readdir(dest), ['demo.txt']);
  assert.equal(await readFile(path.join(dest, 'demo.txt'), 'utf8'), 'demo');
});

test('paired multipart uploads publish once, preserve independent successes and never overwrite', async (t) => {
  const f = await setup(t, { limits: { files: 3, bytes: 8 } });
  const files = [
    { name: 'Report.txt', size: 4 },
    { name: 'Report.txt', size: 4 },
  ];
  assert.equal((await f.manifest(files, 'Album', {})).status, 403);
  assert.equal(
    (await f.manifest(files, 'Album', { ...f.headers, origin: 'http://other.invalid' })).status,
    403,
  );
  assert.equal((await f.manifest([...files, { name: 'x', size: 1 }])).status, 413);
  const id = await f.batch(files);
  assert.equal((await f.send(id, 0, 'test', { ...f.headers, cookie: await f.pair() })).status, 404);
  assert.equal((await f.send(id, 0, 'test')).status, 201);
  assert.deepEqual(await (await f.send(id, 0, 'test')).json(), { name: 'Report.txt' });
  assert.equal((await f.send(id, 1, 'ab')).status, 400);
  assert.deepEqual(await (await f.send(id, 1, 'done')).json(), { name: 'Report (1).txt' });
  assert.deepEqual((await readdir(path.join(f.root, 'Album'))).sort(), [
    'Report (1).txt',
    'Report.txt',
  ]);
  assert.equal(await readFile(path.join(f.root, 'Album', 'Report.txt'), 'utf8'), 'test');
  const zero = await f.batch([
    { name: 'empty', size: 0 },
    { name: 'CON', size: 0 },
    { name: 'oversized', size: 0 },
  ]);
  assert.equal((await f.send(zero, 0, '')).status, 201);
  assert.equal((await f.send(zero, 1, '')).status, 400);
  assert.equal((await f.send(zero, 2, 'extra')).status, 413);
  assert.deepEqual(await readdir(f.root), ['Album']);
});
test('disk limits, occupied names and changed directories produce actionable errors', async (t) => {
  let free = 0;
  const f = await setup(t, { freeBytes: async () => free });
  const id = await f.batch([{ name: 'Photo.jpg', size: 1 }]);
  assert.equal((await f.send(id, 0, 'x')).status, 507);
  free = 100;
  for (const n of uploadNames('Photo.jpg')) await writeFile(path.join(f.root, 'Album', n), 'keep');
  const full = await f.send(id, 0, 'x');
  assert.equal(full.status, 409);
  assert.match((await full.json()).error, /20/);
  await rename(path.join(f.root, 'Album'), path.join(f.root, 'Old'));
  await mkdir(path.join(f.root, 'Album'));
  assert.equal((await f.send(id, 0, 'x')).status, 409);
  assert.deepEqual(await readdir(path.join(f.root, 'Album')), []);
});
test('revoking permission removes unfinished bytes and never lists staging data', async (t) => {
  const f = await setup(t);
  const id = await f.batch([{ name: 'Unfinished', size: 4096 }]);
  const req = request(f.server.url + '/api/uploads/' + id + '/0', {
    method: 'POST',
    headers: { ...f.headers, 'content-type': 'multipart/form-data; boundary=abc' },
  });
  req.on('error', () => {});
  req.write(
    '--abc\r\nContent-Disposition: form-data; name="file"; filename="upload"\r\n\r\n' +
      'x'.repeat(1000),
  );
  try {
    await t.waitFor(async () =>
      assert((await readdir(f.root)).some((n) => n.startsWith('.givetron-upload-'))),
    );
    f.server.setPolicy({ ...defaultPolicy, hideDotfiles: false, upload: true });
    const names = await (
      await fetch(f.server.url + '/api/filelist', { headers: f.headers })
    ).json();
    assert.deepEqual(
      names.map((f) => f.name),
      ['Album'],
    );
    f.server.setPolicy({ ...defaultPolicy, upload: false });
    await t.waitFor(async () => assert.equal((await readdir(f.root)).length, 1));
    assert.deepEqual(await readdir(path.join(f.root, 'Album')), []);
  } finally {
    req.destroy();
  }
});
test('recovery uses the private receipt and preserves a replacement and unrelated files', async (t) => {
  const f = await setup(t);
  const root = await stat(f.root, { bigint: true });
  const stages = new UploadStages(
    f.root,
    root.dev,
    root.ino,
    path.resolve(
      'apps/desktop/resources',
      process.platform === 'win32' ? 'givetron-edit.exe' : 'givetron-edit',
    ),
    f.profile,
  );
  const staged = '.givetron-upload-12345678-1234-1234-1234-123456789012';
  const file = path.join(f.root, staged);
  await writeFile(file, 'unfinished');
  stages.remember(stages.identify(staged, String((await lstat(file, { bigint: true })).ino)));
  stages.recover();
  assert.equal(await readFile(file, 'utf8'), 'unfinished');
  const formerOwner = Number(
    execFileSync(process.execPath, ['-p', 'process.pid'], { encoding: 'utf8' }),
  );
  async function markAbandoned() {
    const receipt = path.join(stages.records, staged);
    const record = JSON.parse(await readFile(receipt, 'utf8'));
    await writeFile(receipt, JSON.stringify({ ...record, ownerPid: formerOwner }));
  }
  await markAbandoned();
  await rename(file, path.join(f.root, 'moved'));
  await writeFile(file, 'personal file');
  stages.recover();
  assert.equal(await readFile(file, 'utf8'), 'personal file');
  stages.remember(stages.identify(staged, String((await lstat(file, { bigint: true })).ino)));
  await markAbandoned();
  stages.recover();
  assert(!(await readdir(f.root)).includes(staged));
});
test('concurrent browsers save distinct names in the same folder', async (t) => {
  const f = await setup(t);
  const other = { ...f.headers, cookie: await f.pair() };
  const files = [{ name: 'Twin.txt', size: 4 }];
  const a = await f.batch(files),
    b = (await (await f.manifest(files, 'Album', other)).json()).id;
  const replies = await Promise.all([f.send(a, 0, 'left'), f.send(b, 0, 'peer', other)]);
  assert.deepEqual(
    replies.map((r) => r.status),
    [201, 201],
  );
  const names = await Promise.all(replies.map(async (r) => (await r.json()).name));
  assert.deepEqual(names.sort(), ['Twin (1).txt', 'Twin.txt']);
});
test('a reviewed destination cannot be redirected before starting a batch or creating a folder', async (t) => {
  const f = await setup(t);
  const dir = 'Album';
  const key = (
    await fetch(f.server.url + '/api/filelist?dir=Album', { headers: f.headers })
  ).headers.get('x-givetron-folder');
  await rename(path.join(f.root, dir), path.join(f.root, 'Original'));
  await mkdir(path.join(f.root, dir));
  f.server.setPolicy({ ...defaultPolicy, upload: true, createFolder: true });
  for (const [route, body] of [
    ['uploads', { files: [{ name: 'File', size: 0 }] }],
    ['folders', { name: 'Child' }],
  ]) {
    const res = await fetch(f.server.url + '/api/' + route, {
      method: 'POST',
      headers: { ...f.headers, 'content-type': 'application/json' },
      body: JSON.stringify({ dir, folderKey: key, ...body }),
    });
    assert.equal(res.status, 409);
  }
  assert.deepEqual(await readdir(path.join(f.root, dir)), []);
});
for (const interruption of ['disconnect', 'reset', 'stop']) {
  test(interruption + ' during an upload discards only the unfinished file', async (t) => {
    const f = await setup(t);
    const id = await f.batch([
      { name: 'Saved.txt', size: 2 },
      { name: 'Incomplete.txt', size: 2048 },
    ]);
    assert.equal((await f.send(id, 0, 'ok')).status, 201);
    const req = request(f.server.url + '/api/uploads/' + id + '/1', {
      method: 'POST',
      headers: { ...f.headers, 'content-type': 'multipart/form-data; boundary=testPart' },
    });
    req.on('error', () => {});
    try {
      req.write(
        '--testPart\r\nContent-Disposition: form-data; name="file"; filename="upload"\r\n\r\n' +
          'm'.repeat(500),
      );
      await t.waitFor(async () => {
        const name = (await readdir(f.root)).find((n) => n.startsWith('.givetron-upload-'));
        assert(name && (await stat(path.join(f.root, name))).size > 0);
      });
      if (interruption === 'disconnect') req.destroy();
      if (interruption === 'reset') f.server.reset();
      if (interruption === 'stop') await f.stop();
      await t.waitFor(async () => assert.equal((await readdir(f.root)).length, 1));
      assert.deepEqual(await readdir(path.join(f.root, 'Album')), ['Saved.txt']);
      assert.equal(await readFile(path.join(f.root, 'Album', 'Saved.txt'), 'utf8'), 'ok');
    } finally {
      req.destroy();
    }
  });
}
