import * as THREE from 'three';
import type { Ped } from '../../shared/people';
import { at, ink, paint, Sculptor } from './toon';

const SKIN = ['#e9b48c', '#f2c9a5', '#c98d62', '#8f5e3e', '#dca07a'], HAIR = ['#2f2630', '#6b4226', '#c98f3c', '#b9b4aa', '#8c3b2a'];
const TOPS = ['#d7443a', '#3f6fb0', '#f2efe9', '#5d9e63', '#9c4f7c', '#e07a3f', '#46505e', '#7fb7be', '#f3d27a', '#c0b7a4'], LEGS = ['#3d4a6b', '#54473f', '#2f3138', '#8a8172', '#6d7f5e'];
const OLD_HAIR = ['#f2efe9', '#c9b6e4', '#d9d4cc', '#b8cfe0'], OLD_COATS = ['#8e5ea2', '#b5838d', '#6b7f94', '#a3664a', '#7a8f5a'];
const PLUM = '#4b2a4f', CREAM = '#f4ecd8';
const SCALE = 1.25;

type Part = 'bun' | 'skirt' | 'bag' | 'torso' | 'head' | 'hair' | 'straw' | 'cap' | 'belt' | 'arm' | 'leg';
const T = 0.04;
const SHAPES: Record<Part, () => Sculptor> = {
  torso: () => { const g = new THREE.BoxGeometry(0.6, 0.72, 0.36); const p = g.getAttribute('position'); for (let i = 0; i < p.count; i++) if (p.getY(i) > 0) p.setX(i, p.getX(i) * 1.1); return new Sculptor().add(g, '#ffffff', at(0, 0, 0), T); },
  head: () => new Sculptor().add(new THREE.IcosahedronGeometry(0.25, 1), '#ffffff', at(0, 0, 0.03), T),
  hair: () => new Sculptor().add(new THREE.SphereGeometry(0.29, 8, 4, 0, Math.PI * 2, 0, 1.5), '#ffffff', at(0, 0.04, -0.04), T),
  straw: () => new Sculptor().add(new THREE.CylinderGeometry(0.46, 0.46, 0.05, 12), '#e8c878', at(0, 0.16, 0), T).add(new THREE.CylinderGeometry(0.22, 0.26, 0.2, 10), '#e8c878', at(0, 0.27, 0), T),
  // tall, flat-topped and far too important
  cap: () => new Sculptor().add(new THREE.CylinderGeometry(0.4, 0.29, 0.24, 10), PLUM, at(0, 0.24, -0.02), T).add(new THREE.CylinderGeometry(0.31, 0.31, 0.07, 10), CREAM, at(0, 0.12, -0.02)).add(new THREE.BoxGeometry(0.34, 0.04, 0.2), '#241a28', at(0, 0.1, 0.3), 0.02),
  belt: () => new Sculptor().add(new THREE.BoxGeometry(0.68, 0.11, 0.42), CREAM, at(0, -0.24, 0)).add(new THREE.BoxGeometry(0.12, 0.74, 0.4), CREAM, at(0.02, 0.06, 0, 0, 0, 0.62)),
  bun: () => new Sculptor().add(new THREE.IcosahedronGeometry(0.17, 1), '#ffffff', at(0, 0.24, -0.2), T),
  skirt: () => new Sculptor().add(new THREE.CylinderGeometry(0.3, 0.5, 0.75, 9), '#ffffff', at(0, -0.62, 0), T),
  // the real weapon
  bag: () => new Sculptor().add(new THREE.BoxGeometry(0.2, 0.34, 0.46), '#6b2f3a', at(0, -0.75, 0), T).add(new THREE.TorusGeometry(0.17, 0.03, 4, 8, Math.PI).rotateY(Math.PI / 2), '#6b2f3a', at(0, -0.58, 0)),
  arm: () => new Sculptor().add(new THREE.BoxGeometry(0.17, 0.62, 0.17), '#e8e8e8', at(0, -0.31, 0), T),
  leg: () => new Sculptor().add(new THREE.BoxGeometry(0.21, 0.66, 0.21), '#ffffff', at(0, -0.33, 0), T).add(new THREE.BoxGeometry(0.2, 0.14, 0.32), '#55505a', at(0, -0.69, 0.04), 0.03),
};

