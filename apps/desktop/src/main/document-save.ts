import express, { type Express, type Request } from 'express';
import { createHash, randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import type { BigIntStats } from 'node:fs';
import { decodeDocument, documentLimit, isTextDocument, portableName } from '@givetron/protocol';
import type { UploadStages } from './upload-stage.ts';
import type { DocumentLeases } from './document-leases.ts';

class SaveError extends Error {
  status: number;
  constructor(status: number, reason: string) {
    super(reason);
    this.status = status;
  }
}
type Options = {
  stages: UploadStages;
  leases: DocumentLeases;
  owner: (req: Request) => string;
  authorized: (req: Request) => boolean;
  visible: (name: string) => boolean;
  entry: (relative: string, version: string) => Promise<BigIntStats>;
  destination: (dir: string, key: string) => Promise<string>;
  changed: () => void;
};

async function stageText(stages: UploadStages, bytes: Buffer) {
  const name = '.givetron-upload-' + randomUUID();
  const child = spawn(stages.helper, [...stages.args, name, '0', 'stage'], {
    stdio: ['pipe', 'pipe', 'ignore'],
    windowsHide: true,
  });
  const exited = new Promise<number | null>((resolve) => {
    child.once('error', () => resolve(null));
    child.once('close', resolve);
  });
  child.stdin.on('error', () => {});
  let record: ReturnType<UploadStages['identify']> | undefined;
  try {
    let line = '';
    for await (const chunk of child.stdout) {
      line += chunk;
      if (line.includes('\n') || line.length > 32) break;
    }
    if (!/^\d+\s*$/.test(line)) throw new SaveError(503, 'The desktop could not prepare the save.');
    record = stages.identify(name, line.trim());
    stages.remember(record);
    child.stdin.write('W');
    child.stdin.end(bytes);
    const status = await exited;
    if (status !== 0)
      throw new SaveError(
        status === 5 ? 507 : 503,
        'The desktop could not finish writing the file.',
      );
    return record;
  } catch (error) {
    child.stdin.destroy();
    await exited;
    if (record) stages.discard(record);
    throw error;
  }
}
export function installDocumentSave(app: Express, c: Options) {
  const receipts = new Map<string, string>();
  const pending = new Map<string, Promise<void>>();
  let generation = 0;
  app.post('/api/document-receipt', express.json({ limit: '1kb' }), (req, res) => {
    if (req.get('origin') !== 'http://' + req.headers.host) {
      res.sendStatus(403);
      return;
    }
    const saved = receipts.get(c.owner(req) + ':' + req.body?.operation);
    res.json({ saved: !!saved, pending: pending.has(c.owner(req) + ':' + req.body?.operation) });
  });
  app.post(
    '/api/document-save',
    (req, res, next) => {
      if (!c.authorized(req)) {
        res.sendStatus(403);
        return;
      }
      next();
    },
    express.json({ limit: 6 * documentLimit + 8192 }),
    async (req, res) => {
      const { relative, folderKey, text, version, token, operation } = req.body ?? {};
      const started = generation;
      let finish: (() => void) | undefined;
      let record: Awaited<ReturnType<typeof stageText>> | undefined;
      try {
        if (
          typeof relative !== 'string' ||
          typeof folderKey !== 'string' ||
          typeof operation !== 'string' ||
          !/^[a-f0-9]{32}$/.test(operation) ||
          typeof text !== 'string'
        )
          throw new SaveError(400, 'Invalid document request.');
        const parts = relative.split('/'),
          name = parts.at(-1)!,
          dir = parts.slice(0, -1).join('/');
        if (!portableName(name) || !isTextDocument(name) || !parts.every(c.visible))
          throw new SaveError(400, 'Choose a visible .txt or .md filename.');
        if (/[\uD800-\uDFFF]/u.test(text))
          throw new SaveError(415, 'The document must contain valid Unicode text.');
        const bytes = Buffer.from(text);
        if (bytes.length > documentLimit) throw new SaveError(413, 'The document exceeds 1 MiB.');
        try {
          decodeDocument(bytes);
        } catch {
          throw new SaveError(415, 'Only UTF-8 plain text can be saved.');
        }
        const owner = c.owner(req),
          key = owner + ':' + operation;
        const digest = createHash('sha256')
          .update(JSON.stringify([relative, folderKey, version ?? null, text]))
          .digest('hex');
        const verifiedReceipt = () => {
          const receipt = receipts.get(key);
          if (receipt && receipt !== digest)
            throw new SaveError(
              409,
              'This save request already completed with different contents.',
            );
          return !!receipt;
        };
        if (!verifiedReceipt()) {
          if (pending.has(key)) throw new SaveError(409, 'This save is already in progress.');
          pending.set(
            key,
            new Promise<void>((resolve) => {
              finish = () => {
                pending.delete(key);
                resolve();
              };
            }),
          );
          async function verify() {
            const parent = await c.destination(dir, folderKey);
            const info = version === undefined ? null : await c.entry(relative, version);
            if (generation !== started || !c.authorized(req) || !parts.every(c.visible))
              throw new SaveError(403, 'Text editing is unavailable.');
            if (info) {
              const lease = c.leases.get(info.dev + '/' + info.ino);
              if (
                !lease ||
                lease.owner !== owner ||
                lease.path !== relative ||
                lease.token !== token
              )
                throw new SaveError(423, 'Your editor no longer holds this file.');
            }
            return { parent, info };
          }
          await verify();
          record = await stageText(c.stages, bytes);
          const { parent, info } = await verify();
          if (!verifiedReceipt()) {
            const status = c.stages.run([
              relative,
              parent,
              info ? 'replace' : 'publish',
              record.name,
              record.inode,
              String(bytes.length),
              ...(info ? [String(info.ino), String(info.ctimeNs)] : []),
            ]);
            if (status === 4)
              throw new SaveError(409, 'That filename already exists. Choose another name.');
            if (status === 6)
              throw new SaveError(
                423,
                'Another program has this file open for writing. Close it and try saving again.',
              );
            if (status === 7)
              throw new SaveError(
                403,
                'Windows denied permission to replace this file. Check its read-only setting and folder permissions.',
              );
            if (status === 8)
              throw new SaveError(
                403,
                'Windows could not preserve this file’s permissions. Your draft is still here.',
              );
            if (status === 9)
              throw new SaveError(
                409,
                'This drive does not support safely replacing an open document. Your draft is still here.',
              );
            if (status !== 0)
              throw new SaveError(
                409,
                'The document changed or the desktop declined the save. Your draft is still here.',
              );
            receipts.set(key, digest);
            if (receipts.size > 512) receipts.delete(receipts.keys().next().value!);
            if (info) c.leases.release(owner, token);
            c.changed();
          }
        }
        res.json({ saved: true });
      } catch (error) {
        res.status(error instanceof SaveError ? error.status : 409).json({
          error:
            error instanceof SaveError
              ? error.message
              : 'The file or folder changed. Your draft is still here.',
        });
      } finally {
        try {
          if (record) c.stages.discard(record);
        } finally {
          finish?.();
        }
      }
    },
  );
  return {
    revoke() {
      generation++;
    },
    clear() {
      generation++;
      receipts.clear();
      return Promise.all(pending.values());
    },
  };
}
