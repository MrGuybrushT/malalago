import * as THREE from 'three';
import type { VehicleSpec } from '../../shared/vehicles';
import type { Player, Vehicle } from '../../shared/world';
import { WEAPON_IDS, type WeaponId } from '../../shared/weapons';
import { weaponMesh } from './arms';
import { at, ink, paint, Sculptor, shade } from './toon';

/** Drawn before its owner and after the city: shows only where a building hides the player. */
const ghost = new THREE.MeshBasicMaterial({ color: 0xffd23f, depthFunc: THREE.GreaterDepth, depthWrite: false });

function withGhost(g: THREE.Object3D) {
  const meshes: THREE.Mesh[] = [];
  g.traverse((o) => { if (o instanceof THREE.Mesh && o.material === paint) meshes.push(o); });
  const ghosts = meshes.map((m) => {
    const c = new THREE.Mesh(m.geometry, ghost);
    c.renderOrder = 1; c.visible = false;
    m.add(c);
    return c;
  });
  g.traverse((o) => { if (o instanceof THREE.Mesh && o.material !== ghost) o.renderOrder = 2; });
  return (on: boolean) => ghosts.forEach((c) => { c.visible = on; });
}

/** Box with a narrower top: cabins, noses. */
function tapered(w: number, h: number, l: number, k: number, back = 0): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(w, h, l);
  const p = g.getAttribute('position');
  for (let i = 0; i < p.count; i++) if (p.getY(i) > 0) { p.setX(i, p.getX(i) * k); p.setZ(i, p.getZ(i) * k + back); }
  return g;
}

