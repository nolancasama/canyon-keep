import { CONFIG } from '../../config.js';
import { graph, friendlyGraph, route, doorNodes, keepRoofNodes, isGate } from './graph.js';
import { requestGateOpening, tickGates } from './gates.js';
import { terrainSize, rubbleAt, rubbleSpeedAt, clearRubbleTile, siteAt, SITE_VARIANTS } from './terrain.js';
import { assignHomes, shelterTiles, civilianContact, standingHouseIds, nearestGround } from './civilians.js';
import { stepScent } from './scent.js';

const rules = () => CONFIG.zombie.work;
const living = c => c.alive !== false;
export const workJob = c => c.job === 'clear' || c.job === 'salvage';
const fail = reason => ({ ok: false, reason });
const caches = new WeakMap();
const revision = state => `${state.zombie.structureRevision}:${state.zombie.rampRevision}:${state.zombie.rubbleRevision}`;
const point = (node, width, size) => ({ x: node % size % width + .5, y: Math.floor(node % size / width) + .5, layer: node >= size ? 1 : 0 });
const nodeOf = (c, width, size) => c.node ?? Math.floor(c.y) * width + Math.floor(c.x) + (c.layer === 1 ? size : 0);

function salvageGatherSeconds(state, site) {
  const building = site.building == null ? null : state.zombie.structures.find(s => s.type === 'salvagebuilding' && s.building === site.building);
  if (!building) return rules().gatherSeconds;
  const condition = Math.max(0, Math.min(1, building.hp / building.maxHp)), floor = CONFIG.zombie.condition.gatherFloor;
  return rules().gatherSeconds / (floor + (1 - floor) * condition);
}

/** Same horizontal-then-vertical tile line as construction drags. */
export function previewClearance(state, { mode, from, to = from } = {}, dimensions = terrainSize(state)) {
  if (state.phase !== 'prep') return { ...fail('Preparation only'), tiles: [], skipped: 0 };
  const { width, height } = dimensions;
  const valid = p => p && Number.isInteger(p.x) && Number.isInteger(p.y) && p.x >= 0 && p.y >= 0 && p.x < width && p.y < height;
  if (!['tile', 'line', 'rect'].includes(mode) || !valid(from) || !valid(to)) return { ...fail('Choose map tiles'), tiles: [], skipped: 0 };
  const candidates = [];
  if (mode === 'rect') {
    for (let y = Math.min(from.y, to.y); y <= Math.max(from.y, to.y); y++)
      for (let x = Math.min(from.x, to.x); x <= Math.max(from.x, to.x); x++) candidates.push({ x, y });
  } else {
    let { x, y } = from; candidates.push({ x, y });
    if (mode === 'line') {
      while (x !== to.x) { x += Math.sign(to.x - x); candidates.push({ x, y }); }
      while (y !== to.y) { y += Math.sign(to.y - y); candidates.push({ x, y }); }
    }
  }
  // Undiscovered ground cannot be designated (SPEC §16.31): only explored tiles.
  const explored = tile => !state.zombie.fog || state.zombie.debug?.fogOff || state.zombie.fog.explored[tile];
  const tiles = candidates.filter(p => rubbleAt(state, p.y * width + p.x) && !siteAt(state, p.x, p.y) && !state.zombie.structures.some(s => s.x === p.x && s.y === p.y && (s.type === 'stairs' || s.type === 'highstairs')) && explored(p.y * width + p.x)).map(p => p.y * width + p.x);
  const fresh = tiles.filter(tile => !Object.hasOwn(state.zombie.clearance, tile)).length;
  return { ok: true, tiles, skipped: candidates.length - tiles.length, fresh, yield: tiles.length * CONFIG.zombie.rubbleSalvage };
}

export function designateClearance(state, input) {
  const result = previewClearance(state, input);
  if (!result.ok) return result;
  for (const tile of result.tiles) state.zombie.clearance[tile] ??= 0;
  assignHomes(state);
  return result;
}
export function cancelClearance(state, input) {
  const result = previewClearance(state, input);
  if (!result.ok) return result;
  for (const tile of result.tiles) delete state.zombie.clearance[tile];
  assignHomes(state);
  return result;
}
export function setClearCrew(state, n) {
  if (state.phase !== 'prep') return fail('Preparation only');
  if (!Number.isSafeInteger(n) || n < 0 || n > state.zombie.civilians.filter(living).length) return fail('Choose a valid crew size');
  state.zombie.clearCrew = n; assignHomes(state); return { ok: true, count: n };
}
export function setSiteTarget(state, id, n) {
  if (state.phase !== 'prep') return fail('Preparation only');
  const site = state.zombie.sites.find(s => s.id === id);
  if (!site?.discovered || !Number.isSafeInteger(n) || n < 0 || n > site.slots) return fail('Choose a discovered site and valid crew size');
  site.target = n; assignHomes(state); return { ok: true, count: n };
}
export function discoverSite(state, id) {
  const site = state.zombie.sites.find(s => s.id === id);
  if (!site) return fail('Choose a salvage site');
  site.discovered = true;
  if (state.phase === 'prep') assignHomes(state);
  return { ok: true };
}

