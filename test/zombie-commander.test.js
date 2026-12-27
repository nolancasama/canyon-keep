import test from 'node:test';
import assert from 'node:assert/strict';
import { CONFIG } from '../src/config.js';
import { graph, keepRoofNodes, doorNodes, W, N } from '../src/sim/zombie/graph.js';
import { clampCommander, commanderSpawn, roofArea, toWorld } from '../src/render/zombie3d/space.js';
import { zombieGame } from './zombie-helpers.js';
import { createGame } from '../src/sim/campaign.js';
import { Scene } from '../vendor/three/three.module.js';
import { World } from '../src/render/zombie3d/world.js';

test('world axes preserve tile coordinates and simulation elevation', () => {
  assert.deepEqual(toWorld(3.5, 7.25, -1), { x: 3.5, y: -1, z: 7.25 });
});

test('urban geometry uses finite transforms, reuses meshes and detaches on campaign exit', () => {
  const { state } = createGame({ stage: 'zombie', settlementSeed: 20261223 });
  const scene = new Scene();
  const world = new World(scene, false);
  world.update(state, 0);
  assert.ok(scene.children.length > 0);
  // The skyline beyond the map is fixed scenery with its own plain ground mesh.
  for (const mesh of scene.children.filter(m => !m.userData.skyline)) {
    assert.ok(mesh.isInstancedMesh && mesh.count > 0);
    assert.ok(mesh.instanceMatrix.array.every(Number.isFinite));
    assert.ok(mesh.instanceColor.array.every(Number.isFinite));
  }
  const meshes = scene.children.slice();
  state.zombie.fog.visible.fill(0);
  state.zombie.fog.revision++;
  world.update(state, 1);
  assert.deepEqual(scene.children, meshes);
  world.dispose();
  assert.equal(scene.children.length, 0);
});

test('spawn stands on the keep roof looking outward over its door', () => {
  const { state } = zombieGame();
  const pose = commanderSpawn(state);
  const tile = Math.floor(pose.y) * W + Math.floor(pose.x);
  const roof = roofArea(state);
  assert.deepEqual(roof.tiles, new Set(keepRoofNodes(state).map(n => n - N)));
  assert.ok(roof.tiles.has(tile));
  const deck = graph(state).deckHeight[tile];
  assert.equal(pose.h, deck);
  const eye = toWorld(pose.x, pose.y, pose.h + CONFIG.zombie.commander.eyeHeight);
  assert.equal(eye.y, deck + CONFIG.zombie.commander.eyeHeight);
  const door = doorNodes().ground;
  const dx = door % W + .5 - pose.x, dy = Math.floor(door / W) + .5 - pose.y;
  assert.ok(Math.sin(pose.yaw) * dx - Math.cos(pose.yaw) * dy > 0);
});

test('roof movement slides along edges and stays inside all four corners', () => {
  const { state, z } = zombieGame();
  const { tiles, height } = roofArea(state);
  const { x, y, w, h } = z.keep;
  const inset = CONFIG.zombie.commander.parapetInset;
  const spawn = commanderSpawn(state);
  let pose = spawn;
  function move(dx, dy) {
    pose = clampCommander(state, pose, { x: pose.x + dx, y: pose.y + dy });
    assert.ok(tiles.has(Math.floor(pose.y) * W + Math.floor(pose.x)));
    assert.ok(pose.x >= x + inset && pose.x <= x + w - inset);
    assert.ok(pose.y >= y + inset && pose.y <= y + h - inset);
    assert.equal(pose.h, height);
  }
  for (const dx of [-1, 1]) for (const dy of [-1, 1]) {
    pose = spawn;
    move(dx * 10, dy * 10);
    const corner = pose;
    move(dx, dy);
    assert.deepEqual(pose, corner);
    move(dx, -dy * .1);
    assert.equal(pose.x, corner.x);
    assert.equal(pose.y, corner.y - dy * .1);
  }
  let seed = 42;
  function step() {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 2**32 - .5;
  }
  for (let i = 0; i < 5000; i++) move(step(), step());
});
