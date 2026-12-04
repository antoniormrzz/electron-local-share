// Headless Chromium uses a throwaway profile. The desktop and system tray never start.
import assert from 'node:assert/strict';
import { mkdir, writeFile, rm } from 'node:fs/promises';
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
  const page = browser.pages()[0];
  await page.goto(server.pairingUrl);
  await page.getByText('Example.txt', { exact: true }).waitFor();
  await page.getByRole('searchbox').fill('missing');
  await page.getByText('No filenames match your search.').waitFor();
  assert.equal(await page.locator('li').count(), 0);
  console.log('Headless browser check passed.');
} finally {
  await browser?.close();
  await server?.stop();
  await rm(temp, { recursive: true, force: true });
}
