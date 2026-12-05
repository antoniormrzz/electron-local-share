import { copyFile, lstat, mkdir, readdir } from 'node:fs/promises';
import { constants } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import manifest from '../package.json' with { type: 'json' };

const version = manifest.version;
export const releasePackages = {
  'givetron-macos-arm64': [`Givetron-${version}-arm64.dmg`],
  'givetron-macos-x64': [`Givetron-${version}-x64.dmg`],
  'givetron-windows-x64': [`Givetron-win32-x64-${version}.zip`],
  'givetron-linux-x64': [`givetron_${version}_amd64.deb`, `givetron-${version}-1.x86_64.rpm`],
  'givetron-linux-arm64': [`givetron_${version}_arm64.deb`, `givetron-${version}-1.arm64.rpm`],
};

export async function stagePackages(source, destination) {
  const files = new Map();
  async function collect(directory, expected) {
    for (const item of await readdir(directory, { withFileTypes: true })) {
      const file = path.join(directory, item.name);
      if (item.isDirectory()) await collect(file, expected);
      else {
        if (
          !item.isFile() ||
          !expected.includes(item.name) ||
          files.has(item.name) ||
          !(await lstat(file)).size
        )
          throw new Error(`Unexpected, duplicate or empty asset: ${file}`);
        files.set(item.name, file);
      }
    }
  }
  for (const group of await readdir(source, { withFileTypes: true })) {
    if (!group.isDirectory() || !Object.hasOwn(releasePackages, group.name))
      throw new Error(`Unexpected artifact group: ${group.name}`);
    await collect(path.join(source, group.name), releasePackages[group.name]);
  }
  for (const name of Object.values(releasePackages).flat())
    if (!files.has(name)) throw new Error(`Missing package: ${name}`);
  await mkdir(destination);
  for (const [name, sourceFile] of files)
    await copyFile(sourceFile, path.join(destination, name), constants.COPYFILE_EXCL);
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  await stagePackages(process.argv[2], process.argv[3]);
