// Read-only Survival presentation API (SPEC §21). Layouts and fog are
// snapshots in ascending storey order. Nodes encode level × N + map tile.
//   buildingStoreys(state, id) -> [{level, rooms, doors, walls, windows,
//     edges, props, containers, rubble, ...}]. Edges are movement masks
//     in footprint row order. Rubble and containers reflect current state.
//   stairCores(state, id) -> [{tiles, up, down, direction, midLanding,
//     roofDoor}]. Ground tile indices repeat on each storey. The flight
//     follows tiles in order, returning along the other half of the core.
//   playerStorey(state) -> {level, storey, eyeHeight}, null storey on deck.
//   buildingFog(state, id) -> [{level, explored, visible}], footprint
//     row order. Use this to gate presentation of undiscovered contents.
import { CONFIG } from '../../config.js';
import { createRng, random } from '../rng.js';
import { W, N, centerOf, nodeAt, storeyOf, doorNodes, invalidate, routeDistances, approachNodes } from './graph.js';
import { tiles } from './city-layout.js';
import { generateCity, refreshEdges } from './city.js';
import { citySight } from './city-edges.js';
import { zombieVisible } from './fog.js';
import { isFertile } from './terrain.js';
import { syncGarrison, upperWindows } from './garrison.js';
import { orderCivilian, setPath, walk } from './work.js';
import { stockCapacity } from './economy.js';
import { secureDoor, stepClearance, buildingHousing } from './clearance.js';
import { stepDemolition } from './demolition.js';

const rules = () => CONFIG.zombie.survival;
const fail = reason => ({ ok: false, reason });
const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const integer = (rng, min, max) => min + Math.floor(random(rng) * (max - min + 1));
const cityRules = () => rules().city;
const entrances = building => building.doors.filter(d => d.kind !== 'interior');
const buildingOf = (z, id) => z.city.buildings.find(b => b.id === id);
const roofDoor = b => b.cores[0]?.roofDoor ?? b.layout.stair;

export function buildingStoreys(state, id) {
  const z = state.zombie, b = z.city?.buildings[id - 1];
  if (!b?.claimable) return [];
  return b.storeys.map(layout => {
    const nodes = tiles(b).map(t => nodeAt(t, layout.level));
    return structuredClone({ ...layout, edges: nodes.map(n => z.edges[n]),
      containers: z.caches.filter(c => c.buildingId === id && c.layer === layout.level),
      rubble: nodes.filter(n => z.rubble[n]) });
  });
}

export function stairCores(state, id) {
  return structuredClone(state.zombie.city?.buildings[id - 1]?.cores ?? []);
}

export function playerStorey(state) {
  const p = state.zombie.player;
  return p ? { level: p.layer, storey: storeyOf(p.node), eyeHeight: p.h + CONFIG.zombie.commander.eyeHeight } : null;
}

export function buildingFog(state, id) {
  const z = state.zombie, b = z.city?.buildings[id - 1];
  if (!b?.claimable) return [];
  return b.storeys.map(({ level }) => {
    const nodes = tiles(b).map(t => nodeAt(t, level));
    return { level, explored: nodes.map(n => z.fog.explored[n]), visible: nodes.map(n => z.fog.visible[n]) };
  });
}

export function buildingStats(building) {
  const rate = cityRules().hq[building.archetype];
  return {
    housing: buildingHousing(building), storage: building.w * building.h * rate.storage,
    windowPosts: Math.min(rate.posts, upperWindows(building).length),
    vision: (building.floors - 1) * cityRules().inspection.visionPerStorey,
  };
}

function candidate(building) {
  const { id, archetype, use, x, y, w, h, floors, condition, height } = building;
  const door = entrances(building)[0], stair = roofDoor(building);
  return { id, archetype, use, x, y, w, h, floors, height, condition,
    door: { x: door.x, y: door.y, node: door.node, outside: door.outside, side: door.side },
    hatch: { x: stair % W, y: Math.floor(stair / W), node: stair + N },
    inspected: false, claimed: false };
}

