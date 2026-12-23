// Direct civilian control (DESIGN_DECISIONS 2026-12-23, SPEC §16.45): a click
// means an order, which reuses orderCivilian, automatic staffing, danger,
// alarm and saves.
import test from 'node:test';
import assert from 'node:assert/strict';
import { CONFIG } from '../src/config.js';
import { createGame } from '../src/sim/campaign.js';
import { rubbleAt, siteAt, setRubbleTile } from '../src/sim/zombie/terrain.js';
import { zombieGame, place, tile } from './zombie-helpers.js';

const R = CONFIG.zombie, dt = R.dt;
const ok = r => { assert.equal(r?.ok, true, r?.reason); return r; };
const until = (g, done, seconds) => { for (let t = 0; t < seconds && !done(); t += dt) g.api.step(dt); return done(); };
const living = g => g.z.civilians.filter(c => c.alive !== false);
const at = c => [Math.floor(c.x), Math.floor(c.y)];
function bodies(g) { g.api.step(dt); assert.ok(living(g).every(c => c.work), 'civilians have bodies'); return living(g); }
// A 3×3 patch of explored rubble south of the keep, outside sites.
function rubbleNear(g) {
  const k = g.z.keep, x0 = k.x + 1, y0 = k.y + k.h + 6;
  for (let y = y0 - 1; y <= y0 + 1; y++) for (let x = x0 - 1; x <= x0 + 1; x++) {
    assert.ok(!siteAt(g.state, x, y));
    setRubbleTile(g.state, x, y, true); if (g.z.fog) g.z.fog.explored[tile(x, y)] = 1;
    assert.ok(rubbleAt(g.state, tile(x, y)));
  }
  return { x: x0, y: y0 };
}

test('civilian control: a click offers one action by what is under it; the keep offers several', () => {
  const g = zombieGame(123, { instant: false, builders: 0 });
  const [c] = bodies(g), ids = [c.id], k = g.z.keep;
  assert.deepEqual(g.api.civilianActions(ids, k.x + 1, k.y + k.h + 3, 0).actions.map(a => a.kind), ['move']);
  assert.deepEqual(g.api.civilianActions(ids, k.x, k.y, 1).actions.map(a => a.kind), ['shelter'], 'the keep shelters');
  c.work.load = 3;
  assert.deepEqual(g.api.civilianActions(ids, k.x, k.y, 1).actions.map(a => a.kind), ['shelter', 'deliver'], 'a carrier can also deliver');
  ok(g.api.place('wall', 30, 40));
  const bp = g.z.blueprints[0];
  assert.deepEqual(g.api.civilianActions(ids, 30, 40, 0).actions.map(a => a.order), [{ kind: 'build', blueprint: bp.id }]);
  const rubble = rubbleNear(g);
  assert.ok(rubble, 'fixture has explored rubble');
  assert.deepEqual(g.api.civilianActions(ids, rubble.x, rubble.y, 0).actions.map(a => a.kind), ['clear']);
  // A tile walled in on every side cannot be reached.
  for (const [x, y] of [[20, 20], [19, 20], [21, 20], [20, 19], [20, 21], [19, 19], [21, 21], [19, 21], [21, 19]]) if (x !== 20 || y !== 20) place(g, 'wall', x, y, { instant: true });
  g.z.blueprints.length = 0;
  const walled = g.api.civilianActions(ids, 20, 20, 0);
  assert.equal(walled.actions.length, 0);
  assert.match(walled.reason, /route|stand/);
});