/** Drop-offs are graph nodes, rather than a distance/radius around the keep. */
export function dropOffPoints(state) {
  return state.zombie.dropOffPoints ?? [doorNodes().ground, ...keepRoofNodes(state)];
}

function cachedRoute(state, start, goals) {
  const nav = graph(state);
  let cache = caches.get(nav);
  if (!cache) { cache = new Map(); caches.set(nav, cache); }
  const key = `${start}:${goals.join(',')}`;
  if (!cache.has(key)) cache.set(key, goals.length ? route(state, start, goals) : null);
  return cache.get(key);
}

function warnUnreachable(state, c) {
  if (c.work.warned) return;
  c.work.warned = true;
  const command = state.zombie.command;
  if (!command) return;
  const entry = { time: state.time, group: null, kind: 'alarm', text: `Civilian ${c.id} cannot reach work` };
  command.log.push(entry); command.feed.push({ ...entry, count: 1 });
  if (command.log.length > 200) command.log.splice(0, command.log.length - 200);
  if (command.feed.length > 20) command.feed.splice(0, command.feed.length - 20);
}

function setPath(state, c, goals, status, width, size) {
  const w = c.work, path = cachedRoute(state, nodeOf(c, width, size), goals);
  w.path = path; w.index = 1; w.transition = null; w.revision = revision(state); w.state = status; w.goals = goals;
  if (path && (status === 'retreating' || status === 'evacuating')) delete w.cutOffCause;
  return !!path;
}

function shelterCutOff(state, c) {
  const w = c.work, cause = String(c.home);
  w.state = 'blocked'; w.blockedRevision = revision(state);
  if (w.cutOffCause === cause) return;
  w.cutOffCause = cause;
  const command = state.zombie.command;
  if (!command) return;
  const entry = { time: state.time, group: null, kind: 'alarm', text: `Civilian ${c.id} cannot reach shelter` };
  command.log.push(entry); command.feed.push({ ...entry, count: 1 });
  if (command.log.length > 200) command.log.splice(0, command.log.length - 200);
  if (command.feed.length > 20) command.feed.splice(0, command.feed.length - 20);
}

function deliver(state, c) {
  const w = c.work;
  state.salvage += w.load;
  state.zombie.workTotals.salvageDelivered += w.load;
  w.load = 0;
}

/** No searches while following a valid cached route; timed graph edges retain their cost. */
function walk(state, c, dt, width, size) {
  const w = c.work;
  if (w.revision !== revision(state)) {
    // Gates toggling or rubble clearing bump the revision often; a step in
    // progress keeps its elapsed time when the new route takes the same step.
    const next = w.path?.[w.index], transition = w.transition;
    setPath(state, c, w.goals, w.state, width, size);
    if (transition != null && w.path?.[w.index] === next) w.transition = transition;
  }
  let seconds = dt;
  while (w.path && w.index < w.path.length && seconds > 1e-9) {
    const from = w.path[w.index - 1], next = w.path[w.index], target = point(next, width, size);
    const gate = next < size ? graph(state).walls[next] : null;
    if (isGate(gate) && gate.mode === 'auto' && !gate.open) { requestGateOpening(state, gate); return false; }
    const edge = friendlyGraph(graph(state)).adj[from]?.find(e => e.node === next);
    if (!edge) { w.path = null; return false; }
    if (edge.seconds != null) {
      w.transition ??= edge.seconds + (edge.walk ?? 0) / CONFIG.zombie.civilians.speed + (edge.gateWaitSeconds ?? 0);
      const elapsed = Math.min(seconds, w.transition); w.transition -= elapsed; seconds -= elapsed;
      if (w.transition > 1e-9) return false;
      Object.assign(c, target); c.node = next; w.index++; w.transition = null;
      continue;
    }
    const speed = CONFIG.zombie.civilians.speed * (c.layer === 1 ? 1 : rubbleSpeedAt(state, c.x, c.y)) / (edge.movementCost ?? edge.cost);
    const dx = target.x - c.x, dy = target.y - c.y, length = Math.hypot(dx, dy), elapsed = length / speed;
    if (elapsed <= seconds + 1e-9) { Object.assign(c, target); c.node = next; seconds -= elapsed; w.index++; }
    else { c.x += dx / length * speed * seconds; c.y += dy / length * speed * seconds; seconds = 0; }
  }
  return !!w.path && w.index >= w.path.length;
}

const near = (z, x, y, radius) => (z.x - x) ** 2 + (z.y - y) ** 2 <= radius ** 2;
function unsafe(target, threats, width) {
  if (!target) return false;
  const site = target.site;
  const x = target.tile % width + .5, y = Math.floor(target.tile / width) + .5;
  return threats.some(z => z.layer !== 1 && (site
    ? near(z, Math.max(site.x + .5, Math.min(site.x + site.w - .5, z.x)), Math.max(site.y + .5, Math.min(site.y + site.h - .5, z.y)), rules().dangerRadius)
    : near(z, x, y, rules().dangerRadius)));
}

