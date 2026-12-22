import * as THREE from 'three';
import { BAY_IN, BAY_LENGTH, BAY_OUT, type Bay } from '../../shared/bays';
import { BAY, type Building, type City, type Garage, type GroundCode, type PropKind, type Tree, type TreeKind } from '../../shared/citymap';
import { lampAt } from '../../shared/lights';
import { mulberry32 } from '../../shared/rng';
import { classifyRoads, type Roads } from '../../shared/roads';
import type { Prop } from '../../shared/world';
import { at, ink, paint, Sculptor, shade } from './toon';

const ROAD = '#55525f', BAY_ROAD = '#625f6b', LINE = '#f4ead2', PAVE = '#dccbaa', PAVE_IND = '#b9b5a8', KERB = '#f3e8cf', INKED = '#2a2530';
const GRASS = '#94c25c', WOODS = '#4f8a4b', LOT = '#66636e', QUAY = '#e9cb98', PLANK = '#b98352', STONE = '#a89a86';
const CHUNK = 16;
const RING = 9; // cells of scenery beyond the edge, so the world doesn't end in a void

const foamMaterial = new THREE.MeshBasicMaterial({ vertexColors: true });
/** Street markings look this many cells away (see classifyRoads), so a chunk depends on its surroundings too. */
const REACH = 10;

/**
 * The city as 16x16-cell chunks. `update` compares each chunk's ingredients with what's on screen and rebuilds
 * only the ones that changed: the editor calls it after every stroke, the game exactly once.
 */
export class CityMeshes {
  readonly group = new THREE.Group();
  private built = new Map<string, { sig: string; group: THREE.Group }>();

  update(city: City): number {
    const { width: W, height: H, cell: C } = city.file;
    const roads = classifyRoads(city);
    const trees = allTrees(city);
    const keyOf = (x: number, z: number) => `${Math.floor(x / C / CHUNK)},${Math.floor(z / C / CHUNK)}`;
    const by = <T>(list: T[], key: (t: T) => string) => {
      const m = new Map<string, T[]>();
      for (const t of list) { const k = key(t); (m.get(k) ?? m.set(k, []).get(k)!).push(t); }
      return m;
    };
    const buildings = by(city.buildings, (b) => keyOf(b.x0, b.z0)), barriers = by(city.barriers, (b) => keyOf(b.x0, b.z0)), green = by(trees, (t) => keyOf(t.x, t.z)), bays = by(city.bays, (b) => keyOf(b.x, b.z));
    const alive = new Set<string>();
    let rebuilt = 0;
    for (let ky = Math.floor(-RING / CHUNK); ky * CHUNK < H + RING; ky++) for (let kx = Math.floor(-RING / CHUNK); kx * CHUNK < W + RING; kx++) {
      const k = `${kx},${ky}`;
      alive.add(k);
      let cells = `${W}x${H};`;
      for (let y = ky * CHUNK - REACH; y < (ky + 1) * CHUNK + REACH; y++) {
        const row = city.file.ground[Math.max(0, Math.min(H - 1, y))];
        for (let x = kx * CHUNK - REACH; x < (kx + 1) * CHUNK + REACH; x++) cells += row[Math.max(0, Math.min(W - 1, x))];
      }
      const bs = buildings.get(k) ?? [], rs = barriers.get(k) ?? [], ts = green.get(k) ?? [], ps = bays.get(k) ?? [];
      const sig = cells + JSON.stringify([bs, rs, ts, ps, city.file.districts.filter((d) => d.style === 'depositi' || d.style === 'dogana').map((d) => [d.x, d.y, d.w, d.h])]);
      const old = this.built.get(k);
      if (old?.sig === sig) continue;
      if (old) this.drop(old.group);
      const group = buildChunk(city, roads, kx, ky, bs, rs, ts, ps);
      this.group.add(group);
      this.built.set(k, { sig, group });
      rebuilt++;
    }
    for (const [k, c] of this.built) if (!alive.has(k)) { this.drop(c.group); this.built.delete(k); }
    return rebuilt;
  }
  private drop(g: THREE.Group) {
    this.group.remove(g);
    // tree geometry is shared between chunks; everything else belongs to this one
    g.traverse((o) => { if (o instanceof THREE.InstancedMesh) o.dispose(); else if (o instanceof THREE.Mesh) o.geometry.dispose(); });
  }
}

