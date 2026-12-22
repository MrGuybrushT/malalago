import type { City, GroundCode } from './citymap';
import { classifyRoads, DIRS, type Dir } from './roads';
import { mulberry32 } from './rng';

/** A space by the kerb, half on the pavement as custom dictates. (x, z) is on the kerb, (ox, oz) points away from the road. */
export interface Bay { x: number; z: number; h: number; ox: number; oz: number; /** What's usually in it, 0..1 dice. */ dice: number }
export const BAY_LENGTH = 5.6, BAY_IN = 1.25, BAY_OUT = 0.74;
const SIDES = new Set<GroundCode>(['B', '=', 'p', 'o']);

/**
 * Where the kerb is free for two cells in a row, between one lamp post and the next, away from crossings.
 * Derived from the streets like the traffic lights, so every map gets them without being touched.
 * `sides` lists the pavement edges in use ("x,y,side of the road"), to keep litter bins out of them.
 */
export function findBays(city: Pick<City, 'file' | 'code'>, clear: (x: number, z: number) => boolean): { bays: Bay[]; sides: Set<string> } {
  const { width: W, height: H, cell: C, seed } = city.file, { kind } = classifyRoads(city);
  const at = (x: number, y: number) => (x < 0 || y < 0 || x >= W || y >= H ? '' : kind[y * W + x]);
  const bays: Bay[] = [], sides = new Set<string>();
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const k = at(x, y);
    if ((k !== 'h' && k !== 'v') || (k === 'h' ? x : y) % 3 !== 2) continue;
    const ax = k === 'h' ? 1 : 0, ay = 1 - ax;
    if ([-1, 1, 2].some((i) => at(x + ax * i, y + ay * i) !== k)) continue;
    for (const d of (k === 'h' ? [1, 3] : [0, 2]) as Dir[]) {
      const [ox, oz] = DIRS[(d + 1) % 4];
      if ([0, 1].some((i) => !SIDES.has(city.code(x + ax * i + ox, y + ay * i + oz)))) continue;
      const rnd = mulberry32((seed ^ 0x9a4c ^ Math.imul(x + 5, 19349663) ^ Math.imul(y + 11, 83492791) ^ Math.imul(d + 1, 40503107)) >>> 0);
      if (rnd() > 0.7) continue; // the rest is for people who like walking
      const kx = (x + 0.5 + ax / 2) * C + ox * (C / 2), kz = (y + 0.5 + ay / 2) * C + oz * (C / 2);
      const two = [-0.5, 0.5].map((i): Bay => ({ x: kx + ax * i * BAY_LENGTH, z: kz + ay * i * BAY_LENGTH, h: Math.atan2(DIRS[d][0], DIRS[d][1]), ox, oz, dice: rnd() }));
      if (!two.every((b) => clear(b.x, b.z))) continue;
      bays.push(...two);
      for (const i of [0, 1]) sides.add(`${x + ax * i + ox},${y + ay * i + oz},${(d + 3) % 4}`);
    }
  }
  return { bays, sides };
}
