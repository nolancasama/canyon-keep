import { CONFIG } from '../../config.js';
import { W, N, doorNodes, centerOf, graph, friendlyGraph, route, nodeCount, nodeAt } from './graph.js';
import { buildings, buildingPieces, standing } from './buildings.js';
import { logistics, buildingAccess } from './logistics.js';
import { rubbleSpeedAt } from './terrain.js';
import { houseHousing } from './economy.js';

const rules = () => CONFIG.zombie.civilians;
const living = c => c.alive !== false;
const byId = (a, b) => a.id - b.id;
const tileOf = p => p.y * W + p.x;
const routeCaches = new WeakMap();
const houseCaches = new WeakMap();
const runtimeFields = ['x', 'y', 'layer', 'node', 'sheltered', 'contactSeconds', 'evacuation', 'work'];

function neighbours(tile) {
  const x = tile % W, y = Math.floor(tile / W), result = [];
  if (x < W - 1) result.push(tile + 1);
  if (y < W - 1) result.push(tile + W);
  if (x > 0) result.push(tile - 1);
  if (y > 0) result.push(tile - W);
  return result;
}

function perimeter(pieces, walk) {
  const occupied = new Set(pieces.map(tileOf)), result = new Set();
  for (const tile of occupied) for (const other of neighbours(tile)) {
    if (!occupied.has(other) && walk[other]) result.add(other);
  }
  return [...result].sort((a, b) => a - b);
}

// Ground routes reuse the soldiers' weighted friendly graph. Supply tiers
// continue using unweighted logistics steps; this cache follows navigation.
function groundRoute(state, start, goals) {
  const nav = graph(state);
  let cache = routeCaches.get(nav);
  if (!cache) { cache = new Map(); routeCaches.set(nav, cache); }
  const key = `${start}:${goals.join(',')}`;
  if (cache.has(key)) return cache.get(key);
  const path = goals.length ? route(state, start, goals, { groundOnly: !state.zombie.city }) : null;
  cache.set(key, path);
  return path;
}

function house(state, id) {
  return state.zombie.structures.find(s => s.type === 'house' && s.building === id && standing(s));
}

export function shelterTiles(state, home) {
  if (home === 'keep' && state.zombie.city) {
    const z = state.zombie, b = z.city.buildings[z.hq.candidateId - 1], nav = friendlyGraph(graph(state));
    const result = [];
    for (const layout of b.storeys) for (const room of layout.rooms) {
      for (let y = room.y; y < room.y + room.h; y++) for (let x = room.x; x < room.x + room.w; x++) {
        const node = nodeAt(y * W + x, layout.level);
        if (nav.walk[node] && !room.cutOff && !z.hq.entrances.some(d => d.node === node)) result.push(node);
      }
    }
    return result;
  }
  if (home === 'keep') return [doorNodes(state).ground];
  const s = house(state, home);
  return s ? perimeter(buildingPieces(state, s), logistics(state).walk) : [];
}

function workplace(state, c) {
  if (c.job === 'farm') {
    const farm = state.zombie.structures.filter(s => s.type === 'farm' && s.building === c.site && standing(s));
    if (farm.length) return farm.map(tileOf).sort((a, b) => a - b)[0];
  }
  if (c.job === 'salvage') {
    const site = state.zombie.sites?.find(s => s.id === c.site);
    if (site) return tileOf(site);
  }
  if (c.job === 'clear') return Number(Object.keys(state.zombie.clearance ?? {})[0] ?? doorNodes(state).ground);
  if (c.job === 'builder') {
    const blueprint = (state.zombie.blueprints ?? []).filter(b => b.status !== 'Complete' && b.status !== 'Waiting for supports').sort((a, b) => Number(b.priority) - Number(a.priority) || a.id - b.id)[0];
    if (blueprint?.tiles.length) return tileOf(blueprint.tiles[0]);
    return Number(Object.keys(state.zombie.clearance ?? {})[0] ?? doorNodes(state).ground);
  }
  if (c.job === 'idle') return shelterTiles(state, c.home)[0] ?? doorNodes(state).ground;
  return doorNodes(state).ground;
}

