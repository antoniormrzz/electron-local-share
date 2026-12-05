import { useEffect, useRef, useState } from 'react';
import type { useConnection } from './use-connection';

export const randomId = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(16)), (n) =>
    n.toString(16).padStart(2, '0'),
  ).join('');

export class DocumentRequestError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}
export async function documentPost(route: string, body: object) {
  const response = await fetch('/api/document-' + route, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok)
    throw new DocumentRequestError(
      response.status,
      result.error ?? 'The document request could not be completed.',
    );
  return result;
}
function release(token: string) {
  void fetch('/api/document-release', {
    method: 'POST',
    keepalive: true,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token }),
  }).catch(() => {});
}
type Session = { relative: string; version: string; tab: string };
export function useDocumentSession(
  session: Session | null,
  connection: ReturnType<typeof useConnection>,
) {
  const [grant, setGrant] = useState<{ session: Session; token: string } | null>(null);
  const [failure, setFailure] = useState('');
  const [attempt, retry] = useState(0);
  const holder = useRef('');
  const activeSession = useRef<Session | null>(null);
  useEffect(() => {
    activeSession.current = session;
    function relinquish() {
      if (holder.current) release(holder.current);
      holder.current = '';
    }
    window.addEventListener('pagehide', relinquish);
    return () => {
      activeSession.current = null;
      window.removeEventListener('pagehide', relinquish);
      relinquish();
    };
  }, [session]);
  useEffect(() => {
    if (!session || connection.status !== 'Connected' || !connection.policy.editText) return;
    let disposed = false;
    let renewing = false;
    let timer: ReturnType<typeof setTimeout>;
    async function renew() {
      if (renewing || disposed) return;
      renewing = true;
      clearTimeout(timer);
      try {
        const { token } = await documentPost('lease', session!);
        if (disposed) {
          if (activeSession.current !== session) release(token);
          return;
        }
        holder.current = token;
        setGrant({ session: session!, token });
        setFailure('');
        timer = setTimeout(renew, 10000);
      } catch (err) {
        if (disposed) return;
        setGrant(null);
        setFailure(err instanceof Error ? err.message : 'Could not reach the desktop.');
        if (!(err instanceof DocumentRequestError)) timer = setTimeout(renew, 1500);
      } finally {
        renewing = false;
      }
    }
    const foreground = () => {
      if (!document.hidden) void renew();
    };
    document.addEventListener('visibilitychange', foreground);
    void renew();
    return () => {
      document.removeEventListener('visibilitychange', foreground);
      disposed = true;
      clearTimeout(timer);
    };
  }, [session, connection.status, connection.policy.editText, attempt]);
  // A reconnect must wait for a new server acknowledgement before enabling Save.
  if (
    grant &&
    (connection.status !== 'Connected' || !connection.policy.editText || grant.session !== session)
  )
    setGrant(null);
  return {
    token:
      session &&
      grant?.session === session &&
      connection.status === 'Connected' &&
      connection.policy.editText
        ? grant.token
        : '',
    failure,
    retry: () => retry((n) => n + 1),
  };
}
