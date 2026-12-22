import { MAP_FORMAT } from './constants';
import { findSignals, type Signal } from './lights';
import { findBays, type Bay } from './bays';
import { mulberry32 } from './rng';
import { VEHICLES } from './vehicles';

/**
 * City map: a grid of ground cells plus districts, lot overrides and named places.
 * World axes: x = column * cell (east), z = row * cell (south). North is -z.
 * Everything the game needs beyond this file (buildings, kerbs, trees, colliders) is derived from it.
 */
export type GroundCode = '#' | '=' | '~' | 'B' | 'p' | 'o' | 'a' | 'f' | 'w' | 'x';

export const GROUND: Record<GroundCode, { name: string; drivable: boolean; grip: number; drag: number }> = {
  '#': { name: 'strada', drivable: true, grip: 1, drag: 0 },
  '=': { name: 'passeggiata', drivable: true, grip: 0.95, drag: 0 },
  '~': { name: 'acqua', drivable: false, grip: 0.3, drag: 3 },
  B: { name: 'edificabile', drivable: true, grip: 0.95, drag: 0 },
  p: { name: 'parco', drivable: true, grip: 0.62, drag: 0.55 },
  o: { name: 'piazza', drivable: true, grip: 0.9, drag: 0 },
  a: { name: 'piazzale', drivable: true, grip: 1, drag: 0 },
  f: { name: 'bosco', drivable: false, grip: 0.5, drag: 2 },
  w: { name: 'pontile', drivable: true, grip: 0.85, drag: 0 },
  x: { name: 'sbarramento', drivable: false, grip: 1, drag: 0 },
};

export type DistrictStyle = 'centro' | 'ville' | 'depositi' | 'lungolago' | 'dogana' | 'cimitero';

export interface CellRect { x: number; y: number; w: number; h: number }
export interface District extends CellRect { id: string; name: string; style: DistrictStyle }
export interface LotOverride extends CellRect { id: string; height?: number; roof?: 'tetto' | 'piano' | 'capannone'; wall?: string; roofColor?: string; /** Name on the roof, in letters a pigeon can read. Flat roofs only. */ sign?: string; /** Something happens in here. */ use?: 'carrozzeria'; /** Side of the entrance: north, east, south, west. Left out: the one facing most street. */ door?: 0 | 1 | 2 | 3 }
export interface Place { id: string; x: number; y: number; heading?: number; radius?: number }
export interface VehicleSpawn { type: string; place: string; color?: string; /** 0..1, for cars that come with a past. */ damage?: number }

export interface CityMapFile {
  format: number;
  id: string;
  name: string;
  cell: number;
  width: number;
  height: number;
  seed: number;
  /** Other maps whose missions also run here, as long as the places they mention exist. */
  missions?: string[];
  /** Ground level only for now. Present in the format so bridges won't need a migration (ADR-0010). */
  level: number;
  ground: string[];
  districts: District[];
  lots: LotOverride[];
  places: Place[];
  playerStart: string;
  vehicles: VehicleSpawn[];
}

/** Axis-aligned solid, in metres. */
export interface Box { x0: number; z0: number; x1: number; z1: number }

export interface Building extends Box {
  /** The cells it stands on: what the editor selects. */
  lot: CellRect;
  id?: string;
  height: number;
  roof: 'tetto' | 'piano' | 'capannone';
  wall: string;
  roofColor: string;
  style: DistrictStyle;
  /** Sides facing a street: north, east, south, west. Shops and awnings go there. */
  street: [boolean, boolean, boolean, boolean];
  seed: number;
  sign?: string;
  /** Bodyshop: index into `City.garages`. The building is a U around the bay. */
  garage?: number;
}

/** A bay you can drive into. `h` points inwards. */
export interface Garage { id: string; x: number; z: number; h: number; side: 0 | 1 | 2 | 3; area: Box; shutter: Box; /** On the pavement, just outside. */ front: { x: number; z: number } }
export const BAY = { halfW: 3.1, depth: 6.6, height: 3.5 };

