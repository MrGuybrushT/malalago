import { readFileSync } from 'node:fs';
import { validateMap, type CityMapFile } from '../src/shared/citymap';
import { paint, rectCells } from '../src/shared/mapedit';
import { lampAt } from '../src/shared/lights';
import { newMap } from '../src/shared/mapfile';
import { STAMPS } from '../src/shared/police';
import { mulberry32 } from '../src/shared/rng';
import { NO_INPUT, World, wrapAngle, type Input, type Vehicle } from '../src/shared/world';
import { check, done } from './check';

const map: CityMapFile = JSON.parse(readFileSync(new URL('./fixtures/quartiere-prova.json', import.meta.url), 'utf8'));
const on = (p: Partial<Input>): Input => ({ ...NO_INPUT, ...p });
const speed = (v: { vx: number; vz: number }) => Math.hypot(v.vx, v.vz);
const only = process.argv[2]; // run one group: useful to split the suite over several cores
const group = (name: string, fn: () => void) => { if (!only || only === name) fn(); };

/** Somebody watching the traffic from the pavement. The plan's promise: ten minutes, no eternal jams. */
group('traffico', () => {
  const w = new World(map), t0 = performance.now();
  let still = 0, samples = 0, sum = 0, slow = 0, wet = 0;
  for (let t = 0; t < 36000; t++) {
    Object.assign(w.player, { x: 32.3 * 8, z: 24.4 * 8, mode: 'piedi', health: 100 });
    w.step(NO_INPUT);
    wet += w.events.filter((e) => e.type === 'tuffo').length;
    if (t % 60) continue;
    for (const v of w.live) if (v.ai) { samples++; sum += speed(v); if (speed(v) < 1) slow++; still = Math.max(still, v.ai.still); }
  }
  const cars = w.live.filter((v) => v.ai).length;
  check('traffico: dopo dieci minuti c\'è ancora', cars >= 12, `${cars} auto`);
  check('traffico: nessun ingorgo eterno', still < 45, `il più sfortunato fermo ${still.toFixed(0)} s`);
  check('traffico: scorre', (sum / samples) * 3.6 > 20 && slow / samples < 0.3, `media ${((sum / samples) * 3.6).toFixed(0)} km/h, fermi ${((100 * slow) / samples).toFixed(0)}%`);
  check('traffico: nessuno finisce nel lago da solo', wet === 0);
  check('folla: un tick costa poco', (performance.now() - t0) / 36000 < 1.5, `${(((performance.now() - t0) / 36000) * 1000).toFixed(0)} µs`);
});

group('gente', () => {
  const w = new World(map);
  for (let t = 0; t < 600; t++) w.step(NO_INPUT);
  const folk = w.peds.filter((q) => q.active);
  check('gente: c\'è', folk.length > 15, `${folk.length} pedoni`);
  check('gente: nessuno nei muri', folk.every((q) => !w.city.buildings.some((b) => q.x > b.x0 && q.x < b.x1 && q.z > b.z0 && q.z < b.z1)));
  const from = folk.map((q) => [q.x, q.z]);
  for (let t = 0; t < 600; t++) w.step(NO_INPUT);
  check('gente: cammina', folk.filter((q, i) => q.active && Math.hypot(q.x - from[i][0], q.z - from[i][1]) > 4).length > folk.length * 0.6);

  // run someone over, with an audience
  const v = w.vehicles[0], q = w.people!.spawn(31 * 8, 20 * 8)!, eye = w.people!.spawn(32.4 * 8, 21 * 8)!;
  for (const o of w.live) if (o !== v && Math.hypot(o.x - 248, o.z - 160) < 45) w.retire(o);
  Object.assign(q, { node: 0, last: 0, wait: 99, dodge: 99, pace: 0 }); eye.wait = 99;
  Object.assign(v, { x: 31 * 8, z: 23 * 8, h: Math.PI, vx: 0, vz: -22, driven: true });
  Object.assign(w.player, { x: v.x, z: v.z, mode: 'guida', vehicle: v.id });
  let felled = false;
  for (let t = 0; t < 90; t++) { w.step(on({ throttle: 1 })); felled ||= w.events.some((e) => e.type === 'investito'); }
  check('gente: a 80 all\'ora non ci si rialza', felled && q.hp <= 0);
  check('gente: chi vede, parla', w.police!.wanted.weight > 0, `peso ${w.police!.wanted.weight.toFixed(0)}`);
});

