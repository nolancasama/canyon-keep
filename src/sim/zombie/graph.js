import { CONFIG } from '../../config.js';
import { ZOMBIE_MAP, ZOMBIE_SIZE } from '../../data/zombie/map.js';

export const W = ZOMBIE_SIZE;
export const N = W * W;
const cache = new WeakMap();
const inside = (x, y) => x >= 0 && y >= 0 && x < W && y < W;
const alive = structure => !structure.destroyed && !structure.rubble && structure.hp > 0;
const branch = state => state.zombie ?? state;

// Two physical layers share every tile. A piece may block the ground, carry a
// walkable deck at wall height, or both: walls/stairs/connectors/closed gates
// do both, an open gate and a span (flying bridge or drawbridge) only carry
// the deck. Movement is purely physical: any unit crosses adjacent decks or
// adjacent open ground.
export const isSpan = s => s?.type === 'bridge' || s?.type === 'drawbridge';
// A drawbridge carries its deck while lowered and while it is being raised
// (units may still get off); raised or being lowered, there is nothing there.
const drawbridgeDown = s => s.type !== 'drawbridge' || !s.raised && s.motion?.to !== 'lowered';
export const blocksGround = s => !!s && alive(s) && !isSpan(s) && !(s.type === 'gate' && s.open);
export const carriesDeck = s => !!s && alive(s) && drawbridgeDown(s);
// A drawbridge being raised: its deck can be left but not entered.
export const unstableDeck = s => !!s && s.type === 'drawbridge' && alive(s) && s.motion?.to === 'raised';
// Tall pieces stop sight lines and gather corpse piles; a span is a thin
// deck with open air beneath it.
export const isTall = s => !!s && alive(s) && !isSpan(s);
export const breachCostOf = s => s?.type === 'gate' ? CONFIG.zombie.gateBreachCost : CONFIG.zombie.breachCost;

function neighbours(tile) {
  const x = tile % W, y = Math.floor(tile / W), result = [];
  if (x < W - 1) result.push(tile + 1);
  if (y < W - 1) result.push(tile + W);
  if (x > 0) result.push(tile - 1);
  if (y > 0) result.push(tile - W);
  return result;
}