function jobUnsafe(state, c, threats, width) {
  if (!threats.length) return false;
  if (c.work.target) return unsafe(c.work.target, threats, width);
  if (c.job === 'salvage') {
    const site = state.zombie.sites.find(s => s.id === c.site);
    return site ? unsafe({ site }, threats, width) : false;
  }
  const tiles = Object.keys(state.zombie.clearance);
  return tiles.length > 0 && tiles.every(tile => unsafe({ tile: Number(tile) }, threats, width));
}

function clearSpots(tile, width, height) {
  const x = tile % width, y = Math.floor(tile / width), spots = [tile];
  if (x > 0) spots.push(tile - 1);
  if (x < width - 1) spots.push(tile + 1);
  if (y > 0) spots.push(tile - width);
  if (y < height - 1) spots.push(tile + width);
  return spots;
}
function siteSpots(site, width, height) {
  const spots = [];
  for (let y = Math.max(0, site.y - 1); y < Math.min(height, site.y + site.h + 1); y++)
    for (let x = Math.max(0, site.x - 1); x < Math.min(width, site.x + site.w + 1); x++)
      if (x >= site.x && x < site.x + site.w || y >= site.y && y < site.y + site.h) spots.push(y * width + x);
  return spots;
}

function chooseJob(state, c, threats, width, height, onlyTile = null) {
  const size = width * height, occupiedTiles = new Set(), occupiedSpots = new Set(), goals = new Map();
  for (const other of state.zombie.civilians) if (other !== c && living(other) && other.work?.target && !['sheltered', 'retreating', 'carrying'].includes(other.work.state)) {
    if (other.work.target.kind === 'clear') occupiedTiles.add(other.work.target.tile);
    occupiedSpots.add(other.work.target.spot);
  }
  const nav = friendlyGraph(graph(state));
  const add = (target, spots) => {
    if (unsafe(target, threats, width)) return;
    for (const spot of spots) if (nav.walk[spot] && !occupiedSpots.has(spot) && !goals.has(spot)) goals.set(spot, { ...target, spot });
  };
  if (c.job === 'clear') {
    for (const key of onlyTile === null ? Object.keys(state.zombie.clearance) : [String(onlyTile)]) {
      const tile = Number(key);
      if (onlyTile !== null || !occupiedTiles.has(tile)) add({ kind: 'clear', tile }, clearSpots(tile, width, height));
    }
  } else if (c.job === 'salvage') {
    const site = state.zombie.sites.find(s => s.id === c.site && s.discovered && s.reserve > 0);
    if (site) add({ kind: 'salvage', site }, siteSpots(site, width, height));
  }
  const path = cachedRoute(state, nodeOf(c, width, size), [...goals.keys()]);
  if (!path) return { target: null, unreachable: goals.size > 0 };
  return { target: goals.get(path.at(-1)), path };
}

function retreat(state, c, width, size) {
  c.sheltered = false; c.work.safeFor = 0;
  if (!setPath(state, c, shelterTiles(state, c.home), 'retreating', width, size)) shelterCutOff(state, c);
}

/**
 * Siege start and the aftermath shift. `fromPrep` (siege start after an active
 * preparation) keeps everyone where the preparation left them; otherwise
 * workers set out from home. Manually ordered civilians keep working bodies.
 */
export function startWork(state, { width, height } = terrainSize(state), { resetTotals = true, fromPrep = false } = {}) {
  const z = state.zombie, size = width * height;
  if (resetTotals) z.workTotals = { salvageDelivered: 0, rubbleCleared: 0, aftermathSalvage: 0, aftermathCleared: 0 };
  for (const c of z.civilians) if (living(c) && (workJob(c) || c.order)) {
    const load = (c.work?.load ?? 0) + takeCarry(c), warned = !resetTotals && c.work?.warned, home = shelterTiles(state, c.home)[0] ?? doorNodes().ground;
    if (!(fromPrep && Number.isFinite(c.x))) { Object.assign(c, point(home, width, size)); c.node = home; c.sheltered = false; }
    if (resetTotals) c.contactSeconds = 0;
    delete c.evacuation;
    c.work = { state: 'walking', target: null, load, path: null, index: 1, safeFor: 0, gather: 0, warned };
    if (c.sheltered) c.work.state = 'sheltered';
  }
}
const takeCarry = c => { const carry = c.carry ?? 0; delete c.carry; return carry; };

/** Active preparation gives every living civilian a body, starting at home. */
export function startPrepWork(state, { width, height } = terrainSize(state)) {
  const size = width * height;
  for (const c of state.zombie.civilians) if (living(c) && !c.work) {
    if (!Number.isFinite(c.x) || !Number.isFinite(c.y)) {
      const home = shelterTiles(state, c.home)[0] ?? doorNodes().ground;
      Object.assign(c, point(home, width, size)); c.node = home; c.sheltered = false;
    }
    c.contactSeconds ??= 0;
    delete c.evacuation;
    c.work = { state: c.sheltered ? 'sheltered' : state.phase === 'victory' ? 'evacuating' : 'walking', target: null, load: takeCarry(c), path: null, index: 1, safeFor: 0, gather: 0, warned: false };
  }
}

