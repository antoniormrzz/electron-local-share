import { useEffect, useReducer, useRef, useState } from 'react';
import type { SharedFile } from '@givetron/protocol';
import { MusicPlayback } from './music-playback';
import type { Song } from './music-queue';
import { useListing } from './use-listing';
import Icon from './Icon';

function clock(seconds: number) {
  return Math.floor(seconds / 60) + ':' + String(Math.floor(seconds % 60)).padStart(2, '0');
}

export default function MusicPlayer({
  start,
  initial,
  dir,
  revision,
  hideDotfiles,
  playable,
  close,
}: {
  start: Song;
  initial: Song[];
  dir: string;
  revision: number;
  hideDotfiles: boolean;
  playable: (f: SharedFile) => f is Song;
  close: () => void;
}) {
  const [session] = useState(() => new MusicPlayback(start, initial));
  const [, render] = useReducer((n) => n + 1, 0);
  const [expanded, setExpanded] = useState(false);
  const host = useRef<HTMLDivElement>(null);
  const { files, phase } = useListing(dir, revision);
  useEffect(() => session.mount(host.current!, render), [session]);
  useEffect(() => {
    if (phase === 'ready') session.update(files.filter(playable));
    if (phase === 'error') session.update([]);
  }, [session, files, phase, playable]);
  const playing = session.status === 'playing';
  const queue = session.queue;
  const hidden =
    hideDotfiles && queue.current.relative.split('/').some((name) => name.startsWith('.'));
  useEffect(() => {
    if (hidden) close();
  }, [hidden, close]);
  if (hidden) return null;
  return (
    <section className="music-player" aria-label="Music player">
      <div hidden ref={host} />
      <div className="music-row">
        <button
          className="music-title"
          aria-label={expanded ? 'Collapse music player' : 'Expand music player'}
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
        >
          <Icon name="music" />
          <strong>{queue.current.name}</strong>
          <Icon name={expanded ? 'down' : 'up'} />
        </button>
        <button
          className="icon-button"
          aria-label={playing ? 'Pause' : 'Play'}
          disabled={session.status === 'opening'}
          onClick={() => (playing ? session.pause() : session.play())}
        >
          <Icon name={playing ? 'pause' : 'play'} />
        </button>
        <button
          className="icon-button"
          aria-label="Next track"
          onClick={() => session.advance(false)}
        >
          <Icon name="next" />
        </button>
        <button className="icon-button" aria-label="Close music player" onClick={close}>
          <Icon name="close" />
        </button>
      </div>
      {expanded && (
        <div className="music-details">
          <div className="music-seek">
            <time>{clock(session.position)}</time>
            <input
              type="range"
              min="0"
              max={session.duration || 0}
              step=".1"
              aria-label="Seek"
              disabled={!session.duration}
              value={Math.min(session.position, session.duration)}
              onChange={(e) => session.seek(Number(e.target.value))}
            />
            <time>{clock(session.duration)}</time>
          </div>
          <div className="music-modes">
            <button
              className="icon-button"
              aria-label="Previous track"
              onClick={() => session.previous()}
            >
              <Icon name="previous" />
            </button>
            <button
              className="icon-button"
              aria-label="Shuffle"
              aria-pressed={queue.shuffle}
              onClick={() => session.shuffle()}
            >
              <Icon name="shuffle" />
            </button>
            <button
              className="repeat-mode"
              aria-label={'Repeat ' + queue.repeat}
              aria-pressed={queue.repeat !== 'off'}
              onClick={() => session.repeat()}
            >
              <Icon name="repeat" />
              {queue.repeat === 'one' ? 'One' : queue.repeat === 'all' ? 'All' : 'Off'}
            </button>
          </div>
        </div>
      )}
      {session.status === 'error' && <p role="status">No playable tracks left in this folder.</p>}
    </section>
  );
}
