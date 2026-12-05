import { useEffect, useRef, useState } from 'react';
import type { SharedFile } from '@givetron/protocol';
import Icon from './Icon';

export default function Player({ file, close }: { file: SharedFile; close: () => void }) {
  const [status, setStatus] = useState<'opening' | 'ready' | 'failed' | 'ended'>('opening');
  const [attempt, setAttempt] = useState(0);
  const lease = useRef<WebSocket | null>(null);
  function finish(next: 'ended' | 'failed') {
    if (lease.current) {
      lease.current.onclose = null;
      lease.current.onmessage = null;
      lease.current.close();
    }
    setStatus(next);
  }
  const { relative, version } = file;
  useEffect(() => {
    const address = new URL('/playback', location.href);
    address.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
    address.search = new URLSearchParams({ file: relative, version }).toString();
    const socket = new WebSocket(address);
    lease.current = socket;
    socket.onmessage = (event) => {
      if (event.data === 'ready') setStatus('ready');
    };
    socket.onclose = () => setStatus('failed');
    return () => {
      socket.onmessage = null;
      socket.onclose = null;
      socket.close();
      lease.current = null;
    };
  }, [relative, version, attempt]);
  return (
    <section className="player">
      <button className="icon-button" aria-label="Close player" onClick={close}>
        <Icon name="close" />
      </button>
      <h2>{file.name}</h2>
      {status === 'ready' ? (
        file.media === 'video' ? (
          <video
            src={'/api/file/' + file.url}
            controls
            playsInline
            autoPlay
            onEnded={() => finish('ended')}
            onError={() => finish('failed')}
          />
        ) : (
          <audio
            src={'/api/file/' + file.url}
            controls
            autoPlay
            onEnded={() => finish('ended')}
            onError={() => finish('failed')}
          />
        )
      ) : status === 'ended' ? (
        <button
          onClick={() => {
            setStatus('opening');
            setAttempt((n) => n + 1);
          }}
        >
          Replay
        </button>
      ) : (
        <p role="status">{status === 'failed' ? 'This file could not be played.' : 'Opening…'}</p>
      )}
    </section>
  );
}
