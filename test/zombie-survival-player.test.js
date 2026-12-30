import test from 'node:test';
import assert from 'node:assert/strict';
import { createGame } from '../src/sim/campaign.js';
import { CONFIG } from '../src/config.js';
import { centerOf, graph, doorNodes, surfaceHeight, approachNodes, N, W } from '../src/sim/zombie/graph.js';
import { spawnZombie } from '../src/sim/zombie/combat.js';
import { setRubbleTile } from '../src/sim/zombie/terrain.js';
import { clearPayout } from '../src/sim/zombie/urban.js';
import { damagePlayer } from '../src/sim/zombie/player.js';

function campaign({ calm = false } = {}) {
  const game = createGame({ stage: 'zombie', seed: 123, campaign: 'survival' });
  const { state } = game;
  // SPEC §19.2 seeds indoor zombies near most streets; tests of stamina, work
  // and building remove them so a waking zombie cannot interrupt the subject.
  if (calm) state.zombie.zombies = [];
  return { game, state, z: state.zombie, p: state.zombie.player, api: game.api.zombie };
}

function stand(state, node, yaw = 0) {
  Object.assign(state.zombie.player, centerOf(node), { node, yaw, h: surfaceHeight(state, node) });
}

// Find open ground independent of seeded rubble and building positions.
function field(state, suitable = () => true) {
  const nav = graph(state), z = state.zombie;
  for (let tile = W + 1; tile < N - W; tile++) {
    const { x, y } = centerOf(tile);
    if (x < 2 || x >= W - 2 || y < 2 || y >= W - 2) continue;
    if (![tile, tile - W, tile - 2 * W, tile + W, tile + 1, tile - 1].every(t =>
      nav.walk[t] && !z.rubble[t] && !z.buildingAt[t])) continue;
    if ([...z.caches, ...z.survivors, ...z.hq.entrances].some(t => Math.hypot(t.x - x, t.y - y) < 3)) continue;
    if (suitable(tile)) return tile;
  }
  assert.fail('Expected open ground');
}

test('Survival body moves on sim ticks only, including the timed roof transition', () => {
  const { api, state, p } = campaign({ calm: true });
  const stair = state.zombie.city.buildings.find(b => b.claimable && !b.cores.length).layout.stair;
  assert.equal(p.layer, 0);
  assert.equal(api.playerInteraction('ascend'), null);
  stand(state, stair);
  const initial = structuredClone(p);
  const duration = CONFIG.zombie.survival.city.stairSeconds;
  assert.equal(api.playerInteraction('ascend').type, 'ascend');
  assert.equal(api.returnHome, undefined);
  api.pause();
  api.usePlayer('ascend');
  api.step(2);
  assert.deepEqual(p, initial);
  api.pause();
  api.step(.5);
  assert.equal(p.transition.kind, 'ascend');
  damagePlayer(state, 8, p);
  assert.equal(p.hp, 92);
  api.step(duration - .5);
  assert.equal(p.node, stair + N);
  assert.equal(p.transition, null);
  api.usePlayer('descend');
  api.step(duration);
  assert.equal(p.node, stair);
  assert.equal(p.layer, 0);
  assert.equal(p.transition, null);
});

test('Perspective switches preserve the body and restore Tactical speed', () => {
  const { api, state, p } = campaign();
  const initial = structuredClone(p);
  api.setSpeed(4);
  assert.equal(state.speed, 1);
  api.setPlayerInput({ forward: 1, pitch: 0, yaw: 1 });
  api.setPlayerView('tactical');
  assert.equal(state.speed, 4);
  assert.deepEqual(p, initial);
  api.step(.1);
  assert.deepEqual(p, initial);
  api.setPlayerView('first-person');
  assert.equal(state.speed, 1);
  assert.deepEqual(p, initial);
});

test('Sprinting spends stamina and recovery waits for the configured quiet periods', () => {
  const { api, state, p } = campaign({ calm: true });
  stand(state, field(state));
  damagePlayer(state, 10, p);
  api.setPlayerInput({ forward: 1, sprint: true });
  api.step(.5);
  assert.equal(p.sprinting, true);
  assert.ok(Math.abs(p.stamina - 90) < 1e-6);
  api.setPlayerInput({});
  api.step(.9);
  assert.ok(Math.abs(p.stamina - 90) < 1e-6);
  api.step(.6);
  assert.ok(Math.abs(p.stamina - 97.5) < .3);
  api.step(3.9);
  assert.equal(p.hp, 90);
  api.step(1.1);
  assert.equal(p.stamina, 100);
  assert.ok(Math.abs(p.hp - 92) < .1);
});

test('Survival collides with completed walls and climbs a completed stair from its entrance', () => {
  const { state, z, p, api } = campaign();
  const tile = field(state);
  stand(state, tile);
  const wall = { type: 'wall', x: tile % W, y: Math.floor(tile / W) - 1, hp: 100, maxHp: 100 };
  z.structures.push(wall);
  z.structureRevision++;
  const initial = structuredClone(p);
  api.setPlayerInput({ yaw: 0, pitch: -.3, forward: 1 });
  assert.deepEqual(p, initial);
  api.step(1);
  assert.equal(p.node, tile);
  assert.equal(p.y, wall.y + 1 + CONFIG.zombie.commander.bodyRadius);
  Object.assign(wall, { type: 'stairs', dir: 's' });
  z.structureRevision++;
  api.step(.6);
  assert.equal(p.node, N + tile - W);
  assert.equal(p.layer, 1);
  api.setPlayerInput({});
  api.step(.1);
  const stopped = structuredClone(p);
  api.step(.3);
  assert.deepEqual(p, stopped);
});

