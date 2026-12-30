// Survival building clearance, security and functions (SPEC §19).
//
// Interface used by the views:
//   buildingStatus(state, id) -> {
//     id, archetype, status: 'unexplored'|'investigating'|'infested'|'cleared'|
//       'secured'|'habitable'|'compromised'|'collapsed',
//     lines: [string]            // the §19.3 feedback lines, never a hidden position or count
//     roomsSeen, roomsTotal,
//     entrances: [{index, x, y, side, state, hp, maxHp, secured, progress}],
//     function: {kind: 'housing'|'storage'|'lookout', active, text} | null }
//   secureBuildingEntrance(state, id, index, dt), orderSecureBuildingEntrance(state, civilianId, id, index),
//   repairBarricade(state, id, index, dt), orderClearBuilding(state, soldierIds, id),
//   noise(state, x, y, layer), settlementFunctions(state) -> {housing, storage, lookouts}.
// Status is stored on the building record as `b.status` (refreshed by
// stepClearance) with `b.seen` (interior tiles seen by the player or a
// soldier since the last reset), `b.hostileSeen`, `b.cleared`, `b.compromised`.
// Barricaded exterior doors carry `hp` / `maxHp`.
import { CONFIG } from '../../config.js';
import { W, N, centerOf, graph, invalidate, levelOf, nodeAt, nodeOf, storeyOf } from './graph.js';
import { tiles } from './city-layout.js';
import { refreshEdges } from './city.js';
import { orderCivilian } from './work.js';

const rules = () => CONFIG.zombie.survival.city.clearance;
const survival = () => CONFIG.zombie.survival;
const fail = reason => ({ ok: false, reason });
const exterior = b => b.doors.filter(d => d.kind !== 'interior');
const closed = d => d.state === 'blocked' || d.state === 'barricaded';
const SAFE = new Set(['secured', 'habitable']);
const FUNCTIONS = { apartment: 'housing', shop: 'housing', school: 'housing',
  warehouse: 'storage', supermarket: 'storage', office: 'lookout', parking: 'lookout' };
const NAMES = { shop: 'Shop', apartment: 'Apartment block', office: 'Office tower', warehouse: 'Warehouse',
  supermarket: 'Supermarket', school: 'School', parking: 'Parking garage' };

export const buildingById = (z, id) => z.city?.buildings[id - 1] ?? null;
export const buildingName = b => b.archetype === 'shop' ? (b.use === 'grocery' ? 'Grocery shop' : 'Hardware shop') : NAMES[b.archetype];
const rooms = b => b.storeys.flatMap(layout => layout.rooms);
const isHQ = (z, b) => z.hq?.candidateId === b.id;

function seenRooms(b) {
  const seen = new Set(b.seen ?? []), share = rules().roomSeenShare;
  return rooms(b).filter(room => {
    const list = tiles(room);
    return list.filter(t => seen.has(t)).length >= Math.ceil(list.length * share);
  }).length;
}

// Called by the fog for every interior tile a player or soldier source sees.
export function markSeen(state, b, tile) {
  if (!b?.claimable) return;
  b.seen ??= [];
  if (!b.seen.includes(tile)) b.seen.push(tile);
}

function occupants(z) {
  const inside = new Map(), visible = new Map(), fog = z.fog;
  for (const a of z.zombies) {
    if (!(a.hp > 0)) continue;
    const node = a.node ?? nodeOf(a), tile = node % N, id = z.buildingAt[tile];
    if (!id) continue;
    inside.set(id, (inside.get(id) ?? 0) + 1);
    const seen = levelOf(node) === 1 ? fog?.roofVisible?.[tile] : fog?.visible?.[node];
    if (seen) visible.set(id, true);
  }
  return { inside, visible };
}

function repairsNeeded(z, b) {
  return b.doors.some(d => d.kind === 'interior' && d.state !== 'open') ||
    tiles(b).some(t => b.storeys.some(layout => z.rubble[nodeAt(t, layout.level)]));
}

function statusOf(z, b) {
  if (!b.claimable) return 'collapsed';
  if (b.compromised) return 'compromised';
  if (b.cleared) {
    if (!exterior(b).every(closed)) return 'cleared';
    return repairsNeeded(z, b) ? 'secured' : 'habitable';
  }
  if (b.hostileSeen) return 'infested';
  return b.explored || b.seen?.length ? 'investigating' : 'unexplored';
}