/** Send every civilian home from their current position, retaining assignments and loads. */
export function startSiegeEvacuation(state) {
  const { width, height } = terrainSize(state), size = width * height;
  state.zombie.workTotals = { salvageDelivered: 0, rubbleCleared: 0, aftermathSalvage: 0, aftermathCleared: 0 };
  for (const c of state.zombie.civilians) if (living(c)) {
    if (!Number.isFinite(c.x) || !Number.isFinite(c.y)) {
      const home = shelterTiles(state, c.home)[0] ?? doorNodes().ground;
      Object.assign(c, point(home, width, size)); c.node = home;
    }
    c.work ??= { load: 0, warned: false };
    c.work.load = (c.work.load ?? 0) + takeCarry(c);
    c.work.target = null; c.work.safeFor = 0; c.work.gather ??= 0;
    c.contactSeconds = 0;
    delete c.evacuation;
    if (c.sheltered) { c.work.state = 'sheltered'; c.work.path = null; }
    else if (!setPath(state, c, shelterTiles(state, c.home), 'evacuating', width, size)) shelterCutOff(state, c);
  }
}

// Where a farmer or idle civilian rests while preparation runs: in its own
// field, or outside its home. Never hidden, so it can be selected.
function restGoals(state, c, width) {
  if (c.job === 'farm') {
    const tiles = state.zombie.structures.filter(s => s.type === 'farm' && s.building === c.site && !s.destroyed && s.hp > 0).map(s => s.y * width + s.x);
    if (tiles.length) return tiles;
  }
  return shelterTiles(state, c.home).length ? shelterTiles(state, c.home) : [doorNodes().ground];
}

/**
 * Active preparation, siege and aftermath use this exact work loop. Returns
 * whether any civilian's job changed (an exhausted site, a finished order),
 * so preparation can re-run automatic staffing.
 */
