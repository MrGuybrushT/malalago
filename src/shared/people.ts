import { DT } from './constants';
import { carRect, circleVsRect, clamp, contact, PERSON, wrapAngle, type Person, type World } from './world';
import { WalkGraph, type Step } from './walks';
import { FAR, GONE, NEAR } from './traffic';

export interface Ped extends Person {
  id: number;
  active: boolean;
  role: 'civile' | 'agente';
  /** Slower, shorter, and with an opinion on everything. */
  old: boolean;
  /** Already hit by the player's car once: nobody is counted, or paid for, twice. */
  tagged: boolean;
  hp: number;
  /** Wardrobe seed. */
  look: number;
  pace: number;
  node: number; // walking towards this one
  last: number;
  via: [number, number] | null;
  crossing: boolean;
  wait: number;
  jitter: [number, number];
  fear: number;
  from: [number, number]; // what they're running from
  stuck: number;
  dodge: number; // cooldown between heroic leaps
  car: number; // officers: the patrol car they came in
  aim: number; // officers: seconds to the next shot
  grab: number; // officers: seconds with a hand on your collar
}

export const CIVILIANS = 90, OFFICERS = 16;
export const LIE_DOWN = 9;

export class People {
  readonly walks: WalkGraph;
  private ring: number[] = [];
  /** Share of old ladies among newcomers. */
  ladies = 0.12;

  constructor(private w: World) {
    this.walks = new WalkGraph(w.city);
    for (let i = 0; i < CIVILIANS + OFFICERS; i++) w.peds.push({
      id: i, active: false, role: i < CIVILIANS ? 'civile' : 'agente', old: false, tagged: false, hp: 60, look: Math.floor(w.rand() * 1e6), pace: 2.4, node: -1, last: -1, via: null, crossing: false,
      wait: 0, jitter: [0, 0], fear: 0, from: [0, 0], stuck: 0, dodge: 0, car: -1, aim: 0, grab: 0, x: -500, z: -500, h: 0, vx: 0, vz: 0, mode: 'piedi', timer: 0, vehicle: -1,
    });
  }

  /** Someone new on the street. Null when the cast is all on stage. */
  spawn(x: number, z: number, role: Ped['role'] = 'civile'): Ped | null {
    const q = this.w.peds.find((o) => !o.active && o.role === role);
    if (!q) return null;
    const r = this.w.rand, old = role === 'civile' && r() < this.ladies;
    Object.assign(q, {
      active: true, x, z, vx: 0, vz: 0, h: r() * 6, mode: 'piedi', timer: 0, old, tagged: false, hp: role === 'agente' ? 90 : old ? 40 : 60, look: Math.floor(r() * 1e6), pace: old ? 1.1 + r() * 0.5 : 2 + r() * 1.3, node: -1, last: -1, via: null,
      crossing: false, wait: 0, jitter: [(r() - 0.5) * 0.7, (r() - 0.5) * 0.7], fear: 0, stuck: 0, dodge: 0, car: -1, aim: 1, grab: 0,
    });
    return q;
  }

  /** Out of sight, half the neighbourhood ages forty years. */
  convene() {
    const p = this.w.player;
    for (const q of this.w.peds) if (q.active && q.role === 'civile' && !q.old && q.mode === 'piedi' && Math.hypot(q.x - p.x, q.z - p.z) > 45 && this.w.rand() < 0.5) Object.assign(q, { old: true, hp: 40, pace: 1.1 + this.w.rand() * 0.5 });
  }

  populate() {
    const w = this.w, p = w.player;
    if (w.tick % 30 === 2 || w.opening) {
      const from = w.opening ? 8 : p.vehicle < 0 ? 48 : NEAR * 0.85; // on foot the camera sits lower, so they can turn up closer
      this.ring = this.walks.nodes.filter((n) => { const d = Math.hypot(n.x - p.x, n.z - p.z); return d > from && d < FAR * 0.85; }).map((n) => n.id);
    }
    let n = 0;
    for (const q of w.peds) {
      if (!q.active || q.role !== 'civile') continue;
      if (Math.hypot(q.x - p.x, q.z - p.z) > GONE * 0.8) { q.active = false; continue; }
      n++;
    }
    const goal = Math.min(CIVILIANS, Math.round((this.ring.length / 4) * w.tuning.people));
    const add = () => {
      if (n >= goal || !this.ring.length) return;
      const at = this.walks.nodes[this.ring[Math.floor(w.rand() * this.ring.length)]];
      if (!w.isFree(at.x, at.z, 0.6)) return;
      const q = this.spawn(at.x, at.z);
      if (q) { q.node = q.last = at.id; n++; }
    };
    if (w.opening) for (let i = 0; i < goal * 2; i++) add();
    else if (w.tick % 6 === 0) add();
  }