test('civilian control: moving keeps the job to resume, never teleports, and Resume auto hands it back', () => {
  const g = zombieGame();
  const farm = place(g, 'farm', 38, 35);
  ok(g.api.assignWorkers('farm', 2, farm.building));
  const people = bodies(g), farmer = people.find(c => c.job === 'farm');
  const k = g.z.keep, target = { x: k.x + 1, y: k.y + k.h + 3 }, start = { x: farmer.x, y: farmer.y };
  ok(g.api.orderCivilian(farmer.id, { kind: 'move', ...target, layer: 0 }));
  assert.equal(farmer.job, 'idle');
  assert.deepEqual(farmer.order.resume, { job: 'farm', site: farm.building });
  assert.equal(g.api.civilianInfo(farmer.id).resumes, 'Farmer');
  g.api.step(dt);
  assert.ok(Math.hypot(farmer.x - start.x, farmer.y - start.y) < 0.2, 'walks, never jumps');
  assert.ok(until(g, () => farmer.work.state === 'holding', 80), 'arrives');
  assert.deepEqual(at(farmer), [target.x, target.y]);
  assert.equal(g.api.civilianInfo(farmer.id).task, 'Ordered: wait here');
  ok(g.api.orderCivilian(farmer.id, { kind: 'auto' }));
  assert.equal(farmer.job, 'farm', 'the interrupted job comes back');
  assert.equal(farmer.site, farm.building);
  assert.equal(g.z.civilians.filter(c => c.job === 'farm' && c.site === farm.building).length, 2, 'no extra farmer');
});

test('civilian control: farm orders pin a farmer, respect the farm limit and survive a save', () => {
  const g = zombieGame();
  const farm = place(g, 'farm', 38, 35);
  ok(g.api.assignWorkers('farm', 0, farm.building));
  const people = bodies(g).filter(c => c.job !== 'farm');
  for (const c of people.slice(0, R.economy.workersPerFarm)) ok(g.api.orderCivilian(c.id, { kind: 'farm', building: farm.building }));
  const extra = g.api.orderCivilian(people[R.economy.workersPerFarm].id, { kind: 'farm', building: farm.building });
  assert.equal(extra.ok, false);
  assert.match(extra.reason, /most ordered farmers/);
  ok(g.api.assignWorkers('farm', 2, farm.building));
  assert.ok(g.z.civilians.filter(c => c.job === 'farm' && c.site === farm.building).length <= R.economy.workersPerFarm, 'automatic staffing counts ordered farmers');
  assert.ok(until(g, () => people[0].work?.state === 'farming', 60), 'walks to the field');
  const copy = createGame({ stage: 'zombie', seed: 123 });
  ok(copy.api.zombie.loadZombie(g.api.saveZombie()));
  assert.deepEqual(copy.state.zombie.civilians.find(c => c.id === people[0].id).order, { kind: 'farm', building: farm.building });
});

test('civilian control: build orders staff that blueprint first, within its limit, and end with it', () => {
  const g = zombieGame(123, { instant: false, builders: 0 });
  const people = bodies(g);
  ok(g.api.place('wall', 30, 40));
  const bp = g.z.blueprints[0], limit = Math.min(R.construction.maxWorkersPerSite, 1 + R.construction.extraWorker);
  for (const c of people.slice(0, limit)) ok(g.api.orderCivilian(c.id, { kind: 'build', blueprint: bp.id }));
  assert.match(g.api.orderCivilian(people[limit].id, { kind: 'build', blueprint: bp.id }).reason, /most builders/);
  ok(g.api.setBuilderCrew(3));
  assert.ok(until(g, () => bp.workers > 0, 60), 'ordered builders arrive');
  assert.ok(bp.workers <= limit, 'the automatic crew does not push past the limit');
  assert.ok(g.z.civilians.filter(c => c.work?.target?.blueprint === bp.id && c.work.state === 'working').length <= limit);
  assert.ok(until(g, () => !g.z.blueprints.includes(bp), 60), 'the wall completes');
  assert.equal(g.z.structures.find(s => s.x === 30 && s.y === 40)?.type, 'wall');
  g.api.step(dt);
  for (const c of people.slice(0, limit)) assert.equal(c.order, undefined, 'the build order ends with its blueprint');
  assert.equal(g.api.orderCivilian(people[0].id, { kind: 'build', blueprint: bp.id }).ok, false, 'a finished blueprint takes no orders');
});

