import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';

export async function checkUploads(page, folder, server) {
  const policy = {
    rename: true,
    delete: true,
    upload: true,
    createFolder: true,
    hideDotfiles: true,
  };
  server.setPolicy(policy);
  await page.goto(server.url + '/files');
  const button = (name) => page.getByRole('button', { name, exact: true });
  await button('New folder').click();
  const create = page.getByRole('dialog', { name: 'New folder' });
  await create.getByLabel('Folder name').fill('Listening room');
  await create.getByRole('button', { name: 'Create folder' }).click();
  await create.getByText('That name is already taken.').waitFor();
  assert.equal(await create.getByLabel('Folder name').inputValue(), 'Listening room');
  await create.getByLabel('Folder name').fill('Incoming');
  await create.getByRole('button', { name: 'Create folder' }).click();
  await page.locator('.file').filter({ hasText: 'Incoming' }).click();
  const picked = page.waitForEvent('filechooser');
  await button('Upload files').click();
  const data = (name, text) => ({ name, mimeType: 'text/plain', buffer: Buffer.from(text) });
  await (
    await picked
  ).setFiles([
    data('Note.txt', 'first'),
    data('Note.txt', 'second'),
    data('Page.html', '<p>Hello</p>'),
  ]);
  const sheet = page.getByRole('dialog', { name: 'Upload files' });
  await sheet.getByText('Incoming', { exact: true }).waitFor();
  assert.equal(await sheet.locator('li').count(), 3);
  let release;
  const gate = new Promise((r) => {
    release = r;
  });
  let sentSecond = 0;
  let block = true,
    fail = true;
  await page.route('**/api/uploads/*/*', async (route) => {
    if (block) {
      block = false;
      await gate;
    }
    if (route.request().url().endsWith('/1')) sentSecond++;
    if (route.request().url().endsWith('/1') && fail) {
      // The desktop saved the bytes, but the phone lost the success response.
      const committed = await route.fetch();
      assert.equal(committed.status(), 201);
      await committed.dispose();
      fail = false;
      await route.fulfill({
        status: 503,
        contentType: 'application/json',
        body: '{"error":"Connection interrupted."}',
      });
      return;
    }
    await route.continue();
  });
  try {
    await sheet.getByRole('button', { name: 'Upload', exact: true }).click();
    await sheet.getByRole('button', { name: 'Keep browsing' }).click();
    await page.getByRole('link', { name: 'Parent folder' }).click();
    release();
    await button('2 of 3 saved').click();
    await sheet.getByText('Connection interrupted.', { exact: true }).waitFor();
    await sheet.getByRole('button', { name: 'Retry unsaved files' }).click();
    await sheet.getByText('3 saved', { exact: true }).waitFor();
    assert.equal(sentSecond, 1);
    await sheet.getByText('Note (1).txt', { exact: true }).waitFor();
    assert.equal(await readFile(path.join(folder, 'Incoming', 'Note.txt'), 'utf8'), 'first');
    assert.equal(await readFile(path.join(folder, 'Incoming', 'Note (1).txt'), 'utf8'), 'second');
    assert.equal((await readdir(path.join(folder, 'Incoming'))).length, 3);
    const file = await page.request.get(server.url + '/api/file/Incoming/Page.html');
    assert.match(file.headers()['content-disposition'], /^attachment/);
    await sheet.getByRole('button', { name: 'Done' }).click();
    await button('New folder').click();
    await create.getByLabel('Folder name').fill('Draft');
    server.setPolicy({ ...policy, createFolder: false, upload: false });
    await create.waitFor({ state: 'hidden' });
    await button('Upload files').waitFor({ state: 'hidden' });
    assert.equal(await page.locator('input[type=file]').count(), 0);
  } finally {
    release();
    await page.unroute('**/api/uploads/*/*');
  }
}
