import { CONFIG } from '../../config.js';
import { N, W, graph, nodeOf } from './graph.js';
import { lockedTool, unlocked } from './progression.js';
import { visibleZombies, zombieVisible } from './fog.js';

const rules = CONFIG.zombie.command;
const sectors = [
  { id: 'north', name: 'North Approach' }, { id: 'east', name: 'East Approach' },
  { id: 'south', name: 'South Approach' }, { id: 'west', name: 'West Approach' },
  { id: 'inner', name: 'Inner' },
];
export const zombieKinds = Object.keys(CONFIG.zombie.kinds);
const kindIndex = Object.fromEntries(zombieKinds.map((kind, index) => [kind, index + 1]));
const stride = 1 + zombieKinds.length;
const caches = new WeakMap();
const fail = reason => ({ ok: false, reason });
export const validCommandTile = (x, y) => [x, y].every(n => Number.isInteger(n) && n >= 0 && n < W);
export const validCommandName = name => typeof name === 'string' && name.trim().length > 0 && name.trim().length <= rules.maxNameLength;

function sectorAt(x, y, keep) {
  const dx = x + .5 - (keep.x + keep.w / 2), dy = y + .5 - (keep.y + keep.h / 2);
  if (Math.max(Math.abs(dx), Math.abs(dy)) <= rules.innerRadius) return 4;
  if (Math.abs(dx) > Math.abs(dy)) return dx > 0 ? 1 : 3;
  return dy > 0 ? 2 : 0;
}

function makeCache(state) {
  const automatic = Uint8Array.from({ length: N }, (_, t) => sectorAt(t % W, Math.floor(t / W), state.zombie.keep));
  return {
    automatic, mask: new Uint16Array(N), counts: new Uint16Array((sectors.length + rules.maxZones) * stride),
    heads: new Int32Array(N), next: new Int32Array(CONFIG.zombie.maxHorde),
    dangerCounts: new Uint16Array(graph(state).adj.length), mounted: new Uint8Array(N), losses: new Set(),
  };
}

function cacheFor(state) {
  let cache = caches.get(state);
  if (!cache) {
    cache = makeCache(state);
    caches.set(state, cache);
  }
  if (cache.zones === state.zombie.zones) return cache;
  cache.zones = state.zombie.zones;
  cache.definitions = [...sectors, ...cache.zones];
  cache.indices = new Map(cache.definitions.map(({ id }, index) => [id, index]));
  cache.mask.set(cache.automatic.map(index => 1 << index));
  cache.zones.forEach(({ x0, y0, x1, y1 }, index) => {
    const bit = 1 << (index + sectors.length);
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) cache.mask[y * W + x] |= bit;
  });
  cache.counts.fill(0);
  return cache;
}

export function resetZones(state) {
  const cache = caches.get(state);
  if (!cache) return;
  cache.counts.fill(0);
  cache.losses.clear();
  cache.known = null;
}

// Pieces lost this siege, found by comparing with the pieces already down
// when the battle began (any destruction path: bashing, blasts, fuses,
// collapsing or worn spans). Half walls, ditches and spent charges don't count.
const unlisted = new Set(['halfwall', 'ditch', 'charge']);
function trackLosses(state, cache) {
  const pieces = state.zombie.structures;
  if (!cache.known) { cache.known = new Set(pieces.filter(s => s.destroyed).map(s => s.id)); return; }
  for (const s of pieces) if (s.destroyed && !cache.known.has(s.id)) {
    cache.known.add(s.id);
    if (!unlisted.has(s.type)) cache.losses.add(s.y * W + s.x);
  }
}

export function zoneCount(snapshot, id, kind) {
  const index = snapshot.indices.get(id);
  if (index === undefined) return 0;
  return snapshot.counts[index * stride + (kindIndex[kind] ?? 0)];
}

export function hasZone(state, id) {
  return sectors.some(zone => zone.id === id) || state.zombie.zones.some(zone => zone.id === id);
}

