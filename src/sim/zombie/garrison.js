// Keep garrison defence (SPEC §16.46, DESIGN_DECISIONS 2026-12-24).
// Undeployed soldiers man a limited number of firing positions on the keep's
// upper windows. Each position is held by one real reserve soldier, who fires with
// that soldier's own weapon, cooldown and rounds (combat.js tickGarrison).
// The rest of the reserve waits inside and fills a position when one frees.
import { CONFIG } from '../../config.js';
import { W, N, graph, levelOf, storeyOf } from './graph.js';

const rules = () => CONFIG.zombie.garrison;
const alive = unit => unit.hp > 0;

/** Firing positions the completed keep level provides. A keep upgrade under construction adds none. */
export function garrisonCapacity(state) {
  const hq = state.zombie.hq;
  if (hq) return hq.established ? hq.windowPosts : 0;
  const list = rules().positions, level = state.zombie.keep?.level ?? 1;
  return list[Math.max(1, Math.min(list.length, level)) - 1] ?? 0;
}

/** True when this reserve soldier's weapon can be used from a firing position now. */
export function canMan(soldier) {
  const kind = soldier.kind ?? 'archer';
  return alive(soldier) && rules().kinds.includes(kind) && (kind !== 'sniper' || soldier.ammo > 0);
}

const cache = new Map();
// Only windows opening onto the map can serve as firing positions (§21.4).
export const upperWindows = b => b.storeys.slice(1).flatMap(layout => layout.windows)
  .filter(({ x, y, side }) => ({ n: y > 0, e: x < W - 1, s: y < W - 1, w: x > 0 })[side]);

/**
 * Positions spread evenly round the keep's perimeter, starting over the door
 * on the south face and running clockwise (west, north, east). Each stands
 * at face-tile centres, just outside the face, facing outward (`nx`, `ny`).
 */
export function firingPositions(state) {
  const k = state.zombie.keep, count = garrisonCapacity(state), out = rules().windowOut, h = rules().windowFloor;
  if (state.zombie.city) {
    if (!count) return [];
    const b = state.zombie.city.buildings[state.zombie.hq.candidateId - 1];
    const windows = upperWindows(b);
    return Array.from({ length: count }, (_, index) => {
      const { x, y, side, node } = windows[Math.floor(index * windows.length / count)];
      const [nx, ny, face] = { n: [0, -1, 'north'], e: [1, 0, 'east'], s: [0, 1, 'south'], w: [-1, 0, 'west'] }[side];
      return { index, x: x + .5 + nx * (.5 + out), y: y + .5 + ny * (.5 + out),
        h: storeyOf(node) * CONFIG.zombie.keepHeight / 3, layer: levelOf(node), node, tile: node % N, nx, ny, face, window: true };
    });
  }
  const key = `${k.x},${k.y},${k.w},${k.h},${count},${out},${h}`;
  if (cache.has(key)) return cache.get(key);
  const slots = [];
  const add = (x, y, nx, ny, face) => slots.push({ x: x + 0.5 + nx * (0.5 + out), y: y + 0.5 + ny * (0.5 + out), tile: y * W + x, nx, ny, face });
  for (let x = k.w - 1; x >= 0; x--) add(k.x + x, k.y + k.h - 1, 0, 1, 'south');
  for (let y = k.h - 1; y >= 0; y--) add(k.x, k.y + y, -1, 0, 'west');
  for (let x = 0; x < k.w; x++) add(k.x + x, k.y, 0, -1, 'north');
  for (let y = 0; y < k.h; y++) add(k.x + k.w - 1, k.y + y, 1, 0, 'east');
  const perimeter = slots.length, start = Math.floor((k.w - 1) / 2), list = [];
  for (let i = 0; i < count; i++) {
    const p = slots[(start + Math.floor(i * perimeter / count)) % perimeter];
    list.push({ index: i, x: p.x, y: p.y, h, layer: 1, node: N + p.tile, tile: p.tile, nx: p.nx, ny: p.ny, face: p.face, window: true });
  }
  cache.set(key, list);
  return list;
}

/** Positions whose keep tile still has a roof node. */
export function usablePositions(state) {
  const roof = graph(state).roof;
  return firingPositions(state).map(p => roof[p.tile] ? p : null);
}

/**
 * Keep the roster consistent: a reserve soldier who can man a position keeps
 * the one it holds; vacant positions go to waiting eligible soldiers in
 * reserve order, each to the free position farthest (round the perimeter)
 * from those already manned. Deployed soldiers never hold one.
 * Deterministic and idempotent; called every tick and after every API action.
 */
export function syncGarrison(state) {
  const z = state.zombie;
  if (!z?.reserve) return;
  const positions = usablePositions(state), count = positions.length, held = new Array(count).fill(false);
  for (const a of z.archers) delete a.loophole;
  for (const a of z.reserve) {
    if (a.loophole === undefined) continue;
    const i = a.loophole;
    if (!canMan(a) || !Number.isInteger(i) || i < 0 || i >= count || !positions[i] || held[i]) { delete a.loophole; continue; }
    held[i] = true;
  }
  for (const a of z.reserve) {
    if (a.loophole !== undefined || !canMan(a)) continue;
    let best = -1, bestGap = -1;
    for (let i = 0; i < count; i++) {
      if (held[i] || !positions[i]) continue;
      let gap = count;
      for (let j = 0; j < count; j++) if (held[j]) { const d = Math.abs(i - j); gap = Math.min(gap, d, count - d); }
      if (gap > bestGap) { best = i; bestGap = gap; }
    }
    if (best < 0) break;
    a.loophole = best; held[best] = true;
  }
}

/** The shooter a manned position presents to the shared firing rules. */
export function positionUnit(a, p) {
  return { id: a.id, kind: a.kind ?? 'archer', x: p.x, y: p.y, layer: p.layer, node: p.node, window: true, standHeight: p.h, cooldown: a.cooldown ?? 0, ammo: a.ammo, targetMode: a.targetMode, shots: a.shots, lastTargetId: a.lastTargetId, lastShot: a.lastShot };
}

/** Presentation-only flag derived from occupied, usable positions. */
export function garrisonFlag(state) {
  const positions = usablePositions(state), occupied = new Set();
  for (const a of state.zombie.reserve) if (canMan(a) && Number.isInteger(a.loophole) && positions[a.loophole]) occupied.add(a.loophole);
  return { raised: occupied.size > 0, manned: occupied.size };
}

/** Read model for the interface and tests. */
export function garrisonStatus(state) {
  const z = state.zombie, positions = usablePositions(state), reserves = z.reserve.filter(alive);
  const deployed = z.archers.filter(alive), returning = deployed.filter(a => a.returning).length;
  const manned = positions.map(p => p && reserves.find(a => a.loophole === p.index) || null);
  const active = manned.filter(Boolean).length;
  return {
    level: z.keep.level, capacity: positions.filter(Boolean).length, stationed: reserves.length, active,
    reserves: reserves.length - active, deployed: deployed.length - returning, returning,
    positions: positions.filter(Boolean).map(p => ({ index: p.index, x: p.x, y: p.y, face: p.face, soldier: manned[p.index]?.id ?? null, kind: manned[p.index]?.kind ?? null })),
  };
}
