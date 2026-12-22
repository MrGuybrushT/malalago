import { GROUND, type CityMapFile, type DistrictStyle, type LotOverride } from './citymap';
import { MAP_FORMAT } from './constants';

export const MAP_ID = /^[a-z0-9][a-z0-9-]{0,39}$/;
export const ENTITY_ID = /^[a-z0-9_]{1,40}$/;
export const SIZE = { min: 24, max: 192 };
const COLOR = /^#[0-9a-f]{6}$/i;
const STYLES: DistrictStyle[] = ['centro', 'ville', 'depositi', 'lungolago', 'dogana', 'cimitero'];
export const SIGN = /^[A-Z0-9&' ]{1,16}$/;
const ROOFS = ['tetto', 'piano', 'capannone'];

/**
 * Turns untrusted JSON into a map with exactly the fields we know, or throws saying what's wrong.
 * Shape only: whether the city makes sense is inspectMap's job.
 */
export function parseMap(raw: unknown): CityMapFile {
  const fail = (what: string): never => { throw new Error(`mappa malformata: ${what}`); };
  const obj = (v: unknown, w: string) => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : fail(`${w} non è un oggetto`));
  const arr = (v: unknown, w: string, max = 2000) => (Array.isArray(v) && v.length <= max ? (v as unknown[]) : fail(`${w} non è una lista valida`));
  const num = (v: unknown, w: string, lo: number, hi: number) => (typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi ? v : fail(`${w} fuori intervallo`));
  const int = (v: unknown, w: string, lo: number, hi: number) => (Number.isInteger(v) ? num(v, w, lo, hi) : fail(`${w} non è un intero`));
  const str = (v: unknown, w: string, re?: RegExp) => (typeof v === 'string' && v.length <= 80 && (!re || re.test(v)) ? v : fail(`${w} non valido`));
  const m = obj(raw, 'il file');
  if (m.format !== MAP_FORMAT) fail(`formato ${String(m.format)}, atteso ${MAP_FORMAT}`);
  const width = int(m.width, 'larghezza', SIZE.min, SIZE.max), height = int(m.height, 'altezza', SIZE.min, SIZE.max);
  const ground = arr(m.ground, 'ground', SIZE.max).map((r, i) => {
    if (typeof r !== 'string' || r.length !== width) return fail(`riga ${i} del terreno`);
    for (const c of r) if (!Object.hasOwn(GROUND, c)) fail(`codice "${c}" nella riga ${i}`);
    return r;
  });
  if (ground.length !== height) fail('numero di righe del terreno');
  const rect = (o: Record<string, unknown>, w: string) => ({ x: int(o.x, `${w}.x`, 0, SIZE.max), y: int(o.y, `${w}.y`, 0, SIZE.max), w: int(o.w, `${w}.w`, 1, SIZE.max), h: int(o.h, `${w}.h`, 1, SIZE.max) });
  return {
    format: MAP_FORMAT, id: str(m.id, 'id', MAP_ID), name: str(m.name, 'nome'), cell: num(m.cell, 'cella', 8, 8), width, height,
    seed: int(m.seed, 'seed', 0, 0xffffffff), level: int(m.level ?? 0, 'level', 0, 0), ...(m.missions === undefined ? {} : { missions: arr(m.missions, 'missioni', 20).map((v) => str(v, 'mappa delle missioni', MAP_ID)) }), ground,
    districts: arr(m.districts, 'quartieri').map((v) => {
      const o = obj(v, 'quartiere'), id = str(o.id, 'id quartiere', ENTITY_ID);
      return { id, name: str(o.name, `nome di ${id}`), style: STYLES.includes(o.style as DistrictStyle) ? (o.style as DistrictStyle) : fail(`stile di ${id}`), ...rect(o, id) };
    }),
    lots: arr(m.lots, 'lotti').map((v) => {
      const o = obj(v, 'lotto'), id = str(o.id, 'id lotto', ENTITY_ID);
      const l: LotOverride = { id, ...rect(o, id) };
      if (o.height !== undefined) l.height = num(o.height, `altezza di ${id}`, 2.5, 40);
      if (o.roof !== undefined) l.roof = ROOFS.includes(o.roof as string) ? (o.roof as LotOverride['roof']) : fail(`tetto di ${id}`);
      if (o.wall !== undefined) l.wall = str(o.wall, `colore muri di ${id}`, COLOR);
      if (o.roofColor !== undefined) l.roofColor = str(o.roofColor, `colore tetto di ${id}`, COLOR);
      if (o.sign !== undefined) l.sign = str(o.sign, `insegna di ${id}`, SIGN);
      if (o.use !== undefined) l.use = o.use === 'carrozzeria' ? o.use : fail(`uso di ${id}`);
      if (o.door !== undefined) l.door = int(o.door, `ingresso di ${id}`, 0, 3) as LotOverride['door'];
      return l;
    }),
    places: arr(m.places, 'luoghi').map((v) => {
      const o = obj(v, 'luogo'), id = str(o.id, 'id luogo', ENTITY_ID);
      return { id, x: num(o.x, `${id}.x`, 0, SIZE.max), y: num(o.y, `${id}.y`, 0, SIZE.max), heading: num(o.heading ?? 0, `${id}.heading`, -360, 360), ...(o.radius === undefined ? {} : { radius: num(o.radius, `${id}.radius`, 0.5, 100) }) };
    }),
    playerStart: str(m.playerStart, 'partenza'),
    vehicles: arr(m.vehicles, 'veicoli', 500).map((v) => {
      const o = obj(v, 'veicolo');
      return { type: str(o.type, 'tipo di veicolo'), place: str(o.place, 'posto del veicolo'), ...(o.color === undefined ? {} : { color: str(o.color, 'colore del veicolo', COLOR) }), ...(o.damage === undefined ? {} : { damage: num(o.damage, 'danni del veicolo', 0, 0.9) }) };
    }),
  };
}

