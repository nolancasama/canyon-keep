import { CONFIG } from '../../config.js';
import { random } from '../rng.js';
import { W, N, nodeAt, levelOf, nodeOf, centerOf, flightPose, graph, friendlyAdj, flow, route, invalidate, breachCostOf, carriesDeck, pileHeight, rampHeight, isSalvageBuilding, corpseMass, pileMass, ditchDepth, ditchFillBucket, rampThreshold, surfaceHeight, doorNodes, doorSecure, isDoorEdge, isSpan, isWalkway, isWalkwayStair, isGate, trenchIsTransition, congestedFlow, rampAvoidanceFlow } from './graph.js';
import { requestGateOpening, tickGates } from './gates.js';
import { updateMorale, deathShock, fireFactor, danger } from './morale.js';
import { updateStance, withdrawing } from './stance.js';
import { clearPressure, masonryDps, tickGatePressure, tickStalemate } from './pressure.js';
import { zombieHpMultiplier } from './encounters.js';
import { burnFactor, ignite, ignitePiece, stagger, tickFire } from './fire.js';
import { collapseBuilding, damageBuilding, trampleFarms } from './buildings.js';
import { unsupportedWalkways } from './walkways.js';
import { rubbleSpeedAt } from './terrain.js';
import { scentedAssets, investigationAsset, consumeAssetScent } from './scent.js';
import { positionUnit, syncGarrison, usablePositions } from './garrison.js';
import { damagePlayer } from './player.js';
import { damageFollower } from './survival.js';
import { citySight } from './city-edges.js';
import { noise, inHearingRange, damageBarricade, buildingById } from './clearance.js';

const directions = [[1, 0], [0, 1], [-1, 0], [0, -1]];
const rules = () => CONFIG.zombie;
export const kindOf = unit => rules().kinds[unit.kind] ?? rules().kinds.shambler;
const alive = unit => unit.hp > 0;
const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const tileOf = unit => Math.floor(unit.y) * W + Math.floor(unit.x);
const onKeep = (state, index) => {
  const keep = state.zombie.keep, x = index % W, y = Math.floor(index / W);
  return x >= keep.x && x < keep.x + keep.w && y >= keep.y && y < keep.y + keep.h;
};
const activeWall = wall => wall && !wall.destroyed && !wall.rubble && wall.hp > 0;
const revision = state => `${state.zombie.structureRevision}:${state.zombie.rampRevision}:${state.zombie.rubbleRevision ?? 0}`;

function hidden(state, name, value) {
  Object.defineProperty(state, name, { value, configurable: true, writable: true, enumerable: false });
  return value;
}

// The graph owns physical surface heights; all visible transitions interpolate
// their endpoints, including stairs between two different deck heights.
export function heightOf(state, unit) {
  return Number.isFinite(unit.standHeight) ? unit.standHeight : surfaceHeight(state, unit);
}

// Cells crossed by the segment a→b, each with its entry/exit parameter in
// [0,1]. An exact corner crossing also lists both side cells (zero length),
// so an arrow can't slip diagonally between two pieces of masonry.
function cellsAlong(a, b) {
  const cells = [];
  let x = Math.floor(a.x), y = Math.floor(a.y);
  const endX = Math.floor(b.x), endY = Math.floor(b.y), dx = b.x - a.x, dy = b.y - a.y, sx = Math.sign(dx), sy = Math.sign(dy);
  const deltaX = dx ? Math.abs(1 / dx) : Infinity, deltaY = dy ? Math.abs(1 / dy) : Infinity;
  let nextX = dx ? (sx > 0 ? x + 1 - a.x : a.x - x) / Math.abs(dx) : Infinity;
  let nextY = dy ? (sy > 0 ? y + 1 - a.y : a.y - y) / Math.abs(dy) : Infinity;
  let t = 0;
  for (let guard = 0; guard < 4 * W; guard++) {
    const done = x === endX && y === endY, leave = done ? 1 : Math.min(1, nextX, nextY);
    cells.push({ x, y, t0: t, t1: leave });
    if (done || leave >= 1) break;
    if (Math.abs(nextX - nextY) < 1e-10) {
      cells.push({ x: x + sx, y, t0: nextX, t1: nextX }, { x, y: y + sy, t0: nextX, t1: nextX });
      t = nextX; x += sx; y += sy; nextX += deltaX; nextY += deltaY;
    } else if (nextX < nextY) { t = nextX; x += sx; nextX += deltaX; }
    else { t = nextY; y += sy; nextY += deltaY; }
  }
  return cells;
}

// Weapon range by kind (SPEC §16.12): bows and rifles gain elevatedRange on a
// deck; the flamethrower's reach is its own.
export function rangeOf(unit) {
  const r = rules();
  if (unit.kind === 'flamer') return r.flamer.range;
  return (unit.kind === 'sniper' ? r.sniper.range : r.archerRange) + (unit.layer === 1 ? r.elevatedRange : 0);
}

/**
 * Classify a shot as 'ok', 'drop', 'range', 'blind' or 'obstructed'.
 * Direct shots start inside the shooter's parapet and must clear its lip.
 * Drop shots start at deck height on the outer face. Both must clear the
 * intervening obstacles and any ditch rim on the target tile.
 */
export function shotCheck(state, archer, target) {
  return checkShot(state, archer, target);
}

export function dropOrigin(state, unit, target) {
  const opening = {};
  return checkShot(state, unit, target, opening) === 'drop' ? opening : null;
}

function checkShot(state, archer, target, opening) {
  const r = rules(), D = distance(archer, target);
  if (D > rangeOf(archer) + 1e-9) return 'range';
  if (state.zombie.city) {
    const origin = archer.window ? centerOf(archer.node) : archer;
    if (!citySight(state, origin, target)) return 'obstructed';
  }
  // Units inside the keep's stair are behind solid walls.
  if (archer.climb?.stair || target.climb?.stair) return 'obstructed';
  const nav = graph(state), standing = heightOf(state, archer), eye = standing + r.archerEye;
  const aim = heightOf(state, target) + r.targetHeight;
  const startTile = Math.floor(archer.y) * W + Math.floor(archer.x), endTile = Math.floor(target.y) * W + Math.floor(target.x);
  if (startTile === endTile || D < 1e-9) return 'ok';
  const surface = (x, y) => {
    if (x < 0 || y < 0 || x >= W || y >= W) return Infinity;
    const index = y * W + x;
    // The storey's own walls and furniture were checked by citySight. The
    // floor below cannot obstruct a shot across a room or out a window.
    if (archer.layer > 1 && nav.roof[index]) return 0;
    if (!state.zombie.city && onKeep(state, index) || nav.tall[index]) return nav.deckHeight[index];
    if (nav.halfwalls[index]) return r.halfWallHeight;
    // Rock and rubble stop arrows; a bridge deck is a thin span arrows pass under.
    return !nav.walk[index] && !nav.decks[index] ? Infinity : 0;
  };
  const standable = (x, y) => {
    const index = y * W + x;
    return (nav.decks[index] || nav.roof[index]) && nav.deckHeight[index] === standing;
  };
  const cells = cellsAlong(archer, target);
  // Walk off the archer's own surface (same deck height) toward the target.
  let k = archer.window ? 0 : 1;
  if (!archer.window && archer.layer === 1) while (k < cells.length && cells[k].y * W + cells[k].x !== endTile && standable(cells[k].x, cells[k].y)) k++;
  if (k >= cells.length) return 'ok';
  // Same-level combat along one walkway: no parapet between them.
  if (!archer.window && archer.layer === 1 && target.layer === 1 && !archer.climb && !target.climb && heightOf(state, target) === standing && standable(Math.floor(target.x), Math.floor(target.y)) && cells.slice(k).every(c => c.y * W + c.x === endTile)) return 'ok';
  const sExit = cells[k].t0 * D, origin = !archer.window && archer.layer === 1 ? Math.max(0, sExit - r.parapetReach) : 0;
  let heightAt = s => D - origin > 1e-9 ? eye + (aim - eye) * (Math.max(origin, s) - origin) / (D - origin) : aim;
  let shot = 'ok';
  if (!archer.window && archer.layer === 1 && heightAt(sExit) < standing + r.parapetHeight - 1e-9) {
    const exit = cells[k];
    const adjacent = Math.abs(exit.x - Math.floor(archer.x)) + Math.abs(exit.y - Math.floor(archer.y)) === 1;
    const dropDeck = nav.roof[startTile] || (archer.kind === 'flamer' && nav.tall[startTile] && nav.decks[startTile]);
    if (archer.climb || !adjacent || !dropDeck) return 'blind';
    shot = 'drop';
    heightAt = s => D - sExit > 1e-9 ? standing + (aim - standing) * (s - sExit) / (D - sExit) : aim;
  }
  // The target tile is otherwise exempt from obstruction, but a shot into a
  // trench still has to pass its near rim before reaching the lowered body.
  if (!target.layer && ditchDepth(state, endTile) > 0) {
    const entry = cells.find(c => c.y * W + c.x === endTile);
    if (entry && heightAt(entry.t0 * D) < -1e-9) return 'obstructed';
  }
  for (let i = k; i < cells.length; i++) {
    const c = cells[i];
    if (c.y * W + c.x === endTile) continue;
    const top = surface(c.x, c.y);
    if (top === Infinity) return 'obstructed';
    if (top <= 0) continue;
    const need = top + (nav.halfwalls[c.y * W + c.x] ? 0 : r.parapetHeight) - 1e-9;
    if (heightAt(c.t0 * D) < need || heightAt(c.t1 * D) < need) return 'obstructed';
  }
  if (shot === 'drop' && opening) {
    const t = cells[k].t0;
    opening.x = archer.x + (target.x - archer.x) * t;
    opening.y = archer.y + (target.y - archer.y) * t;
    opening.h = standing;
  }
  return shot;
}

export function canShoot(state, archer, target) {
  const shot = shotCheck(state, archer, target);
  return shot === 'ok' || shot === 'drop';
}

function sameLayerComponent(nav, a, b) {
  return (a.layer ?? 0) === (b.layer ?? 0) &&
    (a.layer !== 1 || nav.components[nodeOf(a)] >= 0 && nav.components[nodeOf(a)] === nav.components[nodeOf(b)]);
}

// Landings connect different-height sections for pursuit, while melee and
// same-level target priority retain the existing battlement components.
function landingComponents(nav, component) {
  nav.landingReach ??= new Map();
  if (!nav.landingReach.has(component)) {
    const seen = new Set(component >= 0 ? [component] : []);
    for (const current of seen) for (const l of nav.landings) {
      const a = nav.components[N + l.bridge], b = nav.components[N + l.anchor];
      if (a === current) seen.add(b);
      if (b === current) seen.add(a);
    }
    nav.landingReach.set(component, seen);
  }
  return nav.landingReach.get(component);
}

// Battlement components a ground zombie can scale from where it stands: those
// reached by a corpse ramp within rampSense steps of open ground. A crowd
// around a new ramp converges on it, rather than only the bodies already on it.
function rampComponents(nav, tile) {
  if (!nav.rampReach) {
    nav.rampReach = new Map();
    for (const r of nav.ramps) {
      const steps = new Map([[r.ground, 0]]), queue = [r.ground];
      for (let head = 0; head < queue.length; head++) {
        const ground = queue[head], d = steps.get(ground);
        if (!nav.rampReach.has(ground)) nav.rampReach.set(ground, new Set());
        for (const component of landingComponents(nav, nav.components[N + r.wall])) nav.rampReach.get(ground).add(component);
        if (d < rules().rampSense) for (const other of neighbourIndices(ground)) if (nav.walk[other] && !steps.has(other)) { steps.set(other, d + 1); queue.push(other); }
      }
    }
  }
  return nav.rampReach.get(tile);
}

// An archer inside the keep's stair is behind its door until the door falls.
const sheltered = (state, archer) => !!archer.climb?.stair && doorSecure(state);

export function aggroTarget(state, zombie) {
  const nav = graph(state), scalable = zombie.layer === 0 ? rampComponents(nav, nodeOf(zombie) % N) : null;
  // Zombies at the keep's foot or near its doorway sense the defenders on its
  // roof and make for the door.
  const door = doorNodes(state), atDoor = zombie.layer === 0 && (distance(zombie, centerOf(door.ground)) <= rules().doorSense ||
    neighbourIndices(nodeOf(zombie) % N).some(i => onKeep(state, i)));
  const roofComponent = nav.components[door.roof];
  let best = null, bestDistance = rules().aggroRange + (scalable || atDoor ? rules().rampAggroBonus : 0);
  for (const archer of state.zombie.archers) {
    if (!alive(archer) || sheltered(state, archer) || state.zombie.city && !citySight(state, zombie, archer)) continue;
    // A heap against the wall makes the archers above it reachable prey.
    const viaRamp = scalable && archer.layer === 1 && scalable.has(nav.components[nodeOf(archer)]) ||
      atDoor && archer.layer === 1 && onKeep(state, nodeOf(archer) % N) && nav.components[nodeOf(archer)] === roofComponent;
    const viaLanding = zombie.layer === 1 && archer.layer === 1 &&
      landingComponents(nav, nav.components[nodeOf(zombie)]).has(nav.components[nodeOf(archer)]);
    if (!viaRamp && !viaLanding && !sameLayerComponent(nav, zombie, archer)) continue;
    const d = distance(zombie, archer);
    if (!viaRamp && d > rules().aggroRange) continue;
    if (d <= bestDistance && (!best || d < bestDistance || archer.id < best.id)) { best = archer; bestDistance = d; }
  }
  return best;
}