function anchor(state, choice) {
  const z = state.zombie, building = buildingOf(z, choice.id), k = z.keep;
  const doors = entrances(building);
  doors.forEach((door, index) => Object.assign(door, { index, progress: door.progress ?? 0,
    secured: door.state === 'blocked' || door.state === 'barricaded' }));
  const { x, y, w, h } = building;
  const share = building.condition === 'damaged' ? cityRules().inspection.damagedHpShare : 1;
  Object.assign(k, { x, y, w, h, hp: choice.hp ?? Math.round(k.maxHp * share),
    door: { ...choice.door, stair: roofDoor(building), hp: k.door.hp, maxHp: k.door.maxHp } });
  choice.claimed = true;
  z.hq = { ...buildingStats(building), entrances: doors, archetype: building.archetype,
    candidateId: choice.id, established: false };
  z.structureRevision++;
  invalidate(state);
}

function groupAt(state, placement, index, rng) {
  const r = rules(), { node, buildingId, tiles } = placement;
  const situation = ['trapped', 'hungry', 'injured', tiles.length ? 'trapped' : 'hungry', 'holdout'][index];
  const clue = ['SOS', 'flashlight', 'smoke', 'flashlight', 'smoke'][index];
  const need = { resource: null, amount: 0, tiles };
  if (situation === 'hungry') Object.assign(need, { resource: 'food', amount: r.needFood });
  if (situation === 'injured') Object.assign(need, { resource: 'salvage', amount: r.injuredSalvage });
  const size = situation === 'holdout' ? r.holdoutSize : integer(rng, r.groupMin, r.groupMax);
  return {
    id: state.nextId++, name: ['The Millers', 'Market crew', 'Night shift', 'The Parkers', 'North patrol'][index],
    size, ...centerOf(node), node, buildingId, situation, need, clue,
    state: 'hidden', hp: r.survivorHp, maxHp: r.survivorHp, hurt: 0,
    brings: { food: integer(rng, 0, r.bringsMax), salvage: integer(rng, 1, r.bringsMax) }
  };
}

export function startSurvival(state, seed) {
  const z = state.zombie, r = rules(), rng = createRng(seed);
  const { refuge, groups, spawn, dormant } = generateCity(state, seed);
  z.candidates = z.city.buildings.filter(b => b.claimable).map(candidate);
  const home = z.candidates.find(c => c.id === refuge.id);
  z.candidates = [home, ...z.candidates.filter(c => c !== home)];
  anchor(state, home);
  // The survivor has been living in the refuge: it starts Cleared (SPEC §19.7).
  Object.assign(refuge, { seen: refuge.storeys.flatMap(l => l.rooms.flatMap(tiles)),
    cleared: true, hostileSeen: false, compromised: false, status: 'cleared' });
  z.survivors = groups.map((placement, index) => groupAt(state, placement, index, rng));
  z.joinedSurvivors = 0;
  z.secureOrders = [];
  z.fortifiedWall = false;
  return { spawn, dormant };
}

// Reconnect the HQ to the live doors after JSON has copied their values.
export function restoreHeadquarters(state) {
  const z = state.zombie, hq = z.hq, building = buildingOf(z, hq.candidateId);
  const doors = entrances(building);
  if (doors.length !== hq.entrances.length || doors.some((door, i) =>
    door.node !== hq.entrances[i].node || door.state !== hq.entrances[i].state ||
    door.index !== i || door.secured !== ['blocked', 'barricaded'].includes(door.state) ||
    !Number.isFinite(door.progress) || door.progress < 0 || door.progress > rules().secureSeconds) ||
    hq.established !== doors.every(d => d.secured) || z.keep.door.node !== doors[0].node ||
    z.keep.door.stair !== roofDoor(building)) throw new Error('Invalid Survival headquarters');
  Object.assign(hq, buildingStats(building), { entrances: doors });
}

