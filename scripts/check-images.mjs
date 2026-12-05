import assert from 'node:assert/strict';
import { copyFile, writeFile, unlink, utimes } from 'node:fs/promises';
import path from 'node:path';

export async function checkImages(page, folder, server) {
  const album = path.join(folder, 'Listening room');
  await copyFile(path.join(album, 'Cover.png'), path.join(album, 'Second.png'));
  await writeFile(path.join(album, 'Unreadable.png'), 'not an image');
  await utimes(path.join(album, 'Cover.png'), 30, 30);
  await utimes(path.join(album, 'Second.png'), 20, 20);
  await utimes(path.join(album, 'Unreadable.png'), 10, 10);
  await page.goto(server.url + '/files?dir=Listening%20room');
  await page.getByRole('searchbox').fill('Cover');
  await page.locator('.file').filter({ hasText: 'Second.png' }).waitFor({ state: 'hidden' });
  await page.locator('.file').filter({ hasText: 'Cover.png' }).click();
  const viewer = page.getByRole('dialog', { name: 'Image viewer' });
  const photo = (name) => viewer.getByRole('img', { name, exact: true });
  await photo('Cover.png').waitFor();
  const peer = await page.context().browser().newContext();
  try {
    const other = await peer.newPage();
    await other.goto(server.pairingUrl);
    await other.locator('.file').filter({ hasText: 'Listening room' }).click();
    const cover = other.locator('.file').filter({ hasText: 'Cover.png' });
    await cover.getByText(/File in use/).waitFor();
    await other.locator('.file').filter({ hasText: 'Second.png' }).click();
    await other.getByRole('img', { name: 'Second.png', exact: true }).waitFor();
    await photo('Cover.png').waitFor();
    await viewer.getByRole('button', { name: 'Previous image' }).click();
    // The last image is unreadable. The viewer recovers without looping indefinitely.
    await photo('Second.png').or(photo('Cover.png')).waitFor();
    await other.getByRole('button', { name: 'Close image viewer' }).click();
    if (await photo('Cover.png').count()) await page.keyboard.press('ArrowRight');
    await photo('Second.png').waitFor();
    const download = page.waitForEvent('download');
    await viewer.getByRole('link', { name: 'Download image' }).click();
    assert.equal((await download).suggestedFilename(), 'Second.png');
    await viewer.getByRole('button', { name: 'Play slideshow' }).click();
    await photo('Cover.png').waitFor({ timeout: 9000 });
    await viewer.getByRole('button', { name: 'Pause slideshow' }).click();
    await unlink(path.join(album, 'Cover.png'));
    await photo('Second.png').waitFor();
    assert.equal(await viewer.locator('img').count(), 1);
    await page.keyboard.press('Escape');
    await viewer.waitFor({ state: 'hidden' });
  } finally {
    await peer.close();
  }
}
