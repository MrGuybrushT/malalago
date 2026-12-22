import { BAY, buildCity, GROUND, PROP, type Box, type City, type CityMapFile, type Garage, type PropKind } from './citymap';
import { DT } from './constants';
import { lampAt } from './lights';
import { Missions, type Failure } from './missions';
import { Parking } from './parking';
import { People, type Ped } from './people';
import { Police } from './police';
import { mulberry32 } from './rng';
import type { Dir } from './roads';
import { Traffic, type Driver } from './traffic';
import { PAINTS, VEHICLES, type VehicleSpec } from './vehicles';
import { Arsenal, type WeaponId } from './weapons';

/**
 * The whole simulation. Pure and deterministic: no DOM, no Three.js, no clock, no Math.random.
 * Heading h: forward = (sin h, cos h), right = (-cos h, sin h). Positive spin turns left.
 */
export interface Input {
  throttle: number; // 0..1
  brake: number; // 0..1
  steer: number; // -1..1, + = right
  handbrake: boolean; // on foot: a slap
  moveX: number; // on foot, world axes
  moveZ: number;
  run: boolean;
  action: boolean; // get in / get out
  reset: boolean;
  horn: boolean;
  fire: boolean;
  next: boolean; // another weapon
}

export const NO_INPUT: Input = {
  throttle: 0, brake: 0, steer: 0, handbrake: false, moveX: 0, moveZ: 0, run: false, action: false, reset: false, horn: false, fire: false, next: false,
};

export interface Vehicle {
  id: number;
  spec: VehicleSpec;
  color: string;
  x: number; z: number; h: number;
  vx: number; vz: number;
  yaw: number; // from steering
  spin: number; // from collisions, decays
  steer: number;
  throttle: number;
  braking: boolean;
  drift: number; // seconds spent sliding, 0 = gripping
  slip: number; // rad
  driven: boolean;
  /** Whoever is driving when it isn't the player. */
  ai: Driver | null;
  /** 'fisso' is parked on the map; the others come and go with the crowd. */
  role: 'fisso' | 'traffico' | 'polizia' | 'missione' | 'sosta';
  active: boolean;
  /** The player already stole it once: no need to be offended again. */
  hot: boolean;
  /** Last tick the player was at the wheel. */
  touched: number;
  /** Last tick the player put a hole in it. */
  shot: number;
  handbrake: boolean;
  sinking: number; // seconds since it hit the water, 0 = dry
  hit: number; // impact intensity 0..1, decays (for effects)
  damage: number; // 0 = showroom, 1 = on fire
  burning: number; // seconds since it caught fire, 0 = not burning
  wreck: number; // seconds since it blew up, 0 = still a car
  generation: number; // bumped every time it is made new again, so the renderer knows to un-dent it
  home: { x: number; z: number; h: number };
}

export type PersonMode = 'piedi' | 'sale' | 'guida' | 'ruzzola' | 'annega' | 'steso' | 'fermo';
export interface Person {
  x: number; z: number; h: number;
  vx: number; vz: number;
  mode: PersonMode;
  timer: number;
  vehicle: number; // index, -1 = none
}

/** A visit to the bodyshop: shutter down, a quarter of a personality change, shutter up. */
export interface Service { garage: number; vehicle: number; t: number; color: string; x: number; z: number; h: number; done: boolean }
export type Cause = 'piombo' | 'investito' | 'esplosione' | 'arresto';
export interface Player extends Person { health: number; /** Seconds left of the slap. */ punch: number; hurtAt: number }

export interface Prop {
  kind: PropKind;
  x: number; z: number; h: number;
  y: number;
  vx: number; vy: number; vz: number;
  spin: number;
  tilt: number;
  loose: boolean;
  resting: boolean;
}

export type SimEvent =
  | { type: 'urto'; x: number; z: number; power: number; vehicle: number }
  | { type: 'oggetto'; x: number; z: number; kind: PropKind; power: number; mine: boolean }
  /** Bodywork damage in vehicle axes: contact point (right, forward), push direction, strength. */
  | { type: 'danno'; vehicle: number; r: number; f: number; dr: number; df: number; power: number }
  | { type: 'incendio'; vehicle: number }
  | { type: 'esplosione'; vehicle: number; x: number; z: number }
  | { type: 'tuffo'; x: number; z: number }
  | { type: 'sale' | 'scende'; vehicle: number }
  | { type: 'investito'; x: number; z: number; power: number; voice: number }
  | { type: 'grido'; x: number; z: number; voice: number }
  | { type: 'gesso'; x: number; z: number; h: number }
  | { type: 'clacson'; x: number; z: number; long: number }
  | { type: 'pugno'; hit: boolean }
  /** `weapon` when it's one of ours, nothing when it's standard issue. */
  | { type: 'sparo'; x: number; z: number; tx: number; tz: number; weapon?: WeaponId; loud?: boolean }
  | { type: 'lancio'; x: number; z: number }
  | { type: 'rogo'; x: number; z: number }
  | { type: 'raccolta'; weapon: WeaponId; n: number }
  | { type: 'armeria'; weapon: WeaponId; ok: boolean; why?: 'soldi' | 'pieno' }
  | { type: 'ferito'; amount: number }
  | { type: 'ricercato'; level: number; up: boolean; why?: 'rosso' }
  /** At the bodyshop: shutter down, paint on, shutter up. */
  | { type: 'saracinesca'; garage: number; down: boolean }
  | { type: 'vernice'; vehicle: number; color: string; hunted: boolean }
  /** The player's evening ends here. */
  | { type: 'fine'; how: 'steso' | 'fermo'; cause: Cause }
  | { type: 'ritorno' }
  /** Somebody met the player's bumper (or worse) for the first and last time that counts. */
  | { type: 'colpito'; who: 'vecchietta' | 'passante' | 'agente'; car: boolean; x: number; z: number }
  /** ...and will not be getting up. By any means. */
  | { type: 'steso'; who: 'vecchietta' | 'passante' | 'agente' }
  | { type: 'soldi'; amount: number; x: number; z: number }
  /** Lete looked at your wallet and shook his head. */
  | { type: 'respinto'; price: number }
  /** What the evening cost. `saved`: the lawyer earned his fee. */
  | { type: 'conto'; how: 'steso' | 'fermo'; amount: number; saved: boolean }
  | { type: 'avvocato'; fee: number }
  | { type: 'pacco'; x: number; z: number }
  | { type: 'missione'; what: 'inizio' | 'tappa' | 'riuscita' | 'fallita'; title: string; reward: number; why?: Failure; /** Only when it went well. */ id?: string };

/** Cash and reputation. The multiplier applies to every crime, and dies with you. */
export interface Purse { money: number; mult: number }
/** What Lete wants: the paint, plus a little something per stamp he has never seen. */
export const PAINT_PRICE = 200, PER_STAMP = 100, LAWYER_FEE = 400;
const FARES: Partial<Record<PropKind, number>> = { lampione: 20, semaforo: 20, telefono: 30, idrante: 15, lapide: 25 };

/** Live multipliers for the tuning panel. All 1 = the catalogue as written. */
export interface Tuning { maxSpeed: number; engine: number; brake: number; steer: number; grip: number; drift: number; slide: number; damage: number; traffic: number; people: number; police: number }
export const DEFAULT_TUNING: Tuning = { maxSpeed: 1, engine: 1, brake: 1, steer: 1, grip: 1, drift: 1, slide: 1, damage: 1, traffic: 1, people: 1, police: 1 };

export const PERSON = { r: 0.38, walk: 5.1, run: 10.2, accel: 16, enterReach: 1.9, tumble: 0.85 };

export const FUSE = 4; // seconds between catching fire and regretting it
const BLAST_RADIUS = 9;
const WRECK_TIME = 20;
/** Seconds behind the shutter. */
export const SERVICE_TIME = 3;
const TRUCE = 7;
/** Seconds the closing card stays up. */
export const CURTAIN = 4.5;

const HANDBRAKE_GRIP = 0.9;
const MAX_SLIP = 0.62;
const MAX_SLIP_HANDBRAKE = 0.9;
const STEER_SPEED = 9;
const STEER_RETURN = 13;

export const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);
export const wrapAngle = (a: number) => {
  while (a > Math.PI) a -= 2 * Math.PI;
  while (a < -Math.PI) a += 2 * Math.PI;
  return a;
};

