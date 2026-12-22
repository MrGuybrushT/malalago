import type { WeaponId } from '../shared/weapons';

/** Everything is synthesised: no samples, no assets, no licences to chase. */
export class GameAudio {
  private ctx: AudioContext | null = null;
  private master!: GainNode;
  private osc1!: OscillatorNode;
  private osc2!: OscillatorNode;
  private engine!: GainNode;
  private filter!: BiquadFilterNode;
  private squeal!: GainNode;
  private hornGain!: GainNode;
  private siren!: GainNode;
  private sirenOsc!: OscillatorNode;
  private noise!: AudioBuffer;
  muted = false;

  /** Must be called from a user gesture (autoplay policies). */
  start() {
    if (this.ctx) { void this.ctx.resume(); return; }
    const ctx = (this.ctx = new AudioContext());
    this.master = ctx.createGain();
    this.master.gain.value = this.muted ? 0 : 0.5;
    this.master.connect(ctx.destination);
    this.filter = ctx.createBiquadFilter();
    this.filter.type = 'lowpass';
    this.engine = ctx.createGain();
    this.engine.gain.value = 0;
    this.osc1 = ctx.createOscillator(); this.osc1.type = 'sawtooth';
    this.osc2 = ctx.createOscillator(); this.osc2.type = 'square';
    const g2 = ctx.createGain(); g2.gain.value = 0.35;
    this.osc1.connect(this.filter);
    this.osc2.connect(g2).connect(this.filter);
    this.filter.connect(this.engine).connect(this.master);
    this.osc1.start(); this.osc2.start();

    this.noise = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const d = this.noise.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    const n = ctx.createBufferSource(); n.buffer = this.noise; n.loop = true;
    const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 1500; bp.Q.value = 5;
    this.squeal = ctx.createGain(); this.squeal.gain.value = 0;
    n.connect(bp).connect(this.squeal).connect(this.master);
    n.start();

    this.hornGain = ctx.createGain(); this.hornGain.gain.value = 0;
    for (const f of [392, 494]) { const o = ctx.createOscillator(); o.type = 'square'; o.frequency.value = f; o.connect(this.hornGain); o.start(); }
    this.hornGain.connect(this.master);

    // Three notes climbing and falling over a second and a half: halfway between an alarm and a yodel.
    this.siren = ctx.createGain(); this.siren.gain.value = 0;
    this.sirenOsc = ctx.createOscillator(); this.sirenOsc.type = 'triangle';
    this.sirenOsc.connect(this.siren).connect(this.master);
    this.sirenOsc.start();
  }
  /** `near` 0..1, `clock` in seconds of game time. */
  police(near: number, clock: number) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime, note = [523, 698, 880, 698][Math.floor((clock / 1.5) * 4) % 4];
    this.sirenOsc.frequency.setTargetAtTime(note, t, 0.02);
    this.siren.gain.setTargetAtTime(near * 0.16, t, 0.12);
  }
  private tone(from: number, to: number, dur: number, gain: number, type: OscillatorType) {
    if (!this.ctx || this.muted || gain < 0.004) return;
    const t = this.ctx.currentTime, o = this.ctx.createOscillator(), g = this.ctx.createGain();
    o.type = type; o.frequency.setValueAtTime(from, t); o.frequency.exponentialRampToValueAtTime(to, t + dur);
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(gain, t + 0.02); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    o.connect(g).connect(this.master);
    o.start(t); o.stop(t + dur + 0.02);
  }
  /** Slats. Many slats. */
  shutter(down: boolean) { if (!this.ctx || this.muted) return; for (let i = 0; i < 9; i++) setTimeout(() => this.burst(500 + (down ? 9 - i : i) * 90, 0.05, 0.35, 'bandpass'), i * 42); }
  hiss() { this.burst(5200, 0.16, 0.22, 'highpass'); }
  /** Out of tune since 1987. */
  bell() { this.tone(1180, 1174, 0.5, 0.14, 'triangle'); this.tone(1760, 1745, 0.35, 0.07, 'sine'); }
  /** Two short rings, like every phone that ever brought bad news. `near` 0..1. */
  ring(near: number) { for (const d of [0, 420]) setTimeout(() => { this.tone(1320, 1310, 0.3, 0.1 * near, 'square'); this.tone(1650, 1640, 0.3, 0.07 * near, 'square'); }, d); }
  coin() { this.tone(1240, 1250, 0.07, 0.05, 'square'); setTimeout(() => this.tone(1860, 1870, 0.13, 0.05, 'square'), 60); }
  pick() { this.tone(520, 780, 0.12, 0.14, 'triangle'); this.tone(780, 1040, 0.2, 0.1, 'triangle'); }
  /** A brass band with three members, one of them sober. */
  won() { [392, 523, 659, 784].forEach((f, i) => setTimeout(() => { this.tone(f, f * 1.01, i === 3 ? 0.7 : 0.16, 0.16, 'sawtooth'); this.tone(f / 2, f / 2, i === 3 ? 0.7 : 0.16, 0.12, 'square'); }, i * 140)); }
  lost() { [330, 294, 262, 196].forEach((f, i) => setTimeout(() => this.tone(f, f * (i === 3 ? 0.8 : 0.98), i === 3 ? 0.9 : 0.24, 0.14, 'sawtooth'), i * 260)); }
  /** `voice` picks one of many ways to say "ehi". */
  yelp(near: number, voice: number) { const f = 260 + (voice % 13) * 38; this.tone(f, f * 1.7, 0.2, 0.13 * near, 'sawtooth'); }
  honk(near: number, long: number, voice: number) { const f = 330 + (voice % 7) * 28; this.tone(f, f * 0.99, long, 0.09 * near, 'square'); this.tone(f * 1.26, f * 1.25, long, 0.06 * near, 'square'); }
  slap(hit: boolean) { this.burst(hit ? 2200 : 900, hit ? 0.09 : 0.12, hit ? 0.8 : 0.12, hit ? 'bandpass' : 'lowpass'); }
  shot(near: number) { this.burst(3200, 0.16, 0.9 * near); this.burst(300, 0.2, 0.7 * near); }
  /** Four instruments, none of them tuned. */
  weapon(id: WeaponId) {
    // the mosquito: a dry pop, then the whine you can't find in the dark
    if (id === 'zanzara') { this.burst(4200, 0.07, 0.5, 'bandpass'); this.burst(500, 0.09, 0.4); this.tone(2100, 760, 0.17, 0.09, 'sawtooth'); }
    // the grinder: beans, cogs, somebody's kitchen at six in the morning
    else if (id === 'macinino') { this.burst(1500 + Math.random() * 900, 0.055, 0.6, 'bandpass'); this.burst(260, 0.06, 0.5); this.tone(170 + Math.random() * 50, 95, 0.06, 0.12, 'square'); }
    // grandad: a wardrobe falling down the stairs, and the shells after it
    else if (id === 'nonno') { this.burst(1500, 0.34, 1.5); this.burst(150, 0.5, 1.7); this.tone(120, 38, 0.32, 0.3, 'triangle'); for (const d of [330, 420]) setTimeout(() => this.tone(1500, 1250, 0.06, 0.05, 'square'), d); }
    else this.burst(900, 0.22, 0.2, 'bandpass');
  }
  smash(near: number) { for (const d of [0, 35, 90]) setTimeout(() => this.tone(2600 + Math.random() * 1500, 1900, 0.09, 0.09 * near, 'triangle'), d); this.burst(5200, 0.14, 0.5 * near, 'highpass'); this.burst(700, 0.9, 0.7 * near); }
  /** Bortolo wraps it in newspaper. */
  wrapped() { for (const d of [0, 70, 150]) setTimeout(() => this.burst(3800, 0.07, 0.22, 'highpass'), d); setTimeout(() => this.coin(), 230); }
  click() { this.burst(2400, 0.04, 0.25, 'bandpass'); }
  thump(near: number) { this.burst(260, 0.16, 1.1 * near); }
  toggleMute() {
    this.muted = !this.muted;
    if (this.ctx) this.master.gain.setTargetAtTime(this.muted ? 0 : 0.5, this.ctx.currentTime, 0.05);
    return this.muted;
  }
  /** `car` null = on foot. speed is a fraction of top speed. */
  update(car: { speed: number; throttle: number; slide: number; pitch: number } | null, horn: boolean) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this.hornGain.gain.setTargetAtTime(car && horn ? 0.09 : 0, t, 0.01);
    if (!car) { this.engine.gain.setTargetAtTime(0, t, 0.15); this.squeal.gain.setTargetAtTime(0, t, 0.05); return; }
    // four pretend gears: the note climbs, drops, climbs again
    const g = Math.min(3, Math.floor(car.speed * 4)), rev = Math.min(1, car.speed * 4 - g);
    const f = car.pitch * (0.8 + (g === 0 ? rev * 1.5 : 0.75 + rev * 0.9) + car.throttle * 0.12);
    this.osc1.frequency.setTargetAtTime(f, t, 0.05);
    this.osc2.frequency.setTargetAtTime(f / 2, t, 0.05);
    this.filter.frequency.setTargetAtTime(500 + car.throttle * 800 + car.speed * 500, t, 0.08);
    this.engine.gain.setTargetAtTime(0.07 + car.throttle * 0.06, t, 0.08);
    this.squeal.gain.setTargetAtTime(Math.min(0.2, car.slide * 0.32), t, 0.05);
  }
  private burst(freq: number, dur: number, gain: number, type: BiquadFilterType = 'lowpass') {
    if (!this.ctx || this.muted) return;
    const t = this.ctx.currentTime, s = this.ctx.createBufferSource(), f = this.ctx.createBiquadFilter(), g = this.ctx.createGain();
    s.buffer = this.noise;
    f.type = type; f.frequency.setValueAtTime(freq, t); f.frequency.exponentialRampToValueAtTime(Math.max(60, freq * 0.25), t + dur);
    g.gain.setValueAtTime(gain, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    s.connect(f).connect(g).connect(this.master);
    s.start(t, Math.random()); s.stop(t + dur);
  }
  crash(power: number) { this.burst(500 + power * 1500, 0.15 + power * 0.35, 0.2 + power * 0.9); }
  clatter(power: number) { this.burst(2600, 0.12, 0.12 + power * 0.3, 'bandpass'); }
  splash() { this.burst(1800, 0.9, 0.6); }
  explosion(near: number) { this.burst(900, 1.6, 2.2 * near); this.burst(120, 1.1, 2 * near); }
  ignite() { this.burst(1400, 0.5, 0.35); }
  door() { this.burst(320, 0.1, 0.5); }
}
