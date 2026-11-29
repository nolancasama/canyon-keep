import { CONFIG } from '../config.js';
import { ZOMBIE_MAP, ZOMBIE_SIZE } from '../data/zombie/map.js';

export const TILE = 20;
export const VIEW = { width: 1280, height: 800 };
const ZS = 1.4; // zombie sprite scale: readable at 1x on a scaled-down canvas
const WORLD = ZOMBIE_SIZE * TILE, N = ZOMBIE_SIZE * ZOMBIE_SIZE, TAU = Math.PI * 2;
const hash = (x, y, seed = 0) => {
  const a = Math.sin(x * 127.1 + y * 311.7 + seed * 19.9) * 43758.5453;
  return a - Math.floor(a);
};
const surface = () => { const c = document.createElement('canvas'); c.width = c.height = WORLD; return c; };
const circle = (c, x, y, r, color) => { c.fillStyle = color; c.beginPath(); c.arc(x, y, r, 0, TAU); c.fill(); };
const line = (c, x, y, a, b, color, width = 1) => {
  c.strokeStyle = color; c.lineWidth = width; c.beginPath(); c.moveTo(x, y); c.lineTo(a, b); c.stroke();
};
const nodeX = n => ((n % N) % ZOMBIE_SIZE + .5) * TILE;
const nodeY = n => (Math.floor((n % N) / ZOMBIE_SIZE) + .5) * TILE;

function terrain() {
  const canvas = surface(), c = canvas.getContext('2d');
  for (let y = 0; y < ZOMBIE_SIZE; y++) for (let x = 0; x < ZOMBIE_SIZE; x++) {
    const px = x * TILE, py = y * TILE, n = hash(x, y), g = ZOMBIE_MAP.map[y][x];
    const v = Math.round(n * 10);
    c.fillStyle = `rgb(${76 + v},${88 + v},${62 + v})`; c.fillRect(px, py, TILE, TILE);
    for (let i = 0; i < 3; i++) {
      c.fillStyle = i === 0 ? '#a9af7950' : '#2e432f45';
      c.fillRect(px + hash(x, y, i + 1) * 18, py + hash(x, y, i + 5) * 18, 2.5, 1);
    }
    if (g === '#') {
      circle(c, px + 11, py + 13, 10, '#23312c70');
      c.fillStyle = '#696e63'; c.beginPath(); c.moveTo(px + 1, py + 14); c.lineTo(px + 5, py + 3);
      c.lineTo(px + 13, py + 1); c.lineTo(px + 19, py + 10); c.lineTo(px + 15, py + 18); c.closePath(); c.fill();
      line(c, px + 5, py + 4, px + 12, py + 2, '#a2a58a', 2);
      line(c, px + 10, py + 4, px + 14, py + 13, '#4b5149', 1.5);
    } else if (g === 'T') {
      circle(c, px + 12, py + 14, 10, '#1e302b80');
      circle(c, px + 9, py + 9, 9, '#2f4939'); circle(c, px + 6, py + 6, 5, '#456447');
      circle(c, px + 14, py + 9, 5, '#3a583e'); circle(c, px + 6, py + 4, 2, '#7d93604d');
    }
  }
  // Quiet survey grid: construction remains legible without dominating the plain.
  c.strokeStyle = '#d7d0a509'; c.lineWidth = 1; c.beginPath();
  for (let i = 0; i <= ZOMBIE_SIZE; i++) { c.moveTo(i * TILE, 0); c.lineTo(i * TILE, WORLD); c.moveTo(0, i * TILE); c.lineTo(WORLD, i * TILE); }
  c.stroke(); c.strokeStyle = '#b8a97d80'; c.lineWidth = 3; c.strokeRect(1.5, 1.5, WORLD - 3, WORLD - 3);
  return canvas;
}