function buildChunk(city: City, roads: Roads, kx: number, ky: number, buildings: Building[], barriers: City['barriers'], trees: Tree[], bays: Bay[]): THREE.Group {
  const root = new THREE.Group();
  const { width: W, height: H, cell: C } = city.file;
  const ground = new Sculptor(), solid = new Sculptor();
  const clampCode = (x: number, y: number): GroundCode => city.code(Math.max(0, Math.min(W - 1, x)), Math.max(0, Math.min(H - 1, y)));
  const industrial = (cx: number, cy: number) => city.file.districts.some((d) => (d.style === 'depositi' || d.style === 'dogana') && cx >= d.x && cy >= d.y && cx < d.x + d.w && cy < d.y + d.h);
  const water: number[] = [];
  const foam = new Sculptor();

  for (let cy = Math.max(-RING, ky * CHUNK); cy < Math.min(H + RING, (ky + 1) * CHUNK); cy++) for (let cx = Math.max(-RING, kx * CHUNK); cx < Math.min(W + RING, (kx + 1) * CHUNK); cx++) {
    const c = clampCode(cx, cy);
    const g = ground;
    const x = cx * C, z = cy * C;
    const rnd = mulberry32((cx + 99) * 7919 + (cy + 99) * 104729);
    const inMap = cx >= 0 && cy >= 0 && cx < W && cy < H;
    if (c === '~') {
      water.push(x, -1, z + C, x + C, -1, z + C, x + C, -1, z, x, -1, z + C, x + C, -1, z, x, -1, z);
      if (inMap) for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
        const n = clampCode(cx + dx, cy + dy);
        if (n === '~') continue;
        const wall = n === 'w' ? shade(PLANK, 0.6) : STONE;
        const a = foam;
        if (dy === -1) { g.quad([x, -1, z], [x + C, -1, z], [x + C, 0, z], [x, 0, z], wall); a.flat(x, z, x + C, z + 0.5, -0.97, '#e9fbff'); }
        if (dy === 1) { g.quad([x + C, -1, z + C], [x, -1, z + C], [x, 0, z + C], [x + C, 0, z + C], wall); a.flat(x, z + C - 0.4, x + C, z + C, -0.97, '#e9fbff'); }
        if (dx === -1) { g.quad([x, -1, z + C], [x, -1, z], [x, 0, z], [x, 0, z + C], wall); a.flat(x, z, x + 0.45, z + C, -0.97, '#e9fbff'); }
        if (dx === 1) { g.quad([x + C, -1, z], [x + C, -1, z + C], [x + C, 0, z + C], [x + C, 0, z], wall); a.flat(x + C - 0.45, z, x + C, z + C, -0.97, '#e9fbff'); }
      }
      continue;
    }
    const tint = 0.97 + rnd() * 0.06;
    if (c === '#') {
      g.flat(x, z, x + C, z + C, 0, ROAD);
      if (rnd() < 0.12) { const px = x + 1 + rnd() * 5, pz = z + 1 + rnd() * 5; g.flat(px, pz, px + 1 + rnd() * 1.6, pz + 0.8 + rnd() * 1.4, 0.006, '#4b4855'); }
      if (rnd() < 0.05) g.add(new THREE.CircleGeometry(0.42, 10).rotateX(-Math.PI / 2), '#3b3843', at(x + 2 + rnd() * 4, 0.01, z + 2 + rnd() * 4));
      if (inMap) markings(g, city, roads, cx, cy, C);
    } else if (c === 'p') {
      g.flat(x, z, x + C, z + C, 0, shade(GRASS, tint));
      for (let i = 0; i < 3; i++) { const px = x + 1 + rnd() * 6, pz = z + 1 + rnd() * 6; g.flat(px, pz, px + 0.7, pz + 0.18, 0.012, shade(GRASS, 0.78)); }
    } else if (c === 'f') g.flat(x, z, x + C, z + C, 0, shade(WOODS, tint));
    else if (c === 'o') {
      for (let i = 0; i < 4; i++) for (let k = 0; k < 4; k++) g.flat(x + i * 2, z + k * 2, x + i * 2 + 2, z + k * 2 + 2, 0, (i + k) % 2 ? '#ecd9b4' : '#d79b74');
    } else if (c === 'a') {
      g.flat(x, z, x + C, z + C, 0, LOT);
      if (cy % 4 === 1) for (let i = 0; i < 3; i++) g.flat(x + i * 2.7, z + 0.5, x + i * 2.7 + 0.14, z + 5.2, 0.01, '#e8c84a');
    } else if (c === '=') {
      g.flat(x, z, x + C, z + C, 0, QUAY);
      for (let i = 0; i < 4; i++) g.flat(x + i * 2 + 0.8, z, x + i * 2 + 1.0, z + C, 0.008, shade(QUAY, 0.85));
      if (clampCode(cx, cy + 1) === '~') g.flat(x, z + C - 0.7, x + C, z + C, 0.02, '#fff6e0');
    } else if (c === 'w') {
      for (let i = 0; i < 8; i++) g.flat(x, z + i, x + C, z + i + 0.9, 0, shade(PLANK, i % 2 ? 1 : 0.9));
      g.flat(x, z, x + C, z + C, -0.02, shade(PLANK, 0.5));
    } else if (c === 'x') {
      g.flat(x, z, x + C, z + C, 0, ROAD);
      if (inMap && city.code(cx - 1, cy) === '#') for (let i = 0; i < 8; i++) solid.box(x + 0.1, 0, z + i, x + 0.8, 1, z + i + 1, i % 2 ? '#e4483a' : '#fff3dc', 0.08);
    } else g.flat(x, z, x + C, z + C, 0, shade(industrial(cx, cy) ? PAVE_IND : PAVE, tint));

    if (inMap && c !== '#' && c !== 'a' && c !== 'x') kerbs(g, city, cx, cy, C, c);
  }

  for (const b of bays) {
    // a bite out of the pavement, and a dashed promise on the road side
    const along = b.ox === 0, half = BAY_LENGTH / 2;
    const patch = (a0: number, a1: number, o0: number, o1: number, y: number, col: string) => {
      const p = [o0, o1].map((o) => (along ? b.z + b.oz * o : b.x + b.ox * o)).sort((m, n) => m - n);
      if (along) ground.flat(b.x + a0, p[0], b.x + a1, p[1], y, col); else ground.flat(p[0], b.z + a0, p[1], b.z + a1, y, col);
    };
    patch(-half, half, -0.13, BAY_IN, 0.026, BAY_ROAD);
    patch(-half, half, BAY_IN, BAY_IN + 0.16, 0.028, KERB);
    for (const a of [-half, half - 0.12]) patch(a, a + 0.12, -BAY_OUT, BAY_IN, 0.032, LINE);
    for (let a = -half + 0.5; a < half - 0.5; a += 1.2) patch(a, a + 0.6, -BAY_OUT - 0.06, -BAY_OUT + 0.06, 0.032, LINE);
  }
  for (const b of barriers) solid.box(b.x0, 0, b.z0, b.x1, 0.85, b.z1, '#efe2c4', 0.07);
  for (const b of buildings) if (b.garage === undefined) sculptBuilding(solid, b); else sculptGarage(solid, b, city.garages[b.garage]);

  if (!ground.empty) {
    const gm = new THREE.Mesh(ground.bake().body, paint);
    gm.receiveShadow = true;
    root.add(gm);
  }
  if (!solid.empty) root.add(solid.mesh());
  if (water.length) {
    const wg = new THREE.BufferGeometry();
    wg.setAttribute('position', new THREE.Float32BufferAttribute(water, 3));
    root.add(new THREE.Mesh(wg, waterMaterial));
  }
  if (!foam.empty) root.add(new THREE.Mesh(foam.bake().body, foamMaterial));
  plantTrees(root, trees);
  return root;
}

export const waterMaterial = new THREE.ShaderMaterial({
  uniforms: { t: { value: 0 } },
  vertexShader: 'varying vec2 w; void main(){ vec4 p = modelMatrix * vec4(position,1.); w = p.xz; gl_Position = projectionMatrix * viewMatrix * p; }',
  fragmentShader: `uniform float t; varying vec2 w;
    void main(){
      vec2 q = w*.16; q += .55*vec2(sin(q.y*1.7+t*.35), cos(q.x*1.4-t*.28));
      float v = sin(q.x*2.1+t*.25)+sin(q.y*2.6-t*.2)+sin((q.x+q.y)*1.6);
      vec3 c = mix(vec3(.045,.27,.42), vec3(.06,.35,.50), step(.1,v));
      c = mix(c, vec3(.32,.70,.78), step(1.55,v)*step(v,1.85));
      gl_FragColor = vec4(c,1.);
      #include <colorspace_fragment>
    }`,
});

