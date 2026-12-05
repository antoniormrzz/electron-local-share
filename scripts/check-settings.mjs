// Exercise the built renderer without touching the system clipboard, login items or Electron.
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export async function checkSettings(browser) {
  const page = await browser.newPage();
  const assets = fileURLToPath(
    new URL('../apps/desktop/.vite/renderer/main_window/', import.meta.url),
  );
  await page.route('http://desktop.test/**', (route) => {
    const name = new URL(route.request().url()).pathname.slice(1) || 'index.html';
    const file = path.resolve(assets, name);
    return file.startsWith(assets) ? route.fulfill({ path: file }) : route.abort();
  });
  await page.addInitScript(() => {
    const state = {
      settings: { folder: '/Shared/Studio', port: 3000, adapter: 'en0' },
      adapters: [
        { name: 'en0', address: '192.0.2.1' },
        { name: 'en1', address: '192.0.2.2' },
      ],
      url: 'http://192.0.2.1:3000',
      pairingUrl: 'http://192.0.2.1:3000/?token=demo',
      issue: null,
    };
    window.changeWiredAddress = () => {
      state.adapters[0].address = '192.0.2.10';
      state.settings.adapter = '';
    };
    window.disconnectWired = () => {
      state.adapters.shift();
      state.settings.adapter = '';
    };
    window.givetron = {
      state: async () => structuredClone(state),
      onState: () => () => {},
      copy: async () => {},
      reset: async () => state,
      stop: async () => {
        state.url = null;
        return state;
      },
      save: async (port, folder, adapter) => {
        Object.assign(state.settings, { port, folder, adapter });
        return state;
      },
    };
  });
  await page.setViewportSize({ width: 848, height: 640 });
  await page.clock.install();
  await page.goto('http://desktop.test/');
  const button = (name) => page.getByRole('button', { name, exact: true });
  await button('Copy URL').click();
  await button('Copy URL · Copied').waitFor();
  await button('Copy pairing URL').waitFor();
  await page.clock.fastForward(2000);
  await button('Copy URL').waitFor();
  // Force a classic scrollbar even on desktops configured to use overlays.
  await page.addStyleTag({ content: '::-webkit-scrollbar { width: 16px; }' });
  const scrolls = () => page.evaluate(() => document.documentElement.scrollHeight > innerHeight);
  assert.equal(await scrolls(), false);
  const settingsPosition = await button('Settings').boundingBox();
  await button('Settings').click();
  assert.equal(await scrolls(), true);
  assert.deepEqual(await button('Back').boundingBox(), settingsPosition);
  assert.equal(await page.getByRole('switch').count(), 7);
  assert.equal(await page.getByRole('switch', { name: 'Allow text editing' }).isChecked(), false);
  const form = page.getByRole('form', { name: 'Connection settings' });
  assert(await form.getByRole('button', { name: 'Save connection settings' }).isDisabled());
  page.once('dialog', (d) => d.accept());
  await form.getByRole('button', { name: 'Reset connections' }).click();
  await page.getByText('Connections reset. Scan again to pair.').waitFor();
  await page.clock.fastForward(4300);
  assert.equal(await page.locator('.toast').count(), 0);
  await button('Stop sharing').click();
  await page.getByLabel('Sharing port').fill('4000');
  assert.equal(await page.getByLabel('Network connection').inputValue(), 'en0');
  await page.evaluate(() => window.changeWiredAddress());
  await page.clock.fastForward(2100);
  await page.waitForFunction(() => document.querySelector('#adapter').value === '');
  await page.getByLabel('Network connection').selectOption('en0');
  await page.evaluate(() => window.disconnectWired());
  await page.clock.fastForward(2100);
  await page.waitForFunction(() => document.querySelector('#adapter').value === '');
  assert.equal(await page.getByLabel('Sharing port').inputValue(), '4000');
  assert.equal(await page.getByRole('option', { name: /unavailable|en0/ }).count(), 0);
  await button('Save connection settings').click();
  await page.getByText('Connection settings saved.').waitFor();
  assert.equal(await page.getByLabel('Sharing port').inputValue(), '4000');
  await page.clock.fastForward(4300);
  assert.equal(await page.locator('.toast').count(), 0);
  await button('Back').click();
  await button('Settings').waitFor();
  await page.close();
}
