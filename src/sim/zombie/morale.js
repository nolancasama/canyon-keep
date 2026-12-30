import { CONFIG } from '../../config.js';
import { W, N, levelOf, nodeOf, graph, friendlyAdj, canStand, keepRoofNodes, doorNodes, doorSecure, surfaceHeight, pileHeight, rampThreshold, edgeCost } from './graph.js';
import { resetStance, fallbackFlight } from './stance.js';
import { fearMultiplier } from './progression.js';
import { fireFear } from './fire.js';

// Archer morale (SPEC §16.2). Fear comes only from nearby, concrete danger:
// zombies on the archer's own walkway, climbers, heaps nearly reaching it,
// a crowd at its feet, a neighbouring wall overrun, friends dying beside it
// and having nowhere to run. Friends close by, Hold, deliberate orders and
// Rally damp it. Each archer has a fixed, modest courage factor, so a squad
// does not break all at once.

const M = () => CONFIG.zombie.morale;
const alive = unit => unit.hp > 0;
const live = zombie => zombie.hp > 0 && !zombie.neutralised;
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const revision = state => `${state.zombie.structureRevision}:${state.zombie.rampRevision}:${state.zombie.rubbleRevision ?? 0}`;

/** Deterministic courage in [1 − spread, 1 + spread], from the archer's id. */
export const courageOf = id => 1 + M().courageSpread * (((Math.imul(id, 2654435761) >>> 0) / 4294967296) * 2 - 1);

export function resetMorale(archer) {
  archer.morale = 100; archer.moraleState = 'steady'; archer.fear = 0; resetStance(archer);
  archer.routSeconds = 0; archer.lastStand = false; archer.ordered = false; archer.trapped = false;
  archer.rallyReady = 0; archer.calmUntil = 0; archer.moraleClock = 0;
  delete archer.refugeClock;
}

// Zombie counts per node for this tick. A climber counts on both the ground
// tile it is leaving and the battlement node it is climbing onto. Morale
// reads `counts` as danger. Crowd steering reads `crowd`: each body once, on
// the node it stands on or is already stepping onto.
export function danger(state) {
  const z = state.zombie;
  if (z._danger?.tick === state.tick && z._danger.revision === revision(state)) return z._danger;
  const size = graph(state).adj.length, counts = new Uint16Array(size), crowd = new Uint16Array(size);
  for (const zombie of z.zombies) if (live(zombie)) {
    const n = nodeOf(zombie);
    if (n >= 0) counts[n]++;
    if (zombie.climb && zombie.climb.to !== n) counts[zombie.climb.to]++;
    const at = zombie.climb?.to ?? zombie._moveTo ?? n;
    if (at >= 0) crowd[at]++;
  }
  const value = { tick: state.tick, revision: revision(state), counts, crowd };
  Object.defineProperty(z, '_danger', { value, writable: true, configurable: true, enumerable: false });
  return value;
}

const roofSet = state => new Set(keepRoofNodes(state));

/** Hostile zombies within `radius` that can reach this node without changing layer. */
function threatsNear(state, nav, counts, node, radius) {
  const tile = node % N, tx = tile % W, ty = Math.floor(tile / W), layer = levelOf(node);
  const component = layer === 1 ? nav.components[node] : -1, r = Math.ceil(radius);
  let total = 0;
  for (let y = Math.max(0, ty - r); y <= Math.min(W - 1, ty + r); y++) for (let x = Math.max(0, tx - r); x <= Math.min(W - 1, tx + r); x++) {
    if (Math.hypot(x - tx, y - ty) > radius) continue;
    const other = layer * N + y * W + x, count = counts[other];
    if (!count) continue;
    if (layer === 1 && nav.components[other] !== component) continue;
    if (layer > 1 && nav.buildingAt[tile] !== nav.buildingAt[other % N]) continue;
    total += count;
  }
  return total;
}

/** A node is safe when no hostile zombie on its own level is near. */
export function isSafe(state, node) {
  const nav = graph(state), counts = danger(state).counts;
  if (threatsNear(state, nav, counts, node, M().safeRadius)) return false;
  // With the door down, the horde at the doorway threatens the whole roof.
  if (levelOf(node) === 1 && !doorSecure(state) && roofSet(state).has(node)) {
    if (threatsNear(state, nav, counts, doorNodes(state).ground, 3)) return false;
  }
  return true;
}

export function roofOccupancy(state, except) {
  const roof = roofSet(state);
  return state.zombie.archers.filter(a => alive(a) && a !== except &&
    (roof.has(nodeOf(a)) || roof.has(a.route?.at(-1)))).length;
}

/**
 * Cheapest safe node reachable by real friendly routes, preferring paths
 * away from zombies. Returns the path (start..refuge) or null when the
 * archer is cornered.
 */
