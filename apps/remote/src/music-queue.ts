import type { SharedFile } from '@givetron/protocol';
export type Song = SharedFile & { musicId: string; audioType: string };
export function isMusic(file: SharedFile): file is Song {
  return file.kind === 'file' && file.media === 'audio' && !!file.musicId && !!file.audioType;
}
type Repeat = 'off' | 'all' | 'one';

// The source listing owns ordering. The bag and history contain identities so
// filesystem notifications can replace metadata without resetting playback.
export class MusicQueue {
  current: Song;
  tracks: Song[];
  repeat: Repeat = 'off';
  shuffle = false;
  private order: string[] = [];
  private history: string[] = [];
  private visited = new Set<string>();
  private failed = new Set<string>();
  private removedAt = 0;
  private random: () => number;
  constructor(start: Song, tracks: Song[], random = Math.random) {
    this.current = start;
    this.tracks = tracks;
    this.random = random;
    this.visited.add(start.musicId);
  }
  private shuffled(ids: string[]) {
    for (let i = ids.length - 1; i > 0; i--) {
      const j = Math.floor(this.random() * (i + 1));
      [ids[i], ids[j]] = [ids[j]!, ids[i]!];
    }
    return ids;
  }
  update(tracks: Song[]) {
    const index = this.tracks.findIndex((f) => f.musicId === this.current.musicId);
    if (index >= 0) this.removedAt = index;
    this.tracks = tracks;
    this.current = tracks.find((f) => f.musicId === this.current.musicId) ?? this.current;
    const ids = new Set(tracks.map((f) => f.musicId));
    this.order = this.order.filter((id) => ids.has(id));
    if (this.shuffle)
      this.order.push(
        ...this.shuffled(
          [...ids].filter((id) => !this.order.includes(id) && !this.visited.has(id)),
        ),
      );
  }
  toggleShuffle() {
    this.shuffle = !this.shuffle;
    this.visited = new Set([this.current.musicId]);
    this.order = [];
    this.update(this.tracks);
  }
  cycleRepeat() {
    this.repeat = this.repeat === 'off' ? 'all' : this.repeat === 'all' ? 'one' : 'off';
  }
  markFailed() {
    this.failed.add(this.current.musicId);
  }
  resetFailures() {
    this.failed.clear();
  }
  peek(automatic: boolean): Song | undefined {
    const available = this.tracks.filter((f) => !this.failed.has(f.musicId));
    if (!available.length) return;
    const current = available.find((f) => f.musicId === this.current.musicId);
    if (automatic && this.repeat === 'one' && current) return current;
    if (this.shuffle) {
      this.order = this.order.filter((id) => available.some((f) => f.musicId === id));
      if (!this.order.length && this.repeat === 'all') {
        this.order = this.shuffled(available.map((f) => f.musicId));
        if (this.order.length > 1 && this.order[0] === this.current.musicId)
          this.order.push(this.order.shift()!);
      }
      return available.find((f) => f.musicId === this.order[0]);
    }
    const pos = this.tracks.findIndex((f) => f.musicId === this.current.musicId);
    const after = this.tracks
      .slice(pos < 0 ? this.removedAt : pos + 1)
      .find((f) => !this.failed.has(f.musicId));
    return after ?? (this.repeat === 'all' ? available[0] : undefined);
  }
  advance(auto: boolean) {
    const next = this.peek(auto);
    if (!next) return false;
    if (next.musicId !== this.current.musicId) this.history.push(this.current.musicId);
    if (this.shuffle && this.order[0] === next.musicId) {
      if (this.visited.has(next.musicId)) this.visited.clear();
      this.order.shift();
    }
    this.visited.add(next.musicId);
    this.current = next;
    return true;
  }
  previous() {
    while (this.history.length) {
      const id = this.history.pop();
      const prev = this.tracks.find((f) => f.musicId === id && !this.failed.has(f.musicId));
      if (prev) {
        if (this.shuffle) {
          this.order = this.order.filter((k) => k !== prev.musicId && k !== this.current.musicId);
          this.order.unshift(this.current.musicId);
        }
        this.current = prev;
        return true;
      }
    }
    return false;
  }
}
