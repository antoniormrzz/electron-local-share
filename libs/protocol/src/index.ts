export interface SharedFile {
  media?: 'audio' | 'video';
  name: string;
  size: string;
  url: string;
}

export interface Settings {
  port: number;
  folder: string;
}

export interface DesktopState {
  settings: Settings;
  url: string | null;
  pairingUrl?: string;
  issue: string | null;
}

export interface DesktopApi {
  onState(callback: (value: DesktopState) => void): () => void;
  reset(): Promise<DesktopState>;
  state(): Promise<DesktopState>;
  chooseFolder(): Promise<string | null>;
  save(port: number, folder: string): Promise<DesktopState>;
  start(): Promise<DesktopState>;
  stop(): Promise<DesktopState>;
}

export function searchFiles(files: SharedFile[], query: string) {
  const needle = query.toLocaleLowerCase();
  return files.filter((file) => file.name.toLocaleLowerCase().includes(needle));
}
