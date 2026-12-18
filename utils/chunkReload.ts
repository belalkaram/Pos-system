// After a new deploy the page files get new hashed names and the old ones are gone. A tab that was opened before the
// deploy then fails to load a page ("Failed to fetch dynamically imported module"). Reloading once fetches the new
// index.html, which points at the new files. Guarded so a real outage cannot cause a reload loop.

const CHUNK_ERROR = /dynamically imported module|importing a module script failed|error loading dynamically imported module|ChunkLoadError|Unable to preload CSS/i;
const KEY = 'chunk-reload-at';
const MIN_GAP_MS = 30_000;

export const isChunkLoadError = (e: unknown): boolean => {
  const msg = e instanceof Error ? `${e.name} ${e.message}` : String(e ?? '');
  return CHUNK_ERROR.test(msg);
};

type Store = Pick<Storage, 'getItem' | 'setItem'>;

/** True (and remembers the time) when a reload is allowed now; false when one already happened in the last 30 s. */
export function allowReload(store: Store, now: number = Date.now()): boolean {
  try {
    const last = Number(store.getItem(KEY) ?? 0);
    if (last && now - last < MIN_GAP_MS) return false;
    store.setItem(KEY, String(now));
  } catch { /* storage blocked: still reload once, the browser will not loop on its own */ }
  return true;
}

/** Reloads the page once for a chunk-load failure; returns whether it did. */
export function reloadForChunkError(e: unknown, win: Window = window): boolean {
  if (!isChunkLoadError(e) || !allowReload(win.sessionStorage)) return false;
  win.location.reload();
  return true;
}