function notify(state, b, text) {
  state.zombie.survivalNotice = { kind: 'building', buildingId: b.id, text, time: state.time };
}

function compromise(state, b) {
  const z = state.zombie;
  b.compromised = true;
  b.cleared = false;
  b.seen = [];
  notify(state, b, `${buildingName(b)} compromised`);
  const shelter = z.hq?.entrances?.find(d => d.state !== 'blocked') ?? null;
  for (const c of z.civilians) {
    if (c.alive === false || z.buildingAt[(c.node ?? nodeOf(c)) % N] !== b.id || isHQ(z, b)) continue;
    if (shelter) orderCivilian(state, c.id, { kind: 'move', x: shelter.outside % W, y: Math.floor(shelter.outside / W) });
  }
}

export function stepClearance(state, dt) {
  const z = state.zombie;
  if (!z.city) return;
  stepClearOrders(state);
  z.clearanceElapsed = (z.clearanceElapsed ?? 0) + dt;
  if (z.clearanceElapsed + 1e-9 < rules().statusSeconds) return;
  z.clearanceElapsed = 0;
  refreshStatuses(state);
}

export function refreshStatuses(state) {
  const z = state.zombie, { inside, visible } = occupants(z);
  for (const b of z.city.buildings) {
    if (!b.claimable) continue;
    const count = inside.get(b.id) ?? 0, before = b.status;
    if (visible.get(b.id)) {
      b.hostileSeen = true;
      if (b.cleared && !SAFE.has(before)) b.cleared = false;
    }
    const total = rooms(b).length;
    if (!b.cleared && total && seenRooms(b) >= total) {
      if (count) b.hostileSeen = true;
      else Object.assign(b, { cleared: true, hostileSeen: false, compromised: false });
    }
    let status = statusOf(z, b);
    if (SAFE.has(status) && count) {
      if (SAFE.has(before)) compromise(state, b);
      else Object.assign(b, { cleared: false, hostileSeen: true });
      status = statusOf(z, b);
    }
    b.status = status;
  }
}

function lines(z, b, status) {
  if (status === 'demolished') return ['Demolished'];
  if (status === 'collapsed') return ['Collapsed — salvage only'];
  const out = [], total = rooms(b).length, seen = seenRooms(b), doors = exterior(b);
  if (status === 'compromised') out.push('Security lost — clear the building again');
  if (!b.cleared && seen < total) out.push(`Unexplored rooms remain (${total - seen})`);
  if (!b.cleared && b.hostileSeen) out.push('Hostile activity detected');
  if (b.cleared) out.push('Building cleared');
  const open = doors.filter(d => !closed(d)).length;
  if (open) out.push(`Entrance unsecured (${open})`);
  if (b.doors.some(d => d.state === 'jammed')) out.push('Jammed door');
  const damaged = doors.filter(d => d.state === 'barricaded' && d.hp < d.maxHp).length;
  if (damaged) out.push(`Barricade damaged (${damaged})`);
  if (b.cleared && repairsNeeded(z, b)) out.push('Structural repairs required');
  if (status === 'habitable') out.push('Ready for habitation');
  return out;
}

function functionOf(z, b, status) {
  const kind = FUNCTIONS[b.archetype];
  if (!kind || !b.claimable) return null;
  const value = functionValue(b, kind);
  const active = status === 'habitable' && !(isHQ(z, b) && z.hq.established);
  const text = kind === 'housing' ? `Housing +${value}` : kind === 'storage' ? `Storage +${value}${b.archetype === 'warehouse' && status === 'habitable' ? ' · Workshop' : ''}` : `Lookout ${value} m`;
  return { kind, value, active, text: isHQ(z, b) && z.hq.established ? `${text} (headquarters)` : text };
}

export function buildingHousing(b) {
  const rate = CONFIG.zombie.survival.city.hq[b.archetype];
  if (rate.housing != null) return rate.housing;
  const allRooms = rooms(b);
  return rate.perFlat ? allRooms.filter(room => room.kind === 'flat').length * rate.perFlat : allRooms.length * rate.perRoom;
}