/** Presentation reads only the frozen Zombie Siege observation contract. */
export class ZombieRenderer {
  constructor(canvas) {
    this.canvas = canvas; this.terrain = terrain(); this.coverage = surface(); this.coverageSource = null;
    this.time = 0; this.cooldowns = new Map(); this.shots = [];
  }

  draw(state, ui, dt = 0) {
    if (!state.zombie) return;
    const view = this.canvas, c = view.getContext('2d'), z = state.zombie, cam = ui.camera;
    if (view.width !== VIEW.width || view.height !== VIEW.height) { view.width = VIEW.width; view.height = VIEW.height; }
    this.time += dt;
    c.setTransform(1, 0, 0, 1, 0, 0); c.fillStyle = '#182723'; c.fillRect(0, 0, view.width, view.height);
    // The interface uses precisely the inverse of this transform for all hits.
    c.setTransform(cam.zoom, 0, 0, cam.zoom, -cam.x * cam.zoom, -cam.y * cam.zoom);
    c.imageSmoothingEnabled = true; c.drawImage(this.terrain, 0, 0);
    if (state.phase === 'prep' && ui.coverageVisible && ui.coverageData) {
      this.cacheCoverage(ui.coverageData); c.drawImage(this.coverage, 0, 0);
    }
    this.corpses(c, ui.observation?.corpses ?? z.corpses);
    for (const s of z.structures) this.wall(c, s, ui);
    this.keep(c, z.keep);
    this.ramps(c, ui.observation?.ramps);
    if (state.phase === 'prep') this.entries(c, ui.observation?.entries ?? z.entries, ui.blockedEntries);
    this.selectedRanges(c, state, ui);
    this.zombies(c, z.zombies);
    for (const a of z.archers) if (a.hp > 0) this.archer(c, a, ui.selectedIds?.has(a.id));
    this.arrows(c, state);
    this.keepLabels(c, z.keep, z.archers, z.zombies);
    this.preview(c, ui);
    if (ui.hover) {
      c.strokeStyle = '#f8edbf8a'; c.lineWidth = 1 / cam.zoom;
      c.strokeRect(ui.hover.x * TILE + .5, ui.hover.y * TILE + .5, TILE - 1, TILE - 1);
    }
    c.setTransform(1, 0, 0, 1, 0, 0);
    if (state.phase === 'siege' && state.speed === 0) {
      c.fillStyle = '#17252260'; c.fillRect(0, 0, view.width, view.height);
      this.label(c, 'PAUSED', view.width / 2, 42, '#f5e5b7', '600 20px system-ui');
    }
    if (state.phase === 'prep' && ui.coverageVisible) this.legend(c);
    if (ui.toast && ui.toast.until > performance.now()) {
      const x = Math.max(150, Math.min(view.width - 150, ((ui.toast.x + .5) * TILE - cam.x) * cam.zoom));
      const y = Math.max(45, Math.min(view.height - 30, ((ui.toast.y + .5) * TILE - cam.y) * cam.zoom - 30));
      c.font = '600 13px system-ui'; const w = c.measureText(ui.toast.text).width + 24;
      c.fillStyle = '#221e1bf2'; c.fillRect(x - w / 2, y - 18, w, 30);
      c.strokeStyle = '#da8c63'; c.strokeRect(x - w / 2, y - 18, w, 30);
      this.label(c, ui.toast.text, x, y + 2, '#ffd5ac', '600 13px system-ui');
    }
  }