group('furto', () => {
  const w = new World(map);
  for (let t = 0; t < 300; t++) w.step(NO_INPUT);
  const v = w.live.find((o) => o.ai && !o.spec.police && w.doorOf(o))!;
  const at = w.doorOf(v)!;
  v.vx = v.vz = 0; v.ai!.pause = 5;
  Object.assign(w.player, { x: at[0], z: at[1], mode: 'piedi', vx: 0, vz: 0 });
  w.step(on({ action: true }));
  const out = w.peds.some((q) => q.active && q.mode === 'ruzzola' && Math.hypot(q.x - v.x, q.z - v.z) < 3);
  for (let t = 0; t < 40; t++) w.step(NO_INPUT);
  check('furto: il conducente scende, senza volerlo', out && v.ai === null);
  check('furto: e tu sali', w.driving === v);
});

/** Give the player a case file of the wanted thickness, with an officer who has just read it. */
const accuse = (w: World, level: number) => { w.police!.wanted.weight = STAMPS[level - 1]; w.police!.report(1, w.player.x, w.player.z); Object.assign(w.police!.wanted, { weight: STAMPS[level - 1] + 1, level, unseen: 0, x: w.player.x, z: w.player.z }); };

group('polizia', () => {
  const w = new World(map);
  for (let t = 0; t < 120; t++) w.step(NO_INPUT);
  accuse(w, 1);
  let end = '', at = 0;
  for (let t = 0; t < 90 * 60 && !end; t++) { if (w.police!.wanted.level < 1) accuse(w, 1); w.step(NO_INPUT); const e = w.events.find((x) => x.type === 'fine'); if (e?.type === 'fine') { end = e.how; at = t / 60; } }
  check('polizia: chi sta fermo finisce dentro', end === 'fermo', `${at.toFixed(0)} s`);
  for (let t = 0; t < 330; t++) w.step(NO_INPUT);
  check('polizia: e poi si ricomincia puliti', w.player.mode === 'piedi' && w.player.health === 100 && w.police!.wanted.level === 0);

  const h = new World(map);
  for (let t = 0; t < 60; t++) h.step(NO_INPUT);
  accuse(h, 2);
  let clean = 0;
  for (let t = 0; t < 90 * 60 && !clean; t++) {
    for (const v of h.live) if (v.spec.police) h.retire(v); // a lucky evening
    h.step(NO_INPUT);
    if (h.police!.wanted.level === 0) clean = t / 60;
  }
  check('polizia: se nessuno ti vede, la pratica si perde', clean > 10 && clean < 60, `${clean.toFixed(0)} s da due timbri`);

  const g = new World(map);
  for (let t = 0; t < 60; t++) g.step(NO_INPUT);
  let shots = 0, over = '';
  for (let t = 0; t < 120 * 60 && !over; t++) { if (g.police!.wanted.level < 4) accuse(g, 4); g.step(on({ moveX: Math.sin(t / 200), moveZ: Math.cos(t / 200), run: true })); for (const e of g.events) { if (e.type === 'sparo') shots++; if (e.type === 'fine') over = e.how; } }
  check('polizia: a quattro timbri si spara', shots > 0, `${shots} colpi, finita: ${over || 'mai'}`);
  check('polizia: e non si invecchia', over !== '');
});

group('blocchi', () => {
  const w = new World(map), v = w.vehicles.find((c) => c.spec.id === 'sportiva')!;
  let seen = 0, sealed = 0, first = 0;
  for (let t = 0; t < 60 * 60 && seen < 3; t++) {
    // up and down the long avenue, level three
    if (t % 240 === 0) Object.assign(v, { x: 6 * 8, z: 26.6 * 8, h: Math.PI / 2, vx: 20, vz: 0, driven: true, damage: 0, burning: 0, wreck: 0 });
    Object.assign(w.player, { x: v.x, z: v.z, mode: 'guida', vehicle: v.id, health: 100 });
    accuse(w, 3);
    const was = new Set(w.live.filter((c) => c.spec.police).map((c) => c.id));
    w.step(on({ throttle: 1 }));
    const row = w.live.filter((c) => c.spec.police && !was.has(c.id) && Math.hypot(c.vx, c.vz) < 0.5);
    if (!row.length) continue;
    seen++; first ||= t / 60;
    // walk across the street at the block: is there a gap a car fits through without touching anything?
    const a = row[0], along = Math.abs(Math.sin(a.h)) > 0.7 ? 'z' : 'x', fixed = a[along]; // the cars lie across the way through
    let gap = 0, widest = 0;
    for (let s = -20; s <= 20; s += 0.25) {
      const x = along === 'z' ? a.x + s : fixed, z = along === 'z' ? fixed : a.z + s;
      gap = w.city.codeAt(x, z) === '#' && !row.some((c) => Math.hypot(c.x - x, c.z - z) < c.spec.halfL * 0.95) ? gap + 0.25 : 0;
      widest = Math.max(widest, gap);
    }
    if (widest < 4) sealed++;
  }
  check('blocchi: dal terzo timbro ti aspettano al varco', seen >= 3 && first < 10, `il primo dopo ${first.toFixed(0)} s`);
  check('blocchi: chiudono la strada, non una corsia', sealed === seen, `${sealed} su ${seen}`);
});

