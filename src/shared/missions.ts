import { DT } from './constants';
import { BREAKABLES, type Choice, type Line, type Mission, type Step } from './missionfile';
import { VEHICLES } from './vehicles';
import { WEAPON_IDS, type Pockets } from './weapons';
import { NO_INPUT, type Input, type Vehicle, type World } from './world';

export interface Mark { kind: 'telefono' | 'meta' | 'pacco' | 'auto'; x: number; z: number; r: number; /** Vehicle, when the mark sits on one. */ vehicle: number; /** Worth writing next to it. */ label?: string }
export interface Progress { money: number; mult: number; done: string[]; arms?: Pockets; /** Mission id -> the ending picked. */ choices?: Record<string, string> }
export type Failure = 'arresto' | 'ricovero' | 'auto' | 'tempo' | 'danni';

interface Job { m: Mission; i: number; t: number; n: number; left: string[]; cars: Map<string, number>; duties: Map<number, Duty> }
/** What a car with orders is up to: tailing another one, or on its way somewhere. */
interface Duty { follows: string | null; to: string | null; speed: number; field: Int32Array | null; direct: boolean; free: boolean; /** Seconds until not having caught up yet counts as never. 0 = has had you in sight. */ late: number }
const ANSWER = 2.6;
/** Metres after which people stop tailing you and start telling the story. */
const SHAKEN = 90;

/** Whoever is on the phone, and what they want this time. Runs inside the simulation: same input, same mess. */
export class Missions {
  list: Mission[] = [];
  readonly done = new Set<string>();
  readonly choices = new Map<string, string>();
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
    this.job = { m, i: 0, t: 0, n: 0, left: [], cars: new Map(), duties: new Map() };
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
      const lead = p.follows ? this.carOf(p.follows) : null;
      if (p.follows || p.to || p.speed) j.duties.set(v.id, { follows: p.follows ?? null, to: p.to ?? null, speed: p.speed ?? spec.maxSpeed * 0.8, field: null, direct: !!lead, free: false, late: 60 });
      const at = w.city.place(p.place), roads = w.traffic?.roads;
      if (lead?.ai && roads && this.queue(v, lead)) { v.hot = true; continue; }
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

  /** Takes its place in the procession: same lane, a couple of cells behind whoever is in front. */
  private queue(v: Vehicle, lead: Vehicle): boolean {
    const w = this.w, roads = w.traffic!.roads;
    let n = roads.nearest(lead.x, lead.z, lead.h, 20);
    for (let back = 0; n && back < 6; back++) {
      const d: number = n.d, before: number | undefined = n.prev.find((q) => roads.nodes[q].d === d);
      n = before === undefined ? null : roads.nodes[before];
      if (!n || Math.hypot(n.x - lead.x, n.z - lead.z) < 13.5) continue;
      for (const o of w.live) if (o.role === 'traffico' && o.id !== w.player.vehicle && Math.hypot(o.x - n.x, o.z - n.z) < 13) w.retire(o);
      if (w.traffic!.enter(v, n)) return true;
    }
    return false;
  }

