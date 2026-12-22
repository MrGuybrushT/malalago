import type { CityMapFile, GroundCode, VehicleSpawn } from './citymap';
import { ENTITY_ID } from './mapfile';

/** Editing operations, free of any UI so they can be tested. They mutate the map they're given. */
export type Cell = [number, number];

export function brushCells(x: number, y: number, size: number): Cell[] {
  const o = Math.floor((size - 1) / 2), out: Cell[] = [];
  for (let j = 0; j < size; j++) for (let i = 0; i < size; i++) out.push([x - o + i, y - o + j]);
  return out;
}

const dedupe = (cells: Cell[]): Cell[] => [...new Map(cells.map((c) => [`${c[0]},${c[1]}`, c])).values()];

/** Every cell the brush crosses between two pointer samples: fast mice must not leave gaps. */
export function strokeCells(x0: number, y0: number, x1: number, y1: number, size: number): Cell[] {
  const n = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0), 1), out: Cell[] = [];
  for (let i = 0; i <= n; i++) out.push(...brushCells(Math.round(x0 + ((x1 - x0) * i) / n), Math.round(y0 + ((y1 - y0) * i) / n), size));
  return dedupe(out);
}

/** Streets run on the grid, so a "line" is an elbow: the longer leg first. */
export function elbowCells(x0: number, y0: number, x1: number, y1: number, size: number): Cell[] {
  const hFirst = Math.abs(x1 - x0) >= Math.abs(y1 - y0);
  const kx = hFirst ? x1 : x0, ky = hFirst ? y0 : y1;
  return dedupe([...strokeCells(x0, y0, kx, ky, size), ...strokeCells(kx, ky, x1, y1, size)]);
}

export const rectOf = (x0: number, y0: number, x1: number, y1: number) => ({ x: Math.min(x0, x1), y: Math.min(y0, y1), w: Math.abs(x1 - x0) + 1, h: Math.abs(y1 - y0) + 1 });

export function rectCells(x0: number, y0: number, x1: number, y1: number): Cell[] {
  const r = rectOf(x0, y0, x1, y1), out: Cell[] = [];
  for (let y = r.y; y < r.y + r.h; y++) for (let x = r.x; x < r.x + r.w; x++) out.push([x, y]);
  return out;
}

export function floodCells(m: CityMapFile, x: number, y: number): Cell[] {
  const target = m.ground[y]?.[x];
  if (target === undefined) return [];
  const seen = new Uint8Array(m.width * m.height), out: Cell[] = [[x, y]];
  seen[y * m.width + x] = 1;
  for (let i = 0; i < out.length; i++) for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
    const nx = out[i][0] + dx, ny = out[i][1] + dy;
    if (nx < 0 || ny < 0 || nx >= m.width || ny >= m.height || seen[ny * m.width + nx] || m.ground[ny][nx] !== target) continue;
    seen[ny * m.width + nx] = 1;
    out.push([nx, ny]);
  }
  return out;
}

export function paint(m: CityMapFile, cells: Cell[], code: GroundCode): boolean {
  const rows = new Map<number, string[]>();
  let changed = false;
  for (const [x, y] of cells) {
    if (x < 0 || y < 0 || x >= m.width || y >= m.height || m.ground[y][x] === code) continue;
    const r = rows.get(y) ?? rows.set(y, [...m.ground[y]]).get(y)!;
    if (r[x] !== code) { r[x] = code; changed = true; }
  }
  for (const [y, r] of rows) m.ground[y] = r.join('');
  return changed;
}

export type EntityKind = 'districts' | 'lots' | 'places';
const KINDS: EntityKind[] = ['districts', 'lots', 'places'];
const allIds = (m: CityMapFile) => new Set(KINDS.flatMap((k) => m[k].map((e) => e.id)));

export function uniqueId(m: CityMapFile, base: string): string {
  const ids = allIds(m);
  for (let i = 1; ; i++) if (!ids.has(`${base}_${i}`)) return `${base}_${i}`;
}

/** Renames and drags along whatever pointed at the old name. Returns an error message, or null. */
export function rename(m: CityMapFile, kind: EntityKind, id: string, next: string): string | null {
  if (next === id) return null;
  if (!ENTITY_ID.test(next)) return 'Solo minuscole, numeri e _ (massimo 40)';
  if (allIds(m).has(next)) return 'Nome già usato';
  const e = m[kind].find((x) => x.id === id);
  if (!e) return 'Non esiste più';
  e.id = next;
  if (kind === 'places') {
    if (m.playerStart === id) m.playerStart = next;
    for (const v of m.vehicles) if (v.place === id) v.place = next;
  }
  return null;
}

/** Deleting a parking spot takes its car along. The start can't be deleted, only moved. */
export function remove(m: CityMapFile, kind: EntityKind, id: string): string | null {
  if (kind === 'places') {
    if (m.playerStart === id) return 'È il punto di partenza: prima scegline un altro';
    m.vehicles = m.vehicles.filter((v) => v.place !== id);
  }
  const list = m[kind] as { id: string }[], i = list.findIndex((e) => e.id === id);
  if (i >= 0) list.splice(i, 1);
  return null;
}

export function parkVehicle(m: CityMapFile, place: string, spawn: Omit<VehicleSpawn, 'place'> | null) {
  const i = m.vehicles.findIndex((v) => v.place === place);
  if (!spawn) { if (i >= 0) m.vehicles.splice(i, 1); return; }
  if (i >= 0) m.vehicles[i] = { ...spawn, place }; else m.vehicles.push({ ...spawn, place });
}

/** Grows with woods or crops, from the south-east corner. Whatever falls off the edge is left to the validator. */
export function resize(m: CityMapFile, width: number, height: number) {
  m.ground = Array.from({ length: height }, (_, y) => (m.ground[y] ?? '').slice(0, width).padEnd(width, 'f'));
  m.width = width; m.height = height;
}

/** Undo by snapshot: a map is a few dozen KB and memory is cheaper than cleverness. */
export class History {
  private past: string[] = [];
  private future: string[] = [];
  private before: string | null = null;
  constructor(private limit = 150) {}
  /** Call BEFORE changing the map. */
  mark(m: CityMapFile) { this.before = JSON.stringify(m); }
  /** Call after. A change becomes one undo step; a click that changed nothing costs neither a step nor the redo. */
  settle(m: CityMapFile): boolean {
    const s = this.before;
    this.before = null;
    if (s === null || s === JSON.stringify(m)) return false;
    this.past.push(s);
    if (this.past.length > this.limit) this.past.shift();
    this.future = [];
    return true;
  }
  undo(m: CityMapFile): CityMapFile | null { return this.shift(this.past, this.future, m); }
  redo(m: CityMapFile): CityMapFile | null { return this.shift(this.future, this.past, m); }
  private shift(from: string[], to: string[], m: CityMapFile) {
    const s = from.pop();
    if (s === undefined) return null;
    to.push(JSON.stringify(m));
    return JSON.parse(s) as CityMapFile;
  }
  clear() { this.before = null; this.past = []; this.future = []; }
  get canUndo() { return this.past.length > 0; }
  get canRedo() { return this.future.length > 0; }
}