// `accept` narrows the field further (a keep firing position's own arc).
export function chooseTarget(state, archer, accept = null) {
  const nav = graph(state), field = flow(state), component = nav.components[nodeOf(archer)];
  let best = null, bestPriority = Infinity, bestFlow = Infinity, bestDistance = Infinity;
  for (const zombie of state.zombie.zombies) {
    if (!alive(zombie) || zombie.neutralised || accept && !accept(zombie)) continue;
    if (!archer.window && !canShoot(state, archer, zombie)) continue;
    const d = distance(archer, zombie);
    let priority = 3;
    if (archer.layer === 1 && zombie.layer === 1 && component >= 0 && nav.components[nodeOf(zombie)] === component && d <= rules().priorityRadius) priority = 0;
    else if (archer.layer === 1 && zombie.climb && component >= 0 && nav.components[zombie.climb.to] === component) priority = 1;
    // A group's chosen target type (SPEC §16.11) outranks rescue and the keep.
    else if (archer.priorityKind && zombie.kind === archer.priorityKind) priority = 1.5;
    else if (state.zombie.archers.some(other => other !== archer && alive(other) &&
      distance(other, zombie) <= rules().rescueRadius)) priority = 2;
    const remaining = field.dist[nodeOf(zombie)];
    // Once a better window target is visible, lesser candidates need no ray cast.
    if (archer.window && best && !(priority < bestPriority || priority === bestPriority && (remaining < bestFlow || remaining === bestFlow && (d < bestDistance || d === bestDistance && zombie.id < best.id)))) continue;
    if (archer.window && !canShoot(state, archer, zombie)) continue;
    if (priority < bestPriority || priority === bestPriority && (remaining < bestFlow || remaining === bestFlow &&
      (d < bestDistance || d === bestDistance && zombie.id < best.id))) {
      best = zombie; bestPriority = priority; bestFlow = remaining; bestDistance = d;
    }
  }
  return best;
}

const wallBase = (nav, tile) => nav.walk[tile] && neighbourIndices(tile).some(i => nav.walls[i]);

// Bodies gather into heaps at wall bases. A death on a solid wall falls off
// to an adjacent ground tile; a death under a bridge lands beneath it. From
// there the body rolls at most corpseGatherSteps over open ground (never
// through a wall) to the wall-base tile whose unfinished pile is fullest, so
// one fought-over wall section grows a real ramp. A finished ramp overflows
// to its neighbours and widens. Bodies far from any wall stay where they fell.
export function addCorpse(state, unit, mass = 1) {
  // Indoor deaths upstairs cannot fill ditches or create street ramps.
  if (unit.layer > 1) return null;
  const z = state.zombie, nav = graph(state), r = rules(), index = tileOf(unit);
  const inDitch = !!nav.ditches[index];
  const origins = nav.walk[index] ? [index] : neighbourIndices(index).filter(i => nav.walk[i] && !nav.ditches[i]);
  let destination = index, best = Infinity;
  if (origins.length && !inDitch) {
    const steps = new Map(origins.map(i => [i, 0])), queue = [...origins];
    for (let head = 0; head < queue.length; head++) {
      const tile = queue[head], d = steps.get(tile);
      if (d >= r.corpseGatherSteps) continue;
      for (const other of neighbourIndices(tile)) if (nav.walk[other] && !nav.ditches[other] && !steps.has(other)) { steps.set(other, d + 1); queue.push(other); }
    }
    const nearest = i => Math.hypot(unit.x - i % W - .5, unit.y - Math.floor(i / W) - .5);
    for (const [tile, d] of steps) {
      let score;
      if (wallBase(nav, tile)) {
        const count = pileHeight(z.corpses, nav.walk, nav.walls, tile, nav.ditches);
        const threshold = Math.min(...neighbourIndices(tile).filter(i => nav.walls[i]).map(i => rampThreshold(nav, i)));
        // Square-root fill: even a small heap draws bodies from a step away.
        score = d + (count >= threshold ? r.corpseAttraction : -r.corpseAttraction * Math.sqrt(count / threshold));
      } else if (d <= 1) {
        // Open ground: a body stays put unless a wall base is near, and a
        // full heap spills onto its neighbours rather than towering.
        score = r.corpseAttraction + 1 + d * 2 + (corpseMass(z.corpses, tile) >= r.rampAt ? 10 : 0);
      } else continue;
      score += nearest(tile) * 1e-3;
      if (score < best || score === best && tile < destination) { best = score; destination = tile; }
    }
  }
  // A body raises its own heap and, by spread, its neighbours' heaps.
  const affected = [destination, ...neighbourIndices(destination)].filter(t => wallBase(nav, t));
  const height = t => rampHeight(z.corpses, nav.walk, nav.walls, t, nav.ditches, z.rubble);
  const faces = affected.flatMap(t => neighbourIndices(t).filter(i => nav.walls[i]).map(w => ({ tile: t, threshold: rampThreshold(nav, w) })));
  // A heap beneath a walkway ramps onto its own deck (SPEC §16.26).
  for (const t of [destination, ...neighbourIndices(destination)]) if (nav.walk[t] && isWalkway(nav.decks[t])) faces.push({ tile: t, threshold: rampThreshold(nav, t) });
  const before = faces.map(f => height(f.tile) >= f.threshold);
  const bucket = nav.ditches[destination] ? ditchFillBucket(z.corpses, destination) : null;
  z.corpses[destination] = corpseMass(z.corpses, destination) + mass;
  if (bucket !== null && bucket !== ditchFillBucket(z.corpses, destination) || faces.some((f, i) => !before[i] && height(f.tile) >= f.threshold)) {
    z.rampRevision++; invalidate(state);
  }
  return { tile: destination, count: z.corpses[destination] };
}

/** Climb progress of the fullest pile against a wall piece, or beneath a walkway, 0..1+. */
export function pileProgress(state, x, y) {
  const z = state.zombie, tile = y * W + x;
  let most = 0;
  const nav = graph(state);
  if (nav.walk[tile] && isWalkway(nav.decks[tile])) return rampHeight(z.corpses, nav.walk, nav.walls, tile, nav.ditches, z.rubble) / rampThreshold(nav, tile);
  if (!nav.walls[tile] || !nav.decks[tile]) return 0;
  for (const other of neighbourIndices(tile)) most = Math.max(most, rampHeight(z.corpses, nav.walk, nav.walls, other, nav.ditches, z.rubble));
  return most / rampThreshold(nav, tile);
}

// A death is processed exactly once: the first blow that takes hp to 0
// deposits the kind's intact mass (or the blast's reduced mass) in
// corpse-equivalents and counts the kill. Salvage is recovered on victory.
export function damageZombie(state, zombie, damage, mass = kindOf(zombie).corpseMass) {
  if (!alive(zombie)) return false;
  zombie.hp = Math.max(0, zombie.hp - damage);
  if (zombie.hp > 0) return false;
  // Burned bodies leave less, whatever finishes them (SPEC §16.12).
  addCorpse(state, zombie, mass * burnFactor(zombie));
  state.zombie.killed = (state.zombie.killed ?? 0) + 1;
  zombie.climb = null;
  if (state.zombie.city) noise(state, zombie.x, zombie.y, zombie.layer);
  return true;
}

// A fallen archer's body piles like any other, but it is buried, not
// recovered: `archerMass` is subtracted from the recovery income.
function damageArcher(state, archer, damage, shock = 1) {
  if (!alive(archer)) return;
  archer.hp = Math.max(0, archer.hp - damage);
  if (!alive(archer)) {
    if (addCorpse(state, archer)) state.zombie.archerMass = (state.zombie.archerMass ?? 0) + 1;
    archer.route = null; deathShock(state, archer, shock);
  }
}

// The same destruction as a blast (SPEC §16.8): a span drops whole, anything
// else goes through destroyWall. Used by fire.
export function destroyPiece(state, s) {
  if (s.destroyed) return;
  if (s.building != null) {
    const fallen = collapseBuilding(state, s);
    // A house or salvage building roof is a deck: its occupants fall with it.
    if (s.type === 'house' || isSalvageBuilding(s)) {
      deckGone(state, fallen);
    }
    else { state.zombie.structureRevision++; invalidate(state); }
    collapseUnsupported(state);
  } else if (isSpan(s)) {
    const span = spanPieces(state, s), fallen = span.filter(p => !p.destroyed && (p.type === 'bridge' || !p.raised && p.motion?.to !== 'lowered')).map(p => p.y * W + p.x);
    for (const p of span) { p.hp = 0; p.destroyed = true; delete p.motion; p.burning = 0; }
    deckGone(state, fallen);
  } else destroyWall(state, s);
  flow(state);
}

// Sniper targets (SPEC §16.12): the chosen kind or class first, then the
// zombie nearest the keep. A group's prioritize order overrides the unit's mode.
const SNIPER_MODES = ['brute', 'runner', 'shambler', 'climbers', 'gate', 'keep', 'nearest'];
export const sniperModes = () => [...SNIPER_MODES];
function preferred(state, zombie, mode, nav) {
  switch (mode) {
    case 'brute': case 'runner': case 'shambler': return zombie.kind === mode;
    case 'climbers': return !!zombie.climb || zombie.layer === 1;
    case 'gate': {
      const tx = Math.floor(zombie.x), ty = Math.floor(zombie.y);
      return zombie.layer === 0 && [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => { const s = nav.walls[(ty + dy) * W + tx + dx]; return isGate(s) && !s.open && activeWall(s); });
    }
    default: return false;
  }
}
function sniperTarget(state, archer, accept = null) {
  const nav = graph(state), field = flow(state), mode = archer.priorityKind ?? archer.targetMode ?? 'brute';
  let best = null, bestKey = Infinity;
  for (const zombie of state.zombie.zombies) {
    if (!alive(zombie) || zombie.neutralised || accept && !accept(zombie) || !canShoot(state, archer, zombie)) continue;
    const d = distance(archer, zombie), remaining = field.dist[nodeOf(zombie)];
    const key = (preferred(state, zombie, mode, nav) ? 0 : 1e7) + (mode === 'nearest' ? d * 1e3 : (Number.isFinite(remaining) ? remaining : 1e6) * 1e3 + d);
    if (key < bestKey || key === bestKey && zombie.id < best.id) { best = zombie; bestKey = key; }
  }
  return best;
}

// Flamethrower cone (SPEC §16.12): within range, within half the cone angle of
// the aim, and with the same line of sight as a bow.
export function inCone(state, flamer, unit, aim) {
  const r = rules().flamer, d = distance(flamer, unit);
  if (d > r.range + 1e-9 || d < 1e-9) return d < 1e-9 && unit !== flamer && (!state.zombie.city || canShoot(state, flamer, unit));
  let diff = Math.abs(Math.atan2(unit.y - flamer.y, unit.x - flamer.x) - aim);
  if (diff > Math.PI) diff = 2 * Math.PI - diff;
  return diff <= r.coneDegrees / 2 * Math.PI / 180 + 1e-9 && canShoot(state, flamer, unit);
}
function fireFlamer(state, archer, dt) {
  const r = rules().flamer, z = state.zombie;
  if (archer.burst > 0) {
    archer.burst -= dt;
    const hits = archer.burstHits ??= new Set();
    for (const zombie of z.zombies) if (alive(zombie) && !zombie.neutralised && !hits.has(zombie.id) && inCone(state, archer, zombie, archer.aim)) {
      hits.add(zombie.id); damageZombie(state, zombie, r.damage); ignite(state, zombie);
    }
    for (const friend of z.archers) if (friend !== archer && alive(friend) && !hits.has(-friend.id) && inCone(state, archer, friend, archer.aim)) {
      hits.add(-friend.id); friend.morale = Math.max(0, (friend.morale ?? 100) - r.friendlyFear); damageArcher(state, friend, r.friendlyDamage, rules().fire.fireDeathShock);
    }
    for (const s of z.structures) if (s.type === 'farm' && !s.destroyed && s.hp > 0 && inCone(state, archer, { x: s.x + .5, y: s.y + .5, layer: 0 }, archer.aim)) ignitePiece(state, s);
    if (archer.burst <= 1e-9) { archer.burst = 0; archer.burstHits = null; archer.burstFrom = null; }
    return;
  }
  if (archer.cooldown > 1e-9 || !(archer.fuel > 0)) return;
  const target = chooseTarget(state, archer);
  if (!target) return;
  const aim = Math.atan2(target.y - archer.y, target.x - archer.x);
  const friends = z.archers.filter(f => f !== archer && alive(f) && inCone(state, archer, f, aim)).length;
  if (friends > r.maxFriends) { archer.blocked = 'friends'; return; }
  archer.blocked = null; archer.aim = aim; archer.burst = r.burstSeconds; archer.burstHits = new Set();
  archer.burstFrom = dropOrigin(state, archer, target);
  archer.fuel--; archer.cooldown = r.burstEvery; archer.shots = (archer.shots ?? 0) + 1; archer.lastTargetId = target.id;
}

