import { GROUND } from './citymap';
import { DT } from './constants';
import { lampAt } from './lights';
import { DIRS, RoadGraph, type LaneNode, type Link } from './roads';
import { VEHICLES } from './vehicles';
import { circleVsRect, carRect, clamp, NO_INPUT, wrapAngle, type Input, type Vehicle, type World } from './world';

interface Way { x: number; z: number; /** Top speed through here. */ lim: number; /** Junction to book before going past. */ book?: Link; /** Junction left behind here. */ clear?: Link }

/** Whoever is at the wheel when it isn't you. */
export interface Driver {
  node: number; // the lane at the far end of `path`
  path: Way[];
  cruise: number;
  want: number;
  blocked: number; // seconds with something in the way
  still: number; // seconds not moving at all
  wedged: number; // the part of it that can't be explained by traffic
  backing: number;
  side: number; // current sideways offset, + = right
  sideWant: number;
  pause: number;
  fear: number; // seconds of driving like the building is on fire
  honk: number;
  /** Seconds left of not colliding with other drivers: how a hopeless knot comes undone. */
  ghost: number;
}

interface Booking { v: Vehicle; link: Link; since: number; granted: number; dist: number; room: boolean }

const TURN_SPEED = 6.5, BRAKE = 7;
export const TRAFFIC_POOL = 28;
export const NEAR = 80, FAR = 135, GONE = 160; // metres: spawn ring, and where people stop existing
const COLORS = ['#f0b429', '#d7443a', '#f2efe9', '#4caf8f', '#3f88c5', '#8b9aa5', '#e59c5f', '#5b5f97', '#a8c686', '#2f3e46', '#c97b84', '#f7d9a0'];
const MIX = ['utilitaria', 'berlina', 'utilitaria', 'furgone', 'berlina', 'utilitaria', 'sportiva'];

export class Traffic {
  readonly roads: RoadGraph;
  private slots: Vehicle[] = [];
  private bookings = new Map<number, Booking[]>();
  private ring: LaneNode[] = [];
  private lit: Set<number>;

  constructor(private w: World) {
    this.roads = new RoadGraph(w.city);
    this.lit = new Set(w.city.signals.map((s) => s.junction));
    for (let i = 0; i < TRAFFIC_POOL; i++) this.slots.push(w.addVehicle(VEHICLES[MIX[i % MIX.length]], COLORS[(i * 5) % COLORS.length], 'traffico'));
  }

  newDriver(node: LaneNode): Driver {
    return { node: node.id, path: [{ x: node.x, z: node.z, lim: 99 }], cruise: 9 + this.w.rand() * 4, want: 8, blocked: 0, still: 0, wedged: 0, backing: 0, side: 0, sideWant: 0, pause: 0, fear: 0, honk: 0, ghost: 0 };
  }

  /** Put a pooled vehicle on a lane, moving. False if the spot is taken. */
  enter(v: Vehicle, n: LaneNode): boolean {
    if (this.w.live.some((o) => Math.hypot(o.x - n.x, o.z - n.z) < 13) || Math.hypot(this.w.player.x - n.x, this.w.player.z - n.z) < 12) return false;
    const h = Math.atan2(DIRS[n.d][0], DIRS[n.d][1]);
    this.w.activate(v, n.x, n.z, h);
    v.driven = true;
    v.vx = Math.sin(h) * 7; v.vz = Math.cos(h) * 7;
    v.ai = this.newDriver(n);
    return true;
  }

  /** Lanes far enough to appear on unseen, close enough to matter. Refreshed twice a second. */
  lanesAround(): LaneNode[] { return this.ring; }