group('parcheggi', () => {
  const w = new World(map), bays = w.city.bays;
  check('parcheggi: ce n\'è, e non ovunque', bays.length > 30 && bays.length < 260, `${bays.length} posti`);
  check('parcheggi: mai davanti a Lete o a una cabina', bays.every((b) => w.city.garages.every((g) => Math.hypot(g.front.x - b.x, g.front.z - b.z) > 5) && w.city.file.places.every((p) => Math.hypot(p.x * 8 - b.x, p.y * 8 - b.z) > 4)));
  Object.assign(w.player, { x: 32.3 * 8, z: 24.4 * 8 });
  w.step(NO_INPUT);
  const parked = w.live.filter((v) => v.role === 'sosta'), at = parked.map((v) => [v.x, v.z, v.color].join());
  check('parcheggi: qualche auto in sosta', parked.length >= 6, `${parked.length} auto attorno`);
  check('parcheggi: fuori dai muri', parked.every((v) => w.city.buildings.every((b) => v.x < b.x0 - 0.9 || v.x > b.x1 + 0.9 || v.z < b.z0 - 0.9 || v.z > b.z1 + 0.9)));
  for (let t = 0; t < 7200; t++) { Object.assign(w.player, { x: 32.3 * 8, z: 24.4 * 8, mode: 'piedi', health: 100 }); w.step(NO_INPUT); }
  const moved = parked.filter((v, i) => v.active && Math.hypot(v.x - Number(at[i].split(',')[0]), v.z - Number(at[i].split(',')[1])) > 0.6).length;
  check('parcheggi: il traffico non se le porta via', moved <= parked.length * 0.2, `${moved} spostate in due minuti`);
  Object.assign(w.player, { x: 60, z: 70 }); for (let t = 0; t < 60; t++) w.step(NO_INPUT);
  w.opening = true; Object.assign(w.player, { x: 32.3 * 8, z: 24.4 * 8 }); w.step(NO_INPUT); for (let t = 0; t < 60; t++) w.step(NO_INPUT);
  const again = new Set(w.live.filter((v) => v.role === 'sosta').map((v) => [Math.round(v.x), Math.round(v.z), v.color].join()));
  const same = at.filter((a) => { const [x, z, c] = a.split(','); return again.has([Math.round(+x), Math.round(+z), c].join()); }).length;
  check('parcheggi: torni e sono ancora quelle', same >= at.length * 0.6, `${same} su ${at.length}`);
});

group('semafori', () => {
  const w = new World(map), v = w.vehicles.find((c) => c.spec.id === 'sportiva')!;
  check('semafori: ci sono, e non a ogni angolo', w.city.signals.length > 20 && w.city.signals.length < 80, `${w.city.signals.length} pali`);
  check('semafori: mai verde per tutti', [...Array(1200).keys()].every((t) => lampAt(4, 0, t) === 'rosso' || lampAt(4, 1, t) === 'rosso'));
  let cross = 0, red = 0;
  const last = new Map<number, number>();
  for (let t = 0; t < 7200; t++) {
    Object.assign(w.player, { x: 32.3 * 8, z: 24.4 * 8, mode: 'piedi', health: 100 });
    w.step(NO_INPUT);
    for (const o of w.live) {
      const j = o.ai ? w.city.lit[Math.floor(o.z / 8) * 64 + Math.floor(o.x / 8)] ?? -1 : -1;
      if (j >= 0 && last.get(o.id) === -1) { cross++; const d = Math.abs(o.vx) > Math.abs(o.vz) ? (o.vx > 0 ? 1 : 3) : o.vz > 0 ? 2 : 0; if (lampAt(j, d, w.tick) === 'rosso' && speed(o) > 2) red++; }
      last.set(o.id, j);
    }
  }
  check('semafori: il traffico li rispetta, più o meno come da noi', cross > 60 && red / cross < 0.08, `${red} rossi bruciati su ${cross}`);

  // through a red with and without an audience
  const s = w.city.signals.find((q) => q.dir === 1)!, pole = w.city.props[s.prop];
  const jump = (audience: boolean) => {
    w.police!.forget();
    for (const o of w.live) if (o !== v && Math.hypot(o.x - pole.x, o.z - pole.z) < 70) w.retire(o);
    while (lampAt(s.junction, 1, w.tick + 40) !== 'rosso' || lampAt(s.junction, 1, w.tick + 5) !== 'rosso') { w.tick++; }
    Object.assign(v, { x: pole.x - 5, z: pole.z - 2.7, h: Math.PI / 2, vx: 15, vz: 0, driven: true });
    Object.assign(w.player, { x: v.x, z: v.z, vx: 15, mode: 'guida', vehicle: v.id });
    if (audience) { const u = w.vehicles.find((c) => c.spec.police)!; w.police!.unitOf(u)!.crew = 2; w.activate(u, pole.x - 22, pole.z - 2.7, Math.PI / 2); }
    let why = '';
    for (let t = 0; t < 30; t++) { w.step(on({ throttle: 1 })); for (const e of w.events) if (e.type === 'ricercato' && e.up) why = e.why ?? 'altro'; }
    return `${w.police!.wanted.level} ${why}`;
  };
  check('semafori: rosso senza testimoni, amici come prima', jump(false) === '0 ');
  check('semafori: rosso davanti a una pattuglia, primo timbro', jump(true) === '1 rosso');
});