/** One entity per line, one ground row per line: diffs stay readable. */
export function formatMap(m: CityMapFile): string {
  const line = (o: object) => `    { ${Object.entries(o).filter(([, v]) => v !== undefined).map(([k, v]) => `${JSON.stringify(k)}: ${JSON.stringify(v)}`).join(', ')} }`;
  const list = (a: object[]) => (a.length ? `[\n${a.map(line).join(',\n')}\n  ]` : '[]');
  const { ground, districts, lots, places, vehicles, playerStart, ...head } = m;
  return `{\n${Object.entries(head).map(([k, v]) => `  ${JSON.stringify(k)}: ${JSON.stringify(v)},`).join('\n')}
  "ground": [\n${ground.map((r) => `    ${JSON.stringify(r)}`).join(',\n')}\n  ],
  "districts": ${list(districts)},
  "lots": ${list(lots)},
  "places": ${list(places)},
  "playerStart": ${JSON.stringify(playerStart)},
  "vehicles": ${list(vehicles)}\n}\n`;
}

/** A blank canvas that is already playable: woods, one crossroads, one car. */
export function newMap(id: string, name: string, width: number, height: number, seed: number): CityMapFile {
  const g: string[][] = Array.from({ length: height }, (_, y) => Array.from({ length: width }, (_, x) => (x < 2 || y < 2 || x >= width - 2 || y >= height - 2 ? 'f' : 'p')));
  const cx = Math.floor(width / 2) - 1, cy = Math.floor(height / 2) - 1;
  for (let y = 2; y < height - 2; y++) g[y][cx] = g[y][cx + 1] = '#';
  for (let x = 2; x < width - 2; x++) g[cy][x] = g[cy + 1][x] = '#';
  return {
    format: MAP_FORMAT, id, name, cell: 8, width, height, seed, level: 0, ground: g.map((r) => r.join('')),
    districts: [{ id: 'quartiere_1', name: 'Quartiere 1', style: 'centro', x: 0, y: 0, w: width, h: height }],
    lots: [], places: [{ id: 'partenza', x: cx + 1, y: cy + 4, heading: 180 }, { id: 'posto_1', x: cx + 1.65, y: cy + 3, heading: 180 }],
    playerStart: 'partenza', vehicles: [{ type: 'utilitaria', place: 'posto_1', color: '#f0b429' }],
  };
}
