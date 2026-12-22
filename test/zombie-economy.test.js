import test from 'node:test';
import assert from 'node:assert/strict';
import { CONFIG } from '../src/config.js';
import { damageZombie } from '../src/sim/zombie/combat.js';
import { recoverableMass } from '../src/sim/zombie/zombie.js';
import { zombieGame, zombieGameAt, place, quietSiege, zombie, tile, legacySave } from './zombie-helpers.js';

const R = CONFIG.zombie;
const win = g => { g.api.step(1 / 60); assert.equal(g.state.phase, 'live'); assert.equal(g.z.horde.active, false); return g.api.results(); };

test('economy: kills pay nothing during the siege; the kill count stays separate from corpse mass', () => {
  const g = zombieGame(), salvage = g.state.salvage;
  quietSiege(g);
  const keep = zombie(g, 1, 1, { speed: 0, hp: 1e9, maxHp: 1e9 });
  for (let i = 0; i < 5; i++) damageZombie(g.state, zombie(g, 40 + i * 3, 50, { speed: 0 }), 100);
  damageZombie(g.state, zombie(g, 50, 40, { speed: 0 }), 100, 0.25);
  assert.equal(g.state.salvage, salvage, 'no live bounty');
  assert.equal(g.z.killed, 6);
  assert.ok(Math.abs(g.z.corpses.reduce((s, m) => s + m, 0) - 5.25) < 1e-6, 'six kills, 5.25 corpse-equivalents');
  assert.equal(R.killSalvage, undefined);
  keep.hp = 0;
  const r = win(g);
  assert.equal(r.killed, 6); assert.ok(Math.abs(r.recoveryMass - 5.25) < 1e-6);
  assert.equal(r.recoverySalvage, 0, 'corpse recovery pays no salvage');
  assert.equal(r.salvagePayout, R.victorySalvage);
});

test('economy: recovery is fractional mass plus neutralised zombies, minus buried archers, paid exactly once at horde defeat', () => {
  const g = zombieGame(), salvage = g.state.salvage;
  quietSiege(g);
  g.z.corpses[tile(20, 20)] = 3.4; g.z.corpses[tile(40, 41)] = 0.85; g.z.corpses[tile(50, 9)] = 10.5;
  g.z.archerMass = 1;
  // A neutralised zombie still standing at the end is finished off whole.
  const trapped = zombie(g, 5, 5, { speed: 0, neutralised: true });
  assert.ok(Math.abs(recoverableMass(g.state) - 14.75) < 1e-5, '3.4 + 0.85 + 10.5 − 1 archer + 1 neutralised');
  trapped.hp = 0;
  const r = win(g);
  assert.ok(Math.abs(r.recoveryMass - 13.75) < 1e-5); assert.equal(r.recoverySalvage, 0);
  assert.equal(r.victorySalvage, 300); assert.equal(r.salvagePayout, 300); assert.equal(r.salvageAfter, salvage + 300);
  assert.equal(g.state.salvage, salvage + 300, 'paid immediately at horde defeat');
  assert.equal(g.api.continue().ok, true); assert.equal(g.state.salvage, salvage + 300);
  assert.equal(g.api.continue().ok, false); assert.equal(g.state.salvage, salvage + 300, 'once');
  assert.equal(g.z.corpses.reduce((s, m) => s + m, 0), 0, 'remains burned'); assert.equal(g.z.corpseLost, 0);
});

test('economy: a defeat pays no recovery, and restart restores the checkpoint treasury and structures', () => {
  const g = zombieGameAt(6);
  place(g, 'charge', 50, 50);
  const checkpoint = structuredClone(g.state.checkpoint.state);
  assert.equal(g.api.startSiege().ok, true);
  g.z.corpses[tile(20, 20)] = 40;
  g.z.keep.hp = 0; g.api.step(1 / 60);
  assert.equal(g.state.phase, 'defeat');
  const r = g.api.results();
  assert.deepEqual([r.recoverySalvage, r.victorySalvage, r.salvagePayout], [0, 0, 0]);
  assert.equal(g.api.retry().ok, true);
  assert.equal(g.state.salvage, checkpoint.salvage); assert.equal(g.state.phase, 'live');
  assert.equal(g.z.corpses.reduce((s, m) => s + m, 0), 0);
  assert.deepEqual(g.z.structures, checkpoint.zombie.structures, 'construction after the checkpoint is rolled back');
});

test('economy: results report blast losses, defence damage and archer losses', () => {
  const g = zombieGame();
  const wall = place(g, 'wall', 40, 40);
  quietSiege(g);
  g.z.corpseLost = 6.5; wall.hp -= 40; g.z.archers[0].hp = 0;
  const r = win(g);
  assert.equal(r.corpseLost, 6.5); assert.equal(r.defenceDamage, 40); assert.equal(r.archersLost, 1);
  assert.equal(r.archersAlive, R.startingArchers - 1);
});

test('saves: charges keep their settings; corpses are Float32; old versions still load', () => {
  const g = zombieGameAt(6);
  const charge = place(g, 'charge', 50, 50);
  assert.equal(g.api.configureCharge(charge.id, { mode: 'manual', threshold: 20 }).ok, true);
  const text = g.api.saveZombie();
  assert.equal(JSON.parse(text).version, 13);
  const copy = zombieGame(9);
  assert.equal(copy.api.loadZombie(text).ok, true);
  assert.equal(copy.api.saveZombie(), text, 'round trip is exact');
  const loaded = copy.z.structures.find(s => s.type === 'charge');
  assert.deepEqual([loaded.mode, loaded.threshold, loaded.state], ['manual', 20, 'armed']);
  assert.ok(copy.z.corpses instanceof Float32Array);
  const bad = JSON.parse(text); bad.state.zombie.structures.find(s => s.type === 'charge').threshold = 99;
  assert.equal(copy.api.loadZombie(JSON.stringify(bad)).ok, false, 'an invalid threshold is refused');
  const old = legacySave(g, 2);
  old.state.gold = old.state.salvage; delete old.state.salvage;
  old.state.zombie.structures = old.state.zombie.structures.filter(s => s.type !== 'charge');
  old.state.zombie.bountyGold = 12; delete old.state.zombie.corpseLost; delete old.state.zombie.archerMass; delete old.state.zombie.blasts;
  assert.equal(copy.api.loadZombie(JSON.stringify(old)).ok, true, 'a v2 save from before charges loads');
  assert.equal(copy.z.bountyGold, undefined); assert.equal(copy.z.corpseLost, 0); assert.deepEqual(copy.z.blasts, []);
});