test('civilian control: a builder works one project at a time and progress needs physical work', () => {
  const g = zombieGame(123, { instant: false, builders: 0 });
  const [c] = bodies(g);
  ok(g.api.place('wall', 30, 40)); ok(g.api.place('wall', 34, 40));
  const [a, b] = g.z.blueprints;
  ok(g.api.orderCivilian(c.id, { kind: 'build', blueprint: a.id }));
  ok(g.api.orderCivilian(c.id, { kind: 'build', blueprint: a.id }));
  ok(g.api.orderCivilian(c.id, { kind: 'build', blueprint: b.id }));
  assert.equal(a.progress, 0, 'ordering is not building');
  assert.ok(until(g, () => b.workers === 1, 60));
  assert.equal(a.workers, 0, 'one project at a time');
  assert.equal(a.progress, 0);
});

test('civilian control: a group move spreads over nearby tiles; a group clear takes one rubble tile each', () => {
  const g = zombieGame(123, { instant: false, builders: 0 });
  const people = bodies(g).slice(0, 3), ids = people.map(c => c.id), k = g.z.keep;
  const move = ok(g.api.orderCivilians(ids, { kind: 'move', x: k.x + 1, y: k.y + k.h + 4, layer: 0 }));
  assert.deepEqual(move.assigned.sort(), [...ids].sort());
  assert.equal(new Set(people.map(c => c.order.node)).size, 3, 'distinct destinations');
  const rubble = rubbleNear(g);
  const clear = ok(g.api.orderCivilians(ids, { kind: 'clear', x: rubble.x, y: rubble.y }));
  const tiles = clear.assigned.map(id => g.z.civilians.find(c => c.id === id).order.tile);
  assert.equal(new Set(tiles).size, tiles.length, 'one tile each');
  assert.ok(tiles.includes(tile(rubble.x, rubble.y)), 'the clicked tile first');
  const shelter = ok(g.api.orderCivilians(ids, { kind: 'shelter' }));
  assert.equal(shelter.assigned.length, 3);
});

test('civilian control: a group order onto a full workplace reports who could not go', () => {
  const g = zombieGame();
  const farm = place(g, 'farm', 38, 35);
  ok(g.api.assignWorkers('farm', 0, farm.building));
  const ids = bodies(g).filter(c => c.job !== 'farm').slice(0, 4).map(c => c.id);
  const r = ok(g.api.orderCivilians(ids, { kind: 'farm', building: farm.building }));
  assert.equal(r.assigned.length, R.economy.workersPerFarm);
  assert.equal(r.refused.length, ids.length - R.economy.workersPerFarm);
  assert.match(r.refused[0].reason, /most ordered farmers/);
});

test('civilian control: deliver carries the exact load to the keep and keeps the order', () => {
  const g = zombieGame(123, { instant: false, builders: 0 });
  const [c] = bodies(g), k = g.z.keep;
  ok(g.api.orderCivilian(c.id, { kind: 'move', x: k.x + 1, y: k.y + k.h + 5, layer: 0 }));
  assert.ok(until(g, () => c.work.state === 'holding', 60));
  c.work.load = 4;
  const salvage = g.state.salvage;
  assert.equal(g.api.orderCivilian(c.id, { kind: 'deliver' }).load, 4);
  ok(g.api.orderCivilian(c.id, { kind: 'deliver' }));
  assert.ok(until(g, () => c.work.load === 0, 60), 'delivered');
  assert.equal(g.state.salvage, salvage + 4, 'exactly once');
  assert.equal(c.order?.kind, 'move', 'the order in hand continues');
  c.work.load = 0;
  assert.match(g.api.orderCivilian(c.id, { kind: 'deliver' }).reason, /Nothing/);
});

