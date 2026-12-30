import { CONFIG } from '../../config.js';
import { ZOMBIE_MAP } from '../../data/zombie/map.js';
import { createRng, random } from '../rng.js';
import { W, N, levelOf, graph, invalidate, centerOf, routeDistances, approachNodes } from './graph.js';
import { ROAD, smooth, packWreck, WRECK_KINDS } from './urban.js';
import { layoutFor, validateLayout, markEdge, integer, pick, tiles, point } from './city-layout.js';

const rules = () => CONFIG.zombie.survival.city;
const area = b => b.w * b.h;
const center = b => ({ x: b.x + b.w / 2, y: b.y + b.h / 2 });
const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const directions = [-W, 1, W, -1];
const shuffled = (rng, list) => list.map(v => [random(rng), v]).sort((a, b) => a[0] - b[0]).map(pair => pair[1]);

// The outer streets straddle the fixed entry coordinates. The middle
// arterial can shift provided the neighbouring blocks still fit two lots.
function axis(rng, lane) {
  const west = integer(rng, 15, 16), east = integer(rng, 45, 46);
  const middle = integer(rng, west + 14, east - 15);
  const roads = new Uint8Array(W), blocks = [];
  let start = 0;
  for (const [at, width] of [[west, 3], [middle, 4], [east, 3], [W, 0]]) {
    blocks.push({ start, size: at - start });
    roads.fill(ROAD.sidewalk, at, at + width);
    roads.fill(lane, at + 1, at + width - 1);
    start = at + width;
  }
  return { roads, blocks };
}

function streets(z, rng) {
  const xs = axis(rng, ROAD.ns), ys = axis(rng, ROAD.ew);
  for (let y = 0; y < W; y++) for (let x = 0; x < W; x++) {
    const a = xs.roads[x], b = ys.roads[y];
    let road = a || b;
    if (a && b) road = a === ROAD.ns && b === ROAD.ew ? ROAD.junction :
      a === ROAD.ns ? ROAD.crossNS : b === ROAD.ew ? ROAD.crossEW : ROAD.sidewalk;
    z.roads[y * W + x] = road;
  }
  const corners = shuffled(rng, ['school', 'warehouse', 'parking', 'supermarket']);
  const lots = [], { dimensions, buildings } = rules();
  // Four central blocks and the school keep a single merged lot. Other
  // blocks can split along their longer axis, with one shared alley.
  const blocks = xs.blocks.length * ys.blocks.length, eligible = blocks - 5;
  const paired = integer(rng, buildings[0] - blocks, Math.min(eligible, buildings[1] - blocks));
  const split = shuffled(rng, Array.from({ length: eligible }, (_, i) => i < paired));
  for (const [j, row] of ys.blocks.entries()) for (const [i, col] of xs.blocks.entries()) {
    const outerX = i === 0 || i === 3, outerY = j === 0 || j === 3;
    const block = { x: col.start, y: row.start, w: col.size, h: row.size };
    const type = outerX && outerY ? corners.pop() : null;
    if (type) block.type = type;
    const { x, y, w, h } = block;
    if (type === 'school') {
      block.w = dimensions.school.w[1];
      lots.push(block, { x: x + block.w, y, w: w - block.w, h, type: 'school yard' });
    } else if (!outerX && !outerY || !split.pop()) {
      lots.push(block);
    } else if (outerX) {
      const min = dimensions[type ?? 'apartment'].w[0];
      const width = integer(rng, min, w - 1 - dimensions.shop.w[0]);
      for (let r = y; r < y + h; r++) z.roads[r * W + x + width] = ROAD.alley;
      lots.push({ ...block, w: width }, { x: x + width + 1, y, w: w - width - 1, h });
    } else {
      const height = integer(rng, dimensions.office.h[0], h - 1 - dimensions.shop.h[0]);
      const top = j === 0 ? height : h - height - 1;
      z.roads.fill(ROAD.alley, (y + top) * W + x, (y + top) * W + x + w);
      lots.push({ ...block, h: top }, { x, y: y + top + 1, w, h: h - top - 1 });
    }
  }
  return lots;
}

