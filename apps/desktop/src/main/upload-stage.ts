import { spawnSync } from 'node:child_process';
import {
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';

type Identity = { name: string; inode: string; birth: string };

// Receipts live in the private application profile. A reserved-looking name alone
// never authorizes deleting a file, even when recovering from an unclean shutdown.
export class UploadStages {
  readonly root: string;
  readonly args: string[];
  readonly helper: string;
  readonly records?: string;
  constructor(root: string, dev: bigint, ino: bigint, helper: string, profile?: string) {
    this.root = root;
    this.args = [root, String(dev), String(ino)];
    this.helper = helper;
    if (profile) this.records = path.join(profile, 'upload-recovery', dev + '-' + ino);
  }
  identify(name: string, inode: string): Identity {
    const info = lstatSync(path.join(this.root, name), { bigint: true });
    if (
      !info.isFile() ||
      info.nlink !== 1n ||
      String(info.dev) !== this.args[1] ||
      String(info.ino) !== inode
    )
      throw new Error('Staging file changed.');
    return { name, inode, birth: String(info.birthtimeNs) };
  }
  remember(record: Identity) {
    if (!this.records) return;
    mkdirSync(this.records, { recursive: true, mode: 0o700 });
    writeFileSync(
      path.join(this.records, record.name),
      JSON.stringify({ ...record, ownerPid: process.pid }),
      {
        flag: 'wx',
        mode: 0o600,
        flush: true,
      },
    );
  }
  discard(record: Identity) {
    if (!/^\.givetron-upload-[\da-f-]{36}$/.test(record.name)) return;
    const info = lstatSync(path.join(this.root, record.name), {
      bigint: true,
      throwIfNoEntry: false,
    });
    if (
      info &&
      info.isFile() &&
      info.nlink === 1n &&
      String(info.dev) === this.args[1] &&
      String(info.ino) === record.inode &&
      String(info.birthtimeNs) === record.birth
    ) {
      const result = this.run([record.name, record.inode, String(info.ctimeNs)]);
      if (result !== 0) return;
    }
    if (this.records) {
      try {
        unlinkSync(path.join(this.records, record.name));
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
      }
    }
  }
  recover() {
    if (!this.records) return;
    let names;
    try {
      names = readdirSync(this.records);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return;
      throw err;
    }
    for (const name of names) {
      if (!/^\.givetron-upload-[\da-f-]{36}$/.test(name)) continue;
      try {
        const record = JSON.parse(readFileSync(path.join(this.records, name), 'utf8'));
        if (record.name !== name) continue;
        if (Number.isInteger(record.ownerPid) && record.ownerPid > 0) {
          try {
            process.kill(record.ownerPid, 0);
            continue;
          } catch (err) {
            if ((err as NodeJS.ErrnoException).code !== 'ESRCH') continue;
          }
        }
        this.discard(record);
      } catch {
        /* An unreadable receipt gives no authority to remove its file. */
      }
    }
  }
  run(args: string[]) {
    return spawnSync(this.helper, [...this.args, ...args], {
      stdio: 'ignore',
      windowsHide: true,
      timeout: 3000,
    }).status;
  }
}
