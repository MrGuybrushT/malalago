import type { CityMapFile } from '../shared/citymap';
import { parseMissions, type Mission, type MissionFile, type MissionProblem } from '../shared/missionfile';
import type { Progress } from '../shared/missions';
import { WEAPON_IDS, WEAPONS } from '../shared/weapons';
import { storageKey } from './storage';

/** Loads the missions and, on your own machine, keeps an eye on the files: save the YAML, the game picks it up. */
export class MissionLoader {
  private last = '';
  constructor(private map: CityMapFile, private onLoad: (missions: Mission[], problems: MissionProblem[], again: boolean) => void) {}
  async read() {
    const res = await fetch('/content/missioni.json', { cache: 'no-cache' });
    if (!res.ok) throw new Error(`missioni non lette (${res.status})`);
    const text = await res.text();
    if (text === this.last) return;
    const again = this.last !== '';
    this.last = text;
    const { missions, problems } = parseMissions((JSON.parse(text) as { files: MissionFile[] }).files, this.map);
    this.onLoad(missions, problems, again);
  }
  watch() {
    if (!/^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname)) return;
    // a container being rebuilt is not an error worth mentioning
    setInterval(() => { if (!document.hidden) this.read().catch(() => {}); }, 2000);
  }
}

const key = (map: string) => storageKey(`partita.${map}.v1`);
export function loadProgress(map: string): Progress | null {
  try {
    const p = JSON.parse(localStorage.getItem(key(map)) ?? 'null');
    if (!p || !Number.isFinite(p.money) || !Number.isFinite(p.mult) || !Array.isArray(p.done)) return null;
    return { money: Math.max(0, Math.round(p.money)), mult: Math.max(1, Math.min(9, Math.round(p.mult))), done: p.done.filter((d: unknown) => typeof d === 'string'),
      arms: Object.fromEntries(WEAPON_IDS.filter((id) => p.arms?.[id] > 0).map((id) => [id, Math.min(WEAPONS[id].max, Math.round(p.arms[id]))])) };
  } catch { return null; }
}
export const saveProgress = (map: string, p: Progress) => { try { localStorage.setItem(key(map), JSON.stringify(p)); } catch { /* private mode: easy come, easy go */ } };
export const wipeProgress = (map: string) => { try { localStorage.removeItem(key(map)); } catch { /* nothing to wipe */ } };
