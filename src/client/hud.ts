import type { MissionProblem } from '../shared/missionfile';
import type { Ending, Story } from '../shared/storyfile';
import { owed } from '../shared/storyfile';
import type { Failure } from '../shared/missions';
import { WEAPONS, type WeaponId } from '../shared/weapons';
import type { Cause, World } from '../shared/world';

export const cash = (n: number) => String(Math.round(n)).replace(/\B(?=(\d{3})+$)/g, '.');
const FAILED: Record<Failure, string> = { arresto: 'Ti hanno verbalizzato', ricovero: 'Ti hanno ricoverato', auto: 'L\'auto non c\'è più', tempo: 'Tempo scaduto', danni: 'Troppi graffi' };

const STAMPS = ['Visto', 'Verbale', 'Urgente', 'Mandato', 'Di Stato'];
const UP = ['', 'Qualcuno ti ha segnalato alla Cantonata', 'Hanno aperto un fascicolo a tuo nome', 'Adesso sparano. Per prassi.', 'Hanno svegliato i dazieri', 'Sei una questione di Stato'];
const ENDINGS: Record<Cause, [string, string[]]> = {
  arresto: ['Verbalizzato', ['Firmi qui, qui e qui. La penna la rivogliamo.', 'Il suo avvocato è già dentro. Avrete tempo per parlare.', 'Motivo del fermo: esistenza recidiva.', 'Ha diritto a una telefonata. Il telefono è guasto dal \'91.']],
  piombo: ['Ricoverato', ['Referto: intolleranza al piombo.', 'Referto: il paziente presenta più buchi della sua versione dei fatti.']],
  investito: ['Ricoverato', ['Referto: precedenza non rispettata. Da nessuno.', 'Referto: impronta di pneumatico, misura invernale.']],
  esplosione: ['Ricoverato', ['Referto: ustioni, e una certa sorpresa.', 'Referto: si consiglia di scendere dalle auto in fiamme.']],
};

const OBLIVION = ['Lete: di che colore era? Ecco, appunto.', 'Lete: mai vista prima. Nemmeno Lei.', 'Lete: la fattura la intestiamo a nessuno.', 'Lete: la Cantonata cerca un\'altra auto. E un altro Lei.'];
const IDLE = ['Lete: era pulito. Adesso è pulito e di un altro colore.', 'Lete: ammaccature dimenticate, colore a sentimento.'];

const SOLD: Record<WeaponId, string> = { zanzara: 'Bortolo: punge. Non lasciarla in mano ai bambini degli altri.', macinino: 'Bortolo: macina fino. Non è per il caffè, non chiedermi più niente.', nonno: 'Bortolo: era di mio nonno. Lui non sente la mancanza, è morto a cena.', grappa: 'Bortolo: della zia. Non berla, l\'ultimo lo stanno ancora spegnendo.' };

/** Direction on screen, clockwise from up, when the camera looks along `yaw`. */
const bearing = (dx: number, dz: number, yaw: number) => { const fx = Math.sin(yaw), fz = Math.cos(yaw); return Math.atan2(-dx * fz + dz * fx, dx * fx + dz * fz); };

/** A big arrow circling the player, with a label that stays upright. Small ones get ignored at 100 km/h. */
class Pointer {
  private root = document.createElement('div');
  private arrow: SVGSVGElement;
  private label = document.createElement('span');
  constructor(parent: HTMLElement, kind: string) {
    this.root.className = `pointer ${kind}`;
    this.root.hidden = true;
    const ns = 'http://www.w3.org/2000/svg', path = document.createElementNS(ns, 'path');
    this.arrow = document.createElementNS(ns, 'svg');
    this.arrow.setAttribute('viewBox', '-32 -32 64 64');
    path.setAttribute('d', 'M0 -27 L23 4 L9 1 L12 24 L0 18 L-12 24 L-9 1 L-23 4 Z');
    this.arrow.append(path);
    this.root.append(this.arrow, this.label);
    parent.append(this.root);
  }
  /** `a`: clockwise from up. `far`: how wide a circle, so two of them never sit on each other. */
  show(on: boolean, a: number, me: { x: number; y: number }, text: string, far: number) {
    this.root.hidden = !on;
    if (!on) return;
    const r = Math.min(innerWidth, innerHeight) * 0.2 * far, clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
    this.root.style.transform = `translate(${clamp(me.x + Math.sin(a) * r, 70, innerWidth - 70).toFixed(1)}px, ${clamp(me.y - Math.cos(a) * r, 60, innerHeight - 90).toFixed(1)}px)`;
    this.arrow.style.rotate = `${a.toFixed(3)}rad`;
    if (this.label.textContent !== text) this.label.textContent = text;
  }
}