  populate() {
    const w = this.w, p = w.player;
    if (w.tick % 30 === 1) {
      const from = w.opening ? 25 : p.vehicle < 0 ? 60 : NEAR; // opening scene: the street is already busy
      this.ring = this.roads.nodes.filter((n) => { const d = Math.hypot(n.x - p.x, n.z - p.z); return d > from && d < FAR; });
    }
    for (const v of this.slots) {
      if (!v.active || p.vehicle === v.id) continue;
      const d = Math.hypot(v.x - p.x, v.z - p.z);
      if (d > GONE || (v.ai && ((v.ai.still > 14 && d > 70) || (v.ai.still > 40 && d > 45))) || (!v.ai && d > 110)) this.w.retire(v);
    }
    const goal = Math.min(TRAFFIC_POOL, Math.round((this.ring.length / 9) * w.tuning.traffic));
    const add = () => {
      if (!this.ring.length || this.slots.filter((v) => v.active && v.ai).length >= goal) return;
      const v = this.slots.find((s) => !s.active);
      if (v) this.enter(v, this.ring[Math.floor(w.rand() * this.ring.length)]);
    };
    if (w.opening) for (let i = 0; i < goal * 2; i++) add();
    else if (w.tick % 15 === 0) add();
  }

  // ---------------------------------------------------------------- junctions: first come, first served, and never block the box
  release(v: Vehicle, link?: Link) {
    for (const [j, l] of this.bookings) {
      const k = l.filter((b) => b.v !== v || (link && b.link !== link));
      if (k.length !== l.length) this.bookings.set(j, k);
    }
  }
  private book(v: Vehicle, link: Link, dist: number): boolean {
    const l = this.bookings.get(link.junction) ?? this.bookings.set(link.junction, []).get(link.junction)!;
    let b = l.find((x) => x.v === v && x.link === link);
    if (!b) l.push((b = { v, link, since: this.w.tick, granted: 0, dist, room: true }));
    b.dist = dist;
    if (b.granted) return true;
    // Red: wait, and don't hold up the people who have green. Amber: only if already past caring.
    if (this.lit.has(link.junction) && lampAt(link.junction, this.roads.nodes[link.from].d, this.w.tick) !== 'verde') { b.room = false; return false; }
    const out = this.roads.nodes[link.to];
    b.room = !this.w.live.some((o) => o !== v && o.ai && Math.hypot(o.vx, o.vz) < 2.5 && Math.hypot(o.x - out.x, o.z - out.z) < 6.5);
    if (!b.room && !(v.ai && v.ai.still > 20)) return false;
    for (const o of l) {
      if (o === b) continue;
      if (o.link.from === link.from && o.dist < b.dist && !o.granted) return false; // no booking over the head of the car in front
      if (o.granted ? o.link.to === link.to || this.roads.conflict(o.link, link) : o.since < b.since && o.dist < 10 && o.room && this.roads.conflict(o.link, link)) return false;
    }
    b.granted = this.w.tick;
    return true;
  }
  expire() {
    if (this.w.tick % 60) return;
    for (const [j, l] of this.bookings) this.bookings.set(j, l.filter((b) => b.v.active && b.v.ai && !(b.granted && this.w.tick - b.granted > 900)));
  }

