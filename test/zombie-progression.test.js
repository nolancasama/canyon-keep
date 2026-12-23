import { masonryDps } from '../src/sim/zombie/pressure.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { CONFIG } from '../src/config.js';
import { ZOMBIE_ENTRIES } from '../src/data/zombie/map.js';
import { UNLOCKS } from '../src/data/zombie/progression.js';
import { SIEGES } from '../src/data/zombie/sieges.js';
import { damageZombie, spawnZombie, stepCombat } from '../src/sim/zombie/combat.js';
import { encounterAt } from '../src/sim/zombie/encounters.js';
import { updateMorale } from '../src/sim/zombie/morale.js';
import { campaignStage, commandSlots, rankForXp, unlocked, unlocksAtLevel } from '../src/sim/zombie/progression.js';
import { graph } from '../src/sim/zombie/graph.js';
import { recoverableMass } from '../src/sim/zombie/zombie.js';
import { applyKeepLevel } from '../src/sim/zombie/blueprints.js';
import { place, position, quietSiege, tile, zombieGame, zombieGameAt, built, legacySave as legacyFixture, settle } from './zombie-helpers.js';

const R = CONFIG.zombie;
const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-6, `${actual} ≈ ${expected}`);

test('progression: technology follows the completed keep level; command slots follow the sieges', () => {
  const expected = [
    ['wall', 'gate', 'stairs', 'archer', 'halfwall', 'ditch', 'walkway', 'corpseRecovery', 'stances', 'basicFallback', 'multiFallback',
      'fallbackConditions', 'orders', 'alarms', 'zoneCounts', 'targetPriority', 'emergencyConditions', 'sectorsCompromised', 'customAlarms'],
    ['highwall', 'highstairs', 'highgate'],
    ['sniper', 'charge', 'connector', 'detonate'],
    ['bridge', 'drawbridge', 'raiseDrawbridge', 'lowerDrawbridge', 'flamethrower', 'fire'],
    [],
  ];
  const keys = expected.flat();
  assert.deepEqual(Object.keys(UNLOCKS).sort(), [...keys].sort());
  for (let level = 1; level <= 5; level++) {
    assert.deepEqual([...unlocksAtLevel(level)].sort(), [...expected[level - 1]].sort());
    for (const siegeIndex of [1, 5, 10]) {
      const state = { siegeIndex, zombie: { keep: { level } } };
      for (const key of keys) assert.equal(unlocked(state, key), expected.slice(0, level).some(l => l.includes(key)), `${key} at keep ${level}, siege ${siegeIndex}`);
    }
  }
  for (const key of keys) assert.ok(UNLOCKS[key].name && UNLOCKS[key].purpose && UNLOCKS[key].siege === R.keepLevels[UNLOCKS[key].keep - 1].siege);
  const slots = [0, 1, 2, 2, 2, 3, 3, 4, 5, 5, 5, 5];
  for (let i = 0; i < slots.length; i++) {
    const state = { siegeIndex: i + 1, zombie: { keep: { level: 1 } } };
    assert.equal(commandSlots(state), slots[i]);
    assert.equal(campaignStage(state), i < 10 ? 'campaign' : 'endless');
  }
});

test('progression: reaching a siege alone unlocks nothing; the reason names the keep level and when it is available', () => {
  const g = zombieGameAt(5, 123, { keepLevel: 1 });
  const r = g.api.preview('highwall', 20, 20);
  assert.equal(r.locked, true);
  assert.equal(r.reason, 'Locked: High Wall requires Keep Level 2 (upgrade the keep)');
  assert.equal(g.api.preview('charge', 20, 20).reason, 'Locked: Explosive Charge requires Keep Level 3 (reach Keep Level 2 first)');
  assert.equal(g.api.recruit(1, 'sniper').locked, true);
  const early = zombieGameAt(1);
  assert.equal(early.api.preview('highwall', 20, 20).reason, 'Locked: High Wall requires Keep Level 2 (upgrade available at Siege 3)');
});

function assertLocked(result, key) {
  const { name, keep } = UNLOCKS[key];
  assert.equal(result.ok, false);
  assert.equal(result.locked, true);
  assert.ok(result.reason.startsWith(`Locked: ${name} requires Keep Level ${keep}`), result.reason);
}

