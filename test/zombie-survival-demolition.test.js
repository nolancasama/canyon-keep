// SPEC §20: city demolition and the warehouse workshop, headless only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { CONFIG } from '../src/config.js';
import { createZombieState, serializeZombie, deserializeZombie, stepZombie } from '../src/sim/zombie/zombie.js';
import { demolitionStatus, orderDemolition, cancelDemolition, orderDismantle, stepDemolition } from '../src/sim/zombie/demolition.js';
import { buildingStatus, refreshStatuses, secureBuildingEntrance } from '../src/sim/zombie/clearance.js';
import { tiles } from '../src/sim/zombie/city-layout.js';
import { centerOf, graph, invalidate, N, W } from '../src/sim/zombie/graph.js';
import { playerInteraction, usePlayer, stepPlayer } from '../src/sim/zombie/player.js';
import { clearPayout } from '../src/sim/zombie/urban.js';
import { clearRubbleTile } from '../src/sim/zombie/terrain.js';
import { spawnZombie } from '../src/sim/zombie/combat.js';
import { constructionCost } from '../src/sim/zombie/buildings.js';
import { sweep } from './zombie-survival-sweep.js';

const rules = CONFIG.zombie.survival.city.demolition;
const start = () => createZombieState(42, { campaign: 'survival' });
const exterior = b => b.doors.filter(d => d.kind !== 'interior');
const stand = (unit, node) => Object.assign(unit, centerOf(node), { node, layer: node >= N ? 1 : 0 });
function building(state, predicate = () => true) {
  const z = state.zombie;
  const b = z.city.buildings.find(b => b.claimable && b.id !== z.city.refugeId &&
    !z.survivors.some(g => g.buildingId === b.id) && exterior(b).some(d => d.state === 'open') && predicate(b));
  assert.ok(b, 'a suitable building exists');
  return b;
}
function cleared(state, b) { sweep(state, b.id, { vacate: true }); }
function aimAtEntrance(state, b) {
  const d = exterior(b).find(d => d.state === 'open') ?? exterior(b)[0];
  const p = stand(state.zombie.player, d.outside), target = centerOf(d.node);
  p.yaw = Math.atan2(target.x - p.x, p.y - target.y);
  return d;
}
function workshop(state) {
  const z = state.zombie;
  const b = building(state, b => b.archetype === 'warehouse' && !tiles(b).some(t => z.rubble[t]) && b.doors.every(d => d.state === 'open'));
  cleared(state, b);
  state.salvage += 100;
  for (let i = 0; i < exterior(b).length; i++) assert.ok(secureBuildingEntrance(state, b.id, i, CONFIG.zombie.survival.secureSeconds).ok);
  refreshStatuses(state);
  assert.equal(buildingStatus(state, b.id).status, 'habitable');
  return b;
}

test('refusals protect the refuge, headquarters, survivor groups and uncleared buildings without leaks', () => {
  const state = start(), z = state.zombie;
  const refuge = z.city.refugeId;
  assert.equal(demolitionStatus(state, refuge).manual.ok, false);
  assert.match(demolitionStatus(state, refuge).manual.reason, /refuge|headquarters/i);
  const group = z.survivors[0], target = group.buildingId;
  assert.equal(demolitionStatus(state, target).manual.reason, 'Cannot demolish now');
  group.state = 'spotted';
  assert.equal(demolitionStatus(state, target).manual.reason, 'Survivors are sheltering here');
  const b = building(state);
  assert.equal(demolitionStatus(state, b.id).manual.reason, 'Clear the building first');
  assert.equal(orderDemolition(state, b.id, 'manual').ok, false);
  const ruin = z.city.buildings.find(b => !b.claimable);
  assert.equal(demolitionStatus(state, ruin.id).manual.ok, false);
  assert.equal(demolitionStatus(state, b.id).controlled.ok, false, 'controlled demolition needs a workshop');
  assert.equal(orderDemolition(state, b.id, 'invalid').ok, false);
});