// A lot's district (residential, commercial or industrial) comes from smooth
// noise, so neighbouring lots share a character. Districts go by rank, not
// by threshold: on a 64-tile map the noise can sit near 0.5 everywhere, and
// every seed needs all three. Weights then choose among fitting archetypes.
function districtsByLot(z, lots) {
  const use = rules().landUse;
  const score = lot => smooth(z.terrainSeed, lot.x + lot.w / 2, lot.y + lot.h / 2, use.cell, 0x7a1);
  const ranked = lots.map((lot, i) => ({ lot, v: score(lot), i })).sort((a, b) => a.v - b.v || a.i - b.i);
  const zones = new Map();
  ranked.forEach(({ lot }, rank) => {
    const q = rank / ranked.length;
    zones.set(lot, q < use.industrialShare ? 'industrial' : q >= 1 - use.commercialShare ? 'commercial' : 'residential');
  });
  return zones;
}
function landUse(zone, fits, rng) {
  const weights = rules().landUse[zone];
  const options = fits.filter(type => weights[type]);
  if (!options.length) return pick(rng, fits);
  let roll = random(rng) * options.reduce((sum, type) => sum + weights[type], 0);
  for (const type of options) if ((roll -= weights[type]) < 0) return type;
  return options[options.length - 1];
}

function placeLots(state, rng, lots) {
  const z = state.zombie, cfg = rules(), dimensions = cfg.dimensions;
  const buildings = [], zones = districtsByLot(z, lots);
  const ground = lot => {
    lot.kind = lot.type ?? pick(rng, ['parking lot', 'park', 'courtyard']);
    if (lot.kind !== 'parking lot') for (const t of tiles(lot)) z.fertile[t >> 3] |= 1 << (t & 7);
  };
  for (const lot of lots.slice()) {
    if (lot.type === 'school yard') { ground(lot); continue; }
    const fits = Object.keys(dimensions).filter(type => {
      const { w, h } = dimensions[type];
      return type !== 'shop' && lot.w >= w[0] && lot.h >= h[0];
    });
    const archetype = lot.type ?? (fits.length ? landUse(zones.get(lot), fits, rng) : 'shop');
    const spec = dimensions[archetype];
    const size = k => {
      const [min, max] = spec[k], bound = Math.min(max, lot[k]);
      return archetype === 'shop' ? integer(rng, min, bound) : bound;
    };
    const w = size('w'), h = size('h');
    const x = lot.x + integer(rng, 0, lot.w - w);
    const facing = lot.y === 0 ? 's' : lot.y + lot.h === W ? 'n' : pick(rng, ['n', 's']);
    const y = facing === 'n' ? lot.y : lot.y + lot.h - h;
    const floors = integer(rng, ...spec.floors);
    const height = (spec.doubleHeight ? 2 : floors) * CONFIG.zombie.keepHeight / 3;
    const use = archetype === 'shop' ? pick(rng, ['grocery', 'hardware']) : archetype;
    buildings.push({ archetype, use, x, y, w, h, facing, floors, height, explored: false });
    const spare = [
      { x: lot.x, y, w: x - lot.x, h },
      { x: x + w, y, w: lot.x + lot.w - x - w, h },
      { x: lot.x, y: facing === 'n' ? y + h : lot.y, w: lot.w, h: lot.h - h },
    ];
    for (const strip of spare) if (strip.w && strip.h) { ground(strip); lots.push(strip); }
    Object.assign(lot, { x, y, w, h, kind: 'building' });
  }
  const covered = buildings.reduce((sum, b) => sum + area(b), 0);
  if (buildings.length < cfg.buildings[0] || buildings.length > cfg.buildings[1] ||
      covered < N * cfg.coverage[0] || covered > N * cfg.coverage[1]) return null;
  return buildings;
}

function districts(z, buildings, rng) {
  const cfg = rules();
  const score = b => smooth(z.terrainSeed, center(b).x, center(b).y, cfg.districtSize, 0x613);
  const sorted = buildings.slice().sort((a, b) => score(a) - score(b));
  const intact = Math.round(sorted.length * cfg.intactShare);
  const damaged = Math.round(sorted.length * cfg.damagedShare);
  sorted.forEach((b, i) => {
    b.condition = i < intact ? 'intact' : i < intact + damaged ? 'damaged' : 'collapsed';
  });
  for (const type of Object.keys(cfg.dimensions)) {
    const matches = sorted.filter(b => b.archetype === type);
    if (!matches.length) return false;
    if (matches.every(b => b.condition === 'collapsed')) matches[0].condition = 'damaged';
  }
  if (!sorted.some(b => b.archetype === 'shop' && b.condition === 'intact')) {
    pick(rng, sorted.filter(b => b.archetype === 'shop')).condition = 'intact';
  }
  return true;
}