test('progression: siege 1 builds and recruits with its starting tools', () => {
  const g = zombieGame();
  place(g, 'wall', 20, 20);
  place(g, 'wall', 21, 20);
  place(g, 'wall', 22, 20);
  place(g, 'stairs', 20, 20);
  place(g, 'gate', 21, 20);
  g.z.archers.pop();
  const result = g.api.recruit();
  assert.equal(result.ok, true);
  assert.equal(g.z.reserve.find(a => a.id === result.ids[0]).kind, 'archer');
  assert.equal(g.api.setGate(g.z.structures.find(s => s.type === 'gate').id).ok, true);
});

test('progression: all later pieces refuse early previews and construction without side effects', () => {
  for (const [key, siege] of [['highwall', 2], ['charge', 3], ['connector', 3]]) {
    for (const index of [siege - 1, siege]) {
      const g = zombieGameAt(10, 123, { keepLevel: index });
      const before = g.api.saveZombie();
      const results = [g.api.preview(key, 20, 20), g.api.previewLine(key, 20, 20, 20, 20)];
      if (index < siege) results.push(g.api.place(key, 20, 20), g.api.placeLine(key, 20, 20, 20, 20));
      for (const result of results) {
        if (index < siege) assertLocked(result, key);
        else assert.equal(result.ok, true, result.reason);
      }
      assert.equal(g.api.saveZombie(), before);
      if (index === siege) place(g, key, 20, 20);
    }
  }
  for (const key of ['bridge', 'drawbridge']) {
    for (const index of [3, 4]) {
      const g = zombieGameAt(10, 123, { keepLevel: index });
      place(g, 'wall', 20, 20);
      place(g, 'wall', 24, 20);
      const span = [20, 20, 24, 20];
      if (index === 3) {
        const before = g.api.saveZombie();
        assertLocked(g.api.preview(key, 22, 20), key);
        assertLocked(g.api.place(key, 22, 20), key);
        assertLocked(g.api.previewLine(key, ...span), key);
        assertLocked(g.api.placeLine(key, ...span), key);
        assertLocked(g.api.previewBridge(...span, key), key);
        assertLocked(g.api.placeBridge(...span, key), key);
        assert.equal(g.api.saveZombie(), before);
      } else {
        assert.equal(g.api.previewBridge(...span, key).ok, true);
        assert.equal(g.api.placeBridge(...span, key).ok, true);
      }
    }
  }
});

function legacySave(g, siegeIndex) {
  const save = legacyFixture(g, 3);
  save.version = 3;
  save.state.gold = save.state.salvage; delete save.state.salvage;
  save.state.siegeIndex = siegeIndex;
  const z = save.state.zombie;
  z.survived = siegeIndex - 1;
  delete z.leadership;
  delete z.seenUnlocks;
  for (const a of z.archers) delete a.kind;
  for (const piece of z.structures) delete piece.invest;
  return JSON.stringify(save);
}

test('progression: wall upgrades and both ways to request high stairs unlock at keep level 2', () => {
  for (const index of [1, 2]) {
    const original = zombieGameAt(4);
    place(original, 'wall', 20, 20);
    place(original, 'highwall', 23, 20);
    const g = zombieGame();
    assert.equal(g.api.loadZombie(legacySave(original, 4)).ok, true);
    if (index === 2) applyKeepLevel(g.state, 2);
    const before = g.api.saveZombie();
    const dir = { dir: 'n' };
    if (index === 1) {
      assertLocked(g.api.preview('highwall', 20, 20), 'highwall');
      assertLocked(g.api.place('highwall', 20, 20), 'highwall');
      for (const query of ['stairs', 'highstairs']) {
        assertLocked(g.api.preview(query, 23, 20, dir), 'highstairs');
        assertLocked(g.api.place(query, 23, 20, dir), 'highstairs');
      }
      assert.equal(g.api.saveZombie(), before);
    } else {
      assert.equal(g.api.preview('highwall', 20, 20).conversion, true);
      assert.equal(g.api.place('highwall', 20, 20).ok, true);
      assert.equal(g.api.preview('stairs', 23, 20, dir).type, 'highstairs');
      assert.equal(g.api.place('stairs', 23, 20, dir).ok, true);
      assert.equal(g.api.place('highstairs', 20, 20, dir).ok, true);
    }
  }
});