// The keep door is battered like a wall; once down it stays open (rubble in
// the doorway) and the internal stair joins the horde's field.
function bashDoor(state, damage) {
  const door = state.zombie.keep.door;
  door.hp = Math.max(0, door.hp - damage);
  if (door.hp <= 1e-9) {
    door.hp = 0; state.zombie.doorBreachedAt = state.time;
    state.zombie.structureRevision++; invalidate(state);
  }
}

// A zombie's own spot inside every tile, fixed by its id: [-1, 1]² scaled by
// the lane width. Ids are hashed so neighbours in a spawn group differ.
const laneOf = id => {
  const a = Math.imul(id, 2654435761) >>> 0, b = Math.imul(id ^ 0x5bd1e995, 2246822519) >>> 0;
  return [a / 4294967296 * 2 - 1, b / 4294967296 * 2 - 1];
};
const hashUnit = (id, node) => (Math.imul(id * 31 + node, 2654435761) >>> 0) / 4294967296;

export function spotOf(unit, node) {
  const p = centerOf(node);
  if (!unit.lane) return p;
  const r = p.layer === 1 ? rules().laneDeck : rules().laneGround;
  p.x += unit.lane[0] * r; p.y += unit.lane[1] * r;
  return p;
}

// A spawn group spills along the map edge, onto the least crowded of the
// entry tile and its two neighbours either side that are open and lead to
// the keep, instead of stacking sixteen bodies on one point. Deterministic
// (crowding, then id); the RNG is untouched.
function spawnTile(state, entry, id) {
  const sideways = entry.edge === 'east' || entry.edge === 'west' ? [0, 1] : [1, 0];
  const nav = graph(state), field = flow(state), candidates = new Map();
  // A player-built piece can stand on the entry tile itself. Never spawn
  // inside it: widen along the edge, then step inward (DESIGN_DECISIONS
  // 2026-12-23, horde spawning). Only if nothing is walkable does the entry
  // tile remain, where the ordinary unstick rules apply.
  const inward = entry.edge === 'east' ? [-1, 0] : entry.edge === 'west' ? [1, 0] : entry.edge === 'south' ? [0, -1] : [0, 1];
  const usable = tile => nav.walk[tile] && Number.isFinite(field.dist[tile]) && (!state.zombie.city || state.zombie.roads[tile]);
  for (const depth of [0, 1, 2, 3]) {
    for (const offset of depth ? [0, -1, 1, -2, 2, -3, 3, -4, 4] : [0, -1, 1, -2, 2]) {
      const x = entry.x + sideways[0] * offset + inward[0] * depth, y = entry.y + sideways[1] * offset + inward[1] * depth, tile = y * W + x;
      if (x < 0 || y < 0 || x >= W || y >= W || (offset || depth || !nav.walk[tile]) && !usable(tile)) continue;
      candidates.set(tile, depth * 2 + Math.abs(offset) * .3 + hashUnit(id, tile) * .5);
    }
    if (candidates.size) break;
  }
  // Counted directly (not the per-tick danger cache), so bodies spawned
  // earlier in the same tick are seen.
  for (const z of state.zombie.zombies) {
    const tile = z.layer ? -1 : tileOf(z);
    if (alive(z) && candidates.has(tile)) candidates.set(tile, candidates.get(tile) + 1);
  }
  let best = entry.y * W + entry.x, score = Infinity;
  for (const [tile, s] of candidates) if (s < score) { score = s; best = tile; }
  return { x: best % W, y: Math.floor(best / W) };
}

export function spawnZombie(state, entry) {
  const id = state.nextId++, lane = laneOf(id), from = entry.exact ? { x: entry.x, y: entry.y } : spawnTile(state, entry, id);
  const kind = entry.kind ?? 'shambler', stats = kindOf(entry);
  const hp = stats.hp * zombieHpMultiplier(state.siegeIndex);
  const zombie = {
    id, kind, x: from.x + .5 + lane[0] * rules().laneGround, y: from.y + .5 + lane[1] * rules().laneGround, layer: entry.exact && state.zombie.city ? entry.layer ?? 0 : 0, lane,
    hp, maxHp: hp,
    speed: rules().zombieSpeed * stats.speedMultiplier * (1 + (random(state) * 2 - 1) * rules().speedVariation),
    neutralised: false, noRouteSeconds: 0, idleSeconds: 0, climb: null,
  };
  // Ambient wanderers and roaming groups (DESIGN_DECISIONS 2026-12-21,
  // continuous gameplay) never count toward a major horde's total.
  if (entry.ambient) { zombie.ambient = entry.ambient; if (entry.group != null) zombie.group = entry.group; }
  state.zombie.zombies.push(zombie);
  if (!entry.ambient) state.zombie.spawned = (state.zombie.spawned ?? 0) + 1;
  return zombie;
}

function neighbourIndices(index) {
  const x = index % W, y = Math.floor(index / W), result = [];
  for (const [dx, dy] of directions) {
    const nx = x + dx, ny = y + dy;
    if (nx >= 0 && ny >= 0 && nx < W && ny < W) result.push(ny * W + nx);
  }
  return result;
}

function putAt(unit, node) {
  Object.assign(unit, centerOf(node)); unit.node = node;
  unit._moveTo = null; unit.climb = null;
}

// Keep the source node throughout a climb, including a switchback where the
// unit's x/y position changes. If the edge disappears, choose a surviving
// endpoint instead of jumping sideways onto a disconnected deck.
function resolveClimb(state, unit, nav = graph(state), fallingDeck = false) {
  const climb = unit.climb;
  if (!climb || edgeExists(nav, climb.from, climb.to)) return false;
  const valid = n => levelOf(n) === 1 ? nav.decks[n - N] || nav.roof[n - N] : nav.walk[n];
  const progress = 1 - climb.remaining / climb.total;
  const endpoints = progress > .5 ? [climb.to, climb.from] : [climb.from, climb.to];
  let destination = endpoints.find(valid);
  // Both decks can vanish in one collapse. Open ground directly beneath the
  // lost endpoint is a legal fall, unlike a neighbouring tile through masonry.
  if (destination == null) destination = endpoints.map(n => n % N).find(n => nav.walk[n]);
  const fallen = fallingDeck && unit.layer === 1 && !valid(climb.from) && destination != null && destination < N;
  if (destination != null) putAt(unit, destination);
  else { unit.climb = null; unit._moveTo = null; }
  if (fallen) {
    if (state.zombie.zombies.includes(unit)) damageZombie(state, unit, rules().fallDamage);
    else damageArcher(state, unit, rules().fallDamage);
  }
  unit.route = null;
  return true;
}

function landing(state, unit, nav, excluded = -1) {
  const index = excluded >= 0 ? excluded : nodeOf(unit) % N;
  let candidates = neighbourIndices(index).map(i => nodeAt(i, unit.layer ?? 0))
    .filter(n => n !== excluded && (levelOf(n) === 1 ? nav.decks[n - N] || nav.roof[n - N] : nav.walk[n]));
  if (!candidates.length) candidates = [index, ...neighbourIndices(index)].filter(i => i !== excluded && nav.walk[i]);
  candidates.sort((a, b) => distance(unit, centerOf(a)) - distance(unit, centerOf(b)) || a - b);
  if (candidates.length) { putAt(unit, candidates[0]); unit.route = null; return true; }
  // A fully sealed pocket has no legal landing; keeping the unit in place
  // leaves it visibly trapped and eligible for normal neutralisation.
  unit._moveTo = null; unit.climb = null; unit.route = null;
  return false;
}

// Units on a lost bridge deck fall to the open ground beneath it.
function dropFromDeck(state, unit, nav, tile) {
  if (!nav.walk[tile]) { landing(state, unit, nav); return; }
  putAt(unit, tile); unit.route = null;
  if (state.zombie.zombies.includes(unit)) damageZombie(state, unit, rules().fallDamage);
  else damageArcher(state, unit, rules().fallDamage);
}

// The deck over `fallen` tiles is gone (a span fell or a drawbridge finished
// rising): rebuild the graph, drop everyone on it to the ground below and
// cancel any step onto it.
function deckGone(state, fallen) {
  const z = state.zombie;
  z.structureRevision++; invalidate(state);
  const nav = graph(state), tiles = new Set(fallen);
  for (const unit of [...z.archers, ...z.zombies]) {
    if (!alive(unit)) continue;
    if (unit.climb && resolveClimb(state, unit, nav, true)) continue;
    if (unit.layer !== 1) continue;
    const tile = nodeOf(unit) % N;
    if (tiles.has(tile)) dropFromDeck(state, unit, nav, tile);
    else if (unit._moveTo != null && tiles.has(unit._moveTo % N) || unit.climb && tiles.has(unit.climb.to % N)) { unit._moveTo = null; unit.climb = null; }
  }
}

const spanPieces = (state, s) => state.zombie.structures.filter(p => p.type === s.type && p.span === s.span);

// A span (flying bridge or drawbridge) needs both anchors. Losing one brings
// down every tile of the span; the debris is not a rubble plug, so the
// corridor below stays open.
export function collapseUnsupported(state) {
  const z = state.zombie, fallen = [];
  // Any intact non-span deck anchors a span, walkways included (SPEC §16.27).
  const anchored = p => z.structures.some(s => s.x === p.x && s.y === p.y && !isSpan(s) && carriesDeck(s));
  // A walkway that falls can take a span anchored on it with it, so settle
  // until nothing more falls. Each pass destroys at least one piece.
  for (let before = -1; before !== fallen.length;) {
    before = fallen.length;
    for (const s of z.structures) {
      if (!isSpan(s) || s.destroyed || s.hp <= 0 || s.anchors?.every(anchored)) continue;
      for (const piece of spanPieces(state, s)) if (!piece.destroyed) {
        if (carriesDeck(piece)) fallen.push(piece.y * W + piece.x);
        piece.hp = 0; piece.destroyed = true; delete piece.motion;
      }
    }
    // A walkway span between pillars falls once nothing beside it holds it
    // up. Non-pillar tiles never hold each other.
    for (const piece of unsupportedWalkways(state)) {
      fallen.push(piece.y * W + piece.x);
      piece.hp = 0; piece.destroyed = true; piece.burning = 0;
    }
  }
  if (!fallen.length) return 0;
  deckGone(state, fallen);
  return fallen.length;
}

// Drawbridges (SPEC §16.6). A winch below jamBelow of its span's HP is jammed.
export function drawbridgeJammed(state, s) {
  const span = spanPieces(state, s);
  return span.reduce((sum, p) => sum + p.hp, 0) < rules().jamBelow * span.reduce((sum, p) => sum + p.maxHp, 0) - 1e-9;
}

/**
 * Start a span moving. While rising its deck can be left but not entered,
 * so idle archers on it make for the nearer end; anyone still on it when it
 * is up falls. While lowering there is no deck until it is down.
 */
export function startDrawbridge(state, span, raise) {
  const total = rules().drawbridgeSeconds;
  for (const p of span) p.motion = { to: raise ? 'raised' : 'lowered', remaining: total, total };
  state.zombie.structureRevision++; invalidate(state);
  if (!raise) return;
  const tiles = new Set(span.map(p => N + p.y * W + p.x));
  const ends = span[0].anchors.map(p => N + p.y * W + p.x);
  for (const a of state.zombie.archers) if (alive(a) && tiles.has(nodeOf(a)) && !a.route?.length && !a.climb) {
    const path = route(state, nodeOf(a), ends);
    if (path) { a.route = path; a.routeRevision = revision(state); }
  }
}

/** Finish any movement at once (between sieges). */
export function settleDrawbridges(state) {
  for (const s of state.zombie.structures) if (s.type === 'drawbridge' && s.motion) { s.raised = s.motion.to === 'raised'; delete s.motion; }
}

function tickDrawbridges(state, dt) {
  const z = state.zombie, done = new Set();
  // Zombies standing on a lowered deck wear its span.
  const wear = new Map();
  for (const zombie of z.zombies) if (alive(zombie) && zombie.layer === 1 && !zombie.climb) {
    const s = graph(state).decks[nodeOf(zombie) % N];
    if (s?.type === 'drawbridge') wear.set(s.span, (wear.get(s.span) ?? 0) + 1);
  }
  for (const [spanId, count] of wear) {
    const span = z.structures.filter(p => p.type === 'drawbridge' && p.span === spanId && !p.destroyed);
    for (const p of span) { p.damagedAt = state.time; p.hp = Math.max(0, p.hp - rules().drawbridgeWear * count * dt / span.length); }
    if (span.some(p => p.hp <= 1e-9)) {
      // Worn through: the deck it still carried (its HP is already zero).
      const fallen = span.filter(p => !p.raised && p.motion?.to !== 'lowered').map(p => p.y * W + p.x);
      for (const p of span) { p.hp = 0; p.destroyed = true; delete p.motion; }
      deckGone(state, fallen);
    }
  }
  for (const s of z.structures) {
    if (s.type !== 'drawbridge' || !s.motion || done.has(s.span)) continue;
    done.add(s.span);
    const span = spanPieces(state, s);
    for (const p of span) p.motion.remaining -= dt;
    if (s.motion.remaining > 1e-9) continue;
    const up = s.motion.to === 'raised', tiles = span.map(p => p.y * W + p.x);
    for (const p of span) { p.raised = up; delete p.motion; }
    if (up) deckGone(state, tiles);
    else { z.structureRevision++; invalidate(state); }
  }
}

