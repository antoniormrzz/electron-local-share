export class TransferError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}
export async function sendFile(
  id: string,
  index: number,
  file: File,
  signal: AbortSignal,
  progress: (bytes: number) => void,
) {
  const url = '/api/uploads/' + encodeURIComponent(id) + '/' + index;
  const status = await fetch(url + '/status', { method: 'POST', signal });
  if (status.status !== 204) {
    const result = await status.json().catch(() => ({}));
    if (status.ok && typeof result.name === 'string') return result.name as string;
    throw new TransferError(status.status, result.error ?? 'Could not start the file transfer.');
  }
  return new Promise<string>((resolve, reject) => {
    signal.throwIfAborted();
    const request = new XMLHttpRequest();
    const cancel = () => request.abort();
    request.open('POST', url);
    request.responseType = 'json';
    request.upload.onprogress = (event) => {
      if (event.lengthComputable) progress(Math.floor((file.size * event.loaded) / event.total));
    };
    request.upload.onload = () => progress(file.size);
    request.onload = () => {
      if (
        request.status >= 200 &&
        request.status < 300 &&
        typeof request.response?.name === 'string'
      )
        resolve(request.response.name);
      else
        reject(
          new TransferError(request.status, request.response?.error ?? 'Could not save this file.'),
        );
    };
    request.onerror = () =>
      reject(
        new TransferError(0, 'Connection interrupted. Retry to check whether the file was saved.'),
      );
    request.onabort = () => reject(new DOMException('Cancelled', 'AbortError'));
    request.onloadend = () => signal.removeEventListener('abort', cancel);
    signal.addEventListener('abort', cancel, { once: true });
    const body = new FormData();
    body.append('file', file, 'upload');
    request.send(body);
  });
}
export function waitForSlot(signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    signal.throwIfAborted();
    const cancel = () => {
      clearTimeout(timer);
      reject(new DOMException('Cancelled', 'AbortError'));
    };
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', cancel);
      resolve();
    }, 1000);
    signal.addEventListener('abort', cancel, { once: true });
  });
}
