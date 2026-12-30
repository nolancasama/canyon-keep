import test from 'node:test';
import assert from 'node:assert/strict';
import { CONFIG } from '../src/config.js';
import { createGame } from '../src/sim/campaign.js';
import { createZombieState, serializeZombie, deserializeZombie, stepZombie, hordeSize } from '../src/sim/zombie/zombie.js';
import { W, N, centerOf, doorNodes, graph, keepRoofNodes } from '../src/sim/zombie/graph.js';
import { population, housing } from '../src/sim/zombie/economy.js';
import { secureEntrance, relocateKeep } from '../src/sim/zombie/survival.js';
import { shelterTiles } from '../src/sim/zombie/civilians.js';
import { dropOffPoints } from '../src/sim/zombie/work.js';
import { clearRubbleTile } from '../src/sim/zombie/terrain.js';
import { firingPositions } from '../src/sim/zombie/garrison.js';
import { sweep } from './zombie-survival-sweep.js';

const { survival: cfg, dt } = CONFIG.zombie;
const game = () => createGame({ stage: 'zombie', campaign: 'survival', seed: 42 });

test('survival: switching views and pausing leave the body alone until a running tick', () => {
  const { state, api: { zombie: api } } = game();
  const p = state.zombie.player, initial = structuredClone(p);
  assert.equal(api.survivalStatus().view, 'first-person');
  api.setSpeed(4);
  assert.equal(state.speed, 1);
  api.setPlayerInput({ yaw: 0, forward: 1 });
  api.setPlayerView('tactical');
  assert.equal(state.speed, 4);
  api.pause();
  stepZombie(state);
  assert.deepEqual(p, initial);
  api.pause();
  stepZombie(state);
  assert.deepEqual(p, initial);
  api.setPlayerView('first-person');
  assert.equal(state.speed, 1);
  api.setPlayerInput({ yaw: initial.yaw, forward: 1 });
  assert.deepEqual(p, initial);
  stepZombie(state);
  assert.ok(Math.hypot(p.x - initial.x, p.y - initial.y) > 0);
  const status = api.survivalStatus();
  status.player.hp = 0;
  assert.equal(p.hp, p.maxHp);
});

test('survival: the route and state of a moving group survive a v16 save', () => {
  const { state } = game(), z = state.zombie, group = z.survivors[0];
  for (const tile of group.need.tiles) clearRubbleTile(state, tile % W, Math.floor(tile / W));
  group.state = 'following';
  stepZombie(state);
  assert.ok(group.work.path.length > 1);
  const save = serializeZombie(state);
  assert.equal(JSON.parse(save).version, 16);
  const copy = deserializeZombie(save);
  assert.deepEqual(copy.zombie.survivors, z.survivors);
  assert.deepEqual(copy.zombie.candidates, z.candidates);
  assert.deepEqual(copy.zombie.caches, z.caches);
  assert.deepEqual(copy.zombie.hq, z.hq);
  for (let i = 0; i < 10; i++) {
    stepZombie(state);
    stepZombie(copy);
  }
  assert.deepEqual(copy.zombie.survivors, z.survivors);
});

