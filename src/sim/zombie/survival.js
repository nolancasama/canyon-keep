import { CONFIG } from '../../config.js';
import { createRng, random } from '../rng.js';
import { W, N, graph, centerOf, doorNodes, invalidate } from './graph.js';
import { generateUrban } from './urban.js';
import { generateFertile, isFertile, raiseSiteBuildings, setRubbleTile } from './terrain.js';
import { syncGarrison } from './garrison.js';
import { orderCivilian, setPath, walk } from './work.js';
import { stockCapacity } from './economy.js';

const rules = () => CONFIG.zombie.survival;
const fail = reason => ({ ok: false, reason });
const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const tile = (x, y, layer = 0) => ({ x, y, node: y * W + x + layer * N });
const pick = (rng, options) => options[Math.floor(random(rng) * options.length)];
const integer = (rng, min, max) => min + Math.floor(random(rng) * (max - min + 1));
const center = site => ({ x: site.x + site.w / 2, y: site.y + site.h / 2 });
const sides = ({ x, y }) => [
  tile(x + 1, y + 3), tile(x - 1, y + 1), tile(x + 1, y - 1), tile(x + 3, y + 1)
];

function candidate(site, rng) {
  const r = rules();
  return {
    id: site.building, archetype: site.use, x: site.x, y: site.y, w: site.w, h: site.h,
    door: sides(site)[0], hatch: tile(site.x + 1, site.y + 2, 1),
    condition: site.use === 'refuge' ? 1 : r.conditionMin + random(rng) * (r.conditionMax - r.conditionMin),
    inspected: false, claimed: false
  };
}

function headquarters(site, choice) {
  const stats = rules().hq[choice.archetype];
  const entrances = sides(site).slice(0, stats.entrances)
    .map((point, index) => ({ ...point, index, progress: 0, secured: false }));
  return { ...stats, entrances, archetype: choice.archetype, candidateId: choice.id, established: false };
}

// An active footprint belongs to the keep graph. Keep the original site and
// its pieces together so moving the anchor restores the exact old building.
function takeSite(state, choice) {
  const z = state.zombie;
  const site = z.sites.find(s => s.building === choice.id);
  const pieces = z.structures.filter(s => s.building === choice.id);
  z.sites = z.sites.filter(s => s !== site);
  z.structures = z.structures.filter(s => s.building !== choice.id);
  z.standbySite = { site, pieces };
  z.hq = headquarters(site, choice);
  choice.claimed = true;
  for (const piece of pieces) setRubbleTile(state, piece.x, piece.y, false);
  for (const point of z.hq.entrances) setRubbleTile(state, point.x, point.y, false);
  z.structureRevision++;
  invalidate(state);
}

function addCaches(state, site, occupied) {
  const z = state.zombie;
  const points = [];
  for (const corner of [0, 2]) {
    points.push(tile(site.x + corner, site.y + 3), tile(site.x + 3, site.y + corner),
      tile(site.x + corner, site.y - 1), tile(site.x - 1, site.y + corner));
  }
  const available = points.filter(point => !occupied.has(point.node));
  for (const [index, spec] of (rules().caches[site.use] ?? []).entries()) {
    const { x, y, node } = available[index];
    occupied.add(node);
    z.caches.push({ ...spec, id: state.nextId++, buildingId: site.building, x, y, seen: false });
  }
}

function groupAt(state, site, index, rng, occupied) {
  const z = state.zombie, r = rules(), origin = center(z.keep);
  const situation = ['trapped', 'hungry', 'injured', pick(rng, ['trapped', 'hungry']), 'holdout'][index];
  const clue = ['SOS', 'flashlight', 'smoke', 'flashlight', 'smoke'][index];
  const points = sides(site).filter(point => !occupied.has(point.node))
    .sort((a, b) => distance(centerOf(a.node), origin) - distance(centerOf(b.node), origin));
  const door = index === 0 ? points.find(p => {
    const d = distance(centerOf(p.node), origin);
    return d >= r.firstMin && d <= r.firstMax;
  }) : points[0];
  const need = { resource: null, amount: 0, tiles: [] };
  if (situation === 'trapped') {
    const count = integer(rng, r.rubbleMin, r.rubbleMax);
    const dx = door.x - site.x - 1, dy = door.y - site.y - 1;
    const offsets = [[0, 0], [dy / 2, dx / 2], [-dy / 2, -dx / 2], [dx / 2, dy / 2]];
    for (const [x, y] of offsets) {
      const p = tile(door.x + x, door.y + y);
      if (occupied.has(p.node) || !graph(state).walk[p.node]) continue;
      setRubbleTile(state, p.x, p.y, true);
      occupied.add(p.node);
      need.tiles.push(p.node);
      if (need.tiles.length === count) break;
    }
  } else if (situation === 'hungry') {
    Object.assign(need, { resource: 'food', amount: r.needFood });
  } else if (situation === 'injured') {
    Object.assign(need, { resource: 'salvage', amount: r.injuredSalvage });
  }
  occupied.add(door.node);
  const size = situation === 'holdout' ? r.holdoutSize : integer(rng, r.groupMin, r.groupMax);
  return {
    id: state.nextId++, name: ['The Millers', 'Market crew', 'Night shift', 'The Parkers', 'North patrol'][index],
    size, ...centerOf(door.node), node: door.node, buildingId: site.building, situation, need, clue,
    state: 'hidden', hp: r.survivorHp, maxHp: r.survivorHp, hurt: 0,
    brings: { food: integer(rng, 0, r.bringsMax), salvage: integer(rng, 1, r.bringsMax) }
  };
}

