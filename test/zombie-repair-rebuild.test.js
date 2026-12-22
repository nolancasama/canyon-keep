// Repair All categories: rebuilding ruins and restoring scuttled connectors (SPEC §16.20).
import test from 'node:test';
import assert from 'node:assert/strict';
import { CONFIG } from '../src/config.js';
import { createGame } from '../src/sim/campaign.js';
import { graph, route } from '../src/sim/zombie/graph.js';
import { zombieGameAt, place, line, quietSiege, zombie, tile, node } from './zombie-helpers.js';

const R = CONFIG.zombie, P = R.prices;
const ok = r => { assert.equal(r.ok, true, r.reason); return r; };
const at = (g, x, y) => g.z.structures.find(s => s.x === x && s.y === y);
const ruin = s => Object.assign(s, { hp: 0, destroyed: true });
const rubble = s => Object.assign(s, { hp: 0, destroyed: true, rubble: true, fuse: null });
const only = c => Object.fromEntries(['damaged', 'destroyed', 'scuttled'].map(k => [k, k === c]));

// An older castle: walls, a high wall, a gate, stairs, a house and two
// connectors, all paid for in an earlier preparation.
function castle() {
  const g = zombieGameAt(7);
  g.state.salvage = 1e5;
  line(g, 'wall', 20, 20, 26, 20);
  place(g, 'stairs', 20, 20, { dir: 's' });
  ok(g.api.place('gate', 23, 20));
  line(g, 'highwall', 20, 24, 24, 24);
  ok(g.api.place('connector', 25, 20));
  ok(g.api.place('connector', 22, 24));
  place(g, 'house', 35, 35);
  for (const s of g.z.structures) s.invest = s.invest.map(i => ({ ...i, prep: 0 }));
  g.state.salvage = 1e5;
  return g;
}

test('repair all: three categories are quoted separately and all are on by default', () => {
  const g = castle();
  at(g, 21, 20).hp = 75; ruin(at(g, 23, 20)); rubble(at(g, 25, 20)); rubble(at(g, 22, 24));
  const q = g.api.repairAllQuote();
  assert.deepEqual(Object.keys(q.categories), ['damaged', 'destroyed', 'scuttled']);
  assert.ok(Object.values(q.categories).every(c => c.enabled));
  assert.equal(q.categories.damaged.count, 1);
  assert.equal(q.categories.destroyed.count, 1);
  assert.equal(q.categories.scuttled.count, 2);
  assert.equal(q.categories.destroyed.cost, P.gate, 'a ruin costs its individual rebuild price');
  assert.equal(q.categories.scuttled.cost, P.connector + P.highconnector);
  assert.equal(q.categories.damaged.cost, g.api.repairPrice(21, 20));
  assert.equal(q.count, 4);
  assert.ok(Math.abs(q.cost - (q.categories.damaged.cost + q.categories.destroyed.cost + q.categories.scuttled.cost)) < 1e-9);
  const without = g.api.repairAllQuote({ categories: { scuttled: false } });
  assert.equal(without.count, 2);
  assert.equal(without.categories.scuttled.enabled, false);
  assert.equal(without.categories.scuttled.count, 2, 'an excluded category still shows its price');
});

