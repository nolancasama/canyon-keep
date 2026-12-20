import { ZOMBIE_SIZE } from '../data/zombie/map.js';
import { surfaceHeight } from '../sim/zombie/graph.js';
import { TILE, VIEW, unitPosition } from './zombie-renderer.js';
import { isVisiblePoint } from '../sim/zombie/fog.js';

// Debug overlays (SPEC §16.16): they draw api.navigation() and
// api.inspectZombie() and work nothing out for themselves.
const N = ZOMBIE_SIZE * ZOMBIE_SIZE, HEIGHT_PX = 4, TAU = Math.PI * 2;
const COLOR = { ground: '#9fe8ff', deck: '#d7b4ff', breach: '#ff6b57', access: '#7dffb0', ramp: '#ff9df0', crowd: '#ffb347' };
const nodeX = n => ((n % N) % ZOMBIE_SIZE + .5) * TILE;
const nodeY = (nav, n) => (Math.floor((n % N) / ZOMBIE_SIZE) + .5) * TILE - Math.max(0, surfaceHeight(nav, n)) * HEIGHT_PX;

function tag(c, text, x, y, color, size) {
  c.font = `700 ${size}px system-ui`; c.textAlign = 'center'; c.lineWidth = size / 4;
  c.strokeStyle = '#10191b'; c.strokeText(text, x, y + size / 3); c.fillStyle = color; c.fillText(text, x, y + size / 3); c.textAlign = 'left';
}

function arrow(c, x0, y0, x1, y1) {
  const a = Math.atan2(y1 - y0, x1 - x0), h = 3.2;
  c.moveTo(x0, y0); c.lineTo(x1, y1);
  c.moveTo(x1 - h * Math.cos(a - .6), y1 - h * Math.sin(a - .6)); c.lineTo(x1, y1); c.lineTo(x1 - h * Math.cos(a + .6), y1 - h * Math.sin(a + .6));
}

export function drawNavigation(c, nav, ui) {
  const { layers, data, zombie } = ui.debug.view(), cam = ui.camera;
  // Screen-constant text, and only the tiles in view.
  const text = 11 / Math.min(cam.zoom, 1.4);
  const x0 = Math.max(0, Math.floor(cam.x / TILE)), y0 = Math.max(0, Math.floor(cam.y / TILE));
  const x1 = Math.min(ZOMBIE_SIZE - 1, Math.floor((cam.x + VIEW.width / cam.zoom) / TILE)), y1 = Math.min(ZOMBIE_SIZE - 1, Math.floor((cam.y + VIEW.height / cam.zoom) / TILE));
  const visible = n => { const x = (n % N) % ZOMBIE_SIZE, y = Math.floor((n % N) / ZOMBIE_SIZE); return x >= x0 && x <= x1 && y >= y0 && y <= y1; };
  c.save();
  if (data && layers.has('terrain')) {
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const n = y * ZOMBIE_SIZE + x;
      c.fillStyle = data.walk[n] ? '#57d98a26' : data.walls[n] ? '#ffb34766' : '#ff4d4d55';
      c.fillRect(x * TILE, y * TILE, TILE - 1, TILE - 1);
    }
  }
  if (data && layers.has('routes')) {
    const batches = { ground: [], deck: [], breach: [] };
    for (let n = 0; n < 2 * N; n++) {
      const next = data.next[n];
      if (next < 0 || !visible(n)) continue;
      batches[next < N && data.walls[next] ? 'breach' : n >= N ? 'deck' : 'ground'].push([n, next]);
    }
    for (const [kind, list] of Object.entries(batches)) {
      c.strokeStyle = COLOR[kind]; c.globalAlpha = kind === 'ground' ? .55 : .95; c.lineWidth = kind === 'ground' ? 1 : 1.6; c.beginPath();
      for (const [n, next] of list) {
        const x = nodeX(n), y = nodeY(nav, n), dx = nodeX(next) - x, dy = nodeY(nav, next) - y;
        arrow(c, x - dx * .28, y - dy * .28, x + dx * .32, y + dy * .32);
      }
      c.stroke();
    }
    c.globalAlpha = 1;
  }
  if (data && layers.has('costs')) for (const b of data.breaches) if (visible(b.tile))
    tag(c, `+${b.cost}`, nodeX(b.tile), nodeY(nav, b.tile), b.type.endsWith('gate') ? '#ffd479' : '#ff9a86', text);
  if (data && layers.has('access')) {
    for (const s of data.stairs) {
      const x = nodeX(s.tile), y = nodeY(nav, N + s.tile);
      c.strokeStyle = s.entry == null ? COLOR.breach : COLOR.access; c.lineWidth = 2.5;
      c.strokeRect(x - TILE / 2 + 1, y - TILE / 2 + 1, TILE - 2, TILE - 2);
      if (s.entry != null) { c.beginPath(); arrow(c, nodeX(s.entry), nodeY(nav, s.entry), x, y); c.stroke(); }
    }
    c.strokeStyle = COLOR.access; c.lineWidth = 2.5; c.beginPath();
    for (const l of data.landings ?? []) {
      const a=N+l.bridge,b=N+l.anchor;
      arrow(c,nodeX(a),nodeY(nav,a),nodeX(b),nodeY(nav,b));
      arrow(c,nodeX(b),nodeY(nav,b),nodeX(a),nodeY(nav,a));
    }
    c.stroke();
    c.strokeStyle = COLOR.ramp; c.lineWidth = 3; c.beginPath();
    for (const r of data.ramps) arrow(c, nodeX(r.ground), nodeY(nav, r.ground), nodeX(N + r.wall), nodeY(nav, N + r.wall));
    c.stroke();
    tag(c, data.door.secure ? 'DOOR SHUT' : 'DOOR OPEN', nodeX(data.door.ground), nodeY(nav, data.door.ground) + 4, data.door.secure ? '#ffd479' : COLOR.breach, text * .9);
  }
  if (data && layers.has('crowds')) for (const crowd of data.crowds) if (visible(crowd.node) && isVisiblePoint(ui.state, crowd.node % N % ZOMBIE_SIZE, Math.floor(crowd.node % N / ZOMBIE_SIZE))) {
    const x = nodeX(crowd.node), y = nodeY(nav, crowd.node);
    c.strokeStyle = c.fillStyle = crowd.stuck ? COLOR.breach : COLOR.crowd; c.globalAlpha = .35; c.fillRect(x - TILE / 2, y - TILE / 2, TILE, TILE);
    c.globalAlpha = 1; c.lineWidth = 1.5; c.strokeRect(x - TILE / 2 + 1, y - TILE / 2 + 1, TILE - 2, TILE - 2);
    tag(c, crowd.stuck ? `${crowd.count}!` : crowd.count, x, y, '#fff1cf', text);
  }
  if (zombie) selected(c, nav, ui, zombie, text);
  c.restore();
}

