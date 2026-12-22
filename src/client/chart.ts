import type { World } from '../shared/world';
import type { GroundCode } from '../shared/citymap';

const INK = '#1b1722';
const GROUND: Partial<Record<GroundCode, string>> = { '#': '#5b5568', '=': '#ecdcb8', '~': '#4a9db4', B: '#ecdcb8', p: '#94c25c', o: '#f1d9a0', a: '#a29ea8', f: '#4f8a4a', w: '#a9764a', x: '#b3261e' };

/** The whole city on one sheet. North is up, whatever the camera thinks. */
export class CityChart {
  private canvas: HTMLCanvasElement;
  private sheet: HTMLCanvasElement | null = null;
  private k = 8; // canvas pixels per cell
  constructor(private root: HTMLElement, private w: World) { this.canvas = root.querySelector('canvas')!; }
  get open() { return !this.root.hidden; }
  toggle(yaw: number) { if (this.open) this.close(); else { this.root.hidden = false; this.draw(yaw); } }
  close() { this.root.hidden = true; }

  /** Streets and houses don't move: drawn once. */
  private print(): HTMLCanvasElement {
    const { width: W, height: H, cell: C, districts } = this.w.city.file, k = (this.k = Math.max(4, Math.min(12, Math.floor(1536 / W))));
    const c = document.createElement('canvas'), g = c.getContext('2d')!;
    c.width = W * k; c.height = H * k;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { g.fillStyle = GROUND[this.w.city.code(x, y)] ?? '#000'; g.fillRect(x * k, y * k, k, k); }
    for (const b of this.w.city.buildings) {
      g.fillStyle = b.sign ? '#7a4b63' : b.garage ? '#35d0bd' : '#d0a98a';
      g.fillRect((b.x0 / C) * k, (b.z0 / C) * k, ((b.x1 - b.x0) / C) * k, ((b.z1 - b.z0) / C) * k);
    }
    g.textAlign = 'center'; g.textBaseline = 'middle'; g.lineJoin = 'round';
    // one label per name, on its biggest piece; a district as big as the map is what's left over, so it goes in the middle
    const named = new Map<string, (typeof districts)[number]>();
    for (const d of districts) { const o = named.get(d.name); if (!o || d.w * d.h > o.w * o.h) named.set(d.name, d); }
    const size = Math.round(W * k * 0.026);
    g.font = `800 ${size}px "Avenir Next", "Trebuchet MS", sans-serif`;
    for (const d of named.values()) {
      const at = this.centre(d.id), text = d.name;
      g.strokeStyle = INK; g.lineWidth = size * 0.3; g.fillStyle = '#fff4dc';
      g.strokeText(text, at[0] * k, at[1] * k); g.fillText(text, at[0] * k, at[1] * k);
    }
    return c;
  }
  /** Middle of the ground a district actually ends up with. */
  private centre(id: string): [number, number] {
    const { width: W, height: H, cell: C } = this.w.city.file;
    let n = 0, sx = 0, sy = 0;
    for (let y = 0; y < H; y += 2) for (let x = 0; x < W; x += 2) if (!'~f'.includes(this.w.city.code(x, y)) && this.w.city.zoneAt((x + 0.5) * C, (y + 0.5) * C)?.id === id) { n++; sx += x; sy += y; }
    return n ? [sx / n, sy / n] : [-99, -99];
  }

  private draw(yaw: number) {
    const w = this.w, C = w.city.file.cell, sheet = (this.sheet ??= this.print()), k = this.k, c = this.canvas;
    c.width = sheet.width; c.height = sheet.height;
    const g = c.getContext('2d')!, r = c.width * 0.0085;
    g.drawImage(sheet, 0, 0);
    const dot = (x: number, z: number, color: string, size = 1) => { g.beginPath(); g.arc((x / C) * k, (z / C) * k, r * size, 0, 7); g.fillStyle = color; g.fill(); g.lineWidth = r * 0.35; g.strokeStyle = INK; g.stroke(); };
    for (const q of w.city.garages) dot(q.x, q.z, '#35d0bd');
    for (const q of w.city.file.places) {
      const color = q.id.startsWith('armeria') ? '#e0703a' : q.id === 'caserma' ? '#8a5a92' : q.id === 'ospedale' ? '#f3f3f3' : null;
      if (color) dot(q.x * C, q.y * C, color);
    }
    for (const [i, q] of w.missions.marks().entries()) {
      dot(q.x, q.z, '#ffd23f', 1.35);
      if (!q.label) continue;
      g.font = `700 ${Math.round(r * 2)}px "Avenir Next", "Trebuchet MS", sans-serif`; g.textAlign = 'center'; g.textBaseline = 'bottom'; g.lineJoin = 'round';
      const x = Math.max(r * 22, Math.min(c.width - r * 22, (q.x / C) * k)), y = (q.z / C) * k + (i % 2 ? -r * 1.8 : r * 3.9), text = q.label.split(':')[0]; // neighbours: one above, one below
      g.lineWidth = r * 0.7; g.strokeStyle = INK; g.strokeText(text, x, y); g.fillStyle = '#ffd23f'; g.fillText(text, x, y);
    }
    // you: an arrow, pointing where the top of your screen points
    const p = w.player;
    g.save(); g.translate((p.x / C) * k, (p.z / C) * k); g.rotate(Math.PI - yaw); g.scale(r * 0.09, r * 0.09);
    g.beginPath(); g.moveTo(0, -24); g.lineTo(17, 18); g.lineTo(0, 9); g.lineTo(-17, 18); g.closePath();
    g.lineWidth = 9; g.strokeStyle = INK; g.lineJoin = 'round'; g.stroke(); g.fillStyle = '#fff'; g.fill(); g.restore();
  }
}
