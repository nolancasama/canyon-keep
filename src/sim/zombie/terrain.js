import { CONFIG } from '../../config.js';
import { ZOMBIE_MAP, ZOMBIE_SIZE } from '../../data/zombie/map.js';
import { invalidate, invalidateTerrainTile, keepDoor } from './graph.js';

const branch = state => state.zombie ?? state;
const terrainMap = state => branch(state).map?.map ?? ZOMBIE_MAP.map;
const rules = () => CONFIG.zombie.terrain;
const TERRAIN_SALT = 0x72ab19e3;

export function terrainSize(state) {
  const z = branch(state), map = terrainMap(state);
  return { width: z.terrainWidth ?? map[0].length, height: z.terrainHeight ?? map.length };
}

// Coordinate hashing uses its own salt, never the battle's mutable generator.
function noise(seed, index, salt = 0) {
  let value = (seed ^ TERRAIN_SALT ^ salt ^ Math.imul(index + 1, 0x9e3779b1)) >>> 0;
  value = Math.imul(value ^ value >>> 16, 0x85ebca6b);
  value = Math.imul(value ^ value >>> 13, 0xc2b2ae35);
  return ((value ^ value >>> 16) >>> 0) / 4294967296;
}

export function rubbleAt(state, tile) {
  return branch(state).rubble?.[tile] === 1;
}

export function isRubble(state, x, y) {
  const { width, height } = terrainSize(state);
  return Number.isInteger(x) && Number.isInteger(y) && x >= 0 && y >= 0 && x < width && y < height && rubbleAt(state, y * width + x);
}

// Fertility is immutable campaign terrain, packed eight tiles per byte.
export function isFertile(state, x, y) {
  const { width, height } = terrainSize(state);
  if (!Number.isInteger(x) || !Number.isInteger(y) || x < 0 || y < 0 || x >= width || y >= height) return false;
  const tile = y * width + x;
  return !!((branch(state).fertile?.[tile >> 3] ?? 0) & (1 << (tile & 7)));
}

export function fertileFootprint(state, pieces) {
  return pieces.length > 0 && pieces.filter(p => isFertile(state, p.x, p.y)).length / pieces.length >= CONFIG.zombie.fertile.shareNeeded;
}

/** Independent coordinate hashes leave all existing campaign random streams unchanged. */
export function generateFertile(state, seed) {
  const z = branch(state), map = terrainMap(state), { width, height } = terrainSize(state);
  const keep = z.keep ?? ZOMBIE_MAP.keep, entries = ZOMBIE_MAP.entries, r = CONFIG.zombie.fertile;
  const cx = keep.x + keep.w / 2, cy = keep.y + keep.h / 2, candidates = [];
  const field = new Uint8Array(Math.ceil(width * height / 8));
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const dx = Math.max(keep.x - (x + 0.5), 0, x + 0.5 - (keep.x + keep.w));
    const dy = Math.max(keep.y - (y + 0.5), 0, y + 0.5 - (keep.y + keep.h));
    const distance = Math.hypot(dx, dy);
    if (map[y]?.[x] === '.' && distance >= r.minDistance && distance <= r.maxDistance)
      candidates.push({ x, y, angle: Math.atan2(y + 0.5 - cy, x + 0.5 - cx), jitter: noise(seed, y * width + x, 0x6ce42b19) });
  }
  const phase = noise(seed, 0, 0x9a7845bd) * Math.PI * 2;
  for (let i = 0; i < r.patches; i++) {
    const angle = phase + i * Math.PI * 2 / r.patches;
    const gap = p => Math.abs(Math.atan2(Math.sin(p.angle - angle), Math.cos(p.angle - angle)));
    candidates.sort((a, b) => (gap(a) + a.jitter * 0.25) - (gap(b) + b.jitter * 0.25) || a.y - b.y || a.x - b.x);
    const center = candidates[0];
    if (!center) continue;
    const radius = r.minRadius + noise(seed, i, 0x44d97861) * (r.maxRadius - r.minRadius);
    const lobe = noise(seed, i, 0x2d0367ab) * Math.PI * 2;
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      if (map[y]?.[x] !== '.' || x >= keep.x && x < keep.x + keep.w && y >= keep.y && y < keep.y + keep.h || siteAt(state, x, y) || entries.some(e => e.x === x && e.y === y)) continue;
      const dx = x - center.x, dy = y - center.y, a = Math.atan2(dy, dx), tile = y * width + x;
      const edge = radius + 0.8 * Math.sin(3 * a + lobe) + 0.35 * (2 * noise(seed, tile, 0x71235aa1 + i) - 1);
      if (Math.hypot(dx, dy) <= edge) field[tile >> 3] |= 1 << (tile & 7);
    }
  }
  z.fertile = field;
  return field;
}

