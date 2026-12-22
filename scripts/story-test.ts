import { readdirSync, readFileSync } from 'node:fs';
import type { CityMapFile } from '../src/shared/citymap';
import { parseMissions, type MissionFile } from '../src/shared/missionfile';
import { owed, parseStory } from '../src/shared/storyfile';
import { NO_INPUT, World, type Vehicle } from '../src/shared/world';
import { check, done } from './check';

/** The first chapter, on frozen copies: the cortège, the tails, the coffin and the three ways out. */
const at = new URL('./fixtures/', import.meta.url), map: CityMapFile = JSON.parse(readFileSync(new URL('malalago.json', at), 'utf8'));
const folder = (d: string): MissionFile[] => readdirSync(new URL(d, at)).map((name) => ({ name, text: readFileSync(new URL(d + name, at), 'utf8') }));
const files = [...folder('missioni/'), ...folder('capitolo/')], tale = [{ name: 'malalago.yaml', text: readFileSync(new URL('storia.yaml', at), 'utf8') }];
const { missions, problems } = parseMissions(files, map), told = parseStory(tale, map, files), story = told.story!;
check('le otto missioni si leggono', missions.length === 8 && !problems.length, problems.map((p) => `${p.file}:${p.line} ${p.text}`).join('; '));
check('la storia si legge', !!story && !told.problems.length && story.endings.length === 3, told.problems.map((p) => `${p.line} ${p.text}`).join('; '));

// ---------------------------------------------------------------- reading
const head = 'titolo: Prova\nmappa: malalago\nda: telefono_zia\npremio: 100\ntappe:\n';
const says = (name: string, body: string, text: string) => { const p = parseMissions([{ name: 'prova.yaml', text: head + body }], map).problems; check(`errori: ${name}`, p.some((q) => q.text.includes(text)), p.map((q) => q.text).join('; ') || 'nessun errore'); };
says('una scelta sola', '  - scegli:\n      - { nome: a, a: caserma, testo: A }\n', 'non è una scelta');
says('scelta a metà missione', '  - scegli:\n      - { nome: a, a: caserma, testo: A }\n      - { nome: b, a: cimitero, testo: B }\n  - semina:\n', 'ultima tappa');
says('inseguitore di nessuno', '  - semina:\n    metti: { nome: x, veicolo: berlina, dove: caserma, segue: carro }\n', 'nessun veicolo');
says('integra senza auto', '  - vai: caserma\n    integra: 50\n', 'di quale auto');
{
  const bad = (from: string, to: string) => parseStory([{ name: 'malalago.yaml', text: tale[0].text.replace(from, to) }], map, files).problems.map((p) => p.text).join('; ');
  check('errori: rata di una missione fantasma', bad('missione: il-registro', 'missione: il-registo').includes('non esiste'));
  check('la storia di un\'altra città resta fuori', parseStory([{ name: 'x.yaml', text: 'titolo: X\nmappa: altrove\ndebito: 3\n' }], map, files).story === null);
}

// ---------------------------------------------------------------- the debt
{
  const some = (...ids: string[]) => new Set(ids), none = new Map<string, string>();
  const line = [owed(story, some(), none), owed(story, some('quattordici-vecchiette'), none), owed(story, some('quattordici-vecchiette', 'cioccolato-per-la-zia'), none)];
  check('il debito cresce pagando le rate', line[0] === 1_000_000 && line[1] > line[0] && line[2] > line[1], line.join(', '));
  check('e finisce come hai scelto', ['nebbia', 'cantonata', 'loculo'].map((c) => owed(story, some(), new Map([['loculo-vista-lago', c]]))).join() === '1,1240000,0');
}