// The inspected zombie: its route, next step, destination and target.
function selected(c, nav, ui, info, text) {
  const unit = ui.state.zombie.zombies.find(u => u.id === info.id);
  if (!unit || !isVisiblePoint(ui.state, unit.x, unit.y)) return;
  const at = unitPosition(nav, unit), color = info.chasing ? '#ff9df0' : '#ffe14d';
  if (info.path.length > 1) {
    c.lineJoin = 'round';
    for (const [style, width] of [['#10191bd0', 5], [color, 2.4]]) {
      c.strokeStyle = style; c.lineWidth = width; c.beginPath(); c.moveTo(at.x, at.y);
      for (const p of info.path.slice(1)) {
        if (!isVisiblePoint(ui.state, p.node % N % ZOMBIE_SIZE, Math.floor(p.node % N / ZOMBIE_SIZE))) break;
        c.lineTo(nodeX(p.node), nodeY(nav, p.node));
      }
      c.stroke();
    }
  }
  if (info.next && isVisiblePoint(ui.state, info.next.node % N % ZOMBIE_SIZE, Math.floor(info.next.node % N / ZOMBIE_SIZE))) {
    c.strokeStyle = color; c.lineWidth = 2;
    c.strokeRect(nodeX(info.next.node) - TILE / 2 + 1, nodeY(nav, info.next.node) - TILE / 2 + 1, TILE - 2, TILE - 2);
  }
  if (info.goal && isVisiblePoint(ui.state, info.goal.node % N % ZOMBIE_SIZE, Math.floor(info.goal.node % N / ZOMBIE_SIZE))) {
    const x = nodeX(info.goal.node), y = nodeY(nav, info.goal.node);
    c.strokeStyle = color; c.lineWidth = 2; c.beginPath(); c.arc(x, y, 7, 0, TAU); c.moveTo(x - 10, y); c.lineTo(x + 10, y); c.moveTo(x, y - 10); c.lineTo(x, y + 10); c.stroke();
  }
  if (info.breach?.x != null && isVisiblePoint(ui.state, info.breach.x, info.breach.y)) {
    const x = Math.floor(info.breach.x) * TILE, y = Math.floor(info.breach.y) * TILE;
    c.strokeStyle = COLOR.breach; c.lineWidth = 2.5; c.setLineDash([4, 3]); c.strokeRect(x, y, TILE, TILE); c.setLineDash([]);
    tag(c, 'BREACH', x + TILE / 2, y - 6, COLOR.breach, text);
  }
  c.strokeStyle = '#10191b'; c.lineWidth = 4; c.beginPath(); c.arc(at.x, at.y - 2, 11, 0, TAU); c.stroke();
  c.strokeStyle = color; c.lineWidth = 2; c.stroke();
}
