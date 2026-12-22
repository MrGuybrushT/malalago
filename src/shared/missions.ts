import { DT } from './constants';
import { BREAKABLES, type Line, type Mission, type Step } from './missionfile';
import { VEHICLES } from './vehicles';
import { WEAPON_IDS, type Pockets } from './weapons';
import type { Vehicle, World } from './world';

export interface Mark { kind: 'telefono' | 'meta' | 'pacco' | 'auto'; x: number; z: number; r: number; /** Vehicle, when the mark sits on one. */ vehicle: number }
export interface Progress { money: number; mult: number; done: string[]; arms?: Pockets }
export type Failure = 'arresto' | 'ricovero' | 'auto' | 'tempo';

interface Job { m: Mission; i: number; t: number; n: number; left: string[]; cars: Map<string, number> }
const ANSWER = 2.6;

/** Whoever is on the phone, and what they want this time. Runs inside the simulation: same input, same mess. */
export class Missions {
  list: Mission[] = [];
  readonly done = new Set<string>();
  job: Job | null = null;
  /** The line being spoken, if any. */
  line: Line | null = null;
  private talk: Line[] = [];
  private talking = 0;

  constructor(private w: World) {}

  /** Swap in edited missions. The one being played starts its current step again, if it changed. */
  load(list: Mission[]) {
    this.list = list;
    const j = this.job;
    if (!j) return;
    const now = list.find((m) => m.id === j.m.id);
    if (!now) { this.job = null; this.hush(); this.crowd(); return; }
    if (JSON.stringify(now) === JSON.stringify(j.m)) { j.m = now; return; }
    j.m = now;
    this.enter(Math.min(j.i, now.steps.length - 1));
  }

  get current(): Step | null { return this.job ? this.job.m.steps[this.job.i] : null; }

  /** Phones ringing right now: one mission each, first come first served. */
  ringing(): { m: Mission; x: number; z: number }[] {
    if (this.job) return [];
    const taken = new Set<string>(), out: { m: Mission; x: number; z: number }[] = [];
    for (const m of this.list) {
      if ((this.done.has(m.id) && !m.again) || taken.has(m.phone) || !m.needs.every((n) => this.done.has(n))) continue;
      taken.add(m.phone);
      const p = this.w.city.place(m.phone);
      out.push({ m, x: p.x, z: p.z });
    }
    return out;
  }
  /** The phone within arm's reach. */
  near(): Mission | null {
    const p = this.w.player;
    if (p.mode !== 'piedi' || this.job) return null;
    return this.ringing().find((q) => Math.hypot(q.x - p.x, q.z - p.z) < ANSWER)?.m ?? null;
  }
  answer(): boolean {
    const m = this.near();
    if (m) this.start(m);
    return !!m;
  }

  /** `from`: skip ahead, for whoever is writing the mission. Cars set up by the skipped steps are still there. */
  start(m: Mission, from = 0) {
    this.job = { m, i: 0, t: 0, n: 0, left: [], cars: new Map() };
    this.hush();
    this.talk = [...m.intro];
    this.w.events.push({ type: 'missione', what: 'inizio', title: m.title, reward: m.reward });
    const at = Math.max(0, Math.min(from, m.steps.length - 1));
    for (const s of m.steps.slice(0, at)) this.stage(s);
    this.enter(at);
  }

  private hush() { this.talk = []; this.line = null; this.talking = 0; }

  private stage(s: Step) {
    const w = this.w, j = this.job!;
    for (const p of s.put) {
      if (j.cars.has(p.name)) continue;
      const spec = VEHICLES[p.type], v = w.vehicles.find((o) => o.role === 'missione' && !o.active && o.spec === spec) ?? w.addVehicle(spec, '#cccccc', 'missione');
      v.color = p.color ?? '#e07a3f';
      j.cars.set(p.name, v.id);
      const at = w.city.place(p.place), roads = w.traffic?.roads;
      if (p.drives && roads) {
        const lanes = [...roads.nodes].sort((a, b) => Math.hypot(a.x - at.x, a.z - at.z) - Math.hypot(b.x - at.x, b.z - at.z));
        if (lanes.some((n) => w.traffic!.enter(v, n))) { v.hot = true; continue; }
      }
      // make room: traffic politely ceases to exist, anything else keeps its spot and we take the nearest free one
      for (const o of w.live) if (o.ai && o.role === 'traffico' && o.id !== w.player.vehicle && Math.hypot(o.x - at.x, o.z - at.z) < 7) w.retire(o);
      const s = w.spot(at.x, at.z, spec.halfL);
      w.activate(v, s.x, s.z, s.moved ? s.h : at.h);
      v.hot = true;
    }
  }

