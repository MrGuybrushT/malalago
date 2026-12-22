import * as THREE from 'three';
import { buildCity, GROUND, inspectMap, type City, type CityMapFile, type GroundCode, type LotOverride, type MapProblem } from '../../shared/citymap';
import { elbowCells, floodCells, History, paint, parkVehicle, rectCells, rectOf, remove, rename, resize, strokeCells, uniqueId, type Cell, type EntityKind } from '../../shared/mapedit';
import { formatMap, MAP_ID, newMap, parseMap, SIGN, SIZE } from '../../shared/mapfile';
import { VEHICLES } from '../../shared/vehicles';
import { readDraft, writeDraft } from '../draft';
import { VehicleMesh } from '../render/actors';
import { CityMeshes, waterMaterial } from '../render/city';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

type Layer = 'terreno' | EntityKind;
type Tool = 'pennello' | 'strada' | 'rettangolo' | 'secchiello';
interface Selection { kind: EntityKind; id: string }

const LAYERS: [Layer, string][] = [['terreno', 'Terreno'], ['districts', 'Quartieri'], ['lots', 'Edifici'], ['places', 'Luoghi e auto']];
const TOOLS: [Tool, string, string][] = [['pennello', 'Pennello', 'B'], ['strada', 'Linea con gomito', 'L'], ['rettangolo', 'Rettangolo', 'R'], ['secchiello', 'Secchiello', 'F']];
const SWATCH: [GroundCode, string][] = [['#', '#55525f'], ['B', '#c8553a'], ['=', '#e9cb98'], ['o', '#d79b74'], ['p', '#94c25c'], ['a', '#8a8792'], ['w', '#b98352'], ['~', '#419fb9'], ['f', '#4f8a4b'], ['x', '#e4483a']];
const STYLE_NAMES = { centro: 'Centro', ville: 'Ville', depositi: 'Depositi', lungolago: 'Lungolago', dogana: 'Dogana', cimitero: 'Cimitero' } as const;
const ROOF_NAMES = { tetto: 'Tetto di tegole', piano: 'Tetto piano', capannone: 'Capannone' } as const;

// ---------------------------------------------------------------- state
let map!: CityMapFile;
let city!: City;
let tag = '';
let dirty = false;
let problems: MapProblem[] = [];
const history = new History();
let layer: Layer = 'terreno', tool: Tool = 'pennello', code: GroundCode = '#', size = 2, sel: Selection | null = null, grid = true, tilt = false;

// ---------------------------------------------------------------- 3D view: the game's own renderer
const stage = $('stage'), over = $<HTMLCanvasElement>('over'), pen = over.getContext('2d')!;
const renderer = new THREE.WebGLRenderer({ canvas: $<HTMLCanvasElement>('city'), antialias: true });
renderer.shadowMap.enabled = true;
renderer.shadowMap.autoUpdate = false;
const scene = new THREE.Scene();
scene.background = new THREE.Color(0xf6cfa0);
scene.add(new THREE.HemisphereLight(0xfff1dc, 0x9a90b4, 1.7));
const sun = new THREE.DirectionalLight(0xffedc8, 2.3);
sun.castShadow = true;
sun.shadow.mapSize.set(4096, 4096);
sun.shadow.normalBias = 0.25;
scene.add(sun, sun.target);
const meshes = new CityMeshes(), parked = new THREE.Group();
scene.add(meshes.group, parked);
const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 1, 3000);
/** Centre in metres, zoom in pixels per metre. */
const eye = { x: 0, z: 0, k: 2 };
let stale = true; // something changed: draw one frame. An editor left open shouldn't heat the room.

function placeCamera() {
  const w = stage.clientWidth, h = stage.clientHeight, a = tilt ? 0.92 : Math.PI / 2;
  camera.left = -w / 2 / eye.k; camera.right = w / 2 / eye.k; camera.top = h / 2 / eye.k; camera.bottom = -h / 2 / eye.k;
  camera.up.set(0, 0, -1);
  camera.position.set(eye.x, 900 * Math.sin(a), eye.z + 900 * Math.cos(a));
  camera.lookAt(eye.x, 0, eye.z);
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld();
}
const v3 = new THREE.Vector3(), dir = new THREE.Vector3();
/** Cells to pixels on the overlay. */
const toScreen = (cx: number, cy: number): [number, number] => {
  v3.set(cx * map.cell, 0, cy * map.cell).project(camera);
  return [((v3.x + 1) / 2) * stage.clientWidth, ((1 - v3.y) / 2) * stage.clientHeight];
};
/** Pixels to cells, on the ground plane. */
const toCell = (px: number, py: number): [number, number] => {
  v3.set((px / stage.clientWidth) * 2 - 1, 1 - (py / stage.clientHeight) * 2, -1).unproject(camera);
  camera.getWorldDirection(dir);
  const t = -v3.y / dir.y;
  return [(v3.x + dir.x * t) / map.cell, (v3.z + dir.z * t) / map.cell];
};