export type TreeKind = 'albero' | 'palma' | 'cipresso' | 'abete';
export interface Tree { kind: TreeKind; x: number; z: number; r: number; size: number; solid: boolean }

export type PropKind = 'lampione' | 'panchina' | 'cestino' | 'cono' | 'cassa' | 'idrante' | 'semaforo' | 'telefono' | 'lapide';
export interface PropSpawn { kind: PropKind; x: number; z: number; h: number }

export const PROP: Record<PropKind, { r: number; mass: number; breakSpeed: number }> = {
  lampione: { r: 0.2, mass: 160, breakSpeed: 7 },
  panchina: { r: 0.6, mass: 70, breakSpeed: 3 },
  cestino: { r: 0.35, mass: 20, breakSpeed: 0 },
  lapide: { r: 0.45, mass: 130, breakSpeed: 2 },
  cono: { r: 0.25, mass: 4, breakSpeed: 0 },
  cassa: { r: 0.55, mass: 35, breakSpeed: 0 },
  idrante: { r: 0.25, mass: 120, breakSpeed: 6 },
  semaforo: { r: 0.2, mass: 170, breakSpeed: 7 },
  telefono: { r: 0.45, mass: 110, breakSpeed: 5 },
};

export interface City {
  file: CityMapFile;
  size: { x: number; z: number };
  buildings: Building[];
  garages: Garage[];
  /** Kerbside parking. */
  bays: Bay[];
  signals: Signal[];
  /** Junction number of each cell if it has traffic lights, otherwise -1. */
  lit: Int32Array;
  trees: Tree[];
  props: PropSpawn[];
  /** Thin walls: bridge parapets and checkpoints. */
  barriers: Box[];
  /** Static solids, bucketed per cell. */
  boxGrid: Box[][];
  treeGrid: Tree[][];
  code(cx: number, cy: number): GroundCode;
  /** The district this point (metres) belongs to: the last one drawn wins, like paint. */
  zoneAt(x: number, z: number): District | null;
  codeAt(x: number, z: number): GroundCode;
  place(id: string): { x: number; z: number; h: number; radius: number };
}

const PALETTE: Record<DistrictStyle, { walls: string[]; roofs: string[]; flat: string[] }> = {
  centro: {
    walls: ['#f2c879', '#eda98a', '#f3e2bd', '#d98e6a', '#e8b7a5', '#cfd9b4'],
    roofs: ['#c8553a', '#b9482f', '#d56a45', '#a9432f'],
    flat: ['#d8cbb4', '#c9bfae', '#b8b9b0'],
  },
  ville: {
    walls: ['#fbf0da', '#f6d9a8', '#e9c7b8', '#dfe5cf'],
    roofs: ['#8f4a3a', '#a65a41', '#6d5a5e', '#c06a48'],
    flat: ['#e5ddcf'],
  },
  depositi: {
    walls: ['#8fa3a8', '#b7b09e', '#c47b4e', '#6f8f94'],
    roofs: ['#7c8f96', '#9aa6a3', '#b86b45', '#5f7f86'],
    flat: ['#a7aaa4', '#8e9592'],
  },
  // faded grandeur, repainted every spring and regretted every autumn
  lungolago: {
    walls: ['#f6c6b0', '#f9e3a1', '#bfe0d4', '#f3efe2', '#e7b6c0', '#c4d8ea'],
    roofs: ['#4f8f8a', '#c86a5a', '#5f7fa0', '#b9583f'],
    flat: ['#efe4cf', '#e2d8c6'],
  },
  // the colour of a form in triplicate
  dogana: {
    walls: ['#b9b39a', '#a5ab93', '#c9bfa3', '#98a19c', '#bda98f'],
    roofs: ['#77806f', '#8a7a66', '#6b7680'],
    flat: ['#c3c1b0', '#aeb0a4'],
  },
  cimitero: { walls: ['#efe8d6', '#e4dcc8'], roofs: ['#6d5a5e'], flat: ['#f3ead8'] },
};