test('progression: a v3 castle migrated into siege 2 retains early access to existing advanced pieces', () => {
  const original = zombieGameAt(7);
  const high = place(original, 'highwall', 19, 20);
  const charge = place(original, 'charge', 20, 23);
  const connector = place(original, 'connector', 28, 23);
  for (const y of [20, 26]) {
    place(original, 'wall', 21, y);
    place(original, 'wall', 24, y);
  }
  assert.equal(original.api.placeBridge(21, 20, 24, 20).ok, true);
  assert.equal(original.api.placeBridge(21, 26, 24, 26, 'drawbridge').ok, true);
  const drawbridge = original.z.structures.find(p => p.type === 'drawbridge');
  high.hp /= 2;
  for (const p of original.z.structures.filter(p => p.type === 'bridge')) {
    p.hp = 0; p.destroyed = true;
  }
  const g = zombieGame();
  assert.equal(g.api.loadZombie(legacySave(original, 2)).ok, true);
  assert.equal(g.state.siegeIndex, 2);
  assert.deepEqual(g.z.leadership, { xp: 150, rank: 'Sergeant', rewarded: 1 });
  assert.equal(g.z.seenUnlocks, 1);
  assert.ok(g.z.archers.every(a => a.kind === 'archer'));
  assert.equal(JSON.parse(g.api.saveZombie()).version, 13);
  assert.deepEqual(built(g.z.structures), original.z.structures.map(piece => ({ ...piece, invest: [{ prep: 0, salvage: piece.cost }] })));

  assert.equal(g.api.repair(high.x, high.y).ok, true);
  assert.equal(g.z.structures.find(p => p.id === high.id).hp, high.maxHp);
  assert.equal(g.api.repair(22, 20).cost, R.prices.bridge * 2);
  assert.equal(graph(g.state).deckHeight[tile(22, 20)], R.wallHeight);
  assert.equal(g.api.operateDrawbridge(drawbridge.id, true).ok, true);
  settle(g, R.drawbridgeSeconds + .1);
  assert.equal(g.z.structures.find(p => p.id === drawbridge.id).raised, true);
  const loadedDrawbridge = g.z.structures.find(p => p.id === drawbridge.id);
  loadedDrawbridge.hp /= 2;
  assert.equal(g.api.repair(loadedDrawbridge.x, loadedDrawbridge.y).ok, true);
  assert.equal(g.api.operateDrawbridge(drawbridge.id, false).ok, true);
  assert.equal(g.api.configureCharge(charge.id, { mode: 'manual' }).ok, true);

  for (const key of ['highwall', 'charge', 'connector']) assertLocked(g.api.place(key, 30, 20), key);
  for (const key of ['bridge', 'drawbridge']) assertLocked(g.api.placeBridge(21, 20, 24, 20, key), key);

  const half = R.prices.highwall / 2;
  assert.equal(g.api.demolish(high.x, high.y).refund, Math.floor(R.prices.highwall * R.refunds.earlier), 'repaired to full, refunded at 75%');
  assert.equal(g.api.startSiege().ok, true);
  assert.equal(g.api.detonateCharge(charge.id).ok, true);
  assert.equal(g.api.detonate(connector.id).ok, true);
});

function win(g) {
  g.api.step(R.dt);
  assert.equal(g.state.phase, 'live');
  assert.equal(g.z.horde.active, false);
  return g.api.results();
}

test('leadership: horde defeat pays XP once, the report shows promotion, and checkpoint restart restores leadership', () => {
  const g = zombieGame();
  quietSiege(g);
  g.z.archers.slice(7).forEach(a => { a.hp = 0; });
  g.z.keep.hp = g.z.keep.maxHp * .75;
  const r = win(g);
  assert.equal(r.xpEarned, 165);
  assert.equal(r.rank, 'Sergeant');
  assert.equal(r.promoted, true);
  assert.equal(r.ordersCompleted, 0);
  assert.deepEqual(g.z.leadership, { xp: 165, rank: 'Sergeant', rewarded: 1 });
  assert.equal(g.api.continue().ok, true);
  assert.deepEqual(g.z.leadership, { xp: 165, rank: 'Sergeant', rewarded: 1 });
  assert.equal(g.api.continue().ok, false);

  const saved = g.api.saveZombie(), copy = zombieGame();
  assert.equal(copy.api.loadZombie(saved).ok, true);
  quietSiege(copy);
  copy.z.keep.hp = 0;
  copy.api.step(R.dt);
  assert.equal(copy.api.results().xpEarned, 0);
  assert.equal(copy.api.continue().ok, false);
  const expectedCheckpoint = structuredClone(copy.state.checkpoint.state);
  assert.equal(copy.api.retry().ok, true);
  assert.deepEqual(copy.z.leadership, g.z.leadership);
  const { checkpoint, ...restored } = copy.state;
  assert.deepEqual(restored, expectedCheckpoint);

  quietSiege(copy);
  copy.z.archers[0].hp = 0;
  copy.z.keep.hp -= 1;
  assert.equal(win(copy).xpEarned, 151, 'survivor fraction rounds and the keep narrowly misses its bonus');
  assert.equal(copy.api.continue().ok, true);
  assert.deepEqual(copy.z.leadership, { xp: 316, rank: 'Sergeant', rewarded: 2 });
});