  cacheCoverage(data) {
    if (this.coverageSource === data) return;
    this.coverageSource = data;
    const c = this.coverage.getContext('2d'); c.clearRect(0, 0, WORLD, WORLD);
    const colors = ['#14231d32', '#308ea377', '#3dc6bf99', '#acf0d7b8'];
    for (let n = 0; n < N; n++) {
      if (ZOMBIE_MAP.map[Math.floor(n / ZOMBIE_SIZE)][n % ZOMBIE_SIZE] === '.') {
        c.fillStyle = colors[Math.min(3, data.counts[n])]; c.fillRect((n % ZOMBIE_SIZE) * TILE, Math.floor(n / ZOMBIE_SIZE) * TILE, TILE, TILE);
      }
    }
    for (const route of data.routes) {
      c.fillStyle = '#e46e508f';
      for (const n of route.uncovered) c.fillRect((n % ZOMBIE_SIZE) * TILE + 1, Math.floor(n / ZOMBIE_SIZE) * TILE + 1, TILE - 2, TILE - 2);
      if (!route.points.length) continue;
      c.lineWidth = 5; c.strokeStyle = '#162522ba'; c.beginPath();
      c.moveTo(route.points[0].x * TILE, route.points[0].y * TILE);
      for (let i = 1; i < route.points.length; i++) c.lineTo(route.points[i].x * TILE, route.points[i].y * TILE);
      c.stroke(); c.strokeStyle = '#ffe0a0'; c.lineWidth = 1.6; c.setLineDash([5, 4]); c.stroke(); c.setLineDash([]);
    }
  }

  wall(c, s, ui) {
    const x = s.x * TILE, y = s.y * TILE;
    if (s.rubble || s.destroyed || s.hp <= 0) {
      c.fillStyle = s.rubble ? '#343d38' : '#56574a'; c.fillRect(x + 1, y + 3, 18, 16);
      for (let i = 0; i < 5; i++) { c.fillStyle = i % 2 ? '#747465' : '#92907a'; c.fillRect(x + 2 + (i * 7 % 14), y + 4 + (i * 5 % 12), 6, 5); }
      if (s.rubble) { line(c, x + 3, y + 4, x + 17, y + 17, '#e9ab67', 2); line(c, x + 17, y + 4, x + 3, y + 17, '#e9ab67', 2); }
      return;
    }
    const component = ui.observation?.battlementComponents[s.y * ZOMBIE_SIZE + s.x];
    const compromised = component >= 0 && ui.observation?.compromisedComponents.includes(component);
    c.fillStyle = '#18231c80'; c.fillRect(x + 3, y + 5, TILE, TILE);
    c.fillStyle = '#626c62'; c.fillRect(x, y + 4, TILE, 16);
    line(c, x, y + 14, x + TILE, y + 14, '#39493e'); line(c, x + 10, y + 14, x + 10, y + 19, '#39493e');
    c.fillStyle = compromised ? '#a35950' : s.type === 'connector' ? '#a1956b' : '#b6b398'; c.fillRect(x, y + 1, TILE, 11);
    c.strokeStyle = '#4b564b'; c.lineWidth = 1; c.strokeRect(x + .5, y + 1.5, 19, 11);
    c.fillStyle = compromised ? '#f1937b' : '#e0d5ad';
    for (let i = 0; i < 4; i++) c.fillRect(x + i * 5, y, 3.5, 4);
    if (s.type === 'stairs') {
      c.fillStyle = '#475f5d'; c.fillRect(x + 3, y + 3, 14, 14);
      for (let i = 0; i < 5; i++) line(c, x + 4, y + 4 + i * 2.7, x + 16, y + 4 + i * 2.7, '#b5e2d2', 1.2);
    }
    if (s.type === 'connector') {
      c.fillStyle = '#433d30'; c.fillRect(x + 7, y + 1, 6, 17);
      for (let i = 0; i < 4; i++) line(c, x + 7, y + 3 + i * 4, x + 13, y + 6 + i * 4, '#e3b35e', 2);
    }
    if (s.hp < s.maxHp) { c.fillStyle = '#242e26'; c.fillRect(x + 2, y + 20, 16, 2); c.fillStyle = '#e5a479'; c.fillRect(x + 2, y + 20, 16 * s.hp / s.maxHp, 2); }
    if (s.id === ui.selectedConnectorId) { c.strokeStyle = '#ffce70'; c.lineWidth = 2; c.strokeRect(x - 2, y - 2, 24, 24); }
    if (s.fuse != null) {
      const a = this.time * 30; circle(c, x + 10, y - 3, 3 + Math.sin(a), '#ffe9a0');
      for (let i = 0; i < 5; i++) { const angle = a + i * TAU / 5; line(c, x + 10 + Math.cos(angle) * 4, y - 3 + Math.sin(angle) * 4, x + 10 + Math.cos(angle) * 10, y - 3 + Math.sin(angle) * 10, '#ffac4e', 1.5); }
    }
  }

