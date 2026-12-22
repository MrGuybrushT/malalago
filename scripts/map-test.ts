import { readFileSync } from 'node:fs';
import { buildCity, validateMap, type CityMapFile } from '../src/shared/citymap';
import { check, done } from './check';

const dir = new URL('./fixtures/', import.meta.url);
const load = (n: string): CityMapFile => JSON.parse(readFileSync(new URL(n, dir), 'utf8'));

// A frozen copy, so that redrawing the real one can never stop the image from building. `npm run verifica` looks at the real one.
for (const n of ['quartiere-prova.json']) {
  const problems = validateMap(load(n));
  check(`${n}: valida`, problems.length === 0, problems.join('; '));
  if (problems.length) continue;
  const c = buildCity(load(n));
  check(`${n}: ha edifici, alberi e arredo`, c.buildings.length > 50 && c.trees.length > 50 && c.props.length > 50,
    `${c.buildings.length} edifici, ${c.trees.length} alberi, ${c.props.length} oggetti`);
  check(`${n}: generazione ripetibile`, JSON.stringify(buildCity(load(n)).buildings) === JSON.stringify(c.buildings));
  check(`${n}: nessun edificio rovesciato`, c.buildings.every((b) => b.x1 - b.x0 > 2 && b.z1 - b.z0 > 2));
  const inBuilding = c.file.places.filter((p) => c.buildings.some((b) => p.x * 8 > b.x0 && p.x * 8 < b.x1 && p.y * 8 > b.z0 && p.y * 8 < b.z1));
  check(`${n}: nessun luogo murato vivo`, inBuilding.length === 0, inBuilding.map((p) => p.id).join(', '));
}

// The validator must actually catch things.
const broken = (fn: (m: CityMapFile) => void) => { const m = load('quartiere-prova.json'); fn(m); return validateMap(m).join('; '); };
const set = (m: CityMapFile, x: number, y: number, c: string) => { m.ground[y] = m.ground[y].slice(0, x) + c + m.ground[y].slice(x + 1); };
check('validatore: strada scollegata', broken((m) => set(m, 5, 5, '#')).includes('scollegata'));
check('validatore: luogo in acqua', broken((m) => { m.places[0].x = 5; m.places[0].y = 60; }).includes('irraggiungibile'));
check('validatore: nome duplicato', broken((m) => { m.places[1].id = m.places[0].id; }).includes('duplicato'));
check('validatore: codice sconosciuto', broken((m) => set(m, 5, 5, '?')).includes('sconosciuto'));
check('validatore: veicolo senza posto', broken((m) => { m.vehicles[0].place = 'narnia'; }).includes('narnia'));
done();