export function stepWork(state, dt, { zombies = state.zombie.zombies, width, height } = {}) {
  if (!['prep', 'siege', 'victory'].includes(state.phase)) return false;
  let jobsChanged = false;
  ({ width, height } = { ...terrainSize(state), ...(width === undefined ? {} : { width }), ...(height === undefined ? {} : { height }) });
  const size = width * height, z = state.zombie, r = rules(), threats = zombies.filter(a => a.hp > 0 && !a.neutralised);
  let clearanceCount = Object.keys(z.clearance).length;
  z.workTotals ??= { salvageDelivered: 0, rubbleCleared: 0, aftermathSalvage: 0, aftermathCleared: 0 };
  for (const c of z.civilians) {
    if (!living(c)) continue;
    // Older mid-siege saves may still contain the former evacuation runtime.
    if (state.phase === 'siege' && !c.work) {
      c.work = { load: takeCarry(c), target: null, safeFor: 0, gather: 0, warned: false, state: c.sheltered ? 'sheltered' : 'blocked' };
      delete c.evacuation;
    }
    if (!c.work) continue;
    const w = c.work;
    if (w.target?.kind === 'clear' && !Object.hasOwn(z.clearance, w.target.tile)) { w.target = null; w.path = null; }
    if (w.revision !== revision(state) && c.layer === 1) {
      const nav = graph(state), tile = nodeOf(c, width, size) % size;
      if (!nav.decks[tile] && !nav.roof[tile]) {
        const ground = nav.walk[tile] ? tile : nearestGround(state, c.x, c.y);
        Object.assign(c, point(ground, width, size)); c.node = ground;
      }
    }
    if (c.home !== 'keep' && !standingHouseIds(state).has(c.home)) {
      c.home = 'keep';
      if (c.sheltered) {
        const start = nearestGround(state, c.x, c.y);
        Object.assign(c, point(start, width, size)); c.node = start;
        retreat(state, c, width, size);
      }
      else if (state.phase === 'siege') w.state = 'walking';
    }
    if (!c.sheltered && civilianContact(c, threats, dt, true)) { w.load = 0; w.target = null; continue; }
    if (state.phase === 'siege') {
      if (c.sheltered) { w.state = 'sheltered'; continue; }
      if (!['evacuating', 'blocked'].includes(w.state) || w.state === 'blocked' && w.revision !== revision(state)) {
        if (!setPath(state, c, shelterTiles(state, c.home), 'evacuating', width, size)) shelterCutOff(state, c);
      }
      if (w.state === 'evacuating') {
        if (walk(state, c, dt, width, size)) { c.sheltered = true; w.state = 'sheltered'; }
        else if (!w.path) shelterCutOff(state, c);
      }
      continue;
    }
    if (state.phase === 'victory') {
      const invalidFarm = c.job === 'farm' && !z.structures.some(s => s.type === 'farm' && s.building === c.site && !s.destroyed && s.hp > 0);
      const invalidSite = c.job === 'salvage' && !z.sites.some(s => s.id === c.site && s.discovered && s.reserve > 0);
      const invalidClear = c.job === 'clear' && (c.order?.kind === 'clear' ? !Object.hasOwn(z.clearance, c.order.tile) : clearanceCount === 0);
      if (invalidFarm || invalidSite || invalidClear) {
        if (c.order?.kind === 'clear' || c.order?.kind === 'salvage') delete c.order;
        c.job = 'idle'; c.site = null; w.target = null; jobsChanged = true;
      }
    }
    if (w.state === 'evacuating' || w.state === 'blocked' && w.goals && state.phase === 'victory') {
      w.state = 'walking'; w.path = null; w.target = null; c.sheltered = false;
      if (w.load > 0) setPath(state, c, dropOffPoints(state), 'carrying', width, size);
    }
    if (state.phase === 'victory' && w.state === 'sheltered' && c.order?.kind !== 'shelter') {
      w.state = 'walking'; w.path = null; w.target = null; c.sheltered = false;
      if (w.load > 0) setPath(state, c, dropOffPoints(state), 'carrying', width, size);
    }
    const threatened = !c.sheltered && threats.some(a => (c.layer !== 1 || a.layer === 1) && near(a, c.x, c.y, r.threatRadius));
    if (w.state !== 'retreating' && (threatened || jobUnsafe(state, c, threats, width))) retreat(state, c, width, size);
    if (w.state === 'retreating') {
      if (walk(state, c, dt, width, size)) { c.sheltered = true; w.state = 'sheltered'; w.safeFor = 0; }
      else if (!w.path) shelterCutOff(state, c);
      continue;
    }
    if (w.state === 'blocked' && w.cutOffCause) {
      if (w.blockedRevision !== revision(state) || w.cutOffCause !== String(c.home)) retreat(state, c, width, size);
      continue;
    }
    if (w.state === 'sheltered') {
      // Return to Shelter holds them indoors until the order is lifted.
      if (c.order?.kind === 'shelter') continue;
      if (jobUnsafe(state, c, threats, width)) { w.safeFor = 0; continue; }
      w.safeFor += dt;
      if (w.safeFor + 1e-9 < r.resumeSeconds) continue;
      if (w.blockedRevision === revision(state)) continue;
      w.state = 'walking'; w.target = null; c.sheltered = false;
    }
    if (w.state === 'carrying') {
      if (walk(state, c, dt, width, size)) { deliver(state, c); w.state = 'walking'; w.target = null; w.path = null; }
      else if (!w.path) { warnUnreachable(state, c); retreat(state, c, width, size); }
      continue;
    }
    // Manual orders (SPEC §16.31). Danger and retreat above still apply.
    const order = c.order;
    if (order?.kind === 'shelter') { retreat(state, c, width, size); continue; }
    if (order?.kind === 'move') {
      const rev = revision(state);
      if (nodeOf(c, width, size) === order.node && !w.transition) { w.state = 'holding'; w.path = null; continue; }
      if (w.state === 'blocked' && w.blockedRevision === rev) continue;
      if (w.state !== 'moving' || !w.path) {
        if (!setPath(state, c, [order.node], 'moving', width, size)) { w.state = 'blocked'; w.blockedRevision = rev; continue; }
      }
      if (walk(state, c, dt, width, size)) { w.state = 'holding'; w.path = null; }
      else if (!w.path) { w.state = 'blocked'; w.blockedRevision = rev; }
      continue;
    }
    if (order?.kind === 'clear' && !Object.hasOwn(z.clearance, order.tile)) {
      delete c.order; jobsChanged = true;
      if (w.target?.kind === 'clear') { w.target = null; w.path = null; }
    }
    if (order?.kind === 'salvage' && (c.job !== 'salvage' || c.site !== order.site)) { delete c.order; jobsChanged = true; }
    if (!workJob(c)) {
      // Preparation only: farmers stand in their field, the idle outside
      // home. Anything carried is delivered first.
      if (w.load > 0) { w.target = null; if (!setPath(state, c, dropOffPoints(state), 'carrying', width, size)) { warnUnreachable(state, c); retreat(state, c, width, size); } continue; }
      const rest = c.job === 'farm' ? 'farming' : 'idle', rev = revision(state), goals = restGoals(state, c, width);
      if ((w.state === rest || w.state === 'blocked') && w.blockedRevision === rev) continue;
      if (goals.includes(nodeOf(c, width, size)) && !w.transition) { w.state = rest; w.blockedRevision = rev; w.path = null; continue; }
      if (w.state !== 'commuting' || !w.path) {
        if (!setPath(state, c, goals, 'commuting', width, size)) { w.state = 'blocked'; w.blockedRevision = rev; continue; }
      }
      if (walk(state, c, dt, width, size)) { w.state = rest; w.blockedRevision = rev; w.path = null; }
      else if (!w.path) { w.state = 'blocked'; w.blockedRevision = rev; }
      continue;
    }
    const site = c.job === 'salvage' ? z.sites.find(s => s.id === c.site) : null;
    const noWork = c.job === 'clear' ? clearanceCount === 0 : !site || site.reserve <= 0;
    if (w.load >= r.load || noWork && w.load > 0) {
      w.target = null;
      if (!setPath(state, c, dropOffPoints(state), 'carrying', width, size)) { warnUnreachable(state, c); retreat(state, c, width, size); }
      continue;
    }
    if (noWork) {
      if (c.job === 'salvage') { c.job = 'idle'; c.site = null; jobsChanged = true; }
      retreat(state, c, width, size); continue;
    }
    const orderedTile = c.order?.kind === 'clear' ? c.order.tile : null;
    if (orderedTile !== null && w.target && w.target.tile !== orderedTile) { w.target = null; w.path = null; w.state = 'walking'; }
    if (!w.target) {
      const choice = chooseJob(state, c, threats, width, height, orderedTile);
      if (!choice.target) {
        if (choice.unreachable) { warnUnreachable(state, c); w.blockedRevision = revision(state); }
        retreat(state, c, width, size); continue;
      }
      w.target = choice.target; w.path = choice.path; w.index = 1; w.transition = null; w.revision = revision(state); w.goals = [choice.path.at(-1)];
      w.state = 'walking'; w.gather = 0;
    }
    if (w.state === 'walking') {
      if (walk(state, c, dt, width, size)) w.state = 'working';
      else if (!w.path) { warnUnreachable(state, c); w.blockedRevision = revision(state); retreat(state, c, width, size); }
      continue;
    }
    if (w.target.kind === 'clear') {
      const tile = w.target.tile;
      // Leave room for the indivisible per-tile rubble payment.
      if (w.load + CONFIG.zombie.rubbleSalvage > r.load) { w.target = null; setPath(state, c, dropOffPoints(state), 'carrying', width, size); continue; }
      z.clearance[tile] = Math.min(1, z.clearance[tile] + dt / r.clearSeconds);
      if (z.clearance[tile] >= 1 - 1e-9) {
        if (clearRubbleTile(state, tile % width, Math.floor(tile / width))) { w.load += CONFIG.zombie.rubbleSalvage; z.workTotals.rubbleCleared++; }
        delete z.clearance[tile]; clearanceCount--; w.target = null; w.path = null; w.state = 'walking';
      }
    } else {
      const gatherSeconds = salvageGatherSeconds(state, site);
      w.gather += dt;
      while (w.gather + 1e-9 >= gatherSeconds && w.load < r.load && site.reserve > 0) {
        const amount = Math.min(1, r.load - w.load, site.reserve);
        w.gather -= gatherSeconds; w.load += amount; site.reserve -= amount;
      }
      if (site.reserve === 0) for (const worker of z.civilians) if (worker.job === 'salvage' && worker.site === site.id) { worker.job = 'idle'; worker.site = null; jobsChanged = true; }
    }
  }
  return jobsChanged;
}