  keep(c, k) {
    const x = k.x * TILE, y = k.y * TILE, w = k.w * TILE, h = k.h * TILE;
    c.fillStyle = '#16221b80'; c.fillRect(x + 5, y + 8, w + 2, h + 2);
    c.fillStyle = '#69776c'; c.fillRect(x, y + 6, w, h - 3);
    c.fillStyle = '#a1ab94'; c.fillRect(x, y, w, h - 7);
    c.strokeStyle = '#d1d4b3'; c.lineWidth = 2; c.strokeRect(x + 5, y + 5, w - 10, h - 17);
    c.fillStyle = '#536b63'; c.fillRect(x + 9, y + 9, w - 18, h - 25);
    c.fillStyle = '#d5cfaa';
    for (let i = 0; i < 6; i++) { c.fillRect(x + i * 10, y - 2, 6, 6); c.fillRect(x + i * 10, y + h - 9, 6, 5); }
    c.fillStyle = '#263c35'; c.fillRect(x + w / 2 - 6, y + h - 10, 12, 13);
  }

  // Drawn after archers so roof defenders never cover the keep's status.
  keepLabels(c, k, archers, zombies) {
    const x = k.x * TILE, y = k.y * TILE, w = k.w * TILE, h = k.h * TILE;
    let occupants = 0, hostile = 0;
    for (const a of archers) if (a.hp > 0 && a.layer === 1 && a.x >= k.x && a.x < k.x + k.w && a.y >= k.y && a.y < k.y + k.h) occupants++;
    for (const a of zombies) if (a.hp > 0 && a.layer === 1 && a.x >= k.x && a.x < k.x + k.w && a.y >= k.y && a.y < k.y + k.h) hostile++;
    c.fillStyle = '#182d26ed'; c.fillRect(x - 8, y - 25, w + 16, 17);
    this.label(c, `KEEP  ${Math.ceil(k.hp)} / ${k.maxHp}`, x + w / 2, y - 13, '#f5e6b9', 'bold 9px system-ui');
    c.fillStyle = '#293d31'; c.fillRect(x - 8, y - 8, w + 16, 3);
    c.fillStyle = k.hp / k.maxHp > .4 ? '#a5d0a1' : '#eb8467'; c.fillRect(x - 8, y - 8, (w + 16) * Math.max(0, k.hp / k.maxHp), 3);
    c.fillStyle = '#182d26eb'; c.fillRect(x - 7, y + h + 5, w + 14, 14);
    this.label(c, `ROOF ${occupants}/${CONFIG.zombie.roofCapacity}${hostile ? `  ! ${hostile}` : ''}`, x + w / 2, y + h + 15, hostile ? '#ffac8b' : '#c6e6d8', 'bold 9px system-ui');
  }

  corpses(c, counts) {
    if (!counts) return;
    for (let n = 0; n < N; n++) if (counts[n]) {
      const count = counts[n], x = nodeX(n), y = nodeY(n), size = Math.min(10, 3 + Math.sqrt(count) * 1.35);
      c.fillStyle = count >= CONFIG.zombie.rampAt ? '#2d3029e8' : '#423e30c9'; c.beginPath(); c.ellipse(x, y + 2, size, size * .6, -.2, 0, TAU); c.fill();
      c.strokeStyle = count >= CONFIG.zombie.rampAt ? '#97916c' : '#77765b'; c.lineWidth = 1.6;
      c.beginPath(); c.moveTo(x - size * .6, y + 1); c.lineTo(x - 1, y - size * .3); c.lineTo(x + size * .5, y); c.stroke();
      if (count >= 4) { circle(c, x - size * .3, y - 1, 1.7, '#84835b'); circle(c, x + size * .35, y + 1, 1.7, '#666e4d'); }
    }
  }

