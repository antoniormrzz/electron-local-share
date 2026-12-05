import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

export async function checkDocuments(page, folder, server) {
  const dir = path.join(folder, 'Documents');
  await mkdir(dir);
  const dest = path.join(dir, 'Example.md');
  await writeFile(dest, '\uFEFF# Original\r\n');
  const policy = {
    upload: false,
    createFolder: false,
    rename: true,
    delete: true,
    editText: true,
    hideDotfiles: true,
  };
  server.setPolicy(policy);
  const peerContext = await page
    .context()
    .browser()
    .newContext({ viewport: { width: 320, height: 640 } });
  const peer = await peerContext.newPage();
  const url = server.url + '/files?dir=Documents';
  const btn = (p, name) => p.getByRole('button', { name, exact: true });
  const field = (p) => p.getByRole('textbox', { name: 'Document text' });
  const open = (p, name) => p.locator('.file').filter({ hasText: name }).click();
  const reader = (p) => p.locator('.document-page');
  const ready = async (p) => {
    await field(p).waitFor();
    await p.waitForFunction(
      () => document.querySelector('.document-sheet textarea')?.readOnly === false,
    );
  };
  try {
    await page.addInitScript(() => {
      window.WebSocket = class extends WebSocket {
        constructor(...args) {
          super(...args);
          if (new URL(this.url).pathname === '/events') window.documentEvents = this;
        }
      };
    });
    await page.goto(url);
    await peer.goto(server.pairingUrl);
    await peer.goto(url);
    await open(page, 'Example.md');
    await btn(page, 'Edit').click();
    await ready(page);
    await field(page).fill('# Edited\n');
    await open(peer, 'Example.md');
    await peer.getByText('Someone is editing this file.').waitFor();
    assert.equal(await reader(peer).innerText(), '# Original\n');
    assert.equal(await btn(peer, 'Edit').count(), 0);
    // A transient socket loss preserves the in-memory draft until the lease is reacknowledged.
    await page.evaluate(() => window.documentEvents.close());
    await page.getByText('Reconnecting · Draft kept in this tab').waitFor();
    await ready(page);
    assert.equal(await field(page).inputValue(), '# Edited\n');
    assert.equal(await readFile(dest, 'utf8'), '\uFEFF# Original\r\n');
    const sibling = await page.context().newPage();
    await sibling.goto(url);
    await open(sibling, 'Example.md');
    await sibling.getByText('Someone is editing this file.').waitFor();
    assert.equal(await btn(sibling, 'Edit').count(), 0);
    await sibling.close();

    // Hold the reconnect probe until the real server clock expires the 30-second lease.
    let resumeNetwork;
    const gate = new Promise((resolve) => {
      resumeNetwork = resolve;
    });
    await page.route(
      '**/api/status',
      async (route) => {
        await gate;
        await route.continue();
      },
      { times: 1 },
    );
    try {
      await page.evaluate(() => window.documentEvents.close());
      await btn(peer, 'Edit').waitFor({ timeout: 42000 });
      await btn(peer, 'Edit').click();
      await ready(peer);
    } finally {
      resumeNetwork();
    }
    await page.getByText('Someone is editing this file.', { exact: true }).waitFor();
    assert(await btn(page, 'Save').isDisabled());
    assert.equal(await field(page).inputValue(), '# Edited\n');
    await btn(peer, 'Discard').click();
    await btn(page, 'Try editing again').click();
    await ready(page);

    const prompt = page.waitForEvent('dialog');
    await page.evaluate(() => history.back());
    await (await prompt).dismiss();
    assert.equal(await field(page).inputValue(), '# Edited\n');
    // Drop the response after the server committed it.
    await page.route(
      '**/api/document-save',
      async (route) => {
        await route.fetch();
        await route.abort();
      },
      { times: 1 },
    );
    await field(page).press('Control+s');
    await page.getByText('Saved', { exact: true }).waitFor();
    await btn(peer, 'Edit').waitFor();
    assert.equal(await readFile(dest, 'utf8'), '\uFEFF# Edited\r\n');
    await btn(peer, 'Edit').click();
    await ready(peer);
    await field(peer).fill('Private draft');
    server.setPolicy({ ...policy, editText: false });
    await peer.getByText('Editing was turned off.', { exact: false }).waitFor();
    assert(await btn(peer, 'Save').isDisabled());
    server.setPolicy(policy);
    await ready(peer);
    await writeFile(dest, 'External change');
    await peer.getByText('This document changed. Your draft is still here.').waitFor();
    assert.equal(await field(peer).inputValue(), 'Private draft');
    await btn(peer, 'Save as a copy').click();
    await btn(peer, 'Save').click();
    await peer.getByText('Saved', { exact: true }).waitFor();
    assert.equal(await readFile(path.join(dir, 'Example copy.md'), 'utf8'), 'Private draft');
    assert.equal(await readFile(dest, 'utf8'), 'External change');
    await btn(peer, 'Close document').click();
    await btn(peer, 'New text file').click();
    await peer.getByLabel('Filename', { exact: true }).fill('Empty');
    await btn(peer, 'Save').click();
    await peer.getByText('Saved', { exact: true }).waitFor();
    assert.equal(await readFile(path.join(dir, 'Empty.txt'), 'utf8'), '');
    for (const theme of ['dark', 'light']) {
      await peer.emulateMedia({ colorScheme: theme });
      assert(
        await peer.evaluate(
          () => document.querySelector('.document-sheet').scrollWidth <= innerWidth,
        ),
      );
    }
    await btn(peer, 'Close document').click();
    await btn(page, 'Close document').click();
  } finally {
    await peerContext.close();
  }
}