function streetDebris(z, rng) {
  const cfg = rules(), urban = CONFIG.zombie.urban;
  z.city.furniture = [];
  for (let t = 0; t < N; t++) {
    const code = z.roads[t], { x, y } = point(t);
    if (!code || code === ROAD.alley || ZOMBIE_MAP.entries.some(e => e.x === x && e.y === y)) continue;
    const drift = smooth(z.terrainSeed, x, y, urban.roadCoverCell, 0x66);
    if (random(rng) < cfg.roadCover + (drift * 2 - 1) * cfg.roadVariation) z.rubble[t] = 1;
    if (code === ROAD.sidewalk && random(rng) < urban.propDensity) {
      z.city.furniture.push({ x, y, kind: pick(rng, ['bench', 'lamp', 'traffic light']), damaged: !!z.rubble[t] });
    }
    if (code !== ROAD.ew && code !== ROAD.ns || z.wrecks[t] || random(rng) >= urban.wreckDensity) continue;
    const kind = integer(rng, 1, WRECK_KINDS.length), dir = code === ROAD.ns ? 1 : 0;
    const length = urban.wrecks[WRECK_KINDS[kind - 1]].length;
    const path = Array.from({ length }, (_, i) => t + i * (dir ? W : 1));
    if (path.some(node => z.roads[node] !== code || z.wrecks[node] || !dir && Math.floor(node / W) !== y)) continue;
    path.forEach((node, i) => { z.wrecks[node] = packWreck(kind, dir, i); z.rubble[node] = 1; });
  }
}

function build(state, rng) {
  const z = state.zombie;
  z.caches = [];
  for (const [index, b] of z.city.buildings.entries()) {
    b.id = index + 1;
    b.claimable = b.condition !== 'collapsed';
    b.layoutSeed = integer(rng, 0, 0xffffffff);
    b.doors = [];
    if (!b.claimable) {
      for (const node of tiles(b)) z.rubble[node] = 1;
      continue;
    }
    for (let attempt = 0; attempt < 64; attempt++) {
      const plan = layoutFor(z.terrainSeed, b);
      if (plan.storeys.every(layout => validateLayout(b, layout))) {
        Object.assign(b, plan);
        break;
      }
      b.layoutSeed = (b.layoutSeed + 1) >>> 0;
    }
    if (!b.layout) throw new Error('Invalid city layout');
    for (const layout of b.storeys) {
      for (const node of layout.rubble) z.rubble[node] = 1;
      for (const spec of layout.containers) {
        z.caches.push({ ...spec, id: state.nextId++, buildingId: b.id, seen: false });
      }
    }
  }
}

export function refreshEdges(state) {
  const z = state.zombie;
  z.edges = z.windows.slice();
  for (const b of z.city.buildings) if (b.claimable) {
    for (const layout of b.storeys) for (const wall of layout.walls) markEdge(z.edges, wall.node, wall.side);
    for (const door of b.doors) if (door.state !== 'open') markEdge(z.edges, door.node, door.side);
  }
  if (z.fog) delete z.fog.signature;
  invalidate(state);
}

export function indexCity(state) {
  const z = state.zombie;
  z.buildingAt = new Uint16Array(N);
  z.props = new Uint8Array(z.rubble.length);
  z.windows = new Uint8Array(z.rubble.length);
  for (const b of z.city.buildings) {
    if (b.demolished) continue;
    for (const node of tiles(b)) {
      if (z.buildingAt[node] || z.roads[node]) throw new Error('Overlapping city buildings');
      z.buildingAt[node] = b.id;
    }
    if (!b.claimable) continue;
    for (const layout of b.storeys) {
      for (const prop of layout.props) if (prop.blocking) z.props[prop.node] = 1;
      for (const window of layout.windows) markEdge(z.windows, window.node, window.side);
    }
  }
  refreshEdges(state);
}

function mapLayer() {
  const map = Array.from({ length: W }, () => '.'.repeat(W));
  for (const { x, y } of ZOMBIE_MAP.entries) map[y] = map[y].slice(0, x) + 'S' + map[y].slice(x + 1);
  return { ...ZOMBIE_MAP, map, features: [] };
}

