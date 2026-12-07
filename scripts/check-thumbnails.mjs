import assert from 'node:assert/strict';
import { copyFile, mkdir, open, readFile, unlink, utimes } from 'node:fs/promises';
import path from 'node:path';

export async function checkThumbnails(page, folder, server) {
  const directory = path.join(folder, 'Video collection');
  await mkdir(directory);
  const clip = new URL('../apps/desktop/test/fixtures/tail-index.mp4', import.meta.url);
  const bytes = await readFile(clip);
  const index = bytes.indexOf('moov') - 4;
  const mdat = bytes.indexOf('mdat') - 4;
  const padding = 16 * 1024 * 1024;
  assert.equal(bytes.readUInt32BE(mdat), 1);
  assert.equal(Number(bytes.readBigUInt64BE(mdat + 8)) + mdat, index);
  for (let i = 0; i < 10; i++) {
    const file = path.join(directory, 'Clip ' + String(i).padStart(3, '0') + '.mp4');
    await copyFile(clip, file);
    // Keep the encoded frames at the front and move the real MP4 index beyond a sparse gap.
    if (!i) {
      const handle = await open(file, 'r+');
      try {
        const length = Buffer.alloc(8);
        length.writeBigUInt64BE(bytes.readBigUInt64BE(mdat + 8) + BigInt(padding));
        await handle.write(length, 0, 8, mdat + 8);
        await handle.truncate(index);
        await handle.write(bytes.subarray(index), 0, bytes.length - index, index + padding);
      } finally {
        await handle.close();
      }
    }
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
    await page.goto(collection);
    await page.getByText('10 items', { exact: true }).waitFor();
    await page.locator('li').filter({ hasText: 'Clip 000.mp4' }).locator('canvas').waitFor();
    const firstRequests = requests.filter((r) => r.url().includes('/Clip%20000.mp4?'));
    assert(
      firstRequests.some((r) => Number(/^bytes=(\d+)-/.exec(r.headers().range)?.[1]) >= padding),
    );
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
    assert(new Set(requests.map((request) => request.url())).size < 20);
    const cachedName = await canvases
      .first()
      .locator('xpath=ancestor::li')
      .locator('.file strong')
      .innerText();
    const cachedUrl = requests
      .find((r) => decodeURIComponent(new URL(r.url()).pathname).endsWith('/' + cachedName))
      .url();
    const beforeSearch = requests.filter((r) => r.url() === cachedUrl).length;
    const search = page.getByRole('searchbox');
    await search.fill('Clip 009');
    await page.getByText(cachedName, { exact: true }).waitFor({ state: 'hidden' });
    await canvases.first().waitFor();
    await search.fill(cachedName);
    await page.getByText(cachedName, { exact: true }).waitFor();
    await canvases.first().waitFor();
    assert.equal(
      requests.filter((r) => r.url().split('&preview=')[0] === cachedUrl.split('&preview=')[0])
        .length,
      beforeSearch,
    );
    await page.locator('.file').first().click();
    await page.locator('.player video').waitFor();
    const duringPlayback = requests.length;
    await search.fill('');
    await page.getByText('Clip 009.mp4', { exact: true }).scrollIntoViewIfNeeded();
    await page.waitForTimeout(500);
    assert.equal(requests.length, duringPlayback);
    await page.getByRole('button', { name: 'Close player' }).click();
    await page.getByText('Clip 008.mp4', { exact: true }).scrollIntoViewIfNeeded();
    await page.locator('li').filter({ hasText: 'Clip 008.mp4' }).locator('canvas').waitFor();
    await search.fill('Clip 008');
    const previousUrl = requests.find((r) => r.url().includes('/Clip%20008.mp4?')).url();
    const changed = page.waitForResponse((r) => {
      return (
        new URL(r.url()).pathname.endsWith('/thumbnail/Video%20collection/Clip%20008.mp4') &&
        new URL(r.url()).searchParams.get('version') !==
          new URL(previousUrl).searchParams.get('version')
      );
    });
    await utimes(path.join(directory, 'Clip 008.mp4'), 200, 200);
    assert.equal((await changed).status(), 206);
    assert(requests.every((r) => new URL(r.url()).searchParams.has('preview')));

    // Watch the same folder cross the threshold while a search narrows it to one movie.
    await copyFile(clip, path.join(directory, 'Extra.mp4'));
    await page.getByText('11 items', { exact: true }).waitFor();
    await canvases.first().waitFor({ state: 'detached' });
    const videoRequests = () =>
      requests.filter((r) => new URL(r.url()).pathname.endsWith('.mp4')).length;
    const atLimit = videoRequests();
    await search.fill('Extra');
    await page.locator('.file').filter({ hasText: 'Extra.mp4' }).waitFor();
    await page.waitForTimeout(500);
    assert.equal(videoRequests(), atLimit);
    await page.locator('.file').filter({ hasText: 'Extra.mp4' }).click();
    await page.locator('.player video').waitFor();
    await page.getByRole('button', { name: 'Close player' }).click();
    await copyFile(
      new URL('../apps/desktop/assets/tray.png', import.meta.url),
      path.join(directory, 'Photo.png'),
    );
    await search.fill('');
    await page.locator('li').filter({ hasText: 'Photo.png' }).locator('canvas').waitFor();
    assert.equal(videoRequests(), atLimit);
    await unlink(path.join(directory, 'Extra.mp4'));
    await page.getByText('11 items', { exact: true }).waitFor(); // Ten movies plus one image.
    await page.locator('li').filter({ hasText: 'Clip 000.mp4' }).locator('canvas').waitFor();
  } finally {
    page.off('request', requested);
  }
}

export async function checkFivePhotoViewers(page, folder, server) {
  const directory = path.join(folder, 'Photos');
  await mkdir(directory);
  const fixture = new URL('../apps/desktop/assets/tray.png', import.meta.url);
  for (const name of ['Amber', 'Blue', 'Green']) {
    await copyFile(fixture, path.join(directory, name + '.png'));
  }
  const contexts = [];
  const pages = [];
  const originals = [];
  try {
    for (let i = 0; i < 5; i++) {
      const context = await page
        .context()
        .browser()
        .newContext({ viewport: { width: 390, height: 720 } });
      contexts.push(context);
      await context.request.get(server.pairingUrl);
      const phone = await context.newPage();
      phone.on('request', (request) => {
        if (new URL(request.url()).pathname.startsWith('/api/file/Photos/'))
          originals.push(request.url());
      });
      pages.push(phone);
    }
    await Promise.all(
      pages.map(async (phone) => {
        await phone.goto(server.url + '/files?dir=Photos');
        const search = phone.getByRole('searchbox');
        await search.fill('Blue');
        await phone.getByText('Amber.png', { exact: true }).waitFor({ state: 'hidden' });
        await phone.locator('li').filter({ hasText: 'Blue.png' }).locator('canvas').waitFor();
        await search.fill('');
        await phone.locator('li').filter({ hasText: 'Amber.png' }).locator('canvas').waitFor();
      }),
    );
    assert.deepEqual(originals, []);
  } finally {
    await Promise.all(contexts.map((context) => context.close()));
  }
}