group('carrozzeria', () => {
  const w = new World(map);
  let ok = 0, blocked = '', out = 0;
  w.city.garages.forEach((g) => {
    const v = w.vehicles.find((c) => c.spec.id === 'furgone')!; // the biggest thing anyone will try it with
    const inX = Math.sin(g.h), inZ = Math.cos(g.h);
    for (const o of w.live) if (o !== v && Math.hypot(o.x - g.x, o.z - g.z) < 40) w.retire(o);
    Object.assign(v, { x: g.x - inX * 12, z: g.z - inZ * 12, h: g.h, vx: 0, vz: 0, damage: 0.8, burning: 0, driven: true });
    Object.assign(w.player, { x: v.x, z: v.z, mode: 'guida', vehicle: v.id });
    accuse(w, 5);
    w.purse.money = 1000;
    const color = v.color;
    let started = 0, painted = false;
    for (let t = 0; t < 900 && !painted; t++) {
      const left = (g.x - v.x) * inX + (g.z - v.z) * inZ;
      w.step(w.service ? on({ throttle: 1, action: true }) : on({ throttle: speed(v) < Math.min(6, left * 1.5) ? 0.6 : 0, brake: speed(v) > left * 1.5 + 0.5 && speed(v) > 0.5 ? 1 : 0 }));
      if (w.service) started ||= t;
      painted = started > 0 && !w.service;
    }
    if (painted && v.damage === 0 && v.color !== color && w.police!.wanted.level === 0 && w.player.mode === 'guida') ok++; else blocked += `${g.id} `;
    // nose out, and it doesn't start all over again
    for (let t = 0; t < 120; t++) w.step(on({ throttle: 0.5 }));
    if (!w.service && Math.hypot(v.x - g.x, v.z - g.z) > 6) out++;
  });
  check('carrozzeria: ripara, cambia colore e fa sparire la pratica', ok === 3, blocked || '3 su 3, col furgone');
  check('carrozzeria: si esce di muso', out === 3, `${out} su 3`);
});

