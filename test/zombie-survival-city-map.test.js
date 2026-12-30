import test from 'node:test';
import assert from 'node:assert/strict';
import { CONFIG } from '../src/config.js';
import { ZOMBIE_MAP } from '../src/data/zombie/map.js';
import { createZombieState } from '../src/sim/zombie/zombie.js';
import { graph, routeDistances, approachNodes, W, N } from '../src/sim/zombie/graph.js';
import { tiles, validateLayout } from '../src/sim/zombie/city-layout.js';
import { isFertile, clearRubbleTile } from '../src/sim/zombie/terrain.js';
import { ROAD } from '../src/sim/zombie/urban.js';

const cfg = CONFIG.zombie.survival.city;
const start = seed => createZombieState(seed, { campaign: 'survival' });

function checkLayout(state, b) {
  const z = state.zombie, nodes = tiles(b);
  assert.ok(nodes.every(n => z.buildingAt[n] === b.id && !z.roads[n]));
  if (!b.claimable) {
    assert.equal(b.condition, 'collapsed');
    assert.ok(nodes.every(n => z.rubble[n]));
    assert.equal(b.layout, undefined);
    return;
  }
  assert.ok(validateLayout(b, b.layout, b.doors));
  for (const room of b.layout.rooms) {
    assert.ok(room.w >= 2 && room.h >= 2);
    assert.ok(tiles(room).every(n => nodes.includes(n)));
  }
  assert.ok(nodes.includes(b.layout.stair));
  for (const door of b.doors) {
    assert.ok(nodes.includes(door.node % N));
    assert.equal(Math.floor(door.outside / N), door.layer);
    assert.equal(Math.abs(door.node - door.outside), ['n', 's'].includes(door.side) ? W : 1);
    if (door.kind === 'interior') assert.ok(nodes.includes(door.outside % N));
    else assert.ok(z.roads[door.outside] || !z.buildingAt[door.outside]);
    if (door.state === 'blocked') assert.ok(door.reason);
  }
  for (const c of z.caches.filter(c => c.buildingId === b.id)) {
    assert.ok(nodes.includes(c.y * W + c.x));
    assert.ok(cfg.containers[b.use].some(([kind, resource, amount]) =>
      c.kind === kind && c.resource === resource && c.amount === amount));
  }
}

test('city v4 coverage, street reachability, valid interiors and refuge constraints across 24 seeds', () => {
  const types = new Set(), homes = new Set();
  for (let seed = 0; seed < 24; seed++) {
    const state = start(seed), z = state.zombie, buildings = z.city.buildings;
    const coverage = buildings.reduce((sum, b) => sum + b.w * b.h, 0) / N;
    assert.ok(coverage >= .40 && coverage <= .50, 'seed ' + seed);
    assert.equal(z.urbanVersion, 4);
    const standing = buildings.filter(b => b.claimable);
    assert.ok(new Set(standing.map(b => b.archetype)).size >= 4);
    for (const b of buildings) {
      types.add(b.archetype);
      checkLayout(state, b);
    }
    const yard = z.city.lots.find(lot => lot.kind === 'school yard');
    assert.ok(tiles(yard).every(t => isFertile(state, t % W, Math.floor(t / W))));
    const p = z.player, refuge = buildings[z.city.refugeId - 1];
    homes.add(p.node);
    assert.equal(refuge.archetype, 'shop');
    assert.equal(refuge.condition, 'intact');
    assert.equal(p.layer, 0);
    assert.equal(z.buildingAt[p.node], refuge.id);
    const door = refuge.doors[0];
    assert.equal(door.state, 'open');
    assert.ok(z.roads[door.outside]);
    assert.ok(graph(state).adj[door.outside].filter(e => z.roads[e.node]).length >= 2);
    const dist = routeDistances(state, p.node);
    for (const e of ZOMBIE_MAP.entries) {
      const node = e.y * W + e.x;
      assert.ok(z.roads[node] && z.roads[node] !== ROAD.alley);
      assert.ok(Number.isFinite(dist[node]));
    }
    assert.ok(z.roads.every((code, tile) => !code || Number.isFinite(dist[tile])));
    assert.ok(standing.filter(b => Number.isFinite(dist[b.doors[0].node])).length >= standing.length * .85);
    const caches = z.caches.filter(c => approachNodes(state, c.node).some(t => dist[t] <= 15));
    assert.ok(caches.length >= 2);
    const nearby = standing.filter(b => b !== refuge && b.doors.some(d => d.kind !== 'interior' && dist[d.node] <= 30));
    assert.ok(new Set(nearby.map(b => b.archetype)).size >= 3);
    assert.ok(z.zombies.length > 0);
    for (const a of z.zombies) {
      assert.ok(a.dormant);
      assert.ok(z.buildingAt[a.node % N] && z.buildingAt[a.node % N] !== refuge.id);
      assert.ok(Math.hypot(a.x - p.x, a.y - p.y) > 8);
    }
    for (const group of z.survivors) {
      const b = buildings[group.buildingId - 1];
      assert.ok(b.storeys.some(l => l.rooms.some(r => tiles(r).includes(group.node))));
    }
    const first = z.survivors[0];
    assert.ok(first.need.tiles.length >= 2 && first.need.tiles.length <= 4);
    assert.ok(first.need.tiles.every(t => z.rubble[t]));
    assert.equal(dist[first.node], Infinity);
    for (const t of first.need.tiles) clearRubbleTile(state, t % W, Math.floor(t / W));
    assert.ok(Number.isFinite(routeDistances(state, p.node)[first.node]));
  }
  assert.deepEqual(types, new Set(Object.keys(cfg.dimensions)));
  assert.ok(homes.size > 1);
});
