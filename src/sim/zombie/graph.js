import { CONFIG } from '../../config.js';
import { ZOMBIE_MAP, ZOMBIE_SIZE } from '../../data/zombie/map.js';

export const W = ZOMBIE_SIZE;
export const N = W * W;
const cache = new WeakMap();
const inside = (x, y) => x >= 0 && y >= 0 && x < W && y < W;
const alive = structure => !structure.destroyed && !structure.rubble && structure.hp > 0;
const branch = state => state.zombie ?? state;

function neighbours(tile) {
  const x = tile % W, y = Math.floor(tile / W), result = [];
  if (x < W - 1) result.push(tile + 1);
  if (y < W - 1) result.push(tile + W);
  if (x > 0) result.push(tile - 1);
  if (y > 0) result.push(tile - W);
  return result;
}

export function nodeOf(unit) {
  if (Number.isInteger(unit.node)) return unit.node;
  if (Number.isFinite(unit.x) && Number.isFinite(unit.y)) {
    const x = Math.floor(unit.x), y = Math.floor(unit.y);
    return inside(x, y) ? (unit.layer === 1 ? N : 0) + y * W + x : -1;
  }
  return -1;
}

export function centerOf(node) {
  const tile = node % N;
  return { x: tile % W + 0.5, y: Math.floor(tile / W) + 0.5, layer: node >= N ? 1 : 0 };
}

export function invalidate(state) { cache.delete(branch(state)); }

export function graph(state) {
  const zombie = branch(state), old = cache.get(zombie);
  if (old && old.structureRevision === zombie.structureRevision && old.rampRevision === zombie.rampRevision) return old;
  const adj = Array.from({ length: N * 2 }, () => []);
  const walk = new Uint8Array(N), walls = new Array(N).fill(null);
  const rubble = new Uint8Array(N), roof = new Uint8Array(N), terrain = new Uint8Array(N);
  const keep = zombie.keep ?? ZOMBIE_MAP.keep;
  for (let y = keep.y; y < keep.y + keep.h; y++) for (let x = keep.x; x < keep.x + keep.w; x++) roof[y * W + x] = 1;
  for (let tile = 0; tile < N; tile++) terrain[tile] = ZOMBIE_MAP.map[Math.floor(tile / W)][tile % W] !== '#';
  for (const structure of zombie.structures) {
    if (!inside(structure.x, structure.y)) continue;
    const tile = structure.y * W + structure.x;
    if (structure.rubble) rubble[tile] = 1;
    else if (alive(structure)) walls[tile] = structure;
  }
  for (let tile = 0; tile < N; tile++) walk[tile] = terrain[tile] && !roof[tile] && !walls[tile] && !rubble[tile] ? 1 : 0;
  const link = (a, b, cost = 1, climb = false) => {
    if (!adj[a].some(edge => edge.node === b)) adj[a].push({ node: b, cost, ...(climb ? { climb: true } : {}) });
    if (!adj[b].some(edge => edge.node === a)) adj[b].push({ node: a, cost, ...(climb ? { climb: true } : {}) });
  };
  const ramps = [];
  for (let tile = 0; tile < N; tile++) {
    for (const other of neighbours(tile)) {
      if (walk[tile] && walk[other]) link(tile, other);
      if ((walls[tile] || roof[tile]) && (walls[other] || roof[other])) link(N + tile, N + other);
    }
    if (!walls[tile]) continue;
    const around = neighbours(tile);
    const access = walls[tile].type === 'stairs' || around.some(other => roof[other]);
    for (const other of around) if (walk[other]) {
      const ramp = (zombie.corpses?.[other] ?? 0) >= CONFIG.zombie.rampAt;
      if (ramp) ramps.push({ ground: other, wall: tile });
      if (ramp || access) link(other, N + tile, ramp ? CONFIG.zombie.climbSeconds * CONFIG.zombie.zombieSpeed : 1, ramp);
    }
  }
  // Components deliberately ignore ground/stair edges. Two separate walls
  // never acquire the same battlement identity merely by sharing the plain.
  const components = new Int32Array(N * 2).fill(-1);
  let componentCount = 0;
  for (let tile = 0; tile < N; tile++) {
    const start = N + tile;
    if (!(walls[tile] || roof[tile]) || components[start] >= 0) continue;
    const queue = [start]; components[start] = componentCount;
    for (let head = 0; head < queue.length; head++) for (const edge of adj[queue[head]]) {
      if (edge.node < N || components[edge.node] >= 0) continue;
      components[edge.node] = componentCount; queue.push(edge.node);
    }
    componentCount++;
  }
  const result = { adj, components, componentCount, walk, walls, ramps, rubble, roof, terrain,
    structureRevision: zombie.structureRevision, rampRevision: zombie.rampRevision };
  cache.set(zombie, result);
  return result;
}

