import test from 'node:test';
import assert from 'node:assert/strict';
import { promptText, needText, vignetteDirection, interpolatePlayer } from '../src/ui/zombie-survival-view.js';

test('Survival prompts identify the available action and its supplies or cost', () => {
  assert.equal(promptText(null), '');
  assert.equal(promptText({ type: 'search', resource: 'food', amount: 15 }), 'Hold E — Search · 15 food');
  assert.equal(promptText({ type: 'secure', cost: 10 }), 'Hold G — Secure entrance · 10 salvage');
  assert.equal(promptText({ type: 'deliver' }), 'E — Deliver supplies');
  assert.equal(promptText({ type: 'follow' }), 'E — Come with me');
  assert.match(promptText({ type: 'give', need: { tiles: [], resource: 'food', amount: 10 } }), /10 food/);
  assert.match(needText({ tiles: [1, 2] }), /2 rubble/);
  assert.match(needText({ tiles: [], waiting: true }), /headquarters/);
  for (const type of ['inspect', 'claim', 'ascend', 'descend', 'radio', 'clear', 'repair', 'build', 'contact'])
    assert.ok(promptText({ type }), type);
});

test('Damage direction rotates with the player and wraps through north', () => {
  const player = { x: 4, y: 5, yaw: Math.PI / 2 };
  assert.equal(vignetteDirection(player, { x: 6, y: 5 }), 0);
  assert.equal(vignetteDirection(player, { x: 4, y: 6 }), Math.PI / 2);
  assert.equal(vignetteDirection(player, { x: 4, y: 4 }), -Math.PI / 2);
  assert.ok(Math.abs(vignetteDirection({ ...player, yaw: 2 * Math.PI }, { x: 4, y: 4 })) < 1e-9);
});

test('Camera interpolates feet, keeps current look and snaps across discontinuities', () => {
  const previous = { x: 2, y: 3, h: 0, layer: 0, yaw: 0 };
  const player = { ...previous, x: 2.5, y: 3.25, h: .5, yaw: 1, pitch: -.1 };
  const pose = interpolatePlayer(previous, player, .5);
  assert.deepEqual([pose.x, pose.y, pose.h, pose.yaw, pose.pitch], [2.25, 3.125, .25, 1, -.1]);
  assert.equal(interpolatePlayer(previous, player, 2).x, 2.5);
  assert.equal(interpolatePlayer(previous, player, -1).x, 2);
  assert.equal(interpolatePlayer(previous, { ...player, layer: 1 }, .1).x, 2.5);
  assert.equal(interpolatePlayer(previous, { ...player, x: 12 }, .1).x, 12);
  assert.equal(interpolatePlayer(null, player, 0).x, 2.5);
});
