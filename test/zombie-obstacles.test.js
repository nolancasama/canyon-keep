import test from 'node:test';
import assert from 'node:assert/strict';
import { CONFIG } from '../src/config.js';
import { graph, flow, nodeOf, route, invalidate, ditchDepth, pileHeight } from '../src/sim/zombie/graph.js';
import { addCorpse, heightOf } from '../src/sim/zombie/combat.js';
import { zombieGameAt, place, line, quietSiege, zombie, tile, node, at, until } from './zombie-helpers.js';

const R = CONFIG.zombie;
const keepAlive = g => zombie(g, 1, 1, { speed: 0, hp: 1e9, maxHp: 1e9 });

test('half walls: remain walkable without a deck, anchor or ramp and preserve readiness', () => {
  const g = zombieGameAt(7), wall = place(g, 'halfwall', 25, 20), t = tile(25, 20);
  assert.equal(wall.cost, 4); assert.equal(wall.hp, 60);
  g.z.corpses[tile(25, 21)] = 100; g.z.rampRevision++;
  const nav = graph(g.state);
  assert.equal(nav.walk[t], 1); assert.equal(nav.decks[t], null); assert.equal(nav.walls[t], null);
  assert.equal(nav.ramps.some(r => r.wall === t), false);
  assert.equal(g.api.readiness().ok, true);
  place(g, 'wall', 28, 20);
  assert.match(g.api.placeBridge(26, 20, 28, 20).reason, /must rest on a wall battlement/);
});

test('half walls: archers and zombies visibly vault for vaultSeconds', () => {
  for (const faction of ['archer', 'zombie']) {
    const g = zombieGameAt(2); place(g, 'halfwall', 31, 28);
    place(g, 'wall', 30, 27); place(g, 'wall', 32, 27);
    const a = g.z.archers[0];
    assert.equal(g.api.post(a.id, 31, 27).ok, true);
    g.z.archers = faction === 'archer' ? [a] : [];
    quietSiege(g); keepAlive(g);
    let unit;
    if (faction === 'archer') {
      unit = a; a.cooldown = 1e9;
      assert.equal(g.api.move([a.id], 31, 28).ok, true);
    } else unit = zombie(g, 31, 27, { speed: R.zombieSpeed });
    assert.ok(until(g, () => unit.climb?.transition === 'vault', 2, R.dt), `${faction} enters the vault`);
    const began = g.state.time;
    assert.equal(unit.climb.total, R.vaultSeconds);
    g.api.step(R.vaultSeconds / 2);
    assert.equal(nodeOf(unit), node(31, 27), 'source retained until vault finishes');
    assert.ok(heightOf(g.state, unit) > R.halfWallHeight * .9, 'feet rise onto the rubble');
    assert.ok(until(g, () => nodeOf(unit) === node(31, 28), 2, R.dt));
    assert.ok(g.state.time - began >= R.vaultSeconds - R.dt - 1e-8);
  }
});

test('half walls: zombie wear destroys the obstacle and refreshes the cached paths', () => {
  const g = zombieGameAt(2), wall = place(g, 'halfwall', 25, 20);
  g.z.archers = []; quietSiege(g);
  zombie(g, 25, 20, { speed: 0, hp: 1e9, maxHp: 1e9 });
  const before = graph(g.state), revision = g.z.structureRevision;
  wall.hp = R.halfWallWear * .1;
  assert.ok(until(g, () => wall.destroyed, 1, R.dt));
  assert.ok(g.z.structureRevision > revision);
  const after = graph(g.state);
  assert.notEqual(after, before); assert.equal(after.halfwalls[tile(25, 20)], null);
  const edge = after.adj[node(25, 19)].find(e => e.node === node(25, 20));
  assert.equal(edge.cost, 1); assert.equal(edge.climb, undefined);
});

