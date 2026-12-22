import * as THREE from 'three';
import type { Mark } from '../../shared/missions';
import { ink, Sculptor } from './toon';

const COLOR = { telefono: '#ffd23f', meta: '#ff7a3d', pacco: '#ffd23f', auto: '#41d6c3' } as const;
interface Post { root: THREE.Group; ring: THREE.Mesh; cone: THREE.Group; crate: THREE.Group; mat: THREE.MeshBasicMaterial }

/** Where to go, painted on the ground and pointed at from above. Same shapes for everything, so they read at a glance. */
export class MarkMeshes {
  readonly group = new THREE.Group();
  private posts: Post[] = [];
  private t = 0;
  private make(): Post {
    const root = new THREE.Group(), mat = new THREE.MeshBasicMaterial({ color: '#ffffff' });
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.86, 1, 40).rotateX(-Math.PI / 2), mat);
    ring.position.y = 0.06;
    const geo = new THREE.ConeGeometry(0.75, 1.5, 4).rotateX(Math.PI), cone = new THREE.Group();
    const line = new THREE.Mesh(geo, ink);
    line.scale.setScalar(1.22);
    cone.add(new THREE.Mesh(geo, mat), line);
    const s = new Sculptor();
    s.box(-0.8, 0, -0.6, 0.8, 0.9, 0.6, '#a9612f', 0.08, '#c98a3c');
    s.flat(-0.8, -0.1, 0.8, 0.1, 0.91, '#fff4dc'); s.flat(-0.1, -0.6, 0.1, 0.6, 0.915, '#fff4dc');
    const crate = s.mesh();
    root.add(ring, cone, crate);
    this.group.add(root);
    return { root, ring, cone, crate, mat };
  }
  update(marks: Mark[], heights: (vehicle: number) => number, dt: number) {
    this.t += dt;
    while (this.posts.length < marks.length) this.posts.push(this.make());
    this.posts.forEach((p, i) => {
      const m = marks[i];
      p.root.visible = !!m;
      if (!m) return;
      p.mat.color.set(COLOR[m.kind]);
      p.root.position.set(m.x, 0, m.z);
      p.ring.scale.setScalar(m.r * (1 + Math.sin(this.t * 4) * 0.05));
      p.crate.visible = m.kind === 'pacco';
      p.crate.rotation.y = this.t * 0.8;
      const ringing = m.kind === 'telefono' && this.t % 2.4 < 1; // the rhythm of the bell
      p.cone.position.set(ringing ? Math.sin(this.t * 60) * 0.12 : 0, (m.kind === 'telefono' ? 4.6 : m.kind === 'pacco' ? 2.8 : m.vehicle >= 0 ? heights(m.vehicle) + 1.6 : 2.6) + Math.sin(this.t * 5) * 0.25, 0);
      p.cone.rotation.y = this.t * 2;
    });
  }
}