function functionValue(b, kind) {
  const rate = CONFIG.zombie.survival.city.hq[b.archetype];
  if (kind === 'housing') return buildingHousing(b);
  if (kind === 'storage') return b.w * b.h * rate.storage;
  const radius = rules().lookoutRadius + (b.floors - 1) * rules().lookoutPerStorey;
  return Math.round(radius * CONFIG.zombie.survival.city.inspection.metresPerTile);
}

// Totals of habitable buildings other than the established HQ (whose own
// stats already apply). Suspended while a building is not habitable.
export function settlementFunctions(state) {
  const z = state.zombie, out = { housing: 0, storage: 0, lookouts: [], workshop: false };
  if (!z.city) return out;
  for (const b of z.city.buildings) {
    if (b.claimable && b.status === 'habitable' && b.archetype === 'warehouse') out.workshop = true;
    if (b.status !== 'habitable' || isHQ(z, b) && z.hq.established) continue;
    const kind = FUNCTIONS[b.archetype];
    if (kind === 'housing' || kind === 'storage') out[kind] += functionValue(b, kind);
    if (kind === 'lookout') {
      const stair = b.cores[0]?.roofDoor ?? b.layout.stair;
      out.lookouts.push({ id: `lookout:${b.id}`, ...centerOf(stair), layer: 1,
        radius: rules().lookoutRadius + (b.floors - 1) * rules().lookoutPerStorey });
    }
  }
  return out;
}

export function buildingStatus(state, id) {
  const z = state.zombie, b = buildingById(z, id);
  if (!b) return null;
  const status = b.claimable ? (b.status ?? statusOf(z, b)) : b.demolished ? 'demolished' : 'collapsed';
  const entrances = b.claimable ? exterior(b).map((d, index) => ({ index, x: d.x, y: d.y, side: d.side, state: d.state,
    hp: d.hp ?? null, maxHp: d.maxHp ?? null, secured: closed(d), progress: d.progress ?? 0 })) : [];
  return { id, archetype: b.archetype, name: buildingName(b), status, lines: lines(z, b, status),
    roomsSeen: b.claimable ? seenRooms(b) : 0, roomsTotal: b.claimable ? rooms(b).length : 0,
    entrances, function: functionOf(z, b, status) };
}

// --- Securing, repairing, breaching ------------------------------------------

export function secureReason(state, b, door) {
  if (!b?.claimable || !door || door.kind === 'interior') return 'Choose an entrance';
  if (closed(door)) return 'Already secured';
  if (door.state === 'jammed') return 'Force the jammed door first';
  if (!b.cleared) return 'Clear the building first';
  if (state.salvage < survival().secureCost) return 'Not enough salvage';
  return null;
}

// One step of the 5 s barricading work on any building's exterior door.
export function secureDoor(state, b, door, dt) {
  const z = state.zombie, r = survival();
  const reason = secureReason(state, b, door);
  if (reason) return fail(reason);
  if (!Number.isFinite(dt) || dt <= 0) return fail('Choose an unsecured entrance');
  door.progress = Math.min(r.secureSeconds, (door.progress ?? 0) + dt);
  if (door.progress + 1e-9 < r.secureSeconds) return { ok: true, secured: false, progress: door.progress };
  door.progress = r.secureSeconds;
  door.state = 'barricaded';
  door.secured = true;
  door.hp = door.maxHp = rules().barricadeHp;
  delete door.broken;
  state.salvage -= r.secureCost;
  refreshEdges(state);
  z.structureRevision++;
  invalidate(state);
  if (z.fog) z.fog.signature = null;
  refreshStatuses(state);
  return { ok: true, secured: true, progress: door.progress };
}

export function secureBuildingEntrance(state, id, index, dt) {
  const b = buildingById(state.zombie, id);
  return secureDoor(state, b, b && exterior(b)[index], dt);
}

export function orderSecureBuildingEntrance(state, civilianId, id, index) {
  const z = state.zombie, b = buildingById(z, id), door = b && exterior(b)[index];
  const reason = secureReason(state, b, door);
  if (reason) return fail(reason);
  const result = orderCivilian(state, civilianId, { kind: 'move', x: door.outside % W, y: Math.floor(door.outside / W) });
  if (!result.ok) return result;
  z.secureOrders = z.secureOrders.filter(task => task.id !== civilianId);
  z.secureOrders.push({ id: civilianId, buildingId: id, index });
  return { ok: true, id: civilianId, buildingId: id, index, kind: 'secure' };
}

