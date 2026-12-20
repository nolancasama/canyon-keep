import { CONFIG } from '../../config.js';
import { ZOMBIE_MAP, ZOMBIE_SIZE } from '../../data/zombie/map.js';
import { invalidate } from './graph.js';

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

export function rubbleSpeedAt(state, x, y) {
  return isRubble(state, Math.floor(x), Math.floor(y)) ? rules().rubbleSpeed : 1;
}

/** Cosmetic only: recomputed from tile and terrain seed, never saved. */
export function rubbleVariant(state, tile) {
  return Math.floor(noise(branch(state).terrainSeed ?? 0, tile, 0x418df70b) * 4);
}

export function setRubbleTile(state, x, y, rubble) {
  const { width, height } = terrainSize(state), z = branch(state);
  if (!Number.isInteger(x) || !Number.isInteger(y) || x < 0 || y < 0 || x >= width || y >= height) return false;
  const value = rubble ? 1 : 0, tile = y * width + x;
  if ((z.rubble?.[tile] ?? 0) === value) return false;
  z.rubble ??= new Uint8Array(width * height);
  z.rubble[tile] = value;
  z.rubbleRevision = (z.rubbleRevision ?? 0) + 1;
  invalidate(state);
  return true;
}

/** The caller owns any clearance reward. A cleared tile is an idempotent no-op. */
export function clearRubbleTile(state, x, y) {
  return setRubbleTile(state, x, y, false);
}

/** Map dimensions and map data are parameters so larger maps need no terrain rewrite. */
export function generateRubble(state, seed, options = {}) {
  const z = branch(state), map = options.map ?? terrainMap(state);
  const width = options.width ?? map[0].length, height = options.height ?? map.length;
  const keep = options.keep ?? z.keep ?? ZOMBIE_MAP.keep;
  const entries = options.entries ?? ZOMBIE_MAP.entries, door = options.door ?? CONFIG.zombie.keepDoor;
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
  z.rubbleRevision = (z.rubbleRevision ?? 0) + 1;
  invalidate(state);
  return rubble;
}

/** Four binary terrain tiles per hex digit; no DOM/base64 dependencies. */
export function encodeRubble(state) {
  const z = branch(state), { width, height } = terrainSize(state), size = width * height;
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