/**
 * Manual civilian orders (SPEC §16.31), in preparation or battle:
 * {kind:'move',x,y,layer} · {kind:'clear',x,y} · {kind:'salvage',site} ·
 * {kind:'shelter'} · {kind:'auto'} (resume automatic work). Move and shelter
 * leave the civilian idle and out of automatic staffing; clear and salvage
 * set the job and pin it. Carried salvage stays carried and is delivered.
 */
export function orderCivilian(state, id, order = {}) {
  if (state.phase === 'siege') return fail('Civilians shelter during the siege');
  if (!['prep', 'siege'].includes(state.phase)) return fail('Preparation or battle only');
  const z = state.zombie, c = z.civilians.find(p => p.id === id && living(p));
  if (!c) return fail('Choose a living civilian');
  const { width, height } = terrainSize(state), size = width * height, inside = (x, y) => Number.isInteger(x) && Number.isInteger(y) && x >= 0 && y >= 0 && x < width && y < height;
  const restaff = () => { if (state.phase === 'prep') assignHomes(state); };
  // A battle evacuee takes orders from where it stands (or its shelter).
  if (state.phase === 'siege' && !c.work && order.kind !== 'auto') {
    const start = Number.isFinite(c.x) ? Math.floor(c.y) * width + Math.floor(c.x) : shelterTiles(state, c.home)[0] ?? doorNodes().ground;
    Object.assign(c, point(start, width, size)); c.node = start; delete c.evacuation;
    c.work = { state: c.sheltered ? 'sheltered' : 'walking', target: null, load: 0, path: null, index: 1, safeFor: 0, gather: 0, warned: false };
  }
  const fresh = () => { if (c.work) { c.work.target = null; c.work.path = null; delete c.work.cutOffCause; if (c.work.state !== 'retreating' && c.work.state !== 'sheltered') c.work.state = 'walking'; } };
  switch (order.kind) {
    case 'auto': {
      if (!c.order) return { ok: true, id, kind: 'auto' };
      const wasShelter = c.order.kind === 'shelter';
      delete c.order; fresh();
      if (wasShelter && c.work?.state === 'sheltered') c.work.safeFor = rules().resumeSeconds;
      restaff(); return { ok: true, id, kind: 'auto' };
    }
    case 'shelter':
      c.order = { kind: 'shelter' }; if (workJob(c)) { c.job = 'idle'; c.site = null; } fresh(); restaff();
      return { ok: true, id, kind: 'shelter' };
    case 'move': {
      const layer = order.layer === 1 ? 1 : 0;
      if (!inside(order.x, order.y)) return fail('Choose a map tile');
      const node = layer * size + order.y * width + order.x, nav = friendlyGraph(graph(state));
      if (layer === 0 ? !nav.walk[node] : !nav.decks[node - size] && !nav.roof[node - size]) return fail('Civilians can only go to open ground, walkways and roofs');
      const from = c.work ? nodeOf(c, width, size) : doorNodes().ground;
      if (from !== node && !route(state, from, [node])) return fail('No route there');
      c.order = { kind: 'move', node }; if (c.job !== 'idle') { c.job = 'idle'; c.site = null; }
      fresh(); restaff(); return { ok: true, id, kind: 'move', node };
    }
    case 'clear': {
      if (!inside(order.x, order.y)) return fail('Choose a map tile');
      const tile = order.y * width + order.x;
      if (!Object.hasOwn(z.clearance, tile)) {
        const designated = designateClearance(state, { mode: 'tile', from: { x: order.x, y: order.y } });
        if (!designated.ok || !designated.tiles.includes(tile)) return fail('Choose discovered rubble outside a salvage site');
      }
      c.order = { kind: 'clear', tile }; c.job = 'clear'; c.site = null;
      fresh(); restaff(); return { ok: true, id, kind: 'clear', tile };
    }
    case 'salvage': {
      const site = z.sites.find(s => s.id === order.site);
      if (!site?.discovered || site.reserve <= 0) return fail('Choose a discovered site with salvage left');
      const pinned = z.civilians.filter(p => p !== c && living(p) && p.order?.kind === 'salvage' && p.order.site === site.id).length;
      if (pinned >= site.slots) return fail('Every worker slot there is taken by ordered civilians');
      c.order = { kind: 'salvage', site: site.id }; c.job = 'salvage'; c.site = site.id;
      fresh(); restaff();
      // In battle there is no restaffing: keep within the site's slots.
      const crew = z.civilians.filter(p => living(p) && p.job === 'salvage' && p.site === site.id);
      for (const extra of crew.filter(p => !p.order).slice(Math.max(0, site.slots - crew.filter(p => p.order).length))) { extra.job = 'idle'; extra.site = null; }
      return { ok: true, id, kind: 'salvage', site: site.id };
    }
    default: return fail('Unknown civilian order');
  }
}

