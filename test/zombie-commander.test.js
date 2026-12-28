import test from 'node:test';
import assert from 'node:assert/strict';
import { CONFIG } from '../src/config.js';
import { graph, keepRoofNodes, doorNodes, surfaceHeight, centerOf, W, N } from '../src/sim/zombie/graph.js';
import {
  clampCommander, commanderSpawn, commanderPrompt, commanderFade, useCommanderAccess,
  walkCommander, commanderStandable, roofArea, toWorld
} from '../src/render/zombie3d/space.js';
import { zombieGame, zombie } from './zombie-helpers.js';
import { createGame } from '../src/sim/campaign.js';
import { Scene, PerspectiveCamera } from '../vendor/three/three.module.js';
import { World } from '../src/render/zombie3d/world.js';
import { sampleFeet, layerAtHit } from '../src/render/zombie3d/motion.js';
import { Entities } from '../src/render/zombie3d/entities.js';
import { Effects } from '../src/render/zombie3d/effects.js';
import { pick, tileHit } from '../src/render/zombie3d/picking.js';
import { CommanderWorld } from '../src/render/zombie3d/commander-world.js';

test('world axes preserve tile coordinates and simulation elevation', () => {
  assert.deepEqual(toWorld(3.5, 7.25, -1), { x: 3.5, y: -1, z: 7.25 });
});

test('feet interpolate the most recent tick, follow a timed climb and snap across long jumps', () => {
  const { state } = zombieGame();
  const nav = graph(state), roof = keepRoofNodes(state)[0];
  const track = { position: {} };
  const unit = { x: 10, y: 11, layer: 0 };
  assert.deepEqual(sampleFeet(track, nav, unit, 1, .5), { x: 10, y: 0, z: 11 });
  unit.x += .5;
  assert.equal(sampleFeet(track, nav, unit, 2, .5).x, 10.25);
  assert.equal(sampleFeet(track, nav, unit, 2, .75).x, 10.375);
  unit.x += 3;
  assert.equal(sampleFeet(track, nav, unit, 3, 0).x, unit.x);
  unit.climb = { from: doorNodes().ground, to: roof, total: 1, remaining: .5 };
  assert.equal(sampleFeet(track, nav, unit, 4, 1).y, surfaceHeight(nav, unit));
  unit.climb.remaining = .25;
  const h = surfaceHeight(nav, unit);
  assert.equal(sampleFeet(track, nav, unit, 5, 1).y, h);
});

test('only standable top surfaces pick the upper layer, and nearer figures take priority', () => {
  const { state, api } = zombieGame();
  assert.ok(api.place('wall', 24, 24).ok);
  const nav = graph(state), tile = 24 * W + 24;
  const height = nav.deckHeight[tile];
  assert.equal(layerAtHit(nav, tile, height), 1);
  assert.equal(layerAtHit(nav, tile, height / 2), 0);
  assert.equal(layerAtHit(nav, tile + 1, height), 0);
  const camera = new PerspectiveCamera(74, 1, .025, 90);
  const aim = { x: 0, y: 0 };
  camera.position.set(24.5, height + 3, 24.5);
  camera.lookAt(24.5, height, 24.5);
  camera.updateMatrixWorld();
  const hit = pick(state, camera, new Map(), aim);
  assert.equal(hit.kind, 'structure');
  assert.equal(hit.layer, 1);
  assert.equal(hit.id, nav.decks[tile].id);
  camera.position.set(24.5, height / 2, 22);
  camera.lookAt(24.5, height / 2, 24.5);
  camera.updateMatrixWorld();
  assert.equal(pick(state, camera, new Map(), aim).layer, 0);
  const enemy = { id: 100, x: 24.5, y: 23.5 };
  const tracks = new Map([[enemy.id, { type: 'zombie', unit: enemy, source: enemy, scale: 1,
    position: toWorld(enemy.x, enemy.y, height / 2) }]]);
  assert.equal(pick(state, camera, tracks, aim).id, enemy.id);
});