test('repair all: destroyed pieces are rebuilt as they were, and corpses and ramps stay', () => {
  const g = castle();
  const ids = ['21,20', '20,20', '23,20', '21,24', '35,35'].map(k => { const [x, y] = k.split(',').map(Number); return at(g, x, y); });
  const shape = ids.map(s => structuredClone({ id: s.id, type: s.type, dir: s.dir, maxHp: s.maxHp, x: s.x, y: s.y, invest: s.invest }));
  for (const s of ids) ruin(s);
  for (const p of g.z.structures.filter(p => p.building === at(g, 35, 35).building)) ruin(p);
  // A big heap against the wall whose neighbour was destroyed, and bodies on ruins.
  g.z.corpses[tile(22, 21)] = R.rampAt + 3; g.z.corpses[tile(21, 20)] = 4; g.z.corpses[tile(30, 40)] = 2;
  g.z.rampRevision++;
  const corpses = Float32Array.from(g.z.corpses);
  const before = g.z.structures.length;
  const r = ok(g.api.repairAll());
  assert.equal(g.z.structures.length, before, 'nothing duplicated');
  shape.forEach((s, i) => assert.deepEqual({ id: ids[i].id, type: ids[i].type, dir: ids[i].dir, maxHp: ids[i].maxHp, x: ids[i].x, y: ids[i].y, invest: ids[i].invest }, s));
  assert.ok(ids.every(s => !s.destroyed && s.hp === s.maxHp));
  assert.ok(g.z.structures.every(s => !s.destroyed && !s.rubble));
  assert.deepEqual(Array.from(g.z.corpses), Array.from(corpses), 'corpses untouched');
  assert.equal(r.byCategory.destroyed.length, 5, 'four pieces and one house');
  // The rebuilt walkway is whole again, and the old heap is a ramp onto it at once.
  const nav = graph(g.state);
  assert.ok(nav.ramps.some(p => p.ground === tile(22, 21)), 'a heap beside a rebuilt wall can be climbed');
  assert.ok(route(g.state, node(20, 21), [node(24, 20, 1)]), 'stairs and walkway restored');
  assert.ok(ids[0].repair.salvage >= P.wall, 'a rebuild is recorded like an individual rebuild');
});

test('repair all: scuttled standard and high connectors come back whole and can be detonated again', () => {
  const g = castle();
  const low = at(g, 25, 20), high = at(g, 22, 24);
  quietSiege(g); keepAlive(g);
  ok(g.api.detonate(low.id)); ok(g.api.detonate(high.id));
  g.api.step(R.fuseSeconds + .2);
  assert.ok(low.rubble && high.rubble);
  g.z.zombies.forEach(z => { z.hp = 0; }); g.api.step(1 / 60);
  assert.equal(g.state.phase, 'live');
  assert.equal(g.z.horde.active, false); ok(g.api.continue());
  g.api.step(R.safety.repairSeconds);
  g.state.salvage = 1e5;
  const off = g.api.repairAllQuote({ categories: { scuttled: false } });
  assert.equal(off.structures.some(s => s.category === 'scuttled'), false);
  ok(g.api.repairAll({ categories: only('scuttled') }));
  for (const [s, type, hp] of [[low, 'connector', P && R.pieceHp.connector], [high, 'highconnector', R.pieceHp.highconnector]]) {
    assert.deepEqual([s.type, s.hp, s.rubble, s.destroyed, s.fuse], [type, hp, false, false, undefined]);
  }
  assert.equal(graph(g.state).deckHeight[tile(22, 24)], R.highWallHeight, 'high connector at high-wall height');
  assert.ok(route(g.state, node(24, 20, 1), [node(26, 20, 1)]), 'walkway joined again');
  ok(g.api.startSiege()); g.z.schedule = []; g.z.totalZombies = 0;
  ok(g.api.detonate(low.id));
});

test('repair all: a bridge is rebuilt after its anchors, and waits when an anchor is excluded', () => {
  const g = castle();
  line(g, 'wall', 20, 28, 20, 28); line(g, 'wall', 24, 28, 24, 28); ok(g.api.place('connector', 24, 28));
  ok(g.api.placeBridge(20, 28, 24, 28));
  const span = g.z.structures.filter(s => s.type === 'bridge');
  assert.ok(span.length >= 2);
  ruin(at(g, 20, 28)); rubble(at(g, 24, 28)); span.forEach(ruin);
  const q = g.api.repairAllQuote();
  const order = q.structures.map(s => s.type);
  assert.ok(order.indexOf('bridge') > order.indexOf('wall') && order.indexOf('bridge') > order.indexOf('connector'), 'anchors first');
  const cut = g.api.repairAllQuote({ categories: { scuttled: false } });
  assert.equal(cut.structures.some(s => s.type === 'bridge'), false);
  assert.match(cut.skipped.find(s => s.type === 'bridge').reason, /anchor/);
  const r = ok(g.api.repairAll({ categories: { scuttled: false } }));
  assert.ok(span.every(s => s.destroyed), 'bridge waits for its anchor');
  assert.ok(r.skipped.some(s => s.type === 'bridge'));
  ok(g.api.repairAll());
  assert.ok(span.every(s => !s.destroyed && s.hp === s.maxHp), 'bridge rebuilt once both anchors stand');
  assert.equal(g.z.structures.filter(s => s.type === 'bridge').length, span.length, 'no duplicate span');
});