// Walkways (SPEC §16.24): the crowd beneath a manned walkway tears at its
// posts as it passes. Only tiles carrying a soldier, or beside one on the same
// deck, wear; nobody stops or re-routes for it. One pass over each list.
function tickWalkways(state, dt) {
  const z = state.zombie, nav = graph(state);
  let manned = null;
  for (const unit of z.archers) {
    if (!alive(unit) || unit.layer !== 1) continue;
    const tile = nodeOf(unit) % N, component = nav.components[N + tile];
    for (const t of [tile, ...neighbourIndices(tile)]) {
      if (isWalkway(nav.decks[t]) && nav.components[N + t] === component) (manned ??= new Set()).add(t);
    }
  }
  if (!manned) return;
  const wear = new Map(), rates = rules().walkwayWear;
  for (const zombie of z.zombies) {
    if (!alive(zombie) || zombie.neutralised || zombie.layer !== 0 || zombie.climb) continue;
    const tile = tileOf(zombie);
    if (manned.has(tile)) wear.set(tile, (wear.get(tile) ?? 0) + (rates[zombie.kind] ?? rates.shambler));
  }
  for (const [tile, rate] of wear) {
    const piece = nav.decks[tile];
    if (!piece || piece.destroyed) continue;
    piece.hp = Math.max(0, piece.hp - rate * dt);
    piece.damagedAt = state.time;
    if (piece.hp <= 1e-9) destroyWall(state, piece);
  }
}

// Half walls are traversable obstacles, worn by zombies standing on them or
// already committed to scrambling over them. They never become bash targets.
function tickHalfWalls(state, dt) {
  const nav = graph(state), wear = new Map();
  for (const zombie of state.zombie.zombies) {
    if (!alive(zombie) || zombie.neutralised || zombie.layer) continue;
    const tile = (zombie.climb?.transition === 'vault' ? zombie.climb.to : nodeOf(zombie)) % N;
    const wall = nav.halfwalls[tile];
    if (wall) wear.set(wall, (wear.get(wall) ?? 0) + 1);
  }
  for (const [wall, count] of wear) {
    wall.hp = Math.max(0, wall.hp - rules().halfWallWear * count * dt);
    wall.damagedAt = state.time;
    if (wall.hp <= 1e-9) destroyWall(state, wall);
  }
}

function destroyWall(state, wall) {
  wall.hp = 0; wall.destroyed = true;
  if (isGate(wall)) { delete wall.motion; delete wall._gateIdle; clearPressure(wall); }
  state.zombie.structureRevision++; invalidate(state);
  const nav = graph(state), tile = wall.y * W + wall.x, thin = isWalkway(wall) || isWalkwayStair(wall);
  for (const unit of [...state.zombie.archers, ...state.zombie.zombies]) {
    if (alive(unit) && unit.climb && resolveClimb(state, unit, nav, thin)) continue;
    // A walkway, or a walkway stair, leaves open ground: whoever stood on it falls straight down.
    if (thin && alive(unit) && unit.layer === 1 && nodeOf(unit) % N === tile) dropFromDeck(state, unit, nav, tile);
    else if (alive(unit) && unit.layer === 1 && (nodeOf(unit) % N === tile || unit._moveTo === N + tile)) landing(state, unit, nav);
    // A climb onto (or down from) a deck that no longer exists is cancelled.
    else if (alive(unit) && unit.climb && (unit.climb.to === N + tile || unit.climb.from === N + tile)) { unit.climb = null; unit._moveTo = null; }
  }
  collapseUnsupported(state);
}

// Explosive charges (SPEC §16.8). Every tick each armed charge counts the
// living zombies within its detection radius (one pass over the horde with a
// bounding-box reject, never zombie-to-zombie). In proximity mode a count at
// or above the threshold for confirmSeconds fires it; manual detonation works
// in either mode. A charge caught in another's blast fires on the next tick.
export function chargeCount(state, charge) {
  const R = rules().charge.detectRadius, cx = charge.x + .5, cy = charge.y + .5;
  let count = 0;
  for (const z of state.zombie.zombies) {
    if (!alive(z) || z.neutralised || z.layer > 1 || Math.abs(z.x - cx) > R || Math.abs(z.y - cy) > R) continue;
    if ((z.x - cx) ** 2 + (z.y - cy) ** 2 <= R * R) count++;
  }
  return count;
}

function tickCharges(state, dt) {
  const z = state.zombie, c = rules().charge;
  for (const charge of z.structures.filter(s => s.type === 'charge' && s.state !== 'detonated')) {
    if (charge.chain) { detonateCharge(state, charge); continue; }
    charge.detected = chargeCount(state, charge);
    if (charge.mode === 'proximity' && charge.detected >= charge.threshold) {
      if (charge.state !== 'triggering') { charge.state = 'triggering'; charge.triggerTime = 0; }
      charge.triggerTime += dt;
      if (charge.triggerTime >= c.confirmSeconds - 1e-9) detonateCharge(state, charge);
    } else if (charge.state === 'triggering') { charge.state = 'armed'; charge.triggerTime = 0; }
  }
}

/** Fire a charge once. Returns false if it has already gone off. */
export function detonateCharge(state, charge) {
  if (!charge || charge.type !== 'charge' || charge.state === 'detonated') return false;
  const z = state.zombie, c = rules().charge, R = c.blastRadius, cx = charge.x + .5, cy = charge.y + .5;
  const falloff = (x, y) => Math.max(0, 1 - Math.hypot(x - cx, y - cy) / R);
  charge.state = 'detonated'; charge.triggerTime = 0; delete charge.chain;
  z.structures = z.structures.filter(s => s !== charge);
  (z.blasts ??= []).push({ id: charge.id, x: cx, y: cy, radius: R, t: state.time });
  // 1. Remains already on the ground are scattered first, so this blast's own
  //    fresh kills are not stripped twice. Lost mass is not recoverable.
  let stripped = 0;
  for (let ty = Math.max(0, Math.floor(cy - R)); ty <= Math.min(W - 1, Math.floor(cy + R)); ty++)
    for (let tx = Math.max(0, Math.floor(cx - R)); tx <= Math.min(W - 1, Math.floor(cx + R)); tx++) {
      const tile = ty * W + tx, mass = corpseMass(z.corpses, tile), f = falloff(tx + .5, ty + .5);
      if (!mass || f <= 0) continue;
      const loss = mass * c.pileStrip * f;
      z.corpses[tile] = mass - loss; stripped += loss;
    }
  if (stripped > 0) { z.corpseLost = (z.corpseLost ?? 0) + stripped; z.rampRevision++; invalidate(state); }
  // 2. Units on ground and decks, friend and foe. Upper floors are enclosed.
  for (const unit of z.zombies) {
    if (unit.layer > 1) continue;
    const f = alive(unit) ? falloff(unit.x, unit.y) : 0;
    if (f <= 0) continue;
    // d/R = 1 − f: 0.15 of a body at the centre, 0.5 at the rim.
    const killed = damageZombie(state, unit, c.unitDamage * f, c.massCentre + (c.massEdge - c.massCentre) * (1 - f));
    if (!killed) knockback(unit, cx, cy, c.knockback * f);
  }
  for (const unit of z.archers) {
    if (unit.layer > 1) continue;
    const f = alive(unit) ? falloff(unit.x, unit.y) : 0;
    if (f > 0) damageArcher(state, unit, c.unitDamage * f);
  }
  // 3. Structures. The keep, its door and ditches are immune; other charges
  //    go off next tick. Destruction uses the ordinary paths, so decks drop
  //    their units, spans fall and navigation is rebuilt.
  const fallenSpans = new Set(), buildingDamage = new Map();
  for (const s of [...z.structures]) {
    if (s.destroyed || s.rubble || s.hp <= 0) continue;
    const f = falloff(s.x + .5, s.y + .5);
    if (f <= 0) continue;
    if (s.type === 'charge') { s.chain = true; continue; }
    const resistance = c.resistance[s.type];
    if (!resistance) continue;
    if (s.building != null) {
      const damage = c.structureDamage * f * resistance, old = buildingDamage.get(s.building);
      if (!old || damage > old.damage) buildingDamage.set(s.building, { s, damage });
      continue;
    }
    s.hp = Math.max(0, s.hp - c.structureDamage * f * resistance);
    s.damagedAt = state.time;
    if (s.hp > 1e-9) continue;
    if (isSpan(s)) fallenSpans.add(s);
    else destroyWall(state, s);
  }
  for (const { s, damage } of buildingDamage.values()) if (!s.destroyed && damageBuilding(state, s, damage) <= 1e-9) destroyPiece(state, s);
  for (const s of fallenSpans) {
    if (s.destroyed) continue;
    const span = spanPieces(state, s), fallen = span.filter(p => !p.destroyed && (p.type === 'bridge' || !p.raised && p.motion?.to !== 'lowered')).map(p => p.y * W + p.x);
    for (const p of span) { p.hp = 0; p.destroyed = true; delete p.motion; }
    deckGone(state, fallen);
  }
  flow(state);
  return true;
}

// A survivor is shoved away from the blast but stays inside its own tile (or
// the step it is taking), as separation does, so it never passes masonry.
function knockback(unit, cx, cy, amount) {
  if (unit.climb || unit._moveTo != null) return;
  const d = Math.hypot(unit.x - cx, unit.y - cy) || 1, tile = nodeOf(unit) % N;
  const x0 = tile % W + .05, y0 = Math.floor(tile / W) + .05;
  unit.x = Math.min(x0 + .9, Math.max(x0, unit.x + (unit.x - cx) / d * amount));
  unit.y = Math.min(y0 + .9, Math.max(y0, unit.y + (unit.y - cy) / d * amount));
}

function tickFuses(state, dt) {
  for (const wall of state.zombie.structures) {
    if (wall.fuse == null || wall.rubble || wall.destroyed) continue;
    wall.fuse -= dt;
    if (wall.fuse > 1e-9) continue;
    const tile = wall.y * W + wall.x;
    // Snapshot victims before changing topology or sliding their corpses.
    const units = [...state.zombie.archers, ...state.zombie.zombies].filter(alive);
    const victims = units.filter(u => tileOf(u) === tile);
    wall.fuse = null; wall.hp = 0; wall.destroyed = true; wall.rubble = true;
    state.zombie.structureRevision++; invalidate(state);
    const nav = graph(state);
    for (const unit of victims) {
      const zombie = state.zombie.zombies.includes(unit);
      if (zombie) damageZombie(state, unit, rules().blastDamage);
      else damageArcher(state, unit, rules().blastDamage);
      landing(state, unit, nav, tile);
    }
    // Logical source/destination nodes can lag physical tile crossings. Cancel
    // invalid edges without extending the blast onto neighbouring tiles.
    for (const unit of units) if (!victims.includes(unit)) {
      if (nodeOf(unit) % N === tile) landing(state, unit, nav, tile);
      else if (unit._moveTo % N === tile || unit.climb?.to % N === tile) {
        unit._moveTo = null; unit.climb = null;
      }
    }
    collapseUnsupported(state);
    flow(state); // The field is valid immediately, including observations this tick.
  }
}

function edgeExists(nav, from, to) { return nav.adj[from]?.some(edge => edge.node === to); }

const insideTile = (unit, node, margin = .05) => {
  const tile = node % N, x = tile % W, y = Math.floor(tile / W);
  return unit.x >= x + margin && unit.x <= x + 1 - margin && unit.y >= y + margin && unit.y <= y + 1 - margin;
};

// Arrive on a node. Archers stand on its centre; a lane walker keeps where
// it is (inside the tile): its spot is only where it heads, so jostling in
// the crowd never stops it completing a step.
function arrive(unit, node) {
  if (!unit.lane) { putAt(unit, node); return; }
  const x = unit.x, y = unit.y, tile = node % N, tx = tile % W, ty = Math.floor(tile / W);
  putAt(unit, node);
  unit.x = Math.max(tx + .05, Math.min(tx + .95, x)); unit.y = Math.max(ty + .05, Math.min(ty + .95, y));
}

