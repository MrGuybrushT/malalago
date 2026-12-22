import { DT } from './constants';
import type { Ped } from './people';
import { DIRS, type LaneNode, type Link } from './roads';
import { VEHICLES } from './vehicles';
import { NO_INPUT, type Input, type Vehicle, type World } from './world';

/**
 * Your case file. Every witnessed crime adds weight; weight decides how many stamps are on the cover.
 * Nobody looking for long enough, and the paperwork gets lost. It is that kind of town.
 */
export interface Wanted {
  weight: number;
  level: number; // 0..5
  /** Seconds since anyone in uniform last saw you. */
  unseen: number;
  /** Where that was. */
  x: number; z: number;
  /** 0..1 towards losing one stamp. */
  fading: number;
}

export const STAMPS = [10, 30, 60, 100, 160];
const MAX_WEIGHT = 200;
const FORCE = [1, 2, 3, 5, 6, 8]; // vehicles after you, per level. Roadblocks are extra.
const CARS = 6, VANS = 2, BLOCKERS = 4;
export const SHOOT_FROM = 3, BLOCK_FROM = 3;
/** Weight per second for not pulling over while they are looking at you. Getting away quickly is cheaper. */
const RESISTING = 1;
/** Seconds between one roadblock and the next, per level. */
const BLOCK_EVERY = [0, 0, 0, 11, 7, 4.5];

interface Unit { v: Vehicle; crew: number; officer: number; block: boolean; direct: boolean; /** Kept for roadblocks. */ reserve: boolean; /** Seconds to the next shot out of the window. */ aim: number; /** Seconds spent across the road. */ posted: number }

export class Police {
  readonly wanted: Wanted = { weight: 0, level: 0, unseen: 99, x: 0, z: 0, fading: 0 };
  private units: Unit[] = [];
  private field: Int32Array | null = null;
  private next = 2;
  private nextBlock = 3;
  private custody = 0;

  constructor(private w: World) {
    for (let i = 0; i < CARS + VANS + BLOCKERS; i++) {
      const van = i >= CARS && i < CARS + VANS;
      this.units.push({ v: w.addVehicle(VEHICLES[van ? 'dazieri' : 'pattuglia'], van ? '#4b2a4f' : '#f4ecd8', 'polizia'), crew: 0, officer: -1, block: false, direct: false, reserve: i >= CARS + VANS, aim: 1, posted: 0 });
    }
  }

  unitOf(v: Vehicle) { return this.units.find((u) => u.v === v) ?? null; }

  /** `where` it happened decides who saw it: no witness, no crime. */
  report(weight: number, x: number, z: number, victim?: Ped) {
    const w = this.w;
    const cop = this.units.some((u) => u.v.active && u.crew > 0 && Math.hypot(u.v.x - x, u.v.z - z) < 55 && w.sees(u.v.x, u.v.z, x, z))
      || w.peds.some((q) => q.active && q.role === 'agente' && q !== victim && q.mode !== 'steso' && Math.hypot(q.x - x, q.z - z) < 45);
    const civilian = w.peds.some((q) => q.active && q.role === 'civile' && q !== victim && q.mode !== 'steso' && Math.hypot(q.x - x, q.z - z) < 32);
    const k = (cop ? 1 : civilian ? 0.75 : 0) * Math.min(1, w.tuning.police) * (w.missions.current?.eyes ?? 1);
    if (!k) return;
    const t = this.wanted, before = t.level;
    t.weight = Math.min(MAX_WEIGHT, t.weight + weight * k);
    t.fading = 0;
    t.x = x; t.z = z;
    if (cop) t.unseen = 0; else t.unseen = Math.min(t.unseen, 3);
    this.relevel();
    if (t.level > before) w.events.push({ type: 'ricercato', level: t.level, up: true });
  }
  /** Through a red light. Nobody cares, unless they are sitting there in a patrol car. */
  redLight(x: number, z: number) {
    const w = this.w, t = this.wanted;
    const seen = w.tuning.police > 0 && (this.units.some((u) => u.v.active && u.crew > 0 && u.v.wreck === 0 && Math.hypot(u.v.x - x, u.v.z - z) < 60 && w.sees(u.v.x, u.v.z, x, z))
      || w.peds.some((q) => q.active && q.role === 'agente' && q.mode === 'piedi' && Math.hypot(q.x - x, q.z - z) < 45 && w.sees(q.x, q.z, x, z)));
    if (!seen) return;
    const before = t.level;
    t.weight = before ? Math.min(MAX_WEIGHT, t.weight + 4) : STAMPS[0] + 2;
    Object.assign(t, { unseen: 0, fading: 0, x, z });
    this.relevel();
    if (t.level > before) w.events.push({ type: 'ricercato', level: t.level, up: true, why: 'rosso' });
  }
  private relevel() { this.wanted.level = STAMPS.filter((s) => this.wanted.weight >= s).length; }

