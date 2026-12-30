import { CONFIG } from '../../config.js';
import { ZOMBIE_MAP, ZOMBIE_SIZE } from '../../data/zombie/map.js';
import { edgeBlocked } from './city-edges.js';

export const W = ZOMBIE_SIZE;
export const N = W * W;
// Level 1 is always the deck. Only Survival has indoor levels above ground.
export const nodeAt = (tile, level) => level * N + tile;
export const levelOf = node => Math.floor(node / N);
export const storeyOf = node => levelOf(node) === 1 ? null : Math.max(0, levelOf(node) - 1);
export const nodeCount = z => N * (z.city ? CONFIG.zombie.survival.city.maxStoreys + 1 : 2);
const cache = new WeakMap();
const inside = (x, y) => x >= 0 && y >= 0 && x < W && y < W;
const alive = structure => !structure.destroyed && !structure.rubble && structure.hp > 0;
const branch = state => state.zombie ?? state;
const terrainMask = Uint8Array.from({length:N},(_,tile)=>ZOMBIE_MAP.map[Math.floor(tile/W)][tile%W]!=='#');

// Numeric deck heights describe elevation independently of node identity.
// Low obstacles remain walkable ground and never acquire a deck or anchor.
export const isSpan = s => s?.type === 'bridge' || s?.type === 'drawbridge';
// A walkway is a freestanding timber deck (SPEC §16.24). Like a span it is a
// thin deck: open ground beneath, no sight block. A corpse heap beneath it
// can still reach its deck (SPEC §16.26).
export const isWalkway = s => s?.type === 'walkway';
export const isThinDeck = s => isSpan(s) || isWalkway(s);
// A walkway stair (SPEC §16.25) is a solid timber stair converted from a
// walkway tile; like wall stairs it has one entrance and blocks its ground.
export const isWalkwayStair = s => s?.type === 'walkwaystairs';
export const isStairPiece = s => s?.type === 'stairs' || s?.type === 'highstairs' || isWalkwayStair(s);
export const isGate = s => s?.type === 'gate' || s?.type === 'highgate';
// A drawbridge carries its deck while lowered and while it is being raised
// (units may still get off); raised or being lowered, there is nothing there.
const drawbridgeDown = s => s.type !== 'drawbridge' || !s.raised && s.motion?.to !== 'lowered';
// Explosive charges sit on open ground too: no blocking, no deck, no sight line.
const lowObstacle = s => s?.type === 'halfwall' || s?.type === 'ditch' || s?.type === 'charge' || s?.type === 'farm';
export const blocksGround = s => !!s && alive(s) && !isThinDeck(s) && !lowObstacle(s) && !(isGate(s) && s.open);
export const carriesDeck = s => !!s && alive(s) && !lowObstacle(s) && s.type !== 'granary' && drawbridgeDown(s);
// A drawbridge being raised: its deck can be left but not entered.
export const unstableDeck = s => !!s && s.type === 'drawbridge' && alive(s) && s.motion?.to === 'raised';
// Tall pieces stop sight lines and gather corpse piles; a span is a thin
// deck with open air beneath it.
export const isTall = s => !!s && alive(s) && !isThinDeck(s) && !lowObstacle(s);
// High-wall family: high walls, high stairs and high scuttle connectors.
export const isHighMasonry = s => s?.type === 'highwall' || s?.type === 'highstairs' || s?.type === 'highconnector';
export const isConnector = s => s?.type === 'connector' || s?.type === 'highconnector';
// An elevated salvage building (a site's depot, warehouse, factory or office):
// a solid block with a walkable roof at standard or high elevation.
export const isSalvageBuilding = s => s?.type === 'salvagebuilding';
export const breachCostOf = s => isGate(s)
  ? (s.type === 'highgate' ? CONFIG.zombie.highGateBreachCost : CONFIG.zombie.gateBreachCost) + (s._gateAvoid != null ? CONFIG.zombie.gateAvoidCost : 0)
  : isHighMasonry(s) ? CONFIG.zombie.highBreachCost : CONFIG.zombie.breachCost;
export const pieceHeight = s => !s || lowObstacle(s) ? 0 : isHighMasonry(s) || s.type === 'highgate' || isSalvageBuilding(s) && s.high ? CONFIG.zombie.highWallHeight : isSpan(s) && Number.isFinite(s.height) ? s.height : CONFIG.zombie.wallHeight;
export const corpseMass = (corpses, tile) => corpses?.[tile] ?? 0;
export const ditchFillBucket = (corpses, tile) => Math.min(CONFIG.zombie.ditchFillBuckets, Math.floor(corpseMass(corpses, tile) / CONFIG.zombie.ditchFillMass * CONFIG.zombie.ditchFillBuckets));
export const pileMass = (corpses, tile, ditches) => Math.max(0, corpseMass(corpses, tile) - (ditches?.[tile] ? CONFIG.zombie.ditchFillMass : 0));

/** Effective ditch depth; bucketed depths are used only by cached path costs. */
export function ditchDepth(stateOrGraph, tile, { bucketed = false } = {}) {
  const nav = stateOrGraph?.adj ? stateOrGraph : graph(stateOrGraph);
  if (!nav.ditches[tile]) return 0;
  const filled = bucketed ? ditchFillBucket(nav.corpses, tile) / CONFIG.zombie.ditchFillBuckets : Math.min(1, corpseMass(nav.corpses, tile) / CONFIG.zombie.ditchFillMass);
  return CONFIG.zombie.ditchDepth * (1 - filled);
}
/**
 * A heap's climbing height: its bodies (with the half-share spread along a
 * wall face) plus the terrain rubble it lies on (SPEC §16.31). Rubble counts
 * once, for its own tile, and only under an actual heap: rubble alone never
 * ramps, and it is never corpse mass.
 */
