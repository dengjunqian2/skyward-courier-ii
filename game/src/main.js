// Skyward Courier II — chase-camera 2.5D flight game.
// Real-ish flight model (lift ~ v^2 * AoA, stall, banked turns, flaps, gear,
// ground effect, wind/thermals, graded collision damage, runway/water/ice
// landing checks, fuel burn, ballistic cargo drops), 10 aircraft, 8 maps,
// 6 modes, 48 routes + 12 stunt trials + 8 rescue ops, 40 achievements.
// Pure static, offline, procedural art + WebAudio. No network, no assets.
import { PLANES, MAPS, MODES, ACHIEVEMENTS, I18N, routeLevel, stuntTrial, rescueLevel,
  mulberry, hashStr, clamp, lerp, angNorm, TAU } from './data.js';
import { SoundBank } from './audio.js';

const cv = document.getElementById('cv');
const ctx = cv.getContext('2d');
const ui = document.getElementById('ui');
const toastEl = document.getElementById('toast');
const sound = new SoundBank();
let W = 1280, H = 720, DPR = 1;
function resize() {
  DPR = Math.min(2, window.devicePixelRatio || 1);
  W = window.innerWidth; H = window.innerHeight;
  cv.width = Math.floor(W * DPR); cv.height = Math.floor(H * DPR);
}
window.addEventListener('resize', resize); resize();

// ---------------- save ----------------
const SAVE_KEY = 'skyward-courier-ii-v1';
function defaultSave() {
  return {
    lang: 'zh', plane: 0, skin: {}, map: 0, mode: 'route', level: 0,
    settings: { sens: 1, invertY: false, quality: 'high', volume: 0.7, assist: true },
    stars: {}, best: {}, ghost: {}, ach: {},
    stats: { time: 0, dist: 0, rings: 0, crashes: 0, landings: 0, drops: 0, flights: 0,
      starsCollected: 0, mapsDone: {}, planesFlown: {}, bestRace: 0 },
  };
}
let save = defaultSave();
try {
  const raw = localStorage.getItem(SAVE_KEY);
  if (raw) { const p = JSON.parse(raw); save = Object.assign(defaultSave(), p);
    save.settings = Object.assign(defaultSave().settings, p.settings || {});
    save.stats = Object.assign(defaultSave().stats, p.stats || {}); }
} catch (e) { /* fresh save */ }
function persist() { try { localStorage.setItem(SAVE_KEY, JSON.stringify(save)); } catch (e) {} }
const T = () => I18N[save.lang] || I18N.zh;
const totalStars = () => Object.values(save.stars).reduce((a, b) => a + b, 0);
sound.setVolume(save.settings.volume);

let toastTimer = 0;
function toast(msg, ms = 2200) {
  toastEl.textContent = msg; toastEl.style.opacity = '1';
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { toastEl.style.opacity = '0'; }, ms);
}
function unlockAch(id) {
  if (save.ach[id]) return;
  save.ach[id] = Date.now(); persist();
  const a = ACHIEVEMENTS.find(x => x.id === id);
  if (a) { toast(`${T().achUnlock}: ${a.icon} ${save.lang === 'zh' ? a.zh : a.en}`, 2800); sound.unlock(); }
}
function checkStatAch() {
  const s = save.stats, ts = totalStars();
  if (s.rings >= 1) unlockAch('first_ring');
  if (s.rings >= 50) unlockAch('rings_50');
  if (s.rings >= 200) unlockAch('rings_200');
  if (s.landings >= 1) unlockAch('land_1');
  if (s.landings >= 20) unlockAch('land_20');
  if (s.dist >= 50000) unlockAch('dist_50');
  if (s.dist >= 200000) unlockAch('dist_200');
  if (s.time >= 1800) unlockAch('time_30');
  if (s.drops >= 1) unlockAch('drop_hit');
  if (s.drops >= 10) unlockAch('drop_10');
  if (ts >= 10) unlockAch('stars_10');
  if (ts >= 40) unlockAch('stars_40');
  if (ts >= 100) unlockAch('stars_100');
  if (s.starsCollected >= 20) unlockAch('collector');
  if (Object.keys(s.mapsDone).length >= 8) unlockAch('all_maps');
  if (Object.keys(s.planesFlown).length >= 6) unlockAch('all_planes');
}

// ---------------- world generation ----------------
// Value-noise heightfield per map; deterministic from map seed.
function makeNoise(seed) {
  const rng = mulberry(seed);
  const perm = new Uint8Array(512);
  const p = [...Array(256).keys()];
  for (let i = 255; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [p[i], p[j]] = [p[j], p[i]]; }
  for (let i = 0; i < 512; i++) perm[i] = p[i & 255];
  const vals = new Float32Array(256);
  for (let i = 0; i < 256; i++) vals[i] = rng() * 2 - 1;
  function noise2(x, z) {
    const xi = Math.floor(x), zi = Math.floor(z);
    const xf = x - xi, zf = z - zi;
    const u = xf * xf * (3 - 2 * xf), v = zf * zf * (3 - 2 * zf);
    const h = (i, j) => vals[perm[(perm[i & 255] + j) & 255]];
    return lerp(lerp(h(xi, zi), h(xi + 1, zi), u), lerp(h(xi, zi + 1), h(xi + 1, zi + 1), u), v);
  }
  return function fbm(x, z) {
    return noise2(x, z) * 0.55 + noise2(x * 2.1 + 13.7, z * 2.1 + 7.3) * 0.28
      + noise2(x * 4.3 + 31.1, z * 4.3 + 17.9) * 0.17;
  };
}

const WORLD = 5200; // playable radius-ish (soft wall turns you back)
class World {
  constructor(mapIdx, seedExtra = 0) {
    this.map = MAPS[mapIdx]; this.mapIdx = mapIdx;
    this.fbm = makeNoise(this.map.seed + seedExtra);
    this.rng = mulberry(this.map.seed * 31 + seedExtra + 7);
    // runway: flat strip near origin heading north (+z)
    this.runway = { x: 0, z: 0, heading: 0, len: 420, wid: 34, alt: 6 };
    this.dest = { x: 0, z: 3400, heading: 0, len: 420, wid: 34, alt: 6 };
    this.obstacles = [];
    this.clouds = [];
    this.thermals = [];
    this.landmarks = [];
    this.buildObstacles();
    this.buildClouds();
  }
  terrainRaw(x, z) {
    const m = this.map;
    const d = Math.hypot(x, z);
    let h = this.fbm(x / 1500, z / 1500);
    h = (h - (m.sea - 0.5) * 1.15) * m.amp;
    // canyon carve: a winding valley along z
    if (m.id === 'canyon') {
      const cx = Math.sin(z / 900) * 500;
      const dv = Math.abs(x - cx);
      h = lerp(-6, h + 90, clamp(dv / 650, 0, 1));
    }
    if (m.id === 'volcano') {
      const dv = Math.hypot(x - 900, z - 2100);
      if (dv < 900) h = Math.max(h, (1 - dv / 900) * 300 - Math.max(0, 1 - dv / 180) * 120);
    }
    if (m.id === 'snow') h += Math.max(0, this.fbm(x / 2600 + 9, z / 2600)) * 160;
    // flatten near runways + approach corridor behind each strip
    for (const r of [this.runway, this.dest]) {
      const dd = Math.hypot(x - r.x, z - r.z);
      if (dd < 1300) h = lerp(r.alt - 2, h, clamp((dd - 420) / 880, 0, 1));
      const dx = x - r.x, dz = z - r.z;
      const along = dz * Math.cos(r.heading) + dx * Math.sin(r.heading);
      const side = dx * Math.cos(r.heading) - dz * Math.sin(r.heading);
      if (along > -1350 && along < 350 && Math.abs(side) < 330) {
        const f = clamp((Math.abs(side) - 120) / 210, 0, 1);
        const g = clamp((-along - 500) / 850, 0, 1);
        h = lerp(r.alt - 2, h, Math.max(f, g * 0.85));
      }
    }
    // rim mountains at world edge
    if (d > WORLD) h += (d - WORLD) * 0.35;
    return h;
  }
  groundAlt(x, z) { return Math.max(0, this.terrainRaw(x, z)); }
  isWater(x, z) { return this.terrainRaw(x, z) <= 0.5; }
  surface(x, z) {
    for (const r of [this.runway, this.dest]) {
      const dx = x - r.x, dz = z - r.z;
      const along = dz * Math.cos(r.heading) + dx * Math.sin(r.heading);
      const side = dx * Math.cos(r.heading) - dz * Math.sin(r.heading);
      if (Math.abs(along) < r.len / 2 && Math.abs(side) < r.wid / 2) return { type: 'runway', alt: r.alt, strip: r };
    }
    const h = this.terrainRaw(x, z);
    if (h <= 0.5) return { type: this.map.ice ? 'ice' : 'water', alt: 0 };
    return { type: 'terrain', alt: h };
  }
  buildObstacles() {
    const rng = this.rng, kinds = ['tower', 'windmill', 'balloon', 'lighthouse', 'bridge', 'peak'];
    for (let i = 0; i < 46; i++) {
      const a = rng() * TAU, d = 500 + rng() * 3800;
      const x = Math.sin(a) * d, z = 1700 + Math.cos(a) * d * 0.8;
      if (Math.hypot(x, z) < 700 || Math.hypot(x, z - 3400) < 700) continue;
      const kind = kinds[Math.floor(rng() * kinds.length)];
      const base = this.groundAlt(x, z);
      const height = kind === 'peak' ? 90 + rng() * 130 : kind === 'balloon' ? 0 : 38 + rng() * 55;
      const ob = { kind, x, z, base, height, r: kind === 'peak' ? 90 : kind === 'bridge' ? 70 : 16,
        alt: kind === 'balloon' ? 120 + rng() * 160 : base + height, phase: rng() * TAU };
      this.obstacles.push(ob);
      if (['lighthouse', 'bridge', 'windmill'].includes(kind) && this.landmarks.length < 8)
        this.landmarks.push({ x, z, kind, found: false });
    }
    for (let i = 0; i < 14; i++) {
      const a = rng() * TAU, d = 400 + rng() * 3600;
      this.thermals.push({ x: Math.sin(a) * d, z: 1700 + Math.cos(a) * d * 0.8, r: 130 + rng() * 120,
        strength: (this.map.weather === 'thermal' ? 5.5 : 3) + rng() * 2.5 });
    }
  }
  buildClouds() {
    const rng = this.rng;
    const n = this.map.weather === 'storm' ? 130 : this.map.weather === 'fog' ? 90 : 70;
    for (let i = 0; i < n; i++) {
      this.clouds.push({ x: (rng() - 0.5) * 9000, z: 1700 + (rng() - 0.5) * 8000,
        y: 260 + rng() * 420, s: 90 + rng() * 260, drift: 1 + rng() * 3, shade: rng() });
    }
  }
  windAt(t, alt) {
    const m = this.map;
    const base = m.wind;
    const gust = m.weather === 'storm' ? Math.sin(t * 0.7) * 6 + Math.sin(t * 2.3) * 3
      : m.weather === 'crosswind' ? Math.sin(t * 0.4) * 4 : Math.sin(t * 0.3) * 1.5;
    const dir = 0.8 + Math.sin(t * 0.05) * 0.5;
    const mag = Math.max(0, base + gust) * clamp(alt / 220, 0.25, 1.3);
    return { x: Math.sin(dir) * mag, z: Math.cos(dir) * mag, mag, dir };
  }
  thermalAt(x, z, y) {
    let lift = 0;
    for (const th of this.thermals) {
      const d = Math.hypot(x - th.x, z - th.z);
      if (d < th.r && y < 900) lift += th.strength * (1 - d / th.r);
    }
    return lift;
  }
}

// ---------------- mission setup ----------------
function ringChain(seed, count, ringR, spread = 1) {
  const rng = mulberry(seed);
  const rings = [];
  let x = 0, z = 500, y = 130, heading = 0;
  for (let i = 0; i < count; i++) {
    heading += (rng() - 0.5) * 0.85 * spread;
    heading = clamp(heading, -1.0, 1.0);
    const step = 450 + rng() * 300;
    x += Math.sin(heading) * step;
    z += Math.cos(heading) * step;
    x = clamp(x, -2600, 2600);
    y = clamp(y + (rng() - 0.42) * 150, 70, 430);
    rings.push({ x, z, y, heading, r: ringR * (0.9 + rng() * 0.25), hit: false, missed: false });
  }
  return rings;
}

const G = {
  screen: 'title', // title | menus via ui panels | fly | pause | results
  world: null, plane: null, mission: null, p: null,
  keys: {}, view: 0, // 0 chase 1 cockpit 2 top
  particles: [], drops: [], birds: [], rain: [],
  time: 0, shake: 0, flash: 0, msg: '', msgT: 0,
  sel: { plane: save.plane || 0, map: save.map || 0, mode: save.mode || 'route', level: save.level || 0 },
};