  /** The file goes missing. Whoever was chasing you suddenly has other things to do. */
  clear() {
    Object.assign(this.wanted, { weight: 0, level: 0, unseen: 99, fading: 0 });
    this.custody = 0;
    this.field = null;
  }

  /** Straight to this many stamps, no questions asked. Missions do it. */
  accuse(level: number) {
    const t = this.wanted, p = this.w.player, was = t.level;
    if (level <= was) return;
    t.weight = STAMPS[level - 1] + 1;
    Object.assign(t, { unseen: 0, fading: 0, x: p.x, z: p.z });
    this.relevel();
    this.w.events.push({ type: 'ricercato', level: t.level, up: true });
  }

  forget() {
    this.clear();
    for (const u of this.units) if (u.v.active && this.w.player.vehicle !== u.v.id) { this.w.retire(u.v); u.crew = 0; }
    for (const q of this.w.peds) if (q.role === 'agente') q.active = false;
  }

  /** The player is out of reach of the law for the usual reasons. */
  private get free() { const m = this.w.player.mode; return m !== 'steso' && m !== 'fermo' && !this.w.service; }

  step() {
    const w = this.w, p = w.player, t = this.wanted, roads = w.traffic!.roads;
    if (!this.free) return;

    if (w.tick % 8 === 0) {
      const eyes = (x: number, z: number, r: number) => Math.hypot(x - p.x, z - p.z) < r && w.sees(x, z, p.x, p.z);
      const seen = this.units.some((u) => u.v.active && u.crew > 0 && u.v.wreck === 0 && eyes(u.v.x, u.v.z, 58)) || w.peds.some((q) => q.active && q.role === 'agente' && q.mode === 'piedi' && eyes(q.x, q.z, 45));
      if (seen && t.level > 0) { t.unseen = 0; t.x = p.x; t.z = p.z; }
    }
    if (t.level > 0 && t.unseen < 0.5 && Math.hypot(p.vx, p.vz) > 5) {
      t.weight = Math.min(MAX_WEIGHT, t.weight + RESISTING * Math.min(1, w.tuning.police) * (w.missions.current?.eyes ?? 1) * DT);
      const was = t.level;
      this.relevel();
      if (t.level > was) w.events.push({ type: 'ricercato', level: t.level, up: true });
    }
    t.unseen += DT;
    // From two stamps up, helpful citizens phone in where you just went by. It moves the search, it doesn't restart the clock.
    if (t.level >= 2 && t.unseen > 2 && w.tick % 150 === 0 && w.peds.some((q) => q.active && q.role === 'civile' && q.mode === 'piedi' && Math.hypot(q.x - p.x, q.z - p.z) < 28)) { t.x = p.x; t.z = p.z; }
    if (t.weight > 0 && t.unseen > 5) {
      const floor = t.level ? STAMPS[t.level - 1] : 0;
      const over = Math.max(1, (STAMPS[t.level] ?? MAX_WEIGHT) - floor);
      t.fading += DT / (7 + t.level * 4);
      if (t.fading >= 1) {
        t.fading = 0;
        t.weight = Math.max(0, t.level > 1 ? STAMPS[t.level - 2] + 1 : 0);
        const was = t.level;
        this.relevel();
        if (was) w.events.push({ type: 'ricercato', level: t.level, up: false });
      } else if (t.level === 0) t.weight = Math.max(0, t.weight - (over / 20) * DT);
    } else t.fading = 0;

    // everyone shares one map of "how far is it from here"
    if (w.tick % 30 === 0) {
      const goal = t.level > 0 ? roads.nearest(t.x + (t.unseen < 2 ? p.vx * 1.6 : 0), t.z + (t.unseen < 2 ? p.vz * 1.6 : 0), null, 60) : null;
      this.field = goal ? roads.distances(goal.id) : null;
    }
    this.muster();
    this.roadblock();
    for (const u of this.units) if (u.v.active) this.unit(u);
    for (const q of w.peds) if (q.active && q.role === 'agente') this.officer(q);
    this.arrest();
  }

