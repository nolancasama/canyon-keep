import test from 'node:test';
import assert from 'node:assert/strict';
import { CONFIG } from '../src/config.js';
import { ZOMBIE_MAP } from '../src/data/zombie/map.js';
import {
  createZombieState, deserializeZombie, serializeZombie, zombieApi, stepZombie, hordeSize
} from '../src/sim/zombie/zombie.js';
import {
  claimHQ, contactSurvivor, deposit, inspectCandidate, radioReveal, relocateKeep,
  secureEntrance, stepSurvival, survivorReady, survivalObjectives, orderSecureEntrance
} from '../src/sim/zombie/survival.js';
import { W, centerOf, doorNodes, graph, keepRoofNodes } from '../src/sim/zombie/graph.js';
import { firingPositions } from '../src/sim/zombie/garrison.js';
import { shelterTiles } from '../src/sim/zombie/civilians.js';
import { dropOffPoints } from '../src/sim/zombie/work.js';
import { clearRubbleTile } from '../src/sim/zombie/terrain.js';
import { housing, population, stockCapacity } from '../src/sim/zombie/economy.js';
import { unlocked } from '../src/sim/zombie/progression.js';
import { sweep } from './zombie-survival-sweep.js';

const cfg = CONFIG.zombie.survival;
const start = (seed = 42) => createZombieState(seed, { campaign: 'survival' });
const ok = result => { assert.equal(result.ok, true, result.reason); return result; };
function stand(state, node) {
  Object.assign(state.zombie.player, centerOf(node), { node });
}

function rescue(state) {
  const z = state.zombie, group = z.survivors[0];
  stand(state, group.node);
  stepSurvival(state, .1);
  assert.equal(group.state, 'spotted');
  ok(contactSurvivor(state, group.id));
  assert.equal(group.state, 'contacted');
  assert.equal(survivorReady(state, group), false);
  for (const tile of group.need.tiles) assert.ok(clearRubbleTile(state, tile % W, Math.floor(tile / W)));
  assert.equal(survivorReady(state, group), true);
  ok(contactSurvivor(state, group.id));
  assert.equal(group.state, 'following');
  stand(state, doorNodes(state).ground);
  stepSurvival(state, .1);
  assert.ok(group.work.path.length > 1);
  return group;
}

test('Survival uses the seeded urban generator, a shop anchor and five distinct resident buildings', () => {
  const state = start(), z = state.zombie;
  assert.deepEqual(z, start().zombie);
  assert.notDeepEqual(z.survivors, start(123).zombie.survivors);
  assert.equal(z.urbanVersion, 3);
  assert.equal(z.buildingAt[z.player.node], z.city.refugeId);
  assert.equal(z.player.weapon, 'crowbar');
  assert.equal(z.hq.archetype, 'shop');
  assert.equal(z.hq.established, false);
  assert.equal(z.horde.countdown, null);
  assert.equal(z.keep.food, 20);
  assert.equal(state.salvage, 40);
  assert.equal(population(state), 0);
  assert.equal(z.candidates.length, z.city.buildings.filter(b => b.claimable).length);
  assert.ok(new Set(z.candidates.map(c => c.archetype)).size >= 4);
  assert.equal(new Set(z.survivors.map(g => g.buildingId)).size, 5);
  for (const site of z.city.buildings.filter(b => b.claimable)) {
    const caches = z.caches.filter(c => c.buildingId === site.id);
    assert.deepEqual(caches.map(({ kind, resource, amount }) => [kind, resource, amount]), cfg.city.containers[site.use]);
  }
  const first = z.survivors[0];
  const distance = Math.hypot(first.x - z.keep.x - z.keep.w / 2, first.y - z.keep.y - z.keep.h / 2);
  assert.ok(distance >= 8 && distance <= 12);
  assert.equal(first.clue, 'SOS');
  assert.ok(first.need.tiles.length >= 2 && first.need.tiles.length <= 4);
  assert.ok(first.need.tiles.every(t => z.rubble[t]));
  assert.equal(z.survivors[1].need.amount, 10);
  assert.equal(z.survivors[1].clue, 'flashlight');
  assert.equal(z.survivors[4].size, 3);
  assert.equal(z.totalZombies, Math.round(hordeSize(1, 42) * .25));
  stepZombie(state);
  assert.equal(z.horde.countdown, null);
  assert.equal(z.horde.active, false);
});