interface Contact { nx: number; nz: number; depth: number; px: number; pz: number }
export const contact: Contact = { nx: 0, nz: 0, depth: 0, px: 0, pz: 0 };

/** Oriented rectangle: centre, heading, half width (right axis), half length (forward axis). */
interface Rect { x: number; z: number; h: number; w: number; l: number }
const rectA: Rect = { x: 0, z: 0, h: 0, w: 0, l: 0 };
const rectB: Rect = { x: 0, z: 0, h: 0, w: 0, l: 0 };

function corners(r: Rect): [number, number][] {
  const fx = Math.sin(r.h), fz = Math.cos(r.h);
  const out: [number, number][] = [];
  for (const sf of [-1, 1]) for (const sr of [-1, 1]) out.push([r.x + fx * r.l * sf - fz * r.w * sr, r.z + fz * r.l * sf + fx * r.w * sr]);
  return out;
}
const insideRect = (r: Rect, x: number, z: number) => {
  const fx = Math.sin(r.h), fz = Math.cos(r.h);
  const dx = x - r.x, dz = z - r.z;
  return Math.abs(dx * fx + dz * fz) <= r.l + 1e-6 && Math.abs(-dx * fz + dz * fx) <= r.w + 1e-6;
};

/** Separating-axis test. Fills `contact` with the normal pushing A away from B. */
function rectVsRect(a: Rect, b: Rect): boolean {
  let best = Infinity, nx = 0, nz = 0;
  const dx = a.x - b.x, dz = a.z - b.z;
  const afx = Math.sin(a.h), afz = Math.cos(a.h), bfx = Math.sin(b.h), bfz = Math.cos(b.h);
  for (const [ax, az] of [[afx, afz], [-afz, afx], [bfx, bfz], [-bfz, bfx]]) {
    const ra = a.l * Math.abs(ax * afx + az * afz) + a.w * Math.abs(-ax * afz + az * afx);
    const rb = b.l * Math.abs(ax * bfx + az * bfz) + b.w * Math.abs(-ax * bfz + az * bfx);
    const d = dx * ax + dz * az;
    const overlap = ra + rb - Math.abs(d);
    if (overlap <= 0) return false;
    if (overlap < best) {
      best = overlap;
      const s = d < 0 ? -1 : 1;
      nx = ax * s; nz = az * s;
    }
  }
  let px = 0, pz = 0, n = 0;
  for (const [x, z] of corners(a)) if (insideRect(b, x, z)) { px += x; pz += z; n++; }
  for (const [x, z] of corners(b)) if (insideRect(a, x, z)) { px += x; pz += z; n++; }
  if (n === 0) { px = (a.x + b.x) / 2; pz = (a.z + b.z) / 2; n = 1; }
  contact.nx = nx; contact.nz = nz; contact.depth = best; contact.px = px / n; contact.pz = pz / n;
  return true;
}

/** Circle against rectangle. Normal pushes the CIRCLE out. */
export function circleVsRect(cx: number, cz: number, r: number, b: Rect): boolean {
  const fx = Math.sin(b.h), fz = Math.cos(b.h);
  const dx = cx - b.x, dz = cz - b.z;
  const lf = dx * fx + dz * fz, lr = -dx * fz + dz * fx;
  const qf = clamp(lf, -b.l, b.l), qr = clamp(lr, -b.w, b.w);
  let ef = lf - qf, er = lr - qr;
  const d = Math.hypot(ef, er);
  if (d >= r) return false;
  let depth: number;
  if (d > 1e-6) { ef /= d; er /= d; depth = r - d; }
  else if (b.l - Math.abs(lf) < b.w - Math.abs(lr)) { ef = lf < 0 ? -1 : 1; er = 0; depth = r + b.l - Math.abs(lf); }
  else { ef = 0; er = lr < 0 ? -1 : 1; depth = r + b.w - Math.abs(lr); }
  contact.nx = fx * ef - fz * er; contact.nz = fz * ef + fx * er;
  contact.depth = depth;
  contact.px = b.x + fx * qf - fz * qr; contact.pz = b.z + fz * qf + fx * qr;
  return true;
}

const boxRect = (b: Box, out: Rect) => {
  out.x = (b.x0 + b.x1) / 2; out.z = (b.z0 + b.z1) / 2; out.h = 0; out.w = (b.x1 - b.x0) / 2; out.l = (b.z1 - b.z0) / 2;
  return out;
};
export const carRect = (v: Vehicle, out: Rect = rectB) => {
  out.x = v.x; out.z = v.z; out.h = v.h; out.w = v.spec.halfW; out.l = v.spec.halfL;
  return out;
};
const inertia = (s: VehicleSpec) => (s.mass * (s.halfL * s.halfL + s.halfW * s.halfW) * 4) / 12;

export class World {
  readonly city: City;
  readonly vehicles: Vehicle[] = [];
  readonly props: Prop[] = [];
  readonly player: Player;
  readonly peds: Ped[] = [];
  /** Vehicles that exist right now. `vehicles` also holds the ones waiting in the wings. */
  live: Vehicle[] = [];
  readonly traffic: Traffic | null = null;
  readonly people: People | null = null;
  readonly police: Police | null = null;
  readonly parking: Parking | null = null;
  /** The car being seen to at the bodyshop, if any. */
  service: Service | null = null;
  readonly purse: Purse = { money: 300, mult: 1 };
  readonly missions = new Missions(this);
  readonly arms = new Arsenal(this);
  /** Under arrest: what a good lawyer asks, and what you lose without one. */
  bail: { fee: number; loss: number; paid: boolean } | null = null;
  /** Fill the streets in one go instead of trickling people in from the edges. */
  opening = true;
  /** The only dice in the simulation. Seeded: same map, same input, same mess. */
  readonly rand: () => number;
  tuning: Tuning = { ...DEFAULT_TUNING };
  tick = 0;
  /** What happened during the last step. Consumers read it, nobody writes back. */
  events: SimEvent[] = [];
  private prevAction = false;
  private prevReset = false;
  private prevSlap = false;
  private lastLit = -1;
  /** Seconds left in which nobody connects your new colour with your old one. */
  private truce = 0;
  /** Garage just used: drive out before asking for another colour. */
  private served = -1;
  private propGrid = new Map<number, number[]>();
  /** Cell each prop is filed under: it can be shoved into the next one between two steps. */
  private propAt: number[] = [];

  /** `crowd` false: an empty city, for physics tests and photographs. */
  constructor(map: CityMapFile, { crowd = true } = {}) {
    this.city = buildCity(map);
    this.rand = mulberry32(map.seed ^ 0x9e3779b9);
    for (const s of map.vehicles) {
      const spec = VEHICLES[s.type];
      if (!spec) throw new Error(`veicolo "${s.type}" non in catalogo`);
      const p = this.city.place(s.place), v = this.addVehicle(spec, s.color ?? '#cccccc', 'fisso');
      Object.assign(v, { x: p.x, z: p.z, h: p.h, active: true, damage: s.damage ?? 0, home: { x: p.x, z: p.z, h: p.h } });
    }
    this.live = this.vehicles.filter((v) => v.active);
    this.city.props.forEach((p, i) => {
      this.props.push({ ...p, y: 0, vx: 0, vy: 0, vz: 0, spin: 0, tilt: 0, loose: false, resting: true });
      this.indexProp(i);
    });
    const s = this.city.place(map.playerStart);
    this.player = { x: s.x, z: s.z, h: s.h, vx: 0, vz: 0, mode: 'piedi', timer: 0, vehicle: -1, health: 100, punch: 0, hurtAt: -1e9 };
    if (crowd) {
      this.traffic = new Traffic(this);
      this.people = new People(this);
      this.police = new Police(this);
      this.parking = new Parking(this);
    }
  }

