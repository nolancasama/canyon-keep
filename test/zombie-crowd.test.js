// Zombie Siege crowd movement (SPEC §16.4): separate bodies on open ground,
// pressing crowds at bottlenecks that never pass through masonry, and a
// bounded cost at the largest horde.
import test from 'node:test';
import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { CONFIG } from '../src/config.js';
import { ZOMBIE_ENTRIES } from '../src/data/zombie/map.js';
import { graph, nodeOf } from '../src/sim/zombie/graph.js';
import { crowdStats } from './zombie-crowd.js';
import { releaseHorde } from './zombie-defences.js';
import { zombieGame, zombieGameAt, line, place, quietSiege, zombie } from './zombie-helpers.js';

const R = CONFIG.zombie;
function horde(count, entries = 1) {
  const g = zombieGame(777);
  g.z.archers = []; g.z.keep.hp = g.z.keep.maxHp = 1e9;
  const first = { 3: 0, 5: 1, 8: 2 }[entries];
  const approaches = first === undefined ? undefined :
    Array.from({ length: entries }, (_, i) => ZOMBIE_ENTRIES[(first + i) % ZOMBIE_ENTRIES.length]);
  releaseHorde(g, count, approaches);
  return g;
}
// Every live zombie stands inside its graph tile (or, mid-step, the tile it
// is stepping onto), and that tile is one its layer can hold.
function assertPhysical(g) {
  const nav = graph(g.state);
  for (const z of g.z.zombies) if (z.hp > 0 && !z.climb) {
    const tile = Math.floor(z.y) * 64 + Math.floor(z.x);
    assert.ok([nodeOf(z) % 4096, z._moveTo == null ? -1 : z._moveTo % 4096].includes(tile), `zombie ${z.id} is inside its graph tile`);
    if (z.layer === 0 && tile === nodeOf(z) % 4096) assert.ok(nav.walk[tile], `zombie ${z.id} on walkable ground at ${z.x.toFixed(2)},${z.y.toFixed(2)}`);
    else if (z.layer === 0) assert.ok(nav.walk[tile] || nav.decks[tile], `zombie ${z.id} steps onto ground or stairs`);
    else assert.ok(nav.decks[tile % 4096] || nav.roof[tile % 4096] || nav.walk[tile], `zombie ${z.id} on a deck`);
  }
}

test('crowd: 180 zombies crossing open ground stay distinguishable and spread beyond single file', () => {
  const g = horde(180);
  g.api.step(25);
  const s = crowdStats(g);
  assert.ok(s.live > 100, `${s.live} on the field`);
  assert.ok(s.figures >= s.live * .9, `${s.figures} distinguishable figures of ${s.live}`);
  // Single file holds about four bodies a tile.
  assert.ok(s.tiles > s.live / 3, `${s.live} bodies cover ${s.tiles} tiles`);
  assertPhysical(g);
});

test('crowd: 600 and 900 zombies on the announced entries remain separate bodies', () => {
  for (const [count, entries] of [[600, 5], [900, 8]]) {
    const g = horde(count, entries);
    g.api.step(40);
    const s = crowdStats(g);
    assert.ok(s.figures >= s.live * .9, `${count}: ${s.figures} figures of ${s.live}`);
    assert.ok(s.stackedPct <= 10, `${count}: ${s.stackedPct}% stacked`);
    assertPhysical(g);
  }
});

test('crowd: a horde at a narrow gate presses into a dense crowd, never through the walls, and gets through', () => {
  const g = zombieGame(9);
  // A wall right across the approach with a single open gate in it.
  line(g, 'wall', 10, 20, 29, 20); line(g, 'wall', 31, 20, 53, 20);
  const gate = place(g, 'gate', 30, 20); assert.equal(g.api.setGate(gate.id, true).ok, true);
  g.z.archers = []; quietSiege(g); g.z.keep.hp = g.z.keep.maxHp = 1e9;
  for (let i = 0; i < 160; i++) zombie(g, 22 + i % 16, 4 + Math.floor(i / 16));
  let densest = 0, through = 0;
  for (let t = 0; t < 60; t++) {
    g.api.step(.5);
    assertPhysical(g);
    const counts = new Map();
    // Bodies counted where they physically stand.
    for (const z of g.z.zombies) if (z.hp > 0 && z.layer === 0 && z.y < 20) {
      const here = Math.floor(z.y) * 64 + Math.floor(z.x);
      counts.set(here, (counts.get(here) ?? 0) + 1);
    }
    densest = Math.max(densest, ...counts.values(), 0);
    through = g.z.zombies.filter(z => z.y > 21).length;
  }
  assert.ok(densest >= 5, `the crowd compresses at the gate (densest tile ${densest})`);
  assert.ok(densest <= 11, `but does not stack without limit (densest tile ${densest})`);
  assert.ok(through >= 100, `${through} of 160 passed the gate`);
  // Bodies in the crowd are still apart: nobody shares a point indefinitely.
  const crowd = g.z.zombies.filter(z => z.hp > 0 && z.layer === 0 && z.y < 20 && Math.abs(z.x - 30.5) < 4);
  for (const z of crowd) assert.ok(crowd.filter(o => o !== z && Math.hypot(o.x - z.x, o.y - z.y) < 1e-3).length === 0, 'no two bodies on one point');
});

test('crowd: zombies walk beneath a flying bridge and the archers above are untouched', () => {
  const g = zombieGameAt(7, 4);
  line(g, 'wall', 20, 10, 20, 14); line(g, 'wall', 26, 10, 26, 14);
  assert.equal(g.api.placeBridge(20, 12, 26, 12).ok, true);
  const a = g.z.archers[0]; g.z.archers = [a]; quietSiege(g); g.z.keep.hp = g.z.keep.maxHp = 1e9;
  Object.assign(a, { x: 23.5, y: 12.5, layer: 1 }); delete a.node; a.cooldown = 1e9;
  for (let i = 0; i < 30; i++) zombie(g, 21 + i % 5, 2 + Math.floor(i / 5));
  g.api.step(20);
  assertPhysical(g);
  assert.ok(g.z.zombies.some(z => z.y > 14), 'the crowd passed under the span');
  assert.equal(g.z.zombies.filter(z => z.layer === 1).length, 0, 'nobody climbs a bridge from the ground');
  assert.equal(a.hp, R.archerHp);
});

test('crowd: 900 live zombies run 3600 fixed ticks within the simulation budget', () => {
  const g = zombieGame(); quietSiege(g); g.z.archers = [];
  g.z.keep.hp = g.z.keep.maxHp = 1e9;
  const walk = graph(g.state).walk;
  for (let y = 2; g.z.zombies.length < 900; y++) for (let x = 2; x < 62 && g.z.zombies.length < 900; x++) if (walk[y * 64 + x]) zombie(g, x, y, { hp: 1e9, maxHp: 1e9 });
  assert.equal(g.z.zombies.length, 900);
  const started = performance.now();
  g.api.step(60);
  const elapsed = performance.now() - started;
  assert.equal(g.state.tick, 3600);
  assert.equal(g.z.zombies.filter(z => z.hp > 0 && !z.neutralised).length, 900);
  // 3600 ticks at 60 Hz are one simulated minute; real time must stay far below.
  assert.ok(elapsed < 20_000, `3600 ticks with 900 zombies took ${(elapsed / 1000).toFixed(2)} s`);
  assertPhysical(g);
});
