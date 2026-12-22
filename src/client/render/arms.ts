import * as THREE from 'three';
import { WEAPON_IDS, type Arsenal, type WeaponId } from '../../shared/weapons';
import { at, Sculptor } from './toon';

const T = 0.035;
/**
 * Bortolo's stock. Everything points down -Y with its top along +Z, because that is how an arm holds it.
 * Drawn fat: from thirty metres up, a realistic pistol is a crumb.
 */
const SHAPES: Record<WeaponId, () => Sculptor> = {
  // thin, teal, long-nosed and irritating
  zanzara: () => new Sculptor()
    .add(new THREE.BoxGeometry(0.15, 0.34, 0.17), '#35b5a5', at(0, -0.16, 0.05), T).add(new THREE.CylinderGeometry(0.045, 0.03, 0.42, 7), '#1b1722', at(0, -0.52, 0.08), T)
    .add(new THREE.BoxGeometry(0.17, 0.07, 0.19), '#ffd23f', at(0, -0.22, 0.05)).add(new THREE.BoxGeometry(0.12, 0.13, 0.26), '#8a4b2a', at(0, -0.02, -0.12), T)
    .add(new THREE.BoxGeometry(0.34, 0.14, 0.02), '#d9f3ee', at(0, -0.1, 0.17), 0.02), // the wings do nothing. Bortolo insists.
  // a coffee grinder that took a wrong turn
  macinino: () => new Sculptor()
    .add(new THREE.BoxGeometry(0.32, 0.36, 0.3), '#a9612f', at(0, -0.12, 0.02), T).add(new THREE.CylinderGeometry(0.2, 0.1, 0.16, 9).rotateX(Math.PI / 2), '#e0b54a', at(0, -0.12, 0.25), T)
    .add(new THREE.CylinderGeometry(0.085, 0.085, 0.46, 8), '#4a4552', at(0, -0.52, 0.04), T).add(new THREE.CylinderGeometry(0.12, 0.12, 0.08, 8), '#e0b54a', at(0, -0.72, 0.04), T)
    .add(new THREE.BoxGeometry(0.36, 0.05, 0.05), '#e0b54a', at(0.2, -0.12, 0.36), 0.025).add(new THREE.SphereGeometry(0.07, 7, 5), '#d7443a', at(0.38, -0.12, 0.4), 0.025),
  // two pipes and a family history
  nonno: () => new Sculptor()
    .add(new THREE.CylinderGeometry(0.075, 0.075, 0.8, 8), '#5a6070', at(0.08, -0.62, 0.06), T).add(new THREE.CylinderGeometry(0.075, 0.075, 0.8, 8), '#5a6070', at(-0.08, -0.62, 0.06), T)
    .add(new THREE.BoxGeometry(0.26, 0.26, 0.18), '#e0b54a', at(0, -0.14, 0.03), T).add(new THREE.BoxGeometry(0.17, 0.46, 0.22), '#7a3f1d', at(0, 0.2, -0.04, 0.2), T)
    .add(new THREE.BoxGeometry(0.28, 0.1, 0.15), '#7a3f1d', at(0, -0.55, 0), T),
  // best before: immediately
  grappa: () => new Sculptor()
    .add(new THREE.CylinderGeometry(0.15, 0.15, 0.36, 9), '#7fc06a', at(0, -0.08, 0), T).add(new THREE.CylinderGeometry(0.15, 0.055, 0.14, 9).rotateX(Math.PI), '#7fc06a', at(0, 0.17, 0), T)
    .add(new THREE.CylinderGeometry(0.055, 0.055, 0.18, 7), '#7fc06a', at(0, 0.31, 0), T).add(new THREE.CylinderGeometry(0.156, 0.156, 0.16, 9), '#fff4dc', at(0, -0.08, 0))
    .add(new THREE.ConeGeometry(0.1, 0.26, 6), '#ff7a3d', at(0, 0.5, 0), 0.03),
};
export const weaponMesh = (id: WeaponId) => SHAPES[id]().mesh();

interface Item { root: THREE.Group; models: Record<WeaponId, THREE.Group> }