/** Counts refer to living people, never the preparation animation cap. */
export function workerCounts(state) {
  const counts = { idle: 0, clear: 0, builders: 0, farms: [], sites: [], total: 0 }, farms = new Map(), sites = new Map();
  for (const c of state.zombie.civilians) if (living(c)) {
    counts.total++;
    if (c.job === 'farm') farms.set(c.site, (farms.get(c.site) ?? 0) + 1);
    else if (c.job === 'clear') counts.clear++;
    else if (c.job === 'builder') counts.builders++;
    else if (c.job === 'salvage') sites.set(c.site, (sites.get(c.site) ?? 0) + 1);
    else counts.idle++;
  }
  counts.farms = [...farms].sort(([a], [b]) => a - b).map(([site, count]) => ({ site, count }));
  counts.sites = [...sites].sort(([a], [b]) => a - b).map(([site, count]) => ({ site, count }));
  return counts;
}

/** Set an exact job/site count, retaining current workers before selecting IDs. */
export function assignWorkers(state, job, count, site = null) {
  if (state.phase !== 'live') return { ok: false, reason: 'Live campaign only' };
  if (!['farm', 'idle', 'clear', 'salvage'].includes(job) || !Number.isSafeInteger(count) || count < 0) return { ok: false, reason: 'Choose a valid worker count' };
  if (job === 'clear' || job === 'salvage') {
    if (job === 'clear' && count > state.zombie.civilians.filter(living).length) return { ok: false, reason: 'Not enough civilians' };
    if (job === 'clear') { state.zombie.clearCrew = count; site = null; }
    else {
      const salvageSite = state.zombie.sites?.find(s => s.id === site && s.discovered);
      if (!salvageSite || count > (salvageSite.slots ?? CONFIG.zombie.sites.slots)) return { ok: false, reason: 'Choose a discovered site with an available worker slot' };
      salvageSite.target = count;
    }
    assignHomes(state);
    const selected = state.zombie.civilians.filter(c => living(c) && c.job === job && c.site === site).sort(byId);
    return { ok: true, job, site, count: selected.length, ids: selected.map(c => c.id) };
  }
  if (job === 'farm' && (count > CONFIG.zombie.economy.workersPerFarm || !buildings(state, 'farm').some(s => s.building === site && standing(s)))) return { ok: false, reason: 'Choose an intact farm with at most two workers' };
  if (job === 'farm') {
    state.zombie.farmTargets ??= {};
    if (count === CONFIG.zombie.economy.workersPerFarm) delete state.zombie.farmTargets[site];
    else state.zombie.farmTargets[site] = count;
    assignHomes(state);
    const selected = state.zombie.civilians.filter(c => living(c) && c.job === 'farm' && c.site === site).sort(byId);
    return { ok: true, job, site, count: selected.length, ids: selected.map(c => c.id) };
  }
  site = job === 'farm' ? site : null;
  const people = state.zombie.civilians.filter(living).sort(byId);
  if (count > people.length) return { ok: false, reason: 'Not enough civilians' };
  const current = people.filter(c => c.job === job && c.site === site);
  if (job === 'idle' && count < current.length) return { ok: false, reason: 'Assign idle civilians to a farm' };
  const selected = current.slice(0, count);
  const candidates = people.filter(c => !current.includes(c)).sort((a, b) => (a.job !== 'idle') - (b.job !== 'idle') || byId(a, b));
  selected.push(...candidates.slice(0, count - selected.length));
  const chosen = new Set(selected);
  for (const c of current) if (!chosen.has(c)) {
    c.job = 'idle';
    c.site = null;
  }
  for (const c of selected) { c.job = job; c.site = site; }
  assignHomes(state);
  return { ok: true, job, site, count, ids: selected.map(c => c.id) };
}