test('repair all: short of salvage it follows priority and dependencies, reports skips and never goes negative', () => {
  const g = castle();
  g.z.keep.hp = g.z.keep.maxHp - 40;
  ruin(at(g, 21, 20)); ruin(at(g, 23, 20)); rubble(at(g, 25, 20));
  for (const p of g.z.structures.filter(p => p.building === at(g, 35, 35).building)) p.hp = p.maxHp / 2;
  const keepCost = Math.ceil(40 / R.keepRepair.hpPerSalvage);
  g.state.salvage = keepCost + P.wall + P.connector + 1; // not enough for the gate
  const q = g.api.repairAllQuote();
  assert.equal(q.affordable, false);
  assert.equal(q.salvage, g.state.salvage);
  assert.match(g.api.repairAll().reason, /Not enough salvage/);
  const r = ok(g.api.repairAll({ partial: true }));
  assert.equal(r.complete, false);
  assert.equal(at(g, 21, 20).destroyed, false, 'wall rebuilt');
  assert.equal(at(g, 23, 20).destroyed, true, 'gate skipped');
  assert.equal(at(g, 25, 20).rubble, false, 'cheaper connector after it still fits');
  assert.equal(g.z.keep.hp, g.z.keep.maxHp, 'keep first');
  assert.ok(g.state.salvage >= 0 && g.state.salvage < 1 + 1e-9);
  assert.ok(r.skipped.some(s => s.type === 'gate' && /salvage/.test(s.reason)));
  // Deterministic: the same state gives the same plan.
  const a = castle(), b = castle();
  for (const h of [a, b]) { ruin(at(h, 21, 20)); rubble(at(h, 25, 20)); h.state.salvage = P.wall + 5; }
  assert.deepEqual(ok(a.api.repairAll({ partial: true })).repaired, ok(b.api.repairAll({ partial: true })).repaired);
});

test('repair all: one undoable transaction for rebuilds and restored connectors; redo replays it exactly', () => {
  const g = castle();
  at(g, 22, 20).hp = 60; ruin(at(g, 23, 20)); rubble(at(g, 25, 20));
  const before = structuredClone(g.z.structures), salvage = g.state.salvage, revision = g.z.structureRevision;
  const r = ok(g.api.repairAll());
  assert.equal(g.api.history().undo.label, 'Repair 3 Structures');
  const after = structuredClone(g.z.structures), spent = salvage - g.state.salvage;
  assert.ok(Math.abs(spent - r.cost) < 1e-9);
  ok(g.api.undo());
  assert.deepEqual(g.z.structures, before, 'health, ruins, rubble and records restored');
  assert.equal(g.state.salvage, salvage, 'exact salvage');
  assert.ok(g.z.structureRevision > revision, 'navigation recalculated');
  assert.equal(graph(g.state).walls[tile(23, 20)], null, 'the gate tile is open again');
  ok(g.api.redo());
  assert.deepEqual(g.z.structures, after);
  assert.ok(Math.abs(g.state.salvage - (salvage - spent)) < 1e-9);
});

test('repair all: rebuild then demolish never returns more than was paid; demolished pieces are not recreated', () => {
  const g = castle();
  ruin(at(g, 21, 20));
  const salvage = g.state.salvage;
  const r = ok(g.api.repairAll());
  const d = ok(g.api.demolishMany([{ x: 21, y: 20 }]));
  assert.ok(g.state.salvage <= salvage + 1e-9, `rebuild ${r.cost}, refund ${d.refund}`);
  ruin(at(g, 22, 20));
  ok(g.api.demolishMany([{ x: 22, y: 20 }]));
  assert.equal(g.api.repairAllQuote().count, 0, 'demolished ruins are gone for good');
});

test('repair all: saves after a rebuild load identically', () => {
  const g = castle();
  ruin(at(g, 23, 20)); rubble(at(g, 25, 20));
  ok(g.api.repairAll());
  const copy = createGame({ stage: 'zombie' });
  ok(copy.api.zombie.loadZombie(g.api.saveZombie()));
  assert.deepEqual(copy.state.zombie.structures, g.z.structures);
});

function keepAlive(g) { return zombie(g, 1, 1, { speed: 0, hp: 1e9, maxHp: 1e9 }); }
