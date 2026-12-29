import { CONFIG } from '../../config.js';
import { N, W, doorNodes, groundLayout, isGate } from './graph.js';
import { edgeBlocked } from './city-edges.js';

const cache = new WeakMap();
const branch = state => state.zombie ?? state;
const standing = piece => !piece.destroyed && !piece.rubble && piece.hp > 0;
const tileOf = piece => piece.y * W + piece.x;
const compareIds = (a, b) => typeof a === 'number' && typeof b === 'number'
  ? a - b : String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0;

function neighbours(tile) {
  const result = [], x = tile % W, y = Math.floor(tile / W);
  if (x < W - 1) result.push(tile + 1);
  if (y < W - 1) result.push(tile + W);
  if (x > 0) result.push(tile - 1);
  if (y > 0) result.push(tile - W);
  return result;
}

function adjacentTiles(pieces, walk) {
  const occupied = new Set(pieces.map(tileOf)), tiles = new Set();
  for (const tile of occupied) for (const other of neighbours(tile)) {
    if (!occupied.has(other) && walk[other]) tiles.add(other);
  }
  return [...tiles].sort((a, b) => a - b);
}

function distances(walk, starts, z) {
  const dist = new Float64Array(N).fill(Infinity), queue = [];
  for (const tile of starts) if (walk[tile] && !Number.isFinite(dist[tile])) {
    dist[tile] = 0;
    queue.push(tile);
  }
  for (let head = 0; head < queue.length; head++) {
    const tile = queue[head];
    for (const other of neighbours(tile)) if (walk[other] && !Number.isFinite(dist[other]) &&
      (!edgeBlocked(z, tile, other) || z.hq?.entrances.some(d => d.state === 'barricaded' &&
        (tile === d.node && other === d.outside || tile === d.outside && other === d.node)))) {
      dist[other] = dist[tile] + 1;
      queue.push(other);
    }
  }
  return dist;
}

/** Cached walking steps on ground only; doors never create roof shortcuts. */
export function logistics(state) {
  const z = branch(state);
  // Gate modes are part of the key even when a caller changes a mode without
  // changing the physical structure revision (Automatic may still be closed).
  const gates = z.structures.filter(piece => isGate(piece) && standing(piece));
  const gateModes = gates.map(piece => `${piece.id}:${piece.mode ?? (piece.open ? 'open' : 'auto')}`).join('|');
  const old = cache.get(z);
  if (old && old.structureRevision === z.structureRevision && old.gateModes === gateModes &&
    (!z.city || old.rubbleRevision === z.rubbleRevision)) return old;

  const nav = groundLayout(state), walk = nav.walk;
  for (const gate of gates) {
    const tile = tileOf(gate), mode = gate.mode ?? (gate.open ? 'open' : 'auto');
    walk[tile] = mode !== 'locked' && nav.terrain[tile] && !nav.roof[tile] && !nav.rubble[tile] ? 1 : 0;
  }
  const door = doorNodes(state).ground;
  const stores = [{ id: 'keep', tiles: walk[door] ? [door] : [] }];
  const granaries = new Map();
  for (const piece of z.structures) if (piece.type === 'granary' && standing(piece)) {
    const id = piece.building ?? piece.id;
    if (!granaries.has(id)) granaries.set(id, []);
    granaries.get(id).push(piece);
  }
  for (const [id, pieces] of [...granaries].sort(([a], [b]) => compareIds(a, b))) {
    stores.push({ id, tiles: adjacentTiles(pieces, walk) });
  }
  for (const store of stores) store.dist = distances(walk, store.tiles, z);
  const result = { structureRevision: z.structureRevision, rubbleRevision: z.rubbleRevision, gateModes, walk, stores };
  cache.set(z, result);
  return result;
}

/** The configured delivery multiplier and housing capacity at this distance. */
export function accessTier(distance) {
  if (!Number.isFinite(distance)) return { factor: 0, housing: 0 };
  return CONFIG.zombie.economy.access.find(tier => distance <= tier.max) ?? { factor: 0, housing: 0 };
}

/** Reachable stores, nearest first, for a farm or a solid building's perimeter. */
export function buildingAccess(state, pieces) {
  if (!pieces.length) return [];
  const supply = logistics(state);
  const tiles = pieces[0].type === 'farm'
    ? pieces.map(tileOf).filter(tile => supply.walk[tile])
    : adjacentTiles(pieces, supply.walk);
  const routes = [];
  for (const store of supply.stores) {
    let distance = Infinity;
    for (const tile of tiles) distance = Math.min(distance, store.dist[tile]);
    if (Number.isFinite(distance)) routes.push({ store, distance, access: accessTier(distance) });
  }
  return routes.sort((a, b) => a.distance - b.distance ||
    (a.store.id === 'keep' ? -1 : b.store.id === 'keep' ? 1 : compareIds(a.store.id, b.store.id)));
}
