import { isMap, isScalar, isSeq, LineCounter, parseDocument, type Node } from 'yaml';
import type { CityMapFile } from './citymap';
import { VEHICLES } from './vehicles';
import { WEAPON_IDS, type WeaponId } from './weapons';

/**
 * Missions as people write them: YAML, a closed vocabulary, no loops and no expressions (ADR-0005).
 * Anything we don't understand is an error with file and line, never a shrug at run time.
 */
export const QUARRY = ['vecchiette', 'passanti', 'agenti'] as const;
export type Quarry = (typeof QUARRY)[number];
export const BREAKABLES: Record<string, string[]> = { lampioni: ['lampione'], panchine: ['panchina'], idranti: ['idrante'], semafori: ['semaforo'], telefoni: ['telefono'], lapidi: ['lapide'], arredi: ['lampione', 'panchina', 'cestino', 'cono', 'cassa', 'idrante', 'semaforo', 'telefono'] };

export interface Line { who: string; text: string }
export interface Put { name: string; type: string; place: string; color?: string; drives: boolean; /** Tails this one, or whoever stole it. */ follows?: string; /** Somewhere to be, eventually. */ to?: string; /** m/s: its pace, or the most it can do when it tails somebody. */ speed?: number }
/** One way for a story to end. */
export interface Choice { name: string; place: string; text: string; reward: number | null; won: Line[] }
export type Goal =
  | { do: 'vai'; place: string; car?: string }
  | { do: 'prendi'; car: string }
  | { do: 'consegna'; car: string; place: string }
  | { do: 'raccogli'; places: string[]; car?: string }
  | { do: 'investi'; what: Quarry; n: number }
  | { do: 'elimina'; what: Quarry; n: number }
  | { do: 'distruggi'; car: string }
  | { do: 'spacca'; what: string; n: number }
  | { do: 'semina' }
  | { do: 'resisti'; n: number }
  | { do: 'vernicia' }
  | { do: 'guadagna'; n: number }
  | { do: 'aspetta'; n: number }
  | { do: 'stacca'; cars: string[]; car?: string }
  | { do: 'scegli'; from: Choice[]; car?: string };
/** How hard the Cantonata is looking while a step lasts. */
const EYES: Record<string, number> = { attenta: 1, distratta: 0.1, assente: 0 };
export interface Step { goal: Goal; /** Weight of every crime, 1 = by the book. */ eyes: number; text: string; say: Line[]; /** Seconds, 0 = take your time. */ time: number; /** Stamps handed out on the way in. */ stamps: number; put: Put[]; /** Handed over on the way in. */ arm: WeaponId | null; /** How much of the car has to survive, 0..1. */ whole: number }
export interface Mission { id: string; title: string; map: string; phone: string; needs: string[]; reward: number; again: boolean; intro: Line[]; steps: Step[]; won: Line[]; lost: Line[] }
export interface MissionFile { name: string; text: string }
export interface MissionProblem { file: string; line: number; text: string }

const VERBS = ['vai', 'prendi', 'consegna', 'raccogli', 'investi', 'elimina', 'distruggi', 'semina', 'resisti', 'vernicia', 'guadagna', 'aspetta', 'stacca', 'scegli'];
const OPTIONS = ['testo', 'parla', 'tempo', 'timbri', 'metti', 'polizia', 'arma', 'a', 'con', 'integra'];
const FIELDS = ['titolo', 'mappa', 'da', 'richiede', 'premio', 'ripetibile', 'parla', 'tappe', 'riuscita', 'fallita'];

function distance(a: string, b: string): number {
  let row = [...Array(b.length + 1).keys()];
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) next[j] = Math.min(next[j - 1] + 1, row[j] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    row = next;
  }
  return row[b.length];
}
/** "invsti": did you mean "investi"? */
function guess(word: string, from: string[]): string {
  const best = from.map((w) => [distance(word, w), w] as const).sort((a, b) => a[0] - b[0])[0];
  return best && best[0] <= Math.max(1, Math.floor(word.length / 3)) ? `. Volevi dire "${best[1]}"?` : `. Conosco: ${from.join(', ')}`;
}

