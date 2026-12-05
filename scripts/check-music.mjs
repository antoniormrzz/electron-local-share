import assert from 'node:assert/strict';
import { mkdir, writeFile, utimes, rename } from 'node:fs/promises';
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
// MPEG-1 Layer III silence: 128 kbps at 44.1 kHz, empty side information.
function silentMp3() {
  const frame = Buffer.alloc(417);
  frame.writeUInt32BE(0xfffb9000);
  return Buffer.concat(Array(460).fill(frame));
}
export async function checkMusic(page, folder, server) {
  const wav = recording();
  const source = path.join(folder, 'Music');
  await mkdir(path.join(source, 'Nested'), { recursive: true });
  for (const [name, time] of [
    ['Oranges.wav', 10],
    ['Apple.mp3', 20],
    ['Nested/Another.wav', 30],
  ]) {
    const target = path.join(source, name);
    await writeFile(target, name.endsWith('.mp3') ? silentMp3() : wav);
    await utimes(target, time, time);
  }
  const preloaded = new Set();
  page.on('request', (r) => {
    const url = new URL(r.url());
    if (url.searchParams.has('version')) preloaded.add(decodeURIComponent(url.pathname));
  });
  await page.goto(server.url + '/files?dir=Music');
  const row = (p, name) => p.locator('.file').filter({ hasText: name });
  const player = page.getByRole('region', { name: 'Music player' });
  const button = (name) => player.getByRole('button', { name, exact: true });
  await page.getByRole('searchbox').fill('Apple');
  await row(page, 'Oranges.wav').waitFor({ state: 'hidden' });
  await row(page, 'Apple.mp3').click();
  await button('Pause').waitFor();
  await button('Pause').click();
  const audio = await player.locator('audio').elementHandle();
  await page.getByRole('searchbox').fill('');
  await row(page, 'Nested').click();
  await row(page, 'Another.wav').waitFor();
  assert(await audio.evaluate((a) => a === document.querySelector('.music-player audio')));
  assert(preloaded.has('/api/file/Music/Oranges.wav'));
  const renamed = page.waitForResponse(
    async (r) =>
      r.url().includes('filelist?dir=Music') &&
      r.ok() &&
      (await r.json()).some((f) => f.name === 'Tangerine.wav'),
  );
  await rename(path.join(source, 'Oranges.wav'), path.join(source, 'Tangerine.wav'));
  await renamed;
  // Follow a natural end, without a Next click, while viewing another folder.
  await audio.evaluate(async (a) => {
    a.currentTime = a.duration - 0.25;
    await a.play();
  });
  await player.getByText('Tangerine.wav', { exact: true }).waitFor();
  await button('Pause').click();
  assert.equal(await player.locator('audio').count(), 1);
  if (await page.evaluate(() => 'mediaSession' in navigator)) {
    assert.equal(await page.evaluate(() => navigator.mediaSession.metadata.title), 'Tangerine.wav');
  }
  await page.goBack();
  await row(page, 'Apple.mp3').waitFor();
  await button('Expand music player').click();
  await button('Previous track').click();
  await player.getByText('Apple.mp3', { exact: true }).waitFor();
  await button('Repeat off').click();
  await button('Repeat all').click();
  await button('Repeat one').waitFor();
  const repeated = await player.locator('audio').elementHandle();
  await repeated.evaluate(async (a) => {
    a.currentTime = a.duration - 0.2;
    await a.play();
  });
  await page.waitForFunction((a) => a.currentTime < 1 && !a.paused, repeated);
  assert(await repeated.evaluate((a) => a === document.querySelector('.music-player audio')));
  await button('Shuffle').click();
  assert.equal(await button('Shuffle').getAttribute('aria-pressed'), 'true');
  await button('Pause').click();
  await page.getByRole('link', { name: 'Parent folder', exact: true }).click();
  await row(page, 'Listening room').click();
  await button('Play').click();
  await row(page, 'Second.png').click();
  const photos = page.getByRole('dialog', { name: 'Image viewer' });
  await photos.getByRole('img', { name: 'Second.png' }).waitFor();
  assert(
    await repeated.evaluate(
      (a) => a === document.querySelector('.music-player audio') && !a.paused,
    ),
  );
  await photos.getByRole('button', { name: 'Close image viewer' }).click();
  await row(page, 'Clip.webm').click();
  await page.locator('.player video').waitFor();
  await player.waitFor({ state: 'hidden' });
  await page.getByRole('button', { name: 'Close player' }).click();
  // A rapid pair of skips must cancel the first opening lease/preload.
  await writeFile(path.join(source, 'Last.wav'), wav);
  await utimes(path.join(source, 'Last.wav'), 1, 1);
  await page.goto(server.url + '/files?dir=Music');
  await row(page, 'Apple.mp3').click();
  await button('Pause').waitFor();
  await button('Next track').evaluate((b) => {
    b.click();
    b.click();
  });
  await player.getByText('Last.wav', { exact: true }).waitFor();
  await button('Pause').waitFor();
  await button('Expand music player').click();
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  assert.equal(await page.locator('audio').count(), 1);
  await button('Close music player').click();

  const broken = path.join(source, 'Unreadable');
  await mkdir(broken);
  await writeFile(path.join(broken, 'Bad.mp3'), 'broken fixture');
  await row(page, 'Unreadable').click();
  await row(page, 'Bad.mp3').click();
  await player.getByText('No playable tracks left in this folder.').waitFor();
  await button('Close music player').click();
  // A second viewer starts playing after the first has already typed a new name.
  await page.goto(server.url + '/files?dir=Music');
  server.setPolicy({ rename: true, delete: true, hideDotfiles: true });
  await page.getByRole('button', { name: 'Actions for Apple.mp3' }).click();
  await page.getByRole('menuitem', { name: 'Rename file' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('New filename').fill('Apple renamed.mp3');
  const peer = await page.context().browser().newContext();
  try {
    const phone = await peer.newPage();
    await phone.goto(server.pairingUrl);
    await row(phone, 'Music').click();
    await row(phone, 'Apple.mp3').click();
    const peerPlayer = phone.getByRole('region', { name: 'Music player' });
    await peerPlayer.getByRole('button', { name: 'Pause', exact: true }).click();
    await dialog.getByText('File in use', { exact: true }).waitFor();
    const save = dialog.getByRole('button', { name: 'Rename', exact: true });
    assert(await save.isDisabled());
    await peerPlayer.getByRole('button', { name: 'Close music player' }).click();
    await dialog.getByText('File in use', { exact: true }).waitFor({ state: 'hidden' });
    assert.equal(await dialog.getByLabel('New filename').inputValue(), 'Apple renamed.mp3');
    await save.click();
    await row(page, 'Apple renamed.mp3').waitFor();

    // Two independent queues can play different files. Reset immediately tears down both.
    await row(page, 'Apple renamed.mp3').click();
    await row(phone, 'Tangerine.wav').click();
    await player.getByText('Apple renamed.mp3', { exact: true }).waitFor();
    await peerPlayer.getByText('Tangerine.wav', { exact: true }).waitFor();
    await peerPlayer.getByRole('button', { name: 'Pause', exact: true }).waitFor();
    await button('Pause').waitFor();
    server.reset();
    await player.waitFor({ state: 'hidden' });
    await peerPlayer.waitFor({ state: 'hidden' });
  } finally {
    await peer.close();
  }
}
