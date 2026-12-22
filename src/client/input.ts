import { NO_INPUT, type Input } from '../shared/world';

const HELD: Record<string, string> = {
  ArrowUp: 'up', KeyW: 'up', ArrowDown: 'down', KeyS: 'down', ArrowLeft: 'left', KeyA: 'left', ArrowRight: 'right', KeyD: 'right',
  Space: 'handbrake', ShiftLeft: 'run', ShiftRight: 'run', KeyE: 'action', Enter: 'action', KeyR: 'reset', KeyH: 'horn', KeyF: 'fire', KeyQ: 'next',
};
export type UiKey = 'camera' | 'mute' | 'panel' | 'stats' | 'help' | 'map';
const UI: Record<string, UiKey> = { KeyC: 'camera', KeyM: 'mute', KeyT: 'panel', F3: 'stats', Tab: 'map', F1: 'help' };

/** Keyboard + gamepad. Quick taps are latched until a simulation tick has seen them. */
export class Controls {
  private held = new Set<string>();
  private tapped = new Set<string>();
  private padPrev: boolean[] = [];
  usingPad = false;
  constructor(private onUi: (k: UiKey) => void) {
    addEventListener('keydown', (e) => {
      if (e.target instanceof HTMLInputElement && e.code !== 'KeyT' && e.code !== 'Escape') return;
      if (e.code === 'Tab' && !document.getElementById('start')!.hidden) return; // there it still moves the focus
      const ui = UI[e.code], a = HELD[e.code];
      if (ui || a) e.preventDefault();
      if (ui && !e.repeat) onUi(ui);
      if (a) { this.usingPad = false; this.held.add(a); if (!e.repeat) this.tapped.add(a); }
    });
    addEventListener('keyup', (e) => { const a = HELD[e.code]; if (a) this.held.delete(a); });
    addEventListener('blur', () => { this.held.clear(); this.tapped.clear(); });
  }
  /** `yaw`: camera heading, so "up" on foot always means up on the screen. */
  read(yaw: number): Input {
    const k = (n: string) => (this.held.has(n) || this.tapped.has(n) ? 1 : 0);
    let steer = k('right') - k('left'), throttle = k('up'), brake = k('down'), mx = steer, my = throttle - brake;
    let handbrake = !!k('handbrake'), run = !!k('run'), action = !!k('action'), reset = !!k('reset'), horn = !!k('horn'), fire = !!k('fire'), next = !!k('next');
    const pad = navigator.getGamepads?.().find((p) => p?.connected && p.mapping === 'standard');
    if (pad) {
      const dz = (v: number) => (Math.abs(v) < 0.14 ? 0 : (v - Math.sign(v) * 0.14) / 0.86);
      const b = (i: number) => pad.buttons[i]?.value ?? 0;
      const x = dz(pad.axes[0]), y = dz(pad.axes[1]);
      if (Math.abs(x) + Math.abs(y) + b(7) + b(6) + b(0) + b(3) + b(4) > 0.1) this.usingPad = true;
      // a softer curve near the centre: small corrections on a stick shouldn't throw the car sideways
      if (x) { steer = Math.sign(x) * Math.abs(x) ** 1.5; mx = x; }
      if (y) my = -y;
      throttle = Math.max(throttle, b(7)); brake = Math.max(brake, b(6));
      handbrake ||= b(0) > 0.5; run ||= b(2) > 0.5 || b(7) > 0.5; action ||= b(3) > 0.5; reset ||= b(8) > 0.5; horn ||= b(1) > 0.5;
      fire ||= b(4) > 0.5; next ||= b(14) > 0.5 || b(15) > 0.5;
      const cam = b(5) > 0.5, panel = b(9) > 0.5, map = b(12) > 0.5;
      if (cam && !this.padPrev[0]) this.onUi('camera');
      if (panel && !this.padPrev[1]) this.onUi('panel');
      if (map && !this.padPrev[2]) this.onUi('map');
      this.padPrev = [cam, panel, map];
    }
    const fx = Math.sin(yaw), fz = Math.cos(yaw);
    return { ...NO_INPUT, throttle, brake, steer, handbrake, run, action, reset, horn, fire, next, moveX: fx * my - fz * mx, moveZ: fz * my + fx * mx };
  }
  /** Call after at least one tick consumed the input. */
  consumed() { this.tapped.clear(); }
}