/** Reported by the first customer: a patrol car shut in with him, and one tap on the way out reopened the file. */
group('intrusi', () => {
  let inside = 0, trapped = 0, reopened = 0, served = 0, tries = 0;
  const w = new World(map);
  w.city.garages.forEach((g) => { for (const [n, gap] of [[1, 7], [2, 9], [1, 12]] as const) {
    tries++;
    const inX = Math.sin(g.h), inZ = Math.cos(g.h), v = w.vehicles.find((c) => c.spec.id === 'sportiva')!;
    w.police!.forget();
    for (const o of w.live) if (o !== v && Math.hypot(o.x - g.x, o.z - g.z) < 45) w.retire(o);
    w.purse.money = 9999;
    Object.assign(v, { x: g.x - inX * 9, z: g.z - inZ * 9, h: g.h, vx: inX * 6, vz: inZ * 6, damage: 0, burning: 0, wreck: 0, driven: true });
    Object.assign(w.player, { x: v.x, z: v.z, mode: 'guida', vehicle: v.id, health: 100 });
    const chase = w.vehicles.filter((c) => c.spec.id === 'pattuglia' && !c.active).slice(0, n);
    chase.forEach((c, i) => { w.activate(c, g.x - inX * (9 + gap + i * 6), g.z - inZ * (9 + gap + i * 6), g.h); c.driven = true; c.ai = w.traffic!.newDriver(w.traffic!.roads.nearest(c.x, c.z, null)!); w.police!.unitOf(c)!.crew = 2; Object.assign(c, { vx: inX * 14, vz: inZ * 14 }); });
    accuse(w, 2);
    const within = (c: Vehicle) => c.x > g.area.x0 && c.x < g.area.x1 && c.z > g.area.z0 && c.z < g.area.z1;
    let started = false, over = false;
    for (let t = 0; t < 900 && !over; t++) {
      const left = (g.x - v.x) * inX + (g.z - v.z) * inZ;
      w.player.health = 100; v.damage = Math.min(v.damage, 0.5);
      w.step(on({ throttle: speed(v) < Math.min(6, left * 1.5) ? 0.6 : 0, brake: speed(v) > left * 1.5 + 0.5 && speed(v) > 0.5 ? 1 : 0 }));
      if (w.live.some((c) => c.spec.police && within(c))) inside++;
      if (w.service && !started) { started = true; if (w.live.some((c) => c !== v && within(c))) trapped++; }
      over = started && !w.service;
    }
    if (over) served++;
    // out in a hurry, straight through whoever is waiting at the door
    let up = 0;
    if (over) for (let t = 0; t < 150; t++) { w.step(on({ throttle: 0.5 })); for (const e of w.events) if (e.type === 'ricercato' && e.up) up++; }
    if (up) reopened++;
  } });
  check('intrusi: nessuna volante in carrozzeria, nemmeno spinta', inside === 0 && trapped === 0, `${inside} tick dentro, ${trapped} chiuse con te`);
  check('intrusi: ci si ripulisce anche con loro alle calcagna', served >= tries - 2, `${served} su ${tries}`);
  check('intrusi: sfiorarle all\'uscita non riapre la pratica', reopened === 0, `${reopened} riaperte su ${served}`);
  // three deliberate taps at the door, then the same ones a minute later
  const g = w.city.garages[0], v = w.vehicles.find((c) => c.spec.id === 'sportiva')!, tap = () => {
    const c = w.vehicles.find((o) => o.spec.id === 'pattuglia')!;
    for (const o of w.live) if (o !== v && Math.hypot(o.x - g.x, o.z - g.z) < 60) w.retire(o);
    for (let i = 0; i < 3; i++) {
      Object.assign(v, { x: g.x + 40, z: g.z, h: 0, vx: 0, vz: 9, damage: 0, burning: 0, driven: true }); Object.assign(w.player, { x: v.x, z: v.z, mode: 'guida', vehicle: v.id, health: 100 });
      w.activate(c, v.x, v.z + 5, 0); c.driven = true; c.ai = w.traffic!.newDriver(w.traffic!.roads.nearest(c.x, c.z, null)!); w.police!.unitOf(c)!.crew = 2;
      for (let t = 0; t < 40; t++) w.step(on({ throttle: 0.4 }));
    }
    return w.police!.wanted.weight;
  };
  w.police!.forget();
  Object.assign(v, { x: g.x, z: g.z, h: g.h, vx: 0, vz: 0, damage: 0, burning: 0, wreck: 0, driven: true }); Object.assign(w.player, { x: v.x, z: v.z, mode: 'guida', vehicle: v.id });
  w.purse.money = 9999; Object.assign(w, { served: -1 });
  for (let t = 0; t < 400 && !(t > 5 && !w.service); t++) w.step(NO_INPUT);
  const fresh = tap();
  w.police!.clear();
  for (let t = 0; t < 500; t++) w.step(NO_INPUT);
  w.police!.clear();
  check('intrusi: tregua appena usciti, poi basta', fresh === 0 && tap() > 0, `peso ${fresh.toFixed(0)} subito`);
});