function enemy(state, dx, dy, layer = 0) {
  const p = state.zombie.player;
  const a = spawnZombie(state, { x: Math.floor(p.x), y: Math.floor(p.y), exact: true, ambient: 'wanderer' });
  Object.assign(a, { x: p.x + dx, y: p.y + dy, layer, speed: 0 });
  return a;
}

test('Crowbar wind-up, stagger, knockback and cooldown kill a shambler on its third hit', () => {
  const { api, state, p } = campaign();
  stand(state, field(state));
  const a = enemy(state, 0, -.6);
  api.swingPlayer();
  api.step(.1);
  assert.equal(a.hp, 36);
  api.step(.05);
  assert.equal(a.hp, 23);
  assert.equal(p.stamina, 88);
  assert.ok(a.stagger > .5);
  assert.ok(Math.abs(a.y - (p.y - 1)) < 1e-6);
  assert.equal(api.swingPlayer(), false);
  api.step(.6);
  api.swingPlayer();
  api.step(.75);
  assert.equal(a.hp, 10);
  // Close the distance after the second knockback on this open street.
  api.setPlayerInput({ forward: 1 });
  api.step(.2);
  api.setPlayerInput({});
  api.swingPlayer();
  api.step(.15);
  assert.equal(a.hp, 0);
  assert.equal(state.zombie.killed, 1);
});

test('Crowbar hits at most two on the same layer in the forward arc, at half damage when exhausted', () => {
  const { api, state, p } = campaign();
  stand(state, field(state));
  p.stamina = 5;
  const first = enemy(state, -.3, -.7), second = enemy(state, .3, -.7);
  const misses = [enemy(state, 0, -1.2), enemy(state, .9, -.4), enemy(state, 0, -1.6), enemy(state, 0, .7), enemy(state, 0, -.7, 1)];
  api.swingPlayer();
  api.step(.15);
  assert.equal(first.hp, 29.5);
  assert.equal(second.hp, 29.5);
  assert.ok(misses.every(a => a.hp === 36));
  assert.equal(p.stamina, 0);
});

test('Search fills the shared carry cap, survives a save mid-work and delivers to the refuge', () => {
  const { game, api, state, z, p } = campaign();
  const cache = z.caches.find(c => c.buildingId === z.city.refugeId && c.amount > 2);
  const amount = cache.amount;
  const target = cache.y * W + cache.x, approach = approachNodes(state, target)[0];
  stand(state, approach, Math.atan2(cache.x - approach % W, Math.floor(approach / W) - cache.y));
  p.carry.food = 28;
  api.usePlayer('search');
  api.step(1);
  assert.equal(p.work.type, 'search');
  assert.ok(Math.abs(api.playerInteraction().progress - 1) < 1e-6);
  const saved = api.saveZombie();
  assert.ok(api.loadZombie(saved).ok);
  const loaded = api.saveZombie();
  assert.deepEqual(JSON.parse(loaded).state.zombie.player, JSON.parse(saved).state.zombie.player);
  api.step(2);
  const after = game.state;
  const { player, caches } = after.zombie;
  assert.equal(player.carry.food + player.carry.salvage, 30);
  assert.equal(caches.find(c => c.id === cache.id).amount, amount - 2);
  const carried = { ...player.carry };
  stand(after, doorNodes(after).ground);
  api.usePlayer('deliver');
  api.step(.05);
  assert.deepEqual(player.carry, { food: 0, salvage: 0 });
  assert.equal(after.salvage, state.salvage + carried.salvage);
  assert.equal(after.zombie.keep.food, z.keep.food + carried.food);
});

test('Personal clearance pays into carry and moving, taking damage or swinging interrupts it', () => {
  const { api, state, z, p } = campaign({ calm: true });
  const tile = field(state, t => clearPayout(state, t - W) > 0);
  stand(state, tile);
  const target = tile - W;
  setRubbleTile(state, target % W, Math.floor(target / W), true);
  const payout = clearPayout(state, target);
  for (const interrupt of [() => api.setPlayerInput({ forward: 1 }), () => damagePlayer(state, 1, p), () => api.swingPlayer()]) {
    api.usePlayer('clear');
    api.step(1);
    assert.equal(p.work.type, 'clear');
    interrupt();
    api.step(.05);
    assert.equal(p.work, null);
    api.setPlayerInput({});
    api.step(.8);
    assert.equal(z.rubble[target], 1);
  }
  api.usePlayer('clear');
  api.step(4);
  assert.equal(z.rubble[target], 0);
  assert.equal(p.carry.salvage, payout);
});

test('Holding E secures the refuge, builds a wall with one builder’s labour and repairs it from stock', () => {
  const { api, state, z } = campaign({ calm: true });
  const entry = z.hq.entrances[0];
  stand(state, entry.node);
  api.usePlayer('secure');
  api.step(5);
  assert.equal(z.hq.established, true);
  assert.equal(state.salvage, 30);
  const tile = field(state, t => api.preview('wall', t % W, Math.floor(t / W) - 1).ok);
  stand(state, tile);
  const x = tile % W, y = Math.floor(tile / W) - 1;
  const result = api.place('wall', x, y);
  assert.ok(result.ok, result.reason);
  const bp = z.blueprints.find(b => b.type === 'wall');
  api.usePlayer('build');
  api.step(.5);
  assert.ok(Math.abs(bp.progress * bp.seconds - .5) < 1e-6);
  api.step(bp.seconds);
  const wall = z.structures.find(s => s.x === x && s.y === y);
  assert.equal(wall.type, 'wall');
  wall.hp -= 5;
  const before = state.salvage;
  api.usePlayer('repair');
  api.step(1);
  assert.ok(wall.hp > wall.maxHp - 5);
  assert.ok(state.salvage < before);
});