// ---------------------------------------------------------------- roads
function markings(g: Sculptor, city: City, r: Roads, cx: number, cy: number, C: number) {
  const W = city.file.width;
  const k = r.kind[cy * W + cx];
  if (k !== 'h' && k !== 'v') return;
  const x = cx * C, z = cy * C, y = 0.015;
  const road = (dx: number, dy: number) => city.code(cx + dx, cy + dy) === '#';
  const jn = (dx: number, dy: number) => r.junction[(cy + dy) * W + cx + dx] ?? false;
  // along = coordinate in the direction of travel, across = the other one
  const rect = (a0: number, a1: number, c0: number, c1: number, col = LINE) =>
    k === 'h' ? g.flat(x + a0, z + c0, x + a1, z + c1, y, col) : g.flat(x + c0, z + a0, x + c1, z + a1, y, col);
  const wide = k === 'h' ? road(0, 1) || road(0, -1) : road(1, 0) || road(-1, 0);
  const crossStart = k === 'h' ? jn(-1, 0) : jn(0, -1), crossEnd = k === 'h' ? jn(1, 0) : jn(0, 1);
  const from = crossStart ? 4 : 0, to = crossEnd ? C - 4 : C;
  if (wide) {
    const first = k === 'h' ? road(0, 1) : road(1, 0);
    // solid pair in the middle of the avenue, dashes between the two lanes of each side
    rect(from, to, first ? C - 0.35 : 0.2, first ? C - 0.2 : 0.35);
    for (let a = from + 0.6; a + 1.6 <= to; a += 3.4) rect(a, a + 1.6, C / 2 - 0.08, C / 2 + 0.08);
  } else for (let a = from + 0.6; a + 1.6 <= to; a += 3.4) rect(a, a + 1.6, C / 2 - 0.09, C / 2 + 0.09);
  if (crossStart) for (let i = 0; i < 7; i++) rect(0.7, 3.2, 0.5 + i * 1.05, 1.05 + i * 1.05);
  if (crossEnd) for (let i = 0; i < 7; i++) rect(C - 3.2, C - 0.7, 0.5 + i * 1.05, 1.05 + i * 1.05);
}

function kerbs(g: Sculptor, city: City, cx: number, cy: number, C: number, c: GroundCode) {
  const x = cx * C, z = cy * C;
  const walk = c === 'p' ? 1.7 : 0;
  const strip = (x0: number, z0: number, x1: number, z1: number, y: number, col: string) => g.flat(x0, z0, x1, z1, y, col);
  const road = (dx: number, dy: number) => city.code(cx + dx, cy + dy) === '#';
  if (road(0, -1)) { if (walk) strip(x, z, x + C, z + walk, 0.014, PAVE); strip(x, z, x + C, z + 0.32, 0.02, KERB); strip(x, z - 0.12, x + C, z, 0.02, INKED); }
  if (road(0, 1)) { if (walk) strip(x, z + C - walk, x + C, z + C, 0.014, PAVE); strip(x, z + C - 0.32, x + C, z + C, 0.02, KERB); strip(x, z + C, x + C, z + C + 0.12, 0.02, INKED); }
  if (road(-1, 0)) { if (walk) strip(x, z, x + walk, z + C, 0.014, PAVE); strip(x, z, x + 0.32, z + C, 0.02, KERB); strip(x - 0.12, z, x, z + C, 0.02, INKED); }
  if (road(1, 0)) { if (walk) strip(x + C - walk, z, x + C, z + C, 0.014, PAVE); strip(x + C - 0.32, z, x + C, z + C, 0.02, KERB); strip(x + C, z, x + C + 0.12, z + C, 0.02, INKED); }
}

// ---------------------------------------------------------------- buildings
const SHOPS = new Set<Building['style']>(['centro', 'lungolago']);
const AWNINGS = ['#d7443a', '#2f7f79', '#e59c2f', '#3f6fb0', '#9c4f7c'];

function sculptBuilding(s: Sculptor, b: Building) {
  const rnd = mulberry32(b.seed ^ 0xabcdef);
  const { x0, z0, x1, z1, height: h } = b;
  const w = x1 - x0, d = z1 - z0;
  const T = 0.13;
  s.box(x0, 0, z0, x1, h, z1, b.wall, T, b.roofColor);
  facades(s, b, rnd);

  if (b.roof === 'tetto') {
    const o = 0.55, rise = Math.min(w, d) * 0.3;
    hipRoof(s, x0 - o, z0 - o, x1 + o, z1 + o, h, rise, b.roofColor, true);
    const shell = new Sculptor();
    hipRoof(shell, x0 - o - T, z0 - o - T, x1 + o + T, z1 + o + T, h - 0.12, rise + T * 1.6, 0, false);
    s.shellFrom(shell);
    if (rnd() < 0.8) {
      const cx = x0 + w * (0.25 + rnd() * 0.5), cz = z0 + d * (0.25 + rnd() * 0.5);
      s.box(cx - 0.45, h, cz - 0.45, cx + 0.45, h + rise + 0.7, cz + 0.45, '#e6cfae', 0.09, '#4b3a3c');
    }
  } else if (b.roof === 'capannone') {
    const n = Math.max(1, Math.round(d / 6)), step = d / n;
    for (let i = 0; i < n; i++) {
      const a = z0 + i * step, m = a + step * 0.72, e = a + step, y = h + 1.5;
      const c = i % 2 ? b.roofColor : shade(b.roofColor, 0.93);
      const saw = (k: Sculptor, t: number, slope: string | number, glass: string | number, side: string | number) => {
        k.quad([x0 - t, y + t, m], [x1 + t, y + t, m], [x1 + t, h, a - t], [x0 - t, h, a - t], slope);
        k.quad([x0 - t, h, e + t], [x1 + t, h, e + t], [x1 + t, y + t, m], [x0 - t, y + t, m], glass);
        k.tri([x0 - t, h, a - t], [x0 - t, h, e + t], [x0 - t, y + t, m], side);
        k.tri([x1 + t, h, e + t], [x1 + t, h, a - t], [x1 + t, y + t, m], side);
      };
      saw(s, 0, c, '#9fd3da', b.wall);
      const shell = new Sculptor(); saw(shell, T, 0, 0, 0); s.shellFrom(shell);
      for (let x = x0 + 1.5; x < x1 - 0.5; x += 3) s.quad([x, y + 0.03, m], [x + 0.15, y + 0.03, m], [x + 0.15, h + 0.03, a], [x, h + 0.03, a], shade(b.roofColor, 0.75));
    }
  } else {
    const p = 0.35, up = 0.55, c = shade(b.wall, 0.92);
    s.box(x0, h, z0, x1, h + up, z0 + p, c, 0, KERB); s.box(x0, h, z1 - p, x1, h + up, z1, c, 0, KERB);
    s.box(x0, h, z0, x0 + p, h + up, z1, c, 0, KERB); s.box(x1 - p, h, z0, x1, h + up, z1, c, 0, KERB);
    s.shellBox(x0, h, z0, x1, h + up, z0 + p, T); s.shellBox(x0, h, z1 - p, x1, h + up, z1, T);
    s.shellBox(x0, h, z0, x0 + p, h + up, z1, T); s.shellBox(x1 - p, h, z0, x1, h + up, z1, T);
    if (b.sign) { roofSign(s, b, b.sign); return; }
    if (b.style === 'cimitero') return;
    const spot = () => [x0 + 1.8 + rnd() * Math.max(0, w - 3.6), z0 + 1.8 + rnd() * Math.max(0, d - 3.6)];
    const units = 1 + Math.floor((w * d) / 110);
    for (let i = 0; i < units; i++) {
      const [ux, uz] = spot();
      s.box(ux - 0.8, h, uz - 0.6, ux + 0.8, h + 0.95, uz + 0.6, '#c9cfcc', 0.09, '#dfe4df');
      s.add(new THREE.CircleGeometry(0.42, 10).rotateX(-Math.PI / 2), '#565b66', at(ux, h + 0.97, uz));
    }
    if (b.style !== 'depositi' && rnd() < 0.6) {
      const [ux, uz] = spot();
      s.add(new THREE.ConeGeometry(1.5, 0.6, 8), AWNINGS[Math.floor(rnd() * 5)], at(ux, h + 2.2, uz), 0.09);
      s.box(ux - 0.05, h, uz - 0.05, ux + 0.05, h + 2, uz + 0.05, '#5a4a48');
    }
    if (rnd() < 0.5) { const [ux, uz] = spot(); s.box(ux - 0.9, h, uz - 0.9, ux + 0.9, h + 0.25, uz + 0.9, '#f3efe2', 0.07, '#8fd0dc'); }
  }
}