function sculptBody(spec: VehicleSpec, color: string): Sculptor {
  const s = new Sculptor(), k = spec.shape;
  const w = spec.halfW * 2, l = spec.halfL * 2, T = 0.075;
  const floor = 0.32, dark = '#34303c', glass = '#2f4258', trim = '#f6ead0';
  const lower = k.hood - floor;
  s.add(new THREE.BoxGeometry(w, lower, l - 0.16, 4, 1, 8), color, at(0, floor + lower / 2, 0), T);
  // what shows once the bonnet has left the conversation
  s.add(new THREE.BoxGeometry(w * 0.74, 0.03, k.hoodLen * 0.72), dark, at(0, k.hood + 0.005, spec.halfL - k.hoodLen / 2 - 0.12));
  s.add(new THREE.BoxGeometry(w * 0.4, 0.05, k.hoodLen * 0.4), '#8d9298', at(0, k.hood + 0.01, spec.halfL - k.hoodLen / 2 - 0.12));

  const cl = k.cabinTo - k.cabinFrom, cz = (k.cabinTo + k.cabinFrom) / 2, ch = k.height - k.hood;
  s.add(tapered(w * 0.92, ch, cl, k.taper, -cl * 0.03), glass, at(0, k.hood + ch / 2, cz), 0.06);
  // roof panel, in the body colour: from above, this IS the car
  s.add(new THREE.BoxGeometry(w * 0.9 * k.taper, 0.07, cl * k.taper * 0.94, 2, 1, 4), color, at(0, k.height + 0.02, cz - cl * 0.03), 0.045);
  // pillars
  for (const sx of [-1, 1]) s.add(new THREE.BoxGeometry(0.07, ch * 1.02, 0.12), color, at(sx * w * 0.43, k.hood + ch / 2, cz, 0, 0, sx * (1 - k.taper) * 0.55));

  if (spec.id === 'sportiva') {
    for (const sx of [-0.2, 0.2]) {
      s.add(new THREE.BoxGeometry(0.2, 0.02, cl * k.taper * 0.9), trim, at(sx, k.height + 0.065, cz - cl * 0.03));
    }
    s.add(new THREE.BoxGeometry(w * 0.96, 0.07, 0.38), shade(color, 0.7), at(0, k.hood + 0.34, -spec.halfL + 0.25), 0.05);
    for (const sx of [-0.6, 0.6]) s.add(new THREE.BoxGeometry(0.07, 0.34, 0.2), dark, at(sx, k.hood + 0.16, -spec.halfL + 0.25));
  }
  if (k.rack) {
    for (const z of [-0.95, -0.35, 0.2]) s.add(new THREE.BoxGeometry(w * 0.62, 0.06, 0.07), dark, at(0, k.height + 0.13, z));
    s.add(new THREE.BoxGeometry(0.62, 0.24, 0.85), '#a9683c', at(0.08, k.height + 0.26, -0.45), 0.045);
  }
  if (spec.id === 'pattuglia') {
    // cream and plum, with a sash across it like a beauty contest
    s.add(new THREE.BoxGeometry(w * 0.72 * k.taper, 0.03, cl * k.taper * 0.7), '#4b2a4f', at(0, k.height + 0.07, cz - cl * 0.03));
    s.add(new THREE.BoxGeometry(w * 0.3, 0.03, k.hoodLen * 0.8), '#4b2a4f', at(0, k.hood + 0.09, spec.halfL - k.hoodLen / 2 - 0.12));
    for (const sx of [-1, 1]) s.add(new THREE.BoxGeometry(0.03, 0.26, l * 0.8), '#4b2a4f', at(sx * (spec.halfW + 0.015), 0.62, 0));
    s.add(new THREE.BoxGeometry(1.02, 0.08, 0.34), dark, at(0, k.height + 0.1, 0.05), 0.03);
  }
  if (spec.id === 'dazieri') {
    s.add(new THREE.BoxGeometry(w, k.height - k.hood, 3.3, 3, 2, 6), color, at(0, k.hood + ch / 2, -0.95), T);
    for (const z of [-2.3, -1.7, -1.1, -0.5]) s.add(new THREE.BoxGeometry(w * 0.9, 0.04, 0.2), '#f4ecd8', at(0, k.height + 0.03, z, 0, 0.5));
    for (const sx of [-1, 1]) s.add(new THREE.BoxGeometry(0.04, 0.3, l * 0.86), '#f4ecd8', at(sx * (spec.halfW + 0.02), 0.95, 0));
    s.add(new THREE.BoxGeometry(w * 1.06, 0.42, 0.18), dark, at(0, 0.6, spec.halfL + 0.06), 0.05);
    s.add(new THREE.BoxGeometry(1.1, 0.08, 0.34), dark, at(0, k.height + 0.1, 0.9), 0.03);
  }
  if (spec.id === 'berlina') {
    // chrome where it matters: to the neighbours
    s.add(new THREE.BoxGeometry(w * 0.52, 0.18, 0.08), '#e6e2d6', at(0, k.hood - 0.18, spec.halfL + 0.01), 0.025);
    s.add(new THREE.BoxGeometry(w * 0.8, 0.05, 0.55), shade(color, 0.82), at(0, k.hood + 0.03, -spec.halfL + 0.42), 0.02);
  }
  if (spec.id === 'carro') {
    // the client rides on the roof, so that everybody can see how much you spent
    const wood = '#9a5a30', y = k.height + 0.08;
    for (const z of [-1.9, 0.1]) s.add(new THREE.BoxGeometry(w * 0.7, 0.07, 0.1), '#c9a24a', at(0, y, z));
    s.add(tapered(0.98, 0.42, 2.5, 0.82), wood, at(0, y + 0.26, -0.9), 0.06);
    s.add(new THREE.BoxGeometry(0.5, 0.05, 1.7), shade(wood, 1.25), at(0, y + 0.49, -0.9), 0.02);
    for (const sx of [-1, 1]) for (const z of [-1.7, -0.9, -0.1]) s.add(new THREE.BoxGeometry(0.06, 0.08, 0.32), '#e8c25a', at(sx * 0.51, y + 0.2, z));
    s.add(new THREE.TorusGeometry(0.36, 0.12, 6, 12).rotateX(-Math.PI / 2), '#3f7a45', at(0, y + 0.58, -1.45), 0.04);
    ['#f3efe2', '#d7443a', '#f3efe2', '#e0709a', '#f3efe2', '#d7443a'].forEach((c, i) => s.add(new THREE.IcosahedronGeometry(0.11, 0), c, at(Math.sin(i * 1.047) * 0.36, y + 0.7, -1.45 + Math.cos(i * 1.047) * 0.36)));
    for (const sx of [-1, 1]) s.add(new THREE.BoxGeometry(0.03, 0.05, l * 0.84), '#c9a24a', at(sx * (spec.halfW + 0.015), 0.74, 0));
  }
  if (spec.id === 'furgone') {
    // box body: windowless behind the seats, ribs on the roof
    s.add(new THREE.BoxGeometry(w, k.height - k.hood, 3.2, 3, 2, 6), color, at(0, k.hood + ch / 2, -0.9), T);
    for (let i = 0; i < 5; i++) s.add(new THREE.BoxGeometry(w * 0.86, 0.05, 0.09), shade(color, 0.78), at(0, k.height + 0.03, -2.2 + i * 0.65));
    s.add(new THREE.BoxGeometry(0.03, 0.4, 2.4), '#e59c2f', at(spec.halfW + 0.02, 1.1, -0.9)).add(new THREE.BoxGeometry(0.03, 0.4, 2.4), '#e59c2f', at(-spec.halfW - 0.02, 1.1, -0.9));
  }
  for (const sx of [-1, 1]) {
    s.add(new THREE.BoxGeometry(0.34, 0.2, 0.12), '#fff3b8', at(sx * (spec.halfW - 0.26), k.hood - 0.16, spec.halfL - 0.03), 0.035);
    s.add(new THREE.BoxGeometry(0.32, 0.16, 0.12), '#e3342b', at(sx * (spec.halfW - 0.24), k.hood - 0.16, -spec.halfL + 0.03), 0.035);
    s.add(new THREE.BoxGeometry(0.2, 0.14, 0.12), color, at(sx * (spec.halfW + 0.12), k.hood + 0.08, k.cabinTo - 0.25), 0.035);
  }
  return s;
}

