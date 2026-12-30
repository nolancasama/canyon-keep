import { CONFIG } from '../../config.js';
import { N, nodeOf, centerOf, graph, flow, breachCostOf, doorNodes, doorSecure, isDoorEdge, isStairPiece, isWalkwayStair, stairEntry, surfaceHeight, rampAvoidanceFlow } from './graph.js';
import { canReachArcher, chasePath } from './combat.js';

// Read-only navigation diagnostics (SPEC §16.16). There is no pathfinder here:
// routes come from the horde's shared flow field and the hunters' own cached
// chase paths, and decisions from what tickZombie recorded on each zombie.
const rules = () => CONFIG.zombie;
const point = node => ({ node, ...centerOf(node) });
const WAITING = new Set(['move', 'crowd', 'queue', 'stuck']);
// Hunters legitimately walk away from the keep, so moving ones never count.
export const isStuck = zombie => WAITING.has(zombie._act) && !zombie.climb && !(zombie._act === 'move' && zombie._via === 'chase') && (zombie.idleSeconds ?? 0) >= rules().diagnostics.stuckSeconds;

// The shared field, followed from a node to the keep. With equally short ways
// on, a zombie may sidestep to a less crowded tile and rejoin it there.
function fieldPath(field, from) {
  const path = [];
  for (let node = from; node >= 0 && path.length <= field.next.length; node = field.next[node]) path.push(node);
  return path;
}

const structureInfo = s => s && { id: s.id, type: s.type, x: s.x, y: s.y, hp: s.hp, maxHp: s.maxHp, breachCost: breachCostOf(s) };

/** One zombie's last decision and the route it is actually following, or null. */
export function inspectZombie(state, id) {
  const z = state.zombie, zombie = z.zombies.find(u => u.id === id && u.hp > 0);
  if (!zombie) return null;
  const nav = graph(state), field = flow(state), current = nodeOf(zombie);
  const passive = ['neutralised', 'stagger'].includes(zombie._act);
  const prey = passive ? null : z.archers.find(a => a.id === zombie._prey && a.hp > 0) ?? null;
  const step = zombie.climb?.to ?? zombie._step ?? null;
  const keepRoute = Number.isFinite(field.dist[current]), chasing = zombie._via === 'chase' && zombie._act !== 'keep' && !!prey;
  const avoid = zombie._rampAvoid?.until > state.time ? zombie._rampAvoid : null;
  const plannedField = avoid ? rampAvoidanceFlow(state, avoid.from, avoid.to) : field;
  let path = [current];
  if (chasing) {
    // Mid-step it finishes the step, then plans again from there.
    path = step == null ? chasePath(state, zombie, prey, avoid) ?? path : [current, ...chasePath(state, { node: step }, prey, avoid) ?? [step]];
  } else if (!passive && !['keep', 'melee'].includes(zombie._act)) {
    path = step == null ? keepRoute ? fieldPath(plannedField, current) : [current]
      : [current, ...zombie._via === 'mill' ? [step] : fieldPath(plannedField, step)];
  }
  // The first thing on that route that must be broken: a wall, a closed gate,
  // or the keep's secure door (which only hunters path through).
  let breach = null;
  for (let i = 1; i < path.length && !breach; i++) {
    if (path[i] < N && nav.walls[path[i]]) breach = structureInfo(nav.walls[path[i]]);
    else if (isDoorEdge(path[i - 1], path[i], state) && doorSecure(state)) breach = { type: 'keepdoor', ...centerOf(doorNodes(state).ground), hp: z.keep.door.hp, maxHp: z.keep.door.maxHp };
  }
  const attacking = zombie._act === 'keep' ? { type: 'keep', hp: z.keep.hp, maxHp: z.keep.maxHp }
    : zombie._act === 'door' ? { type: 'keepdoor', hp: z.keep.door.hp, maxHp: z.keep.door.maxHp }
      : zombie._hit != null ? structureInfo(z.structures.find(s => s.id === zombie._hit)) ?? null : null;
  const stair = !!zombie.climb && (zombie.climb.stair || zombie.climb.transition === 'stair');
  return {
    id, kind: zombie.kind, hp: zombie.hp, maxHp: zombie.maxHp, x: zombie.x, y: zombie.y, layer: zombie.layer,
    height: surfaceHeight(nav, zombie),
    decision: zombie._act ?? null, via: zombie._via ?? null, climbing: zombie.climb ? stair ? 'stair' : zombie.climb.transition ?? 'climb' : null,
    prey: prey && { id: prey.id, kind: prey.kind, x: prey.x, y: prey.y, layer: prey.layer },
    pursuit: { targetId: zombie._pursuit?.targetId ?? null,
      previousTargetId: zombie._pursuitDebug?.previousTargetId ?? null,
      abandonReason: zombie._pursuitDebug?.abandonReason ?? null,
      retainRange: zombie._pursuit ? zombie._pursuit.acquireRange + rules().pursuitRetainBonus : null },
    currentClimb: zombie.climb ? { ...zombie.climb } : null,
    rampTransitions: (zombie._rampMemory?.transitions ?? []).filter(e => state.time - e.time <= rules().rampLoopWindow).map(e => ({ ...e })),
    rampLoops: zombie._rampMemory?.loops ?? 0,
    chasing, attacking, breach: ['breach', 'push', 'door'].includes(zombie._act) ? attacking : breach,
    next: step == null ? null : point(step), goal: path.length > 1 ? point(path.at(-1)) : null, path: path.map(point),
    // Only a keep route or a reachable soldier keeps a zombie from being neutralised.
    keepRoute, keepDistance: keepRoute ? field.dist[current] : null, routeValid: keepRoute || canReachArcher(state, zombie),
    neutralised: !!zombie.neutralised, noRouteSeconds: zombie.noRouteSeconds ?? 0, neutralSeconds: rules().neutralSeconds,
    idleSeconds: zombie.idleSeconds ?? 0, stuck: isStuck(zombie),
  };
}

/** Everything the overlay draws, read from the simulation's own graph and field. */
export function navigationOverlay(state) {
  const nav = graph(state), field = flow(state), breaches = [], stairs = [], crowds = new Map();
  for (let tile = 0; tile < N; tile++) {
    const wall = nav.walls[tile];
    if (!wall) continue;
    breaches.push({ tile, type: wall.type, cost: breachCostOf(wall) });
    if (isStairPiece(wall)) {
      const entry = stairEntry(nav, tile, wall.dir, nav.deckHeight[tile], isWalkwayStair(wall));
      stairs.push({ tile, entry });
    }
  }
  for (const zombie of state.zombie.zombies) {
    if (zombie.hp <= 0 || zombie.neutralised) continue;
    const node = nodeOf(zombie), cell = crowds.get(node) ?? { node, count: 0, stuck: 0 };
    cell.count++; if (isStuck(zombie)) cell.stuck++;
    crowds.set(node, cell);
  }
  return {
    next: field.next, dist: field.dist, walk: nav.walk, walls: nav.walls, breaches, stairs, ramps: nav.ramps, landings: nav.landings,
    door: { ...doorNodes(state), secure: doorSecure(state) },
    crowds: [...crowds.values()].filter(c => c.count >= rules().diagnostics.crowdTile || c.stuck > 0),
  };
}
