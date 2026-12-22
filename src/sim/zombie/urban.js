// Urban wasteland generation (DESIGN_DECISIONS 2026-12-21, E). New campaigns
// only: older saves keep generateRubble's output and get no road layer.
// Streets form a grid of blocks; rubble sits on ruined blocks and sparse
// debris on the road. Wrecks are rubble tiles with a wreck attribute.
import { CONFIG } from '../../config.js';
import { ZOMBIE_MAP } from '../../data/zombie/map.js';
import { invalidate } from './graph.js';
import { generateSites } from './terrain.js';

const SALT = 0x5ce1a7d3;
function noise(seed, index, salt = 0) {
  let value = (seed ^ SALT ^ salt ^ Math.imul(index + 1, 0x9e3779b1)) >>> 0;
  value = Math.imul(value ^ value >>> 16, 0x85ebca6b);
  value = Math.imul(value ^ value >>> 13, 0xc2b2ae35);
  return ((value ^ value >>> 16) >>> 0) / 4294967296;
}
const rules = () => CONFIG.zombie.urban;

// Road layer codes. Markings follow the street: ROAD_EW runs east-west.
export const ROAD = { none: 0, sidewalk: 1, ew: 2, ns: 3, junction: 4, crossEW: 5, crossNS: 6 };
export const ROAD_MAX = 6;
export const WRECK_KINDS = ['car', 'van', 'truck', 'bus', 'container'];
// A wreck tile packs kind (1-5), direction (0 east-west, 1 north-south) and
// its part index along the vehicle.
export const packWreck = (kind, dir, part) => kind | dir << 3 | part << 4;
export const unpackWreck = value => ({ kind: WRECK_KINDS[(value & 7) - 1], dir: value >> 3 & 1, part: value >> 4 });
export const validWreck = value => {
  const kind = WRECK_KINDS[(value & 7) - 1];
  return Number.isInteger(value) && !!kind && (value >> 4) < rules().wrecks[kind].length && value < 256;
};

export function roadAt(state, tile) { return state.zombie.roads?.[tile] ?? 0; }
export function wreckAt(state, tile) {
  const value = state.zombie.wrecks?.[tile] ?? 0;
  return value ? unpackWreck(value) : null;
}
/** Salvage paid for clearing this tile: wreck scrap instead of rubble scrap. */
export function clearPayout(state, tile) {
  const wreck = wreckAt(state, tile);
  return wreck ? rules().wrecks[wreck.kind].scrap : CONFIG.zombie.rubbleSalvage;
}