type PartId = 'cofano' | 'davanti' | 'dietro';
/** Pieces that come off in a crash, in the order people lose them. */
function sculptPart(spec: VehicleSpec, color: string, id: PartId): Sculptor {
  const s = new Sculptor(), k = spec.shape, w = spec.halfW * 2;
  if (id !== 'cofano') return s.add(new THREE.BoxGeometry(w * 0.98, 0.2, 0.24), '#4a4552', at(0, 0, 0), 0.05);
  s.add(new THREE.BoxGeometry(w * 0.86, 0.05, k.hoodLen * 0.86), color, at(0, 0, 0), 0.04);
  if (spec.id === 'sportiva') for (const sx of [-0.2, 0.2]) s.add(new THREE.BoxGeometry(0.2, 0.02, k.hoodLen * 0.86), '#f6ead0', at(sx, 0.035, 0));
  return s;
}
const partHome = (spec: VehicleSpec, id: PartId): [number, number, number] => id === 'cofano'
  ? [0, spec.shape.hood + 0.045, spec.halfL - spec.shape.hoodLen / 2 - 0.12] : [0, 0.44, (id === 'davanti' ? 1 : -1) * (spec.halfL - 0.08)];

const bodyCache = new Map<string, ReturnType<Sculptor['bake']>>();
const wheelCache = new Map<number, ReturnType<Sculptor['bake']>>();

