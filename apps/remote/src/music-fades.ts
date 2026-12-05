// Use the media clock so buffering and seeking do not move the fade ahead of
// the audio. Background tabs and devices with hardware-only volume play normally.
export function musicFades(audio: HTMLAudioElement) {
  const length = 0.1;
  let frame = 0;
  let wake: ReturnType<typeof setTimeout> | undefined;
  let supported = true;
  function volume(value: number) {
    if (!supported) return;
    try {
      audio.volume = Math.max(0, Math.min(1, value));
    } catch {
      supported = false;
    }
  }
  function clear() {
    cancelAnimationFrame(frame);
    clearTimeout(wake);
  }
  function tick() {
    clear();
    if (!supported || document.hidden || audio.paused || audio.seeking || audio.ended) {
      volume(1);
      return;
    }
    const time = audio.currentTime;
    const left = Number.isFinite(audio.duration) ? audio.duration - time : Infinity;
    volume(Math.min(time, left) / length);
    if (time < length || (left <= length && left > 0)) frame = requestAnimationFrame(tick);
    else if (Number.isFinite(left) && left > length)
      wake = setTimeout(
        tick,
        Math.min(2_000_000_000, (1000 * (left - length)) / audio.playbackRate),
      );
  }
  const events = [
    'playing',
    'pause',
    'seeked',
    'seeking',
    'ratechange',
    'durationchange',
    'timeupdate',
  ];
  for (const event of events) audio.addEventListener(event, tick);
  document.addEventListener('visibilitychange', tick);
  return () => {
    clear();
    for (const event of events) audio.removeEventListener(event, tick);
    document.removeEventListener('visibilitychange', tick);
    volume(1);
  };
}
