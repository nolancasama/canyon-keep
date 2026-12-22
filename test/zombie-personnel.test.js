import test from 'node:test';
import assert from 'node:assert/strict';
import { createGame } from '../src/sim/campaign.js';
import { population, housing, militaryPopulation } from '../src/sim/zombie/economy.js';
import { garrisonCap } from '../src/sim/zombie/progression.js';
import { zombieGame, line } from './zombie-helpers.js';

const fresh = () => {
  const game = createGame({ stage: 'zombie', seed: 123 });
  return { game, api: game.api.zombie, get state() { return game.state; }, get z() { return game.state.zombie; } };
};
const ok = r => { assert.equal(r.ok, true, r.reason); return r; };
const allIds = g => [...g.z.archers, ...g.z.reserve].map(a => a.id);

test('personnel: dismissing one and several reserve soldiers frees military capacity without a refund', () => {
  const g = fresh(), pop = population(g.state), salvage = g.state.salvage, food = g.z.keep.food;
  const [a, b, c] = g.z.reserve.map(s => s.id);
  const one = ok(g.api.dismiss([a]));
  assert.deepEqual(one.kinds, { archer: 1 });
  const two = ok(g.api.dismiss([b, c]));
  assert.equal(two.count, 2);
  assert.equal(population(g.state), pop - 3);
  assert.ok(!allIds(g).some(id => [a, b, c].includes(id)));
  assert.equal(g.state.salvage, salvage);
  assert.equal(g.z.keep.food, food);
  assert.equal(garrisonCap(g.state) - militaryPopulation(g.state), 3);
});

test('personnel: dismissing deployed soldiers clears groups and keeps the rest posted', () => {
  const g = zombieGame(), ids = g.z.archers.map(a => a.id);
  const created = ok(g.api.createGroup(ids.slice(0, 4), 'North'));
  const kept = g.z.archers.find(a => a.id === ids[5]), where = { x: kept.x, y: kept.y, post: structuredClone(kept.post) };
  ok(g.api.dismiss([ids[0], ids[1]]));
  const group = g.z.groups.find(x => x.id === created.id);
  assert.deepEqual(group.members, [ids[2], ids[3]]);
  assert.equal(g.z.archers.length, ids.length - 2);
  assert.deepEqual({ x: kept.x, y: kept.y, post: kept.post }, where);
  assert.equal(g.api.groupOf(ids[0]), null);
});

test('personnel: refuses unknown, dead or repeated ids, and permits personnel changes during a horde', () => {
  const g = zombieGame(), [a, b] = g.z.archers.map(s => s.id);
  assert.equal(g.api.dismiss([]).ok, false);
  assert.equal(g.api.dismiss([a, a]).ok, false);
  assert.equal(g.api.dismiss([99999]).ok, false);
  g.z.archers.find(s => s.id === b).hp = 0;
  assert.equal(g.api.convertToCivilian([b]).ok, false);
  ok(g.api.dismiss([a]));
  assert.equal(g.api.dismiss([a]).ok, false, 'already gone');
  ok(g.api.startSiege());
  const [live, other] = g.z.archers.filter(s => s.hp > 0).map(s=>s.id);
  ok(g.api.dismiss([live]));
  ok(g.api.convertToCivilian([other]));
  assert.equal(allIds(g).includes(live), false);
  assert.equal(allIds(g).includes(other), false);
});

test('personnel: conversion keeps population, adds idle civilians once and they can be assigned to farms', () => {
  const g = fresh(), pop = population(g.state), cap = housing(g.state), civilians = g.z.civilians.length;
  const ids = g.z.reserve.slice(0, 2).map(a => a.id), nextId = g.state.nextId;
  const r = ok(g.api.convertToCivilian(ids));
  assert.equal(population(g.state), pop);
  assert.equal(housing(g.state), cap);
  assert.equal(g.z.civilians.length, civilians + 2);
  assert.deepEqual(r.civilians, [nextId, nextId + 1], 'fresh civilian ids');
  for (const id of r.civilians) assert.equal(g.z.civilians.find(c => c.id === id).job, 'idle');
  assert.equal(g.api.convertToCivilian(ids).ok, false, 'no repeat conversion');
  assert.equal(g.z.civilians.length, civilians + 2);
  ok(g.api.place('farm', 35, 35));
  g.api.completeBlueprints();
  const farm = g.z.structures.find(s => s.type === 'farm').building;
  // Only the converted pair remain available, so the farm must draw on them.
  for (const c of g.z.civilians) if (!r.civilians.includes(c.id)) c.alive = false;
  ok(g.api.assignWorkers('farm', 2, farm));
  assert.ok(r.civilians.every(id => g.z.civilians.find(c => c.id === id).job === 'farm'));
});

test('personnel: dismissal is outside undo and forgets the soldier in construction history', () => {
  const g = zombieGame(), id = g.z.archers[0].id;
  line(g, 'wall', 30, 35, 31, 35);
  const label = g.api.history().undo.label;
  ok(g.api.dismiss([id]));
  assert.equal(g.api.history().undo.label, label, 'no personnel transaction');
  ok(g.api.undo());
  assert.ok(!allIds(g).includes(id), 'undo does not bring the soldier back');
});

test('personnel: a save after dismissal and conversion loads with the same people', () => {
  const g = fresh(), [a, b] = g.z.reserve.map(s => s.id);
  ok(g.api.dismiss([a]));
  ok(g.api.convertToCivilian([b]));
  const text = g.game.api.saveZombie();
  const before = { soldiers: allIds(g), civilians: g.z.civilians.map(c => c.id), pop: population(g.state) };
  ok(g.game.api.loadZombie(text));
  assert.deepEqual({ soldiers: allIds(g), civilians: g.z.civilians.map(c => c.id), pop: population(g.state) }, before);
});
