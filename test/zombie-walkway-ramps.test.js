import test from 'node:test';
import assert from 'node:assert/strict';
import { CONFIG } from '../src/config.js';
import { graph, route, invalidate } from '../src/sim/zombie/graph.js';
import { addCorpse, destroyPiece, pileProgress } from '../src/sim/zombie/combat.js';
import { zombieGame, zombieGameAt, place, line, quietSiege, zombie, tile, node, until } from './zombie-helpers.js';

// Corpse ramps onto walkways (SPEC §16.26): a heap on the ground beneath a
// walkway reaches its deck at the wall threshold for its height.
const R = CONFIG.zombie;
const ok = result => { assert.equal(result.ok, true, result.reason); return result; };
const pieceAt = (g, x, y) => g.z.structures.find(s => s.x === x && s.y === y);
const rampEdge = (g, x, y) => graph(g.state).adj[node(x, y)].find(e => e.node === node(x, y, 1));
function heap(g, x, y, mass) { g.z.corpses[tile(x, y)] = mass; g.z.rampRevision++; invalidate(g.state); }

// A walkway x=20..24 on row 20 with a wall stair at its west end.
function network(g = zombieGameAt(3)) {
  line(g, 'walkway', 20, 20, 24, 20);
  place(g, 'stairs', 19, 20);
  return g;
}

test('walkway ramps: no climb below the threshold; a full heap ramps onto the deck', () => {
  const g = network();
  heap(g, 22, 20, R.rampAt - 1);
  assert.equal(rampEdge(g, 22, 20), undefined);
  assert.equal(route(g.state, node(22, 21), node(22, 20, 1), { hostile: true }).some(n => n === node(19, 20, 1) || n === node(19, 20)), true, 'only by the stair');
  heap(g, 22, 20, R.rampAt);
  const edge = rampEdge(g, 22, 20);
  assert.equal(edge?.transition, 'ramp');
  assert.equal(edge.seconds, R.climbSeconds);
  assert.ok(graph(g.state).ramps.some(r => r.ground === tile(22, 20) && r.wall === tile(22, 20)));
  assert.ok(pileProgress(g.state, 22, 20) >= 1);
  // The ground beneath stays a walkable passage.
  assert.equal(graph(g.state).walk[tile(22, 20)], 1);
  assert.ok(route(g.state, node(21, 21), node(23, 19), { hostile: true }));
});

test('walkway ramps: a body that completes the heap invalidates navigation at once', () => {
  // Far from any wall base, so the body stays where it falls.
  const g = zombieGameAt(3);
  line(g, 'walkway', 20, 20, 24, 20);
  heap(g, 22, 20, R.rampAt - 0.5);
  const before = g.z.rampRevision;
  addCorpse(g.state, { x: 22.5, y: 20.5, layer: 0 }, 1);
  assert.ok(g.z.corpses[tile(22, 20)] >= R.rampAt, `heap ${g.z.corpses[tile(22, 20)]}`);
  assert.ok(g.z.rampRevision > before, 'ramp revision bumped');
  assert.equal(rampEdge(g, 22, 20)?.transition, 'ramp');
  // Losing the bodies takes the ramp away.
  heap(g, 22, 20, R.rampAt - 1);
  assert.equal(rampEdge(g, 22, 20), undefined);
});

test('walkway ramps: zombies climb onto a manned walkway and spread along the elevated network', () => {
  const g = network();
  place(g, 'wall', 25, 20);
  const archer = g.z.archers[0];
  ok(g.api.post(archer.id, 24, 20, 1));
  heap(g, 21, 20, R.rampAt);
  quietSiege(g);
  archer.hp = archer.maxHp = 1e6;
  const climber = zombie(g, 21, 21, { hp: 1e6, maxHp: 1e6 });
  until(g, () => climber.layer === 1, 20);
  assert.equal(climber.layer, 1, 'reached the deck');
  assert.ok(route(g.state, node(21, 20, 1), node(25, 20, 1), { hostile: true }), 'walkway joins the wall top');
});

test('walkway ramps: a walkway lost during the climb cancels it without teleporting', () => {
  const g = network();
  const archer = g.z.archers[0];
  ok(g.api.post(archer.id, 23, 20, 1));
  heap(g, 21, 20, R.rampAt);
  quietSiege(g);
  archer.hp = archer.maxHp = 1e6;
  const climber = zombie(g, 21, 20, { hp: 1e6, maxHp: 1e6 });
  until(g, () => climber.climb?.transition === 'ramp' || climber.layer === 1, 20);
  assert.ok(climber.climb || climber.layer === 1, 'started up the heap');
  destroyPiece(g.state, pieceAt(g, 21, 20));
  g.api.step(0.1);
  assert.equal(climber.layer, 0);
  assert.equal(Math.floor(climber.x), 21); assert.equal(Math.floor(climber.y), 20);
  assert.equal(rampEdge(g, 21, 20), undefined);
});

test('walkway ramps: bridges, walls and trenches keep their own rules', () => {
  const g = zombieGameAt(7);
  place(g, 'wall', 20, 30); place(g, 'wall', 24, 30);
  ok(g.api.placeBridge(20, 30, 24, 30));
  heap(g, 22, 30, R.rampAt * 2);
  assert.equal(rampEdge(g, 22, 30), undefined, 'no ramp onto a bridge deck');
  // A wall still ramps from the ground beside it, not from its own tile.
  place(g, 'wall', 40, 40);
  heap(g, 40, 41, R.rampAt);
  assert.equal(graph(g.state).adj[node(40, 41)].find(e => e.node === node(40, 40, 1))?.transition, 'ramp');
  // A trench beneath nothing fills first and never ramps on its own.
  place(g, 'ditch', 44, 44);
  heap(g, 44, 44, R.rampAt + R.ditchFillMass);
  assert.ok(graph(g.state).adj[node(44, 44)].every(e => e.node < 4096));
});

test('walkway ramps: works in the Siege 1 debug sandbox', () => {
  const g = zombieGame();
  ok(g.api.debugEnter());
  network(g);
  heap(g, 22, 20, R.rampAt);
  assert.equal(rampEdge(g, 22, 20)?.transition, 'ramp');
});