function travel(state, unit, next, amount, dt, canClimb, friendly = false) {
  const current = nodeOf(unit), nav = graph(state);
  if (!unit.layer && next < N) amount *= rubbleSpeedAt(state, unit.x, unit.y);
  // Friendly planning can include a closed automatic passage, but movement
  // still uses physical edges. Wait on the source node without losing the
  // route or entering the closed tile. Specialists share this same travel.
  const gate = next < N ? nav.walls[next] : null;
  if (friendly && isGate(gate) && gate.mode === 'auto' && !gate.open &&
      friendlyAdj(nav)[current]?.some(edge => edge.node === next)) {
    requestGateOpening(state, gate);
    return false;
  }
  const edges = friendly && nav.barricades?.length ? friendlyAdj(nav) : nav.adj;
  const edge = edges[current].find(e => e.node === next);
  if (!edge) { unit._moveTo = null; unit.climb = null; return false; }
  if (unit._moveTo != null && unit._moveTo !== next) {
    const source = spotOf(unit, current), dx = source.x - unit.x, dy = source.y - unit.y, d = Math.hypot(dx, dy);
    if (d > 1e-9 && !(unit.lane && insideTile(unit, current))) {
      const step = Math.min(amount, d);
      unit.x += dx / d * step; unit.y += dy / d * step;
      if (step === d) unit._moveTo = null;
      return false;
    }
    unit._moveTo = null;
  }
  // Every height change and obstacle crossing is a timed transition.
  if (canClimb && (edge.climb || edge.stair || unit.climb)) {
    if (!unit.climb || unit.climb.to !== next) {
      // A trench transition also walks its step at this unit's own pace.
      const walk = edge.walk && amount > 0 ? edge.walk * dt / amount : 0;
      const total = (edge.seconds ?? (edge.stair ? rules().stairSeconds : rules().climbSeconds)) + walk;
      unit.climb = { from: current, to: next, remaining: total, total, ...(edge.stair ? { stair: true } : {}), ...(edge.transition ? { transition: edge.transition } : {}) };
      if (edge.transition === 'city-flight') {
        unit.node = current;
        unit.climb.direction = edge.direction;
      }
    }
    unit.climb.remaining -= dt;
    if (unit.climb.transition === 'city-flight') Object.assign(unit, flightPose(unit.climb));
    if (unit.climb.remaining <= 1e-9) { arrive(unit, next); return true; }
    return false;
  }
  amount /= edge.movementCost ?? edge.cost;
  const target = spotOf(unit, next), dx = target.x - unit.x, dy = target.y - unit.y, d = Math.hypot(dx, dy);
  unit._moveTo = next;
  // A lane walker's step ends once it is level with its spot along the edge's
  // axis; any sideways gap left by jostling is closed on later steps.
  const from = centerOf(current), to = centerOf(next);
  const along = unit.lane ? (to.x !== from.x ? Math.abs(dx) : to.y !== from.y ? Math.abs(dy) : d) : d;
  if (along <= amount + 1e-9) {
    if (unit.lane && d > 0) { const step = Math.min(amount, d); unit.x += dx / d * step; unit.y += dy / d * step; }
    arrive(unit, next); return true;
  }
  if (d > 0) { unit.x += dx / d * amount; unit.y += dy / d * amount; }
  // Keep the source node until the adjacent edge is completed. Otherwise a
  // floor() change halfway across the tile can skip a corner or a layer edge.
  unit.node = current;
  return false;
}

function tickArchers(state, dt) {
  for (const archer of state.zombie.archers) {
    if (!alive(archer)) continue;
    const nav = graph(state);
    if (archer.layer === 1 && !nav.adj[nodeOf(archer)]?.length &&  !onKeep(state, nodeOf(archer) % N) && !nav.decks[nodeOf(archer) % N]) landing(state, archer, nav);
    updateStance(state, archer, dt);
    if (archer.route?.length) {
      const destination = archer.route[archer.route.length - 1];
      // A cut withdrawal route is replanned by its stance; anything else
      // re-routes to the same destination (or stops if it is unreachable).
      if (archer.routeRevision !== revision(state) && !archer.withdrawing) {
        // A transition under way is finished first (trench fill and corpse
        // ramps revise the graph often): replan from where it lands.
        const committed = archer.climb && edgeExists(graph(state), archer.climb.from, archer.climb.to) ? route(state, archer.climb.to, [destination]) : null;
        archer.route = committed ?? route(state, nodeOf(archer), [destination]);
        archer.routeRevision = revision(state);
        const next = committed ? archer.climb.to : archer.route?.find(node => node !== nodeOf(archer));
        // A gate elsewhere may have changed the revision during this climb.
        // Keep its elapsed time when the replanned route uses the same edge.
        if (archer.climb && (next !== archer.climb.to || !edgeExists(nav, archer.climb.from, archer.climb.to))) archer.climb = null;
      }
      while (archer.route?.[0] === nodeOf(archer)) archer.route.shift();
      const slow = archer.layer === 0 && pileMass(state.zombie.corpses, nodeOf(archer) % N, nav.ditches) >= rules().corpseSlowAt ? rules().corpseSlow : 1;
      if (archer.route?.length && travel(state, archer, archer.route[0], rules().archerSpeed * slow * dt, dt, true, true)) archer.route.shift();
      if (archer.route && !archer.route.length) archer.route = null;
    }
    if (!archer.route && !archer.climb) archer.ordered = false;
    updateMorale(state, archer, dt);
    if (!alive(archer)) continue;
    // A withdrawing archer runs, then needs a moment to set up again.
    const bow = withdrawing(state, archer) ? 0 : fireFactor(archer);
    if (!bow) { archer.cooldown = Math.max(archer.cooldown ?? 0, 0); continue; }
    const melee = state.zombie.zombies.some(zombie => alive(zombie) && !zombie.neutralised &&
      sameLayerComponent(graph(state), archer, zombie) && distance(archer, zombie) <= rules().meleeRadius &&
      citySight(state, archer, zombie, false));
    if (archer.kind === 'flamer') { archer.cooldown = Math.max(0, (archer.cooldown ?? 0) - dt * bow); fireFlamer(state, archer, dt); continue; }
    fireWeapon(state, archer, dt, bow, melee);
  }
}

// One bow or rifle step: reload by dt, then at most one shot. Shared by
// deployed soldiers and the keep's firing positions, so a weapon's rate,
// damage, rounds and target rules are the same wherever it is used.
function fireWeapon(state, archer, dt, bow, melee, accept = null) {
  if (archer.kind === 'sniper') {
    // A rifle needs room: no shot with a zombie at arm's length, none without rounds.
    archer.cooldown = Math.max(0, (archer.cooldown ?? 0) - dt * bow);
    if (melee || archer.cooldown > 1e-9 || !(archer.ammo > 0)) return;
    const target = sniperTarget(state, archer, accept);
    if (target) {
      archer.lastTargetId = target.id; archer.shots = (archer.shots ?? 0) + 1; archer.ammo--;
      archer.lastShot = { x: target.x, y: target.y, layer: target.layer, t: state.time };
      if (state.zombie.city) {
        const source = archer.window ? centerOf(archer.node) : archer;
        noise(state, source.x, source.y, source.layer);
      }
      damageZombie(state, target, rules().sniper.damage); archer.cooldown += rules().sniper.seconds;
    }
    return;
  }
  archer.cooldown = Math.max(0, (archer.cooldown ?? 0) - dt * bow * (melee ? rules().meleeFireFactor : 1));
  if (archer.cooldown > 1e-9) return;
  const target = chooseTarget(state, archer, accept);
  if (target) {
    archer.lastTargetId = target.id; archer.shots = (archer.shots ?? 0) + 1;
    damageZombie(state, target, rules().archerDamage); archer.cooldown += 1 / rules().archerRate;
  }
}

/**
 * Keep garrison defence (SPEC §16.46). Each manned firing position fires its
 * soldier's own weapon from a window through the shared rules: range,
 * line of sight, target
 * priority, cooldown and rounds. A position only covers the half-plane in
 * front of its face. Waiting reserves only reload. Nobody inside is a target.
 */
function tickGarrison(state, dt) {
  const z = state.zombie;
  syncGarrison(state);
  if (!z.reserve.length) return;
  const positions = usablePositions(state), nav = graph(state);
  for (const a of z.reserve) {
    if (!alive(a)) continue;
    const p = a.loophole === undefined ? null : positions[a.loophole];
    const bow = fireFactor(a);
    if (!p || !bow) { a.cooldown = Math.max(0, (a.cooldown ?? 0) - dt); continue; }
    const unit = positionUnit(a, p);
    const melee = z.zombies.some(zombie => alive(zombie) && !zombie.neutralised && zombie.layer === unit.layer &&
      sameLayerComponent(nav, unit, zombie) && distance(unit, zombie) <= rules().meleeRadius);
    fireWeapon(state, unit, dt, bow, melee, zombie => (zombie.x - p.x) * p.nx + (zombie.y - p.y) * p.ny > 0);
    a.cooldown = unit.cooldown;
    if (unit.shots !== undefined) a.shots = unit.shots;
    if (unit.lastTargetId !== undefined) a.lastTargetId = unit.lastTargetId;
    if (a.kind === 'sniper') { a.ammo = unit.ammo; if (unit.lastShot) a.lastShot = unit.lastShot; }
  }
}

/**
 * Active preparation (SPEC §16.31): soldiers walk to their posts on the same
 * friendly graph and with the same travel as in battle. No stance, morale or
 * fire. A soldier off its post with no route plans one; one that cannot get
 * there waits (`a.blocked`) until the castle changes.
 */
export function tickPrepArchers(state, dt) {
  for (const archer of state.zombie.archers) {
    if (!alive(archer) || !archer.post) continue;
    const nav = graph(state), here = nodeOf(archer), post = nodeOf(archer.post);
    if (archer.layer === 1 && !nav.decks[here % N] && !nav.roof[here % N]) landing(state, archer, nav);
    if (!archer.route?.length && !archer.climb) {
      if (nodeOf(archer) === post) { delete archer.blocked; continue; }
      if (archer.blocked === revision(state)) continue;
      archer.route = route(state, nodeOf(archer), [post]); archer.routeRevision = revision(state);
      if (!archer.route) { archer.blocked = revision(state); continue; }
      delete archer.blocked;
    } else if (archer.routeRevision !== revision(state)) {
      const committed = archer.climb && edgeExists(nav, archer.climb.from, archer.climb.to) ? route(state, archer.climb.to, [post]) : null;
      archer.route = committed ?? route(state, nodeOf(archer), [post]); archer.routeRevision = revision(state);
      const next = committed ? archer.climb.to : archer.route?.find(node => node !== nodeOf(archer));
      if (archer.climb && (next !== archer.climb.to || !edgeExists(graph(state), archer.climb.from, archer.climb.to))) archer.climb = null;
      if (!archer.route) { archer.blocked = revision(state); archer.climb = null; continue; }
    }
    while (archer.route?.[0] === nodeOf(archer)) archer.route.shift();
    if (archer.route?.length && travel(state, archer, archer.route[0], rules().archerSpeed * dt, dt, true, true)) archer.route.shift();
    if (archer.route && !archer.route.length) archer.route = null;
  }
}

function bash(state, wall, damage) {
  if(damage>0) wall.damagedAt = state.time;
  if (wall.building != null) damageBuilding(state, wall, damage);
  else wall.hp = Math.max(0, wall.hp - damage);
  if (wall.hp <= 1e-9) {
    if (wall.building != null) destroyPiece(state, wall);
    else destroyWall(state, wall);
  }
}

// Gates answer only to the crowd's pressure (SPEC §16.17); masonry wears away
// at each kind's own slow rate.
function strike(state, zombie, wall, act, next, dt) {
  const gate = isGate(wall);
  note(zombie, gate ? 'push' : act, next, wall.id);
  zombie._push = zombie.layer === 0 && zombie._via === 'keep';
  if (!gate) bash(state, wall, (wall.type === 'house' || wall.type === 'granary'
    ? rules().wallDps * kindOf(zombie).wallDpsMultiplier : masonryDps(state, zombie)) * dt);
}

function antiIdleWall(state, zombie, field) {
  const nav = field.graph, current = nodeOf(zombie);
  if (zombie.layer !== 0) return null;
  let best = null, bestCost = Infinity;
  for (const tile of neighbourIndices(current % N)) {
    const wall = nav.walls[tile];
    if (!activeWall(wall)) continue;
    const cost = field.dist[tile] + breachCostOf(wall) * wall.hp / wall.maxHp;
    if (cost < bestCost || cost === bestCost && wall.id < best?.id) { best = wall; bestCost = cost; }
  }
  return best;
}

export function chasePath(state, zombie, target, avoidEdge = null) {
  const key = `${revision(state)}:${nodeOf(zombie)}:${nodeOf(target)}:${avoidEdge ? `${avoidEdge.from}:${avoidEdge.to}` : ''}`;
  let cache = state.zombieChaseCache;
  if (!cache || cache.revision !== revision(state)) cache = hidden(state, 'zombieChaseCache', { revision: revision(state), paths: new Map() });
  // The keep stair stays in the plan: a hunter that reaches the secure door bashes it.
  if (!cache.paths.has(key)) cache.paths.set(key, route(state, nodeOf(zombie), [nodeOf(target)], {
    physical: true, hostile: state.zombie.campaign === 'survival', avoidEdge
  }));
  return cache.paths.get(key);
}

