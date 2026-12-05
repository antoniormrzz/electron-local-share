import { open, readFile, realpath, stat } from 'node:fs/promises';
import { constants, type BigIntStats } from 'node:fs';
import path from 'node:path';

export const identity = (s: BigIntStats) => s.dev + '/' + s.ino;

export async function privateDirectories(root: string, directories: string[]) {
  const names = new Set<string>();
  const ids = new Set<string>();
  for (const dir of directories) {
    const canonical = await realpath(dir);
    names.add(canonical);
    ids.add(identity(await stat(canonical, { bigint: true })));
  }
  if (ids.size) {
    for (let p = root; ; p = path.dirname(p)) {
      if (ids.has(identity(await stat(p, { bigint: true }))))
        throw new Error('Choose a share outside the application and its private settings.');
      if (path.dirname(p) === p) break;
    }
  }
  return (p: string, info: BigIntStats) => names.has(p) || ids.has(identity(info));
}

// Linux bind mounts can have the same device number as the share.
export function mountPoints(mountinfo: string) {
  return new Set(
    mountinfo
      .trimEnd()
      .split('\n')
      .map((line) => {
        const field = line.split(' ')[4];
        if (!field) throw new Error('Cannot verify filesystem mount boundaries.');
        return field.replace(/\\([0-7]{3})/g, (_, octal: string) =>
          String.fromCharCode(parseInt(octal, 8)),
        );
      }),
  );
}
export async function currentMounts() {
  return process.platform === 'linux'
    ? mountPoints(await readFile('/proc/self/mountinfo', 'utf8'))
    : undefined;
}
export async function mountId(fd: number) {
  const text = await readFile('/proc/self/fdinfo/' + fd, 'utf8');
  const id = /^mnt_id:\s*(\d+)$/m.exec(text)?.[1];
  if (!id) throw new Error('Cannot verify filesystem mount identity.');
  return id;
}
export async function rootMountId(root: string, expected: BigIntStats) {
  if (process.platform !== 'linux') return undefined;
  const dir = await open(root, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_DIRECTORY);
  try {
    if (identity(await dir.stat({ bigint: true })) !== identity(expected))
      throw new Error('Folder changed');
    return await mountId(dir.fd);
  } finally {
    await dir.close();
  }
}