/** Three by five dots: enough for any name, provided nobody needs lower case. */
const DOTS: Record<string, string> = {
  A: '010101111101101', B: '110101110101110', C: '011100100100011', D: '110101101101110', E: '111100110100111', F: '111100110100100', G: '011100101101011', H: '101101111101101', I: '111010010010111',
  J: '001001001101010', K: '101101110101101', L: '100100100100111', M: '101111111101101', N: '110101101101101', O: '010101101101010', P: '110101110100100', Q: '010101101110011', R: '110101110101101',
  S: '011100010001110', T: '111010010010010', U: '101101101101111', V: '101101101101010', W: '101101111111101', X: '101101010101101', Y: '101101010010010', Z: '111001010100111',
  0: '010101101101010', 1: '010110010010111', 2: '110001010100111', 3: '110001010001110', 4: '101101111001001', 5: '111100110001110', 6: '011100110101010', 7: '111001010010010', 8: '010101010101010', 9: '010101011001110',
  '&': '010101010101011', "'": '010010000000000', ' ': '000000000000000',
};
/** The name of the place, laid flat on its roof on a dark board. Two lines if it has two words and that reads bigger. */
function roofSign(s: Sculptor, b: Building, text: string) {
  const { x0, z0, x1, z1, height: h } = b, w = x1 - x0 - 1.6, d = z1 - z0 - 1.6;
  const fit = (lines: string[]) => { const cols = Math.max(...lines.map((l) => l.length)) * 4 - 1; return { lines, dot: Math.min(w / (cols + 2), d / (lines.length * 6 + 1)) }; };
  const one = fit([text]), two = text.includes(' ') ? fit(text.split(' ')) : one, { lines, dot } = two.dot > one.dot ? two : one;
  const mx = (x0 + x1) / 2, mz = (z0 + z1) / 2, cols = Math.max(...lines.map((l) => l.length)) * 4 - 1, rows = lines.length * 6 - 1;
  s.box(mx - (cols / 2 + 1) * dot, h, mz - (rows / 2 + 1) * dot, mx + (cols / 2 + 1) * dot, h + 0.25, mz + (rows / 2 + 1) * dot, '#2f2636', 0.1);
  lines.forEach((l, j) => [...l].forEach((ch, i) => {
    const px = mx + (i * 4 - (l.length * 4 - 1) / 2) * dot, pz = mz + (j * 6 - rows / 2) * dot, bits = DOTS[ch] ?? DOTS[' '];
    for (let r = 0; r < 5; r++) for (let c = 0; c < 3; c++) {
      if (bits[r * 3 + c] !== '1' || (c && bits[r * 3 + c - 1] === '1')) continue; // runs of dots become one bar
      let e = c + 1;
      while (e < 3 && bits[r * 3 + e] === '1') e++;
      s.box(px + c * dot, h + 0.25, pz + r * dot, px + e * dot, h + 0.55, pz + (r + 1.02) * dot, '#ffe9a3');
    }
  }));
}

function hipRoof(s: Sculptor, x0: number, z0: number, x1: number, z1: number, y: number, rise: number, color: string | number, tiles: boolean) {
  const w = x1 - x0, d = z1 - z0, half = Math.min(w, d) / 2;
  const alongX = w >= d;
  const r0: [number, number, number] = alongX ? [x0 + half, y + rise, (z0 + z1) / 2] : [(x0 + x1) / 2, y + rise, z0 + half];
  const r1: [number, number, number] = alongX ? [x1 - half, y + rise, (z0 + z1) / 2] : [(x0 + x1) / 2, y + rise, z1 - half];
  const nw: [number, number, number] = [x0, y, z0], ne: [number, number, number] = [x1, y, z0], se: [number, number, number] = [x1, y, z1], sw: [number, number, number] = [x0, y, z1];
  // courses of tiles: each slope is cut into bands of alternating shade
  const slope = (a: typeof nw, b: typeof nw, c: typeof nw, e: typeof nw) => {
    const n = tiles ? Math.max(3, Math.round(half / 0.75)) : 1;
    const mix = (p: typeof nw, q: typeof nw, t: number): typeof nw => [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t, p[2] + (q[2] - p[2]) * t];
    for (let i = 0; i < n; i++) {
      const c1 = tiles && i % 2 ? shade(color, 0.86) : color;
      s.quad(mix(a, e, i / n), mix(b, c, i / n), mix(b, c, (i + 1) / n), mix(a, e, (i + 1) / n), c1);
    }
  };
  if (alongX) { slope(sw, se, r1, r0); slope(ne, nw, r0, r1); slope(se, ne, r1, r1); slope(nw, sw, r0, r0); }
  else { slope(se, ne, r0, r1); slope(nw, sw, r1, r0); slope(sw, se, r1, r1); slope(ne, nw, r0, r0); }
}