function abandonPursuit(zombie, reason) {
  const memory = zombie._pursuit;
  if (memory) {
    hidden(zombie, '_pursuitDebug', { previousTargetId: memory.targetId, abandonReason: reason });
    zombie._pursuit = null;
  }
  if (!zombie.climb) { zombie._moveTo = null; zombie._via = null; }
}

function rememberPursuit(state, zombie, target) {
  const acquireRange = rules().aggroRange + (zombie.layer === 0 && target.layer === 1 ? rules().rampAggroBonus : 0);
  hidden(zombie, '_pursuit', { targetId: target.id, acquireRange, revision: revision(state) });
}

function pursuitTarget(state, zombie) {
  const candidate = aggroTarget(state, zombie), memory = zombie._pursuit;
  if (!memory) {
    if (candidate && zombie.climb?.transition === 'ramp') rememberPursuit(state, zombie, candidate);
    return candidate;
  }
  const target = state.zombie.archers.find(a => a.id === memory.targetId);
  // Finish a still-valid climb before planning its continuation.
  const source = zombie.climb ? { node: zombie.climb.to } : zombie;
  let reason = null;
  if (!target || !alive(target)) reason = 'target-dead';
  else if (sheltered(state, target)) reason = 'unreachable';
  else if (distance(zombie, target) > memory.acquireRange + rules().pursuitRetainBonus) reason = 'beyond-retain-range';
  else if (!chasePath(state, source, target)) reason = memory.revision !== revision(state) ? 'route-destroyed' : 'unreachable';
  else if (candidate && candidate.id !== target.id && distance(zombie, candidate) < distance(zombie, target) * rules().pursuitCloserRatio && chasePath(state, source, candidate)) reason = 'closer-target';
  if (reason) {
    abandonPursuit(zombie, reason);
    const replacement = candidate && candidate.id !== target?.id ? candidate : null;
    if (replacement && (reason === 'closer-target' || zombie.climb?.transition === 'ramp')) rememberPursuit(state, zombie, replacement);
    return replacement;
  }
  memory.revision = revision(state);
  return target;
}

const rampKey = (from, to) => `${Math.min(from, to)}:${Math.max(from, to)}`;

function rampCompleted(state, zombie, from, to) {
  const memory = zombie._rampMemory ?? hidden(zombie, '_rampMemory', { last: new Map(), transitions: [], loops: 0, evaluated: new Map(), reevaluate: false });
  const key = rampKey(from, to), previous = memory.last.get(key);
  const event = { from, to, time: state.time, reversal: previous?.from === to && previous?.to === from };
  memory.last.set(key, event);
  memory.transitions = memory.transitions.filter(e => state.time - e.time <= rules().rampLoopWindow);
  memory.transitions.push(event);
  const reversals = memory.transitions.filter(e => rampKey(e.from, e.to) === key && e.reversal && e.time > (memory.evaluated.get(key) ?? -Infinity)).length;
  if (reversals >= rules().rampLoopReversals) {
    memory.loops++; memory.reevaluate = true; memory.evaluated.set(key, state.time);
  }
}

function rampAlternative(state, zombie, next, target) {
  const current = nodeOf(zombie), memory = zombie._rampMemory;
  const previous = memory?.last.get(rampKey(current, next));
  let avoid = zombie._rampAvoid;
  if (avoid && state.time >= avoid.until - 1e-9) { zombie._rampAvoid = null; avoid = null; }
  if (!avoid && previous?.from === next && previous.to === current && state.time - previous.time < rules().rampReverseCooldown - 1e-9) {
    avoid = { from: current, to: next, until: previous.time + rules().rampReverseCooldown };
  }
  if (!avoid) return next;
  // A real route to the prey/keep must exist without the reverse edge. A
  // sideways step that merely returns to this ramp is not an alternative.
  const path = target ? chasePath(state, zombie, target, avoid) : null;
  if (path) { hidden(zombie, '_rampAvoid', avoid); return path.find(node => node !== current) ?? next; }
  const alternative = rampAvoidanceFlow(state, avoid.from, avoid.to);
  if (Number.isFinite(alternative.dist[current]) && alternative.next[current] >= 0) {
    hidden(zombie, '_rampAvoid', avoid);
    zombie._via = 'keep';
    return alternative.next[current];
  }
  if (zombie._rampAvoid) zombie._rampAvoid = null;
  return next; // Stranded: allow the only exit immediately.
}

export function canReachArcher(state, zombie) {
  const goals = state.zombie.archers.filter(alive).map(nodeOf).sort((a, b) => a - b);
  if (!goals.length) return false;
  const key = `${revision(state)}:${goals.join(',')}`;
  let cache = state.zombieArcherReachability;
  if (!cache || cache.key !== key) {
    const { incoming } = flow(state), reachable = new Uint8Array(incoming.length), queue = [...goals];
    for (const goal of goals) reachable[goal] = 1;
    for (let i = 0; i < queue.length; i++) for (const { node: from } of incoming[queue[i]] ?? []) {
      if (!reachable[from]) { reachable[from] = 1; queue.push(from); }
    }
    cache = hidden(state, 'zombieArcherReachability', { key, reachable });
  }
  return !!cache.reachable[nodeOf(zombie)];
}

// What a zombie did this tick, for the diagnostics (SPEC §16.16). Written where
// the decision is made and never read by the simulation:
//   _act   the branch taken          _step  node it is moving to or attacking
//   _prey  the soldier it senses     _hit   structure it is bashing or pushing
//   _via   why it chose that step: 'chase' (path to a soldier), 'keep' (the
//          shared field) or 'mill' (no route, pacing a cut-off deck)
function note(zombie, act, step = null, hit = null) { zombie._act = act; zombie._step = step; zombie._hit = hit; }

// One tick's counters are shared by all decisions. Neither selecting an asset
// nor walking a committed route scans the map or the rest of the horde.
function investigationFrame(state) {
  const frame = { living: 0, active: 0, counts: new Map() };
  for (const u of state.zombie.zombies) if (alive(u)) {
    frame.living++;
    if (u.investigation && !u.neutralised) {
      frame.active++;
      const key = u.investigation.key;
      frame.counts.set(key, (frame.counts.get(key) ?? 0) + 1);
    }
  }
  return frame;
}

function endInvestigation(state, zombie, frame, consume = true) {
  const task = zombie.investigation;
  if (!task) return;
  const exhausted = zombie.investigationExhausted ??= [];
  if (!exhausted.includes(task.key)) exhausted.push(task.key);
  if (consume) {
    const asset = investigationAsset(state, task.key);
    if (asset) consumeAssetScent(state, asset);
  }
  frame.active = Math.max(0, frame.active - 1);
  frame.counts.set(task.key, Math.max(0, (frame.counts.get(task.key) ?? 0) - 1));
  delete zombie.investigation;
  zombie._moveTo = null; zombie.climb = null; zombie._via = null;
  zombie.idleSeconds = 0;
}

function investigationReference(asset) {
  return asset.kind === 'farm' ? 1 : asset.kind === 'scrapyard'
    ? (asset.site.startingReserve ??= asset.site.reserve) : asset.pieces[0].maxHp;
}

function investigationRemaining(state, asset) {
  const reference = investigationReference(asset), r = rules().investigation;
  const spent = state.zombie.investigation?.spent[asset.key] ?? 0;
  const condition = asset.kind === 'farm'
    ? asset.pieces.reduce((sum, p) => sum + p.crop, 0) / asset.pieces.length
    : asset.kind === 'scrapyard' ? asset.site.reserve : asset.pieces[0].hp;
  return Math.max(0, Math.min(reference * r.budgets[asset.kind] - spent, condition - reference * r.minCondition));
}

function investigativeDamage(state, asset, dt) {
  const r = rules().investigation, reference = investigationReference(asset);
  const damage = Math.min(investigationRemaining(state, asset), (r.dps[asset.kind] ?? r.dps.building) * dt);
  if (!(damage > 0)) return 0;
  if (asset.kind === 'farm') {
    // Amounts are fractions of the complete footprint, including old 2x2 farms.
    // Redistribute over tiles still above the floor; never repair a trampled tile.
    let left = damage * asset.pieces.length;
    const pieces = asset.pieces.filter(p => p.crop > r.minCondition);
    while (left > 1e-12 && pieces.length) {
      const share = left / pieces.length;
      for (let i = pieces.length - 1; i >= 0; i--) {
        const p = pieces[i], take = Math.min(share, p.crop - r.minCondition);
        p.crop -= take; left -= take;
        if (p.crop <= r.minCondition + 1e-12) pieces.splice(i, 1);
      }
    }
  } else if (asset.kind === 'scrapyard') asset.site.reserve = Math.max(reference * r.minCondition, asset.site.reserve - damage);
  else {
    const hp = Math.max(reference * r.minCondition, asset.pieces[0].hp - damage);
    for (const p of asset.pieces) { if(hp<p.hp) p.damagedAt = state.time; p.hp = hp; }
  }
  const ledger = state.zombie.investigation ??= { siege: state.siegeIndex, spent: {}, log: [] };
  ledger.spent[asset.key] = (ledger.spent[asset.key] ?? 0) + damage;
  let entry = ledger.log.find(e => e.key === asset.key);
  if (!entry) { entry = { key: asset.key, kind: asset.kind, building: asset.building, amount: 0, reference }; ledger.log.push(entry); }
  entry.amount += damage;
  return damage;
}

function investigationGoals(state, asset) {
  const nav = graph(state), goals = [];
  for (let y = Math.max(0, asset.y - 1); y <= Math.min(W - 1, asset.y + asset.h); y++) {
    for (let x = Math.max(0, asset.x - 1); x <= Math.min(W - 1, asset.x + asset.w); x++) {
      // Cardinal adjacency, including reachable ground inside an open footprint.
      if ((x < asset.x || x >= asset.x + asset.w) && (y < asset.y || y >= asset.y + asset.h)) continue;
      const node = y * W + x;
      if (nav.walk[node] && !activeWall(nav.walls[node])) goals.push(node);
    }
  }
  return goals;
}

function tickInvestigation(state, zombie, dt, frame) {
  const r = rules().investigation;
  if (!zombie.investigation) {
    if (zombie.layer !== 0 || zombie.climb) return false;
    // Absolute simulation-time slots stagger ids and survive save/snapshot cloning.
    zombie.investigationNext ??= state.time + (zombie.id * 0.61803398875 % 1) * r.evalEvery;
    if (state.time + 1e-9 < zombie.investigationNext) return false;
    zombie.investigationNext = state.time + r.evalEvery;
    if (frame.active + 1 > Math.floor(frame.living * r.maxShare)) return false;
    let best = null, score = -Infinity;
    for (const asset of scentedAssets(state)) {
      if (asset.scent < r.threshold || zombie.investigationExhausted?.includes(asset.key) ||
          (frame.counts.get(asset.key) ?? 0) >= r.maxPerAsset || investigationRemaining(state, asset) <= 1e-9) continue;
      const dx = Math.max(asset.x + .5 - zombie.x, 0, zombie.x - (asset.x + asset.w - .5));
      const dy = Math.max(asset.y + .5 - zombie.y, 0, zombie.y - (asset.y + asset.h - .5));
      const d = Math.hypot(dx, dy);
      if (d > r.radius) continue;
      const value = d > 0 ? asset.scent / d : Infinity;
      if (value > score) { score = value; best = asset; }
    }
    if (!best) return false;
    const path = route(state, nodeOf(zombie), investigationGoals(state, best), { hostile: true });
    if (!path) { (zombie.investigationExhausted ??= []).push(best.key); return false; }
    zombie.investigation = { key: best.key, state: 'walking', path, index: 1, elapsed: dt, dwell: 0 };
    zombie._moveTo = null; zombie._via = 'investigation';
    frame.active++; frame.counts.set(best.key, (frame.counts.get(best.key) ?? 0) + 1);
  }
  const task = zombie.investigation, asset = investigationAsset(state, task.key);
  if (!asset || task.elapsed >= r.maxSeconds - 1e-9 || investigationRemaining(state, asset) <= 1e-9) {
    endInvestigation(state, zombie, frame); return false;
  }
  zombie._via = 'investigation'; zombie.idleSeconds = 0;
  if (task.index < task.path.length) {
    const next = task.path[task.index];
    if (!edgeExists(graph(state), nodeOf(zombie), next) || next < N && activeWall(graph(state).walls[next])) {
      endInvestigation(state, zombie, frame); return false;
    }
    note(zombie, 'investigate-walk', next);
    const slow = zombie.layer === 0 && pileMass(state.zombie.corpses, nodeOf(zombie) % N, graph(state).ditches) >= rules().corpseSlowAt ? rules().corpseSlow : 1;
    if (travel(state, zombie, next, zombie.speed * slow * dt, dt, true)) task.index++;
  } else {
    task.state = 'dwelling'; note(zombie, 'investigate-dwell');
    const work = Math.min(dt, r.dwell - task.dwell, r.maxSeconds - task.elapsed);
    investigativeDamage(state, asset, Math.max(0, work)); task.dwell += Math.max(0, work);
    if (task.dwell >= r.dwell - 1e-9 || investigationRemaining(state, asset) <= 1e-9) endInvestigation(state, zombie, frame);
  }
  return true;
}

