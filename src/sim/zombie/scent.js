import { CONFIG } from '../../config.js';
import { keepDoor } from './graph.js';
import { terrainSize } from './terrain.js';

const rules = () => CONFIG.zombie.scent;
const assetCaches = new WeakMap();

/** Persisted values only; caches remain outside simulation state. */
export function ensureScent(state) {
  return state.zombie.scent ??= { cells: {}, accumulator: 0, revision: 0 };
}

function cellIndex(state, x, y) {
  const { width, height } = terrainSize(state), cell = rules().cell;
  if (!Number.isFinite(x) || !Number.isFinite(y) || x < 0 || y < 0 || x >= width || y >= height) return null;
  return Math.floor(y / cell) * Math.ceil(width / cell) + Math.floor(x / cell);
}

/** Simulation getter. UI callers must separately require explored tiles. */
export function scentAt(state, x, y) {
  const index = cellIndex(state, x, y);
  return index === null ? 0 : state.zombie.scent?.cells[index] ?? 0;
}

function assetCells(state, asset) {
  const cells = new Set();
  let pieces = asset.pieces;
  if (!pieces && asset.building != null) pieces = state.zombie.structures.filter(p => p.building === asset.building);
  if (pieces?.length) {
    for (const p of pieces) { const cell = cellIndex(state, p.x, p.y); if (cell !== null) cells.add(cell); }
  } else {
    for (let y = asset.y; y < asset.y + (asset.h ?? 1); y++) for (let x = asset.x; x < asset.x + (asset.w ?? 1); x++) {
      const cell = cellIndex(state, x, y); if (cell !== null) cells.add(cell);
    }
  }
  return cells;
}

export function assetScent(state, asset) {
  let value = 0;
  for (const cell of assetCells(state, asset)) value = Math.max(value, state.zombie.scent?.cells[cell] ?? 0);
  return value;
}

export function scentLevel(value) {
  const levels = rules().levels;
  return value >= levels.veryHigh ? 'Very High' : value >= levels.high ? 'High' : value >= levels.moderate ? 'Moderate' : value >= levels.low ? 'Low' : null;
}

/** Call only from running preparation, siege, or aftermath simulation. */
export function stepScent(state, dt) {
  if (!(dt > 0) || !Number.isFinite(dt)) return;
  const scent = ensureScent(state), cfg = rules(), z = state.zombie;
  scent.accumulator += dt;
  while (scent.accumulator + 1e-9 >= cfg.step) {
    scent.accumulator = Math.max(0, scent.accumulator - cfg.step);
    const gains = {};
    // Every shelter uses a single stable source cell rather than its occupants'
    // perimeter positions, which can differ after an evacuation.
    const shelters = new Map();
    for (const piece of z.structures) if (piece.type === 'house' && !piece.destroyed && piece.hp > 0 && !shelters.has(piece.building)) shelters.set(piece.building, piece);
    for (const civilian of z.civilians) {
      if (civilian.alive === false) continue;
      const shelter = civilian.sheltered ? shelters.get(civilian.home) : null;
      const position = civilian.sheltered ? shelter ?? keepDoor(z.keep) : civilian;
      const cell = cellIndex(state, position.x, position.y);
      if (cell === null) continue;
      const gain = civilian.sheltered ? cfg.shelterGain : ['working', 'farming'].includes(civilian.work?.state) ? cfg.workGain : cfg.walkGain;
      gains[cell] = (gains[cell] ?? 0) + gain * cfg.step;
    }
    for (const [cell, gain] of Object.entries(gains)) scent.cells[cell] = Math.min(cfg.max, (scent.cells[cell] ?? 0) + gain);
    const decay = Math.pow(0.5, cfg.step / cfg.halfLife);
    for (const [cell, value] of Object.entries(scent.cells)) {
      const next = value * decay;
      if (next < cfg.prune) delete scent.cells[cell];
      else scent.cells[cell] = next;
    }
    scent.revision++;
  }
}

