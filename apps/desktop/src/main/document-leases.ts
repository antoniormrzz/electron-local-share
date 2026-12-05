import { randomUUID } from 'node:crypto';

type Lease = {
  path: string;
  file: string;
  owner: string;
  tab: string;
  token: string;
  expires: number;
  timer: NodeJS.Timeout;
};
export class DocumentLeases {
  private entries = new Map<string, Lease>();
  private changed: () => void;
  private lifetime: number;
  constructor(changed: () => void, lifetime = 30_000) {
    this.changed = changed;
    this.lifetime = lifetime;
  }
  get(file: string) {
    const lease = this.entries.get(file);
    if (lease && lease.expires <= Date.now()) {
      this.remove(lease);
      return;
    }
    return lease;
  }
  acquire(file: string, path: string, owner: string, tab: string) {
    let lease = this.get(file);
    if (lease && (lease.owner !== owner || lease.tab !== tab || lease.path !== path)) return;
    const token = lease?.token ?? randomUUID();
    const timer = setTimeout(() => this.release(owner, token), this.lifetime);
    timer.unref();
    if (lease) clearTimeout(lease.timer);
    else this.changed();
    lease = { file, path, owner, tab, token, timer, expires: Date.now() + this.lifetime };
    this.entries.set(file, lease);
    return token;
  }
  private remove(lease: Lease) {
    clearTimeout(lease.timer);
    this.entries.delete(lease.file);
    this.changed();
  }
  release(owner: string, token: string) {
    for (const lease of this.entries.values()) {
      if (owner === lease.owner && token === lease.token) {
        this.remove(lease);
        return;
      }
    }
  }
  clear(keep?: (path: string) => boolean) {
    for (const lease of this.entries.values()) if (!keep?.(lease.path)) this.remove(lease);
  }
}
