import { BAY_OUT } from './bays';
import { FAR, GONE, NEAR } from './traffic';
import { PAINTS, VEHICLES } from './vehicles';
import type { Vehicle, World } from './world';

const TYPES = ['utilitaria', 'berlina', 'utilitaria', 'berlina', 'utilitaria', 'sportiva'];
/** Share of spaces with somebody's car in it. The rest are full of hope. */
const TAKEN = 0.45;
const EACH = { utilitaria: 10, berlina: 8, sportiva: 4 } as Record<string, number>;

/** The cars that sleep in the street. Always the same ones in the same places, until somebody takes an interest. */
export class Parking {
  private pool: Vehicle[] = [];
  private held = new Map<number, Vehicle>(); // bay -> car
  /** Bays whose car has been stolen, blown up or towed, and when. */
  private empty = new Map<number, number>();

  constructor(private w: World) {
    for (const [id, n] of Object.entries(EACH)) for (let i = 0; i < n; i++) this.pool.push(w.addVehicle(VEHICLES[id], PAINTS[i], 'sosta'));
  }

  populate() {
    const w = this.w, p = w.player;
    if (!w.opening && w.tick % 30 !== 7) return;
    for (const [i, v] of this.held) {
      const b = w.city.bays[i];
      if (!v.active || v.driven || Math.hypot(v.x - b.x, v.z - b.z) > 4) { this.held.delete(i); this.empty.set(i, w.tick); }
    }
    for (const v of this.pool) if (v.active && p.vehicle !== v.id && Math.hypot(v.x - p.x, v.z - p.z) > GONE) {
      w.retire(v);
      for (const [i, o] of this.held) if (o === v) this.held.delete(i); // nobody saw it go, so it will be back
    }
    const from = w.opening ? 0 : p.vehicle < 0 ? 60 : NEAR, share = TAKEN * Math.min(1.8, w.tuning.traffic);
    w.city.bays.forEach((b, i) => {
      if (b.dice >= share || this.held.has(i)) return;
      const d = Math.hypot(b.x - p.x, b.z - p.z);
      if (d < from || d > FAR || w.tick - (this.empty.get(i) ?? -1e9) < 60 * 180) return;
      const type = TYPES[Math.floor(b.dice * 997) % TYPES.length], v = this.pool.find((o) => !o.active && o.spec.id === type);
      if (!v) return;
      const inward = v.spec.halfW - BAY_OUT + 0.02, x = b.x + b.ox * inward, z = b.z + b.oz * inward;
      if (w.live.some((o) => Math.hypot(o.x - x, o.z - z) < 4.6)) return;
      v.color = PAINTS[Math.floor(b.dice * 7919) % PAINTS.length];
      w.activate(v, x, z, b.h);
      this.held.set(i, v);
    });
  }

  /** The Cantonata needs the whole street: owners will be informed by post. */
  tow(x: number, z: number, r: number) {
    for (const v of this.pool) if (v.active && !v.driven && v.id !== this.w.player.vehicle && Math.hypot(v.x - x, v.z - z) < r) this.w.retire(v);
  }
}
