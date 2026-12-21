import test from 'node:test';
import assert from 'node:assert/strict';
import { CONFIG } from '../src/config.js';
import { assignHomes } from '../src/sim/zombie/civilians.js';
import { buildingPieces } from '../src/sim/zombie/buildings.js';
import { houseHousing, housing } from '../src/sim/zombie/economy.js';
import { stepWork } from '../src/sim/zombie/work.js';
import { zombieGame, place } from './zombie-helpers.js';

test('condition: housing halves strictly below the threshold and home assignments use the reduced room', () => {
  const g = zombieGame(), house = place(g, 'house', 24, 24), pieces = buildingPieces(g.state, house);
  const full = houseHousing(g.state, house), base = housing(g.state) - full;
  assert.ok(full > 0, 'the placed house has supported housing');
  for (const p of pieces) p.hp = p.maxHp * CONFIG.zombie.condition.houseHalfBelow;
  assert.equal(housing(g.state), base + full, 'exactly half condition retains full capacity');
  for (const p of pieces) p.hp -= 1;
  assert.equal(housing(g.state), base + Math.floor(full / 2));
  assignHomes(g.state);
  assert.equal(g.z.civilians.filter(c => c.home === house.building).length, Math.floor(full / 2));
  for (const p of pieces) { p.hp = 0; p.destroyed = true; }
  assert.equal(housing(g.state), base);
  assignHomes(g.state);
  assert.equal(g.z.civilians.some(c => c.home === house.building), false);
  for (const p of pieces) { p.hp = p.maxHp; p.destroyed = false; }
  assert.equal(housing(g.state), base + full, 'restoring condition restores capacity');
});

function gathering(condition = null) {
  const site = { id: 1, reserve: 100, discovered: true, building: condition === null ? null : 2 };
  const civilian = { id: 3, alive: true, job: 'salvage', site: 1, home: 'keep', layer: 0, sheltered: false,
    work: { state: 'working', target: { kind: 'salvage', site }, gather: 0, load: 0 } };
  return { phase: 'prep', zombie: { sites: [site], civilians: [civilian], zombies: [], clearance: {},
    structures: condition === null ? [] : [{ type: 'salvagebuilding', building: 2, hp: condition * 100, maxHp: 100, destroyed: condition === 0 }] } };
}

test('condition: damaged salvage buildings slow physical gathering and restoring HP restores full speed', () => {
  const state = gathering(.5), c = state.zombie.civilians[0], base = CONFIG.zombie.work.gatherSeconds;
  stepWork(state, base);
  assert.equal(c.work.load, 0, 'a damaged building needs more than the full-condition gathering time');
  stepWork(state, base / 3);
  assert.equal(c.work.load, 1, 'half HP gathers at 75% speed');
  assert.equal(state.zombie.sites[0].reserve, 99);
  state.zombie.structures[0].hp = 100;
  stepWork(state, base);
  assert.equal(c.work.load, 2);
});

test('condition: a collapsed salvage building gathers at the floor while open scrapyards retain full speed', () => {
  const collapsed = gathering(0), base = CONFIG.zombie.work.gatherSeconds;
  stepWork(collapsed, base);
  assert.equal(collapsed.zombie.civilians[0].work.load, 0);
  stepWork(collapsed, base);
  assert.equal(collapsed.zombie.civilians[0].work.load, 1);
  const scrapyard = gathering();
  stepWork(scrapyard, base);
  assert.equal(scrapyard.zombie.civilians[0].work.load, 1);
});

test('condition: gathering a fraction left by investigation never makes site reserve negative', () => {
  const state = gathering(), c = state.zombie.civilians[0];
  state.zombie.sites[0].reserve = .25;
  stepWork(state, CONFIG.zombie.work.gatherSeconds);
  assert.equal(state.zombie.sites[0].reserve, 0);
  assert.equal(c.work.load, .25);
  assert.equal(c.job, 'idle');
});
