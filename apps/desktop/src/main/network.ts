import { networkInterfaces } from 'node:os';
import type { Adapter, DesktopState } from '@givetron/protocol';
import { saveSettings } from './settings.ts';

export function adapters(): Adapter[] {
  return Object.entries(networkInterfaces()).flatMap(([name, addresses]) =>
    (addresses ?? [])
      .filter((a) => a.family === 'IPv4' && !a.internal)
      .map((a) => ({ name, address: a.address })),
  );
}
export function chooseAdapter(preference?: string, candidates = adapters()) {
  const selected =
    candidates.find((a) => a.name === preference) ??
    candidates.find((a) => /^(en\d|eth|wlan|wi-fi|ethernet|wlp|enp)/i.test(a.name)) ??
    candidates[0];
  if (!selected) throw new Error('Connect to the local network, then try Start again.');
  return selected;
}
export function lanAddress(preference?: string, candidates = adapters()) {
  return chooseAdapter(preference, candidates).address;
}

export async function reconcileNetwork(
  state: DesktopState,
  candidates: Adapter[],
  bound: Adapter | undefined,
  stop: () => Promise<unknown>,
  userData: string,
) {
  const lost =
    !!bound && !candidates.some((a) => a.name === bound.name && a.address === bound.address);
  const changed = JSON.stringify(state.adapters) !== JSON.stringify(candidates);
  state.adapters = candidates;
  if (lost) {
    state.networkMessage =
      'The network changed. Sharing stopped. Start sharing again on this network.';
    await stop();
  }
  if (
    state.settings.adapter &&
    (lost || !candidates.some((a) => a.name === state.settings.adapter))
  ) {
    const settings = { ...state.settings, adapter: '' };
    await saveSettings(userData, settings);
    state.settings = settings;
    return true;
  }
  return changed || lost;
}
