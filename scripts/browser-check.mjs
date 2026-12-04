// Headless Chromium uses a throwaway profile. The desktop and system tray never start.
import assert from 'node:assert/strict';
import { mkdir, writeFile, rm, copyFile, readdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { chromium } from 'playwright-core';
import { testDirectory } from './test-workspace.mjs';
import { startShare } from '../apps/desktop/src/main/share.ts';
const temp = await testDirectory('browser');
let server, browser;
try {
  const folder = path.join(temp, 'share');
  await mkdir(folder);
  await writeFile(path.join(folder, 'Example.txt'), 'Quiet browser test');
  server = await startShare(
    folder,
    0,
    fileURLToPath(new URL('../apps/remote/dist', import.meta.url)),
    '127.0.0.1',
  );
  browser = await chromium.launchPersistentContext(path.join(temp, 'profile'), {
    channel: 'chrome',
    headless: true,
    viewport: { width: 390, height: 720 },
    downloadsPath: temp,
  });
  const album = path.join(folder, 'Listening room');
  await mkdir(album);
  await copyFile(
    fileURLToPath(new URL('../apps/desktop/test/fixtures/seek.webm', import.meta.url)),
    path.join(album, 'Clip.webm'),
  );
  await copyFile(
    fileURLToPath(new URL('../apps/desktop/assets/tray.png', import.meta.url)),
    path.join(album, 'Cover.png'),
  );
  const before = await readdir(folder, { recursive: true });
  const page = browser.pages()[0];
  await page.clock.install();
  await page.goto(server.pairingUrl);
  await page.getByText('Example.txt', { exact: true }).waitFor();
  for (const colorScheme of ['dark', 'light']) {
    await page.emulateMedia({ colorScheme });
    for (const width of [320, 390, 1100]) {
      await page.setViewportSize({ width, height: 720 });
      assert(
        await page.evaluate(
          () =>
            document.documentElement.scrollWidth <= innerWidth &&
            getComputedStyle(document.querySelector('.surface')).backgroundImage === 'none',
        ),
      );
      await page.screenshot({ path: path.join(temp, colorScheme + '-' + width + '.png') });
    }
  }
  await page.clock.pauseAt(new Date(Date.now() + 60000));
  await page.getByRole('searchbox').fill('miss');
  await page.clock.runFor(200);
  await page.getByRole('searchbox').fill('missing');
  await page.clock.runFor(249);
  assert.equal(await page.locator('li').count(), 2);
  await page.clock.runFor(1);
  await page.getByText('No filenames match your search.').waitFor();
  assert.equal(await page.locator('li').count(), 0);
  await page.getByRole('searchbox').fill('');
  await page.clock.runFor(250);
  await page.locator('.file').filter({ hasText: 'Listening room' }).click();
  await page.getByText('Clip.webm', { exact: true }).waitFor();
  await page.waitForFunction(
    () =>
      [...document.querySelectorAll('canvas')].length === 2 &&
      [...document.querySelectorAll('canvas')].every((c) => c.style.opacity === '1'),
  );
  await page.goBack();
  await page.getByText('Example.txt', { exact: true }).waitFor();
  assert.deepEqual(await readdir(folder, { recursive: true }), before);
  console.log('Headless browser check passed.');
} finally {
  await browser?.close();
  await server?.stop();
  await rm(temp, { recursive: true, force: true });
}