test('civilian control: danger interrupts an ordered builder, the order is kept, work resumes when safe', () => {
  const g = zombieGame(123, { instant: false, builders: 0 });
  const [c] = bodies(g);
  ok(g.api.place('wall', 30, 40));
  const bp = g.z.blueprints[0];
  ok(g.api.orderCivilian(c.id, { kind: 'build', blueprint: bp.id }));
  assert.ok(until(g, () => bp.workers === 1, 60));
  const z = { id: 9999, kind: 'shambler', x: 30.5, y: 41.5, layer: 0, hp: 1e9, maxHp: 1e9, speed: 0, state: 'idle', neutralised: false };
  g.z.zombies.push(z);
  g.api.step(dt);
  assert.equal(c.work.state, 'retreating');
  assert.deepEqual(c.order, { kind: 'build', blueprint: bp.id }, 'the order survives the retreat');
  const progress = bp.progress;
  g.api.step(1);
  assert.equal(bp.progress, progress, 'no progress while away');
  z.hp = 0; g.z.zombies = g.z.zombies.filter(a => a !== z);
  assert.ok(until(g, () => bp.workers === 1 || !g.z.blueprints.includes(bp), 90), 'back to work when safe');
});

test('civilian control: the alarm overrides orders, keeps them and their loads, and all-clear resumes them', () => {
  const g = zombieGame(123, { instant: false, builders: 0 });
  const [a, b] = bodies(g);
  ok(g.api.place('wall', 30, 40));
  const bp = g.z.blueprints[0];
  ok(g.api.orderCivilian(a.id, { kind: 'build', blueprint: bp.id }));
  ok(g.api.orderCivilian(b.id, { kind: 'move', x: 33, y: 42, layer: 0 }));
  b.work.load = 2;
  ok(g.api.soundEvacuation());
  assert.equal(g.api.orderCivilians([a.id], { kind: 'shelter' }).ok, false, 'no orders while the alarm sounds');
  assert.equal(g.api.civilianActions([a.id], 33, 42, 0).actions.length, 0);
  assert.ok(until(g, () => a.sheltered && b.sheltered, 90), 'everyone shelters');
  assert.equal(bp.workers, 0);
  ok(g.api.allClear());
  assert.deepEqual(a.order, { kind: 'build', blueprint: bp.id });
  assert.equal(b.order?.kind, 'move');
  assert.ok(until(g, () => bp.workers === 1 || !g.z.blueprints.includes(bp), 90), 'the builder goes back');
  assert.ok(until(g, () => b.work.state === 'holding', 90), 'the mover goes back to its spot');
});

test('civilian control: build orders and remembered jobs survive a save; stale ones are dropped', () => {
  const g = zombieGame(123, { instant: false, builders: 0 });
  const [a, b] = bodies(g);
  ok(g.api.place('wall', 30, 40));
  const bp = g.z.blueprints[0];
  ok(g.api.orderCivilian(a.id, { kind: 'build', blueprint: bp.id }));
  ok(g.api.orderCivilian(b.id, { kind: 'shelter' }));
  const text = g.api.saveZombie(), copy = createGame({ stage: 'zombie', seed: 123 });
  ok(copy.api.zombie.loadZombie(text));
  assert.deepEqual(copy.state.zombie.civilians.find(c => c.id === a.id).order, { kind: 'build', blueprint: bp.id });
  assert.equal(copy.state.zombie.civilians.find(c => c.id === b.id).order?.kind, 'shelter');
  // A cancelled blueprint ends the order before the next save.
  ok(g.api.cancelBlueprint(bp.id));
  const again = JSON.parse(g.api.saveZombie());
  assert.equal(again.state.zombie.civilians.find(c => c.id === a.id).order, undefined);
  const fresh = createGame({ stage: 'zombie', seed: 123 });
  ok(fresh.api.zombie.loadZombie(JSON.stringify(again)));
  const bad = JSON.parse(text);
  bad.state.zombie.civilians.find(c => c.id === a.id).order.blueprint = 424242;
  assert.equal(fresh.api.zombie.loadZombie(JSON.stringify(bad)).ok, false, 'an order for a missing blueprint is refused');
});