  /** Everyone within `r` metres who is awake and minding their business stops doing so. */
  scare(x: number, z: number, r: number) {
    for (const q of this.w.peds) {
      if (!q.active || q.role !== 'civile' || q.mode === 'steso' || Math.hypot(q.x - x, q.z - z) > r) continue;
      if (q.fear <= 0) {
        this.w.events.push({ type: 'grido', x: q.x, z: q.z, voice: q.look });
        const here = this.walks.nodes[q.node], back = this.walks.nodes[q.last];
        if (here && back && !q.crossing && Math.hypot(back.x - x, back.z - z) > Math.hypot(here.x - x, here.z - z)) { [q.node, q.last] = [q.last, q.node]; q.via = null; }
      }
      q.fear = 5 + this.w.rand() * 4;
      q.from = [x, z];
      q.wait = 0;
    }
  }

  step(q: Ped) {
    if (q.mode === 'steso') {
      q.timer += DT;
      q.vx = q.vz = 0;
      if (q.timer > LIE_DOWN) { this.w.events.push({ type: 'gesso', x: q.x, z: q.z, h: q.h }); q.active = false; }
      return;
    }
    q.dodge -= DT;
    if (q.mode === 'ruzzola') {
      q.timer -= DT;
      const k = Math.exp(-2.6 * DT);
      q.vx *= k; q.vz *= k;
      if (q.timer <= 0) {
        q.crossing = false;
        if (q.hp <= 0) { q.mode = 'steso'; q.timer = 0; } else { q.mode = 'piedi'; q.node = -1; }
      }
    } else if (q.role === 'civile') this.walk(q);
    this.move(q);
  }

  private walk(q: Ped) {
    const w = this.w;
    q.fear = Math.max(0, q.fear - DT);
    if (q.node < 0) {
      // back on their feet: find the nearest bit of pavement
      let bd = 1e9;
      for (const n of this.walks.nodes) { const d = Math.hypot(n.x - q.x, n.z - q.z); if (d < bd) { bd = d; q.node = q.last = n.id; } }
      if (q.node < 0) return;
      q.via = null;
    }
    const n = this.walks.nodes[q.node], tx = (q.via ? q.via[0] : n.x) + q.jitter[0], tz = (q.via ? q.via[1] : n.z) + q.jitter[1];
    const dx = tx - q.x, dz = tz - q.z, d = Math.hypot(dx, dz);
    if (d < 0.45) {
      if (q.via) { q.via = null; return; }
      this.choose(q);
      return;
    }
    if (q.wait > 0) {
      q.wait -= DT;
      if (q.wait <= 0 || (w.tick % 10 === q.id % 10 && this.roadClear(q, n.x, n.z))) q.wait = 0;
      this.go(q, 0, 0, 0);
      return;
    }
    this.go(q, dx / d, dz / d, q.fear > 0 ? (q.old ? 2.9 : 6.2) : q.crossing ? q.pace * 1.25 : q.pace);
    q.stuck = Math.hypot(q.vx, q.vz) < 0.4 ? q.stuck + DT : 0;
    if (q.stuck > 1.6) { q.stuck = 0; [q.node, q.last] = [q.last, q.node]; q.via = null; q.jitter = [(w.rand() - 0.5) * 0.9, (w.rand() - 0.5) * 0.9]; }

    // A car coming straight at them concentrates the mind.
    if (q.dodge <= 0) for (const v of w.live) {
      const s = Math.hypot(v.vx, v.vz);
      if (s < 7) continue;
      const rx = q.x - v.x, rz = q.z - v.z, t = (rx * v.vx + rz * v.vz) / (s * s);
      if (t < 0 || t > 0.75) continue;
      const mx = rx - v.vx * t, mz = rz - v.vz * t, miss = Math.hypot(mx, mz);
      if (miss > v.spec.halfW + 0.7) continue;
      q.dodge = 2.5;
      if (w.rand() < (q.old ? 0.85 : 0.35)) break; // not everyone is quick
      const sx = miss > 0.05 ? mx / miss : -v.vz / s, sz = miss > 0.05 ? mz / miss : v.vx / s;
      q.vx = sx * 7.5; q.vz = sz * 7.5; q.h = Math.atan2(sx, sz);
      q.mode = 'ruzzola'; q.timer = 0.5;
      w.events.push({ type: 'grido', x: q.x, z: q.z, voice: q.look });
      break;
    }
  }

  go(q: Ped, dx: number, dz: number, speed: number) {
    const k = Math.min(1, 10 * DT);
    q.vx += (dx * speed - q.vx) * k; q.vz += (dz * speed - q.vz) * k;
    if (speed > 0) q.h = wrapAngle(q.h + clamp(wrapAngle(Math.atan2(dx, dz) - q.h), -9 * DT, 9 * DT));
  }

