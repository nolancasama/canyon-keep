import { graph, friendlyGraph, route, N, W } from '../sim/zombie/graph.js';
import { shelterTiles } from '../sim/zombie/civilians.js';

// Presentation reads the same friendly graph as work; it never assigns jobs or
// advances travel. Cache searches until topology, terrain, homes or jobs change.
const caches = new WeakMap();
function workRoute(state, civilian, goals) {
  const z = state.zombie, nav = graph(state);
  const revision = `${z.structureRevision}:${z.rampRevision}:${z.rubbleRevision}`;
  let cache = caches.get(z);
  if (!cache || cache.revision !== revision) {
    cache = { revision, paths: new Map() }; caches.set(z, cache);
  }
  const starts = shelterTiles(state, civilian.home), key = `${starts.join(',')}:${goals.join(',')}`;
  if (!cache.paths.has(key)) {
    const walk = friendlyGraph(nav).walk, valid = goals.filter(tile => walk[tile]);
    cache.paths.set(key, starts.map(start => valid.length ? route(state, start, valid) : null).find(Boolean) ?? null);
  }
  return cache.paths.get(key);
}

function siteSpots(site) {
  const tiles = [];
  for (let y = Math.max(0, site.y - 1); y < Math.min(W, site.y + site.h + 1); y++)
    for (let x = Math.max(0, site.x - 1); x < Math.min(W, site.x + site.w + 1); x++)
      if (x >= site.x && x < site.x + site.w || y >= site.y && y < site.y + site.h) tiles.push(y * W + x);
  return tiles;
}

export function salvageSiteStatus(state, site) {
  if (site.reserve <= 0) return 'Exhausted';
  const workers = state.zombie.civilians.filter(c => c.alive !== false && c.job === 'salvage' && c.site === site.id);
  if (!workers.length) return 'Idle';
  if (state.phase === 'siege') {
    if (workers.some(c => !c.sheltered && c.work?.state === 'blocked')) return 'Evacuation route blocked';
    return workers.every(c => c.sheltered) ? 'Sheltered' : 'Evacuating';
  }
  const goals = siteSpots(site);
  if (!workers.some(c => workRoute(state, c, goals))) return 'Unreachable';
  if (state.phase !== 'prep' && workers.every(c => ['retreating', 'sheltered'].includes(c.work?.state))) return 'Unsafe';
  return 'Working';
}

export function workCommute(state, civilian) {
  const z = state.zombie;
  let goals;
  if (civilian.job === 'salvage') {
    const site = z.sites.find(site => site.id === civilian.site);
    goals = site ? siteSpots(site) : [];
  } else {
    const tiles = Object.keys(z.clearance).map(Number);
    goals = [...new Set(tiles.flatMap(tile => {
      const x = tile % W, y = Math.floor(tile / W);
      return [tile, ...(x ? [tile - 1] : []), ...(x < W - 1 ? [tile + 1] : []), ...(y ? [tile - W] : []), ...(tile + W < N ? [tile + W] : [])];
    }))];
  }
  return { id: civilian.id, home: civilian.home, site: civilian.site, path: workRoute(state, civilian, goals) };
}
