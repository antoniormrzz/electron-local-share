import { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState } from 'react';
import type { SharedFile } from '@givetron/protocol';
import Icon from './Icon';
import { followVideo } from './video-progress';
import { detachMedia } from './playback';
import { subtitleTracks, preferredTrack } from './subtitle-tracks';
import { deviceTrackId, SubtitleTiming } from './subtitle-timing';
import { historyValue, saveHistory } from './viewer-history';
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
  const menuButton = useRef<HTMLButtonElement>(null),
    picker = useRef<HTMLInputElement>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const deviceButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (menuOpen) deviceButton.current?.focus({ preventScroll: true });
  }, [menuOpen]);
  const [timing, setTiming] = useState<{
    source: string | File;
    id: string | undefined;
    cues: SubtitleTiming;
    seconds: number;
  } | null>(null);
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
  const sidecarId = sidecar?.file.mediaId;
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
          const trackId = sidecarId ?? deviceTrackId(filename, text);
          const id = file.mediaId && 'captions/' + file.mediaId + '/' + trackId;
          const seconds = historyValue(id);
          const cues = new SubtitleTiming(track.track);
          if (seconds) cues.apply(seconds);
          setTiming({ source, id, cues, seconds });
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
      setTiming((previous) => (previous?.source === source ? null : previous));
      media.textTracks.removeEventListener('change', nativeChange);
      if (element) {
        element.onload = element.onerror = null;
        element.track.mode = 'disabled';
        element.remove();
      }
      if (url) URL.revokeObjectURL(url);
    };
  }, [active, source, filename, label, language, choice, sidecarId, file.mediaId]);
  function closeMenu() {
    setMenuOpen(false);
    menuButton.current?.focus({ preventScroll: true });
  }
  function adjust(seconds: number) {
    if (!timing || timing.source !== source) return;
    timing.cues.apply(seconds);
    saveHistory(timing.id, seconds);
    setTiming({ ...timing, seconds });
  }
  function choose(next: Choice, save?: string) {
    if (save) remember(save);
    setError(null);
    setDisabled(false);
    setChoice(next);
    closeMenu();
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
          ref={menuButton}
          aria-expanded={menuOpen}
          aria-controls="video-subtitles"
          aria-haspopup="dialog"
          data-active={!!choice && !disabled && !message}
          onClick={() => setMenuOpen(!menuOpen)}
        >
          <span aria-hidden="true">CC</span> Subtitles
        </button>
        {message && <small role="status">{message}</small>}
      </div>
      {menuOpen && (
        <section
          id="video-subtitles"
          role="dialog"
          className="subtitle-menu"
          aria-label="Subtitles"
          onKeyDown={(event) => {
            if (event.key === 'Escape') closeMenu();
          }}
        >
          <div className="sheet-heading">
            <h2>Subtitles</h2>
            <button className="icon-button" aria-label="Close subtitles" onClick={closeMenu}>
              <Icon name="close" />
            </button>
          </div>
          <button
            ref={deviceButton}
            className="subtitle-option pick-subtitle"
            onClick={() => picker.current?.click()}
          >
            <Icon name="folder" /> Open from this device…
          </button>
          {timing && timing.source === source && !disabled && !message && (
            <fieldset className="subtitle-timing">
              <legend>Subtitle timing</legend>
              <output aria-live="polite">
                {timing.seconds === 0
                  ? 'Original timing'
                  : Math.abs(timing.seconds) +
                    (Math.abs(timing.seconds) === 1 ? ' second ' : ' seconds ') +
                    (timing.seconds < 0 ? 'earlier' : 'later')}
              </output>
              <div>
                <button onClick={() => adjust(timing.seconds - 0.5)}>Earlier 0.5s</button>
                <button onClick={() => adjust(timing.seconds + 0.5)}>Later 0.5s</button>
                <button disabled={!timing.seconds} onClick={() => adjust(0)}>
                  Reset
                </button>
              </div>
            </fieldset>
          )}
          {message && <p role="status">{message}</p>}
          <div className="subtitle-tracks">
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
          </div>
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
        </section>
      )}
    </>
  );
}