export function autoAssignWorkers(state) {
  if (state.phase !== 'live') return;
  const targets = state.zombie.farmTargets ??= {};
  const farms = buildings(state, 'farm'), existing = new Set(farms.map(s => String(s.building)));
  for (const key of Object.keys(targets)) if (!existing.has(key)) delete targets[key];
  const active = farms.filter(standing);
  const people = state.zombie.civilians.filter(living).sort(byId);
  const ordered = active.map(farm => ({ farm, route: buildingAccess(state, buildingPieces(state, farm))[0] }))
    .sort((a,b) => (b.route?.access.factor ?? 0) - (a.route?.access.factor ?? 0) || (a.route?.distance ?? Infinity) - (b.route?.distance ?? Infinity) || a.farm.building - b.farm.building);
  // Manually ordered civilians (SPEC §16.31) keep their job; staffing works
  // around them, and they count toward their site's slots.
  const assigned = new Set(people.filter(c => c.order));
  const pinnedAt = site => people.filter(c => c.order && c.job === 'salvage' && c.site === site).length;
  // Ordered farmers (DESIGN_DECISIONS 2026-12-23) take farm places first.
  const pinnedFarm = id => people.filter(c => c.order && c.job === 'farm' && c.site === id).length;
  const farmCount = farm => Math.max(0, Math.min(targets[farm.building] ?? CONFIG.zombie.economy.workersPerFarm, CONFIG.zombie.economy.workersPerFarm - pinnedFarm(farm.building)));
  const allocate = (job, site, count) => {
    const current = people.filter(c => !assigned.has(c) && c.job === job && c.site === site);
    const selected = current.slice(0, count);
    const available = people.filter(c => !assigned.has(c) && !current.includes(c))
      .sort((a, b) => (a.job !== 'idle') - (b.job !== 'idle') || byId(a, b));
    selected.push(...available.slice(0, Math.max(0, count - selected.length)));
    for (const c of selected) { c.job = job; c.site = site; assigned.add(c); }
  };
  // Reserve every valid farmer before filling vacancies so a farm cannot steal
  // another farm's retained workers merely because it is visited first.
  for (const { farm } of ordered) {
    const count = farmCount(farm);
    for (const c of people.filter(c => !c.order && c.job === 'farm' && c.site === farm.building).slice(0, count)) assigned.add(c);
  }
  for (const { farm } of ordered) {
    const count = farmCount(farm);
    const retained = people.filter(c => assigned.has(c) && !c.order && c.job === 'farm' && c.site === farm.building).length;
    allocate('farm', farm.building, Math.max(0, count - retained));
  }
  allocate('builder', null, state.zombie.builderCrew ?? CONFIG.zombie.construction.builderCrew);
  if (Object.keys(state.zombie.clearance ?? {}).length) allocate('clear', null, Math.max(0, (state.zombie.clearCrew ?? CONFIG.zombie.work.clearCrew) - people.filter(c => c.order && c.job === 'clear').length));
  const sites = (state.zombie.sites ?? []).filter(s => s.discovered && s.reserve > 0).sort((a, b) => a.id - b.id);
  // Existing workers at all valid sites have precedence over filling a different
  // site's empty slots, after the higher-priority farm and clearance allocations.
  for (const site of sites) {
    const count = Math.max(0, Math.min(site.target, (site.slots ?? CONFIG.zombie.sites.slots) - pinnedAt(site.id)));
    for (const c of people.filter(c => !assigned.has(c) && c.job === 'salvage' && c.site === site.id).slice(0, count)) assigned.add(c);
  }
  for (const site of sites) {
    const count = Math.max(0, Math.min(site.target, (site.slots ?? CONFIG.zombie.sites.slots) - pinnedAt(site.id)));
    const retained = people.filter(c => assigned.has(c) && !c.order && c.job === 'salvage' && c.site === site.id).length;
    allocate('salvage', site.id, Math.max(0, count - retained));
  }
  for (const c of people) if (!assigned.has(c)) { c.job = 'idle'; c.site = null; }
}