function nearestSources(state, building) {
  const z = state.zombie, { metresPerTile, rounding } = cityRules().inspection;
  const dist = routeDistances(state, entrances(building)[0].node);
  const nearest = { food: null, salvage: null, buildings: {} };
  const best = {};
  function consider(key, node, source, tiles = dist[node]) {
    if (!Number.isFinite(tiles) || tiles >= (best[key] ?? Infinity)) return;
    best[key] = tiles;
    const result = { ...source, node, metres: Math.round(tiles * metresPerTile / rounding) * rounding };
    if (key === 'food' || key === 'salvage') nearest[key] = result;
    else nearest.buildings[key] = result;
  }
  for (const other of z.city.buildings) {
    if (other === building || !other.claimable) continue;
    for (const door of entrances(other)) consider(other.archetype, door.node, { id: other.id });
  }
  for (const cache of z.caches) {
    if (!cache.amount) continue;
    const node = cache.node;
    const tiles = Math.min(...approachNodes(state, node).map(n => dist[n]));
    consider(cache.resource, node, { id: cache.id, buildingId: cache.buildingId, kind: cache.kind }, tiles);
  }
  for (let node = 0; node < N; node++) {
    if (isFertile(state, node % W, Math.floor(node / W))) consider('food', node, { kind: 'fertile' });
    if (z.rubble[node]) {
      const tiles = Math.min(dist[node], ...approachNodes(state, node).map(n => dist[n]));
      consider('salvage', node, { kind: 'rubble' }, tiles);
    }
  }
  return nearest;
}

function expansion(state, building) {
  const z = state.zombie, lots = new Set(), yard = new Set();
  const { x, y, w, h } = building;
  for (const lot of z.city.lots) {
    const dx = Math.max(x - lot.x - lot.w, lot.x - x - w);
    const dy = Math.max(y - lot.y - lot.h, lot.y - y - h);
    if (dx > 0 || dy > 0 || dx === 0 && dy === 0) continue;
    for (let j = lot.y; j < lot.y + lot.h; j++) for (let i = lot.x; i < lot.x + lot.w; i++) {
      const node = j * W + i;
      if (z.buildingAt[node] || z.rubble[node] || z.roads[node] ||
        z.structures.some(s => s.x === i && s.y === j)) continue;
      lots.add(lot);
      yard.add(node);
    }
  }
  const fertile = [...yard].filter(node => isFertile(state, node % W, Math.floor(node / W))).length;
  return { lots: lots.size, tiles: yard.size, fertile };
}

export function inspectCandidate(state, id) {
  const z = state.zombie, choice = z.candidates?.find(c => c.id === id);
  if (!choice) return fail('Choose a headquarters candidate');
  choice.inspected = true;
  const b = buildingOf(z, id), stats = buildingStats(b), doors = entrances(b);
  const area = expansion(state, b), radius = rules().inspectionRadius;
  const containers = z.caches.filter(c => c.buildingId === id && c.amount > 0).length;
  const values = { defensibility: doors.length, visibility: stats.vision, housing: stats.housing,
    storage: stats.storage, windowPosts: stats.windowPosts, expansion: area.tiles };
  const labels = ['Excellent', 'Good', 'Fair', 'Limited', 'Poor'];
  const ratings = {};
  for (const [key, thresholds] of Object.entries(cityRules().inspection.ratings)) {
    const index = thresholds.findIndex(t => key === 'defensibility' ? values[key] <= t : values[key] >= t);
    ratings[key] = labels[index < 0 ? labels.length - 1 : index];
  }
  const ranked = Object.keys(ratings).sort((a, b) => labels.indexOf(ratings[a]) - labels.indexOf(ratings[b]));
  const nearby = a => Math.hypot(Math.max(b.x - a.x, 0, a.x - b.x - b.w),
    Math.max(b.y - a.y, 0, a.y - b.y - b.h)) <= radius;
  return {
    ok: true, ...structuredClone(choice), ...stats, entrances: structuredClone(doors),
    defensibility: ratings.defensibility, visibility: ratings.visibility, ratings,
    strength: ranked[0], weakness: ranked.at(-1), expansion: area,
    facilities: { containers, fertile: area.fertile, stairwell: b.layout.stair, roof: true, ramp: b.layout.ramp },
    nearest: nearestSources(state, b),
    zombies: z.zombies.filter(a => a.hp > 0 && nearby(a) && zombieVisible(state, a)).length
  };
}

