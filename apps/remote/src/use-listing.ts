import { useEffect, useRef, useState } from 'react';
import type { SharedFile } from '@givetron/protocol';
export function useListing(dir: string, revision: number) {
  const [files, setFiles] = useState<SharedFile[]>([]);
  const [folderKey, setFolderKey] = useState('');
  const [phase, setPhase] = useState<'loading' | 'ready' | 'error'>('loading');
  const [attempt, setAttempt] = useState(0);
  const reload = useRef<() => Promise<void>>(async () => {});
  useEffect(() => {
    const controller = new AbortController();
    let pending: Promise<void> | undefined;
    let dirty = false;
    // Coalesce events during a slow listing and fetch once more afterwards.
    async function read() {
      while (dirty && !controller.signal.aborted) {
        dirty = false;
        try {
          const response = await fetch('/api/filelist?dir=' + encodeURIComponent(dir), {
            signal: controller.signal,
          });
          if (!response.ok) throw new Error();
          const entries: SharedFile[] = await response.json();
          if (!controller.signal.aborted) {
            setFolderKey(response.headers.get('X-Givetron-Folder') ?? '');
            setFiles(entries);
            setPhase('ready');
          }
        } catch {
          if (!controller.signal.aborted) setPhase('error');
        }
      }
    }
    reload.current = () => {
      dirty = true;
      pending ??= read().finally(() => {
        pending = undefined;
      });
      return pending;
    };
    return () => controller.abort();
  }, [dir]);
  useEffect(() => {
    reload.current();
  }, [dir, revision, attempt]);
  function retry() {
    setPhase('loading');
    setAttempt((n) => n + 1);
  }
  return { files, folderKey, phase, retry, recheck: () => reload.current() };
}