function buildMission(mode, mapIdx, level) {
  const m = { mode, mapIdx, level, rings: [], stars: [], drops: [], score: 0,
    ringIdx: 0, ringsHit: 0, combo: 0, comboT: 0, bestCombo: 0, collected: 0,
    cargo: 100, damage: 0, finished: false, result: null, ghostRec: [], ghostT: 0,
    stuntEvents: {}, timeLimit: 0, par: 0, fuel0: 100, windMul: 1, seed: 1, nameZh: '', nameEn: '' };
  if (mode === 'route') {
    const L = routeLevel(mapIdx, level);
    m.rings = ringChain(L.seed, L.rings, L.ringR);
    m.par = L.par; m.fuel0 = L.fuel; m.windMul = L.windMul; m.seed = L.seed;
    m.nameZh = L.nameZh; m.nameEn = L.nameEn; m.key = `route-${mapIdx}-${level}`;
  } else if (mode === 'race') {
    const seed = MAPS[mapIdx].seed * 7 + level * 101;
    m.rings = ringChain(seed, 8 + level, 24, 1.25);
    m.par = 80 + level * 14; m.seed = seed; m.key = `race-${mapIdx}-${level}`;
    m.nameZh = `${MAPS[mapIdx].zh} · 竞速 ${level + 1}`; m.nameEn = `${MAPS[mapIdx].en} · Race ${level + 1}`;
    m.ghost = save.ghost[m.key] || null;
  } else if (mode === 'daily') {
    const d = new Date();
    const ds = `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
    const seed = hashStr('daily-' + ds);
    m.mapIdx = seed % 8;
    m.rings = ringChain(seed, 9, 22);
    m.par = 150; m.seed = seed; m.key = `daily-${ds}`;
    m.nameZh = `每日航线 ${ds}`; m.nameEn = `Daily Route ${ds}`;
  } else if (mode === 'stunt') {
    const L = stuntTrial(level);
    m.mapIdx = L.map; m.timeLimit = L.time; m.par = L.target; m.seed = L.seed;
    m.nameZh = L.nameZh; m.nameEn = L.nameEn; m.key = `stunt-${level}`;
    m.rings = ringChain(L.seed, 6, 20, 1.4);
  } else if (mode === 'rescue') {
    const L = rescueLevel(level);
    m.mapIdx = L.map; m.timeLimit = L.time; m.seed = L.seed;
    m.nameZh = L.nameZh; m.nameEn = L.nameEn; m.key = `rescue-${level}`;
    const rng = mulberry(L.seed);
    for (let i = 0; i < L.drops; i++) {
      m.drops.push({ x: (rng() - 0.5) * 3200, z: 900 + rng() * 2600, done: false, r: 55 });
    }
    m.rings = ringChain(L.seed + 5, 3, 26);
  } else { // free
    const rng = mulberry(MAPS[mapIdx].seed * 3 + 99);
    for (let i = 0; i < 30; i++)
      m.stars.push({ x: (rng() - 0.5) * 7000, z: 200 + rng() * 4200, y: 60 + rng() * 380, got: false });
    m.seed = MAPS[mapIdx].seed; m.key = `free-${mapIdx}`;
    m.nameZh = `${MAPS[mapIdx].zh} · 自由飞行`; m.nameEn = `${MAPS[mapIdx].en} · Free Flight`;
  }
  return m;
}

function startFlight(mode, mapIdx, level, opts = {}) {
  const mission = buildMission(mode, mapIdx, level);
  G.mission = mission;
  G.world = new World(mission.mapIdx, mission.seed % 997);
  // destination strip at end of ring chain for route/daily/race
  if (mission.rings.length) {
    const last = mission.rings[mission.rings.length - 1];
    let destX = clamp(last.x + Math.sin(last.heading) * 640, -2800, 2800);
    let destZ = last.z + Math.cos(last.heading) * 640;
    const dc = Math.hypot(destX, destZ - 1700);
    if (dc > 4200) { destX *= 4200 / dc; destZ = 1700 + (destZ - 1700) * 4200 / dc; }
    G.world.dest = { x: destX, z: destZ, heading: last.heading, len: 420, wid: 34, alt: 6 };
  }
  // keep rings/stars clear of terrain on high-relief maps
  for (const r of mission.rings) r.y = Math.max(r.y, G.world.groundAlt(r.x, r.z) + 58);
  for (const s of mission.stars) s.y = Math.max(s.y, G.world.groundAlt(s.x, s.z) + 48);
  G.plane = PLANES[G.sel.plane];
  const airborne = opts.airborne || mode === 'stunt' || mode === 'free';
  G.p = {
    x: 0, z: airborne ? 300 : -150, y: airborne ? 190 : G.world.runway.alt + 2.2,
    heading: 0, pitch: 0, roll: 0, speed: airborne ? 38 : 0, vy: 0,
    throttle: airborne ? 0.62 : 0, fuel: mission.fuel0, gear: !airborne, flaps: 0,
    onGround: !airborne, stalled: false, hull: G.plane.hull, cargoDropCd: 0,
    pitchRate: 0, rollAccum: 0, loopAccum: 0, lastRollSign: 0, airborneTime: 0,
    fuelEmpty: false, landed: false, crashed: false, smooth: 100,
  };
  G.time = 0; G.particles = []; G.drops = []; G.shake = 0; G.msg = ''; G.view = opts.view || 0;
  G.birds = [];
  const rng = mulberry(mission.seed + 4242);
  for (let i = 0; i < 5; i++)
    G.birds.push({ x: (rng() - 0.5) * 3000, z: 800 + rng() * 3000, y: 120 + rng() * 200,
      heading: rng() * TAU, speed: 11 + rng() * 6, phase: rng() * TAU });
  save.stats.flights++; save.stats.planesFlown[G.plane.id] = 1; persist();
  G.screen = 'fly';
  ui.innerHTML = '';
  sound.ensure();
  showMsg(save.lang === 'zh' ? mission.nameZh : mission.nameEn, 2600);
}
function showMsg(s, ms = 2000) { G.msg = s; G.msgT = ms / 1000; }

// ---------------- flight physics ----------------
// Fixed-step integration. Lift ∝ v²·AoA·flap factor; stall below critical
// speed with buffet + sink; banked turns from roll; ground effect cushions
// sink near surface; wind + thermals + turbulence push the airframe.
function stepPhysics(dt) {
  const p = G.p, pl = G.plane, w = G.world, m = G.mission, set = save.settings;
  if (!p || m.finished) return;
  G.time += dt;
  const k = G.keys;
  const sens = set.sens;
  // controls
  let pitchIn = 0, rollIn = 0;
  if (k.ArrowUp || k.KeyW) pitchIn -= 1;
  if (k.ArrowDown || k.KeyS) pitchIn += 1;
  if (k.ArrowLeft || k.KeyA) rollIn -= 1;
  if (k.ArrowRight || k.KeyD) rollIn += 1;
  if (G.mouseDrag) { rollIn += clamp(G.mouseDrag.dx / 90, -1, 1); pitchIn += clamp(G.mouseDrag.dy / 90, -1, 1); }
  if (set.invertY) pitchIn = -pitchIn;
  if (k.ShiftLeft || k.ShiftRight) p.throttle = clamp(p.throttle + dt * 0.55, 0, 1);
  if (k.ControlLeft || k.ControlRight) p.throttle = clamp(p.throttle - dt * 0.55, 0, 1);
  const brake = !!(k.Space);
  const authority = clamp(p.speed / 34, 0.25, 1.15) * pl.agility * sens;
  p.pitchRate = lerp(p.pitchRate, pitchIn * 0.95 * authority, 1 - Math.exp(-dt * 6));
  // pitch/roll are continuous angles: holding the stick rolls/loops fully
  p.pitch = angNorm(p.pitch + p.pitchRate * dt);
  if (p.onGround) {
    p.roll = lerp(p.roll, rollIn * 0.12, 1 - Math.exp(-dt * 4));
    p.pitch = clamp(p.pitch, -0.06, 0.3);
  } else if (rollIn) {
    p.roll = angNorm(p.roll + rollIn * 2.05 * authority * dt);
  } else {
    // hands off: settle toward nearest level (assist faster)
    const rate = set.assist ? 1.5 : 0.45;
    p.roll = angNorm(p.roll - Math.sin(p.roll) * rate * dt * (Math.abs(Math.sin(p.roll)) > 0.02 ? 1 : 0));
    if (Math.abs(angNorm(p.roll)) < 0.02) p.roll = 0;
  }
  if (set.assist && !p.onGround && !pitchIn && Math.abs(p.pitch) < 0.7) {
    p.pitch = lerp(p.pitch, clamp(-p.vy * 0.004, -0.12, 0.12), dt * 0.5);
  }
  // stunt tracking: roll / loop accumulation
  p.rollAccum += angNorm(p.roll - (p.prevRoll || 0));
  p.prevRoll = p.roll;
  if (Math.abs(p.rollAccum) > TAU * 0.92) { stuntEvent('roll', 300); p.rollAccum = 0; unlockAch('roll'); }
  p.loopAccum += p.pitchRate * dt;
  if (Math.abs(p.loopAccum) > TAU * 0.92) { stuntEvent('loop', 400); p.loopAccum = 0; unlockAch('loop'); }
  if (!pitchIn) p.loopAccum *= Math.exp(-dt * 0.4);

  // airspeed: thrust vs drag (parasitic + induced + gear/flap)
  const hasFuel = p.fuel > 0;
  const thrust = hasFuel ? p.throttle * pl.speed * 0.17 * clamp(1 - p.speed / (pl.speed * 1.22), 0, 1) : 0;
  const flapDrag = p.flaps * 0.012, gearDrag = p.gear && !p.onGround ? 0.008 : 0;
  const drag = 0.00042 * p.speed * p.speed * (1 + Math.abs(p.pitch) * 0.7) + (flapDrag + gearDrag) * p.speed;
  const gravityAlong = -Math.sin(p.pitch) * 9.8 * 0.55;
  p.speed = clamp(p.speed + (thrust - drag + gravityAlong) * dt, 0, pl.speed * 1.45);
  if (brake && p.onGround) p.speed = Math.max(0, p.speed - 21 * dt);
  if (p.onGround) p.speed = Math.max(0, p.speed - (2.2 + p.speed * 0.09) * dt * (brake ? 1.6 : 1));
  // fuel burn
  if (hasFuel && !p.onGround || hasFuel && p.throttle > 0.05) {
    p.fuel = Math.max(0, p.fuel - pl.burn * (0.25 + p.throttle * 1.15) * dt * (100 / 215));
    if (p.fuel <= 0 && !p.fuelEmpty) { p.fuelEmpty = true; showMsg(T().lowFuel, 2400); }
  }
  // lift & vertical speed
  const flapLift = 1 + p.flaps * 0.38;
  const stallSpeed = pl.stall / Math.sqrt(flapLift);
  const aoa = clamp(p.pitch + 0.06, -0.5, 0.65);
  const liftRatio = pl.lift * flapLift * Math.pow(p.speed / (pl.stall * 1.82), 2) * (0.62 + aoa * 1.35);
  const wasStalled = p.stalled;
  p.stalled = !p.onGround && p.speed < stallSpeed && liftRatio < 0.92;
  if (p.stalled) {
    p.pitch = lerp(p.pitch, -0.32, dt * 1.4); // nose drops
    G.shake = Math.max(G.shake, 0.35);
    if (!wasStalled) sound.alarm();
  } else if (wasStalled && p.speed > stallSpeed * 1.25) unlockAch('stall_rec');
  const surf = w.surface(p.x, p.z);
  const agl = p.y - surf.alt;
  // ground effect: extra lift within a wingspan of the surface
  const groundEffect = (!p.onGround && agl < 14 && agl > 0) ? (1 - agl / 14) * 0.22 : 0;
  let targetVy;
  if (p.onGround) targetVy = 0;
  else {
    targetVy = Math.sin(p.pitch) * p.speed * 0.82
      + (liftRatio + groundEffect - 1) * 7.5
      - Math.max(0, 1 - liftRatio) * 9;
    if (p.stalled) targetVy -= 6.5;
  }
  const thermal = p.onGround ? 0 : w.thermalAt(p.x, p.z, p.y);
  if (thermal > 2.2 && !p.onGround) { if (Math.random() < dt * 0.5) showMsg(T().thermal, 1200); }
  p.vy = lerp(p.vy, targetVy + thermal, 1 - Math.exp(-dt * 2.2));
  // heading from banked turn: turn rate = g*tan(roll)/v
  if (!p.onGround && p.speed > 6)
    p.heading += (9.8 * Math.tan(clamp(Math.sin(p.roll) * 1.15, -1.25, 1.25)) / Math.max(14, p.speed)) * dt
      * (Math.cos(p.roll) < 0 ? 0.35 : 1);
  else if (p.onGround && p.speed > 2)
    p.heading += rollIn * 0.35 * dt * clamp(p.speed / 12, 0, 1);
  // wind + turbulence
  const wind = w.windAt(G.time, p.y);
  const turb = w.map.weather === 'storm' ? 2.6 : w.map.weather === 'turbulence' ? 1.7 : 0.5;
  const resist = 1 - pl.wind * 0.55;
  const tx = Math.sin(G.time * 3.1) * turb * resist, ty = Math.sin(G.time * 4.3 + 2) * turb * 0.7 * resist;
  if (!p.onGround) { G.shake = Math.max(G.shake, turb * 0.05 * resist); }
  const vx = Math.sin(p.heading) * p.speed * Math.cos(p.pitch) + (p.onGround ? 0 : wind.x * m.windMul * resist + tx * 0.4);
  const vz = Math.cos(p.heading) * p.speed * Math.cos(p.pitch) + (p.onGround ? 0 : wind.z * m.windMul * resist);
  p.x += vx * dt; p.z += vz * dt;
  if (!p.onGround) p.y += (p.vy + ty * 0.35) * dt;
  // soft world wall
  const dc = Math.hypot(p.x, p.z - 1700);
  if (dc > WORLD + 900) { p.heading += angNorm(Math.atan2(-p.x, 1700 - p.z) - p.heading) * dt * 0.5; }
  p.y = Math.min(p.y, 1400);
  save.stats.dist += p.speed * dt;
  save.stats.time += dt;
  if (p.speed > 100) unlockAch('speed_100');
  if (p.y > 600) unlockAch('alt_600');
  if (!p.onGround) p.airborneTime += dt;
  // smoothness score decays with violent inputs / hard G
  p.smooth = clamp(p.smooth - Math.max(0, Math.abs(p.pitchRate) - 0.55) * dt * 6
    - Math.max(0, Math.abs(p.roll) - 0.85) * dt * 3, 0, 100);

  handleSurface(dt, surf, agl);
  handleObstacles(dt);
  handleObjectives(dt);
  updateDrops(dt);
  updateBirds(dt);
  // ghost recording for race
  if (m.mode === 'race') {
    m.ghostT += dt;
    if (m.ghostT > 0.25) { m.ghostT = 0; m.ghostRec.push([+p.x.toFixed(1), +p.y.toFixed(1), +p.z.toFixed(1), +p.heading.toFixed(3)]); }
  }
  // combo decay
  if (m.comboT > 0) { m.comboT -= dt; if (m.comboT <= 0) m.combo = 0; }
  if (m.timeLimit && G.time > m.timeLimit && !m.finished) finishMission(false, 'time');
  sound.updateEngine(p.throttle, p.speed, true);
}

function damage(amount, why) {
  const p = G.p, m = G.mission;
  p.hull -= amount; m.damage += amount;
  m.cargo = clamp(m.cargo - amount * 0.7, 0, 100);
  G.shake = Math.max(G.shake, 0.7); sound.thud(amount > 25);
  showMsg(`${T().damage} -${Math.round(amount)}`, 1400);
  spawnParticles(p.x, p.y, p.z, 16, '#ffb35c', 9);
  if (p.hull <= 0) crash(why || 'hull');
}
function crash(why) {
  const p = G.p;
  if (G.mission.finished) return;
  p.crashed = true; save.stats.crashes++; persist();
  spawnParticles(p.x, Math.max(p.y, 4), p.z, 70, '#ff7a3c', 16);
  spawnParticles(p.x, Math.max(p.y, 4), p.z, 40, '#555f6b', 8);
  sound.thud(true); G.shake = 1.4;
  finishMission(false, why);
}

function handleSurface(dt, surf, agl) {
  const p = G.p, pl = G.plane;
  const groundY = surf.alt + 2.2;
  if (p.onGround) {
    p.y = groundY; p.vy = 0;
    p.pitch = lerp(p.pitch, 0, dt * 4); p.roll = lerp(p.roll, 0, dt * 4);
    // lift-off when lift beats weight with a touch of pitch
    const liftRatio = pl.lift * (1 + p.flaps * 0.38) * Math.pow(p.speed / (pl.stall * 1.82), 2);
    if (p.speed > pl.stall * 1.12 && (p.pitch > 0.03 || liftRatio > 1.25)) {
      p.onGround = false; p.vy = 1.6; showMsg('🛫', 900);
    }
    if (surf.type === 'terrain' && p.speed > 16) damage(dt * 22, 'terrain');
    if (surf.type === 'water' && !pl.water && p.speed > 10) damage(dt * 30, 'water');
    if (G.pendingFinish && p.speed < 4) { G.pendingFinish = false; finishMission(true, 'landed'); }
    return;
  }
  if (p.y <= groundY) {
    // touchdown evaluation
    const sink = -p.vy;
    const bankOk = Math.abs(Math.sin(p.roll)) < 0.55;
    const pitchOk = p.pitch > -0.36 && p.pitch < 0.5;
    const gearOk = p.gear || surf.type === 'water' || surf.type === 'ice';
    if (surf.type === 'water' && !pl.water) { sound.splash(); crash('water'); return; }
    if (sink > 9 || !bankOk || !pitchOk || p.speed > pl.speed * 0.92) { crash('impact'); return; }
    if (!gearOk && sink > 3.2) { damage(38, 'belly'); }
    else if (sink > 5.2) { damage(20, 'hard'); showMsg(T().hard, 1600); }
    else if (sink < 1) { showMsg(T().perfectLand, 1800); unlockAch('soft_land'); }
    else showMsg(T().gentle, 1400);
    if (surf.type === 'water') { sound.splash(); unlockAch('water_land'); }
    if (surf.type === 'ice') unlockAch('ice_land');
    if (p.fuelEmpty) unlockAch('glide_land');
    p.onGround = true; p.y = groundY; p.vy = 0; p.landed = true;
    save.stats.landings++; persist(); checkStatAch();
    spawnParticles(p.x, p.y, p.z, 12, '#d8e8fa', 6);
    // mission completion on landing
    const m = G.mission;
    const objectivesDone = objectivesComplete();
    const nearDest = Math.hypot(p.x - G.world.dest.x, p.z - G.world.dest.z) < 320;
    if (objectivesDone && (surf.type === 'runway' || surf.type === 'water' || surf.type === 'ice' || nearDest)) {
      // require slowdown to finish
      G.pendingFinish = true;
    }
  }
  if (G.pendingFinish && p.onGround && p.speed < 4) { G.pendingFinish = false; finishMission(true, 'landed'); }
  // terrain proximity warning handled in HUD
}

function objectivesComplete() {
  const m = G.mission;
  if (m.mode === 'route' || m.mode === 'daily' || m.mode === 'race') return m.ringIdx >= m.rings.length;
  if (m.mode === 'rescue') return m.drops.every(d => d.done);
  return false;
}

function handleObstacles(dt) {
  const p = G.p;
  if (p.onGround) return;
  for (const ob of G.world.obstacles) {
    const dx = p.x - ob.x, dz = p.z - ob.z;
    const d2 = dx * dx + dz * dz;
    if (ob.kind === 'balloon') {
      if (d2 < 15 * 15 && Math.abs(p.y - ob.alt) < 16) { damage(26, 'balloon'); ob.alt += 400; }
    } else if (ob.kind === 'bridge') {
      // deck at base+42; threading under it scores, hitting deck damages
      const deckY = ob.base + 42;
      if (d2 < 60 * 60 && Math.abs(p.y - deckY) < 5) damage(30, 'bridge');
      else if (d2 < 55 * 55 && p.y < deckY - 6 && p.y > ob.base + 4 && !ob.threaded) {
        ob.threaded = true; stuntEvent('bridge', 350); unlockAch('bridge');
      }
    } else if (d2 < ob.r * ob.r && p.y < ob.base + ob.height) {
      if (ob.kind === 'peak') { crash('peak'); return; }
      damage(30, ob.kind);
      p.x += dx * 0.4; p.z += dz * 0.4; p.speed *= 0.72;
    }
  }
  // birds
  for (const b of G.birds) {
    if (Math.hypot(p.x - b.x, p.z - b.z) < 9 && Math.abs(p.y - b.y) < 9 && !b.hit) {
      b.hit = true; damage(12, 'bird'); showMsg('🪶', 1100);
    }
  }
  // low pass stunt
  const surf = G.world.surface(p.x, p.z);
  const agl = p.y - surf.alt;
  if (agl > 2.5 && agl < 9 && p.speed > 42) {
    G.lowT = (G.lowT || 0) + dt;
    if (G.lowT > 1.1) { stuntEvent('low', 260); unlockAch('low_pass'); G.lowT = -2.5; }
  } else G.lowT = Math.max(-2.5, (G.lowT || 0) - dt);
}

function stuntEvent(kind, base) {
  const m = G.mission;
  m.combo = Math.min(12, m.combo + 1); m.comboT = 6;
  m.bestCombo = Math.max(m.bestCombo, m.combo);
  const pts = Math.round(base * (1 + (m.combo - 1) * 0.5));
  m.score += pts;
  if (m.bestCombo >= 5) unlockAch('combo5');
  if (m.bestCombo >= 10) unlockAch('combo10');
  const names = { roll: '🌀', loop: '🔄', low: '🦅', bridge: '🌉', ring: '⭕', dive: '⬇️' };
  showMsg(`${names[kind] || '✨'} +${pts}  ${T().combo} x${m.combo}`, 1500);
  sound.ring(m.combo);
}

function handleObjectives(dt) {
  const p = G.p, m = G.mission;
  // rings: pass through disc near plane of ring facing its heading
  if (m.ringIdx < m.rings.length && !p.onGround) {
    const r = m.rings[m.ringIdx];
    const dx = p.x - r.x, dz = p.z - r.z, dy = p.y - r.y;
    const along = dx * Math.sin(r.heading) + dz * Math.cos(r.heading);
    const side = dx * Math.cos(r.heading) - dz * Math.sin(r.heading);
    const prevAlong = (G.prevAlong !== undefined && G.prevRingIdx === m.ringIdx) ? G.prevAlong : along;
    if ((prevAlong < 0 && along >= 0) || Math.hypot(dx, dz, dy) < r.r * 0.55) {
      const radial = Math.hypot(side, dy);
      if (radial <= r.r) {
        r.hit = true; m.ringsHit++; m.ringIdx++;
        save.stats.rings++; persist(); checkStatAch();
        spawnParticles(r.x, r.y, r.z, 26, '#ffd166', 11);
        if (m.mode === 'stunt') stuntEvent('ring', 200);
        else { sound.ring(1 + m.ringsHit % 6); showMsg(`${T().ringHit} ${m.ringsHit}/${m.rings.length}`, 1300); }
        m.score += 500;
        if (m.ringIdx >= m.rings.length && (m.mode === 'route' || m.mode === 'daily'))
          showMsg(T().goLand, 2600);
      }
    } else if (along > 190 && prevAlong > 0) {
      // well past the ring plane without threading it: missed, move on
      r.missed = true; m.ringIdx++; showMsg(T().ringMiss, 1300);
      m.cargo = clamp(m.cargo - 4, 0, 100);
    }
    G.prevAlong = along; G.prevRingIdx = m.ringIdx;
  }
  // free-flight stars + landmarks
  if (m.mode === 'free' && !p.onGround) {
    for (const s of m.stars) {
      if (!s.got && Math.hypot(p.x - s.x, p.z - s.z) < 34 && Math.abs(p.y - s.y) < 34) {
        s.got = true; m.collected++; save.stats.starsCollected++; persist(); checkStatAch();
        sound.collect(); showMsg(`${T().collect} (${m.collected})`, 1200);
        spawnParticles(s.x, s.y, s.z, 18, '#ffe9a8', 8);
      }
    }
    for (const lm of G.world.landmarks) {
      if (!lm.found && Math.hypot(p.x - lm.x, p.z - lm.z) < 220) {
        lm.found = true; m.collected++;
        showMsg(`📍 ${T().landmarks} +1`, 1600); sound.collect();
      }
    }
  }
  // stunt dive scoring
  if (m.mode === 'stunt' && !p.onGround && p.vy < -17 && p.speed > 55) {
    G.diveT = (G.diveT || 0) + dt;
    if (G.diveT > 1.4) { stuntEvent('dive', 220); G.diveT = -3; }
  } else G.diveT = Math.max(-3, (G.diveT || 0) - dt);
  // rescue: prompt near target
  if (m.mode === 'rescue') {
    const d = m.drops.find(x => !x.done);
    if (d && Math.hypot(p.x - d.x, p.z - d.z) < 420 && !p.onGround)
      if (Math.random() < dt * 0.4) showMsg(T().dropNow, 1100);
  }
}

function dropCargo() {
  const p = G.p, m = G.mission;
  if (!p || p.onGround || p.cargoDropCd > 0 || m.finished) return;
  p.cargoDropCd = 1.2;
  G.drops.push({ x: p.x, y: p.y - 3, z: p.z,
    vx: Math.sin(p.heading) * p.speed, vz: Math.cos(p.heading) * p.speed, vy: p.vy,
    chute: false, landed: false, t: 0 });
  sound.dropWhistle();
}
function updateDrops(dt) {
  const p = G.p; if (p && p.cargoDropCd > 0) p.cargoDropCd -= dt;
  for (const d of G.drops) {
    if (d.landed) continue;
    d.t += dt;
    if (!d.chute && d.t > 0.7) d.chute = true;
    const dragK = d.chute ? 0.55 : 0.02;
    d.vx *= Math.exp(-dragK * dt); d.vz *= Math.exp(-dragK * dt);
    d.vy = Math.max(d.vy - 9.8 * dt * (d.chute ? 0.25 : 1), d.chute ? -6 : -55);
    const wind = G.world.windAt(G.time, d.y);
    d.x += (d.vx + wind.x * 0.6) * dt; d.z += (d.vz + wind.z * 0.6) * dt; d.y += d.vy * dt;
    const surf = G.world.surface(d.x, d.z);
    if (d.y <= surf.alt + 1) {
      d.y = surf.alt + 1; d.landed = true;
      spawnParticles(d.x, d.y, d.z, 14, '#a8dcf5', 6);
      const m = G.mission;
      if (m.mode === 'rescue') {
        const tgt = m.drops.find(x => !x.done);
        if (tgt && Math.hypot(d.x - tgt.x, d.z - tgt.z) <= tgt.r) {
          tgt.done = true; m.score += 1200; save.stats.drops++; persist(); checkStatAch();
          showMsg(T().dropHit, 2200); sound.success();
          spawnParticles(tgt.x, surf.alt + 8, tgt.z, 34, '#7be495', 10);
          if (m.drops.every(x => x.done)) showMsg(T().goLand, 2600);
        } else { showMsg(T().dropMiss, 1800); sound.fail(); }
      }
    }
  }
}
function updateBirds(dt) {
  for (const b of G.birds) {
    b.heading += Math.sin(G.time * 0.4 + b.phase) * dt * 0.35;
    b.x += Math.sin(b.heading) * b.speed * dt;
    b.z += Math.cos(b.heading) * b.speed * dt;
    b.y += Math.sin(G.time * 1.7 + b.phase) * dt * 2.2;
    if (Math.hypot(b.x, b.z - 1700) > WORLD) b.heading += Math.PI * dt;
  }
}
function spawnParticles(x, y, z, n, color, spread) {
  const q = save.settings.quality === 'low' ? 0.4 : save.settings.quality === 'med' ? 0.7 : 1;
  for (let i = 0; i < n * q; i++) {
    G.particles.push({ x, y, z,
      vx: (Math.random() - 0.5) * spread * 2, vy: (Math.random() - 0.3) * spread,
      vz: (Math.random() - 0.5) * spread * 2, life: 0.7 + Math.random() * 0.9, color, s: 1.5 + Math.random() * 2.6 });
  }
  if (G.particles.length > 900) G.particles.splice(0, G.particles.length - 900);
}

function finishMission(success, why) {
  const m = G.mission, p = G.p;
  if (m.finished) return;
  m.finished = true;
  unlockAch('first_flight');
  let stars = 0, score = m.score;
  const timeUsed = G.time;
  if (m.mode === 'route' || m.mode === 'daily') {
    const ringFrac = m.rings.length ? m.ringsHit / m.rings.length : 0;
    score += Math.round(ringFrac * 3000 + m.cargo * 12 + p.smooth * 6 + p.fuel * 5
      + Math.max(0, m.par - timeUsed) * 9);
    if (success) {
      stars = 1 + (ringFrac >= 0.99 && m.damage < 12 ? 1 : 0) + (timeUsed <= m.par && m.cargo >= 82 ? 1 : 0);
      if (stars === 3 && m.damage === 0 && ringFrac >= 0.99) unlockAch('perfect');
      if (p.fuel >= 60) unlockAch('fuel_saver');
      if (m.cargo >= 99.5) unlockAch('cargo_intact');
      const mapId = MAPS[m.mapIdx].id;
      if (mapId === 'harbor') unlockAch('night_owl');
      if (mapId === 'storm') unlockAch('storm_rider');
      if (mapId === 'aurora') unlockAch('aurora');
      if (mapId === 'volcano') unlockAch('volcano');
      if (m.mode === 'daily') unlockAch('daily_1');
    }
  } else if (m.mode === 'race') {
    score += Math.max(0, Math.round(6000 - timeUsed * 26)) + m.ringsHit * 350;
    if (success || objectivesComplete()) {
      const prev = save.best[m.key];
      if (!prev || timeUsed < prev) {
        if (prev) unlockAch('race_win');
        save.best[m.key] = Math.round(timeUsed * 10) / 10;
        save.ghost[m.key] = m.ghostRec.slice(0, 900);
        m.newBest = true; showMsg(T().newBest, 2400);
      }
      if (!save.stats.bestRace || timeUsed < save.stats.bestRace) save.stats.bestRace = Math.round(timeUsed * 10) / 10;
      stars = timeUsed <= m.par ? 3 : timeUsed <= m.par * 1.3 ? 2 : 1;
      success = true;
    }
  } else if (m.mode === 'stunt') {
    if (score >= m.par) { success = true; stars = score >= m.par * 1.9 ? 3 : score >= m.par * 1.4 ? 2 : 1; }
    else if (why === 'time') success = false;
  } else if (m.mode === 'rescue') {
    const done = m.drops.filter(d => d.done).length;
    score += done * 800 + Math.max(0, m.timeLimit - timeUsed) * 6;
    if (success && done === m.drops.length) {
      stars = 1 + (m.damage < 10 ? 1 : 0) + (timeUsed < m.timeLimit * 0.62 ? 1 : 0);
      unlockAch('rescue_1');
    }
  } else if (m.mode === 'free') {
    score = m.collected * 300;
    stars = m.collected >= 14 ? 3 : m.collected >= 8 ? 2 : m.collected >= 3 ? 1 : 0;
    success = true;
  }
  if (success && stars > 0) {
    const prevStars = save.stars[m.key] || 0;
    if (stars > prevStars) save.stars[m.key] = stars;
    save.stats.mapsDone[MAPS[m.mapIdx].id] = 1;
  }
  const prevBestScore = save.best[m.key + ':score'] || 0;
  if (score > prevBestScore) save.best[m.key + ':score'] = score;
  m.result = { success, why, stars, score, time: timeUsed };
  persist(); checkStatAch();
  sound.updateEngine(0, 0, false);
  if (success) sound.success(); else sound.fail();
  setTimeout(() => { if (G.mission === m) showResults(); }, p.crashed ? 1500 : 650);
}

// ---------------- rendering (2.5D projection) ----------------
function shade(hex, f) {
  const n = parseInt(hex.slice(1), 16);
  let r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
  r = clamp(Math.round(r * f), 0, 255); g = clamp(Math.round(g * f), 0, 255); b = clamp(Math.round(b * f), 0, 255);
  return `rgb(${r},${g},${b})`;
}
function mixc(a, b, t) {
  const na = parseInt(a.slice(1), 16), nb = parseInt(b.slice(1), 16);
  const r = Math.round(lerp((na >> 16) & 255, (nb >> 16) & 255, t));
  const g = Math.round(lerp((na >> 8) & 255, (nb >> 8) & 255, t));
  const bl = Math.round(lerp(na & 255, nb & 255, t));
  return `rgb(${r},${g},${bl})`;
}

// Camera-relative projection. Returns {x,y,s,depth} or null behind.
function makeProjector() {
  const p = G.p;
  const camBack = G.view === 1 ? 0 : G.view === 2 ? 60 : 26;
  const camUp = G.view === 1 ? 2.4 : G.view === 2 ? 260 : 8.5;
  const lookPitch = G.view === 2 ? -1.15 : Math.sin(p.pitch) * 0.5 - 0.045;
  const cx = p.x - Math.sin(p.heading) * camBack;
  const cz = p.z - Math.cos(p.heading) * camBack;
  const cy = p.y + camUp;
  const sh = Math.sin(p.heading), ch = Math.cos(p.heading);
  const sp = Math.sin(lookPitch), cp = Math.cos(lookPitch);
  const roll = G.view === 1 ? p.roll * 0.85 : p.roll * 0.38;
  const sr = Math.sin(roll), cr = Math.cos(roll);
  const focal = H * 0.92;
  return function project(x, y, z) {
    let dx = x - cx, dy = y - cy, dz = z - cz;
    const fwd = dx * sh + dz * ch;
    const right = dx * ch - dz * sh;
    // pitch rotation
    const f2 = fwd * cp + dy * sp;
    const u2 = dy * cp - fwd * sp;
    if (f2 < 2.2) return null;
    let sx = right / f2, sy = -u2 / f2;
    const rx = sx * cr - sy * sr, ry = sx * sr + sy * cr;
    return { x: W / 2 + rx * focal, y: H / 2 + ry * focal, s: focal / f2, depth: f2 };
  };
}

function drawSky(map, t) {
  const g = ctx.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, map.sky[0]); g.addColorStop(0.55, map.sky[1]); g.addColorStop(0.78, map.sky[2]);
  g.addColorStop(1, map.seaCol);
  ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  const p = G.p;
  // sun / moon positioned by heading
  const sunAz = 0.9, sunEl = 0.16 + map.day * 0.5;
  const rel = angNorm(sunAz - (p ? p.heading : 0));
  if (Math.abs(rel) < 1.5) {
    const sx = W / 2 + Math.tan(rel) * H * 0.92;
    const sy = H * (0.52 - sunEl * 0.55) + (p ? p.pitch * H * 0.3 : 0);
    const night = map.day < 0.2;
    const rg = ctx.createRadialGradient(sx, sy, 4, sx, sy, night ? 60 : 190);
    rg.addColorStop(0, night ? 'rgba(240,246,255,0.95)' : 'rgba(255,240,200,0.95)');
    rg.addColorStop(0.18, night ? 'rgba(200,220,255,0.35)' : 'rgba(255,205,120,0.55)');
    rg.addColorStop(1, 'rgba(255,205,120,0)');
    ctx.fillStyle = rg; ctx.beginPath(); ctx.arc(sx, sy, night ? 60 : 190, 0, TAU); ctx.fill();
    ctx.fillStyle = night ? '#eef3fb' : '#fff3d0';
    ctx.beginPath(); ctx.arc(sx, sy, night ? 17 : 26, 0, TAU); ctx.fill();
    if (night) { ctx.fillStyle = map.sky[0]; ctx.beginPath(); ctx.arc(sx + 8, sy - 5, 14, 0, TAU); ctx.fill(); }
  }
  // stars at night
  if (map.day < 0.3) {
    ctx.fillStyle = 'rgba(255,255,255,0.85)';
    const rng = mulberry(777);
    for (let i = 0; i < 150; i++) {
      const x = rng() * W, y = rng() * H * 0.55, r = rng() * 1.5 + 0.4;
      const tw = 0.5 + 0.5 * Math.sin(t * 2 + i * 1.7);
      ctx.globalAlpha = (0.35 + tw * 0.6) * (1 - y / (H * 0.6));
      ctx.beginPath(); ctx.arc(x, y, r, 0, TAU); ctx.fill();
    }
    ctx.globalAlpha = 1;
  }
  // aurora ribbons
  if (map.id === 'aurora') {
    for (let band = 0; band < 3; band++) {
      ctx.beginPath();
      for (let x = 0; x <= W; x += 24) {
        const y = H * (0.13 + band * 0.07) + Math.sin(x / 260 + t * 0.35 + band * 1.8) * 34
          + Math.sin(x / 90 - t * 0.6) * 10;
        x === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
      }
      ctx.strokeStyle = ['rgba(90,255,180,0.4)', 'rgba(120,220,255,0.3)', 'rgba(200,140,255,0.24)'][band];
      ctx.lineWidth = 26 - band * 6; ctx.lineCap = 'round'; ctx.stroke();
    }
  }
  // distant mountain silhouettes
  const p2 = p || { heading: 0, pitch: 0 };
  for (let layer = 0; layer < 2; layer++) {
    ctx.beginPath();
    const baseY = H * (0.56 + layer * 0.045) + p2.pitch * H * 0.24;
    ctx.moveTo(0, H);
    for (let x = 0; x <= W; x += 16) {
      const az = p2.heading + (x / W - 0.5) * 1.7;
      const hgt = Math.abs(Math.sin(az * (3 + layer * 2) + layer * 5)) * H * (0.1 - layer * 0.03)
        + Math.abs(Math.sin(az * 11 + layer)) * H * 0.035;
      ctx.lineTo(x, baseY - hgt);
    }
    ctx.lineTo(W, H); ctx.closePath();
    ctx.fillStyle = shade(map.land[0], layer === 0 ? 0.75 : 0.95);
    ctx.globalAlpha = layer === 0 ? 0.5 : 0.75; ctx.fill(); ctx.globalAlpha = 1;
  }
}

function drawTerrain(project) {
  const w = G.world, map = w.map, p = G.p;
  const quality = save.settings.quality;
  const step = quality === 'low' ? 150 : quality === 'med' ? 115 : 88;
  const range = quality === 'low' ? 2600 : 3400;
  const sh = Math.sin(p.heading), ch = Math.cos(p.heading);
  // grid in camera-forward space, far rows first (painter)
  const rows = [];
  for (let d = range; d > -160; d -= step) rows.push(d);
  const cols = [];
  const half = range * 0.95;
  for (let s = -half; s <= half; s += step) cols.push(s);
  // precompute projected grid
  const grid = rows.map(d => cols.map(s => {
    const x = p.x + sh * d + ch * s;
    const z = p.z + ch * d - sh * s;
    const hRaw = w.terrainRaw(x, z);
    const y = Math.max(0, hRaw);
    return { x, z, y, hRaw, pr: project(x, y, z) };
  }));
  const fogCol = map.sky[1];
  // foreground fill so the near ground never leaves a band below the grid
  const under = w.surface(p.x, p.z);
  const fg = ctx.createLinearGradient(0, H * 0.48, 0, H);
  const fgCol = under.type === 'water' ? map.seaCol : under.type === 'ice' ? '#cfe9f5' : map.land[1];
  fg.addColorStop(0, shade(fgCol, 0.92)); fg.addColorStop(1, shade(fgCol, 0.62));
  ctx.fillStyle = fg; ctx.fillRect(0, H * 0.48, W, H * 0.52);
  for (let i = 0; i < rows.length - 1; i++) {
    for (let j = 0; j < cols.length - 1; j++) {
      const a = grid[i][j], b = grid[i][j + 1], c = grid[i + 1][j + 1], d2 = grid[i + 1][j];
      if (!a.pr || !b.pr || !c.pr || !d2.pr) continue;
      if (a.pr.x < -260 && b.pr.x < -260 && c.pr.x < -260) continue;
      if (a.pr.x > W + 260 && b.pr.x > W + 260 && c.pr.x > W + 260) continue;
      const hAvg = (a.y + b.y + c.y + d2.y) / 4;
      const water = a.hRaw <= 0.5 && b.hRaw <= 0.5 && c.hRaw <= 0.5 && d2.hRaw <= 0.5;
      let col;
      if (water) {
        const sparkle = map.ice ? 0 : Math.sin(a.x * 0.05 + G.time * 2 + a.z * 0.03) * 0.06;
        col = shade(map.seaCol, 0.92 + sparkle + clamp(hAvg, 0, 1) * 0.1);
        if (map.ice) col = shade('#cfe9f5', 0.965 + ((i * 31 + j * 17) % 5) * 0.012);
      } else {
        const t01 = clamp(hAvg / (map.amp * 1.15), 0, 1);
        col = t01 < 0.5 ? mixc(map.land[0], map.land[1], t01 * 2) : mixc(map.land[1], map.land[2], (t01 - 0.5) * 2);
        const slope = clamp(Math.abs(a.y - c.y) / step, 0, 1);
        col = shade(col.startsWith('#') ? col : rgbToHex(col), 1 - slope * 0.32 + ((i * 7 + j * 13) % 5) * 0.008);
        if (map.id === 'volcano' && hAvg > 120 && ((i + j) % 7 === 0)) col = '#e06a2e';
      }
      const depth = a.pr.depth;
      const fogF = clamp((depth - 700) / 2800, 0, 0.82);
      ctx.beginPath();
      ctx.moveTo(a.pr.x, a.pr.y); ctx.lineTo(b.pr.x, b.pr.y);
      ctx.lineTo(c.pr.x, c.pr.y); ctx.lineTo(d2.pr.x, d2.pr.y);
      ctx.closePath();
      ctx.fillStyle = col; ctx.fill();
      if (fogF > 0.03) { ctx.globalAlpha = fogF; ctx.fillStyle = fogCol; ctx.fill(); ctx.globalAlpha = 1; }
    }
  }
  drawStrip(project, w.runway, '#3d4652');
  drawStrip(project, w.dest, '#4a4238');
  drawTrees(project);
}
function rgbToHex(rgb) {
  const m = rgb.match(/\d+/g); if (!m) return '#888888';
  return '#' + m.slice(0, 3).map(v => (+v).toString(16).padStart(2, '0')).join('');
}
function drawStrip(project, r, col) {
  const sh = Math.sin(r.heading), ch = Math.cos(r.heading);
  const corner = (along, side, yOff = 0) => project(
    r.x + sh * along + ch * side, r.alt + yOff, r.z + ch * along - sh * side);
  const c1 = corner(-r.len / 2, -r.wid / 2), c2 = corner(-r.len / 2, r.wid / 2);
  const c3 = corner(r.len / 2, r.wid / 2), c4 = corner(r.len / 2, -r.wid / 2);
  if (!c1 || !c2 || !c3 || !c4) return;
  ctx.beginPath();
  ctx.moveTo(c1.x, c1.y); ctx.lineTo(c2.x, c2.y); ctx.lineTo(c3.x, c3.y); ctx.lineTo(c4.x, c4.y);
  ctx.closePath(); ctx.fillStyle = col; ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,0.75)'; ctx.lineWidth = Math.max(1, c1.s * 0.35); ctx.stroke();
  // centreline dashes + threshold bars + edge lights
  ctx.fillStyle = '#f5f7fa';
  for (let a = -r.len / 2 + 24; a < r.len / 2 - 10; a += 42) {
    const d1 = corner(a, -1.1), d2 = corner(a, 1.1), d3 = corner(a + 20, 1.1), d4 = corner(a + 20, -1.1);
    if (!d1 || !d2 || !d3 || !d4) continue;
    ctx.beginPath(); ctx.moveTo(d1.x, d1.y); ctx.lineTo(d2.x, d2.y); ctx.lineTo(d3.x, d3.y); ctx.lineTo(d4.x, d4.y);
    ctx.closePath(); ctx.fill();
  }
  const night = G.world.map.day < 0.35;
  for (let a = -r.len / 2; a <= r.len / 2; a += 52) {
    for (const side of [-r.wid / 2 - 2, r.wid / 2 + 2]) {
      const pt = corner(a, side, 1.2);
      if (!pt) continue;
      ctx.fillStyle = night ? '#ffd166' : '#dfe9f5';
      ctx.beginPath(); ctx.arc(pt.x, pt.y, clamp(pt.s * 0.55, 1, 5), 0, TAU); ctx.fill();
      if (night) { ctx.globalAlpha = 0.3; ctx.beginPath(); ctx.arc(pt.x, pt.y, clamp(pt.s * 1.6, 3, 14), 0, TAU); ctx.fill(); ctx.globalAlpha = 1; }
    }
  }
  // windsock
  const ws = corner(-r.len / 2 + 30, r.wid / 2 + 16, 0);
  const wsTop = corner(-r.len / 2 + 30, r.wid / 2 + 16, 11);
  if (ws && wsTop) {
    ctx.strokeStyle = '#cfd8e3'; ctx.lineWidth = Math.max(1, ws.s * 0.3);
    ctx.beginPath(); ctx.moveTo(ws.x, ws.y); ctx.lineTo(wsTop.x, wsTop.y); ctx.stroke();
    const wind = G.world.windAt(G.time, 10);
    const tip = corner(-r.len / 2 + 30 + Math.sin(wind.dir) * 9, r.wid / 2 + 16 + Math.cos(wind.dir) * 2, 10.2);
    if (tip) {
      ctx.strokeStyle = '#ff8c42'; ctx.lineWidth = Math.max(2, ws.s * 0.8);
      ctx.beginPath(); ctx.moveTo(wsTop.x, wsTop.y); ctx.lineTo(tip.x, tip.y); ctx.stroke();
    }
  }
}

function drawObstacles(project) {
  const w = G.world, t = G.time;
  const sorted = [...w.obstacles].sort((a, b) =>
    Math.hypot(b.x - G.p.x, b.z - G.p.z) - Math.hypot(a.x - G.p.x, a.z - G.p.z));
  for (const ob of sorted) {
    const dist = Math.hypot(ob.x - G.p.x, ob.z - G.p.z);
    if (dist > 3400) continue;
    const base = project(ob.x, ob.base, ob.z);
    if (!base) continue;
    const s = base.s;
    if (ob.kind === 'tower' || ob.kind === 'lighthouse') {
      const top = project(ob.x, ob.base + ob.height, ob.z);
      if (!top) continue;
      const bw = Math.max(2, s * 7), tw = Math.max(1.2, s * 4);
      ctx.beginPath();
      ctx.moveTo(base.x - bw, base.y); ctx.lineTo(base.x + bw, base.y);
      ctx.lineTo(top.x + tw, top.y); ctx.lineTo(top.x - tw, top.y); ctx.closePath();
      ctx.fillStyle = ob.kind === 'lighthouse' ? '#e8eef4' : '#8a94a3'; ctx.fill();
      if (ob.kind === 'lighthouse') {
        ctx.fillStyle = '#c0392b';
        for (let i = 1; i < 4; i += 2) {
          const y1 = lerp(base.y, top.y, i / 4), y2 = lerp(base.y, top.y, (i + 1) / 4);
          const w1 = lerp(bw, tw, i / 4), w2 = lerp(bw, tw, (i + 1) / 4);
          const x1 = lerp(base.x, top.x, i / 4), x2 = lerp(base.x, top.x, (i + 1) / 4);
          ctx.beginPath(); ctx.moveTo(x1 - w1, y1); ctx.lineTo(x1 + w1, y1);
          ctx.lineTo(x2 + w2, y2); ctx.lineTo(x2 - w2, y2); ctx.closePath(); ctx.fill();
        }
        // rotating beam at night
        if (w.map.day < 0.4) {
          const ang = t * 0.7 + ob.phase;
          ctx.save(); ctx.globalAlpha = 0.2; ctx.fillStyle = '#ffeeb0';
          ctx.beginPath(); ctx.moveTo(top.x, top.y);
          ctx.lineTo(top.x + Math.cos(ang) * s * 260, top.y + Math.sin(ang) * s * 40 + s * 30);
          ctx.lineTo(top.x + Math.cos(ang) * s * 260, top.y + Math.sin(ang) * s * 40 + s * 70);
          ctx.closePath(); ctx.fill(); ctx.restore();
        }
        ctx.fillStyle = '#ffd166';
        ctx.beginPath(); ctx.arc(top.x, top.y, Math.max(2, s * 2.6), 0, TAU); ctx.fill();
      } else {
        ctx.fillStyle = Math.sin(t * 3 + ob.phase) > 0 ? '#ff5252' : '#7a2020';
        ctx.beginPath(); ctx.arc(top.x, top.y, Math.max(1.6, s * 1.8), 0, TAU); ctx.fill();
      }
    } else if (ob.kind === 'windmill') {
      const top = project(ob.x, ob.base + ob.height, ob.z);
      if (!top) continue;
      ctx.strokeStyle = '#dfe6ee'; ctx.lineWidth = Math.max(1.5, s * 1.6);
      ctx.beginPath(); ctx.moveTo(base.x, base.y); ctx.lineTo(top.x, top.y); ctx.stroke();
      const bl = s * 17, rot = t * 1.6 + ob.phase;
      ctx.strokeStyle = '#f2f6fb'; ctx.lineWidth = Math.max(1.2, s * 1.1);
      for (let i = 0; i < 3; i++) {
        const a = rot + i * TAU / 3;
        ctx.beginPath(); ctx.moveTo(top.x, top.y);
        ctx.lineTo(top.x + Math.cos(a) * bl, top.y + Math.sin(a) * bl); ctx.stroke();
      }
      ctx.fillStyle = '#ffb35c'; ctx.beginPath(); ctx.arc(top.x, top.y, Math.max(1.6, s * 1.7), 0, TAU); ctx.fill();
    } else if (ob.kind === 'balloon') {
      const c = project(ob.x, ob.alt + Math.sin(t * 0.5 + ob.phase) * 4, ob.z);
      if (!c) continue;
      const r = Math.max(3, c.s * 11);
      const cols = ['#e74c3c', '#f39c12', '#2e86c1', '#27ae60'];
      for (let i = 0; i < 4; i++) {
        ctx.fillStyle = cols[i];
        ctx.beginPath();
        ctx.ellipse(c.x, c.y, r * (1 - i * 0.22), r * 1.12, 0, 0, TAU);
        ctx.fill();
      }
      ctx.strokeStyle = 'rgba(40,30,20,0.8)'; ctx.lineWidth = Math.max(1, c.s * 0.4);
      ctx.beginPath(); ctx.moveTo(c.x - r * 0.4, c.y + r); ctx.lineTo(c.x - r * 0.25, c.y + r * 1.55);
      ctx.moveTo(c.x + r * 0.4, c.y + r); ctx.lineTo(c.x + r * 0.25, c.y + r * 1.55); ctx.stroke();
      ctx.fillStyle = '#8a5a2b';
      ctx.fillRect(c.x - r * 0.3, c.y + r * 1.5, r * 0.6, r * 0.42);
    } else if (ob.kind === 'bridge') {
      const deckY = ob.base + 42;
      const a = project(ob.x - 65, deckY, ob.z), b = project(ob.x + 65, deckY, ob.z);
      const a2 = project(ob.x - 65, ob.base, ob.z), b2 = project(ob.x + 65, ob.base, ob.z);
      if (!a || !b) continue;
      ctx.strokeStyle = '#a06844'; ctx.lineWidth = Math.max(2, s * 2.4);
      ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
      ctx.lineWidth = Math.max(1, s * 0.7); ctx.strokeStyle = '#c98d5a';
      for (let i = 0; i <= 8; i++) {
        const fx = lerp(a.x, b.x, i / 8);
        const sag = Math.sin(i / 8 * Math.PI) * s * 7;
        ctx.beginPath(); ctx.moveTo(fx, lerp(a.y, b.y, i / 8) - s * 9 + sag);
        ctx.lineTo(fx, lerp(a.y, b.y, i / 8)); ctx.stroke();
      }
      ctx.beginPath(); ctx.moveTo(a.x, a.y - s * 9);
      ctx.quadraticCurveTo((a.x + b.x) / 2, (a.y + b.y) / 2 + s * 2, b.x, b.y - s * 9); ctx.stroke();
      if (a2 && b2) {
        ctx.strokeStyle = '#7a5230'; ctx.lineWidth = Math.max(2, s * 2);
        ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(a2.x, a2.y);
        ctx.moveTo(b.x, b.y); ctx.lineTo(b2.x, b2.y); ctx.stroke();
      }
    } else if (ob.kind === 'peak') {
      const top = project(ob.x, ob.base + ob.height, ob.z);
      if (!top) continue;
      const bw = Math.max(4, s * ob.r);
      ctx.beginPath();
      ctx.moveTo(base.x - bw, base.y); ctx.lineTo(top.x, top.y); ctx.lineTo(base.x + bw, base.y);
      ctx.closePath();
      ctx.fillStyle = shade(w.map.land[0], 0.8); ctx.fill();
      ctx.beginPath();
      ctx.moveTo(top.x - bw * 0.22, lerp(top.y, base.y, 0.24)); ctx.lineTo(top.x, top.y);
      ctx.lineTo(top.x + bw * 0.22, lerp(top.y, base.y, 0.24));
      ctx.lineTo(top.x + bw * 0.07, lerp(top.y, base.y, 0.32));
      ctx.lineTo(top.x - bw * 0.06, lerp(top.y, base.y, 0.3)); ctx.closePath();
      ctx.fillStyle = '#f4f8fc'; ctx.fill();
    }
  }
  // birds
  ctx.strokeStyle = 'rgba(30,40,55,0.85)'; ctx.lineWidth = 2; ctx.lineCap = 'round';
  for (const b of G.birds) {
    const c = project(b.x, b.y, b.z);
    if (!c || c.s < 0.05) continue;
    for (let i = 0; i < 5; i++) {
      const ox = (i - 2) * c.s * 9, oy = Math.abs(i - 2) * c.s * 4;
      const flap = Math.sin(t * 9 + b.phase + i) * c.s * 3.2;
      const wdt = Math.max(3, c.s * 6);
      ctx.beginPath();
      ctx.moveTo(c.x + ox - wdt, c.y + oy - flap);
      ctx.quadraticCurveTo(c.x + ox, c.y + oy + wdt * 0.35, c.x + ox + wdt, c.y + oy - flap);
      ctx.stroke();
    }
  }
}

function drawClouds(project, front) {
  const p = G.p, q = save.settings.quality;
  const list = G.world.clouds.filter(c => {
    const d = Math.hypot(c.x - p.x, c.z - p.z);
    return front ? d < 900 : d >= 900;
  }).sort((a, b) => Math.hypot(b.x - p.x, b.z - p.z) - Math.hypot(a.x - p.x, a.z - p.z));
  const maxN = q === 'low' ? 34 : q === 'med' ? 60 : 110;
  let drawn = 0;
  for (const c of list) {
    if (drawn++ > maxN) break;
    const pr = project(c.x, c.y, c.z);
    if (!pr) continue;
    const r = c.s * pr.s;
    if (r < 4 || pr.x < -r * 2 || pr.x > W + r * 2) continue;
    const night = G.world.map.day < 0.3;
    const base = night ? 'rgba(70,88,120,' : G.world.map.weather === 'storm' ? 'rgba(105,118,140,' : 'rgba(252,253,255,';
    for (let i = 0; i < 5; i++) {
      const ox = (i - 2) * r * 0.42, oy = Math.sin(i * 2.3 + c.shade * 9) * r * 0.13;
      const rr = r * (0.42 - Math.abs(i - 2) * 0.07);
      const g = ctx.createRadialGradient(pr.x + ox, pr.y + oy - rr * 0.3, rr * 0.1, pr.x + ox, pr.y + oy, rr);
      g.addColorStop(0, base + '0.85)'); g.addColorStop(0.7, base + '0.45)'); g.addColorStop(1, base + '0)');
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.ellipse(pr.x + ox, pr.y + oy, rr * 1.35, rr * 0.62, 0, 0, TAU); ctx.fill();
    }
  }
}

function drawObjectives(project) {
  const m = G.mission, t = G.time;
  // rings: next bright, later faint, hit green flash ring
  m.rings.forEach((r, i) => {
    if (r.hit || r.missed) return;
    const c = project(r.x, r.y, r.z);
    if (!c) return;
    const isNext = i === m.ringIdx;
    if (!isNext && i > m.ringIdx + 3) return;
    const rr = Math.max(3, r.r * c.s);
    const pulse = isNext ? 1 + Math.sin(t * 4) * 0.05 : 1;
    ctx.save();
    ctx.translate(c.x, c.y);
    // orient ellipse by relative heading
    const rel = angNorm(r.heading - G.p.heading);
    ctx.scale(Math.max(0.18, Math.abs(Math.cos(rel))), 1);
    ctx.beginPath(); ctx.arc(0, 0, rr * pulse, 0, TAU);
    ctx.strokeStyle = isNext ? '#ffd166' : 'rgba(160,210,255,0.55)';
    ctx.lineWidth = clamp(rr * 0.14, 2, 13);
    ctx.shadowColor = isNext ? '#ffb35c' : 'transparent';
    ctx.shadowBlur = isNext ? 18 : 0;
    ctx.stroke();
    ctx.beginPath(); ctx.arc(0, 0, rr * pulse * 0.86, 0, TAU);
    ctx.strokeStyle = isNext ? 'rgba(255,240,200,0.8)' : 'rgba(160,210,255,0.3)';
    ctx.lineWidth = clamp(rr * 0.05, 1, 5); ctx.stroke();
    ctx.restore();
    if (isNext) {
      // chevrons pointing through
      ctx.fillStyle = '#ffd166';
      const bob = Math.sin(t * 4) * 4;
      ctx.beginPath();
      ctx.moveTo(c.x, c.y - rr - 16 + bob); ctx.lineTo(c.x - 11, c.y - rr - 30 + bob);
      ctx.lineTo(c.x + 11, c.y - rr - 30 + bob); ctx.closePath(); ctx.fill();
    }
  });
  // free stars
  for (const s of m.stars || []) {
    if (s.got) continue;
    const c = project(s.x, s.y + Math.sin(t * 2 + s.x) * 3, s.z);
    if (!c) continue;
    const r = clamp(c.s * 7, 3, 26);
    ctx.save(); ctx.translate(c.x, c.y); ctx.rotate(t * 1.4);
    ctx.fillStyle = '#ffe066'; ctx.shadowColor = '#ffb35c'; ctx.shadowBlur = 12;
    ctx.beginPath();
    for (let i = 0; i < 10; i++) {
      const a = i * Math.PI / 5 - Math.PI / 2, rad = i % 2 ? r * 0.45 : r;
      i === 0 ? ctx.moveTo(Math.cos(a) * rad, Math.sin(a) * rad) : ctx.lineTo(Math.cos(a) * rad, Math.sin(a) * rad);
    }
    ctx.closePath(); ctx.fill(); ctx.restore();
  }
  // rescue targets: pulsing ground circle + smoke column + flare
  if (m.mode === 'rescue') {
    for (const d of m.drops) {
      if (d.done) continue;
      const alt = G.world.groundAlt(d.x, d.z);
      const c = project(d.x, alt + 1, d.z);
      if (!c) continue;
      const rr = Math.max(6, d.r * c.s);
      ctx.save(); ctx.translate(c.x, c.y); ctx.scale(1, 0.34);
      ctx.beginPath(); ctx.arc(0, 0, rr * (1 + Math.sin(t * 3) * 0.06), 0, TAU);
      ctx.strokeStyle = '#ff5252'; ctx.lineWidth = clamp(rr * 0.09, 2, 8); ctx.stroke();
      ctx.beginPath(); ctx.arc(0, 0, rr * 0.45, 0, TAU);
      ctx.strokeStyle = 'rgba(255,255,255,0.9)'; ctx.stroke();
      ctx.restore();
      // smoke
      for (let i = 0; i < 7; i++) {
        const yy = alt + 8 + i * 15 + ((t * 9 + i * 13) % 15);
        const pc = project(d.x + Math.sin(yy * 0.05 + t) * 4, yy, d.z);
        if (!pc) continue;
        ctx.fillStyle = `rgba(255,110,60,${0.5 - i * 0.06})`;
        ctx.beginPath(); ctx.arc(pc.x, pc.y, clamp(pc.s * (3 + i * 1.6), 2, 30), 0, TAU); ctx.fill();
      }
      ctx.fillStyle = '#ff5252'; ctx.font = `bold ${clamp(c.s * 12, 12, 30)}px sans-serif`;
      ctx.textAlign = 'center'; ctx.fillText('SOS', c.x, c.y - rr * 0.5 - 14);
    }
  }
  // falling cargo
  for (const d of G.drops) {
    const c = project(d.x, d.y, d.z);
    if (!c) continue;
    const s = clamp(c.s, 0.2, 3);
    if (d.chute && !d.landed) {
      ctx.fillStyle = '#ff8c42';
      ctx.beginPath(); ctx.arc(c.x, c.y - 12 * s, 11 * s, Math.PI, 0); ctx.fill();
      ctx.strokeStyle = 'rgba(240,240,240,0.8)'; ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(c.x - 11 * s, c.y - 12 * s); ctx.lineTo(c.x, c.y);
      ctx.moveTo(c.x + 11 * s, c.y - 12 * s); ctx.lineTo(c.x, c.y); ctx.stroke();
    }
    ctx.fillStyle = '#b07a3f';
    ctx.fillRect(c.x - 4.5 * s, c.y - 4 * s, 9 * s, 8 * s);
    ctx.strokeStyle = '#7a5230'; ctx.strokeRect(c.x - 4.5 * s, c.y - 4 * s, 9 * s, 8 * s);
  }
  // race ghost
  if (m.mode === 'race' && m.ghost && m.ghost.length) {
    const idx = Math.min(m.ghost.length - 1, Math.floor(G.time / 0.25));
    const gpos = m.ghost[idx];
    if (gpos) drawPlaneAt(project, gpos[0], gpos[1], gpos[2], gpos[3], 0, 0, true);
  }
  // particles
  for (const pt of G.particles) {
    const c = project(pt.x, pt.y, pt.z);
    if (!c) continue;
    ctx.globalAlpha = clamp(pt.life, 0, 1) * 0.9;
    ctx.fillStyle = pt.color;
    ctx.beginPath(); ctx.arc(c.x, c.y, clamp(pt.s * c.s * 0.55, 0.8, 7), 0, TAU); ctx.fill();
  }
  ctx.globalAlpha = 1;
}

// Draw an aircraft seen from behind-ish. kind shapes the silhouette.
function drawPlaneShape(x, y, scale, roll, pitch, plane, skin, opts = {}) {
  const [body, accent, trim] = skin;
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(roll);
  ctx.scale(scale, scale * (1 - Math.abs(pitch) * 0.18));
  if (opts.ghost) ctx.globalAlpha = 0.42;
  const kind = plane.kind;
  const wingSpan = kind === 'glider' ? 118 : kind === 'cargo' ? 96 : kind === 'jet' ? 74 : 88;
  const wingY = kind === 'biplane' ? -8 : 2;
  // shadow blob handled by caller
  // tail fin
  ctx.fillStyle = accent;
  ctx.beginPath();
  ctx.moveTo(-4, -6); ctx.lineTo(0, kind === 'jet' ? -34 : -28); ctx.lineTo(7, -24);
  ctx.lineTo(6, -4); ctx.closePath(); ctx.fill();
  ctx.fillStyle = trim;
  ctx.beginPath(); ctx.moveTo(0, kind === 'jet' ? -34 : -28); ctx.lineTo(7, -24); ctx.lineTo(6.4, -17); ctx.lineTo(0.6, -20); ctx.closePath(); ctx.fill();
  // horizontal stabilizer
  ctx.fillStyle = accent;
  ctx.beginPath();
  ctx.moveTo(-30, 8); ctx.lineTo(30, 8); ctx.lineTo(24, 14); ctx.lineTo(-24, 14); ctx.closePath(); ctx.fill();
  // main wing (with dihedral + flap deflection hint)
  const flap = opts.flaps || 0;
  const drawWing = (wy, span, chord) => {
    const grad = ctx.createLinearGradient(-span, 0, span, 0);
    grad.addColorStop(0, shade(body.startsWith('#') ? body : '#cccccc', 0.78));
    grad.addColorStop(0.5, body); grad.addColorStop(1, shade(body.startsWith('#') ? body : '#cccccc', 0.78));
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.moveTo(-span, wy - 7);
    ctx.quadraticCurveTo(-span * 0.45, wy - 3, -7, wy);
    ctx.lineTo(7, wy);
    ctx.quadraticCurveTo(span * 0.45, wy - 3, span, wy - 7);
    ctx.lineTo(span - 4, wy + chord - 4);
    ctx.quadraticCurveTo(span * 0.4, wy + chord + flap * 4, 7, wy + chord);
    ctx.lineTo(-7, wy + chord);
    ctx.quadraticCurveTo(-span * 0.4, wy + chord + flap * 4, -span + 4, wy + chord - 4);
    ctx.closePath(); ctx.fill();
    // accent tips + stripes
    ctx.fillStyle = accent;
    ctx.beginPath();
    ctx.moveTo(-span, wy - 7); ctx.lineTo(-span + 17, wy - 5.4); ctx.lineTo(-span + 15, wy + chord - 4.6); ctx.lineTo(-span + 4, wy + chord - 4); ctx.closePath(); ctx.fill();
    ctx.beginPath();
    ctx.moveTo(span, wy - 7); ctx.lineTo(span - 17, wy - 5.4); ctx.lineTo(span - 15, wy + chord - 4.6); ctx.lineTo(span - 4, wy + chord - 4); ctx.closePath(); ctx.fill();
    ctx.fillStyle = trim;
    ctx.fillRect(-span * 0.62, wy + 1, span * 0.3, 2.6);
    ctx.fillRect(span * 0.32, wy + 1, span * 0.3, 2.6);
    // nav lights
    ctx.fillStyle = '#ff4040'; ctx.beginPath(); ctx.arc(-span + 2, wy - 3, 2.6, 0, TAU); ctx.fill();
    ctx.fillStyle = '#3dff7a'; ctx.beginPath(); ctx.arc(span - 2, wy - 3, 2.6, 0, TAU); ctx.fill();
  };
  if (kind === 'biplane') {
    drawWing(wingY + 13, wingSpan * 0.92, 11);
    ctx.strokeStyle = 'rgba(60,45,30,0.85)'; ctx.lineWidth = 1.6;
    for (const sx of [-58, -30, 30, 58]) {
      ctx.beginPath(); ctx.moveTo(sx, wingY + 12); ctx.lineTo(sx * 1.04, wingY - 2); ctx.stroke();
    }
  }
  drawWing(wingY, wingSpan, kind === 'glider' ? 10 : 14);
  // engines / floats / skis
  if (kind === 'cargo' || kind === 'jet') {
    for (const sx of [-wingSpan * 0.42, wingSpan * 0.42]) {
      ctx.fillStyle = shade(accent, 0.85);
      ctx.beginPath(); ctx.ellipse(sx, wingY + 13, 8.5, 6, 0, 0, TAU); ctx.fill();
      ctx.fillStyle = '#222a33';
      ctx.beginPath(); ctx.ellipse(sx, wingY + 15.5, 6, 3.6, 0, 0, TAU); ctx.fill();
      if (opts.throttle > 0.05 && !opts.ghost) {
        ctx.globalAlpha *= 0.35 + opts.throttle * 0.4;
        ctx.fillStyle = '#a8dcf5';
        ctx.beginPath(); ctx.ellipse(sx, wingY + 24 + opts.throttle * 9, 4.6, 9 + opts.throttle * 11, 0, 0, TAU); ctx.fill();
        ctx.globalAlpha = opts.ghost ? 0.42 : 1;
      }
    }
  }
  if (kind === 'float') {
    for (const sx of [-24, 24]) {
      ctx.strokeStyle = '#5a6a78'; ctx.lineWidth = 2.4;
      ctx.beginPath(); ctx.moveTo(sx * 0.5, 12); ctx.lineTo(sx, 30); ctx.stroke();
      ctx.fillStyle = accent;
      ctx.beginPath(); ctx.ellipse(sx, 34, 7, 4.6, 0, 0, TAU); ctx.fill();
      ctx.fillStyle = trim; ctx.fillRect(sx - 7, 31.5, 14, 2.2);
    }
  }
  if (kind === 'ski' && opts.gear) {
    for (const sx of [-22, 22]) {
      ctx.strokeStyle = '#5a6a78'; ctx.lineWidth = 2.4;
      ctx.beginPath(); ctx.moveTo(sx * 0.5, 12); ctx.lineTo(sx, 28); ctx.stroke();
      ctx.fillStyle = '#e67e22';
      ctx.beginPath(); ctx.ellipse(sx, 31, 13, 2.6, 0, 0, TAU); ctx.fill();
    }
  }
  if (opts.gear && kind !== 'float' && kind !== 'ski') {
    for (const sx of [-19, 19]) {
      ctx.strokeStyle = '#46525e'; ctx.lineWidth = 2.6;
      ctx.beginPath(); ctx.moveTo(sx * 0.55, 12); ctx.lineTo(sx, 27); ctx.stroke();
      ctx.fillStyle = '#1c232c';
      ctx.beginPath(); ctx.arc(sx, 30, 5.4, 0, TAU); ctx.fill();
      ctx.fillStyle = '#9fb2c4'; ctx.beginPath(); ctx.arc(sx, 30, 2.2, 0, TAU); ctx.fill();
    }
  }
  // fuselage (rear view: rounded body tapering up to canopy)
  const fgrad = ctx.createLinearGradient(-13, 0, 13, 0);
  fgrad.addColorStop(0, shade(body, 0.72)); fgrad.addColorStop(0.45, body);
  fgrad.addColorStop(0.62, shade(body, 1.08)); fgrad.addColorStop(1, shade(body, 0.7));
  ctx.fillStyle = fgrad;
  ctx.beginPath();
  ctx.moveTo(-12.5, 16);
  ctx.quadraticCurveTo(-13.5, -4, -7, -16);
  ctx.quadraticCurveTo(0, -21, 7, -16);
  ctx.quadraticCurveTo(13.5, -4, 12.5, 16);
  ctx.quadraticCurveTo(0, 21, -12.5, 16);
  ctx.closePath(); ctx.fill();
  // cheatline
  ctx.fillStyle = accent;
  ctx.beginPath();
  ctx.moveTo(-12.8, 6); ctx.quadraticCurveTo(0, 10.5, 12.8, 6);
  ctx.lineTo(12.5, 12); ctx.quadraticCurveTo(0, 16.5, -12.5, 12); ctx.closePath(); ctx.fill();
  // canopy
  const cgrad = ctx.createLinearGradient(0, -22, 0, -4);
  cgrad.addColorStop(0, '#cfeaff'); cgrad.addColorStop(0.55, '#5e93b8'); cgrad.addColorStop(1, '#2c4a63');
  ctx.fillStyle = cgrad;
  ctx.beginPath();
  ctx.moveTo(-6.8, -6);
  ctx.quadraticCurveTo(-6.4, -19, 0, -20.5);
  ctx.quadraticCurveTo(6.4, -19, 6.8, -6);
  ctx.quadraticCurveTo(0, -3.4, -6.8, -6);
  ctx.closePath(); ctx.fill();
  ctx.fillStyle = 'rgba(255,255,255,0.55)';
  ctx.beginPath(); ctx.ellipse(-2.6, -15, 2.2, 4.4, 0.35, 0, TAU); ctx.fill();
  // prop blur for prop kinds
  if ((kind === 'prop' || kind === 'biplane' || kind === 'stunt' || kind === 'float' || kind === 'ski') && opts.throttle > 0.03 && !opts.ghost) {
    ctx.save();
    ctx.globalAlpha = 0.16 + opts.throttle * 0.14;
    ctx.fillStyle = '#e8f2fa';
    ctx.beginPath(); ctx.ellipse(0, -8, 30, 30, 0, 0, TAU); ctx.fill();
    ctx.globalAlpha = 0.5;
    ctx.strokeStyle = '#39434e'; ctx.lineWidth = 3;
    const pa = (opts.propAngle || 0);
    ctx.beginPath();
    ctx.moveTo(Math.cos(pa) * -27, -8 + Math.sin(pa) * -27);
    ctx.lineTo(Math.cos(pa) * 27, -8 + Math.sin(pa) * 27);
    ctx.stroke();
    ctx.restore();
  }
  // strobe
  if (!opts.ghost && Math.sin(G.time * 6) > 0.86) {
    ctx.fillStyle = 'rgba(255,255,255,0.95)';
    ctx.beginPath(); ctx.arc(0, -27, 3.4, 0, TAU); ctx.fill();
  }
  ctx.restore();
}
function drawPlaneAt(project, x, y, z, heading, roll, pitch, ghost) {
  const c = project(x, y, z);
  if (!c) return;
  const skin = G.plane.skins[save.skin[G.plane.id] || 0];
  drawPlaneShape(c.x, c.y, clamp(c.s * 0.62, 0.14, 2.4), roll * 0.8, pitch, G.plane, skin,
    { ghost, throttle: 0.6, gear: false, flaps: 0, propAngle: G.time * 40 });
}

function drawOwnPlane() {
  const p = G.p;
  if (G.view === 1) { drawCockpit(); return; }
  const surf = G.world.surface(p.x, p.z);
  const agl = p.y - surf.alt;
  // ground shadow
  const project = makeProjector();
  const sh = project(p.x, surf.alt + 0.4, p.z);
  if (sh && agl < 320) {
    ctx.save();
    ctx.globalAlpha = clamp(0.42 - agl / 800, 0.05, 0.42);
    ctx.fillStyle = '#0a1622';
    ctx.beginPath();
    ctx.ellipse(sh.x, sh.y, clamp(sh.s * 15, 4, 130), clamp(sh.s * 4.4, 1.5, 38), -p.roll * 0.4, 0, TAU);
    ctx.fill(); ctx.restore();
  }
  const skin = G.plane.skins[save.skin[G.plane.id] || 0];
  const baseY = G.view === 2 ? H * 0.5 : H * 0.66;
  const scale = (G.view === 2 ? 0.85 : 1.55) * clamp(H / 760, 0.7, 1.25);
  // speed streaks
  if (p.speed > 58 && !p.onGround) {
    ctx.strokeStyle = 'rgba(255,255,255,0.35)'; ctx.lineWidth = 2; ctx.lineCap = 'round';
    for (let i = 0; i < 14; i++) {
      const a = (i / 14) * TAU + Math.sin(G.time * 3 + i) * 0.2;
      const r0 = H * (0.34 + (i % 4) * 0.07), len = (p.speed - 50) * 1.15;
      const cxp = W / 2 + Math.cos(a) * r0 * 1.5, cyp = H / 2 + Math.sin(a) * r0;
      ctx.beginPath(); ctx.moveTo(cxp, cyp);
      ctx.lineTo(cxp + Math.cos(a) * len, cyp + Math.sin(a) * len * 0.6); ctx.stroke();
    }
  }
  // wingtip vortices at high AoA / G
  if (!p.onGround && (Math.abs(p.roll) > 0.55 || p.stalled)) {
    ctx.strokeStyle = 'rgba(255,255,255,0.4)'; ctx.lineWidth = 3; ctx.lineCap = 'round';
    for (const sgn of [-1, 1]) {
      ctx.beginPath();
      const wx = W / 2 + sgn * 128 * scale * Math.cos(p.roll);
      const wy = baseY - 6 * scale + sgn * 128 * scale * Math.sin(p.roll) * 0.9;
      ctx.moveTo(wx, wy);
      ctx.quadraticCurveTo(wx - sgn * 30, wy + 42, wx - sgn * 12, wy + 96);
      ctx.stroke();
    }
  }
  drawPlaneShape(W / 2, baseY + Math.sin(G.time * 2.2) * 2.2, scale, p.roll * 0.92, p.pitch,
    G.plane, skin, { throttle: p.throttle, gear: p.gear, flaps: p.flaps, propAngle: G.time * (18 + p.throttle * 55) });
  // exhaust smoke when damaged
  if (p.hull < G.plane.hull * 0.45 && Math.random() < 0.55) {
    G.particles.push({ x: p.x, y: p.y, z: p.z, vx: (Math.random() - 0.5) * 3, vy: 2.5,
      vz: (Math.random() - 0.5) * 3, life: 1.3, color: '#4a5058', s: 3.6 });
  }
}
function drawCockpit() {
  const p = G.p;
  // glareshield + frame
  ctx.fillStyle = '#141c26';
  ctx.beginPath();
  ctx.moveTo(0, H); ctx.lineTo(0, H * 0.8);
  ctx.quadraticCurveTo(W * 0.5, H * 0.7, W, H * 0.8);
  ctx.lineTo(W, H); ctx.closePath(); ctx.fill();
  ctx.fillStyle = '#1e2a38';
  ctx.beginPath();
  ctx.moveTo(0, H); ctx.lineTo(0, H * 0.86);
  ctx.quadraticCurveTo(W * 0.5, H * 0.77, W, H * 0.86);
  ctx.lineTo(W, H); ctx.closePath(); ctx.fill();
  // pillars
  ctx.strokeStyle = '#141c26'; ctx.lineWidth = Math.max(14, W * 0.016); ctx.lineCap = 'round';
  ctx.beginPath(); ctx.moveTo(W * 0.06, H * 0.84); ctx.lineTo(W * 0.2, -20); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(W * 0.94, H * 0.84); ctx.lineTo(W * 0.8, -20); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(W * 0.2, -10); ctx.lineTo(W * 0.8, -10); ctx.stroke();
  // nose
  const skin = G.plane.skins[save.skin[G.plane.id] || 0];
  ctx.fillStyle = skin[0];
  ctx.beginPath();
  ctx.moveTo(W * 0.4, H * 0.83);
  ctx.quadraticCurveTo(W * 0.5, H * 0.72, W * 0.6, H * 0.83);
  ctx.quadraticCurveTo(W * 0.5, H * 0.88, W * 0.4, H * 0.83);
  ctx.closePath(); ctx.fill();
  ctx.fillStyle = skin[1];
  ctx.beginPath(); ctx.ellipse(W * 0.5, H * 0.815, W * 0.055, H * 0.016, 0, 0, TAU); ctx.fill();
  // wing roots
  ctx.fillStyle = shade(skin[0], 0.85);
  ctx.beginPath(); ctx.moveTo(0, H * 0.92); ctx.lineTo(W * 0.3, H * 0.84); ctx.lineTo(W * 0.32, H * 0.9); ctx.lineTo(0, H); ctx.closePath(); ctx.fill();
  ctx.beginPath(); ctx.moveTo(W, H * 0.92); ctx.lineTo(W * 0.7, H * 0.84); ctx.lineTo(W * 0.68, H * 0.9); ctx.lineTo(W, H); ctx.closePath(); ctx.fill();
  // gunsight / flight path marker
  ctx.strokeStyle = 'rgba(120,255,170,0.9)'; ctx.lineWidth = 2;
  const fx = W / 2 + Math.sin(p.roll) * -30, fy = H * 0.46 - p.pitch * H * 0.16;
  ctx.beginPath(); ctx.arc(fx, fy, 15, 0, TAU); ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(fx - 30, fy); ctx.lineTo(fx - 17, fy);
  ctx.moveTo(fx + 17, fy); ctx.lineTo(fx + 30, fy);
  ctx.moveTo(fx, fy - 7); ctx.lineTo(fx, fy - 2); ctx.stroke();
}

function drawWeatherFx(dt) {
  const map = G.world.map, p = G.p;
  if (map.weather === 'rain' || map.weather === 'storm') {
    ctx.strokeStyle = 'rgba(190,220,250,0.5)'; ctx.lineWidth = 1.4; ctx.lineCap = 'round';
    const n = save.settings.quality === 'low' ? 60 : 150;
    for (let i = 0; i < n; i++) {
      const x = (i * 173.3 + G.time * 420) % (W + 80) - 40;
      const y = (i * 291.7 + G.time * 1150) % (H + 60) - 30;
      ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x - 7 - p.speed * 0.06, y + 17); ctx.stroke();
    }
    if (map.weather === 'storm' && Math.random() < dt * 0.14) {
      G.flash = 0.55; sound.thunder();
    }
  }
  if (map.weather === 'snow') {
    ctx.fillStyle = 'rgba(255,255,255,0.85)';
    const n = save.settings.quality === 'low' ? 70 : 170;
    for (let i = 0; i < n; i++) {
      const x = (i * 197.3 + G.time * (36 + (i % 5) * 13) + Math.sin(G.time * 2 + i) * 22) % (W + 30) - 15;
      const y = (i * 149.9 + G.time * (95 + (i % 7) * 17)) % (H + 24) - 12;
      ctx.beginPath(); ctx.arc(x, y, 1.2 + (i % 3), 0, TAU); ctx.fill();
    }
  }
  if (map.weather === 'fog') {
    const g = ctx.createLinearGradient(0, H * 0.3, 0, H);
    g.addColorStop(0, 'rgba(200,214,232,0)');
    g.addColorStop(1, 'rgba(200,214,232,0.34)');
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  }
  if (G.flash > 0) {
    ctx.fillStyle = `rgba(235,242,255,${G.flash})`;
    ctx.fillRect(0, 0, W, H);
    G.flash = Math.max(0, G.flash - dt * 2.4);
  }
}

// ---------------- HUD ----------------
function fmtTime(s) {
  s = Math.max(0, Math.floor(s));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}
function hudBox(x, y, w, h) {
  ctx.fillStyle = 'rgba(8,20,36,0.58)';
  ctx.strokeStyle = 'rgba(140,190,255,0.4)'; ctx.lineWidth = 1;
  ctx.beginPath(); ctx.roundRect(x, y, w, h, 10); ctx.fill(); ctx.stroke();
}
function drawHUD() {
  const p = G.p, m = G.mission, t = T();
  const kmh = Math.round(p.speed * 3.6);
  const altM = Math.round(p.y);
  const hdg = ((Math.round(p.heading * 180 / Math.PI) % 360) + 360) % 360;
  ctx.textBaseline = 'middle';
  // top-left: speed / alt / vspeed tapes
  hudBox(16, 16, 196, 118);
  ctx.textAlign = 'left';
  ctx.fillStyle = '#9fd0ff'; ctx.font = '13px sans-serif';
  ctx.fillText(t.speed, 30, 38); ctx.fillText(t.alt, 30, 74); ctx.fillText(t.vspeed, 30, 110);
  ctx.fillStyle = p.stalled ? '#ff6b5e' : '#ffffff'; ctx.font = 'bold 25px Consolas,monospace';
  ctx.fillText(`${kmh}`, 96, 38);
  ctx.fillStyle = '#ffffff';
  ctx.fillText(`${altM}`, 96, 74);
  ctx.font = 'bold 19px Consolas,monospace';
  ctx.fillStyle = p.vy < -6 ? '#ffb35c' : '#bfe8c8';
  ctx.fillText(`${p.vy >= 0 ? '+' : ''}${p.vy.toFixed(1)}`, 96, 110);
  ctx.fillStyle = '#9fd0ff'; ctx.font = '12px sans-serif';
  ctx.fillText('km/h', 158, 40); ctx.fillText('m', 158, 76); ctx.fillText('m/s', 158, 112);
  // top-center compass ribbon
  const cw = Math.min(430, W * 0.42), cx0 = W / 2 - cw / 2;
  hudBox(cx0, 14, cw, 46);
  ctx.save();
  ctx.beginPath(); ctx.roundRect(cx0, 14, cw, 46, 10); ctx.clip();
  ctx.textAlign = 'center'; ctx.font = 'bold 14px sans-serif';
  const pxPerDeg = cw / 110;
  for (let d = -60 - (hdg % 5); d <= 60; d += 5) {
    const deg = ((hdg + d) % 360 + 360) % 360;
    const x = W / 2 + d * pxPerDeg;
    if (deg % 45 === 0) {
      const names = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
      ctx.fillStyle = deg === 0 ? '#ffd166' : '#d8e8fa';
      ctx.fillText(names[deg / 45], x, 32);
      ctx.fillRect(x - 1, 44, 2, 9);
    } else if (deg % 15 === 0) {
      ctx.fillStyle = '#8fb6dd'; ctx.font = '11px sans-serif';
      ctx.fillText(String(deg / 10).padStart(2, '0'), x, 32);
      ctx.font = 'bold 14px sans-serif';
      ctx.fillRect(x - 0.5, 46, 1, 7);
    } else {
      ctx.fillStyle = 'rgba(143,182,221,0.6)'; ctx.fillRect(x - 0.5, 48, 1, 5);
    }
  }
  ctx.restore();
  ctx.fillStyle = '#ffd166';
  ctx.beginPath(); ctx.moveTo(W / 2 - 7, 62); ctx.lineTo(W / 2 + 7, 62); ctx.lineTo(W / 2, 72); ctx.closePath(); ctx.fill();
  ctx.font = 'bold 15px Consolas,monospace'; ctx.textAlign = 'center';
  ctx.fillText(`${String(hdg).padStart(3, '0')}°`, W / 2, 84);
  // top-right: mission status
  hudBox(W - 252, 16, 236, 118);
  ctx.textAlign = 'left'; ctx.fillStyle = '#9fd0ff'; ctx.font = '13px sans-serif';
  const rows = [];
  if (m.rings.length) rows.push([t.rings, `${m.ringsHit}/${m.rings.length}`]);
  rows.push([t.time, m.timeLimit ? `${fmtTime(Math.max(0, m.timeLimit - G.time))}` : fmtTime(G.time)]);
  if (m.mode === 'stunt') rows.push([t.score, `${m.score} / ${m.par}`]);
  else if (m.mode === 'free') rows.push([t.collected, `${m.collected}`]);
  else if (m.mode === 'rescue') rows.push([t.rescueLeft, `${m.drops.filter(d => !d.done).length}`]);
  else rows.push([t.score, `${m.score}`]);
  rows.slice(0, 3).forEach((r, i) => {
    ctx.fillStyle = '#9fd0ff'; ctx.font = '13px sans-serif'; ctx.fillText(r[0], W - 238, 38 + i * 36);
    ctx.fillStyle = '#ffffff'; ctx.font = 'bold 21px Consolas,monospace'; ctx.fillText(r[1], W - 150, 38 + i * 36);
  });
  if (m.combo > 1) {
    ctx.fillStyle = '#ffb35c'; ctx.font = 'bold 17px sans-serif'; ctx.textAlign = 'right';
    ctx.fillText(`🔥 ${t.combo} x${m.combo}`, W - 28, 152);
  }
  // bottom-left: fuel / hull / cargo bars + throttle
  hudBox(16, H - 148, 228, 132);
  const bar = (y, label, frac, col) => {
    ctx.fillStyle = '#9fd0ff'; ctx.font = '12.5px sans-serif'; ctx.textAlign = 'left';
    ctx.fillText(label, 30, y);
    ctx.fillStyle = 'rgba(255,255,255,0.14)';
    ctx.beginPath(); ctx.roundRect(86, y - 7, 118, 13, 6); ctx.fill();
    ctx.fillStyle = col;
    ctx.beginPath(); ctx.roundRect(86, y - 7, Math.max(4, 118 * clamp(frac, 0, 1)), 13, 6); ctx.fill();
    ctx.fillStyle = '#fff'; ctx.font = 'bold 12px Consolas,monospace';
    ctx.fillText(`${Math.round(frac * 100)}%`, 208, y);
  };
  bar(H - 122, t.fuel, p.fuel / 100, p.fuel < 18 ? '#ff6b5e' : '#ffb35c');
  bar(H - 94, t.hull, p.hull / G.plane.hull, p.hull < G.plane.hull * 0.35 ? '#ff6b5e' : '#7be495');
  bar(H - 66, t.cargo, m.cargo / 100, '#7fd4ff');
  bar(H - 38, t.throttle, p.throttle, '#ffd166');
  // bottom-center: gear/flaps/view chips
  ctx.textAlign = 'center'; ctx.font = 'bold 13.5px sans-serif';
  const chips = [
    [`${t.gear} ${p.gear ? '▼' : '▲'}`, p.gear ? '#7be495' : '#8fb6dd'],
    [`${t.flaps} ${'▮'.repeat(p.flaps)}${p.flaps ? '' : '—'}`, p.flaps ? '#ffd166' : '#8fb6dd'],
    [[t.viewChase, t.viewCockpit, t.viewTop][G.view], '#d8e8fa'],
  ];
  let chipX = W / 2 - 190;
  for (const [label, col] of chips) {
    const wdt = ctx.measureText(label).width + 26;
    hudBox(chipX, H - 46, wdt, 32);
    ctx.fillStyle = col; ctx.fillText(label, chipX + wdt / 2, H - 29);
    chipX += wdt + 10;
  }
  // attitude indicator bottom-right
  const ax = W - 92, ay = H - 92, ar = 62;
  ctx.save();
  ctx.beginPath(); ctx.arc(ax, ay, ar, 0, TAU); ctx.clip();
  ctx.translate(ax, ay); ctx.rotate(-p.roll);
  const pitchOff = clamp(p.pitch, -0.9, 0.9) * ar * 0.85;
  ctx.fillStyle = '#3a7bd5'; ctx.fillRect(-ar, -ar + pitchOff, ar * 2, ar + pitchOff * 0 + ar);
  ctx.fillStyle = '#8a5a33'; ctx.fillRect(-ar, pitchOff, ar * 2, ar * 2);
  ctx.fillStyle = '#3a7bd5'; ctx.fillRect(-ar, -ar * 2 + pitchOff, ar * 2, ar * 2);
  ctx.strokeStyle = '#fff'; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.moveTo(-ar, pitchOff); ctx.lineTo(ar, pitchOff); ctx.stroke();
  ctx.strokeStyle = 'rgba(255,255,255,0.75)'; ctx.lineWidth = 1.4;
  for (const deg of [-30, -20, -10, 10, 20, 30]) {
    const yy = pitchOff - deg * ar / 55, ww = deg % 20 === 0 ? 20 : 12;
    ctx.beginPath(); ctx.moveTo(-ww, yy); ctx.lineTo(ww, yy); ctx.stroke();
  }
  ctx.restore();
  ctx.strokeStyle = 'rgba(160,205,255,0.8)'; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.arc(ax, ay, ar, 0, TAU); ctx.stroke();
  ctx.strokeStyle = '#ffd166'; ctx.lineWidth = 3.4; ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(ax - 30, ay); ctx.lineTo(ax - 10, ay); ctx.lineTo(ax - 10, ay + 7);
  ctx.moveTo(ax + 30, ay); ctx.lineTo(ax + 10, ay); ctx.lineTo(ax + 10, ay + 7);
  ctx.stroke();
  ctx.fillStyle = '#ffd166'; ctx.beginPath(); ctx.arc(ax, ay, 3.2, 0, TAU); ctx.fill();
  // minimap above attitude
  drawMinimap(W - 168, H - 316, 152);
  // target arrow + distance
  drawTargetArrow();
  // warnings
  const surf = G.world.surface(p.x, p.z);
  const agl = p.y - surf.alt;
  const warns = [];
  if (p.stalled) warns.push(t.stall);
  else if (!p.onGround && agl < 42 && p.vy < -3.5) warns.push(t.terrain);
  if (p.fuel < 15 && !p.onGround) warns.push(t.lowFuel);
  if (warns.length && Math.sin(G.time * 7) > -0.25) {
    ctx.textAlign = 'center';
    ctx.font = 'bold 30px sans-serif';
    ctx.fillStyle = 'rgba(120,10,0,0.55)';
    const label = warns.join('  ');
    const wdt = ctx.measureText(label).width + 44;
    ctx.beginPath(); ctx.roundRect(W / 2 - wdt / 2, H * 0.19, wdt, 48, 12); ctx.fill();
    ctx.fillStyle = '#ffe1dc'; ctx.fillText(label, W / 2, H * 0.19 + 25);
    if (Math.random() < 0.02) sound.alarm();
  }
  // centre message
  if (G.msg && G.msgT > 0) {
    ctx.textAlign = 'center'; ctx.font = 'bold 27px sans-serif';
    ctx.shadowColor = 'rgba(0,0,0,0.65)'; ctx.shadowBlur = 8;
    ctx.fillStyle = '#ffe9a8';
    ctx.fillText(G.msg, W / 2, H * 0.3);
    ctx.shadowBlur = 0;
  }
  // objective hint bottom
  ctx.textAlign = 'center'; ctx.font = '15px sans-serif'; ctx.fillStyle = 'rgba(216,232,250,0.92)';
  ctx.shadowColor = 'rgba(0,0,0,0.6)'; ctx.shadowBlur = 5;
  ctx.fillText(objectiveHint(), W / 2, H - 66);
  ctx.shadowBlur = 0;
}
function objectiveHint() {
  const m = G.mission, t = T();
  if (m.finished) return '';
  if (G.p.onGround && G.time < 4 && m.mode !== 'free') return save.lang === 'zh'
    ? 'Shift 加油门 · 速度够了按 ↓/S 拉起机头' : 'Shift = throttle · pull ↓/S to rotate';
  if (m.mode === 'free') return t.freeDesc;
  if (m.mode === 'stunt') return save.lang === 'zh' ? '翻滚/筋斗/低空掠过/钻桥洞连击计分' : 'Roll, loop, low-pass and bridge-thread for combos';
  if (m.mode === 'rescue' && !objectivesComplete()) return t.goDrop + ' · B';
  if (objectivesComplete()) return t.goLand;
  return t.goRing;
}
function currentTarget() {
  const m = G.mission;
  if (m.mode === 'rescue') {
    const d = m.drops.find(x => !x.done);
    if (d) return { x: d.x, y: G.world.groundAlt(d.x, d.z) + 30, z: d.z, label: 'SOS' };
  }
  if (m.ringIdx < m.rings.length) {
    const r = m.rings[m.ringIdx];
    return { x: r.x, y: r.y, z: r.z, label: '⭕' };
  }
  if (m.mode === 'free') {
    let best = null, bd = 1e12;
    for (const s of m.stars) if (!s.got) {
      const d = Math.hypot(s.x - G.p.x, s.z - G.p.z);
      if (d < bd) { bd = d; best = s; }
    }
    if (best) return { x: best.x, y: best.y, z: best.z, label: '⭐' };
  }
  const dest = G.world.dest;
  return { x: dest.x, y: dest.alt + 26, z: dest.z, label: '🛬' };
}
function drawTargetArrow() {
  const tgt = currentTarget();
  if (!tgt) return;
  const p = G.p;
  const dx = tgt.x - p.x, dz = tgt.z - p.z;
  const dist = Math.hypot(dx, dz, tgt.y - p.y);
  const bearing = Math.atan2(dx, dz);
  const rel = angNorm(bearing - p.heading);
  // edge-clamped arrow around screen centre
  const project = makeProjector();
  const pr = project(tgt.x, tgt.y, tgt.z);
  const onScreen = pr && pr.x > 70 && pr.x < W - 70 && pr.y > 90 && pr.y < H - 90;
  const ax = onScreen ? pr.x : W / 2 + Math.sin(rel) * Math.min(W * 0.4, 460);
  const ay = onScreen ? pr.y - 54 : H * 0.42 - Math.cos(rel) * 60 - clamp((tgt.y - p.y) / 6, -70, 70);
  ctx.save();
  ctx.translate(ax, ay);
  if (!onScreen) ctx.rotate(rel);
  ctx.fillStyle = '#ffd166';
  ctx.shadowColor = 'rgba(0,0,0,0.55)'; ctx.shadowBlur = 6;
  ctx.beginPath();
  ctx.moveTo(0, -17); ctx.lineTo(12, 8); ctx.lineTo(0, 2); ctx.lineTo(-12, 8);
  ctx.closePath(); ctx.fill();
  ctx.restore();
  ctx.textAlign = 'center'; ctx.font = 'bold 15px Consolas,monospace';
  ctx.shadowColor = 'rgba(0,0,0,0.7)'; ctx.shadowBlur = 5;
  ctx.fillStyle = '#ffe9a8';
  ctx.fillText(`${tgt.label} ${dist >= 1000 ? (dist / 1000).toFixed(2) + ' km' : Math.round(dist) + ' m'}`, ax, ay + 30);
  ctx.shadowBlur = 0;
}
function drawMinimap(x, y, size) {
  const m = G.mission, p = G.p;
  hudBox(x, y, size, size);
  ctx.save();
  ctx.beginPath(); ctx.roundRect(x, y, size, size, 10); ctx.clip();
  ctx.fillStyle = 'rgba(18,52,80,0.85)'; ctx.fillRect(x, y, size, size);
  const scale = size / 7600;
  const mx = (wx) => x + size / 2 + wx * scale;
  const mz = (wz) => y + size / 2 - (wz - 1700) * scale;
  // land blobs (sampled)
  ctx.fillStyle = G.world.map.ice ? 'rgba(210,235,248,0.8)' : 'rgba(90,160,105,0.75)';
  for (let gx = -3600; gx <= 3600; gx += 420) {
    for (let gz = -1900; gz <= 5300; gz += 420) {
      if (G.world.terrainRaw(gx, gz) > 4) {
        ctx.beginPath(); ctx.arc(mx(gx), mz(gz), 420 * scale * 0.72, 0, TAU); ctx.fill();
      }
    }
  }
  // runways
  ctx.fillStyle = '#e8eef4';
  ctx.fillRect(mx(G.world.runway.x) - 2, mz(G.world.runway.z) - 6, 4, 12);
  ctx.fillStyle = '#ffd166';
  ctx.fillRect(mx(G.world.dest.x) - 2, mz(G.world.dest.z) - 6, 4, 12);
  // rings
  m.rings.forEach((r, i) => {
    if (r.hit || r.missed) return;
    ctx.fillStyle = i === m.ringIdx ? '#ffd166' : 'rgba(160,210,255,0.8)';
    ctx.beginPath(); ctx.arc(mx(r.x), mz(r.z), i === m.ringIdx ? 4.4 : 2.8, 0, TAU); ctx.fill();
  });
  if (m.mode === 'rescue') for (const d of m.drops) if (!d.done) {
    ctx.fillStyle = '#ff5252';
    ctx.beginPath(); ctx.arc(mx(d.x), mz(d.z), 4.6, 0, TAU); ctx.fill();
  }
  if (m.mode === 'free') for (const s of m.stars) if (!s.got) {
    ctx.fillStyle = '#ffe066';
    ctx.beginPath(); ctx.arc(mx(s.x), mz(s.z), 2.4, 0, TAU); ctx.fill();
  }
  // plane arrow
  ctx.save();
  ctx.translate(mx(p.x), mz(p.z)); ctx.rotate(p.heading);
  ctx.fillStyle = '#ffffff';
  ctx.beginPath(); ctx.moveTo(0, -8); ctx.lineTo(5.4, 6); ctx.lineTo(0, 3); ctx.lineTo(-5.4, 6);
  ctx.closePath(); ctx.fill();
  ctx.restore();
  ctx.restore();
  ctx.strokeStyle = 'rgba(140,190,255,0.4)';
  ctx.beginPath(); ctx.roundRect(x, y, size, size, 10); ctx.stroke();
  ctx.fillStyle = '#9fd0ff'; ctx.font = 'bold 12px sans-serif'; ctx.textAlign = 'center';
  ctx.fillText('N', x + size / 2, y + 13);
}

// ---------------- menus ----------------
function el(html) { const d = document.createElement('div'); d.innerHTML = html; return d.firstElementChild; }
function panel(html, wide) {
  ui.innerHTML = '';
  const p = el(`<div class="panel${wide ? ' wide' : ''}">${html}</div>`);
  ui.appendChild(p);
  p.querySelectorAll('button').forEach(b => b.addEventListener('click', () => { sound.ensure(); sound.click(); }));
  return p;
}
function planeName(pl) { return save.lang === 'zh' ? pl.zh : pl.en; }
function mapName(mp) { return save.lang === 'zh' ? mp.zh : mp.en; }
function starsStr(n) { return '★'.repeat(n) + '☆'.repeat(3 - n); }

function showTitle() {
  G.screen = 'title';
  if (!G.world) { // scenic backdrop world
    G.mission = buildMission('route', 0, 2);
    G.world = new World(0, 5);
    G.plane = PLANES[G.sel.plane];
    G.p = { x: 0, z: 700, y: 210, heading: 0.12, pitch: 0.02, roll: 0.14, speed: 42, vy: 0,
      throttle: 0.6, fuel: 88, gear: false, flaps: 0, onGround: false, stalled: false,
      hull: G.plane.hull, cargoDropCd: 0, pitchRate: 0, rollAccum: 0, loopAccum: 0, fuelEmpty: false, smooth: 100 };
    G.time = 12;
  }
  const t = T();
  const p = panel(`
    <h1 class="logo">✈ ${t.title}</h1>
    <div class="sub">${t.subtitle}</div>
    <div class="sub">⭐ ${totalStars()} · 🛩 ${planeName(PLANES[G.sel.plane])} · 🗺 ${mapName(MAPS[G.sel.map])}</div>
    <div class="row" style="margin:16px 0 8px">
      <button class="btn primary" id="b-fly" style="font-size:19px;padding:14px 44px">🛫 ${t.fly}</button>
    </div>
    <div class="row">
      <button class="btn" id="b-hangar">🛩 ${t.hangar}</button>
      <button class="btn" id="b-maps">🗺 ${t.maps}</button>
      <button class="btn" id="b-ach">🏆 ${t.achievements}</button>
      <button class="btn" id="b-stats">📊 ${t.stats}</button>
      <button class="btn" id="b-tut">🎓 ${t.tutorial}</button>
      <button class="btn" id="b-set">⚙ ${t.settings}</button>
      <button class="btn" id="b-lang">${save.lang === 'zh' ? 'EN' : '中文'}</button>
    </div>
    <div class="sub" style="margin-top:14px;font-size:13px">${save.lang === 'zh'
      ? '10 机型 · 8 地图 · 6 模式 · 48 航线 + 12 特技试炼 + 8 救援 · 40 成就'
      : '10 aircraft · 8 maps · 6 modes · 48 routes + 12 stunt trials + 8 rescues · 40 achievements'}</div>
  `);
  p.querySelector('#b-fly').onclick = () => showModeSelect();
  p.querySelector('#b-hangar').onclick = () => showHangar();
  p.querySelector('#b-maps').onclick = () => showMaps();
  p.querySelector('#b-ach').onclick = () => showAchievements();
  p.querySelector('#b-stats').onclick = () => showStats();
  p.querySelector('#b-tut').onclick = () => showTutorial();
  p.querySelector('#b-set').onclick = () => showSettings();
  p.querySelector('#b-lang').onclick = () => { save.lang = save.lang === 'zh' ? 'en' : 'zh'; persist(); showTitle(); };
}

function showModeSelect() {
  const t = T();
  const cards = MODES.map(mo => `
    <div class="card ${G.sel.mode === mo.id ? 'sel' : ''}" data-mode="${mo.id}">
      <h3>${mo.icon} ${save.lang === 'zh' ? mo.zh : mo.en}</h3>
      <p>${save.lang === 'zh' ? mo.descZh : mo.descEn}</p>
    </div>`).join('');
  const p = panel(`
    <h2 class="sec">🎮 ${t.modes}</h2>
    <div class="grid">${cards}</div>
    <div id="level-zone"></div>
    <div class="row" style="margin-top:14px">
      <button class="btn" id="b-back">← ${t.back}</button>
      <button class="btn" id="b-plane">🛩 ${planeName(PLANES[G.sel.plane])}</button>
      <button class="btn primary" id="b-start" style="font-size:17px;padding:12px 38px">🛫 ${t.start}</button>
    </div>`, true);
  const zone = p.querySelector('#level-zone');
  function renderLevels() {
    const mode = G.sel.mode;
    if (mode === 'route' || mode === 'race') {
      zone.innerHTML = `<h2 class="sec">🗺 ${t.map} · ${t.level}</h2>
        <div class="grid">${MAPS.map((mp, i) => `
          <div class="card ${G.sel.map === i ? 'sel' : ''}" data-map="${i}">
            <h3>${mapName(mp)}</h3><p>${save.lang === 'zh' ? mp.descZh : mp.descEn}</p>
          </div>`).join('')}</div>
        <div class="row">${[0,1,2,3,4,5].map(n => {
          const key = `${mode}-${G.sel.map}-${n}`;
          return `<button class="btn small ${G.sel.level === n ? 'sel' : ''}" data-level="${n}">
            ${n + 1} <span style="color:#ffd166">${starsStr(save.stars[key] || 0)}</span></button>`;
        }).join('')}</div>`;
    } else if (mode === 'stunt') {
      zone.innerHTML = `<h2 class="sec">🎪 ${t.trial}</h2><div class="row">${
        Array.from({ length: 12 }, (_, n) => `<button class="btn small ${G.sel.level === n ? 'sel' : ''}" data-level="${n}">
          ${n + 1} <span style="color:#ffd166">${starsStr(save.stars[`stunt-${n}`] || 0)}</span></button>`).join('')}</div>`;
    } else if (mode === 'rescue') {
      zone.innerHTML = `<h2 class="sec">🛟 ${t.rescue}</h2><div class="row">${
        Array.from({ length: 8 }, (_, n) => `<button class="btn small ${G.sel.level === n ? 'sel' : ''}" data-level="${n}">
          ${n + 1} <span style="color:#ffd166">${starsStr(save.stars[`rescue-${n}`] || 0)}</span></button>`).join('')}</div>`;
    } else if (mode === 'free') {
      zone.innerHTML = `<h2 class="sec">🗺 ${t.map}</h2>
        <div class="grid">${MAPS.map((mp, i) => `
          <div class="card ${G.sel.map === i ? 'sel' : ''}" data-map="${i}">
            <h3>${mapName(mp)}</h3><p>${save.lang === 'zh' ? mp.descZh : mp.descEn}</p>
          </div>`).join('')}</div>`;
    } else {
      const d = new Date();
      zone.innerHTML = `<div class="sub">📅 ${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()} · ${t.daily}</div>`;
    }
    zone.querySelectorAll('[data-map]').forEach(c => c.onclick = () => { G.sel.map = +c.dataset.map; renderLevels(); });
    zone.querySelectorAll('[data-level]').forEach(b => b.onclick = () => { G.sel.level = +b.dataset.level; renderLevels(); });
  }
  renderLevels();
  p.querySelectorAll('[data-mode]').forEach(c => c.onclick = () => {
    G.sel.mode = c.dataset.mode;
    if (G.sel.mode === 'stunt') G.sel.level = Math.min(G.sel.level, 11);
    if (G.sel.mode === 'rescue') G.sel.level = Math.min(G.sel.level, 7);
    if (G.sel.mode === 'route' || G.sel.mode === 'race') G.sel.level = Math.min(G.sel.level, 5);
    showModeSelect();
  });
  p.querySelector('#b-back').onclick = () => showTitle();
  p.querySelector('#b-plane').onclick = () => showHangar(true);
  p.querySelector('#b-start').onclick = () => {
    save.plane = G.sel.plane; save.map = G.sel.map; save.mode = G.sel.mode; save.level = G.sel.level;
    persist();
    startFlight(G.sel.mode, G.sel.map, G.sel.level);
  };
}

function drawRadar(cvEl, pl) {
  const c = cvEl.getContext('2d');
  const cx = 70, cy = 62, R = 48;
  const vals = [pl.speed / 120, pl.lift / 1.5, 1 - pl.stall / 34, pl.cargo / 900, 1 - pl.burn / 1.6, pl.wind];
  const labels = save.lang === 'zh' ? ['速度','升力','低失速','载重','省油','抗风'] : ['SPD','LIFT','STALL','CARGO','ECON','WIND'];
  c.clearRect(0, 0, 140, 124);
  for (let ring = 1; ring <= 3; ring++) {
    c.beginPath();
    for (let i = 0; i < 6; i++) {
      const a = -Math.PI / 2 + i * TAU / 6;
      const x = cx + Math.cos(a) * R * ring / 3, y = cy + Math.sin(a) * R * ring / 3;
      i === 0 ? c.moveTo(x, y) : c.lineTo(x, y);
    }
    c.closePath(); c.strokeStyle = 'rgba(140,190,255,0.35)'; c.stroke();
  }
  c.beginPath();
  vals.forEach((v, i) => {
    const a = -Math.PI / 2 + i * TAU / 6;
    const x = cx + Math.cos(a) * R * clamp(v, 0.06, 1), y = cy + Math.sin(a) * R * clamp(v, 0.06, 1);
    i === 0 ? c.moveTo(x, y) : c.lineTo(x, y);
  });
  c.closePath();
  c.fillStyle = 'rgba(255,179,92,0.4)'; c.fill();
  c.strokeStyle = '#ffb35c'; c.lineWidth = 2; c.stroke();
  c.fillStyle = '#bcd6f5'; c.font = '10px sans-serif'; c.textAlign = 'center';
  labels.forEach((lb, i) => {
    const a = -Math.PI / 2 + i * TAU / 6;
    c.fillText(lb, cx + Math.cos(a) * (R + 13), cy + Math.sin(a) * (R + 11) + 3);
  });
}

function showHangar(fromMode) {
  const t = T(), ts = totalStars();
  const cards = PLANES.map((pl, i) => {
    const locked = ts < pl.unlock;
    const skin = pl.skins[save.skin[pl.id] || 0];
    return `<div class="card ${G.sel.plane === i ? 'sel' : ''} ${locked ? 'locked' : ''}" data-plane="${i}">
      <h3>${locked ? '🔒 ' : ''}${planeName(pl)}</h3>
      <p>${locked ? t.needStars(pl.unlock) : (save.lang === 'zh' ? pl.descZh : pl.descEn)}</p>
      <p>⚡${Math.round(pl.speed * 3.6)} km/h · 🪶${pl.stall} m/s · 📦${pl.cargo} kg</p>
      <p><span style="display:inline-block;width:16px;height:10px;background:${skin[0]};border-radius:3px"></span>
         <span style="display:inline-block;width:16px;height:10px;background:${skin[1]};border-radius:3px"></span>
         <span style="display:inline-block;width:16px;height:10px;background:${skin[2]};border-radius:3px"></span></p>
    </div>`;
  }).join('');
  const pl = PLANES[G.sel.plane];
  const p = panel(`
    <h2 class="sec">🛩 ${t.hangar} · ⭐ ${ts}</h2>
    <div class="grid">${cards}</div>
    <div class="row" style="align-items:center">
      <canvas id="radar" width="140" height="124"></canvas>
      <div style="min-width:260px">
        <h3 style="font-size:19px">${planeName(pl)}</h3>
        <p style="color:#bcd6f5;line-height:1.7">${save.lang === 'zh' ? pl.descZh : pl.descEn}<br>
        ${t.speed} ${Math.round(pl.speed * 3.6)} km/h · ${save.lang === 'zh' ? '失速' : 'Stall'} ${pl.stall} m/s ·
        ${t.cargo} ${pl.cargo} kg · ${pl.water ? (save.lang === 'zh' ? '可水面降落 🌊' : 'Water landing 🌊') : ''}</p>
        <div class="row" style="justify-content:flex-start;margin-top:8px">
          <span>${t.skin}:</span>
          ${pl.skins.map((s, i) => `<button class="btn small ${(save.skin[pl.id] || 0) === i ? 'sel' : ''}" data-skin="${i}">
            <span style="display:inline-block;width:14px;height:10px;background:${s[0]};border-radius:3px"></span>
            <span style="display:inline-block;width:14px;height:10px;background:${s[1]};border-radius:3px"></span> ${i + 1}</button>`).join('')}
        </div>
      </div>
    </div>
    <div class="row" style="margin-top:12px"><button class="btn" id="b-back">← ${t.back}</button></div>
  `, true);
  drawRadar(p.querySelector('#radar'), pl);
  p.querySelectorAll('[data-plane]').forEach(c => c.onclick = () => {
    const i = +c.dataset.plane;
    if (ts < PLANES[i].unlock) { toast(`🔒 ${t.needStars(PLANES[i].unlock)}`); return; }
    G.sel.plane = i; save.plane = i; persist(); showHangar(fromMode);
  });
  p.querySelectorAll('[data-skin]').forEach(b => b.onclick = () => {
    save.skin[pl.id] = +b.dataset.skin; persist(); showHangar(fromMode);
  });
  p.querySelector('#b-back').onclick = () => fromMode ? showModeSelect() : showTitle();
}

function showMaps() {
  const t = T();
  const cards = MAPS.map((mp, i) => {
    const done = [0,1,2,3,4,5].reduce((a, n) => a + (save.stars[`route-${i}-${n}`] || 0), 0);
    return `<div class="card ${G.sel.map === i ? 'sel' : ''}" data-map="${i}">
      <h3>${mapName(mp)}</h3>
      <p>${save.lang === 'zh' ? mp.descZh : mp.descEn}</p>
      <p class="stars">${'★'.repeat(Math.min(18, done))}${done ? ` ${done}/18` : ''}</p>
      <p>🌬 ${mp.wind} m/s · ${mp.weather}</p>
    </div>`;
  }).join('');
  const p = panel(`
    <h2 class="sec">🗺 ${t.maps}</h2>
    <div class="grid">${cards}</div>
    <div class="row"><button class="btn" id="b-back">← ${t.back}</button>
    <button class="btn primary" id="b-go">🛫 ${t.fly}</button></div>`, true);
  p.querySelectorAll('[data-map]').forEach(c => c.onclick = () => { G.sel.map = +c.dataset.map; showMaps(); });
  p.querySelector('#b-back').onclick = () => showTitle();
  p.querySelector('#b-go').onclick = () => showModeSelect();
}

function showSettings() {
  const t = T(), s = save.settings;
  const p = panel(`
    <h2 class="sec">⚙ ${t.settings}</h2>
    <label class="set"><span>${t.sens}</span><input type="range" id="s-sens" min="0.4" max="1.8" step="0.05" value="${s.sens}"></label>
    <label class="set"><span>${t.invertY}</span><input type="checkbox" id="s-inv" ${s.invertY ? 'checked' : ''} style="width:20px;height:20px"></label>
    <label class="set"><span>${t.assist}</span><select id="s-assist">
      <option value="1" ${s.assist ? 'selected' : ''}>${t.assistOn}</option>
      <option value="0" ${!s.assist ? 'selected' : ''}>${t.assistOff}</option></select></label>
    <label class="set"><span>${t.quality}</span><select id="s-q">
      <option value="high" ${s.quality === 'high' ? 'selected' : ''}>${t.high}</option>
      <option value="med" ${s.quality === 'med' ? 'selected' : ''}>${t.med}</option>
      <option value="low" ${s.quality === 'low' ? 'selected' : ''}>${t.low}</option></select></label>
    <label class="set"><span>${t.volume}</span><input type="range" id="s-vol" min="0" max="1" step="0.05" value="${s.volume}"></label>
    <label class="set"><span>${t.language}</span><select id="s-lang">
      <option value="zh" ${save.lang === 'zh' ? 'selected' : ''}>中文</option>
      <option value="en" ${save.lang === 'en' ? 'selected' : ''}>English</option></select></label>
    <div class="row" style="margin-top:16px">
      <button class="btn" id="b-reset">🗑 ${t.resetSave}</button>
      <button class="btn primary" id="b-back">← ${t.back}</button>
    </div>`);
  p.querySelector('#s-sens').oninput = e => { s.sens = +e.target.value; persist(); };
  p.querySelector('#s-inv').onchange = e => { s.invertY = e.target.checked; persist(); };
  p.querySelector('#s-assist').onchange = e => { s.assist = e.target.value === '1'; persist(); };
  p.querySelector('#s-q').onchange = e => { s.quality = e.target.value; persist(); };
  p.querySelector('#s-vol').oninput = e => { s.volume = +e.target.value; sound.ensure(); sound.setVolume(s.volume); persist(); };
  p.querySelector('#s-lang').onchange = e => { save.lang = e.target.value; persist(); showSettings(); };
  let armed = false;
  p.querySelector('#b-reset').onclick = e => {
    if (!armed) { armed = true; e.target.textContent = '⚠ ' + t.confirmReset; return; }
    save = defaultSave(); persist(); G.sel = { plane: 0, map: 0, mode: 'route', level: 0 };
    showTitle();
  };
  p.querySelector('#b-back').onclick = () => showTitle();
}

function showStats() {
  const t = T(), s = save.stats;
  const rows = [
    [t.flights, s.flights], [t.totalTime, fmtTime(s.time)],
    [t.totalDist, (s.dist / 1000).toFixed(1) + ' km'], [t.totalRings, s.rings],
    [t.landings, s.landings], [t.crashes, s.crashes], [t.dropsHit, s.drops],
    [t.starsTotal, totalStars()], [t.bestRace, s.bestRace ? fmtTime(s.bestRace) : '—'],
    [t.achDone, `${Object.keys(save.ach).length} / ${ACHIEVEMENTS.length}`],
  ];
  const p = panel(`
    <h2 class="sec">📊 ${t.stats}</h2>
    <table>${rows.map(r => `<tr><td>${r[0]}</td><td style="text-align:right;font-weight:700">${r[1]}</td></tr>`).join('')}</table>
    <div class="row" style="margin-top:14px"><button class="btn" id="b-back">← ${t.back}</button></div>`);
  p.querySelector('#b-back').onclick = () => showTitle();
}

function showAchievements() {
  const t = T();
  const items = ACHIEVEMENTS.map(a => {
    const done = !!save.ach[a.id];
    return `<div class="ach ${done ? 'done' : ''}" style="${done ? '' : 'opacity:.55'}">
      <span class="ic">${done ? a.icon : '🔒'}</span>
      <span><b>${save.lang === 'zh' ? a.zh : a.en}</b>
      <small>${save.lang === 'zh' ? a.descZh : a.descEn}</small></span>
      <span style="margin-left:auto">${done ? '✅' : ''}</span></div>`;
  }).join('');
  const p = panel(`
    <h2 class="sec">🏆 ${t.achievements} · ${Object.keys(save.ach).length}/${ACHIEVEMENTS.length}</h2>
    <div>${items}</div>
    <div class="row" style="margin-top:14px"><button class="btn" id="b-back">← ${t.back}</button></div>`, true);
  p.querySelector('#b-back').onclick = () => showTitle();
}

function showTutorial() {
  const t = T(), zh = save.lang === 'zh';
  const rows = zh ? [
    ['起飞', '<span class="kbd">Shift</span> 加油门，速度超过失速速度后按 <span class="kbd">↓</span>/<span class="kbd">S</span> 拉杆离地，<span class="kbd">G</span> 收起落架'],
    ['俯仰 / 滚转', '<span class="kbd">↑↓←→</span> 或 <span class="kbd">W A S D</span>；滚转带转弯，坡度越大转弯越急'],
    ['油门 / 刹车', '<span class="kbd">Shift</span>/<span class="kbd">Ctrl</span> 油门，<span class="kbd">空格</span> 地面刹车'],
    ['襟翼 / 起落架', '<span class="kbd">F</span> 襟翼（低速升力↑阻力↑），<span class="kbd">G</span> 起落架'],
    ['空投', '<span class="kbd">B</span> 投下货物，预判风漂与抛物线，低速低空更准'],
    ['视角 / 暂停', '<span class="kbd">C</span> 追尾/座舱/俯瞰，<span class="kbd">P</span>/<span class="kbd">Esc</span> 暂停，<span class="kbd">R</span> 重开'],
    ['失速', '速度太低或迎角太大时升力崩塌：推杆低头、加油门、放襟翼恢复'],
    ['降落', '对准跑道/水面/冰面，下降率 <5 m/s、坡度放平、放下起落架，触地后刹车停稳'],
    ['天气', '侧风修正航向，乱流握稳杆，上升气流（热气柱）可免费爬升'],
    ['评分', '星级看穿环率、时间、货物完好与平稳度；解锁更多机型与涂装'],
  ] : [
    ['Takeoff', '<span class="kbd">Shift</span> throttle up; past stall speed pull <span class="kbd">↓</span>/<span class="kbd">S</span>, then <span class="kbd">G</span> gear up'],
    ['Pitch / Roll', '<span class="kbd">Arrows</span> or <span class="kbd">W A S D</span>; bank to turn — steeper bank, tighter turn'],
    ['Throttle / Brake', '<span class="kbd">Shift</span>/<span class="kbd">Ctrl</span> throttle, <span class="kbd">Space</span> ground brake'],
    ['Flaps / Gear', '<span class="kbd">F</span> flaps (more lift + drag), <span class="kbd">G</span> landing gear'],
    ['Cargo drop', '<span class="kbd">B</span> drops cargo; judge wind drift and arc — low & slow is accurate'],
    ['View / Pause', '<span class="kbd">C</span> chase/cockpit/overhead, <span class="kbd">P</span>/<span class="kbd">Esc</span> pause, <span class="kbd">R</span> restart'],
    ['Stall', 'Too slow or too much AoA collapses lift: push nose down, add power, drop flaps'],
    ['Landing', 'Line up on strip/water/ice, sink under 5 m/s, wings level, gear down, brake to a stop'],
    ['Weather', 'Crab into crosswinds, ride out turbulence, thermals give free climb'],
    ['Scoring', 'Stars reward rings, time, intact cargo and smoothness; unlock aircraft & liveries'],
  ];
  const p = panel(`
    <h2 class="sec">🎓 ${t.tutorial}</h2>
    <table>${rows.map(r => `<tr><td style="white-space:nowrap;font-weight:700;color:#ffd9a0">${r[0]}</td><td class="help">${r[1]}</td></tr>`).join('')}</table>
    <div class="row" style="margin-top:14px"><button class="btn" id="b-back">← ${t.back}</button>
    <button class="btn primary" id="b-go">🛫 ${t.fly}</button></div>`, true);
  p.querySelector('#b-back').onclick = () => showTitle();
  p.querySelector('#b-go').onclick = () => showModeSelect();
}

function showPause() {
  const t = T();
  G.screen = 'pause';
  sound.updateEngine(0, 0, false);
  const p = panel(`
    <h2 class="sec" style="text-align:center;font-size:26px">⏸ ${t.paused}</h2>
    <div class="sub">${save.lang === 'zh' ? G.mission.nameZh : G.mission.nameEn}</div>
    <div class="row" style="flex-direction:column;align-items:center;gap:10px">
      <button class="btn primary" id="b-resume" style="width:260px">▶ ${t.resume}</button>
      <button class="btn" id="b-restart" style="width:260px">↻ ${t.restart}</button>
      ${G.mission.mode === 'free' ? `<button class="btn" id="b-end" style="width:260px">🏁 ${t.endFlight}</button>` : ''}
      <button class="btn" id="b-quit" style="width:260px">🏠 ${t.quit}</button>
    </div>`);
  p.querySelector('#b-resume').onclick = () => { G.screen = 'fly'; ui.innerHTML = ''; };
  p.querySelector('#b-restart').onclick = () => startFlight(G.mission.mode, G.sel.map, G.sel.level);
  const endBtn = p.querySelector('#b-end');
  if (endBtn) endBtn.onclick = () => { G.screen = 'fly'; ui.innerHTML = ''; finishMission(true, 'ended'); };
  p.querySelector('#b-quit').onclick = () => { G.world = null; showTitle(); };
}

function showResults() {
  const t = T(), m = G.mission, r = m.result;
  if (!r) return;
  G.screen = 'results';
  const title = r.success ? `🎉 ${t.complete}` : (G.p.crashed ? `💥 ${t.crashed}` : `🌧 ${t.failed}`);
  const rows = [
    [t.time, fmtTime(r.time) + (m.par && m.mode !== 'stunt' ? ` / ${t.par} ${fmtTime(m.par)}` : '')],
    ...(m.rings.length ? [[t.rings, `${m.ringsHit}/${m.rings.length}`]] : []),
    [t.cargo, `${Math.round(m.cargo)}%`],
    [t.fuel, `${Math.round(G.p.fuel)}%`],
    ...(m.bestCombo > 1 ? [[t.combo, `x${m.bestCombo}`]] : []),
    ...(m.mode === 'free' ? [[t.collected, m.collected]] : []),
  ];
  const p = panel(`
    <h2 class="sec" style="text-align:center;font-size:28px">${title}</h2>
    <div class="sub">${save.lang === 'zh' ? m.nameZh : m.nameEn} · ${planeName(G.plane)}</div>
    <div class="stars-big">${starsStr(r.stars)}</div>
    <div class="big-score">${r.score.toLocaleString()}</div>
    ${m.newBest ? `<div class="sub" style="color:#ffd166">🏆 ${t.newBest}</div>` : ''}
    <table>${rows.map(x => `<tr><td>${x[0]}</td><td style="text-align:right;font-weight:700">${x[1]}</td></tr>`).join('')}</table>
    <div class="row" style="margin-top:16px">
      <button class="btn" id="b-menu">🏠 ${t.menu}</button>
      <button class="btn" id="b-retry">↻ ${t.retry}</button>
      <button class="btn primary" id="b-next">${t.next} →</button>
    </div>`);
  p.querySelector('#b-menu').onclick = () => { G.world = null; showTitle(); };
  p.querySelector('#b-retry').onclick = () => startFlight(m.mode, G.sel.map, G.sel.level);
  p.querySelector('#b-next').onclick = () => {
    if (m.mode === 'route' || m.mode === 'race') {
      if (G.sel.level < 5) G.sel.level++;
      else { G.sel.level = 0; G.sel.map = (G.sel.map + 1) % 8; }
    } else if (m.mode === 'stunt') G.sel.level = (G.sel.level + 1) % 12;
    else if (m.mode === 'rescue') G.sel.level = (G.sel.level + 1) % 8;
    startFlight(m.mode, G.sel.map, G.sel.level);
  };
}

// ---------------- input ----------------
window.addEventListener('keydown', e => {
  if (['ArrowUp','ArrowDown','ArrowLeft','ArrowRight','Space'].includes(e.code)) e.preventDefault();
  if (e.repeat) { G.keys[e.code] = true; return; }
  G.keys[e.code] = true;
  sound.ensure();
  if (G.screen === 'fly') {
    if (e.code === 'KeyP' || e.code === 'Escape') showPause();
    else if (e.code === 'KeyR') startFlight(G.mission.mode, G.sel.map, G.sel.level);
    else if (e.code === 'KeyC') { G.view = (G.view + 1) % 3; showMsg([T().viewChase, T().viewCockpit, T().viewTop][G.view], 1100); }
    else if (e.code === 'KeyF') { G.p.flaps = (G.p.flaps + 1) % 3; showMsg(`${T().flaps} ${G.p.flaps}`, 900); }
    else if (e.code === 'KeyG') { G.p.gear = !G.p.gear; showMsg(`${T().gear} ${G.p.gear ? '▼' : '▲'}`, 900); }
    else if (e.code === 'KeyB' || e.code === 'KeyX') dropCargo();
  } else if (G.screen === 'pause' && (e.code === 'KeyP' || e.code === 'Escape')) {
    G.screen = 'fly'; ui.innerHTML = '';
  }
});
window.addEventListener('keyup', e => { G.keys[e.code] = false; });
let dragStart = null;
cv.addEventListener('pointerdown', e => { dragStart = { x: e.clientX, y: e.clientY }; sound.ensure(); });
window.addEventListener('pointermove', e => {
  if (!dragStart) return;
  G.mouseDrag = { dx: e.clientX - dragStart.x, dy: e.clientY - dragStart.y };
});
window.addEventListener('pointerup', () => { dragStart = null; G.mouseDrag = null; });
cv.addEventListener('touchstart', e => { sound.ensure(); }, { passive: true });

// ---------------- main loop ----------------
let lastTs = performance.now(), accum = 0;
const STEP = 1 / 60;
function frame(ts) {
  requestAnimationFrame(frame);
  let dt = Math.min(0.1, (ts - lastTs) / 1000);
  lastTs = ts;
  if (G.screen === 'fly') {
    accum += dt;
    let guard = 0;
    while (accum >= STEP && guard++ < 6) { stepPhysics(STEP); accum -= STEP; }
    if (G.msgT > 0) G.msgT -= dt;
    // particles
    for (const pt of G.particles) {
      pt.life -= dt; pt.x += pt.vx * dt; pt.y += pt.vy * dt; pt.z += pt.vz * dt;
      pt.vy -= 3.5 * dt;
    }
    G.particles = G.particles.filter(pt => pt.life > 0);
    // clouds drift
    if (G.world) for (const c of G.world.clouds) {
      c.x += c.drift * dt;
      if (c.x > 5200) c.x = -5200;
    }
    G.shake = Math.max(0, G.shake - dt * 1.8);
  } else if (G.screen === 'title' && G.p) {
    // gentle scenic drift behind title
    G.time += dt;
    G.p.heading += Math.sin(G.time * 0.11) * dt * 0.05;
    G.p.x += Math.sin(G.p.heading) * G.p.speed * dt;
    G.p.z += Math.cos(G.p.heading) * G.p.speed * dt;
    G.p.y = 210 + Math.sin(G.time * 0.4) * 14;
    G.p.roll = Math.sin(G.time * 0.23) * 0.22;
    if (Math.hypot(G.p.x, G.p.z - 1700) > 3600) { G.p.x = 0; G.p.z = 500; }
    if (G.world) for (const c of G.world.clouds) { c.x += c.drift * dt; if (c.x > 5200) c.x = -5200; }
  }
  render(dt);
}
function render(dt) {
  ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
  if (!G.world || !G.p) { ctx.fillStyle = '#0b1626'; ctx.fillRect(0, 0, W, H); return; }
  if (G.shake > 0.01) {
    ctx.translate((Math.random() - 0.5) * G.shake * 15, (Math.random() - 0.5) * G.shake * 11);
  }
  const map = G.world.map;
  drawSky(map, G.time);
  const project = makeProjector();
  drawClouds(project, false);
  drawTerrain(project);
  drawObstacles(project);
  drawObjectives(project);
  drawOwnPlane();
  drawClouds(project, true);
  if (G.screen === 'fly' || G.screen === 'pause' || G.screen === 'results') drawWeatherFx(dt);
  if (G.screen === 'fly' || G.screen === 'pause') drawHUD();
  // vignette
  const vg = ctx.createRadialGradient(W / 2, H / 2, H * 0.42, W / 2, H / 2, H * 0.95);
  vg.addColorStop(0, 'rgba(0,0,0,0)'); vg.addColorStop(1, 'rgba(4,10,20,0.34)');
  ctx.fillStyle = vg; ctx.fillRect(0, 0, W, H);
}

// ---------------- screenshot presets (?shot=1..4) ----------------
function applyShot(n) {
  const presets = {
    1: { mode: 'route', map: 0, level: 2, plane: 0, ringIdx: 2, back: 330, altOff: 6, speed: 44, roll: 0.16, throttle: 0.72, fuel: 76 },
    2: { mode: 'route', map: 6, level: 4, plane: 8, ringIdx: 3, back: 300, altOff: -14, speed: 52, roll: -0.3, throttle: 0.85, fuel: 54 },
    3: { mode: 'route', map: 0, level: 0, plane: 3, hangar: true },
    4: { mode: 'route', map: 7, level: 1, plane: 9, landing: true, speed: 30, throttle: 0.34, fuel: 41 },
  };
  const pr = presets[n] || presets[1];
  G.sel.plane = pr.plane; G.sel.map = pr.map; G.sel.mode = pr.mode; G.sel.level = pr.level;
  if (pr.hangar) {
    // title backdrop + hangar panel: shows fleet codex + content volume
    save.stars = save.stars || {};
    G.world = null; showTitle(); showHangar(false);
    return;
  }
  startFlight(pr.mode, pr.map, pr.level, { airborne: true });
  const m = G.mission, p = G.p;
  if (pr.landing) {
    const dest = G.world.dest;
    p.x = dest.x - Math.sin(dest.heading) * 520;
    p.z = dest.z - Math.cos(dest.heading) * 520;
    p.y = dest.alt + 62;
    p.heading = dest.heading; p.pitch = -0.09; p.roll = 0.05;
    p.speed = pr.speed; p.throttle = pr.throttle; p.gear = true; p.flaps = 2; p.fuel = pr.fuel;
    m.ringIdx = m.rings.length; m.ringsHit = m.rings.length; m.score = m.rings.length * 500;
    m.rings.forEach(r => r.hit = true);
    G.time = 96;
  } else {
    m.ringIdx = pr.ringIdx; m.ringsHit = pr.ringIdx; m.score = pr.ringIdx * 500;
    m.rings.forEach((r, i) => { if (i < pr.ringIdx) r.hit = true; });
    const r = m.rings[pr.ringIdx];
    p.x = r.x - Math.sin(r.heading) * pr.back;
    p.z = r.z - Math.cos(r.heading) * pr.back;
    p.y = r.y + pr.altOff;
    p.heading = r.heading; p.pitch = 0.03; p.roll = pr.roll;
    p.speed = pr.speed; p.throttle = pr.throttle; p.gear = false; p.flaps = 0; p.fuel = pr.fuel;
    G.time = 74;
  }
  G.msg = ''; G.msgT = 0;
  // freeze a few particles for life
  spawnParticles(p.x, p.y - 4, p.z, 10, '#ffe9a8', 5);
}

// ---------------- boot ----------------
const params = new URLSearchParams(location.search);
const shot = params.get('shot');
if (shot) applyShot(parseInt(shot, 10) || 1);
else showTitle();
requestAnimationFrame(frame);

// Test hooks (used by headless verification; harmless in play)
window.__skyward = {
  G, save: () => save, startFlight, stepPhysics, buildMission, PLANES, MAPS,
  setKeys: (k) => { G.keys = k; },
  autopilotStep: (dt) => {
    // simple proportional autopilot toward current target, for verification
    const p = G.p;
    let tgt = currentTarget();
    if (!p || !tgt) return;
    // landing approach profile when heading for the destination strip
    const m = G.mission;
    const landing = !p.onGround && m.ringIdx >= m.rings.length
      && (m.mode === 'route' || m.mode === 'daily' || m.mode === 'race' || m.mode === 'rescue');
    if (landing) {
      const d = G.world.dest;
      const dist0 = Math.hypot(d.x - p.x, d.z - p.z);
      // approach gate 950 m before the strip; go there first if high/misaligned
      const gate = { x: d.x - Math.sin(d.heading) * 950, z: d.z - Math.cos(d.heading) * 950, y: d.alt + 108 };
      const gateDist = Math.hypot(gate.x - p.x, gate.z - p.z);
      const aligned = Math.abs(angNorm(d.heading - p.heading)) < 0.5;
      if ((gateDist > 300 && !aligned) || (dist0 < 800 && p.y > d.alt + 130 && gateDist > 260)) {
        tgt = gate;
      } else {
        tgt = { x: d.x, z: d.z, y: d.alt + (dist0 > 850 ? 95 : dist0 > 380 ? 42 : 7) };
      }
      p.gear = true; p.flaps = dist0 < 1400 ? 2 : 1;
    }
    const bearing = Math.atan2(tgt.x - p.x, tgt.z - p.z);
    const rel = angNorm(bearing - p.heading);
    G.keys = {};
    // proportional bank: tap aileron to hold a target bank angle
    const targetRoll = clamp(rel * 1.5, -0.72, 0.72);
    if (p.roll < targetRoll - 0.07) G.keys.ArrowRight = true;
    if (p.roll > targetRoll + 0.07) G.keys.ArrowLeft = true;
    const dy = tgt.y - p.y;
    const dist = Math.hypot(tgt.x - p.x, tgt.z - p.z);
    if (p.onGround && m.ringIdx >= m.rings.length && G.time > 20) {
      G.keys = { Space: true }; p.throttle = 0; // rollout after landing
    } else if (p.onGround) { G.keys.ShiftLeft = true; p.flaps = 1;
      if (p.speed > G.plane.stall * 1.55 && p.pitch < 0.16) G.keys.ArrowDown = true; }
    else {
      if (p.y > G.world.groundAlt(p.x, p.z) + 55 && G.mission.ringIdx < G.mission.rings.length) {
        p.gear = false; if (p.speed > G.plane.stall * 2) p.flaps = 0;
      }
      const cruise = G.plane.stall * (landing ? 1.72 : 2.3);
      p.throttle = clamp(0.34 + (cruise - p.speed) / 42 + Math.max(0, dy) / 900, 0.05, 1);
      if (landing && dist < 420 && p.y < G.world.dest.alt + 26) p.throttle = Math.min(p.throttle, 0.16);
      let targetPitch = clamp(Math.atan2(dy, Math.max(160, dist)) * (landing ? 2.3 : 1.15), landing ? -0.25 : -0.3, 0.34);
      const agl = p.y - G.world.surface(p.x, p.z).alt;
      if (landing && agl < 30) { // flare
        targetPitch = 0.07;
        p.throttle = clamp(0.34 + (G.plane.stall * 1.62 - p.speed) / 60, 0.1, 0.7);
      }
      if (p.pitch < targetPitch - 0.035) G.keys.ArrowDown = true;
      if (p.pitch > targetPitch + 0.035) G.keys.ArrowUp = true;
      if (p.speed < G.plane.stall * 1.45) { G.keys.ArrowUp = true; G.keys.ArrowDown = false; p.throttle = 1; }
      // terrain avoidance: climb if ground is close ahead
      const ahead = G.world.groundAlt(p.x + Math.sin(p.heading) * 260, p.z + Math.cos(p.heading) * 260);
      if (p.y < ahead + 65 && dist > 500) { G.keys.ArrowDown = true; G.keys.ArrowUp = false; p.throttle = 1; }
    }
    stepPhysics(dt);
  },
};

// Deterministic scatter: pine trees on green maps, rocks elsewhere.
function drawTrees(project) {
  const w = G.world, p = G.p, map = w.map;
  if (map.id === 'desert' || map.id === 'aurora') return;
  const cell = 210, range = 2100;
  const gx0 = Math.floor((p.x - range) / cell), gx1 = Math.floor((p.x + range) / cell);
  const gz0 = Math.floor((p.z - range) / cell), gz1 = Math.floor((p.z + range) / cell);
  const items = [];
  for (let gx = gx0; gx <= gx1; gx++) {
    for (let gz = gz0; gz <= gz1; gz++) {
      const h = hashStr(`${map.id}:${gx}:${gz}`);
      if (h % 100 > 52) continue;
      const rng = mulberry(h);
      const x = gx * cell + rng() * cell, z = gz * cell + rng() * cell;
      const alt = w.terrainRaw(x, z);
      if (alt < 3 || alt > map.amp * 0.72) continue;
      if (Math.hypot(x - w.runway.x, z - w.runway.z) < 300) continue;
      if (Math.hypot(x - w.dest.x, z - w.dest.z) < 300) continue;
      const d = Math.hypot(x - p.x, z - p.z);
      if (d > range) continue;
      items.push({ x, z, alt, d, s: 0.8 + rng() * 0.9, tone: rng() });
    }
  }
  items.sort((a, b) => b.d - a.d);
  for (const it of items) {
    const base = project(it.x, it.alt, it.z);
    if (!base || base.x < -40 || base.x > W + 40) continue;
    const th = clamp(base.s * 13 * it.s, 1.5, 64);
    const tw = th * 0.42;
    ctx.fillStyle = 'rgba(20,34,24,0.35)';
    ctx.beginPath(); ctx.ellipse(base.x + tw * 0.5, base.y, tw * 0.9, th * 0.09, 0, 0, TAU); ctx.fill();
    ctx.fillStyle = '#5a4030';
    ctx.fillRect(base.x - th * 0.035, base.y - th * 0.22, th * 0.07, th * 0.22);
    const greens = map.id === 'volcano' ? ['#3d4a3a', '#4a5a42'] : map.id === 'snow' ? ['#2e5a4c', '#3a6b5a']
      : map.id === 'harbor' ? ['#1e4636', '#26543f'] : ['#2c6b3c', '#3a8549'];
    ctx.fillStyle = greens[it.tone > 0.5 ? 1 : 0];
    for (let layer = 0; layer < 3; layer++) {
      const ly = base.y - th * (0.18 + layer * 0.26);
      const lw = tw * (1 - layer * 0.26);
      ctx.beginPath();
      ctx.moveTo(base.x - lw, ly);
      ctx.lineTo(base.x, ly - th * 0.42);
      ctx.lineTo(base.x + lw, ly);
      ctx.closePath(); ctx.fill();
    }
    if (map.id === 'snow') {
      ctx.fillStyle = 'rgba(255,255,255,0.85)';
      ctx.beginPath();
      ctx.moveTo(base.x - tw * 0.2, base.y - th * 0.82);
      ctx.lineTo(base.x, base.y - th * 1.02);
      ctx.lineTo(base.x + tw * 0.2, base.y - th * 0.82);
      ctx.closePath(); ctx.fill();
    }
  }
}