  addVehicle(spec: VehicleSpec, color: string, role: Vehicle['role']): Vehicle {
    const v: Vehicle = {
      id: this.vehicles.length, spec, color, x: -1000, z: -1000, h: 0, vx: 0, vz: 0, yaw: 0, spin: 0, steer: 0,
      throttle: 0, braking: false, drift: 0, slip: 0, driven: false, sinking: 0, hit: 0,
      damage: 0, burning: 0, wreck: 0, generation: 0, home: { x: 0, z: 0, h: 0 },
      ai: null, role, active: false, hot: false, touched: -1e9, shot: -1e9, handbrake: false,
    };
    this.vehicles.push(v);
    return v;
  }
  /** Bring a pooled vehicle on stage, fresh from the factory. */
  activate(v: Vehicle, x: number, z: number, h: number) {
    v.damage = v.burning = v.wreck = 0;
    v.generation++;
    v.active = true; v.hot = false; v.touched = v.shot = -1e9;
    this.parkAt(v, x, z, h);
    this.live = this.vehicles.filter((o) => o.active);
  }
  retire(v: Vehicle) {
    this.traffic?.release(v);
    v.active = v.driven = false;
    v.ai = null;
    this.parkAt(v, -1000, -1000, 0);
    this.live = this.vehicles.filter((o) => o.active);
  }

  get driving(): Vehicle | null {
    return this.player.mode === 'guida' ? this.vehicles[this.player.vehicle] : null;
  }

  step(input: Input): void {
    this.events = [];
    this.tick++;
    const action = input.action && !this.prevAction;
    const reset = input.reset && !this.prevReset;
    this.prevAction = input.action;
    this.prevReset = input.reset;

    if (action && this.player.mode === 'fermo') this.callLawyer();
    else if (action && !this.missions.answer() && !this.arms.buy()) this.toggleVehicle();
    if (reset) this.recover();
    // on foot the big key does whatever your hands are holding
    const armed = this.arms.held !== null;
    this.slap((input.handbrake || input.fire) && !armed);

    if (this.traffic && this.people) {
      this.traffic.populate();
      this.people.populate();
      this.parking!.populate();
      this.opening = false;
      this.traffic.expire();
    }
    for (const v of this.live) this.stepVehicle(v, v.id === this.player.vehicle ? (v.driven ? input : NO_INPUT) : this.autopilot(v));
    // Two passes settle a car wedged between a wall and another car without visible jitter.
    for (let i = 0; i < 2; i++) {
      this.collideVehicles();
      for (const v of this.live) this.collideStatic(v);
    }
    for (const v of this.live) this.collideProps(v);
    for (const v of this.live) this.burn(v);
    this.stepProps();
    this.stepPlayer(input);
    if (this.people) this.arms.step(input.fire || (armed && input.handbrake && this.player.mode === 'piedi'), input.next);
    for (const q of this.peds) if (q.active) this.people!.step(q);
    this.bodyshop();
    this.watchLights();
    this.police?.step();
    this.missions.step();
  }

  // ---------------------------------------------------------------- money
  /** Crime pays: base fare times reputation. */
  earn(base: number, x: number, z: number) {
    const amount = base * this.purse.mult;
    this.purse.money += amount;
    this.events.push({ type: 'soldi', amount, x, z });
  }
  /** What the next coat of paint costs. On a job, the client pays. */
  get paintPrice() { return this.missions.current?.goal.do === 'vernicia' ? 0 : PAINT_PRICE + PER_STAMP * (this.police?.wanted.level ?? 0); }
  private callLawyer() {
    const b = this.bail;
    if (!b || b.paid || this.purse.money < b.fee || this.player.timer > CURTAIN - 0.7) return; // whoever is hammering the key to run away hasn't read the card yet
    b.paid = true;
    this.purse.money -= b.fee;
    this.player.timer = Math.min(this.player.timer, 2.2);
    this.events.push({ type: 'avvocato', fee: b.fee });
  }
  /** Hospital: a fifth of what you carry. Station: half, unless somebody in a good suit walks in. Reputation goes either way. */
  private settle(how: 'steso' | 'fermo') {
    const saved = this.bail?.paid ?? false, amount = saved ? 0 : how === 'fermo' ? this.bail?.loss ?? 0 : Math.min(2000, Math.round(this.purse.money * 0.2));
    this.purse.money -= amount;
    if (!saved) this.purse.mult = 1;
    if (how === 'fermo' && !saved) this.arms.strip();
    this.bail = null;
    this.events.push({ type: 'conto', how, amount, saved });
  }

  /** Drive in, stop, lose your past. */
  private bodyshop() {
    const p = this.player, s = this.service;
    this.truce = Math.max(0, this.truce - DT);
    if (s) {
      const v = this.vehicles[s.vehicle], g = this.city.garages[s.garage];
      s.t += DT;
      // the floor is a turntable: nobody has to reverse out into the traffic
      const k = clamp(s.t / SERVICE_TIME, 0, 1), e = k * k * (3 - 2 * k), slide = Math.min(1, s.t / 0.5);
      this.parkAt(v, s.x + (g.x - s.x) * slide, s.z + (g.z - s.z) * slide, wrapAngle(s.h + wrapAngle(g.h + Math.PI - s.h) * e));
      p.x = v.x; p.z = v.z; p.vx = p.vz = 0;
      if (!s.done && s.t > SERVICE_TIME * 0.6) {
        s.done = true;
        v.color = s.color;
        v.damage = v.burning = 0;
        v.generation++;
        const hunted = (this.police?.wanted.level ?? 0) > 0;
        this.police?.clear();
        this.events.push({ type: 'vernice', vehicle: v.id, color: s.color, hunted });
      }
      if (s.t < SERVICE_TIME) return;
      this.service = null;
      this.served = s.garage;
      this.truce = TRUCE;
      this.setShutter(g, false);
      this.events.push({ type: 'saracinesca', garage: s.garage, down: false });
      return;
    }
    const v = this.driving;
    if (this.served >= 0) { const g = this.city.garages[this.served]; if (Math.hypot(p.x - g.x, p.z - g.z) > 9) this.served = -1; }
    if (!v || v.sinking > 0 || v.wreck > 0 || Math.hypot(v.vx, v.vz) > 3.5) return;
    this.city.garages.forEach((g, i) => {
      if (i === this.served || Math.abs(v.x - g.x) > 6 || Math.abs(v.z - g.z) > 6) return;
      if (!corners(carRect(v)).every(([x, z]) => x > g.area.x0 - 0.3 && x < g.area.x1 + 0.3 && z > g.area.z0 - 0.3 && z < g.area.z1 + 0.3)) return;
      const price = this.paintPrice;
      if (this.purse.money < price) { this.served = i; this.events.push({ type: 'respinto', price }); return; }
      if (price) { this.purse.money -= price; this.events.push({ type: 'soldi', amount: -price, x: g.x, z: g.z }); }
      const tins = PAINTS.filter((c) => c !== v.color);
      this.service = { garage: i, vehicle: v.id, t: 0, color: tins[Math.floor(this.rand() * tins.length)], x: v.x, z: v.z, h: v.h, done: false };
      v.burning = 0;
      // one customer at a time
      for (const o of [...this.live]) if (o !== v && corners(carRect(o)).some(([x, z]) => x > g.area.x0 && x < g.area.x1 && z > g.area.z0 && z < g.area.z1)) {
        if (o.role !== 'fisso') this.retire(o); else { const s = this.nearestStreet(o.x, o.z, o.id); this.parkAt(o, s.x, s.z, s.h); }
      }
      this.setShutter(g, true);
      for (const q of this.peds) if (q.active && q.x > g.area.x0 - 0.4 && q.x < g.area.x1 + 0.4 && q.z > g.area.z0 - 0.4 && q.z < g.area.z1 + 0.4) { q.x = g.front.x; q.z = g.front.z; q.node = -1; }
      this.events.push({ type: 'saracinesca', garage: i, down: true });
    });
  }
  /** Straight back out of the door, whichever way they were facing. */
  private outside(v: Vehicle, g: Garage) {
    const inX = Math.sin(g.h), inZ = Math.cos(g.h), door = g.side === 0 ? g.area.z0 : g.side === 1 ? g.area.x1 : g.side === 2 ? g.area.z1 : g.area.x0;
    // how far the innermost corner is past the threshold
    const deep = Math.max(...corners(carRect(v, rectA)).map(([x, z]) => (inX ? (x - door) * inX : (z - door) * inZ)));
    v.x -= Math.round(inX) * deep; v.z -= Math.round(inZ) * deep;
    const vn = v.vx * inX + v.vz * inZ;
    if (vn > 0) { v.vx -= vn * 1.2 * inX; v.vz -= vn * 1.2 * inZ; }
  }
  /** A closed shutter is a wall like any other: it stops cars, bullets and curiosity. */
  private setShutter(g: Garage, down: boolean) {
    this.forCells((g.shutter.x0 + g.shutter.x1) / 2, (g.shutter.z0 + g.shutter.z1) / 2, BAY.halfW, (c) => {
      const l = this.city.boxGrid[c], i = l.indexOf(g.shutter);
      if (down && i < 0) l.push(g.shutter); else if (!down && i >= 0) l.splice(i, 1);
    });
  }