/** Nearest reachable supported house from each workplace; ties use building ID. */
export function assignHomes(state) {
  if (state.phase === 'live') autoAssignWorkers(state);
  for (const c of state.zombie.civilians) if (c.job === 'farm' && !state.zombie.structures.some(s => s.type === 'farm' && s.building === c.site)) {
    c.job = 'idle'; c.site = null; if (c.order?.kind === 'farm') delete c.order;
  }
  const homes = buildings(state, 'house').filter(standing).map(s => {
    const pieces = buildingPieces(state, s);
    return { id: s.building, room: houseHousing(state, s),
      tiles: perimeter(pieces, logistics(state).walk) };
  }).sort((a, b) => a.id - b.id);
  for (const c of state.zombie.civilians.filter(living).sort(byId)) {
    const start = c.job === 'idle' ? doorNodes(state).ground : workplace(state, c);
    let best = null, steps = Infinity;
    for (const h of homes) if (h.room > 0) {
      const path = groundRoute(state, start, h.tiles), distance = path ? path.length - 1 : Infinity;
      if (distance < steps) { best = h; steps = distance; }
    }
    c.home = best?.id ?? 'keep';
    if (best) best.room--;
  }
}

/** Render-only routes. Callers can animate them without mutating civilians. */
export function commuteRoutes(state) {
  return state.zombie.civilians.filter(living).sort(byId).slice(0, rules().commuteCap).map(c => {
    const work = workplace(state, c), reverse = groundRoute(state, work, shelterTiles(state, c.home));
    return { id: c.id, home: c.home, site: c.site, path: reverse ? reverse.slice().reverse() : null };
  });
}

export function evacuationForecast(state) {
  const people = state.zombie.civilians.filter(c => living(c) && !['clear', 'salvage', 'builder'].includes(c.job)), ids = people.filter(c => !groundRoute(state, workplace(state, c), shelterTiles(state, c.home))).map(c => c.id);
  return { total: people.length, blocked: ids.length, ids };
}

export function warnBlocked(state, count) {
  const command = state.zombie.command;
  if (!count || !command) return;
  const entry = { time: state.time, group: null, kind: 'alarm', text: `${count} civilians cannot reach shelter` };
  command.log.push(entry);
  command.feed.push({ ...entry, count: 1 });
  if (command.log.length > 200) command.log.splice(0, command.log.length - 200);
  if (command.feed.length > 20) command.feed.splice(0, command.feed.length - 20);
}

export function evacuate(state, c, start, home) {
  const path = groundRoute(state, start, shelterTiles(state, home));
  Object.assign(c, centerOf(start), { sheltered: false });
  c.evacuation = { path, index: 1, home, blocked: !path, rubbleRevision: state.zombie.rubbleRevision ?? 0, structureRevision: state.zombie.structureRevision };
  if (path?.length === 1) c.sheltered = true;
  return !path;
}

/** Snapshot preparation and initialise the command feed before calling this. */
export function startEvacuation(state) {
  const forecast = evacuationForecast(state);
  for (const c of state.zombie.civilians) if (living(c) && !['clear', 'salvage', 'builder'].includes(c.job) && !c.order) {
    c.contactSeconds = 0;
    // After an active preparation they set off from where they stand.
    let start = workplace(state, c);
    if (c.work && Number.isFinite(c.x)) {
      c.carry = (c.carry ?? 0) + (c.work.load ?? 0);
      const tile = Math.floor(c.y) * W + Math.floor(c.x);
      start = c.layer !== 1 && logistics(state).walk[tile] ? tile : nearestGround(state, c.x, c.y);
    }
    delete c.work; delete c.node; c.layer = 0;
    evacuate(state, c, start, c.home);
  }
  warnBlocked(state, forecast.blocked);
  return forecast;
}

