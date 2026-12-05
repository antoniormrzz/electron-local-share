import path from 'node:path';
import { privateUploadName } from '@givetron/protocol';
import { watch } from 'chokidar';

// Events only invalidate listings. Each viewer asks the ordinary authorized
// listing endpoint for its current directory; no filesystem paths go on the wire.
export function watchShare(root: string, device: number, changed: () => void) {
  let pending: NodeJS.Timeout | undefined;
  let fallback: NodeJS.Timeout | undefined;
  let closed = false;
  let ready = false;
  const fileStates = new Map<string, string>();
  function invalidate() {
    if (closed || pending) return;
    pending = setTimeout(() => {
      pending = undefined;
      changed();
    }, 150);
  }
  const watcher = watch(root, {
    alwaysStat: true,
    followSymlinks: false,
    ignored: (entry, info) =>
      privateUploadName(path.basename(entry)) || (!!info?.isDirectory() && info.dev !== device),
  });
  watcher
    .on('all', (event, entry, info) => {
      // Windows can report a file change on read. Ignore access-time-only changes
      // so inspecting a thumbnail does not invalidate every connected viewer.
      if ((event === 'add' || event === 'change') && info) {
        const state = [
          info.dev,
          info.ino,
          info.size,
          info.mtimeMs,
          info.ctimeMs,
          info.nlink,
          info.mode,
        ].join('/');
        const previous = fileStates.get(entry);
        fileStates.set(entry, state);
        if (event === 'change' && previous === state) return;
      } else if (event === 'unlink') fileStates.delete(entry);
      if (ready) invalidate();
    })
    .once('ready', () => {
      ready = true;
      invalidate();
    });
  watcher.on('error', () => {
    // Keep connected views current if the filesystem exhausts native watches.
    if (!closed && !fallback) fallback = setInterval(invalidate, 5000);
  });
  return () => {
    closed = true;
    clearTimeout(pending);
    clearInterval(fallback);
    return watcher.close();
  };
}
