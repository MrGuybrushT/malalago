import type { CityMapFile } from './citymap';
import { openFile, type Line, type MissionFile, type MissionProblem } from './missionfile';

/** What ties the missions together: an opening, a debt that refuses to shrink, and how it all ends. */
export interface Story { id: string; title: string; chapter: string; debt: number; opening: Line[]; instalments: Instalment[]; endings: Ending[] }
/** What the creditor has to say after a mission, and what you owe from then on. */
export interface Instalment { mission: string; debt: number; say: Line[] }
export interface Ending { mission: string; choice: string; debt: number; postcard: string[]; from: string }

const FIELDS = ['titolo', 'capitolo', 'mappa', 'debito', 'apertura', 'rate', 'finali'];
const BIG = 99_999_999;

/** One story per map: the first file that claims it. */
export function parseStory(files: MissionFile[], map: CityMapFile, missions: MissionFile[]): { story: Story | null; problems: MissionProblem[] } {
  const problems: MissionProblem[] = [], ids = missions.map((m) => m.name.replace(/\.ya?ml$/, ''));
  for (const f of files) {
    const before = problems.length, file = openFile(f, map, (line, text) => problems.push({ file: f.name, line, text }));
    if (!file) continue;
    const { err, fields, text, number, list, speech } = file, top = fields(file.root, FIELDS, 'storia'), get = (k: string) => top.get(k)?.value;
    for (const k of ['titolo', 'mappa', 'debito']) if (!top.has(k)) problems.push({ file: f.name, line: 1, text: `manca "${k}"` });
    if (!top.has('mappa') || text(get('mappa'), 'mappa') !== map.id) { if (top.has('mappa')) problems.length = before; continue; }
    const mission = (n: unknown) => { const s = text(n, 'missione'); if (s && !ids.includes(s)) err(n, `la missione "${s}" non esiste`); return s; };
    const each = <T>(k: string, known: string[], fn: (g: (key: string) => unknown) => T): T[] => list(get(k) ?? null).map((n) => {
      const o = fields(n, known, k);
      for (const q of known.slice(0, 2)) if (!o.has(q)) err(n, `${k}: manca "${q}"`);
      return fn((q) => o.get(q)?.value);
    });
    const story: Story = {
      id: f.name.replace(/\.ya?ml$/, ''), title: top.has('titolo') ? text(get('titolo'), 'titolo') : '', chapter: top.has('capitolo') ? text(get('capitolo'), 'capitolo') : '',
      debt: top.has('debito') ? number(get('debito'), 'debito', 0, BIG) : 0, opening: speech(get('apertura') ?? null, 'apertura'),
      instalments: each('rate', ['missione', 'debito', 'parla'], (g) => ({ mission: g('missione') ? mission(g('missione')) : '', debt: g('debito') ? number(g('debito'), 'debito', 0, BIG) : 0, say: speech(g('parla') ?? null, 'parla') })),
      endings: each('finali', ['missione', 'scelta', 'debito', 'cartolina', 'firma'], (g) => ({
        mission: g('missione') ? mission(g('missione')) : '', choice: g('scelta') ? text(g('scelta'), 'scelta') : '', debt: g('debito') ? number(g('debito'), 'debito', 0, BIG) : 0,
        postcard: speech(g('cartolina') ?? null, 'cartolina').map((l) => l.text), from: g('firma') ? text(g('firma'), 'firma') : '',
      })),
    };
    if (problems.length === before) return { story, problems };
  }
  return { story: null, problems };
}

/** What you owe right now. No bookkeeping of its own: it follows from the jobs you've done. */
export function owed(s: Story, done: ReadonlySet<string>, choices: ReadonlyMap<string, string>): number {
  const end = s.endings.find((e) => choices.get(e.mission) === e.choice);
  return end ? end.debt : s.instalments.reduce((debt, i) => (done.has(i.mission) ? i.debt : debt), s.debt);
}