export class VehicleMesh {
  readonly root = new THREE.Group();
  private body = new THREE.Group();
  private wheels: { pivot: THREE.Group; spin: THREE.Group; front: boolean }[] = [];
  private brakeLights: THREE.Mesh[] = [];
  private beacons: THREE.Mesh[] = [];
  private setGhost: (on: boolean) => void;
  private roll = 0;
  private pitch = 0;
  private lastF = 0;
  private skin: { geo: THREE.BufferGeometry; pos: Float32Array; col: Float32Array | null }[] = [];
  private parts = new Map<PartId, THREE.Group>();
  private generation = 0;
  private charred = false;
  private zones = { davanti: 0, dietro: 0 };
  constructor(private spec: VehicleSpec, private color: string) {
    const key = `${spec.id}|${color}`;
    const geo = bodyCache.get(key) ?? bodyCache.set(key, sculptBody(spec, color).bake()).get(key)!;
    // Each car owns its sheet metal: dents are moved vertices.
    const own = geo.body.clone(), shell = geo.shell!.clone();
    const m = new THREE.Mesh(own, paint);
    m.castShadow = m.receiveShadow = true;
    this.body.add(m, new THREE.Mesh(shell, ink));
    this.skin = [
      { geo: own, pos: (own.getAttribute('position').array as Float32Array).slice(), col: (own.getAttribute('color').array as Float32Array).slice() },
      { geo: shell, pos: (shell.getAttribute('position').array as Float32Array).slice(), col: null },
    ];
    for (const id of ['cofano', 'davanti', 'dietro'] as const) {
      const g = sculptPart(spec, color, id).mesh();
      g.position.set(...partHome(spec, id));
      this.parts.set(id, g);
      this.body.add(g);
    }
    const lit = new THREE.MeshBasicMaterial({ color: 0xff5a4a });
    for (const sx of [-1, 1]) {
      const b = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.24, 0.2), lit);
      b.position.set(sx * (spec.halfW - 0.24), spec.shape.hood - 0.14, -spec.halfL + 0.0);
      b.visible = false;
      this.brakeLights.push(b);
      this.body.add(b);
    }
    if (spec.police) for (const sx of [-1, 1]) {
      const b = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.19, 0.2, 8), new THREE.MeshBasicMaterial({ color: 0xffa726 }));
      b.position.set(sx * 0.34, spec.shape.height + 0.23, spec.id === 'dazieri' ? 0.9 : 0.05);
      this.beacons.push(b);
      this.body.add(b);
    }
    this.root.add(this.body);
    const r = spec.shape.wheelR;
    const wg = wheelCache.get(r) ?? wheelCache.set(r, new Sculptor()
      .add(new THREE.CylinderGeometry(r, r, 0.26, 12).rotateZ(Math.PI / 2), '#2b2833', at(0, 0, 0), 0.04)
      .add(new THREE.CylinderGeometry(r * 0.55, r * 0.55, 0.28, 6).rotateZ(Math.PI / 2), '#e8dfc8').bake()).get(r)!;
    for (const front of [true, false]) for (const sx of [-1, 1]) {
      const pivot = new THREE.Group(), spin = new THREE.Group();
      spin.add(new THREE.Mesh(wg.body, paint), new THREE.Mesh(wg.shell!, ink));
      pivot.position.set(sx * (spec.halfW - 0.06), r, (front ? 1 : -1) * spec.halfL * 0.62);
      pivot.add(spin);
      this.root.add(pivot);
      this.wheels.push({ pivot, spin, front });
    }
    this.setGhost = withGhost(this.root);
  }
  /** Crumple the bodywork around a contact point (vehicle axes: right, forward). Returns the parts that let go. */
  dent(r: number, f: number, dr: number, df: number, power: number): THREE.Group[] {
    const R = 0.7 + power * 1.1, deep = 0.12 + power * 0.42, MAX = 0.62;
    // model axes: +x is the car's left, so "right" flips sign
    const cx = -r, cz = f, dx = -dr, dz = df;
    for (const s of this.skin) {
      const a = s.geo.getAttribute('position').array as Float32Array;
      for (let i = 0; i < a.length; i += 3) {
        const d = Math.hypot(s.pos[i] - cx, s.pos[i + 2] - cz);
        if (d > R) continue;
        // jitter from the pristine position, so vertices that share a corner move together and nothing tears
        const n = Math.sin(Math.round(s.pos[i] * 9) * 12.9 + Math.round(s.pos[i + 1] * 9) * 4.1 + Math.round(s.pos[i + 2] * 9) * 78.2);
        const k = (1 - (d / R) ** 2) * deep * (1 + n * 0.35);
        const x = a[i] - s.pos[i] + dx * k, z = a[i + 2] - s.pos[i + 2] + dz * k, len = Math.hypot(x, z) || 1, cap = Math.min(1, MAX / len);
        a[i] = s.pos[i] + x * cap; a[i + 2] = s.pos[i + 2] + z * cap;
        a[i + 1] += n * k * 0.14;
      }
      s.geo.getAttribute('position').needsUpdate = true;
      if (s.col) s.geo.computeVertexNormals();
    }
    const lost: THREE.Group[] = [];
    const drop = (id: PartId) => { const g = this.parts.get(id)!; if (g.visible) { g.visible = false; lost.push(g); } };
    if (Math.abs(f) > this.spec.halfL * 0.45) {
      const end = f > 0 ? 'davanti' : 'dietro';
      this.zones[end] += power;
      if (this.zones[end] > 0.65) drop(end);
      if (this.zones.davanti > 1.35) drop('cofano');
      // until it goes, the bonnet pops up a little more each time
      this.parts.get('cofano')!.rotation.x = -Math.min(0.5, this.zones.davanti * 0.32);
      const push = Math.min(0.3, this.zones[end] * 0.25);
      this.parts.get(end)!.position.z = partHome(this.spec, end)[2] - Math.sign(f) * push;
      this.parts.get(end)!.rotation.z = Math.sign(r || 1) * push * 0.6;
    }
    return lost;
  }
  private char() {
    this.charred = true;
    const c = this.skin[0].geo.getAttribute('color'), a = c.array as Float32Array;
    // soot is grey: keep only a whisper of the original paint
    for (let i = 0; i < a.length; i += 3) { const l = (a[i] + a[i + 1] + a[i + 2]) / 3; for (let k = 0; k < 3; k++) a[i + k] = l * 0.05 + a[i + k] * 0.012 + 0.011; }
    c.needsUpdate = true;
    for (const g of this.parts.values()) g.visible = false;
  }
  /** New colour, same metal: the shapes don't depend on the paint, so only the vertex colours change. */
  private repaint(color: string) {
    this.color = color;
    const key = `${this.spec.id}|${color}`;
    const geo = bodyCache.get(key) ?? bodyCache.set(key, sculptBody(this.spec, color).bake()).get(key)!;
    this.skin[0].col = (geo.body.getAttribute('color').array as Float32Array).slice();
    for (const [id, g] of this.parts) {
      const c = (g.children[0] as THREE.Mesh).geometry.getAttribute('color');
      (c.array as Float32Array).set(sculptPart(this.spec, color, id).bake().body.getAttribute('color').array as Float32Array);
      c.needsUpdate = true;
    }
  }
  private restore() {
    for (const s of this.skin) {
      (s.geo.getAttribute('position').array as Float32Array).set(s.pos);
      s.geo.getAttribute('position').needsUpdate = true;
      if (s.col) { (s.geo.getAttribute('color').array as Float32Array).set(s.col); s.geo.getAttribute('color').needsUpdate = true; s.geo.computeVertexNormals(); }
    }
    for (const [id, g] of this.parts) { g.visible = true; g.position.set(...partHome(this.spec, id)); g.rotation.set(0, 0, 0); }
    this.zones = { davanti: 0, dietro: 0 };
    this.charred = false;
  }
  update(v: Vehicle, x: number, z: number, h: number, dt: number, isPlayer: boolean, siren = 0) {
    this.root.visible = v.active;
    if (!v.active) return;
    this.beacons.forEach((b, i) => {
      const on = siren > 0 && Math.floor(siren * 5) % 2 === i;
      (b.material as THREE.MeshBasicMaterial).color.setHex(on ? 0xfff2a8 : siren > 0 ? 0xe0701a : 0xb5702c);
      b.scale.setScalar(on ? 1.5 : 1);
    });
    if (v.color !== this.color) { this.repaint(v.color); this.generation = -1; }
    if (v.generation !== this.generation) { this.generation = v.generation; this.restore(); }
    if (v.wreck > 0 && !this.charred) this.char();
    this.root.position.set(x, v.sinking > 0 ? -v.sinking * 1.1 : 0, z);
    this.root.rotation.set(v.sinking > 0 ? Math.min(0.5, v.sinking * 0.35) : 0, h, 0, 'YXZ');
    this.root.visible = v.sinking < 2.6;
    const vF = v.vx * Math.sin(v.h) + v.vz * Math.cos(v.h);
    const speed = Math.hypot(v.vx, v.vz);
    const acc = dt > 0 ? (vF - this.lastF) / dt : 0;
    this.lastF = vF;
    const k = Math.min(1, dt * 7);
    this.roll += (Math.max(-0.11, Math.min(0.11, v.yaw * speed * 0.0062)) - this.roll) * k;
    this.pitch += (Math.max(-0.05, Math.min(0.05, -acc * 0.0026)) - this.pitch) * k;
    this.body.rotation.set(this.pitch, 0, this.roll);
    this.body.position.y = v.wreck > 0 ? -0.14 : 0;
    for (const w of this.wheels) {
      if (w.front) w.pivot.rotation.y = -v.steer * 0.5;
      w.spin.rotation.x += vF * dt * 2.6;
    }
    for (const b of this.brakeLights) b.visible = v.braking;
    this.setGhost(isPlayer);
  }
}

