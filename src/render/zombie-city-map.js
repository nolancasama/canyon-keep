import { ZOMBIE_SIZE as W } from '../data/zombie/map.js';
import { tiles, sides } from '../sim/zombie/city-layout.js';
import { N, levelOf, nodeAt, nodeOf } from '../sim/zombie/graph.js';
import { buildingName, demolitionAlert, STATUS } from '../ui/zombie-survival-view.js';

const accents = {
  shop: '#e4bc69', apartment: '#d3a477', office: '#7ab6e3', warehouse: '#a7b3c2',
  supermarket: '#92c97c', school: '#e49882', parking: '#c3a9d6'
};
const icons = { shop: '⌂', apartment: '▦', office: '▥', warehouse: '▰', supermarket: '▤', school: '✎', parking: 'P' };
const doorColors = { open: '#a3e7be', jammed: '#ffbd58', blocked: '#fc7765', barricaded: '#c9adff' };
const known = (z, node) => z.debug?.fogOff || z.fog?.explored[node];

// A visible facade can identify a roof without revealing the room behind it.
export function discovered(z, building) {
  return building.explored || tiles(building).some(node => known(z, node) || z.fog?.roofVisible?.[node]) ||
    building.doors.some(door => door.kind !== 'interior' && known(z, door.outside));
}

// The level a building shows on the Tactical map (SPEC §21.6): its roof, a
// chosen storey, or by default the storey the player stands on inside it.
// `choice` is the HUD's { roofs: Set, storeys: Map } (either may be absent).
export function shownLevel(z, choice, id) {
  if (choice?.roofs?.has(id)) return 1;
  const storey = choice?.storeys?.get(id);
  if (storey != null) return storey ? storey + 1 : 0;
  const node = z.player?.node ?? -1;
  return node >= 0 && z.buildingAt[node % N] === id && levelOf(node) > 1 ? levelOf(node) : 0;
}

// Agents inside a building show only on the storey its cutaway shows. Roof
// figures stay as before: the roof is always drawn over the cutaway.
export function onShownLevel(z, choice, unit) {
  const node = Number.isInteger(unit.node) ? unit.node : nodeOf(unit);
  if (!(node >= 0) || levelOf(node) === 1) return true;
  const id = z.buildingAt[node % N];
  if (!id || !z.city?.buildings[id - 1]?.claimable) return true;
  return levelOf(node) === shownLevel(z, choice, id);
}

function edge(c, e, size, color, width, span = 1) {
  c.save();
  c.translate((e.x + .5) * size, (e.y + .5) * size);
  c.rotate(sides.indexOf(e.side) * Math.PI / 2);
  c.fillStyle = color;
  c.fillRect(-size * span / 2, -(size + width) / 2, size * span, width);
  c.restore();
}

function stairSymbol(c, node, size, ramp = false) {
  const x = node % W * size, y = Math.floor(node % N / W) * size;
  c.fillStyle = '#e2d9bc';
  for (let i = 0; i < 4; i++) c.fillRect(x + 4, y + 4 + i * 3, ramp ? 4 + i * 3 : 12, 2);
}