  private watchLights() {
    const v = this.driving, { cell, width, height } = this.city.file;
    const cx = Math.floor((v?.x ?? -1) / cell), cy = Math.floor((v?.z ?? -1) / cell);
    const j = v && cx >= 0 && cy >= 0 && cx < width && cy < height ? this.city.lit[cy * width + cx] : -1, was = this.lastLit;
    this.lastLit = j;
    if (!v || j < 0 || j === was || Math.hypot(v.vx, v.vz) < 2.5) return;
    const dir = (Math.abs(v.vx) > Math.abs(v.vz) ? (v.vx > 0 ? 1 : 3) : v.vz > 0 ? 2 : 0) as Dir;
    // a pole you have already knocked down has nothing left to say
    const s = this.city.signals.find((q) => q.junction === j && q.dir === dir);
    if (s && !this.props[s.prop].loose && lampAt(j, dir, this.tick) === 'rosso') this.police?.redLight(v.x, v.z);
  }

  private autopilot(v: Vehicle): Input {
    if (!v.ai || !v.driven || v.burning > 0 || v.wreck > 0) return NO_INPUT;
    if (v.spec.police) return this.police!.control(v);
    const orders = v.role === 'missione' ? this.missions.control(v) : null;
    if (orders) return orders;
    // people in the middle of a mission notice who is behind them
    const hunted = v.role === 'missione' && this.player.mode === 'guida' && Math.hypot(v.x - this.player.x, v.z - this.player.z) < 60;
    return this.traffic!.drive(v, v.ai, hunted ? 20 : 0, this.traffic!.wander);
  }

  // ---------------------------------------------------------------- consequences
  /** Is this one on the player? True at the wheel and for a few seconds after bailing out. */
  blame(v: Vehicle) { return this.player.vehicle === v.id || this.tick - v.touched < 300; }

  crime(weight: number, x: number, z: number, victim?: Ped) { this.police?.report(weight, x, z, victim); }

  scare(x: number, z: number, r: number) { this.people?.scare(x, z, r); this.traffic?.scare(x, z, r); }

  hurtPlayer(amount: number, cause: Cause) {
    const p = this.player;
    if (p.mode === 'steso' || p.mode === 'fermo' || amount <= 0) return;
    p.health = Math.max(0, p.health - amount);
    p.hurtAt = this.tick;
    this.events.push({ type: 'ferito', amount });
    if (p.health <= 0) this.finish('steso', cause);
  }

  /** Curtain. What comes back afterwards is in `stepPlayer`. */
  finish(how: 'steso' | 'fermo', cause: Cause) {
    const p = this.player;
    if (p.mode === 'steso' || p.mode === 'fermo') return;
    if (p.vehicle >= 0) {
      const v = this.vehicles[p.vehicle], at = this.doorOf(v);
      if (at) [p.x, p.z] = at;
      if (!v.ai) v.driven = false;
      p.vehicle = -1;
    }
    p.mode = how; p.timer = CURTAIN; p.vx = p.vz = 0;
    this.bail = how === 'fermo' ? { fee: LAWYER_FEE * Math.max(1, this.police?.wanted.level ?? 1), loss: Math.ceil(this.purse.money / 2), paid: false } : null;
    this.events.push({ type: 'fine', how, cause });
  }

  private comeBack(how: 'steso' | 'fermo') {
    const p = this.player;
    this.settle(how);
    // Name a place `ospedale` or `caserma` in the editor and that's where you wake up.
    const id = how === 'steso' ? 'ospedale' : 'caserma';
    const at = this.city.place(this.city.file.places.some((q) => q.id === id) ? id : this.city.file.playerStart);
    this.lastLit = this.served = -1;
    const s = this.isFree(at.x, at.z, 0.6) ? at : this.nearestStreet(at.x, at.z);
    Object.assign(p, { x: s.x, z: s.z, h: at.h, vx: 0, vz: 0, mode: 'piedi', timer: 0, vehicle: -1, health: 100, punch: 0 });
    this.police?.forget();
    this.opening = true;
    this.events.push({ type: 'ritorno' });
  }

  private slap(pressed: boolean) {
    const p = this.player, go = pressed && !this.prevSlap;
    this.prevSlap = pressed;
    p.punch = Math.max(0, p.punch - DT);
    if (!go || p.mode !== 'piedi' || p.punch > 0) return;
    p.punch = 0.32;
    this.events.push({ type: 'pugno', hit: this.people?.punch() ?? false });
  }

  /** A free spot next to a car, driver's side first. Null when it's boxed in. */
  doorOf(v: Vehicle): [number, number] | null {
    const fx = Math.sin(v.h), fz = Math.cos(v.h);
    const side = v.spec.halfW + PERSON.r + 0.12, back = v.spec.halfL + PERSON.r + 0.12;
    const spots: [number, number][] = [[-side, 0.2], [side, 0.2], [0, -back], [0, back]];
    const s = spots.map(([r, f]): [number, number] => [v.x + fx * f - fz * r, v.z + fz * f + fx * r]).find(([x, z]) => this.isFree(x, z, PERSON.r, v.id));
    return s ?? null;
  }

  /** Whoever is driving leaves, willingly or not. */
  private evict(v: Vehicle, thrown: boolean) {
    const crew = v.spec.police ? this.police!.unitOf(v) : null;
    if (!v.ai) return;
    const at = this.doorOf(v), out = !crew || (crew.crew > 0 && crew.officer < 0);
    v.ai = null; v.driven = false;
    this.traffic!.release(v);
    if (crew) crew.crew = 0;
    if (!at || !out) return;
    const q = this.people!.spawn(at[0], at[1], crew ? 'agente' : 'civile');
    if (!q) return;
    const dx = at[0] - v.x, dz = at[1] - v.z, d = Math.hypot(dx, dz) || 1;
    if (thrown) { q.mode = 'ruzzola'; q.timer = 0.8; q.vx = (dx / d) * 5; q.vz = (dz / d) * 5; }
    q.h = Math.atan2(dx, dz);
    q.fear = crew ? 0 : 7; q.from = [v.x, v.z];
    this.events.push({ type: 'grido', x: q.x, z: q.z, voice: q.look });
  }

  /** Line of sight. `drive`: also refuse anything a car couldn't cross. */
  sees(x0: number, z0: number, x1: number, z1: number, drive = false): boolean {
    const d = Math.hypot(x1 - x0, z1 - z0), n = Math.max(1, Math.ceil(d / (drive ? 1.2 : 2))), { cell, width } = this.city.file;
    for (let i = 1; i < n; i++) {
      const x = x0 + ((x1 - x0) * i) / n, z = z0 + ((z1 - z0) * i) / n, c = this.city.codeAt(x, z);
      if (c === 'f' || c === 'x' || (drive && c === '~')) return false;
      for (const b of this.city.boxGrid[Math.floor(z / cell) * width + Math.floor(x / cell)]) if ((drive || 'height' in b) && x > b.x0 && x < b.x1 && z > b.z0 && z < b.z1) return false;
    }
    return true;
  }

