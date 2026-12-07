// Run the packaged app with a disposable profile and drive its normal renderer controls.
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { mkdir, writeFile, readFile, rm } from 'node:fs/promises';
import { testDirectory } from './test-workspace.mjs';
import { createServer } from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron } from 'playwright-core';
import sharp from 'sharp';
import jsQR from 'jsqr';
import { lanAddress } from '../apps/desktop/src/main/share.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const bundle = path.join(root, 'apps/desktop/out', `Givetron-${process.platform}-${process.arch}`);
const binary =
  process.argv[2] ||
  (process.platform === 'darwin'
    ? path.join(bundle, 'Givetron.app/Contents/MacOS/Givetron')
    : path.join(bundle, process.platform === 'win32' ? 'Givetron.exe' : 'Givetron'));
const screenshots = process.env.GIVETRON_SCREENSHOTS;
const temp = await testDirectory('native');
const profile = path.join(temp, 'profile');
const share = path.join(temp, 'Audio archive', 'Field sessions', 'Listening room');
const audioName = 'Evening radio.wav';
const filename = 'Session notes · 100%.txt';
const digest = (b) => createHash('sha256').update(b).digest('hex');
async function freePort() {
  const probe = createServer();
  await new Promise((resolve, reject) => probe.once('error', reject).listen(0, resolve));
  const port = probe.address().port;
  await new Promise((resolve) => probe.close(resolve));
  return port;
}
function wav() {
  const rate = 8000,
    samples = rate * 6;
  const bytes = Buffer.alloc(44 + samples * 2);
  bytes.write('RIFF');
  bytes.writeUInt32LE(bytes.length - 8, 4);
  bytes.write('WAVEfmt ', 8);
  bytes.writeUInt32LE(16, 16);
  bytes.writeUInt16LE(1, 20);
  bytes.writeUInt16LE(1, 22);
  bytes.writeUInt32LE(rate, 24);
  bytes.writeUInt32LE(rate * 2, 28);
  bytes.writeUInt16LE(2, 32);
  bytes.writeUInt16LE(16, 34);
  bytes.write('data', 36);
  bytes.writeUInt32LE(samples * 2, 40);
  return bytes;
}
let app;
try {
  await mkdir(share, { recursive: true });
  await mkdir(profile);
  if (screenshots) await mkdir(screenshots, { recursive: true });
  await writeFile(path.join(share, 'Field recording.bin'), randomBytes(40000));
  await writeFile(path.join(share, audioName), wav());
  await writeFile(
    path.join(share, 'Photo.png'),
    await readFile(path.join(root, 'apps/desktop/assets/tray.png')),
  );
  await writeFile(
    path.join(share, 'Video sample.webm'),
    await readFile(path.join(root, 'apps/desktop/test/fixtures/seek.webm')),
  );
  await writeFile(path.join(share, filename), 'Field notes from the listening room.\n');
  const port = await freePort();
  await writeFile(
    path.join(profile, 'givetronhome.json'),
    JSON.stringify({ settings: { port, filesPath: [{ path: share }] } }),
  );
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  const launch = () =>
    _electron.launch({
      executablePath: binary,
      env,
      args: [`--user-data-dir=${profile}`],
      timeout: 35000,
    });
  app = await launch();
  let owner = await app.firstWindow();
  owner.setDefaultTimeout(10000);
  await owner.getByRole('button', { name: 'Start sharing' }).waitFor();
  await owner.getByRole('button', { name: 'Settings', exact: true }).click();
  assert.equal(await owner.getByLabel('Sharing port').inputValue(), String(port));
  // Exercise the dialog result and persistence without an OS-specific picker driver.
  await app.evaluate(({ dialog }, folder) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [folder] });
  }, share);
  await owner.getByRole('button', { name: 'Choose folder' }).click();
  // The controlled switch reflects the preference after its IPC save finishes.
  await owner.getByRole('switch', { name: 'Allow text editing' }).click();
  await owner.getByRole('switch', { name: 'Allow text editing', checked: true }).waitFor();
  await owner.getByRole('button', { name: 'Save connection settings' }).click();
  assert(await owner.getByRole('switch', { name: 'Allow text editing' }).isChecked());
  await owner.getByRole('button', { name: 'Back', exact: true }).click();
  const occupied = createServer((socket) => socket.end());
  await new Promise((resolve, reject) =>
    occupied.once('error', reject).listen(port, lanAddress(), resolve),
  );
  try {
    await owner.getByRole('button', { name: 'Start sharing' }).click();
    await owner.getByRole('alert').filter({ hasText: 'Port is in use' }).waitFor();
    assert.equal(await owner.locator('.connection output').count(), 0);
  } finally {
    await new Promise((resolve) => occupied.close(resolve));
  }
  await owner.getByRole('button', { name: 'Start sharing' }).click();
  const output = owner.locator('.connection output');
  await output.waitFor();
  const url = (await output.textContent()).trim();
  const qr = await sharp(await owner.locator('.qr svg').screenshot())
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const pairingUrl = jsQR(new Uint8ClampedArray(qr.data), qr.info.width, qr.info.height)?.data;
  assert(
    pairingUrl &&
      new URL(pairingUrl).origin === url &&
      new URL(pairingUrl).searchParams.has('token'),
  );
  if (screenshots)
    await owner.screenshot({
      path: path.join(screenshots, 'desktop.png'),
      mask: [owner.locator('.qr')],
    });
  await owner.getByRole('button', { name: 'Settings', exact: true }).click();
  assert(await owner.getByLabel('Sharing port').isDisabled());
  await owner.getByRole('button', { name: 'Back', exact: true }).click();
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close());
  assert.equal(
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isVisible()),
    false,
  );
  assert.equal((await fetch(url + '/api/filelist')).status, 403);
  // Open a second sandboxed browser window with ordinary browser privileges.
  const visitorReady = app.waitForEvent('window');
  await app.evaluate(async ({ BrowserWindow }, url) => {
    const win = new BrowserWindow({
      width: 390,
      height: 750,
      useContentSize: true,
      webPreferences: { sandbox: true, nodeIntegration: false, contextIsolation: true },
    });
    await win.loadURL(url);
  }, pairingUrl);
  const visitor = await visitorReady;
  visitor.setDefaultTimeout(10000);
  await visitor.getByRole('link', { name: filename, exact: false }).first().waitFor();
  const tile = await visitor.evaluate(async () => {
    const entries = await (await fetch('/api/filelist')).json();
    const photo = entries.find((entry) => entry.name === 'Photo.png');
    const response = await fetch('/api/thumbnail/' + photo.url + '?version=' + photo.version);
    if (!response.ok) throw new Error('Packaged photo decoder returned ' + response.status);
    const image = await createImageBitmap(await response.blob());
    return [image.width, image.height];
  });
  assert.deepEqual(tile, [80, 80]);
  if (screenshots) await visitor.screenshot({ path: path.join(screenshots, 'browser.png') });
  // Exercise the native editing helper shipped inside the installer.
  await visitor.getByRole('button', { name: 'New text file', exact: true }).click();
  await visitor.getByLabel('Filename', { exact: true }).fill('Package check');
  await visitor
    .getByRole('textbox', { name: 'Document text' })
    .fill('Made by the packaged helper.');
  await visitor.getByRole('button', { name: 'Save', exact: true }).click();
  await visitor.getByText('Saved', { exact: true }).waitFor();
  assert.equal(
    await readFile(path.join(share, 'Package check.txt'), 'utf8'),
    'Made by the packaged helper.',
  );
  await visitor.getByRole('button', { name: 'Close document', exact: true }).click();
  await visitor.getByRole('searchbox').fill('no matching filenames');
  await visitor.getByText('No filenames match your search.').waitFor();
  await visitor.getByRole('searchbox').fill('SESSION');
  await visitor.waitForFunction(() => document.querySelectorAll('li').length === 1);
  await visitor.getByRole('button', { name: 'Actions for ' + filename }).click();
  const download = visitor.getByRole('menuitem', { name: 'Download', exact: true });
  const saved = path.join(temp, 'downloaded.txt');
  const downloaded = app.evaluate(
    ({ session }, target) =>
      new Promise((resolve, reject) => {
        const timeout = setTimeout(() => reject(new Error('Browser download timed out.')), 15000);
        session.defaultSession.once('will-download', (_event, item) => {
          item.setSavePath(target);
          item.once('done', (_event, status) => {
            clearTimeout(timeout);
            if (status === 'completed') resolve();
            else reject(new Error(status));
          });
        });
      }),
    saved,
  );
  await download.click();
  await downloaded;
  assert.equal(digest(await readFile(saved)), digest(await readFile(path.join(share, filename))));
  await visitor.getByRole('searchbox').fill('');
  await visitor.locator('.file').filter({ hasText: audioName }).click();
  await visitor.waitForFunction(() => {
    const a = document.querySelector('audio');
    return a && a.currentTime > 0;
  });
  await visitor.locator('audio').evaluate((a) => {
    a.currentTime = 3;
  });
  await visitor.waitForFunction(
    () =>
      !document.querySelector('audio').seeking && document.querySelector('audio').currentTime > 3.1,
  );
  await visitor.locator('.file').filter({ hasText: 'Video sample.webm' }).click();
  await visitor.waitForFunction(() => document.querySelector('video')?.currentTime > 0);
  await visitor.locator('video').evaluate((v) => {
    v.currentTime = 3;
  });
  await visitor.waitForFunction(
    () =>
      !document.querySelector('video').seeking && document.querySelector('video').currentTime > 3.1,
  );
  await visitor.getByText('Connected', { exact: true }).waitFor();
  await app.evaluate(({ app }) => app.emit('activate'));
  await owner.getByRole('button', { name: 'Stop sharing' }).click();
  await owner.getByRole('button', { name: 'Start sharing' }).waitFor();
  await assert.rejects(fetch(url));
  await owner.getByRole('button', { name: 'Start sharing' }).click();
  await output.waitFor();
  await app.close();
  app = undefined;
  await assert.rejects(fetch(url));
  app = await launch();
  owner = await app.firstWindow();
  await owner.getByRole('button', { name: 'Start sharing' }).waitFor();
  await owner.getByRole('button', { name: 'Settings', exact: true }).click();
  assert.equal(await owner.getByLabel('Sharing port').inputValue(), String(port));
  assert(await owner.getByRole('switch', { name: 'Allow text editing' }).isChecked());
  console.log(
    'PASS packaged application: migration, picker result, occupied-port retry, QR decode, locked settings, hidden-window sharing, native document creation, Chromium search/download SHA-256, audio/video playback and seeking, connection status, Stop, restart, Quit and relaunch.',
  );
} finally {
  try {
    await app?.close();
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
}
