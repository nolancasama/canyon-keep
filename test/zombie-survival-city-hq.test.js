import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { CONFIG } from '../src/config.js';
import { createZombieState, serializeZombie, deserializeZombie, stepZombie } from '../src/sim/zombie/zombie.js';
import { claimHQ, inspectCandidate, secureEntrance, buildingStats } from '../src/sim/zombie/survival.js';
import { graph, flow, centerOf, W, N, routeDistances, approachNodes, keepBaseNodes } from '../src/sim/zombie/graph.js';
import { spawnZombie, shotCheck } from '../src/sim/zombie/combat.js';
import { shelterTiles } from '../src/sim/zombie/civilians.js';
import { firingPositions } from '../src/sim/zombie/garrison.js';
import { clearRubbleTile } from '../src/sim/zombie/terrain.js';
import { refreshEdges } from '../src/sim/zombie/city.js';
import { usePlayer, stepPlayer } from '../src/sim/zombie/player.js';
import { sweep } from './zombie-survival-sweep.js';

const cfg = CONFIG.zombie.survival;
const start = () => createZombieState(42, { campaign: 'survival' });
const stand = (unit, node) => Object.assign(unit, centerOf(node), { node });

test('claim checks every level, preserves the building and inventory, and secures its real entrances', () => {
  const state = start(), z = state.zombie;
  const b = z.city.buildings.find(b => b.floors >= 3 && b.condition === 'intact' &&
    b.doors.filter(d => d.kind !== 'interior').length > 1);
  z.zombies = z.zombies.filter(a => a.home !== b.id);
  const door = b.doors[0];
  stand(z.player, b.layout.stair);
  const a = spawnZombie(state, { x: door.x, y: door.y, exact: true, ambient: 'wanderer' });
  // SPEC §19.7: a swept building with a zombie inside (ground or roof) is not
  // Cleared, and the reason names no position or count.
  for (const node of [door.node, door.node + N, ...b.storeys.slice(1).map(l => l.stair)]) {
    stand(a, node);
    sweep(state, b.id);
    assert.deepEqual(claimHQ(state, b.id), { ok: false, reason: 'Clear the building first — hostile activity detected' });
  }
  stand(a, door.outside);
  sweep(state, b.id);
  const before = { food: z.keep.food, salvage: state.salvage, hp: a.hp, killed: z.killed, rubble: z.rubble.slice() };
  assert.ok(claimHQ(state, b.id).ok);
  assert.deepEqual([z.keep.x, z.keep.y, z.keep.w, z.keep.h], [b.x, b.y, b.w, b.h]);
  assert.equal(z.keep.door.node, door.node);
  assert.deepEqual([z.keep.food, state.salvage, a.hp, z.killed], [before.food, before.salvage, before.hp, before.killed]);
  assert.deepEqual(z.rubble, before.rubble);
  assert.ok(graph(state).walk[b.layout.stair]);
  const second = z.hq.entrances[1];
  second.state = 'jammed';
  refreshEdges(state);
  assert.equal(secureEntrance(state, 1, cfg.secureSeconds).ok, false);
  second.state = 'open';
  refreshEdges(state);
  for (const entry of z.hq.entrances) {
    assert.ok(secureEntrance(state, entry.index, cfg.secureSeconds).ok);
    assert.equal(entry.state, 'barricaded');
    assert.equal(z.hq.established, entry === z.hq.entrances.at(-1));
  }
  assert.equal(state.salvage, before.salvage - z.hq.entrances.length * cfg.secureCost);
  assert.ok(shelterTiles(state, 'keep').length > 0);
  assert.ok(shelterTiles(state, 'keep').every(n => z.buildingAt[n % N] === b.id && graph(state).walk[n]));
  const posts = firingPositions(state);
  assert.equal(posts.length, z.hq.windowPosts);
  assert.ok(posts.length && posts.every(p => b.storeys.slice(1).some(l => l.windows.some(w => w.node === p.node))));
  assert.deepEqual(keepBaseNodes(state), z.hq.entrances.map(d => d.outside));
  assert.ok(keepBaseNodes(state).every(n => flow(state).dist[n] === 0));
  const attacker = spawnZombie(state, { ...centerOf(door.outside), exact: true });
  stand(attacker, door.outside);
  const hp = z.keep.hp;
  stepZombie(state);
  assert.ok(z.keep.hp < hp);
  assert.equal(attacker.node, door.outside);
  z.keep.hp = .01;
  stepZombie(state);
  assert.equal(state.phase, 'defeat');
});

test('supermarket claims grant no food and moving the anchor preserves damage', () => {
  const state = start(), z = state.zombie, refuge = z.city.refugeId;
  const market = z.candidates.find(c => c.archetype === 'supermarket');
  const food = z.keep.food;
  z.keep.hp -= 100;
  sweep(state, market.id, { vacate: true });
  stand(z.player, market.door.node);
  assert.ok(claimHQ(state, market.id).ok);
  assert.equal(z.keep.food, food);
  stand(z.player, z.candidates[0].door.node);
  assert.ok(claimHQ(state, refuge).ok);
  assert.equal(z.keep.hp, z.keep.maxHp - 100);
});

