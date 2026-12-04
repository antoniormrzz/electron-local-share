import { useEffect, useState } from 'react';
import { defaultPolicy } from '@givetron/protocol';
import type { ViewerPolicy } from '@givetron/protocol';
export function useConnection() {
  const [connection, set] = useState<{
    status: 'Connected' | 'Reconnecting' | 'Pair again';
    policy: ViewerPolicy;
    revision: number;
  }>({ status: 'Reconnecting', policy: defaultPolicy, revision: 0 });
  useEffect(() => {
    let disposed = false;
    let retry: ReturnType<typeof setTimeout>;
    let socket: WebSocket;
    let version = 0;
    const controller = new AbortController();
    function connect() {
      socket = new WebSocket(new URL('/events', location.href.replace(/^http/, 'ws')));
      socket.onmessage = (e) => {
        if (disposed) return;
        const { policy } = JSON.parse(e.data);
        set({ status: 'Connected', policy, revision: ++version });
      };
      socket.onclose = async () => {
        if (disposed) return;
        set((s) => ({ ...s, status: 'Reconnecting', policy: defaultPolicy }));
        try {
          const r = await fetch('/api/status', { signal: controller.signal });
          if (!disposed && r.status === 403) {
            set((s) => ({ ...s, status: 'Pair again' }));
            return;
          }
        } catch {
          /* Listener may be stopped. */
        }
        if (!disposed) retry = setTimeout(connect, 1500);
      };
    }
    connect();
    return () => {
      disposed = true;
      clearTimeout(retry);
      controller.abort();
      socket.close();
    };
  }, []);
  return connection;
}