export function generateUrban(state, seed, options = {}) {
  const z = state.zombie, map = options.map ?? z.map?.map ?? ZOMBIE_MAP.map;
  const width = map[0].length, height = map.length, size = width * height;
  const keep = z.keep ?? ZOMBIE_MAP.keep, entries = ZOMBIE_MAP.entries, door = CONFIG.zombie.keepDoor;
  const t = CONFIG.zombie.terrain, u = rules(), S = u.streetSpacing;
  const ox = Math.floor(noise(seed, 0, 0x11) * S), oy = Math.floor(noise(seed, 1, 0x11) * S);
  const band = v => (((v % S) + S) % S); // 0 sidewalk, 1-2 asphalt, 3 sidewalk; 4+ block
  const roads = new Uint8Array(size), rubble = new Uint8Array(size), wrecks = new Uint8Array(size);
  const cx = keep.x + keep.w / 2, cy = keep.y + keep.h / 2, phase = noise(seed, 2, 0x22) * 2 * Math.PI;
  const inKeep = (x, y) => x >= keep.x && x < keep.x + keep.w && y >= keep.y && y < keep.y + keep.h;
  // The same protected ground as the classic map: keep, door, entries and a
  // ragged clear lobe around the keep for the starting settlement.
  const reserved = (x, y) => {
    const cell = map[y]?.[x];
    if (cell === '#' || cell === 'T' || inKeep(x, y) || x === door.x && y === door.y) return true;
    if (entries.some(e => Math.max(Math.abs(e.x - x), Math.abs(e.y - y)) <= t.entryMargin)) return true;
    const angle = Math.atan2(y + .5 - cy, x + .5 - cx);
    const edge = t.startCoherence * Math.sin(angle + phase) + (1 - t.startCoherence) * (2 * noise(seed, y * width + x, 0x33) - 1);
    return Math.hypot(x + .5 - cx, y + .5 - cy) <= t.startRadius + edge * t.startNoise;
  };
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const tile = y * width + x, cell = map[y][x];
    if (cell === '#' || cell === 'T' || inKeep(x, y)) continue;
    const bx = band(x - ox), by = band(y - oy), vx = bx < 4, vy = by < 4;
    const ax = bx === 1 || bx === 2, ay = by === 1 || by === 2;
    let code = ROAD.none;
    if (vx && vy) code = ax && ay ? ROAD.junction : ax ? ROAD.crossNS : ay ? ROAD.crossEW : ROAD.sidewalk;
    else if (vx) code = ax ? ROAD.ns : ROAD.sidewalk;
    else if (vy) code = ay ? ROAD.ew : ROAD.sidewalk;
    roads[tile] = code;
    if (reserved(x, y)) continue;
    if (code === ROAD.none) {
      const block = Math.floor((y - oy) / S) * 97 + Math.floor((x - ox) / S);
      if (noise(seed, block, 0x44) < u.lotShare) continue; // an open lot
      if (noise(seed, tile, 0x55) < u.blockRubble) rubble[tile] = 1;
    } else if (noise(seed, tile, 0x66) < u.roadDebris) rubble[tile] = 1;
  }
  // Wrecks park along straight lanes, laid in the street's direction.
  const weights = WRECK_KINDS.map(k => u.wrecks[k].share), total = weights.reduce((a, b) => a + b, 0);
  for (let tile = 0; tile < size; tile++) {
    const code = roads[tile];
    if (code !== ROAD.ew && code !== ROAD.ns || wrecks[tile] || noise(seed, tile, 0x77) >= u.wreckDensity) continue;
    let pick = noise(seed, tile, 0x88) * total, k = 0;
    while (pick >= weights[k] && k < weights.length - 1) pick -= weights[k++];
    const dir = code === ROAD.ns ? 1 : 0, step = dir ? width : 1, length = u.wrecks[WRECK_KINDS[k]].length;
    const tiles = Array.from({ length }, (_, i) => tile + i * step);
    if (tiles.some(t2 => t2 >= size || roads[t2] !== code || wrecks[t2] || reserved(t2 % width, Math.floor(t2 / width)) ||
      !dir && Math.floor(t2 / width) !== Math.floor(tile / width))) continue;
    tiles.forEach((t2, part) => { wrecks[t2] = packWreck(k + 1, dir, part); rubble[t2] = 1; });
  }
  z.mapStyle = 'urban';
  z.terrainSeed = seed >>> 0;
  z.terrainWidth = width; z.terrainHeight = height;
  z.rubble = rubble; z.roads = roads; z.wrecks = wrecks;
  // Salvage sites are ruined buildings: they take their tiles off the street.
  generateSites(state, seed, { map, width, height, keep, entries, door });
  for (const site of z.sites) for (let y = site.y; y < site.y + site.h; y++) for (let x = site.x; x < site.x + site.w; x++) {
    roads[y * width + x] = ROAD.none; wrecks[y * width + x] = 0;
  }
  z.rubbleRevision = (z.rubbleRevision ?? 0) + 1;
  invalidate(state);
  return rubble;
}

// Saves: one hex digit per road tile; wrecks as a sparse [tile, value] list.
export const encodeRoads = roads => Array.from(roads, v => v.toString(16)).join('');
export function decodeRoads(text, size) {
  if (typeof text !== 'string' || text.length !== size || !new RegExp(`^[0-${ROAD_MAX}]+$`).test(text)) throw new Error('Invalid road layer');
  return Uint8Array.from(text, ch => Number(ch));
}
export function encodeWrecks(wrecks) {
  const list = [];
  for (let t = 0; t < wrecks.length; t++) if (wrecks[t]) list.push([t, wrecks[t]]);
  return list;
}
export function decodeWrecks(list, size, rubble) {
  const wrecks = new Uint8Array(size);
  if (!Array.isArray(list)) throw new Error('Invalid wrecks');
  for (const entry of list) {
    const [t, value] = Array.isArray(entry) ? entry : [];
    if (!Number.isInteger(t) || t < 0 || t >= size || wrecks[t] || !validWreck(value) || rubble[t] !== 1) throw new Error('Invalid wrecks');
    wrecks[t] = value;
  }
  return wrecks;
}
