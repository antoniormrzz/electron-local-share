import { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState } from 'react';
import type { SharedFile } from '@givetron/protocol';
import Icon from './Icon';
import { followVideo } from './video-progress';
import { detachMedia } from './playback';
import { subtitleTracks, preferredTrack } from './subtitle-tracks';
import { loadSubtitle } from './subtitle-text';

const storageKey = 'givetron.subtitle-language';
function preference() {
  try {
    return localStorage.getItem(storageKey) ?? 'off';
  } catch {
    return 'off';
  }
}
function remember(value: string) {
  try {
    localStorage.setItem(storageKey, value);
  } catch {
    /* Selection still applies to this video. */
  }
}
type Choice = { sidecar: string } | { device: File } | null;

export default function CaptionedVideo({
  file,
  files,
  active,
  start,
  ended,
  failed,
}: {
  file: SharedFile;
  files: SharedFile[];
  active: boolean;
  start: number;
  ended: () => void;
  failed: () => void;
}) {
  const tracks = useMemo(() => subtitleTracks(file, files), [file, files]);
  const [choice, setChoice] = useState<Choice>(() => {
    const match = preferredTrack(tracks, preference());
    return match ? { sidecar: match.file.relative } : null;
  });
  const dialog = useRef<HTMLDialogElement>(null),
    picker = useRef<HTMLInputElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const attach = useCallback(
    (element: HTMLVideoElement | null) => {
      if (!element) return;
      video.current = element;
      const stopTracking = followVideo(element, file.mediaId, start);
      return () => {
        stopTracking();
        video.current = null;
        detachMedia(element);
      };
    },
    [file.mediaId, start],
  );
  const sidecar =
    choice && 'sidecar' in choice
      ? tracks.find((t) => t.file.relative === choice.sidecar)
      : undefined;
  if (choice && 'sidecar' in choice && !sidecar) setChoice(null);
  const device = choice && 'device' in choice ? choice.device : undefined;
  const source =
    device ??
    (sidecar &&
      '/api/file/' + sidecar.file.url + '?version=' + encodeURIComponent(sidecar.file.version));
  const filename = device?.name ?? sidecar?.file.name;
  const language = sidecar?.language ?? '';
  const label = sidecar?.label ?? device?.name ?? '';
  const [error, setError] = useState<{ source: string | File; message: string } | null>(null);
  const [disabled, setDisabled] = useState(false);
  const nativeOff = useEffectEvent(() => disabled);
  const message = error?.source === source ? error?.message : undefined;
  useEffect(() => {
    const media = video.current;
    if (!active || !media || !source || !filename) return;
    const controller = new AbortController();
    let element: HTMLTrackElement | undefined, url: string | undefined;
    function report(message: string) {
      if (!controller.signal.aborted && source) setError({ source, message });
    }
    function nativeChange() {
      if (!element || controller.signal.aborted) return;
      const off = element.track.mode !== 'showing';
      setDisabled(off);
      if (off || language) remember(off ? 'off' : language);
    }
    void loadSubtitle(source, filename, controller.signal)
      .then((text) => {
        if (controller.signal.aborted) return;
        url = URL.createObjectURL(new Blob([text], { type: 'text/vtt;charset=utf-8' }));
        const track = document.createElement('track');
        element = track;
        track.kind = 'subtitles';
        track.label = label;
        track.srclang = language || 'und';
        track.default = !nativeOff();
        track.onload = () => {
          if (!track.track.cues?.length) {
            report('This file has no readable subtitles.');
            return;
          }
          setError(null);
          if (nativeOff()) track.track.mode = 'disabled';
          media.textTracks.addEventListener('change', nativeChange);
        };
        track.onerror = () => report('This file has no readable subtitles.');
        track.src = url;
        media.append(track);
        track.track.mode = nativeOff() ? 'hidden' : 'showing';
      })
      .catch((e) => report(e instanceof Error ? e.message : 'Could not open subtitles.'));
    return () => {
      controller.abort();
      media.textTracks.removeEventListener('change', nativeChange);
      if (element) {
        element.onload = element.onerror = null;
        element.track.mode = 'disabled';
        element.remove();
      }
      if (url) URL.revokeObjectURL(url);
    };
  }, [active, source, filename, label, language, choice]);
  function choose(next: Choice, save?: string) {
    if (save) remember(save);
    setError(null);
    setDisabled(false);
    setChoice(next);
    dialog.current?.close();
  }
  if (!active) return null;
  return (
    <>
      <video
        ref={attach}
        src={'/api/file/' + file.url + '?version=' + encodeURIComponent(file.version)}
        controls
        playsInline
        autoPlay={start === 0}
        onEnded={ended}
        onError={failed}
      />
      <div className="subtitle-bar">
        <button
          type="button"
          className="cc-button"
          aria-label="Subtitles"
          title="Subtitles"
          aria-haspopup="dialog"
          data-active={!!choice && !disabled && !message}
          onClick={() => dialog.current?.showModal()}
        >
          CC
        </button>
        {message && <small role="status">{message}</small>}
      </div>
      <dialog ref={dialog} className="subtitle-menu" aria-label="Subtitles">
        <div className="sheet-heading">
          <h2>Subtitles</h2>
          <button
            className="icon-button"
            aria-label="Close subtitles"
            onClick={() => dialog.current?.close()}
          >
            <Icon name="close" />
          </button>
        </div>
        {message && <p role="status">{message}</p>}
        <button
          className="subtitle-option"
          aria-pressed={!choice || disabled || !!message}
          onClick={() => choose(null, 'off')}
        >
          Off
        </button>
        {tracks.map((t) => (
          <button
            key={t.file.relative}
            className="subtitle-option"
            aria-pressed={sidecar === t && !disabled && !message}
            onClick={() => choose({ sidecar: t.file.relative }, t.language)}
          >
            {t.label}
          </button>
        ))}
        {device && (
          <button
            className="subtitle-option"
            aria-pressed={!disabled && !message}
            onClick={() => choose({ device })}
          >
            {device.name}
          </button>
        )}
        <button className="subtitle-option" onClick={() => picker.current?.click()}>
          Open subtitle file…
        </button>
        <input
          hidden
          ref={picker}
          type="file"
          accept=".srt,.vtt"
          aria-label="Choose subtitle file"
          onChange={(e) => {
            const picked = e.target.files?.[0];
            e.target.value = '';
            if (picked) choose({ device: picked });
          }}
        />
      </dialog>
    </>
  );
}
