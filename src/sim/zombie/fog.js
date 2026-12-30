import { CONFIG } from '../../config.js';
import { terrainSize, decodeRubble } from './terrain.js';
import { discoverSite } from './work.js';
import { citySight } from './city-edges.js';
import { centerOf, N, nodeAt } from './graph.js';
import { markSeen, settlementFunctions } from './clearance.js';

const zOf = state => state.zombie ?? state;
const indexAt = (state, x, y) => {
  const { width, height } = terrainSize(state);
  x = Math.floor(x); y = Math.floor(y);
  return Number.isFinite(x) && Number.isFinite(y) && x >= 0 && y >= 0 && x < width && y < height ? y * width + x : -1;
};

export function visibility(state, x, y, layer = 0) {
  const z = zOf(state), tile = indexAt(state, x, y);
  if (tile < 0) return 0;
  if (z.debug?.fogOff) return 2;
  if (z.city && layer === 1) return z.fog?.roofVisible?.[tile] ? 2 : 0;
  const node = z.city ? nodeAt(tile, layer) : tile;
  return z.fog?.visible[node] ? 2 : z.fog?.explored[node] ? 1 : 0;
}
export const isVisiblePoint = (state, x, y, layer = 0) => visibility(state, x, y, layer) === 2;
export const zombieVisible = (state, zombie) => isVisiblePoint(state, zombie.x, zombie.y, zombie.layer);
export const siteDiscovered = (state, site) => !!zOf(state).debug?.fogOff || !!site.discovered;
export const visibleZombies = state => zOf(state).zombies.filter(zombie => zombie.hp > 0 && !zombie.neutralised && zombieVisible(state, zombie));
export const seenHeapMass = (state, tile) => zOf(state).debug?.fogOff ? (zOf(state).corpses[tile] ?? 0) : (zOf(state).fog?.heaps[tile] ?? 0);

function sources(state) {
  const z = zOf(state), r = CONFIG.zombie.fog, k = z.keep;
  const result = [], survival = CONFIG.zombie.survival;
  if (!z.hq || z.hq.established) {
    const bonus = z.hq?.vision ?? 0;
    const origin = z.city ? centerOf(N + k.door.stair) : { x: k.x + k.w / 2, y: k.y + k.h / 2 };
    result.push({ id: 'keep', ...origin, radius: r.keep + bonus });
  }
  if (z.player?.alive) {
    const p = z.player;
    result.push({ id: 'player', x: p.x, y: p.y, layer: p.layer, radius: p.layer === 1 ? survival.elevatedVision : survival.vision });
  }
  for (const a of z.archers ?? []) if (a.hp > 0 && Number.isFinite(a.x) && Number.isFinite(a.y))
    result.push({ id: `soldier:${a.id}`, x: Math.floor(a.x) + .5, y: Math.floor(a.y) + .5,
      ...(z.city && { layer: a.layer }), radius: (a.kind === 'sniper' ? r.sniper : r.soldier) + (a.layer === 1 ? r.elevationBonus : 0) });
  if (z.city) for (const lookout of settlementFunctions(state).lookouts) result.push(lookout);
  for (const c of z.civilians ?? []) if (c.alive !== false && !c.sheltered && Number.isFinite(c.x) && Number.isFinite(c.y))
    result.push({ id: `civilian:${c.id}`, x: Math.floor(c.x) + .5, y: Math.floor(c.y) + .5,
      ...(z.city && { layer: c.layer }), radius: r.civilian + (c.layer === 1 ? r.elevationBonus : 0) });
  return result;
}

export function initFog(state, encoded, legacy = false) {
  const z = zOf(state), { width, height } = terrainSize(state), size = z.city ? z.rubble.length : width * height;
  const explored = encoded === undefined ? new Uint8Array(size) : decodeRubble(encoded, size);
  z.fog = { explored, visible: new Uint8Array(size), heaps: Float32Array.from(z.corpses ?? new Float32Array(size)), revision: 0, elapsed: 0, sources: [], signature: null, visibleTiles: [] };
  if (legacy) for (const s of z.structures) for (let y = Math.max(0, s.y - 2); y <= Math.min(height - 1, s.y + 2); y++)
    for (let x = Math.max(0, s.x - 2); x <= Math.min(width - 1, s.x + 2); x++) explored[y * width + x] = 1;
  // A loaded save restores exploration exactly: only already-explored tiles
  // show as visible until the running simulation next evaluates fog (SPEC §16.31).
  recomputeFog(state, encoded === undefined || legacy);
  if (encoded !== undefined && !legacy) z.fog.signature = null;
}