  // ---------------------------------------------------------------- driving
  /** `pick` chooses the way at every fork. `rude` ignores bookings, limits and good manners. */
  drive(v: Vehicle, d: Driver, rude: number, pick: (n: LaneNode) => Link): Input {
    const speed = Math.hypot(v.vx, v.vz);
    if (d.pause > 0) { d.pause -= DT; return { ...NO_INPUT, handbrake: true }; }
    d.fear = Math.max(0, d.fear - DT);
    d.honk = Math.max(0, d.honk - DT);
    d.ghost = Math.max(0, d.ghost - DT);

    // tick points off as they go by
    while (d.path.length) {
      const a = d.path[0], b = d.path[1], dx = a.x - v.x, dz = a.z - v.z;
      const past = b ? (v.x - a.x) * (b.x - a.x) + (v.z - a.z) * (b.z - a.z) > 0 && Math.hypot(dx, dz) < 6 : false;
      if (!past && Math.hypot(dx, dz) > 1.6) break;
      if (a.book && !rude && !this.granted(v, a.book)) break;
      if (a.clear) this.release(v, a.clear);
      d.path.shift();
    }
    const lost = !d.path.length || Math.hypot(d.path[0].x - v.x, d.path[0].z - v.z) > 15;
    if (lost) this.reroute(v, d);
    if (!d.path.length) return { ...NO_INPUT, handbrake: true };
    let length = 0;
    for (let i = 1; i < d.path.length; i++) length += Math.hypot(d.path[i].x - d.path[i - 1].x, d.path[i].z - d.path[i - 1].z);
    while (length < 45 && d.path.length < 60) {
      const n = this.roads.nodes[d.node];
      if (!n.next.length) break;
      const link = pick(n);
      link.points.forEach(([x, z], i) => {
        const last = d.path.at(-1)!;
        length += Math.hypot(x - last.x, z - last.z);
        const w: Way = { x, z, lim: link.turn && i < link.points.length - 1 ? (link.junction < 0 ? 3.5 : (this.roads.nodes[link.to].d - n.d + 4) % 4 === 1 ? 5 : TURN_SPEED) : 99 };
        if (link.junction >= 0 && i === 0) w.book = link;
        if (link.junction >= 0 && i === link.points.length - 1) w.clear = link;
        d.path.push(w);
      });
      d.node = link.to;
    }

    if ((this.w.tick + v.id) % 4 === 0) this.think(v, d, rude, speed);
    d.side += clamp(d.sideWant - d.side, -4 * DT, 4 * DT);

    // steer at a point a little way down the lane
    const reach = 2.8 + speed * 0.32;
    let px = v.x, pz = v.z, left = reach, tx = d.path[0].x, tz = d.path[0].z, ux = Math.sin(v.h), uz = Math.cos(v.h);
    for (const w of d.path) {
      const s = Math.hypot(w.x - px, w.z - pz);
      if (s > 0.01) { ux = (w.x - px) / s; uz = (w.z - pz) / s; }
      if (s >= left) { tx = px + ux * left; tz = pz + uz * left; left = 0; break; }
      left -= s; px = tx = w.x; pz = tz = w.z;
    }
    tx += -uz * d.side; tz += ux * d.side;
    return this.steerTo(v, d, tx, tz, d.want, speed);
  }

  /** Shared by the lanes and by police with a clear shot at you: aim, pick a speed, back out when wedged. */
  steerTo(v: Vehicle, d: Driver, tx: number, tz: number, want: number, speed: number): Input {
    const err = wrapAngle(Math.atan2(tx - v.x, tz - v.z) - v.h);
    if (speed < 0.7) d.still += DT; else if (d.backing <= 0) d.still = 0;
    d.wedged = want > 2 && speed < 0.7 && d.blocked < 0.5 ? d.wedged + DT : 0;
    if (d.backing > 0) {
      d.backing -= DT; d.wedged = 0;
      return { ...NO_INPUT, steer: clamp(err * 2, -1, 1), brake: 0.8 };
    }
    if (d.wedged > 1.4) { d.backing = 0.9 + this.w.rand() * 0.6; }
    const s = Math.min(want, Math.max(5, want * (1 - Math.min(0.85, Math.abs(err) / 1.5))));
    const vF = v.vx * Math.sin(v.h) + v.vz * Math.cos(v.h);
    return {
      ...NO_INPUT, steer: clamp(-err * 2.4, -1, 1),
      throttle: vF < s - 0.3 ? clamp((s - vF) * 0.35, 0.2, 1) : 0,
      brake: vF > s + 0.8 && vF > 0.6 ? clamp((vF - s) * 0.25, 0.1, 1) : 0,
      handbrake: s < 0.3 && Math.abs(vF) < 1.5,
      horn: d.honk > 0,
    };
  }

  private granted(v: Vehicle, link: Link) { return this.bookings.get(link.junction)?.some((b) => b.v === v && b.link === link && b.granted > 0) ?? false; }

  reroute(v: Vehicle, d: Driver) {
    this.release(v);
    const n = this.roads.nearest(v.x, v.z, v.h, 60);
    d.path = n ? [{ x: n.x, z: n.z, lim: 99 }] : [];
    if (n) d.node = n.id;
    d.side = d.sideWant = 0;
  }

