import assert from 'node:assert/strict';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';

export async function checkResume(page, folder, server) {
  const dir = path.join(folder, 'Resume');
  await mkdir(dir);
  // Triple the timecode scale of the five-second generated fixture.
  const bytes = await readFile(new URL('../apps/desktop/test/fixtures/seek.webm', import.meta.url));
  const scale = bytes.indexOf(Buffer.from('2ad7b1830f4240', 'hex'));
  assert(scale >= 0);
  bytes.writeUIntBE(3000000, scale + 4, 3);
  const movie = path.join(dir, 'Trip.webm');
  await writeFile(movie, bytes);
  const location = server.url + '/files?dir=Resume';
  const open = (p) => p.locator('.file').filter({ hasText: 'Trip.webm' }).click();
  const close = () => page.getByRole('button', { name: 'Close player' }).click();
  const resume = page.getByRole('button', { name: 'Resume at 0:07' });
  async function bookmark() {
    await page.waitForFunction(() => document.querySelector('.player video')?.readyState >= 1);
    await page.locator('.player video').evaluate(async (v) => {
      v.pause();
      await new Promise((resolve) => {
        v.addEventListener('seeked', resolve, { once: true });
        v.currentTime = 7;
      });
    });
  }
  await page.goto(location);
  await open(page);
  await bookmark();
  await close();
  await open(page);
  await resume.waitFor();
  assert.equal(await page.locator('.player video').count(), 0);
  const listing = await (await page.request.get(server.url + '/api/filelist?dir=Resume')).json();
  assert.equal(listing[0].inUse, false);
  await close();
  await page.reload();
  await open(page);
  await resume.click();
  await page.waitForFunction(() => document.querySelector('.player video')?.currentTime >= 7);
  await page.locator('.player video').evaluate((v) => v.pause());
  await close();

  const peer = await page.context().browser().newContext();
  try {
    const guest = await peer.newPage();
    await guest.addInitScript(() => {
      Object.defineProperty(window, 'localStorage', {
        get() {
          throw new Error('disabled');
        },
      });
    });
    await guest.goto(server.pairingUrl);
    await guest.goto(location);
    await open(guest);
    await guest.waitForFunction(() => document.querySelector('.player video')?.readyState >= 1);
  } finally {
    await peer.close();
  }
  await open(page);
  await page.getByRole('button', { name: 'Start over' }).click();
  await page.waitForFunction(() => {
    const v = document.querySelector('.player video');
    return v?.readyState >= 1 && v.currentTime < 1;
  });
  await bookmark();
  await page.locator('.player video').evaluate((v) => {
    v.currentTime = v.duration - 0.15;
    return v.play();
  });
  await page.getByRole('button', { name: 'Replay' }).waitFor();
  await close();
  await open(page);
  await bookmark();
  await close();
  await rename(movie, path.join(dir, 'Original.webm'));
  await writeFile(movie, bytes);
  await page.reload();
  await open(page);
  await page.locator('.player video').waitFor();
  await close();
}
