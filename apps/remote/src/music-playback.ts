import { MusicQueue, type Song } from './music-queue';
import { detachMedia, playbackSocket } from './playback';

export class MusicPlayback {
  queue: MusicQueue;
  status: 'opening' | 'playing' | 'paused' | 'ended' | 'error' = 'opening';
  position = 0;
  duration = 0;
  private host: HTMLElement | null = null;
  private audio: HTMLAudioElement | null = null;
  private lease: WebSocket | null = null;
  private notify = () => {};
  constructor(start: Song, initial: Song[]) {
    this.queue = new MusicQueue(start, initial);
  }
  mount(host: HTMLElement, notify: () => void) {
    this.host = host;
    this.notify = notify;
    this.open();
    return () => {
      this.host = null;
      this.notify = () => {};
      this.release();
    };
  }
  private release() {
    const audio = this.audio;
    this.audio = null;
    if (audio) {
      audio.onended =
        audio.onerror =
        audio.onplay =
        audio.onpause =
        audio.ontimeupdate =
        audio.onloadedmetadata =
          null;
      detachMedia(audio);
      audio.remove();
    }
    if (this.lease) {
      this.lease.onclose = this.lease.onmessage = null;
      this.lease.close();
      this.lease = null;
    }
  }
  private open(position = 0, paused = false) {
    this.release();
    if (!this.host) return;
    const song = this.queue.current;
    const audio = new Audio();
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
      audio.onloadedmetadata = () => {
        this.duration = Number.isFinite(audio.duration) ? audio.duration : 0;
        if (position && this.duration) audio.currentTime = Math.min(position, this.duration);
        this.notify();
      };
      audio.ontimeupdate = () => {
        this.position = audio.currentTime;
        this.notify();
      };
      audio.onended = () => this.advance(true);
      audio.onerror = () => this.failed();
      audio.src = '/api/file/' + song.url + '?version=' + encodeURIComponent(song.version);
      if (paused) {
        this.status = 'paused';
        this.notify();
      } else this.play();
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
    this.status = status;
    this.notify();
  }
  update(tracks: Song[]) {
    const before = this.queue.current;
    this.queue.update(tracks);
    if (this.audio) {
      if (!tracks.some((f) => f.musicId === before.musicId)) {
        this.advance(false);
      } else if (before.version !== this.queue.current.version) {
        this.open(this.position, this.status === 'paused');
      }
    }
    this.notify();
  }
  play() {
    const audio = this.audio;
    if (!audio) {
      this.queue.resetFailures();
      this.open();
      return;
    }
    if (!audio.hasAttribute('src')) return;
    void audio.play().catch((e: DOMException) => {
      if (this.audio !== audio || e.name === 'AbortError') return;
      if (e.name === 'NotAllowedError') {
        this.status = 'paused';
        this.notify();
      } else this.failed();
    });
  }
  pause() {
    this.audio?.pause();
  }
  advance(automatic: boolean) {
    if (this.queue.advance(automatic)) this.open();
    else this.stop('ended');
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
    this.notify();
  }
  repeat() {
    this.queue.cycleRepeat();
    this.notify();
  }
}
