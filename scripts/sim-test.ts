import { readFileSync } from 'node:fs';
import { CAMERA_MODES, SEE_AHEAD, distanceFor, visibleAhead } from '../src/client/camera';
import type { CityMapFile } from '../src/shared/citymap';
import { VEHICLES } from '../src/shared/vehicles';
import { NO_INPUT, World, wrapAngle, type Input, type Vehicle } from '../src/shared/world';
import { check, done } from './check';

const map: CityMapFile = JSON.parse(readFileSync(new URL('./fixtures/quartiere-prova.json', import.meta.url), 'utf8'));
// one of everything in the catalogue, whatever the map says today
for (const type of Object.keys(VEHICLES)) if (!map.vehicles.some((v) => v.type === type)) map.vehicles.push({ type, place: map.playerStart });
const on = (p: Partial<Input>): Input => ({ ...NO_INPUT, ...p });
const run = (w: World, s: number, i: Input) => { for (let k = 0; k < s * 60; k++) w.step(i); };
const speed = (v: Vehicle) => Math.hypot(v.vx, v.vz);

/** Put the player at the wheel of a given vehicle, somewhere specific, alone on the road. */
function drive(type: string, x: number, z: number, h: number): { w: World; v: Vehicle } {
  const w = new World(map, { crowd: false });
  const v = w.vehicles.find((c) => c.spec.id === type)!;
  for (const o of w.vehicles) if (o !== v) { o.x = 500; o.z = 20 + o.id * 12; }
  Object.assign(v, { x, z, h, driven: true });
  Object.assign(w.player, { x, z, mode: 'guida', vehicle: v.id });
  return { w, v };
}

// ---- in and out
{
  const w = new World(map, { crowd: false });
  check('all\'inizio c\'è un\'auto a portata di mano o quasi', w.vehicles.some((v) => Math.hypot(v.x - w.player.x, v.z - w.player.z) < 15));
  const v = w.vehicles[0];
  w.player.x = v.x - 1.8; w.player.z = v.z;
  w.step(on({ action: true })); run(w, 0.5, NO_INPUT);
  check('si sale', w.driving === v);
  w.step(on({ action: true }));
  check('si scende', w.player.mode === 'piedi' && !v.driven);
  check('si scende fuori dalla carrozzeria', w.isFree(w.player.x, w.player.z, 0.3));
  run(w, 0.1, NO_INPUT); w.step(on({ action: true })); run(w, 0.5, NO_INPUT); run(w, 2, on({ throttle: 1 }));
  w.step(on({ action: true }));
  check('scendere in corsa fa ruzzolare', w.player.mode === 'ruzzola');
  run(w, 1.2, NO_INPUT);
  check('e poi ci si rialza', w.player.mode === 'piedi');
}

// ---- handling
for (const type of Object.keys(VEHICLES)) {
  const { w, v } = drive(type, 24, 26 * 8, Math.PI / 2);
  let t10 = 0;
  for (let i = 0; i < 9 * 60; i++) { w.step(on({ throttle: 1 })); if (!t10 && speed(v) > v.spec.maxSpeed * 0.7) t10 = i / 60; }
  check(`${type}: tira fino a quasi la punta`, speed(v) > v.spec.maxSpeed * 0.88 && speed(v) <= v.spec.maxSpeed, `${(speed(v) * 3.6).toFixed(0)} km/h, 70% in ${t10.toFixed(1)} s`);
  const x0 = v.x, v0 = speed(v);
  let n = 0;
  while (v.vx > 0.6 && n++ < 600) w.step(on({ brake: 1 }));
  check(`${type}: frena entro la visuale`, v.x - x0 < SEE_AHEAD * v0, `${(v.x - x0).toFixed(0)} m`);
}
{
  const { w, v } = drive('sportiva', 52 * 8, 34 * 8, Math.PI / 2);
  w.props.length = 0; (w as unknown as { propGrid: Map<number, number[]> }).propGrid.clear();
  v.x = 390; v.z = 290; v.vx = 18;
  w.step(on({ throttle: 1, steer: 1, handbrake: true }));
  let maxSlip = 0;
  for (let i = 0; i < 40; i++) { w.step(on({ throttle: 1, steer: 1, handbrake: i < 12 })); maxSlip = Math.max(maxSlip, Math.abs(v.slip)); }
  check('il freno a mano innesca una derapata', maxSlip > 0.25 && maxSlip < 0.95, `${((maxSlip * 180) / Math.PI).toFixed(0)}°`);
}

