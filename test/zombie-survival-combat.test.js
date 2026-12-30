import test from 'node:test';
import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { CONFIG } from '../src/config.js';
import { createZombieState, deserializeZombie, restoreCheckpoint, serializeZombie, stepZombie } from '../src/sim/zombie/zombie.js';
import { centerOf, graph, W } from '../src/sim/zombie/graph.js';
import { spawnZombie } from '../src/sim/zombie/combat.js';
import { initializeAmbient, stepAmbient } from '../src/sim/zombie/ambient.js';
import { setPlayerInput } from '../src/sim/zombie/player.js';

const { dt, survival: r } = CONFIG.zombie;
const place = (unit, node) => Object.assign(unit, centerOf(node), { node });
function advance(state, seconds) {
  for (let i = 0; i < Math.round(seconds / dt); i++) stepZombie(state);
}
function arena() {
  const state = createZombieState(123, { campaign: 'survival' });
  const { walk } = graph(state);
  state.zombie.zombies = state.zombie.zombies.filter(a => !a.dormant);
  const length = 2 * r.noticeRange + 3;
  const start = walk.findIndex((_, i) => i % W <= W - length && walk.subarray(i, i + length).every(Boolean) && state.zombie.roads.subarray(i, i + length).every(Boolean));
  assert.ok(start >= 0, 'a clear lane for the encounter');
  place(state.zombie.player, start);
  return { state, start, player: state.zombie.player };
}
function wanderer(state, node, kind = 'shambler') {
  const { x, y } = centerOf(node);
  const unit = spawnZombie(state, { x: Math.floor(x), y: Math.floor(y), exact: true, ambient: 'wanderer', kind });
  place(unit, node);
  return unit;
}

test('survival: a hunter chases by sight, remembers the last contact, then resumes roaming', () => {
  const { state, start, player } = arena();
  const unit = wanderer(state, start + r.noticeRange);
  advance(state, .5);
  assert.equal(unit.survivalTarget.node, start);
  assert.ok(unit.x < player.x + r.noticeRange);
  place(player, start + 2 * r.noticeRange + 2);
  advance(state, r.giveUpSeconds - dt);
  assert.equal(unit.survivalTarget.node, start);
  stepZombie(state);
  assert.equal(unit.survivalTarget, undefined);
  assert.ok(unit.roam.length > 0);
});

test('survival: attacks wind up, respect the interval and use the kind multiplier', () => {
  for (const kind of ['shambler', 'runner', 'brute']) {
    const { state, start, player } = arena();
    const unit = wanderer(state, start, kind);
    unit.x += .5;
    const damage = r.attackDamage * CONFIG.zombie.kinds[kind].unitDpsMultiplier;
    advance(state, r.attackWindup - dt);
    assert.equal(player.hp, player.maxHp);
    stepZombie(state);
    assert.equal(player.hp, player.maxHp - damage);
    advance(state, r.attackInterval - dt);
    assert.equal(player.hp, player.maxHp - damage);
    stepZombie(state);
    assert.equal(player.hp, player.maxHp - 2 * damage);
  }
});

test('survival: a wall blocks sight but a sprint can be heard around it', () => {
  const { state, start } = arena();
  const z = state.zombie;
  const wall = centerOf(start + 2);
  z.structures.push({ id: state.nextId++, type: 'wall', x: Math.floor(wall.x), y: Math.floor(wall.y),
    hp: CONFIG.zombie.wallHp, maxHp: CONFIG.zombie.wallHp });
  z.structureRevision++;
  const unit = wanderer(state, start + r.hearingRange + 1);
  stepZombie(state);
  assert.equal(unit.survivalTarget, undefined);
  setPlayerInput(state, { forward: 1, yaw: Math.PI / 2, sprint: true });
  stepZombie(state);
  assert.equal(unit.survivalTarget.node, start);
});