test('survival: relocation moves the graph, shelter and windows and preserves the old building on reload', () => {
  const { state } = game(), z = state.zombie;
  const old = z.hq.candidateId, choice = z.candidates.find(c => c.archetype === 'office' && c.condition === 'intact');
  const before = doorNodes(state);
  sweep(state, choice.id, { vacate: true });
  assert.ok(relocateKeep(state, choice.id).ok);
  assert.notEqual(doorNodes(state).ground, before.ground);
  assert.ok(shelterTiles(state, 'keep').every(n => z.buildingAt[n % N] === choice.id));
  assert.equal(dropOffPoints(state)[0], choice.door.node);
  assert.ok(keepRoofNodes(state).includes(choice.hatch.node));
  assert.equal(graph(state).roof[before.roof - N], 1);
  assert.equal(z.buildingAt[before.roof - N], old);
  assert.equal(firingPositions(state).length, 0);
  for (const entry of z.hq.entrances) assert.ok(secureEntrance(state, entry.index, cfg.secureSeconds).ok);
  assert.equal(housing(state), z.hq.housing);
  assert.equal(firingPositions(state).length, z.hq.windowPosts);
  const windows = z.city.buildings[choice.id - 1].storeys.slice(1).flatMap(l => l.windows);
  assert.ok(firingPositions(state).every(p => windows.some(w => w.node === p.node)));
  stepZombie(state);
  const copy = deserializeZombie(serializeZombie(state));
  assert.deepEqual(copy.zombie.hq, z.hq);
  assert.deepEqual(doorNodes(copy), doorNodes(state));
  assert.equal(copy.checkpoint.label, 'Headquarters established');
});

test('survival: securing by a civilian, then converting that idle civilian conserves population', () => {
  const { state, api: { zombie: api } } = game(), z = state.zombie;
  const group = z.survivors[0];
  const node = doorNodes(state).ground;
  Object.assign(group, centerOf(node), { node, state: 'following' });
  stepZombie(state);
  assert.equal(group.state, 'joined');
  const person = z.civilians[0], count = population(state), food = z.keep.food;
  assert.equal(api.recruit().ok, false);
  assert.ok(api.orderCivilian(person.id, { kind: 'secure', index: 0 }).ok);
  // Walk from the shelter tile across the sales floor before starting work.
  const travel = (z.keep.w + z.keep.h) / CONFIG.zombie.civilians.speed;
  for (let i = 0; i < Math.ceil((cfg.secureSeconds + travel) / dt) && !z.hq.established; i++) stepZombie(state);
  assert.ok(z.hq.established);
  assert.equal(z.horde.countdown, cfg.firstHorde);
  assert.equal(api.takeInSurvivor().ok, false);
  assert.equal(api.recruit(count + 1).ok, false);
  assert.ok(api.recruit().ok);
  assert.equal(z.reserve.length, 1);
  assert.equal(z.keep.food, food);
  assert.equal(population(state), count);
});

test('survival: establishment unlocks planning and starts the scaled first horde clock', () => {
  const { state, api: { zombie: api } } = game(), z = state.zombie;
  const { outside } = z.hq.entrances[0];
  const wall = graph(state).adj[outside].find(e => e.node < N && z.roads[e.node] && !z.rubble[e.node] &&
    !z.city.buildings.some(b => b.doors.some(d => d.outside === e.node)));
  const { x, y } = { x: wall.node % W, y: Math.floor(wall.node / W) };
  assert.equal(api.preview('wall', x, y).locked, true);
  assert.equal(api.callHordeNow().ok, false);
  stepZombie(state);
  assert.equal(api.hordeStatus().countdown, null);
  assert.ok(secureEntrance(state, 0, cfg.secureSeconds).ok);
  assert.ok(api.preview('wall', x, y).ok);
  assert.equal(api.hordeStatus().countdown, cfg.firstHorde);
  z.horde.countdown = dt;
  stepZombie(state);
  assert.ok(z.horde.active);
  assert.equal(z.schedule.length, Math.round(hordeSize(1, z.encounterSeed) * cfg.hordeFactors[0]));
  assert.equal(z.schedule.length, api.hordeStatus().total);
});

test('classic: v13 loads without a player or movable anchor', () => {
  const state = createZombieState(42, { settlementSeed: 42 });
  const save = serializeZombie(state);
  assert.equal(JSON.parse(save).version, 13);
  const copy = deserializeZombie(save);
  assert.equal(copy.zombie.campaign ?? 'classic', 'classic');
  assert.equal(copy.zombie.player, undefined);
  assert.equal(copy.zombie.keep.x, 30);
  assert.equal(copy.zombie.keep.y, 30);
  assert.deepEqual(doorNodes(copy), doorNodes());
});