/** Bortolo's customers, and what they do next. */
group('armi', () => {
  const m: CityMapFile = { ...map, places: [...map.places, { id: 'armeria_prova', x: 27, y: 46 }] };
  const quiet = () => { const w = new World(m); w.tuning.traffic = w.tuning.people = 0; w.step(NO_INPUT); for (const q of w.peds) q.active = false; for (const v of w.live) if (v.role !== 'fisso') w.retire(v); return w; };
  const put = (w: World, x: number, z: number, h = 0) => Object.assign(w.player, { x, z, h, vx: 0, vz: 0, mode: 'piedi', vehicle: -1, health: 100 });
  const victim = (w: World, x: number, z: number) => { const q = w.people!.spawn(x, z)!; Object.assign(q, { old: false, hp: 60, wait: 99, dodge: 99, pace: 0 }); return q; };
  {
    const w = quiet(), s = w.arms.stalls();
    check('armi: quattro cose sulla coperta', s.length === 4 && new Set(s.map((q) => q.weapon)).size === 4 && s.every((q) => w.isFree(q.x, q.z, 0.4)));
    put(w, s[0].x, s[0].z); w.purse.money = 299;
    w.step(on({ action: true })); w.step(NO_INPUT);
    check('armi: a credito no', w.arms.held === null && w.purse.money === 299);
    w.purse.money = 5000; w.step(on({ action: true })); w.step(NO_INPUT);
    check('armi: coi soldi sì', w.arms.held === 'zanzara' && w.arms.ammo.zanzara === 24 && w.purse.money === 4700);
    for (let i = 0; i < 6; i++) { w.step(on({ action: true })); w.step(NO_INPUT); }
    check('armi: a tasche piene non si paga', w.arms.ammo.zanzara === 96 && w.purse.money === 5000 - 4 * 300, `${w.arms.ammo.zanzara} colpi, ${w.purse.money} fr.`);
  }
  {
    const w = quiet(); put(w, 216, 372, Math.PI / 2); w.arms.give('zanzara');
    const q = victim(w, 226, 373);
    let screamed = 0;
    for (let t = 0; t < 90; t++) { w.step(on({ fire: t % 20 === 0 })); q.x = q.hp > 0 ? 226 : q.x; for (const e of w.events) if (e.type === 'grido') screamed++; }
    check('armi: si mira a chi hai davanti, due zanzare bastano', q.hp <= 0 && q.mode !== 'piedi' && screamed > 0, `restano ${w.arms.ammo.zanzara} colpi`);
    check('armi: e a terra non si spreca piombo', w.arms.aim() === null);
    for (let t = 0; t < 40; t++) w.step(NO_INPUT);
    const n = w.arms.ammo.zanzara!; for (let t = 0; t < 120; t++) w.step(on({ fire: true }));
    check('armi: la Zanzara è un colpo per volta', w.arms.ammo.zanzara === n - 1);
    w.arms.give('macinino'); for (let t = 0; t < 60; t++) w.step(on({ handbrake: true }));
    check('armi: il Macinino no', w.arms.ammo.macinino! <= 80 && w.arms.ammo.macinino! >= 77, `${90 - w.arms.ammo.macinino!} in un secondo`);
    w.arms.ammo = { nonno: 1, zanzara: 5 }; w.arms.held = 'nonno'; for (let t = 0; t < 60; t++) w.step(NO_INPUT); w.step(on({ fire: true }));
    const inHand = () => w.arms.held as string | null;
    check('armi: finiti i colpi si passa ad altro', inHand() === 'zanzara' && !('nonno' in w.arms.ammo));
    w.step(NO_INPUT); w.step(on({ next: true })); const bare = inHand(); w.step(NO_INPUT); w.step(on({ next: true }));
    check('armi: Q gira fra tasche e mani nude', bare === null && inHand() === 'zanzara');
    w.step(NO_INPUT); w.step(on({ next: true })); w.step(NO_INPUT); put(w, 216, 372); let slap = false; w.step(on({ handbrake: true })); slap = w.events.some((e) => e.type === 'pugno');
    check('armi: a mani nude resta la sberla', slap);
  }
  {
    // a wall in between: a building right on the street
    const w = quiet(), b = w.city.buildings.find((o) => o.garage === undefined && w.isFree((o.x0 + o.x1) / 2, o.z1 + 2, 0.4) && w.isFree((o.x0 + o.x1) / 2, o.z0 - 2, 0.4) && o.z1 - o.z0 < 18)!;
    put(w, (b.x0 + b.x1) / 2, b.z1 + 2, Math.PI); w.arms.give('zanzara');
    const q = victim(w, w.player.x, b.z0 - 2);
    const seen = w.arms.aim(); for (let t = 0; t < 120; t++) w.step(on({ fire: t % 20 === 0 }));
    check('armi: i muri fermano i colpi', seen === null && q.hp === 60);
  }
  {
    const w = quiet(), v = w.vehicles[0]; w.parkAt(v, 236, 356, 0); put(w, 228, 356, Math.PI / 2);
    w.arms.give('nonno', 48); const had = w.purse.money; let boom = 0;
    for (let t = 0; t < 40 * 60 && !boom; t++) { w.step(on({ fire: t % 55 === 0 })); w.player.h = Math.PI / 2; if (w.events.some((e) => e.type === 'esplosione')) boom = t / 60; }
    check('armi: un\'auto a pallettoni alla fine salta', boom > 3 && boom < 25, `${boom.toFixed(0)} s`);
    check('armi: e ti pagano il disturbo', w.purse.money > had);
  }
  {
    const w = quiet(); put(w, 216, 372, Math.PI / 2); w.arms.give('grappa');
    const a = victim(w, 226, 372), b = victim(w, 227, 373);
    w.step(on({ fire: true })); let fire = 0; for (let t = 0; t < 180; t++) { w.step(NO_INPUT); fire = Math.max(fire, w.arms.fires.length); for (const q of [a, b]) if (q.hp > 0) { q.x = 226; q.z = 372; } }
    check('armi: la grappa scalda una compagnia intera', fire === 1 && a.hp <= 0 && b.hp <= 0);
    for (let t = 0; t < 420; t++) w.step(NO_INPUT);
    check('armi: poi si spegne', w.arms.fires.length === 0);
    put(w, 226, 372); w.arms.fires.push({ x: 226, z: 372, t: 0 }); for (let t = 0; t < 60; t++) w.step(NO_INPUT);
    check('armi: e scalda anche te', w.player.health < 80, `${w.player.health.toFixed(0)}`);
  }
  {
    const w = quiet(), v = w.vehicles[0]; w.parkAt(v, 216, 356, 0); v.driven = true; Object.assign(w.player, { x: v.x, z: v.z, mode: 'guida', vehicle: v.id });
    w.arms.give('nonno'); w.step(on({ fire: true })); const kept = w.arms.ammo.nonno === 12;
    w.arms.give('macinino'); const q = victim(w, 226, 371); for (let t = 0; t < 180 && q.hp > 0; t++) { w.step(on({ fire: true })); q.x = 222; q.z = 364; }
    check('armi: dal finestrino sì, la doppietta no', kept && q.hp <= 0 && v.damage < 0.05);
    let shot = 0; for (let t = 0; t < 30; t++) { w.step(on({ handbrake: true })); shot += w.events.filter((e) => e.type === 'sparo').length; }
    check('armi: in auto il freno a mano resta un freno a mano', shot === 0);
  }
  {
    const w = quiet(); put(w, 216, 372, Math.PI / 2); w.arms.give('zanzara');
    const c = w.people!.spawn(224, 372, 'agente')!; const eye = victim(w, 214, 374); eye.wait = 99;
    for (let t = 0; t < 120 && c.hp > 0; t++) { w.player.health = 100; w.step(on({ fire: t % 20 === 0 })); }
    check('armi: un agente a terra non passa inosservato', c.hp <= 0 && w.police!.wanted.level >= 3, `${w.police!.wanted.level} timbri`);
    const left = w.arms.drops.length; for (const q of w.arms.drops) put(w, q.x, q.z); const n = w.arms.ammo.zanzara ?? 0; w.step(NO_INPUT);
    check('armi: ma lascia qualcosa', left === 1 && (w.arms.ammo.zanzara ?? 0) === n + 12);
    w.finish('fermo', 'arresto'); for (let t = 0; t < 400; t++) w.step(NO_INPUT);
    check('armi: in caserma te le tolgono', w.arms.held === null && !Object.keys(w.arms.ammo).length);
    w.arms.give('nonno'); w.purse.money = 9999; w.finish('fermo', 'arresto'); for (let t = 0; t < 60; t++) w.step(NO_INPUT); w.step(on({ action: true })); for (let t = 0; t < 400; t++) w.step(NO_INPUT);
    check('armi: con l\'avvocato no', w.arms.ammo.nonno === 12);
  }
  {
    const play = () => { const w = new World(m); w.arms.give('macinino', 360); w.arms.give('grappa', 8); w.arms.held = 'macinino'; const t0 = performance.now(); for (let t = 0; t < 1800; t++) { w.player.health = 100; w.step(on({ fire: true, next: t % 300 === 299, moveX: Math.sin(t / 90), moveZ: Math.cos(t / 90) })); } return [w.hash(), (performance.now() - t0) / 1800]; };
    const [a, ms] = play();
    check('armi: stesso input, stessa carneficina', a === play()[0]);
    check('armi: sparare non rallenta niente', Number(ms) < 1.5, `${(Number(ms) * 1000).toFixed(0)} µs a tick`);
  }
});