  private choose(q: Ped) {
    const w = this.w, here = this.walks.nodes[q.node], opts = here.next;
    if (!opts.length) return;
    const away = (s: Step) => { const n = this.walks.nodes[s.to]; return Math.hypot(n.x - q.from[0], n.z - q.from[1]); };
    let pick: Step;
    if (q.fear > 0) pick = opts.reduce((a, b) => (away(b) > away(a) ? b : a));
    else {
      const ahead = opts.filter((s) => s.to !== q.last && !(s.cross && w.rand() < 0.45));
      pick = ahead.length ? ahead[Math.floor(w.rand() * ahead.length)] : opts[Math.floor(w.rand() * opts.length)];
    }
    q.last = q.node; q.node = pick.to; q.via = pick.via; q.crossing = pick.cross;
    q.wait = pick.cross && q.fear <= 0 ? 6 : 0;
  }

  private roadClear(q: Ped, x: number, z: number): boolean {
    const mx = (q.x + x) / 2, mz = (q.z + z) / 2;
    return !this.w.live.some((v) => {
      const s = Math.hypot(v.vx, v.vz), dx = mx - v.x, dz = mz - v.z, d = Math.hypot(dx, dz);
      return s > 3 && d < 8 + s * 1.7 && (dx * v.vx + dz * v.vz) / (s * d || 1) > 0.6;
    });
  }

  /** Position, walls, trees and the front of cars. Used by everyone on foot except the player. */
  move(q: Ped) {
    const w = this.w;
    q.x += q.vx * DT; q.z += q.vz * DT;
    for (const v of w.live) {
      if (Math.abs(v.x - q.x) > 4 || Math.abs(v.z - q.z) > 4 || v.sinking > 0 || !circleVsRect(q.x, q.z, PERSON.r, carRect(v))) continue;
      const nx = contact.nx, nz = contact.nz, depth = contact.depth;
      const closing = (v.vx - q.vx) * nx + (v.vz - q.vz) * nz, s = Math.hypot(v.vx, v.vz);
      q.x += nx * depth; q.z += nz * depth;
      if (closing < 3.5 || s < 3.5 || q.mode === 'ruzzola') continue;
      q.mode = 'ruzzola'; q.timer = PERSON.tumble * (0.8 + s / 40);
      q.vx = v.vx * 1.05 + nx * 2.5; q.vz = v.vz * 1.05 + nz * 2.5;
      v.vx *= 0.94; v.vz *= 0.94;
      this.hurt(q, (s - 3) * 5.5, v.x, v.z, w.blame(v), true);
      w.events.push({ type: 'investito', x: q.x, z: q.z, power: clamp(s / 25, 0.15, 1), voice: q.look });
    }
    w.pushOut(q);
    if (w.city.codeAt(q.x, q.z) === '~') { w.events.push({ type: 'tuffo', x: q.x, z: q.z }); q.active = false; }
  }

  /** `fuss`: how much a non-fatal hit weighs on your file. Bullets come in dozens. */
  hurt(q: Ped, amount: number, x: number, z: number, byPlayer: boolean, car = false, fuss = 1) {
    const was = q.hp;
    q.hp -= amount;
    this.scare(x, z, 16);
    if (byPlayer) {
      const cop = q.role === 'agente';
      if (was > 0 && q.hp <= 0) this.w.events.push({ type: 'steso', who: cop ? 'agente' : q.old ? 'vecchietta' : 'passante' });
      if (!q.tagged && (car || (was > 0 && q.hp <= 0))) {
        q.tagged = true;
        this.w.events.push({ type: 'colpito', who: cop ? 'agente' : q.old ? 'vecchietta' : 'passante', car, x: q.x, z: q.z });
        this.w.earn(cop ? 150 : 50, q.x, q.z);
      }
      this.w.crime(was > 0 && q.hp <= 0 ? (cop ? 60 : 32) : (cop ? 32 : 14) * fuss, q.x, q.z, q);
      if (cop && was > 0 && q.hp <= 0) this.w.arms.drop(q.x, q.z, this.w.police!.wanted.level >= 4 ? 'macinino' : 'zanzara', this.w.police!.wanted.level >= 4 ? 30 : 12);
    }
  }

  /** A slap with intent. Returns true if it landed on someone. */
  punch(): boolean {
    const w = this.w, p = w.player;
    let hit: Ped | null = null, bd = 1.75;
    for (const q of w.peds) {
      if (!q.active || q.mode === 'steso') continue;
      const dx = q.x - p.x, dz = q.z - p.z, d = Math.hypot(dx, dz);
      if (d < bd && (dx * Math.sin(p.h) + dz * Math.cos(p.h)) / (d || 1) > 0.25) { bd = d; hit = q; }
    }
    if (!hit) return false;
    const dx = Math.sin(p.h), dz = Math.cos(p.h);
    hit.mode = 'ruzzola'; hit.timer = 0.7; hit.vx = dx * 6; hit.vz = dz * 6; hit.grab = 0;
    this.hurt(hit, 26, p.x, p.z, true);
    w.events.push({ type: 'grido', x: hit.x, z: hit.z, voice: hit.look });
    return true;
  }
}