/** One civilian's work state for the selection panel. */
export function civilianInfo(state, id) {
  const z = state.zombie, c = z.civilians.find(p => p.id === id && living(p));
  if (!c) return null;
  const w = c.work, { width } = terrainSize(state), size = width * width;
  const tileXY = tile => tile == null ? null : { x: tile % size % width, y: Math.floor(tile % size / width), layer: tile >= size ? 1 : 0 };
  const site = c.job === 'salvage' ? z.sites.find(s => s.id === c.site) : null;
  const occupation = c.job === 'farm' ? 'Farmer' : c.job === 'clear' ? 'Rubble clearer' : c.job === 'salvage' ? 'Salvager' : 'Idle';
  const task = c.order ? { move: 'Ordered: move', clear: 'Ordered: clear rubble', salvage: 'Ordered: gather salvage', shelter: 'Ordered: shelter' }[c.order.kind]
    : w?.target?.kind === 'clear' ? 'Clearing rubble' : w?.target?.kind === 'salvage' ? `Gathering at ${site?.variant ?? 'site'}` : c.job === 'farm' ? 'Tending the farm' : c.job === 'idle' ? 'Waiting at home' : 'Looking for work';
  const raw = c.sheltered ? 'sheltered' : w?.state ?? (c.evacuation ? (c.evacuation.blocked ? 'blocked' : 'retreating') : 'idle');
  const status = !c.sheltered && (w?.state === 'blocked' && w.cutOffCause || c.evacuation?.blocked) ? 'cut off' : state.phase === 'siege' ? (c.sheltered ? 'sheltered' : raw === 'blocked' ? 'blocked' : 'evacuating') : ({ walking: 'moving', commuting: 'moving', moving: 'moving', carrying: 'delivering', working: 'working', farming: 'working', holding: 'holding', idle: 'idle', retreating: 'retreating', sheltered: 'sheltered', blocked: 'blocked' }[raw] ?? raw);
  const destination = w?.path?.length ? tileXY(w.path.at(-1)) : c.order?.kind === 'move' ? tileXY(c.order.node) : w?.target ? tileXY(w.target.spot) : null;
  const exposure = Math.min(1, (c.contactSeconds ?? 0) / CONFIG.zombie.civilians.contactSeconds);
  return { id: c.id, name: `Civilian #${c.id}`, health: 1 - exposure, job: c.job, site: c.site, occupation, task, status, destination,
    carried: (w?.load ?? 0) + (c.carry ?? 0), capacity: rules().load, order: c.order ? { ...c.order } : null, manual: !!c.order,
    x: c.x ?? null, y: c.y ?? null, layer: c.layer ?? 0, warned: !!w?.warned };
}

