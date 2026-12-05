import { useEffect, useRef } from 'react';
import type { SharedFile } from '@givetron/protocol';

// Two visible previews may decode at once. Canvases live only in the viewer.
const waiting = new Set<() => void>();
let decoding = 0;
function pump() {
  while (decoding < 2 && waiting.size) {
    const next = waiting.values().next().value!;
    waiting.delete(next);
    next();
  }
}
export default function Thumbnail({ file }: { file: SharedFile }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas || !file.preview) return;
    let cancel: undefined | (() => void);
    let ready = false;
    function load() {
      decoding++;
      const asset = file.preview === 'video' ? document.createElement('video') : new Image();
      let ended = false;
      let sampledLater = false;
      function finish() {
        if (ended) return;
        ended = true;
        clearTimeout(timer);
        asset.onerror = null;
        if (asset instanceof HTMLVideoElement) {
          asset.onloadedmetadata = null;
          asset.onseeked = null;
          asset.onloadeddata = null;
          asset.pause();
          asset.removeAttribute('src');
          asset.load();
        } else {
          asset.onload = null;
          asset.removeAttribute('src');
        }
        decoding--;
        cancel = undefined;
        pump();
      }
      const timer = setTimeout(finish, 8000);
      cancel = finish;
      function draw() {
        if (ended || !canvas) return;
        const w = asset instanceof HTMLVideoElement ? asset.videoWidth : asset.naturalWidth,
          h = asset instanceof HTMLVideoElement ? asset.videoHeight : asset.naturalHeight;
        const side = Math.min(w, h);
        const ctx = canvas.getContext('2d');
        if (side && ctx) {
          ctx.drawImage(asset, (w - side) / 2, (h - side) / 2, side, side, 0, 0, 80, 80);
          if (asset instanceof HTMLVideoElement) {
            const pixels = ctx.getImageData(0, 0, 80, 80).data;
            let lit = 0;
            for (let i = 0; i < pixels.length; i += 4) {
              if (Math.max(pixels[i]!, pixels[i + 1]!, pixels[i + 2]!) > 25) lit++;
            }
            if (lit < 64) {
              if (!sampledLater && Number.isFinite(asset.duration) && asset.duration > 0.2) {
                sampledLater = true;
                asset.currentTime = asset.duration * 0.55;
                return;
              }
              finish();
              return;
            }
          }
          canvas.style.opacity = '1';
          ready = true;
        }
        finish();
      }
      asset.onerror = finish;
      if (asset instanceof HTMLVideoElement) {
        asset.muted = true;
        asset.playsInline = true;
        asset.preload = 'auto';
        asset.onseeked = draw;
        asset.onloadedmetadata = () => {
          if (Number.isFinite(asset.duration) && asset.duration > 0.1) {
            asset.currentTime = Math.min(2, asset.duration * 0.15);
          } else if (asset.readyState >= 2) draw();
          else asset.onloadeddata = draw;
        };
      } else asset.onload = draw;
      asset.src = '/api/thumbnail/' + file.url + '?version=' + encodeURIComponent(file.version);
    }
    const observer = new IntersectionObserver(([entry]) => {
      if (entry?.isIntersecting && !ready && !cancel) {
        waiting.add(load);
        pump();
      } else if (!entry?.isIntersecting) {
        waiting.delete(load);
        cancel?.();
      }
    });
    observer.observe(canvas);
    return () => {
      observer.disconnect();
      waiting.delete(load);
      cancel?.();
    };
  }, [file.preview, file.url, file.version]);
  return (
    <span className="thumbnail" aria-hidden="true">
      <svg viewBox="0 0 24 24">
        {file.kind === 'folder' ? (
          <path d="M2 6h8l2 3h10v11H2z" />
        ) : file.preview === 'video' ? (
          <>
            <rect x="2" y="5" width="20" height="14" rx="2" />
            <path d="m10 9 5 3-5 3z" />
          </>
        ) : (
          <path d="M6 3h8l4 4v14H6zM14 3v5h4" />
        )}
      </svg>
      {file.preview && <canvas ref={ref} width="80" height="80" />}
    </span>
  );
}