test('inspection reports derived facilities, ratings and rounded ground routes', () => {
  const state = start(), z = state.zombie;
  const b = z.city.buildings[z.city.refugeId - 1], card = inspectCandidate(state, b.id);
  assert.equal(card.condition, b.condition);
  assert.equal(card.floors, b.floors);
  assert.deepEqual(card.entrances, z.hq.entrances);
  assert.equal(card.storage, b.w * b.h * cfg.city.hq.shop.storage);
  assert.equal(card.housing, 3);
  assert.equal(card.facilities.containers, z.caches.filter(c => c.buildingId === b.id).length);
  assert.equal(card.facilities.stairwell, b.layout.stair);
  assert.equal(card.facilities.roof, true);
  assert.ok(card.ratings.defensibility && card.ratings.visibility && card.ratings.expansion);
  assert.ok(z.candidates[0].inspected);
  const dist = routeDistances(state, b.doors[0].node);
  for (const [type, nearest] of Object.entries(card.nearest.buildings)) {
    const tiles = Math.min(...z.city.buildings.filter(c => c !== b && c.archetype === type && c.claimable)
      .flatMap(c => c.doors.filter(d => d.kind !== 'interior').map(d => dist[d.node])));
    assert.equal(dist[nearest.node], tiles);
    assert.equal(nearest.metres, Math.round(tiles * 2 / 10) * 10);
  }
  for (const resource of ['food', 'salvage']) {
    const { node, metres } = card.nearest[resource];
    const tiles = Math.min(dist[node], ...approachNodes(state, node).map(n => dist[n]));
    assert.equal(metres, Math.round(tiles * 2 / 10) * 10);
  }
  const types = z.city.buildings.filter(b => b.claimable).map(buildingStats);
  for (const stats of types) assert.ok(Object.keys(stats).some(key => types.some(other => other[key] > stats[key])));
});

test('v16 rebuilds layouts and preserves emptied containers, cleared rubble and door state', () => {
  const state = start(), z = state.zombie;
  const cache = z.caches.find(c => c.buildingId === z.city.refugeId);
  const node = cache.y * W + cache.x, from = approachNodes(state, node)[0];
  stand(z.player, from);
  z.player.yaw = Math.atan2(cache.x - from % W, Math.floor(from / W) - cache.y);
  assert.ok(usePlayer(state, 'search'));
  stepPlayer(state, cfg.player.searchSeconds);
  assert.equal(cache.amount, 0);
  const tile = z.survivors[0].need.tiles[0];
  clearRubbleTile(state, tile % W, Math.floor(tile / W));
  secureEntrance(state, 0, cfg.secureSeconds);
  const saved = JSON.parse(serializeZombie(state));
  assert.equal(saved.version, 16);
  assert.ok(saved.state.zombie.city.buildings.every(b => !b.layout));
  const copy = deserializeZombie(JSON.stringify(saved)).zombie;
  assert.deepEqual(copy.city, z.city);
  assert.deepEqual(copy.edges, z.edges);
  assert.deepEqual(copy.caches, z.caches);
  assert.equal(copy.rubble[tile], 0);
  assert.equal(copy.hq.entrances[0], copy.city.buildings[copy.city.refugeId - 1].doors[0]);
  assert.equal(copy.hq.entrances[0].state, 'barricaded');
  saved.version = 14;
  assert.throws(() => deserializeZombie(JSON.stringify(saved)), /This Survival save predates the city update/);
});

test('Classic terrain and v13 bytes match the pre-city generator for four seeds', () => {
  const baseline = [
    [0, '960c7721700afad90d853fdbf069878895bc61ca28a3f64099ec7bac539c93b8', '3d5c0ac9cc365324c922cac749ebf799c94ee906eb3faa7964b7c8bca752c571'],
    [42, 'c80dafd1b29c76b8bb0742acaf5657c631ef03f8b92c8580d689d3f4a32f43b2', '06616f730f1b7c6f6acf1c8c8d32cedb5c42527e04217233c61a09801c88c094'],
    [123, 'fd8a98119d82cb4de34e2087f6040b6df1ceb512fa9074364e5a605f2ecf3f75', 'f3af69e19a2428ded7d7b7b45a30efeab8e73073685e3e06f05fabf47e3e2aa9'],
    [4294967295, 'b876a93e44d4e1cf576d332676df9d46d450dd2a920f132b55c914a4d31f4e36', 'cd4621c89b77dc95c58be35c4abda78b716a162d45794f6f686644666a34c23b'],
  ];
  const hash = text => createHash('sha256').update(text).digest('hex');
  for (const [seed, terrain, save] of baseline) {
    const state = createZombieState(seed, { settlementSeed: seed });
    const { roads, rubble, wrecks, sites, fertile, structures } = state.zombie;
    assert.equal(hash(JSON.stringify({ roads, rubble, wrecks, sites, fertile, structures })), terrain);
    const text = serializeZombie(state);
    assert.equal(hash(text), save);
    const copy = deserializeZombie(text);
    assert.deepEqual(copy.zombie.roads, roads);
    assert.deepEqual(copy.zombie.rubble, rubble);
    assert.deepEqual(copy.zombie.keep, state.zombie.keep);
  }
});