/** The same bot as the physics tests, with company. */
group('inseguimento', () => {
  const LAP = [[31, 26], [45, 26], [59.9, 26], [59.9, 48], [46, 48], [33, 48], [33, 44], [20, 44], [3, 44], [3, 26], [3, 9], [16.5, 9], [31, 9]];
  const run = () => {
    const w = new World(map), v = w.vehicles.find((c) => c.spec.id === 'sportiva')!;
    Object.assign(v, { x: 31 * 8, z: 43 * 8, h: Math.PI, driven: true });
    Object.assign(w.player, { x: v.x, z: v.z, mode: 'guida', vehicle: v.id });
    let i = 0, near = 0, seen = 0, units = 0, blocks = 0, still = 0, back = 0, over = '';
    let t = 0;
    for (; t < 90 * 60 && !over; t++) {
      if (w.police!.wanted.level < 4) accuse(w, 4);
      const [tx, tz] = [LAP[i % LAP.length][0] * 8, LAP[i % LAP.length][1] * 8], d = Math.hypot(tx - v.x, tz - v.z);
      if (d < 12) i++;
      const err = wrapAngle(Math.atan2(tx - v.x, tz - v.z) - v.h), s = speed(v), want = Math.max(7, Math.min(27, 9 + d * 0.33) * (1 - Math.min(1, Math.abs(err))));
      still = s < 1 ? still + 1 : 0;
      if (still > 30) { back = 50; still = 0; }
      const steer = Math.max(-1, Math.min(1, -err * 2.5));
      w.step(back-- > 0 ? on({ steer: -steer, brake: 1 }) : on({ steer, throttle: s < want ? 1 : 0, brake: s > want + 3 ? 1 : 0 }));
      for (const e of w.events) if (e.type === 'fine') over = e.cause;
      const cops = w.live.filter((c: Vehicle) => c.spec.police && c.ai);
      units = Math.max(units, cops.length);
      if (cops.some((c) => Math.hypot(c.x - v.x, c.z - v.z) < 25)) near++;
      if (w.police!.wanted.unseen < 1) seen++;
      if (cops.some((c) => c.ai && speed(c) < 0.1 && Math.abs(Math.sin(2 * c.h)) < 0.2)) blocks++;
    }
    return { t: t / 60, near: near / t, seen: seen / t, units, over, laps: i / LAP.length, hash: w.hash() };
  };
  const a = run();
  check('inseguimento: arrivano in tanti', a.units >= 4, `${a.units} mezzi`);
  check('inseguimento: ti stanno addosso', a.near > 0.2, `entro 25 m per il ${(a.near * 100).toFixed(0)}% del tempo, a vista per il ${(a.seen * 100).toFixed(0)}%`);
  check('inseguimento: ma si può resistere', a.t > 25, `${a.t.toFixed(0)} s, ${a.over || 'ancora in fuga'}, giri ${a.laps.toFixed(1)}`);
  check('folla: stesso input, stesso mondo', a.hash === run().hash);
});
/** Streets nobody sane would paint. The editor lets you, so the traffic has to cope. */
group('strade', () => {
  const rnd = mulberry32(7);
  let bad = '', tried = 0;
  for (let k = 0; k < 14 && !bad; k++) {
    const m = newMap('prova', 'Prova', 24 + (k % 14) * 3, 24 + (k % 14) * 2, k);
    for (let i = 0; i < 9; i++) {
      // every scribble starts from an existing street, so most maps come out in one piece
      let x = 0, y = 0;
      while (m.ground[y][x] !== '#') { x = 2 + Math.floor(rnd() * (m.width - 4)); y = 2 + Math.floor(rnd() * (m.height - 4)); }
      const w = Math.floor(rnd() * (i % 2 ? 12 : 4)), h = Math.floor(rnd() * (i % 2 ? 4 : 12)), sx = rnd() < 0.5 ? -1 : 1, sy = rnd() < 0.5 ? -1 : 1;
      const lim = (v: number, max: number) => Math.max(1, Math.min(max - 2, v));
      paint(m, rectCells(x, y, lim(x + sx * w, m.width), lim(y + sy * h, m.height)), '#');
    }
    if (validateMap(m).length) continue;
    tried++;
    const w = new World(m);
    for (let t = 0; t < 600; t++) w.step(NO_INPUT);
    if (w.live.some((v) => !Number.isFinite(v.x + v.z + v.h)) || w.peds.some((q) => !Number.isFinite(q.x + q.z))) bad = `mappa ${k}`;
  }
  check('strade: anche quelle senza senso si percorrono', !bad && tried > 8, bad || `${tried} mappe`);
  const big = newMap('grande', 'Grande', 192, 192, 1), t0 = performance.now();
  for (let i = 8; i < 184; i += 11) { paint(big, rectCells(i, 4, i, 187), '#'); paint(big, rectCells(4, i, 187, i), '#'); }
  const w = new World(big), t1 = performance.now();
  for (let t = 0; t < 600; t++) w.step(NO_INPUT);
  check('strade: la città grande non costa di più', (performance.now() - t1) / 600 < 2, `avvio ${(t1 - t0).toFixed(0)} ms, ${(((performance.now() - t1) / 600) * 1000).toFixed(0)} µs a tick`);
});
done();