export function repairReason(state, door) {
  if (door?.state !== 'barricaded' || !(door.hp < door.maxHp)) return 'Nothing to repair';
  if (state.salvage < rules().repairCost) return 'Not enough salvage';
  return null;
}

// E at a damaged barricade: repairSeconds of work, repairCost salvage at the end.
export function repairBarricade(state, id, index, dt) {
  const b = buildingById(state.zombie, id), door = b && exterior(b)[index];
  const reason = repairReason(state, door);
  if (reason) return fail(reason);
  door.repair = (door.repair ?? 0) + dt;
  if (door.repair + 1e-9 < rules().repairSeconds) return { ok: true, repaired: false, progress: door.repair };
  delete door.repair;
  door.hp = door.maxHp;
  state.salvage -= rules().repairCost;
  return { ok: true, repaired: true };
}

// A zombie at a barricade wears it; at 0 hp the door is broken open.
export function damageBarricade(state, b, door, damage) {
  if (door.state !== 'barricaded') return false;
  door.hp = Math.max(0, (door.hp ?? rules().barricadeHp) - damage);
  if (door.hp > 0) return false;
  const z = state.zombie;
  Object.assign(door, { state: 'open', secured: false, progress: 0, broken: true });
  delete door.hp;
  delete door.maxHp;
  refreshEdges(state);
  z.structureRevision++;
  invalidate(state);
  if (isHQ(z, b) && z.hq.established) {
    notify(state, b, 'Headquarters entrance broken');
  }
  if (SAFE.has(b.status)) compromise(state, b);
  b.status = statusOf(z, b);
  return true;
}

// --- Noise -------------------------------------------------------------------

// Floors muffle sound except through the flight shared by two neighbouring
// storeys. Measure the approach to both ends, including the top roof access.
export function inHearingRange(state, listener, source, radius) {
  if (Math.hypot(listener.x - source.x, listener.y - source.y) > radius) return false;
  const z = state.zombie, from = nodeOf(source), to = nodeOf(listener);
  const id = z.buildingAt[from % N], b = buildingById(z, id);
  if (!b?.claimable || z.buildingAt[to % N] !== id) return false;
  if (levelOf(from) === levelOf(to)) return true;
  const a = storeyOf(from) ?? b.floors, c = storeyOf(to) ?? b.floors;
  if (Math.abs(a - c) !== 1) return false;
  const lower = a < c ? source : listener, upper = a < c ? listener : source;
  const layout = b.storeys[Math.min(a, c)];
  const via = (start, end) => {
    if (z.rubble[nodeAt(start, layout.level)]) return false;
    const entrance = centerOf(start), exit = centerOf(end);
    return Math.hypot(lower.x - entrance.x, lower.y - entrance.y) +
      Math.hypot(upper.x - exit.x, upper.y - exit.y) <= radius;
  };
  if (layout.ramp != null && via(layout.ramp, layout.ramp)) return true;
  return b.cores.length ? b.cores.some(core => via(core.up, core.down)) : via(layout.stair, layout.stair);
}

// A melee hit, a forced door, a shot or a death makes a single noise event.
export function noise(state, x, y, layer = 0) {
  const z = state.zombie;
  if (!z.city) return 0;
  const source = { x, y, layer }, node = nodeOf(source), id = z.buildingAt[node % N];
  if (!id) return 0;
  const radius = rules().noiseRadius;
  let woken = 0;
  for (const a of z.zombies) {
    if (!(a.hp > 0) || !a.dormant || a.home !== id || !inHearingRange(state, a, source, radius)) continue;
    delete a.dormant;
    delete a.idleSince;
    a.survivalTarget = { id: null, since: null, lastContact: state.time, node };
    woken++;
  }
  return woken;
}