const HEIGHT: Record<DistrictStyle, [number, number]> = { centro: [7, 14], ville: [4.5, 7], depositi: [5.5, 9], lungolago: [9, 17], dogana: [6, 11], cimitero: [4.5, 5] };

export function rawCode(f: CityMapFile, cx: number, cy: number): GroundCode {
  if (cx < 0 || cy < 0 || cx >= f.width || cy >= f.height) return 'f';
  return f.ground[cy][cx] as GroundCode;
}

/** `x`, `y` in cells: where to look. `ref`: the id of the thing to blame. Warnings don't stop anyone from playing. */
export interface MapProblem { level: 'errore' | 'avviso'; text: string; x?: number; y?: number; ref?: string }

/** Problems that make a map unplayable, as text. An empty list means it's good to go. */
export const validateMap = (f: CityMapFile): string[] => inspectMap(f).filter((p) => p.level === 'errore').map((p) => p.text);

export function inspectMap(f: CityMapFile): MapProblem[] {
  const out: MapProblem[] = [];
  const err = { push: (text: string, x?: number, y?: number, ref?: string) => out.push({ level: 'errore', text, x, y, ref }) };
  if (f.format !== MAP_FORMAT) err.push(`formato ${f.format} non supportato (atteso ${MAP_FORMAT})`);
  if (!Array.isArray(f.ground) || f.ground.length !== f.height) {
    err.push(`ground: ${f.ground?.length ?? 0} righe, attese ${f.height}`);
    return out;
  }
  f.ground.forEach((row, y) => {
    if (row.length !== f.width) err.push(`ground riga ${y}: ${row.length} celle, attese ${f.width}`);
    for (let x = 0; x < row.length; x++) if (!(row[x] in GROUND)) err.push(`ground riga ${y}, colonna ${x}: codice "${row[x]}" sconosciuto`, x, y);
  });
  if (out.length) return out;

  const inside = (r: CellRect) => r.w > 0 && r.h > 0 && r.x >= 0 && r.y >= 0 && r.x + r.w <= f.width && r.y + r.h <= f.height;
  const ids = new Set<string>();
  const unique = (id: string, what: string) => {
    if (ids.has(id)) err.push(`${what} "${id}": nome duplicato`);
    ids.add(id);
  };
  for (const d of f.districts) {
    unique(d.id, 'quartiere');
    if (!inside(d)) err.push(`quartiere "${d.id}": fuori mappa`, d.x, d.y, d.id);
  }
  const lotCells = new Set<number>();
  for (const l of f.lots) {
    unique(l.id, 'lotto');
    if (!inside(l)) { err.push(`lotto "${l.id}": fuori mappa`, l.x, l.y, l.id); continue; }
    let bad: [number, number, string] | undefined;
    for (let y = l.y; y < l.y + l.h; y++) for (let x = l.x; x < l.x + l.w; x++) {
      if (rawCode(f, x, y) !== 'B') bad ??= [x, y, 'la cella non è edificabile'];
      else if (lotCells.has(y * f.width + x)) bad ??= [x, y, 'si sovrappone a un altro'];
      lotCells.add(y * f.width + x);
    }
    if (l.use === 'carrozzeria') {
      if (l.w < 2 || l.h < 2) err.push(`carrozzeria "${l.id}": servono almeno 2 celle per 2`, l.x, l.y, l.id);
      else if (!doorSide(f, l)) err.push(`carrozzeria "${l.id}": l'ingresso non dà su una strada`, l.x, l.y, l.id);
    }
    if (bad) err.push(`lotto "${l.id}": ${bad[2]} (${bad[0]},${bad[1]})`, bad[0], bad[1], l.id);
  }

  // Street network must be one piece, or future traffic ends up in a pocket universe.
  const seen = new Uint8Array(f.width * f.height);
  let parts = 0;
  for (let y = 0; y < f.height; y++) for (let x = 0; x < f.width; x++) {
    if (rawCode(f, x, y) !== '#' || seen[y * f.width + x]) continue;
    parts++;
    if (parts > 1) err.push(`strada scollegata dalla rete principale in ${x},${y}`, x, y);
    const stack = [[x, y]];
    seen[y * f.width + x] = 1;
    while (stack.length) {
      const [cx, cy] = stack.pop()!;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nx = cx + dx, ny = cy + dy;
        if (rawCode(f, nx, ny) !== '#' || seen[ny * f.width + nx]) continue;
        seen[ny * f.width + nx] = 1;
        stack.push([nx, ny]);
      }
    }
  }
  if (parts === 0) err.push('nessuna strada');

  const places = new Map(f.places.map((p) => [p.id, p]));
  for (const p of f.places) {
    unique(p.id, 'luogo');
    const c = rawCode(f, Math.floor(p.x), Math.floor(p.y));
    if (!GROUND[c].drivable || c === 'B') err.push(`luogo "${p.id}": irraggiungibile (${GROUND[c].name})`, p.x, p.y, p.id);
  }
  if (!places.has(f.playerStart)) err.push(`playerStart: luogo "${f.playerStart}" inesistente`);
  for (const v of f.vehicles) {
    if (!places.has(v.place)) err.push(`veicolo ${v.type}: luogo "${v.place}" inesistente`);
    if (!VEHICLES[v.type]) err.push(`veicolo "${v.type}" non in catalogo`, places.get(v.place)?.x, places.get(v.place)?.y, v.place);
  }
  if (!f.vehicles.length) out.push({ level: 'avviso', text: 'nessun veicolo: sarà un gioco di passeggiate' });

  // Can you walk there from the start without going through a house or the lake?
  const start = places.get(f.playerStart);
  if (start) {
    const reach = new Uint8Array(f.width * f.height);
    const ok = (x: number, y: number) => { const c = rawCode(f, x, y); return GROUND[c].drivable && c !== 'B'; };
    const sx = Math.floor(start.x), sy = Math.floor(start.y);
    const stack = ok(sx, sy) ? [[sx, sy]] : [];
    if (stack.length) reach[sy * f.width + sx] = 1;
    while (stack.length) {
      const [cx, cy] = stack.pop()!;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nx = cx + dx, ny = cy + dy;
        if (!ok(nx, ny) || reach[ny * f.width + nx]) continue;
        reach[ny * f.width + nx] = 1;
        stack.push([nx, ny]);
      }
    }
    for (const p of f.places) {
      const x = Math.floor(p.x), y = Math.floor(p.y);
      if (ok(sx, sy) && ok(x, y) && !reach[y * f.width + x]) out.push({ level: 'avviso', text: `luogo "${p.id}": isolato, dalla partenza non ci si arriva`, x: p.x, y: p.y, ref: p.id });
    }
  }
  return out;
}

