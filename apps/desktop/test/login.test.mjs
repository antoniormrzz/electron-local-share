import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { testDirectory } from '../../../scripts/test-workspace.mjs';
import { getLinuxLoginStartup, setLinuxLoginStartup } from '../src/main/login-startup.ts';
async function createConfigHome(t) {
  const directory = await testDirectory('login');
  t.after(() => rm(directory, { recursive: true, force: true }));
  return directory;
}

test('Linux login startup is opt-in and removes only its own entry when disabled', async (t) => {
  const configHome = await createConfigHome(t);
  const executable = '/opt/Givetron Builds/Givetron';
  assert.equal(await getLinuxLoginStartup(executable, configHome), 'disabled');
  await setLinuxLoginStartup(true, executable, configHome);
  const autostart = path.join(configHome, 'autostart');
  assert.match(
    await readFile(path.join(autostart, 'com.electron.givetronhome.desktop'), 'utf8'),
    /^Exec="\/opt\/Givetron Builds\/Givetron"$/m,
  );
  assert.equal(await getLinuxLoginStartup(executable, configHome), 'enabled');
  await writeFile(path.join(autostart, 'other.desktop'), 'Leave me alone.');
  await setLinuxLoginStartup(false, executable, configHome);
  await setLinuxLoginStartup(false, executable, configHome);
  assert.equal(await getLinuxLoginStartup(executable, configHome), 'disabled');
  assert.equal(await readFile(path.join(autostart, 'other.desktop'), 'utf8'), 'Leave me alone.');
});

test('Linux login startup respects desktop overrides and quotes executable paths', async (t) => {
  const configHome = await createConfigHome(t);
  const executable = '/opt/My $100% "setup" \\ folder/Givetron';
  await setLinuxLoginStartup(true, executable, configHome);
  const entry = path.join(configHome, 'autostart', 'com.electron.givetronhome.desktop');
  const contents = await readFile(entry, 'utf8');
  assert.ok(
    contents.includes(String.raw`Exec="/opt/My \\$100%% \\"setup\\" \\\\ folder/Givetron"`),
  );
  assert.equal(await getLinuxLoginStartup('/opt/New Location/Givetron', configHome), 'disabled');
  await writeFile(entry, `${contents}Hidden=true\n`);
  assert.equal(await getLinuxLoginStartup(executable, configHome), 'disabled');
});