// ---- crashes
{
  const { w, v } = drive('sportiva', 31 * 8, 20 * 8, Math.PI / 2);
  v.vx = 30;
  let inside = 0;
  for (let i = 0; i < 180; i++) {
    w.step(on({ throttle: 1 }));
    if (w.city.buildings.some((b) => v.x > b.x0 && v.x < b.x1 && v.z > b.z0 && v.z < b.z1)) inside++;
  }
  check('un muro a 108 km/h resta un muro', inside === 0);
}
{
  const { w, v } = drive('furgone', 100, 26 * 8, Math.PI / 2);
  const o = w.vehicles.find((c) => c.spec.id === 'utilitaria')!;
  Object.assign(o, { x: 125, z: 26 * 8 + 0.5, h: 0 });
  const p0 = 125;
  run(w, 3, on({ throttle: 1 }));
  check('il furgone sposta l\'utilitaria', o.x > p0 + 2, `${(o.x - p0).toFixed(1)} m`);
  check('e viene rallentato', speed(v) < v.spec.maxSpeed * 0.85);
}
{
  const { w } = drive('utilitaria', 23 * 8, 46 * 8, 0);
  run(w, 8, on({ throttle: 1, steer: 1 }));
  const { w: w2 } = drive('utilitaria', 12 * 8, 45 * 8, 0);
  let splash = false;
  for (let i = 0; i < 480; i++) { w2.step(on({ throttle: i < 200 ? 1 : 0 })); splash ||= w2.events.some((e) => e.type === 'tuffo'); }
  check('nel lago si affonda e si torna a riva a piedi', splash && w2.player.mode === 'piedi' && w2.city.codeAt(w2.player.x, w2.player.z) === '#');
}

// ---- damage
{
  const { w, v } = drive('sportiva', 31 * 8, 20 * 8, Math.PI / 2);
  v.vx = 6; run(w, 1, on({ throttle: 0 }));
  check('un buffetto non lascia conti da pagare', v.damage < 0.03, v.damage.toFixed(3));
  const seen: string[] = [];
  let blows = 0, blew = false;
  for (let k = 0; k < 12 && !blew; k++) {
    if (v.burning === 0) { Object.assign(v, { x: 30.6 * 8, z: 20 * 8, h: Math.PI / 2, vx: 24, vz: 0, hit: 0, spin: 0 }); blows++; }
    for (let i = 0; i < 70; i++) { w.step(NO_INPUT); for (const e of w.events) { seen.push(e.type); if (e.type === 'esplosione') blew = true; } }
  }
  check('a forza di muri si incendia e poi esplode', blew && seen.indexOf('incendio') < seen.indexOf('esplosione'), `${blows} botte`);
  check('servono più botte, ma non tutta la sera', blows >= 3 && blows <= 8);
  check('chi resta dentro ci resta secco', w.player.vehicle === -1 && !v.driven && w.player.mode === 'steso');
  check('col relitto non si riparte', (() => { w.player.x = v.x - 1.6; w.player.z = v.z; w.player.mode = 'piedi'; return w.reachableVehicle() !== v.id; })());
  w.player.x = 8 * 8; w.player.z = 8.9 * 8;
  v.home.x = 59 * 8; v.home.z = 30 * 8;
  run(w, 22, NO_INPUT);
  check('lontano dagli occhi il relitto torna nuovo', v.wreck === 0 && v.damage === 0 && v.generation === 1);
}
{
  const w = new World(map, { crowd: false });
  const [a, b] = w.vehicles;
  Object.assign(a, { x: 400, z: 290, burning: 3.95, damage: 1 }); Object.assign(b, { x: 403, z: 290, damage: 0.85 });
  run(w, 5, NO_INPUT);
  check('l\'esplosione è contagiosa', a.wreck > 0 && b.wreck > 0);
}