  ramps(c, ramps) {
    if (!ramps) return;
    for (const r of ramps) {
      const x = nodeX(r.ground), y = nodeY(r.ground), wx = nodeX(r.wall), wy = nodeY(r.wall);
      const dx = (wx - x) / TILE, dy = (wy - y) / TILE, sx = -dy * 6, sy = dx * 6;
      c.fillStyle = '#b1a076b8'; c.beginPath(); c.moveTo(x + sx, y + sy); c.lineTo(x - sx, y - sy); c.lineTo(wx, wy - 2); c.closePath(); c.fill();
      line(c, x, y, wx, wy - 2, '#f2d28b', 1.5);
      line(c, x + dx * 5 + sx * .55, y + dy * 5 + sy * .55, x + dx * 5 - sx * .55, y + dy * 5 - sy * .55, '#4c4e35', 2);
    }
  }

  entries(c, entries, blocked = []) {
    for (const e of entries) {
      const x = (e.x + .5) * TILE, y = (e.y + .5) * TILE, danger = blocked.includes(e.id);
      circle(c, x, y, 13 + Math.sin(this.time * 3) * 1.5, danger ? '#e8755a44' : '#e0ba7044');
      c.strokeStyle = danger ? '#ff9877' : '#ecd399'; c.lineWidth = danger ? 3 : 1.8; c.beginPath(); c.arc(x, y, 9, 0, TAU); c.stroke();
      this.label(c, danger ? '!' : '▼', x, y + 4, danger ? '#ffd3b4' : '#ffe6ac', 'bold 12px system-ui');
      const lx = Math.max(77, Math.min(WORLD - 77, x)), ly = e.edge === 'south' ? y - 22 : y + 30;
      c.fillStyle = '#1b2b23ed'; c.fillRect(lx - 73, ly - 11, 146, 17);
      this.label(c, danger ? 'BLOCKED · OPEN A ROUTE' : e.name.toUpperCase(), lx, ly + 1, danger ? '#ffad89' : '#e7c78e', '600 9px system-ui');
    }
  }

  selectedRanges(c, state, ui) {
    if (!ui.selectedIds?.size) return;
    for (const a of state.zombie.archers) if (a.hp > 0 && ui.selectedIds.has(a.id)) {
      const radius = (CONFIG.zombie.archerRange + (a.layer ? CONFIG.zombie.elevatedRange : 0)) * TILE;
      c.strokeStyle = '#153e3d99'; c.lineWidth = 3; c.beginPath(); c.arc(a.x * TILE, a.y * TILE, radius, 0, TAU); c.stroke();
      c.strokeStyle = '#9de5d5a6'; c.lineWidth = 1; c.setLineDash([5, 5]); c.stroke(); c.setLineDash([]);
    }
  }