/** Walls of loculi: marble doors, a flower here, a red lamp there, and the odd one still to let. */
function niches(s: Sculptor, b: Building, rnd: () => number) {
  const { x0, z0, x1, z1, height: h } = b, rows = Math.max(1, Math.floor((h - 0.4) / 1.05)), alongX = x1 - x0 > z1 - z0;
  const len = alongX ? x1 - x0 : z1 - z0, n = Math.max(1, Math.floor(len / 1.3)), step = len / n;
  for (const face of [0, 1]) {
    const P = (a: number, y: number, o: number): [number, number, number] => alongX ? (face ? [x0 + a, y, z1 + o] : [x1 - a, y, z0 - o]) : face ? [x1 + o, y, z1 - a] : [x0 - o, y, z0 + a];
    const panel = (a0: number, a1: number, y0: number, y1: number, o: number, c: string) => s.quad(P(a0, y0, o), P(a1, y0, o), P(a1, y1, o), P(a0, y1, o), c);
    for (let r = 0; r < rows; r++) for (let k = 0; k < n; k++) {
      const a = k * step, y = 0.3 + r * 1.05, u = rnd();
      panel(a + 0.09, a + step - 0.09, y, y + 0.92, 0.03, '#8d8478');
      if (u < 0.07) { panel(a + 0.16, a + step - 0.16, y + 0.07, y + 0.85, 0.05, '#2b2430'); continue; }
      panel(a + 0.16, a + step - 0.16, y + 0.07, y + 0.85, 0.05, u < 0.4 ? '#fffaf0' : u < 0.7 ? '#e9dcd6' : '#d9e2e0');
      panel(a + step * 0.3, a + step * 0.7, y + 0.52, y + 0.6, 0.07, '#a08a4a');
      if (rnd() < 0.5) panel(a + step * 0.2, a + step * 0.36, y + 0.14, y + 0.34, 0.08, '#d7332b');
      if (rnd() < 0.45) panel(a + step * 0.6, a + step * 0.84, y + 0.12, y + 0.4, 0.08, AWNINGS[Math.floor(rnd() * AWNINGS.length)]);
    }
  }
}
function facades(s: Sculptor, b: Building, rnd: () => number) {
  const { x0, z0, x1, z1, height: h } = b;
  if (b.style === 'cimitero' && b.roof === 'piano') { niches(s, b, rnd); return; }
  const floors = Math.max(1, Math.floor((h - 0.6) / 3.1));
  const glass = '#3f5570', frame = shade(b.wall, 0.8);
  const awn = AWNINGS[Math.floor(rnd() * AWNINGS.length)];
  // [side, length, point(along, out, y)]
  const sides: [number, number, (a: number, o: number, y: number) => [number, number, number]][] = [
    [0, x1 - x0, (a, o, y) => [x1 - a, y, z0 - o]],
    [1, z1 - z0, (a, o, y) => [x1 + o, y, z1 - a]],
    [2, x1 - x0, (a, o, y) => [x0 + a, y, z1 + o]],
    [3, z1 - z0, (a, o, y) => [x0 - o, y, z0 + a]],
  ];
  for (const [i, len, P] of sides) {
    if (!b.street[i]) continue;
    const panel = (a0: number, a1: number, y0: number, y1: number, o: number, c: string) => s.quad(P(a0, o, y0), P(a1, o, y0), P(a1, o, y1), P(a0, o, y1), c);
    if (b.sign) {
      // the same name over the door, for people who don't fly
      const cols = b.sign.length * 4 - 1, dot = Math.min(0.42, (len - 1) / (cols + 2)), top = Math.min(h - 0.25, 8.6), from = (len - cols * dot) / 2;
      panel(from - dot, from + (cols + 1) * dot, top - dot * 7, top, 0.09, '#2f2636');
      [...b.sign].forEach((ch, i) => { for (let r = 0; r < 5; r++) for (let c = 0; c < 3; c++) if ((DOTS[ch] ?? DOTS[' '])[r * 3 + c] === '1') { const a = from + (i * 4 + c) * dot, y = top - (r + 2) * dot; panel(a, a + dot * 1.02, y, y + dot * 1.02, 0.12, '#ffe9a3'); } });
    }
    const n = Math.max(1, Math.floor((len - 1) / 2.6)), step = len / n;
    for (let f = 0; f < floors; f++) for (let k = 0; k < n; k++) {
      const c = step * (k + 0.5), y = f * 3.1 + 0.9;
      if (f === 0 && SHOPS.has(b.style)) { panel(c - 0.95, c + 0.95, 0.1, 2.3, 0.03, k % 3 === 1 ? '#6b4637' : glass); continue; }
      if (b.style === 'depositi') { if (f === 0 && k % 3 === 0) panel(c - 1.1, c + 1.1, 0, 2.7, 0.03, '#5d666b'); else panel(c - 0.9, c + 0.9, y + 0.8, y + 1.5, 0.03, glass); continue; }
      panel(c - 0.68, c + 0.68, y - 0.1, y + 1.6, 0.03, frame);
      panel(c - 0.5, c + 0.5, y, y + 1.45, 0.05, glass);
    }
    if (SHOPS.has(b.style) && len > 5 && rnd() < 0.75) {
      const a0 = 0.7, a1 = Math.min(len - 0.7, a0 + 3 + rnd() * 5), bands = Math.round((a1 - a0) / 0.6);
      for (let k = 0; k < bands; k++) {
        const u = a0 + ((a1 - a0) * k) / bands, v = a0 + ((a1 - a0) * (k + 1)) / bands;
        s.quad(P(u, 1.5, 2.3), P(v, 1.5, 2.3), P(v, 0, 2.95), P(u, 0, 2.95), k % 2 ? '#fff4dc' : awn);
        s.quad(P(u, 1.52, 2.05), P(v, 1.52, 2.05), P(v, 1.52, 2.3), P(u, 1.52, 2.3), k % 2 ? '#e8dcc2' : shade(awn, 0.8));
      }
    }
  }
}

