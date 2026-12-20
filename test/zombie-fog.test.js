import test from 'node:test';
import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { CONFIG, SIM_DT } from '../src/config.js';
import { ZOMBIE_MAP } from '../src/data/zombie/map.js';
import { createZombieState, serializeZombie, deserializeZombie } from '../src/sim/zombie/zombie.js';
import { recomputeFog, visibility, zombieVisible, visibleZombies, seenHeapMass } from '../src/sim/zombie/fog.js';
import { zombieGame, tile } from './zombie-helpers.js';

test('fog: the initial keep disc is visible and explored', () => {
  const state = createZombieState(), k = ZOMBIE_MAP.keep;
  const cx = k.x + k.w / 2, cy = k.y + k.h / 2, radius = CONFIG.zombie.fog.keep;
  for (let y = 0; y < ZOMBIE_MAP.map.length; y++) for (let x = 0; x < ZOMBIE_MAP.map[y].length; x++) {
    assert.equal(visibility(state, x, y), Math.hypot(x + .5 - cx, y + .5 - cy) <= radius ? 2 : 0);
  }
});

test('fog: deployed soldiers reveal tiles and returning to reserve retains exploration', () => {
  const g = zombieGame();
  const ids = g.z.archers.map(a => a.id);
  assert.equal(g.api.returnToReserve(ids).ok, true);
  assert.equal(g.api.deploy([ids[0]], 12, 30).ok, true);
  const a = g.z.archers.find(a => a.id === ids[0]);
  g.api.prepTick(0.25);
  const x = Math.floor(a.x), y = Math.floor(a.y);
  assert.equal(visibility(g.state, x, y), 2);
  assert.equal(g.api.returnToReserve([a.id]).ok, true);
  g.api.prepTick(0.25);
  assert.equal(visibility(g.state, x, y), 1);
});

test('fog: elevation extends a soldier’s vision', () => {
  const state = createZombieState(), a = state.zombie.reserve.pop();
  Object.assign(a, { x: 10.5, y: 30.5, layer: 0 }); state.zombie.archers.push(a);
  recomputeFog(state);
  // Look away from the keep so its vision cannot mask the difference.
  const target = 10 - CONFIG.zombie.fog.soldier - 1;
  assert.equal(visibility(state, target, 30), 0);
  a.layer = 1; recomputeFog(state);
  assert.equal(visibility(state, target, 30), 2);
});

test('fog: an unsheltered civilian discovers a site permanently', () => {
  const state = createZombieState(), z = state.zombie;
  const site = { id: 99, variant: 'depot', x: 5, y: 20, w: 3, h: 3, slots: 4, reserve: 100, discovered: false, target: 0 };
  z.sites.push(site);
  const c = z.civilians[0]; Object.assign(c, { x: 15.5, y: 20.5, layer: 0, sheltered: false });
  recomputeFog(state); assert.equal(site.discovered, false);
  c.x = 9.5; recomputeFog(state);
  assert.equal(site.discovered, true); assert.equal(site.target, 0);
  c.sheltered = true; recomputeFog(state);
  assert.equal(site.discovered, true);
});

test('fog: zombie queries expose only visible positions', () => {
  const state = createZombieState(), z = { x: 2.5, y: 2.5, hp: 10 };
  state.zombie.zombies.push(z);
  assert.equal(zombieVisible(state, z), false);
  assert.deepEqual(visibleZombies(state), []);
  z.x = 31.5; z.y = 31.5;
  assert.equal(zombieVisible(state, z), true);
  assert.deepEqual(visibleZombies(state), [z]);
});

test('fog: heap mass remains at the last visible value', () => {
  const state = createZombieState(), z = state.zombie, a = z.reserve.pop(), t = tile(5, 30);
  Object.assign(a, { x: 5.5, y: 30.5, layer: 0 }); z.archers.push(a);
  z.corpses[t] = 7; recomputeFog(state);
  assert.equal(seenHeapMass(state, t), 7);
  z.archers.pop(); z.reserve.push(a); recomputeFog(state);
  z.corpses[t] = 2; recomputeFog(state);
  assert.equal(seenHeapMass(state, t), 7);
});

test('fog: debug visibility does not alter siege outcomes', () => {
  const a = zombieGame(987), b = zombieGame(987);
  a.z.debug = { fogOff: false }; b.z.debug = { fogOff: true };
  assert.equal(a.api.startSiege().ok, true); assert.equal(b.api.startSiege().ok, true);
  for (let i = 0; i < 600; i++) { a.api.step(SIM_DT); b.api.step(SIM_DT); }
  assert.deepEqual(a.z.zombies.map(z => [z.x, z.y, z.hp]), b.z.zombies.map(z => [z.x, z.y, z.hp]));
  assert.equal(a.z.keep.hp, b.z.keep.hp);
});

test('fog: save round trip preserves exploration and site discovery', () => {
  const state = createZombieState(123, { settlementSeed: 123 }), z = state.zombie;
  const site = z.sites.find(s => !s.discovered);
  assert.ok(site);
  const c = z.civilians[0]; Object.assign(c, { x: site.x + .5, y: site.y + .5, layer: 0, sheltered: false });
  recomputeFog(state); assert.equal(site.discovered, true);
  for (const key of ['x', 'y', 'layer', 'sheltered']) delete c[key];
  recomputeFog(state);
  const loaded = deserializeZombie(serializeZombie(state));
  assert.equal(visibility(loaded, site.x, site.y), 1);
  assert.equal(loaded.zombie.sites.find(s => s.id === site.id).discovered, true);
});

test('fog: unchanged sources skip stamping and large source sets remain inexpensive', () => {
  const state = createZombieState(), z = state.zombie;
  for (let i = 0; i < 60; i++) z.archers.push({ id: 1000 + i, hp: 10, kind: 'archer', x: 4.5 + i % 20, y: 4.5 + Math.floor(i / 20), layer: 0 });
  for (let i = 0; i < 20; i++) z.civilians.push({ id: 2000 + i, x: 40.5 + i % 10, y: 40.5 + Math.floor(i / 10), layer: 0, sheltered: false });
  recomputeFog(state);
  const revision = z.fog.revision;
  assert.equal(recomputeFog(state), false);
  assert.equal(z.fog.revision, revision);
  const start = performance.now();
  for (let i = 0; i < 100; i++) { z.archers[0].x = i % 2 ? 4.5 : 5.5; recomputeFog(state); }
  assert.ok((performance.now() - start) / 100 < 5, 'average recompute stays below 5 ms');
});
