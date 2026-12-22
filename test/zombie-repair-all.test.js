import test from 'node:test';
import assert from 'node:assert/strict';
import { CONFIG } from '../src/config.js';
import { zombieGame, place, line } from './zombie-helpers.js';

const R = CONFIG.zombie;
const ok = r => { assert.equal(r.ok, true, r.reason); return r; };
const pieceAt = (g, x, y) => g.z.structures.find(s => s.x === x && s.y === y);
const damage = (g, x, y, fraction) => {
  const s = pieceAt(g, x, y), pieces = s.building ? g.z.structures.filter(p => p.building === s.building) : [s];
  for (const p of pieces) p.hp = p.maxHp * fraction;
  return pieces;
};
const singlePrice = (g, x, y) => g.api.repairPrice(x, y);
// A fresh castle: three walls, a house and a damaged keep, all built in an
// earlier preparation so this preparation's repair records start empty.
function castle() {
  const g = zombieGame();
  line(g, 'wall', 30, 35, 32, 35);
  place(g, 'house', 35, 35);
  for (const s of g.z.structures) s.invest = s.invest.map(i => ({ ...i, prep: 0 }));
  g.state.salvage = 5000;
  return g;
}

test('repair all: quote counts each damaged structure once and matches single-repair prices', () => {
  const g = castle();
  assert.equal(g.api.repairAllQuote().count, 0);
  damage(g, 30, 35, .5); damage(g, 32, 35, .25); damage(g, 35, 35, .5);
  g.z.keep.hp = g.z.keep.maxHp - 100;
  const q = g.api.repairAllQuote();
  assert.equal(q.count, 4, 'keep, two walls, one house');
  const expected = singlePrice(g, 30, 35) + singlePrice(g, 32, 35) + singlePrice(g, 35, 35) + Math.ceil(100 / R.keepRepair.hpPerSalvage);
  assert.ok(Math.abs(q.cost - expected) < 1e-9);
  assert.equal(q.structures[0].keep, true, 'keep first');
  assert.equal(q.structures.at(-1).type, 'house', 'housing after defences');
  assert.equal(q.pieces.length, 2 + 4);
  assert.equal(q.affordable, true);
});

test('repair all: one transaction restores everything, records repairs, and undo/redo are exact', () => {
  const g = castle();
  damage(g, 30, 35, .5); damage(g, 35, 35, .3);
  g.z.keep.hp = g.z.keep.maxHp - 50;
  const before = structuredClone(g.z.structures), keep = g.z.keep.hp, salvage = g.state.salvage, corpses = Float32Array.from(g.z.corpses);
  g.z.corpses[30 + 36 * 64] = 7; corpses[30 + 36 * 64] = 7;
  const invest = g.z.structures.map(s => structuredClone(s.invest));
  const r = ok(g.api.repairAll());
  assert.equal(r.count, 3);
  assert.ok(g.z.structures.every(s => s.hp === s.maxHp));
  assert.equal(g.z.keep.hp, g.z.keep.maxHp);
  assert.ok(Math.abs(g.state.salvage - (salvage - r.cost)) < 1e-9);
  assert.deepEqual(g.z.structures.map(s => s.invest), invest, 'construction age untouched');
  assert.ok(pieceAt(g, 30, 35).repair.salvage > 0);
  assert.deepEqual(Array.from(g.z.corpses), Array.from(corpses), 'corpses untouched');
  assert.equal(g.api.history().undo.label, 'Repair 3 Structures');
  ok(g.api.undo());
  assert.deepEqual(g.z.structures, before);
  assert.equal(g.z.keep.hp, keep);
  assert.equal(g.state.salvage, salvage);
  ok(g.api.redo());
  assert.ok(g.z.structures.every(s => s.hp === s.maxHp));
  assert.equal(g.z.keep.hp, g.z.keep.maxHp);
  assert.ok(Math.abs(g.state.salvage - (salvage - r.cost)) < 1e-9);
});

