import { DT } from './constants';
import type { Ped } from './people';
import { circleVsRect, clamp, wrapAngle, type Vehicle, type World } from './world';

/** The catalogue of Bortolo, "Caccia & Pesca". Names and habits are ours; any resemblance to working firearms is a compliment. */
export type WeaponId = 'zanzara' | 'macinino' | 'nonno' | 'grappa';
export interface WeaponSpec {
  id: WeaponId; name: string; price: number; /** Rounds in the box, and the most you can carry. */ box: number; max: number;
  every: number; range: number; /** Half angle it finds a target in, on foot. */ cone: number; hurt: number; pellets: number; spread: number; car: number;
  /** Can be used one-handed out of a window. */ window: boolean; auto: boolean;
}
export const WEAPONS: Record<WeaponId, WeaponSpec> = {
  zanzara: { id: 'zanzara', name: 'Zanzara', price: 300, box: 24, max: 96, every: 0.3, range: 24, cone: 0.5, hurt: 32, pellets: 1, spread: 0.02, car: 0.03, window: true, auto: false },
  macinino: { id: 'macinino', name: 'Macinino', price: 900, box: 90, max: 360, every: 0.09, range: 21, cone: 0.45, hurt: 15, pellets: 1, spread: 0.09, car: 0.018, window: true, auto: true },
  nonno: { id: 'nonno', name: 'Doppietta del nonno', price: 1200, box: 12, max: 48, every: 0.85, range: 13, cone: 0.55, hurt: 22, pellets: 6, spread: 0.17, car: 0.035, window: false, auto: false },
  grappa: { id: 'grappa', name: 'Grappa della zia', price: 700, box: 4, max: 16, every: 0.9, range: 15, cone: 0.6, hurt: 0, pellets: 0, spread: 0, car: 0, window: false, auto: false },
};
export const WEAPON_IDS = Object.keys(WEAPONS) as WeaponId[];

export interface Fire { x: number; z: number; t: number }
export interface Bottle { x: number; z: number; tx: number; tz: number; sx: number; sz: number; t: number; time: number }
export interface Pickup { id: number; weapon: WeaponId; x: number; z: number; n: number; /** 0 = lying in the street, free. */ price: number; t: number }
export interface Target { x: number; z: number; ped: Ped | null; car: Vehicle | null }
export type Pockets = Partial<Record<WeaponId, number>>;

export const FIRE_RADIUS = 2.6, FIRE_TIME = 7;
const MARKET = 2.3; // metres between one box and the next on Bortolo's stall
const REACH = 1.5;

/** What the player carries, what lies around, and what is currently burning. */
export class Arsenal {
  ammo: Pockets = {};
  held: WeaponId | null = null;
  fires: Fire[] = [];
  bottles: Bottle[] = [];
  drops: Pickup[] = [];
  /** Seconds since the last shot, for whoever draws the arm. */
  since = 9;
  private wait = 0;
  private eager = 0;
  private prevFire = false;
  private prevNext = false;
  private noise = 0;
  private nextId = 100;

  constructor(private w: World) {}

  /** Bortolo's boxes: next to any place called `armeria...`. */
  stalls(): Pickup[] {
    return this.w.city.file.places.filter((p) => p.id.startsWith('armeria')).flatMap((p, k) => {
      const q = this.w.city.place(p.id), rx = -Math.cos(q.h), rz = Math.sin(q.h);
      return WEAPON_IDS.map((weapon, i) => ({ id: k * 10 + i, weapon, x: q.x + rx * (i - 1.5) * MARKET, z: q.z + rz * (i - 1.5) * MARKET, n: WEAPONS[weapon].box, price: WEAPONS[weapon].price, t: 0 }));
    });
  }
  /** The box within arm's reach, if any. */
  offer(): Pickup | null {
    const p = this.w.player;
    if (p.mode !== 'piedi') return null;
    return this.stalls().find((q) => Math.hypot(q.x - p.x, q.z - p.z) < REACH * 0.8) ?? null;
  }
  full(id: WeaponId) { return (this.ammo[id] ?? 0) >= WEAPONS[id].max; }

