import type { City } from './citymap';

export type RoadKind = 'h' | 'v' | 'x' | '';
export interface Roads { kind: RoadKind[]; junction: boolean[]; /** Which blob of crossing cells this one belongs to, -1 for plain street. */ blob: Int32Array }

/** Orientation of each street cell, and which crossings are real junctions (three or more ways out). */
export function classifyRoads(city: Pick<City, 'file' | 'code'>): Roads {
  const { width: W, height: H } = city.file;
  const isRoad = (x: number, y: number) => city.code(x, y) === '#';
  const run = (x: number, y: number, dx: number, dy: number) => {
    let n = 1;
    for (let i = 1; isRoad(x + dx * i, y + dy * i) && n < 9; i++) n++;
    for (let i = 1; isRoad(x - dx * i, y - dy * i) && n < 9; i++) n++;
    return n;
  };
  const kind: RoadKind[] = Array(W * H).fill('');
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    if (!isRoad(x, y)) continue;
    const h = run(x, y, 1, 0), v = run(x, y, 0, 1);
    kind[y * W + x] = h > 2 && v > 2 ? 'x' : h > v ? 'h' : 'v';
  }
  const junction: boolean[] = Array(W * H).fill(false);
  const blob = new Int32Array(W * H).fill(-1);
  const seen = new Set<number>();
  let blobs = 0;
  for (let i = 0; i < kind.length; i++) {
    if (kind[i] !== 'x' || seen.has(i)) continue;
    const comp = [i], exits = new Set<string>();
    seen.add(i);
    for (let k = 0; k < comp.length; k++) {
      const x = comp[k] % W, y = Math.floor(comp[k] / W);
      for (const [dx, dy, d] of [[1, 0, 'e'], [-1, 0, 'w'], [0, 1, 's'], [0, -1, 'n']] as const) {
        const j = (y + dy) * W + x + dx;
        if (!isRoad(x + dx, y + dy)) continue;
        if (kind[j] === 'x') { if (!seen.has(j)) { seen.add(j); comp.push(j); } } else exits.add(d);
      }
    }
    for (const j of comp) blob[j] = blobs;
    blobs++;
    if (exits.size >= 3) for (const j of comp) junction[j] = true;
  }
  return { kind, junction, blob };
}

// ---------------------------------------------------------------- lanes
/** North, east, south, west. Clockwise, so +1 is a right turn. */
export const DIRS = [[0, -1], [1, 0], [0, 1], [-1, 0]] as const;
export type Dir = 0 | 1 | 2 | 3;
export type Pt = [x: number, z: number];

export interface Link {
  id: number;
  from: number;
  to: number;
  /** Points to drive through after leaving `from`, ending on `to`. */
  points: Pt[];
  turn: boolean;
  /** Junction being crossed, -1 for plain road. */
  junction: number;
}
export interface LaneNode { id: number; x: number; z: number; d: Dir; next: Link[]; prev: number[] }

/** Metres between a cell's axis and the lane driven on it. Right-hand traffic. */
const LANE = 2;
const opposite = (d: Dir) => ((d + 2) % 4) as Dir;

/**
 * Lanes derived from the painted cells: nobody draws them by hand. One node per straight street cell and direction,
 * always in the outermost row, which leaves the inner lanes of an avenue to people in a hurry.
 */
export class RoadGraph {
  readonly nodes: LaneNode[] = [];
  readonly links: Link[] = [];
  private at = new Map<number, number>();
  private clash = new Map<number, boolean>();