  private enter(i: number) {
    const j = this.job!, s = j.m.steps[i], g = s.goal;
    j.i = i; j.n = 0; j.t = s.time;
    j.left = g.do === 'raccogli' ? [...g.places] : [];
    this.stage(s);
    this.talk.push(...s.say);
    if (s.arm) this.w.arms.give(s.arm);
    if (s.stamps) this.w.police?.accuse(s.stamps);
    this.crowd();
  }

  /** The city does its bit: if the job calls for old ladies, it is market day. */
  private crowd() {
    const g = this.current?.goal, folk = this.w.people;
    if (!folk) return;
    const wanted = (g?.do === 'investi' || g?.do === 'elimina') && g.what === 'vecchiette';
    if (wanted && folk.ladies < 0.5) folk.convene();
    folk.ladies = wanted ? 0.5 : 0.12;
  }

  private carOf(name: string): Vehicle | null { const id = this.job?.cars.get(name); return id === undefined ? null : this.w.vehicles[id]; }
  private static lost(v: Vehicle | null) { return !v || !v.active || v.wreck > 0 || v.sinking > 0; }

  step() {
    const w = this.w, p = w.player, j = this.job;
    // one line at a time, at reading speed
    if (this.talking > 0) this.talking -= DT;
    if (this.talking <= 0) {
      this.line = this.talk.shift() ?? null;
      if (this.line) this.talking = 1.5 + this.line.text.length * 0.048;
    }
    if (w.tick % 60 === 0) {
      const mine = new Set(j?.cars.values());
      for (const v of w.live) if (v.role === 'missione' && !mine.has(v.id) && p.vehicle !== v.id && Math.hypot(v.x - p.x, v.z - p.z) > 110) w.retire(v);
    }
    if (!j) return;
    const over = p.mode === 'fermo' || p.mode === 'steso';
    if (over) { this.fail(p.mode === 'fermo' ? 'arresto' : 'ricovero'); return; }

    // a car somebody still needs is now a fire, or a reef
    for (const s of j.m.steps.slice(j.i)) {
      const g = s.goal;
      if (g.do === 'distruggi') continue;
      const name = 'car' in g ? g.car : undefined;
      if (name && j.cars.has(name) && Missions.lost(this.carOf(name))) { this.fail('auto'); return; }
    }

    const s = j.m.steps[j.i], g = s.goal, at = (x: number, z: number, r: number) => Math.hypot(p.x - x, p.z - z) < r;
    const slow = Math.hypot(p.vx, p.vz) < 2, up = p.mode === 'piedi' || p.mode === 'guida';
    const inside = (name?: string) => !name || (p.mode === 'guida' && p.vehicle === j.cars.get(name));
    let ok = false;
    if (g.do === 'vai') { const q = w.city.place(g.place); ok = up && inside(g.car) && at(q.x, q.z, q.radius + 1.5); }
    else if (g.do === 'prendi') ok = inside(g.car);
    else if (g.do === 'consegna') { const q = w.city.place(g.place); ok = inside(g.car) && slow && at(q.x, q.z, q.radius + 1.5); }
    else if (g.do === 'raccogli') {
      if (up && inside(g.car)) {
        const got = j.left.find((id) => { const q = w.city.place(id); return at(q.x, q.z, 3.6); });
        if (got) { const q = w.city.place(got); j.left = j.left.filter((x) => x !== got); j.n++; w.events.push({ type: 'pacco', x: q.x, z: q.z }); }
      }
      ok = !j.left.length;
    } else if (g.do === 'investi') {
      for (const e of w.events) if (e.type === 'colpito' && e.car && (g.what === 'agenti') === (e.who === 'agente') && (g.what !== 'vecchiette' || e.who === 'vecchietta')) j.n++;
      ok = j.n >= g.n;
    } else if (g.do === 'elimina') {
      for (const e of w.events) if (e.type === 'steso' && (g.what === 'agenti') === (e.who === 'agente') && (g.what !== 'vecchiette' || e.who === 'vecchietta')) j.n++;
      ok = j.n >= g.n;
    } else if (g.do === 'spacca') {
      for (const e of w.events) if (e.type === 'oggetto' && e.mine && BREAKABLES[g.what].includes(e.kind)) j.n++;
      ok = j.n >= g.n;
    } else if (g.do === 'distruggi') ok = Missions.lost(this.carOf(g.car));
    else if (g.do === 'semina') ok = !w.police || w.police.wanted.level === 0;
    else if (g.do === 'vernicia') ok = w.events.some((e) => e.type === 'vernice');
    else if (g.do === 'guadagna') { for (const e of w.events) if (e.type === 'soldi' && e.amount > 0) j.n += e.amount; ok = j.n >= g.n; }
    else if (g.do === 'resisti') {
      // lost them already? Somebody has recognised you.
      if (s.stamps && w.police && w.police.wanted.level === 0) w.police.accuse(s.stamps);
      j.n += DT; ok = j.n >= g.n;
    } else { j.n += DT; ok = j.n >= g.n; }

    if (ok) { this.next(); return; }
    if (s.time && !this.talk.length && !this.line) { j.t -= DT; if (j.t <= 0) this.fail('tempo'); }
  }

