import { DEFAULT_TUNING, type Tuning } from '../shared/world';
import { CAMERA_MODES, type CameraMode } from './camera';
import { storageKey } from './storage';

export interface Comfort { zoom: number; ahead: number; smooth: number; shake: number }
export interface Settings { camera: CameraMode; comfort: Comfort; tuning: Tuning }

const KEY = storageKey('prova.v1');
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
export const DEFAULTS: Settings = {
  camera: 'inclinata',
  comfort: { zoom: calm ? 0 : 0.6, ahead: 1, smooth: 1, shake: calm ? 0 : 0.25 },
  tuning: DEFAULT_TUNING,
};
const fresh = (): Settings => structuredClone(DEFAULTS);

export function loadSettings(): Settings {
  const s = fresh();
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? '{}');
    if (CAMERA_MODES.some((m) => m.id === raw.camera)) s.camera = raw.camera;
    for (const part of ['comfort', 'tuning'] as const) for (const k of Object.keys(s[part])) {
      const v = raw[part]?.[k];
      if (typeof v === 'number' && Number.isFinite(v)) (s[part] as unknown as Record<string, number>)[k] = Math.max(0, Math.min(2, v));
    }
  } catch { /* corrupted or blocked storage: defaults are fine */ }
  return s;
}
const save = (s: Settings) => { try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* private mode */ } };

const SLIDERS: [keyof Pick<Settings, 'comfort' | 'tuning'>, string, string, number, number][] = [
  ['comfort', 'zoom', 'Zoom con la velocità', 0, 1],
  ['comfort', 'ahead', 'Anticipo sulla strada', 0, 1],
  ['comfort', 'smooth', 'Morbidezza', 0.3, 2],
  ['comfort', 'shake', 'Scossoni negli urti', 0, 1],
  ['tuning', 'maxSpeed', 'Velocità massima', 0.5, 1.5],
  ['tuning', 'engine', 'Accelerazione', 0.5, 2],
  ['tuning', 'brake', 'Freni', 0.5, 2],
  ['tuning', 'steer', 'Sterzo', 0.5, 1.6],
  ['tuning', 'grip', 'Tenuta', 0.5, 2],
  ['tuning', 'drift', 'Tenuta in derapata', 0.5, 2],
  ['tuning', 'slide', 'Durata della derapata', 0.5, 2],
  ['tuning', 'damage', 'Danni', 0, 2],
  ['tuning', 'traffic', 'Traffico', 0, 2],
  ['tuning', 'people', 'Gente', 0, 2],
  ['tuning', 'police', 'Polizia', 0, 2],
];

/** The tuning panel: argue with the handling live, then copy the numbers instead of describing feelings. */
export function buildPanel(el: HTMLElement, s: Settings, onChange: () => void, game: { quit: () => void; wipe: () => void }) {
  const render = () => {
    el.replaceChildren();
    const h = (t: string) => { const e = document.createElement('h2'); e.textContent = t; el.append(e); };
    const row = () => { const e = document.createElement('div'); e.className = 'row'; el.append(e); return e; };
    const button = (parent: HTMLElement, t: string, fn: (b: HTMLButtonElement) => void) => {
      const b = document.createElement('button'); b.type = 'button'; b.textContent = t; b.onclick = () => { fn(b); b.blur(); }; parent.append(b); return b;
    };
    const slider = ([part, key, label, min, max]: (typeof SLIDERS)[number]) => {
      const obj = s[part] as unknown as Record<string, number>;
      const l = document.createElement('label'), o = document.createElement('output'), i = document.createElement('input');
      l.append(label, o, i);
      Object.assign(i, { type: 'range', min: String(min), max: String(max), step: '0.05' });
      i.value = String(obj[key]);
      const show = () => { o.textContent = `${Math.round(obj[key] * 100)}%`; };
      show();
      i.oninput = () => { obj[key] = Number(i.value); show(); save(s); onChange(); };
      i.onchange = () => i.blur();
      el.append(l);
    };
    h('Camera');
    const cams = row();
    for (const m of CAMERA_MODES) button(cams, m.label, () => { s.camera = m.id; save(s); onChange(); render(); }).setAttribute('aria-pressed', String(s.camera === m.id));
    SLIDERS.filter((x) => x[0] === 'comfort').forEach(slider);
    h('Guida');
    const city = ['traffic', 'people', 'police'];
    SLIDERS.filter((x) => x[0] === 'tuning' && !city.includes(x[1])).forEach(slider);
    h('Città');
    SLIDERS.filter((x) => city.includes(x[1])).forEach(slider);
    h('Partita');
    const play = row();
    button(play, 'Molla la missione', () => game.quit());
    let sure = false;
    button(play, 'Ricomincia da zero', (b) => { if (sure) game.wipe(); else { sure = true; b.textContent = 'Sicuro? Perdi tutto'; } });
    const end = row();
    button(end, 'Copia i valori', (b) => {
      navigator.clipboard.writeText(JSON.stringify(s)).then(() => { b.textContent = 'Copiati'; }, () => { b.textContent = 'Copia negata dal browser'; });
    });
    button(end, 'Ripristina', () => {
      const d = fresh();
      s.camera = d.camera; Object.assign(s.comfort, d.comfort); Object.assign(s.tuning, d.tuning);
      save(s); onChange(); render();
    });
  };
  render();
  return { refresh: () => { save(s); render(); } };
}