export function updateZones(state) {
  const cache = cacheFor(state), nav = graph(state), units = state.zombie.zombies;
  const { mask, counts, heads, dangerCounts, mounted } = cache;
  if (units.length > cache.next.length) cache.next = new Int32Array(units.length);
  const next = cache.next;
  counts.fill(0);
  heads.fill(-1);
  dangerCounts.fill(0);
  mounted.fill(0);
  let compromised = 0;
  for (let i = 0; i < units.length; i++) {
    const unit = units[i];
    if (unit.hp <= 0 || unit.neutralised || state.zombie.city && !zombieVisible(state, unit)) continue;
    const node = nodeOf(unit);
    if (node < 0) continue;
    const tile = node % N, kind = kindIndex[unit.kind] ?? 1;
    for (let bits = mask[tile]; bits; bits &= bits - 1) {
      const offset = (31 - Math.clz32(bits & -bits)) * stride;
      counts[offset]++;
      counts[offset + kind]++;
    }
    next[i] = heads[tile];
    heads[tile] = i;
    dangerCounts[node]++;
    if (unit.climb && unit.climb.to !== node) dangerCounts[unit.climb.to]++;
    if (unit.layer !== 1 || nav.components[node] < 0) continue;
    mounted[nav.components[node]] = 1;
    compromised |= 1 << cache.automatic[tile];
  }
  cache.compromised = compromised;
  trackLosses(state, cache);
  cache.lossMask = 0;
  for (const tile of cache.losses) cache.lossMask |= mask[tile];
  return cache;
}

function zoneView(cache, zone) {
  return {
    ...zone,
    count: zoneCount(cache, zone.id),
    kinds: Object.fromEntries(zombieKinds.map(kind => [kind, zoneCount(cache, zone.id, kind)])),
  };
}

function editZone(state, id, edit) {
  const locked = lockedTool(state, 'zoneCounts');
  if (locked) return locked;
  if (state.phase !== 'live') return fail('Live campaign only');
  const zones = state.zombie.zones, index = zones.findIndex(zone => zone.id === id);
  if (index < 0) return fail('Choose a custom zone');
  return edit(zones, index);
}

export function zoneApi(run) {
  return {
    visibleZones: run(state => {
      const cache = cacheFor(state), counts = new Uint16Array(cache.counts.length);
      for (const unit of visibleZombies(state)) {
        const tile = nodeOf(unit) % N;
        for (let bits = cache.mask[tile]; bits; bits &= bits - 1) {
          const offset = (31 - Math.clz32(bits & -bits)) * stride;
          counts[offset]++; counts[offset + (kindIndex[unit.kind] ?? 1)]++;
        }
      }
      return cache.definitions.map(zone => zoneView({ ...cache, counts }, zone));
    }),
    zones: run(state => {
      const cache = cacheFor(state);
      return cache.definitions.map(zone => zoneView(cache, zone));
    }),
    zonesAt: run((state, x, y) => {
      if (!validCommandTile(x, y)) return [];
      const cache = cacheFor(state), mask = cache.mask[y * W + x];
      return cache.definitions.filter((_, index) => mask & (1 << index)).map(zone => zoneView(cache, zone));
    }),
    addZone: run((state, name, x0, y0, x1, y1) => {
      const locked = lockedTool(state, 'zoneCounts');
      if (locked) return locked;
      if (state.phase !== 'live') return fail('Live campaign only');
      const zones = state.zombie.zones;
      if (zones.length >= rules.maxZones) return fail('Custom zone limit reached');
      if (!validCommandName(name)) return fail('Enter a zone name');
      if (!validCommandTile(x0, y0) || !validCommandTile(x1, y1)) return fail('Choose two tiles on the map');
      const id = state.nextId++;
      state.zombie.zones = [...zones, {
        id, name: name.trim(), x0: Math.min(x0, x1), y0: Math.min(y0, y1), x1: Math.max(x0, x1), y1: Math.max(y0, y1),
      }];
      return { ok: true, id };
    }),
    renameZone: run((state, id, name) => editZone(state, id, (zones, index) => {
      if (!validCommandName(name)) return fail('Enter a zone name');
      state.zombie.zones = zones.with(index, { ...zones[index], name: name.trim() });
      return { ok: true };
    })),
    removeZone: run((state, id) => editZone(state, id, (zones, index) => {
      if ((state.zombie.groups ?? []).some(g => g.orders.some(o => o.cond.zone === id))) return fail('An order uses this zone');
      state.zombie.zones = zones.toSpliced(index, 1);
      return { ok: true };
    })),
  };
}

export function loadZones(state, hasCommands, ids) {
  const z = state.zombie;
  if (!hasCommands) z.zones = [];
  if (!Array.isArray(z.zones) || z.zones.length > rules.maxZones) throw new Error('Invalid command zones');
  if (z.zones.length && !unlocked(state, 'zoneCounts')) throw new Error('Custom zones are locked');
  for (const zone of z.zones) {
    if (!Number.isSafeInteger(zone?.id) || zone.id < 1 || ids.has(zone.id) || !validCommandName(zone.name) ||
        !validCommandTile(zone.x0, zone.y0) || !validCommandTile(zone.x1, zone.y1) ||
        zone.x0 > zone.x1 || zone.y0 > zone.y1) throw new Error('Invalid command zone');
    ids.add(zone.id);
  }
}
