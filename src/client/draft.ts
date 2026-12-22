import { storageKey } from './storage';
import type { CityMapFile } from '../shared/citymap';
import { parseMap } from '../shared/mapfile';

/** The editor's unsaved work. Lives in the browser, so a crash (or a coffee on the keyboard) costs nothing. */
export interface Draft { map: CityMapFile; tag: string; dirty: boolean }
const KEY = storageKey('bozza');

export function readDraft(): Draft | null {
  try {
    const d = JSON.parse(localStorage.getItem(KEY) ?? 'null');
    return d ? { map: parseMap(d.map), tag: String(d.tag ?? ''), dirty: !!d.dirty } : null;
  } catch { return null; }
}
/** False when the browser refuses: private mode, or a full disk quota. */
export function writeDraft(d: Draft): boolean {
  try { localStorage.setItem(KEY, JSON.stringify(d)); return true; } catch { return false; }
}
