import type { MusicPlayback } from './music-playback';

export function systemMusic(player: MusicPlayback) {
  const media = navigator.mediaSession;
  if (!media) return { update() {}, close() {} };
  const handlers: Partial<Record<MediaSessionAction, MediaSessionActionHandler>> = {
    play: () => player.play(),
    pause: () => player.pause(),
    nexttrack: () => player.advance(false),
    previoustrack: () => player.previous(),
    seekto: (details) => {
      if (details.seekTime !== undefined) player.seek(details.seekTime);
    },
    seekforward: (details) => player.seek(player.position + (details.seekOffset ?? 10)),
    seekbackward: (details) => player.seek(player.position - (details.seekOffset ?? 10)),
  };
  const enabled: MediaSessionAction[] = [];
  for (const [action, handler] of Object.entries(handlers)) {
    try {
      media.setActionHandler(action as MediaSessionAction, handler);
      enabled.push(action as MediaSessionAction);
    } catch {
      /* Platform does not expose this key. */
    }
  }
  let title = '';
  return {
    update() {
      const song = player.queue.current;
      if (title !== song.name && typeof MediaMetadata !== 'undefined') {
        title = song.name;
        media.metadata = new MediaMetadata({
          title,
          album: song.relative.split('/').slice(0, -1).join('/'),
        });
      }
      media.playbackState =
        player.status === 'playing' ? 'playing' : player.status === 'paused' ? 'paused' : 'none';
      if (player.duration > 0)
        media.setPositionState?.({
          duration: player.duration,
          playbackRate: 1,
          position: Math.min(player.position, player.duration),
        });
      else media.setPositionState?.();
    },
    close() {
      for (const action of enabled) media.setActionHandler(action, null);
      media.metadata = null;
      media.playbackState = 'none';
      media.setPositionState?.();
    },
  };
}