export function encodeFertile(state) {
  return Array.from(branch(state).fertile ?? [], byte => byte.toString(16).padStart(2, '0')).join('');
}

export function decodeFertile(encoded, size = ZOMBIE_SIZE * ZOMBIE_SIZE) {
  const bytes = Math.ceil(size / 8);
  if (typeof encoded !== 'string' || encoded.length !== bytes * 2 || !/^[0-9a-f]*$/.test(encoded)) throw new Error('Invalid fertile field');
  const result = new Uint8Array(bytes);
  for (let i = 0; i < bytes; i++) result[i] = Number.parseInt(encoded.slice(i * 2, i * 2 + 2), 16);
  if (size % 8 && result[bytes - 1] >> (size % 8)) throw new Error('Invalid fertile field');
  return result;
}

export function siteAt(state, x, y) {
  return branch(state).sites?.find(site => x >= site.x && x < site.x + site.w && y >= site.y && y < site.y + site.h) ?? null;
}

// City interiors and their door approaches are reserved for navigation.
export function cityReserved(state, x, y) {
  const z = state.zombie;
  if (!z.city) return false;
  const node = y * ZOMBIE_SIZE + x;
  return !!z.buildingAt[node] || z.city.buildings.some(b => b.doors.some(d => d.outside === node));
}

export function rubbleSpeedAt(state, x, y) {
  return isRubble(state, Math.floor(x), Math.floor(y)) ? rules().rubbleSpeed : 1;
}

/** Cosmetic only: recomputed from tile and terrain seed, never saved. */
export function rubbleVariant(state, tile) {
  return Math.floor(noise(branch(state).terrainSeed ?? 0, tile, 0x418df70b) * 4);
}

export function setRubbleTile(state, x, y, rubble, layer = 0) {
  const { width, height } = terrainSize(state), z = branch(state);
  if (!Number.isInteger(x) || !Number.isInteger(y) || x < 0 || y < 0 || x >= width || y >= height) return false;
  const value = rubble ? 1 : 0, tile = layer * width * height + y * width + x;
  if (layer !== 0 && (!z.city || layer === 1 || !Number.isInteger(layer) || layer < 0 || tile >= z.rubble.length)) return false;
  if (!rubble && !layer && siteAt(state, x, y)) return false;
  if ((z.rubble?.[tile] ?? 0) === value) return false;
  z.rubble ??= new Uint8Array(width * height);
  z.rubble[tile] = value;
  // A cleared wreck is gone for good (DESIGN_DECISIONS 2026-12-21, E).
  if (!value && z.wrecks?.[tile]) z.wrecks[tile] = 0;
  if (!value && z.demolitionRubble) delete z.demolitionRubble[tile];
  z.rubbleRevision = (z.rubbleRevision ?? 0) + 1;
  // Rubble under a heap adds to its ramp height (SPEC §16.31). With bodies
  // on or beside the tile, ramps may appear or vanish: rebuild topology.
  const near = [tile, x > 0 ? tile - 1 : -1, x < width - 1 ? tile + 1 : -1, y > 0 ? tile - width : -1, y < height - 1 ? tile + width : -1];
  if (near.some(t => t >= 0 && (z.corpses?.[t] ?? 0) > 0)) { z.rampRevision = (z.rampRevision ?? 0) + 1; invalidate(state); }
  else invalidateTerrainTile(state, tile);
  return true;
}

/** The caller owns any clearance reward. A cleared tile is an idempotent no-op. */
export function clearRubbleTile(state, x, y, layer = 0) {
  return setRubbleTile(state, x, y, false, layer);
}

export const SITE_VARIANTS = ['scrapyard', 'depot', 'factory', 'warehouse', 'office'];

/**
 * Elevated salvage buildings (SPEC §16.32): every site but a scrapyard stands
 * as one solid building over its footprint, with a walkable roof. They are
 * free to occupy (their ledger is zero, so they refund nothing) and are
 * priced only for repairs. A footprint already holding a structure or a
 * soldier (an older save) stays an open site. Returns the buildings raised.
 */