function crossingTime(obstacle, mass = 0) {
  const g = zombieGameAt(obstacle ? 3 : 1), a = g.z.archers[0];
  if (obstacle) {
    line(g, 'ditch', 26, 20, 27, 20);
    g.z.corpses[tile(26, 20)] = mass; g.z.corpses[tile(27, 20)] = mass;
    g.z.rampRevision++; invalidate(g.state);
  }
  assert.equal(g.api.post(a.id, 25, 20).ok, true);
  g.z.archers = [a]; quietSiege(g); keepAlive(g); a.cooldown = 1e9;
  // This exact crossing isolates trench timing from the planner's detour choice.
  a.route = [node(25, 20), node(26, 20), node(27, 20), node(28, 20)];
  a.routeRevision = `${g.z.structureRevision}:${g.z.rampRevision}:${g.z.rubbleRevision??0}`; a.ordered = true;
  assert.ok(until(g, () => nodeOf(a) === node(28, 20), 10, R.dt));
  return g.state.time;
}

test('ditches: timed crossings are slower than open ground and faster after corpse filling', () => {
  const open = crossingTime(false), empty = crossingTime(true), filled = crossingTime(true, R.ditchFillMass);
  assert.ok(empty > open + 1, `${empty} trench versus ${open} open`);
  assert.ok(filled < empty - 1, `${filled} filled versus ${empty} empty`);
});

test('ditches: deaths stay inside, corpses cannot roll in, and only quarter-fill changes revise routes', () => {
  const g = zombieGameAt(3); place(g, 'ditch', 25, 20); place(g, 'wall', 25, 19);
  const t = tile(25, 20), before = g.z.rampRevision;
  for (let i = 0; i < 2; i++) assert.equal(addCorpse(g.state, at(25, 20)).tile, t);
  assert.equal(g.z.corpses[t], 2); assert.equal(g.z.rampRevision, before);
  const nav = graph(g.state);
  assert.equal(ditchDepth(g.state, t), .8);
  assert.equal(pileHeight(g.z.corpses, nav.walk, nav.walls, t, nav.ditches), 0);
  addCorpse(g.state, at(25, 20));
  assert.equal(g.z.rampRevision, before + 1); assert.notEqual(graph(g.state), nav);
  const mass = g.z.corpses[t];
  for (let i = 0; i < 10; i++) assert.notEqual(addCorpse(g.state, at(24, 20)).tile, t, 'outside bodies cannot roll into trench');
  assert.equal(g.z.corpses[t], mass);
  while (g.z.corpses[t] < R.ditchFillMass) addCorpse(g.state, at(25, 20));
  assert.equal(ditchDepth(g.state, t), 0);
  assert.equal(addCorpse(g.state, at(25, 20)).tile, t);
  const filled = graph(g.state);
  assert.equal(pileHeight(g.z.corpses, filled.walk, filled.walls, t, filled.ditches), 1);
});

test('ditches: the shared flow and archer route choose a longer clear route around a slow trench line', () => {
  const g = zombieGameAt(3); line(g, 'ditch', 29, 14, 33, 27);
  // A vertical crossing through fourteen ditch rows is shorter in tile count,
  // but its drop, slow trench steps and climb out cost more than the detour.
  // Fill the L-shaped line's interior to make a long trench field.
  for (let y = 14; y <= 27; y++) for (let x = 29; x <= 33; x++) {
    if (!g.z.structures.some(s => s.x === x && s.y === y)) place(g, 'ditch', x, y);
  }
  const start = node(31, 13), field = flow(g.state), path = [start];
  while (field.next[path.at(-1)] >= 0 && path.length < 100) path.push(field.next[path.at(-1)]);
  assert.ok(path.some(n => n % 64 < 29 || n % 64 > 33), 'flow detours around the trench');
  assert.ok(path.every(n => !graph(g.state).ditches[n]), 'flow chooses clear tiles');
  const friendly = route(g.state, start, [node(31, 29)]);
  assert.ok(friendly && friendly.every(n => !graph(g.state).ditches[n]), 'archers weigh the same trench delays');
});

test('ditches: preparation demolition refunds full price and forbidden occupied tiles are refused', () => {
  const g = zombieGameAt(3);
  assert.equal(g.api.place('ditch', R.keepDoor.x, R.keepDoor.y).ok, false);
  place(g, 'wall', 25, 19); assert.equal(g.api.place('ditch', 25, 19).ok, false);
  const salvage = g.state.salvage; place(g, 'ditch', 25, 20);
  assert.equal(g.api.demolish(25, 20).refund, Math.floor(R.prices.ditch * R.refunds.earlier));
  assert.equal(g.state.salvage, salvage - R.prices.ditch + Math.floor(R.prices.ditch * R.refunds.earlier));
});
