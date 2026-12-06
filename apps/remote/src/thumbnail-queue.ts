const videoSampleBytes = 512 * 1024;
const frameSize = 80;
type Preview = { target: HTMLElement; url: string; kind: 'image' | 'video'; attempted: boolean };

function captureFrame(asset: HTMLVideoElement | HTMLImageElement) {
  const video = asset instanceof HTMLVideoElement;
  const width = video ? asset.videoWidth : asset.naturalWidth;
  const height = video ? asset.videoHeight : asset.naturalHeight;
  const side = Math.min(width, height);
  if (!side) return null;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = frameSize;
  const context = canvas.getContext('2d', { willReadFrequently: video });
  if (!context) return null;
  context.drawImage(
    asset,
    (width - side) / 2,
    (height - side) / 2,
    side,
    side,
    0,
    0,
    frameSize,
    frameSize,
  );
  if (video) {
    const pixels = context.getImageData(0, 0, frameSize, frameSize).data;
    let lit = 0;
    for (let i = 0; i < pixels.length && lit < 64; i += 4) {
      if (Math.max(pixels[i]!, pixels[i + 1]!, pixels[i + 2]!) > 25) lit++;
    }
    if (lit < 64) return null;
  }
  return canvas;
}

async function renderFrame({ url, kind }: Preview, signal: AbortSignal) {
  const video = kind === 'video' ? document.createElement('video') : null;
  const asset = video ?? new Image();
  let source = url;
  let wholeVideo = false;
  if (video) {
    const response = await fetch(url, {
      headers: { Range: `bytes=0-${videoSampleBytes - 1}` },
      signal,
      cache: 'no-store',
    });
    const length = Number(response.headers.get('Content-Length'));
    if (response.status !== 206 || !length || length > videoSampleBytes) {
      await response.body?.cancel();
      return null;
    }
    wholeVideo = Number(response.headers.get('Content-Range')?.split('/')[1]) === length;
    const sample = await response.blob();
    if (signal.aborted) return null;
    source = URL.createObjectURL(sample);
  }
  try {
    return await new Promise<HTMLCanvasElement | null>((resolve) => {
      const cancel = () => resolve(null);
      signal.addEventListener('abort', cancel, { once: true });
      if (signal.aborted) return cancel();
      let triedLater = false;
      function draw() {
        if (signal.aborted) return cancel();
        try {
          const frame = captureFrame(asset);
          if (!frame && video && !triedLater && video.duration > 0.2) {
            triedLater = true;
            video.currentTime =
              wholeVideo && Number.isFinite(video.duration) ? video.duration * 0.55 : 0.2;
            return;
          }
          resolve(frame);
        } catch {
          cancel();
        }
      }
      asset.onerror = cancel;
      if (video) {
        video.muted = true;
        video.playsInline = true;
        // The decoder only sees the bounded sample. It cannot request the rest of the movie.
        video.preload = 'auto';
        video.onseeked = draw;
        video.onloadeddata = () => {
          if (wholeVideo && Number.isFinite(video.duration) && video.duration > 0.1)
            video.currentTime = Math.min(2, video.duration * 0.15);
          else draw();
        };
      } else asset.onload = draw;
      asset.src = source;
    });
  } finally {
    asset.onload = asset.onerror = null;
    if (video) video.onloadeddata = video.onseeked = null;
    asset.removeAttribute('src');
    if (video) {
      video.load();
      URL.revokeObjectURL(source);
    }
  }
}

// One queue per connected viewer. Only visible rows own rendered canvases.
export class ThumbnailQueue {
  private rows = new Map<Element, Preview>();
  private visible = new Set<Preview>();
  private frames = new Map<string, HTMLCanvasElement | null>();
  private active: { preview: Preview; controller: AbortController } | undefined;
  private timer?: ReturnType<typeof setTimeout>;
  private paused = false;
  private observer = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      const preview = this.rows.get(entry.target);
      if (!preview) continue;
      if (entry.isIntersecting) {
        this.visible.add(preview);
        if (this.frames.has(preview.url)) this.showCached(preview);
      } else this.leave(preview);
    }
    this.schedule();
  });

  connect() {
    const onScroll = () => this.schedule();
    const onVisibility = () => {
      if (document.hidden) this.cancel();
      this.schedule();
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('scroll', onScroll);
      document.removeEventListener('visibilitychange', onVisibility);
      this.observer.disconnect();
      this.cancel();
      clearTimeout(this.timer);
      this.visible.clear();
      this.frames.clear();
      this.rows.clear();
    };
  }

  observe(target: HTMLElement, url: string, kind: Preview['kind']) {
    const preview = { target, url, kind, attempted: false };
    this.rows.set(target, preview);
    this.observer.observe(target);
    return () => {
      this.observer.unobserve(target);
      this.rows.delete(target);
      this.leave(preview);
    };
  }

  setPaused(value: boolean) {
    this.paused = value;
    if (value) this.cancel();
    this.schedule();
  }

  private leave(preview: Preview) {
    this.visible.delete(preview);
    preview.attempted = false;
    preview.target.replaceChildren();
    if (this.active?.preview === preview) this.cancel();
  }

  private cancel() {
    this.active?.controller.abort();
  }

  private showCached(preview: Preview) {
    const { url, target } = preview;
    preview.attempted = true;
    const frame = this.frames.get(url) ?? null;
    this.frames.delete(url);
    this.frames.set(url, frame);
    if (frame) target.replaceChildren(frame);
  }

  private schedule() {
    clearTimeout(this.timer);
    if (!this.paused && !document.hidden && this.visible.size)
      this.timer = setTimeout(() => void this.next(), 180);
  }

  private async next() {
    if (this.active || this.paused || document.hidden) return;
    const preview = [...this.visible].find((row) => !row.attempted);
    if (!preview) return;
    const controller = new AbortController();
    this.active = { preview, controller };
    let timedOut = false;
    const timeout = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, 4500);
    try {
      const frame = await renderFrame(preview, controller.signal).catch(() => null);
      if (!controller.signal.aborted || timedOut) {
        this.frames.set(preview.url, frame);
        if (this.frames.size > 96) this.frames.delete(this.frames.keys().next().value!);
        if (this.visible.has(preview)) this.showCached(preview);
      }
    } finally {
      clearTimeout(timeout);
      this.active = undefined;
      this.schedule();
    }
  }
}