// ---------------------------------------------------------------- playing
const run = (w: World, s: number, each?: () => void) => { const seen: World['events'] = []; for (let t = 0; t < s * 60; t++) { each?.(); w.step(NO_INPUT); seen.push(...w.events); } return seen; };
const sit = (w: World, v: Vehicle, place?: string) => {
  if (place) { const p = w.city.place(place); w.parkAt(v, p.x, p.z, p.h); }
  v.driven = true; v.ai = null;
  Object.assign(w.player, { x: v.x, z: v.z, vx: 0, vz: 0, mode: 'guida', vehicle: v.id, health: 100 });
};
const world = () => { const w = new World(map); w.tuning.police = 0; w.missions.load(missions); return w; };
const by = (id: string) => missions.find((m) => m.id === id)!;
const car = (w: World, name: string) => w.vehicles[w.missions.job!.cars.get(name)!];
const gap = (a: { x: number; z: number }, b: { x: number; z: number }) => Math.hypot(a.x - b.x, a.z - b.z);
const ends = (e: World['events']) => { const m = e.find((x) => x.type === 'missione' && (x.what === 'riuscita' || x.what === 'fallita')); return m?.type === 'missione' ? `${m.what} ${m.why ?? ''}`.trim() : 'in corso'; };
{
  const w = world();
  w.missions.restore({ money: 0, mult: 1, done: ['quattordici-vecchiette', 'cioccolato-per-la-zia', 'revisione-dei-conti'] });
  check('dopo le tre rate chiama la zia', w.missions.ringing().map((r) => r.m.id).join() === 'chi-porta-la-bara');
  const p = w.city.place('telefono_zia'); w.dropPlayer(p.x, p.z);
  w.missions.start(by('chi-porta-la-bara'));
  const carro = car(w, 'carro'), kin = ['learco', 'cognata', 'notaio'].map((n) => car(w, n)), start = { x: carro.x, z: carro.z };
  let worst = 0, fast = 0;
  run(w, 25, () => { worst = Math.max(worst, gap(carro, kin[0]), gap(kin[0], kin[1]), gap(kin[1], kin[2])); fast = Math.max(fast, Math.hypot(carro.vx, carro.vz)); });
  check('corteo: parte, e a passo d\'uomo', gap(carro, start) > 40 && fast < 9, `${gap(carro, start).toFixed(0)} m, al massimo ${(fast * 3.6).toFixed(0)} km/h`);
  check('corteo: i parenti restano in fila', worst < 45, `${worst.toFixed(0)} m fra uno e l'altro`);
  sit(w, carro);
  run(w, 0.1);
  check('corteo: rubato il carro, ce li hai addosso', w.missions.job?.i === 1 && w.missions.note()?.count === '0 / 3', w.missions.note()?.count);
  const seen = run(w, 6, () => { carro.damage = 0; });
  check('corteo: stando fermi non si semina nessuno', w.missions.job?.i === 1 && kin.some((k) => gap(k, carro) < 14), kin.map((k) => gap(k, carro).toFixed(0)).join(', ') + (ends(seen) === 'in corso' ? '' : ends(seen)));
  w.parkAt(carro, w.city.place('confine').x, w.city.place('confine').z, 0); w.player.x = carro.x; w.player.z = carro.z;
  run(w, 0.5);
  check('corteo: a mezza città di distanza mollano', w.missions.job?.i === 2, `tappa ${(w.missions.job?.i ?? -1) + 1}`);
  sit(w, carro, 'rimessa_zio');
  check('corteo: la bara arriva alla rimessa', ends(run(w, 1)) === 'riuscita');
}
{
  const w = world();
  w.missions.start(by('bara-a-noleggio'));
  sit(w, car(w, 'carro')); run(w, 0.1);
  check('noleggio: si vede quanto è intera', w.missions.job?.i === 1 && (w.missions.note()?.whole ?? 0) > 0.9, `${w.missions.note()?.whole}`);
  car(w, 'carro').damage = 0.55;
  check('noleggio: troppi graffi, missione saltata', ends(run(w, 0.1)) === 'fallita danni');
}
for (const [choice, place, reward] of [['nebbia', 'fiduciaria', 0], ['cantonata', 'caserma', 60000], ['loculo', 'cimitero', 250000]] as const) {
  const w = world(), m = by('loculo-vista-lago');
  w.missions.start(m, 2);
  run(w, 0.1);
  const marks = w.missions.marks().length, v = car(w, 'carro'), before = w.purse.money;
  sit(w, v);
  const three = w.missions.marks().filter((q) => q.label).length;
  sit(w, v, place);
  const end = ends(run(w, 1)), saved = w.missions.save();
  const again = world(); again.missions.restore(JSON.parse(JSON.stringify(saved)));
  check(`finale ${choice}`, marks === 1 && three === 3 && end === 'riuscita' && w.purse.money - before === reward && owed(story, again.missions.done, again.missions.choices) === story.endings.find((e) => e.choice === choice)!.debt, `${end}, ${w.purse.money - before} franchetti, si deve ${owed(story, again.missions.done, again.missions.choices)}`);
}
done();
