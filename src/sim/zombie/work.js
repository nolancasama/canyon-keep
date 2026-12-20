import { CONFIG } from '../../config.js';
import { graph, friendlyGraph, route, doorNodes, keepRoofNodes, isGate } from './graph.js';
import { requestGateOpening, tickGates } from './gates.js';
import { terrainSize, rubbleAt, rubbleSpeedAt, clearRubbleTile, siteAt } from './terrain.js';
import { assignHomes, shelterTiles, civilianContact, standingHouseIds, nearestGround } from './civilians.js';

const rules = () => CONFIG.zombie.work;
const living = c => c.alive !== false;
export const workJob = c => c.job === 'clear' || c.job === 'salvage';
const fail = reason => ({ ok: false, reason });
const caches = new WeakMap();
const revision = state => `${state.zombie.structureRevision}:${state.zombie.rampRevision}:${state.zombie.rubbleRevision}`;
const point = (node, width, size) => ({ x: node % size % width + .5, y: Math.floor(node % size / width) + .5, layer: node >= size ? 1 : 0 });
const nodeOf = (c, width, size) => c.node ?? Math.floor(c.y) * width + Math.floor(c.x) + (c.layer === 1 ? size : 0);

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
  const tiles = candidates.filter(p => rubbleAt(state, p.y * width + p.x) && !siteAt(state, p.x, p.y)).map(p => p.y * width + p.x);
  return { ok: true, tiles, skipped: candidates.length - tiles.length };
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
  return !!path;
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
  if (w.revision !== revision(state)) setPath(state, c, w.goals, w.state, width, size);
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

function chooseJob(state, c, threats, width, height) {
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
    for (const key of Object.keys(state.zombie.clearance)) {
      const tile = Number(key);
      if (!occupiedTiles.has(tile)) add({ kind: 'clear', tile }, clearSpots(tile, width, height));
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
  setPath(state, c, shelterTiles(state, c.home), 'retreating', width, size);
}

export function startWork(state, { width, height } = terrainSize(state), { resetTotals = true } = {}) {
  const z = state.zombie, size = width * height;
  if (resetTotals) z.workTotals = { salvageDelivered: 0, rubbleCleared: 0, aftermathSalvage: 0, aftermathCleared: 0 };
  for (const c of z.civilians) if (living(c) && workJob(c)) {
    const load = c.work?.load ?? 0, warned = !resetTotals && c.work?.warned, home = shelterTiles(state, c.home)[0] ?? doorNodes().ground;
    Object.assign(c, point(home, width, size)); c.node = home; c.sheltered = false;
    if (resetTotals) c.contactSeconds = 0;
    delete c.evacuation;
    c.work = { state: 'walking', target: null, load, path: null, index: 1, safeFor: 0, gather: 0, warned };
  }
}

/** Siege and aftermath use this exact work loop. Preparation never advances it. */
export function stepWork(state, dt, { zombies = state.zombie.zombies, width, height } = {}) {
  if (!['siege', 'victory'].includes(state.phase)) return;
  ({ width, height } = { ...terrainSize(state), ...(width === undefined ? {} : { width }), ...(height === undefined ? {} : { height }) });
  const size = width * height, z = state.zombie, r = rules(), threats = zombies.filter(a => a.hp > 0 && !a.neutralised);
  let clearanceCount = Object.keys(z.clearance).length;
  z.workTotals ??= { salvageDelivered: 0, rubbleCleared: 0, aftermathSalvage: 0, aftermathCleared: 0 };
  for (const c of z.civilians) {
    if (!living(c) || !c.work) continue;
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
    }
    if (!c.sheltered && civilianContact(c, threats, dt, true)) { w.load = 0; w.target = null; continue; }
    const threatened = !c.sheltered && threats.some(a => (c.layer !== 1 || a.layer === 1) && near(a, c.x, c.y, r.threatRadius));
    if (w.state !== 'retreating' && (threatened || jobUnsafe(state, c, threats, width))) retreat(state, c, width, size);
    if (w.state === 'retreating') {
      if (walk(state, c, dt, width, size)) { c.sheltered = true; w.state = 'sheltered'; w.safeFor = 0; }
      continue;
    }
    if (w.state === 'sheltered') {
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
    const site = c.job === 'salvage' ? z.sites.find(s => s.id === c.site) : null;
    const noWork = c.job === 'clear' ? clearanceCount === 0 : !site || site.reserve <= 0;
    if (w.load >= r.load || noWork && w.load > 0) {
      w.target = null;
      if (!setPath(state, c, dropOffPoints(state), 'carrying', width, size)) { warnUnreachable(state, c); retreat(state, c, width, size); }
      continue;
    }
    if (noWork) {
      if (c.job === 'salvage') { c.job = 'idle'; c.site = null; }
      retreat(state, c, width, size); continue;
    }
    if (!w.target) {
      const choice = chooseJob(state, c, threats, width, height);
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
      w.gather += dt;
      while (w.gather + 1e-9 >= r.gatherSeconds && w.load < r.load && site.reserve > 0) {
        w.gather -= r.gatherSeconds; w.load++; site.reserve--;
      }
      if (site.reserve === 0) for (const worker of z.civilians) if (worker.job === 'salvage' && worker.site === site.id) { worker.job = 'idle'; worker.site = null; }
    }
  }
}

export function aftermathWork(state) {
  const z = state.zombie;
  if (state.phase !== 'victory' || z.aftermathWorked >= state.siegeIndex) return z.workTotals;
  z.aftermathWorked = state.siegeIndex;
  z.workTotals ??= { salvageDelivered: 0, rubbleCleared: 0, aftermathSalvage: 0, aftermathCleared: 0 };
  // Continue recovers every surviving carrier, including a worker whose site ran out.
  for (const c of z.civilians) if (living(c) && c.work) deliver(state, c);
  const before = { ...z.workTotals };
  if (z.civilians.some(c => living(c) && workJob(c))) {
    startWork(state, terrainSize(state), { resetTotals: false });
    // No zombies, so a coarser fixed step is exact enough and keeps Continue quick.
    const step = rules().aftermathDt ?? CONFIG.zombie.dt;
    for (let elapsed = 0; elapsed < rules().aftermathSeconds - 1e-9; elapsed += step) {
      const dt = Math.min(step, rules().aftermathSeconds - elapsed);
      tickGates(state, dt); stepWork(state, dt, { zombies: [] });
    }
  }
  for (const c of z.civilians) if (living(c) && c.work) deliver(state, c);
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
    if (!Number.isSafeInteger(s.id) || s.id < 1 || sites.has(s.id) || !['scrapyard', 'depot', 'factory', 'warehouse'].includes(s.variant) ||
        !Number.isInteger(s.x) || !Number.isInteger(s.y) || s.x < 0 || s.y < 0 || s.w !== 3 || s.h !== 3 || s.x + s.w > width || s.y + s.h > height ||
        s.slots !== CONFIG.zombie.sites.slots || !Number.isSafeInteger(s.reserve) || s.reserve < 0 || typeof s.discovered !== 'boolean' ||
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
