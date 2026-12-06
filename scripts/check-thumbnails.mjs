import assert from 'node:assert/strict';
import { copyFile, mkdir, truncate, utimes } from 'node:fs/promises';
import path from 'node:path';

export async function checkThumbnails(page, folder, server) {
  const directory = path.join(folder, 'Video collection');
  await mkdir(directory);
  const clip = new URL('../apps/desktop/test/fixtures/seek.webm', import.meta.url);
  for (let i = 0; i < 240; i++) {
    const file = path.join(directory, 'Clip ' + String(i).padStart(3, '0') + '.webm');
    await copyFile(clip, file);
    // A sparse fixture lets the byte limit be measured without a large movie.
    if (!i) await truncate(file, 8 * 1024 * 1024);
    await utimes(file, 100, 100);
  }
  const collection = server.url + '/files?dir=Video%20collection';
  const requests = [];
  const requested = (request) => {
    if (new URL(request.url()).pathname.startsWith('/api/thumbnail/Video%20collection/'))
      requests.push(request);
  };
  page.on('request', requested);
  try {
    await page.setViewportSize({ width: 390, height: 720 });
    const firstSample = page.waitForResponse((r) =>
      new URL(r.url()).pathname.endsWith('/thumbnail/Video%20collection/Clip%20000.webm'),
    );
    await page.goto(collection);
    await page.getByText('240 items', { exact: true }).waitFor();
    const response = await firstSample;
    assert.equal(response.status(), 206);
    assert.equal(await response.headerValue('content-range'), 'bytes 0-524287/8388608');
    assert.equal((await response.body()).byteLength, 512 * 1024);
    const canvases = page.locator('.thumbnail canvas');
    // Wait for all visible complete clips, so an eager queue would also have issued its requests.
    await page.waitForFunction(() => {
      const visible = [...document.querySelectorAll('li')].slice(1).filter((row) => {
        const bounds = row.querySelector('.thumbnail').getBoundingClientRect();
        return bounds.top >= 0 && bounds.bottom <= innerHeight;
      });
      return visible.length > 0 && visible.every((row) => row.querySelector('canvas'));
    });
    assert((await canvases.count()) < 20);
    assert(requests.length < 20);
    const cachedName = await canvases
      .first()
      .locator('xpath=ancestor::li')
      .locator('.file strong')
      .innerText();
    const cachedUrl = requests
      .find((r) => decodeURIComponent(new URL(r.url()).pathname).endsWith('/' + cachedName))
      .url();
    const search = page.getByRole('searchbox');
    await search.fill('Clip 239');
    await page.getByText(cachedName, { exact: true }).waitFor({ state: 'hidden' });
    await canvases.first().waitFor();
    await search.fill(cachedName);
    await page.getByText(cachedName, { exact: true }).waitFor();
    await canvases.first().waitFor();
    assert.equal(requests.filter((r) => r.url() === cachedUrl).length, 1);
    await page.locator('.file').first().click();
    await page.locator('.player video').waitFor();
    const duringPlayback = requests.length;
    await search.fill('');
    await page.getByText('Clip 239.webm', { exact: true }).scrollIntoViewIfNeeded();
    await page.waitForTimeout(500);
    assert.equal(requests.length, duringPlayback);
    await page.getByRole('button', { name: 'Close player' }).click();
    await page.getByText('Clip 230.webm', { exact: true }).scrollIntoViewIfNeeded();
    await page.locator('li').filter({ hasText: 'Clip 230.webm' }).locator('canvas').waitFor();
    await search.fill('Clip 230');
    const previousUrl = requests.find((r) => r.url().includes('/Clip%20230.webm?')).url();
    const changed = page.waitForResponse((r) => {
      return (
        new URL(r.url()).pathname.endsWith('/thumbnail/Video%20collection/Clip%20230.webm') &&
        r.url() !== previousUrl
      );
    });
    await utimes(path.join(directory, 'Clip 230.webm'), 200, 200);
    assert.equal((await changed).status(), 206);
    assert(requests.every((r) => r.headers().range === 'bytes=0-524287'));
  } finally {
    page.off('request', requested);
  }
}