let rebuildTimer = 0;
/** Everything derived from the map: city, problems, draft, panels. */
function refresh(now = true) {
  const run = () => {
    rebuildTimer = 0;
    const t0 = performance.now();
    city = buildCity(map, true);
    meshes.update(city);
    const s = Math.max(map.width, map.height) * map.cell * 0.62, cx = (map.width * map.cell) / 2, cz = (map.height * map.cell) / 2;
    Object.assign(sun.shadow.camera, { left: -s, right: s, top: s, bottom: -s, near: 1, far: s * 5 });
    sun.shadow.camera.updateProjectionMatrix();
    sun.target.position.set(cx, 0, cz);
    sun.position.set(cx - 0.5 * s * 2, 0.8 * s * 2, cz - 0.35 * s * 2);
    parked.clear();
    for (const v of map.vehicles) {
      const p = map.places.find((q) => q.id === v.place), spec = VEHICLES[v.type];
      if (!p || !spec) continue;
      const m = new VehicleMesh(spec, v.color ?? '#cccccc');
      m.root.position.set(p.x * map.cell, 0, p.y * map.cell);
      m.root.rotation.y = ((p.heading ?? 0) * Math.PI) / 180;
      parked.add(m.root);
    }
    renderer.shadowMap.needsUpdate = true;
    problems = inspectMap(map);
    performance.measure('ridisegno', { start: t0 }); // visible in the browser's profiler
    showProblems();
    showState();
    stale = true;
  };
  clearTimeout(rebuildTimer);
  if (now) run(); else rebuildTimer = window.setTimeout(run, 120);
}

let draftOk = true;
function touched(now = true) {
  dirty = true;
  draftOk = writeDraft({ map, tag, dirty });
  refresh(now);
}
/** Wraps a change: history before, redraw after. */
function edit(fn: () => void, now = true) {
  history.mark(map);
  fn();
  if (history.settle(map)) touched(now); else refresh();
}

// ---------------------------------------------------------------- overlay
interface Drag { mode: 'paint' | 'elbow' | 'rect' | 'pan' | 'move' | 'corner' | 'new'; x0: number; y0: number; x: number; y: number; px: number; py: number; ox: number; oy: number; moved: boolean }
let drag: Drag | null = null;
let hover: [number, number] | null = null;

const rectPath = (x: number, y: number, w: number, h: number) => {
  pen.beginPath();
  for (const [i, [a, b]] of [[x, y], [x + w, y], [x + w, y + h], [x, y + h]].entries()) { const [sx, sy] = toScreen(a, b); if (i) pen.lineTo(sx, sy); else pen.moveTo(sx, sy); }
  pen.closePath();
};
const outline = (x: number, y: number, w: number, h: number, color: string, width = 2, fill?: string) => {
  rectPath(x, y, w, h);
  if (fill) { pen.fillStyle = fill; pen.fill(); }
  pen.strokeStyle = '#1b1722'; pen.lineWidth = width + 3; pen.stroke();
  pen.strokeStyle = color; pen.lineWidth = width; pen.stroke();
};
const label = (text: string, x: number, y: number, strong = false) => {
  pen.font = `${strong ? 700 : 600} 12px "Avenir Next", "Trebuchet MS", sans-serif`;
  const w = pen.measureText(text).width + 12;
  pen.fillStyle = strong ? '#f0b429' : '#1b1722'; pen.beginPath(); pen.roundRect(x, y, w, 20, 4); pen.fill();
  pen.fillStyle = strong ? '#1b1722' : '#fff4dc'; pen.textBaseline = 'middle'; pen.fillText(text, x + 6, y + 10.5);
};

const preview = (): Cell[] => {
  if (!hover || layer !== 'terreno') return [];
  const [x, y] = hover.map(Math.floor);
  if (drag?.mode === 'elbow') return elbowCells(drag.x0, drag.y0, x, y, size);
  if (drag?.mode === 'rect') return rectCells(drag.x0, drag.y0, x, y);
  return tool === 'pennello' || tool === 'strada' ? strokeCells(x, y, x, y, size) : [[x, y]];
};

