import assert from 'node:assert/strict';
import { mkdir, writeFile, utimes } from 'node:fs/promises';
import path from 'node:path';

// Small, valid PCM recordings keep the test independent of hardware, codecs and personal media.
function recording() {
  const bytes = Buffer.alloc(44 + 8000 * 2 * 12);
  bytes.write('RIFF');
  bytes.writeUInt32LE(bytes.length - 8, 4);
  bytes.write('WAVEfmt ', 8);
  bytes.writeUInt32LE(16, 16);
  bytes.writeUInt16LE(1, 20);
  bytes.writeUInt16LE(1, 22);
  bytes.writeUInt32LE(8000, 24);
  bytes.writeUInt32LE(16000, 28);
  bytes.writeUInt16LE(2, 32);
  bytes.writeUInt16LE(16, 34);
  bytes.write('data', 36);
  bytes.writeUInt32LE(bytes.length - 44, 40);
  return bytes;
}
export async function checkMusic(page, folder, server) {
  const wav = recording();
  const source = path.join(folder, 'Music');
  await mkdir(path.join(source, 'Nested'), { recursive: true });
  for (const [name, time] of [
    ['Oranges.wav', 10],
    ['Apple.wav', 20],
    ['Nested/Another.wav', 30],
  ]) {
    const target = path.join(source, name);
    await writeFile(target, wav);
    await utimes(target, time, time);
  }
  await page.goto(server.url + '/files?dir=Music');
  const row = (p, name) => p.locator('.file').filter({ hasText: name });
  const player = page.getByRole('region', { name: 'Music player' });
  const button = (name) => player.getByRole('button', { name, exact: true });
  await page.getByRole('searchbox').fill('Apple');
  await row(page, 'Oranges.wav').waitFor({ state: 'hidden' });
  await row(page, 'Apple.wav').click();
  await button('Pause').waitFor();
  await button('Pause').click();
  const audio = await player.locator('audio').elementHandle();
  await page.getByRole('searchbox').fill('');
  await row(page, 'Nested').click();
  await row(page, 'Another.wav').waitFor();
  assert(await audio.evaluate((a) => a === document.querySelector('.music-player audio')));
  await button('Next track').click();
  await player.getByText('Oranges.wav', { exact: true }).waitFor();
  await button('Pause').click();
  await page.goBack();
  await row(page, 'Apple.wav').waitFor();
  await button('Expand music player').click();
  await button('Previous track').click();
  await player.getByText('Apple.wav', { exact: true }).waitFor();
  await button('Repeat off').click();
  await button('Repeat all').click();
  await button('Repeat one').waitFor();
  await button('Shuffle').click();
  assert.equal(await button('Shuffle').getAttribute('aria-pressed'), 'true');
  await button('Pause').click();
  await page.getByRole('link', { name: 'Shared folder', exact: true }).click();
  await row(page, 'Listening room').click();
  await row(page, 'Clip.webm').click();
  await page.locator('.player video').waitFor();
  await player.waitFor({ state: 'hidden' });
  await page.getByRole('button', { name: 'Close player' }).click();
}
