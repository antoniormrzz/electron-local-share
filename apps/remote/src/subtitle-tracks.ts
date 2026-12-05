import type { SharedFile } from '@givetron/protocol';

export interface SubtitleTrack {
  file: SharedFile;
  language: string;
  label: string;
}

const stem = (name: string) => name.slice(0, name.lastIndexOf('.')).normalize('NFC');
const folder = (file: SharedFile) => file.relative.slice(0, file.relative.lastIndexOf('/') + 1);

export function subtitleTracks(video: SharedFile, files: SharedFile[]): SubtitleTrack[] {
  const here = files.filter((file) => file.kind === 'file' && folder(file) === folder(video));
  const videoStems = new Set(
    here.filter((file) => file.media === 'video').map((file) => stem(file.name)),
  );
  const base = stem(video.name);
  const names = new Intl.DisplayNames(undefined, { type: 'language' });
  const tracks: SubtitleTrack[] = [];
  for (const file of here) {
    if (!/\.(srt|vtt)$/i.test(file.name)) continue;
    const title = stem(file.name);
    let language = '';
    if (title !== base) {
      if (!title.startsWith(base + '.') || videoStems.has(title)) continue;
      const tag = title.slice(base.length + 1);
      if (!/^[a-z]{2,3}(?:-[a-z0-9]{2,8})*$/i.test(tag)) continue;
      try {
        language = Intl.getCanonicalLocales(tag)[0]!;
      } catch {
        continue;
      }
    }
    tracks.push({ file, language, label: language ? (names.of(language) ?? language) : 'Default' });
  }
  const labels = new Set<string>(),
    duplicates = new Set<string>();
  for (const { label } of tracks) {
    if (labels.has(label)) duplicates.add(label);
    labels.add(label);
  }
  for (const track of tracks) {
    if (duplicates.has(track.label))
      track.label += ' (' + track.file.name.split('.').pop()!.toUpperCase() + ')';
  }
  return tracks.sort(
    (a, b) => a.language.localeCompare(b.language) || a.file.name.localeCompare(b.file.name),
  );
}

export function preferredTrack(tracks: SubtitleTrack[], preference: string) {
  if (!preference || preference === 'off') return;
  const base = preference.split('-')[0];
  return (
    tracks.find((t) => t.language === preference) ??
    tracks.find((t) => t.language === base) ??
    tracks.find((t) => t.language.split('-')[0] === base)
  );
}