test('survival: the single-storey roof is accessible to a hunter through its ladder', () => {
  const state = createZombieState(123, { campaign: 'survival' });
  const stair = state.zombie.city.buildings.find(b => b.claimable && !b.cores.length).layout.stair;
  const roof = stair + W * W;
  place(state.zombie.player, roof);
  const unit = wanderer(state, stair);
  advance(state, .5);
  assert.equal(unit.climb.to, roof);
  assert.equal(unit.climb.transition, 'city-stair');
  advance(state, r.city.stairSeconds - .5);
  assert.equal(unit.layer, 1);
  assert.equal(state.zombie.player.hp, state.zombie.player.maxHp);
});

test('survival: a saved wind-up resolves at the original attack time', () => {
  const { state, start } = arena();
  const unit = wanderer(state, start);
  advance(state, r.attackWindup - dt);
  assert.ok(unit.survivalTarget.since != null);
  const restored = deserializeZombie(serializeZombie(state));
  assert.deepEqual(restored.zombie.zombies[0].survivalTarget, unit.survivalTarget);
  stepZombie(restored);
  assert.equal(restored.zombie.player.hp, restored.zombie.player.maxHp - r.attackDamage);
});

test('survival: three attackers can down the player, and restart restores the opening checkpoint', () => {
  const { state, start, player } = arena();
  for (let i = 0; i < 3; i++) wanderer(state, start);
  advance(state, 6);
  assert.equal(player.alive, false);
  assert.equal(player.hp, 0);
  assert.equal(state.phase, 'defeat');
  const tick = state.tick;
  stepZombie(state);
  assert.equal(state.tick, tick);
  const restored = restoreCheckpoint(state);
  assert.equal(restored.phase, 'live');
  assert.equal(restored.zombie.player.alive, true);
  assert.equal(restored.zombie.player.hp, player.maxHp);
  assert.equal(restored.zombie.buildingAt[restored.zombie.player.node], restored.zombie.city.refugeId);
});

test('survival: a follower can be attacked independently of the player', () => {
  const { state, start, player } = arena();
  const group = state.zombie.survivors[0];
  Object.assign(group, { state: 'following', hp: r.survivorHp });
  place(group, start + 4);
  wanderer(state, group.node);
  advance(state, r.attackWindup);
  assert.equal(group.hp, r.survivorHp - r.attackDamage);
  assert.equal(player.hp, player.maxHp);
});

test('survival: wanderer cap grows with joins up to the Classic limit and groups wait for establishment', () => {
  const state = createZombieState(123, { campaign: 'survival' });
  const z = state.zombie, ambient = initializeAmbient(state);
  state.time = r.wandererGrace;
  ambient.groupCountdown = 0;
  for (const [survived, joined, limit] of [[0, 0, 4], [3, 0, 6], [3, 2, 8], [3, 10, 10]]) {
    z.survived = survived;
    z.joinedSurvivors = joined;
    for (let i = 0; i < limit; i++) {
      ambient.wandererCountdown = 0;
      stepAmbient(state, dt);
    }
    assert.equal(z.zombies.filter(unit => unit.ambient === 'wanderer').length, limit);
    assert.ok(z.zombies.every(unit => ['wanderer', 'dormant'].includes(unit.ambient)));
  }
  z.hq.established = true;
  z.horde.countdown = r.firstHorde;
  stepAmbient(state, dt);
  assert.ok(z.zombies.some(unit => unit.ambient === 'group'));
});

test('survival: 60 live zombies and a player stay within the fixed-tick simulation budget', () => {
  const { state, start, player } = arena();
  const z = state.zombie;
  player.hp = player.maxHp = 1e9;
  initializeAmbient(state).wandererCountdown = 1e9;
  for (let i = 0; i < 60; i++) wanderer(state, start + 1 + i % r.noticeRange);
  const ticks = 3600, started = performance.now();
  for (let i = 0; i < ticks; i++) stepZombie(state);
  const elapsed = performance.now() - started;
  assert.equal(state.tick, ticks);
  assert.equal(z.zombies.filter(unit => unit.hp > 0 && !unit.neutralised).length, 60);
  assert.ok(player.hp < player.maxHp);
  assert.ok(elapsed / ticks < 1000 / 180, `${(elapsed / ticks).toFixed(3)} ms per tick`);
});