export function deposit(state, resources) {
  const z = state.zombie;
  let room = Math.max(0, stockCapacity(state) - state.salvage - z.keep.food);
  const salvage = Math.min(room, resources.salvage ?? 0);
  room -= salvage;
  const food = Math.min(room, resources.food ?? 0);
  state.salvage += salvage;
  z.keep.food += food;
  if (salvage) resources.salvage -= salvage;
  if (food) resources.food -= food;
  return { ok: salvage + food > 0, salvage, food };
}

export function claimReason(state, id) {
  const z = state.zombie;
  if (!z.candidates?.some(c => c.id === id) || z.hq.established || z.hq.candidateId === id)
    return 'Choose another available headquarters';
  // SPEC §19.7: the building must be Cleared; the reason never reveals zombies
  // the player has not seen.
  const b = buildingOf(z, id);
  if (!b.cleared) return b.hostileSeen ? 'Clear the building first — hostile activity detected'
    : 'Clear the building first — unexplored rooms remain';
  return null;
}

export function relocateKeep(state, id) {
  const z = state.zombie, reason = claimReason(state, id);
  if (reason) return fail(reason);
  const choice = z.candidates.find(c => c.id === id);
  const previous = z.candidates.find(c => c.id === z.hq.candidateId);
  previous.hp = z.keep.hp;
  // Barricades stay: the old HQ remains an ordinary secured building.
  for (const door of z.hq.entrances) delete door.index;
  anchor(state, choice);
  refreshEdges(state);
  if (z.hq.entrances.every(e => e.secured)) establish(state);
  delete z.keepHitAt;
  for (const task of z.secureOrders) orderCivilian(state, task.id, { kind: 'auto' });
  z.secureOrders = [];
  for (const c of z.civilians) {
    if (c.home === 'keep' && c.sheltered) Object.assign(c, centerOf(choice.door.node), { node: choice.door.node });
    if (c.work) {
      c.work.path = null;
      c.work.state = c.sheltered ? 'sheltered' : 'walking';
      c.work.target = null;
      delete c.work.blockedRevision;
    }
  }
  syncGarrison(state);
  return { ok: true, candidateId: id };
}

export function claimHQ(state, id) {
  const z = state.zombie, choice = z.candidates?.find(c => c.id === id);
  const reason = claimReason(state, id);
  if (reason) return fail(reason);
  const p = z.player, building = buildingOf(z, choice.id);
  const inside = p.layer !== 1 && z.buildingAt[p.node % N] === id;
  const atDoor = entrances(building).some(d => p.node === d.outside && d.state === 'open');
  if (!inside && !atDoor) return fail('Stand at an entrance or inside');
  return relocateKeep(state, id);
}

function establish(state) {
  const z = state.zombie, r = rules();
  if (z.hq.established) return;
  z.hq.established = true;
  z.horde.countdown = r.firstHorde;
  z.checkpointRequest = 'Headquarters established';
  syncGarrison(state);
}

export function secureEntrance(state, index, dt) {
  const z = state.zombie, entrance = z.hq?.entrances[index];
  if (!entrance || entrance.secured || !Number.isFinite(dt) || dt <= 0) return fail('Choose an unsecured entrance');
  const result = secureDoor(state, buildingOf(z, z.hq.candidateId), entrance, dt);
  if (!result.ok) return result;
  if (entrance.secured && z.hq.entrances.every(e => e.secured)) establish(state);
  return { ok: true, secured: entrance.secured, progress: entrance.progress };
}

export function orderSecureEntrance(state, id, index) {
  const z = state.zombie, entrance = z.hq?.entrances[index];
  if (!entrance || entrance.secured) return fail('Choose an unsecured entrance');
  if (entrance.state === 'jammed') return fail('Force the jammed door first');
  if (!buildingOf(z, z.hq.candidateId).cleared) return fail('Clear the building first');
  const result = orderCivilian(state, id, { kind: 'move', x: entrance.x, y: entrance.y });
  if (!result.ok) return result;
  z.secureOrders = z.secureOrders.filter(task => task.id !== id);
  z.secureOrders.push({ id, index });
  return { ok: true, id, index, kind: 'secure' };
}

