// Major hordes arrive however completely the keep is walled in
// (DESIGN_DECISIONS 2026-12-23, horde spawning). Walls and closed gates are
// breachable barriers, never permanently impassable terrain.
import test from 'node:test';
import assert from 'node:assert/strict';
import { SIM_DT } from '../src/config.js';
import { graph, W } from '../src/sim/zombie/graph.js';
import { zombieGame, line, place } from './zombie-helpers.js';

const ok = r => assert.equal(r?.ok, true, r?.reason);
const ring = (g, type, lo, hi) => {
  for (const [x0, y0, x1, y1] of [[lo, lo, hi, lo], [hi, lo + 1, hi, hi], [hi - 1, hi, lo, hi], [lo, hi - 1, lo, lo + 1]]) line(g, type, x0, y0, x1, y1);
};
const inside = (a, lo, hi) => a.layer === 0 && a.x > lo + 1 && a.x < hi && a.y > lo + 1 && a.y < hi;
const living = g => g.z.zombies.filter(a => a.hp > 0 && !a.ambient);
function arrive(g) {
  g.z.horde.countdown = SIM_DT;
  ok(g.api.tick(SIM_DT));
  assert.equal(g.z.horde.active, true, 'the horde arrives when the countdown ends');
}
function run(g, seconds) { for (let t = 0; t < seconds; t += 1) ok(g.api.tick(1)); }

test('sealed keep: a solid ring does not postpone the horde, and the horde assaults it', () => {
  const g = zombieGame();
  ring(g, 'wall', 27, 35);
  assert.equal(g.api.readiness().ok, false, 'advisory readiness reports the seal');
  arrive(g);
  run(g, 60);
  const alive = living(g);
  assert.ok(g.z.spawned > 0, 'zombies spawned');
  assert.ok(alive.length > 0, 'some of the horde is still alive');
  const active = alive.filter(a => !a.neutralised);
  assert.ok(active.length >= alive.length * 0.9, `zombies are not neutralised for want of an open route (${alive.length - active.length}/${alive.length})`);
  const near = active.filter(a => Math.max(Math.abs(a.x - 31.5), Math.abs(a.y - 31.5)) <= 6.5);
  assert.ok(near.length > 0, 'the horde reaches the walls');
  assert.equal(alive.filter(a => inside(a, 27, 35)).length, 0, 'nobody is teleported through the ring');
});

test('sealed keep: concentric rings hold without teleporting, and a locked gate is assaulted', () => {
  const g = zombieGame();
  ring(g, 'wall', 27, 35);
  ring(g, 'wall', 23, 39);
  arrive(g);
  run(g, 45);
  assert.ok(living(g).filter(a => !a.neutralised).length > 0);
  assert.equal(living(g).filter(a => inside(a, 23, 39)).length, 0, 'no zombie appears inside the outer ring');
  const h = zombieGame();
  ring(h, 'wall', 27, 35);
  ring(h, 'wall', 23, 39);
  const gate = place(h, 'gate', 31, 23);
  ok(h.api.setGateMode(gate.id, 'locked'));
  arrive(h);
  run(h, 45);
  assert.ok(gate.hp < gate.maxHp, 'the horde batters the locked gate');
});

test('sealed keep: walls finished a moment before the countdown ends do not hold the horde', () => {
  const g = zombieGame();
  g.z.horde.countdown = 0.5;
  ring(g, 'wall', 27, 35);
  ok(g.api.tick(1));
  assert.equal(g.z.horde.active, true);
});

test('spawn safety: walls beside an entry never receive spawns', () => {
  const g = zombieGame();
  const entry = g.z.entries[0];
  for (const dx of [-2, -1, 1, 2]) ok(g.api.place('wall', entry.x + dx, entry.y + 1));
  g.api.completeBlueprints();
  arrive(g);
  run(g, 10);
  const walls = graph(g.state).walls;
  const spawned = g.z.zombies.filter(a => !a.ambient && a.layer === 0);
  assert.ok(spawned.length > 0);
  for (const a of spawned) assert.ok(!walls[Math.floor(a.y) * W + Math.floor(a.x)], `zombie ${a.id} stands inside a wall`);
});