// ---------------------------------------------------------------- vegetation
function treeSculpt(kind: TreeKind): Sculptor {
  const s = new Sculptor();
  const trunk = (h: number, r: number, c = '#7a5238') => s.add(new THREE.CylinderGeometry(r * 0.8, r, h, 6), c, at(0, h / 2, 0), 0.06);
  if (kind === 'albero') {
    trunk(2.2, 0.25);
    s.add(new THREE.IcosahedronGeometry(1.75, 1), '#5fa04e', at(0, 3.4, 0), 0.12);
    s.add(new THREE.IcosahedronGeometry(1.15, 1), '#74b85a', at(-0.5, 4.5, -0.4), 0.1);
  } else if (kind === 'cipresso') {
    trunk(0.8, 0.2);
    s.add(new THREE.ConeGeometry(0.95, 6.5, 8), '#3f7a4d', at(0, 3.9, 0), 0.1);
  } else if (kind === 'abete') {
    trunk(1.2, 0.25);
    s.add(new THREE.ConeGeometry(2.1, 2.8, 8), '#3b7446', at(0, 2.4, 0), 0.12);
    s.add(new THREE.ConeGeometry(1.5, 2.4, 8), '#468351', at(0, 4.0, 0), 0.1);
    s.add(new THREE.ConeGeometry(0.9, 2.0, 8), '#54955b', at(0, 5.4, 0), 0.08);
  } else {
    trunk(5, 0.2, '#a87c50');
    // folded fronds, painted on both sides; the outline is a slightly larger dark frond just underneath
    const frond = (k: number, dy: number, col: string, a: number) => {
      const c = Math.cos(a), n = Math.sin(a);
      const P = (x: number, y: number, z: number): [number, number, number] => [x * c + z * n, 5 + y + dy, -x * n + z * c];
      const root = P(0, 0, 0), l = P(-0.42 * k, 0.12, 1.2), r = P(0.42 * k, 0.12, 1.2), mid = P(0, 0.4, 1.2), tip = P(0, -0.7, 2.5 + (k - 1) * 0.5);
      for (const [p, q, t] of [[root, r, mid], [root, mid, l], [r, tip, mid], [mid, tip, l]] as const) { s.tri(p, t, q, col); s.tri(p, q, t, col); }
    };
    for (let i = 0; i < 9; i++) {
      const a = (i / 9) * Math.PI * 2;
      frond(1.35, -0.09, '#1b1722', a);
      frond(1, 0, i % 2 ? '#4f9a55' : '#6cb35c', a);
    }
    s.add(new THREE.IcosahedronGeometry(0.32, 0), '#c98a3c', at(0, 4.9, 0), 0.05);
  }
  return s;
}

/** The map's own trees plus the woods that continue past its edge. */
function allTrees(city: City): Tree[] {
  const { width: W, height: H, cell: C } = city.file;
  const all: Tree[] = [...city.trees];
  for (let y = -RING; y < H + RING; y++) for (let x = -RING; x < W + RING; x++) {
    if (x >= 0 && y >= 0 && x < W && y < H) continue;
    if (city.code(Math.max(0, Math.min(W - 1, x)), Math.max(0, Math.min(H - 1, y))) !== 'f') continue;
    const rnd = mulberry32((city.file.seed ^ 77 ^ Math.imul(x + 99, 7919) ^ Math.imul(y + 99, 104729)) >>> 0);
    for (let i = 0; i < 2; i++) all.push({ kind: rnd() < 0.7 ? 'abete' : 'albero', x: (x + rnd()) * C, z: (y + rnd()) * C, r: 0, size: 0.9 + rnd() * 0.6, solid: false });
  }
  return all;
}

const bakedTrees = new Map<TreeKind, ReturnType<Sculptor['bake']>>();
function plantTrees(g: THREE.Group, trees: Tree[]) {
  const groups = new Map<TreeKind, Tree[]>();
  for (const t of trees) (groups.get(t.kind) ?? groups.set(t.kind, []).get(t.kind)!).push(t);
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), tint = new THREE.Color();
  for (const [kind, list] of groups) {
    const geo = bakedTrees.get(kind) ?? bakedTrees.set(kind, treeSculpt(kind).bake()).get(kind)!;
    const body = new THREE.InstancedMesh(geo.body, paint, list.length), shell = new THREE.InstancedMesh(geo.shell!, ink, list.length);
    body.castShadow = true; body.receiveShadow = true;
    list.forEach((t, i) => {
      m.compose(new THREE.Vector3(t.x, 0, t.z), q.setFromAxisAngle(up, (t.x * 13.7 + t.z * 7.3) % 6.28), new THREE.Vector3(t.size, t.size, t.size));
      body.setMatrixAt(i, m); shell.setMatrixAt(i, m);
      body.setColorAt(i, tint.setScalar(0.88 + ((t.x * 31 + t.z * 17) % 10) / 50));
    });
    body.computeBoundingSphere(); shell.computeBoundingSphere();
    g.add(body, shell);
  }
}

// ---------------------------------------------------------------- street furniture
function propSculpt(kind: PropKind): Sculptor {
  const s = new Sculptor();
  if (kind === 'lampione') {
    s.box(-0.09, 0, -0.09, 0.09, 5, 0.09, '#3e4a52', 0.06);
    s.box(-0.07, 4.85, 0, 0.07, 5, 1.7, '#3e4a52', 0.05);
    s.box(-0.24, 4.7, 1.3, 0.24, 4.95, 2.1, '#ffe9a3', 0.07);
  } else if (kind === 'panchina') {
    s.box(-0.95, 0.35, -0.3, 0.95, 0.5, 0.3, '#c0743d', 0.05); s.box(-0.95, 0.5, -0.38, 0.95, 1, -0.25, '#a9612f', 0.05);
    s.box(-0.8, 0, -0.25, -0.65, 0.35, 0.25, '#3e4a52'); s.box(0.65, 0, -0.25, 0.8, 0.35, 0.25, '#3e4a52');
  } else if (kind === 'cestino') s.add(new THREE.CylinderGeometry(0.36, 0.3, 0.95, 8), '#3f8f7a', at(0, 0.48, 0), 0.06).add(new THREE.CircleGeometry(0.24, 8).rotateX(-Math.PI / 2), '#23302f', at(0, 0.97, 0));
  else if (kind === 'cono') s.add(new THREE.ConeGeometry(0.24, 0.8, 8), '#f0702c', at(0, 0.42, 0), 0.05).add(new THREE.CylinderGeometry(0.14, 0.19, 0.16, 8), '#fff4dc', at(0, 0.42, 0)).add(new THREE.BoxGeometry(0.55, 0.06, 0.55), '#d95f22', at(0, 0.03, 0), 0.04);
  else if (kind === 'lapide') {
    s.box(-0.55, 0, -0.2, 0.55, 0.16, 1.15, '#cfc8bb', 0.05, '#7fa36a'); s.box(-0.42, 0.16, -0.16, 0.42, 1.15, 0.06, '#e9e3d6', 0.06); s.box(-0.22, 0.75, 0.06, 0.22, 0.83, 0.09, '#8d8478'); s.box(0.12, 0.16, 0.5, 0.36, 0.42, 0.74, '#e0563f', 0.03);
  } else if (kind === 'semaforo') {
    s.box(-0.1, 0, -0.1, 0.1, 4.3, 0.1, '#2f5d62', 0.06);
    s.box(-0.07, 4.2, 0, 0.07, 4.35, 2.2, '#2f5d62', 0.05);
    s.box(-0.32, 4.15, 1.9, 0.32, 4.6, 4.1, '#f0c23c', 0.07, '#2a2530');
  } else if (kind === 'telefono') {
    // glass box, thick frame, and a handset on the roof: from up here the roof is the sign
    s.box(-0.62, 0, -0.62, 0.62, 0.7, 0.62, '#1f7f78', 0.08);
    for (const x of [-0.55, 0.55]) for (const z of [-0.55, 0.55]) s.box(x - 0.09, 0.7, z - 0.09, x + 0.09, 2.5, z + 0.09, '#1f7f78', 0.05);
    s.box(-0.42, 0.7, -0.42, 0.42, 2.5, 0.42, '#cfeae6');
    s.box(-0.85, 2.5, -0.85, 0.85, 2.85, 0.85, '#f0b429', 0.09);
    s.box(-0.55, 2.85, -0.12, 0.55, 3, 0.14, '#1b1722'); s.box(-0.62, 2.85, -0.12, -0.26, 3.02, 0.42, '#1b1722'); s.box(0.26, 2.85, -0.12, 0.62, 3.02, 0.42, '#1b1722');
  } else if (kind === 'cassa') { s.box(-0.5, 0, -0.5, 0.5, 1, 0.5, '#c99255', 0.07, '#dba968'); s.flat(-0.5, -0.08, 0.5, 0.08, 1.01, '#9c6a38'); s.flat(-0.08, -0.5, 0.08, 0.5, 1.01, '#9c6a38'); }
  else s.add(new THREE.CylinderGeometry(0.2, 0.24, 0.75, 8), '#d7443a', at(0, 0.38, 0), 0.06).add(new THREE.SphereGeometry(0.2, 8, 5), '#f0c23c', at(0, 0.78, 0), 0.05);
  return s;
}

