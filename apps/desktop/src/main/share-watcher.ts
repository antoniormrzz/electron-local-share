import path from 'node:path';
import { privateUploadName } from '@givetron/protocol';
import { watch } from 'chokidar';

// Events only invalidate listings. Each viewer asks the ordinary authorized
// listing endpoint for its current directory; no filesystem paths go on the wire.
export function watchShare(root: string, device: number, changed: () => void) {
  let pending: NodeJS.Timeout | undefined;
  let fallback: NodeJS.Timeout | undefined;
  let closed = false;
  function invalidate() {
    if (closed || pending) return;
    pending = setTimeout(() => {
      pending = undefined;
      changed();
    }, 150);
  }
  const watcher = watch(root, {
    ignoreInitial: true,
    followSymlinks: false,
    ignored: (entry, info) =>
      privateUploadName(path.basename(entry)) || (!!info?.isDirectory() && info.dev !== device),
  });
  watcher.on('all', invalidate).once('ready', invalidate);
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