// A heap at a wall base spreads along the face: its height is its own bodies
// plus half of each neighbouring base tile's. This aggregates deaths across a
// short stretch of wall, so a ramp needs a fought-over section rather than
// fourteen bodies landing on exactly one tile.
export function pileHeight(corpses, walk, walls, tile) {
  const base = t => walk[t] && neighbours(t).some(o => walls[o]);
  if (!corpses || !base(tile)) return corpses?.[tile] ?? 0;
  let height = corpses[tile];
  for (const other of neighbours(tile)) if (corpses[other] && base(other)) height += corpses[other] * CONFIG.zombie.pileSpread;
  return height;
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

// The keep's own doorway: a ground tile outside it and the roof tile its
// internal stair lands on. The stair is a timed edge between them. Friendly
// units always use it; hostile movement needs the door battered down first.
export function doorNodes() {
  const d = CONFIG.zombie.keepDoor;
  return { ground: d.y * W + d.x, roof: N + d.roofY * W + d.roofX };
}
export const doorSecure = state => (branch(state).keep?.door?.hp ?? 1) > 0;
export const isDoorEdge = (from, to) => {
  const d = doorNodes();
  return from === d.ground && to === d.roof || from === d.roof && to === d.ground;
};

export function graph(state) {
  const zombie = branch(state), old = cache.get(zombie);
  if (old && old.structureRevision === zombie.structureRevision && old.rampRevision === zombie.rampRevision) return old;
  const adj = Array.from({ length: N * 2 }, () => []);
  // `walls` holds ground blockers (bashable, breach edges); `decks` holds
  // every piece with a walkable top, including open gates and bridges.
  const walk = new Uint8Array(N), walls = new Array(N).fill(null), decks = new Array(N).fill(null);
  const rubble = new Uint8Array(N), roof = new Uint8Array(N), terrain = new Uint8Array(N), tall = new Uint8Array(N);
  const keep = zombie.keep ?? ZOMBIE_MAP.keep;
  for (let y = keep.y; y < keep.y + keep.h; y++) for (let x = keep.x; x < keep.x + keep.w; x++) roof[y * W + x] = 1;
  for (let tile = 0; tile < N; tile++) terrain[tile] = ZOMBIE_MAP.map[Math.floor(tile / W)][tile % W] !== '#';
  for (const structure of zombie.structures) {
    if (!inside(structure.x, structure.y)) continue;
    const tile = structure.y * W + structure.x;
    if (structure.rubble) rubble[tile] = 1;
    if (blocksGround(structure)) walls[tile] = structure;
    if (carriesDeck(structure)) decks[tile] = structure;
    if (isTall(structure)) tall[tile] = 1;
  }
  for (let tile = 0; tile < N; tile++) walk[tile] = terrain[tile] && !roof[tile] && !walls[tile] && !rubble[tile] ? 1 : 0;
  const link = (a, b, cost = 1, climb = false) => {
    if (!adj[a].some(edge => edge.node === b)) adj[a].push({ node: b, cost, ...(climb ? { climb: true } : {}) });
    if (!adj[b].some(edge => edge.node === a)) adj[b].push({ node: a, cost, ...(climb ? { climb: true } : {}) });
  };
  const ramps = [], unstable = new Uint8Array(N);
  for (let tile = 0; tile < N; tile++) unstable[tile] = unstableDeck(decks[tile]) ? 1 : 0;
  const exit = (a, b) => { if (!adj[a].some(edge => edge.node === b)) adj[a].push({ node: b, cost: 1 }); };
  for (let tile = 0; tile < N; tile++) {
    for (const other of neighbours(tile)) {
      if (walk[tile] && walk[other]) link(tile, other);
      // Same-level rule: any two adjacent decks join, whatever their type,
      // except that a rising drawbridge only lets units off onto steady decks.
      if ((decks[tile] || roof[tile]) && (decks[other] || roof[other])) {
        if (unstable[tile] === unstable[other]) link(N + tile, N + other);
        else if (unstable[tile]) exit(N + tile, N + other);
      }
    }
    // Ground access needs stairs, a keep-touching solid wall, or a corpse
    // ramp heaped against a solid face. Open gates and bridges have neither.
    if (!walls[tile] || !decks[tile]) continue;
    const around = neighbours(tile);
    const access = walls[tile].type === 'stairs' || around.some(other => roof[other]);
    for (const other of around) if (walk[other]) {
      const ramp = pileHeight(zombie.corpses, walk, walls, other) >= CONFIG.zombie.rampAt;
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
    if (!(decks[tile] || roof[tile]) || components[start] >= 0) continue;
    const queue = [start]; components[start] = componentCount;
    for (let head = 0; head < queue.length; head++) for (const edge of adj[queue[head]]) {
      // A rising drawbridge is its own walkway: it no longer joins two walls.
      if (edge.node < N || components[edge.node] >= 0 || unstable[queue[head] - N] !== unstable[edge.node - N]) continue;
      components[edge.node] = componentCount; queue.push(edge.node);
    }
    componentCount++;
  }
  // Internal stair: built into the keep, so it never depends on walls.
  const door = doorNodes();
  if (walk[door.ground] && roof[door.roof - N]) {
    const cost = CONFIG.zombie.stairSeconds * CONFIG.zombie.archerSpeed;
    adj[door.ground].push({ node: door.roof, cost, stair: true });
    adj[door.roof].push({ node: door.ground, cost, stair: true });
  }
  const result = { adj, components, componentCount, doorSecure: doorSecure(state), walk, walls, decks, tall, ramps, rubble, roof, terrain, unstable,
    structureRevision: zombie.structureRevision, rampRevision: zombie.rampRevision };
  cache.set(zombie, result);
  return result;
}

// Neighbours on the same level: no stairs, ramps or keep stair.
export const levelNeighbours = (g, n) => g.adj[n].filter(edge => (edge.node >= N) === (n >= N) && !edge.stair && !edge.climb).map(edge => edge.node);

// Standing nodes of one section (walkway, roof or patch of ground): `node`
// and up to `limit` more reached along its own level, nearest first.
export function sectionNodes(g, node, limit) {
  const seen = new Set([node]), queue = [node];
  for (let i = 0; i < queue.length && queue.length <= limit; i++) for (const m of levelNeighbours(g, queue[i])) if (!seen.has(m)) { seen.add(m); queue.push(m); }
  return queue.slice(0, limit + 1);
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

// `hostile` routes may not use the keep stair while its door holds.
export function route(state, startNode, goalNodes, { hostile = false } = {}) {
  const g = graph(state), goals = new Set(typeof goalNodes === 'number' ? [goalNodes] : goalNodes);
  if (startNode < 0 || startNode >= N * 2 || (startNode < N ? !g.walk[startNode] : !g.decks[startNode - N] && !g.roof[startNode - N])) return null;
  const previous = new Int32Array(N * 2).fill(-1), queue = [startNode]; previous[startNode] = startNode;
  for (let head = 0; head < queue.length; head++) {
    const node = queue[head];
    if (goals.has(node)) {
      const path = [node];
      while (path[path.length - 1] !== startNode) path.push(previous[path[path.length - 1]]);
      return path.reverse();
    }
    for (const edge of g.adj[node]) if (previous[edge.node] < 0 && !(hostile && edge.stair && g.doorSecure)) { previous[edge.node] = node; queue.push(edge.node); }
  }
  return null;
}

// A compact binary heap keeps the single shared reverse Dijkstra inexpensive.
export function heapPush(heap, item) {
  let i = heap.length; heap.push(item);
  while (i > 0) { const parent = (i - 1) >> 1; if (heap[parent][0] <= item[0]) break; heap[i] = heap[parent]; i = parent; }
  heap[i] = item;
}
export function heapPop(heap) {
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
  // The horde's field: the keep stair only once the door has fallen.
  const adj = g.adj.map(edges => g.doorSecure ? edges.filter(edge => !edge.stair) : edges.slice());
  // Enemy-only ground edges through intact walls carry a breach penalty.
  // Rubble has neither these edges nor a battlement, so cannot be breached.
  for (let tile = 0; tile < N; tile++) if (g.walls[tile]) {
    for (const other of neighbours(tile)) if (g.walk[other] || g.walls[other]) {
      if (!adj[tile].some(edge => edge.node === other)) adj[tile].push({ node: other, cost: 1 + (g.walls[other] ? breachCostOf(g.walls[other]) : 0) });
      if (!adj[other].some(edge => edge.node === tile)) adj[other].push({ node: tile, cost: 1 + breachCostOf(g.walls[tile]) });
    }
  }
  const incoming = Array.from({ length: N * 2 }, () => []);
  for (let node = 0; node < adj.length; node++) for (const edge of adj[node]) incoming[edge.node].push({ node, cost: edge.cost });
  const dist = new Float64Array(N * 2).fill(Infinity), next = new Int32Array(N * 2).fill(-1), goal = new Int32Array(N * 2).fill(-1), heap = [];
  for (const base of keepBaseNodes(state)) { dist[base] = 0; goal[base] = base; heapPush(heap, [0, base]); }
  // Equally short ways on are common on a grid. Taking whichever the heap
  // offers first gives L-shaped routes that merge whole streams onto one
  // line; preferring the step that stays nearest the straight line to its
  // goal gives staircase diagonals instead, so a stream arrives as a front.
  const offLine = n => { const t = n % N, o = goal[n] % N; return Math.hypot(t % W - o % W, Math.floor(t / W) - Math.floor(o / W)); };
  while (heap.length) {
    const [distance, node] = heapPop(heap);
    if (distance !== dist[node]) continue;
    for (const edge of incoming[node]) {
      const candidate = distance + edge.cost;
      if (candidate > dist[edge.node] + 1e-9) continue;
      if (candidate > dist[edge.node] - 1e-9) {
        if (next[edge.node] >= 0 && offLine(node) < offLine(next[edge.node]) - 1e-9) { next[edge.node] = node; goal[edge.node] = goal[node]; }
        continue;
      }
      dist[edge.node] = candidate; next[edge.node] = node; goal[edge.node] = goal[node]; heapPush(heap, [candidate, edge.node]);
    }
  }
  g.flow = { dist, next, graph: g, adj };
  return g.flow;
}

export function groundReadiness(state, entries) {
  // A closed gate is a legitimate, attackable entrance: the horde will
  // assault it. Solid walls are not, so the keep can still never be sealed.
  const g = graph(state), visited = new Uint8Array(N), queue = keepBaseNodes(state);
  const passable = tile => g.walk[tile] || g.walls[tile]?.type === 'gate';
  for (const node of queue) visited[node] = 1;
  for (let head = 0; head < queue.length; head++) for (const other of neighbours(queue[head])) {
    if (visited[other] || !passable(other)) continue;
    visited[other] = 1; queue.push(other);
  }
  const blockedEntries = entries.filter(entry => !visited[entry.y * W + entry.x]).map(entry => entry.id);
  return blockedEntries.length ? { ok: false, reason: 'Every active entry needs a ground route or gate to the keep.', blockedEntries } : { ok: true, blockedEntries };
}