function drawOverlay() {
  const w = stage.clientWidth, h = stage.clientHeight, C = map.cell;
  pen.setTransform(devicePixelRatio, 0, 0, devicePixelRatio, 0, 0);
  pen.clearRect(0, 0, w, h);
  if (grid && eye.k * C > 7) {
    pen.lineWidth = 1;
    for (let i = 0; i <= Math.max(map.width, map.height); i++) {
      pen.strokeStyle = i % 8 ? 'rgb(27 23 34 / .16)' : 'rgb(27 23 34 / .45)';
      for (const [a, b] of [[toScreen(i, 0), toScreen(i, map.height)], [toScreen(0, i), toScreen(map.width, i)]].filter((_, k) => i <= (k ? map.height : map.width))) {
        pen.beginPath(); pen.moveTo(...a); pen.lineTo(...b); pen.stroke();
      }
    }
  }
  outline(0, 0, map.width, map.height, '#fff4dc', 1);

  if (layer === 'districts') for (const d of map.districts) {
    const on = sel?.id === d.id, c = { centro: '#f0b429', ville: '#94c25c', depositi: '#6fb3c9', lungolago: '#e7b6c0', dogana: '#b9b39a', cimitero: '#d9cfe0' }[d.style];
    outline(d.x, d.y, d.w, d.h, c, on ? 4 : 2, on ? `${c}44` : `${c}1f`);
    const [x, y] = toScreen(d.x, d.y); label(d.name, x + 6, y + 6, on);
    if (on) { const [a, b] = toScreen(d.x + d.w, d.y + d.h); pen.fillStyle = '#fff'; pen.strokeStyle = '#1b1722'; pen.lineWidth = 3; pen.beginPath(); pen.rect(a - 7, b - 7, 14, 14); pen.fill(); pen.stroke(); }
  }
  if (layer === 'lots') {
    const b = hover && !drag ? buildingAt(hover[0], hover[1]) : undefined;
    if (b && !b.id) outline(b.lot.x, b.lot.y, b.lot.w, b.lot.h, '#fff4dc', 2, '#fff4dc33');
    for (const l of map.lots) {
      const on = sel?.id === l.id;
      outline(l.x, l.y, l.w, l.h, on ? '#f0b429' : '#1f7f78', on ? 4 : 3, on ? '#f0b42933' : undefined);
      const [x, y] = toScreen(l.x, l.y); label(l.id, x + 4, y + 4, on);
    }
  }
  if (layer === 'places') for (const p of map.places) {
    const on = sel?.id === p.id, [x, y] = toScreen(p.x, p.y), a = ((p.heading ?? 0) * Math.PI) / 180;
    const [hx, hy] = toScreen(p.x + Math.sin(a) * 0.7, p.y + Math.cos(a) * 0.7);
    if (on && p.radius) { pen.beginPath(); for (let i = 0; i <= 40; i++) { const [cx, cy] = toScreen(p.x + (Math.cos(i * 0.157) * p.radius) / C, p.y + (Math.sin(i * 0.157) * p.radius) / C); if (i) pen.lineTo(cx, cy); else pen.moveTo(cx, cy); } pen.strokeStyle = '#f0b429'; pen.lineWidth = 2; pen.stroke(); }
    pen.strokeStyle = '#1b1722'; pen.lineWidth = 5; pen.beginPath(); pen.moveTo(x, y); pen.lineTo(hx, hy); pen.stroke();
    pen.fillStyle = p.id === map.playerStart ? '#e4483a' : on ? '#f0b429' : '#fff4dc'; pen.lineWidth = 3;
    pen.beginPath(); pen.arc(x, y, on ? 9 : 7, 0, 7); pen.fill(); pen.stroke();
    if (on || eye.k > 1.6 || (hover && Math.hypot(hover[0] - p.x, hover[1] - p.y) < 1)) label(p.id === map.playerStart ? `${p.id} (partenza)` : p.id, x + 12, y - 10, on);
  }
  for (const p of problems) if (p.x !== undefined && p.y !== undefined) {
    const [x, y] = toScreen(Math.floor(p.x) + 0.5, Math.floor(p.y) + 0.5);
    pen.strokeStyle = p.level === 'errore' ? '#e3342b' : '#f0b429'; pen.lineWidth = 4;
    pen.beginPath(); pen.arc(x, y, Math.max(12, eye.k * C * 0.7), 0, 7); pen.stroke();
  }
  const cells = drag && drag.mode === 'pan' ? [] : preview();
  if (cells.length) {
    pen.fillStyle = `${SWATCH.find((s) => s[0] === code)![1]}b0`;
    for (const [x, y] of cells) { rectPath(x, y, 1, 1); pen.fill(); }
    pen.strokeStyle = '#fff'; pen.lineWidth = 1.5;
    if (cells.length < 40) for (const [x, y] of cells) { rectPath(x, y, 1, 1); pen.stroke(); }
  }
  if (drag?.mode === 'new' && hover) { const r = rectOf(drag.x0, drag.y0, Math.floor(hover[0]), Math.floor(hover[1])); outline(r.x, r.y, r.w, r.h, '#f0b429', 3, '#f0b42933'); }
}

function resizeStage() {
  const w = stage.clientWidth, h = stage.clientHeight;
  renderer.setPixelRatio(Math.min(2, devicePixelRatio));
  renderer.setSize(w, h);
  over.width = w * devicePixelRatio; over.height = h * devicePixelRatio;
  over.style.width = `${w}px`; over.style.height = `${h}px`;
  stale = true;
}
new ResizeObserver(resizeStage).observe(stage);

// ---------------------------------------------------------------- pointer
const buildingAt = (x: number, y: number) => city.buildings.find((b) => x >= b.lot.x && y >= b.lot.y && x < b.lot.x + b.lot.w && y < b.lot.y + b.lot.h);
/** Later districts win where they overlap, so they also win the click. */
const districtAt = (x: number, y: number) => map.districts.findLast((r) => x >= r.x && y >= r.y && x < r.x + r.w && y < r.y + r.h);
let spaceDown = false;

function select(s: Selection | null) { sel = s; showInspector(); stale = true; }
const find = (s: Selection | null) => (s ? map[s.kind].find((e) => e.id === s.id) : undefined);

over.addEventListener('contextmenu', (e) => e.preventDefault());
over.addEventListener('pointerdown', (e) => {
  over.focus({ preventScroll: true });
  over.setPointerCapture(e.pointerId);
  const [fx, fy] = toCell(e.offsetX, e.offsetY), x = Math.floor(fx), y = Math.floor(fy);
  hover = [fx, fy];
  const start = (mode: Drag['mode'], ox = 0, oy = 0) => { drag = { mode, x0: x, y0: y, x, y, px: e.offsetX, py: e.offsetY, ox, oy, moved: false }; stale = true; };
  if (e.button === 1 || e.button === 2 || spaceDown) { start('pan'); over.classList.add('pan'); return; }
  if (e.button !== 0) return;
  if (layer === 'terreno') {
    if (tool === 'secchiello') { edit(() => paint(map, floodCells(map, x, y), code)); return; }
    if (tool === 'pennello') { history.mark(map); start('paint'); paint(map, strokeCells(x, y, x, y, size), code); refresh(false); return; }
    start(tool === 'strada' ? 'elbow' : 'rect');
    return;
  }
  if (layer === 'places') {
    const near = [...map.places].sort((a, b) => Math.hypot(a.x - fx, a.y - fy) - Math.hypot(b.x - fx, b.y - fy))[0];
    if (near) { const [sx, sy] = toScreen(near.x, near.y); if (Math.hypot(sx - e.offsetX, sy - e.offsetY) < 14) { select({ kind: 'places', id: near.id }); history.mark(map); start('move', near.x - fx, near.y - fy); return; } }
    const id = uniqueId(map, 'luogo');
    edit(() => map.places.push({ id, x: round(fx), y: round(fy), heading: 0 }));
    select({ kind: 'places', id });
    return;
  }
  if (layer === 'districts') {
    const d = find(sel?.kind === 'districts' ? sel : null) as CityMapFile['districts'][number] | undefined;
    if (d) { const [sx, sy] = toScreen(d.x + d.w, d.y + d.h); if (Math.hypot(sx - e.offsetX, sy - e.offsetY) < 14) { history.mark(map); start('corner'); return; } }
    // The selected district moves; anywhere else a drag draws a new one and a click selects.
    if (d && !e.shiftKey && districtAt(x, y) === d) { history.mark(map); start('move', d.x - fx, d.y - fy); return; }
    start('new');
    return;
  }
  const lot = map.lots.find((l) => x >= l.x && y >= l.y && x < l.x + l.w && y < l.y + l.h);
  if (lot) { select({ kind: 'lots', id: lot.id }); return; }
  start('new');
});

