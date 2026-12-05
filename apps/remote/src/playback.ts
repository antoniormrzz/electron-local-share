import type { SharedFile } from '@givetron/protocol';

export function playbackSocket(file: Pick<SharedFile, 'relative' | 'version'>) {
  const address = new URL('/playback', location.href);
  address.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
  address.search = new URLSearchParams({ file: file.relative, version: file.version }).toString();
  return new WebSocket(address);
}

export function detachMedia(media: HTMLMediaElement) {
  media.pause();
  media.removeAttribute('src');
  media.load();
}

export function mediaRef(media: HTMLMediaElement | null) {
  if (media) return () => detachMedia(media);
}