  /** The action key at the stall. True if it was about shopping. */
  buy(): boolean {
    const q = this.offer(), w = this.w;
    if (!q) return false;
    if (this.full(q.weapon)) w.events.push({ type: 'armeria', weapon: q.weapon, ok: false, why: 'pieno' });
    else if (w.purse.money < q.price) w.events.push({ type: 'armeria', weapon: q.weapon, ok: false, why: 'soldi' });
    else {
      w.purse.money -= q.price;
      this.give(q.weapon, q.n);
      w.events.push({ type: 'soldi', amount: -q.price, x: q.x, z: q.z }, { type: 'armeria', weapon: q.weapon, ok: true });
    }
    return true;
  }
  give(id: WeaponId, n = WEAPONS[id].box) { this.ammo[id] = Math.min(WEAPONS[id].max, (this.ammo[id] ?? 0) + n); this.held = id; }
  /** Impounded, itemised, and shared out among the officers. */
  strip() { this.ammo = {}; this.held = null; }
  drop(x: number, z: number, weapon: WeaponId, n: number) {
    if (this.drops.length > 11) this.drops.shift();
    this.drops.push({ id: this.nextId++, weapon, x, z, n, price: 0, t: 0 });
  }
  private next() {
    const owned = WEAPON_IDS.filter((id) => (this.ammo[id] ?? 0) > 0), i = this.held ? owned.indexOf(this.held) : -1;
    this.held = owned[i + 1] ?? null; // the last one wraps round to bare hands
  }

  /** What a shot fired now would go for: officers first, then whoever is closest to where you are looking. */
  aim(): Target | null {
    const w = this.w, p = w.player, id = this.held;
    if (!id || (p.mode !== 'piedi' && p.mode !== 'guida')) return null;
    const s = WEAPONS[id], driving = p.mode === 'guida';
    if (driving && !s.window) return null;
    let best: Target | null = null, bs = Infinity;
    const look = (x: number, z: number, bias: number, ped: Ped | null, car: Vehicle | null) => {
      const d = Math.hypot(x - p.x, z - p.z);
      if (d > s.range || d < 0.3) return;
      const off = Math.abs(wrapAngle(Math.atan2(x - p.x, z - p.z) - p.h));
      if (!driving && off > s.cone && d > 1.6) return;
      const score = d + off * (driving ? 3 : 14) + bias;
      if (score >= bs || !w.sees(p.x, p.z, x, z)) return;
      bs = score; best = { x, z, ped, car };
    };
    const hunted = (w.police?.wanted.level ?? 0) > 0, prey = w.missions.prey();
    for (const q of w.peds) if (q.active && q.mode !== 'steso' && q.hp > 0) look(q.x, q.z, q.role === 'agente' && hunted ? -9 : driving ? 6 : 0, q, null);
    for (const v of w.live) {
      if (v.id === p.vehicle || v.wreck > 0 || v.sinking > 0) continue;
      const wanted = v.id === prey;
      if (wanted || (v.spec.police && v.ai && hunted)) look(v.x, v.z, wanted ? -14 : -3, null, v);
    }
    return best;
  }

  step(fire: boolean, next: boolean) {
    const w = this.w, p = w.player, free = p.mode === 'piedi' || p.mode === 'guida';
    this.wait = Math.max(0, this.wait - DT); this.noise = Math.max(0, this.noise - DT); this.since += DT;
    if (next && !this.prevNext && free) this.next();
    this.prevNext = next;
    // a click that comes slightly too early still counts: fast fingers shouldn't be punished
    this.eager = fire && !this.prevFire ? 0.35 : Math.max(0, this.eager - DT);
    const pull = this.eager > 0 || (fire && this.held !== null && WEAPONS[this.held].auto);
    this.prevFire = fire;
    if (pull && free && this.held && this.wait <= 0 && !w.service) this.shoot(this.held);
    this.flights();
    this.burn();
    if (p.mode === 'piedi') this.drops = this.drops.filter((q) => {
      if (Math.hypot(q.x - p.x, q.z - p.z) > REACH || this.full(q.weapon)) return true;
      const armed = this.held;
      this.give(q.weapon, q.n);
      if (armed) this.held = armed; // picking something up is not a reason to put away what you're using
      w.events.push({ type: 'raccolta', weapon: q.weapon, n: q.n });
      return false;
    });
    for (const q of this.drops) q.t += DT;
    this.drops = this.drops.filter((q) => q.t < 60);
  }

  private shoot(id: WeaponId) {
    const w = this.w, p = w.player, s = WEAPONS[id], driving = p.mode === 'guida';
    if ((driving && !s.window) || !this.ammo[id]) return;
    const t = this.aim();
    this.wait = s.every; this.since = this.eager = 0;
    this.ammo[id]!--;
    const h = t ? Math.atan2(t.x - p.x, t.z - p.z) : p.h;
    if (!driving) p.h = h;
    // Letting everyone know. Automatic fire counts as one speech, not ninety.
    if (this.noise <= 0) { this.noise = 1.2; w.crime(id === 'grappa' ? 14 : 9, p.x, p.z); }
    w.scare(p.x, p.z, id === 'grappa' ? 14 : 28);
    if (id === 'grappa') {
      const d = t ? clamp(Math.hypot(t.x - p.x, t.z - p.z), 4, s.range) : 10;
      this.bottles.push({ x: p.x, z: p.z, sx: p.x, sz: p.z, tx: p.x + Math.sin(h) * d, tz: p.z + Math.cos(h) * d, t: 0, time: 0.35 + d * 0.035 });
      w.events.push({ type: 'lancio', x: p.x, z: p.z });
    } else for (let i = 0; i < s.pellets; i++) {
      // the first pellet goes where you wanted it; the others have ideas
      const spread = driving ? s.spread + 0.05 : s.spread;
      this.pellet(id, h + (i || s.auto || driving ? (w.rand() - 0.5) * 2 * spread : 0), i === 0);
    }
    if (!this.ammo[id]) { delete this.ammo[id]; this.next(); }
  }

