import test from 'node:test';
import assert from 'node:assert/strict';
import { CONFIG } from '../src/config.js';
import { graph, flow, route, N } from '../src/sim/zombie/graph.js';
import { accessReport } from '../src/sim/zombie/access.js';
import { destroyPiece } from '../src/sim/zombie/combat.js';
import { foundationTiles } from '../src/sim/zombie/walkways.js';
import { serializeZombie, deserializeZombie } from '../src/sim/zombie/zombie.js';
import { zombieGameAt, place, line, quietSiege, zombie, tile, node, legacySave } from './zombie-helpers.js';

const R = CONFIG.zombie;
const walkways = g => g.z.structures.filter(s => s.type === 'walkway');
const pieceAt = (g, x, y) => g.z.structures.find(s => s.x === x && s.y === y);

// A walkway from x=20 to 24 on row 20, reached by a wall stair at its west end.
function network() {
  const g = zombieGameAt(3);
  line(g, 'walkway', 20, 20, 24, 20);
  place(g, 'stairs', 19, 20);
  return g;
}
function postOn(g, x, y) {
  const archer = g.z.archers[0], result = g.api.post(archer.id, x, y, 1);
  assert.equal(result.ok, true, result.reason);
  return archer;
}

test('walkway: unlocks at siege 1, line-drags at the configured price and alternates pillars', () => {
  const early = zombieGameAt(1);
  assert.equal(early.api.preview('walkway', 20, 20).ok, true);
  const g = zombieGameAt(3), salvage = g.state.salvage;
  const plan = line(g, 'walkway', 20, 20, 24, 20);
  assert.equal(plan.cost, 5 * R.prices.walkway);
  assert.equal(salvage - g.state.salvage, 5 * R.prices.walkway);
  assert.ok(R.prices.walkway <= R.prices.wall * 0.6, 'cheaper than a wall');
  assert.deepEqual(walkways(g).map(s => [s.x, s.pillar]), [[20, true], [21, false], [22, true], [23, false], [24, true]]);
  // A lone tile with nothing to rest on stands on its own pillar.
  assert.equal(place(g, 'walkway', 21, 24).pillar, true);
});

test('walkway: ground stays open beneath and the horde field is unchanged', () => {
  const g = zombieGameAt(3), before = Float64Array.from(flow(g.state).dist.slice(0, N));
  line(g, 'walkway', 20, 20, 24, 20);
  const nav = graph(g.state);
  for (let x = 20; x <= 24; x++) {
    assert.equal(nav.walk[tile(x, 20)], 1, 'ground walkable');
    assert.equal(nav.deckHeight[tile(x, 20)], R.wallHeight);
    assert.equal(nav.tall[tile(x, 20)], 0, 'no sight block');
  }
  assert.deepEqual(Float64Array.from(flow(g.state).dist.slice(0, N)), before);
  assert.ok(route(g.state, node(19, 20), node(25, 20), { hostile: true }).every(n => n < N), 'zombies pass beneath');
});

test('walkway: needs stair access, joins walls at deck height and the keep roof', () => {
  const g = zombieGameAt(3);
  line(g, 'walkway', 20, 20, 24, 20);
  const report = accessReport(g.state, node(22, 20, 1));
  assert.equal(report.ok, false);
  assert.match(report.reason, /walkway/);
  place(g, 'stairs', 19, 20);
  assert.equal(accessReport(g.state, node(22, 20, 1)).ok, true);
  const nav = graph(g.state);
  assert.equal(nav.components[node(19, 20, 1)], nav.components[node(24, 20, 1)], 'one battlement with the wall');
  // Beside the keep: a timed keep-join both ways, no scramble down.
  place(g, 'walkway', 33, 31);
  const after = graph(g.state);
  assert.equal(after.adj[node(33, 31, 1)].find(e => e.node === node(32, 31, 1))?.transition, 'keep-join');
  assert.equal(after.adj[node(32, 31, 1)].find(e => e.node === node(33, 31, 1))?.transition, 'keep-join');
  assert.ok(after.adj[node(33, 31, 1)].every(e => e.node >= N), 'no way down to the ground');
});

// Superseded 2026-12-20 (SPEC §16.27): walkways anchor spans like walls.
test('walkway: anchors a bridge at its deck height', () => {
  const g = zombieGameAt(7);
  place(g, 'walkway', 20, 20); place(g, 'walkway', 24, 20);
  const plan = g.api.previewBridge(20, 20, 24, 20);
  assert.equal(plan.ok, true, plan.reason);
  assert.equal(plan.height, R.wallHeight);
});