const round = (v: number) => Math.round(v * 20) / 20;
over.addEventListener('pointermove', (e) => {
  const [fx, fy] = toCell(e.offsetX, e.offsetY), x = Math.floor(fx), y = Math.floor(fy);
  hover = [fx, fy];
  stale = true;
  $('where').textContent = x >= 0 && y >= 0 && x < map.width && y < map.height ? `${x}, ${y} · ${GROUND[map.ground[y][x] as GroundCode].name}` : '';
  if (!drag) return;
  if (Math.hypot(e.offsetX - drag.px, e.offsetY - drag.py) > 3) drag.moved = true;
  if (drag.mode === 'pan') {
    const a = toCell(drag.px, drag.py);
    eye.x += (a[0] - fx) * map.cell; eye.z += (a[1] - fy) * map.cell;
    drag.px = e.offsetX; drag.py = e.offsetY;
    clampEye(); placeCamera();
  } else if (drag.mode === 'paint') {
    if (x === drag.x && y === drag.y) return;
    if (paint(map, strokeCells(drag.x, drag.y, x, y, size), code)) refresh(false);
    drag.x = x; drag.y = y;
  } else if (drag.mode === 'move' && drag.moved) {
    const o = find(sel);
    if (!o) return;
    const k = sel!.kind === 'places' ? round : Math.round;
    const w = 'w' in o ? o.w : 0, h = 'h' in o ? o.h : 0;
    o.x = Math.max(0, Math.min(map.width - w, k(fx + drag.ox))); o.y = Math.max(0, Math.min(map.height - h, k(fy + drag.oy)));
    refresh(false);
  } else if (drag.mode === 'corner') {
    const d = find(sel) as CityMapFile['districts'][number];
    d.w = Math.max(1, Math.min(map.width - d.x, Math.round(fx) - d.x)); d.h = Math.max(1, Math.min(map.height - d.y, Math.round(fy) - d.y));
    refresh(false);
  }
});

const endDrag = (e: PointerEvent) => {
  const d = drag;
  drag = null;
  over.classList.toggle('pan', spaceDown);
  stale = true;
  if (!d) return;
  const [fx, fy] = toCell(e.offsetX, e.offsetY), x = Math.floor(fx), y = Math.floor(fy);
  if (d.mode === 'paint' || d.mode === 'move' || d.mode === 'corner') {
    if (history.settle(map)) { touched(); showInspector(); }
  } else if (d.mode === 'elbow') edit(() => paint(map, elbowCells(d.x0, d.y0, x, y, size), code));
  else if (d.mode === 'rect') edit(() => paint(map, rectCells(d.x0, d.y0, x, y), code));
  else if (d.mode === 'new') {
    const r = rectOf(d.x0, d.y0, x, y);
    r.w = Math.min(map.width, r.x + r.w) - Math.max(0, r.x); r.h = Math.min(map.height, r.y + r.h) - Math.max(0, r.y); r.x = Math.max(0, r.x); r.y = Math.max(0, r.y);
    if (r.w < 1 || r.h < 1) return;
    if (layer === 'districts') {
      if (!d.moved) { const hit = districtAt(x, y); select(hit ? { kind: 'districts', id: hit.id } : null); return; }
      const id = uniqueId(map, 'quartiere');
      edit(() => map.districts.push({ id, name: `Quartiere ${map.districts.length + 1}`, style: 'centro', ...r }));
      select({ kind: 'districts', id });
    } else if (!d.moved) {
      // One click on a generated building pins it exactly as it is, ready to be customised.
      const b = buildingAt(fx, fy);
      if (!b) { select(null); return; }
      const id = uniqueId(map, 'edificio');
      edit(() => map.lots.push({ id, ...b.lot, height: b.height, roof: b.roof, wall: b.wall, roofColor: b.roofColor }));
      select({ kind: 'lots', id });
    } else {
      const id = uniqueId(map, 'edificio');
      edit(() => map.lots.push({ id, ...r }));
      select({ kind: 'lots', id });
    }
  }
};
over.addEventListener('pointerup', endDrag);
over.addEventListener('pointercancel', () => { if (drag && drag.mode !== 'pan' && history.settle(map)) touched(); drag = null; stale = true; });
over.addEventListener('pointerleave', () => { if (!drag) { hover = null; stale = true; } });
over.addEventListener('wheel', (e) => {
  e.preventDefault();
  if (e.ctrlKey || Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
    const a = toCell(e.offsetX, e.offsetY);
    eye.k = Math.max(0.35, Math.min(24, eye.k * Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0016))));
    placeCamera();
    const b = toCell(e.offsetX, e.offsetY); // keep whatever is under the cursor under the cursor
    eye.x += (a[0] - b[0]) * map.cell; eye.z += (a[1] - b[1]) * map.cell;
  } else eye.x += e.deltaX / eye.k;
  clampEye(); placeCamera(); stale = true;
}, { passive: false });
const clampEye = () => { eye.x = Math.max(0, Math.min(map.width * map.cell, eye.x)); eye.z = Math.max(0, Math.min(map.height * map.cell, eye.z)); };