export function restoreCity(state) {
  const z = state.zombie;
  const invalid = () => { throw new Error('Invalid Survival city'); };
  if (z.city?.version !== 4 || !Array.isArray(z.city.buildings) || !Array.isArray(z.caches)) invalid();
  z.map = mapLayer();
  let cacheIndex = 0;
  for (const [i, b] of z.city.buildings.entries()) {
    const spec = rules().dimensions[b.archetype];
    if (b.id !== i + 1 || !spec || !['intact', 'damaged', 'collapsed'].includes(b.condition) ||
        b.claimable !== (b.condition !== 'collapsed') || !['n', 's'].includes(b.facing) ||
        !Number.isInteger(b.layoutSeed) || b.layoutSeed !== (b.layoutSeed >>> 0) ||
        ![b.x, b.y, b.w, b.h, b.floors].every(Number.isInteger) ||
        b.x < 0 || b.y < 0 || b.x + b.w > W || b.y + b.h > W ||
        ['w', 'h', 'floors'].some(k => b[k] < spec[k][0] || b[k] > spec[k][1]) ||
        b.height !== (spec.doubleHeight ? 2 : b.floors) * CONFIG.zombie.keepHeight / 3 ||
        (b.archetype === 'shop' ? !['grocery', 'hardware'].includes(b.use) : b.use !== b.archetype) ||
        !Array.isArray(b.doors) ||
        b.demolished !== undefined && (!['manual', 'controlled'].includes(b.demolished) || b.claimable)) invalid();
    const d = b.demolition, demolitionRules = rules().demolition;
    if (b.demolitionProgress !== undefined && (!Number.isFinite(b.demolitionProgress) || b.demolitionProgress < 0 ||
        b.demolitionProgress > demolitionRules.secondsPerTileStorey * area(b) * b.floors) ||
        d !== undefined && d !== null && (!b.claimable || !['manual', 'controlled'].includes(d.method) ||
          d.required !== (d.method === 'manual' ? demolitionRules.secondsPerTileStorey * area(b) * b.floors : demolitionRules.plantSeconds) ||
          !Number.isFinite(d.progress) || d.progress < 0 || d.progress > d.required || typeof d.planted !== 'boolean' ||
          d.fuse !== null && (!Number.isFinite(d.fuse) || d.fuse < 0))) invalid();
    if (!b.claimable) {
      if (b.doors.length) invalid();
      continue;
    }
    const { storeys, cores, doors } = layoutFor(z.terrainSeed, b);
    if (!storeys.every(layout => validateLayout(b, layout)) || b.doors.length !== doors.length) invalid();
    for (const [i, door] of doors.entries()) {
      const saved = b.doors[i];
      if (!['open', 'jammed', 'blocked', 'barricaded'].includes(saved.state) ||
          saved.kind === 'interior' && saved.state === 'barricaded' ||
          ['node', 'outside', 'kind', 'side', 'x', 'y', 'layer'].some(k => saved[k] !== door[k])) invalid();
    }
    // SPEC §19.10 clearance fields (absent in saves made before §19).
    const footprint = new Set(storeys.flatMap(({ level }) => tiles({ ...b, layer: level })));
    if (b.seen !== undefined && (!Array.isArray(b.seen) || b.seen.some(t => !footprint.has(t))) ||
        b.infestation !== undefined && !TIERS.includes(b.infestation) ||
        b.status !== undefined && !['unexplored', 'investigating', 'infested', 'cleared', 'secured', 'habitable', 'compromised'].includes(b.status) ||
        ['hostileSeen', 'cleared', 'compromised'].some(k => b[k] !== undefined && typeof b[k] !== 'boolean') ||
        b.doors.some(d => d.hp !== undefined && (d.state !== 'barricaded' || !Number.isFinite(d.hp) || !(d.hp > 0) || !(d.hp <= d.maxHp))))
      invalid();
    for (const container of storeys.flatMap(l => l.containers)) {
      const saved = z.caches[cacheIndex++];
      if (!saved || saved.buildingId !== b.id || !Number.isSafeInteger(saved.id) ||
          ['x', 'y', 'kind', 'resource', 'node', 'layer'].some(k => saved[k] !== container[k]) ||
          !Number.isFinite(saved.amount) || saved.amount < 0 || saved.amount > container.amount) invalid();
    }
    // The flat list is the authority for mutable door state.
    for (const layout of storeys) layout.doors = b.doors.filter(d => d.layer === layout.level);
    Object.assign(b, { layout: storeys[0], storeys, cores });
  }
  if (cacheIndex !== z.caches.length || !z.city.buildings[z.city.refugeId - 1]?.claimable) invalid();
  if (z.demolitionRubble !== undefined) {
    if (!z.demolitionRubble || typeof z.demolitionRubble !== 'object' || Array.isArray(z.demolitionRubble)) invalid();
    const demolishedTiles = new Map();
    for (const b of z.city.buildings) if (b.demolished) for (const tile of tiles(b)) demolishedTiles.set(tile, b.demolished);
    for (const [key, method] of Object.entries(z.demolitionRubble)) {
      const tile = Number(key);
      if (!Number.isInteger(tile) || String(tile) !== key || tile < 0 || tile >= N ||
          !z.rubble[tile] || demolishedTiles.get(tile) !== method) invalid();
    }
  }
  indexCity(state);
}