test('manual player work pauses during compromise, resumes, and cancellation preserves progress', () => {
  const state = start(), z = state.zombie, b = building(state);
  cleared(state, b);
  assert.ok(orderDemolition(state, b.id, 'manual').ok);
  assert.equal(demolitionStatus(state, b.id).active.required, rules.secondsPerTileStorey * b.w * b.h * b.floors);
  aimAtEntrance(state, b);
  assert.equal(playerInteraction(state, 'dismantle').type, 'dismantle');
  usePlayer(state, 'dismantle'); stepPlayer(state, 1);
  const progress = demolitionStatus(state, b.id).active.progress;
  assert.ok(progress > 0);
  b.compromised = true; b.cleared = false; b.status = 'compromised';
  stepPlayer(state, 1);
  assert.equal(demolitionStatus(state, b.id).active.progress, progress);
  assert.ok(cancelDemolition(state, b.id).ok);
  b.compromised = false; b.cleared = true; b.status = 'cleared';
  assert.ok(orderDemolition(state, b.id, 'manual').ok);
  assert.equal(demolitionStatus(state, b.id).active.progress, progress);
  usePlayer(state, 'dismantle'); stepPlayer(state, 1);
  assert.ok(demolitionStatus(state, b.id).active.progress > progress);
});

test('manual completion holds for a person, then removes the building and leaves richer rubble', () => {
  const state = start(), z = state.zombie, b = building(state);
  cleared(state, b);
  const footprint = tiles(b), oldDoors = [...b.doors];
  assert.ok(orderDemolition(state, b.id, 'manual').ok);
  aimAtEntrance(state, b);
  b.demolition.progress = b.demolition.required - 0.5;
  // A living soldier on the roof holds completion, without exposing zombie information.
  const person = z.survivors[0], location = { x: person.x, y: person.y, node: person.node, layer: person.layer };
  stand(person, footprint[0] + N);
  usePlayer(state, 'dismantle'); stepPlayer(state, 1);
  stepZombie(state);
  assert.ok(b.claimable);
  assert.equal(demolitionStatus(state, b.id).active.held, true);
  Object.assign(person, location);
  const a = spawnZombie(state, { ...centerOf(footprint[0]), exact: true, ambient: 'wanderer' });
  stand(a, footprint[0]);
  const roof = spawnZombie(state, { ...centerOf(footprint[1]), exact: true, ambient: 'wanderer' });
  stand(roof, footprint[1] + N);
  stepZombie(state);
  assert.equal(b.demolished, 'manual');
  assert.equal(b.condition, 'collapsed');
  assert.equal(b.claimable, false);
  assert.deepEqual(b.doors, []);
  assert.equal(buildingStatus(state, b.id).status, 'demolished');
  assert.ok(!z.caches.some(c => c.buildingId === b.id));
  assert.ok(!(a.hp > 0) && !(roof.hp > 0));
  assert.ok(footprint.every(t => z.rubble[t] && !z.buildingAt[t] && !z.edges[t] && !z.windows[t] && !z.props[t]));
  assert.ok(oldDoors.every(d => !z.edges[d.node]));
  assert.ok(footprint.every(t => clearPayout(state, t) === rules.rubbleSalvage.manual));
  invalidate(state);
  assert.ok(footprint.every(t => !graph(state).walk[t + N]));
  const loaded = deserializeZombie(serializeZombie(state));
  assert.equal(buildingStatus(loaded, b.id).status, 'demolished');
  assert.ok(footprint.every(t => !loaded.zombie.buildingAt[t] && clearPayout(loaded, t) === rules.rubbleSalvage.manual));
  for (const t of footprint) clearRubbleTile(state, t % W, Math.floor(t / W));
  assert.ok(footprint.some(t => graph(state).walk[t]), 'the cleared lot is walkable');
});

test('a workshop discounts construction once and stops when compromised', () => {
  const state = start(), z = state.zombie, warehouse = workshop(state);
  const factor = CONFIG.zombie.survival.city.functions.workshopCostFactor;
  assert.equal(constructionCost(state, 100), 100 * factor);
  const second = z.city.buildings.find(b => b.claimable && b.archetype === 'warehouse' && b !== warehouse);
  if (second) {
    const status = second.status;
    second.status = 'habitable';
    assert.equal(constructionCost(state, 100), 100 * factor);
    second.status = status;
  }
  warehouse.compromised = true;
  warehouse.cleared = false;
  warehouse.status = 'compromised';
  assert.equal(constructionCost(state, 100), 100);
});

