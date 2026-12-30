import test from 'node:test';
import assert from 'node:assert/strict';
import { CONFIG } from '../src/config.js';
import { createZombieState } from '../src/sim/zombie/zombie.js';
import { graph, flow, route, centerOf, invalidate, levelOf, nodeAt, W, N } from '../src/sim/zombie/graph.js';
import { refreshEdges } from '../src/sim/zombie/city.js';
import { markEdge } from '../src/sim/zombie/city-layout.js';
import { citySight, edgeBlocked } from '../src/sim/zombie/city-edges.js';
import { initFog, recomputeFog } from '../src/sim/zombie/fog.js';
import { clampCommander, playerInteraction, stepPlayer, usePlayer } from '../src/sim/zombie/player.js';

const city = CONFIG.zombie.survival.city;
const start = () => createZombieState(123, { campaign: 'survival' });

function stand(state, node, towards) {
  const p = state.zombie.player, point = centerOf(node), target = centerOf(towards);
  Object.assign(p, point, { node, yaw: Math.atan2(target.x - point.x, point.y - target.y) });
  return p;
}

test('city graph and hostile flow never cross wall edges, including both sides of a diagonal', () => {
  const state = start(), z = state.zombie;
  for (const adj of [graph(state).adj, flow(state).adj]) {
    for (let tile = 0; tile < N; tile++) for (const { node } of adj[tile]) {
      if (node >= N) continue;
      const dx = node % W - tile % W, dy = Math.floor(node / W) - Math.floor(tile / W);
      if (!dx || !dy) {
        assert.equal(edgeBlocked(z, tile, node), false);
        continue;
      }
      for (const side of [tile + dx, tile + dy * W]) {
        assert.ok(graph(state).walk[side]);
        assert.equal(edgeBlocked(z, tile, side), false);
        assert.equal(edgeBlocked(z, side, node), false);
      }
    }
  }
});

test('a zombie can reach a roof only through its timed stairwell or parking ramp', () => {
  const state = start(), z = state.zombie, nav = graph(state);
  for (const b of z.city.buildings.filter(b => b.claimable)) {
    const { stair, ramp } = b.layout;
    for (const node of [b.cores.length ? null : stair, ramp]) {
      if (node == null) continue;
      const climb = nav.adj[node].find(e => e.node === N + node);
      assert.equal(climb.seconds, node === stair ? b.floors * city.stairSeconds : city.rampSeconds);
    }
    const path = route(state, b.doors[0].outside, N + b.doors[0].node, { hostile: true });
    if (b.storeys.some(l => z.rubble[l.stair])) {
      assert.equal(path, null);
      continue;
    }
    assert.ok(path);
    const index = path.findIndex(n => levelOf(n) === 1);
    const access = b.cores.map(c => nodeAt(c.up, b.storeys.at(-1).level));
    if (!b.cores.length) access.push(stair);
    if (ramp != null) access.push(ramp);
    assert.ok(access.includes(path[index - 1]));
    for (let y = b.y; y < b.y + b.h; y++) for (let x = b.x; x < b.x + b.w; x++) {
      const tile = y * W + x;
      if ((!b.cores.length && tile === stair) || tile === ramp || b.cores.some(c => c.roofDoor === tile)) continue;
      assert.ok(nav.adj[tile + N].every(e => levelOf(e.node) === 1));
    }
  }
});

test('doors do not move the player between levels, but a one-storey ladder does', () => {
  const state = start(), z = state.zombie, b = z.city.buildings.find(b => b.archetype === 'warehouse' && b.claimable);
  const p = stand(state, b.doors[0].node, b.doors[0].outside);
  assert.equal(playerInteraction(state, 'ascend'), null);
  const stair = b.layout.stair;
  stand(state, stair, b.doors[0].node);
  const prompt = playerInteraction(state, 'ascend');
  assert.equal(prompt.reason, null);
  assert.ok(usePlayer(state, 'ascend'));
  stepPlayer(state, prompt.duration / 2);
  assert.ok(p.transition);
  assert.ok(Math.abs(p.h - b.height / 2) < 1e-6);
  stepPlayer(state, prompt.duration / 2);
  assert.equal(p.node, stair + N);
  assert.equal(p.transition, null);
  assert.ok(usePlayer(state, 'descend'));
  stepPlayer(state, prompt.duration);
  assert.equal(p.node, stair);
  assert.equal(p.layer, 0);
});