  // Three batched palettes and one head pass: no per-zombie objects, saves or paths.
  zombies(c, zombies) {
    for (let palette = 0; palette < 3; palette++) {
      // Pale, sickly bodies with a dark outline so the horde reads against the olive grass.
      c.fillStyle = ['#b9c08f', '#a7b583', '#c7bf98'][palette]; c.strokeStyle = '#141c12'; c.lineWidth = 1.6; c.beginPath();
      for (const a of zombies) if (a.hp > 0 && a.id % 3 === palette) {
        let x = a.x * TILE, y = a.y * TILE - (a.layer ? 3 : 0);
        if (a.climb) { const p = 1 - Math.max(0, a.climb.remaining) / CONFIG.zombie.climbSeconds; x = nodeX(a.climb.from) + (nodeX(a.climb.to) - nodeX(a.climb.from)) * p; y = nodeY(a.climb.from) + (nodeY(a.climb.to) - nodeY(a.climb.from) - 4) * p; }
        const s = ZS, sway = Math.sin(this.time * (3 + a.id % 3) + a.id) * .6, w = 2.6 + a.id % 3 * .3;
        c.moveTo(x - w * s, y - 3 * s); c.lineTo(x + w * s, y - 3 * s); c.lineTo(x + (w + 1) * s, y + s); c.lineTo(x + s, y + s);
        c.lineTo(x + (2 + sway) * s, y + 5 * s); c.lineTo(x, y + 5 * s); c.lineTo(x - s, y + 2 * s); c.lineTo(x - 2 * s, y + 5 * s); c.lineTo(x - 3 * s, y + 5 * s); c.closePath();
      }
      c.stroke(); c.fill();
    }
    c.fillStyle = '#e4ddb0'; c.beginPath();
    for (const a of zombies) if (a.hp > 0) {
      let x = a.x * TILE, y = a.y * TILE - (a.layer ? 3 : 0);
      if (a.climb) { const p = 1 - Math.max(0, a.climb.remaining) / CONFIG.zombie.climbSeconds; x = nodeX(a.climb.from) + (nodeX(a.climb.to) - nodeX(a.climb.from)) * p; y = nodeY(a.climb.from) + (nodeY(a.climb.to) - nodeY(a.climb.from) - 4) * p; }
      c.moveTo(x + 2.3 * ZS, y - 5 * ZS); c.arc(x, y - 5 * ZS, 2.3 * ZS, 0, TAU);
    }
    c.fill();
    c.strokeStyle = '#d7d29a'; c.lineWidth = 1.2; c.beginPath();
    for (const a of zombies) if (a.hp > 0 && a.climb) {
      const p = 1 - Math.max(0, a.climb.remaining) / CONFIG.zombie.climbSeconds;
      const x = nodeX(a.climb.from) + (nodeX(a.climb.to) - nodeX(a.climb.from)) * p, y = nodeY(a.climb.from) + (nodeY(a.climb.to) - nodeY(a.climb.from) - 4) * p;
      c.moveTo(x - 3, y); c.lineTo(x - 5, y - 8); c.moveTo(x + 3, y); c.lineTo(x + 5, y - 9);
    }
    c.stroke();
  }

  archer(c, a, selected) {
    const x = a.x * TILE, y = a.y * TILE - (a.layer ? 7 : 2);
    if (a.route?.length) {
      c.strokeStyle = selected ? '#e7d58ee0' : '#a1d5c25e'; c.lineWidth = selected ? 1.8 : 1; c.setLineDash([4, 3]); c.beginPath(); c.moveTo(x, y);
      for (const n of a.route) c.lineTo(nodeX(n), nodeY(n)); c.stroke(); c.setLineDash([]);
    }
    circle(c, x, y + 3, 5, '#142b2780');
    if (selected) { c.strokeStyle = '#ffe4a0'; c.lineWidth = 2; c.beginPath(); c.ellipse(x, y + 2, 7, 5, 0, 0, TAU); c.stroke(); }
    c.fillStyle = '#1a3540'; c.fillRect(x - 4.5, y - 4.5, 9, 8);
    c.fillStyle = selected ? '#74d9db' : '#4caeb7'; c.beginPath(); c.moveTo(x - 3.5, y - 5); c.lineTo(x + 3.5, y - 5); c.lineTo(x + 4, y + 2); c.lineTo(x - 4, y + 2); c.closePath(); c.fill();
    circle(c, x, y - 7, 2.8, '#ecd8aa'); c.fillStyle = '#294b4c'; c.fillRect(x - 3, y - 10, 6, 3);
    c.strokeStyle = '#eed9a4'; c.lineWidth = 1.3; c.beginPath(); c.arc(x + 4, y - 3, 4, -1.2, 1.2); c.stroke();
    line(c, x - 2, y + 2, x - 2, y + 5, '#d1c39d', 1.6); line(c, x + 2, y + 2, x + 2, y + 5, '#d1c39d', 1.6);
    const pips = 4, hp = a.hp / a.maxHp * pips;
    for (let i = 0; i < pips; i++) { c.fillStyle = '#162923'; c.fillRect(x - 7 + i * 3.5, y - 15, 3, 3); c.fillStyle = hp > i ? (hp > 1.5 ? '#b5e7c4' : '#ff9a78') : '#45534b'; c.fillRect(x - 7 + i * 3.5, y - 15, Math.min(1, Math.max(0, hp - i)) * 3, 3); }
  }