  // ---------------------------------------------------------------- vehicles
  private stepVehicle(v: Vehicle, inp: Input) {
    v.hit *= Math.exp(-6 * DT);
    if (v.sinking > 0) {
      v.sinking += DT;
      v.vx *= Math.exp(-3 * DT); v.vz *= Math.exp(-3 * DT);
      v.x += v.vx * DT; v.z += v.vz * DT;
      if (v.sinking > 4) this.renew(v);
      return;
    }
    const s = v.spec, t = this.tuning;
    const ground = GROUND[this.city.codeAt(v.x, v.z)];
    const fx = Math.sin(v.h), fz = Math.cos(v.h);
    const rx = -fz, rz = fx;
    let vF = v.vx * fx + v.vz * fz;
    let vL = v.vx * rx + v.vz * rz;
    const speed = Math.hypot(vF, vL);

    if (!v.driven) {
      // Parked: tyres resist, but a van can still shove it down the street.
      const k = speed > 0 ? Math.max(0, speed - 7 * DT) / speed : 0;
      vF *= k * Math.exp(-0.6 * DT); vL *= k * Math.exp(-2.5 * DT);
      v.throttle = 0; v.braking = v.handbrake = false; v.drift = 0; v.slip = 0;
      v.steer += clamp(-v.steer, -STEER_RETURN * DT, STEER_RETURN * DT);
      v.yaw *= Math.exp(-10 * DT);
      this.integrate(v, fx, fz, rx, rz, vF, vL);
      return;
    }

    // A battered engine gives up some power, never all of it: limping home is part of the fun.
    const maxSpeed = s.maxSpeed * t.maxSpeed * (1 - 0.2 * v.damage);
    const { throttle, brake, handbrake } = inp;
    v.handbrake = handbrake;
    const steerIn = clamp(inp.steer, -1, 1);
    const rate = Math.abs(steerIn) < 0.05 || Math.sign(steerIn) !== Math.sign(v.steer) ? STEER_RETURN : STEER_SPEED;
    v.steer += clamp(steerIn - v.steer, -rate * DT, rate * DT);
    v.throttle = throttle;
    v.braking = brake > 0 && vF > 0.5;

    // longitudinal
    if (throttle > 0) {
      if (vF < -0.5) vF += s.brake * t.brake * throttle * DT;
      else vF += s.engine * t.engine * (1 - 0.25 * v.damage) * throttle * Math.max(0, 1 - vF / maxSpeed) * (v.drift > 0 ? 0.85 : 1) * (0.55 + 0.45 * ground.grip) * DT;
    }
    if (brake > 0) {
      if (vF > 0.5) vF = Math.max(0, vF - s.brake * t.brake * brake * ground.grip * DT);
      else if (vF > -s.reverseMax) vF -= 9 * brake * DT;
    }
    if (handbrake) vF -= Math.sign(vF) * Math.min(Math.abs(vF), 7 * DT);
    vF -= vF * ((throttle > 0 ? 0.015 : 0.1) + ground.drag) * DT;
    if (throttle === 0 && brake === 0) vF -= Math.sign(vF) * Math.min(Math.abs(vF), 1.6 * DT);

    // Drift: easy in (handbrake, or lift/brake at full lock while quick), easy out.
    const slip = Math.atan2(vL, Math.max(Math.abs(vF), 1));
    const hardLock = Math.abs(v.steer) > 0.75;
    if (v.drift === 0) {
      if ((handbrake && vF > 6 && Math.abs(v.steer) > 0.15) || (hardLock && speed > maxSpeed * 0.55 && (brake > 0 || throttle < 0.2))) {
        v.drift = DT;
        vL -= Math.sign(v.steer || 1) * Math.min(speed * 0.12, 3);
      }
    } else {
      v.drift += DT;
      if ((Math.abs(slip) < 0.07 && v.drift > 0.35) || vF < 4 || (!hardLock && Math.abs(slip) < 0.12 && !handbrake)) v.drift = 0;
    }

    if (v.drift > 0) {
      // Keep the speed, let travel direction chase the nose, cap the angle: a slide never becomes a spin.
      let sp = Math.hypot(vF, vL);
      let rel = Math.atan2(vL, Math.max(vF, 0.1));
      const counter = v.steer * vL > 0;
      const follow = (handbrake ? 1.2 : counter ? 8 : s.driftFollow) / t.slide;
      const cap = handbrake ? MAX_SLIP_HANDBRAKE : MAX_SLIP;
      rel = clamp(rel * Math.exp(-follow * DT), -cap, cap);
      sp *= 1 - 0.16 * DT;
      vF = sp * Math.cos(rel); vL = sp * Math.sin(rel);
    } else {
      vL *= Math.exp(-(handbrake ? HANDBRAKE_GRIP : s.gripNormal * ground.grip) * DT);
    }
    v.slip = Math.atan2(vL, Math.max(Math.abs(vF), 1));

    // yaw: arcade steering, limited by how much sideways acceleration the tyres can give
    const lock = v.drift > 0 ? 1 : 1 / (1 + Math.max(0, speed - 14) / 60);
    let want = -v.steer * lock * s.turnRate * t.steer * clamp(Math.abs(vF) / 7, 0, 1) * (vF >= 0 ? 1 : -1);
    if (v.drift > 0) want *= 1.2;
    const lat = (v.drift > 0 ? s.latAccelDrift * t.drift : s.latAccelGrip * t.grip) * ground.grip;
    const cap = lat / Math.max(speed, 1);
    want = clamp(want, -cap, cap);
    v.yaw += (want - v.yaw) * Math.min(1, 18 * DT);

    this.integrate(v, fx, fz, rx, rz, vF, vL);
  }

  private integrate(v: Vehicle, fx: number, fz: number, rx: number, rz: number, vF: number, vL: number) {
    v.vx = fx * vF + rx * vL;
    v.vz = fz * vF + rz * vL;
    if (Math.hypot(v.vx, v.vz) < 0.02) { v.vx = 0; v.vz = 0; }
    v.spin *= Math.exp(-4.5 * DT);
    if (Math.abs(v.spin) < 0.005) v.spin = 0;
    v.h = wrapAngle(v.h + (v.yaw + v.spin) * DT);
    v.x += v.vx * DT;
    v.z += v.vz * DT;
    if (this.city.codeAt(v.x, v.z) === '~') {
      v.sinking = DT;
      this.events.push({ type: 'tuffo', x: v.x, z: v.z });
    }
  }

  /** Push out and bounce off something immovable, using the current `contact` (normal towards the car). */
  private bounce(v: Vehicle, restitution: number) {
    const { nx, nz, depth, px, pz } = contact;
    v.x += nx * depth; v.z += nz * depth;
    const rX = px - v.x, rZ = pz - v.z;
    const w = v.yaw + v.spin;
    const vn = (v.vx + w * rZ) * nx + (v.vz - w * rX) * nz;
    if (vn >= 0) return;
    const cross = rZ * nx - rX * nz;
    const m = v.spec.mass, I = inertia(v.spec);
    const j = (-(1 + restitution) * vn) / (1 / m + (cross * cross) / I);
    v.vx += (j * nx) / m; v.vz += (j * nz) / m;
    v.spin = clamp(v.spin + (j * cross) / I, -4, 4);
    const scrape = Math.exp(-Math.abs(vn) * 0.02);
    v.vx *= scrape; v.vz *= scrape;
    this.registerHit(v, -vn, px, pz, nx, nz);
  }

  /** (nx, nz) is the direction the impact pushes the bodywork. `silent`: the other car already made the noise. */
  private registerHit(v: Vehicle, dv: number, x: number, z: number, nx: number, nz: number, silent = false) {
    const power = clamp(dv / 16, 0, 1);
    if (power > 0.09 && power > v.hit + 0.05) {
      if (!silent) this.events.push({ type: 'urto', x, z, power, vehicle: v.id });
      if (power > 0.15) {
        const fx = Math.sin(v.h), fz = Math.cos(v.h), dx = x - v.x, dz = z - v.z;
        this.events.push({ type: 'danno', vehicle: v.id, r: -dx * fz + dz * fx, f: dx * fx + dz * fz, dr: -nx * fz + nz * fx, df: nx * fx + nz * fz, power });
        this.hurt(v, 0.27 * (power - 0.15) ** 1.2 * Math.sqrt(1000 / v.spec.mass));
      }
    }
    v.hit = Math.max(v.hit, power);
    if (power > 0.35) v.drift = 0;
    if (v.ai && power > 0.2) v.ai.pause = v.spec.police ? 0.15 : Math.max(v.ai.pause, 0.4 + power * 1.5);
  }

  private forCells(x: number, z: number, r: number, fn: (cell: number) => void) {
    const { cell, width, height } = this.city.file;
    const x0 = Math.max(0, Math.floor((x - r) / cell)), x1 = Math.min(width - 1, Math.floor((x + r) / cell));
    const z0 = Math.max(0, Math.floor((z - r) / cell)), z1 = Math.min(height - 1, Math.floor((z + r) / cell));
    for (let cz = z0; cz <= z1; cz++) for (let cx = x0; cx <= x1; cx++) fn(cz * width + cx);
  }