  /** The expensive part, four times less often: how fast, given everything ahead. */
  private think(v: Vehicle, d: Driver, rude: number, speed: number) {
    const dt = DT * 4;
    let want = rude || (d.fear > 0 ? 19 : d.cruise);
    const lim = rude ? 1.9 : d.fear > 0 ? 1.3 : 1;
    let along = 0, px = v.x, pz = v.z;
    for (const w of d.path) {
      along += Math.hypot(w.x - px, w.z - pz); px = w.x; pz = w.z;
      if (along > 45) break;
      if (w.lim < 90) want = Math.min(want, Math.sqrt((w.lim * lim) ** 2 + 2 * BRAKE * along));
      // stop line: nose short of the zebra
      if (w.book && !rude && along < 24 && !this.book(v, w.book, along)) { want = Math.min(want, Math.sqrt(2 * BRAKE * Math.max(0, along - 4.2 - v.spec.halfL))); break; }
    }
    const look = 6 + speed * 1.1 + (speed * speed) / 14;
    const hit = this.scan(v, d, d.side, look);
    let stuck = false;
    if (hit) {
      // leave room to pull out from behind something that isn't going anywhere
      const margin = hit.person ? 2.6 : rude ? 1 : hit.vehicle && !hit.vehicle.ai && d.sideWant === 0 ? 5 : 1.8;
      if (!(rude && hit.person) && !(d.fear > 0 && hit.person)) want = Math.min(want, Math.max(0, hit.v) * 0.9 + Math.sqrt(2 * BRAKE * Math.max(0, hit.gap - margin)));
      stuck = hit.gap < 8 && speed < 2;
      if (hit.person && d.blocked > 5) want = Math.max(want, 1.6); // a gentle nudge with the bumper
      const o = hit.vehicle;
      // Nose to nose with neither willing nor able to back up: after a while they simply slip past each other.
      if (o?.ai && d.still > 7 && d.ghost === 0 && Math.cos(o.h - v.h) < 0.6) { d.ghost = 2.5; d.still = 0; }
      // Pulled out too late to clear a parked car: back up and try again.
      else if (o && !o.ai && d.still > 3 && hit.gap < 1.2 && d.backing <= 0) { d.backing = 1.1; d.ghost = 1.6; d.sideWant = 0; d.still = 0; }
      // Two cars and a parked one fit side by side in a street, if whoever is coming the other way breathes in.
      if (o?.ai && d.sideWant === 0 && hit.gap < 9 && o.vx * v.vx + o.vz * v.vz <= 0 && Math.cos(o.h - v.h) < -0.6) {
        const s = this.around(v, o, hit)[1];
        if (s < 1.45 && this.sideClear(v, d, s)) d.sideWant = s;
      }
      if (o && (d.sideWant === 0) && Math.hypot(o.vx, o.vz) < 1.2 && hit.gap < 14) {
        // Behind a queue you wait. Behind a wreck, a parked car or you, patience runs out.
        const patience = rude || (!o.ai && o.id !== this.w.player.vehicle) ? 0 : !o.ai ? 1.3 : Infinity;
        if (d.blocked >= patience) for (const s of this.around(v, o, hit)) {
          if (this.sideClear(v, d, s)) { d.sideWant = s; break; }
        }
      }
    }
    if (d.sideWant !== 0 && Math.abs(d.side - d.sideWant) < 0.4 && !this.scan(v, d, 0, 11)) d.sideWant = 0;
    d.blocked = stuck ? d.blocked + dt : Math.max(0, d.blocked - dt * 2);
    if (stuck && d.honk === 0 && d.blocked > 2.5 && this.w.rand() < 0.03) { d.honk = 0.25 + this.w.rand() * 0.5; this.w.events.push({ type: 'clacson', x: v.x, z: v.z, long: d.honk }); }
    d.want = want;
  }
  /** Sideways offsets that clear a vehicle: left, then right. */
  private around(v: Vehicle, o: Vehicle, hit: { ux: number; uz: number; x: number; z: number }): [number, number] {
    const lat = -(o.x - hit.x) * hit.uz + (o.z - hit.z) * hit.ux;
    const c = Math.abs(Math.cos(o.h - Math.atan2(hit.ux, hit.uz))), half = o.spec.halfW * c + o.spec.halfL * Math.sqrt(1 - c * c) + v.spec.halfW + 0.42;
    return [lat - half, lat + half];
  }

