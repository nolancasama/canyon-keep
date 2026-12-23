import { applyKeepLevel } from '../src/sim/zombie/blueprints.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { CONFIG } from '../src/config.js';
import { graph } from '../src/sim/zombie/graph.js';
import { zombieGame, place, tile, quietSiege } from './zombie-helpers.js';

const ok = result => { assert.equal(result.ok, true, result.reason); return result; };
const fixture = () => zombieGame(123, { instant: false });

test('undo: a zero-progress blueprint drag refunds once and redo reserves the same footprints', () => {
  const g = fixture(), salvage = g.state.salvage;
  const result = ok(g.api.placeLine('wall', 30, 35, 32, 35));
  const blueprints = structuredClone(g.z.blueprints), nextId = g.state.nextId;
  assert.equal(blueprints.length, 3);
  assert.equal(graph(g.state).walk[tile(30, 35)], 1);
  assert.equal(ok(g.api.undo()).salvageDelta, result.cost);
  assert.equal(g.state.salvage, salvage);
  assert.equal(g.z.blueprints.length, 0);
  assert.equal(g.api.history().undo, null);
  assert.equal(ok(g.api.redo()).salvageDelta, -result.cost);
  assert.deepEqual(g.z.blueprints, blueprints);
  assert.equal(g.state.nextId, nextId);
  assert.equal(g.api.place('wall', 30, 35).ok, false);
});

test('undo: a building blueprint charges once and replays all footprint tiles together', () => {
  const g = fixture(), salvage = g.state.salvage;
  const result = ok(g.api.place('house', 35, 35, { dir: 'e' }));
  const blueprint = structuredClone(g.z.blueprints[0]);
  assert.equal(blueprint.tiles.length, 4);
  assert.equal(g.state.salvage, salvage - result.cost);
  assert.equal(g.z.structures.length, 0);
  assert.equal(ok(g.api.undo()).salvageDelta, result.cost);
  assert.equal(g.state.salvage, salvage);
  ok(g.api.redo());
  assert.deepEqual(g.z.blueprints, [blueprint]);
  assert.ok(g.z.civilians.every(c => c.home === 'keep'));
});

test('undo: upgrades preserve the existing structure until completed or cancelled', () => {
  const g = fixture();
  g.state.siegeIndex = 4; g.z.survived = 3; applyKeepLevel(g.state, 2);
  ok(g.api.place('wall', 30, 35));
  ok(g.api.completeBlueprints());
  const before = structuredClone(g.z.structures), salvage = g.state.salvage;
  const upgrade = ok(g.api.place('highwall', 30, 35));
  assert.deepEqual(g.z.structures, before);
  ok(g.api.undo());
  assert.equal(g.state.salvage, salvage);
  assert.deepEqual(g.z.structures, before);
  ok(g.api.redo());
  assert.equal(g.state.salvage, salvage - upgrade.cost);
  assert.deepEqual(g.z.structures, before);
  ok(g.api.completeBlueprints());
  assert.equal(g.z.structures[0].type, 'highwall');
  assert.equal(g.api.history().undo, null);
});

test('undo: progress removes that blueprint from history while older unstarted work remains undoable', () => {
  const g = fixture();
  ok(g.api.place('wall', 30, 35));
  const oldest = g.z.blueprints[0];
  ok(g.api.place('wall', 32, 35));
  const started = g.z.blueprints[1];
  started.progress = .01;
  assert.equal(g.api.history().undo.ok, true);
  ok(g.api.undo());
  assert.equal(g.z.blueprints.some(b => b.id === oldest.id), false);
  assert.equal(g.z.blueprints.some(b => b.id === started.id), true);
  assert.equal(g.api.history().undo, null);
});

test('undo: repairs and demolition keep ordinary undo; a completed blueprint leaves history', () => {
  const g = fixture();
  ok(g.api.place('wall', 30, 35));
  ok(g.api.completeBlueprints());
  assert.equal(g.api.history().undo, null, 'completed construction is not undoable');
  const wall = g.z.structures.find(s => s.x === 30 && s.y === 35);
  g.z.keepHitAt = -1e9; wall.hp /= 2; delete wall.damagedAt;
  ok(g.api.repair(30, 35));
  assert.match(g.api.history().undo.label, /Repair/);
  ok(g.api.demolish(30, 35));
  assert.match(g.api.history().undo.label, /Demolish/);
  ok(g.api.undo());
  assert.ok(g.z.structures.some(s => s.x === 30 && s.y === 35), 'undoing demolition restores the wall');
});

test('redo: an unaffordable blueprint replay refuses without changing salvage or reservations', () => {
  const g = fixture();
  ok(g.api.place('wall', 30, 35));
  ok(g.api.undo());
  g.state.salvage = CONFIG.zombie.prices.wall - 1;
  const before = g.api.saveZombie();
  assert.equal(g.api.history().redo.ok, false);
  assert.equal(g.api.redo().ok, false);
  assert.equal(g.api.saveZombie(), before);
});

test('undo: only successful new construction clears blueprint redo', () => {
  const g = fixture();
  ok(g.api.place('wall', 30, 35));
  const id = g.z.blueprints[0].id;
  ok(g.api.undo());
  assert.equal(g.api.place('wall', 31, 31).ok, false);
  assert.equal(g.api.history().redo.ok, true);
  ok(g.api.place('wall', 31, 35));
  assert.ok(g.z.blueprints[0].id > id);
  assert.equal(g.api.history().redo, null);
});

test('undo: blueprint history is session-only and clears on load, horde arrival and checkpoint restart', () => {
  const g = fixture(), copy = fixture(), empty = { undo: null, redo: null };
  ok(g.api.place('wall', 30, 35));
  ok(copy.api.loadZombie(g.api.saveZombie()));
  assert.deepEqual(copy.api.history(), empty);
  quietSiege(g);
  assert.deepEqual(g.api.history(), empty);
  ok(copy.api.restartFromCheckpoint());
  assert.deepEqual(copy.api.history(), empty);
});