export function standingHouseIds(state) {
  const z = state.zombie;
  let cached = houseCaches.get(z);
  if (!cached || cached.revision !== z.structureRevision) {
    cached = { revision: z.structureRevision, ids: new Set(buildings(state, 'house').filter(standing).map(s => s.building)) };
    houseCaches.set(z, cached);
  }
  return cached.ids;
}

export function nearestGround(state, x, y) {
  const walk = logistics(state).walk;
  let best = doorNodes(state).ground, distance = Infinity;
  for (let tile = 0; tile < N; tile++) if (walk[tile]) {
    const p = centerOf(tile), d = (p.x - x) ** 2 + (p.y - y) ** 2;
    if (d < distance) { best = tile; distance = d; }
  }
  return best;
}

/** Contact exposure accumulates across interruptions for the entire siege. */
export function civilianContact(c, threats, dt, layered = false) {
  const r = rules();
  if (threats.some(z => (!layered || (z.layer ?? 0) === (c.layer ?? 0)) &&
    (z.x - c.x) ** 2 + (z.y - c.y) ** 2 <= r.contactRadius ** 2)) {
    c.contactSeconds = (c.contactSeconds ?? 0) + dt;
    if (c.contactSeconds + 1e-9 >= r.contactSeconds) { c.alive = false; return true; }
  }
  return false;
}

/** No path search in normal ticks. A collapsed shelter alone requests a new route. */
export function stepCivilians(state, dt) {
  const result = { lost: 0, blocked: 0 }, houses = standingHouseIds(state), r = rules();
  let threats = null;
  for (const c of state.zombie.civilians) {
    if (!living(c) || c.work || !c.evacuation) continue;
    if (c.sheltered && c.evacuation.home !== 'keep' && !houses.has(c.evacuation.home)) {
      const oldHouse = state.zombie.structures.find(s => s.building === c.evacuation.home);
      const start = nearestGround(state, oldHouse ? oldHouse.x + 1 : c.x, oldHouse ? oldHouse.y + 1 : c.y);
      if (evacuate(state, c, start, 'keep')) result.blocked++;
    }
    if (c.sheltered) continue;
    threats ??= state.zombie.zombies.filter(z => z.hp > 0 && !z.neutralised);
    if (civilianContact(c, threats, dt)) { result.lost++; continue; }
    const e = c.evacuation;
    const rubbleRevision = state.zombie.rubbleRevision ?? 0;
    if (e.rubbleRevision !== rubbleRevision || e.structureRevision !== state.zombie.structureRevision) {
      e.path = groundRoute(state, Math.floor(c.y) * W + Math.floor(c.x), shelterTiles(state, e.home));
      e.index = 1; e.blocked = !e.path; e.rubbleRevision = rubbleRevision; e.structureRevision = state.zombie.structureRevision;
      if (!e.path) result.blocked++;
    }
    let seconds = dt;
    while (e.path && e.index < e.path.length && seconds > 0) {
      if (!friendlyGraph(graph(state)).walk[e.path[e.index]]) {
        e.path = null; e.blocked = true; result.blocked++; break;
      }
      const target = centerOf(e.path[e.index]), dx = target.x - c.x, dy = target.y - c.y, length = Math.hypot(dx, dy);
      const speed = r.speed * rubbleSpeedAt(state, c.x, c.y), distance = speed * seconds;
      if (length <= distance) { c.x = target.x; c.y = target.y; seconds -= length / speed; e.index++; }
      else { c.x += dx / length * distance; c.y += dy / length * distance; seconds = 0; }
    }
    if (e.path && e.index >= e.path.length) c.sheltered = true;
  }
  warnBlocked(state, result.blocked);
  return result;
}

