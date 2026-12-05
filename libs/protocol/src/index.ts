export interface SharedFile {
  kind: 'file' | 'folder' | 'link';
  preview?: 'image' | 'video';
  relative: string;
  version: string;
  inUse?: boolean;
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
  rename: boolean;
  delete: boolean;
  hideDotfiles: boolean;
}
export const defaultPolicy: ViewerPolicy = {
  upload: false,
  createFolder: false,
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