/** The whole population in eleven shapes, twenty-two draw calls, however many of them there are. */
export class CrowdMesh {
  readonly group = new THREE.Group();
  private parts = {} as Record<Part, { body: THREE.InstancedMesh; shell: THREE.InstancedMesh; n: number }>;
  private phase: Float32Array;
  private root = new THREE.Matrix4();
  private m = new THREE.Matrix4();
  private r = new THREE.Matrix4();
  private e = new THREE.Euler();
  private size = new THREE.Vector3();
  private colors = new Map<string, THREE.Color>();
  constructor(max: number) {
    this.phase = new Float32Array(max);
    for (const k of Object.keys(SHAPES) as Part[]) {
      const { body, shell } = SHAPES[k]().bake(), n = k === 'arm' || k === 'leg' ? max * 2 : max;
      const b = new THREE.InstancedMesh(body, paint, n), s = new THREE.InstancedMesh(shell ?? new THREE.BufferGeometry(), ink, n);
      b.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(n * 3).fill(1), 3);
      b.castShadow = k !== 'belt' && k !== 'arm'; b.receiveShadow = true;
      b.frustumCulled = s.frustumCulled = false;
      this.parts[k] = { body: b, shell: s, n: 0 };
      this.group.add(b, s);
    }
  }
  private put(k: Part, x: number, y: number, z: number, rx: number, rz: number, color: string) {
    const p = this.parts[k];
    this.m.multiplyMatrices(this.root, this.r.makeRotationFromEuler(this.e.set(rx, 0, rz)).setPosition(x, y, z));
    p.body.setMatrixAt(p.n, this.m); p.shell.setMatrixAt(p.n, this.m);
    p.body.setColorAt(p.n, this.colors.get(color) ?? this.colors.set(color, new THREE.Color(color)).get(color)!);
    p.n++;
  }
  update(peds: Ped[], pose: (i: number) => { x: number; z: number; h: number }, dt: number) {
    for (const p of Object.values(this.parts)) p.n = 0;
    peds.forEach((q, i) => {
      if (!q.active) return;
      const { x, z, h } = pose(i), cop = q.role === 'agente', L = q.look;
      const speed = Math.hypot(q.vx, q.vz);
      this.phase[i] += speed * dt * 2.7;
      let y = 0, tilt = 0, arms = 0, legs = 0, spread = 0;
      if (q.mode === 'ruzzola') { const t = 1 - Math.min(1, q.timer / 0.85); y = 0.45 * (1 - t); tilt = t * Math.PI * 2 * (q.hp > 0 ? 1 : 0.75); arms = legs = -1.2; }
      else if (q.mode === 'steso') { y = 0.24; tilt = -Math.PI / 2; spread = 0.9; }
      else {
        const s = Math.sin(this.phase[i]) * Math.min(1, speed / 4);
        arms = legs = s;
        if (q.fear > 0) arms = Math.PI + Math.sin(this.phase[i] * 2) * 0.3; // hands up, elbows everywhere
        else if (cop && q.aim > 0.6 && speed < 1) arms = -Math.PI / 2;
      }
      this.root.makeRotationFromEuler(this.e.set(tilt, h, 0, 'YXZ')).scale(this.size.setScalar(q.old ? SCALE * 0.88 : SCALE)).setPosition(x, y, z);
      this.e.order = 'XYZ';
      const top = cop ? PLUM : q.old ? OLD_COATS[L % OLD_COATS.length] : TOPS[L % TOPS.length], leg = cop ? '#33223a' : LEGS[(L >> 3) % LEGS.length], skin = SKIN[(L >> 5) % SKIN.length];
      const wave = q.fear > 0 && q.mode === 'piedi';
      this.put('torso', 0, 1.12, 0, 0, 0, top);
      this.put('head', 0, 1.72, 0, 0, 0, skin);
      if (cop) { this.put('cap', 0, 1.72, 0, 0, 0, '#ffffff'); this.put('belt', 0, 1.12, 0, 0, 0, '#ffffff'); }
      else if (q.old) { const grey = OLD_HAIR[(L >> 7) % OLD_HAIR.length]; this.put('hair', 0, 1.72, 0, 0, 0, grey); this.put('bun', 0, 1.72, 0, 0, 0, grey); this.put('skirt', 0, 1.12, 0, 0, 0, top); this.put('bag', 0.46, 1.42, 0.05, wave ? arms : -arms, spread, '#ffffff'); }
      else if (L % 11 === 0) this.put('straw', 0, 1.72, 0, 0, 0, '#ffffff');
      else this.put('hair', 0, 1.72, 0, 0, 0, HAIR[(L >> 7) % HAIR.length]);
      this.put('arm', 0.4, 1.42, 0, wave ? arms : -arms, spread, top);
      this.put('arm', -0.4, 1.42, 0, arms, -spread, top);
      this.put('leg', 0.17, 0.8, 0, legs, spread * 0.35, leg);
      this.put('leg', -0.17, 0.8, 0, -legs, -spread * 0.35, leg);
    });
    for (const p of Object.values(this.parts)) {
      p.body.count = p.shell.count = p.n;
      p.body.instanceMatrix.needsUpdate = p.shell.instanceMatrix.needsUpdate = true;
      p.body.instanceColor!.needsUpdate = true;
    }
  }
}

