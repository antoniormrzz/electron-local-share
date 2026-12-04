export interface SharedFile {
  kind: 'file' | 'folder' | 'link';
  preview?: 'image' | 'video';
  relative: string;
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
  rename: boolean;
  delete: boolean;
  hideDotfiles: boolean;
}
export const defaultPolicy: ViewerPolicy = { rename: false, delete: false, hideDotfiles: true };
export type LoginStartupStatus = 'enabled' | 'disabled' | 'unavailable' | 'requires-approval';
export interface Adapter {
  name: string;
  address: string;
}
