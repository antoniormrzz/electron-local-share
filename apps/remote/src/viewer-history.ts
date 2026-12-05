// Each item has its own key so tabs playing different files cannot overwrite each other.
const prefix = 'givetron.history.';
const limit = 200;

export function historyValue(id?: string): number {
  if (!id) return 0;
  try {
    const value = JSON.parse(localStorage.getItem(prefix + id) ?? 'null')?.value;
    return Number.isFinite(value) ? value : 0;
  } catch {
    return 0;
  }
}

export function saveHistory(id: string | undefined, value: number) {
  if (!id || !Number.isFinite(value)) return;
  try {
    const key = prefix + id;
    if (!value) {
      localStorage.removeItem(key);
      return;
    }
    if (localStorage.getItem(key) === null) {
      const keys = Object.keys(localStorage).filter((k) => k.startsWith(prefix));
      if (keys.length >= limit) {
        const dated = keys.map((key) => ({
          key,
          time: JSON.parse(localStorage.getItem(key) ?? 'null')?.time ?? 0,
        }));
        dated.sort((a, b) => a.time - b.time);
        for (const item of dated.slice(0, dated.length - limit + 1))
          localStorage.removeItem(item.key);
      }
    }
    localStorage.setItem(key, JSON.stringify({ value, time: Date.now() }));
  } catch {
    // Playback and timing controls also work with storage disabled.
  }
}
