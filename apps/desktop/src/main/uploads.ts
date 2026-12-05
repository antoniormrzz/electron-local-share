import express from 'express';
import type { Express, Request, Response } from 'express';
import Busboy from 'busboy';
import { randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { statfs } from 'node:fs/promises';
import { Transform, type Writable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { portableName, selectionError, uploadLimits, uploadNames } from '@givetron/protocol';
import type { UploadEntry } from '@givetron/protocol';
import { UploadStages } from './upload-stage.ts';

class UploadError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}
type Item = UploadEntry & { saved?: string };
type Batch = {
  owner: string;
  dir: string;
  parent: string;
  items: Item[];
  folderKey: string;
  touched: number;
};
type Active = { owner: string; abort: AbortController; remaining: number; done?: Promise<void> };
export interface UploadOptions {
  profile?: string;
  limits?: typeof uploadLimits;
  freeBytes?: () => Promise<number>;
}
type Config = {
  stages: UploadStages;
  authorize: (req: Request) => boolean;
  visible: (name: string) => boolean;
  destination: (dir: string, expected: string) => Promise<string>;
  changed: () => void;
} & UploadOptions;

function reply(res: Response, err: unknown) {
  if (res.destroyed || res.headersSent) return;
  if (!res.req.complete) res.set('Connection', 'close');
  const known = err instanceof UploadError;
  res.status(known ? err.status : 409).json({
    error: known ? err.message : 'The destination changed or the filesystem declined the upload.',
  });
}

async function receive(
  req: Request,
  input: Writable,
  size: number,
  signal: AbortSignal,
  progress: (n: number) => void,
) {
  let parser;
  try {
    parser = Busboy({
      headers: req.headers,
      limits: { files: 1, fields: 0, parts: 2, fileSize: size + 1 },
    });
  } catch {
    throw new UploadError(400, 'Choose a file to upload.');
  }
  let bytes = 0,
    wire = 0,
    seen = false;
  const malformed = () => new UploadError(400, 'The file transfer was incomplete or malformed.');
  const counter = new Transform({
    transform(chunk, _enc, cb) {
      wire += chunk.length;
      cb(wire > size + 65536 ? malformed() : null, chunk);
    },
  });
  let fileDone: Promise<void> | undefined;
  parser.on('file', (field, stream) => {
    if (field !== 'file' || seen) {
      stream.resume();
      counter.destroy(malformed());
      return;
    }
    seen = true;
    stream.once('limit', () =>
      counter.destroy(new UploadError(413, 'The file exceeded its declared size.')),
    );
    stream.on('data', (chunk: Buffer) => {
      bytes += chunk.length;
      progress(chunk.length);
    });
    fileDone = pipeline(stream, input, { end: false, signal });
    fileDone.catch((e: Error) => counter.destroy(e));
  });
  for (const event of ['partsLimit', 'fieldsLimit', 'filesLimit'])
    parser.on(event, () => counter.destroy(malformed()));
  const abort = () => counter.destroy(new UploadError(409, 'Upload cancelled.'));
  const closed = () => {
    if (!req.complete) abort();
  };
  req.on('close', closed);
  signal.addEventListener('abort', abort, { once: true });
  req.setTimeout(60_000, abort);
  try {
    signal.throwIfAborted();
    const parsed = pipeline(counter, parser, { signal });
    req.pipe(counter);
    await parsed;
    await fileDone;
    if (!seen || bytes !== size) throw malformed();
  } finally {
    req.unpipe(counter);
    req.setTimeout(0);
    req.off('close', closed);
    req.off('timeout', abort);
    signal.removeEventListener('abort', abort);
  }
}

export function installUploads(app: Express, c: Config) {
  const batches = new Map<string, Batch>();
  const active = new Set<Active>();
  const limits = c.limits ?? uploadLimits;
  const stages = c.stages;
  const space =
    c.freeBytes ??
    (async () => {
      const s = await statfs(stages.root, { bigint: true });
      return Number(s.bavail * s.bsize);
    });
  stages.recover();
  app.use('/api/uploads', (req, res, next) => {
    if (!c.authorize(req)) {
      res.status(403).json({ error: 'Uploads are unavailable.' });
      return;
    }
    next();
  });
  const owner = (req: Request) =>
    req.headers
      .cookie!.split(';')
      .map((s) => s.trim())
      .find((s) => s.startsWith('givetron_session='))!;
  app.post('/api/uploads', express.json({ limit: '100kb' }), async (req, res) => {
    try {
      const { dir, files, folderKey } = req.body ?? {};
      if (typeof dir !== 'string' || typeof folderKey !== 'string' || !Array.isArray(files))
        throw new UploadError(400, 'Invalid upload selection.');
      const error = selectionError(files, limits);
      if (error) throw new UploadError(413, error);
      const parent = await c.destination(dir, folderKey);
      if (!c.authorize(req)) throw new UploadError(403, 'Uploads are unavailable.');
      const session = owner(req);
      const now = Date.now();
      for (const [key, batch] of batches)
        if (
          batch.touched < now - 24 * 3600_000 &&
          ![...active].some((a) => a.owner === batch.owner)
        )
          batches.delete(key);
      if ([...batches.values()].filter((b) => b.owner === session).length >= 64)
        throw new UploadError(
          429,
          'Finish or dismiss previous upload batches before starting another.',
        );
      const id = randomUUID();
      batches.set(id, {
        owner: session,
        dir,
        parent,
        folderKey,
        touched: now,
        items: files.map((f) => ({
          name: portableName(f?.name) ? f.name : '',
          size: f.size,
        })),
      });
      res.status(201).json({ id });
    } catch (err) {
      reply(res, err);
    }
  });
  app.delete('/api/uploads/:id', (req, res) => {
    const batch = batches.get(req.params.id as string);
    if (!batch || batch.owner !== owner(req)) {
      res.sendStatus(404);
      return;
    }
    batches.delete(req.params.id as string);
    res.status(204).end();
  });
  app.post(['/api/uploads/:id/:index', '/api/uploads/:id/:index/status'], async (req, res) => {
    const id = String(req.params.id),
      index = String(req.params.index);
    const batch = batches.get(id);
    if (!batch || batch.owner !== owner(req) || !/^(0|[1-9]\d?)$/.test(index)) {
      res.status(404).json({
        error:
          'This upload session has ended. Check the destination folder before selecting the file again.',
      });
      return;
    }
    const item = batch.items[Number(index)];
    if (!item) {
      res.status(404).json({
        error:
          'This upload session has ended. Check the destination folder before selecting the file again.',
      });
      return;
    }
    batch.touched = Date.now();
    if (item.saved) {
      res.json({ name: item.saved });
      return;
    }
    if (!portableName(item.name) || !c.visible(item.name)) {
      reply(res, new UploadError(400, 'Choose a portable, visible filename of up to 255 bytes.'));
      return;
    }
    if (active.size >= 2 || [...active].some((a) => a.owner === batch.owner)) {
      res.set('Retry-After', '1');
      reply(res, new UploadError(429, 'Waiting for another upload to finish.'));
      return;
    }
    if (req.path.endsWith('/status')) {
      res.status(204).end();
      return;
    }
    const task: Active = { owner: batch.owner, remaining: item.size, abort: new AbortController() };
    active.add(task);
    const { signal } = task.abort;
    const disconnected = () => {
      if (!res.writableEnded) task.abort.abort();
    };
    res.once('close', disconnected);
    function check() {
      if (
        signal.aborted ||
        batches.get(id) !== batch ||
        !c.authorize(req) ||
        !c.visible(item!.name) ||
        (batch!.dir && !batch!.dir.split('/').every(c.visible))
      )
        throw new UploadError(403, 'Upload permission or destination changed.');
    }
    async function transfer() {
      if (!batch || !item) return;
      if ((await c.destination(batch.dir, batch.folderKey)) !== batch.parent)
        throw new UploadError(409, 'The destination folder changed.');
      const free = await space();
      if (free < [...active].reduce((sum, a) => sum + a.remaining, 0))
        throw new UploadError(507, 'There is not enough space on the desktop.');
      check();
      const name = '.givetron-upload-' + randomUUID();
      const child = spawn(stages.helper, [...stages.args, name, '0', 'stage'], {
        stdio: ['pipe', 'pipe', 'ignore'],
        windowsHide: true,
      });
      const exited = new Promise<number | null>((resolve) => {
        child.once('error', () => resolve(null));
        child.once('close', (code) => resolve(code));
      });
      child.stdin.on('error', () => {
        /* The exit status gives the native failure reason. */
      });
      const stopChild = () => child.stdin.destroy();
      signal.addEventListener('abort', stopChild, { once: true });
      let record: ReturnType<UploadStages['identify']> | undefined;
      try {
        let line = '';
        for await (const chunk of child.stdout) {
          line += chunk.toString();
          if (line.includes('\n') || line.length > 32) break;
        }
        if (!/^\d+\s*$/.test(line))
          throw new UploadError(503, 'This desktop could not create a private upload file.');
        record = stages.identify(name, line.trim());
        stages.remember(record);
        check();
        child.stdin.write('W');
        await receive(req, child.stdin, item.size, signal, (n) => {
          task.remaining = Math.max(0, task.remaining - n);
        });
        child.stdin.end();
        const code = await exited;
        if (code === 5) throw new UploadError(507, 'The desktop ran out of space.');
        if (code !== 0)
          throw new UploadError(503, 'The desktop could not finish writing the file.');
        if ((await c.destination(batch.dir, batch.folderKey)) !== batch.parent)
          throw new UploadError(409, 'The destination folder changed.');
        check();
        for (const candidate of uploadNames(item.name)) {
          const relative = batch.dir ? batch.dir + '/' + candidate : candidate;
          const status = stages.run([
            relative,
            batch.parent,
            'publish',
            name,
            record.inode,
            String(item.size),
          ]);
          if (status === 4) continue;
          if (status !== 0)
            throw new UploadError(
              409,
              'The destination changed or the filesystem declined this name.',
            );
          item.saved = candidate;
          c.changed();
          res.status(201).json({ name: candidate });
          return;
        }
        throw new UploadError(
          409,
          'No available filename after 20 attempts. Rename the file and try again.',
        );
      } catch (err) {
        stopChild();
        if ((await exited) === 5) throw new UploadError(507, 'The desktop ran out of space.');
        throw err;
      } finally {
        stopChild();
        await exited;
        signal.removeEventListener('abort', stopChild);
        if (record) stages.discard(record);
      }
    }
    task.done = transfer()
      .catch((e) => reply(res, e))
      .finally(() => {
        res.off('close', disconnected);
        active.delete(task);
        batch.touched = Date.now();
      });
    await task.done;
  });
  return {
    async reset() {
      batches.clear();
      for (const task of active) task.abort.abort();
      await Promise.all([...active].map((a) => a.done));
    },
  };
}