export function investigationResults(state) {
  return (state.zombie.investigation?.log ?? []).map(e => ({ kind: e.kind, building: e.building, damageFraction: e.amount / e.reference }));
}

/** Detached semantic state for acceptance; no scent values or grid are exposed. */
export function investigationStatus(state) {
  return { siege: state.zombie.investigation?.siege ?? state.siegeIndex,
    spent: { ...state.zombie.investigation?.spent }, log: structuredClone(state.zombie.investigation?.log ?? []),
    zombies: state.zombie.zombies.filter(alive).map(u => ({ id: u.id, neutralised: !!u.neutralised,
      investigation: u.investigation ? structuredClone(u.investigation) : null,
      exhausted: [...u.investigationExhausted ?? []], nextEvaluation: u.investigationNext ?? null })) };
}

// Pursuit uses one reverse search per last-known tile, shared by all hunters.
// Expand only as far as needed and never use the horde's breach edges.
const pursuitFields = new WeakMap();
function pursuitStep(field, source, goal, tick) {
  let fields = pursuitFields.get(field);
  if (!fields) pursuitFields.set(field, fields = new Map());
  if (!fields.has(goal)) fields.set(goal, { next: new Map([[goal, goal]]), queue: [goal], head: 0 });
  const search = fields.get(goal);
  search.usedAt = tick;
  while (!search.next.has(source) && search.head < search.queue.length) {
    const node = search.queue[search.head++];
    for (const edge of field.incoming[node]) {
      const from = edge.node;
      if (search.next.has(from) || from < N && !field.graph.walk[from]) continue;
      search.next.set(from, node);
      search.queue.push(from);
    }
  }
  return search.next.get(source);
}

function notices(state, zombie, unit, d) {
  const r = rules().survival;
  // A sleeping indoor zombie hears only people inside its own building; the
  // street wakes it by sight or a noise event (SPEC §19.2).
  const radius = unit.sprinting ? r.sprintHearingRange : r.hearingRange;
  const groundHearing = !zombie.dormant && !zombie.layer && !unit.layer;
  if (d <= radius && (groundHearing || inHearingRange(state, zombie, unit, radius))) return true;
  return d <= r.noticeRange && citySight(state, zombie, unit) && canShoot(state, zombie, unit);
}

function tickPursuit(state, zombie, dt, field, people, investigations) {
  const r = rules().survival, current = nodeOf(zombie);
  let target = null, nearest = Infinity, shut = null;
  for (const person of zombie.home ? people.indoor : people.travelers) {
    if (person.alive === false || person.hp <= 0) continue;
    const d = distance(zombie, person);
    if (d >= nearest || !notices(state, zombie, person, d)) continue;
    if (pursuitStep(field, current, nodeOf(person), state.tick) == null) {
      shut ??= person;
      continue;
    }
    target = person;
    nearest = d;
  }
  let memory = zombie.survivalTarget;
  if (target) {
    delete zombie.dormant;
    const id = target === state.zombie.player ? null : target.id;
    if (!memory || memory.id !== id) {
      memory = zombie.survivalTarget = { id, since: null };
      delete zombie.roam;
      if (zombie.investigation) endInvestigation(state, zombie, investigations, false);
    }
    memory.lastContact = state.time;
    // A hunter at the stairs follows a person it saw start a flight even
    // after the ceiling cuts off sight. Never track an unseen destination.
    const climb = target.climb ?? target.work?.climb;
    memory.node = climb?.transition === 'city-flight' ? climb.to : nodeOf(target);
  } else if (shut && state.zombie.city && breakIn(state, zombie, dt, field, shut)) {
    return true;
  } else if (!memory || state.time - memory.lastContact >= r.giveUpSeconds - 1e-9) {
    delete zombie.survivalTarget;
    return false;
  }
  zombie._via = 'pursuit';
  zombie.idleSeconds = 0;
  delete zombie.idleSince;
  const inReach = target && !zombie.climb && nearest <= r.attackRange && citySight(state, zombie, target, false) &&
    sameLayerComponent(field.graph, zombie, target) && canShoot(state, zombie, target);
  if (inReach) {
    note(zombie, 'attack', memory.node);
    if (state.zombie.archers.includes(target)) {
      damageArcher(state, target, rules().unitDps * kindOf(zombie).unitDpsMultiplier * dt);
      return true;
    }
    // Workers already take damage through civilianContact.
    if (state.zombie.civilians.includes(target)) return true;
    if (state.time - dt < (zombie.attackReadyAt ?? 0) - 1e-9) return true;
    memory.since ??= state.time - dt;
    if (state.time - memory.since >= r.attackWindup - 1e-9) {
      const damage = r.attackDamage * kindOf(zombie).unitDpsMultiplier;
      if (target === state.zombie.player) damagePlayer(state, damage, zombie);
      else damageFollower(state, target, damage, zombie);
      zombie.attackReadyAt = memory.since + r.attackInterval;
      memory.since = null;
    }
    return true;
  }
  memory.since = null;
  const next = zombie.climb?.to ?? zombie._moveTo ?? pursuitStep(field, current, memory.node, state.tick);
  note(zombie, 'chase', next);
  if (next != null && next !== current) {
    travel(state, zombie, next, zombie.speed * dt, dt, true);
  } else if (target && next === current) {
    // Two occupants of opposite corners of a tile can still be out of reach.
    const step = Math.min(1, zombie.speed * dt / nearest);
    zombie.x += (target.x - zombie.x) * step;
    zombie.y += (target.y - zombie.y) * step;
  }
  return true;
}

// SPEC §19.5: a zombie that noticed a human it cannot reach because the
// building's doors are barricaded goes to the nearest barricade and wears it.
function breakIn(state, zombie, dt, field, person) {
  const z = state.zombie, id = z.buildingAt[nodeOf(person) % N], b = id ? buildingById(z, id) : null;
  // The established HQ keeps §18.7: attacks at its entrances wear its hp.
  if (!b?.claimable || zombie.layer !== 0 || z.buildingAt[nodeOf(zombie) % N] === id ||
      z.hq?.established && z.hq.candidateId === id) return false;
  const doors = b.doors.filter(d => d.kind !== 'interior' && d.state === 'barricaded');
  if (!doors.length) return false;
  const current = nodeOf(zombie);
  const door = doors.sort((p, q) => distance(zombie, centerOf(p.outside)) - distance(zombie, centerOf(q.outside)) || p.node - q.node)[0];
  delete zombie.dormant;
  zombie._via = 'barricade';
  zombie.idleSeconds = 0;
  const gate = { x: (centerOf(door.node).x + centerOf(door.outside).x) / 2, y: (centerOf(door.node).y + centerOf(door.outside).y) / 2 };
  if (current === door.outside && distance(zombie, gate) <= .9) {
    note(zombie, 'barricade', door.node);
    damageBarricade(state, b, door, CONFIG.zombie.survival.city.clearance.barricadeDps * kindOf(zombie).wallDpsMultiplier * dt);
    return true;
  }
  const next = zombie.climb?.to ?? zombie._moveTo ?? pursuitStep(field, current, door.outside, state.tick);
  if (next == null) return false;
  note(zombie, 'chase', next);
  if (next !== current) travel(state, zombie, next, zombie.speed * dt, dt, true);
  else {
    const step = Math.min(1, zombie.speed * dt / Math.max(distance(zombie, gate), 1e-6));
    zombie.x += (gate.x - zombie.x) * step;
    zombie.y += (gate.y - zombie.y) * step;
  }
  return true;
}

// SPEC §19.2: an awake indoor zombie with nothing to chase walks back into its
// building, mills there, and sleeps again after leashSeconds.
function leash(state, zombie, dt, field) {
  const z = state.zombie, nav = field.graph, current = nodeOf(zombie);
  zombie.idleSince ??= state.time;
  if (zombie.climb || z.buildingAt[current % N] !== zombie.home || levelOf(current) !== levelOf(zombie.homeNode)) {
    const next = zombie.climb?.to ?? zombie._moveTo ?? pursuitStep(field, current, zombie.homeNode, state.tick);
    if (next == null) { roam(state, zombie, dt, nav); return; }
    zombie._via = 'home';
    note(zombie, 'home', next);
    if (next !== current) travel(state, zombie, next, zombie.speed * dt, dt, true);
    return;
  }
  if (state.time - zombie.idleSince >= CONFIG.zombie.survival.city.clearance.leashSeconds - 1e-9) {
    zombie.dormant = true;
    delete zombie.idleSince;
    delete zombie.roam;
    note(zombie, 'dormant');
    return;
  }
  roam(state, zombie, dt, nav, node => z.buildingAt[node % N] === zombie.home);
}

function roam(state, zombie, dt, nav, allowed = null) {
  // A wanderer can lose contact halfway through a flight. Finish that
  // committed step before picking a new destination on the landing.
  if (zombie.climb?.transition === 'city-flight') {
    travel(state, zombie, zombie.climb.to, zombie.speed * dt, dt, true);
    return;
  }
  const current = nodeOf(zombie);
  if (!zombie.roam?.length || !edgeExists(nav, current, zombie.roam[0])) {
    // Sample a short, non-repeating walk on this storey. A changing
    // gate or wall invalidates only the blocked step, never the whole crowd.
    const path = zombie.roam = [], seen = new Set([current]);
    let node = current;
    for (let i = 0; i < rules().survival.roamDistance; i++) {
      const choices = nav.adj[node].filter(edge => levelOf(edge.node) === levelOf(node) && !seen.has(edge.node) && (!allowed || allowed(edge.node)));
      if (!choices.length) break;
      node = choices[Math.floor(random(state) * choices.length)].node;
      seen.add(node);
      path.push(node);
    }
  }
  const next = zombie.roam[0];
  zombie._via = 'roam';
  note(zombie, 'roam', next);
  if (next != null && travel(state, zombie, next, zombie.speed * dt, dt, true)) zombie.roam.shift();
}