/** Chalk outlines: what's left of a bad evening. The oldest one is washed away first. */
export class Chalk {
  readonly mesh: THREE.InstancedMesh;
  private next = 0;
  constructor(private max = 40) {
    const g = new Sculptor();
    // one closed line round somebody who fell with style: head up, one arm raised, one knee bent
    const o: [number, number][] = [[-0.16, -1.02], [0.16, -1.02], [0.24, -0.78], [0.14, -0.58], [0.42, -0.5], [0.92, -0.92], [1.04, -0.76], [0.5, -0.2], [0.36, 0.2], [0.42, 0.7], [0.62, 1.2], [0.36, 1.28], [0.08, 0.5], [-0.12, 0.66], [-0.56, 0.86], [-0.3, 1.26], [-0.52, 1.36], [-0.86, 0.78], [-0.34, 0.26], [-0.4, -0.2], [-0.82, 0.2], [-0.96, 0.06], [-0.44, -0.52], [-0.14, -0.58], [-0.24, -0.78]];
    o.forEach((a, i) => {
      const b = o[(i + 1) % o.length], dx = b[0] - a[0], dz = b[1] - a[1], l = Math.hypot(dx, dz), nx = (-dz / l) * 0.055, nz = (dx / l) * 0.055;
      g.quad([a[0] - nx, 0, a[1] - nz], [a[0] + nx, 0, a[1] + nz], [b[0] + nx, 0, b[1] + nz], [b[0] - nx, 0, b[1] - nz], '#fffdf2');
    });
    this.mesh = new THREE.InstancedMesh(g.bake().body, new THREE.MeshBasicMaterial({ color: 0xfffdf2, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -3 }), max);
    this.mesh.frustumCulled = false;
    this.mesh.count = 0;
  }
  draw(x: number, z: number, h: number) {
    this.mesh.setMatrixAt(this.next, new THREE.Matrix4().makeRotationY(h).scale(new THREE.Vector3(1.25, 1, 1.25)).setPosition(x, 0.035, z));
    this.next = (this.next + 1) % this.max;
    this.mesh.count = Math.min(this.max, Math.max(this.mesh.count, this.next || this.max));
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}