// ---------------------------------------------------------------- panels
const el = <K extends keyof HTMLElementTagNameMap>(t: K, text = '', cls = '') => { const e = document.createElement(t); if (text) e.textContent = text; if (cls) e.className = cls; return e; };

function showTools() {
  const box = $('tools');
  box.replaceChildren();
  const btn = (parent: HTMLElement, text: string, on: boolean, fn: () => void, key = '', color = '') => {
    const b = el('button', text); b.type = 'button'; b.setAttribute('aria-pressed', String(on));
    if (color) { const i = el('i'); i.style.background = color; b.prepend(i); }
    if (key) b.append(el('kbd', key));
    b.onclick = () => { fn(); over.focus({ preventScroll: true }); };
    parent.append(b);
  };
  box.append(el('h2', 'Cosa modifichi'));
  for (const [id, name] of LAYERS) btn(box, name, layer === id, () => setLayer(id));
  if (layer === 'terreno') {
    box.append(el('h2', 'Strumento'));
    for (const [id, name, key] of TOOLS) btn(box, name, tool === id, () => { tool = id; showTools(); }, key);
    if (tool === 'pennello' || tool === 'strada') {
      box.append(el('h2', 'Larghezza in celle'));
      const row = el('div', '', 'sizes'); box.append(row);
      for (const n of [1, 2, 3, 5]) btn(row, String(n), size === n, () => { size = n; showTools(); });
    }
    box.append(el('h2', 'Terreno'));
    SWATCH.forEach(([c, color], i) => { const n = GROUND[c].name; btn(box, n[0].toUpperCase() + n.slice(1), code === c, () => { code = c; showTools(); }, String((i + 1) % 10), color); });
  } else {
    const help = {
      districts: ['Trascina per crearne uno, anche sopra un altro.', 'Clic per selezionarlo: poi lo trascini, o ne tiri l\'angolo. Con Maiusc ne disegni uno nuovo sopra quello selezionato.', 'Dove si sovrappongono vince l\'ultimo creato.'],
      lots: ['Clic su un edificio generato per bloccarlo e personalizzarlo.', 'Trascina su celle edificabili per crearne uno su misura.', 'Per una carrozzeria: seleziona l\'edificio e cambia "Uso".'],
      places: ['Clic per creare un luogo, trascina per spostarlo.', 'Gli script della storia useranno questi nomi: puoi spostare un bar senza rompere una missione.', 'Nomi speciali: "telefono_..." mette una cabina, "armeria_..." il banco di Bortolo (lascia nove metri liberi), "ospedale" e "caserma" sono dove ti risvegli.'],
    }[layer];
    for (const t of help) box.append(el('p', t));
  }
  box.append(el('h2', 'Muoversi'), el('p', 'Rotella per lo zoom. Tasto destro, o Spazio e trascina, per spostarti. Frecce, se preferisci soffrire.'));
}
function setLayer(l: Layer) { layer = l; sel = null; showTools(); showInspector(); stale = true; }