export function findRefuge(state, archer) {
  const nav = graph(state), counts = danger(state).counts, start = nodeOf(archer), roof = roofSet(state);
  if (start < 0) return null;
  const roofFull = roofOccupancy(state, archer) >= CONFIG.zombie.roofCapacity;
  const penalty = node => {
    let p = counts[node] * 25;
    for (const edge of nav.adj[node]) p += counts[edge.node] * 6;
    return p;
  };
  const best = new Float64Array(nav.adj.length).fill(Infinity), previous = new Int32Array(nav.adj.length).fill(-1);
  const heap = [[0, start]]; best[start] = 0; previous[start] = start;
  let popped = 0;
  while (heap.length && popped < 3000) {
    let i = 0;
    for (let j = 1; j < heap.length; j++) if (heap[j][0] < heap[i][0]) i = j;
    const [cost, node] = heap[i]; heap[i] = heap[heap.length - 1]; heap.pop();
    if (cost !== best[node]) continue;
    popped++;
    if (node !== start && canStand(nav, node) && !(roof.has(node) && roofFull) && isSafe(state, node)) {
      const path = [node];
      while (path[path.length - 1] !== start) path.push(previous[path[path.length - 1]]);
      return path.reverse();
    }
    for (const edge of friendlyAdj(nav)[node]) {
      // Never flee through a zombie: a cornered archer stands instead.
      if (counts[edge.node]) continue;
      const next = cost + edgeCost(edge, CONFIG.zombie.archerSpeed) + penalty(edge.node);
      if (next < best[edge.node]) { best[edge.node] = next; previous[edge.node] = node; heap.push([next, edge.node]); }
    }
  }
  return null;
}

// Fear per second at this archer's position, before damping.
function fearOf(state, archer) {
  const m = M(), nav = graph(state), here = nodeOf(archer), deck = archer.layer === 1;
  const component = deck ? nav.components[here] : -1;
  let fear = 0, crowd = 0;
  for (const zombie of state.zombie.zombies) {
    if (!live(zombie)) continue;
    if ((archer.layer > 1 || zombie.layer > 1) && (zombie.layer !== archer.layer ||
        nav.buildingAt[here % N] !== nav.buildingAt[nodeOf(zombie) % N])) continue;
    const d = dist(archer, zombie);
    if (d > m.neighbourRadius && d > m.sameDeckNearRadius) continue;
    if (d <= m.crowdRadius) crowd++;
    const zDeck = zombie.layer === 1, zComponent = zDeck ? nav.components[nodeOf(zombie)] : -1;
    if (deck) {
      if (zDeck && zComponent === component && component >= 0) fear += d <= m.sameDeckRadius ? m.sameDeck : m.sameDeckNear;
      else if (zombie.climb && nav.components[zombie.climb.to] === component && component >= 0 && d <= m.climbRadius) fear += m.climbing;
      else if (zDeck && d <= m.neighbourRadius) fear += m.neighbourCompromised;
    } else if (!zDeck && d <= m.groundRadius) fear += m.groundNear;
  }
  // A crowd at a wall's foot is far less frightening than one at your feet.
  fear += Math.max(0, crowd - m.crowdFree) * m.crowd * (deck ? m.crowdBelow : 1);
  if (deck && component >= 0) {
    // Heaps closing on this walkway's face: worse the nearer they are to a ramp.
    const tx = Math.floor(archer.x), ty = Math.floor(archer.y), rampAt = rampThreshold(nav, here % N);
    const corpses = state.zombie.corpses;
    for (let y = Math.max(0, ty - 2); y <= Math.min(W - 1, ty + 2); y++) for (let x = Math.max(0, tx - 2); x <= Math.min(W - 1, tx + 2); x++) {
      const tile = y * W + x;
      const mass = pileHeight(corpses, nav.walk, nav.walls, tile, nav.ditches);
      if (!nav.walk[tile] || mass < rampAt * m.pileFrom) continue;
      const leans = [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => {
        const o = (y + dy) * W + x + dx;
        return x + dx >= 0 && y + dy >= 0 && x + dx < W && y + dy < W && nav.walls[o] && nav.components[N + o] === component;
      });
      if (leans) fear += m.pileWarn * Math.min(1, (mass / rampAt - m.pileFrom) / (1 - m.pileFrom));
    }
  }
  if (archer.trapped) fear += m.trapped;
  // Fire near the archer (SPEC §16.12).
  return fear + fireFear(state, archer);
}

