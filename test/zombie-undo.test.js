import test from 'node:test';
import assert from 'node:assert/strict';
import { CONFIG } from '../src/config.js';
import { graph, nodeOf } from '../src/sim/zombie/graph.js';
import { zombieGame, zombieGameAt, place, line, quietSiege, tile, zombie } from './zombie-helpers.js';

const R = CONFIG.zombie;
const ok = result => { assert.equal(result.ok, true, result.reason); return result; };
const walls = g => structuredClone(g.z.structures);
const position = a => structuredClone({ x: a.x, y: a.y, node: a.node, layer: a.layer, post: a.post });

test('construction: a civilian steps aside, while an occupant in a farm interior refuses without charge', () => {
  const g = zombieGame();
  ok(g.api.returnToReserve(g.z.archers.map(a=>a.id)));
  const c = g.z.civilians[0];
  Object.assign(c,{x:30.5,y:35.5,layer:0,sheltered:false});
  delete c.node;
  ok(g.api.place('wall',30,35));
  assert.equal(Math.abs(Math.floor(c.x)-30)+Math.abs(Math.floor(c.y)-35),1);
  Object.assign(c,{x:36.5,y:36.5,layer:0}); delete c.node;
  const salvage=g.state.salvage, count=g.z.structures.length;
  const result=g.api.place('farm',35,35);
  assert.equal(result.ok,false); assert.match(result.reason,/step aside/i);
  assert.equal(g.state.salvage,salvage); assert.equal(g.z.structures.length,count);
});

test('undo: a whole build drag restores navigation, piece identity and salvage in one transaction', () => {
  const g = zombieGame(), initial = g.state.salvage, site = tile(30, 35);
  assert.equal(graph(g.state).walk[site], 1);
  const built = line(g, 'wall', 30, 35, 32, 35);
  const placed = walls(g), nextId = g.state.nextId;
  assert.equal(graph(g.state).walk[site], 0);
  assert.deepEqual(g.api.history(), { undo: { ok: true, label: 'Build 3 Steel Walls' }, redo: null });
  const undo = ok(g.api.undo());
  assert.equal(undo.label, 'Build 3 Steel Walls');
  assert.equal(undo.salvageDelta, built.cost);
  assert.equal(g.state.salvage, initial);
  assert.equal(g.state.nextId, nextId);
  assert.deepEqual(g.z.structures, []);
  assert.equal(graph(g.state).walk[site], 1);
  assert.equal(g.api.history().undo, null, 'one undo removed all tiles');
  assert.equal(ok(g.api.redo()).salvageDelta, -built.cost);
  assert.deepEqual(g.z.structures, placed);
  assert.equal(g.state.salvage, initial - built.cost);
  assert.equal(graph(g.state).walk[site], 0);
  assert.equal(g.state.nextId, nextId);
});

test('undo: demolition restores each piece with its original ID and derived navigation', () => {
  const g = zombieGame(), site = tile(30, 35);
  const wall = place(g, 'wall', 30, 35), house = place(g, 'house', 35, 35);
  const before = walls(g), salvage = g.state.salvage;
  const result = ok(g.api.demolishMany([wall, house]));
  assert.equal(result.count, 2);
  assert.equal(graph(g.state).walk[site], 1);
  assert.equal(g.state.salvage, salvage + result.refund);
  assert.equal(ok(g.api.undo()).salvageDelta, -result.refund);
  assert.deepEqual(g.z.structures, before);
  assert.equal(g.state.salvage, salvage);
  assert.equal(graph(g.state).walk[site], 0);
  assert.equal(ok(g.api.redo()).salvageDelta, result.refund);
  assert.equal(g.z.structures.length, 0);
  assert.equal(graph(g.state).walk[site], 1);
});

test('redo: a soldier on the restored footprint steps onto adjacent reachable ground', () => {
  const g = zombieGame(), a = g.z.archers[0];
  place(g, 'wall', 30, 35);
  ok(g.api.undo());
  ok(g.api.post(a.id, 30, 35, 0));
  ok(g.api.redo());
  assert.equal(Math.abs(Math.floor(a.x)-30)+Math.abs(Math.floor(a.y)-35), 1);
  assert.equal(graph(g.state).walk[nodeOf(a)], 1);
});

test('undo: a zombie on a demolished footprint blocks restoration without charging', () => {
  const g = zombieGame(), wall = place(g, 'wall', 30, 35);
  ok(g.api.demolishMany([wall]));
  zombie(g, 30, 35);
  const salvage = g.state.salvage, structures = walls(g);
  assert.match(g.api.history().undo.reason, /standing there/i);
  assert.match(g.api.undo().reason, /standing there/i);
  assert.equal(g.state.salvage, salvage);
  assert.deepEqual(g.z.structures, structures);
});