export function raiseSiteBuildings(state) {
  const z = branch(state), raised = [];
  for (const site of z.sites ?? []) {
    if (site.building !== undefined) continue;
    const spec = CONFIG.zombie.sites.buildings[site.variant];
    const covers = (x, y) => x >= site.x && x < site.x + site.w && y >= site.y && y < site.y + site.h;
    const blocked = z.structures.some(s => covers(s.x, s.y)) || [...(z.archers ?? [])].some(a => covers(Math.floor(a.x), Math.floor(a.y)) || a.post && covers(Math.floor(a.post.x), Math.floor(a.post.y)));
    if (!spec || blocked) { site.building = null; continue; }
    const building = state.nextId++, high = spec.height === 'high';
    for (let y = site.y; y < site.y + site.h; y++) for (let x = site.x; x < site.x + site.w; x++) z.structures.push({
      id: state.nextId++, building, type: 'salvagebuilding', variant: site.variant, site: site.id, high, x, y,
      hp: spec.hp, maxHp: spec.hp, cost: spec.tileCost, invest: [{ prep: 0, salvage: 0 }], destroyed: false, rubble: false });
    site.building = building; raised.push(building);
  }
  if (raised.length) { z.structureRevision = (z.structureRevision ?? 0) + 1; invalidate(state); }
  return raised;
}

/** Site selection has its own deterministic noise and never consumes battle RNG. */
export function generateSites(state, seed, options = {}) {
  const z = branch(state), map = options.map ?? terrainMap(state);
  const width = options.width ?? map[0].length, height = options.height ?? map.length;
  const keep = options.keep ?? z.keep ?? ZOMBIE_MAP.keep;
  const entries = options.entries ?? ZOMBIE_MAP.entries, door = options.door ?? keepDoor(keep);
  const r = CONFIG.zombie.sites, size = 3, cx = keep.x + keep.w / 2, cy = keep.y + keep.h / 2;
  const survival = z.campaign === 'survival' ? CONFIG.zombie.survival : null;
  const variants = SITE_VARIANTS, sites = [];
  const phase = noise(seed, 0, 0x2af31ec7) * Math.PI * 2;
  const candidates = [];
  for (let y = 0; y <= height - size; y++) for (let x = 0; x <= width - size; x++) {
    let valid = true;
    // The same one-tile structure margin preserved by old-save migration
    // also keeps a generated site from making an existing foundation illegal.
    for (let yy = y - r.margin; yy < y + size + r.margin && valid; yy++) for (let xx = x - r.margin; xx < x + size + r.margin; xx++) {
      const cell = map[yy]?.[xx];
      if (cell === undefined || cell === '#' || cell === 'T' ||
          xx >= keep.x && xx < keep.x + keep.w && yy >= keep.y && yy < keep.y + keep.h ||
          xx === door.x && yy === door.y || z.structures?.some(s => s.x === xx && s.y === yy)) { valid = false; break; }
    }
    if (!valid || entries.some(entry => {
      const dx = Math.max(x - entry.x, 0, entry.x - (x + size - 1));
      const dy = Math.max(y - entry.y, 0, entry.y - (y + size - 1));
      return Math.max(dx, dy) <= rules().entryMargin;
    })) continue;
    // Tile centres define the distance of the nearest footprint tile.
    const dx = Math.max(x + 0.5 - cx, 0, cx - (x + size - 0.5));
    const dy = Math.max(y + 0.5 - cy, 0, cy - (y + size - 0.5));
    candidates.push({ x, y, distance: Math.hypot(dx, dy), angle: Math.atan2(y + size / 2 - cy, x + size / 2 - cx), jitter: noise(seed, y * width + x, 0x51bc02a9) });
  }
  const count = survival?.siteCount ?? r.count;
  for (let i = 0; i < count; i++) {
    const near = i === 0, min = near ? survival?.firstMin ?? r.nearMin : r.farMin;
    const max = near ? survival ? survival.firstMax - size : r.nearMax : r.farMax;
    const angle = phase + (near ? 0 : (i - 1) * Math.PI * 2 / Math.max(1, count - 1));
    const angleGap = a => Math.abs(Math.atan2(Math.sin(a - angle), Math.cos(a - angle)));
    const choices = candidates.filter(p => p.distance >= min && p.distance <= max && !sites.some(s => p.x < s.x + s.w + r.margin && p.x + size + r.margin > s.x && p.y < s.y + s.h + r.margin && p.y + size + r.margin > s.y));
    choices.sort((a, b) => (angleGap(a.angle) + a.jitter * r.angleJitter) - (angleGap(b.angle) + b.jitter * r.angleJitter) || a.y - b.y || a.x - b.x);
    const choice = choices[0];
    if (!choice) continue; // Smaller custom maps can have no eligible annulus.
    const available = survival ? Object.keys(r.buildings) : variants;
    const variant = available[Math.floor(noise(seed, i, 0x187ef639) * available.length)];
    sites.push({ id: i + 1, variant, x: choice.x, y: choice.y, w: size, h: size,
      slots: r.slots, reserve: near ? r.nearReserve : r.farReserve, startingReserve: near ? r.nearReserve : r.farReserve, discovered: near, target: near && !survival ? r.nearTarget : 0 });
  }
  z.sites = sites;
  z.rubble ??= new Uint8Array(width * height);
  for (const site of sites) for (let y = site.y; y < site.y + site.h; y++) for (let x = site.x; x < site.x + site.w; x++) z.rubble[y * width + x] = 1;
  z.rubbleRevision = (z.rubbleRevision ?? 0) + 1;
  invalidate(state);
  return sites;
}

