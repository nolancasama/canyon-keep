import test from 'node:test';
import assert from 'node:assert/strict';
import { CONFIG } from '../src/config.js';
import { graph } from '../src/sim/zombie/graph.js';
import { zombieGameAt, quietSiege } from './zombie-helpers.js';

test('keep upgrades gate recruitment and preserve existing damage', () => {
  const g = zombieGameAt(1, 123, { keepLevel: 1 }), keep = g.z.keep;
  assert.equal(g.api.recruitQuote('archer').reason, 'Military capacity reached - upgrade the keep');
  assert.equal(g.api.recruit(1).reason, 'Military capacity reached - upgrade the keep');
  assert.equal(g.api.keepUpgradeQuote().reason, 'Requires Siege 3');
  g.state.siegeIndex = 3;
  const salvage = g.state.salvage;
  keep.hp -= 100; keep.door.hp -= 25;
  const hpDamage = keep.maxHp - keep.hp, doorDamage = keep.door.maxHp - keep.door.hp;
  assert.equal(g.api.upgradeKeep().ok, true);
  assert.equal(g.state.salvage, salvage - 350);
  assert.equal(keep.maxHp, Math.round(CONFIG.zombie.keepHp * 1.25));
  assert.equal(keep.maxHp - keep.hp, hpDamage);
  assert.equal(keep.door.maxHp - keep.door.hp, doorDamage);
  assert.equal(g.api.recruitQuote('archer').salvage, 0);
  assert.equal(g.api.recruitQuote('archer').food, 20);
  assert.equal(g.api.recruit(2).ok, true);
  assert.equal(g.api.recruit(3).reason, 'Military capacity reached - upgrade the keep');
});

test('civilian housing and military capacity are independent, including over-cap saves', () => {
  const g = zombieGameAt(9, 123, { keepLevel: 1 });
  assert.equal(g.api.recruit(1).ok, false, 'siege progression does not expand the cap');
  assert.equal(g.api.takeInSurvivor().ok, true, 'a full garrison does not consume civilian housing');
  g.z.keep.food = 60;
  g.z.archers.push(structuredClone(g.z.archers[0]));
  assert.equal(g.api.recruit(1).reason, 'Military capacity reached - upgrade the keep');
  assert.equal(g.z.archers.length, 13, 'existing excess soldiers remain');
  g.state.salvage = 10000;
  for (let i = 0; i < 4; i++) assert.equal(g.api.upgradeKeep().ok, true);
  assert.equal(g.api.keepUpgradeQuote().reason, 'Maximum level');
  assert.equal(g.api.recruit(18).reason, 'Military capacity reached');
});

test('keep upgrades leave the navigation graph unchanged at every level', () => {
  const g = zombieGameAt(9, 123, { keepLevel: 1 });
  g.state.salvage = 10000;
  const navigation = () => {
    const nav = graph(structuredClone(g.state));
    return JSON.stringify({ adj: nav.adj, walk: [...nav.walk], roof: [...nav.roof],
      deckHeight: [...nav.deckHeight], components: [...nav.components], ramps: nav.ramps,
      landings: nav.landings, doorSecure: nav.doorSecure });
  };
  const before = navigation();
  for (let level = 2; level <= 5; level++) {
    assert.equal(g.api.upgradeKeep().ok, true);
    assert.equal(g.z.keep.level, level);
    assert.equal(navigation(), before, `navigation at level ${level}`);
  }
});

test('keep level and paid salvage survive a cleared-horde checkpoint restart', () => {
  const g = zombieGameAt(5, 123, { keepLevel: 1 });
  assert.equal(g.api.upgradeKeep().ok, true);
  assert.equal(g.api.upgradeKeep().ok, true);
  quietSiege(g);
  g.api.step(1 / 60);
  assert.equal(g.z.horde.active, false);
  const before = { level: g.z.keep.level, salvage: g.state.salvage };
  assert.equal(g.api.startSiege().ok, true);
  assert.deepEqual({ level: g.state.checkpoint.state.zombie.keep.level, salvage: g.state.checkpoint.state.salvage }, before);
  g.z.keep.hp = 0;
  g.api.step(1 / 60);
  assert.equal(g.state.phase, 'defeat');
  assert.equal(g.api.retry().ok, true);
  assert.deepEqual({ level: g.z.keep.level, salvage: g.state.salvage }, before);
});

test('sandbox restart restores purchased keep level and salvage', () => {
  const g = zombieGameAt(5, 123, { keepLevel: 1 });
  assert.equal(g.api.debugEnter().ok, true);
  assert.equal(g.api.debugSet('unlimitedSalvage', false).ok, true);
  assert.equal(g.api.upgradeKeep().ok, true);
  const before = { level: g.z.keep.level, salvage: g.state.salvage };
  assert.equal(g.api.startSiege().ok, true);
  assert.equal(g.api.debugRestart().ok, true);
  assert.deepEqual({ level: g.z.keep.level, salvage: g.state.salvage }, before);
});