test('undo: a building footprint charges once and restores all four pieces together', () => {
  const g = zombieGame(), initial = g.state.salvage;
  const placed = ok(g.api.place('house', 35, 35, { dir: 'e' }));
  const house = walls(g);
  assert.equal(house.length, 4);
  assert.ok(house.every(p => p.building === placed.building));
  assert.equal(g.state.salvage, initial - placed.cost);
  assert.equal(ok(g.api.undo()).salvageDelta, placed.cost);
  assert.equal(g.z.structures.length, 0);
  assert.ok(g.z.civilians.every(c => c.home === 'keep'));
  assert.equal(ok(g.api.redo()).salvageDelta, -placed.cost);
  assert.deepEqual(g.z.structures, house);
  assert.equal(g.z.civilians.filter(c => c.home === placed.building).length, 4);
});

test('undo: a multi-tile upgrade preserves the old piece health and ledger and replays the exact delta', () => {
  const g = zombieGameAt(4);
  line(g, 'wall', 30, 35, 32, 35);
  for (const piece of g.z.structures) {
    piece.hp /= 2;
    piece.invest[0].prep = 3;
  }
  const before = walls(g), salvage = g.state.salvage;
  const upgraded = line(g, 'highwall', 30, 35, 32, 35), after = walls(g);
  assert.equal(g.api.history().undo.label, 'Upgrade 3 Concrete Walls');
  assert.ok(after.every(p => p.hp === p.maxHp / 2 && p.invest.length === 2));
  assert.equal(ok(g.api.undo()).salvageDelta, upgraded.cost);
  assert.deepEqual(g.z.structures, before);
  assert.equal(g.state.salvage, salvage);
  assert.equal(ok(g.api.redo()).salvageDelta, -upgraded.cost);
  assert.deepEqual(g.z.structures, after);
  assert.equal(g.state.salvage, salvage - upgraded.cost);
});

test('undo: repair groups and keep repairs restore exact HP, repair records and salvage', () => {
  const g = zombieGame(), house = place(g, 'house', 35, 35);
  for (const p of g.z.structures.filter(p => p.building === house.building)) p.hp /= 2;
  const damaged = walls(g), initial = g.state.salvage;
  const repaired = ok(g.api.repair(35, 35)), afterRepair = walls(g);
  assert.match(g.api.history().undo.label, /^Repair /);
  assert.ok(afterRepair.every(p => p.hp === p.maxHp && p.repair?.hp === p.maxHp / 2));
  const keep = g.z.keep;
  keep.hp -= 100;
  const damagedKeep = keep.hp;
  const repairedKeep = ok(g.api.repairKeep(75));
  assert.equal(g.api.history().undo.label, 'Repair Keep');
  assert.equal(ok(g.api.undo()).salvageDelta, repairedKeep.cost);
  assert.equal(keep.hp, damagedKeep);
  assert.deepEqual(g.z.structures, afterRepair);
  assert.equal(ok(g.api.undo()).salvageDelta, repaired.cost);
  assert.equal(g.state.salvage, initial);
  assert.deepEqual(g.z.structures, damaged);
  assert.equal(ok(g.api.redo()).salvageDelta, -repaired.cost);
  assert.deepEqual(g.z.structures, afterRepair);
  assert.equal(ok(g.api.redo()).salvageDelta, -repairedKeep.cost);
  assert.equal(keep.hp, damagedKeep + 75);
  assert.equal(g.state.salvage, initial - repaired.cost - repairedKeep.cost);
});

test('undo: build, demolish, undo and redo cycles preserve total salvage and refund value', () => {
  const g = zombieGame(), initial = g.state.salvage;
  const x = 30, y = 35;
  function valuable() {
    const refund = g.z.structures.length ? g.api.refundOf(x, y).refund : 0;
    assert.equal(g.state.salvage + refund, initial);
  }
  for (let i = 0; i < 3; i++) {
    const wall = place(g, 'wall', x, y);
    valuable();
    ok(g.api.demolish(x, y));
    valuable();
    for (let j = 0; j < 4; j++) {
      ok(g.api.undo());
      assert.equal(g.z.structures[0].id, wall.id);
      valuable();
      ok(g.api.redo());
      assert.equal(g.z.structures.length, 0);
      valuable();
    }
  }
});