function showInspector() {
  const box = $('inspector');
  box.replaceChildren();
  const add = (label: string, input: HTMLElement) => { const l = el('label', label); l.append(input); box.append(l); return input; };
  const text = (label: string, value: string, fn: (v: string) => string | null | void) => {
    const i = el('input'); i.value = value; i.maxLength = 80;
    const msg = el('p', '', 'bad');
    i.onchange = () => { const e = fn(i.value.trim()); msg.textContent = e ?? ''; if (e) i.value = value; };
    add(label, i); box.append(msg);
  };
  const number = (parent: HTMLElement, label: string, value: number, min: number, max: number, step: number, fn: (v: number) => void) => {
    const i = el('input'); Object.assign(i, { type: 'number', min: String(min), max: String(max), step: String(step), value: String(value) });
    i.onchange = () => { const v = Number(i.value); if (!Number.isFinite(v) || i.value === '') { i.value = String(value); return; } const c = Math.max(min, Math.min(max, step === 1 ? Math.round(v) : v)); i.value = String(c); edit(() => fn(c)); };
    const l = el('label', label); l.append(i); parent.append(l);
  };
  const choice = <T extends string>(label: string, options: Record<T, string>, value: T, fn: (v: T) => void) => {
    const s = el('select');
    for (const [k, n] of Object.entries(options) as [T, string][]) { const o = el('option', n); o.value = k; o.selected = k === value; s.append(o); }
    s.onchange = () => fn(s.value as T);
    add(label, s);
  };
  const color = (label: string, value: string, fn: (v: string) => void) => { const i = el('input'); i.type = 'color'; i.value = value; i.onchange = () => edit(() => fn(i.value)); add(label, i); };
  const pair = () => { const d = el('div', '', 'pair'); box.append(d); return d; };
  const actions = () => { const d = el('div', '', 'row'); box.append(d); return (t: string, fn: () => void) => { const b = el('button', t); b.type = 'button'; b.onclick = fn; d.append(b); return b; }; };
  const idField = (kind: EntityKind, id: string) => text('Nome negli script', id, (typed) => {
    // "Bar Sport" is a fine thing to type. Scripts get bar_sport.
    const v = typed.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9_]+/g, '_').replace(/^_+|_+$/g, '');
    let e: string | null = null;
    edit(() => { e = rename(map, kind, id, v); });
    if (!e) select({ kind, id: v });
    return e;
  });
  const deleteButton = (act: ReturnType<typeof actions>) => act('Elimina', deleteSelected);

  const s = find(sel);
  if (!sel || !s) {
    box.append(el('h2', 'Mappa'));
    text('Nome', map.name, (v) => { if (!v) return 'Un nome serve'; edit(() => { map.name = v; }); });
    const p = pair();
    let nw = map.width, nh = map.height;
    const dim = (label: string, value: number, fn: (v: number) => void) => { const i = el('input'); Object.assign(i, { type: 'number', min: String(SIZE.min), max: String(SIZE.max), value: String(value) }); i.onchange = () => { const v = Math.max(SIZE.min, Math.min(SIZE.max, Math.round(Number(i.value) || value))); i.value = String(v); fn(v); }; const l = el('label', label); l.append(i); p.append(l); };
    dim('Larghezza', nw, (v) => { nw = v; }); dim('Altezza', nh, (v) => { nh = v; });
    const act = actions();
    act('Ridimensiona', () => { edit(() => resize(map, nw, nh)); clampEye(); placeCamera(); });
    act('Rimescola edifici', () => { edit(() => { map.seed = Math.floor(Math.random() * 0xffffffff); }); });
    act('Scarica JSON', () => { const a = el('a'); a.href = URL.createObjectURL(new Blob([formatMap(map)], { type: 'application/json' })); a.download = `${map.id}.json`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000); });
    box.append(el('p', 'Si allarga e si stringe da destra e dal basso. "Rimescola" non tocca gli edifici bloccati.'));
    return;
  }
  if (sel.kind === 'districts') {
    const d = s as CityMapFile['districts'][number];
    box.append(el('h2', 'Quartiere'));
    text('Nome', d.name, (v) => { if (!v) return 'Un nome serve'; edit(() => { d.name = v; }); });
    idField('districts', d.id);
    choice('Stile', STYLE_NAMES, d.style, (v) => edit(() => { d.style = v; }));
    const p = pair();
    number(p, 'Colonna', d.x, 0, map.width - 1, 1, (v) => { d.x = v; }); number(p, 'Riga', d.y, 0, map.height - 1, 1, (v) => { d.y = v; });
    number(p, 'Larghezza', d.w, 1, map.width, 1, (v) => { d.w = v; }); number(p, 'Altezza', d.h, 1, map.height, 1, (v) => { d.h = v; });
    deleteButton(actions());
  } else if (sel.kind === 'lots') {
    const l = s as LotOverride, b = city.buildings.find((q) => q.id === l.id);
    box.append(el('h2', 'Edificio'));
    if (!b) box.append(el('p', 'Così non si può costruire: guarda i problemi qui sotto.', 'bad'));
    idField('lots', l.id);
    choice('Uso', { '': 'Palazzo qualunque', carrozzeria: 'Carrozzeria Lete' }, l.use ?? '', (v) => { edit(() => { if (v) l.use = v; else { delete l.use; delete l.door; } }); showInspector(); });
    if (l.use) {
      choice<string>('Ingresso', { '': 'Dove c\'è più strada', 0: 'Nord', 1: 'Est', 2: 'Sud', 3: 'Ovest' }, l.door === undefined ? '' : String(l.door), (v) => edit(() => { if (v === '') delete l.door; else l.door = Number(v) as LotOverride['door']; }));
      box.append(el('p', 'Almeno 2 celle per 2, con l\'ingresso su una strada. Ripara, rivernicia e fa sparire la pratica.'));
    } else {
      choice('Tetto', ROOF_NAMES, l.roof ?? b?.roof ?? 'piano', (v) => edit(() => { l.roof = v; }));
      text('Insegna sul tetto', l.sign ?? '', (v) => {
        const s = v.trim().toUpperCase();
        if (!SIGN.test(s) && s) return 'Al massimo 16 fra lettere senza accento, numeri, spazi, & e apostrofo';
        edit(() => { if (s) { l.sign = s; l.roof = 'piano'; } else delete l.sign; });
        showInspector();
      });
    }
    const p = pair();
    number(p, 'Altezza (m)', l.height ?? b?.height ?? 8, 2.5, 40, 0.5, (v) => { l.height = v; });
    color('Muri', l.wall ?? b?.wall ?? '#f2c879', (v) => { l.wall = v; });
    color('Colore del tetto', l.roofColor ?? b?.roofColor ?? '#c8553a', (v) => { l.roofColor = v; });
    const q = pair();
    number(q, 'Colonna', l.x, 0, map.width - 1, 1, (v) => { l.x = v; }); number(q, 'Riga', l.y, 0, map.height - 1, 1, (v) => { l.y = v; });
    number(q, 'Celle in larghezza', l.w, 1, 24, 1, (v) => { l.w = v; }); number(q, 'Celle in altezza', l.h, 1, 24, 1, (v) => { l.h = v; });
    actions()('Sblocca (torna generato)', deleteSelected);
  } else {
    const pl = s as CityMapFile['places'][number], v = map.vehicles.find((q) => q.place === pl.id);
    box.append(el('h2', 'Luogo'));
    idField('places', pl.id);
    const p = pair();
    number(p, 'Direzione (°)', pl.heading ?? 0, -360, 360, 5, (n) => { pl.heading = n; });
    number(p, 'Raggio (m)', pl.radius ?? 3, 0.5, 100, 0.5, (n) => { pl.radius = n; });
    box.append(el('p', '0 guarda a sud, 90 a est, 180 a nord, 270 a ovest.'));
    const types: Record<string, string> = { '': 'Nessuna' };
    for (const t of Object.values(VEHICLES)) types[t.id] = t.name;
    choice('Auto parcheggiata', types, v?.type ?? '', (t) => { edit(() => parkVehicle(map, pl.id, t ? { type: t, color: v?.color ?? '#d7263d' } : null)); showInspector(); });
    if (v) color('Colore', v.color ?? '#cccccc', (c) => { v.color = c; });
    const act = actions();
    if (map.playerStart === pl.id) box.append(el('p', 'La partita comincia qui.'));
    else act('Fanne la partenza', () => { edit(() => { map.playerStart = pl.id; }); showInspector(); });
    deleteButton(act);
  }
}

