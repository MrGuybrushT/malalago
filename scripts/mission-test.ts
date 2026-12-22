import { readdirSync, readFileSync } from 'node:fs';
import type { CityMapFile } from '../src/shared/citymap';
import { parseMissions, type MissionFile } from '../src/shared/missionfile';
import { NO_INPUT, World, type Input, type Vehicle } from '../src/shared/world';
import { check, done } from './check';

const at = new URL('./fixtures/', import.meta.url), map: CityMapFile = JSON.parse(readFileSync(new URL('quartiere-prova.json', at), 'utf8'));
const files: MissionFile[] = readdirSync(new URL('missioni/', at)).map((name) => ({ name, text: readFileSync(new URL(`missioni/${name}`, at), 'utf8') }));
const on = (p: Partial<Input>): Input => ({ ...NO_INPUT, ...p });

// ---------------------------------------------------------------- reading
const all = parseMissions(files, map);
check('le tre missioni si leggono', all.missions.length === 3 && !all.problems.length, all.problems.map((p) => `${p.file}:${p.line} ${p.text}`).join('; '));
const head = 'titolo: Prova\nmappa: quartiere-prova\nda: telefono_ville\npremio: 100\n';
const read = (body: string, top = head) => parseMissions([{ name: 'prova.yaml', text: `${top}tappe:\n${body}` }], map);
const says = (name: string, body: string, line: number, text: string, top = head) => {
  const p = read(body, top).problems;
  check(`errori: ${name}`, p.some((q) => q.line === line && q.text.includes(text)), p.map((q) => `${q.line}: ${q.text}`).join('; ') || 'nessun errore');
};
says('verbo storpiato, con suggerimento', '  - invsti: 14 vecchiette\n', 6, 'Volevi dire "investi"');
says('luogo inventato', '  - vai: molo_vecho\n', 6, 'Volevi dire "molo_vecchio"');
says('auto mai messa in scena', '  - vai: molo_vecchio\n  - prendi: mulo\n', 7, 'nessun veicolo di nome "mulo"');
says('due verbi insieme', '  - vai: molo_vecchio\n    semina:\n', 6, 'un verbo alla volta');
says('quantità senza senso', '  - investi: tante vecchiette\n', 6, '14 vecchiette');
says('YAML rotto', '  - vai: [molo_vecchio\n  - semina:\n', 7, 'YAML rotto');
says('campo sconosciuto', '  - semina:\n', 5, 'premo', `${head}premo: 3\n`);
says('richiede fantasma', '  - semina:\n', 5, 'non esiste', `${head}richiede: narnia\n`);
says('richiede sé stessa', '  - semina:\n', 5, 'sé stessa', `${head}richiede: prova\n`);
check('una missione rotta non butta giù le altre', parseMissions([...files, { name: 'rotta.yaml', text: 'titolo: [' }], map).missions.length === 3);
check('le missioni di un\'altra città restano fuori', read('  - semina:\n', head.replace('quartiere-prova', 'altrove')).missions.length === 0);
check('minuti e secondi', read('  - semina:\n    tempo: "3:30"\n').missions[0]?.steps[0].time === 210);

// ---------------------------------------------------------------- playing
const load = (w: World, body: string, top = head) => { const r = read(body, top); if (r.problems.length) throw new Error(JSON.stringify(r.problems)); w.missions.load(r.missions); return r.missions[0]; };
const run = (w: World, s: number, i: Input = NO_INPUT) => { const seen: World['events'] = []; for (let t = 0; t < s * 60; t++) { w.step(i); seen.push(...w.events); } return seen; };
const stand = (w: World, place: string, dx = 0) => { const p = w.city.place(place); Object.assign(w.player, { x: p.x + dx, z: p.z, vx: 0, vz: 0, mode: 'piedi', vehicle: -1, health: 100 }); };
const sit = (w: World, v: Vehicle, place?: string) => {
  if (w.driving && w.driving !== v) w.driving.driven = false;
  if (place) { const p = w.city.place(place); w.parkAt(v, p.x, p.z, p.h); }
  v.driven = true; v.ai = null;
  Object.assign(w.player, { x: v.x, z: v.z, vx: 0, vz: 0, mode: 'guida', vehicle: v.id, health: 100 });
};
const ends = (e: World['events']) => { const m = e.find((x) => x.type === 'missione' && (x.what === 'riuscita' || x.what === 'fallita')); return m?.type === 'missione' ? `${m.what} ${m.why ?? ''}`.trim() : 'in corso'; };
const alone = () => { const w = new World(map); w.tuning.police = 0; w.tuning.traffic = 0; w.tuning.people = 0; return w; };