  private muster() {
    const w = this.w, p = w.player, t = this.wanted;
    for (const u of this.units) {
      if (!u.v.active || p.vehicle === u.v.id) continue;
      const d = Math.hypot(u.v.x - p.x, u.v.z - p.z);
      const useless = u.crew === 0 || (u.v.ai?.still ?? 0) > 10;
      if (d > 190 || (useless && d > 85) || (t.level === 0 && d > 130) || (u.reserve && u.block && u.posted > 40 && d > 70)) { w.retire(u.v); u.crew = 0; if (u.officer >= 0) w.peds[u.officer].active = false; u.officer = -1; u.block = false; }
    }
    this.next -= DT;
    if (this.next > 0 || w.tuning.police === 0) return;
    this.next = t.level ? 1.5 - t.level * 0.2 : 6;
    const goal = Math.min(CARS + VANS, Math.round(FORCE[t.level] * Math.max(0.5, w.tuning.police)));
    if (this.units.filter((u) => u.v.active && u.crew > 0 && !u.reserve).length >= goal) return;
    const van = t.level >= 4 && w.rand() < 0.45;
    const u = this.units.find((x) => !x.v.active && !x.reserve && (x.v.spec.id === 'dazieri') === van) ?? this.units.find((x) => !x.v.active && !x.reserve && x.v.spec.id === 'pattuglia');
    if (!u) return;
    let ring = w.traffic!.lanesAround();
    const field = this.field;
    if (field) ring = ring.filter((n) => field[n.id] >= 0 && field[n.id] < 34);
    if (!ring.length) return;
    const v = p.vehicle >= 0 ? w.vehicles[p.vehicle] : null, s = v ? Math.hypot(v.vx, v.vz) : 0;
    // Someone on the run meets most of them head on.
    if (s > 8 && v) { const front = ring.filter((n) => (n.x - v.x) * v.vx + (n.z - v.z) * v.vz > 0); if (front.length) ring = front; }
    this.enter(u, ring[Math.floor(w.rand() * ring.length)]);
  }

  /** From level three somebody has the bright idea of waiting for you down the road, right across it. */
  private roadblock() {
    const w = this.w, p = w.player, t = this.wanted, v = p.vehicle >= 0 ? w.vehicles[p.vehicle] : null;
    this.nextBlock -= DT;
    if (t.level < BLOCK_FROM || !v || t.unseen > 4 || w.tuning.police === 0) return;
    if (this.nextBlock > 0 || Math.hypot(v.vx, v.vz) < 9) return;
    this.nextBlock = 0.5; // no luck: have another look in a moment
    // Drive the player's road ahead of the player: mostly straight on, sometimes betting on a turn.
    const roads = w.traffic!.roads, h = Math.atan2(v.vx, v.vz);
    let n = roads.nearest(v.x, v.z, h, 14);
    for (let run = 0; n && run < 190;) {
      const on: Link[] = n.next, d: number = n.d;
      if (!on.length) return;
      const straight = on.find((l) => roads.nodes[l.to].d === d);
      const link: Link = straight && w.rand() < 0.8 ? straight : on[Math.floor(w.rand() * on.length)];
      const to: LaneNode = roads.nodes[link.to];
      run += Math.hypot(to.x - n.x, to.z - n.z);
      n = to;
      if (run < 85 || Math.hypot(n.x - p.x, n.z - p.z) < 78 || n.next[0]?.junction !== -1) continue;
      if (this.block(n)) this.nextBlock = BLOCK_EVERY[t.level] / Math.max(0.5, w.tuning.police);
      return;
    }
  }
  /** Close the whole street at this lane, kerb to kerb. False if there's no room or nobody to do it. */
  private block(n: LaneNode): boolean {
    const w = this.w, C = w.city.file.cell, [dx, dz] = DIRS[n.d], ax = -dz, az = dx;
    const cx = Math.floor(n.x / C), cy = Math.floor(n.z / C);
    let a = 0, b = 0;
    while (a > -3 && w.city.code(cx + ax * (a - 1), cy + az * (a - 1)) === '#') a--;
    while (b < 3 && w.city.code(cx + ax * (b + 1), cy + az * (b + 1)) === '#') b++;
    const wide = (b - a + 1) * C, need = Math.max(1, Math.round(wide / 7.5));
    const free = this.units.filter((u) => u.reserve && !u.v.active);
    if (free.length < need) return false;
    const mid = ((a + b) / 2) * C, ox = (cx + 0.5) * C + ax * mid, oz = (cy + 0.5) * C + az * mid;
    if (w.live.some((o) => o.role !== 'sosta' && Math.hypot(o.x - ox, o.z - oz) < wide / 2 + 5)) return false;
    w.parking?.tow(ox, oz, wide / 2 + 3);
    for (let i = 0; i < need; i++) {
      const u = free[i], k = ((i + 0.5) / need - 0.5) * wide, x = ox + ax * k, z = oz + az * k;
      w.activate(u.v, x, z, Math.atan2(ax, az) + (w.rand() - 0.5) * 0.3 + (i % 2 ? Math.PI : 0));
      u.v.driven = true;
      u.v.ai = w.traffic!.newDriver(n);
      Object.assign(u, { crew: 2, officer: -1, block: true, direct: false, posted: 0 });
      const q = w.people!.spawn(x + dx * 2.4, z + dz * 2.4, 'agente'); // behind the car, which is where one keeps a car for
      if (q) { q.car = u.v.id; u.officer = q.id; }
    }
    return true;
  }
  private enter(u: Unit, n: LaneNode) {
    if (!this.w.traffic!.enter(u.v, n)) return false;
    Object.assign(u, { crew: u.v.spec.id === 'dazieri' ? 3 : 2, officer: -1, block: false, direct: false });
    return true;
  }