function floorDetails(c, z, b, size, layout, level) {
  const { walls, windows, props, stair, ramp } = layout;
  for (const wall of walls) {
    const next = wall.node + [-W, 1, W, -1][sides.indexOf(wall.side)];
    if (known(z, wall.node) || z.buildingAt[next % N] === b.id && known(z, next))
      edge(c, wall, size, '#d3cbb6', 2.5);
  }
  for (const window of windows) {
    if (known(z, window.node)) edge(c, window, size, '#84cbd6', 2);
  }
  for (const prop of props) {
    if (!known(z, prop.node ?? prop.y * W + prop.x)) continue;
    const x = prop.x * size, y = prop.y * size;
    c.fillStyle = prop.blocking ? '#9d856b' : '#bcc5ac';
    c.fillRect(x + 4, y + 4, size - 8, prop.kind === 'sign' ? 2 : size - 8);
    c.fillStyle = '#423f38';
    if (prop.kind === 'shelf') c.fillRect(x + 5, y + 9, size - 10, 2);
    if (prop.kind === 'pillar') c.fillRect(x + 6, y + 6, size - 12, size - 12);
  }
  // A stair core shows steps on its flight and well tiles (SPEC §21.6).
  for (const core of b.cores ?? []) for (const tile of [core.up, ...core.midLanding]) {
    const node = nodeAt(tile, level);
    if (known(z, nodeAt(core.up, level)) || known(z, nodeAt(core.down, level))) stairSymbol(c, node, size);
  }
  if (!b.cores?.length && stair != null && known(z, stair)) stairSymbol(c, stair, size);
  if (ramp != null && known(z, ramp)) stairSymbol(c, ramp, size, true);
}

function roof(c, b, x, y, size) {
  c.fillStyle = '#263539';
  c.fillRect(x, y, size, size);
  c.fillStyle = accents[b.archetype];
  c.globalAlpha = Math.min(.78, .21 + b.floors * .08);
  c.fillRect(x, y, size, size);
  c.globalAlpha = 1;
  c.fillStyle = '#18221f42';
  c.fillRect(x, y + size - 1, size, 1);
  if (b.condition === 'damaged') {
    c.strokeStyle = '#2a2824';
    c.lineWidth = 1.5;
    c.beginPath();
    c.moveTo(x + 3, y);
    c.lineTo(x + 9, y + 8);
    c.lineTo(x + 7, y + 11);
    c.lineTo(x + 16, y + size);
    c.stroke();
  }
}

function demolitionBadge(c, d, center, top, label) {
  const progress = Math.floor(100 * d.progress / d.required);
  const text = d.held ? 'Held · People inside' : demolitionAlert(d) ||
    `${d.method === 'manual' ? 'Dismantle' : 'Charges'} ${progress}%`;
  const font = 'bold 10px system-ui';
  c.font = font;
  const width = c.measureText(text).width + 12;
  const x = center - width / 2;
  c.fillStyle = '#221b15f5';
  c.fillRect(x, top, width, 16);
  const color = d.held ? '#ff896c' : '#ffb459';
  c.fillStyle = color;
  c.fillRect(x, top + 14, width * progress / 100, 2);
  label(text, center, top + 11, color, font);
  return text;
}