/** Map dimensions and map data are parameters so larger maps need no terrain rewrite. */
export function generateRubble(state, seed, options = {}) {
  const z = branch(state), map = options.map ?? terrainMap(state);
  const width = options.width ?? map[0].length, height = options.height ?? map.length;
  const keep = options.keep ?? z.keep ?? ZOMBIE_MAP.keep;
  const entries = options.entries ?? ZOMBIE_MAP.entries, door = options.door ?? keepDoor(keep);
  const rubble = new Uint8Array(width * height), r = rules();
  const cx = keep.x + keep.w / 2, cy = keep.y + keep.h / 2;
  const phase = noise(seed, 0, 0x73db90ac) * 2 * Math.PI;
  const patchSize = r.clearPatchSize, patchWidth = Math.ceil(width / patchSize);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const tile = y * width + x, cell = map[y]?.[x];
    if (cell === '#' || cell === 'T') continue;
    if (x >= keep.x && x < keep.x + keep.w && y >= keep.y && y < keep.y + keep.h || x === door.x && y === door.y) continue;
    if (entries.some(entry => Math.max(Math.abs(entry.x - x), Math.abs(entry.y - y)) <= r.entryMargin)) continue;
    // A broad, seed-specific lobe leaves coherent room for buildings; local
    // jitter keeps the edge ragged. The combined noise stays inside [-1, 1].
    const angle = Math.atan2(y + 0.5 - cy, x + 0.5 - cx);
    const edgeNoise = r.startCoherence * Math.sin(angle + phase) + (1 - r.startCoherence) * (2 * noise(seed, tile) - 1);
    const radius = r.startRadius + edgeNoise * r.startNoise;
    if (Math.hypot(x + 0.5 - cx, y + 0.5 - cy) <= radius) continue;
    const patch = Math.floor(y / patchSize) * patchWidth + Math.floor(x / patchSize);
    if (noise(seed, patch, 0x18bbcc31) < r.clearPatchShare) continue;
    rubble[tile] = 1;
  }
  z.terrainSeed = seed >>> 0;
  z.terrainWidth = width; z.terrainHeight = height;
  z.rubble = rubble;
  generateSites(state, seed, { ...options, map, width, height, keep, entries, door });
  z.rubbleRevision = (z.rubbleRevision ?? 0) + 1;
  invalidate(state);
  return rubble;
}

/** Four binary terrain tiles per hex digit; no DOM/base64 dependencies. */
export function encodeRubble(state) {
  const z = branch(state), { width, height } = terrainSize(state), size = z.city ? z.rubble.length : width * height;
  let result = '';
  for (let tile = 0; tile < size; tile += 4) {
    let nibble = 0;
    for (let bit = 0; bit < 4 && tile + bit < size; bit++) nibble |= (z.rubble?.[tile + bit] ?? 0) << bit;
    result += nibble.toString(16);
  }
  return result;
}

export function decodeRubble(encoded, size = ZOMBIE_SIZE * ZOMBIE_SIZE) {
  if (typeof encoded !== 'string' || encoded.length !== Math.ceil(size / 4) || !/^[0-9a-f]+$/.test(encoded)) throw new Error('Invalid rubble field');
  const result = new Uint8Array(size);
  for (let i = 0; i < encoded.length; i++) {
    const nibble = Number.parseInt(encoded[i], 16);
    for (let bit = 0; bit < 4; bit++) {
      const value = nibble >> bit & 1, tile = i * 4 + bit;
      if (tile < size) result[tile] = value;
      else if (value) throw new Error('Invalid rubble field');
    }
  }
  return result;
}
