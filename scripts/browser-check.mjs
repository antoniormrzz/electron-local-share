// Headless Chromium uses a throwaway profile. The desktop and system tray never start.
import assert from 'node:assert/strict';
import { mkdir, writeFile, rm, copyFile, readdir, rename, unlink } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { checkDocuments } from './check-documents.mjs';
import { checkUploads } from './check-uploads.mjs';
import { checkFivePhotoViewers, checkThumbnails } from './check-thumbnails.mjs';
import { checkImages } from './check-images.mjs';
import { checkResume } from './check-resume.mjs';
import { checkSubtitles } from './check-subtitles.mjs';
import { checkMusic } from './check-music.mjs';
import { checkSettings } from './check-settings.mjs';
import { chromium } from 'playwright-core';
import { testDirectory } from './test-workspace.mjs';
import { Pairings } from '../apps/desktop/src/main/pairings.ts';
import { startShare } from '../apps/desktop/src/main/share.ts';
const temp = await testDirectory('browser');
let server, browser;
try {
  const folder = path.join(temp, 'share');
  await mkdir(folder);
  await writeFile(path.join(folder, 'Example.txt'), 'Quiet browser test');
  const resources = process.env.GIVETRON_PACKAGED_RESOURCES;
  const pairings = new Pairings();
  const start = (port) =>
    startShare(
      folder,
      port,
      resources
        ? path.join(resources, 'remote')
        : fileURLToPath(new URL('../apps/remote/dist', import.meta.url)),
      '127.0.0.1',
      pairings,
      undefined,
      undefined,
      resources ? path.join(resources, 'givetron-edit') : undefined,
      resources ? { imageWorker: path.join(resources, 'image-previews/worker.cjs') } : {},
    );
  server = await start(0);
  const port = Number(new URL(server.url).port);
  browser = await chromium.launchPersistentContext(path.join(temp, 'profile'), {
    ...(process.env.GIVETRON_CHROME_PATH
      ? { executablePath: process.env.GIVETRON_CHROME_PATH }
      : { channel: 'chrome' }),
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
  // Follow the scan from a different site, including a revisit after token rotation.
  const camera = 'http://scanner.test/';
  const invite = server.pairingUrl;
  await page.route(camera, (route) =>
    route.fulfill({ contentType: 'text/html', body: '<a href="' + invite + '">Open scan</a>' }),
  );
  for (let i = 0; i < 2; i++) {
    await page.goto(camera);
    await page.getByRole('link', { name: 'Open scan' }).click();
    await page.getByRole('link', { name: 'Example.txt 18 B' }).waitFor();
    assert.equal(page.url(), server.url + '/');
  }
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
  await page.clock.resume();
  const previewPaths = new Set();
  page.on('request', (request) => {
    const url = new URL(request.url());
    if (url.pathname.startsWith('/api/thumbnail/') && url.searchParams.has('version'))
      previewPaths.add(url.pathname);
  });
  await page.locator('.file').filter({ hasText: 'Listening room' }).click();
  await page.getByText('Clip.webm', { exact: true }).waitFor();
  await page.waitForFunction(() => document.querySelectorAll('.thumbnail canvas').length === 2);
  assert.deepEqual([...previewPaths].sort(), [
    '/api/thumbnail/Listening%20room/Clip.webm',
    '/api/thumbnail/Listening%20room/Cover.png',
  ]);
  const nested = path.join(album, 'notes.txt');
  await writeFile(nested, 'draft');
  await page.getByRole('link', { name: 'notes.txt 5 B' }).waitFor();
  await writeFile(nested, 'edited notes');
  await page.getByRole('link', { name: 'notes.txt 12 B' }).waitFor();
  await rename(nested, path.join(album, 'final.txt'));
  await page.getByRole('link', { name: 'final.txt 12 B' }).waitFor();
  await unlink(path.join(album, 'final.txt'));
  await page.getByRole('link', { name: 'final.txt 12 B' }).waitFor({ state: 'hidden' });
  await page.locator('.file').filter({ hasText: 'Clip.webm' }).click();
  await page.locator('.player video').waitFor();
  await page.locator('.player video').evaluate((v) => v.pause());
  server.setPolicy({ rename: true, delete: true, hideDotfiles: true });
  await page.locator('.file').filter({ hasText: 'File in use' }).waitFor();
  await page.getByRole('button', { name: 'Actions for Clip.webm' }).click();
  assert.deepEqual(await page.getByRole('menuitem').allTextContents(), ['Download']);
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('.player a').count(), 0);
  await page.getByRole('button', { name: 'Close player' }).click();
  await page.locator('.player').waitFor({ state: 'hidden' });
  server.setPolicy({ rename: false, delete: false, hideDotfiles: true });
  await page.goBack();
  await page.getByText('Example.txt', { exact: true }).waitFor();
  assert.deepEqual(await readdir(folder, { recursive: true }), before);
  const menu = (name) => page.getByRole('button', { name: 'Actions for ' + name, exact: true });
  const choose = async (name, action) => {
    await menu(name).click();
    await page.getByRole('menuitem', { name: action, exact: true }).click();
  };
  await writeFile(path.join(folder, 'New arrival.txt'), 'new');
  assert.equal(await page.getByRole('button', { name: 'Refresh files' }).count(), 0);
  await page.getByRole('link', { name: 'New arrival.txt 3 B' }).waitFor();
  await menu('Example.txt').click();
  assert.deepEqual(await page.getByRole('menuitem').allTextContents(), ['Download']);
  const downloadEvent = page.waitForEvent('download');
  await page.getByRole('menuitem', { name: 'Download' }).click();
  assert.equal((await downloadEvent).suggestedFilename(), 'Example.txt');
  const policy = { rename: true, delete: false, hideDotfiles: true };
  server.setPolicy(policy);
  await choose('Example.txt', 'Rename file');
  const dialog = page.getByRole('dialog');
  await dialog.waitFor();
  server.setPolicy({ ...policy, rename: false });
  await dialog.waitFor({ state: 'hidden' });
  await menu('Example.txt').click();
  assert.equal(await page.getByRole('menuitem', { name: 'Rename file' }).count(), 0);
  await page.keyboard.press('Escape');
  server.setPolicy(policy);
  await choose('Example.txt', 'Rename file');
  await page.getByLabel('New filename').fill('Changed.txt');
  await dialog.getByRole('button', { name: 'Rename', exact: true }).click();
  await page.getByRole('link', { name: 'Changed.txt 18 B' }).waitFor();
  server.setPolicy({ ...policy, delete: true });
  await choose('Changed.txt', 'Delete file');
  const confirm = page.getByRole('dialog', { name: 'Delete file' });
  await confirm.getByText('Changed.txt', { exact: true }).waitFor();
  await confirm.getByRole('button', { name: 'Cancel' }).click();
  await choose('Changed.txt', 'Delete file');
  server.setPolicy(policy);
  await confirm.waitFor({ state: 'hidden' });
  await menu('Changed.txt').click();
  assert.equal(await page.getByRole('menuitem', { name: 'Delete file' }).count(), 0);
  await page.keyboard.press('Escape');
  server.setPolicy({ ...policy, rename: false, delete: true });
  await choose('Changed.txt', 'Delete file');
  await confirm.getByRole('button', { name: 'Delete', exact: true }).click();
  await page.getByRole('link', { name: 'Changed.txt 18 B' }).waitFor({ state: 'hidden' });
  assert.deepEqual(await readdir(folder), ['Listening room', 'New arrival.txt']);
  const longName = 'Long folder name '.repeat(7).trimEnd();
  const parentDir = 'Listening room/First/Second/Third';
  const deepDir = parentDir + '/' + longName;
  await mkdir(path.join(folder, deepDir), { recursive: true });
  await page.setViewportSize({ width: 320, height: 720 });
  await page.goto(server.url + '/files?dir=' + encodeURIComponent(deepDir));
  const crumbs = page.getByRole('navigation', { name: 'Folder path' });
  const up = crumbs.getByRole('link', { name: 'Parent folder' });
  await up.waitFor();
  assert.equal(await crumbs.locator('a').count(), 1);
  assert.equal(await crumbs.locator('[aria-current]').textContent(), longName);
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await up.click();
  await page.getByText(longName, { exact: true }).and(page.locator('.file strong')).waitFor();
  assert.equal(new URL(page.url()).searchParams.get('dir'), parentDir);
  await page.goBack();
  await crumbs.getByText(longName, { exact: true }).waitFor();
  await page.getByRole('link', { name: 'Givetron', exact: true }).click();
  await crumbs.waitFor({ state: 'hidden' });
  await checkThumbnails(page, folder, server);
  await checkFivePhotoViewers(page, folder, server);
  await checkImages(page, folder, server);
  await checkUploads(page, folder, server);
  await checkDocuments(page, folder, server);
  await checkResume(page, folder, server);
  await checkSubtitles(page, folder, server);
  await checkMusic(page, folder, server);
  if (!resources) await checkSettings(browser);
  await page.goto(server.pairingUrl);
  await page.locator('.file').filter({ hasText: 'Music' }).click();
  await page.locator('.file').filter({ hasText: 'Apple renamed.mp3' }).click();
  const music = page.getByRole('region', { name: 'Music player' });
  await music.getByRole('button', { name: 'Pause', exact: true }).waitFor();
  await writeFile(path.join(folder, 'Music', 'Lyrics.md'), 'Verse one');
  await page.locator('.file').filter({ hasText: 'Lyrics.md' }).click();
  await page.getByText('Verse one', { exact: true }).waitFor();
  assert.equal(
    await page
      .locator('audio')
      .first()
      .evaluate((element) => element.paused),
    false,
  );
  await page.getByRole('button', { name: 'Close document' }).click();
  const captionsPage = await browser.newPage();
  await captionsPage.goto(server.url + '/files?dir=Captions');
  await captionsPage.locator('.file').filter({ hasText: 'Film.webm' }).click();
  await captionsPage.locator('.player video').evaluate((v) => {
    v.pause();
    v.currentTime = 0.2;
  });
  await captionsPage.getByRole('button', { name: 'Subtitles', exact: true }).click();
  await captionsPage
    .getByRole('dialog', { name: 'Subtitles' })
    .getByRole('button', { name: 'Turkish', exact: true })
    .click();
  await captionsPage.waitForFunction(
    () => document.querySelector('.player video')?.textTracks[0]?.activeCues?.[0]?.text === 'Yeni',
  );
  await server.stop();
  server = undefined;
  await captionsPage.locator('.player').waitFor({ state: 'hidden' });
  await captionsPage.close();
  await music.waitFor({ state: 'hidden' });
  assert.equal(await page.locator('audio').count(), 0);
  server = await start(port);
  await page.goto(server.url + '/files?dir=Resume');
  await page.locator('.file').filter({ hasText: 'Trip.webm' }).click();
  await page.getByRole('button', { name: 'Resume at 0:07' }).click();
  await page.waitForFunction(() => document.querySelector('.player video')?.currentTime >= 7);
  console.log('Headless browser check passed.');
} finally {
  await browser?.close();
  await server?.stop();
  await rm(temp, { recursive: true, force: true });
}
