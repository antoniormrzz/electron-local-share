import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import {
  chmod,
  link,
  mkdir,
  readFile,
  readdir,
  rename,
  rm,
  stat,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { UploadStages } from '../src/main/upload-stage.ts';
import { startShare } from '../src/main/share.ts';
import { testDirectory } from '../../../scripts/test-workspace.mjs';
import { plainText, fileText } from '../../remote/src/document-format.ts';

const id = () => randomBytes(16).toString('hex');
const policy = { editText: true, hideDotfiles: true };
async function fixture(t) {
  const tmp = await testDirectory('document');
  const folder = path.join(tmp, 'share');
  await mkdir(folder);
  await mkdir(path.join(folder, 'Notes'));
  const server = await startShare(folder, 0, tmp, '127.0.0.1', undefined, undefined, policy);
  const cookie = (await fetch(server.pairingUrl, { redirect: 'manual' })).headers
    .get('set-cookie')
    .split(';')[0];
  t.after(async () => {
    await server.stop().catch((error) => {
      if (error.code !== 'ERR_SERVER_NOT_RUNNING') throw error;
    });
    await rm(tmp, { recursive: true, force: true });
  });
  const call = (route, body) =>
    fetch(server.url + '/api/' + route, {
      headers: { cookie, origin: server.url, 'content-type': 'application/json' },
      ...(body ? { method: 'POST', body: JSON.stringify(body) } : {}),
    });
  const folderKey = (await call('filelist?dir=Notes')).headers.get('x-givetron-folder');
  const create = (name, text) => ({ operation: id(), folderKey, relative: 'Notes/' + name, text });
  const save = (body) => call('document-save', body);
  async function edit(name, text) {
    const body = create(name, text);
    body.version = (await (await call('document/' + body.relative)).json()).version;
    const res = await call('document-lease', { ...body, tab: id() });
    assert.equal(res.status, 200);
    body.token = (await res.json()).token;
    return body;
  }
  return { tmp, folder, server, call, create, save, edit };
}
test('explicit UTF-8 saves, bounded size, no-clobber names and receipts', async (t) => {
  const { tmp, folder, call, create, save, edit } = await fixture(t);
  const name = 'Notes/Empty.MD',
    dest = path.join(folder, name);
  const empty = create('Empty.MD', '');
  assert.equal((await save(empty)).status, 200);
  assert.equal((await save(empty)).status, 200);
  assert.equal((await save({ ...empty, text: 'different' })).status, 409);
  assert.equal((await save(create('Empty.MD', 'other'))).status, 409);
  assert.equal(await readFile(dest, 'utf8'), '');
  async function permissions() {
    if (process.platform !== 'win32') return (await stat(dest)).mode & 0o777;
    const snapshot = path.join(tmp, 'permissions.txt');
    execFileSync('icacls.exe', [dest, '/save', snapshot]);
    return readFile(snapshot, 'utf16le');
  }
  if (process.platform === 'win32') execFileSync('icacls.exe', [dest, '/inheritance:d']);
  else await chmod(dest, 0o640);
  const originalPermissions = await permissions();
  const text = '\uFEFFOne\r\n# Two\r\n';
  const editing = await edit('Empty.MD', text);
  const result = await save(editing);
  assert.equal(result.status, 200, await result.text());
  assert.equal(await readFile(dest, 'utf8'), text);
  assert.equal(await permissions(), originalPermissions);
  assert.equal(
    (await (await call('document-receipt', { operation: editing.operation })).json()).saved,
    true,
  );
  assert.equal((await save(editing)).status, 200);
  assert.equal((await (await call('document/' + name)).json()).editing, false);
  const unicode = 'é'.repeat(524288);
  assert.equal((await save(create('size.txt', unicode))).status, 200);
  assert.equal((await save(create('too-big.txt', unicode + '!'))).status, 413);
  for (const n of ['x.md.html', 'x.srt', 'x.pdf', '../outside.txt', '.hidden.txt', 'NUL.txt'])
    assert.notEqual((await save(create(n, 'data'))).status, 200);
  assert.equal((await save(create('bad.txt', 'a\0b'))).status, 415);
  assert.equal(
    (await readdir(folder)).some((n) => n.startsWith('.givetron-upload-')),
    false,
  );
});
test(
  'Windows edits with Modify access and preserves the original security descriptor',
  {
    skip: process.platform !== 'win32',
  },
  async (t) => {
    const { tmp, folder, call, save } = await fixture(t);
    // A user with Modify can write files, but cannot take ownership. Apply this
    // restriction to new files inside our disposable share, including save stages.
    execFileSync('icacls.exe', [folder, '/deny', '*S-1-1-0:(OI)(CI)(IO)(WO)']);
    for (const relative of ['root.txt', 'Notes/nested.md']) {
      const dir = relative.includes('/') ? 'Notes' : '';
      const dest = path.join(folder, relative);
      const folderKey = (await call('filelist?dir=' + dir)).headers.get('x-givetron-folder');
      const initial = { operation: id(), relative, folderKey, text: 'original\r\n' };
      assert.equal((await save(initial)).status, 200);
      function permissions() {
        const snapshot = path.join(tmp, 'save-acl.txt');
        execFileSync('icacls.exe', [dest, '/save', snapshot]);
        return readFile(snapshot, 'utf16le');
      }
      const acl = await permissions();
      for (const text of ['new text', 'another line\r\n']) {
        const { version } = await (await call('document/' + relative)).json();
        const lease = await call('document-lease', { relative, version, tab: id() });
        assert.equal(lease.status, 200);
        const { token } = await lease.json();
        const result = await save({ relative, folderKey, text, token, version, operation: id() });
        assert.equal(result.status, 200, await result.text());
        assert.equal(await readFile(dest, 'utf8'), text);
        assert.equal(await permissions(), acl);
      }
    }
  },
);
test('revoked, stale and redirected document writes leave originals intact', async (t) => {
  const { folder, tmp, server, call, create, save, edit } = await fixture(t);
  const file = path.join(folder, 'Notes/a.txt');
  await writeFile(file, 'old');
  const draft = await edit('a.txt', 'new');
  assert.equal((await save({ ...draft, token: id() })).status, 423);
  server.setPolicy({ ...policy, editText: false });
  assert.equal((await save(draft)).status, 403);
  server.setPolicy(policy);
  assert.equal((await save(draft)).status, 423);
  const fresh = await edit('a.txt', 'new');
  await writeFile(file, 'changed locally');
  assert.equal((await save(fresh)).status, 409);
  assert.equal(await readFile(file, 'utf8'), 'changed locally');
  const oldFolder = path.join(folder, 'moved');
  await rename(path.dirname(file), oldFolder);
  await mkdir(path.dirname(file));
  assert.equal((await save(create('b.md', 'bad'))).status, 409);
  if (process.platform !== 'win32') {
    const outside = path.join(tmp, 'outside.txt');
    await writeFile(outside, 'keep');
    await symlink(outside, path.join(folder, 'Notes/link.txt'));
    assert.equal((await call('document/Notes/link.txt')).status, 404);
    await link(outside, path.join(folder, 'Notes/hard.txt'));
    assert.equal((await call('document/Notes/hard.txt')).status, 404);
    assert.equal(
      (
        await call('document-lease', {
          relative: 'Notes/hard.txt',
          version: 'unavailable',
          tab: id(),
        })
      ).status,
      409,
    );
    assert.equal(await readFile(outside, 'utf8'), 'keep');
  }
});
test('text editing preserves BOM, CRLF and mixed separators on unchanged lines', () => {
  for (const s of ['', 'Line', 'A\r\nB\r\n', '\uFEFFA\rB\nC\r\n'])
    assert.equal(fileText(s, plainText(s)), s);
  assert.equal(fileText('\uFEFFA\r\nB\r\n', 'A\nC\n'), '\uFEFFA\r\nC\r\n');
});

test('simultaneous contenders get one grant; a permission change during staging cancels creation', async (t) => {
  const { server, call, folder, create, save } = await fixture(t);
  await writeFile(path.join(folder, 'Notes/a.txt'), 'original');
  const { version } = await (await call('document/Notes/a.txt')).json();
  const responses = await Promise.all(
    [id(), id()].map((tab) => call('document-lease', { relative: 'Notes/a.txt', version, tab })),
  );
  assert.deepEqual(responses.map((r) => r.status).sort(), [200, 423]);
  const remember = UploadStages.prototype.remember;
  t.mock.method(UploadStages.prototype, 'remember', function (record) {
    remember.call(this, record);
    server.setPolicy({ ...policy, editText: false });
    server.setPolicy(policy);
  });
  assert.equal((await save(create('new.md', 'draft'))).status, 403);
  assert.deepEqual(await readdir(path.join(folder, 'Notes')), ['a.txt']);
  assert.deepEqual(await readdir(folder), ['Notes']);
});

test('stopping a share drains an in-flight document stage without publishing', async (t) => {
  const { server, folder, create, save } = await fixture(t);
  const remember = UploadStages.prototype.remember;
  let stopping;
  t.mock.method(UploadStages.prototype, 'remember', function (record) {
    remember.call(this, record);
    stopping = server.stop();
  });
  await save(create('interrupted.md', 'draft')).catch(() => {});
  assert(stopping);
  await stopping;
  assert.deepEqual(await readdir(path.join(folder, 'Notes')), []);
  assert.deepEqual(await readdir(folder), ['Notes']);
});