function qualify(state, b) {
  const z = state.zombie, cfg = rules().refuge;
  const spawn = b.doors[0].node;
  const dist = routeDistances(state, spawn);
  const cacheCount = z.caches.filter(c => approachNodes(state, c.node).some(t => dist[t] <= cfg.cacheRange)).length;
  if (cacheCount < cfg.caches) return false;
  const close = z.city.buildings.filter(other => other !== b && other.claimable &&
    other.doors.some(d => d.kind !== 'interior' && dist[d.node] <= cfg.candidateRange));
  if (new Set(close.map(other => other.archetype)).size < cfg.archetypes) return false;
  const entry = b.doors[0].outside;
  return !!z.roads[entry] && directions.filter(delta => z.roads[entry + delta] &&
    Math.abs(entry % W - (entry + delta) % W) <= 1).length >= 2;
}

function residents(state, refuge, rng) {
  const z = state.zombie, r = CONFIG.zombie.survival;
  const nav = graph(state), origin = center(refuge);
  const houses = shuffled(rng, z.city.buildings.filter(b => b !== refuge && b.condition === 'intact'));
  const groups = [];
  for (let i = 0; i < r.groupCount; i++) {
    const trapped = i === 0 || i === 3 && random(rng) < 0.5;
    const choices = [];
    for (const house of houses) {
      if (groups.some(g => g.buildingId === house.id)) continue;
      // The first rescue teaches ground-level clearance. Later groups
      // choose from any storey, including the upper flats.
      const layouts = i === 0 ? [house.layout] : house.storeys;
      for (const layout of layouts) for (const room of layout.rooms) {
        const interior = tiles(room);
        if (trapped && (room.door === undefined || interior.includes(layout.stair) ||
            house.doors.some(d => d.kind !== 'interior' && interior.includes(d.node)))) continue;
        const free = interior.filter(t => nav.walk[t] && t !== layout.stair &&
          t !== layout.ramp && !house.doors.some(d => d.kind !== 'interior' && d.node === t));
        if (trapped && free.length <= r.rubbleMin) continue;
        for (const node of free) {
          if (node === room.door) continue;
          const d = distance(origin, centerOf(node));
          if (i === 0 && (d < r.firstMin || d > r.firstMax)) continue;
          choices.push({ buildingId: house.id, node, room, free });
        }
      }
    }
    if (!choices.length) return null;
    const { buildingId, node, room, free } = pick(rng, choices);
    const rubble = [];
    if (trapped) {
      const count = integer(rng, r.rubbleMin, Math.min(free.length - 1, r.rubbleMax));
      const pile = free.filter(t => t !== node && t !== room.door)
        .sort((a, b) => distance(centerOf(a), centerOf(room.door)) - distance(centerOf(b), centerOf(room.door)));
      rubble.push(room.door, ...pile.slice(0, count - 1));
    }
    groups.push({ buildingId, node, layer: levelOf(node), tiles: rubble });
  }
  return groups;
}

// SPEC §19.2: each enterable building gets a seeded infestation tier. The
// nearest building of each archetype (by route from the refuge) is capped at
// `isolated`, so a lone survivor always has an achievable first clearance, and
// one survivor building also holds zombies outside the group's own room.
const TIERS = ['none', 'isolated', 'infested', 'heavy'];
function roomOf(b, node) {
  return b.storeys.find(l => l.level === levelOf(node)).rooms.find(room => tiles(room).includes(node));
}

