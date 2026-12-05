import { useEffect, useEffectEvent, useRef, useState } from 'react';
import type { SharedFile } from '@givetron/protocol';
import Icon from './Icon';
import { playbackSocket } from './playback';

export default function ImageViewer({
  files,
  start,
  close,
}: {
  files: SharedFile[];
  start: SharedFile;
  close: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const touch = useRef<{ x: number; y: number } | null>(null);
  const [selected, select] = useState({ version: start.version, index: 0 });
  const [failed, setFailed] = useState<Set<string>>(() => new Set());
  const [playing, setPlaying] = useState(false);
  const [ready, setReady] = useState('');
  const [loaded, setLoaded] = useState('');
  const [visible, setVisible] = useState(!document.hidden);
  const images = files.filter((f) => f.preview === 'image' && !failed.has(f.version));
  const found = images.findIndex((f) => f.version === selected.version);
  const index = found < 0 ? Math.min(selected.index, images.length - 1) : found;
  const current = images[index];
  const version = current?.version;
  const relative = current?.relative;
  if (current && (selected.version !== version || selected.index !== index))
    select({ version: current.version, index });
  function move(step: number) {
    const next = (index + step + images.length) % images.length;
    if (images[next]) select({ version: images[next].version, index: next });
  }
  const advance = useEffectEvent(() => move(1));
  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    const sync = () => setVisible(!document.hidden);
    document.addEventListener('visibilitychange', sync);
    return () => {
      element.close();
      document.removeEventListener('visibilitychange', sync);
    };
  }, []);
  useEffect(() => {
    if (!version || !relative) return;
    const ws = playbackSocket({ relative, version });
    ws.onmessage = (event) => {
      if (event.data === 'ready') setReady(version);
    };
    ws.onclose = () => setFailed((prev) => new Set(prev).add(version));
    return () => {
      ws.onclose = ws.onmessage = null;
      ws.close();
    };
  }, [relative, version]);
  const multiple = images.length > 1;
  useEffect(() => {
    if (!playing || !visible || !version || loaded !== version || !multiple) return;
    const timer = setTimeout(advance, 5000);
    return () => clearTimeout(timer);
  }, [playing, visible, loaded, version, multiple]);
  const url =
    current && '/api/file/' + current.url + '?version=' + encodeURIComponent(current.version);
  return (
    <dialog
      className="image-viewer"
      ref={dialog}
      aria-label="Image viewer"
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      onKeyDown={(e) => {
        if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
          e.preventDefault();
          move(e.key === 'ArrowRight' ? 1 : -1);
        }
      }}
    >
      <div className="photo-toolbar">
        <strong>{current?.name}</strong>
        {url && (
          <a
            className="icon-button"
            aria-label="Download image"
            href={url + '&download=1'}
            download
          >
            <Icon name="download" />
          </a>
        )}
        <button className="icon-button" aria-label="Close image viewer" onClick={close}>
          <Icon name="close" />
        </button>
      </div>
      <div
        className="photo-frame"
        onTouchStart={(e) => {
          const p = e.touches[0];
          touch.current = e.touches.length === 1 && p ? { x: p.clientX, y: p.clientY } : null;
        }}
        onTouchCancel={() => {
          touch.current = null;
        }}
        onTouchEnd={(e) => {
          const p = e.changedTouches[0],
            from = touch.current;
          touch.current = null;
          if (!p || !from) return;
          const dx = p.clientX - from.x;
          if (Math.abs(dx) > 50 && Math.abs(dx) > 1.5 * Math.abs(p.clientY - from.y))
            move(dx < 0 ? 1 : -1);
        }}
      >
        {current && ready === version && url ? (
          <img
            key={version}
            src={url}
            alt={current.name}
            onLoad={() => setLoaded(current.version)}
            onError={() => setFailed((prev) => new Set(prev).add(current.version))}
          />
        ) : (
          <p role="status">
            {current ? 'Opening image…' : 'No viewable images remain in this folder.'}
          </p>
        )}
      </div>
      {images.length > 1 && (
        <div className="photo-controls">
          <button className="icon-button" aria-label="Previous image" onClick={() => move(-1)}>
            <Icon name="left" />
          </button>
          <span>
            {index + 1} / {images.length}
          </span>
          <button
            className="icon-button"
            aria-label={playing ? 'Pause slideshow' : 'Play slideshow'}
            onClick={() => setPlaying(!playing)}
          >
            <Icon name={playing ? 'pause' : 'play'} />
          </button>
          <button className="icon-button" aria-label="Next image" onClick={() => move(1)}>
            <Icon name="right" />
          </button>
        </div>
      )}
    </dialog>
  );
}