test('Claims move the anchor and all its graph clients, restore the shop and reset entrance work', () => {
  const state = start(), z = state.zombie;
  const old = doorNodes(state), refuge = z.candidates[0], original = { housing: housing(state), storage: stockCapacity(state) };
  const choice = z.candidates.find(c => c.archetype === 'apartment' && c.condition === 'intact' &&
    z.city.buildings[c.id - 1].doors.filter(d => d.kind !== 'interior').length > 1 &&
    !z.zombies.some(a => z.buildingAt[a.node] === c.id));
  assert.equal(claimHQ(state, choice.id).ok, false);
  sweep(state, choice.id);
  stand(state, choice.door.node);
  ok(claimHQ(state, choice.id));
  assert.deepEqual(doorNodes(state), { ground: choice.door.node, roof: choice.hatch.node });
  assert.equal(z.keep.hp, z.keep.maxHp);
  assert.equal(graph(state).roof[old.roof % (W * W)], 1);
  assert.equal(z.buildingAt[old.roof % (W * W)], refuge.id);
  assert.ok(shelterTiles(state, 'keep').every(node => z.buildingAt[node] === choice.id));
  assert.deepEqual(dropOffPoints(state), z.hq.entrances.map(d => d.node));
  assert.equal(housing(state), original.housing);
  assert.equal(stockCapacity(state), original.storage);
  assert.equal(unlocked(state, 'wall'), false);
  ok(secureEntrance(state, 0, cfg.secureSeconds));
  assert.equal(z.horde.countdown, null);
  assert.equal(z.hq.established, false);
  const other = z.candidates.find(c => c.archetype === 'warehouse');
  sweep(state, other.id, { vacate: true });
  ok(relocateKeep(state, other.id));
  assert.ok(z.hq.entrances.every(e => !e.secured && !e.progress));
  for (const e of z.hq.entrances) ok(secureEntrance(state, e.index, cfg.secureSeconds));
  assert.equal(z.hq.established, true);
  assert.equal(housing(state), z.hq.housing);
  assert.equal(stockCapacity(state), z.hq.storage);
  assert.equal(z.horde.countdown, 360);
  assert.ok(unlocked(state, 'wall'));
  assert.ok(firingPositions(state).every(p => keepRoofNodes(state).includes(p.node)));
  assert.equal(relocateKeep(state, refuge.id).ok, false);
  const restored = deserializeZombie(serializeZombie(state));
  assert.deepEqual(restored.zombie.hq, z.hq);
  assert.deepEqual(doorNodes(restored), doorNodes(state));
  assert.deepEqual(doorNodes(createZombieState()), oldClassicDoor());
  assert.deepEqual(ZOMBIE_MAP.keep, { x: 30, y: 30, w: 3, h: 3 });
});

function oldClassicDoor() {
  return { ground: 33 * W + 31, roof: W * W + 32 * W + 31 };
}

test('A rescue follows its graph route and joins with possessions and a new lead', () => {
  const state = start(), z = state.zombie;
  const group = rescue(state);
  for (let i = 0; i < 600 && group.state === 'following'; i++) {
    stepSurvival(state, .1);
  }
  assert.equal(group.state, 'joined');
  assert.equal(z.civilians.length, group.size);
  assert.ok(z.civilians.every(c => c.home === 'keep' && c.job === 'idle'));
  assert.equal(state.salvage, 40 + group.brings.salvage);
  assert.equal(z.keep.food, 20 + group.brings.food);
  assert.equal(z.survivors[1].state, 'spotted');
  assert.equal(z.survivalNotice.source, 'Word of mouth');
  assert.equal(z.checkpointRequest, group.name + ' joined');
  const hungry = z.survivors[1];
  stand(state, hungry.node);
  ok(contactSurvivor(state, hungry.id));
  z.player.carry.food = 10;
  ok(contactSurvivor(state, hungry.id));
  assert.equal(z.player.carry.food, 0);
  assert.equal(hungry.need.amount, 0);
  ok(contactSurvivor(state, hungry.id));
  assert.equal(hungry.state, 'following');
});

