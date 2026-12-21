import test from 'node:test';
import assert from 'node:assert/strict';
import { CONFIG } from '../src/config.js';
import { ensureScent, stepScent, scentAt, assetScent, scentLevel, consumeAssetScent, scentedAssets, investigationAsset, validateScent } from '../src/sim/zombie/scent.js';

const fixture = () => ({ zombie: { terrainWidth: 64, terrainHeight: 64, structures: [], civilians: [], sites: [], structureRevision: 0 } });
const worker = (id, x = 4.5, y = 6.5, state = 'working') => ({ id, x, y, alive: true, sheltered: false, work: { state } });
const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} equals ${expected}`);
const cell = (x, y) => Math.floor(y / CONFIG.zombie.scent.cell) * 32 + Math.floor(x / CONFIG.zombie.scent.cell);
const deposit = (state, x, y, value) => { ensureScent(state).cells[cell(x, y)] = value; state.zombie.scent.revision++; };

test('scent: fixed steps aggregate living civilians at their own cells and ignore soldiers', () => {
  const state = fixture(), cfg = CONFIG.zombie.scent;
  state.zombie.civilians = [worker(1), worker(2), { ...worker(3), alive: false }, worker(4, 10, 10, 'walking')];
  state.zombie.archers = [worker(5), worker(6)];
  stepScent(state, cfg.step / 2);
  assert.deepEqual(state.zombie.scent.cells, {});
  assert.equal(state.zombie.scent.revision, 0);
  stepScent(state, cfg.step / 2);
  near(scentAt(state, 4, 6), 2 * cfg.workGain * cfg.step * Math.pow(.5, cfg.step / cfg.halfLife));
  assert.equal(scentAt(state, 5.99, 7.99), scentAt(state, 4, 6), 'a cell covers two by two tiles');
  assert.equal(scentAt(state, 6, 6), 0);
  near(scentAt(state, 10, 10), cfg.walkGain * cfg.step * Math.pow(.5, cfg.step / cfg.halfLife)); // a lone walker leaves a trace a busy road can build on
  assert.equal(state.zombie.scent.revision, 1);
  validateScent(state);
});

test('scent: one civilian alone builds scent at a workplace and a road walked often accumulates', () => {
  const state = fixture(), cfg = CONFIG.zombie.scent;
  state.zombie.civilians = [worker(1)];
  for (let i = 0; i < 120; i++) stepScent(state, cfg.step);
  assert.ok(scentAt(state, 4, 6) >= CONFIG.zombie.investigation.threshold, 'a minute of one worker reaches the investigation threshold');
  const road = fixture();
  road.zombie.civilians = [worker(1, 10, 10, 'walking')];
  for (let i = 0; i < 40; i++) stepScent(road, cfg.step);
  assert.ok(scentAt(road, 10, 10) > 5, 'repeated passage builds road scent');
});

test('scent: sheltered civilians stack at their house or keep door and farmers count as working', () => {
  const state = fixture(), cfg = CONFIG.zombie.scent;
  state.zombie.structures = [{ type: 'house', building: 8, x: 12, y: 14, hp: 100 }];
  for (let id = 1; id <= 3; id++) {
    state.zombie.civilians.push({ ...worker(id, 40, 40), sheltered: true, home: 8 });
    state.zombie.civilians.push({ ...worker(id + 3, 40, 40), sheltered: true, home: 'keep' });
  }
  state.zombie.civilians.push(worker(7, 20, 20, 'farming'), worker(8, 20, 20, 'farming'));
  stepScent(state, cfg.step);
  const expected = 3 * cfg.shelterGain * cfg.step * Math.pow(.5, cfg.step / cfg.halfLife);
  near(scentAt(state, 12, 14), expected);
  near(scentAt(state, CONFIG.zombie.keepDoor.x, CONFIG.zombie.keepDoor.y), expected);
  assert.equal(scentAt(state, 40, 40), 0);
  assert.ok(scentAt(state, 20, 20) > expected);
});

test('scent: accumulation, half-life decay and maximum are deterministic across tick partitions', () => {
  const first = fixture(), second = fixture(), cfg = CONFIG.zombie.scent;
  first.zombie.civilians = [worker(1), worker(2)];
  second.zombie.civilians = structuredClone(first.zombie.civilians);
  stepScent(first, 12.5);
  for (let i = 0; i < 125; i++) stepScent(second, .1);
  assert.deepEqual(first.zombie.scent.cells, second.zombie.scent.cells);
  assert.equal(first.zombie.scent.revision, second.zombie.scent.revision);
  near(first.zombie.scent.accumulator, second.zombie.scent.accumulator);
  first.zombie.civilians = [];
  deposit(first, 4, 6, 80);
  stepScent(first, cfg.halfLife);
  near(scentAt(first, 4, 6), 40);
  first.zombie.civilians = Array.from({ length: 300 }, (_, id) => worker(id));
  stepScent(first, cfg.step);
  near(scentAt(first, 4, 6), cfg.max * Math.pow(.5, cfg.step / cfg.halfLife));
});

test('scent: a lone working deposit is kept and final values below the prune cutoff are dropped', () => {
  const state = fixture(), prune = CONFIG.zombie.scent.prune;
  state.zombie.civilians = [worker(1)];
  stepScent(state, 5);
  assert.ok(scentAt(state, 4, 6) > 4, 'one worker accumulates');
  state.zombie.civilians = [];
  deposit(state, 2, 2, prune);
  stepScent(state, CONFIG.zombie.scent.step);
  assert.equal(scentAt(state, 2, 2), 0);
});

test('scent: footprint reads maximum and consumption touches overlapping cells only once', () => {
  const state = fixture(), asset = { x: 1, y: 1, w: 2, h: 2 };
  for (const [x, y, value] of [[1, 1, 20], [2, 1, 40], [1, 2, 60], [2, 2, 80], [4, 4, 90]]) deposit(state, x, y, value);
  assert.equal(assetScent(state, asset), 80);
  consumeAssetScent(state, asset, .5);
  assert.equal(assetScent(state, asset), 40);
  assert.equal(scentAt(state, 1, 1), 10);
  assert.equal(scentAt(state, 4, 4), 90);
  assert.equal(scentAt(state, -1, 0), 0);
  assert.equal(scentAt(state, 64, 2), 0);
  assert.deepEqual([0, 9, 10, 29, 30, 59, 60, 84, 85, 100].map(scentLevel), [null, null, 'Low', 'Low', 'Moderate', 'Moderate', 'High', 'High', 'Very High', 'Very High']);
});

test('scent: assets are grouped and cached, exclude keep and destroyed buildings, and refresh after consumption', () => {
  const state = fixture();
  state.zombie.structures = [
    { id: 1, building: 1, type: 'farm', x: 4, y: 4, hp: 100 },
    { id: 2, building: 1, type: 'farm', x: 5, y: 4, hp: 100 },
    { id: 3, building: 3, type: 'house', x: 12, y: 12, hp: 0, destroyed: true },
    { id: 4, building: 4, type: 'keep', x: 20, y: 20, hp: 100 },
    { id: 5, building: 5, type: 'salvagebuilding', site: 1, variant: 'factory', x: 24, y: 24, hp: 100 },
  ];
  // A site id deliberately overlaps a building id in the separate namespace.
  state.zombie.sites = [{ id: 1, variant: 'factory', building: 5, x: 24, y: 24, w: 3, h: 3 }, { id: 5, variant: 'scrapyard', x: 30, y: 30, w: 3, h: 3 }];
  for (const [x, y] of [[4, 4], [12, 12], [20, 20], [24, 24], [30, 30]]) deposit(state, x, y, 60);
  const assets = scentedAssets(state);
  assert.deepEqual(assets.map(a => a.key), ['farm:1', 'factory:5', 'scrapyard:5']);
  assert.equal(scentedAssets(state), assets);
  consumeAssetScent(state, assets[0], .25);
  assert.deepEqual(scentedAssets(state).map(a => a.key), ['factory:5', 'scrapyard:5']);
  assert.equal(investigationAsset(state, 'farm:1'), assets[0], 'commitment retains its cached descriptor below threshold');
  assert.equal(investigationAsset(state, 'farm:1').scent, 15);
  assert.equal(investigationAsset(state, 'factory:5'), assets[1], 'consumption reuses other asset geometry');
  state.zombie.structures[4].destroyed = true;
  state.zombie.structureRevision++;
  assert.deepEqual(scentedAssets(state).map(a => a.key), ['scrapyard:5']);
  assert.equal(investigationAsset(state, 'factory:5'), null, 'destruction removes a committed asset');
});

test('scent: validation rejects malformed persisted cells and accumulator', () => {
  const state = fixture();
  ensureScent(state);
  validateScent(state);
  state.zombie.scent.cells[-1] = 20;
  assert.throws(() => validateScent(state), /Invalid scent cell/);
  delete state.zombie.scent.cells[-1];
  state.zombie.scent.accumulator = CONFIG.zombie.scent.step;
  assert.throws(() => validateScent(state), /Invalid scent grid/);
});
