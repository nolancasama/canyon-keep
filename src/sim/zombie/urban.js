// Urban wasteland generation (DESIGN_DECISIONS 2026-12-21, E). New campaigns
// only: older saves keep generateRubble's output and get no road layer.
// Streets form a grid of blocks; rubble sits on ruined blocks and sparse
// debris on the road. Wrecks are rubble tiles with a wreck attribute.
import { CONFIG } from '../../config.js';
import { ZOMBIE_MAP } from '../../data/zombie/map.js';
import { invalidate, keepDoor } from './graph.js';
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
export const ROAD = { none: 0, sidewalk: 1, ew: 2, ns: 3, junction: 4, crossEW: 5, crossNS: 6, alley: 7 };
export const ROAD_MAX = 7;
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
/**
 * Salvage paid for clearing this tile: wreck scrap instead of rubble scrap.
 * Road debris on version-2 maps is mostly dust and broken asphalt: only a
 * seeded share of it pays, so burying the streets adds little scrap
 * (DESIGN_DECISIONS 2026-12-23).
 */
export function clearPayout(state, tile) {
  const wreck = wreckAt(state, tile), z = state.zombie;
  const demolition = z.demolitionRubble?.[tile];
  if (demolition) return CONFIG.zombie.survival.city.demolition.rubbleSalvage[demolition];
  if (wreck) return rules().wrecks[wreck.kind].scrap;
  if ((z.urbanVersion ?? 1) >= 2 && z.roads?.[tile] && noise(z.terrainSeed ?? 0, tile, 0xa1) >= rules().roadScrapShare) return 0;
  return CONFIG.zombie.rubbleSalvage;
}

// Street geometry from the seed alone, so renderers and old saves agree.
function streetFrame(seed) {
  const S = rules().streetSpacing;
  return { S, ox: Math.floor(noise(seed, 0, 0x11) * S), oy: Math.floor(noise(seed, 1, 0x11) * S) };
}
function lotAt(seed, x, y) {
  const { S, ox, oy } = streetFrame(seed);
  const block = Math.floor((y - oy) / S) * 97 + Math.floor((x - ox) / S);
  return noise(seed, block, 0x44) < rules().lotShare;
}
// Smooth seeded value noise in [0,1): how buried a stretch of street is.
export function smooth(seed, x, y, cell, salt) {
  const gx = Math.floor(x / cell), gy = Math.floor(y / cell), fx = x / cell - gx, fy = y / cell - gy;
  const v = (i, j) => noise(seed, (gy + j + 64) * 997 + gx + i + 64, salt);
  const sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
  return (v(0, 0) * (1 - sx) + v(1, 0) * sx) * (1 - sy) + (v(0, 1) * (1 - sx) + v(1, 1) * sx) * sy;
}

/**
 * What a tile was before the collapse (render and clearance only; never
 * saved): 'road', 'sidewalk', 'footprint' (a former building), 'lot' or
 * 'ground'. Classic maps are all 'ground'.
 */
export function surfaceAt(state, tile) {
  const z = state.zombie, code = z.roads?.[tile];
  if (!z.roads) return 'ground';
  if (code === ROAD.sidewalk) return 'sidewalk';
  if (code) return 'road';
  if (z.city) return z.buildingAt[tile] ? 'footprint' : 'lot';
  const width = z.terrainWidth ?? 64, x = tile % width, y = Math.floor(tile / width);
  return lotAt(z.terrainSeed ?? 0, x, y) ? 'lot' : 'footprint';
}

/**
 * The starting settlement's reclaimed ground (render only): 0 outside, else
 * how deep inside the ragged lobe the tile lies, 1 at the keep. Survivors dug
 * up the streets here, so pavement gives way to soil and gravel.
 */
export function reclaimedDepth(state, x, y) {
  const z = state.zombie, keep = z.keep ?? ZOMBIE_MAP.keep, t = CONFIG.zombie.terrain, seed = z.terrainSeed ?? 0;
  if (z.city) return 0;
  const width = z.terrainWidth ?? 64;
  const cx = keep.x + keep.w / 2, cy = keep.y + keep.h / 2, phase = noise(seed, 2, 0x22) * 2 * Math.PI;
  const angle = Math.atan2(y + .5 - cy, x + .5 - cx);
  const edge = t.startCoherence * Math.sin(angle + phase) + (1 - t.startCoherence) * (2 * noise(seed, y * width + x, 0x33) - 1);
  const radius = t.startRadius + edge * t.startNoise, d = Math.hypot(x + .5 - cx, y + .5 - cy);
  return d <= radius ? Math.min(1, (radius - d) / 3 + .01) : 0;
}

export function generateUrban(state, seed, options = {}) {
  const z = state.zombie, map = options.map ?? z.map?.map ?? ZOMBIE_MAP.map;
  const width = map[0].length, height = map.length, size = width * height;
  const keep = z.keep ?? ZOMBIE_MAP.keep, entries = ZOMBIE_MAP.entries;
  const door = keepDoor(keep);
  const t = CONFIG.zombie.terrain, u = rules(), S = u.streetSpacing;
  const ox = Math.floor(noise(seed, 0, 0x11) * S), oy = Math.floor(noise(seed, 1, 0x11) * S);
  const band = v => (((v % S) + S) % S); // 0 sidewalk, 1-2 asphalt, 3 sidewalk; 4+ block
  const roads = new Uint8Array(size), rubble = new Uint8Array(size), wrecks = new Uint8Array(size), roadTiles = [];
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
    } else roadTiles.push(tile);
  }
  // Streets lie buried (DESIGN_DECISIONS 2026-12-23): irregular drifts from
  // smooth noise, thicker where a ruined block spills onto the sidewalk,
  // thinner across junctions, so stretches of road stay recognisable.
  for (const tile of roadTiles) {
    const x = tile % width, y = Math.floor(tile / width), code = roads[tile];
    let p = u.roadCover + (smooth(seed, x, y, u.roadCoverCell, 0xb2) - .5) * 2 * u.roadCoverVariation;
    const spill = [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => roads[(y + dy) * width + x + dx] === ROAD.none && rubble[(y + dy) * width + x + dx]);
    if (spill) p += u.roadSpill;
    if (code === ROAD.junction || code === ROAD.crossEW || code === ROAD.crossNS) p -= u.junctionClear;
    if (noise(seed, tile, 0x66) < p) rubble[tile] = 1;
  }
  // Wrecks park along straight lanes, laid in the street's direction; the
  // occasional car or van was abandoned mid-junction after a crash.
  const weights = WRECK_KINDS.map(k => u.wrecks[k].share), total = weights.reduce((a, b) => a + b, 0);
  for (let tile = 0; tile < size; tile++) {
    const code = roads[tile];
    if (code === ROAD.junction && !wrecks[tile] && !reserved(tile % width, Math.floor(tile / width)) && noise(seed, tile, 0x79) < u.junctionWrecks) {
      const k = noise(seed, tile, 0x7a) < .7 ? 0 : 1;
      wrecks[tile] = packWreck(k + 1, noise(seed, tile, 0x7b) < .5 ? 0 : 1, 0); rubble[tile] = 1;
      continue;
    }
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
  z.urbanVersion = 2;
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
export function decodeRoads(text, size, version = 2) {
  const max = version === 3 ? ROAD_MAX : ROAD.crossNS;
  if (typeof text !== 'string' || text.length !== size || !new RegExp(`^[0-${max}]+$`).test(text)) throw new Error('Invalid road layer');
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
