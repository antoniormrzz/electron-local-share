import { useEffect, useRef, useState } from 'react';
import type { SharedFile } from '@givetron/protocol';
export function useListing(dir: string, revision: number) {
  const [files, setFiles] = useState<SharedFile[]>([]);
  const [phase, setPhase] = useState<'loading' | 'ready' | 'error'>('loading');
  const [attempt, setAttempt] = useState(0);
  const reload = useRef<() => void>(() => {});
  useEffect(() => {
    const controller = new AbortController();
    let reading = false;
    let dirty = false;
    // Coalesce events during a slow listing and fetch once more afterwards.
    async function load() {
      dirty = true;
      if (reading) return;
      reading = true;
      while (dirty && !controller.signal.aborted) {
        dirty = false;
        try {
          const response = await fetch('/api/filelist?dir=' + encodeURIComponent(dir), {
            signal: controller.signal,
          });
          if (!response.ok) throw new Error();
          const entries: SharedFile[] = await response.json();
          if (!controller.signal.aborted) {
            setFiles(entries);
            setPhase('ready');
          }
        } catch {
          if (!controller.signal.aborted) setPhase('error');
        }
      }
      reading = false;
    }
    reload.current = load;
    return () => controller.abort();
  }, [dir]);
  useEffect(() => {
    reload.current();
  }, [dir, revision, attempt]);
  function retry() {
    setPhase('loading');
    setAttempt((n) => n + 1);
  }
  return { files, phase, retry };
}
