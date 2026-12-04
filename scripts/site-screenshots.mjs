// Capture the built interfaces with isolated sample data. The owner uses a
// documentation-only address and a synthetic QR value. No Electron window opens.
import { copyFile, mkdir, rm, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { chromium } from 'playwright-core';
import sharp from 'sharp';
import { testDirectory } from './test-workspace.mjs';
import { startShare } from '../apps/desktop/src/main/share.ts';

const project = fileURLToPath(new URL('../', import.meta.url));
const site = path.join(project, 'website');
const work = await testDirectory('site');
let browser, server;
try {
  const root = path.join(work, 'Studio session');
  await mkdir(path.join(root, 'Recordings'), { recursive: true });
  await writeFile(path.join(root, 'Session notes.txt'), 'Studio session notes\n');
  await copyFile(
    path.join(project, 'apps/desktop/test/fixtures/seek.webm'),
    path.join(root, 'Rehearsal.webm'),
  );
  await copyFile(
    path.join(project, 'apps/desktop/assets/icon.png'),
    path.join(root, 'Artwork.png'),
  );
  server = await startShare(root, 0, path.join(project, 'apps/remote/dist'), '127.0.0.1');
  browser = await chromium.launchPersistentContext(path.join(work, 'profile'), {
    channel: 'chrome',
    headless: true,
    colorScheme: 'dark',
  });
  const page = browser.pages()[0];
  await page.setViewportSize({ width: 390, height: 750 });
  await page.goto(server.pairingUrl);
  await page.waitForFunction(
    () =>
      document.querySelectorAll('li').length === 4 &&
      [...document.querySelectorAll('canvas')].length === 2 &&
      [...document.querySelectorAll('canvas')].every((c) => c.style.opacity === '1'),
  );
  await sharp(await page.screenshot())
    .webp({ quality: 90 })
    .toFile(path.join(site, 'assets/browser.webp'));
  const desktop = path.join(project, 'apps/desktop/.vite/renderer/main_window');
  async function serve(route, base) {
    const name =
      decodeURIComponent(new URL(route.request().url()).pathname).slice(1) || 'index.html';
    const file = path.resolve(base, name);
    if (!file.startsWith(base + path.sep)) return route.abort();
    await route.fulfill({ path: file });
  }
  await page.route('http://owner.test/**', (route) => serve(route, desktop));
  await page.addInitScript(() => {
    if (location.hostname === 'owner.test')
      window.givetron = {
        onState: () => () => {},
        state: async () => ({
          settings: { port: 3000, folder: '/Users/Shared/Studio session' },
          url: 'http://192.0.2.10:3000',
          pairingUrl: 'http://192.0.2.10:3000/?token=website-demo',
          issue: null,
        }),
      };
  });
  await page.setViewportSize({ width: 848, height: 608 });
  await page.goto('http://owner.test/');
  await page.getByRole('button', { name: 'Copy pairing URL' }).waitFor();
  await sharp(await page.screenshot())
    .webp({ quality: 92 })
    .toFile(path.join(site, 'assets/desktop.webp'));
  await page.route('http://site.test/**', (route) => serve(route, site));
  await page.route('https://**', (route) => route.abort());
  await page.setViewportSize({ width: 1200, height: 630 });
  await page.goto('http://site.test/');
  await page
    .locator('.screens img')
    .evaluateAll((images) => Promise.all(images.map((img) => img.decode())));
  await page.screenshot({ path: path.join(site, 'assets/social.jpg'), quality: 88 });
} finally {
  await browser?.close();
  await server?.stop();
  await rm(work, { recursive: true, force: true });
}