test('leadership: an already rewarded battle cannot earn XP again', () => {
  const g = zombieGame();
  quietSiege(g);
  g.z.leadership = { xp: 190, rank: 'Sergeant', rewarded: 1 };
  assert.equal(win(g).xpEarned, 0);
  assert.equal(g.api.continue().ok, true);
  assert.deepEqual(g.z.leadership, { xp: 190, rank: 'Sergeant', rewarded: 1 });
});

test('leadership: ranks apply their fear multiplier without changing command slots', () => {
  const ranks = [
    [0, 'Recruit'], [149, 'Recruit'], [150, 'Sergeant'], [399, 'Sergeant'], [400, 'Lieutenant'],
    [749, 'Lieutenant'], [750, 'Captain'], [1199, 'Captain'], [1200, 'Commander'],
  ];
  for (const [xp, rank] of ranks) assert.equal(rankForXp(xp), rank);
  function fearAt(xp) {
    const g = zombieGameAt(7), archer = g.z.archers[0];
    g.z.leadership = { xp, rank: rankForXp(xp), rewarded: 6 };
    g.z.archers = [archer];
    position(archer, 20, 20);
    const enemy = spawnZombie(g.state, { x: 21, y: 20 });
    position(enemy, 21, 20);
    updateMorale(g.state, archer, R.morale.evalSeconds);
    assert.equal(commandSlots(g.state), 3);
    return archer.fear;
  }
  const recruit = fearAt(0);
  assert.ok(recruit > 0);
  near(fearAt(150), recruit * .96);
  near(fearAt(1200), recruit * .84);
});

test('progression: campaign completion on siege 10 retains the castle and garrison in endless', () => {
  const g = zombieGameAt(10), wall = place(g, 'wall', 20, 20);
  const roster = g.z.archers.map(a => a.id);
  g.z.leadership = { xp: 1200, rank: 'Commander', rewarded: 9 };
  quietSiege(g);
  const r = win(g);
  assert.equal(r.campaignComplete, true);
  assert.equal(g.api.continue().ok, true);
  assert.equal(campaignStage(g.state), 'endless');
  assert.equal(g.state.siegeIndex, 11);
  assert.equal(g.z.structures.includes(wall), true);
  assert.deepEqual(g.z.archers.map(a => a.id), roster);
  assert.equal(g.state.salvage, r.salvageAfter);
  assert.deepEqual(g.z.leadership, { xp: 1390, rank: 'Commander', rewarded: 10 });
  quietSiege(g);
  assert.equal(win(g).campaignComplete, false);
});

test('encounters: authored counts, waves, announced entries and kind introductions match their schedules', () => {
  const counts = [180, 250, 330, 420, 480, 560, 640, 760, 840, 900];
  assert.equal(SIEGES.length, counts.length);
  for (let i = 0; i < counts.length; i++) {
    const encounter = SIEGES[i], g = zombieGameAt(i + 1);
    assert.equal(encounter.count, counts[i]);
    assert.equal(encounter.waves.reduce((sum, wave) => sum + wave.size, 0), encounter.count);
    assert.deepEqual(g.api.observations().entries, encounter.entries);
    assert.equal(g.z.announcement, encounter.announcement);
    assert.match(encounter.announcement, /\S/);
    assert.equal(g.api.startSiege().ok, true);
    const schedule = g.z.schedule;
    assert.equal(schedule.length, encounter.count);
    assert.deepEqual(new Set(schedule.map(spawn => spawn.id)), new Set(encounter.entries.map(entry => entry.id)));
    assert.ok(schedule.every((spawn, j) => j === 0 || spawn.t >= schedule[j - 1].t));
    for (const kind of Object.keys(R.kinds)) {
      const count = schedule.filter(spawn => (spawn.kind ?? 'shambler') === kind).length;
      if (kind === 'runner') assert.equal(count > 0, i >= 2);
      if (kind === 'brute') assert.equal(count > 0, i >= 4);
      if (kind === 'shambler') assert.ok(count > 0);
    }
    if (i === 0) {
      assert.deepEqual(encounter.entries, ZOMBIE_ENTRIES.slice(0, 3));
      const groups = Math.ceil(180 / 16);
      for (let j = 0; j < schedule.length; j++) {
        near(schedule[j].t, (Math.floor(j / 16) + (j % 16) / 16 * .4) * 45 / groups);
        assert.equal(schedule[j].id, ZOMBIE_ENTRIES[Math.floor(j / 16) % 3].id);
      }
    }
  }
});

