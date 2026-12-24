// Keep garrison defence (SPEC §16.46, DESIGN_DECISIONS 2026-12-24).
// Undeployed soldiers man a limited number of firing positions on the keep's
// parapet. Each position is held by one real reserve soldier, who fires with
// that soldier's own weapon, cooldown and rounds (combat.js tickGarrison).
// The rest of the reserve waits inside and fills a position when one frees.
import { CONFIG } from '../../config.js';
import { W, N, graph } from './graph.js';

const rules = () => CONFIG.zombie.garrison;
const alive = unit => unit.hp > 0;

/** Firing positions the completed keep level provides. A keep upgrade under construction adds none. */
export function garrisonCapacity(state) {
  const list = rules().positions, level = state.zombie.keep?.level ?? 1;
  return list[Math.max(1, Math.min(list.length, level)) - 1] ?? 0;
}

/** True when this reserve soldier's weapon can be used from a firing position now. */
export function canMan(soldier) {
  const kind = soldier.kind ?? 'archer';
  return alive(soldier) && rules().kinds.includes(kind) && (kind !== 'sniper' || soldier.ammo > 0);
}

const cache = new Map();
/**
 * Positions spread evenly round the keep's perimeter, starting over the door
 * on the south face and running clockwise (west, north, east). Each stands
 * `inset` inside its face on a roof tile, at roof height, facing outward
 * (`nx`, `ny`). Recomputed whenever the keep's level or footprint changes.
 */
export function firingPositions(state) {
  const k = state.zombie.keep, count = garrisonCapacity(state), inset = rules().inset;
  const key = `${k.x},${k.y},${k.w},${k.h},${count},${inset}`;
  if (cache.has(key)) return cache.get(key);
  const sides = [
    { len: k.w, at: t => ({ x: k.x + k.w - t, y: k.y + k.h - inset }), nx: 0, ny: 1, face: 'south' },
    { len: k.h, at: t => ({ x: k.x + inset, y: k.y + k.h - t }), nx: -1, ny: 0, face: 'west' },
    { len: k.w, at: t => ({ x: k.x + t, y: k.y + inset }), nx: 0, ny: -1, face: 'north' },
    { len: k.h, at: t => ({ x: k.x + k.w - inset, y: k.y + t }), nx: 1, ny: 0, face: 'east' },
  ];
  const perimeter = 2 * (k.w + k.h), list = [];
  for (let i = 0; i < count; i++) {
    // Offset by half a tile from the start of the south face: four positions
    // sit at the middle of each face, one over the door.
    let t = ((i * perimeter / count) + k.w / 2 + perimeter) % perimeter, side = 0;
    while (t >= sides[side].len - 1e-9 && side < 3) { t -= sides[side].len; side++; }
    const s = sides[side], along = Math.max(inset, Math.min(s.len - inset, t)), p = s.at(along);
    const tile = Math.floor(p.y) * W + Math.floor(p.x);
    list.push({ index: i, x: p.x, y: p.y, layer: 1, node: N + tile, nx: s.nx, ny: s.ny, face: s.face });
  }
  cache.set(key, list);
  return list;
}

/** Positions standing on the keep's roof deck (all of them, on an intact keep). */
export function usablePositions(state) {
  const roof = graph(state).roof;
  return firingPositions(state).map(p => roof[p.node - N] ? p : null);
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
  return { id: a.id, kind: a.kind ?? 'archer', x: p.x, y: p.y, layer: 1, node: p.node, cooldown: a.cooldown ?? 0, ammo: a.ammo, targetMode: a.targetMode, shots: a.shots, lastTargetId: a.lastTargetId, lastShot: a.lastShot };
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