  // ---------------------------------------------------------------- at the wheel
  private toward = (n: LaneNode): Link => {
    const f = this.field;
    if (!f) return this.w.traffic!.wander(n);
    return n.next.reduce((a, b) => ((f[b.to] < 0 ? 1e6 : f[b.to]) < (f[a.to] < 0 ? 1e6 : f[a.to]) ? b : a));
  };

  control(v: Vehicle): Input {
    const w = this.w, u = this.unitOf(v), d = v.ai, p = w.player, t = this.wanted;
    if (!u || !d) return NO_INPUT;
    if (u.officer >= 0 || !this.free) { if (u.block) u.posted += DT; return { ...NO_INPUT, handbrake: true }; }
    if (t.level === 0) { u.block = u.direct = false; return w.traffic!.drive(v, d, 0, w.traffic!.wander); }
    const speed = Math.hypot(v.vx, v.vz), dist = Math.hypot(p.x - v.x, p.z - v.z);
    if (u.block) {
      u.posted += DT;
      if (dist > 20 && u.posted > 3 && (p.x - v.x) * p.vx + (p.z - v.z) * p.vz > 0) { u.block = false; w.traffic!.reroute(v, d); }
      return { ...NO_INPUT, handbrake: true };
    }
    const target = p.vehicle >= 0 ? w.vehicles[p.vehicle] : null, theirs = target ? Math.hypot(target.vx, target.vz) : 0;
    if ((w.tick + v.id) % 6 === 0) {
      const was = u.direct;
      u.direct = t.unseen < 1.5 && dist < 65 && w.sees(v.x, v.z, p.x, p.z, true);
      if (was && !u.direct) w.traffic!.reroute(v, d);
    }
    if (u.direct) {
      if (!target || theirs < 2) {
        if (dist < 9 + speed * 0.35) return { ...NO_INPUT, brake: speed > 0.8 ? 1 : 0, handbrake: speed <= 3 };
        d.blocked = 0;
        return w.traffic!.steerTo(v, d, p.x, p.z, Math.min(24, 6 + dist * 0.7), speed);
      }
      // alongside, then in: lead the target a little so the bumper finds the rear wheel
      const lead = Math.min(0.7, dist / 40);
      d.blocked = 0;
      return w.traffic!.steerTo(v, d, p.x + target.vx * lead, p.z + target.vz * lead, Math.min(v.spec.maxSpeed, theirs + 5 + t.level + dist * 0.4), speed);
    }
    return w.traffic!.drive(v, d, 19 + t.level * 2, this.toward);
  }

  private unit(u: Unit) {
    const w = this.w, v = u.v, p = w.player;
    if (u.crew === 0 || v.wreck > 0 || v.sinking > 0 || !v.ai) return;
    if (u.officer >= 0) {
      const q = w.peds[u.officer];
      if (!q.active || q.role !== 'agente') { u.crew--; u.officer = -1; }
      return;
    }
    if (this.wanted.level === 0) return;
    u.aim -= DT;
    // From level four the passenger leans out of the window. Terrible aim, excellent enthusiasm.
    if (this.wanted.level > SHOOT_FROM && u.aim <= 0 && this.wanted.unseen < 1 && Math.hypot(v.x - p.x, v.z - p.z) < 22 && w.sees(v.x, v.z, p.x, p.z)) {
      u.aim = 1.8 + w.rand() * 1.4;
      this.shoot(v.x, v.z, 0.25);
    }
    const target = p.vehicle >= 0 ? w.vehicles[p.vehicle] : null;
    const slow = !target || Math.hypot(target.vx, target.vz) < 2.5;
    if (slow && Math.hypot(v.vx, v.vz) < 3 && Math.hypot(v.x - p.x, v.z - p.z) < 15 && this.wanted.unseen < 2) {
      const at = w.doorOf(v);
      const q = at && w.people!.spawn(at[0], at[1], 'agente');
      if (q) { q.car = v.id; u.officer = q.id; w.events.push({ type: 'scende', vehicle: v.id }); }
    }
  }