  private collideStatic(v: Vehicle) {
    if (this.service?.vehicle === v.id) return;
    if (v.sinking > 0 || (!v.driven && v.vx === 0 && v.vz === 0 && v.spin === 0)) return;
    this.forCells(v.x, v.z, v.spec.halfL + 0.5, (c) => {
      for (const b of this.city.boxGrid[c]) if (rectVsRect(carRect(v, rectA), boxRect(b, rectB))) this.bounce(v, 0.22);
      for (const t of this.city.treeGrid[c]) {
        if (!circleVsRect(t.x, t.z, t.r, carRect(v, rectA))) continue;
        contact.nx *= -1; contact.nz *= -1;
        this.bounce(v, 0.15);
      }
    });
    // Lete is private property: whoever drives for a living stays on the pavement, however hard they are pushed.
    if (v.id !== this.player.vehicle && (v.ai || v.spec.police)) for (const g of this.city.garages) {
      if (Math.abs(v.x - g.x) > 9 || Math.abs(v.z - g.z) > 9) continue;
      if (rectVsRect(carRect(v, rectA), boxRect(g.area, rectB))) this.outside(v, g);
    }
    // Belt and braces: nobody leaves the map.
    v.x = clamp(v.x, 1, this.city.size.x - 1);
    v.z = clamp(v.z, 1, this.city.size.z - 1);
  }

  private collideVehicles() {
    const vs = this.live;
    for (let i = 0; i < vs.length; i++) for (let k = i + 1; k < vs.length; k++) {
      const a = vs[i], b = vs[k];
      if (a.sinking > 0 || b.sinking > 0 || this.service?.vehicle === a.id || this.service?.vehicle === b.id) continue;
      if (a.ai && b.ai && (a.ai.ghost > 0 || b.ai.ghost > 0)) continue;
      const reach = a.spec.halfL + b.spec.halfL + 0.6;
      if (Math.abs(a.x - b.x) > reach || Math.abs(a.z - b.z) > reach) continue;
      if (!rectVsRect(carRect(a, rectA), carRect(b, rectB))) continue;
      const { nx, nz, depth, px, pz } = contact;
      const ma = a.spec.mass, mb = b.spec.mass, tot = ma + mb;
      a.x += (nx * depth * mb) / tot; a.z += (nz * depth * mb) / tot;
      b.x -= (nx * depth * ma) / tot; b.z -= (nz * depth * ma) / tot;
      const ax = px - a.x, az = pz - a.z, bx = px - b.x, bz = pz - b.z;
      const wa = a.yaw + a.spin, wb = b.yaw + b.spin;
      const vn = (a.vx + wa * az - b.vx - wb * bz) * nx + (a.vz - wa * ax - b.vz + wb * bx) * nz;
      if (vn >= 0) continue;
      const ca = az * nx - ax * nz, cb = bz * nx - bx * nz;
      const Ia = inertia(a.spec), Ib = inertia(b.spec);
      const j = (-1.25 * vn) / (1 / ma + 1 / mb + (ca * ca) / Ia + (cb * cb) / Ib);
      a.vx += (j * nx) / ma; a.vz += (j * nz) / ma; a.spin = clamp(a.spin + (j * ca) / Ia, -4, 4);
      b.vx -= (j * nx) / mb; b.vz -= (j * nz) / mb; b.spin = clamp(b.spin - (j * cb) / Ib, -4, 4);
      // each one feels the change in its own speed: hitting a van with a runabout is a bad trade
      const mine = this.player.vehicle === a.id ? b : this.player.vehicle === b.id ? a : null;
      // patrol cars have padded bumpers: a chase should wear you down, not end at the first kiss
      const soft = mine?.ai && mine.spec.police ? 0.65 : 1;
      this.registerHit(a, (-vn * 1.6 * mb * soft) / tot, px, pz, nx, nz);
      this.registerHit(b, (-vn * 1.6 * ma * soft) / tot, px, pz, -nx, -nz, true);
      // fresh out of the paint: a scratch on the patrol car at the door is not a new career
      if (mine?.ai && -vn > 4 && !(mine.spec.police && this.truce > 0 && -vn < 12)) this.crime(mine.spec.police ? 3 + -vn * 0.4 : -vn > 9 ? 6 : 2, px, pz);
    }
  }

  // ---------------------------------------------------------------- street furniture
  private propCell(p: Prop) {
    const { cell, width } = this.city.file;
    return Math.floor(p.z / cell) * width + Math.floor(p.x / cell);
  }
  private indexProp(i: number) {
    const c = this.propCell(this.props[i]);
    this.propAt[i] = c;
    const l = this.propGrid.get(c);
    if (l) l.push(i); else this.propGrid.set(c, [i]);
  }

  private collideProps(v: Vehicle) {
    if (v.sinking > 0 || (v.vx === 0 && v.vz === 0)) return;
    const speed = Math.hypot(v.vx, v.vz);
    const hits: number[] = [];
    this.forCells(v.x, v.z, v.spec.halfL + 0.8, (c) => {
      for (const i of this.propGrid.get(c) ?? []) hits.push(i);
    });
    for (const i of hits) {
      const p = this.props[i], k = PROP[p.kind];
      if (p.y > 1.2) continue;
      if (!circleVsRect(p.x, p.z, k.r, carRect(v, rectA))) continue;
      if (speed < k.breakSpeed && !p.loose) {
        contact.nx *= -1; contact.nz *= -1;
        this.bounce(v, 0.1);
        continue;
      }
      const { nx, nz, depth } = contact;
      p.x += nx * (depth + 0.02); p.z += nz * (depth + 0.02);
      const vn = (v.vx - p.vx) * nx + (v.vz - p.vz) * nz;
      if (vn <= 0) continue;
      const push = vn * 1.25;
      p.vx += nx * push + v.vx * 0.15; p.vz += nz * push + v.vz * 0.15;
      if (vn > 2) p.vy = Math.min(6, vn * 0.28);
      // Deterministic "random" spin: hash of position, so replays stay replays.
      p.spin = Math.sin(p.x * 12.9898 + p.z * 78.233) * Math.min(12, vn);
      p.resting = false;
      if (!p.loose) {
        p.loose = true;
        this.events.push({ type: 'oggetto', x: p.x, z: p.z, kind: p.kind, power: clamp(vn / 16, 0.05, 1), mine: this.blame(v) });
        if (this.blame(v)) this.earn(FARES[p.kind] ?? 5, p.x, p.z);
      }
      const loss = 1 - k.mass / (k.mass + v.spec.mass);
      v.vx *= loss; v.vz *= loss;
    }
  }

  private stepProps() {
    for (let i = 0; i < this.props.length; i++) {
      const p = this.props[i];
      if (p.resting) continue;
      const from = this.propAt[i];
      p.vy -= 16 * DT;
      p.y += p.vy * DT;
      if (p.y <= 0) {
        p.y = 0;
        p.vy = p.vy < -2 ? -p.vy * 0.3 : 0;
        const k = Math.exp(-3.2 * DT);
        p.vx *= k; p.vz *= k; p.spin *= k;
      }
      p.tilt = Math.min(1, p.tilt + 4 * DT);
      p.h += p.spin * DT;
      p.x = clamp(p.x + p.vx * DT, 1, this.city.size.x - 1);
      p.z = clamp(p.z + p.vz * DT, 1, this.city.size.z - 1);
      const r = PROP[p.kind].r;
      for (const b of this.city.boxGrid[this.propCell(p)]) {
        if (!circleVsRect(p.x, p.z, r, boxRect(b, rectB))) continue;
        p.x += contact.nx * contact.depth; p.z += contact.nz * contact.depth;
        const vn = p.vx * contact.nx + p.vz * contact.nz;
        if (vn < 0) { p.vx -= 1.4 * vn * contact.nx; p.vz -= 1.4 * vn * contact.nz; }
      }
      if (p.y === 0 && Math.hypot(p.vx, p.vz) < 0.15 && p.tilt === 1) { p.vx = p.vz = p.spin = 0; p.resting = true; }
      const to = this.propCell(p);
      if (to !== from) {
        const l = this.propGrid.get(from)!;
        l.splice(l.indexOf(i), 1);
        this.indexProp(i);
      }
    }
  }