function deleteSelected() {
  if (!sel) return;
  const s = sel;
  let e: string | null = null;
  edit(() => { e = remove(map, s.kind, s.id); });
  if (e) say(e); else select(null);
}

function showProblems() {
  const box = $('problems');
  box.replaceChildren(el('h2', problems.length ? `Problemi (${problems.length})` : 'Problemi'));
  if (!problems.length) box.append(el('p', 'Nessuno. Sospetto, ma va bene.'));
  for (const p of problems.slice(0, 40)) {
    const b = el('button', p.text, p.level); b.type = 'button';
    b.onclick = () => {
      if (p.x !== undefined && p.y !== undefined) { eye.x = (p.x + 0.5) * map.cell; eye.z = (p.y + 0.5) * map.cell; eye.k = Math.max(eye.k, 4); placeCamera(); }
      const kind = (['districts', 'lots', 'places'] as const).find((k) => map[k].some((e) => e.id === p.ref));
      if (kind) { setLayer(kind); select({ kind, id: p.ref! }); }
      stale = true;
    };
    box.append(b);
  }
  if (problems.length > 40) box.append(el('p', `E altri ${problems.length - 40}. Coraggio.`));
}

let noteTimer = 0;
function say(t: string, s = 3.5) { $('note').textContent = t; clearTimeout(noteTimer); noteTimer = window.setTimeout(() => { $('note').textContent = ''; }, s * 1000); }

function showState() {
  const bad = problems.some((p) => p.level === 'errore');
  $('state').textContent = !dirty ? 'Salvata' : !draftOk ? 'Non salvata, e il browser rifiuta la bozza: salva subito' : bad ? 'Non salvata: prima sistema gli errori' : 'Non salvata, bozza al sicuro nel browser';
  $('state').className = dirty ? 'dirty' : '';
  $<HTMLButtonElement>('save').disabled = !dirty || bad;
  $<HTMLButtonElement>('play').disabled = bad;
  $<HTMLButtonElement>('undo').disabled = !history.canUndo;
  $<HTMLButtonElement>('redo').disabled = !history.canRedo;
}

// ---------------------------------------------------------------- commands
const api = async (path: string, init?: RequestInit) => {
  const r = await fetch(`/api/${path}`, init);
  const b = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(b.error ?? `Errore ${r.status}`), { status: r.status });
  return b;
};

function open(m: CityMapFile, t: string, isDirty: boolean) {
  map = m; tag = t; dirty = isDirty; sel = null;
  history.clear();
  draftOk = writeDraft({ map, tag, dirty });
  eye.x = (map.width * map.cell) / 2; eye.z = (map.height * map.cell) / 2;
  eye.k = Math.min(stage.clientWidth / (map.width * map.cell), stage.clientHeight / (map.height * map.cell)) * 0.95;
  placeCamera(); refresh(); showTools(); showInspector();
}
async function load(id: string) { const r = await api(`maps/${id}`); open(parseMap(r.map), r.tag, false); }

let saving = false;
async function save() {
  if (saving || !dirty) return;
  if (problems.some((p) => p.level === 'errore')) { say('Prima sistema gli errori in rosso'); return; }
  saving = true;
  const sent = JSON.stringify(map);
  try {
    const r = await api(`maps/${map.id}`, { method: 'PUT', headers: { 'content-type': 'application/json', 'x-editor': '1', 'x-tag': tag }, body: sent });
    tag = r.tag;
    dirty = JSON.stringify(map) !== sent; // whatever was painted while the request was in flight
    draftOk = writeDraft({ map, tag, dirty });
    say('Salvata');
    await listMaps();
  } catch (e) {
    const err = e as Error & { status?: number };
    say(err.status === 409 ? `${err.message}: non lo sovrascrivo. Scarica il tuo JSON, poi ricarica la mappa.` : `Non salvata: ${err.message}`, 9);
  } finally { saving = false; showState(); }
}

async function listMaps() {
  const { maps } = (await api('maps')) as { maps: string[] };
  const s = $<HTMLSelectElement>('maps');
  s.replaceChildren(...[...new Set([...maps, ...(map ? [map.id] : [])])].map((id) => { const o = el('option', id); o.value = id; o.selected = id === map?.id; return o; }));
  return maps;
}

