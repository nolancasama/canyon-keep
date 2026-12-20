import { CONFIG } from '../../config.js';
import { N, nodeOf, graph, friendlyGraph, canStand, route, keepRoofNodes, doorSecure, sectionNodes, heapPush, heapPop, edgeCost } from './graph.js';
import { danger, isSafe, roofOccupancy } from './morale.js';

// Standing orders and fallback positions (SPEC §16.5). Hold Ground archers
// stay at their posts; Keep Distance archers withdraw from zombies that can
// actually reach them, to their designated fallback first. A zombie below an
// intact wall with no stairs, ramp or bridge nearby is no threat at all.

export const STANCES = ['hold', 'distance'];
const S = () => CONFIG.zombie.stance;
const alive = unit => unit.hp > 0;
const revision = state => `${state.zombie.structureRevision}:${state.zombie.rampRevision}:${state.zombie.rubbleRevision ?? 0}`;
const standing = canStand;

/**
 * Zombies that could walk to `node` within threatSteps: plain steps cost 1,
 * a ramp costs its climb, the keep stair its climb and only once the door is
 * down. Climbers count on the battlement they are climbing onto.
 */
export function threatAt(state, node, limit = S().threatSteps) {
  if (node < 0) return 0;
  const r = CONFIG.zombie, nav = graph(state), counts = danger(state).counts;
  const secure = doorSecure(state);
  // Search incoming edges: a trench's climb out and drop in differ, and a
  // rising drawbridge is exit-only. Threats must have a route toward us.
  if (!nav.threatIncoming) {
    nav.threatIncoming = Array.from({ length: 2 * N }, () => []);
    for (let from = 0; from < nav.adj.length; from++) for (const e of nav.adj[from]) nav.threatIncoming[e.node].push({ ...e, node: from });
  }
  const best = new Map([[node, 0]]), open = [[0, node]];
  let total = 0;
  while (open.length) {
    let i = 0;
    for (let j = 1; j < open.length; j++) if (open[j][0] < open[i][0]) i = j;
    const [d, n] = open[i]; open[i] = open[open.length - 1]; open.pop();
    if (d !== best.get(n)) continue;
    total += counts[n];
    for (const e of nav.threatIncoming[n]) {
      if (e.stair && secure) continue;
      const next = d + edgeCost(e, r.zombieSpeed);
      if (next > limit + 1e-9 || next >= (best.get(e.node) ?? Infinity)) continue;
      best.set(e.node, next); open.push([next, e.node]);
    }
  }
  return total;
}

// Nodes other archers stand on or are walking to.
function taken(state, archer) {
  const held = new Set();
  for (const a of state.zombie.archers) if (a !== archer && alive(a)) { held.add(nodeOf(a)); if (a.route?.length) held.add(a.route.at(-1)); }
  return held;
}

/**
 * Cheapest friendly route to the nearest node `accept`s, never onto a
 * zombie's node and costed to keep clear of them (the penalties morale's
 * refuge search uses), so a withdrawal does not file past the horde's feet.
 */
function escape(state, start, accept) {
  if (start < 0) return null;
  const physical = graph(state), nav = friendlyGraph(physical), counts = danger(state).counts;
  const penalty = n => { let p = counts[n] * 25; for (const e of physical.adj[n]) p += counts[e.node] * 6; return p; };
  const best = new Float64Array(2 * N).fill(Infinity), previous = new Int32Array(2 * N).fill(-1), heap = [[0, start]];
  best[start] = 0; previous[start] = start;
  while (heap.length) {
    const [cost, n] = heapPop(heap);
    if (cost !== best[n]) continue;
    if (n !== start && canStand(nav, n) && accept(n)) {
      const path = [n];
      while (path.at(-1) !== start) path.push(previous[path.at(-1)]);
      return path.reverse();
    }
    for (const e of nav.adj[n]) {
      if (counts[e.node]) continue;
      const next = cost + edgeCost(e, CONFIG.zombie.archerSpeed) + penalty(e.node);
      if (next < best[e.node]) { best[e.node] = next; previous[e.node] = n; heapPush(heap, [next, e.node]); }
    }
  }
  return null;
}
const safeRoute = (state, start, goals) => { const wanted = new Set(goals); return wanted.size ? escape(state, start, n => wanted.has(n)) : null; };

/** The designated fallback node, or -1. */
export const fallbackNode = archer => archer.fallback ? nodeOf(archer.fallback) : -1;

// Where a lost fallback's section continues: standing nodes on its level
// within two tiles of it.
function sectionSeeds(nav, target) {
  if (standing(nav, target)) return [target];
  const layer = target >= N ? N : 0, tile = target % N, x = tile % 64, y = Math.floor(tile / 64), seeds = [];
  for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
    const nx = x + dx, ny = y + dy, n = layer + ny * 64 + nx;
    if (nx >= 0 && ny >= 0 && nx < 64 && ny < 64 && standing(nav, n)) seeds.push(n);
  }
  return seeds;
}

/**
 * Where a withdrawing archer goes, by priority: its fallback; another free,
 * unthreatened position on the fallback's section; the nearest safe place
 * (morale's refuge); the keep roof. Routes never pass through zombies.
 * Returns {path, kind} or null when cornered.
 */