// A controlled blast wakes nearby indoor zombies and attracts awake zombies.
export function blastNoise(state, x, y) {
  const r = CONFIG.zombie.survival.city.demolition, node = Math.floor(y) * W + Math.floor(x);
  for (const a of state.zombie.zombies) {
    if (!(a.hp > 0)) continue;
    const distance = Math.hypot(a.x - x, a.y - y);
    const home = buildingById(state.zombie, a.home);
    const homeDistance = home && Math.hypot(Math.max(home.x - x, 0, x - (home.x + home.w)), Math.max(home.y - y, 0, y - (home.y + home.h)));
    if (a.dormant && home?.claimable && homeDistance <= r.blastWakeRadius) { delete a.dormant; delete a.idleSince; }
    if (!a.dormant && distance <= r.blastCallRadius)
      a.survivalTarget = { id: null, since: null, lastContact: state.time, node };
  }
}

// --- Delegated clearance -------------------------------------------------------

// Soldiers walk the building's rooms in order with ordinary move orders and
// ordinary combat; rooms they see count through the fog. No automatic result.
export function orderClearBuilding(state, ids, id, move) {
  const z = state.zombie, b = buildingById(z, id);
  if (!b?.claimable) return fail('Choose a standing building');
  const soldiers = (Array.isArray(ids) ? ids : [ids]).map(sid => z.archers.find(a => a.id === sid && a.hp > 0)).filter(Boolean);
  if (!soldiers.length) return fail('Choose living soldiers');
  const stops = sweepStops(state, b);
  if (!stops.length) return fail('No reachable rooms');
  const first = move(state, soldiers.map(a => a.id), stops[0] % W, Math.floor(stops[0] % N / W), levelOf(stops[0]));
  if (!first?.ok) return first ?? fail('No route');
  z.clearOrders = (z.clearOrders ?? []).filter(o => !o.ids.some(sid => soldiers.some(a => a.id === sid)));
  z.clearOrders.push({ ids: soldiers.map(a => a.id), buildingId: id, stops, index: 0 });
  return { ok: true, buildingId: id, stops: stops.length };
}

function sweepStops(state, b) {
  const z = state.zombie, door = exterior(b).find(d => d.state === 'open') ?? exterior(b)[0];
  // A blocked flight or jammed partition must not stop the sweep of other
  // rooms. Leave inaccessible rooms unseen until the obstruction is cleared.
  const nav = graph(state), reachable = new Set([door.node]);
  for (const node of reachable) for (const edge of nav.adj[node]) {
    if (levelOf(edge.node) !== 1 && z.buildingAt[edge.node % N] === b.id) reachable.add(edge.node);
  }
  const origin = centerOf(door.node), list = rooms(b).map(room => {
    const free = tiles(room).filter(t => reachable.has(t) && t !== b.layout.stair);
    if (!free.length) return null;
    const cx = room.x + room.w / 2, cy = room.y + room.h / 2;
    return free.sort((p, q) => Math.hypot(centerOf(p).x - cx, centerOf(p).y - cy) - Math.hypot(centerOf(q).x - cx, centerOf(q).y - cy) || p - q)[0];
  }).filter(n => n != null);
  // Finish each storey before climbing. Within it, start with the nearest room.
  const out = [];
  let here = origin;
  while (list.length) {
    list.sort((p, q) => levelOf(p) - levelOf(q) ||
      Math.hypot(centerOf(p).x - here.x, centerOf(p).y - here.y) - Math.hypot(centerOf(q).x - here.x, centerOf(q).y - here.y) || p - q);
    const next = list.shift();
    out.push(next);
    here = centerOf(next);
  }
  return out;
}

function stepClearOrders(state) {
  const z = state.zombie;
  if (!z.clearOrders?.length) return;
  z.clearOrders = z.clearOrders.filter(order => {
    const soldiers = order.ids.map(id => z.archers.find(a => a.id === id && a.hp > 0)).filter(Boolean);
    const b = buildingById(z, order.buildingId);
    if (!soldiers.length || b.cleared) return false;
    if (soldiers.some(a => a.route?.length)) return true;
    order.index++;
    if (order.index >= order.stops.length) return false;
    order.pending = order.stops[order.index];
    return true;
  });
}

// The api applies pending sweep moves with the same group-move order the
// player uses, so the sim module does not depend on zombie.js.
export function pendingClearMoves(state) {
  const out = [];
  for (const order of state.zombie.clearOrders ?? []) if (order.pending != null) {
    out.push({ ids: order.ids, x: order.pending % W, y: Math.floor(order.pending % N / W), layer: levelOf(order.pending) });
    delete order.pending;
  }
  return out;
}