test('assigned civilian labour advances a manual order at the entrance', () => {
  const state = start(), z = state.zombie, b = building(state);
  cleared(state, b);
  const door = exterior(b)[0];
  const c = { id: state.nextId++, job: 'idle', site: null, home: 'keep', ...centerOf(door.outside), node: door.outside };
  z.civilians.push(c);
  assert.ok(orderDemolition(state, b.id, 'manual').ok);
  assert.ok(orderDismantle(state, [c.id], b.id).ok);
  c.work.state = 'holding';
  stepDemolition(state, 2);
  assert.equal(demolitionStatus(state, b.id).active.progress, 2);
  b.compromised = true; b.cleared = false; b.status = 'compromised';
  stepDemolition(state, 2);
  assert.equal(demolitionStatus(state, b.id).active.progress, 2);
});

test('controlled charges require the workshop, spend stock, and persist through a held fuse', () => {
  const state = start(), z = state.zombie, b = building(state, b => b.archetype !== 'warehouse');
  assert.equal(orderDemolition(state, b.id, 'controlled').ok, false);
  const warehouse = workshop(state);
  assert.match(buildingStatus(state, warehouse.id).function.text, /Workshop/);
  state.salvage = rules.chargeSalvage - 1;
  assert.equal(orderDemolition(state, b.id, 'controlled').ok, false);
  state.salvage = rules.chargeSalvage + 10;
  assert.ok(orderDemolition(state, b.id, 'controlled').ok);
  assert.equal(state.salvage, 10);
  aimAtEntrance(state, b);
  assert.equal(playerInteraction(state, 'charges').duration, rules.plantSeconds);
  usePlayer(state, 'charges'); stepPlayer(state, rules.plantSeconds);
  assert.equal(demolitionStatus(state, b.id).active.planted, true);
  const copy = deserializeZombie(serializeZombie(state));
  assert.deepEqual(demolitionStatus(copy, b.id).active, demolitionStatus(state, b.id).active);
  stand(copy.zombie.player, tiles(b)[0] + N);
  const fuse = demolitionStatus(copy, b.id).active.fuse;
  stepZombie(copy);
  assert.equal(demolitionStatus(copy, b.id).active.fuse, fuse);
  assert.equal(demolitionStatus(copy, b.id).active.held, true);
});

test('a controlled blast wakes a dormant zombie in a nearby building', () => {
  const state = start(), z = state.zombie;
  workshop(state);
  const b = building(state, b => b.archetype !== 'warehouse' && z.city.buildings.some(n => n.claimable && n !== b &&
    Math.hypot(n.x + n.w / 2 - (b.x + b.w / 2), n.y + n.h / 2 - (b.y + b.h / 2)) < rules.blastWakeRadius - 2));
  const neighbour = z.city.buildings.find(n => n.claimable && n !== b &&
    Math.hypot(n.x + n.w / 2 - (b.x + b.w / 2), n.y + n.h / 2 - (b.y + b.h / 2)) < rules.blastWakeRadius - 2);
  const node = tiles(neighbour)[0];
  const sleeper = spawnZombie(state, { ...centerOf(node), exact: true, ambient: 'wanderer' });
  stand(sleeper, node);
  Object.assign(sleeper, { home: neighbour.id, dormant: true });
  state.salvage += rules.chargeSalvage;
  assert.ok(orderDemolition(state, b.id, 'controlled').ok);
  aimAtEntrance(state, b);
  usePlayer(state, 'charges'); stepPlayer(state, rules.plantSeconds);
  stepDemolition(state, rules.fuseSeconds);
  assert.equal(b.demolished, 'controlled');
  assert.ok(!sleeper.dormant);
  assert.equal(clearPayout(state, tiles(b)[0]), rules.rubbleSalvage.controlled);
  assert.ok(rules.rubbleSalvage.manual > rules.rubbleSalvage.controlled);
});

test('old v15 saves load and classic mode refuses demolition', () => {
  const state = start(), old = JSON.parse(serializeZombie(state));
  const restored = deserializeZombie(JSON.stringify(old));
  assert.equal(restored.zombie.city.version, 3);
  const classic = createZombieState(42);
  assert.equal(orderDemolition(classic, 1, 'manual').ok, false);
  assert.equal(orderDismantle(classic, [], 1).ok, false);
});
