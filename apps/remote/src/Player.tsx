import { playbackSocket, mediaRef } from './playback';
import { useEffect, useRef, useState } from 'react';
import type { SharedFile } from '@givetron/protocol';
import { historyValue, saveHistory } from './viewer-history';
import CaptionedVideo from './CaptionedVideo';
import Icon from './Icon';

export default function Player({
  file,
  files,
  close,
}: {
  file: SharedFile;
  files: SharedFile[];
  close: () => void;
}) {
  const [status, setStatus] = useState<'opening' | 'ready' | 'failed' | 'ended'>('opening');
  const [bookmark] = useState(() => (file.media === 'video' ? historyValue(file.mediaId) : 0));
  const [pending, setPending] = useState(bookmark >= 5);
  const [start, setStart] = useState(0);
  function begin(position: number) {
    if (!position) saveHistory(file.mediaId, 0);
    setStart(position);
    setPending(false);
  }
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
    if (pending) return;
    const socket = playbackSocket({ relative, version });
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
  }, [relative, version, attempt, pending]);
  return (
    <section className="player">
      <button className="icon-button" aria-label="Close player" onClick={close}>
        <Icon name="close" />
      </button>
      <h2>{file.name}</h2>
      {file.media === 'video' && (
        <CaptionedVideo
          file={file}
          files={files}
          start={start}
          active={status === 'ready'}
          ended={() => finish('ended')}
          failed={() => finish('failed')}
        />
      )}
      {pending ? (
        <div className="resume-actions">
          <button onClick={() => begin(bookmark)}>
            Resume at {Math.floor(bookmark / 60)}:
            {String(Math.floor(bookmark % 60)).padStart(2, '0')}
          </button>
          <button onClick={() => begin(0)}>Start over</button>
        </div>
      ) : status === 'ready' ? (
        file.media !== 'video' && (
          <audio
            ref={mediaRef}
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
            setStart(0);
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