test('live batches and effects reuse meshes, filter fog and detach on campaign exit', () => {
  const g = zombieGame();
  const { state, z } = g;
  const scene = new Scene(), entities = new Entities(scene), effects = new Effects(scene);
  const near = zombie(g, 31, 38, { burning: 2 });
  const far = zombie(g, 2, 2, { burning: 2 });
  const soldier = z.archers[0];
  const roof = keepRoofNodes(state)[0];
  Object.assign(soldier, centerOf(roof), { node: roof, shots: 1, lastTargetId: near.id });
  const draw = () => {
    entities.update(state, 1, new Set([soldier.id]), false);
    effects.update(state, entities.tracks, false);
  };
  draw();
  assert.equal(entities.tracks.get(soldier.id).position.y, surfaceHeight(state, soldier));
  assert.ok(entities.tracks.has(near.id));
  assert.ok(!entities.tracks.has(far.id));
  assert.equal(effects.flames.pool.length, 1);
  assert.equal(effects.smoke.pool.length, 0);
  assert.equal(effects.lines.count, 1);
  const meshes = scene.children.slice();
  state.time += .08;
  draw();
  assert.deepEqual(scene.children, meshes);
  for (const mesh of meshes.filter(m => m.isInstancedMesh)) {
    assert.ok(mesh.instanceMatrix.array.every(Number.isFinite));
  }
  z.fog.visible.fill(0);
  draw();
  assert.ok(!entities.tracks.has(near.id));
  assert.equal(effects.lines.count, 0);
  assert.equal(effects.flames.pool[0].visible, false);
  entities.dispose();
  effects.dispose();
  assert.equal(scene.children.length, 0);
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

test('undiscovered salvage buildings are absent from Commander geometry and picks until discovery', () => {
  const { state, z } = zombieGame();
  const site = { id: 1, x: 4, y: 4, w: 1, h: 1, variant: 'factory', building: 50, discovered: false };
  const piece = { ...site, id: 51, site: site.id, type: 'salvagebuilding', hp: 100, maxHp: 100 };
  z.sites.push(site);
  z.structures.push(piece);
  z.structureRevision++;
  const scene = new Scene(), world = new CommanderWorld(scene, false);
  world.update(state, 0);
  const instances = () => [...world.fixed.values()].reduce((sum, group) => sum + group.colors.length, 0);
  const before = instances();
  assert.equal(tileHit(state, 4, 4, 1).kind, 'terrain');
  assert.equal(graph(state).decks[4 * W + 4], piece);
  site.discovered = true;
  world.update(state, 0);
  assert.ok(instances() > before);
  assert.equal(tileHit(state, 4, 4, 1).id, piece.id);
  world.dispose();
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
  assert.equal(pose.node, doorNodes().roof);
  assert.equal(pose.x, centerOf(door).x);
  const dx = door % W + .5 - pose.x, dy = Math.floor(door / W) + .5 - pose.y;
  assert.ok(Math.sin(pose.yaw) * dx - Math.cos(pose.yaw) * dy > 0);
});

function settlement(...structures) {
  const keep = { x: 30, y: 30, w: 3, h: 3 };
  return { zombie: { keep, structures: structures.map(piece => ({ hp: 100, ...piece })), structureRevision: 0 } };
}

function standing(state, node) {
  return { ...centerOf(node), node, h: surfaceHeight(state, node), yaw: 0, pitch: 0 };
}

test('physical movement slides past walls, crosses open auto gates and ignores blueprints', () => {
  const state = settlement({ type: 'wall', x: 22, y: 20 }, { type: 'gate', x: 21, y: 20, mode: 'auto', open: true });
  const z = state.zombie;
  z.blueprints = [{ tiles: [{ x: 20, y: 20 }], pieces: [{ type: 'wall', x: 20, y: 20 }] }];
  const start = standing(state, 20 * W + 20);
  const across = clampCommander(state, start, { x: 25, y: 20.5 });
  assert.equal(across.node, start.node + 1);
  assert.equal(across.x, 22 - CONFIG.zombie.commander.bodyRadius);
  const slide = clampCommander(state, across, { x: 23, y: 20.7 });
  assert.equal(slide.x, across.x);
  assert.ok(slide.y > across.y);
  z.structures[1].motion = { to: 'closed' };
  assert.equal(clampCommander(state, start, { x: 21.5, y: 20.5 }).node, start.node);
  const relocated = walkCommander(state, across, new Set(), .3);
  assert.ok(commanderStandable(graph(state), relocated.node));
  assert.notEqual(relocated.node, across.node);
  const camera = new PerspectiveCamera(74, 1, .025, 90);
  camera.position.set(start.x, .82, start.y);
  camera.lookAt(20.5, 0, 22.5);
  camera.updateMatrixWorld();
  assert.equal(pick(state, camera, new Map(), { x: 0, y: 0 }).y, 22);
});

test('stairs interpolate across the tile, join decks and only open to ground at the entrance', () => {
  for (const type of ['stairs', 'walkwaystairs']) {
    const state = settlement({ type, x: 20, y: 20, dir: 's' }, { type: 'walkway', x: 20, y: 19 });
    const foot = standing(state, 21 * W + 20);
    const middle = clampCommander(state, foot, { x: 20.5, y: 20.5 });
    const deck = clampCommander(state, middle, { x: 20.5, y: 18 });
    assert.equal(middle.node, N + foot.node - W);
    assert.equal(middle.h, CONFIG.zombie.wallHeight / 2);
    assert.equal(deck.node, middle.node - W);
    assert.equal(deck.y, 19 + CONFIG.zombie.commander.bodyRadius);
    assert.equal(clampCommander(state, deck, foot).node, foot.node);
    const side = standing(state, 20 * W + 19);
    assert.equal(clampCommander(state, side, middle).node, side.node);
  }
});

test('keep joins and ditches follow the graph, with no walking off decks or down the keep stair', () => {
  const state = settlement({ type: 'wall', x: 29, y: 31 }, { type: 'ditch', x: 31, y: 34 });
  const roof = standing(state, N + 31 * W + 30);
  const wall = clampCommander(state, roof, { x: 28, y: 31.5 });
  assert.equal(wall.node, roof.node - 1);
  assert.equal(clampCommander(state, wall, roof).node, roof.node);
  const door = standing(state, doorNodes().ground);
  assert.equal(clampCommander(state, door, commanderSpawn(state)).node, door.node);
  const ditch = clampCommander(state, door, { x: door.x, y: door.y + 1 });
  assert.equal(ditch.h, surfaceHeight(state, ditch.node));
  assert.ok(ditch.h < 0);
  assert.equal(clampCommander(state, ditch, door).h, door.h);
});

test('completion and a rising drawbridge relocate to valid surfaces even without walking input', () => {
  const state = settlement({ type: 'drawbridge', x: 22, y: 20 }, { type: 'wall', x: 23, y: 20 });
  const z = state.zombie, previous = graph(state);
  const start = standing(state, 20 * W + 20);
  const bridge = standing(state, N + start.node + 2);
  z.structures.push({ type: 'wall', x: 20, y: 20, hp: 100 });
  z.structures[0].motion = { to: 'raised' };
  z.structureRevision++;
  const moving = walkCommander(state, start, new Set(), .1, previous);
  assert.equal(moving.transition.kind, 'relocate');
  assert.ok(moving.h >= CONFIG.zombie.wallHeight);
  const safe = walkCommander(state, moving, new Set(), .2);
  assert.ok(!safe.transition && safe.node < N && commanderStandable(graph(state), safe.node));
  const wall = walkCommander(state, bridge, new Set(), .3, previous);
  assert.equal(wall.node, bridge.node + 1);
  z.structures[1].destroyed = true;
  z.structureRevision++;
  const ground = walkCommander(state, wall, new Set(), .3);
  assert.equal(ground.node, wall.node - N);
});

test('hatch and door transitions lock walking, fade, and restore the outward roof pose', () => {
  const state = settlement(), spawn = commanderSpawn(state);
  const { transitionSeconds, walkSpeed, sprintFactor } = CONFIG.zombie.commander;
  const keys = new Set(['shift', 'w']);
  assert.equal(commanderPrompt(state, spawn), 'E — Descend');
  const descent = useCommanderAccess(state, spawn);
  const sinking = walkCommander(state, descent, keys, transitionSeconds * .4);
  assert.equal(sinking.y, centerOf(doorNodes().roof).y);
  assert.ok(sinking.h < spawn.h);
  assert.equal(commanderPrompt(state, sinking), '');
  const dark = walkCommander(state, descent, keys, transitionSeconds / 2);
  assert.equal(commanderFade(dark), 1);
  const outside = walkCommander(state, dark, keys, transitionSeconds / 2);
  assert.equal(outside.node, doorNodes().ground);
  assert.equal(commanderFade(outside), 0);
  assert.equal(commanderPrompt(state, outside), '');
  const facing = { ...outside, yaw: outside.yaw + Math.PI };
  assert.equal(commanderPrompt(state, facing), 'E — Ascend');
  const ascent = useCommanderAccess(state, facing);
  assert.deepEqual(walkCommander(state, ascent, keys, transitionSeconds), spawn);
  const sprint = walkCommander(state, outside, keys, .5);
  assert.ok(Math.abs(sprint.y - outside.y - walkSpeed * sprintFactor / 2) < 1e-8);
  assert.equal(commanderPrompt(state, { ...sprint, yaw: facing.yaw }), '');
  const home = useCommanderAccess(state, sprint, true);
  assert.ok(home.transition);
  assert.deepEqual(walkCommander(state, home, keys, transitionSeconds), spawn);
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