export function drawCity(c, z, size, choice, counts, label) {
  const candidates = new Set(z.candidates.filter(a => a.inspected).map(a => a.id));
  counts.demolished = {};
  counts.demolition = {};
  counts.levels = {};
  c.save();
  for (const b of z.city.buildings) {
    // The terrain pass already draws rubble and any cleared ground.
    if (b.demolished) {
      counts.demolished[b.id] = tiles(b).filter(node => z.rubble[node]).length;
      continue;
    }
    // The city's footprint is common knowledge (DESIGN_DECISIONS 2026-12-29):
    // an undiscovered building is a plain grey block, standing or fallen;
    // its type, condition, doors and rooms wait until it is discovered.
    if (!discovered(z, b) && !candidates.has(b.id)) {
      c.fillStyle = b.claimable ? '#2b3437' : '#2d2924';
      c.fillRect(b.x * size, b.y * size, b.w * size, b.h * size);
      c.strokeStyle = '#1a2224';
      c.lineWidth = 1;
      c.strokeRect(b.x * size + .5, b.y * size + .5, b.w * size - 1, b.h * size - 1);
      continue;
    }
    const home = b.id === z.hq.candidateId, color = accents[b.archetype];
    const left = b.x * size, top = b.y * size, width = b.w * size, height = b.h * size;
    const level = b.claimable ? shownLevel(z, choice, b.id) : 0;
    const showRoof = level === 1;
    const layout = level > 1 ? b.storeys?.[level - 1] ?? b.layout : b.layout;
    if (b.claimable) counts.levels[b.id] = level;
    let cutaway = false;
    for (const tile of tiles(b)) {
      const x = tile % W * size, y = Math.floor(tile / W) * size;
      const node = level > 1 ? nodeAt(tile, level) : tile;
      if (!b.claimable) {
        if (!known(z, node)) continue;
        c.fillStyle = '#2d292495';
        for (let i = 0; i < size; i += 5) c.fillRect(x + i, y, 2, size);
      } else if (!showRoof && known(z, node)) {
        cutaway = true;
        counts.cutawayTiles++;
        if (!z.rubble[node]) {
          c.fillStyle = '#434849';
          c.fillRect(x, y, size, size);
          c.fillStyle = '#555953';
          c.fillRect(x + 1, y + 1, size - 2, size - 2);
        }
      } else if (level > 1) {
        // An unexplored upper storey stays dark and hatched; it is not its roof.
        c.fillStyle = '#262d2e';
        c.fillRect(x, y, size, size);
        c.fillStyle = color + '40';
        for (let i = 2; i < size; i += 6) c.fillRect(x, y + i, size, 1);
      } else {
        counts.roofTiles++;
        roof(c, b, x, y, size);
      }
    }
    if (cutaway) floorDetails(c, z, b, size, layout, level);
    if (b.claimable) counts.candidates++;
    const status = b.claimable ? b.status ?? 'unexplored' : 'collapsed';
    c.strokeStyle = home ? '#ffdb7d' : status === 'compromised' ? STATUS.compromised.color : color;
    c.lineWidth = home || status === 'compromised' ? 3 : 1.5;
    c.strokeRect(left, top, width, height);
    for (const door of b.doors) {
      if (door.kind === 'interior' && (!cutaway || (door.layer ?? 0) !== level)) continue;
      if (!known(z, door.node) && !known(z, door.outside)) continue;
      edge(c, door, size, '#192523', 6, .88);
      edge(c, door, size, doorColors[door.state], 4, .72);
      if (door.state === 'blocked') edge(c, door, size, '#351f1e', 6, .15);
      // A worn barricade shows its remaining strength as a shrinking bar.
      if (door.state === 'barricaded' && door.hp < door.maxHp) {
        edge(c, door, size, '#2a1012', 3, .72);
        edge(c, door, size, '#ff8a5c', 3, .72 * door.hp / door.maxHp);
      }
    }
    // SPEC §19.9: the status badge, from what the player has seen.
    if (b.demolition) {
      counts.demolition[b.id] = demolitionBadge(c, b.demolition, left + width / 2, top + 8, label);
      counts.badges++;
    } else if (b.claimable) {
      const look = STATUS[status], r = 7, bx = left + width - r - 2, by = top + r + 9;
      c.beginPath();
      c.arc(bx, by, r, 0, Math.PI * 2);
      c.fillStyle = '#121b19ee';
      c.fill();
      c.lineWidth = 2;
      c.strokeStyle = look.color;
      c.stroke();
      label(look.icon, bx, by + 4, look.color, 'bold 10px system-ui');
      counts.badges = (counts.badges ?? 0) + 1;
      (counts.statuses ??= {})[status] = (counts.statuses[status] ?? 0) + 1;
    }
    const text = b.claimable ? buildingName(b) : 'Collapsed';
    const title = home ? (b.id === z.city.refugeId && !z.hq.established ? 'Refuge' : 'HQ') : text;
    const center = left + width / 2;
    c.font = 'bold 10px system-ui';
    const span = Math.min(width, c.measureText(title).width + 24);
    c.fillStyle = '#152321ef';
    c.fillRect(center - span / 2, top - 7, span, 14);
    label(icons[b.archetype], center - span / 2 + 8, top + 4, color, 'bold 12px system-ui');
    label(title, center + 6, top + 3, home ? '#ffdb7d' : color, 'bold 10px system-ui');
  }
  c.restore();
}