test('encounters: endless schedules are deterministic, rotate patterns and cap sizes, mix and HP', () => {
  const patterns = new Set();
  const mixes = new Set();
  for (let index = 11; index <= 20; index++) {
    const a = zombieGameAt(index, 15);
    const copy = zombieGame();
    assert.equal(copy.api.loadZombie(a.api.saveZombie()).ok, true);
    assert.equal(a.api.startSiege().ok, true);
    assert.equal(copy.api.startSiege().ok, true);
    assert.deepEqual(copy.z.schedule, a.z.schedule);
    const schedule = a.z.schedule;
    assert.equal(schedule.length, 900);
    const runners = schedule.filter(spawn => spawn.kind === 'runner').length;
    const brutes = schedule.filter(spawn => spawn.kind === 'brute').length;
    assert.ok(runners <= 270 && brutes <= 72);
    mixes.add(`${runners}:${brutes}`);
    const { waves } = encounterAt(index, 15);
    patterns.add(JSON.stringify(waves.map(wave => [wave.start, wave.entries.map(entry => entry.id)])));
  }
  assert.equal(patterns.size, 10);
  assert.ok(mixes.size > 1);
  const scheduleAt = seed => {
    const g = zombieGameAt(11, seed);
    assert.equal(g.api.startSiege().ok, true);
    return g.z.schedule;
  };
  assert.notDeepEqual(scheduleAt(15), scheduleAt(16));
  for (const [index, multiplier] of [[10, 1], [11, 1.04], [12, 1.08], [20, 1.4], [80, 1.4]]) {
    const g = zombieGameAt(index);
    near(spawnZombie(g.state, { x: 20, y: 20, kind: 'brute' }).maxHp, 160 * multiplier);
  }
});

test('variants: kinds apply the frozen stats to live combat and use their own corpse mass exactly once', () => {
  const variants = { shambler: [36, 1, 1, 1, 1], runner: [22, 1.6, .5, 1, .8], brute: [160, .7, 3, 2, 2] };
  const base = zombieGame();
  const speed = spawnZombie(base.state, { x: 20, y: 20 }).speed;
  const masonry = { shambler: .12, runner: .04, brute: 2.5 };
  for (const [kind, [hp, speedFactor, wallFactor, unitFactor, corpseMass]] of Object.entries(variants)) {
    const g = zombieGame();
    const enemy = spawnZombie(g.state, { x: 20, y: 20, kind });
    assert.equal(enemy.kind, kind);
    assert.equal(enemy.hp, hp);
    assert.equal(enemy.maxHp, hp);
    near(enemy.speed, speed * speedFactor);

    const defender = g.z.archers[0];
    g.z.archers = [defender];
    position(defender, 20, 20);
    defender.cooldown = 1e9;
    stepCombat(g.state, .1);
    near(defender.maxHp - defender.hp, R.unitDps * unitFactor * .1);

    g.z.archers = [];
    // Stone wears at the kind's masonry rate; the keep keeps the old one.
    const wall = place(g, 'wall', 20, 19);
    near(masonryDps(g.state, enemy), masonry[kind]);
    for (const [x, y] of [[19, 20], [21, 20], [20, 21], [19, 19], [21, 19], [20, 18]]) place(g, 'wall', x, y);
    position(enemy, 20, 20);
    stepCombat(g.state, .1);
    near(g.z.structures.reduce((sum, s) => sum + s.maxHp - s.hp, 0), masonry[kind] * .1);
    position(enemy, 33, 31);
    const keepHp = g.z.keep.hp; stepCombat(g.state, .1);
    near(keepHp - g.z.keep.hp, R.wallDps * wallFactor * .1 * R.keepDamageFactor);
    position(enemy, 20, 20);

    assert.equal(damageZombie(g.state, enemy, hp), true);
    assert.equal(damageZombie(g.state, enemy, hp), false);
    assert.equal(g.z.killed, 1);
    near(recoverableMass(g.state), corpseMass);
    const stranded = spawnZombie(g.state, { x: 22, y: 20, kind });
    stranded.neutralised = true;
    near(recoverableMass(g.state), 2 * corpseMass);
  }
});