  private next() {
    const j = this.job!, w = this.w;
    if (j.i + 1 < j.m.steps.length) { w.events.push({ type: 'missione', what: 'tappa', title: j.m.title, reward: 0 }); this.enter(j.i + 1); return; }
    this.job = null;
    this.done.add(j.m.id);
    this.hush();
    this.talk = [...j.m.won];
    w.purse.money += j.m.reward;
    w.purse.mult = Math.min(9, w.purse.mult + 1);
    w.events.push({ type: 'missione', what: 'riuscita', title: j.m.title, reward: j.m.reward });
    this.crowd();
  }
  private fail(why: Failure) {
    const j = this.job!, l = j.m.lost;
    this.job = null;
    this.hush();
    if (l.length) this.talk = [l[Math.floor(this.w.rand() * l.length)]];
    this.w.events.push({ type: 'missione', what: 'fallita', title: j.m.title, reward: 0, why });
    this.crowd();
  }
  /** Walk away from it. */
  quit() { if (this.job) { this.job = null; this.hush(); this.crowd(); } }

  /** Everything worth pointing at. */
  marks(): Mark[] {
    const j = this.job, w = this.w;
    if (!j) return this.ringing().map((q) => ({ kind: 'telefono', x: q.x, z: q.z, r: 1.4, vehicle: -1 }));
    const g = j.m.steps[j.i].goal, place = (id: string, kind: 'meta' | 'pacco'): Mark => { const q = w.city.place(id); return { kind, x: q.x, z: q.z, r: kind === 'pacco' ? 1.6 : q.radius + 1.5, vehicle: -1 }; };
    const car = (name: string): Mark[] => { const v = this.carOf(name); return v ? [{ kind: 'auto', x: v.x, z: v.z, r: v.spec.halfL + 0.6, vehicle: v.id }] : []; };
    // the right car comes before the right place
    if ('car' in g && g.car && g.do !== 'distruggi' && w.player.vehicle !== j.cars.get(g.car)) return car(g.car);
    if (g.do === 'vai' || g.do === 'consegna') return [place(g.place, 'meta')];
    if (g.do === 'raccogli') return j.left.map((id) => place(id, 'pacco'));
    if (g.do === 'distruggi') return car(g.car);
    if (g.do === 'vernicia') return w.city.garages.map((q) => ({ kind: 'meta', x: q.x, z: q.z, r: 2.6, vehicle: -1 }));
    return [];
  }
  /** What the notebook in the corner says. */
  note(): { title: string; text: string; count: string; time: number } | null {
    const j = this.job;
    if (!j) return null;
    const s = j.m.steps[j.i], g = s.goal;
    const count = g.do === 'investi' || g.do === 'elimina' || g.do === 'spacca' ? `${Math.min(j.n, g.n)} / ${g.n}` : g.do === 'raccogli' ? `${j.n} / ${g.places.length}`
      : g.do === 'guadagna' ? `${Math.min(j.n, g.n)} / ${g.n}` : g.do === 'resisti' || g.do === 'aspetta' ? `${Math.max(0, Math.ceil(g.n - j.n))} s` : '';
    return { title: j.m.title, text: s.text, count, time: s.time ? j.t : -1 };
  }

  /** The car this step wants destroyed, -1 if none: guns should know what they're for. */
  prey(): number { const g = this.current?.goal; return g?.do === 'distruggi' ? this.job!.cars.get(g.car) ?? -1 : -1; }

  save(): Progress { return { ...this.w.purse, done: [...this.done], arms: { ...this.w.arms.ammo } }; }
  restore(p: Progress) { Object.assign(this.w.purse, { money: p.money, mult: p.mult }); this.done.clear(); for (const id of p.done) this.done.add(id); for (const id of WEAPON_IDS) if (p.arms?.[id]) this.w.arms.ammo[id] = p.arms[id]; }
}