function workEntrances(state, dt) {
  const z = state.zombie;
  z.secureOrders = z.secureOrders.filter(task => {
    const c = z.civilians.find(c => c.id === task.id && c.alive !== false);
    const b = task.buildingId ? buildingOf(z, task.buildingId) : null;
    const entrance = b ? entrances(b)[task.index] : z.hq.entrances[task.index];
    const goal = b ? entrance?.outside : entrance?.node;
    if (!c || !entrance || c.order?.kind !== 'move' || c.order.node !== goal) return false;
    if (!entrance.secured && c.work?.state === 'holding' && !c.sheltered && !z.alarm?.active) {
      if (b && b.id !== z.hq.candidateId) secureDoor(state, b, entrance, dt);
      else secureEntrance(state, b ? entrance.index : task.index, dt);
    }
    if (!entrance.secured && (!b ? false : !b.cleared)) return false;
    if (!entrance.secured) return true;
    orderCivilian(state, c.id, { kind: 'auto' });
    return false;
  });
}

const SPOKEN = { N: 'north', NE: 'north-east', E: 'east', SE: 'south-east', S: 'south', SW: 'south-west', W: 'west', NW: 'north-west' };
const SIGNALS = { SOS: 'An SOS on a rooftop', flashlight: 'A flashlight signalling', smoke: 'Smoke rising',
  Radio: 'Radio: survivors', 'Word of mouth': 'They tell you of others' };
function reveal(state, group, source) {
  if (!group || group.state !== 'hidden') return fail('No new signals');
  const z = state.zombie, p = z.player;
  group.state = 'spotted';
  const direction = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
  const bearing = Math.round(Math.atan2(group.x - p.x, p.y - group.y) * 4 / Math.PI);
  const compass = direction[(bearing + direction.length) % direction.length];
  const where = SPOKEN[compass], what = SIGNALS[source] ?? source;
  z.survivalNotice = { groupId: group.id, source, direction: compass, text: `${what} to the ${where}` };
  return { ok: true, id: group.id, direction: compass };
}

export function radioReveal(state) {
  const z = state.zombie, origin = centerOf(doorNodes(state).ground);
  const hidden = z.survivors?.filter(g => g.state === 'hidden') ?? [];
  hidden.sort((a, b) => distance(a, origin) - distance(b, origin));
  return reveal(state, hidden[0], 'Radio');
}

export function survivorNeed(state, group) {
  const tiles = group.need.tiles.filter(node => state.zombie.rubble[node]);
  const waiting = group.situation === 'holdout' && !state.zombie.hq.established;
  return { ...group.need, tiles, waiting };
}

export function survivorReady(state, group) {
  const need = survivorNeed(state, group);
  return !need.waiting && !need.amount && !need.tiles.length;
}

export function contactSurvivor(state, id) {
  const z = state.zombie, group = z.survivors?.find(g => g.id === id);
  if (!group || !['spotted', 'contacted'].includes(group.state)) return fail('Choose a spotted group');
  if (z.player.layer !== group.layer || distance(z.player, group) > rules().contactRange || !citySight(state, z.player, group, false)) return fail('Move closer');
  if (group.state === 'spotted') {
    group.state = 'contacted';
  } else if (survivorReady(state, group)) {
    group.state = 'following';
  } else if (group.need.amount > 0) {
    const carry = z.player.carry, resource = group.need.resource;
    const amount = Math.min(carry[resource], group.need.amount);
    if (!amount) return fail(`Bring ${resource}`);
    carry[resource] -= amount;
    group.need.amount -= amount;
  }
  return { ok: true, state: group.state, need: survivorNeed(state, group) };
}

