import { randomUUID } from 'node:crypto';
import { lstat, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { DesktopState, Settings } from '@givetron/protocol';

export function validPort(port: unknown): port is number {
  return typeof port === 'number' && Number.isInteger(port) && port >= 1 && port <= 65535;
}

const writes = new Map<string, Promise<void>>();

export async function saveSettings(userData: string, settings: Settings) {
  const key = path.resolve(userData);
  const previous = writes.get(key);
  const next = (previous ?? Promise.resolve())
    .catch(() => {})
    .then(() => writeSettings(key, settings));
  writes.set(key, next);
  try {
    await next;
  } finally {
    if (writes.get(key) === next) writes.delete(key);
  }
}

async function writeSettings(userData: string, settings: Settings) {
  await mkdir(userData, { recursive: true });
  const file = path.join(userData, 'settings-v2.json');
  const temp = file + '.' + randomUUID() + '.tmp';
  try {
    await writeFile(temp, JSON.stringify(settings), { mode: 0o600, flag: 'wx' });
    await rename(temp, file);
  } finally {
    await rm(temp, { force: true });
  }
}

export async function loadSettings(
  userData: string,
  appData: string,
  home: string,
): Promise<DesktopState> {
  const defaults = { port: 3000, folder: path.join(home, 'givetronshare') };
  const files = [
    path.join(userData, 'settings-v2.json'),
    ...[userData, path.join(appData, 'Givetron Home'), path.join(appData, 'givetron')].map((dir) =>
      path.join(dir, 'givetronhome.json'),
    ),
  ];
  for (const [index, file] of files.entries()) {
    let raw: string;
    try {
      raw = await readFile(file, 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') continue;
      return {
        settings: { port: 3000, folder: '' },
        url: null,
        issue: 'Saved settings could not be read. Choose a folder and save your settings.',
      };
    }
    let settings: Settings = { port: 3000, folder: '' };
    try {
      const data = JSON.parse(raw);
      const port = index ? data.settings?.port : data.port;
      const folder = index ? data.settings?.filesPath?.[0]?.path : data.folder;
      settings = {
        ...(!index && typeof data.adapter === 'string' && data.adapter
          ? { adapter: data.adapter }
          : {}),
        ...(!index && data.policy
          ? {
              policy: {
                editText: data.policy.editText === true,
                upload: data.policy.upload === true,
                createFolder: data.policy.createFolder === true,
                rename: data.policy.rename === true,
                delete: data.policy.delete === true,
                hideDotfiles: data.policy.hideDotfiles !== false,
              },
            }
          : {}),
        port: validPort(port) ? port : 3000,
        folder: typeof folder === 'string' && path.isAbsolute(folder) ? folder : '',
      };
      if (!validPort(port) || !settings.folder || !(await lstat(settings.folder)).isDirectory())
        throw new Error();
    } catch {
      return {
        settings,
        url: null,
        issue: 'Saved settings need attention. Choose an available folder and save your settings.',
      };
    }
    if (index) await saveSettings(userData, settings);
    return { settings, url: null, issue: null };
  }
  // Only create the dedicated directory on a genuinely fresh profile.
  try {
    await mkdir(defaults.folder, { recursive: true });
    if (!(await lstat(defaults.folder)).isDirectory())
      throw new Error('Default folder is unavailable');
    await saveSettings(userData, defaults);
    return { settings: defaults, url: null, issue: null };
  } catch {
    return {
      settings: defaults,
      url: null,
      issue: 'The default folder is unavailable. Choose a folder in Settings.',
    };
  }
}