// ---- a bot driving a lap of the district: the closest thing to a player that works for free
type Pt = [number, number];
const LAP: Pt[] = [[31, 44], [31, 26], [45, 26], [59.9, 26], [59.9, 48], [46, 48], [33, 48], [33, 44], [20, 44], [3, 44], [3, 26], [3, 9], [16.5, 9], [31, 9], [31, 26], [31, 44]];
function lap(type: string): { ok: boolean; time: number; hits: number; hash: string; bad: string } {
  const { w, v } = drive(type, 31 * 8, 43.5 * 8, Math.PI);
  let i = 1, hits = 0, bad = '';
  const max = 60 * 180;
  let still = 0, backing = 0;
  for (let t = 0; t < max; t++) {
    const [tx, tz] = [LAP[i][0] * 8, LAP[i][1] * 8];
    const d = Math.hypot(tx - v.x, tz - v.z);
    if (d < 9) { if (++i === LAP.length) return { ok: !bad, time: t / 60, hits, hash: w.hash(), bad }; continue; }
    const err = wrapAngle(Math.atan2(tx - v.x, tz - v.z) - v.h);
    const s = speed(v);
    const want = Math.max(6, Math.min(v.spec.maxSpeed, 9 + d * 0.33) * (1 - Math.min(1, Math.abs(err))));
    still = s < 1 ? still + 1 : 0;
    if (still > 40 && backing === 0) { backing = 70; still = 0; }
    const steer = Math.max(-1, Math.min(1, -err * 2.5));
    if (backing > 0) { backing--; w.step(on({ steer: -steer, brake: 1 })); }
    else w.step(on({ steer, throttle: s < want ? 1 : 0, brake: s > want + 3 ? 1 : 0 }));
    hits += w.events.filter((e) => e.type === 'urto').length;
    if (!Number.isFinite(v.x + v.z + v.h + v.vx + v.vz)) return { ok: false, time: t / 60, hits, hash: '', bad: 'NaN' };
    if (v.sinking > 0) return { ok: false, time: t / 60, hits, hash: '', bad: `in acqua verso ${LAP[i]}` };
  }
  return { ok: false, time: max / 60, hits, hash: '', bad: `bloccato verso ${LAP[i]} in ${(v.x / 8).toFixed(1)},${(v.z / 8).toFixed(1)}` };
}
for (const type of Object.keys(VEHICLES)) {
  const a = lap(type);
  check(`${type}: giro completo del quartiere`, a.ok, a.bad || `${a.time.toFixed(0)} s, ${a.hits} urti`);
  check(`${type}: stesso input, stesso mondo`, a.hash === lap(type).hash);
}

// ---- camera: the promise in the plan was two seconds of road
for (const m of CAMERA_MODES) {
  if (m.id === 'inseguimento') continue; // sees the horizon
  let worst = Infinity, at = '';
  for (const s of [10, 20, 30, 37]) for (let a = 0; a < 360; a += 15) {
    const dx = Math.cos((a * Math.PI) / 180), dy = Math.sin((a * Math.PI) / 180);
    if (m.id === 'segui' && a !== 90) continue; // this one always looks where the car goes
    const r = visibleAhead(s, dx, dy, distanceFor(s, false), m.pitch, 16 / 9) / s;
    if (r < worst) { worst = r; at = `${s} m/s a ${a}°`; }
  }
  check(`camera ${m.id}: almeno 1,8 s di strada davanti`, worst >= 1.8, `minimo ${worst.toFixed(2)} s, ${at}`);
}

// ---- cost of a tick
{
  const { w } = drive('sportiva', 24, 26 * 8, Math.PI / 2);
  const t0 = performance.now();
  run(w, 60, on({ throttle: 1, steer: 0.3 }));
  const ms = (performance.now() - t0) / 3600;
  check('un tick costa poco', ms < 1, `${(ms * 1000).toFixed(0)} µs`);
}
done();