export class PropMeshes {
  readonly group = new THREE.Group();
  private slots: { body: THREE.InstancedMesh; shell: THREE.InstancedMesh; index: number }[] = [];
  private m = new THREE.Matrix4();
  private e = new THREE.Euler();
  constructor(props: Prop[]) {
    const kinds = new Map<PropKind, number[]>();
    props.forEach((p, i) => (kinds.get(p.kind) ?? kinds.set(p.kind, []).get(p.kind)!).push(i));
    for (const [kind, list] of kinds) {
      const { body: b, shell: o } = propSculpt(kind).bake();
      const body = new THREE.InstancedMesh(b, paint, list.length), shell = new THREE.InstancedMesh(o!, ink, list.length);
      body.castShadow = true; body.receiveShadow = true;
      body.frustumCulled = shell.frustumCulled = false; // they move; the bounding sphere wouldn't
      list.forEach((i, index) => { this.slots[i] = { body, shell, index }; });
      this.group.add(body, shell);
    }
    props.forEach((p, i) => this.place(p, i));
  }
  private place(p: Prop, i: number) {
    const s = this.slots[i];
    this.e.set(p.tilt * 1.5, p.h, 0, 'YXZ');
    this.m.makeRotationFromEuler(this.e).setPosition(p.x, p.y + p.tilt * 0.25, p.z);
    s.body.setMatrixAt(s.index, this.m); s.shell.setMatrixAt(s.index, this.m);
    s.body.instanceMatrix.needsUpdate = true; s.shell.instanceMatrix.needsUpdate = true;
  }
  update(props: Prop[]) {
    for (let i = 0; i < props.length; i++) if (!props[i].resting) this.place(props[i], i);
  }
}

// ---------------------------------------------------------------- traffic lights
const LAMPS = [['rosso', '#ff3b2f', '#5a2320'], ['giallo', '#ffc21f', '#5c4a1c'], ['verde', '#3fe07a', '#1d4a30']] as const;

/** Three glass balls on top of each box: they have to be read from above, not from behind a windscreen. */
export class SignalMeshes {
  readonly group = new THREE.Group();
  private balls: THREE.InstancedMesh;
  private lines: THREE.InstancedMesh;
  private m = new THREE.Matrix4();
  private r = new THREE.Matrix4();
  private e = new THREE.Euler();
  private c = new THREE.Color();
  constructor(private city: City) {
    const n = Math.max(1, city.signals.length);
    this.balls = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(0.36, 1), new THREE.MeshBasicMaterial(), n * 3);
    // the stop line answers to the same lamp: a red line on the ground is hard to call an opinion
    this.lines = new THREE.InstancedMesh(new THREE.PlaneGeometry(0.42, 7.2).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ polygonOffset: true, polygonOffsetFactor: -2 }), n);
    this.balls.frustumCulled = this.lines.frustumCulled = false;
    this.balls.count = city.signals.length * 3; this.lines.count = city.signals.length;
    this.group.add(this.balls, this.lines);
  }
  update(props: Prop[], tick: number) {
    this.city.signals.forEach((s, i) => {
      const p = props[s.prop], home = this.city.props[s.prop], state = p.loose ? null : lampAt(s.junction, s.dir, tick);
      this.r.makeRotationFromEuler(this.e.set(p.tilt * 1.5, p.h, 0, 'YXZ')).setPosition(p.x, p.y + p.tilt * 0.25, p.z);
      LAMPS.forEach(([name, on, off], k) => {
        const lit = state === name, size = lit ? 1.25 : 0.85;
        this.balls.setMatrixAt(i * 3 + k, this.m.makeScale(size, size, size).setPosition(0, 4.68, 2.25 + k * 0.75).premultiply(this.r));
        this.balls.setColorAt(i * 3 + k, this.c.set(lit ? on : off));
      });
      const fx = Math.sin(home.h), fz = Math.cos(home.h), back = 2.6 + 0.4; // short of the zebra
      const tx = [0, 1, 0, -1][s.dir], tz = [-1, 0, 1, 0][s.dir];
      this.lines.setMatrixAt(i, this.m.makeRotationY(home.h).setPosition(home.x + fx * 4.75 - tx * back, 0.024, home.z + fz * 4.75 - tz * back));
      this.lines.setColorAt(i, this.c.set(state === 'rosso' ? '#ff5a48' : state === 'giallo' ? '#ffd04a' : LINE));
    });
    for (const m of [this.balls, this.lines]) { m.instanceMatrix.needsUpdate = true; if (m.instanceColor) m.instanceColor.needsUpdate = true; }
  }
}

// ---------------------------------------------------------------- Carrozzeria Lete
const TINS = ['#d7443a', '#f0b429', '#4caf8f', '#3f88c5', '#e0709a'];
const LETTERS: Record<string, [number, number, number, number][]> = {
  L: [[0, 0, 0.22, 1], [0, 0.8, 0.7, 1]],
  E: [[0, 0, 0.22, 1], [0, 0, 0.7, 0.2], [0, 0.4, 0.6, 0.6], [0, 0.8, 0.7, 1]],
  T: [[0, 0, 0.8, 0.2], [0.29, 0, 0.51, 1]],
};

