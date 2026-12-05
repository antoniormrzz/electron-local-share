export const subtitleLimit = 4 * 1024 * 1024;
const tooLarge = () => new Error('Choose a subtitle file of 4 MiB or less.');
const unreadable = () => new Error('This file has no readable subtitles.');

function timestamp(value: string) {
  const m = /^(?:(\d+):)?(\d{1,2}):([0-5]\d)[,.](\d{1,3})$/.exec(value);
  if (!m || Number(m[2]) >= 60) return;
  const hours = Number(m[1] ?? 0),
    minutes = Number(m[2]),
    seconds = Number(m[3]),
    ms = Number(m[4]!.padEnd(3, '0'));
  const time = ((hours * 60 + minutes) * 60 + seconds) * 1000 + ms;
  if (!Number.isSafeInteger(time)) return;
  return {
    time,
    text:
      String(hours).padStart(2, '0') +
      ':' +
      String(minutes).padStart(2, '0') +
      ':' +
      m[3] +
      '.' +
      String(ms).padStart(3, '0'),
  };
}

export function subtitleText(bytes: Uint8Array, filename: string) {
  if (bytes.length > subtitleLimit) throw tooLarge();
  const srt = /\.srt$/i.test(filename);
  if (!srt && !/\.vtt$/i.test(filename)) throw new Error('Choose an SRT or WebVTT file.');
  let encoding = 'utf-8';
  if (srt && bytes[0] === 0xff && bytes[1] === 0xfe) encoding = 'utf-16le';
  if (srt && bytes[0] === 0xfe && bytes[1] === 0xff) encoding = 'utf-16be';
  let text;
  try {
    text = new TextDecoder(encoding, { fatal: true }).decode(bytes).replace(/\r\n?/g, '\n');
  } catch {
    throw new Error('Could not read the subtitle encoding. Try saving it as UTF-8.');
  }
  if (!srt) {
    if (!/^WEBVTT(?:[ \t][^\n]*)?(?:\n|$)/.test(text)) throw unreadable();
    return text;
  }
  const cues = [];
  for (const block of text.trim().split(/\n[ \t]*\n/)) {
    const lines = block.trim().split('\n');
    const i = /^\d+$/.test(lines[0]?.trim() ?? '') ? 1 : 0;
    const timing = /^\s*(\S+)\s*-->\s*(\S+)(?:\s+.*)?$/.exec(lines[i] ?? '');
    if (!timing) continue;
    const from = timestamp(timing[1]!),
      to = timestamp(timing[2]!);
    const caption = lines
      .slice(i + 1)
      .join('\n')
      .trim();
    if (!from || !to || from.time >= to.time || !caption) continue;
    cues.push(from.text + ' --> ' + to.text + '\n' + caption);
  }
  if (!cues.length) throw unreadable();
  return 'WEBVTT\n\n' + cues.join('\n\n') + '\n';
}

// File bytes stay in the viewer. Count the body even if a response lacks a length.
export async function loadSubtitle(source: string | File, filename: string, signal: AbortSignal) {
  let stream: ReadableStream<Uint8Array>;
  if (typeof source === 'string') {
    const response = await fetch(source, { signal });
    if (!response.ok || !response.body) throw new Error('This subtitle file is unavailable.');
    if (Number(response.headers.get('content-length')) > subtitleLimit) {
      await response.body.cancel();
      throw tooLarge();
    }
    stream = response.body;
  } else {
    if (source.size > subtitleLimit) throw tooLarge();
    stream = source.stream();
  }
  const reader = stream.getReader();
  const cancel = () => {
    void reader.cancel().catch(() => {});
  };
  signal.addEventListener('abort', cancel, { once: true });
  try {
    const chunks: Uint8Array[] = [];
    let total = 0;
    for (;;) {
      signal.throwIfAborted();
      const { value, done } = await reader.read();
      if (done) break;
      total += value.length;
      if (total > subtitleLimit) {
        cancel();
        throw tooLarge();
      }
      chunks.push(value);
    }
    signal.throwIfAborted();
    const bytes = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.length;
    }
    return subtitleText(bytes, filename);
  } finally {
    signal.removeEventListener('abort', cancel);
    reader.releaseLock();
  }
}