function dormantAt(state, refuge, groups, rng) {
  const z = state.zombie, cfg = rules(), inf = cfg.infestation, nav = graph(state);
  // A zombie spawns at a lane offset from the tile centre.
  const safe = cfg.refuge.safeRadius + Math.SQRT2 * CONFIG.zombie.laneGround;
  const dist = routeDistances(state, refuge.doors[0].node);
  const reach = b => Math.min(...b.doors.filter(d => d.kind !== 'interior').map(d => dist[d.node]));
  const placed = [], nearest = new Set(), seenTypes = new Set();
  const ordered = z.city.buildings.filter(b => b.claimable && b !== refuge)
    .sort((a, b) => reach(a) - reach(b) || a.id - b.id);
  for (const b of ordered) if (!seenTypes.has(b.archetype)) { seenTypes.add(b.archetype); nearest.add(b.id); }
  let shared = false;
  for (const b of z.city.buildings) {
    if (!b.claimable) continue;
    b.infestation = 'none';
    if (b === refuge) continue;
    const group = groups.find(g => g.buildingId === b.id);
    const excluded = new Set(group ? tiles(roomOf(b, group.node) ?? { x: 0, y: 0, w: 0, h: 0 }) : []);
    if (group) for (const t of group.tiles) excluded.add(t);
    const free = b.storeys.map(l => l.rooms.flatMap(tiles).filter(t => nav.walk[t] &&
      !excluded.has(t) && t !== l.stair && t !== l.ramp && !l.doors.some(d => d.node === t) &&
      distance(centerOf(t), centerOf(refuge.doors[0].node)) > safe && distance(centerOf(t), center(refuge)) > safe))
      .filter(nodes => nodes.length);
    if (!free.length) continue;
    const odds = inf.odds[b.condition] ?? inf.odds.intact;
    let roll = random(rng), tier = 0;
    while (tier < odds.length - 1 && roll >= odds[tier]) roll -= odds[tier++];
    if (area(b) >= inf.largeArea && tier < TIERS.length - 1 && random(rng) < inf.largeBump) tier++;
    if (tier === 3 && area(b) < inf.heavyArea) tier = 2;
    if (nearest.has(b.id)) tier = Math.min(tier, 1);
    if (group && !shared && tier === 0) tier = 1;
    if (!tier) continue;
    const [min, max] = inf.counts[TIERS[tier]];
    const upstairs = b.storeys.slice(1).reduce((sum, l) => sum + l.rooms.length, 0);
    const count = integer(rng, min, max) + (tier > 1 ? Math.floor(upstairs / inf.roomsPerExtra) : 0);
    // Cover each eligible floor before doubling up. Small, isolated
    // infestations keep the original cap for early clearances.
    const first = shuffled(rng, free.map(nodes => nodes.splice(integer(rng, 0, nodes.length - 1), 1)[0]));
    const nodes = first.concat(shuffled(rng, free.flat()));
    b.infestation = TIERS[tier];
    if (group) shared = true;
    for (const node of nodes.slice(0, count)) placed.push({ node, home: b.id, layer: levelOf(node) });
  }
  return placed;
}

export function generateCity(state, seed) {
  const z = state.zombie, rng = createRng(seed), firstId = state.nextId;
  z.map = mapLayer();
  Object.assign(z, { mapStyle: 'urban', urbanVersion: 4, terrainSeed: seed >>> 0,
    terrainWidth: W, terrainHeight: W, sites: [] });
  for (let attempt = 0; attempt < 64; attempt++) {
    state.nextId = firstId;
    z.roads = new Uint8Array(N);
    z.rubble = new Uint8Array((rules().maxStoreys + 1) * N);
    z.wrecks = new Uint8Array(N);
    z.fertile = new Uint8Array(N / 8);
    const lots = streets(z, rng);
    const buildings = placeLots(state, rng, lots);
    if (!buildings || !districts(z, buildings, rng)) continue;
    z.city = { version: 4, buildings, lots };
    streetDebris(z, rng);
    build(state, rng);
    indexCity(state);
    const origin = { x: W / 2, y: W / 2 };
    const homes = buildings.filter(b => b.archetype === 'shop' && b.condition === 'intact')
      .sort((a, b) => distance(center(a), origin) - distance(center(b), origin));
    for (const refuge of homes) {
      if (!qualify(state, refuge)) continue;
      const groups = residents(state, refuge, rng);
      if (!groups) continue;
      z.city.refugeId = refuge.id;
      for (const group of groups) for (const node of group.tiles) z.rubble[node] = 1;
      z.rubbleRevision++;
      invalidate(state);
      return { refuge, spawn: refuge.doors[0].node, groups, dormant: dormantAt(state, refuge, groups, rng) };
    }
  }
  throw new Error('No suitable city refuge');
}