function supportOf(state, archer) {
  const m = M(), height = surfaceHeight(state, archer);
  let friends = 0;
  for (const other of state.zombie.archers) {
    if (other === archer || !alive(other) || other.moraleState === 'routing' || (other.layer ?? 0) !== (archer.layer ?? 0)) continue;
    if (surfaceHeight(state, other) !== height) continue;
    if (dist(other, archer) <= m.supportRadius) friends++;
  }
  return 1 - Math.min(m.supportMax, friends * m.supportEach);
}

function setFlight(state, archer, path) {
  archer.route = path; archer.routeRevision = revision(state);
  archer.lastStand = !path;
}

function startRout(state, archer) {
  archer.moraleState = 'routing'; archer.routSeconds = 0; archer.ordered = false; archer.refugeClock = 0;
  if (isSafe(state, nodeOf(archer))) { archer.route = null; archer.lastStand = false; return; }
  // A designated fallback is the first place a breaking archer runs to.
  setFlight(state, archer, fallbackFlight(state, archer) ?? findRefuge(state, archer));
}

/** One morale step. Called every simulation tick; evaluates every evalSeconds. */
export function updateMorale(state, archer, dt) {
  const m = M();
  if (archer.morale === undefined) resetMorale(archer);
  if (archer.moraleState === 'routing') archer.routSeconds += dt;
  archer.moraleClock += dt;
  if (archer.moraleClock + 1e-9 < m.evalSeconds) return;
  const step = archer.moraleClock; archer.moraleClock = 0;
  const raw = fearOf(state, archer), here = nodeOf(archer);
  let factor = supportOf(state, archer) / courageOf(archer.id);
  if (archer.stance !== 'distance') factor *= m.holdFactor;
  // The keep roof is the last stronghold: there is nowhere further to run.
  if (archer.layer === 1 && roofSet(state).has(here)) factor *= m.keepFactor;
  if ((archer.ordered || archer.withdrawing) && archer.route?.length) factor *= m.withdrawFactor;
  if (state.time < archer.calmUntil) factor *= .5;
  archer.fear = raw * factor * fearMultiplier(state);
  // Nerve recovers at a steady rate (faster out of danger); only fear beyond
  // that rate wears it down, so mild pressure alone never breaks an archer.
  const safe = isSafe(state, here);
  archer.morale += ((safe ? m.safeRecovery : m.recovery) - archer.fear) * step;
  archer.morale = Math.max(0, Math.min(100, archer.morale));

  // Whether there is anywhere to run feeds back as fear (checked once a second).
  if (archer.moraleState !== 'steady') {
    archer.refugeClock = (archer.refugeClock ?? 1) + step;
    if (archer.refugeClock >= 1) {
      archer.refugeClock = 0;
      archer.trapped = !safe && !findRefuge(state, archer);
    }
  } else archer.trapped = false;

  if (archer.moraleState === 'routing') {
    const moving = !!archer.route?.length || !!archer.climb;
    if (!moving && archer.routSeconds >= m.minRoutSeconds - 1e-9 && archer.morale >= m.recoverAbove) {
      archer.moraleState = 'shaken'; archer.lastStand = false; return;
    }
    // Panicked flight is replanned while the refuge turns dangerous or the
    // archer is caught in the open; a player-directed withdrawal is not.
    if (!archer.ordered && !archer.climb && (archer.refugeClock === 0 || !moving)) {
      const goal = archer.route?.at(-1);
      if (moving ? !isSafe(state, goal) : !safe) setFlight(state, archer, findRefuge(state, archer));
      else if (!moving) archer.lastStand = false;
    }
    return;
  }
  if (archer.morale < (archer.stance !== 'distance' ? m.holdRoutBelow : m.routBelow)) { startRout(state, archer); return; }
  if (archer.moraleState === 'steady' && archer.morale < m.shakenBelow) archer.moraleState = 'shaken';
  else if (archer.moraleState === 'shaken' && archer.morale >= m.steadyAbove) archer.moraleState = 'steady';
}

/** Friends who see an archer fall nearby lose heart at once. */
export function deathShock(state, fallen, scale = 1) {
  const m = M(), shock = m.deathShock * scale * fearMultiplier(state);
  for (const other of state.zombie.archers) {
    if (other === fallen || !alive(other) || dist(other, fallen) > m.deathRadius) continue;
    if ((other.layer > 1 || fallen.layer > 1) && other.layer !== fallen.layer) continue;
    if (other.morale === undefined) resetMorale(other);
    other.morale = Math.max(0, other.morale - shock / courageOf(other.id));
  }
}

/** Rate multiplier for an archer's bow this tick (0 = not shooting). */
export function fireFactor(archer) {
  if (archer.climb?.stair) return 0;
  if (archer.moraleState === 'routing') return archer.lastStand ? CONFIG.zombie.morale.shakenFire : 0;
  return archer.moraleState === 'shaken' ? CONFIG.zombie.morale.shakenFire : 1;
}