test('repair all: repairing then demolishing returns no more than demolishing damaged', () => {
  const g = castle();
  damage(g, 30, 35, .4);
  const quoted = g.api.previewDemolishMany([{ x: 30, y: 35 }]).refund, salvage = g.state.salvage;
  const r = ok(g.api.repairAll());
  const d = ok(g.api.demolishMany([{ x: 30, y: 35 }]));
  assert.ok(g.state.salvage <= salvage - r.cost + d.refund + 1e-9);
  assert.ok(salvage - r.cost + d.refund <= salvage + quoted + 1, 'no gain beyond rounding');
});

test('repair all: with Rebuild off, ruins stay and damaged farms are restored', () => {
  const g = castle();
  place(g, 'farm', 40, 35);
  for (const p of g.z.structures.filter(s => s.type === 'farm')) p.crop = 0;
  const ruin = pieceAt(g, 31, 35); ruin.hp = 0; ruin.destroyed = true;
  damage(g, 30, 35, .5);
  const categories = { destroyed: false };
  const q = g.api.repairAllQuote({ categories });
  assert.equal(q.count, 2);
  assert.equal(q.categories.destroyed.count, 1, 'the excluded category is still priced');
  assert.equal(q.categories.destroyed.enabled, false);
  ok(g.api.repairAll({ categories }));
  assert.equal(pieceAt(g, 31, 35).destroyed, true, 'ruin remains');
  assert.ok(g.z.structures.filter(s => s.type === 'farm').every(p => p.crop === 1), 'crops replanted');
  assert.equal(g.api.repairAllQuote({ categories }).count, 0);
  assert.match(g.api.repairAll({ categories }).reason, /Nothing/);
  // By default the ruin is part of Repair All.
  assert.equal(g.api.repairAllQuote().count, 1);
  ok(g.api.repairAll());
  assert.equal(pieceAt(g, 31, 35).destroyed, false, 'rebuilt');
  assert.ok(g.z.structures.filter(s => s.type === 'farm').every(p => p.crop === 1), 'crops remain replanted');
});

test('repair all: short of salvage it refuses, and Repair What I Can follows priority without going negative', () => {
  const g = castle();
  damage(g, 30, 35, .1); damage(g, 35, 35, .1);
  g.z.keep.hp = g.z.keep.maxHp - 100;
  const keepCost = Math.ceil(100 / R.keepRepair.hpPerSalvage), wall = singlePrice(g, 30, 35);
  g.state.salvage = keepCost + wall + 1;
  const q = g.api.repairAllQuote();
  assert.equal(q.affordable, false);
  assert.equal(q.partial.count, 2);
  const refused = g.api.repairAll();
  assert.equal(refused.ok, false);
  assert.equal(g.api.history().undo.label.startsWith('Repair'), false);
  const r = ok(g.api.repairAll({ partial: true }));
  assert.equal(r.count, 2); assert.equal(r.total, 3); assert.equal(r.complete, false);
  assert.equal(g.z.keep.hp, g.z.keep.maxHp);
  assert.equal(pieceAt(g, 30, 35).hp, pieceAt(g, 30, 35).maxHp);
  assert.ok(pieceAt(g, 35, 35).hp < pieceAt(g, 35, 35).maxHp, 'house waits');
  assert.ok(g.state.salvage >= 0);
  // Too little for any whole structure: the keep still takes what salvage buys.
  g.z.keep.hp = g.z.keep.maxHp - 500; g.state.salvage = 3;
  const k = ok(g.api.repairAll({ partial: true }));
  assert.equal(k.count, 1);
  assert.equal(g.z.keep.hp, g.z.keep.maxHp - 500 + 3 * R.keepRepair.hpPerSalvage);
  assert.equal(g.state.salvage, 0);
  g.state.salvage = 0;
  assert.equal(g.api.repairAll({ partial: true }).ok, false);
});

test('repair all: safe repairs remain available during a horde', () => {
  const g = castle();
  damage(g, 30, 35, .5);
  ok(g.api.startSiege());
  assert.equal(g.z.horde.active, true);
  ok(g.api.repairAll());
  assert.equal(pieceAt(g, 30, 35).hp, pieceAt(g, 30, 35).maxHp);
});