export function keepBaseNodes(state) {
  const g = graph(state), result = [];
  for (let tile = 0; tile < N; tile++) if (g.walk[tile] && neighbours(tile).some(other => g.roof[other])) result.push(tile);
  return result;
}

export function keepRoofNodes(state) {
  const g = graph(state), result = [];
  for (let tile = 0; tile < N; tile++) if (g.roof[tile]) result.push(N + tile);
  return result;
}

export function route(state, startNode, goalNodes) {
  const g = graph(state), goals = new Set(typeof goalNodes === 'number' ? [goalNodes] : goalNodes);
  if (startNode < 0 || startNode >= N * 2 || (startNode < N ? !g.walk[startNode] : !g.walls[startNode - N] && !g.roof[startNode - N])) return null;
  const previous = new Int32Array(N * 2).fill(-1), queue = [startNode]; previous[startNode] = startNode;
  for (let head = 0; head < queue.length; head++) {
    const node = queue[head];
    if (goals.has(node)) {
      const path = [node];
      while (path[path.length - 1] !== startNode) path.push(previous[path[path.length - 1]]);
      return path.reverse();
    }
    for (const edge of g.adj[node]) if (previous[edge.node] < 0) { previous[edge.node] = node; queue.push(edge.node); }
  }
  return null;
}

// A compact binary heap keeps the single shared reverse Dijkstra inexpensive.
function push(heap, item) {
  let i = heap.length; heap.push(item);
  while (i > 0) { const parent = (i - 1) >> 1; if (heap[parent][0] <= item[0]) break; heap[i] = heap[parent]; i = parent; }
  heap[i] = item;
}
function pop(heap) {
  const first = heap[0], last = heap.pop();
  if (heap.length) {
    let i = 0;
    while (true) {
      let child = i * 2 + 1;
      if (child >= heap.length) break;
      if (child + 1 < heap.length && heap[child + 1][0] < heap[child][0]) child++;
      if (heap[child][0] >= last[0]) break;
      heap[i] = heap[child]; i = child;
    }
    heap[i] = last;
  }
  return first;
}

export function flow(state) {
  const g = graph(state);
  if (g.flow) return g.flow;
  const adj = g.adj.map(edges => edges.slice());
  // Enemy-only ground edges through intact walls carry a breach penalty.
  // Rubble has neither these edges nor a battlement, so cannot be breached.
  for (let tile = 0; tile < N; tile++) if (g.walls[tile]) {
    for (const other of neighbours(tile)) if (g.walk[other] || g.walls[other]) {
      if (!adj[tile].some(edge => edge.node === other)) adj[tile].push({ node: other, cost: 1 + (g.walls[other] ? CONFIG.zombie.breachCost : 0) });
      if (!adj[other].some(edge => edge.node === tile)) adj[other].push({ node: tile, cost: 1 + CONFIG.zombie.breachCost });
    }
  }
  const incoming = Array.from({ length: N * 2 }, () => []);
  for (let node = 0; node < adj.length; node++) for (const edge of adj[node]) incoming[edge.node].push({ node, cost: edge.cost });
  const dist = new Float64Array(N * 2).fill(Infinity), next = new Int32Array(N * 2).fill(-1), heap = [];
  for (const goal of keepBaseNodes(state)) { dist[goal] = 0; push(heap, [0, goal]); }
  while (heap.length) {
    const [distance, node] = pop(heap);
    if (distance !== dist[node]) continue;
    for (const edge of incoming[node]) {
      const candidate = distance + edge.cost;
      if (candidate >= dist[edge.node]) continue;
      dist[edge.node] = candidate; next[edge.node] = node; push(heap, [candidate, edge.node]);
    }
  }
  g.flow = { dist, next, graph: g, adj };
  return g.flow;
}

export function groundReadiness(state, entries) {
  const g = graph(state), visited = new Uint8Array(N), queue = keepBaseNodes(state);
  for (const node of queue) visited[node] = 1;
  for (let head = 0; head < queue.length; head++) for (const edge of g.adj[queue[head]]) {
    if (edge.node >= N || visited[edge.node]) continue;
    visited[edge.node] = 1; queue.push(edge.node);
  }
  const blockedEntries = entries.filter(entry => !visited[entry.y * W + entry.x]).map(entry => entry.id);
  return blockedEntries.length ? { ok: false, reason: 'Every active entry needs an open ground route to the keep.', blockedEntries } : { ok: true, blockedEntries };
}