test('the player body stops at a wall, slides past its end and cannot cut a furniture corner', () => {
  const state = start(), z = state.zombie, radius = CONFIG.zombie.commander.bodyRadius;
  const tile = graph(state).walk.findIndex((v, t) => v && t % W < W - 1 &&
    [t, t + 1, t + W, t + W + 1].every(n => !z.buildingAt[n] && graph(state).walk[n]));
  assert.ok(tile >= 0);
  const origin = centerOf(tile), from = { ...origin, node: tile };
  markEdge(z.edges, tile, 'e');
  invalidate(state);
  const wall = clampCommander(state, from, centerOf(tile + 1));
  assert.equal(wall.node, tile);
  assert.equal(wall.x, origin.x + .5 - radius);
  const around = clampCommander(state, wall, centerOf(tile + W));
  assert.equal(around.node, tile + W);
  z.edges[tile] = z.edges[tile + 1] = 0;
  z.props[tile + W + 1] = 1;
  invalidate(state);
  const corner = clampCommander(state, from, centerOf(tile + W + 1));
  assert.notEqual(corner.node, tile + W + 1);
  const dx = Math.max(0, origin.x + .5 - corner.x), dy = Math.max(0, origin.y + .5 - corner.y);
  assert.ok(Math.hypot(dx, dy) >= radius - 1e-9);
});

test('jammed doors take three seconds to force and blocked doors explain their obstruction', () => {
  const state = start(), z = state.zombie, door = z.hq.entrances[0];
  stand(state, door.node, door.outside);
  Object.assign(door, { state: 'jammed', reason: 'Jammed' });
  refreshEdges(state);
  assert.equal(playerInteraction(state).type, 'force');
  assert.equal(playerInteraction(state).duration, 3);
  assert.ok(usePlayer(state));
  stepPlayer(state, 2.9);
  assert.equal(door.state, 'jammed');
  assert.ok(!graph(state).adj[door.node].some(e => e.node === door.outside));
  stepPlayer(state, .1);
  assert.equal(door.state, 'open');
  assert.ok(graph(state).adj[door.node].some(e => e.node === door.outside));
  Object.assign(door, { state: 'blocked', reason: 'Collapsed ceiling' });
  refreshEdges(state);
  assert.equal(playerInteraction(state).type, 'blocked');
  assert.equal(playerInteraction(state).reason, 'Collapsed ceiling');
});

test('interior exploration follows actual sight through windows, open doors and around props', () => {
  const state = start(), z = state.zombie, door = z.hq.entrances[0];
  const { node, outside } = door;
  const p = stand(state, outside, node);
  door.state = 'blocked';
  refreshEdges(state);
  initFog(state);
  assert.equal(z.fog.explored[node], 0);
  assert.equal(citySight(state, p, centerOf(node)), false);
  markEdge(z.windows, node, door.side);
  z.fog.signature = null;
  recomputeFog(state);
  assert.equal(z.fog.explored[node], 1);
  assert.equal(citySight(state, p, centerOf(node), false), false);
  assert.ok(!graph(state).adj[outside].some(e => e.node === node));
  z.windows.fill(0);
  door.state = 'open';
  refreshEdges(state);
  assert.equal(citySight(state, p, centerOf(node), false), true);
  z.props[node] = 1;
  assert.equal(citySight(state, p, centerOf(2 * node - outside)), false);
  stand(state, node + N, outside);
  initFog(state);
  assert.equal(z.fog.explored[node], 0);
  assert.equal(z.fog.roofVisible[node], 1);
});
