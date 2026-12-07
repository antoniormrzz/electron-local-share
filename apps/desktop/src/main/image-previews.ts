import { fork, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import type { FileHandle } from 'node:fs/promises';

export const imageInputLimit = 32 * 1024 * 1024;

// One lazy, reusable process owns the decoder, its CPU work and its working memory.
export class ImageDecoder {
  private worker: ChildProcess | undefined;
  private idle?: ReturnType<typeof setTimeout>;

  private start(script: string) {
    const child = fork(script, [], {
      execArgv: [],
      stdio: ['pipe', 'ignore', 'ignore', 'ipc'],
      serialization: 'advanced',
      env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', VIPS_DISC_THRESHOLD: '1g' },
    });
    const forget = () => {
      if (this.worker === child) this.worker = undefined;
    };
    child.once('exit', forget);
    child.on('error', forget);
    // A pipe can report EPIPE after its write callback, including during shutdown.
    child.stdin!.on('error', () => child.kill('SIGKILL'));
    this.worker = child;
    return child;
  }

  async render(script: string, handle: FileHandle, size: number) {
    clearTimeout(this.idle);
    const child = this.worker ?? this.start(script);
    const abort = new AbortController();
    const cancel = () => abort.abort();
    child.once('exit', cancel);
    child.once('error', cancel);
    const timeout = setTimeout(() => child.kill('SIGKILL'), 6000);
    try {
      const reply = once(child, 'message', { signal: abort.signal });
      const send = async () => {
        child.send(size);
        const buffer = Buffer.allocUnsafe(Math.min(65536, size));
        for (let offset = 0; offset < size;) {
          const { bytesRead } = await handle.read(
            buffer,
            0,
            Math.min(buffer.length, size - offset),
            offset,
          );
          if (!bytesRead || abort.signal.aborted) throw new Error('Preview interrupted');
          await new Promise<void>((resolve, reject) =>
            child.stdin!.write(buffer.subarray(0, bytesRead), (error) =>
              error ? reject(error) : resolve(),
            ),
          );
          offset += bytesRead;
        }
      };
      const [[tile]] = await Promise.all([reply, send()]);
      if (!Buffer.isBuffer(tile)) return null;
      // Keep exactly the encoded bytes, without retaining the IPC receive buffer.
      const bytes = Buffer.allocUnsafeSlow(tile.length);
      tile.copy(bytes);
      return bytes;
    } catch {
      this.close();
      return null;
    } finally {
      cancel();
      clearTimeout(timeout);
      child.removeListener('exit', cancel);
      child.removeListener('error', cancel);
      if (this.worker === child) this.idle = setTimeout(() => this.close(), 30000).unref();
    }
  }

  close() {
    clearTimeout(this.idle);
    this.worker?.kill('SIGKILL');
    this.worker = undefined;
  }
}

type Pending = { viewers: Set<() => boolean>; result: Promise<Buffer | null> };

export class ImagePreviews {
  private cache = new Map<string, Buffer>();
  private bytes = 0;
  private jobs = new Map<string, Pending>();
  private tail: Promise<unknown> = Promise.resolve();
  private epoch = 0;

  get(key: string, wanted: () => boolean, generate: () => Promise<Buffer | null>) {
    const hit = this.cache.get(key);
    if (hit) {
      this.cache.delete(key);
      this.cache.set(key, hit);
      return hit;
    }
    const pending = this.jobs.get(key);
    if (pending) {
      if (pending.viewers.size >= 32) return null;
      pending.viewers.add(wanted);
      return pending.result;
    }
    if (this.jobs.size >= 12) return null;
    const epoch = this.epoch;
    const viewers = new Set([wanted]);
    const result = this.tail
      .then(async () => {
        if (epoch !== this.epoch || !Array.from(viewers).some((alive) => alive())) return null;
        const tile = await generate();
        if (!tile || epoch !== this.epoch) return null;
        this.cache.set(key, tile);
        this.bytes += tile.length;
        while (this.bytes > 8 * 1024 * 1024 || this.cache.size > 4096) {
          const oldest = this.cache.entries().next().value!;
          this.cache.delete(oldest[0]);
          this.bytes -= oldest[1].length;
        }
        return tile;
      })
      .finally(() => {
        if (epoch === this.epoch) this.jobs.delete(key);
      });
    this.jobs.set(key, { viewers, result });
    this.tail = result.then(
      () => {},
      () => {},
    );
    return result;
  }

  clear() {
    this.epoch++;
    this.cache.clear();
    this.jobs.clear();
    this.bytes = 0;
    return this.tail;
  }
}
