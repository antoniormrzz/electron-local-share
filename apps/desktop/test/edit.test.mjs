import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile, rm, symlink } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { startShare } from '../src/main/share.ts';
import { defaultPolicy, portableName } from '../../../libs/protocol/src/index.ts';
import { testDirectory } from '../../../scripts/test-workspace.mjs';

async function fixture(t) {
  const work = await testDirectory('edits');
  const root = path.join(work, 'share');
  await mkdir(path.join(root, 'album'), { recursive: true });
  await writeFile(path.join(root, 'album', 'sample.txt'), 'sample');
  await writeFile(path.join(work, 'sentinel'), 'keep');
  const server = await startShare(root, 0, root, '127.0.0.1');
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
  return { work, root, server, list, edit };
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
