import { MusicQueue, type Song } from './music-queue';
import { detachMedia, playbackSocket } from './playback';

import { musicFades } from './music-fades';
import { systemMusic } from './system-music';

function source(song: Song) {
  return '/api/file/' + song.url + '?version=' + encodeURIComponent(song.version);
}
export class MusicPlayback {
  queue: MusicQueue;
  status: 'opening' | 'playing' | 'paused' | 'ended' | 'error' = 'opening';
  position = 0;
  duration = 0;
  private host: HTMLElement | null = null;
  private audio: HTMLAudioElement | null = null;
  private lease: WebSocket | null = null;
  private preload: { version: string; audio: HTMLAudioElement } | null = null;
  private gestureAudio: HTMLAudioElement | null = null;
  private clearFades = () => {};
  private notify = () => {};
  constructor(start: Song, initial: Song[]) {
    this.queue = new MusicQueue(start, initial);
  }
  mount(host: HTMLElement, notify: () => void) {
    this.host = host;
    const system = systemMusic(this);
    this.notify = () => {
      system.update();
      notify();
    };
    this.open();
    return () => {
      this.host = null;
      this.gestureAudio = null;
      this.notify = () => {};
      this.release();
      this.clearPreload();
      system.close();
    };
  }
  private release() {
    this.clearFades();
    const audio = this.audio;
    this.audio = null;
    if (audio) {
      audio.onended = null;
      audio.onerror = null;
      audio.onplay = null;
      audio.onpause = null;
      audio.ontimeupdate = null;
      audio.onloadedmetadata = null;
      detachMedia(audio);
      audio.remove();
    }
    if (this.lease) {
      this.lease.onclose = this.lease.onmessage = null;
      this.lease.close();
      this.lease = null;
    }
  }
  private clearPreload() {
    if (this.preload) {
      detachMedia(this.preload.audio);
      this.preload = null;
    }
  }
  private prepare() {
    if (!this.audio || !this.audio.hasAttribute('src')) return;
    const next = this.queue.peek(true);
    if (next?.version === this.preload?.version) return;
    this.clearPreload();
    if (!next || next.version === this.queue.current.version) return;
    const audio = new Audio();
    audio.preload = 'metadata';
    audio.muted = true;
    audio.src = source(next);
    this.preload = { version: next.version, audio };
  }
  private open(position = 0, paused = false) {
    this.release();
    if (!this.host) return;
    const song = this.queue.current;
    const promoted =
      !this.gestureAudio && this.preload?.version === song.version ? this.preload.audio : null;
    if (promoted) this.preload = null;
    else this.clearPreload();
    const audio = promoted ?? this.gestureAudio ?? new Audio();
    audio.muted = false;
    this.host.replaceChildren(audio);
    this.audio = audio;
    this.status = 'opening';
    this.duration = 0;
    this.position = position;
    const socket = playbackSocket(song);
    this.lease = socket;
    socket.onmessage = (event) => {
      if (socket !== this.lease || event.data !== 'ready') return;
      audio.onplay = () => {
        this.status = 'playing';
        this.notify();
      };
      audio.onpause = () => {
        this.status = 'paused';
        this.notify();
      };
      const metadata = () => {
        this.duration = Number.isFinite(audio.duration) ? audio.duration : 0;
        if (position && this.duration) audio.currentTime = Math.min(position, this.duration);
        this.notify();
      };
      audio.onloadedmetadata = metadata;
      audio.ontimeupdate = () => {
        this.position = audio.currentTime;
        this.notify();
      };
      audio.onended = () => this.advance(true);
      audio.onerror = () => this.failed();
      if (audio.error) {
        this.failed();
        return;
      }
      if (!promoted) audio.src = source(song);
      else if (audio.readyState >= 1) metadata();
      this.clearFades = musicFades(audio);
      this.prepare();
      this.status = 'paused';
      if (paused) this.notify();
      else this.play();
    };
    socket.onclose = () => {
      if (socket === this.lease) this.failed();
    };
    this.notify();
  }
  private failed() {
    this.queue.markFailed();
    if (this.queue.advance(false)) this.open();
    else this.stop('error');
  }
  private stop(status: 'ended' | 'error') {
    this.release();
    this.clearPreload();
    this.status = status;
    this.notify();
  }
  update(tracks: Song[]) {
    const before = this.queue.current;
    this.queue.update(tracks);
    if (this.audio) {
      if (!tracks.some((f) => f.musicId === before.musicId)) {
        if (this.queue.advance(false)) this.open(0, this.status === 'paused');
        else this.stop('ended');
      } else if (before.version !== this.queue.current.version) {
        this.open(this.position, this.status === 'paused');
      }
    }
    this.prepare();
    this.notify();
  }
  play() {
    const audio = this.audio;
    if (!audio) {
      this.queue.resetFailures();
      this.open();
      return;
    }
    if (this.status === 'opening' || !audio.hasAttribute('src')) return;
    const lease = this.lease;
    void audio.play().catch((e: DOMException) => {
      if (this.audio !== audio || this.lease !== lease || e.name === 'AbortError') return;
      if (e.name === 'NotAllowedError') {
        // Some phones grant playback permission per media element after a tap.
        this.gestureAudio = audio;
        this.status = 'paused';
        this.notify();
      } else this.failed();
    });
  }
  pause() {
    this.audio?.pause();
  }
  advance(automatic: boolean) {
    const previousVersion = this.queue.current.version;
    if (!this.queue.advance(automatic)) {
      this.stop('ended');
      return;
    }
    // Repeat One (or a single-song cycle) keeps the same protected media element.
    if (this.audio && this.duration && previousVersion === this.queue.current.version) {
      this.seek(0);
      this.play();
      return;
    }
    this.open();
  }
  previous() {
    if (this.position > 3 || !this.queue.previous()) this.seek(0);
    else this.open();
  }
  seek(value: number) {
    if (this.audio && this.duration && Number.isFinite(value)) {
      this.audio.currentTime = Math.min(this.duration, Math.max(0, value));
      this.position = this.audio.currentTime;
      this.notify();
    }
  }
  shuffle() {
    this.queue.toggleShuffle();
    this.prepare();
    this.notify();
  }
  repeat() {
    this.queue.cycleRepeat();
    this.prepare();
    this.notify();
  }
}