export function aftermathWork(state) {
  const z = state.zombie;
  if (state.phase !== 'victory' || z.aftermathWorked >= state.siegeIndex) return z.workTotals;
  z.aftermathWorked = state.siegeIndex;
  z.workTotals ??= { salvageDelivered: 0, rubbleCleared: 0, aftermathSalvage: 0, aftermathCleared: 0 };
  startPrepWork(state);
  const before = { ...z.workTotals };
  if (z.civilians.some(c => living(c) && c.work)) {
    // No zombies, so a coarser fixed step is exact enough and keeps Continue quick.
    const step = rules().aftermathDt ?? CONFIG.zombie.dt;
    for (let elapsed = 0; elapsed < rules().aftermathSeconds - 1e-9; elapsed += step) {
      const dt = Math.min(step, rules().aftermathSeconds - elapsed);
      tickGates(state, dt); stepWork(state, dt, { zombies: [] }); stepScent(state, dt);
    }
  } else stepScent(state, rules().aftermathSeconds);
  z.workTotals.aftermathSalvage = z.workTotals.salvageDelivered - before.salvageDelivered;
  z.workTotals.aftermathCleared = z.workTotals.rubbleCleared - before.rubbleCleared;
  if (state.results) Object.assign(state.results, z.workTotals, { salvageAfter: state.salvage + state.results.salvagePayout });
  return { ...z.workTotals };
}

export function instantClearDesignated(state) {
  const { width } = terrainSize(state); let cleared = 0;
  for (const key of Object.keys(state.zombie.clearance)) {
    const tile = Number(key);
    if (clearRubbleTile(state, tile % width, Math.floor(tile / width))) cleared++;
    delete state.zombie.clearance[tile];
  }
  const salvage = cleared * CONFIG.zombie.rubbleSalvage;
  if (state.zombie.debug?.unlimitedSalvage) state.zombie.debug.salvage += salvage;
  else state.salvage += salvage;
  if (state.phase === 'prep') assignHomes(state);
  return { ok: true, cleared, salvage };
}
export function workInfo(state) {
  return { workers: state.zombie.civilians.filter(living).filter(c => workJob(c) || c.work).map(c => ({
    id: c.id, job: c.job, target: c.work?.target?.kind === 'clear' ? c.work.target.tile : c.work?.target?.site?.id ?? c.site,
    state: c.work?.state ?? 'sheltered', load: c.work?.load ?? 0,
  })), clearance: { ...state.zombie.clearance } };
}

export function validateWork(state) {
  const z = state.zombie, { width, height } = terrainSize(state), sites = new Set(), tiles = new Set();
  if (!z.clearance || Object.getPrototypeOf(z.clearance) !== Object.prototype || !Number.isSafeInteger(z.clearCrew) || z.clearCrew < 0 || !Array.isArray(z.sites) ||
      !Number.isSafeInteger(z.aftermathWorked) || z.aftermathWorked < 0 || z.aftermathWorked > z.survived) throw new Error('Invalid civilian work');
  for (const s of z.sites) {
    if (s.building !== undefined && s.building !== null && !z.structures.some(p => p.type === 'salvagebuilding' && p.building === s.building && p.site === s.id)) throw new Error('Invalid salvage building');
    if (!Number.isSafeInteger(s.id) || s.id < 1 || sites.has(s.id) || !SITE_VARIANTS.includes(s.variant) ||
        !Number.isInteger(s.x) || !Number.isInteger(s.y) || s.x < 0 || s.y < 0 || s.w !== 3 || s.h !== 3 || s.x + s.w > width || s.y + s.h > height ||
        s.slots !== CONFIG.zombie.sites.slots || !Number.isFinite(s.reserve) || s.reserve < 0 ||
        s.startingReserve !== undefined && (!Number.isFinite(s.startingReserve) || s.startingReserve < 0 || s.reserve > s.startingReserve) || typeof s.discovered !== 'boolean' ||
        !Number.isSafeInteger(s.target) || s.target < 0 || s.target > s.slots || !s.discovered && s.target !== 0) throw new Error('Invalid salvage site');
    sites.add(s.id);
    for (let y = s.y; y < s.y + s.h; y++) for (let x = s.x; x < s.x + s.w; x++) {
      const tile = y * width + x;
      if (tiles.has(tile) || !rubbleAt(state, tile)) throw new Error('Invalid salvage site terrain');
      tiles.add(tile);
    }
  }
  for (const [key, progress] of Object.entries(z.clearance)) {
    const tile = Number(key);
    if (!Number.isSafeInteger(tile) || String(tile) !== key || tile < 0 || tile >= width * height || !rubbleAt(state, tile) || tiles.has(tile) || !Number.isFinite(progress) || progress < 0 || progress > 1) throw new Error('Invalid clearance designation');
  }
}
