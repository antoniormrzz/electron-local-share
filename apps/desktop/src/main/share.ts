import { ImageDecoder, ImagePreviews, imageInputLimit } from './image-previews.ts';
import { installDocumentSave } from './document-save.ts';
import { DocumentLeases } from './document-leases.ts';
import { Pairings, newInvite, sessionCookie } from './pairings.ts';
import { createHash, createHmac, randomBytes } from 'node:crypto';
import { promisify } from 'node:util';
import { execFile, spawnSync } from 'node:child_process';
import { installUploads, type UploadOptions } from './uploads.ts';
import { UploadStages } from './upload-stage.ts';
import {
  decodeDocument,
  documentLimit,
  isTextDocument,
  portableName,
  privateUploadName,
} from '@givetron/protocol';
import { watchShare } from './share-watcher.ts';
import { constants, lstatSync } from 'node:fs';
import { lstat, open, readdir, realpath, stat } from 'node:fs/promises';
import type { BigIntStats } from 'node:fs';
import type { FileHandle } from 'node:fs/promises';
import { createServer } from 'node:http';
import { WebSocketServer, WebSocket } from 'ws';
import { defaultPolicy } from '@givetron/protocol';
import type { ViewerPolicy } from '@givetron/protocol';
import { currentMounts, mountId, privateDirectories, rootMountId } from './share-boundary.ts';
import { lanAddress } from './network.ts';
export { lanAddress } from './network.ts';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import express from 'express';
import { lookup } from 'mime-types';
import type { Request, Response } from 'express';
import type { SharedFile } from '@givetron/protocol';

function readableSize(bytes: number) {
  const units = ['B', 'KB', 'MB', 'GB', 'TB', 'PB'];
  const i = Math.min(units.length - 1, Math.floor(Math.log(Math.max(1, bytes)) / Math.log(1024)));
  return `${Number((bytes / 1024 ** i).toFixed(1))} ${units[i]}`;
}

function safeName(name: string) {
  return (
    !!name &&
    name !== '.' &&
    name !== '..' &&
    !/[\/\0]/.test(name) &&
    (process.platform !== 'win32' || portableName(name))
  );
}

function sameFile(a: BigIntStats, b: BigIntStats) {
  return a.dev === b.dev && a.ino === b.ino;
}

function byteRange(header: string, size: number) {
  const match = /^bytes=(\d*)-(\d*)$/.exec(header);
  if (!match || (!match[1] && !match[2]) || !size) return null;
  const start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]));
  const end = match[1] && match[2] ? Math.min(size - 1, Number(match[2])) : size - 1;
  return Number.isSafeInteger(start) && Number.isSafeInteger(end) && start <= end && start < size
    ? { start, end }
    : null;
}

const musicTypes: Record<string, string> = {
  '.mp3': 'audio/mpeg',
  '.m4a': 'audio/mp4',
  '.aac': 'audio/aac',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.oga': 'audio/ogg',
  '.opus': 'audio/ogg; codecs=opus',
  '.flac': 'audio/flac',
  '.weba': 'audio/webm',
};

function inlineType(name: string) {
  const mime = musicTypes[path.extname(name).toLowerCase()] ?? lookup(name);
  if (!mime) return undefined;
  if (mime.startsWith('audio/') || mime.startsWith('video/')) return mime;
  if (
    ['image/jpeg', 'image/png', 'image/gif', 'image/webp', 'image/avif', 'image/bmp'].includes(mime)
  )
    return mime;
  if (mime === 'text/plain') return 'text/plain; charset=utf-8';
  return undefined;
}

