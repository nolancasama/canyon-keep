import test from 'node:test';
import assert from 'node:assert/strict';
import { CONFIG } from '../src/config.js';
import { canShoot, dropOrigin, shotCheck, stepCombat } from '../src/sim/zombie/combat.js';
import { COVER } from '../src/sim/zombie/zombie.js';
import { at, place, position, quietSiege, tile, zombie, zombieGame, zombieGameAt } from './zombie-helpers.js';

const R = CONFIG.zombie;

test('a keep-edge archer covers the foot, chooses the zombie there and deals normal damage', () => {
  const g = zombieGame();
  const [archer] = g.z.archers;
  assert.equal(g.api.post(archer.id, 31, 30, 1).ok, true);
  g.z.archers = [archer];
  assert.equal(g.api.shotAt(archer.id, 31, 29), 'drop');
  const cover = g.api.coverage(archer.id);
  assert.equal(cover.counts[tile(31, 29)], 1);
  assert.equal(cover.classes[tile(31, 29)], COVER.ONE);

  quietSiege(g);
  const target = zombie(g, 31, 29, { hp: 1000, speed: 0 });
  assert.equal(canShoot(g.state, archer, target), true);
  stepCombat(g.state, R.dt);
  assert.equal(archer.lastTargetId, target.id);
  assert.equal(target.hp, 1000 - R.archerDamage);
  assert.equal(archer.cooldown, 1 / R.archerRate);
});

test('each keep face and both sides of a corner have deck-height openings', () => {
  const g = zombieGame();
  const [archer] = g.z.archers;
  const faces = [
    [31, 30, 31, 29, 31.5, 30],
    [32, 31, 33, 31, 33, 31.5],
    [31, 32, 31, 33, 31.5, 33],
    [30, 31, 29, 31, 30, 31.5],
    [30, 30, 30, 29, 30.5, 30],
    [30, 30, 29, 30, 30, 30.5],
  ];
  for (const [x, y, tx, ty, openingX, openingY] of faces) {
    position(archer, x, y, 1);
    const target = at(tx, ty);
    assert.equal(shotCheck(g.state, archer, target), 'drop');
    assert.deepEqual(dropOrigin(g.state, archer, target), { x: openingX, y: openingY, h: R.keepHeight });
  }
});

test('a drop requires access to the facing edge and a soldier standing on the deck', () => {
  const g = zombieGameAt(8);
  const [archer] = g.z.archers;
  const target = at(31, 29);
  for (const y of [31, 32]) {
    position(archer, 31, y, 1);
    assert.equal(shotCheck(g.state, archer, target), 'blind', 'the ray crosses the roof interior');
    assert.equal(dropOrigin(g.state, archer, target), null);
  }
  place(g, 'wall', 20, 20);
  position(archer, 20, 20, 1);
  assert.equal(shotCheck(g.state, archer, at(20, 21)), 'blind', 'ordinary walls have no bow drop');

  position(archer, 31, 30, 1);
  archer.climb = { from: tile(31, 30) + 4096, to: tile(31, 31) + 4096, remaining: 1, total: 1 };
  assert.equal(shotCheck(g.state, archer, target), 'blind');
  archer.climb.stair = true;
  assert.equal(shotCheck(g.state, archer, target), 'obstructed');
});

test('a drop still checks intervening masonry and the target ditch rim', () => {
  const g = zombieGameAt(8);
  const [archer] = g.z.archers;
  position(archer, 31, 30, 1);
  const target = at(31, 28);
  assert.equal(shotCheck(g.state, archer, target), 'drop');
  place(g, 'highwall', 31, 29);
  assert.equal(shotCheck(g.state, archer, target), 'obstructed');
  assert.equal(dropOrigin(g.state, archer, target), null);
  assert.equal(g.api.demolish(31, 29).ok, true);

  const nearRim = { ...target, y: 28.95 };
  assert.equal(shotCheck(g.state, archer, nearRim), 'drop');
  place(g, 'ditch', 31, 28);
  assert.equal(shotCheck(g.state, archer, nearRim), 'obstructed');
});

test('long shots keep their direct line and planar range', () => {
  const g = zombieGame();
  const [archer] = g.z.archers;
  position(archer, 31, 30, 1);
  const range = R.archerRange + R.elevatedRange;
  const target = at(31, 30 - range);
  assert.equal(shotCheck(g.state, archer, target), 'ok');
  assert.equal(dropOrigin(g.state, archer, target), null);
  assert.equal(shotCheck(g.state, archer, at(31, 29 - range)), 'range');
});

test('a keep-edge sniper uses the opening at normal damage and cooldown', () => {
  const g = zombieGameAt(5);
  assert.equal(g.api.dismiss([g.z.archers[0].id]).ok, true);
  const recruited = g.api.recruit(1, 'sniper');
  assert.equal(recruited.ok, true, recruited.reason);
  assert.equal(g.api.deploy(recruited.ids, 31, 30, 31, 30, 1).ok, true);
  const sniper = g.z.archers.find(a => a.id === recruited.ids[0]);
  assert.equal(g.api.post(sniper.id, 31, 30, 1).ok, true);
  g.z.archers = [sniper];
  quietSiege(g);
  const target = zombie(g, 31, 29, { hp: 1000, speed: 0 });
  assert.equal(shotCheck(g.state, sniper, target), 'drop');
  stepCombat(g.state, R.dt);
  assert.equal(sniper.lastTargetId, target.id);
  assert.equal(target.hp, 1000 - R.sniper.damage);
  assert.equal(sniper.cooldown, R.sniper.seconds);
  assert.equal(sniper.ammo, R.sniper.ammo - 1);
});