/** Our nobody in particular: mustard jacket, teal beanie, questionable life choices. */
export class PersonMesh {
  readonly root = new THREE.Group();
  private limbs: Record<'la' | 'ra' | 'll' | 'rl', THREE.Group>;
  private phase = 0;
  private setGhost: (on: boolean) => void;
  private arms: Record<WeaponId, THREE.Group>;
  constructor() {
    const part = (s: Sculptor, x: number, y: number, z: number) => { const g = s.mesh(); g.position.set(x, y, z); this.root.add(g); return g; };
    const T = 0.04;
    part(new Sculptor().add(tapered(0.62, 0.72, 0.36, 1.08), '#e8a628', at(0, 0, 0), T).add(new THREE.BoxGeometry(0.1, 0.7, 0.04), '#8a5a1a', at(0, 0, 0.19)), 0, 1.12, 0);
    part(new Sculptor().add(new THREE.IcosahedronGeometry(0.25, 1), '#e9b48c', at(0, 0, 0.03), T).add(new THREE.SphereGeometry(0.28, 8, 4, 0, Math.PI * 2, 0, 1.5), '#1f7f78', at(0, 0.05, -0.02), T).add(new THREE.IcosahedronGeometry(0.09, 0), '#fff4dc', at(0, 0.36, -0.02), 0.03), 0, 1.72, 0);
    const limb = (c: string, tip: string, w: number, l: number) => new Sculptor().add(new THREE.BoxGeometry(w, l, w), c, at(0, -l / 2, 0), T).add(new THREE.BoxGeometry(w * 0.95, 0.14, w * 1.5), tip, at(0, -l - 0.03, w * 0.2), T * 0.8);
    this.limbs = {
      la: part(limb('#cf8f1c', '#e9b48c', 0.17, 0.55), 0.4, 1.42, 0), ra: part(limb('#cf8f1c', '#e9b48c', 0.17, 0.55), -0.4, 1.42, 0),
      ll: part(limb('#3d4a6b', '#2b2833', 0.21, 0.66), 0.17, 0.8, 0), rl: part(limb('#3d4a6b', '#2b2833', 0.21, 0.66), -0.17, 0.8, 0),
    };
    this.arms = Object.fromEntries(WEAPON_IDS.map((id) => {
      const m = weaponMesh(id); m.position.set(0, -0.62, 0.05); m.scale.setScalar(1.25); m.visible = false; this.limbs.ra.add(m);
      return [id, m];
    })) as Record<WeaponId, THREE.Group>;
    this.root.scale.setScalar(1.25); // from 30 metres up, realism is a dot
    this.setGhost = withGhost(this.root);
  }
  /** `held` in the right hand, `since` the last shot: the arm stays up for a second, then forgets. */
  update(p: Player, x: number, z: number, h: number, dt: number, held: WeaponId | null = null, since = 9) {
    for (const id of WEAPON_IDS) this.arms[id].visible = id === held && p.mode !== 'fermo' && !(id === 'grappa' && since < 0.5);
    this.root.visible = p.mode !== 'guida';
    this.setGhost(p.mode !== 'annega');
    this.root.position.set(x, 0, z);
    this.root.rotation.set(0, h, 0, 'YXZ');
    const speed = Math.hypot(p.vx, p.vz);
    this.phase += speed * dt * 2.5;
    const a = Math.min(1, speed / 5) * 0.95, sw = Math.sin(this.phase) * a;
    this.limbs.la.rotation.x = -sw; this.limbs.ra.rotation.x = sw;
    this.limbs.ll.rotation.x = sw; this.limbs.rl.rotation.x = -sw;
    if (p.mode === 'ruzzola') {
      const t = 1 - p.timer / 0.85;
      this.root.position.y = 0.35 * (1 - t);
      this.root.rotation.x = Math.min(1, t * 1.15) * Math.PI * 2;
      for (const l of Object.values(this.limbs)) l.rotation.x = -1.2;
    } else if (p.mode === 'steso') {
      this.root.position.y = 0.3;
      this.root.rotation.x = -Math.PI / 2;
      this.limbs.la.rotation.x = this.limbs.ra.rotation.x = 2.6;
    } else if (p.mode === 'fermo') {
      this.limbs.la.rotation.x = this.limbs.ra.rotation.x = Math.PI;
    } else if (held && p.mode === 'piedi') {
      const kick = Math.max(0, 1 - since * 7);
      if (held === 'grappa') this.limbs.ra.rotation.x = since < 0.35 ? -2.9 + since * 6 : -0.5 + sw * 0.4;
      else this.limbs.ra.rotation.x = (since < 1.2 ? -Math.PI / 2 : -0.75 + sw * 0.2) - kick * 0.35;
      if (held === 'nonno') this.limbs.la.rotation.x = since < 1.2 ? -1.35 : -0.6;
    } else if (p.punch > 0) {
      this.limbs.ra.rotation.x = -Math.PI / 2 - Math.sin((p.punch / 0.32) * Math.PI) * 0.5;
      this.root.position.y = 0.06;
    } else if (p.mode === 'annega') {
      this.root.position.y = -1.9;
      this.limbs.la.rotation.x = this.limbs.ra.rotation.x = Math.PI + Math.sin(p.timer * 16) * 0.5;
    } else if (p.mode === 'sale') this.root.scale.setScalar(1.25 * Math.max(0.4, p.timer / 0.32));
    if (p.mode !== 'sale') this.root.scale.setScalar(1.25);
  }
}