function tickZombie(state, zombie, dt, investigations, people) {
  zombie._push = false;
  if (!alive(zombie)) return;
  let field = flow(state), nav = field.graph, current = nodeOf(zombie);
  if (resolveClimb(state, zombie, nav)) current = nodeOf(zombie);
  if (zombie._rampMemory?.reevaluate) {
    abandonPursuit(zombie, 'ramp-loop');
    zombie._rampMemory.reevaluate = false;
    zombie._moveTo = null; zombie._via = null;
  }
  if (people && (zombie.stagger > 0 || stagger(state, zombie, dt))) {
    if (zombie.stagger > 0) zombie.stagger = Math.max(0, zombie.stagger - dt);
    if (zombie.survivalTarget) zombie.survivalTarget.since = null;
    note(zombie, 'stagger');
    return;
  }
  if (people && !zombie.neutralised && tickPursuit(state, zombie, dt, field, people, investigations)) {
    zombie.noRouteSeconds = 0;
    return;
  }
  if (zombie.dormant) { note(zombie, 'dormant'); return; }
  if (people && zombie.home) { delete zombie.survivalTarget; leash(state, zombie, dt, field); return; }
  const wandering = people && ['wanderer', 'dormant'].includes(zombie.ambient);
  const finite = wandering || Number.isFinite(field.dist[current]) || canReachArcher(state, zombie);
  zombie.noRouteSeconds = finite ? 0 : (zombie.noRouteSeconds ?? 0) + dt;
  zombie.neutralised = zombie.noRouteSeconds >= rules().neutralSeconds - 1e-9;
  if (zombie.neutralised) { endInvestigation(state, zombie, investigations, false); note(zombie, 'neutralised'); return; }
  const target = pursuitTarget(state, zombie);
  if (zombie.investigation) {
    zombie.investigation.elapsed += dt;
    if (target) endInvestigation(state, zombie, investigations, false);
    else if (zombie.investigation.elapsed >= rules().investigation.maxSeconds - 1e-9) endInvestigation(state, zombie, investigations);
  }
  // Burning zombies may stagger, and a screaming one stops attacking (SPEC §16.12).
  if (!people && stagger(state, zombie, dt)) { note(zombie, 'stagger'); return; }
  const stats = kindOf(zombie), keepDamage = rules().wallDps * stats.wallDpsMultiplier * dt;
  zombie._prey = target?.id ?? null;
  if (target && !zombie.climb && distance(zombie, target) <= rules().meleeRadius && sameLayerComponent(nav, zombie, target) &&
      citySight(state, zombie, target, false)) {
    note(zombie, 'melee');
    damageArcher(state, target, rules().unitDps * stats.unitDpsMultiplier * dt); zombie.idleSeconds = (zombie.idleSeconds ?? 0) + dt; return;
  }
  if (wandering && !target) { roam(state, zombie, dt, nav); return; }
  if (wandering) delete zombie.roam;
  if (!target && tickInvestigation(state, zombie, dt, investigations)) return;
  // A zombie hunting the roof's defenders makes for the door, not the masonry.
  const huntingRoof = target && target.layer === 1 && zombie.layer === 0 && onKeep(state, nodeOf(target) % N);
  if (zombie.layer === 0 && !huntingRoof && !zombie.climb &&
      (field.dist[current] === 0 || !state.zombie.city && onKeep(state, current % N))) {
    state.zombie.keep.hp = Math.max(0, state.zombie.keep.hp - keepDamage * rules().keepDamageFactor);
    state.zombie.keepReached = true; note(zombie, 'keep'); return;
  }
  let next = zombie.climb?.to ?? zombie._moveTo, following = false;
  if (next == null || !edgeExists(nav, current, next)) {
    next = null; zombie._moveTo = null; zombie.climb = null; zombie._via = null;
    if (target) {
      const path = chasePath(state, zombie, target);
      next = path?.find(node => node !== current) ?? null;
      if (next != null) zombie._via = 'chase';
    }
    if (next == null) { next = steer(state, zombie, field, current); following = next != null; if (following) zombie._via = 'keep'; }
    // Cut-off zombies keep walking their parapet while the continuous
    // no-route timer runs. Node parity makes milling deterministic.
    if (next == null && zombie.layer === 1) {
      const neighbours = nav.adj[current].filter(edge => levelOf(edge.node) === 1);
      if (neighbours.length) {
        next = neighbours.find(edge => edge.node !== zombie._previousNode)?.node ?? neighbours[0].node;
        zombie._via = 'mill';
      }
    }
    if (next != null) next = rampAlternative(state, zombie, next, target);
  }
  const before = field.dist[current];
  zombie.idleSeconds = (zombie.idleSeconds ?? 0) + dt;
  if (next != null && next < N && activeWall(nav.walls[next])) {
    strike(state, zombie, nav.walls[next], 'breach', next, dt); return;
  }
  if (next != null && !zombie.climb && isDoorEdge(current, next, state)) {
    if (doorSecure(state)) { note(zombie, 'door', next); bashDoor(state, keepDamage); return; }
    // The narrow stair takes one zombie at a time.
    const door = state.zombie.keep.door;
    if (state.time < (door.nextEntry ?? 0) - 1e-9) { note(zombie, 'queue', next); return; }
    door.nextEntry = state.time + rules().stairGap;
  }
  // Everyone following the shared field leans on whatever the crush is against.
  zombie._push = zombie.layer === 0 && zombie._via === 'keep';
  // Queued in a gate's crush is work, not idling: they don't claw at the stone.
  if (zombie._push && nav.crush?.[current]) zombie.idleSeconds = 0;
  const crowd = danger(state).crowd, fresh = zombie._moveTo == null && !zombie.climb;
  const full = node => { const e = nav.adj[current].find(e => e.node === node); return crowd[node] >= rules().crowdFull && (!e?.climb || trenchIsTransition(e)); };
  if (following && full(next)) next = sidestep(nav, field, crowd, current) ?? next;
  // The horde presses on a full tile rather than piling into it; hunters
  // chasing a defender and climbers are never held back.
  const waiting = following && full(next);
  // Only a zombie that cannot move takes it out on what is beside it: with a
  // way open it goes, however long it has been waiting.
  if ((next == null || waiting) && zombie.idleSeconds >= rules().antiIdleSeconds) {
    const wall = antiIdleWall(state, zombie, field);
    if (wall) { strike(state, zombie, wall, 'frustrated', next, dt); return; }
  }
  note(zombie, next == null ? 'stuck' : waiting ? 'crowd' : 'move', next);
  if (next != null && !waiting) {
    // A body committing to a step counts there at once, so zombies deciding
    // later in the same tick see it.
    if (fresh) { crowd[next]++; if (crowd[current]) crowd[current]--; }
    const slow = zombie.layer === 0 && pileMass(state.zombie.corpses, current % N, nav.ditches) >= rules().corpseSlowAt ? rules().corpseSlow : 1;
    const ramp = nav.adj[current].find(edge => edge.node === next)?.transition === 'ramp';
    if (ramp && !zombie.climb && target && zombie._via === 'chase' && zombie._pursuit?.targetId !== target.id) {
      rememberPursuit(state, zombie, target);
    }
    if (travel(state, zombie, next, zombie.speed * slow * dt, dt, true)) {
      if (ramp) rampCompleted(state, zombie, current, next);
      zombie._previousNode = current;
      field = flow(state);
      if (field.dist[nodeOf(zombie)] < before) zombie.idleSeconds = 0;
    }
  }
}

// Local steering on the shared flow field. Every same-level neighbour that is
// exactly as close to the keep as the field's own choice is an equally short
// way on; the zombie takes the least crowded, with a per-zombie, per-tile
// preference breaking ties. Streams therefore spread over every shortest
// route (a band, not a file), and a packed tile sends followers round it.
// Breaches, ramps and the keep stair are single routes and are taken as given.
// Trench steps are ground steps here: a crowded crossing spills onto the next
// one along the trench. A step up to steerSlack tiles longer than the field's
// own way is weighed against the crowd on it (steerDetour per tile), but only
// a step strictly nearer the keep, so nobody walks back and forth.
const steerable = e => !e.stair && (!e.climb || trenchIsTransition(e));

// Where trenches exist, the horde follows a copy of its field in which a
// crowded trench tile costs trenchCrowdCost per body beyond trenchCrowdCalm
// (bodies queued on its lip count half). Refreshed every trenchCrowdSeconds,
// so a jammed crossing sheds followers to the next one and draws them back
// once it clears. Without trenches the shared field is used unchanged.
function crossingField(state, field) {
  const nav = field.graph, r = rules();
  nav.hasDitches ??= nav.ditches.some(Boolean);
  if (!nav.hasDitches) return field;
  const cached = state.zombie._crossing;
  if (cached && cached.base === field && state.time - cached.time < r.trenchCrowdSeconds - 1e-9) return cached.field;
  const crowd = danger(state).crowd, penalty = new Float32Array(nav.adj.length);
  let congested = false;
  for (let t = 0; t < N; t++) {
    if (!nav.ditches[t]) continue;
    let load = crowd[t];
    for (const o of neighbourIndices(t)) if (!nav.ditches[o]) load += crowd[o] / 2;
    if (load > r.trenchCrowdCalm) { penalty[t] = (load - r.trenchCrowdCalm) * r.trenchCrowdCost; congested = true; }
  }
  const result = congested ? congestedFlow(state, penalty) : field;
  hidden(state.zombie, '_crossing', { base: field, time: state.time, field: result });
  return result;
}

function steer(state, zombie, keepField, current) {
  const field = crossingField(state, keepField);
  const preferred = field.next[current];
  if (preferred < 0) return null;
  const nav = field.graph, edge = nav.adj[current].find(e => e.node === preferred);
  if (!edge || !steerable(edge)) return preferred;
  const r = rules(), counts = danger(state).crowd, best = edge.cost + field.dist[preferred], weight = r.crowdWeight;
  let choice = preferred, score = Infinity;
  for (const e of nav.adj[current]) {
    if (!steerable(e) || levelOf(e.node) !== levelOf(current)) continue;
    const extra = e.cost + field.dist[e.node] - best;
    if (extra > r.steerSlack + 1e-9 || e.node !== preferred && !(field.dist[e.node] < field.dist[current] - 1e-9)) continue;
    // The field's own choice is favoured, so open-ground streams stay a
    // mass that widens where it is crowded rather than diffusing.
    const s = counts[e.node] * weight + Math.max(0, extra) * r.steerDetour + hashUnit(zombie.id, e.node) - (e.node === preferred ? r.steerBias : 0);
    if (s < score) { score = s; choice = e.node; }
  }
  return choice;
}

// Held up by a full tile: step across to a clearly emptier one that is just as
// close to the keep. Only a face several tiles wide (the keep's own) offers
// one, so a queue there spreads along it instead of standing in file.
function sidestep(nav, field, crowd, current) {
  let best = null, least = Math.min(crowd[current] - 2, rules().crowdFull - 1);
  for (const e of nav.adj[current]) {
    if (!steerable(e) || levelOf(e.node) !== levelOf(current) || Math.abs(field.dist[e.node] - field.dist[current]) > 1e-9) continue;
    if (crowd[e.node] <= least) { best = e.node; least = crowd[e.node] - 1; }
  }
  return best;
}

// Soft collision on a tile-bucket spatial hash (linked lists in typed arrays,
// rebuilt each tick): no all-pairs checks and no rigid bodies. Each bucket
// lends at most separationSamples members, so a packed bottleneck costs a
// bounded amount and simply stays dense. A unit is clamped to its graph tile
// (to the two-tile corridor while crossing an edge, pushed only sideways),
// so separation can never carry it through a wall, gate, ramp or deck edge.
function separate(state, dt) {
  const r = rules(), zombies = state.zombie.zombies, radius = r.separationRadius, radiusSquared = radius * radius;
  const head = state.zombie._crowdHead ??= hidden(state.zombie, '_crowdHead', new Int32Array(graph(state).adj.length));
  const count = state.zombie._crowdCount ??= hidden(state.zombie, '_crowdCount', new Uint8Array(head.length));
  head.fill(-1); count.fill(0);
  const next = new Int32Array(zombies.length), live = [];
  for (let i = 0; i < zombies.length; i++) {
    const unit = zombies[i];
    if (!alive(unit) || unit.neutralised || unit.climb || unit.dormant) continue;
    live.push(i);
    const key = nodeAt(tileOf(unit), unit.layer ?? 0);
    if (key < 0 || key >= count.length || count[key] >= r.separationSamples) continue;
    next[i] = head[key]; head[key] = i; count[key]++;
  }
  const maxStep = r.separationStep, scale = r.separationStrength * dt;
  for (const i of live) {
    const unit = zombies[i], layer = (unit.layer ?? 0) * N;
    if (unit._act === 'stagger' && state.zombie.campaign === 'survival') continue;
    let pushX = 0, pushY = 0;
    const bx = Math.floor(unit.x), by = Math.floor(unit.y);
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      if (bx + dx < 0 || by + dy < 0 || bx + dx >= W || by + dy >= W) continue;
      for (let j = head[layer + (by + dy) * W + bx + dx]; j >= 0; j = next[j]) {
        if (j === i) continue;
        const other = zombies[j];
        let x = unit.x - other.x, y = unit.y - other.y, squared = x * x + y * y;
        if (squared >= radiusSquared) continue;
        // Exactly coincident bodies part along their lane difference.
        if (squared < 1e-12) {
          x = (unit.lane?.[0] ?? 0) - (other.lane?.[0] ?? 0) || (unit.id < other.id ? -.01 : .01);
          y = (unit.lane?.[1] ?? 0) - (other.lane?.[1] ?? 0); squared = x * x + y * y;
        }
        const d = Math.sqrt(squared), force = (radius - Math.min(radius, d)) / radius / d;
        pushX += x * force; pushY += y * force;
      }
    }
    const tile = nodeOf(unit) % N, tx = tile % W, ty = Math.floor(tile / W);
    let minX = tx, maxX = tx, minY = ty, maxY = ty;
    if (unit._moveTo != null) {
      const target = centerOf(unit._moveTo), source = centerOf(nodeOf(unit));
      if (target.x !== source.x) pushX = 0;
      if (target.y !== source.y) pushY = 0;
      minX = Math.min(tx, Math.floor(target.x)); maxX = Math.max(tx, Math.floor(target.x));
      minY = Math.min(ty, Math.floor(target.y)); maxY = Math.max(ty, Math.floor(target.y));
    }
    let stepX = pushX * scale, stepY = pushY * scale;
    const length = Math.hypot(stepX, stepY);
    if (length > maxStep) { stepX *= maxStep / length; stepY *= maxStep / length; }
    unit.x = Math.max(minX + .05, Math.min(maxX + .95, unit.x + stepX));
    unit.y = Math.max(minY + .05, Math.min(maxY + .95, unit.y + stepY));
  }
}

export function stepCombat(state, dt) {
  tickFuses(state, dt);
  tickCharges(state, dt);
  tickDrawbridges(state, dt);
  tickHalfWalls(state, dt);
  tickWalkways(state, dt);
  tickGates(state, dt);
  tickArchers(state, dt);
  tickGarrison(state, dt);
  const investigations = investigationFrame(state);
  const z = state.zombie;
  let people = null;
  if (z.campaign === 'survival') {
    const travelers = [z.player, ...z.survivors.filter(group => group.state === 'following')];
    // Indoor zombies must also notice a soldier sweeping their storey or
    // civilians passing the stairs, even when the player is elsewhere.
    const indoor = [...travelers, ...z.archers, ...z.civilians.filter(c => !c.sheltered && nodeOf(c) >= 0)];
    people = { travelers, indoor };
  }
  for (const zombie of z.zombies) tickZombie(state, zombie, dt, investigations, people);
  if (people) {
    const fields = pursuitFields.get(flow(state));
    if (fields) for (const [goal, search] of fields) if (search.usedAt !== state.tick) fields.delete(goal);
  }
  trampleFarms(state, dt);
  tickFire(state, dt, damageZombie, destroyPiece);
  // After every death of the tick, so the fallen no longer push.
  tickStalemate(state);
  for (const gate of tickGatePressure(state, dt)) destroyWall(state, gate);
  separate(state, dt);
}