test('undo: spending a demolition refund on a recruit disables undo until the debit is affordable', () => {
  const g = zombieGameAt(5);
  g.z.archers.pop(); // Make room under the level-one military cap.
  place(g, 'wall', 30, 35);
  g.state.salvage = R.sniper.cost - R.prices.wall;
  ok(g.api.demolish(30, 35));
  ok(g.api.recruit(1, 'sniper'));
  const after = g.api.saveZombie(), status = g.api.history().undo;
  assert.equal(status.ok, false);
  assert.match(status.reason, /10.*salvage.*0/i);
  const result = g.api.undo();
  assert.equal(result.ok, false);
  assert.equal(result.reason, status.reason);
  assert.equal(g.api.saveZombie(), after);
  assert.deepEqual(g.api.history().undo, status);
  g.state.salvage += R.prices.wall;
  assert.equal(g.api.history().undo.ok, true);
  ok(g.api.undo());
  assert.equal(g.z.archers.length, R.startingArchers - 1);
  assert.equal(g.z.reserve.length, 1);
});

test('undo: changed HP invalidates the construction fingerprint', () => {
  const g = zombieGame(), p = place(g, 'wall', 35, 35);
  p.hp--;
  const after = g.api.saveZombie(), status = g.api.history().undo;
  assert.equal(status.ok, false);
  assert.match(status.reason, /changed/i);
  assert.equal(g.api.undo().reason, status.reason);
  assert.equal(g.api.saveZombie(), after);
});

test('redo: farm repair clears demolition redo; spending restored granary food blocks it', () => {
  for (const type of ['farm', 'granary']) {
    const g = zombieGame(), p = place(g, type, 35, 35);
    if (type === 'granary') g.z.archers.pop(); // Make room for the recruit.
    if (type === 'farm') p.crop = .5;
    else p.food = 10;
    ok(g.api.demolish(p.x, p.y));
    ok(g.api.undo());
    if (type === 'farm') ok(g.api.replant(p.x, p.y));
    else ok(g.api.recruit(1));
    const after = g.api.saveZombie(), status = g.api.history().redo;
    if (type === 'farm') { assert.equal(status, null); continue; }
    assert.equal(status.ok, false, type);
    assert.match(status.reason, /changed/i);
    assert.equal(g.api.redo().reason, status.reason);
    assert.equal(g.api.saveZombie(), after);
  }
});

test('redo: a tile claimed by an outside effect blocks replay and leaves state untouched', () => {
  const g = zombieGame();
  const wall = place(g, 'wall', 30, 35);
  ok(g.api.undo());
  g.z.structures.push({ ...structuredClone(wall), id: g.state.nextId++ });
  const before = g.api.saveZombie(), status = g.api.history().redo;
  assert.equal(status.ok, false);
  assert.match(status.reason, /occupied|free|changed/i);
  assert.equal(g.api.redo().reason, status.reason);
  assert.equal(g.api.saveZombie(), before);
});

test('undo: a gate mode change does not block or rewind a high gate upgrade', () => {
  const g = zombieGameAt(4);
  for (const x of [34, 36]) place(g, 'highwall', x, 35);
  const gate = place(g, 'gate', 35, 35);
  ok(g.api.place('highgate', gate.x, gate.y));
  ok(g.api.setGateMode(gate.id, 'open'));
  const type = () => g.z.structures.find(p => p.id === gate.id);
  assert.equal(g.api.history().undo.ok, true);
  ok(g.api.undo());
  assert.deepEqual([type().type, type().mode, type().open], ['gate', 'open', true]);
  ok(g.api.redo());
  assert.deepEqual([type().type, type().mode, type().open], ['highgate', 'open', true]);
});

test('undo: soldiers displaced by construction restore if they have not moved again', () => {
  const g = zombieGame(), [a, b, ...others] = g.z.archers;
  ok(g.api.returnToReserve(others.map(soldier => soldier.id)));
  ok(g.api.post(a.id, 30, 35, 0));
  ok(g.api.post(b.id, 31, 35, 0));
  const station = position(a);
  line(g, 'wall', 30, 35, 31, 35);
  const displaced = position(a);
  assert.notEqual(nodeOf(a), tile(30, 35));
  assert.notEqual(nodeOf(b), tile(31, 35));
  ok(g.api.post(b.id, 35, 35, 0));
  const newPost = position(b);
  ok(g.api.undo());
  assert.deepEqual(position(a), station);
  assert.deepEqual(position(b), newPost);
  ok(g.api.redo());
  assert.deepEqual(position(a), displaced);
  assert.deepEqual(position(b), newPost);
});