  /** Straight line until it meets somebody, something, or the end of its ambitions. */
  private pellet(id: WeaponId, h: number, loud: boolean) {
    const w = this.w, p = w.player, s = WEAPONS[id], dx = Math.sin(h), dz = Math.cos(h);
    let d = 0.6, ped: Ped | null = null, car: Vehicle | null = null, x = p.x, z = p.z;
    for (; d < s.range; d += 0.35) {
      x = p.x + dx * d; z = p.z + dz * d;
      ped = w.peds.find((q) => q.active && q.mode !== 'steso' && Math.abs(q.x - x) < 0.6 && Math.abs(q.z - z) < 0.6) ?? null;
      if (ped) break;
      car = w.live.find((v) => v.id !== p.vehicle && Math.abs(v.x - x) < 3.2 && Math.abs(v.z - z) < 3.2 && v.sinking === 0 && circleVsRect(x, z, 0.1, carBox(v))) ?? null;
      if (car || w.solid(x, z)) break;
    }
    w.events.push({ type: 'sparo', x: p.x + dx * 0.7, z: p.z + dz * 0.7, tx: x, tz: z, weapon: id, loud });
    if (ped) this.wound(ped, s.hurt * (id === 'nonno' ? clamp(1.4 - d / s.range, 0.5, 1) : 1), dx, dz, id === 'nonno' ? 7 : 3.5);
    else if (car) {
      car.shot = w.tick;
      if (!car.spec.police && car.ai) car.ai.fear = 8;
      w.hurt(car, s.car);
      if (car.spec.police && loud && this.noise > 1.1) w.crime(12, x, z);
    }
  }
  private wound(q: Ped, amount: number, dx: number, dz: number, push: number) {
    const w = this.w;
    w.people!.hurt(q, amount, w.player.x, w.player.z, true, false, 0.35);
    if (q.hp <= 0 && q.mode !== 'steso') {
      q.mode = 'ruzzola'; q.timer = 0.45; q.vx = dx * push; q.vz = dz * push; q.grab = 0;
    } else { q.aim = Math.max(q.aim, 0.35); q.vx += dx; q.vz += dz; }
    w.events.push({ type: 'grido', x: q.x, z: q.z, voice: q.look });
  }

  private flights() {
    const w = this.w;
    this.bottles = this.bottles.filter((b) => {
      b.t += DT;
      const k = Math.min(1, b.t / b.time), x = b.sx + (b.tx - b.sx) * k, z = b.sz + (b.tz - b.sz) * k;
      const wall = k > 0.15 && w.solid(x, z);
      if (!wall) { b.x = x; b.z = z; }
      if (k < 1 && !wall) return true;
      if (w.city.codeAt(b.x, b.z) === '~') w.events.push({ type: 'tuffo', x: b.x, z: b.z });
      else { if (this.fires.length > 9) this.fires.shift(); this.fires.push({ x: b.x, z: b.z, t: 0 }); w.events.push({ type: 'rogo', x: b.x, z: b.z }); }
      return false;
    });
  }
  private burn() {
    const w = this.w, p = w.player;
    for (const f of this.fires) {
      f.t += DT;
      if (w.tick % 10) continue; // six bites a second
      const near = (x: number, z: number, extra = 0) => Math.hypot(x - f.x, z - f.z) < FIRE_RADIUS + extra;
      for (const q of w.peds) if (q.active && q.mode !== 'steso' && near(q.x, q.z)) {
        w.people!.hurt(q, 12, f.x, f.z, true, false, 0.3);
        if (q.hp <= 0) { q.mode = 'ruzzola'; q.timer = 0.4; q.vx = q.vz = 0; } else if (q.role === 'civile') { q.fear = 8; q.from = [f.x, f.z]; }
      }
      for (const v of w.live) if (near(v.x, v.z, 0.8) && v.wreck === 0) { v.shot = w.tick; w.hurt(v, 0.055); }
      if (p.vehicle < 0 && near(p.x, p.z)) w.hurtPlayer(5, 'esplosione');
    }
    this.fires = this.fires.filter((f) => f.t < FIRE_TIME);
  }
}
const box = { x: 0, z: 0, h: 0, w: 0, l: 0 };
const carBox = (v: Vehicle) => Object.assign(box, { x: v.x, z: v.z, h: v.h, w: v.spec.halfW, l: v.spec.halfL });