export function rampHeight(corpses, walk, walls, tile, ditches, rubble) {
  const bodies = pileHeight(corpses, walk, walls, tile, ditches);
  return bodies > 0 && rubble?.[tile] ? bodies + CONFIG.zombie.rubbleRampHeight : bodies;
}
export function rampThreshold(stateOrGraph, tile) {
  const nav = stateOrGraph?.adj ? stateOrGraph : graph(stateOrGraph);
  return nav.deckHeight[tile] >= CONFIG.zombie.highWallHeight ? CONFIG.zombie.rampAtHigh : CONFIG.zombie.rampAt;
}

function neighbours(tile) {
  const x = tile % W, y = Math.floor(tile % N / W), result = [];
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
export function pileHeight(corpses, walk, walls, tile, ditches) {
  const base = t => walk[t] && neighbours(t).some(o => walls[o]);
  if (!corpses || !base(tile)) return pileMass(corpses, tile, ditches);
  let height = pileMass(corpses, tile, ditches);
  for (const other of neighbours(tile)) if (base(other)) height += pileMass(corpses, other, ditches) * CONFIG.zombie.pileSpread;
  return height;
}

export function nodeOf(unit) {
  if (Number.isInteger(unit.node)) return unit.node;
  if (Number.isFinite(unit.x) && Number.isFinite(unit.y)) {
    const x = Math.floor(unit.x), y = Math.floor(unit.y);
    return inside(x, y) ? nodeAt(y * W + x, unit.layer ?? 0) : -1;
  }
  return -1;
}

export function centerOf(node) {
  const tile = node % N;
  return { x: tile % W + 0.5, y: Math.floor(tile / W) + 0.5, layer: levelOf(node) };
}

// Cross the two flights and the level mid-landing in three equal strides.
// In reverse the endpoints swap, but the landing is on the same side.
export function flightPose(climb) {
  const a = centerOf(climb.from), b = centerOf(climb.to);
  const step = Math.min(3, Math.max(0, 3 * (1 - climb.remaining / climb.total)));
  const across = Math.min(1, Math.max(0, step - 1));
  const out = Math.min(step, 1, 3 - step);
  return { x: a.x + (b.x - a.x) * across, y: a.y + (climb.direction === 'n' ? -out : out) };
}

/** Feet height on a standing surface, or interpolated through a timed edge. */
export function surfaceHeight(stateOrGraph, unitOrNode) {
  const nav = stateOrGraph?.adj ? stateOrGraph : graph(stateOrGraph);
  const height = node => node < N ? 0 - ditchDepth(nav, node) : levelOf(node) === 1
    ? nav.deckHeight[node % N] : storeyOf(node) * CONFIG.zombie.keepHeight / 3;
  if (typeof unitOrNode === 'number') return height(unitOrNode);
  const climb = unitOrNode?.climb ?? unitOrNode?.work?.climb;
  if (climb) {
    const progress = Math.max(0, Math.min(1, 1 - climb.remaining / climb.total));
    const from = height(climb.from), to = height(climb.to);
    // A vault's feet crest the low stone before returning to ground level.
    if (climb.transition === 'vault') return from + (to - from) * progress + CONFIG.zombie.halfWallHeight * Math.sin(Math.PI * progress);
    if (climb.transition === 'city-flight') {
      const step = progress * 3;
      return from + (to - from) * (Math.min(1, step) + Math.max(0, step - 2)) / 2;
    }
    return from + (to - from) * progress;
  }
  const node = nodeOf(unitOrNode ?? {});
  return node < 0 ? 0 : height(node);
}

export function invalidate(state) { cache.delete(branch(state)); }

/** Terrain changes weights, never topology. Refresh only incoming ground edges
 * and discard all derived searches, retaining a new graph identity/revision. */
export function invalidateTerrainTile(state, tile) {
  const z = branch(state), old = cache.get(z);
  // Clearing a room changes which nodes are walkable and can free a stair.
  if (z.city) { invalidate(state); return; }
  if (!old || old.structureRevision !== z.structureRevision || old.rampRevision !== z.rampRevision || old.rubbleRevision !== z.rubbleRevision - 1) {
    invalidate(state); return;
  }
  const adj = old.adj.slice(), ground = { ...old, terrainRubble: z.rubble };
  for (const from of neighbours(tile)) if (old.walk[from] && old.walk[tile])
    adj[from] = old.adj[from].map(edge => edge.node === tile ? { node: tile, ...groundEdge(ground, from, tile) } : edge);
  cache.set(z, { ...old, adj, terrainRubble: z.rubble, rubbleRevision: z.rubbleRevision,
    flow: undefined, keepReach: undefined, friendlyAdj: undefined, friendlyView: undefined });
}

// The keep's own doorway: a ground tile outside it and the roof tile its
// internal stair lands on. The stair is a timed edge between them. Friendly
// units always use it; hostile movement needs the door battered down first.
export function keepDoor(keep) {
  if (!keep) return CONFIG.zombie.keepDoor;
  if (keep.door?.stair != null) {
    const { x, y, stair } = keep.door;
    return { x, y, roofX: stair % W, roofY: Math.floor(stair / W) };
  }
  const x = keep.x + Math.floor(keep.w / 2), y = keep.y + keep.h;
  return { x, y, roofX: x, roofY: y - 1 };
}

export function doorNodes(state) {
  const d = keepDoor(state?.zombie?.keep ?? state?.keep);
  return { ground: d.y * W + d.x, roof: N + d.roofY * W + d.roofX };
}
export const doorSecure = state => branch(state).city
  ? !!branch(state).hq?.entrances.every(e => e.secured)
  : (branch(state).keep?.door?.hp ?? 1) > 0;
export const isDoorEdge = (from, to, state) => {
  if (branch(state).city) return false;
  const d = doorNodes(state);
  return from === d.ground && to === d.roof || from === d.roof && to === d.ground;
};
// A timed edge with `walk` also walks its step: its time is the delay plus
// `walk` tiles at the unit's own speed (trench transitions, SPEC §16.7).
export const edgeCost = (edge, speed = CONFIG.zombie.zombieSpeed) => (edge.seconds != null ? edge.seconds * speed + (edge.walk ?? 0) + (edge.terrainCost ?? 0) : edge.cost) + (edge.gateWaitSeconds ?? 0) * speed;

/** Remaining trench depth as navigation sees it: 1 empty .. 0 full, in fill quarters. */
export const trenchDepth = (g, tile) => g.ditches[tile] ? 1 - ditchFillBucket(g.corpses, tile) / CONFIG.zombie.ditchFillBuckets : 0;
/** Walking speed factor inside a trench of the given remaining depth (60% empty, 100% full). */
export const trenchSpeed = depth => 1 - (1 - CONFIG.zombie.ditchSpeed) * depth;
/** What a trench holding `mass` bodies costs to cross, as movement applies it (fill in quarters). */
export function trenchStatus(mass) {
  const z = CONFIG.zombie, quarters = Math.min(z.ditchFillBuckets, Math.floor(mass / z.ditchFillMass * z.ditchFillBuckets));
  const depth = 1 - quarters / z.ditchFillBuckets;
  return { mass, fill: Math.min(1, mass / z.ditchFillMass), excess: Math.max(0, mass - z.ditchFillMass), depth,
    entry: z.ditchInSeconds * depth, exit: z.ditchOutSeconds * depth, speed: trenchSpeed(depth) };
}
export const trenchIsTransition = edge => edge?.transition === 'ditch-in' || edge?.transition === 'ditch-out';

// Shared physical/friendly ground rules: adding a gate passage must not
// bypass the vault or ditch at its entrance or exit. Trench penalties scale
// with remaining depth: entry with the destination's, exit with the source's,
// and a step between trench tiles climbs or drops their depth difference.
// Half a step is walked in each tile at that tile's trench speed. A full
// trench is ordinary ground: no transition, no slowdown.
function groundObstacleEdge(g, tile, other) {
  const from = trenchDepth(g, tile), to = trenchDepth(g, other), walk = 0.5 / trenchSpeed(from) + 0.5 / trenchSpeed(to);
  const timed = (seconds, transition) => ({ cost: seconds * CONFIG.zombie.zombieSpeed, seconds, climb: true, transition });
  const trench = (seconds, transition) => seconds > 1e-9 ? { cost: seconds * CONFIG.zombie.zombieSpeed + walk, seconds, walk, climb: true, transition } : { cost: walk };
  if (g.halfwalls[tile] && g.halfwalls[other]) return { cost: 1 / CONFIG.zombie.halfWallSpeed };
  if (g.halfwalls[other]) return timed(CONFIG.zombie.vaultSeconds + CONFIG.zombie.ditchOutSeconds * from, 'vault');
  if (g.ditches[tile] && g.ditches[other]) {
    if (from > to) return trench(CONFIG.zombie.ditchOutSeconds * (from - to), 'ditch-out');
    return trench(CONFIG.zombie.ditchInSeconds * (to - from), 'ditch-in');
  }
  if (g.ditches[other]) return trench(CONFIG.zombie.ditchInSeconds * to, 'ditch-in');
  if (g.ditches[tile]) return trench(CONFIG.zombie.ditchOutSeconds * from, 'ditch-out');
  return { cost: 1 };
}

// Terrain affects route choice on entry; physical movement reads the unit's
// actual tile instead. Preserve the obstacle cost to avoid applying it twice.
function groundEdge(g, tile, other) {
  const edge = groundObstacleEdge(g, tile, other);
  if (!g.terrainRubble?.[other]) return edge;
  const terrainCost = 1 / CONFIG.zombie.terrain.rubbleSpeed - 1;
  return { ...edge, cost: edge.cost + terrainCost, terrainCost, movementCost: edge.cost };
}

/** A passage can be traversed, but an automatic gateway is never a post. */
export const canStand = (g, n) => n >= 0 && n < g.adj.length && (levelOf(n) !== 1
  ? !!g.walk[n] && !(isGate(g.decks[n]) && g.decks[n].mode === 'auto')
  : !!(g.decks[n - N] || g.roof[n - N]));

/** Lazily add only the friendly edges through closed automatic passages. */
export function friendlyAdj(g) {
  if (g.friendlyAdj) return g.friendlyAdj;
  const gates = [];
  for (let tile = 0; tile < N; tile++) if (isGate(g.walls[tile]) && g.walls[tile].mode === 'auto') gates.push(tile);
  if (!gates.length && !g.barricades?.length) return g.friendlyAdj = g.adj;
  const passages = new Set(gates), adj = g.adj.slice(), copied = new Set();
  const walkable = tile => g.walk[tile] || passages.has(tile);
  const add = (a, b) => {
    if (!copied.has(a)) { adj[a] = adj[a].slice(); copied.add(a); }
    if (!adj[a].some(e => e.node === b)) adj[a].push({ node: b, ...groundEdge(g, a, b), ...(passages.has(b) ? { gateWaitSeconds: CONFIG.zombie.gateOpenSeconds } : {}) });
  };
  for (const tile of gates) for (const other of neighbours(tile)) if (walkable(other) && !edgeBlocked(g, tile, other)) {
    add(tile, other); add(other, tile);
  }
  for (const { node, outside } of g.barricades ?? []) if (walkable(node) && walkable(outside)) {
    add(node, outside); add(outside, node);
  }
  return g.friendlyAdj = adj;
}

/** Planning-only view; the source graph's walk, walls and edges stay physical. */
export function friendlyGraph(g) {
  if (g.friendlyView) return g.friendlyView;
  const adj = friendlyAdj(g);
  if (adj === g.adj) return g;
  const walk = g.walk.slice();
  for (let tile = 0; tile < N; tile++) if (isGate(g.walls[tile]) && g.walls[tile].mode === 'auto') walk[tile] = 1;
  const view = Object.create(g);
  view.adj = adj; view.walk = walk;
  return g.friendlyView = view;
}

const STEP = { n: [0, -1], e: [1, 0], s: [0, 1], w: [-1, 0] };
/**
 * The node a stair at `tile` facing `dir` opens onto, or null: a deck exactly
 * one level below its own (preferred when a span crosses the ground there),
 * else walkable ground. The one definition of a physically valid entrance.
 * A timber walkway stair (SPEC §16.25) must open onto uncovered ground: never
 * beneath a neighbouring walkway or span deck.
 */
export function stairEntry(g, tile, dir, height, timber = false) {
  const step = STEP[dir]; if (!step) return null;
  const x = tile % W + step[0], y = Math.floor(tile / W) + step[1]; if (!inside(x, y)) return null;
  const other = y * W + x;
  if (g.deckHeight[other] > 0 && height - g.deckHeight[other] === 1) return N + other;
  return g.walk[other] && !(timber && g.decks?.[other]) ? other : null;
}

// Ground logistics needs occupancy only, without allocating navigation edges.
export function groundLayout(state) {
  const zombie = branch(state);
  // `walls` holds ground blockers (bashable, breach edges); `decks` holds
  // every piece with a walkable top, including open gates and bridges.
  const walk = new Uint8Array(zombie.city ? nodeCount(zombie) : N), walls = new Array(N).fill(null), decks = new Array(N).fill(null);
  const rubble = new Uint8Array(N), roof = new Uint8Array(N), terrain = terrainMask.slice(), tall = new Uint8Array(N);
  const deckHeight = new Float32Array(N), halfwalls = new Array(N).fill(null), ditches = new Array(N).fill(null);
  const keep = zombie.keep ?? ZOMBIE_MAP.keep;
  if (zombie.city) {
    terrain.fill(1);
    for (const b of zombie.city.buildings) {
      if (!b.claimable) continue;
      // A stair core's mid-landing row is the stairwell on every storey (the
      // half-landings hang there), and the roof is open over the whole core
      // except the roof door. Nobody stands in the well (SPEC §21.5).
      const well = new Set((b.cores ?? []).flatMap(core => core.midLanding));
      const opening = new Set((b.cores ?? []).flatMap(core => [core.up, ...core.midLanding]));
      for (let y = b.y; y < b.y + b.h; y++) for (let x = b.x; x < b.x + b.w; x++) {
        const tile = y * W + x;
        roof[tile] = opening.has(tile) ? 0 : 1;
        deckHeight[tile] = b.height;
        if (zombie.rubble[tile] || well.has(tile)) terrain[tile] = 0;
        if (well.has(tile)) continue;
        for (let s = 1; s < b.floors; s++) {
          const node = nodeAt(tile, s + 1);
          if (!zombie.props[node] && !zombie.rubble[node]) walk[node] = 1;
        }
      }
    }
  } else for (let y = keep.y; y < keep.y + keep.h; y++) for (let x = keep.x; x < keep.x + keep.w; x++) {
    roof[y * W + x] = 1; deckHeight[y * W + x] = CONFIG.zombie.keepHeight;
  }
  let legacySpans=false;
  for (const structure of zombie.structures) {
    if (!inside(structure.x, structure.y)) continue;
    const tile = structure.y * W + structure.x;
    if (structure.rubble) rubble[tile] = 1;
    if (blocksGround(structure)) walls[tile] = structure;
    if (carriesDeck(structure)) { decks[tile] = structure; deckHeight[tile] = pieceHeight(structure); }
    if (isTall(structure)) { tall[tile] = 1; deckHeight[tile] = pieceHeight(structure); }
    if (alive(structure) && structure.type === 'halfwall') halfwalls[tile] = structure;
    if (alive(structure) && structure.type === 'ditch') ditches[tile] = structure;
    if (isSpan(structure) && carriesDeck(structure) && !Number.isFinite(structure.height)) legacySpans=true;
  }
  // Legacy spans without a stored height inherit their anchors' lower deck.
  // Stored decks stay fixed if an anchor is later lost or rebuilt.
  if(legacySpans) for (let tile = 0; tile < N; tile++) if (isSpan(decks[tile]) && !Number.isFinite(decks[tile].height)) {
    const anchors = decks[tile].anchors?.map(p => p.y * W + p.x) ?? [];
    if (anchors.length === 2 && anchors.every(a => decks[a] && !isSpan(decks[a]))) {
      const low = Math.min(...anchors.map(a => deckHeight[a])), high = Math.max(...anchors.map(a => deckHeight[a]));
      if (low > 0 && (high === low || decks[tile].type === 'bridge' && high - low === 1)) deckHeight[tile] = low;
    }
  }
  for (let tile = 0; tile < N; tile++) walk[tile] = terrain[tile] && (zombie.city ? !zombie.props[tile] : !roof[tile]) && !walls[tile] && !rubble[tile] ? 1 : 0;
  return {walk,walls,decks,rubble,roof,terrain,tall,deckHeight,halfwalls,ditches};
}

export function graph(state) {
  const zombie = branch(state), old = cache.get(zombie);
  if (old && old.structureRevision === zombie.structureRevision && old.rampRevision === zombie.rampRevision && old.rubbleRevision === zombie.rubbleRevision) return old;
  const adj = Array.from({ length: nodeCount(zombie) }, () => []);
  const {walk,walls,decks,rubble,roof,terrain,tall,deckHeight,halfwalls,ditches}=groundLayout(state);
  const edge = (a, b, cost = 1, details = {}) => {
    if (!adj[a].some(e => e.node === b)) adj[a].push({ node: b, cost, ...details });
  };
  const link = (a, b, cost = 1, details = {}) => { edge(a, b, cost, details); edge(b, a, cost, details); };
  const timed = (a, b, seconds, transition, both = true) => {
    const details = { seconds, climb: true, transition };
    if (both) link(a, b, seconds * CONFIG.zombie.zombieSpeed, details);
    else edge(a, b, seconds * CONFIG.zombie.zombieSpeed, details);
  };
  const terrainRubble = zombie.rubble;
  const ramps = [], landings = [], unstable = new Uint8Array(N), ground = { halfwalls, ditches, corpses: zombie.corpses, terrainRubble };
  // A landing belongs only to a live bridge touching its own higher anchor.
  // Add it before integrated stair edges, so a high stair facing this bridge
  // uses the landing's duration without adding a second edge or ground access.
  for (let tile = 0; tile < N; tile++) if (decks[tile]?.type === 'bridge') {
    const bridge = decks[tile];
    for (const p of bridge.anchors ?? []) {
      if (!inside(p.x, p.y)) continue;
      const anchor = p.y * W + p.x, dx = tile % W - p.x, dy = Math.floor(tile / W) - p.y;
      if (Math.abs(dx) + Math.abs(dy) !== 1 || !decks[anchor] || isSpan(decks[anchor]) || deckHeight[anchor] - deckHeight[tile] !== 1) continue;
      timed(N + tile, N + anchor, CONFIG.zombie.bridgeLandingSeconds, 'landing');
      landings.push({ span: bridge.span, bridge: tile, anchor, dir: dx > 0 ? 'e' : dx < 0 ? 'w' : dy > 0 ? 's' : 'n' });
    }
  }
  for (let tile = 0; tile < N; tile++) unstable[tile] = unstableDeck(decks[tile]) ? 1 : 0;
  for (let tile = 0; tile < N; tile++) {
    for (const other of neighbours(tile)) {
      if (walk[tile] && walk[other] && !edgeBlocked(zombie, tile, other)) {
        const details = groundEdge(ground, tile, other);
        edge(tile, other, details.cost, details);
      }
      // Same-level rule: any two adjacent decks join, whatever their type,
      // except that a rising drawbridge only lets units off onto steady decks.
      if ((decks[tile] || roof[tile]) && (decks[other] || roof[other])) {
        if (zombie.city && (roof[tile] || roof[other]) && zombie.buildingAt[tile] !== zombie.buildingAt[other]) continue;
        if (deckHeight[tile] === deckHeight[other]) {
          if (unstable[tile] === unstable[other]) link(N + tile, N + other);
          else if (unstable[tile]) edge(N + tile, N + other);
        } else if ((walls[tile] || isWalkway(decks[tile])) && roof[other]) timed(N + tile, N + other, CONFIG.zombie.keepJoinSeconds, 'keep-join');
      }
    }
    // Climbing from the ground needs stairs or a corpse ramp heaped against a
    // solid face. Touching the keep joins a wall to the roof; it is no way up
    // from outside, only a scramble down the corner of the keep.
    // A heap on the open ground beneath a walkway reaches its deck at the
    // same height threshold as a wall's (SPEC §16.26). Spans never ramp.
    if (isWalkway(decks[tile]) && walk[tile]) {
      const threshold = deckHeight[tile] >= CONFIG.zombie.highWallHeight ? CONFIG.zombie.rampAtHigh : CONFIG.zombie.rampAt;
      if (rampHeight(zombie.corpses, walk, walls, tile, ditches, terrainRubble) >= threshold) {
        ramps.push({ ground: tile, wall: tile });
        timed(tile, N + tile, CONFIG.zombie.climbSeconds, 'ramp');
      }
    }
    if (!walls[tile] || !decks[tile]) continue;
    const around = neighbours(tile), byKeep = !zombie.city && around.some(other => roof[other]);
    for (const other of around) if (walk[other] && !edgeBlocked(zombie, tile, other)) {
      const threshold = deckHeight[tile] >= CONFIG.zombie.highWallHeight ? CONFIG.zombie.rampAtHigh : CONFIG.zombie.rampAt;
      const ramp = rampHeight(zombie.corpses, walk, walls, other, ditches, terrainRubble) >= threshold;
      if (ramp) ramps.push({ ground: other, wall: tile });
      if (ramp) timed(other, N + tile, CONFIG.zombie.climbSeconds, 'ramp');
      else if (byKeep) timed(N + tile, other, CONFIG.zombie.keepJoinSeconds, 'keep-join', false);
    }
    const s = walls[tile];
    if (isStairPiece(s) || s.type === 'house' && s.ladder) {
      const entry = stairEntry({ walk, deckHeight, decks }, tile, s.dir, deckHeight[tile], isWalkwayStair(s));
      if (entry !== null && (entry >= N || !edgeBlocked(zombie, tile, entry))) timed(entry, N + tile, CONFIG.zombie.stairClimbSeconds, 'stair');
    }
  }
  if (zombie.city) {
    const city = CONFIG.zombie.survival.city;
    for (const b of zombie.city.buildings) if (b.claimable) {
      const { stair, ramp } = b.layout;
      if (!b.cores.length && walk[stair]) timed(stair, N + stair, city.stairSeconds, 'city-stair');
      if (ramp != null && walk[ramp]) timed(ramp, N + ramp, city.rampSeconds, 'city-ramp');
      for (const core of b.cores) for (const [s, layout] of b.storeys.entries()) {
        const from = nodeAt(core.up, layout.level);
        const next = b.storeys[s + 1]?.level ?? 1;
        const to = nodeAt(core.down, next);
        if (walk[from] && (next === 1 || walk[to])) {
          link(from, to, city.flightSeconds * CONFIG.zombie.zombieSpeed, {
            climb: true, seconds: city.flightSeconds, transition: 'city-flight', direction: core.direction
          });
        }
      }
    }
    for (let node = 2 * N; node < walk.length; node++) if (walk[node]) {
      for (const other of neighbours(node)) {
        if (walk[other] && !edgeBlocked(zombie, node, other)) edge(node, other);
      }
    }
    // Diagonals must have both orthogonal routes, including the far faces.
    const clear = (a, b) => walk[b] && !halfwalls[b] && !ditches[b] && !edgeBlocked(zombie, a, b);
    for (let tile = 0; tile < walk.length; tile++) {
      if (!walk[tile] || halfwalls[tile] || ditches[tile] || tile % N >= N - W) continue;
      for (const dx of [-1, 1]) {
        if (tile % W + dx < 0 || tile % W + dx >= W) continue;
        const a = tile + dx, b = tile + W, end = a + W;
        if (!clear(tile, a) || !clear(tile, b) || !clear(a, end) || !clear(b, end)) continue;
        for (const [from, to] of [[tile, end], [end, tile]]) {
          const details = groundEdge(ground, from, to);
          edge(from, to, Math.SQRT2 * details.cost, { movementCost: 1 });
        }
      }
    }
  }
  // Components deliberately ignore ground/stair edges. Two separate walls
  // never acquire the same battlement identity merely by sharing the plain.
  const components = new Int32Array(adj.length).fill(-1);
  let componentCount = 0;
  for (let tile = 0; tile < N; tile++) {
    const start = N + tile;
    if (!(decks[tile] || roof[tile]) || components[start] >= 0) continue;
    const queue = [start]; components[start] = componentCount;
    for (let head = 0; head < queue.length; head++) for (const edge of adj[queue[head]]) {
      // A rising drawbridge is its own walkway: it no longer joins two walls.
      if (levelOf(edge.node) !== 1 || components[edge.node] >= 0 || edge.climb || deckHeight[queue[head] - N] !== deckHeight[edge.node - N] || unstable[queue[head] - N] !== unstable[edge.node - N]) continue;
      components[edge.node] = componentCount; queue.push(edge.node);
    }
    componentCount++;
  }
  // Internal stair: built into the keep, so it never depends on walls.
  const door = doorNodes(state);
  if (!zombie.city && walk[door.ground] && roof[door.roof - N]) {
    const seconds = CONFIG.zombie.stairSeconds, cost = seconds * CONFIG.zombie.zombieSpeed;
    adj[door.ground].push({ node: door.roof, cost, seconds, stair: true });
    adj[door.roof].push({ node: door.ground, cost, seconds, stair: true });
  }
  const result = { adj, components, componentCount, doorSecure: doorSecure(state) || zombie.campaign === 'survival', walk, walls, decks, deckHeight, halfwalls, ditches, corpses: zombie.corpses, tall, ramps, landings, rubble, terrainRubble, roof, terrain, unstable,
    structureRevision: zombie.structureRevision, rampRevision: zombie.rampRevision, rubbleRevision: zombie.rubbleRevision };
  if (zombie.city) {
    result.edges = zombie.edges;
    result.buildingAt = zombie.buildingAt;
    result.barricades = zombie.city.buildings.flatMap(b => b.doors.filter(e => e.state === 'barricaded'));
  }
  cache.set(zombie, result);
  return result;
}

// Neighbours on the same level: no stairs, ramps or keep stair.
export const levelNeighbours = (g, n) => g.adj[n].filter(edge => levelOf(edge.node) === levelOf(n) && !edge.stair && !edge.climb).map(edge => edge.node);

// The same, staying on one side of every automatic gate: a group told to stand
// just inside one must not spill out through it.
export const sectionNeighbours = (g, n) => levelNeighbours(g, n).filter(m => canStand(g, m));

// Standing nodes of one section (walkway, roof or patch of ground): `node`
// and up to `limit` more reached along its own level, nearest first.
export function sectionNodes(g, node, limit) {
  const seen = new Set([node]), queue = [node];
  for (let i = 0; i < queue.length && queue.length <= limit; i++) for (const m of sectionNeighbours(g, queue[i])) if (!seen.has(m)) { seen.add(m); queue.push(m); }
  return queue.filter(n => canStand(g, n)).slice(0, limit + 1);
}

export function keepBaseNodes(state) {
  const g = graph(state), result = [];
  if (branch(state).city) return branch(state).hq.entrances.filter(e => e.state !== 'blocked' && g.walk[e.outside]).map(e => e.outside);
  for (let tile = 0; tile < N; tile++) if (g.walk[tile] && neighbours(tile).some(other => g.roof[other])) result.push(tile);
  return result;
}

export function keepRoofNodes(state) {
  const g = graph(state), result = [];
  for (let tile = 0; tile < N; tile++) if (g.roof[tile] && (!g.buildingAt || g.buildingAt[tile] === branch(state).hq.candidateId)) result.push(N + tile);
  return result;
}

/**
 * Every node a friendly unit can walk to from the keep's door, with the
 * quickest way there: one search per castle, kept with its graph and shared by
 * deployment, previews and stair status. Automatic passages remain reachable;
 * locked gates and raised drawbridges cut the walk.
 */
export function keepReach(state) {
  const g = graph(state);
  if (g.keepReach) return g.keepReach;
  const start = doorNodes(state).ground, dist = new Float64Array(g.adj.length).fill(Infinity), previous = new Int32Array(g.adj.length).fill(-1), heap = [[0, start]];
  dist[start] = 0;
  while (heap.length) {
    const [cost, node] = heapPop(heap);
    if (cost !== dist[node]) continue;
    for (const edge of friendlyAdj(g)[node]) {
      const candidate = cost + edgeCost(edge, CONFIG.zombie.archerSpeed);
      if (candidate < dist[edge.node]) { dist[edge.node] = candidate; previous[edge.node] = node; heapPush(heap, [candidate, edge.node]); }
    }
  }
  g.keepReach = { dist, previous };
  return g.keepReach;
}
export const fromKeep = (state, node) => Number.isFinite(keepReach(state).dist[node]);
export function keepPath(state, node) {
  if (!fromKeep(state, node)) return null;
  const { previous } = keepReach(state), path = [node];
  while (previous[path.at(-1)] >= 0) path.push(previous[path.at(-1)]);
  return path.reverse();
}

// Neighbours on the same storey where a player can reach a cache or pile.
export function approachNodes(state, node) {
  const g = graph(state);
  return neighbours(node).filter(n => g.walk[n] && !edgeBlocked(g, n, node));
}

// Route distance in tiles including walks up internal stairs, excluding decks.
export function routeDistances(state, start) {
  const g = friendlyGraph(graph(state)), dist = new Float64Array(g.walk.length).fill(Infinity), heap = [];
  if (!g.walk[start]) return dist;
  dist[start] = 0;
  heapPush(heap, [0, start]);
  while (heap.length) {
    const [d, tile] = heapPop(heap);
    if (dist[tile] !== d) continue;
    for (const { node, transition } of g.adj[tile]) {
      if (levelOf(node) === 1) continue;
      const step = Math.abs(node - tile);
      const next = d + (transition === 'city-flight' ? 3 : step === 1 || step === W ? 1 : Math.SQRT2);
      if (next >= dist[node]) continue;
      dist[node] = next;
      heapPush(heap, [next, node]);
    }
  }
  return dist;
}

// `hostile` routes may not use the keep stair while its door holds. Anything
// but a soldier plans on the `physical` graph: closed gates are walls to it.
export function route(state, startNode, goalNodes, { hostile = false, physical = hostile, groundOnly = false, avoidEdge = null } = {}) {
  const base = graph(state), g = physical ? base : friendlyGraph(base), goals = new Set(typeof goalNodes === 'number' ? [goalNodes] : goalNodes);
  if (startNode < 0 || startNode >= g.adj.length || (levelOf(startNode) !== 1 ? !g.walk[startNode] : !g.decks[startNode - N] && !g.roof[startNode - N])) return null;
  const previous = new Int32Array(g.adj.length).fill(-1), best = new Float64Array(g.adj.length).fill(Infinity), heap = [[0, startNode]];
  previous[startNode] = startNode; best[startNode] = 0;
  while (heap.length) {
    const [cost, node] = heapPop(heap);
    if (cost !== best[node]) continue;
    if (goals.has(node)) {
      const path = [node];
      while (path[path.length - 1] !== startNode) path.push(previous[path[path.length - 1]]);
      return path.reverse();
    }
    for (const edge of g.adj[node]) {
      if (avoidEdge && node === avoidEdge.from && edge.node === avoidEdge.to) continue;
      if (groundOnly && edge.node >= N) continue;
      if (hostile && edge.stair && g.doorSecure) continue;
      const candidate = cost + edgeCost(edge, hostile ? CONFIG.zombie.zombieSpeed : CONFIG.zombie.archerSpeed);
      if (candidate >= best[edge.node]) continue;
      best[edge.node] = candidate; previous[edge.node] = node; heapPush(heap, [candidate, edge.node]);
    }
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
  // Scuttled structural debris has neither these edges nor a battlement.
  // Traversable terrain rubble keeps its ground-step cost on breach routes.
  for (let tile = 0; tile < N; tile++) if (g.walls[tile]) {
    for (const other of neighbours(tile)) if ((g.walk[other] || g.walls[other]) && !edgeBlocked(g, tile, other)) {
      if (!adj[tile].some(edge => edge.node === other)) adj[tile].push({ node: other, cost: (g.terrainRubble?.[other] ? 1 / CONFIG.zombie.terrain.rubbleSpeed : 1) + (g.walls[other] ? breachCostOf(g.walls[other]) : 0) });
      if (!adj[other].some(edge => edge.node === tile)) adj[other].push({ node: tile, cost: (g.terrainRubble?.[tile] ? 1 / CONFIG.zombie.terrain.rubbleSpeed : 1) + breachCostOf(g.walls[tile]) });
    }
  }
  const incoming = Array.from({ length: adj.length }, () => []);
  for (let node = 0; node < adj.length; node++) for (const edge of adj[node]) incoming[edge.node].push({ node, cost: edge.cost });
  g.flow = { ...solveField(state, incoming), graph: g, adj, incoming };
  return g.flow;
}

/**
 * The horde's field with an extra cost for entering congested nodes
 * (`penalty[node]`, walking-equivalent tiles). Trench crossings use it so a
 * crowded crossing sends followers to the next one (SPEC §16.7).
 */
export function congestedFlow(state, penalty) {
  const field = flow(state);
  return { ...solveField(state, field.incoming, penalty), graph: field.graph, adj: field.adj };
}

// Shared per graph revision and directed ramp edge, rather than a search for
// each zombie. The ordinary breach/door rules still determine the keep route.
export function rampAvoidanceFlow(state, from, to) {
  const field = flow(state), key = `${from}:${to}`;
  field.rampAvoidance ??= new Map();
  if (!field.rampAvoidance.has(key)) {
    const incoming = field.incoming.slice();
    incoming[to] = incoming[to].filter(edge => edge.node !== from);
    field.rampAvoidance.set(key, { ...solveField(state, incoming), graph: field.graph });
  }
  return field.rampAvoidance.get(key);
}

function solveField(state, incoming, penalty = null) {
  const dist = new Float64Array(incoming.length).fill(Infinity), next = new Int32Array(incoming.length).fill(-1), goal = new Int32Array(incoming.length).fill(-1), heap = [];
  for (const base of keepBaseNodes(state)) { dist[base] = 0; goal[base] = base; heapPush(heap, [0, base]); }
  // Equally short ways on are common on a grid. Taking whichever the heap
  // offers first gives L-shaped routes that merge whole streams onto one
  // line; preferring the step that stays nearest the straight line to its
  // goal gives staircase diagonals instead, so a stream arrives as a front.
  const offLine = n => { const t = n % N, o = goal[n] % N; return Math.hypot(t % W - o % W, Math.floor(t / W) - Math.floor(o / W)); };
  while (heap.length) {
    const [distance, node] = heapPop(heap);
    if (distance !== dist[node]) continue;
    const entry = penalty ? penalty[node] : 0;
    for (const edge of incoming[node]) {
      const candidate = distance + edge.cost + entry;
      if (candidate > dist[edge.node] + 1e-9) continue;
      if (candidate > dist[edge.node] - 1e-9) {
        if (next[edge.node] >= 0 && offLine(node) < offLine(next[edge.node]) - 1e-9) { next[edge.node] = node; goal[edge.node] = goal[node]; }
        continue;
      }
      dist[edge.node] = candidate; next[edge.node] = node; goal[edge.node] = goal[node]; heapPush(heap, [candidate, edge.node]);
    }
  }
  return { dist, next };
}

export function groundReadiness(state, entries) {
  // A closed gate is a legitimate, attackable entrance: the horde will
  // assault it. Solid walls are not, so the keep can still never be sealed.
  const g = graph(state), visited = new Uint8Array(N), queue = keepBaseNodes(state);
  const passable = tile => g.walk[tile] || isGate(g.walls[tile]);
  for (const node of queue) visited[node] = 1;
  for (let head = 0; head < queue.length; head++) for (const other of neighbours(queue[head])) {
    if (visited[other] || !passable(other) || edgeBlocked(g, queue[head], other)) continue;
    visited[other] = 1; queue.push(other);
  }
  const blockedEntries = entries.filter(entry => !visited[entry.y * W + entry.x]).map(entry => entry.id);
  return blockedEntries.length ? { ok: false, reason: 'Every active entry needs a ground route or gate to the keep.', blockedEntries } : { ok: true, blockedEntries };
}
