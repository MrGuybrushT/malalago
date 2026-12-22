import * as THREE from 'three';
import type { CityMapFile } from '../shared/citymap';
import { DT } from '../shared/constants';
import { World, wrapAngle, type Input } from '../shared/world';
import { GameAudio } from './audio';
import { CityChart } from './chart';
import { CAMERA_MODES, FOV, distanceFor, extents, lookAhead } from './camera';
import { readDraft } from './draft';
import { cash, Hud } from './hud';
import { Controls, type UiKey } from './input';
import { loadProgress, MissionLoader, saveProgress, wipeProgress } from './missions';
import { WEAPONS } from '../shared/weapons';
import { ArmsMeshes } from './render/arms';
import { PersonMesh, VehicleMesh } from './render/actors';
import { CityMeshes, PropMeshes, ShutterMeshes, SignalMeshes, waterMaterial } from './render/city';
import { Chalk, CrowdMesh } from './render/crowd';
import { Effects } from './render/fx';
import type { Mark } from '../shared/missions';
import { MarkMeshes } from './render/marks';
import { buildPanel, loadSettings } from './settings';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const params = new URLSearchParams(location.search);
const TEST = params.has('test'); // manual stepping for the screenshot harness

async function boot() {
  const mapId = params.get('mappa') ?? 'malalago';
  if (!/^[a-z0-9-]+$/.test(mapId)) throw new Error('Nome mappa non valido');
  const load = async () => {
    const res = await fetch(`/content/maps/${mapId}.json`);
    if (!res.ok) throw new Error(`Mappa "${mapId}" non trovata (${res.status})`);
    return (await res.json()) as CityMapFile;
  };
  const draft = params.has('bozza') ? readDraft() : null;
  if (params.has('bozza') && !draft) throw new Error('Nessuna bozza in questo browser: riparti dall\'editor');
  const world = new World(draft ? draft.map : await load());
  const from = (params.get('da') ?? '').split(',').map(Number);
  if (from.length === 2 && from.every(Number.isFinite)) world.dropPlayer(from[0] * world.city.file.cell, from[1] * world.city.file.cell);
  const settings = loadSettings();
  world.tuning = settings.tuning;

  // ---------------------------------------------------------------- scene
  const renderer = new THREE.WebGLRenderer({ canvas: $<HTMLCanvasElement>('game'), antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(2, devicePixelRatio));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0xf6cfa0);
  const camera = new THREE.PerspectiveCamera(FOV, 1, 1, 900);
  scene.add(new THREE.HemisphereLight(0xfff1dc, 0x9a90b4, 1.7));
  const sun = new THREE.DirectionalLight(0xffedc8, 2.3);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.bias = -0.0006;
  sun.shadow.normalBias = 0.08;
  scene.add(sun, sun.target);
  const cityMeshes = new CityMeshes();
  cityMeshes.update(world.city);
  scene.add(cityMeshes.group);
  const props = new PropMeshes(world.props);
  const signals = new SignalMeshes(world.city), shutters = new ShutterMeshes(world.city.garages);
  scene.add(signals.group, shutters.group);
  const fx = new Effects();
  scene.add(props.group, fx.group);
  const cars = world.vehicles.map((v) => { const m = new VehicleMesh(v.spec, v.color); scene.add(m.root); return m; });
  const marks = new MarkMeshes();
  scene.add(marks.group);
  const arms = new ArmsMeshes(world.city.file.places.filter((q) => q.id.startsWith('armeria')).map((q) => world.city.place(q.id)));
  scene.add(arms.group);
  const crowd = new CrowdMesh(world.peds.length), chalk = new Chalk();
  scene.add(crowd.group, chalk.mesh);
  const person = new PersonMesh();
  scene.add(person.root);
  const marker = new THREE.Mesh(new THREE.ConeGeometry(0.55, 1.1, 4).rotateX(Math.PI), new THREE.MeshBasicMaterial({ color: 0xffd23f }));
  scene.add(marker);

  const resize = () => {
    renderer.setSize(innerWidth, innerHeight, false);
    camera.aspect = innerWidth / innerHeight;
    camera.updateProjectionMatrix();
  };
  addEventListener('resize', resize);
  resize();

  // ---------------------------------------------------------------- camera
  const p = world.player;
  const cam = { yaw: Math.PI, dist: 34, ax: 0, az: 0, speed: 0, vx: 0, vz: 0, shake: 0, mode: settings.camera, x: p.x, z: p.z };
  const ease = (rate: number, dt: number) => 1 - Math.exp(-rate * dt);
  const f = new THREE.Vector3();

  const updateCamera = (px: number, pz: number, heading: number, dt: number) => {
    const mode = CAMERA_MODES.find((m) => m.id === settings.camera)!;
    const cut = cam.mode !== settings.camera || Math.hypot(px - cam.x, pz - cam.z) > 25; // changed view or teleported: cut, don't swoop
    cam.mode = settings.camera; cam.x = px; cam.z = pz;
    const c = settings.comfort, slow = 1 / Math.max(0.3, c.smooth);
    const driving = p.mode === 'guida';
    // Follow travel, not the nose: a drift must not fling the horizon around.
    const kv = cut ? 1 : ease(2.4 * slow, dt);
    cam.vx += (p.vx - cam.vx) * kv; cam.vz += (p.vz - cam.vz) * kv;
    const speed = Math.hypot(cam.vx, cam.vz);

    let wantYaw = Math.PI;
    if (mode.id === 'segui' || mode.id === 'inseguimento') {
      const forward = p.vx * Math.sin(heading) + p.vz * Math.cos(heading);
      wantYaw = driving && forward > 3 ? Math.atan2(p.vx, p.vz) : driving ? heading : cam.yaw;
      if (cut && !driving) wantYaw = heading;
    }
    cam.yaw = wrapAngle(cam.yaw + wrapAngle(wantYaw - cam.yaw) * (cut ? 1 : ease((mode.id === 'inseguimento' ? 3.6 : 2) * slow, dt)));
    const fx = Math.sin(cam.yaw), fz = Math.cos(cam.yaw);

    if (mode.id === 'inseguimento') {
      const back = driving ? 7.6 + speed * 0.05 : 5, up = driving ? 3.4 : 2.9;
      let reach = back;
      // walk back from the player until a wall gets in the way
      for (let d = 1; d <= back; d += 0.4) {
        const x = px - fx * d, z = pz - fz * d;
        if (world.city.buildings.some((b) => !(px > b.x0 && px < b.x1 && pz > b.z0 && pz < b.z1) && x > b.x0 - 0.5 && x < b.x1 + 0.5 && z > b.z0 - 0.5 && z < b.z1 + 0.5 && b.height > up)) { reach = Math.max(1.2, d - 0.4); break; }
      }
      cam.dist = cut ? reach : cam.dist + (reach - cam.dist) * (reach < cam.dist ? ease(14, dt) : ease(3, dt));
      camera.fov = 62;
      camera.up.set(0, 1, 0);
      camera.position.set(px - fx * cam.dist, up, pz - fz * cam.dist);
      f.set(px + fx * 6, 1.1, pz + fz * 6);
    } else {
      camera.fov = FOV;
      const want = distanceFor(speed, !driving && p.mode !== 'sale', c.zoom);
      cam.dist = cut ? want : cam.dist + (want - cam.dist) * ease(1.3 * slow, dt);
      const e = extents(cam.dist, mode.pitch, camera.aspect);
      const rx = -fz, rz = fx;
      const l = speed > 0.5 ? lookAhead(speed, (cam.vx * rx + cam.vz * rz) / speed, (cam.vx * fx + cam.vz * fz) / speed, e) : { right: 0, up: 0 };
      const ka = cut ? 1 : ease(1.8 * slow, dt);
      cam.ax += (rx * l.right * c.ahead + fx * l.up * c.ahead - cam.ax) * ka;
      cam.az += (rz * l.right * c.ahead + fz * l.up * c.ahead - cam.az) * ka;
      const pitch = (mode.pitch * Math.PI) / 180;
      f.set(px + cam.ax, 0, pz + cam.az);
      camera.up.set(fx, 0, fz);
      camera.position.set(f.x - fx * cam.dist * Math.cos(pitch), cam.dist * Math.sin(pitch), f.z - fz * cam.dist * Math.cos(pitch));
    }
    cam.shake *= Math.exp(-7 * dt);
    const s = cam.shake * c.shake * (mode.id === 'inseguimento' ? 0.12 : 1);
    camera.position.x += (Math.random() - 0.5) * s; camera.position.z += (Math.random() - 0.5) * s;
    camera.updateProjectionMatrix();
    camera.lookAt(f);

    // Shadow frustum follows the view, snapped to its own texels so edges don't crawl.
    const r = mode.id === 'inseguimento' ? 60 : Math.min(130, cam.dist * 1.15 + 14);
    const sc = sun.shadow.camera;
    if (Math.abs(sc.right - r) > 6) { sc.left = sc.bottom = -r; sc.right = sc.top = r; sc.near = 1; sc.far = 320; sc.updateProjectionMatrix(); }
    const texel = (sc.right * 2) / 2048, tx = mode.id === 'inseguimento' ? px + fx * 35 : f.x, tz = mode.id === 'inseguimento' ? pz + fz * 35 : f.z;
    sun.target.position.set(Math.round(tx / texel) * texel, 0, Math.round(tz / texel) * texel);
    sun.position.copy(sun.target.position).add(new THREE.Vector3(-75, 120, -52));
  };

  // ---------------------------------------------------------------- HUD
  const audio = new GameAudio();
  const hint = $('hint'), toast = $('toast'), carBox = $('car'), bodyEl = $('body'), speedEl = $('speed'), stats = $('stats'), panelEl = $('panel');
  let toastUntil = 0;
  const say = (t: string, s = 1.6) => { toast.textContent = t; toastUntil = performance.now() + s * 1000; };
  const hud = new Hud($('hud'), say);
  const chart = new CityChart($('map'), world);
  const panel = buildPanel(panelEl, settings, () => {}, {
    quit: () => { if (world.missions.job) { world.missions.quit(); say('Mollata. Capita anche ai migliori, e pure a te.', 3); } else say('Non stai facendo niente. Come al solito.', 3); },
    wipe: () => { stopSaving = true; wipeProgress(mapId); location.reload(); },
  });

  // ---------------------------------------------------------------- missions and saved game
  /** Trying a draft city or jumping into a mission is not a career: nothing gets saved. */
  const jump = params.get('missione');
  let stopSaving = !!draft || !!jump || TEST, saved = '';
  if (!stopSaving) { const old = loadProgress(mapId); if (old) world.missions.restore(old); }
  const save = () => { if (stopSaving) return; const s = JSON.stringify(world.missions.save()); if (s !== saved) { saved = s; saveProgress(mapId, JSON.parse(s)); } };
  addEventListener('pagehide', save);
  setInterval(save, 3000);
  const loader = new MissionLoader(world.city.file, (list, problems, again, story) => {
    world.missions.load(list);
    hud.story = story;
    hud.problems(problems);
    if (again && !problems.length) say(`Missioni ricaricate: ${list.length}`, 4);
  });
  await loader.read().catch((e: Error) => hud.problems([{ file: 'missioni', line: 0, text: e.message }]));
  if (jump) {
    const m = world.missions.list.find((q) => q.id === jump);
    if (m) world.missions.start(m, Number(params.get('tappa') ?? 1) - 1);
    else say(`La missione "${jump}" non c'è`, 6);
  }
  /** The story has its say after every job. Skipping ahead in a mission is not a story. */
  const chapter = (id: string) => {
    const s = hud.story;
    if (!s) return;
    world.missions.tell(s.instalments.find((q) => q.mission === id)?.say ?? []);
    const end = s.endings.find((q) => q.mission === id && q.choice === world.missions.choices.get(id));
    if (end) hud.postcard(end);
  };
  const nextCamera = () => {
    const i = CAMERA_MODES.findIndex((m) => m.id === settings.camera);
    settings.camera = CAMERA_MODES[(i + 1) % CAMERA_MODES.length].id;
    panel.refresh();
    say(`Camera: ${CAMERA_MODES.find((m) => m.id === settings.camera)!.label}`);
  };
  const onUi = (k: UiKey) => {
    if (k === 'camera') nextCamera();
    else if (k === 'mute') say(audio.toggleMute() ? 'Audio spento' : 'Audio acceso');
    else if (k === 'panel') panelEl.hidden = !panelEl.hidden;
    else if (k === 'stats') stats.hidden = !stats.hidden;
    else if (k === 'map' && running) chart.toggle(cam.yaw);
    else if (k === 'help' && running) { chart.close(); running = false; $('start').hidden = false; $('go').focus(); }
  };
  const controls = new Controls(onUi);
  const setText = (e: HTMLElement, t: string) => { if (e.textContent !== t) e.textContent = t; };

  // ---------------------------------------------------------------- loop
  let running = false;
  interface Pose { x: number; z: number; h: number }
  const pose = (o: Pose): Pose => ({ x: o.x, z: o.z, h: o.h });
  let before = { cars: world.vehicles.map(pose), peds: world.peds.map(pose), person: pose(p) };
  const lerp = (a: Pose, b: Pose, k: number): Pose => (Math.hypot(a.x - b.x, a.z - b.z) > 5 ? pose(b)
    : { x: a.x + (b.x - a.x) * k, z: a.z + (b.z - a.z) * k, h: a.h + wrapAngle(b.h - a.h) * k });

  /** Missions bring their own cars: give each a body the first time it shows up. */
  const dress = () => { while (cars.length < world.vehicles.length) { const v = world.vehicles[cars.length], m = new VehicleMesh(v.spec, v.color); scene.add(m.root); cars.push(m); before.cars.push(pose(v)); } };
  const project = new THREE.Vector3();
  const pop = (amount: number, x: number, z: number) => {
    project.set(x, 1.5, z).project(camera);
    if (project.z < 1) hud.pop(`${amount > 0 ? '+' : '−'}${cash(Math.abs(amount))}`, ((project.x + 1) / 2) * innerWidth, ((1 - project.y) / 2) * innerHeight);
  };
  const tick = (input: Input) => {
    if (input.action) hud.putAway();
    before = { cars: world.vehicles.map(pose), peds: world.peds.map(pose), person: pose(p) };
    world.step(input);
    dress();
    const near = (x: number, z: number, r: number) => Math.max(0, 1 - Math.hypot(x - p.x, z - p.z) / r);
    for (const e of world.events) {
      if (e.type === 'urto') {
        fx.impact(e.x, e.z, e.power);
        const near = Math.max(0, 1 - Math.hypot(e.x - p.x, e.z - p.z) / 60);
        audio.crash(e.power * near);
        if (e.vehicle === p.vehicle) cam.shake = Math.max(cam.shake, e.power * 2.4);
      } else if (e.type === 'danno') {
        const v = world.vehicles[e.vehicle];
        for (const g of cars[e.vehicle].dent(e.r, e.f, e.dr, e.df, e.power)) fx.shed(g, v.vx, v.vz);
      } else if (e.type === 'incendio') {
        audio.ignite();
        if (e.vehicle === p.vehicle) say('Sta bruciando. Io scenderei.', 3);
      } else if (e.type === 'esplosione') {
        fx.explosion(e.x, e.z);
        const near = Math.max(0, 1 - Math.hypot(e.x - p.x, e.z - p.z) / 110);
        audio.explosion(near);
        cam.shake = Math.max(cam.shake, 5 * near);
      } else if (e.type === 'oggetto') { audio.clatter(e.power); fx.impact(e.x, e.z, e.power * 0.25); }
      else if (e.type === 'tuffo') { fx.splash(e.x, e.z); audio.splash(); if (Math.hypot(e.x - p.x, e.z - p.z) < 3) say('Il lago ringrazia per la donazione', 3); }
      else if (e.type === 'investito') { audio.thump(near(e.x, e.z, 50)); audio.yelp(near(e.x, e.z, 50), e.voice); fx.impact(e.x, e.z, e.power * 0.2); if (Math.hypot(e.x - p.x, e.z - p.z) < 5) cam.shake = Math.max(cam.shake, e.power); }
      else if (e.type === 'grido') audio.yelp(near(e.x, e.z, 45), e.voice);
      else if (e.type === 'clacson') audio.honk(near(e.x, e.z, 60), e.long, Math.round(e.x));
      else if (e.type === 'gesso') chalk.draw(e.x, e.z, e.h);
      else if (e.type === 'pugno') audio.slap(e.hit);
      else if (e.type === 'sparo' && e.weapon) { fx.bolt(e.x, e.z, e.tx, e.tz, e.weapon, !!e.loud); if (e.loud) { audio.weapon(e.weapon); if (e.weapon === 'nonno') cam.shake = Math.max(cam.shake, 1); } }
      else if (e.type === 'lancio') audio.weapon('grappa');
      else if (e.type === 'rogo') { fx.smash(e.x, e.z); audio.smash(near(e.x, e.z, 60)); }
      else if (e.type === 'raccolta') { hud.found(e.weapon, e.n); audio.pick(); }
      else if (e.type === 'armeria') { hud.sale(e.weapon, e.ok, e.why); if (e.ok) audio.wrapped(); else audio.slap(false); }
      else if (e.type === 'sparo') { fx.shot(e.x, e.z, e.tx, e.tz); audio.shot(near(e.x, e.z, 80)); }
      else if (e.type === 'ferito') { hud.hurt(e.amount); cam.shake = Math.max(cam.shake, 0.8); }
      else if (e.type === 'ricercato') hud.level(e.level, e.up, e.why);
      else if (e.type === 'saracinesca') { shutters.move(e.garage, e.down); audio.shutter(e.down); if (e.down) fx.nextTin(); else audio.bell(); }
      else if (e.type === 'vernice') hud.painted(e.hunted);
      else if (e.type === 'fine') { hud.ending(e.how, e.cause); hud.lawyer(world, controls.usingPad ? 'Y' : 'E'); }
      else if (e.type === 'avvocato') { hud.hired(e.fee); audio.coin(); }
      else if (e.type === 'conto') hud.bill(e.how, e.amount, e.saved);
      else if (e.type === 'soldi') { pop(e.amount, e.x, e.z); audio.coin(); }
      else if (e.type === 'respinto') { say(`Lete: fanno ${cash(e.price)} franchetti. A credito non dimentico niente.`, 3.5); audio.slap(false); }
      else if (e.type === 'pacco') audio.pick();
      else if (e.type === 'missione') {
        if (e.what === 'tappa') audio.pick(); else hud.mission(e.what, e.title, e.reward, e.why);
        if (e.what === 'riuscita') { audio.won(); save(); chapter(e.id!); } else if (e.what === 'fallita') audio.lost();
      } else if (e.type === 'colpito' || e.type === 'steso') { /* the money and the noise have their own events */ }
      else if (e.type === 'ritorno') hud.back();
      else audio.door();
    }
    if (world.tick % 144 === 0) { const r = Math.max(0, ...world.missions.ringing().map((q) => near(q.x, q.z, 45))); if (r > 0) audio.ring(r); }
  };

  let gun = world.arms.held;
  const draw = (alpha: number, dt: number, input: Input) => {
    const hunted = (world.police?.wanted.level ?? 0) > 0;
    let siren = 0;
    dress();
    world.vehicles.forEach((v, i) => {
      if (!v.active) { cars[i].root.visible = false; return; }
      const loud = hunted && v.spec.police && v.ai !== null && v.wreck === 0;
      if (loud) siren = Math.max(siren, 1 - Math.hypot(v.x - p.x, v.z - p.z) / 120);
      const q = lerp(before.cars[i], v, alpha);
      cars[i].update(v, q.x, q.z, q.h, dt, p.vehicle === i, loud ? world.tick / 60 + i * 0.13 : 0);
      const sp = Math.hypot(v.vx, v.vz), sliding = v.sinking === 0 && sp > 3.5 && (Math.abs(v.slip) > 0.2 || v.handbrake || (p.vehicle === i && v.braking && input.brake > 0.8 && sp > 9));
      const s = Math.sin(q.h), c = Math.cos(q.h), w = v.spec.halfW - 0.1, l = v.spec.halfL * 0.62;
      for (const [k, side] of [-1, 1].entries()) {
        const x = q.x - s * l - c * w * side, z = q.z - c * l + s * w * side;
        fx.tyre(i * 2 + k, x, z, sliding);
        if (sliding && Math.random() < dt * 22) fx.drift(x, z, v.vx, v.vz);
      }
      if (v.sinking === 0) {
        const nose = v.spec.halfL - v.spec.shape.hoodLen / 2, nx = q.x + s * nose, nz = q.z + c * nose, top = v.spec.shape.hood + 0.2;
        if (v.burning > 0) { if (Math.random() < dt * 45) fx.flames(nx, nz, top, 0.8 + v.burning * 0.3); if (Math.random() < dt * 14) fx.engine(nx, nz, top + 0.8, 1); }
        else if (v.wreck > 0) { if (Math.random() < dt * Math.max(2, 16 - v.wreck)) fx.engine(q.x, q.z, 0.9, 1); if (v.wreck < 9 && Math.random() < dt * 18) fx.flames(q.x, q.z, 0.8, 0.8); }
        else if (v.damage > 0.45 && Math.random() < dt * (v.damage * 26 - 6)) fx.engine(nx, nz, top, v.damage);
      }
    });
    const me = lerp(before.person, p, alpha);
    person.update(p, me.x, me.z, me.h, dt, world.arms.held, world.arms.since);
    if (world.arms.held !== gun) { gun = world.arms.held; audio.click(); }
    arms.update(world.arms, dt);
    for (const q of world.arms.fires) if (Math.random() < dt * 30) { const r = Math.sqrt(Math.random()) * 1.7, k = Math.random() * 6.28; fx.flames(q.x + Math.sin(k) * r, q.z + Math.cos(k) * r, 0.2, 1.1 * Math.min(1, (7.5 - q.t) / 2)); }
    crowd.update(world.peds, (i) => lerp(before.peds[i], world.peds[i], alpha), dt);
    // while you are wanted, every Lete glows too: the arrow gets you to the street, this gets you to the door
    const doors: Mark[] = hunted && !world.service ? world.city.garages.map((g) => ({ kind: 'auto', x: g.x, z: g.z, r: 3, vehicle: -1 })) : [];
    marks.update([...world.missions.marks(), ...doors], (i) => world.vehicles[i].spec.shape.height, dt);
    shutters.update(dt);
    signals.update(world.props, world.tick);
    const job = world.service;
    if (job && job.t > 0.4 && job.t < 2.4) { if (Math.random() < dt * 40) fx.spray(job.x, job.z, job.color); if (Math.random() < dt * 9) audio.hiss(); }
    audio.police(Math.max(0, siren), world.tick / 60);
    props.update(world.props);
    fx.update(dt);
    waterMaterial.uniforms.t.value += dt;
    updateCamera(me.x, me.z, me.h, dt);
    camera.updateMatrixWorld();
    project.set(me.x, 1, me.z).project(camera);
    hud.update(world, cam.yaw, { x: ((project.x + 1) / 2) * innerWidth, y: ((1 - project.y) / 2) * innerHeight });

    const call = world.missions.near();
    const offer = call ? null : world.arms.offer();
    const reach = call || offer ? -1 : world.reachableVehicle();
    marker.visible = reach >= 0;
    if (reach >= 0) {
      const v = world.vehicles[reach];
      marker.position.set(v.x, v.spec.shape.height + 1.5 + Math.sin(performance.now() / 180) * 0.2, v.z);
      marker.rotation.y += dt * 3;
    }
    const v = world.driving;
    carBox.classList.toggle('off', !v);
    if (v) { setText($('car-name'), v.spec.name); setText(speedEl, String(Math.round(Math.hypot(v.vx, v.vz) * 3.6)));
      const left = 1 - v.damage;
      (bodyEl.firstElementChild as HTMLElement).style.transform = `scaleX(${left.toFixed(3)})`;
      bodyEl.className = left < 0.3 ? 'worse' : left < 0.6 ? 'bad' : '';
      bodyEl.setAttribute('aria-valuenow', String(Math.round(left * 100)));
    }
    const key = controls.usingPad ? 'Y' : 'E';
    setText(hint, call ? `${key}: rispondi` : offer ? `${key}: ${WEAPONS[offer.weapon].name}, ${offer.n} colpi, ${cash(offer.price)} franchetti` : reach >= 0 ? `${key}: ${world.vehicles[reach].ai ? 'sfratta chi guida' : 'prendi in prestito'} ${world.vehicles[reach].spec.name}` : v && !job && world.city.garages.some((g) => Math.hypot(g.front.x - p.x, g.front.z - p.z) < 14) ? (world.paintPrice ? `Entra e fermati: riparano, riverniciano, dimenticano. ${cash(world.paintPrice)} franchetti` : 'Entra e fermati: offre la ditta') : p.mode === 'piedi' && world.tick < 600 ? 'Trova un\'auto. Il proprietario capirà.' : '');
    if (performance.now() > toastUntil) setText(toast, '');
    audio.update(v ? { speed: Math.hypot(v.vx, v.vz) / v.spec.maxSpeed, throttle: v.throttle, slide: Math.abs(v.slip) > 0.15 ? Math.abs(v.slip) : 0, pitch: v.spec.pitch } : null, input.horn);
    renderer.render(scene, camera);
  };

  $('hud').hidden = false;
  if (TEST) {
    $('start').hidden = true;
    Object.assign(window, { __malalago: {
      world, settings, chart, hud, info: renderer.info,
      run(seconds: number, input: Input, frames = 1) {
        const n = Math.round(seconds * 60);
        for (let i = 0; i < n; i++) { tick(input); world.vehicles.forEach((v, k) => { cars[k].update(v, v.x, v.z, v.h, DT, p.vehicle === k); }); updateCamera(p.x, p.z, p.h, DT); fx.update(DT); }
        for (let i = 0; i < frames; i++) draw(1, DT, input);
      },
    } });
    return;
  }

  loader.watch();
  let told = false;
  $('go').onclick = () => { $('start').hidden = true; $('go').blur(); audio.start(); running = true;
    if (hud.story && !told && !draft && !jump && !world.missions.done.size && !world.missions.job) { hud.chapter(hud.story); world.missions.tell(hud.story.opening); }
    told = true; };
  let last = performance.now(), acc = 0, frames = 0, simMs = 0, drawMs = 0, worst = 0, since = last;
  let input = controls.read(cam.yaw);
  renderer.setAnimationLoop((now) => {
    const dt = Math.min(0.1, Math.max(0, (now - last) / 1000));
    worst = Math.max(worst, now - last);
    last = now;
    const t0 = performance.now();
    input = controls.read(cam.yaw);
    if (running && !chart.open) {
      acc += dt;
      let n = 0;
      while (acc >= DT) { tick(input); acc -= DT; n++; }
      if (n) controls.consumed();
    } else controls.consumed();
    const t1 = performance.now();
    draw(running ? acc / DT : 1, running && !chart.open ? dt : 0, input);
    simMs += t1 - t0; drawMs += performance.now() - t1; frames++;
    if (now - since > 500) {
      const r = renderer.info.render;
      if (!stats.hidden) stats.textContent = `${Math.round((frames * 1000) / (now - since))} fps, peggiore ${worst.toFixed(0)} ms\nsim ${(simMs / frames).toFixed(2)} ms, cpu render ${(drawMs / frames).toFixed(2)} ms\n${r.calls} draw call, ${(r.triangles / 1000).toFixed(0)}k triangoli`;
      since = now; frames = 0; simMs = drawMs = worst = 0;
    }
  });
}

boot().catch((e: Error) => {
  console.error(e);
  $('error').textContent = `Non parte: ${e.message}`;
  $('go').hidden = true;
});