test('Radio locates the nearest hidden group and holdouts await establishment', () => {
  const state = start(), z = state.zombie;
  stepSurvival(state, .1);
  const origin = centerOf(doorNodes(state).ground);
  const distance = g => Math.hypot(g.x - origin.x, g.y - origin.y);
  const expected = z.survivors.filter(g => g.state === 'hidden').sort((a, b) => distance(a) - distance(b))[0];
  assert.equal(ok(radioReveal(state)).id, expected.id);
  assert.equal(expected.state, 'spotted');
  const holdout = z.survivors.at(-1);
  stand(state, holdout.node);
  stepSurvival(state, .1);
  ok(contactSurvivor(state, holdout.id));
  assert.equal(survivorReady(state, holdout), false);
  ok(secureEntrance(state, 0, cfg.secureSeconds));
  assert.equal(survivorReady(state, holdout), true);
  ok(contactSurvivor(state, holdout.id));
  assert.equal(holdout.state, 'following');
});

test('Survival objectives react to the rescue, inspection, claim, staffing and first wall', () => {
  const state = start(), z = state.zombie, api = zombieApi(() => state);
  const objective = expected => assert.deepEqual(survivalObjectives(state), [expected]);
  objective('Find supplies');
  z.player.carry.salvage = 1;
  objective('Find someone (follow the signal)');
  const group = rescue(state);
  objective('Bring them home');
  for (let i = 0; i < 600 && group.state === 'following'; i++) stepSurvival(state, .1);
  objective('Inspect three possible headquarters');
  for (const choice of z.candidates.slice(1, 4)) ok(inspectCandidate(state, choice.id));
  objective('Claim one (or secure the refuge)');
  const choice = z.candidates.find(c => c.archetype === 'warehouse');
  sweep(state, choice.id, { vacate: true });
  stand(state, choice.door.node);
  ok(claimHQ(state, choice.id));
  objective('Secure its entrances');
  for (const e of z.hq.entrances) ok(secureEntrance(state, e.index, cfg.secureSeconds));
  objective('Give your survivor a job (Tactical)');
  ok(api.setBuilderCrew(1));
  objective('Plan a wall');
  const load = { salvage: 1000, food: 10 };
  ok(deposit(state, load));
  assert.equal(state.salvage + z.keep.food, stockCapacity(state));
  assert.ok(load.salvage > 0);
  const wall = graph(state).adj[choice.door.outside].map(edge => centerOf(edge.node))
    .find(p => p.layer === 0 && api.preview('wall', Math.floor(p.x), Math.floor(p.y)).ok);
  assert.ok(wall);
  ok(api.place('wall', Math.floor(wall.x), Math.floor(wall.y)));
  stepSurvival(state, .1);
  objective('Survive the first horde');
});

test('Civilian securing uses the same cost and duration', () => {
  const state = start(), z = state.zombie;
  const group = rescue(state);
  for (let i = 0; i < 600 && group.state === 'following'; i++) stepSurvival(state, .1);
  const salvage = state.salvage;
  ok(orderSecureEntrance(state, z.civilians[0].id, 0));
  for (let i = 0; i < 120 && !z.hq.established; i++) stepZombie(state, .1);
  assert.equal(z.hq.established, true);
  assert.equal(state.salvage, salvage - cfg.secureCost);
  assert.equal(z.civilians[0].job, 'idle');
});