  // ---------------------------------------------------------------- player
  /** Index of the car the player could get into right now, or -1. */
  reachableVehicle(): number {
    const p = this.player;
    if (p.mode !== 'piedi') return -1;
    let best = -1, bd = PERSON.enterReach;
    for (const v of this.live) {
      if (v.sinking > 0 || v.burning > 0 || v.wreck > 0 || Math.hypot(v.vx, v.vz) > 4) continue;
      const fx = Math.sin(v.h), fz = Math.cos(v.h), dx = p.x - v.x, dz = p.z - v.z;
      const d = Math.hypot(Math.max(0, Math.abs(dx * fx + dz * fz) - v.spec.halfL), Math.max(0, Math.abs(-dx * fz + dz * fx) - v.spec.halfW));
      if (d < bd) { bd = d; best = v.id; }
    }
    return best;
  }

  private toggleVehicle() {
    const p = this.player;
    if (this.service) return;
    if (p.mode === 'guida') { this.exitVehicle(); return; }
    const i = this.reachableVehicle();
    if (i < 0) return;
    p.mode = 'sale';
    p.timer = 0.32;
    p.vehicle = i;
    p.vx = p.vz = 0;
    const v = this.vehicles[i];
    if (!v.hot) { this.crime(v.spec.police ? 45 : v.ai ? 20 : 9, v.x, v.z); this.earn(v.spec.police ? 200 : v.ai ? 80 : 40, v.x, v.z); }
    this.evict(v, true);
    v.hot = true;
    this.events.push({ type: 'sale', vehicle: i });
  }

  private exitVehicle() {
    const p = this.player, v = this.vehicles[p.vehicle];
    if (v.sinking > 0) return;
    const spot = this.doorOf(v);
    if (!spot) return; // wedged in: staying put beats materialising inside a wall
    const speed = Math.hypot(v.vx, v.vz);
    [p.x, p.z] = spot;
    p.h = v.h;
    v.driven = false;
    p.vehicle = -1;
    if (speed > 5) {
      p.mode = 'ruzzola'; p.timer = PERSON.tumble;
      p.vx = v.vx * 0.75; p.vz = v.vz * 0.75;
    } else {
      p.mode = 'piedi'; p.vx = p.vz = 0;
    }
    this.events.push({ type: 'scende', vehicle: v.id });
  }

  /** Something a bullet would complain about. */
  solid(x: number, z: number): boolean {
    const { cell, width, height } = this.city.file, cx = Math.floor(x / cell), cy = Math.floor(z / cell);
    if (cx < 0 || cy < 0 || cx >= width || cy >= height) return true;
    return this.city.boxGrid[cy * width + cx].some((b) => 'height' in b && x > b.x0 && x < b.x1 && z > b.z0 && z < b.z1);
  }

  isFree(x: number, z: number, r: number, ignoreVehicle = -1): boolean {
    if (!GROUND[this.city.codeAt(x, z)].drivable) return false;
    let ok = true;
    this.forCells(x, z, r, (c) => {
      for (const b of this.city.boxGrid[c]) if (circleVsRect(x, z, r, boxRect(b, rectB))) ok = false;
      for (const t of this.city.treeGrid[c]) if (Math.hypot(t.x - x, t.z - z) < t.r + r) ok = false;
    });
    for (const v of this.live) if (v.id !== ignoreVehicle && circleVsRect(x, z, r, carRect(v, rectB))) ok = false;
    return ok;
  }

  /** Here if there's room, the nearest street if there isn't. */
  spot(x: number, z: number, r: number) { return this.isFree(x, z, r) ? { x, z, h: 0, moved: false } : { ...this.nearestStreet(x, z), moved: true }; }

  /** Centre of the closest street cell that has room for a car (or a wet pedestrian). */
  private nearestStreet(x: number, z: number, ignoreVehicle = -1): { x: number; z: number; h: number } {
    const { cell, width, height } = this.city.file;
    let best = { x, z, h: 0 }, bd = Infinity;
    for (let cy = 0; cy < height; cy++) for (let cx = 0; cx < width; cx++) {
      if (this.city.code(cx, cy) !== '#') continue;
      const px = (cx + 0.5) * cell, pz = (cy + 0.5) * cell;
      const d = Math.hypot(px - x, pz - z);
      if (d >= bd || !this.isFree(px, pz, 2.6, ignoreVehicle)) continue;
      bd = d;
      const horizontal = this.city.code(cx - 1, cy) === '#' && this.city.code(cx + 1, cy) === '#';
      best = { x: px, z: pz, h: horizontal ? Math.PI / 2 : 0 };
    }
    return best;
  }

  parkAt(v: Vehicle, x: number, z: number, h: number) {
    v.x = x; v.z = z; v.h = h;
    v.vx = v.vz = v.yaw = v.spin = v.steer = v.drift = v.slip = v.sinking = v.hit = 0;
  }

  /** Same car, brand new, back where it was first parked. */
  private renew(v: Vehicle) {
    if (v.role !== 'fisso') { this.retire(v); return; }
    v.hot = false;
    v.damage = v.burning = v.wreck = 0;
    v.generation++;
    this.parkAt(v, v.home.x, v.home.z, v.home.h);
  }

  hurt(v: Vehicle, amount: number) {
    if (v.wreck > 0 || v.burning > 0) return;
    v.damage = Math.min(1, v.damage + amount * this.tuning.damage);
    if (v.damage < 1) return;
    v.burning = DT;
    this.events.push({ type: 'incendio', vehicle: v.id });
    this.evict(v, false);
  }

  private burn(v: Vehicle) {
    if (v.sinking > 0) { v.burning = 0; return; } // the lake is also a fire brigade
    if (v.wreck > 0) {
      v.wreck += DT;
      const far = Math.hypot(v.x - this.player.x, v.z - this.player.z) > 70 && (v.role !== 'fisso' || Math.hypot(v.home.x - this.player.x, v.home.z - this.player.z) > 70);
      if (v.wreck > WRECK_TIME && far) this.renew(v);
      return;
    }
    if (v.burning === 0) return;
    v.burning += DT;
    if (v.burning >= FUSE) this.explode(v);
  }

  private explode(v: Vehicle) {
    v.burning = 0; v.wreck = DT; v.damage = 1;
    const p = this.player;
    this.events.push({ type: 'esplosione', vehicle: v.id, x: v.x, z: v.z });
    if (this.blame(v) || this.tick - v.shot < 900) { this.crime(40, v.x, v.z); if (p.vehicle !== v.id) this.earn(150, v.x, v.z); }
    this.scare(v.x, v.z, 45);
    const inside = p.vehicle === v.id;
    if (p.vehicle === v.id) {
      v.driven = false;
      p.vehicle = -1;
      const a = [v.h - Math.PI / 2, v.h + Math.PI / 2, v.h + Math.PI, v.h], reach = v.spec.halfL + 1;
      // out through whichever side has room; if none does, they stay on top of the wreck and collisions sort it out
      const out = a.find((k) => this.isFree(v.x + Math.sin(k) * reach, v.z + Math.cos(k) * reach, PERSON.r, v.id)) ?? a[0];
      if (this.isFree(v.x + Math.sin(out) * reach, v.z + Math.cos(out) * reach, PERSON.r, v.id)) { p.x = v.x + Math.sin(out) * reach; p.z = v.z + Math.cos(out) * reach; }
      p.mode = 'piedi'; p.h = out;
      this.hurtPlayer(1000, 'esplosione');
    }
    const push = (x: number, z: number) => {
      const dx = x - v.x, dz = z - v.z, d = Math.hypot(dx, dz) || 0.01;
      return d < BLAST_RADIUS ? { k: 1 - d / BLAST_RADIUS, nx: dx / d, nz: dz / d } : null;
    };
    if (!inside && p.vehicle < 0 && (p.mode === 'piedi' || p.mode === 'ruzzola')) {
      const b = push(p.x, p.z);
      if (b) { p.mode = 'ruzzola'; p.timer = PERSON.tumble; p.vx = b.nx * (5 + 9 * b.k); p.vz = b.nz * (5 + 9 * b.k); this.hurtPlayer(85 * b.k, 'esplosione'); }
    }
    for (const q of this.peds) {
      const b = q.active && q.mode !== 'steso' ? push(q.x, q.z) : null;
      if (!b) continue;
      q.mode = 'ruzzola'; q.timer = PERSON.tumble * 1.2; q.vx = b.nx * (6 + 10 * b.k); q.vz = b.nz * (6 + 10 * b.k);
      this.people!.hurt(q, 130 * b.k, v.x, v.z, this.blame(v));
    }
    for (const o of this.live) {
      if (o === v || o.sinking > 0) continue;
      const b = push(o.x, o.z);
      if (!b) continue;
      const dv = (13 * b.k * 1000) / o.spec.mass;
      o.vx += b.nx * dv; o.vz += b.nz * dv;
      o.spin = clamp(o.spin + Math.sin(o.x * 3.1 + o.z * 1.7) * 3 * b.k, -4, 4);
      this.registerHit(o, 16 * (0.35 + b.k), o.x - b.nx * o.spec.halfW, o.z - b.nz * o.spec.halfW, b.nx, b.nz, true);
    }
    for (const q of this.props) {
      const b = push(q.x, q.z);
      if (!b) continue;
      const dv = 14 * b.k * Math.min(1.4, 40 / PROP[q.kind].mass + 0.4);
      q.vx += b.nx * dv; q.vz += b.nz * dv; q.vy = 5 * b.k; q.spin = 8 * b.k; q.loose = true; q.resting = false;
    }
  }