test('walkway: the crowd beneath never melees a soldier above, and wears only manned tiles', () => {
  const g = network(), archer = postOn(g, 22, 20);
  quietSiege(g);
  const under = zombie(g, 22, 20, { speed: 0, hp: 1e6, maxHp: 1e6 });
  const idle = zombie(g, 20, 20, { speed: 0, hp: 1e6, maxHp: 1e6 });
  for (let i = 0; i < 100; i++) g.api.step(0.1);
  assert.equal(archer.hp, archer.maxHp, 'no melee between layers');
  assert.equal(under.layer, 0);
  const manned = pieceAt(g, 22, 20), unmanned = pieceAt(g, 20, 20);
  assert.ok(Math.abs(manned.maxHp - manned.hp - R.walkwayWear.shambler * 10) < 0.2, `manned wear ${manned.maxHp - manned.hp}`);
  assert.equal(unmanned.hp, unmanned.maxHp, 'empty tiles are not worn');
  assert.ok(idle.hp > 0);
});

test('walkway: a worn-through tile drops its soldier beneath with fall damage and cuts the route', () => {
  const g = network(), archer = postOn(g, 22, 20);
  quietSiege(g);
  const piece = pieceAt(g, 22, 20);
  piece.hp = 0.01;
  zombie(g, 22, 20, { speed: 0, hp: 1e6, maxHp: 1e6, kind: 'brute' });
  g.api.step(0.1);
  assert.equal(piece.destroyed, true);
  assert.equal(archer.layer, 0);
  assert.equal(Math.floor(archer.x), 22); assert.equal(Math.floor(archer.y), 20);
  assert.ok(archer.hp <= archer.maxHp - R.fallDamage + 1e-9);
  assert.equal(route(g.state, node(20, 20, 1), node(24, 20, 1)), null, 'the deck is cut');
});

test('walkway: a span tile falls when the pillars or wall it rests on are lost, once', () => {
  const g = network();
  destroyPiece(g.state, pieceAt(g, 22, 20));
  assert.equal(pieceAt(g, 21, 20).destroyed, false, 'still rests on 20');
  assert.equal(pieceAt(g, 23, 20).destroyed, false, 'still rests on 24');
  destroyPiece(g.state, pieceAt(g, 24, 20));
  assert.equal(pieceAt(g, 23, 20).destroyed, true, 'lost both pillars');
  assert.equal(pieceAt(g, 21, 20).destroyed, false);
  // A span tile resting on a wall falls with the wall.
  const h = zombieGameAt(3);
  place(h, 'wall', 19, 21);
  assert.equal(place(h, 'walkway', 20, 21).pillar, false);
  destroyPiece(h.state, pieceAt(h, 19, 21));
  assert.equal(pieceAt(h, 20, 21).destroyed, true);
});

test('walkway: Repair rebuilds a fallen span only once something holds it', () => {
  const g = network();
  destroyPiece(g.state, pieceAt(g, 22, 20)); destroyPiece(g.state, pieceAt(g, 24, 20));
  const span = pieceAt(g, 23, 20);
  assert.equal(g.api.repair(23, 20).ok, false);
  assert.equal(g.api.repair(24, 20).ok, true);
  assert.equal(g.api.repair(23, 20).ok, true);
});

test('walkway: saves keep walkways and pillars; old pieces derive them', () => {
  const g = network();
  const text = serializeZombie(g.state), loaded = deserializeZombie(text);
  const shape = z => z.structures.filter(s => s.type === 'walkway').map(s => [s.x, s.y, s.pillar, s.hp]);
  assert.deepEqual(shape(loaded.zombie), shape(g.z));
  const legacy = legacySave(g, 12);
  for (const s of legacy.state.zombie.structures) delete s.pillar;
  assert.deepEqual(shape(deserializeZombie(JSON.stringify(legacy)).zombie), shape(g.z));
});

test('walkway: only pillars need cleared foundations', () => {
  const g = network();
  assert.deepEqual(foundationTiles(pieceAt(g, 22, 20)), [{ x: 22, y: 20 }]);
  assert.deepEqual(foundationTiles(pieceAt(g, 23, 20)), []);
  assert.deepEqual(foundationTiles(pieceAt(g, 19, 20)), [{ x: 19, y: 20 }]);
});
