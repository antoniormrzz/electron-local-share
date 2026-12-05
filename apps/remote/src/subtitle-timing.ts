// The viewer also runs over plain LAN HTTP, where Web Crypto digest may be unavailable.
// This fingerprint identifies a preference, never a credential or file permission.
export function deviceTrackId(name: string, text: string) {
  let hash = 2166136261;
  for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 16777619);
  return 'device/' + name + '/' + text.length + '/' + (hash >>> 0).toString(36);
}

export class SubtitleTiming {
  private cues: { cue: TextTrackCue; start: number; end: number }[];
  private track: TextTrack;
  constructor(track: TextTrack) {
    this.track = track;
    this.cues = Array.from(track.cues ?? [], (cue) => ({
      cue,
      start: cue.startTime,
      end: cue.endTime,
    }));
  }

  apply(seconds: number) {
    for (const { cue, start, end } of this.cues) {
      // Reinsert so the browser also recomputes the currently displayed caption while paused.
      if (cue.track === this.track) this.track.removeCue(cue);
      if (end + seconds <= 0) continue;
      cue.endTime = end + seconds;
      cue.startTime = Math.max(0, start + seconds);
      this.track.addCue(cue);
    }
  }
}