  /** Start somewhere else (the editor's "play from here"), with something to drive within walking distance. */
  dropPlayer(x: number, z: number) {
    const p = this.player;
    const s = this.isFree(x, z, 0.6) && this.city.codeAt(x, z) !== 'B' ? { x, z } : this.nearestStreet(x, z);
    p.x = s.x; p.z = s.z;
    const near = [...this.live].sort((a, b) => Math.hypot(a.x - p.x, a.z - p.z) - Math.hypot(b.x - p.x, b.z - p.z))[0];
    if (!near || Math.hypot(near.x - p.x, near.z - p.z) < 35) return;
    const c = [...Array(24).keys()].map((i) => ({ x: p.x + Math.sin(i * 0.8) * (4 + i / 3), z: p.z + Math.cos(i * 0.8) * (4 + i / 3) }))
      .find((q) => this.city.codeAt(q.x, q.z) !== 'B' && this.isFree(q.x, q.z, near.spec.halfL, near.id)) ?? this.nearestStreet(p.x, p.z);
    this.parkAt(near, c.x, c.z, 0);
  }

  private recover() {
    const v = this.driving;
    if (!v || v.sinking > 0 || this.service) return;
    const s = this.nearestStreet(v.x, v.z, v.id);
    // keep facing roughly where the player was going
    const flip = Math.cos(v.h - s.h) < 0 ? Math.PI : 0;
    this.parkAt(v, s.x, s.z, wrapAngle(s.h + flip));
  }

  /** Keep someone on foot out of walls and trees, and on the map. */
  pushOut(p: Person) {
    const out = () => {
      p.x += contact.nx * contact.depth; p.z += contact.nz * contact.depth;
      const vn = p.vx * contact.nx + p.vz * contact.nz;
      if (vn < 0) { p.vx -= vn * contact.nx; p.vz -= vn * contact.nz; }
    };
    this.forCells(p.x, p.z, PERSON.r, (c) => {
      for (const b of this.city.boxGrid[c]) if (circleVsRect(p.x, p.z, PERSON.r, boxRect(b, rectB))) out();
      for (const t of this.city.treeGrid[c]) {
        const dx = p.x - t.x, dz = p.z - t.z, d = Math.hypot(dx, dz) || 1e-6;
        if (d >= t.r + PERSON.r) continue;
        contact.nx = dx / d; contact.nz = dz / d; contact.depth = t.r + PERSON.r - d;
        out();
      }
    });
    p.x = clamp(p.x, 1, this.city.size.x - 1);
    p.z = clamp(p.z, 1, this.city.size.z - 1);
  }

  private stepPlayer(inp: Input) {
    const p = this.player;
    if (p.mode === 'steso' || p.mode === 'fermo') {
      p.timer -= DT;
      if (p.timer <= 0) this.comeBack(p.mode);
      return;
    }
    if (p.health < 100 && this.tick - p.hurtAt > 480) p.health = Math.min(100, p.health + 4 * DT);
    if (p.mode === 'guida' || p.mode === 'sale') {
      const v = this.vehicles[p.vehicle];
      if (p.mode === 'sale') {
        p.timer -= DT;
        p.x += (v.x - p.x) * 0.15; p.z += (v.z - p.z) * 0.15;
        if (p.timer > 0) return;
        p.mode = 'guida';
        v.driven = true;
      }
      v.touched = this.tick;
      p.x = v.x; p.z = v.z; p.h = v.h; p.vx = v.vx; p.vz = v.vz;
      if (v.sinking > 1.6) {
        v.driven = false;
        this.fishOut();
      }
      return;
    }
    if (p.mode === 'annega') {
      p.timer -= DT;
      p.vx *= Math.exp(-3 * DT); p.vz *= Math.exp(-3 * DT);
      p.x += p.vx * DT; p.z += p.vz * DT;
      if (p.timer <= 0) this.fishOut();
      return;
    }
    if (p.mode === 'ruzzola') {
      p.timer -= DT;
      const k = Math.exp(-2.6 * DT);
      p.vx *= k; p.vz *= k;
      if (p.timer <= 0) p.mode = 'piedi';
    } else {
      const len = Math.hypot(inp.moveX, inp.moveZ);
      const top = (inp.run ? PERSON.run : PERSON.walk) * Math.min(1, len);
      const tx = len > 0.01 ? (inp.moveX / len) * top : 0, tz = len > 0.01 ? (inp.moveZ / len) * top : 0;
      const k = Math.min(1, PERSON.accel * DT);
      p.vx += (tx - p.vx) * k; p.vz += (tz - p.vz) * k;
      if (len > 0.01) p.h = wrapAngle(p.h + clamp(wrapAngle(Math.atan2(tx, tz) - p.h), -14 * DT, 14 * DT));
    }
    p.x += p.vx * DT; p.z += p.vz * DT;

    const out = () => {
      p.x += contact.nx * contact.depth; p.z += contact.nz * contact.depth;
      const vn = p.vx * contact.nx + p.vz * contact.nz;
      if (vn < 0) { p.vx -= vn * contact.nx; p.vz -= vn * contact.nz; }
    };
    for (const v of this.live) {
      if (v.sinking > 0 || !circleVsRect(p.x, p.z, PERSON.r, carRect(v, rectB))) continue;
      const closing = (v.vx - p.vx) * contact.nx + (v.vz - p.vz) * contact.nz;
      out();
      if (closing > 4) {
        p.mode = 'ruzzola'; p.timer = PERSON.tumble;
        p.vx = v.vx * 1.05 + contact.nx * 2; p.vz = v.vz * 1.05 + contact.nz * 2;
        this.hurtPlayer((closing - 4) * 3.4, 'investito');
        if (p.health <= 0) return;
      }
    }
    this.pushOut(p);
    if (this.city.codeAt(p.x, p.z) === '~') {
      p.mode = 'annega'; p.timer = 1.4;
      this.events.push({ type: 'tuffo', x: p.x, z: p.z });
    }
  }

  private fishOut() {
    const p = this.player;
    const s = this.nearestStreet(p.x, p.z);
    p.x = s.x; p.z = s.z; p.vx = p.vz = 0; p.vehicle = -1; p.mode = 'piedi'; p.timer = 0;
  }

  /** Cheap fingerprint of the full state, for determinism tests. */
  hash(): string {
    let h = 2166136261;
    const f = new Float64Array(1), u = new Uint32Array(f.buffer);
    const add = (n: number) => { f[0] = n; h = Math.imul(h ^ u[0], 16777619); h = Math.imul(h ^ u[1], 16777619); };
    for (const v of this.live) [v.x, v.z, v.h, v.vx, v.vz, v.yaw, v.spin, v.drift, v.sinking, v.damage, v.burning, v.wreck].forEach(add);
    for (const p of this.props) [p.x, p.z, p.h, p.y].forEach(add);
    for (const q of this.peds) if (q.active) [q.x, q.z, q.hp].forEach(add);
    [...Object.values(this.arms.ammo), this.arms.fires.length, this.arms.drops.length].forEach(add);
    [this.purse.money, this.purse.mult, this.missions.done.size, this.missions.job?.i ?? -1, this.missions.job?.n ?? 0].forEach(add);
    [this.player.health, this.player.x, this.player.z, this.player.vx, this.player.vz].forEach(add);
    return (h >>> 0).toString(16);
  }
}
