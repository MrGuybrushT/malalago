import type { City } from './citymap';
import { classifyRoads, DIRS, type Dir } from './roads';

export type Lamp = 'verde' | 'giallo' | 'rosso';
/** One pole: who it talks to, and which piece of street furniture it is. */
export interface Signal { junction: number; dir: Dir; prop: number; }

const GREEN = 7 * 60, AMBER = 1.5 * 60, CLEAR = 1 * 60, HALF = GREEN + AMBER + CLEAR;

/** Pure function of the clock: north-south and east-west take turns, each junction with its own offset. */
export function lampAt(junction: number, dir: Dir, tick: number): Lamp {
  const t = (tick + junction * 397 + (dir % 2) * HALF) % (HALF * 2);
  return t < GREEN ? 'verde' : t < GREEN + AMBER ? 'giallo' : 'rosso';
}

/**
 * Which crossings deserve a traffic light: every crossing between avenues, and one in three where a side street
 * meets one. The rest can sort it out like adults, or like traffic jams if there were a light on every corner. `blob` is the junction number shared with the lanes.
 */
export function findSignals(city: Pick<City, 'file' | 'code'>): { blob: Int32Array; lit: Set<number>; poles: { junction: number; dir: Dir; x: number; z: number; h: number }[] } {
  const { width: W, height: H, cell: C } = city.file;
  const roads = classifyRoads(city);
  const cells = new Map<number, number>();
  roads.junction.forEach((j, i) => { if (j) cells.set(roads.blob[i], (cells.get(roads.blob[i]) ?? 0) + 1); });
  const lit = new Set([...cells].filter(([b, n]) => n >= 4 || (n >= 2 && b % 3 === 0)).map(([b]) => b));
  const poles: ReturnType<typeof findSignals>['poles'] = [];
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const k = roads.kind[y * W + x];
    if (k !== 'h' && k !== 'v') continue;
    for (const d of (k === 'h' ? [1, 3] : [0, 2]) as Dir[]) {
      const [dx, dy] = DIRS[d], [rx, ry] = DIRS[(d + 1) % 4], nx = x + dx, ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
      const b = roads.blob[ny * W + nx];
      if (b < 0 || !lit.has(b) || city.code(x + rx, y + ry) === '#') continue; // one pole per approach, on the kerb
      const side = C / 2 + 0.75, along = C / 2 - 1.1;
      poles.push({ junction: b, dir: d, x: (x + 0.5) * C + rx * side + dx * along, z: (y + 0.5) * C + ry * side + dy * along, h: Math.atan2(-rx, -ry) });
    }
  }
  return { blob: roads.blob, lit, poles };
}