export function damageFollower(state, group, damage) {
  if (group.state !== 'following') return;
  group.hurt = rules().attackWindup;
  group.hp -= damage;
  while (group.hp <= 0 && group.size > 0) {
    group.size--;
    if (group.size) group.hp += group.maxHp;
  }
  if (!group.size) {
    group.hp = 0;
    group.state = 'dead';
    delete group.work;
  }
}

function join(state, group) {
  const z = state.zombie;
  group.state = 'joined';
  delete group.work;
  for (let i = 0; i < group.size; i++) {
    z.civilians.push({ id: state.nextId++, job: 'idle', site: null, home: 'keep' });
  }
  z.joinedSurvivors += group.size;
  deposit(state, { ...group.brings });
  reveal(state, z.survivors.find(g => g.state === 'hidden'), 'Word of mouth');
  z.checkpointRequest = `${group.name} joined`;
}

function follow(state, group, dt) {
  const z = state.zombie, p = z.player;
  const goal = p.node;
  const work = group.work ??= {};
  if (work.goals?.[0] !== goal && !work.transition) setPath(state, group, [goal], 'following', W, N);
  walk(state, group, dt * (group.situation === 'injured' ? rules().injuredSpeed : 1), W, N);
  if (group.layer === 0 && z.hq.entrances.some(d => d.state !== 'blocked' &&
    distance(group, centerOf(d.node)) <= rules().joinRange &&
    (citySight(state, group, centerOf(d.node), false) || d.state === 'barricaded' && group.node === d.outside))) join(state, group);
}

export function stepSurvival(state, dt) {
  const z = state.zombie, p = z.player;
  if (!p?.alive || state.phase !== 'live') return;
  const radius = p.layer === 1 ? rules().elevatedVision : rules().vision;
  for (const cache of z.caches) {
    const point = centerOf(cache.node);
    if (!cache.seen && distance(p, point) <= radius && citySight(state, p, point)) cache.seen = true;
  }
  for (const group of z.survivors) {
    if (group.state === 'hidden' && distance(p, group) <= radius) {
      const b = buildingOf(z, group.buildingId);
      const clues = group.clue === 'flashlight' ? b.storeys[storeyOf(group.node)].windows.map(w => centerOf(w.node % N))
        : [centerOf(group.node % N + N)];
      if (citySight(state, p, group) || clues.some(clue => citySight(state, p, clue))) reveal(state, group, group.clue);
    }
    if (group.state === 'following') {
      group.hurt = Math.max(0, group.hurt - dt);
      follow(state, group, dt);
    }
  }
  if (z.secureOrders.length) workEntrances(state, dt);
  stepClearance(state, dt);
  stepDemolition(state, dt);
  if (p.carry.food || p.carry.salvage) z.suppliesFound = true;
  if (z.hq.established && !z.fortifiedWall &&
      (z.structures.some(s => s.type === 'wall' && s.hp > 0) || z.blueprints.some(b => b.type === 'wall'))) z.fortifiedWall = true;
}

export function survivalObjectives(state) {
  const z = state.zombie;
  if (z.campaign !== 'survival' || z.survived) return [];
  if (!z.joinedSurvivors) {
    if (z.survivors.some(g => g.state === 'following')) return ['Bring them home'];
    if (z.player.carry.food + z.player.carry.salvage === 0 && !z.suppliesFound) return ['Find supplies'];
    return ['Find someone (follow the signal)'];
  }
  if (!z.hq.established) {
    // Staying at the refuge is allowed: starting its entrance work commits to it.
    if (z.hq.candidateId !== z.city.refugeId || z.hq.entrances.some(e => e.progress > 0)) {
      return [buildingOf(z, z.hq.candidateId).cleared ? 'Secure its entrances' : 'Check every room'];
    }
    if (z.candidates.filter(c => c.id !== z.city.refugeId && c.inspected).length < rules().inspectionCount) return ['Inspect three possible headquarters'];
    return ['Claim one (or secure the refuge)'];
  }
  if (!z.civilians.some(c => c.alive !== false && c.job !== 'idle') && !z.fortifiedWall) return ['Give your survivor a job (Tactical)'];
  if (!z.fortifiedWall) return ['Plan a wall'];
  return ['Survive the first horde'];
}