/** Stalls, things dropped in the street, bottles in the air and the ring around whoever is next. */
export class ArmsMeshes {
  readonly group = new THREE.Group();
  private items: Item[] = [];
  private flying: THREE.Group[] = [];
  private scorch: THREE.Mesh[] = [];
  private aim = new THREE.Group();
  private t = 0;
  constructor(places: { x: number; z: number; h: number }[]) {
    for (const p of places) {
      const m = this.stall();
      m.position.set(p.x, 0, p.z); m.rotation.y = p.h;
      this.group.add(m);
    }
    // four brackets closing in: reads on any background, and it isn't a telescope
    const s = new Sculptor(), o = new Sculptor();
    for (let i = 0; i < 4; i++) {
      s.add(new THREE.BoxGeometry(0.62, 0.05, 0.17), '#ff4a35', at(Math.cos(i * Math.PI / 2 + Math.PI / 4), 0, Math.sin(i * Math.PI / 2 + Math.PI / 4), 0, -i * Math.PI / 2 + Math.PI / 4));
      o.add(new THREE.BoxGeometry(0.8, 0.04, 0.35), '#1b1722', at(Math.cos(i * Math.PI / 2 + Math.PI / 4), -0.02, Math.sin(i * Math.PI / 2 + Math.PI / 4), 0, -i * Math.PI / 2 + Math.PI / 4));
    }
    const flat = new THREE.MeshBasicMaterial({ vertexColors: true });
    this.aim.add(new THREE.Mesh(s.bake().body, flat), new THREE.Mesh(o.bake().body, flat));
    this.group.add(this.aim);
  }
  /** A blanket on the pavement, a folding stool, a fish. Overheads: none. Receipts: also none. */
  private stall() {
    const s = new Sculptor(), W = 4.9;
    s.box(-W, 0, -1.05, W, 0.05, 1.05, '#c8553a', 0.07, '#c8553a');
    for (let i = -4; i <= 4; i++) s.flat(i * 1.15 - 0.09, -1.05, i * 1.15 + 0.09, 1.05, 0.056, '#f0b429');
    for (const z of [-0.98, 0.98]) s.flat(-W, z - 0.07, W, z + 0.07, 0.06, '#fff4dc');
    for (const k of [0, 1, 2, 3]) { const x = (k - 1.5) * 2.3; s.box(x - 0.62, 0.05, -0.62, x + 0.62, 0.4, 0.62, '#8a5a2f', 0.06, '#e8c878'); }
    // the sign: a pike, two metres of it, wearing the expression of someone who knows the prices
    s.box(-0.09, 0, -2.1, 0.09, 2.5, -1.92, '#8a5a2f', 0.05);
    const fish = new THREE.SphereGeometry(1, 12, 8); fish.scale(1.5, 0.34, 0.5);
    s.add(fish, '#5f9e7a', at(0, 2.75, -2), 0.09);
    s.add(new THREE.ConeGeometry(0.62, 0.8, 3).rotateZ(-Math.PI / 2).scale(1, 0.4, 1), '#3f7d5e', at(-1.75, 2.75, -2), 0.08);
    s.add(new THREE.SphereGeometry(0.13, 7, 5), '#fff4dc', at(1, 3, -2.18)).add(new THREE.SphereGeometry(0.13, 7, 5), '#fff4dc', at(1, 3, -1.82));
    s.add(new THREE.SphereGeometry(0.065, 6, 4), '#1b1722', at(1.04, 3.1, -2.18)).add(new THREE.SphereGeometry(0.065, 6, 4), '#1b1722', at(1.04, 3.1, -1.82));
    // Bortolo, on his stool. He hasn't seen anything since 1974.
    s.add(new THREE.CylinderGeometry(0.42, 0.5, 0.5, 10), '#7a3f1d', at(3.3, 0.25, -2), 0.05).add(new THREE.CylinderGeometry(0.42, 0.62, 1.05, 10), '#4f6b45', at(3.3, 1, -2), 0.06)
      .add(new THREE.IcosahedronGeometry(0.33, 1), '#e9b48c', at(3.3, 1.78, -1.96), 0.05).add(new THREE.CylinderGeometry(0.62, 0.66, 0.07, 14), '#6d7f3e', at(3.3, 1.98, -2), 0.05).add(new THREE.CylinderGeometry(0.3, 0.36, 0.26, 10), '#6d7f3e', at(3.3, 2.12, -2), 0.05)
      .add(new THREE.BoxGeometry(0.05, 0.3, 0.05), '#d7443a', at(3.55, 2.25, -2.1, 0, 0, -0.4)).add(new THREE.BoxGeometry(0.42, 0.13, 0.12), '#f2efe9', at(3.3, 1.7, -1.62));
    return s.mesh();
  }
  private item(): Item {
    const root = new THREE.Group(), models = {} as Item['models'];
    for (const id of WEAPON_IDS) { const m = weaponMesh(id); m.rotation.set(0, 0, Math.PI / 2); models[id] = new THREE.Group(); models[id].add(m); root.add(models[id]); }
    this.group.add(root);
    return { root, models };
  }
  update(a: Arsenal, dt: number) {
    this.t += dt;
    const goods = [...this.stalls(a), ...a.drops.map((d) => ({ ...d, free: true }))];
    while (this.items.length < goods.length) this.items.push(this.item());
    this.items.forEach((it, i) => {
      const g = goods[i];
      it.root.visible = !!g;
      if (!g) return;
      for (const id of WEAPON_IDS) it.models[id].visible = id === g.weapon;
      it.root.position.set(g.x, g.free ? 1 + Math.sin(this.t * 4) * 0.12 : 0.62, g.z);
      it.root.scale.setScalar(g.free ? 1.7 : 1.75);
      it.root.rotation.y = g.free ? this.t * 2 : Math.sin(this.t * 1.3 + i) * 0.35;
    });
    while (this.flying.length < a.bottles.length) { const m = weaponMesh('grappa'); m.scale.setScalar(1.5); this.flying.push(m); this.group.add(m); }
    this.flying.forEach((m, i) => {
      const b = a.bottles[i];
      m.visible = !!b;
      if (!b) return;
      const k = Math.min(1, b.t / b.time);
      m.position.set(b.x, 1.5 * (1 - k) + Math.sin(k * Math.PI) * 2.6, b.z);
      m.rotation.set(b.t * 13, 0, b.t * 4);
    });
    while (this.scorch.length < a.fires.length) { const m = new THREE.Mesh(new THREE.CircleGeometry(2.1, 14).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0x2a1e20, transparent: true, opacity: 0.6, depthWrite: false })); this.scorch.push(m); this.group.add(m); }
    this.scorch.forEach((m, i) => { const f = a.fires[i]; m.visible = !!f; if (f) { m.position.set(f.x, 0.05, f.z); m.scale.setScalar(Math.min(1, f.t * 5)); } });
    const t = a.aim();
    this.aim.visible = !!t;
    if (t) {
      const r = (t.car ? 2.9 : 1.15) * (1 + Math.sin(this.t * 9) * 0.06);
      this.aim.position.set(t.x, 0.09, t.z); this.aim.scale.set(r, 1, r); this.aim.rotation.y = this.t * 1.2;
    }
  }
  private stalls(a: Arsenal) { return a.stalls().map((s) => ({ ...s, free: false })); }
}