export function startSurvival(state, seed) {
  const z = state.zombie, r = rules(), rng = createRng(seed);
  const k = z.keep;
  k.x += integer(rng, -r.refugeOffset, r.refugeOffset);
  k.y += integer(rng, -r.refugeOffset, r.refugeOffset);
  generateUrban(state, seed);
  generateFertile(state, seed);
  const refuge = {
    id: z.sites.length + 1, x: k.x, y: k.y, w: k.w, h: k.h, variant: 'depot', use: 'refuge',
    slots: CONFIG.zombie.sites.slots, reserve: 0, startingReserve: 0, discovered: true, target: 0
  };
  const archetypes = Object.keys(r.hq).filter(key => key !== 'refuge');
  const uses = Object.keys(r.caches);
  const groups = z.sites.slice(0, r.groupCount);
  for (const [index, site] of z.sites.entries()) {
    site.use = index < r.groupCount ? (index ? pick(rng, uses) : 'hardware') : archetypes.splice(integer(rng, 0, archetypes.length - 1), 1)[0];
  }
  z.sites.push(refuge);
  raiseSiteBuildings(state);
  z.caches = [];
  for (const site of z.sites) {
    for (const piece of z.structures) if (piece.building === site.building) piece.use = site.use;
  }
  const occupied = new Set(z.structures.map(s => s.y * W + s.x));
  z.candidates = [refuge, ...z.sites.slice(r.groupCount, -1)].map(site => candidate(site, rng));
  for (const choice of z.candidates) {
    for (const p of sides(choice).slice(0, r.hq[choice.archetype].entrances)) {
      occupied.add(p.node);
      setRubbleTile(state, p.x, p.y, false);
    }
  }
  takeSite(state, z.candidates[0]);
  z.survivors = groups.map((site, index) => groupAt(state, site, index, rng, occupied));
  for (const site of z.sites) addCaches(state, site, occupied);
  z.joinedSurvivors = 0;
  z.secureOrders = [];
  z.fortifiedWall = false;
}

const descriptions = {
  refuge: ['One entrance to secure', 'Little room for growth'],
  apartment: ['Most housing', 'Three entrances to defend'],
  warehouse: ['Most storage', 'Short sight lines'],
  office: ['Long sight lines', 'Limited storage'],
  supermarket: ['Food on arrival', 'Four entrances to defend']
};