/** A U of building round an open bay, with the name on the roof for passing pigeons and fugitives. */
function sculptGarage(s: Sculptor, b: Building, g: Garage) {
  const { x0, z0, x1, z1, height: h } = b, a = g.area, T = 0.13, up = 0.4;
  const wall = (x: number, z: number, X: number, Z: number) => { if (X - x > 0.05 && Z - z > 0.05) s.box(x, 0, z, X, h, Z, b.wall, T, b.roofColor); };
  const across = g.side % 2 === 0; // the bay opens north or south
  const back = across ? { x0, x1, z0: g.side === 0 ? a.z1 : z0, z1: g.side === 0 ? z1 : a.z0 } : { x0: g.side === 3 ? a.x1 : x0, x1: g.side === 3 ? x1 : a.x0, z0, z1 };
  const wings = across
    ? [{ x0, x1: a.x0, z0: a.z0, z1: a.z1 }, { x0: a.x1, x1, z0: a.z0, z1: a.z1 }]
    : [{ x0: a.x0, x1: a.x1, z0, z1: a.z0 }, { x0: a.x0, x1: a.x1, z0: a.z1, z1 }];
  for (const r of [back, ...wings]) wall(r.x0, r.z0, r.x1, r.z1);
  // swatches brushed across the wings, like somebody testing colours and never deciding
  wings.forEach((r, k) => {
    const w = r.x1 - r.x0, d = r.z1 - r.z0;
    if (w < 0.6 || d < 0.6) return;
    TINS.forEach((c, i) => {
      const u = (i + 0.12) / 5, v = (i + 0.88) / 5, m = 0.3, cut = ((i * 3 + k * 2) % 4) * 0.12;
      if (across) s.flat(r.x0 + m, r.z0 + d * u, r.x1 - m - cut * w * 0.5, r.z0 + d * v, h + 0.03, c); else s.flat(r.x0 + w * u, r.z0 + m, r.x0 + w * v, r.z1 - m - cut * d * 0.5, h + 0.03, c);
    });
  });
  // name on the back roof, as big as it goes
  const bw = back.x1 - back.x0, bd = back.z1 - back.z0, turned = bd > bw, long = Math.max(bw, bd) - 1, tall = Math.min(bw, bd) - 1;
  const size = Math.min(tall, long / 3.5), total = 3.3 * size;
  const mx = (back.x0 + back.x1) / 2, mz = (back.z0 + back.z1) / 2;
  s.box(mx - (turned ? size / 2 + 0.3 : total / 2 + 0.3), h, mz - (turned ? total / 2 + 0.3 : size / 2 + 0.3), mx + (turned ? size / 2 + 0.3 : total / 2 + 0.3), h + 0.12, mz + (turned ? total / 2 + 0.3 : size / 2 + 0.3), '#1f5f66', 0.05);
  [...'LETE'].forEach((ch, i) => {
    for (const [u0, v0, u1, v1] of LETTERS[ch]) {
      const p0 = (i * 0.87 + u0) * size - total / 2, p1 = (i * 0.87 + u1) * size - total / 2, q0 = (v0 - 0.5) * size, q1 = (v1 - 0.5) * size;
      if (turned) s.box(mx + q0, h + 0.12, mz - p1, mx + q1, h + up, mz - p0, '#fff4dc', 0.04); else s.box(mx + p0, h + 0.12, mz + q0, mx + p1, h + up, mz + q1, '#fff4dc', 0.04);
    }
  });
  // the bay: concrete, turntable, puddles of previous lives
  s.flat(a.x0, a.z0, a.x1, a.z1, 0.03, '#8b8792');
  s.add(new THREE.CircleGeometry(2.95, 28).rotateX(-Math.PI / 2), '#5f5b69', at(g.x, 0.045, g.z));
  s.add(new THREE.RingGeometry(2.55, 2.75, 28).rotateX(-Math.PI / 2), '#f0b429', at(g.x, 0.055, g.z));
  TINS.forEach((c, i) => s.add(new THREE.CircleGeometry(0.22 + (i % 3) * 0.12, 9).rotateX(-Math.PI / 2), c, at(g.x + Math.sin(i * 2.4) * 2, 0.065, g.z + Math.cos(i * 2.4) * 1.9)));
  // lintel over the entrance, striped, and a drive-over strip in front so it can be found from the street
  const q = g.shutter, n = 8;
  for (let i = 0; i < n; i++) {
    const u = i / n, v = (i + 1) / n, c = i % 2 ? '#fff4dc' : TINS[(i / 2) % TINS.length];
    if (across) s.box(q.x0 + (q.x1 - q.x0) * u, BAY.height, q.z0 - 0.1, q.x0 + (q.x1 - q.x0) * v, h, q.z1 + 0.15, c, 0.05); else s.box(q.x0 - 0.1, BAY.height, q.z0 + (q.z1 - q.z0) * u, q.x1 + 0.15, h, q.z0 + (q.z1 - q.z0) * v, c, 0.05);
    const ox = Math.sign(g.front.x - g.x) * (across ? 0 : 1), oz = Math.sign(g.front.z - g.z) * (across ? 1 : 0);
    if (across) s.flat(q.x0 + (q.x1 - q.x0) * u, (oz > 0 ? q.z1 : q.z0 - 1.9), q.x0 + (q.x1 - q.x0) * v, (oz > 0 ? q.z1 + 1.9 : q.z0), 0.03, c); else s.flat((ox > 0 ? q.x1 : q.x0 - 1.9), q.z0 + (q.z1 - q.z0) * u, (ox > 0 ? q.x1 + 1.9 : q.x0), q.z0 + (q.z1 - q.z0) * v, 0.03, c);
  }
}

/** The moving part of each bodyshop. */
export class ShutterMeshes {
  readonly group = new THREE.Group();
  private list: { o: THREE.Object3D; down: boolean; k: number }[];
  constructor(garages: Garage[]) {
    this.list = garages.map((g) => {
      const s = new Sculptor(), w = BAY.halfW * 2, n = 10;
      for (let i = 0; i < n; i++) s.box(-w / 2, (BAY.height * i) / n, -0.1, w / 2, (BAY.height * (i + 1)) / n, 0.1, i % 2 ? '#7fb7be' : '#5f979f');
      s.shellBox(-w / 2, 0, -0.1, w / 2, BAY.height, 0.1, 0.06);
      const o = s.mesh();
      o.position.set((g.shutter.x0 + g.shutter.x1) / 2, 0, (g.shutter.z0 + g.shutter.z1) / 2);
      o.rotation.y = g.h;
      o.visible = false;
      this.group.add(o);
      return { o, down: false, k: 0 };
    });
  }
  move(i: number, down: boolean) { this.list[i].down = down; }
  update(dt: number) {
    for (const s of this.list) {
      s.k = Math.max(0, Math.min(1, s.k + (s.down ? 3.6 : -2) * dt));
      s.o.visible = s.k > 0.01;
      s.o.scale.y = Math.max(0.01, s.k);
      s.o.position.y = BAY.height * (1 - s.k);
    }
  }
}
