import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { inspectMap, type CityMapFile } from '../src/shared/citymap';
import { parseMissions } from '../src/shared/missionfile';
import { parseStory } from '../src/shared/storyfile';

/** Reads the real content: every map, and every mission and story against its own map. `npm run verifica`. */
const maps = new URL('../content/maps/', import.meta.url), dir = new URL('../content/missioni/', import.meta.url);
const read = (from: URL) => (existsSync(from) ? readdirSync(from) : []).filter((f) => /^[^.].*\.ya?ml$/.test(f)).map((name) => ({ name, text: readFileSync(new URL(name, from), 'utf8') }));
const files = read(dir), tales = read(new URL('../content/storie/', import.meta.url));
const said = new Set<string>();
let errors = 0, played = 0;
for (const n of readdirSync(maps).filter((f) => f.endsWith('.json') && !f.startsWith('.'))) {
  const map: CityMapFile = JSON.parse(readFileSync(new URL(n, maps), 'utf8'));
  for (const p of inspectMap(map)) { if (p.level === 'errore') errors++; console.log(`${n}: ${p.level}: ${p.text}`); }
  const { missions, problems } = parseMissions(files, map);
  played += missions.length;
  for (const p of [...problems, ...parseStory(tales, map, files).problems]) { const t = `${p.file}:${p.line}: ${p.text}`; if (!said.has(t)) { said.add(t); errors++; console.log(t); } }
}
console.log(errors ? `\n${errors} errori` : `Tutto a posto: ${played} missioni.`);
process.exit(errors ? 1 : 0);