  private shoot(x: number, z: number, odds: number) {
    const w = this.w, p = w.player, hit = w.rand() < odds, miss = hit ? 0 : 1.6;
    w.events.push({ type: 'sparo', x, z, tx: p.x + (w.rand() - 0.5) * 2 * miss, tz: p.z + (w.rand() - 0.5) * 2 * miss });
    w.scare(p.x, p.z, 26);
    if (!hit) return;
    if (p.vehicle >= 0) w.hurt(w.vehicles[p.vehicle], 0.025); else w.hurtPlayer(9, 'piombo');
  }

  // ---------------------------------------------------------------- on foot
  private officer(q: Ped) {
    const w = this.w, p = w.player, t = this.wanted;
    if (q.mode !== 'piedi') { q.grab = 0; return; }
    const car = q.car >= 0 ? w.vehicles[q.car] : null, usable = car && car.active && car.wreck === 0 && car.sinking === 0 && car.burning === 0 && p.vehicle !== car.id && car.ai;
    const dx = p.x - q.x, dz = p.z - q.z, d = Math.hypot(dx, dz) || 0.01;
    const target = p.vehicle >= 0 ? w.vehicles[p.vehicle] : null;
    const running = target && Math.hypot(target.vx, target.vz) > 6;
    const post = usable ? this.unitOf(car) : null;
    const waiting = post?.block && t.level > 0 && !(d > 20 && post.posted > 3 && dx * p.vx + dz * p.vz > 0) && post.posted < 40;
    if (usable && !waiting && (t.level === 0 || ((running || t.unseen > 3) && d > 14))) {
      const cx = car.x - q.x, cz = car.z - q.z, cd = Math.hypot(cx, cz);
      if (cd < car.spec.halfW + 1.3 || (cd > 25 && d > 90)) { q.active = false; const u = this.unitOf(car); if (u) u.officer = -1; w.traffic!.reroute(car, car.ai!); return; }
      w.people!.go(q, cx / cd, cz / cd, 5.5);
      return;
    }
    if (!usable && t.level === 0 && d > 60) { q.active = false; return; }
    if (t.level === 0) { w.people!.go(q, 0, 0, 0); return; }
    q.aim -= DT;
    const armed = t.level >= SHOOT_FROM, clear = w.tick % 6 === q.id % 6 ? (q.wait = w.sees(q.x, q.z, p.x, p.z) ? 1 : 0) : q.wait;
    if (armed && clear && d < 24 && d > 3 && q.aim <= 0 && t.unseen < 2) {
      q.aim = 0.9 + w.rand() * 0.8;
      this.shoot(q.x, q.z, Math.max(0.12, 0.75 - d * 0.018 - Math.hypot(p.vx, p.vz) * 0.02));
    }
    const near = target ? target.spec.halfW + 0.9 : 0.95;
    if (waiting && d > 13) w.people!.go(q, dx / d, dz / d, 0.01);
    else if (d > near) w.people!.go(q, dx / d, dz / d, armed && clear && d < 11 && target ? 0 : 6.4);
    else w.people!.go(q, dx / d, dz / d, 0.01);
  }

  /** A hand on the collar, long enough to read you the form. */
  private arrest() {
    const w = this.w, p = w.player;
    const target = p.vehicle >= 0 ? w.vehicles[p.vehicle] : null;
    const catchable = this.wanted.level > 0 && p.mode !== 'ruzzola' && p.mode !== 'annega' && (!target || Math.hypot(target.vx, target.vz) < 1.8);
    let held = false;
    if (catchable) for (const q of w.peds) {
      if (!q.active || q.role !== 'agente' || q.mode !== 'piedi') continue;
      const reach = target ? target.spec.halfL + 1.1 : 1.35;
      if (Math.hypot(q.x - p.x, q.z - p.z) < reach) held = true;
    }
    this.custody = held ? this.custody + DT : Math.max(0, this.custody - DT * 2);
    if (this.custody > (target ? 1.5 : 0.8)) w.finish('fermo', 'arresto');
  }
  get grip() { return Math.min(1, this.custody / 0.8); }
}
