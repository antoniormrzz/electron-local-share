import assert from 'node:assert/strict';
import test from 'node:test';
import { subtitleTracks, preferredTrack } from '../../remote/src/subtitle-tracks.ts';

const video = {
  name: 'Show.S01E01.mp4',
  relative: 'Season/Show.S01E01.mp4',
  kind: 'file',
  media: 'video',
};
const file = (name) => ({ name, relative: 'Season/' + name, kind: 'file' });

test('subtitle discovery uses the full video stem and only regular siblings', () => {
  const tracks = subtitleTracks(video, [
    video,
    ...[
      'Show.S01E01.srt',
      'Show.S01E01.EN.SRT',
      'Show.S01E01.en.vtt',
      'Show.S01E01.pt-BR.srt',
      'Show.S01E02.en.srt',
      'Show.S01E01 Cut.en.srt',
      'Show.S01E01.srt.bak',
    ].map(file),
    { ...file('Show.S01E01.fr.srt'), kind: 'link' },
    { ...file('Show.S01E01.de.srt'), relative: 'Season/Nested/Show.S01E01.de.srt' },
  ]);
  assert.deepEqual(
    tracks.map((t) => t.language),
    ['', 'en', 'en', 'pt-BR'],
  );
  assert.equal(tracks[0].label, 'Default');
  assert.match(tracks[1].label, /\(SRT\)$/);
  assert.match(tracks[2].label, /\(VTT\)$/);
  assert(!preferredTrack(tracks, 'off'));
  assert(!preferredTrack(tracks, 'tr'));
  assert.equal(preferredTrack(tracks, 'pt-PT').language, 'pt-BR');
  assert.equal(preferredTrack(tracks, 'en-US').language, 'en');
  assert.equal(preferredTrack(tracks, 'pt-BR').language, 'pt-BR');
  const cut = { ...file('Show.S01E01.en.mp4'), media: 'video' };
  assert.equal(subtitleTracks(video, [cut, file('Show.S01E01.en.srt')]).length, 0);
  assert.equal(subtitleTracks(cut, [cut, file('Show.S01E01.en.srt')])[0].label, 'Default');
});