{
  const w = alone();
  w.missions.load(all.missions);
  check('telefoni: squilla solo quello che deve', w.missions.ringing().map((r) => r.m.id).join() === 'quattordici-vecchiette');
  stand(w, 'telefono_lungolago', 6); run(w, 0.1, on({ action: true }));
  check('telefoni: da lontano non si risponde', !w.missions.job);
  run(w, 0.1); stand(w, 'telefono_lungolago', 1); run(w, 0.1, on({ action: true }));
  check('telefoni: da vicino sì, e qualcuno parla', w.missions.job?.m.id === 'quattordici-vecchiette' && !!w.missions.line);
}
{
  // the real thing: fourteen of them, one bumper
  const w = new World(map);
  w.tuning.police = 0;
  w.missions.load(all.missions); w.missions.start(all.missions.find((m) => m.id === 'quattordici-vecchiette')!);
  const v = w.vehicles.find((c) => c.spec.id === 'sportiva')!, was = w.purse.money;
  let t = 0, result = 'in corso', around = 0;
  for (; t < 300 * 60 && result === 'in corso'; t++) {
    if (t % 60 === 0) {
      const q = w.peds.filter((o) => o.active && o.old && o.mode === 'piedi' && !o.tagged).sort((a, b) => Math.hypot(a.x - w.player.x, a.z - w.player.z) - Math.hypot(b.x - w.player.x, b.z - w.player.z));
      around = Math.max(around, q.length);
      if (q[0]) { sit(w, v); Object.assign(v, { x: q[0].x - 5, z: q[0].z, h: Math.PI / 2, vx: 18, vz: 0, damage: 0, burning: 0, wreck: 0, sinking: 0 }); }
      else { stand(w, t % 120 ? 'piazza_vecchia' : 'belvedere'); }
    }
    w.step(on({ throttle: 1 })); result = ends(w.events);
  }
  check('vecchiette: quattordici si trovano', result === 'riuscita', `${(t / 60).toFixed(0)} s, fino a ${around} in giro`);
  check('vecchiette: e si viene pagati', w.purse.money >= was + 3000 + 14 * 50 && w.purse.mult === 2, `${w.purse.money} franchetti, moltiplicatore ${w.purse.mult}`);
}
{
  const w = alone();
  w.missions.done.add('quattordici-vecchiette'); w.missions.load(all.missions);
  w.missions.start(all.missions.find((m) => m.id === 'cioccolato-per-la-zia')!);
  const v = w.vehicles[w.missions.job!.cars.get('mulo')!];
  check('furgone: è dove deve essere, e non è un furto', v.active && v.hot && w.missions.marks()[0].vehicle === v.id);
  sit(w, v); run(w, 0.1);
  const step = () => w.missions.job?.i;
  check('furgone: salito, prossima tappa', step() === 1);
  stand(w, 'ponte_corso'); v.driven = false; run(w, 0.1);
  check('casse: a piedi non valgono', w.missions.job?.n === 0);
  for (const p of ['belvedere', 'ponte_corso', 'piazza_vecchia']) { sit(w, v, p); run(w, 0.1); }
  check('casse: in qualsiasi ordine', step() === 2 && w.police!.wanted.level === 3, `tappa ${step()}, ${w.police!.wanted.level} timbri`);
  w.police!.clear(); run(w, 0.1);
  sit(w, v, 'molo_vecchio');
  check('consegna: arrivati', ends(run(w, 0.2)) === 'riuscita');
  // and once more, into the lake
  w.missions.start(all.missions.find((m) => m.id === 'cioccolato-per-la-zia')!, 3);
  const u = w.vehicles[w.missions.job!.cars.get('mulo')!];
  Object.assign(u, { x: 150, z: 440 });
  check('consegna: nel lago non vale', ends(run(w, 0.5)) === 'fallita auto');
}
{
  const w = new World(map);
  w.tuning.police = 0;
  const m = all.missions.find((q) => q.id === 'revisione-dei-conti')!;
  stand(w, 'telefono_ville'); w.missions.start(m);
  const v = w.vehicles[w.missions.job!.cars.get('pozzi')!], from = [v.x, v.z];
  run(w, 20);
  check('ragioniere: gira per la città', !!v.ai && Math.hypot(v.x - from[0], v.z - from[1]) > 30, `${Math.hypot(v.x - from[0], v.z - from[1]).toFixed(0)} m in 20 s`);
  w.hurt(v, 5); run(w, 5);
  check('ragioniere: saltato, si passa oltre', w.missions.job?.i === 1 && w.police!.wanted.level === 4);
  Object.assign(w.player, { health: 1e9 }); w.police!.clear();
  for (let t = 0; t < 46 * 60 && w.missions.job?.i === 1; t++) { stand(w, 'telefono_ville'); w.player.health = 1e6; w.step(NO_INPUT); w.police!.wanted.x = 0; for (const q of w.peds) if (q.role === 'agente') q.active = false; }
  check('ragioniere: quarantacinque secondi dopo tocca a Lete', w.missions.job?.i === 2);
  check('ragioniere: e paga la fiduciaria', w.paintPrice === 0);
}
{
  const w = alone();
  load(w, '  - vai: molo_vecchio\n    tempo: 3\n'); w.missions.start(w.missions.list[0]);
  check('tempo scaduto', ends(run(w, 4)) === 'fallita tempo');
  check('fallita: si può ritentare', w.missions.ringing().length === 1);
  w.missions.start(w.missions.list[0]); w.hurtPlayer(1000, 'piombo');
  check('ricoverati: fallita', ends(run(w, 0.1)) === 'fallita ricovero');
}
{
  const w = alone();
  w.missions.start(load(w, '  - semina:\n  - vai: belvedere\n'));
  run(w, 0.1);
  const edited = read('  - semina:\n  - vai: molo_vecchio\n').missions;
  w.missions.load(edited);
  check('ricarica a caldo: stessa tappa, versione nuova', w.missions.job?.i === 1 && w.missions.marks()[0].z === w.city.place('molo_vecchio').z);
  w.missions.load([]);
  check('ricarica a caldo: cancellata, si smette', !w.missions.job);
}
{
  says('arma mai vista', '  - semina:\n    arma: zanzarra\n', 7, 'Volevi dire "zanzara"');
  const w = alone();
  w.missions.start(load(w, '  - elimina: 2 passanti\n    arma: grappa\n  - semina:\n'));
  stand(w, 'belvedere'); run(w, 0.1);
  check('elimina: ti danno di che lavorare', w.arms.held === 'grappa');
  w.arms.held = null; Object.assign(w.player, { h: Math.PI / 2 });
  for (let i = 0; i < 2; i++) { const q = w.people!.spawn(w.player.x + 1, w.player.z)!; Object.assign(q, { hp: 1, wait: 99 }); run(w, 0.1, on({ handbrake: true })); q.active = false; run(w, 0.5); }
  check('elimina: qualunque mezzo va bene', w.missions.job === null || w.missions.job.i === 1);
}
// ---------------------------------------------------------------- money
{
  const w = alone();
  Object.assign(w.purse, { money: 5000, mult: 3 });
  w.police!.accuse(2); w.finish('fermo', 'arresto');
  const fee = w.bail!.fee;
  run(w, 1); w.step(on({ action: true }));
  check('avvocato: si paga una volta e basta', w.purse.money === 5000 - fee && w.bail!.paid);
  run(w, 5);
  check('avvocato: si esce con soldi e reputazione', w.player.mode === 'piedi' && w.purse.money === 5000 - fee && w.purse.mult === 3, `parcella ${fee}`);
  w.finish('fermo', 'arresto'); const left = w.purse.money; run(w, 5);
  check('senza avvocato: metà dei soldi e reputazione a zero', w.purse.money === Math.floor(left / 2) && w.purse.mult === 1);
  w.purse.money = 10; w.finish('fermo', 'arresto'); run(w, 1); w.step(on({ action: true }));
  check('avvocato: a credito non lavora', !w.bail!.paid);
}
{
  const w = alone(), g = w.city.garages[0], v = w.vehicles[0];
  w.purse.money = 50;
  sit(w, v); w.parkAt(v, g.x, g.z, g.h); const e = run(w, 0.5);
  check('Lete: senza soldi non dimentica', !w.service && e.filter((x) => x.type === 'respinto').length === 1 && w.purse.money === 50);
  w.parkAt(v, g.x - 40, g.z, 0); run(w, 0.1); w.purse.money = 1000; w.parkAt(v, g.x, g.z, g.h); run(w, 0.2);
  check('Lete: coi soldi sì', !!w.service && w.purse.money === 800);
}
{
  const play = () => { const w = new World(map); w.missions.load(all.missions); w.missions.start(all.missions.find((m) => m.id === 'revisione-dei-conti')!); run(w, 40, on({ moveX: 1, run: true })); return w.hash(); };
  check('stesse missioni, stesso input, stesso mondo', play() === play());
  const w = alone(); w.missions.restore({ money: 77, mult: 4, done: ['quattordici-vecchiette'], arms: { zanzara: 7 }, choices: { finale: 'fuga' } });
  check('salvataggio andata e ritorno', JSON.stringify(w.missions.save()) === '{"money":77,"mult":4,"done":["quattordici-vecchiette"],"arms":{"zanzara":7},"choices":{"finale":"fuga"}}');
}
done();