/** Health, case file and closing cards. Reads the world, never writes to it. */
export class Hud {
  private money: HTMLElement; private mult: HTMLElement; private job: HTMLElement; private jobTitle: HTMLElement; private jobText: HTMLElement; private jobCount: HTMLElement; private jobTime: HTMLElement; private way: HTMLElement; private wayArrow: HTMLElement; private wayText: HTMLElement;
  private toShop: Pointer; private toGoal: Pointer;
  private speech: HTMLElement; private who: HTMLElement; private said: HTMLElement; private banner: HTMLElement; private faults: HTMLElement; private offer: HTMLElement | null = null; private pops: HTMLElement[] = []; private popNext = 0;
  private debt: HTMLElement; private debtSum: HTMLElement; private ways: HTMLElement; private card2: HTMLElement; private pending: Ending | null = null; private cardFor = 0;
  /** What ties it all together, if this city has one. */
  story: Story | null = null;
  private zone: HTMLElement; private lastZone = ''; private last = 0; private zoneAt = -1e9;
  private gun: HTMLElement; private gunName: HTMLElement; private gunLeft: HTMLElement;
  private shop: HTMLElement; private arrow: HTMLElement; private shopText: HTMLElement;
  private file: HTMLElement; private slots: HTMLElement[]; private note: HTMLElement; private bar: HTMLElement; private life: HTMLElement; private card: HTMLElement; private flash: HTMLElement;
  constructor(root: HTMLElement, private say: (t: string, s?: number) => void) {
    const el = (parent: HTMLElement, tag: string, cls: string, text = '') => { const e = document.createElement(tag); e.className = cls; e.textContent = text; parent.append(e); return e; };
    this.file = el(root, 'div', 'file away');
    this.file.setAttribute('role', 'status');
    const row = el(this.file, 'div', 'stamps');
    this.slots = STAMPS.map((s) => el(row, 'span', '', s));
    this.note = el(this.file, 'div', 'note');
    this.bar = el(el(this.file, 'div', 'fade'), 'i', '');
    this.shop = el(this.file, 'div', 'shop');
    this.arrow = el(this.shop, 'b', '', '➤');
    this.shopText = el(this.shop, 'span', '');
    this.toShop = new Pointer(root, 'lete'); this.toGoal = new Pointer(root, 'goal');
    this.zone = el(root, 'div', 'zone');
    const left = el(root, 'div', 'left');
    const purse = el(left, 'div', 'purse');
    this.money = el(purse, 'strong', '', '0'); el(purse, 'span', '', 'franchetti'); this.mult = el(purse, 'b', '', '×1');
    this.mult.title = 'Moltiplicatore';
    this.debt = el(left, 'div', 'debt'); this.debt.hidden = true;
    el(this.debt, 'span', '', 'Devi a Nebbia'); this.debtSum = el(this.debt, 'strong', '');
    this.job = el(left, 'div', 'job');
    this.job.hidden = true;
    this.jobTitle = el(this.job, 'div', 'title'); this.jobText = el(this.job, 'div', 'text');
    const facts = el(this.job, 'div', 'facts');
    this.jobCount = el(facts, 'b', ''); this.jobTime = el(facts, 'b', 'time');
    this.way = el(this.job, 'div', 'way'); this.wayArrow = el(this.way, 'b', '', '➤'); this.wayText = el(this.way, 'span', '');
    this.speech = el(root, 'div', 'speech'); this.speech.hidden = true; this.speech.setAttribute('role', 'log');
    this.who = el(this.speech, 'b', ''); this.said = el(this.speech, 'span', '');
    this.banner = el(root, 'div', 'banner'); this.banner.hidden = true; this.banner.setAttribute('role', 'status');
    this.faults = el(root, 'div', 'faults'); this.faults.hidden = true; this.faults.setAttribute('role', 'alert');
    for (let i = 0; i < 8; i++) this.pops.push(el(root, 'div', 'pop'));
    this.gun = el(root, 'div', 'gun'); this.gun.hidden = true;
    this.gunName = el(this.gun, 'span', ''); this.gunLeft = el(this.gun, 'strong', '');
    const life = el(root, 'div', 'life');
    life.setAttribute('role', 'meter'); life.setAttribute('aria-label', 'Salute'); life.setAttribute('aria-valuemin', '0'); life.setAttribute('aria-valuemax', '100');
    el(life, 'span', '', 'Salute');
    this.life = el(el(life, 'div', 'track'), 'i', '');
    this.flash = el(root, 'div', 'hurt');
    this.ways = el(this.job, 'div', 'ways');
    this.card2 = el(root, 'div', 'postcard'); this.card2.hidden = true;
    this.card = el(root, 'div', 'ending');
    this.card.hidden = true;
  }
  level(level: number, up: boolean, why?: 'rosso') {
    if (up && why === 'rosso') this.say('Rosso bruciato davanti alla Cantonata. Chirurgico.', 3);
    else if (up) this.say(UP[level], 2.6);
    else if (level === 0) this.say('Pratica smarrita. Succede.', 2.6);
  }
  painted(hunted: boolean) {
    const l = hunted ? OBLIVION : IDLE;
    this.say(l[Math.floor(Math.random() * l.length)], 3.2);
  }
  hurt(amount: number) { this.flash.animate([{ opacity: Math.min(0.75, 0.25 + amount / 60) }, { opacity: 0 }], { duration: 420, easing: 'ease-out' }); }
  sale(id: WeaponId, ok: boolean, why?: 'soldi' | 'pieno') { this.say(ok ? SOLD[id] : why === 'pieno' ? 'Bortolo: ne hai già le tasche piene. Io pure.' : `Bortolo: ${cash(WEAPONS[id].price)} franchetti. Il credito è morto, l'ho sepolto io.`, 3.6); }
  found(id: WeaponId, n: number) { this.say(`${WEAPONS[id].name}, ${n} colpi. Il proprietario non ne ha più bisogno.`, 2.4); }
  /** Money, floating off the pavement at (x, y) on screen. */
  pop(text: string, x: number, y: number) {
    const e = this.pops[this.popNext];
    this.popNext = (this.popNext + 1) % this.pops.length;
    e.textContent = text; e.style.left = `${x}px`; e.style.top = `${y}px`;
    e.animate([{ opacity: 1, translate: '-50% 0' }, { opacity: 1, translate: '-50% -34px', offset: 0.6 }, { opacity: 0, translate: '-50% -52px' }], { duration: 1100, easing: 'ease-out' });
  }
  mission(what: 'inizio' | 'riuscita' | 'fallita', title: string, reward: number, why?: Failure) {
    const h = document.createElement('h2'), p = document.createElement('p');
    h.textContent = what === 'inizio' ? title : what === 'riuscita' ? 'Lavoro finito' : 'Lavoro saltato';
    p.textContent = what === 'inizio' ? (reward ? `Paga ${cash(reward)} franchetti` : 'Paga in gratitudine') : what === 'riuscita' ? `${title}: ${cash(reward)} franchetti, moltiplicatore su di uno` : `${FAILED[why!]}. Il telefono squilla ancora.`;
    this.banner.className = `banner ${what}`;
    this.banner.replaceChildren(h, p);
    this.banner.hidden = false;
    this.banner.getAnimations().forEach((a) => a.cancel());
    this.banner.animate([{ opacity: 0, scale: 1.3 }, { opacity: 1, scale: 1, offset: 0.06 }, { opacity: 1, scale: 1, offset: 0.9 }, { opacity: 0, scale: 1 }], { duration: what === 'inizio' ? 2600 : 4200 }).onfinish = () => { this.banner.hidden = true; };
  }
  /** The title of the evening. */
  chapter(s: Story) {
    const h = document.createElement('h2'), p = document.createElement('p');
    h.textContent = s.title; p.textContent = s.chapter;
    this.banner.className = 'banner capitolo';
    this.banner.replaceChildren(...(s.chapter ? [p, h] : [h]));
    this.banner.hidden = false;
    this.banner.getAnimations().forEach((a) => a.cancel());
    this.banner.animate([{ opacity: 0 }, { opacity: 1, offset: 0.12 }, { opacity: 1, offset: 0.85 }, { opacity: 0 }], { duration: 5200 }).onfinish = () => { this.banner.hidden = true; };
  }
  /** Mail. It waits until everybody has stopped talking. */
  postcard(e: Ending) { this.pending = e; }
  /** True if there was one to put away. */
  putAway(): boolean {
    if (this.card2.hidden) return false;
    this.card2.hidden = true;
    return true;
  }
  /** Mistakes in the YAML, on screen: whoever is writing missions is looking here, not at a console. */
  problems(list: MissionProblem[]) {
    this.faults.hidden = !list.length;
    const h = document.createElement('b');
    h.textContent = list.length === 1 ? 'Una missione non si legge' : `Le missioni hanno ${list.length} errori`;
    this.faults.replaceChildren(h, ...list.slice(0, 6).map((p) => { const e = document.createElement('div'); e.textContent = `${p.file}, riga ${p.line}: ${p.text}`; return e; }));
  }
  /** Under arrest, card on screen: the lawyer has read it too. */
  lawyer(w: World, key: string) {
    const b = w.bail;
    this.offer = null;
    if (!b) return;
    const e = document.createElement('p');
    e.className = 'offer';
    e.textContent = w.purse.money >= b.fee ? `${key}: chiama un buon avvocato, ${cash(b.fee)} franchetti. Senza, perdi ${cash(b.loss)} e la reputazione.`
      : `Un buon avvocato chiede ${cash(b.fee)} franchetti. Non li hai: perdi ${cash(b.loss)} e la reputazione.`;
    this.card.append(e);
    this.offer = e;
  }
  hired(fee: number) { if (this.offer) this.offer.textContent = `Avvocato Quaglia, ${cash(fee)} franchetti. Il fascicolo ha preso fuoco da solo.`; }
  bill(how: 'steso' | 'fermo', amount: number, saved: boolean) {
    this.say(saved ? 'Fuori, pulito, e con la reputazione intatta.' : how === 'steso' ? (amount ? `Ticket ospedaliero: ${cash(amount)} franchetti` : 'Dimesso. Non avevi niente da pignorare.') : `Spese di giustizia: ${cash(amount)} franchetti`, 3.5);
  }
  ending(how: 'steso' | 'fermo', cause: Cause) {
    const [title, lines] = ENDINGS[cause], text = lines[Math.floor(Math.random() * lines.length)];
    const p = document.createElement('p'), h = document.createElement('h2');
    h.textContent = title; p.textContent = text;
    this.card.className = `ending ${how}`;
    this.card.replaceChildren(h, p);
    this.card.hidden = false;
  }
  back() { this.card.hidden = true; }
  /** `yaw`: where the top of the screen points. */
  /** `me`: the player on screen, in pixels. */
  update(w: World, yaw: number, me: { x: number; y: number }) {
    const p = w.player, t = w.police?.wanted;
    const set = (e: HTMLElement, s: string) => { if (e.textContent !== s) e.textContent = s; };
    this.life.style.transform = `scaleX(${(p.health / 100).toFixed(3)})`;
    this.life.parentElement!.parentElement!.classList.toggle('low', p.health < 35);
    this.life.parentElement!.parentElement!.setAttribute('aria-valuenow', String(Math.round(p.health)));
    set(this.money, cash(w.purse.money)); set(this.mult, `×${w.purse.mult}`);
    const a = w.arms, id = a.held, armed = Object.keys(a.ammo).length > 0;
    this.gun.hidden = !armed;
    if (armed) {
      const idle = id !== null && p.mode === 'guida' && !WEAPONS[id].window;
      set(this.gunName, id ? (idle ? `${WEAPONS[id].name}: non dal finestrino` : WEAPONS[id].name) : 'Mani nude'); set(this.gunLeft, id ? String(a.ammo[id] ?? 0) : '');
      this.gun.classList.toggle('idle', idle || !id);
    }
    const zone = w.city.zoneAt(p.x, p.z)?.name ?? '';
    if (zone !== this.lastZone && w.tick - this.zoneAt > 90) {
      // the border between two zones is a street: don't announce both ends of a zebra crossing
      if (zone) { this.zone.textContent = zone; this.zone.getAnimations().forEach((q) => q.cancel()); this.zone.animate([{ opacity: 0, translate: '24px 0' }, { opacity: 1, translate: '0 0', offset: 0.12 }, { opacity: 1, translate: '0 0', offset: 0.8 }, { opacity: 0, translate: '0 0' }], { duration: 3600, easing: 'ease-out' }); }
      this.lastZone = zone; this.zoneAt = w.tick;
    }
    this.debt.hidden = !this.story;
    if (this.story) set(this.debtSum, cash(owed(this.story, w.missions.done, w.missions.choices)));
    if (this.pending && !w.missions.line) {
      const e = this.pending, text = document.createElement('div'), stamp = document.createElement('i'), from = document.createElement('b');
      text.append(...e.postcard.map((t) => { const q = document.createElement('p'); q.textContent = t; return q; }));
      from.textContent = e.from; text.append(from);
      stamp.textContent = 'Poste, più o meno';
      this.card2.replaceChildren(text, stamp);
      this.card2.hidden = false;
      this.cardFor = 40; this.last = w.tick; this.pending = null;
    }
    if (!this.card2.hidden && w.tick - this.last > this.cardFor * 60) this.card2.hidden = true;
    const m = w.missions, note = m.note(), marks = m.marks(), hunted = (t?.level ?? 0) > 0;
    const goal = marks.map((q) => ({ q, d: Math.hypot(q.x - p.x, q.z - p.z) })).sort((a, b) => a.d - b.d)[0];
    this.job.hidden = !note && (!goal || hunted);
    if (!this.job.hidden) {
      set(this.jobTitle, note?.title ?? 'Squilla un telefono'); set(this.jobText, note?.text ?? 'Qualcuno ha un lavoro per te');
      set(this.jobCount, note && note.whole >= 0 ? `Intera al ${Math.round(note.whole * 100)}%` : note?.count ?? '');
      const ways = marks.filter((q) => q.label);
      this.ways.hidden = !ways.length;
      if (ways.length) {
        while (this.ways.children.length < ways.length) { const r = document.createElement('div'); r.append(document.createElement('b'), document.createElement('span')); r.firstElementChild!.textContent = '➤'; this.ways.append(r); }
        ways.forEach((q, i) => {
          const r = this.ways.children[i] as HTMLElement, d = Math.round(Math.hypot(q.x - p.x, q.z - p.z) / 10) * 10;
          (r.firstElementChild as HTMLElement).style.transform = `rotate(${(bearing(q.x - p.x, q.z - p.z, yaw) - Math.PI / 2).toFixed(2)}rad)`;
          set(r.lastElementChild as HTMLElement, `${q.label}, ${d} m`);
        });
      }
      const s = Math.max(0, Math.ceil(note?.time ?? -1));
      set(this.jobTime, note && note.time >= 0 ? `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}` : '');
      this.jobTime.classList.toggle('late', s <= 20);
      this.way.hidden = !goal || ways.length > 0;
      if (goal) {
        this.wayArrow.style.transform = `rotate(${(bearing(goal.q.x - p.x, goal.q.z - p.z, yaw) - Math.PI / 2).toFixed(2)}rad)`;
        set(this.wayText, goal.d < 6 ? 'Qui' : `${Math.round(goal.d / 5) * 5} m`);
      }
    }
    // on the way to a job with nobody behind you, or straight to the paint when there is
    const seen = (g: { d: number } | undefined, q: { x: number; z: number } | null, on: boolean, p2: Pointer, text: string, far: number) => p2.show(on && !!g && !!q && p.mode !== 'steso' && p.mode !== 'fermo' && !w.service, q ? bearing(q.x - p.x, q.z - p.z, yaw) : 0, me, text, far);
    // three ways out: the arrow keeps its opinion to itself
    seen(goal, goal?.q ?? null, !this.job.hidden && !!goal && !goal.q.label && goal.d > 14, this.toGoal, goal ? `${Math.round(goal.d / 5) * 5} m` : '', 1.32);
    const lete = w.city.garages.map((g) => ({ q: g.front, d: Math.hypot(g.front.x - p.x, g.front.z - p.z) })).sort((a, b) => a.d - b.d)[0], short = w.paintPrice - w.purse.money;
    seen(lete, lete?.q ?? null, hunted && !!lete && lete.d > 9, this.toShop, lete ? `Lete ${Math.round(lete.d / 5) * 5} m${short > 0 ? `, ti mancano ${cash(short)} fr.` : ''}` : '', 1);
    this.speech.hidden = !m.line;
    if (m.line) { set(this.who, m.line.who); set(this.said, m.line.text); }
    if (!t) return;
    this.file.classList.toggle('away', t.level === 0);
    this.slots.forEach((s, i) => { s.classList.toggle('on', i < t.level); s.style.opacity = i === t.level - 1 && t.fading > 0 ? String(1 - t.fading * 0.8) : ''; });
    const near = w.city.garages.map((g) => ({ dx: g.front.x - p.x, dz: g.front.z - p.z })).sort((a, b) => Math.hypot(a.dx, a.dz) - Math.hypot(b.dx, b.dz))[0];
    this.shop.hidden = !near;
    if (near) {
      this.arrow.style.transform = `rotate(${(bearing(near.dx, near.dz, yaw) - Math.PI / 2).toFixed(2)}rad)`;
      set(this.shopText, `Carrozzeria Lete, ${Math.round(Math.hypot(near.dx, near.dz) / 10) * 10} m, ${w.paintPrice ? `${cash(w.paintPrice)} fr.` : 'offre la ditta'}`);
    }
    const held = w.police!.grip > 0.05;
    this.file.classList.toggle('seen', t.unseen < 1);
    set(this.note, held ? 'Ti stanno mettendo le mani addosso' : t.unseen < 1 ? 'Ti vedono' : t.fading > 0 ? 'Stanno perdendo la pratica' : 'Ti cercano');
    this.bar.style.transform = `scaleX(${held ? w.police!.grip : t.fading})`;
  }
}