/** Every mission in the files that belongs to this map, plus everything wrong with them. A broken file never half-loads. */
export function parseMissions(files: MissionFile[], map: CityMapFile): { missions: Mission[]; problems: MissionProblem[] } {
  const problems: MissionProblem[] = [], missions: Mission[] = [], lines = new Map<string, number>(), all = new Set<string>();
  for (const f of [...files].sort((a, b) => (a.name < b.name ? -1 : 1))) {
    const before = problems.length, id = f.name.replace(/\.ya?ml$/, '');
    all.add(id);
    const m = parseOne(f, id, map, (line, text) => problems.push({ file: f.name, line, text }), (line) => lines.set(id, line));
    if (m && problems.length === before) missions.push(m);
  }
  for (const m of missions) for (const n of m.needs) {
    if (!all.has(n)) problems.push({ file: `${m.id}.yaml`, line: lines.get(m.id) ?? 1, text: `richiede "${n}", che non esiste${guess(n, [...all])}` });
  }
  // A needs B needs A: nobody ever gets the call.
  const seen = new Map<string, number>(), byId = new Map(missions.map((m) => [m.id, m]));
  const visit = (id: string): boolean => {
    if (seen.get(id) === 1) return true;
    if (seen.get(id) === 2) return false;
    seen.set(id, 1);
    const loop = byId.get(id)?.needs.some(visit) ?? false;
    seen.set(id, 2);
    return loop;
  };
  for (const m of missions) if (visit(m.id)) problems.push({ file: `${m.id}.yaml`, line: lines.get(m.id) ?? 1, text: 'richiede sé stessa, passando dal giro largo: non partirà mai' });
  const bad = new Set(problems.map((p) => p.file.replace(/\.ya?ml$/, '')));
  return { missions: missions.filter((m) => !bad.has(m.id)), problems };
}

type Report = (line: number, text: string) => void;
/** Opens a file and lends out the tools to read it: everything reports its own line number. */
export function openFile(f: MissionFile, map: CityMapFile, report: Report) {
  const counter = new LineCounter(), doc = parseDocument(f.text, { lineCounter: counter, prettyErrors: false });
  const lineOf = (n: unknown) => { const r = (n as Node | null | undefined)?.range; return r ? counter.linePos(r[0]).line : 1; };
  const err = (n: unknown, text: string) => { report(lineOf(n), text); };
  if (!/^[a-z0-9-]+\.yaml$/.test(f.name)) report(1, 'il nome del file può avere solo minuscole, numeri e trattini, e finisce in .yaml');
  if (doc.errors.length) { for (const e of doc.errors) report(counter.linePos(e.pos[0]).line, `YAML rotto: ${e.message}`); return null; }
  if (!isMap(doc.contents)) { report(1, 'il file deve essere un elenco di campi, tipo "titolo: ..."'); return null; }

  type Fields = Map<string, { key: unknown; value: unknown }>;
  const fields = (n: unknown, known: string[], what: string): Fields => {
    const out: Fields = new Map();
    if (!isMap(n)) { err(n, `${what}: mi aspettavo dei campi`); return out; }
    for (const p of n.items) {
      const k = isScalar(p.key) ? String(p.key.value) : '?';
      if (!known.includes(k)) err(p.key, `${what}: "${k}" non lo conosco${guess(k, known)}`);
      out.set(k, { key: p.key, value: p.value });
    }
    return out;
  };
  const text = (n: unknown, what: string): string => {
    if (isScalar(n) && typeof n.value === 'string' && n.value.trim()) return n.value.trim();
    err(n, `${what}: serve un testo`);
    return '';
  };
  const number = (n: unknown, what: string, min: number, max: number): number => {
    const v = isScalar(n) ? n.value : null;
    if (typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max) return v;
    err(n, `${what}: serve un numero intero fra ${min} e ${max}`);
    return min;
  };
  const flag = (n: unknown, what: string): boolean => {
    if (isScalar(n) && typeof n.value === 'boolean') return n.value;
    err(n, `${what}: true o false`);
    return false;
  };
  const list = (n: unknown): unknown[] => (n === null || (isScalar(n) && n.value === null) ? [] : isSeq(n) ? n.items : [n]);
  const places = map.places.map((p) => p.id);
  const place = (n: unknown, what: string): string => {
    const s = text(n, what);
    if (s && !places.includes(s)) err(n, `${what}: il luogo "${s}" non è sulla mappa${guess(s, places)}`);
    return s;
  };
  const speech = (n: unknown, what: string): Line[] => list(n).map((l) => {
    if (isMap(l) && l.items.length === 1 && isScalar(l.items[0].key)) return { who: String(l.items[0].key.value), text: text(l.items[0].value ?? l, what) };
    if (isMap(l)) { err(l, `${what}: una battuta per riga, "- Nome: testo"`); return { who: '', text: '' }; }
    return { who: '', text: text(l, what) };
  });

  return { root: doc.contents, lineOf, err, fields, text, number, flag, list, places, place, speech };
}