export function withdrawalPath(state, archer) {
  const nav = friendlyGraph(graph(state)), here = nodeOf(archer), held = taken(state, archer), roof = new Set(keepRoofNodes(state));
  const roomOnRoof = roofOccupancy(state, archer) < CONFIG.zombie.roofCapacity;
  const usable = n => n !== here && standing(nav, n) && !held.has(n) && (!roof.has(n) || roomOnRoof) && !threatAt(state, n);
  const target = fallbackNode(archer);
  if (target >= 0) {
    if (usable(target)) { const path = safeRoute(state, here, [target]); if (path) return { path, kind: 'fallback' }; }
    // Nearest the fallback first, not nearest the archer: a walkway can run
    // on across a bridge back toward the danger.
    const section = new Set();
    for (const seed of sectionSeeds(nav, target)) for (const n of sectionNodes(nav, seed, S().sectionSearch)) if (usable(n)) section.add(n);
    for (const n of section) { const path = safeRoute(state, here, [n]); if (path) return { path, kind: 'section' }; }
  }
  // The nearest place out of reach and calm enough to shoot from: a wall
  // top or the roof first (a defensive position), open ground only if no
  // battlement can be reached.
  const refuge = escape(state, here, n => n >= N && usable(n) && isSafe(state, n)) ?? escape(state, here, n => usable(n) && isSafe(state, n));
  if (refuge) return { path: refuge, kind: 'refuge' };
  const keep = [...roof].filter(usable), path = roomOnRoof ? safeRoute(state, here, keep) : null;
  return path ? { path, kind: 'keep' } : null;
}

/** A routing archer's first choice: its fallback, when free, safe and reachable. */
export function fallbackFlight(state, archer) {
  const target = fallbackNode(archer);
  if (target < 0) return null;
  const nav = graph(state), roof = new Set(keepRoofNodes(state));
  if (!standing(nav, target) || taken(state, archer).has(target) || threatAt(state, target)) return null;
  if (roof.has(target) && roofOccupancy(state, archer) >= CONFIG.zombie.roofCapacity) return null;
  return safeRoute(state, nodeOf(archer), [target]);
}

/** 'available', 'blocked' (no route from the post, or from here in battle) or 'lost' (no position there). */
export function fallbackStatus(state, archer) {
  const target = fallbackNode(archer);
  if (target < 0) return null;
  if (!standing(graph(state), target)) return 'lost';
  const from = state.phase === 'siege' ? nodeOf(archer) : nodeOf(archer.post);
  return from === target || route(state, from, [target]) ? 'available' : 'blocked';
}

/** True while the archer's bow is idle for a withdrawal. */
export const withdrawing = (state, archer) => !!archer.withdrawing || state.time < (archer.settleUntil ?? 0) - 1e-9;

/**
 * One stance step, before the archer moves. A finished withdrawal settles;
 * a Keep Distance archer that is threatened (and neither routing nor under
 * an explicit order) starts or replans a withdrawal. A withdrawal whose route
 * was cut (a bridge raised, a connector blown) or whose goal turned
 * dangerous is replanned at once.
 */
export function updateStance(state, archer, dt) {
  const s = S();
  if (archer.withdrawing && !archer.route?.length && !archer.climb) {
    archer.withdrawing = false; archer.settleUntil = state.time + s.settleSeconds; archer.withdrawReady = state.time + s.cooldown;
  }
  if (archer.stance !== 'distance' || archer.moraleState === 'routing' || archer.ordered || archer.climb) {
    if (archer.moraleState === 'routing' || archer.ordered) archer.withdrawing = false;
    return;
  }
  // Finish the flame burst before considering a new withdrawal, even when
  // that burst spent the last fuel. Destinations still use threatSteps.
  if (archer.kind === 'flamer' && archer.burst > 0) return;
  const threatSteps = archer.kind === 'flamer' && archer.fuel > 0 ? s.flamerThreatSteps : s.threatSteps;
  const moving = archer.withdrawing && !!archer.route?.length, stale = moving && archer.routeRevision !== revision(state);
  archer.stanceClock = (archer.stanceClock ?? 0) + dt;
  if (!stale && archer.stanceClock + 1e-9 < s.evalSeconds) return;
  archer.stanceClock = 0;
  if (moving && !stale && !threatAt(state, archer.route.at(-1))) return;
  if (!moving && (state.time < (archer.withdrawReady ?? 0) - 1e-9 || !(archer.threatened = threatAt(state, nodeOf(archer), threatSteps) > 0))) return;
  archer.threatened = true;
  const plan = withdrawalPath(state, archer);
  if (plan) {
    archer.route = plan.path; archer.routeRevision = revision(state);
    archer.withdrawing = true; archer.withdrawKind = plan.kind; archer.lastStand = false;
  } else if (moving) {
    // Cornered mid-withdrawal: stand and shoot where it is.
    archer.route = null; archer.withdrawing = false; archer.withdrawKind = 'cornered';
  } else archer.withdrawKind = 'cornered';
}

export function resetStance(archer) {
  archer.stance = archer.stance === 'distance' ? 'distance' : 'hold';
  delete archer.hold;
  archer.withdrawing = false; archer.threatened = false; archer.settleUntil = 0; archer.withdrawReady = 0; archer.stanceClock = 0;
  delete archer.withdrawKind;
}