test('undo: a soldier deployed onto a new wall stays deployed when that build is undone', () => {
  const g = zombieGame(), id = g.z.archers[0].id;
  ok(g.api.returnToReserve([id]));
  place(g, 'stairs', 25, 24);
  const wall = place(g, 'wall', 26, 24);
  assert.deepEqual(ok(g.api.previewDemolishMany([wall])).warnings, []);
  assert.deepEqual(ok(g.api.deploy([id], wall.x, wall.y, wall.x, wall.y, 1)).deployed, [id]);
  assert.match(ok(g.api.previewDemolishMany([wall])).warnings[0], /1 soldier is standing/);
  ok(g.api.undo());
  assert.equal(g.z.reserve.some(a => a.id === id), false);
  assert.equal(g.z.archers.find(a => a.id === id)?.layer, 0, 'the unsupported soldier moves to ground');
  ok(g.api.returnToReserve([id]));
  ok(g.api.redo());
  assert.equal(g.z.archers.some(a => a.id === id), false);
  assert.equal(Object.hasOwn(g.z.reserve.find(a => a.id === id), 'post'), false);
});

test('undo: a return and redeployment at the old displacement tile keeps the new post', () => {
  const g = zombieGame(), [a, ...others] = g.z.archers;
  ok(g.api.returnToReserve(others.map(soldier => soldier.id)));
  ok(g.api.post(a.id, 30, 35, 0));
  place(g, 'wall', 30, 35);
  const { x, y } = a;
  assert.notEqual(nodeOf(a), tile(30, 35));
  ok(g.api.returnToReserve([a.id]));
  ok(g.api.deploy([a.id], Math.floor(x), Math.floor(y)));
  assert.equal(a.x, x);
  assert.equal(a.y, y);
  const redeployed = position(a);
  ok(g.api.undo());
  assert.deepEqual(position(a), redeployed);
});

test('undo: build, repair, demolition and replay leave the corpse field byte-for-byte intact', () => {
  const g = zombieGame();
  g.z.corpses[tile(30, 35)] = 5.25;
  g.z.corpses[tile(29, 35)] = 17.5;
  const contents = () => Buffer.from(new Uint8Array(g.z.corpses.buffer));
  const before = contents();
  const wall = place(g, 'wall', 30, 35);
  assert.deepEqual(contents(), before);
  wall.hp /= 2;
  ok(g.api.repair(30, 35));
  assert.deepEqual(contents(), before);
  ok(g.api.demolish(30, 35));
  assert.deepEqual(contents(), before);
  for (const action of [g.api.undo, g.api.undo, g.api.redo, g.api.redo]) {
    ok(action());
    assert.deepEqual(contents(), before);
  }
});

test('undo: only a successful new transaction clears redo', () => {
  const g = zombieGame();
  const wall = place(g, 'wall', 30, 35);
  ok(g.api.undo());
  assert.equal(g.api.place('wall', 31, 31).ok, false);
  assert.equal(g.api.history().redo.ok, true);
  const next = place(g, 'wall', 31, 35);
  assert.ok(next.id > wall.id);
  assert.equal(g.api.history().redo, null);
});

test('undo: history keeps the 100 most recent transactions', () => {
  const g = zombieGame(), keep = g.z.keep, max = keep.maxHp;
  keep.hp -= 101;
  for (let i = 0; i < 101; i++) ok(g.api.repairKeep(1));
  assert.equal(keep.hp, max);
  for (let i = 0; i < 100; i++) ok(g.api.undo());
  assert.equal(keep.hp, max - 100);
  assert.equal(g.api.history().undo, null);
});

test('undo: history is session-only and cleared on horde arrival and defeat, checkpoint restart, load and sandbox enter/reset/restart', () => {
  const empty = { undo: null, redo: null };
  const g = zombieGame(), copy = zombieGame();
  place(g, 'wall', 30, 35);
  place(copy, 'wall', 31, 35);
  ok(copy.api.loadZombie(g.api.saveZombie()));
  assert.deepEqual(copy.api.history(), empty);
  quietSiege(g);
  assert.deepEqual(g.api.history(), empty);
  assert.match(g.api.undo().reason, /nothing to undo/i);
  g.api.step(1 / 60);
  ok(g.api.continue());
  assert.deepEqual(g.api.history(), empty);
  place(g, 'wall', 31, 35);
  ok(g.api.startSiege());
  g.z.keep.hp = 0;
  g.api.step(1 / 60);
  ok(g.api.retry());
  assert.deepEqual(g.api.history(), empty);
  place(g, 'wall', 32, 35);
  ok(g.api.debugEnter());
  assert.deepEqual(g.api.history(), empty);
  place(g, 'wall', 33, 35);
  ok(g.api.debugReset());
  assert.deepEqual(g.api.history(), empty);
  place(g, 'wall', 30, 35);
  ok(g.api.startSiege());
  ok(g.api.debugRestart());
  assert.deepEqual(g.api.history(), empty);
  ok(g.api.debugExit());
  assert.deepEqual(g.api.history(), empty);
});
