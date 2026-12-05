import test from 'node:test';
import assert from 'node:assert/strict';
import { MusicQueue, isMusic } from '../../remote/src/music-queue.ts';
const songs = ['Apple', 'Orange', 'Pear'].map((name) => ({
  name,
  musicId: name,
  kind: 'file',
  media: 'audio',
  audioType: 'audio/mpeg',
}));
test('ordered playback follows source order through live additions, removals and renames', () => {
  const [a, b, c] = songs;
  const q = new MusicQueue(a, songs);
  const renamed = { ...b, name: 'Lemon' };
  q.update([a, renamed, c]);
  assert(q.advance(true));
  assert.equal(q.current.name, 'Lemon');
  q.update([a, c]);
  assert(q.advance(true));
  assert.equal(q.current, c);
  assert(!q.advance(true));
  q.cycleRepeat();
  assert(q.advance(true));
  assert.equal(q.current, a);
  q.cycleRepeat();
  assert(q.advance(true));
  assert.equal(q.current, a);
  assert(q.advance(false));
  assert.equal(q.current, c);
  assert(!isMusic({ ...a, media: 'video' }));
  assert(!isMusic({ ...a, kind: 'link' }));
});
test('shuffle visits each song once, preserves history and skips failed entries', () => {
  const q = new MusicQueue(songs[0], songs, () => 0);
  q.toggleShuffle();
  const cycle = [q.current.musicId];
  while (q.advance(true)) cycle.push(q.current.musicId);
  assert.equal(new Set(cycle).size, 3);
  assert.equal(cycle.length, 3);
  assert(q.previous());
  assert.equal(q.current.musicId, cycle[1]);
  assert(q.advance(false));
  assert.equal(q.current.musicId, cycle[2]);
  q.cycleRepeat();
  q.cycleRepeat();
  q.markFailed();
  assert(!q.advance(true) || q.current.musicId !== cycle[2]);
  const one = new MusicQueue(songs[0], [songs[0]]);
  one.cycleRepeat();
  assert(one.advance(true));
  one.markFailed();
  assert(!one.advance(true));
});
test('preparing a shuffle wrap does not consume it or accidentally enable repeat', () => {
  const q = new MusicQueue(songs[0], songs, () => 0.6);
  q.toggleShuffle();
  while (q.advance(false)) {}
  q.cycleRepeat();
  const expected = q.peek(true);
  assert(expected);
  assert.equal(q.peek(true), expected);
  q.cycleRepeat();
  q.cycleRepeat();
  assert(!q.advance(true));
  q.cycleRepeat();
  assert(q.advance(true));
  assert.equal(q.current, expected);
  const cycle = [q.current.musicId];
  for (let i = 1; i < songs.length; i++) {
    q.advance(true);
    cycle.push(q.current.musicId);
  }
  assert.equal(new Set(cycle).size, 3);
});
test('failed files and replacements cannot cause automatic retry loops or take over the current filename', () => {
  const originals = songs.map((f) => ({ ...f, relative: f.name + '.mp3' }));
  const q = new MusicQueue(originals[0], originals);
  const replacement = { ...originals[0], musicId: 'different' };
  q.update([replacement, ...originals.slice(1)]);
  assert(q.advance(true));
  assert.equal(q.current.musicId, 'Orange');
  q.cycleRepeat();
  q.markFailed();
  assert(q.advance(false));
  q.markFailed();
  assert(!q.advance(false));
});
