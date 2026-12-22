import type { City, GroundCode } from './citymap';
import { DIRS } from './roads';

export interface Step { to: number; via: [number, number] | null; /** Leaves the pavement: look both ways. */ cross: boolean }
export interface WalkNode { id: number; x: number; z: number; next: Step[] }

const OPEN = new Set<GroundCode>(['=', 'o', 'p', 'w', 'a']);
/** Distance of the footpath from the kerb: past the lamp posts and parked cars, short of the front doors. */
const KERB = 1.55;

/** Where people walk: the pavement round every block, zebra crossings at the corners, any path through open ground. */
export class WalkGraph {
  readonly nodes: WalkNode[] = [];
  constructor(city: City) {
    const { width: W, height: H, cell: C } = city.file;
    const ids = new Map<number, number>();
    const road = (x: number, y: number) => city.code(x, y) === '#';
    const walk = (x: number, y: number) => city.code(x, y) === 'B' || OPEN.has(city.code(x, y));
    const e = C / 2 - KERB;
    const key = (x: number, y: number, s: number) => (y * W + x) * 5 + s;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      if (!walk(x, y)) continue;
      const cx = (x + 0.5) * C, cz = (y + 0.5) * C;
      const put = (s: number, px: number, pz: number) => { ids.set(key(x, y, s), this.nodes.length); this.nodes.push({ id: this.nodes.length, x: px, z: pz, next: [] }); };
      DIRS.forEach(([dx, dy], s) => { if (road(x + dx, y + dy)) put(s, cx + dx * e, cz + dy * e); });
      if (OPEN.has(city.code(x, y))) put(4, cx, cz);
    }
    const link = (a: number, b: number | undefined, via: [number, number] | null = null, cross = false) => { if (b !== undefined) this.nodes[a].next.push({ to: b, via, cross }); };
    for (const [k, a] of ids) {
      const s = k % 5, x = Math.floor(k / 5) % W, y = Math.floor(Math.floor(k / 5) / W);
      const cx = (x + 0.5) * C, cz = (y + 0.5) * C;
      if (s === 4) {
        for (const [dx, dy] of DIRS) link(a, ids.get(key(x + dx, y + dy, 4)));
        for (let q = 0; q < 4; q++) link(a, ids.get(key(x, y, q)));
        continue;
      }
      link(a, ids.get(key(x, y, 4)));
      const [sx, sy] = DIRS[s];
      for (const t of [(s + 1) % 4, (s + 3) % 4]) {
        const [tx, ty] = DIRS[t], ax = x + tx, ay = y + ty, back = (t + 2) % 4;
        if (walk(ax, ay)) {
          if (road(ax + sx, ay + sy)) link(a, ids.get(key(ax, ay, s)));
          else link(a, ids.get(key(ax + sx, ay + sy, back)), [cx + sx * e + tx * (C / 2 + KERB), cz + sy * e + ty * (C / 2 + KERB)]);
        } else if (road(ax, ay)) {
          link(a, ids.get(key(x, y, t)), [cx + sx * e + tx * e, cz + sy * e + ty * e]);
          let i = 1;
          while (i < 5 && road(x + tx * i, y + ty * i)) i++;
          const rx = x + tx * i, ry = y + ty * i;
          link(a, ids.get(key(rx, ry, s)) ?? ids.get(key(rx, ry, back)), null, true);
        }
      }
    }
  }
}