export function recomputeFog(state, reveal = true) {
  const z = zOf(state), fog = z.fog, { width, height } = terrainSize(state), list = sources(state);
  const signature = list.map(s => `${s.id}:${s.x}:${s.y}:${s.radius}` + (z.city ? `:${s.layer ?? 0}` : '')).join('|');
  const changed = signature !== fog.signature;
  if (changed) {
    const next = new Uint8Array(fog.explored.length), tiles = [];
    if (z.city) fog.roofVisible = new Uint8Array(width * height);
    for (const s of list) {
      const left = Math.max(0, Math.ceil(s.x - s.radius - .5)), right = Math.min(width - 1, Math.floor(s.x + s.radius - .5));
      const top = Math.max(0, Math.ceil(s.y - s.radius - .5)), bottom = Math.min(height - 1, Math.floor(s.y + s.radius - .5));
      for (let y = top; y <= bottom; y++) for (let x = left; x <= right; x++) {
        if ((x + .5 - s.x) ** 2 + (y + .5 - s.y) ** 2 > s.radius ** 2) continue;
        let tile = y * width + x;
        if (z.city) {
          const b = z.city.buildings[z.buildingAt[tile] - 1];
          if (s.layer === 1 && b?.claimable) fog.roofVisible[tile] = 1;
          const layer = s.layer > 1 && b?.claimable ? s.layer : 0;
          if (!citySight(state, s, { x: x + .5, y: y + .5, layer })) continue;
          tile = nodeAt(tile, layer);
          if (reveal && b) {
            b.explored = true;
            if (s.layer !== 1 && (s.id === 'player' || s.id.startsWith('soldier:'))) markSeen(state, b, tile);
          }
        }
        if (!reveal && !fog.explored[tile]) continue;
        if (!next[tile]) { next[tile] = 1; tiles.push(tile); }
      }
    }
    let dirty = false;
    for (const tile of fog.visibleTiles) if (!next[tile]) { dirty = true; break; }
    for (const tile of tiles) if (!fog.visible[tile] || !fog.explored[tile]) { dirty = true; fog.explored[tile] = 1; }
    if (dirty) fog.revision++;
    fog.visible = next; fog.visibleTiles = tiles; fog.sources = list; fog.signature = signature;
    for (const site of z.sites ?? []) if (!site.discovered) {
      let found = false;
      for (let y = site.y; y < site.y + site.h && !found; y++) for (let x = site.x; x < site.x + site.w; x++) if (next[y * width + x]) { found = true; break; }
      if (found) discoverSite(state, site.id);
    }
  }
  for (const tile of fog.visibleTiles) if (tile < fog.heaps.length) fog.heaps[tile] = z.corpses?.[tile] ?? 0;
  return changed;
}
export function tickFog(state, dt) {
  const fog = zOf(state).fog;
  fog.elapsed += dt;
  if (fog.elapsed + 1e-9 >= CONFIG.zombie.fog.evalSeconds) { fog.elapsed %= CONFIG.zombie.fog.evalSeconds; recomputeFog(state); }
}
export function encodeFog(state) {
  const explored = zOf(state).fog.explored;
  let result = '';
  for (let i = 0; i < explored.length; i += 4) { let n = 0; for (let b = 0; b < 4 && i + b < explored.length; b++) n |= explored[i + b] << b; result += n.toString(16); }
  return result;
}
export function revealMap(state) {
  const z = zOf(state), fog = z.fog;
  if (fog.explored.some(v => !v)) { fog.explored.fill(1); fog.revision++; }
  for (const site of z.sites ?? []) discoverSite(state, site.id);
}
export function fogInfo(state, x, y, layer = 0) {
  const point = { x: Math.floor(x) + .5, y: Math.floor(y) + .5, layer };
  return { state: visibility(state, x, y, layer), sources: zOf(state).fog.sources.filter(s =>
    (point.x - s.x) ** 2 + (point.y - s.y) ** 2 <= s.radius ** 2 && citySight(state, s, point)).map(s => ({ ...s })) };
}
