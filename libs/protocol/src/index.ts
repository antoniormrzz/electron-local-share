export interface SharedFile {
  kind: 'file' | 'folder' | 'link' | 'restricted';
  preview?: 'image' | 'video';
  relative: string;
  version: string;
  inUse?: boolean;
  mediaId?: string;
  musicId?: string;
  audioType?: string;
  media?: 'audio' | 'video';
  name: string;
  size: string;
  url: string;
}

export interface Settings {
  adapter?: string;
  policy?: ViewerPolicy;
  port: number;
  folder: string;
}

export interface DesktopState {
  settings: Settings;
  url: string | null;
  adapters?: Adapter[];
  login?: LoginStartupStatus;
  pairingUrl?: string;
  issue: string | null;
  networkMessage?: string;
}

export interface DesktopApi {
  onState(callback: (value: DesktopState) => void): () => void;
  reset(): Promise<DesktopState>;
  state(): Promise<DesktopState>;
  chooseFolder(): Promise<string | null>;
  copy(kind: 'short' | 'pairing'): Promise<void>;
  setLogin(enabled: boolean): Promise<DesktopState>;
  setPolicy(key: keyof ViewerPolicy, value: boolean): Promise<DesktopState>;
  save(port: number, folder: string, adapter: string): Promise<DesktopState>;
  start(): Promise<DesktopState>;
  stop(): Promise<DesktopState>;
}

export function searchFiles(files: SharedFile[], query: string) {
  const needle = query.toLocaleLowerCase();
  return files.filter((file) => file.name.toLocaleLowerCase().includes(needle));
}

export interface ViewerPolicy {
  upload: boolean;
  createFolder: boolean;
  editText: boolean;
  rename: boolean;
  delete: boolean;
  hideDotfiles: boolean;
}
export const defaultPolicy: ViewerPolicy = {
  upload: false,
  createFolder: false,
  editText: false,
  rename: false,
  delete: false,
  hideDotfiles: true,
};
export type LoginStartupStatus = 'enabled' | 'disabled' | 'unavailable' | 'requires-approval';
export interface Adapter {
  name: string;
  address: string;
}

export function portableName(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length > 0 &&
    value.length <= 255 &&
    !/[\uD800-\uDFFF]/u.test(value) &&
    new TextEncoder().encode(value).length <= 255 &&
    !/[<>:"/\\|?*\u0000-\u001f\u007f]/u.test(value) &&
    !/[. ]$/.test(value) &&
    !/^(?:con|prn|aux|nul|conin\$|conout\$|(?:com|lpt)[0-9¹²³]) *(?:\.|$)/iu.test(value)
  );
}

export const uploadLimits = { files: 100, bytes: 5_000_000_000 };
export interface UploadEntry {
  name: string;
  size: number;
}
export function selectionError(files: readonly UploadEntry[], limits = uploadLimits) {
  if (!files.length || files.length > limits.files)
    return 'Choose between 1 and ' + limits.files + ' files.';
  const maximum = limits.bytes >= 1e9 ? limits.bytes / 1e9 + ' GB' : limits.bytes + ' bytes';
  let total = 0;
  for (const file of files) {
    if (!Number.isSafeInteger(file?.size) || file.size < 0 || file.size > limits.bytes)
      return 'Each file must be ' + maximum + ' or smaller.';
    total += file.size;
  }
  return total > limits.bytes ? 'Choose files totaling ' + maximum + ' or less.' : '';
}

export const privateUploadName = (name: string) =>
  /^\.givetron-upload-[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(name);

export function uploadNames(name: string): string[] {
  if (!portableName(name) || privateUploadName(name)) return [];
  const split = name.lastIndexOf('.');
  const ext = split > 0 ? name.slice(split) : '';
  const stem = split > 0 ? name.slice(0, split) : name;
  const result = [name];
  for (let i = 1; i < 20; i++) {
    const chars = Array.from(stem);
    let suffix = ' (' + i + ')';
    if (!portableName(chars[0] + suffix + ext)) suffix = '~' + i;
    while (chars.length && !portableName(chars.join('') + suffix + ext)) chars.pop();
    const candidate = chars.length
      ? chars.join('') + suffix + ext
      : Array.from('abcdefghijklmnopqrstuvwxyz0123456789', (c) => c + ext).find(
          (n) => !result.includes(n),
        )!;
    if (portableName(candidate) && !result.includes(candidate)) result.push(candidate);
  }
  return result;
}

export const documentLimit = 1024 * 1024;
export const isTextDocument = (name: string) =>
  name.toLowerCase().endsWith('.txt') || name.toLowerCase().endsWith('.md');

export function decodeDocument(bytes: Uint8Array) {
  if (bytes.length > documentLimit) throw new Error('This document exceeds 1 MiB.');
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    throw new Error('This document uses an unsupported encoding.');
  }
  if (/[\u0000-\u0008\u000b\u000e-\u001f\u007f]/u.test(text))
    throw new Error('This file contains binary data.');
  return text;
}