export function inspectCandidate(state, id) {
  const z = state.zombie, choice = z.candidates?.find(c => c.id === id);
  if (!choice) return fail('Choose a headquarters candidate');
  choice.inspected = true;
  const origin = center(choice), radius = rules().inspectionRadius;
  const nearby = point => distance(origin, point) <= radius;
  const caches = z.caches.filter(c => c.amount > 0 && nearby({ x: c.x + .5, y: c.y + .5 }));
  let fertile = 0;
  for (let y = choice.y - radius; y <= choice.y + radius + 2; y++) {
    for (let x = choice.x - radius; x <= choice.x + radius + 2; x++) {
      if (nearby({ x: x + .5, y: y + .5 }) && isFertile(state, x, y)) fertile++;
    }
  }
  const [strength, weakness] = descriptions[choice.archetype];
  return {
    ok: true, ...structuredClone(choice), ...rules().hq[choice.archetype], strength, weakness,
    resources: { caches: caches.length, fertile, sites: z.sites.filter(s => s.reserve > 0 && nearby(center(s))).length },
    zombies: z.zombies.filter(a => a.hp > 0 && !a.neutralised && nearby(a)).length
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

export function relocateKeep(state, id) {
  const z = state.zombie, choice = z.candidates?.find(c => c.id === id);
  if (!choice || z.hq.established || z.hq.candidateId === id) return fail('Choose another available headquarters');
  const previous = z.standbySite;
  z.sites.push(previous.site);
  z.structures.push(...previous.pieces);
  for (const piece of previous.pieces) setRubbleTile(state, piece.x, piece.y, true);
  const firstClaim = !choice.claimed;
  takeSite(state, choice);
  const k = z.keep;
  k.x = choice.x;
  k.y = choice.y;
  k.hp = Math.round(k.maxHp * choice.condition);
  k.door.hp = k.door.maxHp;
  delete z.keepHitAt;
  if (firstClaim && z.hq.food) deposit(state, { food: z.hq.food });
  for (const task of z.secureOrders) orderCivilian(state, task.id, { kind: 'auto' });
  z.secureOrders = [];
  for (const c of z.civilians) {
    if (c.job === 'salvage' && c.site === z.standbySite.site.id) {
      c.job = 'idle';
      c.site = null;
      delete c.order;
    }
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
  if (!choice || z.hq.established) return fail('Choose an available headquarters');
  if (z.player?.layer !== 0 || distance(z.player, centerOf(choice.door.node)) > rules().player.reach) return fail('Stand at the door');
  return relocateKeep(state, id);
}

export function secureEntrance(state, index, dt) {
  const z = state.zombie, r = rules(), entrance = z.hq?.entrances[index];
  if (!entrance || entrance.secured || !Number.isFinite(dt) || dt <= 0) return fail('Choose an unsecured entrance');
  if (state.salvage < r.secureCost) return fail('Not enough salvage');
  entrance.progress = Math.min(r.secureSeconds, entrance.progress + dt);
  if (entrance.progress + 1e-9 >= r.secureSeconds) {
    entrance.secured = true;
    entrance.progress = r.secureSeconds;
    state.salvage -= r.secureCost;
    if (z.hq.entrances.every(e => e.secured)) {
      z.hq.established = true;
      z.horde.countdown = r.firstHorde;
      z.checkpointRequest = 'Headquarters established';
      syncGarrison(state);
    }
  }
  return { ok: true, secured: entrance.secured, progress: entrance.progress };
}

export function orderSecureEntrance(state, id, index) {
  const z = state.zombie, entrance = z.hq?.entrances[index];
  if (!entrance || entrance.secured) return fail('Choose an unsecured entrance');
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
    const entrance = z.hq.entrances[task.index];
    if (!c || c.order?.kind !== 'move' || c.order.node !== entrance.node) return false;
    if (!entrance.secured && c.work?.state === 'holding' && !c.sheltered && !z.alarm?.active) {
      secureEntrance(state, task.index, dt);
    }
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
  if (z.player.layer !== group.layer || distance(z.player, group) > rules().contactRange) return fail('Move closer');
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
  const goal = p.layer === 0 ? p.node : doorNodes(state).ground;
  const work = group.work ??= {};
  if (work.goals?.[0] !== goal && !work.transition) setPath(state, group, [goal], 'following', W, N);
  walk(state, group, dt * (group.situation === 'injured' ? rules().injuredSpeed : 1), W, N);
  if (group.layer === 0 && distance(group, centerOf(doorNodes(state).ground)) <= rules().joinRange) join(state, group);
}

export function stepSurvival(state, dt) {
  const z = state.zombie, p = z.player;
  if (!p?.alive || state.phase !== 'live') return;
  const radius = p.layer === 1 ? rules().elevatedVision : rules().vision;
  for (const cache of z.caches) {
    if (!cache.seen && distance(p, { x: cache.x + .5, y: cache.y + .5 }) <= radius) cache.seen = true;
  }
  for (const group of z.survivors) {
    if (group.state === 'hidden' && distance(p, group) <= radius) reveal(state, group, group.clue);
    if (group.state === 'following') {
      group.hurt = Math.max(0, group.hurt - dt);
      follow(state, group, dt);
    }
  }
  if (z.secureOrders.length) workEntrances(state, dt);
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
    if (z.hq.archetype !== 'refuge' || z.hq.entrances.some(e => e.progress > 0)) return ['Secure its entrances'];
    if (z.candidates.filter(c => c.archetype !== 'refuge' && c.inspected).length < rules().inspectionCount) return ['Inspect three possible headquarters'];
    return ['Claim one (or secure the refuge)'];
  }
  if (!z.civilians.some(c => c.alive !== false && c.job !== 'idle') && !z.fortifiedWall) return ['Give your survivor a job (Tactical)'];
  if (!z.fortifiedWall) return ['Plan a wall'];
  return ['Survive the first horde'];
}