  constructor(private city: City) {
    const { width: W, height: H, cell: C } = city.file;
    const roads = classifyRoads(city);
    const key = (x: number, y: number, d: number) => (y * W + x) * 4 + d;
    const kind = (x: number, y: number): RoadKind => (x < 0 || y < 0 || x >= W || y >= H ? '' : roads.kind[y * W + x]);
    const get = (x: number, y: number, d: Dir) => (x < 0 || y < 0 || x >= W || y >= H ? undefined : this.at.get(key(x, y, d)));
    const cells: [number, number][] = [];
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const k = kind(x, y);
      if (k !== 'h' && k !== 'v') continue;
      for (const d of (k === 'h' ? [1, 3] : [0, 2]) as Dir[]) {
        const r = DIRS[(d + 1) % 4];
        if (kind(x + r[0], y + r[1]) === k) continue;
        this.at.set(key(x, y, d), this.nodes.length);
        this.nodes.push({ id: this.nodes.length, x: (x + 0.5) * C + r[0] * LANE, z: (y + 0.5) * C + r[1] * LANE, d, next: [], prev: [] });
        cells.push([x, y]);
      }
    }
    // Ways out of each blob of crossing cells.
    const exits = new Map<number, number[]>();
    this.nodes.forEach((n, i) => {
      const [x, y] = cells[i], [dx, dy] = DIRS[n.d], b = kind(x - dx, y - dy) === 'x' ? roads.blob[(y - dy) * W + x - dx] : -1;
      if (b >= 0) (exits.get(b) ?? exits.set(b, []).get(b)!).push(i);
    });
    const add = (from: number, to: number, points: Pt[], turn: boolean, junction: number) => {
      const l: Link = { id: this.links.length, from, to, points, turn, junction };
      this.links.push(l);
      this.nodes[from].next.push(l);
      this.nodes[to].prev.push(from);
    };
    this.nodes.forEach((n, i) => {
      const [x, y] = cells[i], [dx, dy] = DIRS[n.d], nx = x + dx, ny = y + dy, k = kind(nx, ny);
      if (k === 'x') {
        const b = roads.blob[ny * W + nx];
        for (const e of exits.get(b) ?? []) {
          const o = this.nodes[e];
          if (o.d === opposite(n.d)) continue;
          const pts = this.curve(n, o) ?? this.around(n, o, cells[e], [nx, ny], (cx, cy) => kind(cx, cy) === 'x' && roads.blob[cy * W + cx] === b);
          if (pts) add(i, e, pts, o.d !== n.d, b);
        }
      } else if (k) {
        // same street, possibly wider or narrower from here on
        const [rx, ry] = DIRS[(n.d + 1) % 4];
        for (const s of [0, 1, -1, 2, -2, 3, -3]) {
          const t = get(nx + rx * s, ny + ry * s, n.d);
          if (t !== undefined) { add(i, t, [[this.nodes[t].x, this.nodes[t].z]], false, -1); break; }
        }
      }
      if (n.next.length) return;
      // dead end: turn round into the lane going back
      const [lx, ly] = DIRS[(n.d + 3) % 4];
      for (let s = 0; s < 6; s++) {
        const t = get(x + lx * s, y + ly * s, opposite(n.d));
        if (t === undefined) continue;
        const o = this.nodes[t], a = -2.2;
        add(i, t, [[n.x + dx * a, n.z + dy * a], [(n.x + o.x) / 2 + dx * (a + 1.8), (n.z + o.z) / 2 + dy * (a + 1.8)], [o.x + dx * a, o.z + dy * a], [o.x, o.z]], true, -1);
        break;
      }
    });
  }

  private onRoad(x: number, z: number) { return this.city.codeAt(x, z) === '#'; }

  /** Straight across, or a quarter turn. Null if it would cut through somebody's living room. */
  private curve(n: LaneNode, o: LaneNode): Pt[] | null {
    const [ax, az] = DIRS[n.d], [bx, bz] = DIRS[o.d];
    const p: Pt = [n.x + ax * 4, n.z + az * 4], q: Pt = [o.x - bx * 4, o.z - bz * 4];
    const same = n.d === o.d;
    const ctrl: Pt = same ? [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2] : ax !== 0 ? [q[0], p[1]] : [p[0], q[1]];
    if ((ctrl[0] - p[0]) * ax + (ctrl[1] - p[1]) * az < -0.1 || (q[0] - ctrl[0]) * bx + (q[1] - ctrl[1]) * bz < -0.1) return null;
    // Right turns hug the kerb: swing out a little, or the back wheels take the corner with them.
    const right = (n.d + 1) % 4 === o.d ? 1.1 : 0;
    const out: Pt[] = [];
    for (let i = 0; i <= 6; i++) {
      const t = i / 6, u = 1 - t;
      const s: Pt = [u * u * p[0] + 2 * u * t * ctrl[0] + t * t * q[0], u * u * p[1] + 2 * u * t * ctrl[1] + t * t * q[1]];
      const swing = right * Math.sin(Math.PI * t) * Math.SQRT1_2;
      s[0] += (ax - bx) * swing; s[1] += (az - bz) * swing;
      if (i > 0 && i < 6 && !this.onRoad(s[0], s[1])) return null;
      out.push(s);
    }
    return [...out, [o.x, o.z]];
  }

  /** Odd-shaped crossings: walk the cells. Not elegant, always legal. */
  private around(n: LaneNode, o: LaneNode, exit: [number, number], start: [number, number], inside: (x: number, y: number) => boolean): Pt[] | null {
    const { width: W, cell: C } = this.city.file;
    const from = new Map<number, number>([[start[1] * W + start[0], -1]]), queue = [start];
    const goal: [number, number] = [exit[0] - DIRS[o.d][0], exit[1] - DIRS[o.d][1]];
    for (const [x, y] of queue) {
      if (x === goal[0] && y === goal[1]) break;
      for (const [dx, dy] of DIRS) {
        const i = (y + dy) * W + x + dx;
        if (from.has(i) || !inside(x + dx, y + dy)) continue;
        from.set(i, y * W + x);
        queue.push([x + dx, y + dy]);
      }
    }
    let i = goal[1] * W + goal[0];
    if (!from.has(i)) return null;
    const out: Pt[] = [[o.x, o.z]];
    for (; i !== -1; i = from.get(i)!) out.push([((i % W) + 0.5) * C, (Math.floor(i / W) + 0.5) * C]);
    return out.reverse();
  }

  /** Can two cars take these at once? */
  conflict(a: Link, b: Link): boolean {
    if (a.from === b.from) return false;
    const k = a.id < b.id ? a.id * this.links.length + b.id : b.id * this.links.length + a.id;
    let c = this.clash.get(k);
    if (c === undefined) {
      const dense = (l: Link) => {
        const out: Pt[] = [];
        l.points.forEach((q, i) => {
          if (!i) { out.push(q); return; }
          const p = l.points[i - 1], n = Math.max(1, Math.ceil(Math.hypot(q[0] - p[0], q[1] - p[1]) / 1.2));
          for (let j = 1; j <= n; j++) out.push([p[0] + ((q[0] - p[0]) * j) / n, p[1] + ((q[1] - p[1]) * j) / n]);
        });
        return out;
      };
      const pa = dense(a), pb = dense(b);
      c = pa.some((p) => pb.some((q) => Math.hypot(p[0] - q[0], p[1] - q[1]) < 2.6));
      this.clash.set(k, c);
    }
    return c;
  }

  /** Closest lane, preferring the ones that go our way. `h` null = any direction will do. */
  nearest(x: number, z: number, h: number | null, max = 40): LaneNode | null {
    const C = this.city.file.cell, W = this.city.file.width, H = this.city.file.height;
    const cx = Math.floor(x / C), cy = Math.floor(z / C), R = Math.ceil(max / C);
    let best: LaneNode | null = null, bd = max;
    for (let r = 0; r <= R && (r - 1) * C < bd; r++) for (let y = cy - r; y <= cy + r; y++) for (let k = cx - r; k <= cx + r; k++) {
      if (Math.max(Math.abs(y - cy), Math.abs(k - cx)) !== r || y < 0 || k < 0 || k >= W || y >= H) continue;
      for (let d = 0; d < 4; d++) {
        const i = this.at.get((y * W + k) * 4 + d);
        if (i === undefined) continue;
        const n = this.nodes[i];
        let dist = Math.hypot(n.x - x, n.z - z);
        if (h !== null) dist += (1 - (DIRS[n.d][0] * Math.sin(h) + DIRS[n.d][1] * Math.cos(h))) * 9;
        if (dist < bd) { bd = dist; best = n; }
      }
    }
    return best;
  }

  /** Steps from every lane to `target`. -1 = no way. */
  distances(target: number): Int32Array {
    const out = new Int32Array(this.nodes.length).fill(-1), queue = [target];
    out[target] = 0;
    for (const i of queue) for (const p of this.nodes[i].prev) if (out[p] < 0) { out[p] = out[i] + 1; queue.push(p); }
    return out;
  }
}