  /** First thing standing in the lane within `max` metres of the nose, at a sideways offset from it. */
  private scan(v: Vehicle, d: Driver, side: number, max: number): { gap: number; v: number; vehicle: Vehicle | null; person: boolean; x: number; z: number; ux: number; uz: number } | null {
    const w = this.w, R = max + v.spec.halfL + 4;
    const cars = w.live.filter((o) => o !== v && o.sinking === 0 && !(d.ghost > 0 && o.ai) && Math.abs(o.x - v.x) < R && Math.abs(o.z - v.z) < R);
    const folk = w.peds.filter((q) => q.active && q.mode !== 'steso' && Math.abs(q.x - v.x) < R && Math.abs(q.z - v.z) < R && (q.crossing || w.city.codeAt(q.x, q.z) === '#'));
    const p = w.player, onFoot = p.vehicle < 0 && Math.abs(p.x - v.x) < R && Math.abs(p.z - v.z) < R;
    if (!cars.length && !folk.length && !onFoot) return null;
    const r = v.spec.halfW + 0.2;
    let px = v.x, pz = v.z, done = 0, next = v.spec.halfL + 0.9;
    for (const q of d.path) {
      const s = Math.hypot(q.x - px, q.z - pz);
      if (s < 0.01) continue;
      const ux = (q.x - px) / s, uz = (q.z - pz) / s;
      for (; next <= done + s; next += 1.5) {
        if (next > max + v.spec.halfL) return null;
        const x = px + ux * (next - done) - uz * side, z = pz + uz * (next - done) + ux * side, gap = next - v.spec.halfL - r;
        const lane = { x: x + uz * side, z: z - ux * side, ux, uz }; // the point on the lane itself, offset removed
        for (const o of cars) if (circleVsRect(x, z, r, carRect(o))) return { gap, v: o.vx * ux + o.vz * uz, vehicle: o, person: false, ...lane };
        for (const o of folk) if (Math.hypot(o.x - x, o.z - z) < r + 0.55) return { gap, v: 0, vehicle: null, person: true, ...lane };
        if (onFoot && Math.hypot(p.x - x, p.z - z) < r + 0.55) return { gap, v: 0, vehicle: null, person: true, ...lane };
      }
      done += s; px = q.x; pz = q.z;
    }
    return null;
  }

  /** Room to overtake: tarmac all the way, nobody there, nobody coming. */
  private sideClear(v: Vehicle, d: Driver, side: number): boolean {
    if (Math.abs(side) > 6) return false;
    const hit = this.scan(v, d, side, 22);
    if (hit && (hit.gap < 11 || hit.v < -1)) return false;
    let px = v.x, pz = v.z, done = 0;
    for (const q of d.path) {
      const s = Math.hypot(q.x - px, q.z - pz);
      if (s < 0.01) continue;
      const ux = (q.x - px) / s, uz = (q.z - pz) / s, x = q.x - uz * side, z = q.z + ux * side;
      const c = this.w.city.codeAt(x, z);
      if (c !== '#' && !(side > 0 && GROUND[c].drivable && c !== 'B')) return false;
      if (side > 1.45 && this.w.city.codeAt(q.x - uz * (side + 2.6), q.z + ux * (side + 2.6)) === 'B') return false; // lamp posts live there
      done += s; px = q.x; pz = q.z;
      if (done > 14) break;
    }
    return true;
  }

  /** Straight on more often than not; a U-turn only when there is nothing else. */
  wander = (n: LaneNode): Link => {
    if (n.next.length === 1) return n.next[0];
    const weight = (l: Link) => { const t = (this.roads.nodes[l.to].d - n.d + 4) % 4; return t === 0 ? 3 : t === 1 ? 2 : 1.4; };
    let r = this.w.rand() * n.next.reduce((s, l) => s + weight(l), 0);
    for (const l of n.next) if ((r -= weight(l)) <= 0) return l;
    return n.next[0];
  };

  /** Bad news nearby: everyone remembers an appointment elsewhere. */
  scare(x: number, z: number, r: number) {
    for (const v of this.w.live) if (v.ai && !v.spec.police && Math.hypot(v.x - x, v.z - z) < r) v.ai.fear = 5 + this.w.rand() * 4;
  }
}
