// A whole campaign, Siege 1 → 10 → Endless, on one castle (SPEC §16.10–16.12).
// Each siege runs its real spawn schedule for a while, then the garrison wins;
// what persists, what is paid, and what unlocks are checked at every step.
import test from 'node:test';
import assert from 'node:assert/strict';
import { CONFIG } from '../src/config.js';
import { createGame } from '../src/sim/campaign.js';
import { commandSlots } from '../src/sim/zombie/progression.js';
import { line, place, zombieGame } from './zombie-helpers.js';

const R = CONFIG.zombie;
const ok = r => { assert.equal(r.ok, true, r.reason); return r; };

test('campaign: ten sieges on one castle, rewards once, unlocks on time, then endless', () => {
  const g = zombieGame(31);
  place(g, 'stairs', 25, 24); line(g, 'wall', 26, 24, 36, 24);
  const wallIds = g.z.structures.map(s => s.id);
  const ids = g.z.archers.slice(0, 4).map(a => a.id);
  ok(g.api.postGroup(ids, 27, 24, 30, 24, 1));
  const group = ok(g.api.createGroup(ids, 'North Wall')).id;
  ok(g.api.addGroupFallback(group, 28, 27, 0, 'Courtyard'));
  let xp = 0;
  for (let siege = 1; siege <= 10; siege++) {
    assert.equal(g.state.siegeIndex, siege);
    // Specialists follow the completed keep level, never the siege alone.
    if (g.z.keep.level < 3) assert.equal(g.api.recruit(1, 'sniper').locked, true, `sniper at keep ${g.z.keep.level}`);
    if (g.z.keep.level < 4) assert.equal(g.api.recruit(1, 'flamer').locked, true, `flamer at keep ${g.z.keep.level}`);
    if ([3, 5, 7, 9].includes(siege)) { g.state.salvage += R.keepLevels[g.z.keep.level].cost; ok(g.api.upgradeKeep()); }
    assert.equal(g.api.commandSlots(), commandSlots(g.state));
    if (siege === 2) ok(g.api.addOrder(group, { cond: { type: 'zoneEntered', zone: 'north', count: 1 }, action: { type: 'stance', stance: 'distance' } }));
    if (siege === 5) { g.state.salvage += 500; ok(g.api.recruit(1, 'sniper')); }
    if (siege === 8) { g.state.salvage += 500; ok(g.api.recruit(1, 'flamer')); }
    ok(g.api.startSiege());
    const total = g.z.totalZombies;
    assert.equal(total, R.encounters[siege - 1].waves.reduce((n, w) => n + w.size, 0));
    g.api.step(20);
    assert.equal(g.state.phase, 'live');
    assert.equal(g.z.horde.active, true, `horde ${siege} still running`);
    assert.ok(g.z.spawned > 0);
    // The garrison prevails: let the schedule finish, then clear the field.
    g.z.schedule.splice(0); g.z.totalZombies = g.z.spawned;
    for (const z of g.z.zombies) z.hp = 0;
    const before = g.state.salvage;
    g.api.step(R.dt);
    assert.equal(g.state.phase, 'live');
    assert.equal(g.z.horde.active, false);
    const r = g.api.results();
    assert.equal(r.campaignComplete, siege === 10);
    assert.ok(r.xpEarned >= R.leadership.victoryXp);
    assert.equal(g.state.salvage, before + r.salvagePayout, 'paid at horde defeat');
    ok(g.api.continue());
    xp += r.xpEarned;
    assert.equal(g.z.leadership.xp, xp);
    assert.equal(g.state.salvage, before + r.salvagePayout, 'dismissing the report does not pay again');
    assert.equal(g.api.continue().ok, false, 'Continue cannot pay twice');
    // The castle, the group and its plan persist; damage is kept until repaired.
    assert.ok(wallIds.every(id => g.z.structures.some(s => s.id === id)));
    const kept = g.api.groups().find(x => x.id === group);
    assert.ok(kept && kept.fallbacks[0].name === 'Courtyard');
    // Saving and loading between sieges loses nothing.
    const copy = createGame({ stage: 'zombie' });
    ok(copy.api.zombie.loadZombie(g.api.saveZombie()));
    assert.deepEqual(copy.api.zombie.groups(), g.api.groups());
    assert.equal(copy.state.zombie.leadership.xp, xp);
  }
  assert.equal(g.state.siegeIndex, 11);
  assert.equal(g.z.leadership.rank, 'Commander');
  assert.ok(g.z.reserve.some(a => a.kind === 'sniper') && g.z.reserve.some(a => a.kind === 'flamer'));
  ok(g.api.startSiege());
  assert.ok(g.z.totalZombies <= R.maxHorde);
  assert.equal(g.api.commandSlots(), 5);
});