export async function startShare(
  folder: string,
  port: number,
  assets: string,
  host = lanAddress(),
  pairings = new Pairings(),
  onChange = () => {},
  initialPolicy: ViewerPolicy = defaultPolicy,
  editHelper = path.resolve(
    'apps/desktop/resources',
    process.platform === 'win32' ? 'givetron-edit.exe' : 'givetron-edit',
  ),
  uploadOptions: UploadOptions & { privateDirectories?: string[]; imageWorker?: string } = {},
) {
  const selected = await lstat(folder, { bigint: true });
  if (!selected.isDirectory()) throw new Error('Choose an available folder in Settings.');
  const root = await realpath(folder);
  const rootId = await stat(root, { bigint: true });
  if (!rootId.isDirectory() || rootId.ino === 0n || !sameFile(rootId, selected))
    throw new Error('Choose an available folder in Settings.');
  const privateDir = await privateDirectories(root, uploadOptions.privateDirectories ?? []);
  const rootMount = await rootMountId(root, rootId);
  const readableFile = (info: BigIntStats) =>
    info.isFile() && info.nlink === 1n && info.ino !== 0n && info.dev === rootId.dev;
  const runHelper = promisify(execFile);
  async function inspectWindows(
    relative: string,
    info: BigIntStats,
    operation: 'inspect-directory' | 'inspect-file',
  ) {
    await runHelper(
      editHelper,
      [root, String(rootId.dev), String(rootId.ino), relative, String(info.ino), operation],
      { windowsHide: true, timeout: 3000 },
    );
  }
  const versionKey = randomBytes(32);
  // Unlike request versions, viewer history must survive a sharing restart.
  function mediaIdentity(relative: string, info: BigIntStats) {
    return createHash('sha256')
      .update(
        JSON.stringify([
          root,
          fileId(rootId),
          String(rootId.birthtimeNs),
          relative,
          fileId(info),
          String(info.birthtimeNs),
          String(info.ctimeNs),
          String(info.mtimeNs),
          String(info.size),
        ]),
      )
      .digest('base64url');
  }
  function version(relative: string, info: BigIntStats) {
    return createHmac('sha256', versionKey)
      .update(
        JSON.stringify([
          relative,
          String(info.dev),
          String(info.ino),
          String(info.ctimeNs),
          String(info.mtimeNs),
          String(info.size),
        ]),
      )
      .digest('base64url');
  }
  await readdir(root);
  async function checkRoot() {
    const current = await lstat(root, { bigint: true });
    if (!current.isDirectory() || !sameFile(rootId, current) || (await realpath(root)) !== root)
      throw new Error('Folder changed');
  }
  function visible(name: string) {
    return (
      safeName(name) &&
      !privateUploadName(name) &&
      !name.includes('\\') &&
      !(policy.hideDotfiles && name.startsWith('.'))
    );
  }
  async function directory(relative: unknown) {
    await checkRoot();
    if (typeof relative !== 'string') throw new Error('Invalid folder');
    let current = root;
    const mounts = await currentMounts();
    let info = rootId;
    for (const part of relative === '' ? [] : relative.split('/')) {
      if (!visible(part)) throw new Error('Unavailable folder');
      current = path.join(current, part);
      info = await lstat(current, { bigint: true });
      if (
        !info.isDirectory() ||
        info.ino === 0n ||
        info.dev !== rootId.dev ||
        mounts?.has(current) ||
        privateDir(current, info) ||
        (await realpath(current)) !== current
      )
        throw new Error('Unavailable folder');
    }
    if (process.platform === 'win32') await inspectWindows(relative, info, 'inspect-directory');
    return { path: current, info, mounts };
  }
  const holds = new Map<string, number>();
  let lockNotice: NodeJS.Timeout | undefined;
  function notifyLockChange() {
    if (stopped || lockNotice) return;
    lockNotice = setTimeout(() => {
      lockNotice = undefined;
      changed('usage');
    }, 40);
  }
  const documents = new DocumentLeases(notifyLockChange);
  function fileId(info: BigIntStats) {
    return info.dev + '/' + info.ino;
  }
  function hold(id: string) {
    const count = holds.get(id) ?? 0;
    holds.set(id, count + 1);
    if (!count) notifyLockChange();
    return () => {
      const left = holds.get(id)! - 1;
      if (left) holds.set(id, left);
      else {
        holds.delete(id);
        notifyLockChange();
      }
    };
  }
  const app = express();
  app.disable('x-powered-by');
  // The LAN response must never include Express development stack traces.
  app.set('env', 'production');
  app.use((_req, res, next) => {
    res.set({
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'DENY',
      'Cross-Origin-Resource-Policy': 'same-origin',
      'Referrer-Policy': 'no-referrer',
      'Cache-Control': 'no-store',
    });
    next();
  });
  let invite = newInvite();
  let origin = '';
  app.use((req, res, next) => {
    if ('http://' + req.headers.host !== origin) {
      res.status(403).end();
      return;
    }
    const paired = pairings.accepts(req.headers.cookie);
    if (req.path === '/' && req.query.token !== undefined) {
      if (paired && req.method === 'GET') {
        res.redirect(303, '/');
        return;
      }
      if (
        req.method !== 'GET' ||
        req.query.token !== invite ||
        /prefetch|preview/i.test([req.get('purpose'), req.get('sec-purpose')].join(' '))
      ) {
        res.status(403).end();
        return;
      }
      try {
        const { value, expires } = pairings.issue();
        res.cookie('givetron_session', value, {
          httpOnly: true,
          sameSite: 'lax',
          path: '/',
          expires,
        });
        invite = newInvite();
        onChange();
        res.redirect(303, '/');
      } catch {
        res.status(503).end();
      }
      return;
    }
    if (!paired) {
      res.status(403).end();
      return;
    }
    next();
  });
  app.get('/api/status', (_req, res) => res.status(204).end());
  app.get('/api/filelist', async (req, res) => {
    let directoryHandle: FileHandle | undefined;
    try {
      const relative = req.query.dir ?? '';
      const parent = await directory(relative);
      const folderInfo = await lstat(parent.path, { bigint: true });
      let listingPath = parent.path;
      if (rootMount !== undefined) {
        directoryHandle = await open(
          parent.path,
          constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW,
        );
        if (
          !sameFile(parent.info, await directoryHandle.stat({ bigint: true })) ||
          (await mountId(directoryHandle.fd)) !== rootMount
        )
          throw new Error('Folder changed');
        listingPath = '/proc/self/fd/' + directoryHandle.fd;
      }
      const entries = await readdir(listingPath, { withFileTypes: true });
      const files: (SharedFile & { mtime: number })[] = [];
      for (const entry of entries) {
        if (!visible(entry.name)) continue;
        const info = await lstat(path.join(listingPath, entry.name), { bigint: true }).catch(
          () => null,
        );
        if (
          !info ||
          info.dev !== rootId.dev ||
          parent.mounts?.has(path.join(parent.path, entry.name)) ||
          privateDir(path.join(parent.path, entry.name), info)
        )
          continue;
        if (info.isFile() || info.isDirectory() || info.isSymbolicLink()) {
          const kind = info.isDirectory()
            ? 'folder'
            : info.isSymbolicLink() || /\.(lnk|alias)$/i.test(entry.name)
              ? 'link'
              : readableFile(info)
                ? 'file'
                : 'restricted';
          const mime = kind === 'file' ? inlineType(entry.name) : undefined;
          const audioType =
            kind === 'file' ? musicTypes[path.extname(entry.name).toLowerCase()] : undefined;
          const itemPath = relative ? relative + '/' + entry.name : entry.name;
          files.push({
            ...(mime?.startsWith('video/')
              ? { media: 'video' as const }
              : mime?.startsWith('audio/')
                ? { media: 'audio' as const }
                : {}),
            ...(audioType
              ? {
                  audioType,
                  musicId: createHmac('sha256', versionKey)
                    .update(JSON.stringify([fileId(info), String(info.birthtimeNs), '']))
                    .digest('base64url'),
                }
              : {}),
            ...(kind === 'file' && (mime?.startsWith('video/') || /\.(srt|vtt)$/i.test(entry.name))
              ? { mediaId: mediaIdentity(itemPath, info) }
              : {}),
            kind,
            relative: itemPath,
            version: version(itemPath, info),
            inUse: holds.has(fileId(info)) || !!documents.get(fileId(info)),
            ...(mime?.startsWith('image/')
              ? { preview: 'image' as const }
              : mime?.startsWith('video/')
                ? { preview: 'video' as const }
                : {}),
            name: entry.name,
            size:
              kind === 'folder'
                ? 'Folder'
                : kind === 'link'
                  ? 'Shortcut'
                  : kind === 'restricted'
                    ? 'Restricted file'
                    : readableSize(Number(info.size)),
            url: itemPath.split('/').map(encodeURIComponent).join('/'),
            mtime: Number(info.mtimeMs),
          });
        }
      }
      if (!sameFile(parent.info, (await directory(relative)).info)) throw new Error();
      if (!sameFile(folderInfo, parent.info) || typeof relative !== 'string') throw new Error();
      if (
        stopped ||
        !pairings.accepts(req.headers.cookie) ||
        (relative && !relative.split('/').every(visible))
      ) {
        res.sendStatus(403);
        return;
      }
      res.set('X-Givetron-Folder', folderKey(relative, folderInfo));
      files.sort((a, b) => {
        if (a.kind === 'folder' && b.kind === 'folder') return a.name.localeCompare(b.name);
        if (a.kind === 'folder') return -1;
        if (b.kind === 'folder') return 1;
        return b.mtime - a.mtime || a.name.localeCompare(b.name);
      });
      const listed = files.filter((file) => visible(file.name));
      const videoCount = listed.reduce((count, file) => count + Number(file.media === 'video'), 0);
      res.json(
        listed.map((file) => ({
          name: file.name,
          size: file.size,
          url: file.url,
          media: file.media,
          audioType: file.audioType,
          musicId: file.musicId,
          mediaId: file.mediaId,
          kind: file.kind,
          relative: file.relative,
          preview: file.media === 'video' && videoCount > 10 ? undefined : file.preview,
          version: file.version,
          inUse: file.inUse,
        })),
      );
    } catch {
      res.status(503).json({ error: 'Shared folder is unavailable.' });
    } finally {
      await directoryHandle?.close();
    }
  });
  let stopped = false;
  function mayWrite(req: Request, key: 'upload' | 'createFolder' | 'editText') {
    return (
      !stopped &&
      req.get('origin') === origin &&
      policy[key] &&
      pairings.accepts(req.headers.cookie)
    );
  }
  function folderKey(dir: string, info: BigIntStats) {
    return createHmac('sha256', versionKey)
      .update(JSON.stringify([dir, String(info.dev), String(info.ino), String(info.birthtimeNs)]))
      .digest('base64url');
  }
  async function destination(dir: string, expected?: string) {
    const parent = await directory(dir);
    const info = await lstat(parent.path, { bigint: true });
    if (!info.isDirectory() || !sameFile(info, parent.info)) throw new Error();
    if (expected !== undefined && expected !== folderKey(dir, info))
      throw new Error('The destination folder changed.');
    return info.ino.toString();
  }
  async function documentEntry(relative: unknown, expected: unknown) {
    if (typeof relative !== 'string' || !isTextDocument(relative)) throw new Error();
    const parts = relative.split('/');
    if (!parts.every(visible)) throw new Error();
    const parent = await directory(parts.slice(0, -1).join('/'));
    const info = await lstat(path.join(parent.path, parts.at(-1)!), { bigint: true });
    if (
      !info.isFile() ||
      info.nlink !== 1n ||
      parent.mounts?.has(path.join(parent.path, parts.at(-1)!)) ||
      info.dev !== rootId.dev ||
      version('document:' + relative, info) !== expected
    )
      throw new Error();
    if (process.platform === 'win32') await inspectWindows(relative, info, 'inspect-file');
    return info;
  }
  const docOwner = (req: Request) => sessionCookie(req.headers.cookie) ?? '';
  app.post('/api/document-lease', express.json({ limit: '8kb' }), async (req, res) => {
    if (!mayWrite(req, 'editText')) {
      res.sendStatus(403);
      return;
    }
    const { relative, version: expected, tab } = req.body ?? {};
    if (typeof tab !== 'string' || !/^[a-f0-9]{32}$/.test(tab)) {
      res.sendStatus(400);
      return;
    }
    try {
      const info = await documentEntry(relative, expected);
      if (!mayWrite(req, 'editText') || !relative.split('/').every(visible)) {
        res.sendStatus(403);
        return;
      }
      if (info.size > BigInt(documentLimit)) {
        res.sendStatus(413);
        return;
      }
      const token = documents.acquire(fileId(info), relative, docOwner(req), tab);
      if (!token) {
        res.status(423).json({ error: 'Someone is editing this file.' });
        return;
      }
      res.json({ token });
    } catch {
      res.status(409).json({ error: 'This document changed. Reload the latest version.' });
    }
  });
  app.post('/api/document-release', express.json({ limit: '1kb' }), (req, res) => {
    if (req.get('origin') !== origin) {
      res.sendStatus(403);
      return;
    }
    documents.release(docOwner(req), req.body?.token);
    res.sendStatus(204);
  });
  const stages = new UploadStages(root, rootId.dev, rootId.ino, editHelper, uploadOptions.profile);
  const documentSaves = installDocumentSave(app, {
    stages,
    leases: documents,
    owner: docOwner,
    authorized: (req) => mayWrite(req, 'editText'),
    visible,
    entry: documentEntry,
    destination,
    changed,
  });
  const uploads = installUploads(app, {
    ...uploadOptions,
    stages,
    authorize: (req) => mayWrite(req, 'upload'),
    visible,
    destination,
    changed,
  });
  app.post(
    '/api/folders',
    (req, res, next) => {
      if (!mayWrite(req, 'createFolder')) {
        res.sendStatus(403);
        return;
      }
      next();
    },
    express.json({ limit: '8kb' }),
    async (req, res) => {
      const { dir, name, folderKey } = req.body ?? {};
      if (
        !portableName(name) ||
        !visible(name) ||
        typeof dir !== 'string' ||
        typeof folderKey !== 'string'
      ) {
        res.status(400).json({ error: 'Choose a portable folder name of up to 255 bytes.' });
        return;
      }
      try {
        const parent = await destination(dir, folderKey);
        if (
          !mayWrite(req, 'createFolder') ||
          ![...dir.split('/').filter(Boolean), name].every(visible)
        ) {
          res.sendStatus(403);
          return;
        }
        const result = spawnSync(
          editHelper,
          [
            root,
            String(rootId.dev),
            String(rootId.ino),
            dir ? dir + '/' + name : name,
            parent,
            'mkdir',
          ],
          { stdio: 'ignore', timeout: 3000, windowsHide: true },
        );
        if (result.error || result.status === 3) {
          res.status(503).json({ error: 'Folder creation is unavailable on this desktop.' });
          return;
        }
        if (result.status === 4) {
          res.status(409).json({ error: 'That name is already taken.' });
          return;
        }
        if (result.status !== 0) throw new Error();
        changed();
        res.status(201).end();
      } catch {
        res
          .status(409)
          .json({ error: 'The folder changed or the filesystem declined the new name.' });
      }
    },
  );
  for (const action of ['rename', 'delete'] as const)
    app.post(
      '/api/' + action,
      (req, res, next) => {
        if (req.get('origin') !== origin || !policy[action]) {
          res.status(403).end();
          return;
        }
        if (!req.is('application/json')) {
          res.status(415).end();
          return;
        }
        next();
      },
      express.json({ limit: '8kb' }),
      async (req, res) => {
        const { relative, version: expected, name } = req.body ?? {};
        const parts = typeof relative === 'string' ? relative.split('/') : [];
        if (
          !parts.length ||
          !parts.every(visible) ||
          (action === 'rename' && (!portableName(name) || !visible(name)))
        ) {
          res.status(400).json({ error: 'Choose a portable filename of at most 255 bytes.' });
          return;
        }
        try {
          const parent = await directory(parts.slice(0, -1).join('/'));
          const info = await lstat(path.join(parent.path, parts.at(-1)!), { bigint: true });
          if (parent.mounts?.has(path.join(parent.path, parts.at(-1)!))) throw new Error();
          if ((!info.isFile() && !info.isSymbolicLink()) || expected !== version(relative, info))
            throw new Error();
          if (
            stopped ||
            !pairings.accepts(req.headers.cookie) ||
            !policy[action] ||
            !parts.every(visible) ||
            (action === 'rename' && !visible(name))
          ) {
            res.status(403).end();
            return;
          }
          const id = fileId(info);
          if (holds.has(id) || documents.get(id)) {
            res.status(423).json({
              error: 'This file is in use. Try again after the file is released.',
            });
            return;
          }
          const result = spawnSync(
            editHelper,
            [
              root,
              String(rootId.dev),
              String(rootId.ino),
              relative,
              String(info.ino),
              String(info.ctimeNs),
              ...(action === 'rename' ? [name] : []),
            ],
            { stdio: 'ignore', timeout: 3000, windowsHide: true },
          );
          if (result.error) {
            res.status(503).json({ error: 'File editing is unavailable.' });
            return;
          }
          if (result.status === 3) {
            res
              .status(503)
              .json({ error: 'This desktop cannot enforce folder isolation for file edits.' });
            return;
          }
          if (result.status !== 0) throw new Error();
          revision++;
          broadcast();
          res.status(204).end();
        } catch {
          res.status(409).json({
            error:
              'The entry changed, the name is taken, or the filesystem declined the operation. Check the folder and try again.',
          });
        }
      },
    );
  // Bound all byte ranges for one visible video preview, even if the decoder
  // asks for the entire movie or seeks from its header to a distant keyframe.
  const imagePreviews = new ImagePreviews();
  const imageDecoder = new ImageDecoder();
  const imageWorker =
    uploadOptions.imageWorker ??
    path.resolve(path.dirname(editHelper), '../image-previews/worker.cjs');
  const previewBudgets = new Map<string, { remaining: number; expires: number }>();
  const previewLimit = 4 * 1024 * 1024;
  const previewChunk = 256 * 1024;
  function previewBudget(key: string) {
    const now = Date.now();
    for (const [id, budget] of previewBudgets) {
      if (budget.expires > now) break;
      previewBudgets.delete(id);
    }
    let budget = previewBudgets.get(key);
    if (!budget && previewBudgets.size < 512) {
      budget = { remaining: previewLimit, expires: now + 30000 };
      previewBudgets.set(key, budget);
    }
    return budget;
  }
  async function serveFile(
    req: Request,
    res: Response,
    purpose: 'file' | 'thumbnail' | 'document',
  ) {
    const parts = req.params.filename;
    const name = Array.isArray(parts) ? parts.at(-1) : undefined;
    if (!Array.isArray(parts) || !parts.every(visible) || !name) {
      res.sendStatus(404);
      return;
    }
    const type = inlineType(name);
    if (
      purpose === 'thumbnail' &&
      (!(type?.startsWith('image/') || type?.startsWith('video/')) ||
        req.query.download !== undefined)
    ) {
      res.sendStatus(404);
      return;
    }
    let handle: FileHandle | undefined;
    let release: (() => void) | undefined;
    try {
      const parentPath = parts.slice(0, -1).join('/');
      const parent = await directory(parentPath);
      const full = path.join(parent.path, name);
      const before = await lstat(full, { bigint: true });
      if (!readableFile(before) || parent.mounts?.has(full) || /\.(lnk|alias)$/i.test(name)) {
        res.sendStatus(404);
        return;
      }
      if (process.platform === 'win32')
        await inspectWindows(parts.join('/'), before, 'inspect-file');
      handle = await open(
        full,
        constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0),
      );
      const info = await handle.stat({ bigint: true });
      const size = Number(info.size);
      if (
        (purpose === 'thumbnail' || req.query.version !== undefined) &&
        req.query.version !== version(parts.join('/'), info)
      ) {
        res.status(409).end();
        return;
      }
      if (!sameFile(parent.info, (await directory(parentPath)).info) || !visible(name))
        throw new Error();
      const latest = await lstat(full, { bigint: true });
      if (
        !readableFile(info) ||
        !readableFile(latest) ||
        (rootMount !== undefined && (await mountId(handle.fd)) !== rootMount) ||
        !sameFile(info, before) ||
        (await realpath(full)) !== full ||
        !sameFile(info, latest)
      ) {
        res.sendStatus(404);
        return;
      }
      if (stopped || !pairings.accepts(req.headers.cookie) || !parts.every(visible)) {
        res.sendStatus(403);
        return;
      }
      if (purpose === 'document') {
        if (!isTextDocument(name)) {
          res.sendStatus(404);
          return;
        }
        if (size > documentLimit) {
          res.status(413).json({ error: 'This document exceeds 1 MiB.' });
          return;
        }
        const bytes = Buffer.alloc(size);
        let offset = 0;
        while (offset < size) {
          const { bytesRead } = await handle.read(bytes, offset, size - offset, offset);
          if (!bytesRead) break;
          offset += bytesRead;
        }
        const revision = version(parts.join('/'), info);
        if (
          offset !== size ||
          revision !== version(parts.join('/'), await handle.stat({ bigint: true }))
        ) {
          res.sendStatus(409);
          return;
        }
        try {
          if (stopped || !pairings.accepts(req.headers.cookie) || !parts.every(visible)) {
            res.sendStatus(403);
            return;
          }
          const text = decodeDocument(bytes);
          res.json({
            text,
            version: version('document:' + parts.join('/'), info),
            editable: info.nlink === 1n,
            editing: !!documents.get(fileId(info)),
          });
        } catch (err) {
          res.status(415).json({ error: (err as Error).message });
        }
        return;
      }
      if (purpose === 'thumbnail' && type?.startsWith('image/')) {
        if (!size || size > imageInputLimit) {
          res.status(413).end();
          return;
        }
        const file = handle;
        const relative = parts.join('/');
        const key = version(relative, info);
        const authorized = () =>
          !stopped && pairings.accepts(req.headers.cookie) && parts.every(visible);
        const tile = await imagePreviews.get(
          key,
          () => !res.destroyed && authorized(),
          () => imageDecoder.render(imageWorker, file, size),
        );
        if (res.destroyed) return;
        if (!authorized()) {
          res.sendStatus(403);
          return;
        }
        if (!tile) {
          res.status(503).end();
          return;
        }
        if (
          version(relative, await file.stat({ bigint: true })) !== key ||
          version(relative, await lstat(full, { bigint: true })) !== key
        ) {
          res.status(409).end();
          return;
        }
        if (!authorized()) {
          res.sendStatus(403);
          return;
        }
        res.type('image/webp').send(tile);
        return;
      }
      const range = req.headers.range ? byteRange(req.headers.range, size) : undefined;
      if (range === null) {
        res.set('Content-Range', `bytes */${size}`).sendStatus(416);
        return;
      }
      if (purpose === 'thumbnail' && req.query.preview !== undefined) {
        const token = req.query.preview;
        if (
          !type?.startsWith('video/') ||
          typeof token !== 'string' ||
          !/^[a-f0-9]{24}$/.test(token)
        ) {
          res.sendStatus(400);
          return;
        }
        if (req.method !== 'HEAD') {
          const budget = previewBudget(docOwner(req) + ':' + req.query.version + ':' + token);
          if (!budget || !budget.remaining || (!range && size > budget.remaining)) {
            res.status(429).end();
            return;
          }
          if (range)
            range.end = Math.min(
              range.end,
              range.start + Math.min(previewChunk, budget.remaining) - 1,
            );
          budget.remaining -= range ? range.end - range.start + 1 : size;
        }
      }
      if (!type || req.query.download === '1') res.attachment(name);
      res.set({
        'Content-Type': type ?? 'application/octet-stream',
        'Accept-Ranges': 'bytes',
        'Content-Length': String(range ? range.end - range.start + 1 : size),
      });
      if (!type) res.set('Content-Security-Policy', "sandbox; default-src 'none'");
      if (range) res.status(206).set('Content-Range', `bytes ${range.start}-${range.end}/${size}`);
      if (req.method === 'HEAD' || !size) {
        res.end();
        return;
      }
      const start = range?.start ?? 0,
        end = range?.end ?? size - 1;
      if (purpose === 'file') release = hold(fileId(info));
      const stream = handle.createReadStream({ start, end });
      stream.once('end', () => {
        if (stream.bytesRead !== end - start + 1) res.destroy();
      });
      await pipeline(stream, res);
    } catch {
      if (!res.headersSent && !res.destroyed) res.sendStatus(404);
      else if (!res.destroyed) res.destroy();
    } finally {
      try {
        await handle?.close();
      } finally {
        release?.();
      }
    }
  }
  app.get('/api/file/*filename', (req, res) => serveFile(req, res, 'file'));
  app.get('/api/document/*filename', (req, res) => serveFile(req, res, 'document'));
  app.get('/api/thumbnail/*filename', (req, res) => serveFile(req, res, 'thumbnail'));
  app.get('/settings', (_req, res) => res.redirect('/files'));
  app.get(['/', '/files'], (_req, res) => res.sendFile('index.html', { root: assets }));
  app.use(express.static(assets, { index: false, redirect: false }));
  app.use((_req, res) => res.sendStatus(404));
  const server = createServer(app);
  // Large uploads use an inactivity timeout while streaming.
  server.requestTimeout = 0;
  server.setTimeout(60_000);
  let policy = { ...initialPolicy };
  let revision = 0;
  const live = new WebSocketServer({ noServer: true, maxPayload: 1024, perMessageDeflate: false });
  const viewers = new Map<WebSocket, { cookie: string; alive: boolean; playback: boolean }>();
  function changed(change: 'files' | 'usage' = 'files') {
    if (!stopped) {
      revision++;
      broadcast(change);
    }
  }
  function snapshot(change?: 'files' | 'usage') {
    return JSON.stringify({ policy, revision, change });
  }
  function broadcast(change?: 'files' | 'usage') {
    for (const [ws, viewer] of viewers) {
      if (!pairings.accepts(viewer.cookie)) ws.terminate();
      else if (!viewer.playback && ws.readyState === WebSocket.OPEN) ws.send(snapshot(change));
    }
  }
  function disconnect() {
    for (const ws of viewers.keys()) ws.terminate();
    server.closeAllConnections();
  }
  async function openPlayer(ws: WebSocket, url: URL, cookie: string) {
    try {
      const relative = url.searchParams.get('file') ?? '';
      const parts = relative.split('/');
      const name = parts.pop()!;
      const type = inlineType(name);
      if (!visible(name) || !type?.match(/^(video|audio|image)\//)) throw new Error();
      const parent = await directory(parts.join('/'));
      // Validate the listed entry and install the lock in one event-loop turn,
      // serialized with the final check and native edit in the mutation handler.
      if (process.platform === 'win32')
        await inspectWindows(
          relative,
          await lstat(path.join(parent.path, name), { bigint: true }),
          'inspect-file',
        );
      const info = lstatSync(path.join(parent.path, name), { bigint: true });
      if (
        !readableFile(info) ||
        parent.mounts?.has(path.join(parent.path, name)) ||
        ![...parts, name].every(visible) ||
        version(relative, info) !== url.searchParams.get('version') ||
        stopped ||
        !pairings.accepts(cookie) ||
        ws.readyState !== WebSocket.OPEN
      )
        throw new Error();
      const id = fileId(info);
      ws.once('close', hold(id));
      ws.send('ready');
    } catch {
      ws.close(1008);
    }
  }
  server.on('upgrade', (req, socket, head) => {
    const playback = req.url?.startsWith('/playback?') === true;
    if (
      (!playback && req.url !== '/events') ||
      req.headers.origin !== origin ||
      'http://' + req.headers.host !== origin ||
      !pairings.accepts(req.headers.cookie)
    ) {
      socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
      return;
    }
    live.handleUpgrade(req, socket, head, (ws) => {
      const viewer = { cookie: req.headers.cookie!, alive: true, playback };
      viewers.set(ws, viewer);
      ws.on('error', () => ws.terminate());
      ws.on('close', () => viewers.delete(ws));
      ws.on('pong', () => {
        viewer.alive = true;
      });
      ws.on('message', () => ws.close(1008));
      if (playback) void openPlayer(ws, new URL(req.url!, origin), viewer.cookie);
      else ws.send(snapshot());
    });
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => {
      server.off('error', reject);
      resolve();
    });
  });
  const address = server.address();
  if (!address || typeof address === 'string')
    throw new Error('Could not determine the sharing address.');
  const closeWatch = watchShare(root, Number(rootId.dev), changed);
  const heartbeat = setInterval(() => {
    for (const [ws, viewer] of viewers) {
      if (!viewer.alive || !pairings.accepts(viewer.cookie)) {
        ws.terminate();
        continue;
      }
      viewer.alive = false;
      ws.ping();
    }
  }, 10000);
  heartbeat.unref();
  origin = `http://${host}:${address.port}`;
  return {
    url: origin,
    setPolicy(next: ViewerPolicy) {
      if (policy.editText && !next.editText) documentSaves.revoke();
      if (policy.upload && !next.upload) void uploads.reset();
      policy = { ...next };
      documents.clear((relative) => !!policy.editText && relative.split('/').every(visible));
      revision++;
      broadcast();
    },
    get pairingUrl() {
      return origin + '/?token=' + invite;
    },
    reset() {
      documentSaves.clear();
      documents.clear();
      void uploads.reset();
      previewBudgets.clear();
      void imagePreviews.clear();
      imageDecoder.close();
      pairings.reset();
      invite = newInvite();
      disconnect();
      onChange();
    },
    async stop() {
      stopped = true;
      const previews = imagePreviews.clear();
      imageDecoder.close();
      previewBudgets.clear();
      const saving = documentSaves.clear();
      documents.clear();
      const closing = new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      });
      clearInterval(heartbeat);
      clearTimeout(lockNotice);
      disconnect();
      live.close();
      await Promise.all([closing, closeWatch(), uploads.reset(), saving, previews]);
    },
  };
}
