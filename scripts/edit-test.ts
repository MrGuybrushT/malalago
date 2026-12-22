import { readFileSync } from 'node:fs';
import { buildCity, inspectMap, validateMap, type CityMapFile } from '../src/shared/citymap';
import { elbowCells, floodCells, History, paint, parkVehicle, rectCells, remove, rename, resize, strokeCells, uniqueId } from '../src/shared/mapedit';
import { formatMap, newMap, parseMap } from '../src/shared/mapfile';
import { World } from '../src/shared/world';
import { check, done } from './check';

const text = readFileSync(new URL('./fixtures/quartiere-prova.json', import.meta.url), 'utf8');
const load = (): CityMapFile => JSON.parse(text);

// ---- file format
check('salvare senza modifiche non cambia nulla', JSON.stringify(parseMap(JSON.parse(formatMap(load())))) === JSON.stringify(parseMap(load())));
const nasty = load(); nasty.name = 'Rio "Bo": {strano}, "x":1';
check('i nomi strani sopravvivono', JSON.parse(formatMap(nasty)).name === nasty.name);
nasty.districts[0].name = 'a":b,"c'; check('anche dentro le liste', JSON.parse(formatMap(nasty)).districts[0].name === 'a":b,"c');
const throws = (fn: (m: Record<string, unknown>) => void) => { const m = load() as unknown as Record<string, unknown>; fn(m); try { parseMap(m); return false; } catch { return true; } };
check('rifiuta un file che non è una mappa', throws((m) => { m.ground = 'ciao'; }) && throws((m) => { m.width = 1e9; }) && throws((m) => { m.id = '../../etc/passwd'; }) && throws((m) => { m.lots = [{ id: 'x', x: 1, y: 1, w: 1, h: 1, wall: 'url(x)' }]; }));

// ---- a new map must be playable before anyone touches it
const fresh = newMap('prova', 'Prova', 48, 40, 7);
check('una mappa nuova è già valida', inspectMap(fresh).length === 0, inspectMap(fresh).map((p) => p.text).join('; '));
const w = new World(fresh);
check('e ci si può camminare', w.isFree(w.player.x, w.player.z, 0.4));

// ---- build a neighbourhood the way the editor does
const m = newMap('quartiere', 'Quartiere', 48, 40, 7);
paint(m, elbowCells(8, 8, 23, 30, 2), '#');
paint(m, rectCells(27, 4, 36, 14), 'B');
check('il quartiere disegnato a colpi di pennello è valido', validateMap(m).length === 0, validateMap(m).join('; '));
check('e ha edifici veri', buildCity(m).buildings.length > 3);
check('un tratto veloce non lascia buchi', strokeCells(0, 0, 20, 7, 1).length >= 21);
check('il gomito è continuo', (() => { const s = new Set(elbowCells(2, 3, 12, 9, 1).map(String)); return s.size === 17; })());
check('il secchiello non trabocca', floodCells(m, 30, 8).every(([x, y]) => m.ground[y][x] === 'B') && floodCells(m, 30, 8).length === 110);
check('dipingere fuori mappa è innocuo', !paint(m, [[-1, 5], [999, 2]], '#'));

// ---- stability: painting one corner leaves the rest of the city alone
{
  const a = buildCity(load()), n = load();
  paint(n, [[5, 5]], 'p'); paint(n, [[56, 4]], 'B');
  const b = buildCity(n);
  const far = (c: typeof a) => JSON.stringify([c.buildings.filter((x) => x.z0 > 160), c.trees.filter((t) => t.z > 160), c.props.filter((p) => p.z > 160)]);
  check('un ritocco a nord non rimescola il sud', far(a) === far(b));
}

// ---- names and references
{
  const n = load();
  check('rinominare un luogo aggiorna partenza e auto', rename(n, 'places', 'partenza', 'casa') === null && n.playerStart === 'casa'
    && rename(n, 'places', 'posto_sportiva', 'garage') === null && n.vehicles.some((v) => v.place === 'garage') && validateMap(n).length === 0);
  check('niente doppioni e niente nomi creativi', rename(n, 'places', 'casa', 'dogana') !== null && rename(n, 'places', 'casa', 'Casa Mia') !== null);
  check('la partenza non si cancella', remove(n, 'places', 'casa') !== null);
  const cars = n.vehicles.length;
  check('via il posto, via l\'auto', remove(n, 'places', 'garage') === null && n.vehicles.length === cars - 1 && validateMap(n).length === 0);
  parkVehicle(n, 'dogana', { type: 'furgone' }); parkVehicle(n, 'dogana', { type: 'sportiva' });
  check('un posto, un\'auto', n.vehicles.filter((v) => v.place === 'dogana').length === 1);
  check('nome libero', uniqueId(n, 'luogo') === 'luogo_1');
}

// ---- problems point somewhere
{
  const n = load();
  paint(n, [[13, 28]], '#');
  const p = inspectMap(n);
  check('un lotto bucato viene denunciato con coordinate', p.some((x) => x.ref === 'municipio' && x.x === 13 && x.y === 28) && p.length === 2, p.map((x) => x.text).join('; '));
  check('la bozza rotta si vede lo stesso', buildCity(n, true).buildings.length > 100);
  const i = load(); paint(i, rectCells(20, 60, 24, 62), 'o'); i.places.push({ id: 'isola', x: 22, y: 61 });
  check('un luogo su un\'isola è un avviso, non un errore', inspectMap(i).some((x) => x.level === 'avviso' && x.ref === 'isola') && validateMap(i).length === 0);
}

// ---- undo
{
  const h = new History(); let n = load(); const s0 = JSON.stringify(n);
  h.mark(n); paint(n, [[5, 5]], 'o'); const stepped = h.settle(n); const s1 = JSON.stringify(n);
  h.mark(n);
  check('una modifica fa un passo, un gesto a vuoto no', stepped && !h.settle(n) && h.canUndo);
  n = h.undo(n)!; const back = JSON.stringify(n) === s0;
  n = h.redo(n)!;
  check('annulla e ripeti tornano esatti', back && JSON.stringify(n) === s1 && !h.canRedo);
  n = h.undo(n)!; h.mark(n);
  check('un clic a vuoto non costa né un passo né il ripeti', !h.settle(n) && h.canRedo);
}
{ const n = load(); resize(n, 96, 80); check('ingrandire tiene la città', validateMap(n).length === 0 && n.ground.length === 80 && n.ground[0].length === 96); }
done();