function play() {
  if (problems.some((p) => p.level === 'errore')) { say('Con gli errori in rosso non si gioca'); return; }
  if (!writeDraft({ map, tag, dirty })) { say('Il browser non conserva la bozza: salva e apri il gioco a mano', 6); return; }
  // The pointer if it's on the map, else the middle of the view.
  const at = hover ?? [eye.x / map.cell, eye.z / map.cell];
  window.open(`/?bozza=1&da=${at.map((v) => v.toFixed(2)).join(',')}`, 'malalago-prova');
}
const step = (m: CityMapFile | null) => { if (!m) return; map = m; if (!find(sel)) sel = null; touched(); showInspector(); clampEye(); placeCamera(); };
const discardOk = () => !dirty || confirm('Ci sono modifiche non salvate. Le butto?');

$('undo').onclick = () => step(history.undo(map));
$('redo').onclick = () => step(history.redo(map));
$('save').onclick = () => void save();
// By the time this button is clicked the pointer has left the map: use the middle of the view.
$('play').onclick = () => { hover = null; play(); };
const toggleGrid = () => { grid = !grid; $('grid').setAttribute('aria-pressed', String(grid)); stale = true; };
const toggleView = () => { tilt = !tilt; $('view').setAttribute('aria-pressed', String(tilt)); placeCamera(); stale = true; };
$('grid').onclick = toggleGrid;
$('view').onclick = toggleView;
$<HTMLSelectElement>('maps').onchange = (e) => {
  const s = e.target as HTMLSelectElement, id = s.value;
  if (!discardOk()) { s.value = map.id; return; }
  load(id).catch((err: Error) => { say(err.message, 6); s.value = map.id; });
};
const ask = $<HTMLDialogElement>('ask');
$('new').onclick = () => { $('ask-error').textContent = ''; ask.showModal(); };
$('ask-ok').onclick = (e) => {
  e.preventDefault();
  const form = ask.querySelector('form')!;
  if (!form.reportValidity()) return;
  const d = new FormData(form), id = String(d.get('id'));
  if (!MAP_ID.test(id)) { $('ask-error').textContent = 'Nome del file non valido'; return; }
  if ([...$<HTMLSelectElement>('maps').options].some((o) => o.value === id)) { $('ask-error').textContent = 'Esiste già una mappa con questo nome'; return; }
  if (!discardOk()) return;
  ask.close();
  open(newMap(id, String(d.get('name')), Number(d.get('w')), Number(d.get('h')), Math.floor(Math.random() * 0xffffffff)), '', true);
  void listMaps();
};

addEventListener('keydown', (e) => {
  const mod = e.ctrlKey || e.metaKey;
  if (mod && e.code === 'KeyS') { e.preventDefault(); (document.activeElement as HTMLElement | null)?.blur(); void save(); return; }
  if (ask.open || (e.target as HTMLElement).matches('input, select, textarea')) return;
  if (mod && e.code === 'KeyZ') { e.preventDefault(); if (!drag) step(e.shiftKey ? history.redo(map) : history.undo(map)); return; }
  if (mod && e.code === 'KeyY') { e.preventDefault(); if (!drag) step(history.redo(map)); return; }
  if (mod || e.altKey) return;
  const t = TOOLS.find((x) => e.code === `Key${x[2]}`);
  if (t) { if (layer !== 'terreno') setLayer('terreno'); tool = t[0]; showTools(); stale = true; return; }
  if (/^Digit\d$/.test(e.code)) { const i = (Number(e.code[5]) + 9) % 10; if (layer !== 'terreno') setLayer('terreno'); code = SWATCH[i][0]; showTools(); stale = true; return; }
  const pan = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.code];
  if (pan) { e.preventDefault(); eye.x += (pan[0] * 90) / eye.k; eye.z += (pan[1] * 90) / eye.k; clampEye(); placeCamera(); stale = true; return; }
  if (e.code === 'Space' && !(e.target instanceof HTMLButtonElement)) { e.preventDefault(); spaceDown = true; over.classList.add('pan'); }
  else if (e.code === 'KeyG') toggleGrid();
  else if (e.code === 'KeyV') toggleView();
  else if (e.code === 'KeyP') play();
  else if (e.code === 'Escape') { if (drag && (drag.mode === 'elbow' || drag.mode === 'rect' || drag.mode === 'new')) drag = null; else select(null); stale = true; }
  else if (e.code === 'Delete' || e.code === 'Backspace') deleteSelected();
});
addEventListener('keyup', (e) => { if (e.code === 'Space') { spaceDown = false; if (drag?.mode !== 'pan') over.classList.remove('pan'); } });
addEventListener('beforeunload', (e) => { if (dirty && !draftOk) e.preventDefault(); });

// ---------------------------------------------------------------- start
async function boot() {
  resizeStage();
  const draft = readDraft();
  if (draft?.dirty) { open(draft.map, draft.tag, true); say('Ripresa la bozza non salvata', 4); await listMaps(); }
  else {
    const maps = await listMaps();
    const want = draft && maps.includes(draft.map.id) ? draft.map.id : maps[0];
    if (want) await load(want); else open(newMap('quartiere-nuovo', 'Quartiere nuovo', 64, 64, 1), '', true);
    await listMaps();
  }
  renderer.setAnimationLoop(() => {
    if (!stale) return;
    stale = false;
    waterMaterial.uniforms.t.value = 1;
    placeCamera();
    renderer.render(scene, camera);
    drawOverlay();
  });
}
boot().catch((e: Error) => { console.error(e); say(`Non parte: ${e.message}`, 1e6); });
