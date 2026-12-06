import assert from 'node:assert/strict';
import { mkdir, writeFile, readdir, readFile, rename, rm } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { testDirectory } from '../../../scripts/test-workspace.mjs';
import { releasePackages, stagePackages } from '../../../scripts/stage-release.mjs';
import manifest from '../../../package.json' with { type: 'json' };

async function directory(t) {
  const dir = await testDirectory('release');
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

test('release staging requires the exact seven packages from the corresponding builds', async (t) => {
  const dir = await directory(t);
  const source = path.join(dir, 'artifacts');
  for (const [group, names] of Object.entries(releasePackages)) {
    const nested = path.join(source, group, 'out');
    await mkdir(nested, { recursive: true });
    for (const name of names) await writeFile(path.join(nested, name), name);
  }
  const staged = path.join(dir, 'complete');
  await stagePackages(source, staged);
  const names = Object.values(releasePackages).flat().sort();
  assert.equal(names.length, 7);
  assert.deepEqual((await readdir(staged)).sort(), names);
  const [mac] = releasePackages['givetron-macos-arm64'];
  const original = path.join(source, 'givetron-macos-arm64', 'out', mac);
  for (const invalid of [
    original.replace(manifest.version, '0.0.0'),
    path.join(source, 'givetron-macos-x64', mac),
  ]) {
    await rename(original, invalid);
    await assert.rejects(stagePackages(source, path.join(dir, 'invalid')), /Unexpected/);
    await rename(invalid, original);
  }
  const duplicate = path.join(source, 'givetron-macos-arm64', mac);
  await writeFile(duplicate, 'duplicate');
  await assert.rejects(stagePackages(source, path.join(dir, 'invalid')), /duplicate/);
  await rm(duplicate);
  await rm(original);
  await assert.rejects(stagePackages(source, path.join(dir, 'invalid')), /Missing/);
});

test('website keeps unavailable downloads as text and links only the published package for each platform', async () => {
  const website = new URL('../../../website/', import.meta.url);
  const script = await readFile(new URL('downloads.js', website), 'utf8');
  const html = await readFile(new URL('index.html', website), 'utf8');
  const keys = [...html.matchAll(/data-package="([^"]+)"/g)].map((m) => m[1]);
  const version = `${Number(manifest.version.split('.')[0]) + 1}.0.0`;
  const tag = 'v' + version;
  const repo = 'antoniormrzz/electron-local-share';
  const assets = Object.values(releasePackages)
    .flat()
    .map((name) => name.replace(manifest.version, version))
    .map((name) => ({
      name,
      browser_download_url: `https://github.com/${repo}/releases/download/${tag}/${name}`,
    }));
  const release = { tag_name: tag, draft: false, prerelease: false, assets };
  async function links(payload) {
    const found = new Map();
    const note = { textContent: 'fallback' };
    const items = keys.map((key) => ({
      dataset: { package: key },
      textContent: key,
      replaceChildren(link) {
        found.set(key, link.href);
      },
    }));
    let requested;
    await vm.runInNewContext(script, {
      fetch: async (url) => {
        requested = url;
        if (payload instanceof Error) throw payload;
        return { ok: !!payload, json: async () => payload };
      },
      document: {
        querySelectorAll: () => items,
        createElement: () => ({}),
        getElementById: () => note,
      },
    });
    assert.equal(requested, `https://api.github.com/repos/${repo}/releases/latest`);
    assert.equal(
      note.textContent,
      found.size ? `Download version ${version} for your computer.` : 'fallback',
    );
    return found;
  }
  for (const payload of [
    null,
    new Error('offline'),
    { ...release, draft: true },
    { ...release, prerelease: true },
    { ...release, tag_name: 'v0.0.0' },
    { ...release, tag_name: 'latest' },
    { ...release, assets: [] },
  ])
    assert.equal((await links(payload)).size, 0);
  const partial = await links({
    ...release,
    assets: [
      null,
      assets[0],
      { ...assets[1], browser_download_url: 'https://example.invalid/' },
      { ...assets[2], name: 'wrong-version.zip' },
    ],
  });
  assert.deepEqual([...partial], [['apple', assets[0].browser_download_url]]);
  const all = await links(release);
  assert.equal(all.size, 7);
  assert.deepEqual([...all.values()].sort(), assets.map((a) => a.browser_download_url).sort());
});

test(
  'Linux packaging adapter reads ASAR metadata and moves a matched package',
  {
    skip:
      process.platform === 'win32' && 'The Linux installer is only installed on Linux and macOS.',
  },
  async (t) => {
    const dir = await directory(t);
    const require = createRequire(import.meta.url);
    const { readMetadata, ElectronInstaller } = require('electron-installer-common');
    const { createPackage } = createRequire(require.resolve('electron-installer-common'))(
      '@electron/asar',
    );
    const resources = path.join(dir, 'bundle', 'Test.app', 'Contents', 'Resources');
    const app = path.join(dir, 'app');
    await mkdir(resources, { recursive: true });
    await mkdir(app);
    await writeFile(path.join(app, 'package.json'), JSON.stringify({ name: 'fixture' }));
    await createPackage(app, path.join(resources, 'app.asar'));
    assert.deepEqual(await readMetadata({ src: path.join(dir, 'bundle'), logger() {} }), {
      name: 'fixture',
    });
    const installer = new ElectronInstaller({});
    installer.packagePattern = path.join(dir, '*.rpm').split(path.sep).join('/');
    const dest = path.join(dir, 'out');
    installer.options = { dest, rename: path.join };
    await writeFile(path.join(dir, 'example.rpm'), 'fixture');
    await installer.movePackage();
    assert.deepEqual(installer.options.packagePaths, [path.join(dest, 'example.rpm')]);
    assert.equal(await readFile(installer.options.packagePaths[0], 'utf8'), 'fixture');
  },
);