/** Where the entrance goes and how far along that side (in cells), or null if no street will have it. */
function doorSide(f: CityMapFile, l: LotOverride): { side: 0 | 1 | 2 | 3; along: number } | null {
  let best: { side: 0 | 1 | 2 | 3; along: number } | null = null, most = 0;
  for (const side of [0, 1, 2, 3] as const) {
    if (l.door !== undefined && l.door !== side) continue;
    const n = side % 2 ? l.h : l.w, at: number[] = [];
    for (let i = 0; i < n; i++) if (rawCode(f, side === 1 ? l.x + l.w : side === 3 ? l.x - 1 : l.x + i, side === 0 ? l.y - 1 : side === 2 ? l.y + l.h : l.y + i) === '#') at.push(i + 0.5);
    if (at.length > most) { most = at.length; best = { side, along: at.reduce((a, b) => a + b, 0) / at.length }; }
  }
  return best;
}

/** `draft`: the editor wants to see a city that isn't finished yet. */
export function buildCity(file: CityMapFile, draft = false): City {
  const problems = draft ? [] : validateMap(file);
  if (problems.length) throw new Error(`Mappa "${file.id}" non valida:\n- ${problems.join('\n- ')}`);
  const { cell, width: W, height: H } = file;
  const code = (cx: number, cy: number) => rawCode(file, cx, cy);
  const codeAt = (x: number, z: number) => code(Math.floor(x / cell), Math.floor(z / cell));
  const zoneAt = (x: number, z: number) => file.districts.findLast((d) => x >= d.x * cell && z >= d.y * cell && x < (d.x + d.w) * cell && z < (d.y + d.h) * cell) ?? null;
  const districtAt = (cx: number, cy: number): DistrictStyle => {
    let s: DistrictStyle = 'centro';
    for (const d of file.districts) if (cx >= d.x && cy >= d.y && cx < d.x + d.w && cy < d.y + d.h) s = d.style;
    return s;
  };

  // ------------------------------------------------------------ buildings
  const taken = new Uint8Array(W * H);
  const buildings: Building[] = [];
  const garages: Garage[] = [];
  const free = (x: number, y: number) => code(x, y) === 'B' && !taken[y * W + x];
  const rowIsRoad = (r: CellRect, side: 0 | 1 | 2 | 3): GroundCode[] => {
    const out: GroundCode[] = [];
    if (side === 0) for (let i = 0; i < r.w; i++) out.push(code(r.x + i, r.y - 1));
    if (side === 2) for (let i = 0; i < r.w; i++) out.push(code(r.x + i, r.y + r.h));
    if (side === 1) for (let i = 0; i < r.h; i++) out.push(code(r.x + r.w, r.y + i));
    if (side === 3) for (let i = 0; i < r.h; i++) out.push(code(r.x - 1, r.y + i));
    return out;
  };
  const addLot = (r: CellRect, o?: LotOverride) => {
    for (let y = r.y; y < r.y + r.h; y++) for (let x = r.x; x < r.x + r.w; x++) taken[y * W + x] = 1;
    // One RNG per lot: editing a corner of the city must not reshuffle the rest of it.
    const seed = (file.seed ^ Math.imul(r.x + 1, 73856093) ^ Math.imul(r.y + 1, 19349663)) >>> 0;
    const rnd = mulberry32(seed);
    const style = districtAt(r.x, r.y);
    const pal = PALETTE[style];
    const street = [0, 1, 2, 3].map((s) => rowIsRoad(r, s as 0).some((c) => c !== 'B')) as Building['street'];
    const inset = (s: number) => {
      const near = rowIsRoad(r, s as 0);
      if (near.every((c) => c === 'B')) return style === 'ville' ? 1.6 : 0.2;
      return style === 'ville' ? 2.6 : 2.2;
    };
    const [lo, hi] = HEIGHT[style];
    const small = r.w * r.h <= 4;
    const roll = rnd();
    const roof = o?.roof ?? (style === 'cimitero' ? 'piano' : style === 'depositi' ? (roll < 0.65 ? 'capannone' : 'piano') : small && roll < 0.8 ? 'tetto' : roll < 0.45 ? 'tetto' : 'piano');
    const pick = (a: string[]) => a[Math.floor(rnd() * a.length)];
    buildings.push({
      lot: { x: r.x, y: r.y, w: r.w, h: r.h }, id: o?.id,
      x0: r.x * cell + inset(3), z0: r.y * cell + inset(0),
      x1: (r.x + r.w) * cell - inset(1), z1: (r.y + r.h) * cell - inset(2),
      height: o?.height ?? Math.round((lo + rnd() * (hi - lo)) * 2) / 2,
      wall: o?.wall ?? pick(pal.walls),
      roofColor: o?.roofColor ?? pick(roof === 'piano' ? pal.flat : pal.roofs),
      roof, style, street, seed, ...(o?.sign && roof === 'piano' ? { sign: o.sign } : {}),
    });
    const door = o?.use === 'carrozzeria' && r.w > 1 && r.h > 1 ? doorSide(file, o) : null;
    if (door) {
      const b = buildings[buildings.length - 1], { side } = door, x = side % 2 === 0, m = BAY.halfW + 1;
      Object.assign(b, { roof: 'piano', height: o?.height ?? 5, wall: o?.wall ?? '#f3e2bd', roofColor: o?.roofColor ?? '#d8cbb4', garage: garages.length });
      const c = x ? Math.max(b.x0 + m, Math.min(b.x1 - m, (r.x + door.along) * cell)) : Math.max(b.z0 + m, Math.min(b.z1 - m, (r.y + door.along) * cell));
      const w = BAY.halfW, d = BAY.depth, t = 0.35;
      const face = [b.z0, b.x1, b.z1, b.x0][side], into = side === 0 || side === 3 ? 1 : -1;
      const band = (from: number, to: number): Box => { const p = face + into * from, q = face + into * to, lo = Math.min(p, q), hi = Math.max(p, q); return x ? { x0: c - w, x1: c + w, z0: lo, z1: hi } : { x0: lo, x1: hi, z0: c - w, z1: c + w }; };
      const mid = face + into * (d / 2 + 0.2), out = face - into * 1.6;
      garages.push({
        id: o!.id, side, h: [0, -Math.PI / 2, Math.PI, Math.PI / 2][side], area: band(0, d), shutter: Object.assign(band(0, t), { height: BAY.height }),
        ...(x ? { x: c, z: mid } : { x: mid, z: c }), front: x ? { x: c, z: out } : { x: out, z: c },
      });
    }
  };
  for (const l of file.lots) {
    let fits = true;
    for (let y = l.y; y < l.y + l.h; y++) for (let x = l.x; x < l.x + l.w; x++) if (!free(x, y)) fits = false;
    if (fits) addLot(l, l); // a broken lot in a draft is simply not built; the validator does the complaining
  }
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    if (!free(x, y)) continue;
    const rnd = mulberry32((file.seed ^ Math.imul(x + 7, 83492791) ^ Math.imul(y + 3, 29349667)) >>> 0);
    const max = districtAt(x, y) === 'depositi' ? 4 : districtAt(x, y) === 'ville' ? 2 : 3;
    const tw = 1 + Math.floor(rnd() * max), th = 1 + Math.floor(rnd() * max);
    let w = 1;
    while (w < tw && free(x + w, y)) w++;
    let h = 1;
    grow: while (h < th) {
      for (let i = 0; i < w; i++) if (!free(x + i, y + h)) break grow;
      h++;
    }
    addLot({ x, y, w, h });
  }

  // ------------------------------------------------------------ trees and street furniture
  const trees: Tree[] = [];
  const props: PropSpawn[] = [];
  const keepClear = [...file.places.map((p) => ({ x: p.x * cell, z: p.y * cell, r: 4 })), ...garages.map((g) => ({ ...g.front, r: 5 }))];
  const clear = (x: number, z: number) => keepClear.every((k) => Math.hypot(k.x - x, k.z - z) > k.r);
  const { bays, sides: parked } = findBays({ file, code }, clear);
  for (let cy = 0; cy < H; cy++) for (let cx = 0; cx < W; cx++) {
    const c = code(cx, cy);
    const ox = cx * cell, oz = cy * cell;
    // Per-cell RNG, same reason as the lots: painting here must not replant the park over there.
    const rnd = mulberry32((file.seed ^ 0x5eed ^ Math.imul(cx + 1, 40503107) ^ Math.imul(cy + 1, 91138233)) >>> 0);
    if (c === 'f') {
      for (const [ax, az] of [[2.2, 2.4], [6, 3.4], [3.6, 6.4]]) {
        trees.push({ kind: rnd() < 0.7 ? 'abete' : 'albero', x: ox + ax + rnd() - 0.5, z: oz + az + rnd() - 0.5, r: 0.4, size: 0.9 + rnd() * 0.5, solid: false });
      }
    } else if (c === 'p' && districtAt(cx, cy) === 'cimitero') {
      // neat rows, facing the lake: the only people in town who respect a queue
      if (rnd() < 0.2) { if (clear(ox + 4, oz + 4)) trees.push({ kind: 'cipresso', x: ox + 4, z: oz + 4, r: 0.4, size: 1 + rnd() * 0.4, solid: true }); }
      else if (rnd() < 0.6) for (const ax of [1.4, 4, 6.6]) if (clear(ox + ax, oz + 4)) props.push({ kind: 'lapide', x: ox + ax, z: oz + 4, h: (rnd() - 0.5) * 0.2 });
    } else if (c === 'p') {
      if (rnd() < 0.42) {
        const x = ox + 2.4 + rnd() * 3.2, z = oz + 2.4 + rnd() * 3.2;
        if (clear(x, z)) trees.push({ kind: rnd() < 0.25 ? 'cipresso' : 'albero', x, z, r: 0.4, size: 0.8 + rnd() * 0.45, solid: true });
      } else if (rnd() < 0.12) props.push({ kind: 'panchina', x: ox + 4, z: oz + 4, h: rnd() < 0.5 ? 0 : Math.PI / 2 });
    } else if (c === '=') {
      const byRoad = code(cx, cy - 1) === '#';
      if (byRoad && cx % 3 === 0) trees.push({ kind: 'palma', x: ox + 4, z: oz + 2, r: 0.35, size: 1 + rnd() * 0.25, solid: true });
      if (code(cx, cy + 1) === '~' && cx % 4 === 1) props.push({ kind: 'panchina', x: ox + 4, z: oz + 6, h: 0 });
      if (cx % 6 === 2) props.push({ kind: 'cestino', x: ox + 1.2, z: oz + 4, h: 0 });
    } else if (c === 'a') {
      if (rnd() < 0.05) props.push({ kind: rnd() < 0.5 ? 'cassa' : 'cono', x: ox + 1 + rnd() * 6, z: oz + 1 + rnd() * 6, h: rnd() * 6 });
    }
    // Furniture lives on the pavement, i.e. on the first metre of a cell next to a street.
    if (c !== '#' && c !== '~' && c !== 'f' && c !== 'x' && c !== 'a') {
      const sides: [number, number, number, number][] = [[0, -1, 4, 0.7], [0, 1, 4, 7.3], [-1, 0, 0.7, 4], [1, 0, 7.3, 4]];
      for (const [dx, dy, px, pz] of sides) {
        if (code(cx + dx, cy + dy) !== '#') continue;
        const along = dx === 0 ? cx : cy;
        const x = ox + px, z = oz + pz;
        if (!clear(x, z)) continue;
        if (along % 3 === 1) props.push({ kind: 'lampione', x, z, h: Math.atan2(dx, dy) });
        else if (rnd() < 0.12) { const kind = rnd() < 0.3 ? 'idrante' : 'cestino'; if (!parked.has(`${cx},${cy},${dy < 0 ? 0 : dx > 0 ? 1 : dy > 0 ? 2 : 3}`)) props.push({ kind, x, z, h: 0 }); }
      }
    }
  }

  // Call a place `telefono_something` and there is a phone box on it.
  for (const p of file.places) if (p.id.startsWith('telefono')) props.push({ kind: 'telefono', x: p.x * cell, z: p.y * cell, h: ((p.heading ?? 0) * Math.PI) / 180 });

  const { blob, lit: withLights, poles } = findSignals({ file, code });
  const signals: Signal[] = poles.filter((q) => clear(q.x, q.z)).map((q) => ({ junction: q.junction, dir: q.dir, prop: props.push({ kind: 'semaforo', x: q.x, z: q.z, h: q.h }) - 1 }));

  // ------------------------------------------------------------ solids
  const barriers: Box[] = [];
  for (let cy = 0; cy < H; cy++) for (let cx = 0; cx < W; cx++) {
    const ox = cx * cell, oz = cy * cell;
    const c = code(cx, cy);
    if (c === '#') {
      const t = 0.35;
      if (code(cx, cy - 1) === '~') barriers.push({ x0: ox, x1: ox + cell, z0: oz, z1: oz + t });
      if (code(cx, cy + 1) === '~') barriers.push({ x0: ox, x1: ox + cell, z0: oz + cell - t, z1: oz + cell });
      if (code(cx - 1, cy) === '~') barriers.push({ x0: ox, x1: ox + t, z0: oz, z1: oz + cell });
      if (code(cx + 1, cy) === '~') barriers.push({ x0: ox + cell - t, x1: ox + cell, z0: oz, z1: oz + cell });
    }
  }
  const boxGrid: Box[][] = Array.from({ length: W * H }, () => []);
  const treeGrid: Tree[][] = Array.from({ length: W * H }, () => []);
  const addBox = (b: Box) => {
    const e = 1e-6;
    for (let y = Math.max(0, Math.floor(b.z0 / cell)); y <= Math.min(H - 1, Math.floor((b.z1 - e) / cell)); y++)
      for (let x = Math.max(0, Math.floor(b.x0 / cell)); x <= Math.min(W - 1, Math.floor((b.x1 - e) / cell)); x++) boxGrid[y * W + x].push(b);
  };
  for (const b of buildings) {
    if (b.garage === undefined) { addBox(b); continue; }
    // a U: two wings and a back wall
    const { area: a, side } = garages[b.garage], h = { height: b.height };
    if (side % 2 === 0) {
      addBox({ x0: b.x0, x1: a.x0, z0: b.z0, z1: b.z1, ...h } as Box); addBox({ x0: a.x1, x1: b.x1, z0: b.z0, z1: b.z1, ...h } as Box);
      addBox({ x0: a.x0, x1: a.x1, z0: side === 0 ? a.z1 : b.z0, z1: side === 0 ? b.z1 : a.z0, ...h } as Box);
    } else {
      addBox({ x0: b.x0, x1: b.x1, z0: b.z0, z1: a.z0, ...h } as Box); addBox({ x0: b.x0, x1: b.x1, z0: a.z1, z1: b.z1, ...h } as Box);
      addBox({ x0: side === 3 ? a.x1 : b.x0, x1: side === 3 ? b.x1 : a.x0, z0: a.z0, z1: a.z1, ...h } as Box);
    }
  }
  barriers.forEach(addBox);
  for (let cy = 0; cy < H; cy++) for (let cx = 0; cx < W; cx++) {
    const c = code(cx, cy);
    if (c === 'f' || c === 'x') addBox({ x0: cx * cell, z0: cy * cell, x1: (cx + 1) * cell, z1: (cy + 1) * cell });
  }
  for (const t of trees) if (t.solid) treeGrid[Math.floor(t.z / cell) * W + Math.floor(t.x / cell)].push(t);

  const placeMap = new Map(file.places.map((p) => [p.id, p]));
  return {
    file, size: { x: W * cell, z: H * cell }, buildings, garages, bays, signals, lit: blob.map((b) => (withLights.has(b) ? b : -1)), trees, props, barriers, boxGrid, treeGrid, code, codeAt, zoneAt,
    place(id) {
      const p = placeMap.get(id);
      if (!p) throw new Error(`luogo "${id}" inesistente`);
      return { x: p.x * cell, z: p.y * cell, h: ((p.heading ?? 0) * Math.PI) / 180, radius: p.radius ?? 3 };
    },
  };
}
