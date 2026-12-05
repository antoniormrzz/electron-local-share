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
  private nextCycle: string[] = [];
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
    const sameEntry = tracks.find((f) => f.musicId === this.current.musicId);
    if (!sameEntry) {
      const replacement = tracks.find(
        (f) => f.relative !== undefined && f.relative === this.current.relative,
      );
      if (replacement) this.failed.add(replacement.musicId);
    }
    this.tracks = tracks;
    this.current = tracks.find((f) => f.musicId === this.current.musicId) ?? this.current;
    const ids = new Set(tracks.map((f) => f.musicId));
    this.order = this.order.filter((id) => ids.has(id));
    this.nextCycle = this.nextCycle.filter((id) => ids.has(id));
    if (this.shuffle) {
      const scheduled = new Set([...this.visited, ...this.order]);
      const added = this.shuffled([...ids].filter((id) => !scheduled.has(id)));
      this.order.push(...added);
      if (added.length) this.nextCycle = [];
    }
  }
  toggleShuffle() {
    this.shuffle = !this.shuffle;
    this.visited = new Set([this.current.musicId]);
    this.order = [];
    this.nextCycle = [];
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
    const wrap = this.repeat === 'all' || (!automatic && this.repeat === 'one');
    if (this.shuffle) {
      const eligible = new Set(available.map((f) => f.musicId));
      this.order = this.order.filter((id) => eligible.has(id));
      this.nextCycle = this.nextCycle.filter((id) => eligible.has(id));
      if (this.order.length) return available.find((f) => f.musicId === this.order[0]);
      if (!wrap) return;
      if (!this.nextCycle.length) {
        this.nextCycle = this.shuffled([...eligible]);
        if (this.nextCycle.length > 1 && this.nextCycle[0] === this.current.musicId)
          this.nextCycle.push(this.nextCycle.shift()!);
      }
      return available.find((f) => f.musicId === this.nextCycle[0]);
    }
    const pos = this.tracks.findIndex((f) => f.musicId === this.current.musicId);
    const after = this.tracks
      .slice(pos < 0 ? this.removedAt : pos + 1)
      .find((f) => !this.failed.has(f.musicId));
    return after ?? (wrap ? available[0] : undefined);
  }
  advance(auto: boolean) {
    const next = this.peek(auto);
    if (!next) return false;
    if (next.musicId !== this.current.musicId) this.history.push(this.current.musicId);
    if (
      this.shuffle &&
      !(auto && this.repeat === 'one') &&
      !this.order.length &&
      this.nextCycle.length
    ) {
      this.order = this.nextCycle;
      this.nextCycle = [];
      this.visited.clear();
    }
    if (this.shuffle && this.order[0] === next.musicId) {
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
          this.visited.delete(this.current.musicId);
          this.nextCycle = [];
        }
        this.current = prev;
        return true;
      }
    }
    if (!this.shuffle) {
      const pos = this.tracks.findIndex((f) => f.musicId === this.current.musicId);
      const prior = this.tracks
        .slice(0, Math.max(0, pos))
        .reverse()
        .find((f) => !this.failed.has(f.musicId));
      if (prior) {
        this.current = prior;
        return true;
      }
    }
    return false;
  }
}