/** Continue removes deaths; save writers use civilianRecords for the same rule. */
// Manual orders persist, and salvage still being carried is kept as `carry`
// (SPEC §16.31): saving never duplicates or drops it.
export function civilianRecords(state) {
  return state.zombie.civilians.filter(living).map(({ id, job, site, home, order, work, carry }) => {
    const load = (work?.load ?? 0) + (carry ?? 0);
    // An order already finished (its tile cleared, its site gone) is not kept.
    const live = order && !(order.kind === 'clear' && !Object.hasOwn(state.zombie.clearance, order.tile)) && !(order.kind === 'salvage' && (job !== 'salvage' || site !== order.site)) &&
      !(order.kind === 'farm' && (job !== 'farm' || site !== order.building)) &&
      !(order.kind === 'build' && (job !== 'builder' || !(state.zombie.blueprints ?? []).some(b => b.id === order.blueprint && b.status !== 'Complete' && b.progress < 1)));
    return { id, job, site, home, ...(live ? { order: { ...order } } : {}), ...(load > 0 ? { carry: load } : {}) };
  });
}

export function resetCivilians(state, { preserveRuntime = false } = {}) {
  state.zombie.civilians = state.zombie.civilians.filter(living);
  for (const c of state.zombie.civilians) {
    if (preserveRuntime && c.work) continue;
    const load = (c.work?.load ?? 0) + (c.carry ?? 0);
    if (load > 0) c.carry = load; else delete c.carry;
    for (const key of runtimeFields) delete c[key];
  }
  assignHomes(state);
}

/** Economy validation owns identities and building references. This adds job invariants. */
export function validateCivilians(state) {
  const counts = new Map(), siteCounts = new Map();
  for (const c of state.zombie.civilians) {
    if (c.job === 'farm') {
      const count = (counts.get(c.site) ?? 0) + 1; counts.set(c.site, count);
      if (!buildings(state, 'farm').some(s => s.building === c.site) || count > CONFIG.zombie.economy.workersPerFarm) throw new Error('Invalid farm worker allocation');
    } else if (c.job === 'salvage') {
      const site = state.zombie.sites?.find(s => s.id === c.site);
      const count = (siteCounts.get(c.site) ?? 0) + 1; siteCounts.set(c.site, count);
      if (!site?.discovered || count > (site.slots ?? CONFIG.zombie.sites.slots)) throw new Error('Invalid salvage worker allocation');
    } else if (!['idle', 'clear', 'builder'].includes(c.job) || c.site !== null) throw new Error('Invalid civilian workplace');
    if (c.alive === false || runtimeFields.some(key => Object.hasOwn(c, key))) throw new Error('Invalid saved civilian runtime');
    if (c.carry !== undefined && (!Number.isFinite(c.carry) || c.carry <= 0 || c.carry > CONFIG.zombie.work.load)) throw new Error('Invalid carried salvage');
    const o = c.order;
    if (o !== undefined && (!o || typeof o !== 'object' ||
      o.kind === 'move' && !(Number.isSafeInteger(o.node) && o.node >= 0 && o.node < nodeCount(state.zombie) && c.job === 'idle') ||
      o.kind === 'shelter' && c.job !== 'idle' ||
      o.kind === 'clear' && !(Number.isSafeInteger(o.tile) && Object.hasOwn(state.zombie.clearance, o.tile) && c.job === 'clear') ||
      o.kind === 'salvage' && !(c.job === 'salvage' && c.site === o.site) ||
      o.kind === 'farm' && !(c.job === 'farm' && c.site === o.building) ||
      o.kind === 'build' && !(c.job === 'builder' && c.site === null && (state.zombie.blueprints ?? []).some(b => b.id === o.blueprint)) ||
      o.resume !== undefined && !(o.resume && ['move', 'shelter'].includes(o.kind) && ['idle', 'farm', 'clear', 'salvage', 'builder'].includes(o.resume.job)) ||
      !['move', 'shelter', 'clear', 'salvage', 'farm', 'build'].includes(o.kind))) throw new Error('Invalid civilian order');
  }
}
