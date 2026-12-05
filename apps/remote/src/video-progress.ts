import { saveHistory } from './viewer-history';

// Install before loading media and flush before detaching its source.
export function followVideo(video: HTMLVideoElement, id: string | undefined, start: number) {
  let ready = false;
  let lastWrite = 0;
  function loaded() {
    if (start > 0 && start < video.duration) video.currentTime = start;
    ready = true;
    if (start > 0) void video.play().catch(() => {});
  }
  function save() {
    if (!ready || video.error || !Number.isFinite(video.duration)) return;
    const position = video.currentTime;
    saveHistory(id, !video.ended && position >= 5 && position < video.duration ? position : 0);
    lastWrite = performance.now();
  }
  function tick() {
    if (!video.paused && performance.now() - lastWrite >= 5000) save();
  }
  function visibility() {
    if (document.hidden) save();
  }
  video.addEventListener('loadedmetadata', loaded);
  video.addEventListener('timeupdate', tick);
  video.addEventListener('pause', save);
  video.addEventListener('seeked', save);
  window.addEventListener('pagehide', save);
  document.addEventListener('visibilitychange', visibility);
  return () => {
    save();
    video.removeEventListener('loadedmetadata', loaded);
    video.removeEventListener('timeupdate', tick);
    video.removeEventListener('pause', save);
    video.removeEventListener('seeked', save);
    window.removeEventListener('pagehide', save);
    document.removeEventListener('visibilitychange', visibility);
  };
}
