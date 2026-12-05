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

import { subtitleText, subtitleLimit, loadSubtitle } from '../../remote/src/subtitle-text.ts';
const srt =
  '1\r\n00:00:01,1 --> 00:00:03.250\r\nUno\r\nDos\r\n\r\nbad cue\r\n\r\n3\r\n00:04,003 --> 00:05,000\r\nÜç';
test('converts valid multiline SubRip cues with original timing and Unicode encodings', () => {
  const expected =
    'WEBVTT\n\n00:00:01.100 --> 00:00:03.250\nUno\nDos\n\n00:00:04.003 --> 00:00:05.000\nÜç\n';
  const utf16 = Buffer.from('\ufeff' + srt, 'utf16le');
  for (const data of [Buffer.from('\ufeff' + srt), utf16, Buffer.from(utf16).swap16()])
    assert.equal(subtitleText(data, 'Film.SRT'), expected);
  assert.equal(subtitleText(Buffer.from(expected), 'Movie.vtt'), expected);
  assert.throws(
    () => subtitleText(Buffer.from('00:05,000 --> 00:04,000\nBad'), 'x.srt'),
    /no readable/,
  );
  assert.throws(() => subtitleText(Buffer.from([255]), 'x.srt'), /encoding/);
  assert.throws(() => subtitleText(Buffer.from(srt), 'x.vtt'), /no readable/);
  assert.throws(() => subtitleText(Buffer.alloc(subtitleLimit + 1), 'x.srt'), /4 MiB/);
});
test('device subtitles can be read privately and cancelled', async () => {
  const source = new File([srt], 'private.srt');
  assert.match(await loadSubtitle(source, source.name, new AbortController().signal), /Üç/);
  await assert.rejects(loadSubtitle(source, source.name, AbortSignal.abort()), {
    name: 'AbortError',
  });
});