/** Footprint cells overlap naturally: each grid cell is consumed only once. */
export function consumeAssetScent(state, asset, factor = CONFIG.zombie.investigation.scentConsume) {
  const scent = ensureScent(state);
  let changed = false;
  for (const cell of assetCells(state, asset)) if (scent.cells[cell] !== undefined) {
    const value = scent.cells[cell] * factor;
    if (value < rules().prune) delete scent.cells[cell]; else scent.cells[cell] = value;
    changed = true;
  }
  if (changed) scent.revision++;
}

/** Geometry survives scent steps and consumption; only construction invalidates it. */
function cachedAssets(state) {
  const z = state.zombie, previous = assetCaches.get(z);
  if (previous && previous.structureRevision === z.structureRevision && previous.structures === z.structures && previous.structureCount === z.structures.length && previous.sites === z.sites && previous.siteCount === (z.sites?.length ?? 0)) return previous;
  const groups = new Map(), assets = [];
  for (const piece of z.structures) {
    if (!['farm', 'house', 'salvagebuilding'].includes(piece.type) || piece.destroyed || !(piece.hp > 0)) continue;
    const key = `${piece.type}:${piece.building ?? piece.id}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(piece);
  }
  for (const pieces of groups.values()) {
    const first = pieces[0], site = first.type === 'salvagebuilding' ? z.sites?.find(s => s.id === first.site) : null;
    const kind = first.type === 'salvagebuilding' ? site?.variant ?? first.variant : first.type;
    const x = Math.min(...pieces.map(p => p.x)), y = Math.min(...pieces.map(p => p.y));
    const asset = { key: `${kind}:${first.building ?? first.id}`, kind, building: first.building ?? first.id, x, y,
      w: Math.max(...pieces.map(p => p.x)) - x + 1, h: Math.max(...pieces.map(p => p.y)) - y + 1, pieces, ...(site ? { site } : {}) };
    assets.push(asset);
  }
  for (const site of z.sites ?? []) if (site.variant === 'scrapyard') {
    const asset = { key: `scrapyard:${site.id}`, kind: 'scrapyard', building: site.id, x: site.x, y: site.y, w: site.w, h: site.h, site };
    // Site ids and building ids are separate namespaces; an open yard has no pieces.
    asset.pieces = [];
    assets.push(asset);
  }
  const cached = { structureRevision: z.structureRevision, structures: z.structures, structureCount: z.structures.length,
    sites: z.sites, siteCount: z.sites?.length ?? 0, assets, byKey: new Map(assets.map(asset => [asset.key, asset])) };
  assetCaches.set(z, cached);
  return cached;
}

function scoredAssets(state) {
  const cached = cachedAssets(state), scent = ensureScent(state);
  if (cached.scent !== scent || cached.revision !== scent.revision) {
    for (const asset of cached.assets) asset.scent = assetScent(state, asset);
    cached.scented = cached.assets.filter(asset => asset.scent >= CONFIG.zombie.investigation.threshold);
    cached.scent = scent; cached.revision = scent.revision;
  }
  return cached;
}

/** Shared scores use cached geometry, including after another zombie consumes scent. */
export function scentedAssets(state) {
  return scoredAssets(state).scented;
}

/** A commitment survives scent falling below the threshold until the asset is gone. */
export function investigationAsset(state, key) {
  return scoredAssets(state).byKey.get(key) ?? null;
}

export function validateScent(state) {
  const scent = state.zombie.scent, { width, height } = terrainSize(state), cfg = rules();
  const count = Math.ceil(width / cfg.cell) * Math.ceil(height / cfg.cell);
  if (!scent || !scent.cells || Object.getPrototypeOf(scent.cells) !== Object.prototype || !Number.isFinite(scent.accumulator) || scent.accumulator < 0 || scent.accumulator >= cfg.step || !Number.isSafeInteger(scent.revision) || scent.revision < 0) throw new Error('Invalid scent grid');
  for (const [key, value] of Object.entries(scent.cells)) {
    const cell = Number(key);
    if (!Number.isSafeInteger(cell) || String(cell) !== key || cell < 0 || cell >= count || !Number.isFinite(value) || value < cfg.prune || value > cfg.max) throw new Error('Invalid scent cell');
  }
}