function parseOne(f: MissionFile, id: string, map: CityMapFile, report: Report, needsAt: (line: number) => void): Mission | null {
  const file = openFile(f, map, report);
  if (!file) return null;
  const { lineOf, err, fields, text, number, flag, list, place, speech } = file;
  const top = fields(file.root, FIELDS, 'missione');
  const get = (k: string) => top.get(k)?.value;
  const must = (k: string) => { if (!top.has(k)) report(1, `manca "${k}"`); return top.has(k); };
  const mapId = must('mappa') ? text(get('mappa'), 'mappa') : '';
  if (mapId && mapId !== map.id && !map.missions?.includes(mapId)) return null; // somebody else's city
  if (top.has('richiede')) needsAt(lineOf(top.get('richiede')!.key));
  const m: Mission = {
    id, map: mapId, title: must('titolo') ? text(get('titolo'), 'titolo') : '', phone: must('da') ? place(get('da'), 'da') : '',
    needs: top.has('richiede') ? list(get('richiede')).map((n) => text(n, 'richiede')) : [],
    reward: must('premio') ? number(get('premio'), 'premio', 0, 1_000_000) : 0, again: top.has('ripetibile') && flag(get('ripetibile'), 'ripetibile'),
    intro: speech(get('parla') ?? null, 'parla'), won: speech(get('riuscita') ?? null, 'riuscita'), lost: speech(get('fallita') ?? null, 'fallita'), steps: [],
  };

  const cars = new Map<string, string>(); // name -> type, in the order they show up
  const car = (n: unknown, what: string): string => {
    const s = text(n, what);
    if (s && !cars.has(s)) err(n, `${what}: nessun veicolo di nome "${s}"${cars.size ? guess(s, [...cars.keys()]) : '. Prima va messo in scena con "metti"'}`);
    return s;
  };
  if (must('tappe') && !list(get('tappe')).length) err(top.get('tappe')!.key, 'tappe: almeno una, sennò che missione è');
  for (const n of list(get('tappe') ?? null)) {
    const s = fields(n, [...VERBS, ...OPTIONS], 'tappa'), verbs = [...s.keys()].filter((k) => VERBS.includes(k));
    if (!isMap(n)) continue;
    if (!verbs.length && [...s.keys()].some((k) => !OPTIONS.includes(k))) continue; // already told them which word is wrong
    if (verbs.length !== 1) { err(n, verbs.length ? `tappa: un verbo alla volta, qui ce ne sono ${verbs.length} (${verbs.join(', ')})` : `tappa: manca il verbo. Conosco: ${VERBS.join(', ')}`); continue; }
    const put: Put[] = !s.has('metti') ? [] : list(s.get('metti')!.value).map((p) => {
      const o = fields(p, ['nome', 'veicolo', 'dove', 'colore', 'guida', 'segue', 'verso', 'velocita'], 'metti');
      for (const k of ['nome', 'veicolo', 'dove']) if (!o.has(k)) err(p, `metti: manca "${k}"`);
      const name = o.has('nome') ? text(o.get('nome')!.value, 'nome') : '', type = o.has('veicolo') ? text(o.get('veicolo')!.value, 'veicolo') : '';
      if (type && !(type in VEHICLES)) err(o.get('veicolo')!.value, `veicolo "${type}" non in catalogo${guess(type, Object.keys(VEHICLES))}`);
      else if (type && VEHICLES[type].police) err(o.get('veicolo')!.value, `veicolo "${type}": è della Cantonata, non lo presta`);
      const follows = o.has('segue') ? car(o.get('segue')!.value, 'segue') : undefined;
      if (follows && o.has('verso')) err(o.get('verso')!.key, 'metti: o segue qualcuno o va da qualche parte, tutto non si può');
      if (name && cars.has(name)) err(o.get('nome')!.value, `metti: "${name}" c'è già`);
      cars.set(name, type);
      const color = o.has('colore') ? text(o.get('colore')!.value, 'colore') : undefined;
      if (color && !/^#[0-9a-f]{6}$/i.test(color)) err(o.get('colore')!.value, 'colore: tipo "#d7263d", con le virgolette');
      return { name, type, place: o.has('dove') ? place(o.get('dove')!.value, 'dove') : '', color, drives: !!follows || o.has('verso') || (o.has('guida') && flag(o.get('guida')!.value, 'guida')), ...(follows ? { follows } : {}),
        ...(o.has('verso') ? { to: place(o.get('verso')!.value, 'verso') } : {}), ...(o.has('velocita') ? { speed: number(o.get('velocita')!.value, 'velocita (km/h)', 5, 120) / 3.6 } : {}) };
    });
    const verb = verbs[0], v = s.get(verb)!.value, key = s.get(verb)!.key;
    const only = (k: string, ...ok: string[]) => { if (s.has(k) && !ok.includes(verb)) err(s.get(k)!.key, `"${k}" non c'entra con "${verb}"`); };
    only('a', 'consegna'); only('con', 'vai', 'raccogli', 'stacca', 'scegli'); only('integra', 'consegna', 'vai', 'raccogli');
    const w = s.has('con') ? car(s.get('con')!.value, 'con') : undefined;
    const many = (kinds: string[]): { n: number; what: string } | null => {
      const q = isScalar(v) && typeof v.value === 'string' ? /^(\d+) +(\S+)$/.exec(v.value.trim()) : null;
      if (!q) return null;
      if (!kinds.includes(q[2])) err(v, `${verb}: "${q[2]}" non lo conosco${guess(q[2], kinds)}`);
      const n = Number(q[1]);
      if (n < 1 || n > 500) err(v, `${verb}: da 1 a 500`);
      return { n, what: q[2] };
    };
    const seconds = (x: unknown, what: string): number => {
      const q = isScalar(x) && typeof x.value === 'string' ? /^(\d{1,2}):(\d\d)$/.exec(x.value) : null;
      return q ? Number(q[1]) * 60 + Number(q[2]) : number(x, `${what} (secondi, o "minuti:secondi")`, 1, 3600);
    };
    let goal: Goal, said: string;
    if (verb === 'vai') { goal = { do: 'vai', place: place(v, 'vai'), car: w }; said = 'Raggiungi il punto indicato'; }
    else if (verb === 'prendi') { goal = { do: 'prendi', car: car(v, 'prendi') }; said = 'Sali sull\'auto indicata'; }
    else if (verb === 'consegna') {
      if (!s.has('a')) err(key, 'consegna: manca "a", cioè dove');
      goal = { do: 'consegna', car: car(v, 'consegna'), place: s.has('a') ? place(s.get('a')!.value, 'a') : '' }; said = 'Consegna l\'auto, intera';
    } else if (verb === 'raccogli') {
      goal = { do: 'raccogli', places: list(v).map((x) => place(x, 'raccogli')), car: w }; said = 'Raccogli i pacchi';
      if (!goal.places.length) err(key, 'raccogli: dimmi dove, tipo [molo_vecchio, belvedere]');
      if (new Set(goal.places).size < goal.places.length) err(v, 'raccogli: due volte lo stesso luogo');
    } else if (verb === 'investi' || verb === 'elimina') {
      const q = many([...QUARRY]);
      if (!q) err(v ?? key, `${verb}: quanti e chi, tipo "14 vecchiette"`);
      goal = { do: verb, n: q?.n ?? 1, what: (q?.what ?? 'passanti') as Quarry }; said = `${verb === 'investi' ? 'Investi' : 'Elimina'} ${q?.n} ${q?.what}`;
    } else if (verb === 'distruggi') {
      const q = many(Object.keys(BREAKABLES));
      goal = q ? { do: 'spacca', n: q.n, what: q.what } : { do: 'distruggi', car: car(v, 'distruggi') }; said = q ? `Butta giù ${q.n} ${q.what}` : 'Distruggi l\'auto indicata';
    } else if (verb === 'semina') { goal = { do: 'semina' }; said = 'Fai perdere la pratica alla Cantonata'; }
    else if (verb === 'vernicia') { goal = { do: 'vernicia' }; said = 'Fatti dimenticare da Lete'; }
    else if (verb === 'guadagna') { goal = { do: 'guadagna', n: number(v, 'guadagna', 1, 1_000_000) }; said = `Fai ${goal.n} franchetti, non importa come`; }
    else if (verb === 'resisti') { goal = { do: 'resisti', n: seconds(v, 'resisti') }; said = 'Non farti prendere'; }
    else if (verb === 'stacca') {
      goal = { do: 'stacca', cars: list(v).map((x) => car(x, 'stacca')), car: w }; said = 'Seminali tutti';
      if (!goal.cars.length) err(key, 'stacca: chi? Tipo [cugino, notaio]');
    } else if (verb === 'scegli') {
      const from = list(v).map((x): Choice => {
        const o = fields(x, ['nome', 'a', 'testo', 'premio', 'riuscita'], 'scegli');
        for (const k of ['nome', 'a', 'testo']) if (!o.has(k)) err(x, `scegli: manca "${k}"`);
        const g = (k: string) => o.get(k)?.value;
        return { name: o.has('nome') ? text(g('nome'), 'nome') : '', place: o.has('a') ? place(g('a'), 'a') : '', text: o.has('testo') ? text(g('testo'), 'testo') : '', reward: o.has('premio') ? number(g('premio'), 'premio', 0, 1_000_000) : null, won: speech(g('riuscita') ?? null, 'riuscita') };
      });
      goal = { do: 'scegli', from, car: w }; said = 'Decidi';
      if (from.length < 2) err(key, 'scegli: una scelta sola non è una scelta');
      if (n !== list(get('tappe')).at(-1)) err(key, 'scegli: può stare solo nell\'ultima tappa');
    }
    else { goal = { do: 'aspetta', n: seconds(v, 'aspetta') }; said = 'Aspetta'; }
    const eyes = s.has('polizia') ? text(s.get('polizia')!.value, 'polizia') : 'attenta';
    if (!(eyes in EYES)) err(s.get('polizia')!.value, `polizia: "${eyes}" non lo conosco${guess(eyes, Object.keys(EYES))}`);
    const arm = s.has('arma') ? text(s.get('arma')!.value, 'arma') : null;
    if (arm && !(WEAPON_IDS as string[]).includes(arm)) err(s.get('arma')!.value, `arma: "${arm}" non è in catalogo${guess(arm, WEAPON_IDS)}`);
    if (s.has('integra') && !('car' in goal && goal.car)) err(s.get('integra')!.key, 'integra: di quale auto? Aggiungi "con"');
    m.steps.push({
      whole: s.has('integra') ? number(s.get('integra')!.value, 'integra (percentuale)', 1, 95) / 100 : 0,
      arm: arm as WeaponId | null,
      eyes: EYES[eyes] ?? 1, goal, put, text: s.has('testo') ? text(s.get('testo')!.value, 'testo') : said, say: speech(s.get('parla')?.value ?? null, 'parla'),
      time: s.has('tempo') ? seconds(s.get('tempo')!.value, 'tempo') : 0, stamps: s.has('timbri') ? number(s.get('timbri')!.value, 'timbri', 1, 5) : 0,
    });
  }
  return m;
}
