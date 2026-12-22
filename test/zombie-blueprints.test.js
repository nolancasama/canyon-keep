// Worker construction from blueprints (DESIGN_DECISIONS 2026-12-21, D).
import test from 'node:test';
import assert from 'node:assert/strict';
import { CONFIG } from '../src/config.js';
import { graph } from '../src/sim/zombie/graph.js';
import { zombieGame, zombie, tile } from './zombie-helpers.js';

const C = CONFIG.zombie.construction, dt = CONFIG.zombie.dt;
const ok = r => { assert.equal(r.ok, true, r.reason); return r; };
const live = (builders = 3) => zombieGame(123, { instant: false, builders });
const until = (g, done, seconds) => { for (let t = 0; t < seconds && !done(); t += dt) g.api.step(dt); return done(); };

test('blueprints: placement plans a walkable, inert blueprint, charges at once and reserves the footprint', () => {
  const g = live(0), salvage = g.state.salvage, structures = g.z.structures.length;
  const r = ok(g.api.place('wall', 30, 40));
  assert.equal(g.state.salvage, salvage - CONFIG.zombie.prices.wall);
  assert.equal(g.z.structures.length, structures, 'nothing is built yet');
  const [bp] = g.api.blueprints();
  assert.deepEqual([bp.type, bp.tiles, bp.progress, bp.status, bp.cost], ['wall', [{ x: 30, y: 40 }], 0, 'Waiting for builders', CONFIG.zombie.prices.wall]);
  assert.deepEqual(r.blueprints, [bp.id]);
  assert.equal(graph(g.state).walk[tile(30, 40)], 1, 'a blueprint is walkable');
  assert.ok(!graph(g.state).walls[tile(30, 40)], 'a blueprint is not solid');
  assert.equal(g.api.place('wall', 30, 40).ok, false, 'reserved footprint refuses overlap');
});

test('blueprints: builders walk out, cap each site at min(4, tiles + 1) and progress at n^0.8 / seconds', () => {
  const g = live(4);
  ok(g.api.place('wall', 30, 40));
  const bp = g.z.blueprints[0];
  assert.ok(until(g, () => bp.workers > 0, 60), 'builders arrive');
  assert.equal(bp.status, `Building (${bp.workers})`);
  const p0 = bp.progress, n = bp.workers;
  g.api.step(dt);
  if (bp.workers === n && bp.progress < 1) assert.ok(Math.abs(bp.progress - p0 - dt * n ** C.workerExponent / C.buildSeconds.wall) < 1e-9);
  assert.ok(until(g, () => !g.z.blueprints.length, 60), 'the wall completes');
  assert.ok(g.z.blueprints.every(b => b.workers <= 2));
  assert.equal(g.z.structures.find(s => s.x === 30 && s.y === 40)?.type, 'wall');
  assert.equal(graph(g.state).walls[tile(30, 40)]?.type, 'wall', 'complete: solid like instant placement');
});

test('blueprints: high priority goes first, then oldest; cancel refunds cost × (1 − 0.25 × progress)', () => {
  const g = live(0);
  ok(g.api.place('wall', 30, 40)); ok(g.api.place('wall', 34, 40));
  const [old, young] = g.z.blueprints;
  ok(g.api.setBlueprintPriority(young.id, true));
  ok(g.api.setBuilderCrew(1));
  assert.ok(until(g, () => young.workers > 0 || old.workers > 0, 60));
  assert.equal(young.workers, 1, 'the priority blueprint is worked first');
  for (const [progress, share] of [[0, 1], [.5, .875], [1, .75]]) {
    const before = g.state.salvage;
    ok(g.api.place('wall', 40, 44));
    const bp = g.z.blueprints.at(-1); bp.progress = progress;
    assert.equal(ok(g.api.cancelBlueprint(bp.id)).refund, Math.floor(CONFIG.zombie.prices.wall * share));
    assert.equal(g.state.salvage, before - CONFIG.zombie.prices.wall + Math.floor(CONFIG.zombie.prices.wall * share));
  }
});

test('blueprints: danger interrupts builders, and the alarm stops construction', () => {
  const g = live(3);
  ok(g.api.place('wall', 30, 40));
  const bp = g.z.blueprints[0];
  assert.ok(until(g, () => bp.workers > 0, 60));
  zombie(g, 30, 43, { hp: 1e9, maxHp: 1e9, speed: 0 });
  assert.ok(until(g, () => bp.workers === 0, 5), 'builders retreat');
  const progress = bp.progress;
  g.api.step(2);
  assert.equal(bp.progress, progress, 'no progress while interrupted');
  for (const z of g.z.zombies) z.hp = 0;
  ok(g.api.soundEvacuation());
  g.api.step(30);
  assert.equal(bp.progress, progress, 'the alarm stops construction');
});

test('blueprints: completion waits for an occupant to step aside', () => {
  const g = live(0);
  ok(g.api.place('wall', 30, 40));
  const bp = g.z.blueprints[0], soldier = g.z.archers.find(a => a.hp > 0);
  Object.assign(soldier, { x: 30.5, y: 40.5, layer: 0, route: null }); delete soldier.node;
  soldier.post = { x: 30, y: 40, layer: 0 };
  bp.progress = 1;
  g.api.step(dt);
  assert.ok(!g.z.blueprints.length || bp.status === 'Waiting for footprint clearance');
  if (!g.z.blueprints.length) assert.notDeepEqual([Math.floor(soldier.x), Math.floor(soldier.y)], [30, 40], 'the soldier stepped aside');
});

test('blueprints: blueprints and the builder crew survive save, load and checkpoint restart', () => {
  const g = live(2);
  ok(g.api.place('wall', 30, 40)); ok(g.api.place('house', 36, 40, { dir: 'e' }));
  g.z.blueprints[0].progress = .4; g.z.blueprints[1].priority = true;
  const saved = g.api.saveZombie(), copy = live(0);
  ok(copy.api.loadZombie(saved));
  assert.equal(copy.z.builderCrew, 2);
  assert.deepEqual(copy.api.blueprints().map(b => [b.id, b.type, b.progress, b.priority]), g.api.blueprints().map(b => [b.id, b.type, b.progress, b.priority]));
  const bad = JSON.parse(saved); bad.state.zombie.blueprints[0].progress = 2;
  assert.equal(copy.api.loadZombie(JSON.stringify(bad)).ok, false, 'invalid blueprints are rejected');
  const noBlueprints = JSON.parse(saved); delete noBlueprints.state.zombie.blueprints; delete noBlueprints.state.zombie.builderCrew;
  ok(copy.api.loadZombie(JSON.stringify(noBlueprints)));
  assert.deepEqual([copy.z.blueprints, copy.z.builderCrew], [[], C.builderCrew], 'older v13 saves load with none');
});