  arrows(c, state) {
    const z = state.zombie;
    if (this.lastTime != null && state.time < this.lastTime) { this.cooldowns.clear(); this.shots.length = 0; }
    this.lastTime = state.time;
    for (const a of z.archers) {
      const before = this.cooldowns.get(a.id); this.cooldowns.set(a.id, a.cooldown);
      // Combat is instant in the API. Cooldown resets supply cosmetic shot timing.
      if (state.phase !== 'siege' || a.hp <= 0 || before == null || a.cooldown <= before + .1) continue;
      let target = null, best = (CONFIG.zombie.archerRange + CONFIG.zombie.elevatedRange) ** 2;
      for (const e of z.zombies) if (e.hp > 0 && !e.neutralised) {
        const d = (e.x - a.x) ** 2 + (e.y - a.y) ** 2;
        if (d < best) { best = d; target = e; }
      }
      if (target) this.shots.push({ x: a.x * TILE, y: a.y * TILE - 4, tx: target.x * TILE, ty: target.y * TILE - 3, at: this.time });
    }
    for (let i = this.shots.length - 1; i >= 0; i--) {
      const s = this.shots[i], t = (this.time - s.at) / .18;
      if (t > 1) { this.shots.splice(i, 1); continue; }
      const p = Math.min(1, t), tail = Math.max(0, p - .15);
      line(c, s.x + (s.tx - s.x) * tail, s.y + (s.ty - s.y) * tail, s.x + (s.tx - s.x) * p, s.y + (s.ty - s.y) * p, '#ffebac', 1.4);
    }
  }

  preview(c, ui) {
    if (!ui.previewCells?.length) return;
    for (const p of ui.previewCells) {
      const x = p.x * TILE, y = p.y * TILE;
      c.fillStyle = p.ok ? '#a7eadb66' : '#df6f6266'; c.fillRect(x + 1, y + 1, 18, 18);
      c.strokeStyle = p.ok ? '#d9fff0' : '#ffab98'; c.lineWidth = 1.2; c.strokeRect(x + 1, y + 1, 18, 18);
      if (!p.ok) { line(c, x + 5, y + 5, x + 15, y + 15, '#ffd2b7', 1.5); line(c, x + 15, y + 5, x + 5, y + 15, '#ffd2b7', 1.5); }
    }
  }

  label(c, text, x, y, color, font) { c.fillStyle = color; c.font = font; c.textAlign = 'center'; c.fillText(text, x, y); c.textAlign = 'left'; }

  legend(c) {
    const x = 18, y = this.canvas.height - 55;
    c.fillStyle = '#142722ee'; c.fillRect(x, y, 355, 40); c.strokeStyle = '#59756a'; c.strokeRect(x + .5, y + .5, 354, 39);
    c.font = '11px system-ui'; c.fillStyle = '#dce6cc'; c.fillText('ARCHER COVERAGE', x + 12, y + 15);
    const colors = ['#37483b', '#308ea3', '#3dc6bf', '#acf0d7', '#d77757'], labels = ['0', '1', '2', '3+', 'Uncovered route'];
    for (let i = 0; i < 5; i++) { const px = x + 12 + i * 43; c.fillStyle = colors[i]; c.fillRect(px, y + 23, 11, 8); c.fillStyle = '#e4e5cc'; c.fillText(labels[i], px + 15, y + 31); }
  }
}