  private enter(i: number) {
    const j = this.job!, s = j.m.steps[i], g = s.goal;
    j.i = i; j.n = 0; j.t = s.time;
    j.left = g.do === 'raccogli' ? [...g.places] : g.do === 'stacca' ? [...g.cars] : [];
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

  /** The wheel of a car with orders. Null: no orders, drive like everybody else. */
  control(v: Vehicle): Input | null {
    const w = this.w, j = this.job, d = j?.duties.get(v.id), t = w.traffic;
    if (!j || !d || d.free || !v.ai || !t) return null;
    let lead = d.follows ? this.carOf(d.follows) : null;
    // a procession: each behind the next, until somebody steals the guest of honour. Then it's everybody for himself.
    for (let up = lead; up;) { if (up.id === w.player.vehicle) { lead = up; break; } const o = j.duties.get(up.id); up = o?.follows ? this.carOf(o.follows) : null; }
    if (d.follows && Missions.lost(lead)) return null;
    if (!lead && !d.to) return t.drive(v, v.ai, d.speed, t.wander);
    const at = lead ?? w.city.place(d.to!), dist = Math.hypot(at.x - v.x, at.z - v.z), speed = Math.hypot(v.vx, v.vz), chase = !!lead && lead.id === w.player.vehicle;
    if (!d.field || (lead && (w.tick + v.id * 7) % 40 === 0)) { const n = t.roads.nearest(at.x, at.z, lead ? lead.h : null, 130); if (n) d.field = t.roads.distances(n.id); }
    if (lead && (w.tick + v.id) % 6 === 0) {
      const was = d.direct;
      d.direct = dist < (chase ? 45 : 20) && w.sees(v.x, v.z, lead.x, lead.z, true);
      if (was && !d.direct) t.reroute(v, v.ai);
    }
    const pace = lead ? Math.hypot(lead.vx, lead.vz) : 0;
    // they'll shunt you down the road, but once you've stopped they only lean on the horn
    if (!lead ? dist < 14 : chase ? pace < 2 && dist < 6.5 : dist < 7.5 + speed * 0.5) return { ...NO_INPUT, brake: speed > 0.8 ? 1 : 0, handbrake: speed <= 0.8 };
    const want = !lead ? d.speed : chase ? Math.min(d.speed, pace + 4 + dist * 0.3) : Math.min(d.speed, Math.max(2, pace + (dist - 9) * 0.7));
    if (d.direct && lead) { v.ai.blocked = 0; return t.steerTo(v, v.ai, lead.x, lead.z, want, speed); }
    const f = d.field;
    return t.drive(v, v.ai, Math.max(3, want), f ? (n) => n.next.reduce((a, b) => ((f[b.to] < 0 ? 1e6 : f[b.to]) < (f[a.to] < 0 ? 1e6 : f[a.to]) ? b : a)) : t.wander);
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

    if (j.m.steps[j.i].whole) {
      const g = j.m.steps[j.i].goal, v = 'car' in g && g.car ? this.carOf(g.car) : null;
      if (v && 1 - v.damage < j.m.steps[j.i].whole) { this.fail('danni'); return; }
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
    } else if (g.do === 'stacca') {
      if (inside(g.car)) for (const name of j.left) {
        const v = this.carOf(name);
        const d = v && j.duties.get(v.id), far = v ? Math.hypot(v.x - p.x, v.z - p.z) : Infinity;
        if (d) d.late = far < SHAKEN * 0.7 ? 0 : Math.max(0, d.late - DT); // nobody is shaken off before showing up
        if (!Missions.lost(v) && (far < SHAKEN || (d && d.late > 0))) continue;
        j.left = j.left.filter((x) => x !== name); j.n++;
        if (d) { d.free = true; if (v!.ai) w.traffic?.reroute(v!, v!.ai); }
        w.events.push({ type: 'pacco', x: p.x, z: p.z });
      }
      ok = !j.left.length;
    } else if (g.do === 'scegli') {
      const c = inside(g.car) && slow && up ? g.from.find((o) => { const q = w.city.place(o.place); return at(q.x, q.z, q.radius + 1.5); }) : undefined;
      if (c) { this.next(c); return; }
    } else { j.n += DT; ok = j.n >= g.n; }

    if (ok) { this.next(); return; }
    if (s.time && !this.talk.length && !this.line) { j.t -= DT; if (j.t <= 0) this.fail('tempo'); }
  }

  /** Say something outside of any job: the story does this between one phone call and the next. */
  tell(lines: Line[]) { this.talk.push(...lines); }

  private next(choice?: Choice) {
    const j = this.job!, w = this.w, reward = choice?.reward ?? j.m.reward;
    if (j.i + 1 < j.m.steps.length) { w.events.push({ type: 'missione', what: 'tappa', title: j.m.title, reward: 0 }); this.enter(j.i + 1); return; }
    this.job = null;
    this.done.add(j.m.id);
    this.hush();
    if (choice) this.choices.set(j.m.id, choice.name);
    this.talk = [...(choice?.won ?? []), ...j.m.won];
    w.purse.money += reward;
    w.purse.mult = Math.min(9, w.purse.mult + 1);
    w.events.push({ type: 'missione', what: 'riuscita', title: j.m.title, reward, id: j.m.id });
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
    if (g.do === 'scegli') return g.from.map((c) => ({ ...place(c.place, 'meta'), label: c.text }));
    if (g.do === 'vernicia') return w.city.garages.map((q) => ({ kind: 'meta', x: q.x, z: q.z, r: 2.6, vehicle: -1 }));
    return [];
  }
  /** What the notebook in the corner says. */
  note(): { title: string; text: string; count: string; time: number; /** 0..1 left of whatever must arrive in one piece, -1 if nobody cares. */ whole: number } | null {
    const j = this.job;
    if (!j) return null;
    const s = j.m.steps[j.i], g = s.goal;
    const count = g.do === 'investi' || g.do === 'elimina' || g.do === 'spacca' ? `${Math.min(j.n, g.n)} / ${g.n}` : g.do === 'raccogli' ? `${j.n} / ${g.places.length}` : g.do === 'stacca' ? `${j.n} / ${g.cars.length}`
      : g.do === 'guadagna' ? `${Math.min(j.n, g.n)} / ${g.n}` : g.do === 'resisti' || g.do === 'aspetta' ? `${Math.max(0, Math.ceil(g.n - j.n))} s` : '';
    return { title: j.m.title, text: s.text, count, time: s.time ? j.t : -1, whole: s.whole && 'car' in g && g.car ? 1 - (this.carOf(g.car)?.damage ?? 1) : -1 };
  }

  /** The car this step wants destroyed, -1 if none: guns should know what they're for. */
  prey(): number { const g = this.current?.goal; return g?.do === 'distruggi' ? this.job!.cars.get(g.car) ?? -1 : -1; }

  save(): Progress { return { ...this.w.purse, done: [...this.done], arms: { ...this.w.arms.ammo }, choices: Object.fromEntries(this.choices) }; }
  restore(p: Progress) { Object.assign(this.w.purse, { money: p.money, mult: p.mult }); this.done.clear(); for (const id of p.done) this.done.add(id); this.choices.clear(); for (const [k, c] of Object.entries(p.choices ?? {})) this.choices.set(k, c); for (const id of WEAPON_IDS) if (p.arms?.[id]) this.w.arms.ammo[id] = p.arms[id]; }
}
