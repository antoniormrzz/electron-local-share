import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync, rmSync } from 'node:fs';
import path from 'node:path';

const lifetime = 365 * 24 * 60 * 60 * 1000;
const token = () => randomBytes(32).toString('base64url');
const digest = (value: string) => createHash('sha256').update(value).digest('hex');
export function sessionCookie(header?: string) {
  return header
    ?.split(';')
    .map((v) => v.trim())
    .find((v) => v.startsWith('givetron_session='))
    ?.slice('givetron_session='.length);
}
export class Pairings {
  private file: string | undefined;
  private sessions: Record<string, number> = {};
  constructor(directory?: string) {
    if (!directory) return;
    this.file = path.join(directory, 'paired-browsers.json');
    try {
      const stored = JSON.parse(readFileSync(this.file, 'utf8'));
      for (const [key, expiry] of Object.entries(stored)) {
        if (/^[a-f0-9]{64}$/.test(key) && typeof expiry === 'number' && expiry > Date.now())
          this.sessions[key] = expiry;
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT')
        throw new Error('Paired browser settings could not be read.');
    }
  }
  accepts(header?: string) {
    const value = sessionCookie(header);
    return (
      !!value &&
      /^[A-Za-z0-9_-]{43}$/.test(value) &&
      (this.sessions[digest(value)] ?? 0) > Date.now()
    );
  }
  issue() {
    const sessions = Object.fromEntries(
      Object.entries(this.sessions).filter(([, expiry]) => expiry > Date.now()),
    );
    if (Object.keys(sessions).length >= 32)
      throw new Error('Reset connections before pairing more browsers.');
    const value = token();
    const expires = new Date(Date.now() + lifetime);
    this.save({ ...sessions, [digest(value)]: expires.getTime() });
    return { value, expires };
  }
  reset() {
    this.save({});
  }
  private save(next: Record<string, number>) {
    if (this.file) {
      mkdirSync(path.dirname(this.file), { recursive: true, mode: 0o700 });
      const tmp = this.file + '.' + randomUUID() + '.tmp';
      try {
        writeFileSync(tmp, JSON.stringify(next), { mode: 0o600, flag: 'wx' });
        renameSync(tmp, this.file);
      } finally {
        rmSync(tmp, { force: true });
      }
    }
    this.sessions = next;
  }
}
export const newInvite = token;
