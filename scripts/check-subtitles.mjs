import assert from 'node:assert/strict';
import { mkdir, writeFile, copyFile, unlink, readdir } from 'node:fs/promises';
import path from 'node:path';

export async function checkSubtitles(page, root, server) {
  const folder = path.join(root, 'Captions');
  await mkdir(folder);
  for (const name of ['Film.webm', 'Another.webm'])
    await copyFile(path.join(root, 'Listening room', 'Clip.webm'), path.join(folder, name));
  const srt = (first, second) =>
    '1\r\n00:00:00,000 --> 00:00:00,500\r\n' +
    first +
    '\r\n\r\n2\r\n00:00:00,500 --> 01:00:00,000\r\n' +
    second;
  await writeFile(path.join(folder, 'Film.tr.srt'), srt('Bir', 'İki'));
  await writeFile(path.join(folder, 'Another.tr.srt'), srt('Üç', 'Dört'));
  await writeFile(
    path.join(folder, 'Film.en.vtt'),
    'WEBVTT\n\n00:00.000 --> 01:00:00.000\nEnglish cue',
  );
  for (const language of ['da', 'de', 'fi', 'fr', 'it', 'pt', 'ro', 'sv', 'uk']) {
    await writeFile(path.join(folder, 'Film.' + language + '.srt'), srt('First', 'Second'));
  }
  const original = await readdir(folder);
  const viewport = page.viewportSize();
  const peerContext = await page.context().browser().newContext();
  const peer = await peerContext.newPage();
  const cc = (p) => p.getByRole('button', { name: 'Subtitles', exact: true });
  const menu = (p) => p.getByRole('dialog', { name: 'Subtitles' });
  async function open(p, name) {
    await p.locator('.file').filter({ hasText: name }).click();
    await p.waitForFunction(() => document.querySelector('.player video')?.readyState >= 1);
    await p.locator('.player video').evaluate((v) => {
      v.pause();
      v.currentTime = 0.2;
    });
  }
  async function choose(p, label) {
    await cc(p).click();
    await menu(p).getByRole('button', { name: label, exact: true }).click();
  }
  const cue = (p, text) =>
    p.waitForFunction((expected) => {
      const video = document.querySelector('.player video');
      return [...(video?.textTracks ?? [])].some(
        (t) => t.mode === 'showing' && t.activeCues?.[0]?.text === expected,
      );
    }, text);
  const reads = [];
  const observe = (r) => {
    if (/\/api\/file\/.*\.(?:srt|vtt)\?/i.test(r.url())) reads.push(r.url());
  };
  page.on('request', observe);
  try {
    await page.addInitScript(() => {
      window.subtitleUrls = new Set();
      const create = URL.createObjectURL.bind(URL),
        revoke = URL.revokeObjectURL.bind(URL);
      URL.createObjectURL = (blob) => {
        const url = create(blob);
        if (blob.type?.startsWith('text/vtt')) window.subtitleUrls.add(url);
        return url;
      };
      URL.revokeObjectURL = (url) => {
        window.subtitleUrls.delete(url);
        revoke(url);
      };
      const Native = window.WebSocket;
      window.WebSocket = class extends Native {
        constructor(...args) {
          super(...args);
          if (new URL(this.url).pathname === '/events') window.testEvents = this;
        }
      };
    });
    await page.goto(server.url + '/files?dir=Captions');
    await page.getByRole('searchbox').fill('.webm');
    await page.locator('.file').filter({ hasText: 'Film.tr.srt' }).waitFor({ state: 'hidden' });
    await open(page, 'Film.webm');
    const video = await page.locator('.player video').elementHandle();
    await page.setViewportSize({ width: 320, height: 640 });
    await cc(page).click();
    const deviceButton = menu(page).getByRole('button', { name: 'Open from this device…' });
    assert(
      await deviceButton.evaluate((button) => {
        const tracks = document.querySelector('.subtitle-tracks');
        return (
          button.getBoundingClientRect().bottom <= tracks.getBoundingClientRect().top &&
          tracks.scrollHeight > tracks.clientHeight &&
          !tracks.scrollTop &&
          document.documentElement.scrollWidth <= innerWidth
        );
      }),
    );
    await menu(page).getByRole('button', { name: 'Turkish', exact: true }).waitFor();
    assert.equal(reads.length, 0);
    await menu(page).getByRole('button', { name: 'Turkish', exact: true }).click();
    await cue(page, 'Bir');
    const timing = (p, name) => menu(p).getByRole('button', { name, exact: true }).click();
    await cc(page).click();
    await timing(page, 'Earlier 0.5s');
    await cue(page, 'İki');
    assert.equal(await video.evaluate((v) => v.textTracks[0].cues.length), 1);
    await timing(page, 'Reset');
    await cue(page, 'Bir');
    assert.equal(await video.evaluate((v) => v.textTracks[0].cues.length), 2);
    await timing(page, 'Later 0.5s');
    await page.waitForFunction(
      () => document.querySelector('.player video').textTracks[0].activeCues.length === 0,
    );
    await menu(page).getByRole('button', { name: 'Close subtitles' }).click();
    await video.evaluate((v) => {
      v.currentTime = 0.8;
    });
    await cue(page, 'Bir');
    assert.equal((await fetch(reads[0])).status, 403);

    await peer.goto(server.pairingUrl);
    await peer.goto(server.url + '/files?dir=Captions');
    await open(peer, 'Film.webm');
    assert.equal(await peer.locator('video track').count(), 0);
    await choose(peer, 'English');
    await cue(peer, 'English cue');
    await cue(page, 'Bir');
    await video.evaluate(async (v) => {
      v.loop = true;
      await v.play();
    });
    await choose(page, 'English');
    await cue(page, 'English cue');
    await cc(page).click();
    await timing(page, 'Earlier 0.5s');
    assert.equal(await video.evaluate((v) => v.textTracks[0].cues[0].endTime), 3599.5);
    await cue(page, 'English cue');
    await menu(page).getByRole('button', { name: 'Close subtitles' }).click();
    assert(await video.evaluate((v) => v === document.querySelector('.player video') && !v.paused));
    await video.evaluate((v) => {
      v.pause();
      v.loop = false;
      v.currentTime = 0.8;
    });
    await choose(page, 'Turkish');
    await cue(page, 'Bir');
    await writeFile(path.join(folder, 'Film.tr.srt'), srt('Yeni', 'Güncel'));
    await cue(page, 'Güncel');
    assert(
      await video.evaluate(
        (v) =>
          v === document.querySelector('.player video') &&
          v.paused &&
          Math.abs(v.currentTime - 0.8) < 0.02,
      ),
    );

    const posts = [];
    const noteRequest = (r) => {
      if (r.method() === 'POST') posts.push(r.url());
    };
    page.on('request', noteRequest);
    await cc(page).click();
    async function selectPrivate(first, second) {
      const picker = page.waitForEvent('filechooser');
      await deviceButton.click();
      await (
        await picker
      ).setFiles({
        name: 'Private.srt',
        mimeType: 'text/plain',
        buffer: Buffer.from(srt(first, second)),
      });
    }
    await selectPrivate('Local first', 'Local second');
    await cue(page, 'Local second');
    await cc(page).click();
    const cancelled = page.waitForEvent('filechooser');
    await deviceButton.click();
    await (await cancelled).setFiles([]);
    await cue(page, 'Local second');
    await timing(page, 'Later 0.5s');
    await cue(page, 'Local first');
    await menu(page).getByRole('button', { name: 'Close subtitles' }).click();
    await page.getByRole('button', { name: 'Close player' }).click();
    await open(page, 'Film.webm');
    await cc(page).click();
    await selectPrivate('Local first', 'Local second');
    await page.locator('.player video').evaluate((v) => {
      v.currentTime = 0.8;
    });
    await cue(page, 'Local first');
    await cc(page).click();
    await selectPrivate('Other first', 'Other second');
    await cue(page, 'Other second');
    page.off('request', noteRequest);
    assert.deepEqual(posts, []);
    assert.deepEqual((await readdir(folder)).sort(), original.sort());

    await open(page, 'Another.webm');
    await cue(page, 'Üç');
    await unlink(path.join(folder, 'Another.tr.srt'));
    await page.waitForFunction(
      () =>
        document.querySelector('.player video')?.textTracks.length === 0 &&
        window.subtitleUrls.size === 0,
    );
    await open(page, 'Film.webm');
    await cue(page, 'Yeni');
    await choose(page, 'Off');
    await page.getByRole('button', { name: 'Close player' }).click();
    await open(page, 'Film.webm');
    await cc(page).click();
    assert.equal(
      await menu(page)
        .getByRole('button', { name: 'Off', exact: true })
        .getAttribute('aria-pressed'),
      'true',
    );
    await writeFile(path.join(folder, 'Film.srt'), 'invalid subtitle');
    await menu(page).getByRole('button', { name: 'Default', exact: true }).click();
    await page.locator('.subtitle-bar').getByText('This file has no readable subtitles.').waitFor();

    let release;
    const gate = new Promise((resolve) => {
      release = resolve;
    });
    const routePattern = '**/api/file/Captions/Film.tr.srt?*';
    const delay = async (route) => {
      await gate;
      await route.abort().catch(() => {});
    };
    await page.route(routePattern, delay);
    async function startSlowRead() {
      const request = page.waitForRequest(routePattern);
      await choose(page, 'Turkish');
      await request;
    }
    try {
      await startSlowRead();
      await choose(page, 'English');
      await cue(page, 'English cue');
      await startSlowRead();
      await page.getByRole('button', { name: 'Close player' }).click();
      await page.waitForFunction(() => window.subtitleUrls.size === 0);
    } finally {
      release();
      await page.unroute(routePattern, delay);
    }
    await open(page, 'Film.webm');
    await cue(page, 'Yeni');
    await choose(page, 'English');
    await cue(page, 'English cue');
    await page.evaluate(() => window.testEvents.close());
    await page.locator('.player').waitFor({ state: 'hidden' });
    await open(page, 'Film.webm');
    await cue(page, 'English cue');
    server.reset();
    await page.locator('.player').waitFor({ state: 'hidden' });
    await page.waitForFunction(() => window.subtitleUrls.size === 0);
    await page.goto(server.pairingUrl);
  } finally {
    page.off('request', observe);
    await peerContext.close();
    if (viewport) await page.setViewportSize(viewport);
  }
}
