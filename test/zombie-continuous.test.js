import test from 'node:test';
import assert from 'node:assert/strict';
import { CONFIG, SIM_DT } from '../src/config.js';
import { stepAmbient, initializeAmbient } from '../src/sim/zombie/ambient.js';
import { damageBuilding } from '../src/sim/zombie/buildings.js';
import { graph, doorNodes } from '../src/sim/zombie/graph.js';
import { isVisiblePoint } from '../src/sim/zombie/fog.js';
import { setRubbleTile } from '../src/sim/zombie/terrain.js';
import { deserializeZombie } from '../src/sim/zombie/zombie.js';
import { zombieGame, zombieGameAt, place, zombie, until, legacySave, tile } from './zombie-helpers.js';

const R = CONFIG.zombie;
const ok = result => assert.equal(result?.ok, true, result?.reason);
const close = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-7, `${actual} equals ${expected}`);

// Stop on the defeat tick itself so countdown and checkpoint assertions do
// not include calm ticks from a coarser polling interval.
function beatHorde(g) {
  assert.equal(g.z.horde.active, true);
  g.z.schedule = []; g.z.spawnIndex = 0;
  for (const unit of g.z.zombies) if (!unit.ambient) unit.hp = 0;
  g.api.step(SIM_DT);
  assert.equal(g.z.horde.active, false);
}

// Retain an unspawned horde entry to isolate continuous work from combat.
function quietHorde(g) {
  ok(g.api.callHordeNow());
  g.z.schedule = [{ t: 1e9 }];
  g.z.spawnIndex = 0;
}

test('continuous: clearance, salvage delivery and farming continue before, during and after a horde', () => {
  const g = zombieGame();
  g.z.fog.explored.fill(1);
  const farm = place(g, 'farm', 38, 35);
  const site = { id: 900, variant: 'scrapyard', x: 38, y: 41, w: 3, h: 3,
    slots: R.sites.slots, reserve: 1000, discovered: true, target: 0 };
  g.z.sites.push(site);
  for (let y = site.y; y < site.y + site.h; y++) for (let x = site.x; x < site.x + site.w; x++) setRubbleTile(g.state, x, y, true);
  ok(g.api.assignWorkers('farm', 2, farm.building));
  ok(g.api.setSiteTarget(site.id, 3));
  ok(g.api.setClearCrew(1));
  for (const [index, stage] of ['before', 'during', 'after'].entries()) {
    if (stage === 'during') quietHorde(g);
    if (stage === 'after') beatHorde(g);
    const x = 38 + index, y = 32;
    setRubbleTile(g.state, x, y, true);
    ok(g.api.designateClearance({ mode: 'tile', from: { x, y } }));
    const salvage = g.state.salvage, reserve = site.reserve;
    assert.equal(until(g, () => !Object.hasOwn(g.z.clearance, tile(x, y)) &&
      g.state.salvage > salvage && site.reserve < reserve &&
      g.z.civilians.filter(c => c.job === 'farm').every(c => c.work?.state === 'farming'), 100), true,
    `productive work completes ${stage} a horde`);
    assert.equal(g.z.civilians.filter(c => c.job === 'farm' && c.site === farm.building).length, 2);
    assert.equal(g.state.phase, 'live');
    assert.equal(g.z.horde.active, stage === 'during');
  }
});

test('continuous: horde arrives exactly at zero and the countdown freezes during the horde', () => {
  const g = zombieGame();
  assert.equal(g.z.horde.countdown, R.hordes.first);
  g.z.horde.countdown = 1;
  g.api.step(1 - SIM_DT);
  assert.equal(g.z.horde.active, false);
  close(g.z.horde.countdown, SIM_DT);
  g.api.step(SIM_DT);
  assert.equal(g.z.horde.active, true);
  assert.equal(g.z.horde.countdown, 0);
  g.z.schedule = [{ t: 1e9 }]; g.z.spawnIndex = 0;
  g.api.step(3);
  assert.equal(g.z.horde.active, true);
  assert.equal(g.z.horde.countdown, 0);
  assert.equal(g.state.phase, 'live');
});

test('continuous: ambient survivors do not delay horde defeat and rewards apply exactly once', () => {
  const g = zombieGame();
  g.z.civilians = [];
  quietHorde(g);
  const ambient = zombie(g, 0, 31, { ambient: 'wanderer', speed: 0 });
  const salvage = g.state.salvage;
  beatHorde(g);
  assert.ok(g.z.zombies.some(a => a.id === ambient.id && a.hp > 0));
  assert.equal(g.z.survived, 1);
  assert.equal(g.state.siegeIndex, 2);
  assert.equal(g.state.salvage, salvage + g.state.results.salvagePayout);
  assert.equal(g.z.horde.countdown, R.hordes.interval);
  const rewards = { salvage: g.state.salvage, leadership: structuredClone(g.z.leadership), harvested: g.z.harvested };
  g.api.step(1);
  assert.deepEqual({ salvage: g.state.salvage, leadership: g.z.leadership, harvested: g.z.harvested }, rewards);
  close(g.z.horde.countdown, R.hordes.interval - 1);
});

// Resource-based keep (DESIGN_DECISIONS 2026-12-23): beating hordes never
// unlocks technology; the upgrade is open at every horde number.
test('continuous: beating hordes without upgrading unlocks nothing; the upgrade is open throughout', () => {
  const g = zombieGame();
  g.state.salvage = 10000;
  for (let defeated = 0; defeated < 4; defeated++) {
    assert.equal(g.api.keepUpgradeQuote().ok, true, `horde ${defeated + 1}`);
    quietHorde(g); beatHorde(g);
    assert.equal(g.z.keep.level, 1);
    assert.equal(g.api.preview('highwall', 20, 20).locked, true, 'high walls stay locked');
    assert.equal(g.api.recruit(1, 'sniper').locked, true, 'snipers stay locked');
  }
  assert.equal(g.state.siegeIndex, 5);
  ok(g.api.upgradeKeep());
  assert.equal(g.z.keep.level, 2);
});

test('continuous: no ambient spawns before 180 seconds, and spawns exclude vision and nearby structures', () => {
  const g = zombieGame();
  const a = initializeAmbient(g.state);
  a.wandererCountdown = 0; a.groupCountdown = 0;
  g.state.time = R.ambient.grace - SIM_DT;
  stepAmbient(g.state, SIM_DT);
  assert.equal(g.z.zombies.length, 0);
  g.state.time = R.ambient.grace;
  // Force repeated spawn events without moving zombies away from their spawn tiles.
  for (let i = 0; i < 8; i++) {
    a.wandererCountdown = 0; a.groupCountdown = 0;
    stepAmbient(g.state, SIM_DT);
  }
  assert.ok(g.z.zombies.length > 0, 'legal unseen edge tiles produce ambient zombies');
  for (const unit of g.z.zombies) {
    assert.equal(isVisiblePoint(g.state, unit.x, unit.y), false);
    const x = Math.floor(unit.x), y = Math.floor(unit.y);
    assert.ok(x === 0 || y === 0 || x === 63 || y === 63);
    for (const s of [g.z.keep, ...g.z.structures]) {
      const dx = Math.max(s.x - x, 0, x - (s.x + (s.w ?? 1) - 1));
      const dy = Math.max(s.y - y, 0, y - (s.y + (s.h ?? 1) - 1));
      assert.ok(Math.hypot(dx, dy) >= 20, `ambient ${unit.id} is clear of structure ${s.id}`);
    }
  }
  // An entirely visible map leaves no legal spawn tile.
  g.z.zombies = []; g.z.fog.visible.fill(1);
  a.wandererCountdown = 0; a.groupCountdown = 0;
  stepAmbient(g.state, SIM_DT);
  assert.equal(g.z.zombies.length, 0);
});

test('continuous: ambient wanderer and roaming group caps scale with hordes defeated', () => {
  for (const survived of [0, 2, 10]) {
    const g = zombieGame();
    g.state.time = R.ambient.grace; g.z.survived = survived;
    const a = initializeAmbient(g.state);
    a.groupCountdown = 1e9;
    const cap = R.ambient.wandererCap + R.ambient.capPerHorde * survived;
    for (let i = 0; i < cap + 2; i++) { a.wandererCountdown = 0; stepAmbient(g.state, SIM_DT); }
    assert.equal(g.z.zombies.filter(z => z.ambient === 'wanderer').length, cap);
    a.groupCountdown = 0;
    stepAmbient(g.state, SIM_DT);
    assert.equal(g.z.zombies.filter(z => z.ambient === 'group').length,
      Math.min(R.ambient.groupCap, R.ambient.groupSize + R.ambient.groupPerHorde * survived));
  }
});

test('continuous: manual pause freezes countdown, scent and ambient timers', () => {
  const g = zombieGame();
  g.api.tick(.25);
  const before = structuredClone({ time: g.state.time, tick: g.state.tick, horde: g.z.horde, scent: g.z.scent, ambient: g.z.ambient });
  g.api.pause();
  assert.equal(g.api.tick(10).ran, 0);
  assert.deepEqual({ time: g.state.time, tick: g.state.tick, horde: g.z.horde, scent: g.z.scent, ambient: g.z.ambient }, before);
  g.api.pause();
  assert.ok(g.api.tick(1).ran > 0);
  assert.ok(g.z.horde.countdown < before.horde.countdown);
  assert.ok(g.z.scent.revision > before.scent.revision);
  assert.ok(g.z.ambient.wandererCountdown < before.ambient.wandererCountdown);
});

test('continuous: checkpoint restart restores the whole state and replays the next horde without duplicate rewards', () => {
  const g = zombieGame();
  quietHorde(g); beatHorde(g);
  const checkpoint = structuredClone(g.state.checkpoint.state);
  const checkpointSave = g.api.saveZombie();
  const replay = () => {
    g.api.step(2);
    ok(g.api.callHordeNow());
    return structuredClone({ schedule: g.z.schedule, rng: g.state.rng, number: g.state.siegeIndex,
      salvage: g.state.salvage, leadership: g.z.leadership, scent: g.z.scent });
  };
  const first = replay();
  g.z.keep.hp = 1; g.state.salvage = 0;
  ok(g.api.restartFromCheckpoint());
  const restored = structuredClone(g.state); delete restored.checkpoint;
  assert.deepEqual(restored, checkpoint);
  assert.equal(g.api.saveZombie(), checkpointSave);
  assert.deepEqual(replay(), first, 'RNG, scent and next authored schedule replay exactly');
  beatHorde(g);
  const rewards = { salvage: g.state.salvage, xp: g.z.leadership.xp, survived: g.z.survived };
  ok(g.api.restartFromCheckpoint());
  g.api.step(1);
  assert.deepEqual({ salvage: g.state.salvage, xp: g.z.leadership.xp, survived: g.z.survived }, rewards);
});

test('continuous: v12 preparation saves migrate their remaining countdown into live state', () => {
  const g = zombieGame();
  g.z.horde.countdown = 37;
  const saved = legacySave(g);
  const loaded = deserializeZombie(JSON.stringify(saved));
  assert.equal(loaded.phase, 'live');
  assert.deepEqual(loaded.zombie.horde, { active: false, countdown: 37 });
  assert.equal(loaded.salvage, g.state.salvage);
  assert.equal(loaded.siegeIndex, g.state.siegeIndex);
  assert.equal(Object.hasOwn(loaded.zombie, 'prepRemaining'), false);
  assert.equal(loaded.checkpoint.state.zombie.horde.countdown, 37);
});

test('continuous: saves are refused during an active horde and resume after its defeat', () => {
  const g = zombieGame();
  assert.equal(typeof g.api.saveZombie(), 'string');
  quietHorde(g);
  assert.equal(g.api.saveZombie(), null);
  beatHorde(g);
  assert.equal(typeof g.api.saveZombie(), 'string');
});

test('continuous: repairs reject recent damage and nearby zombies, then succeed when safe', () => {
  const g = zombieGame();
  const house = place(g, 'house', 38, 35);
  damageBuilding(g.state, house, 10);
  assert.equal(g.api.repair(house.x, house.y).ok, false, 'recent structure damage blocks repair');
  g.api.step(R.safety.repairSeconds - SIM_DT);
  assert.equal(g.api.repair(house.x, house.y).ok, false);
  g.api.step(SIM_DT);
  ok(g.api.repair(house.x, house.y));
  assert.equal(house.hp, house.maxHp);
  const wall = place(g, 'wall', 20, 20);
  wall.hp -= 10;
  const threat = zombie(g, 22, 20, { ambient: 'wanderer' });
  assert.equal(g.api.repair(20, 20).ok, false, 'a zombie two tiles away blocks repair');
  threat.hp = 0;
  ok(g.api.repair(20, 20));
  assert.equal(wall.hp, wall.maxHp);
});

test('continuous: keep upgrades wait ten seconds after keep damage', () => {
  const g = zombieGameAt(3, 123, { keepLevel: 1 });
  g.z.archers = [];
  const threat = zombie(g, 29, 31, { ambient: 'wanderer', speed: 0 });
  const hp = g.z.keep.hp;
  assert.equal(until(g, () => g.z.keep.hp < hp, 2, SIM_DT), true, 'real combat damages the keep');
  threat.hp = 0;
  assert.equal(g.api.upgradeKeep().ok, false);
  const copy = zombieGameAt(3, 123, { keepLevel: 1 });
  ok(copy.api.loadZombie(g.api.saveZombie()));
  assert.equal(copy.api.upgradeKeep().ok, false, 'loading cannot erase the damage cooldown');
  g.api.step(R.safety.keepUpgradeSeconds - SIM_DT);
  assert.equal(g.api.upgradeKeep().ok, false);
  g.api.step(SIM_DT);
  ok(g.api.upgradeKeep());
  assert.equal(g.z.keep.level, 2);
});

test('continuous: alarm sends civilians to the keep, refuses orders and all-clear resumes their work', () => {
  const g = zombieGame();
  const farm = place(g, 'farm', 38, 35);
  ok(g.api.assignWorkers('farm', 2, farm.building));
  assert.equal(until(g, () => g.z.civilians.some(c => c.work?.state === 'farming'), 60), true);
  const jobs = g.z.civilians.map(c => [c.id, c.job, c.site]);
  ok(g.api.soundEvacuation());
  assert.equal(g.api.orderCivilian(g.z.civilians[0].id, { kind: 'move', x: 39, y: 36, layer: 0 }).ok, false);
  assert.equal(until(g, () => g.api.evacuationStatus().sheltered === g.z.civilians.length, 60), true);
  const door = doorNodes().ground;
  for (const c of g.z.civilians) {
    assert.equal(c.home, 'keep');
    assert.equal(c.sheltered, true);
    assert.equal(Math.floor(c.x) + Math.floor(c.y) * 64, door);
  }
  ok(g.api.allClear());
  assert.equal(until(g, () => g.z.civilians.filter(c => c.job === 'farm').every(c => !c.sheltered && c.work?.state === 'farming'), 60), true);
  assert.deepEqual(g.z.civilians.map(c => [c.id, c.job, c.site]), jobs);
  assert.equal(g.api.evacuationStatus().active, false);
});

test('continuous: loading a civilian embedded in a sealed wall line finds nearest open ground', () => {
  const g = zombieGame();
  // Every cardinal neighbour is masonry; escaping requires the load repair's
  // bounded outward search rather than walking through the containing piece.
  for (const [x, y] of [[20, 20], [19, 20], [21, 20], [20, 19], [20, 21]]) place(g, 'wall', x, y);
  g.api.step(SIM_DT);
  const saved = JSON.parse(g.api.saveZombie());
  const c = saved.state.zombie.civilians[0];
  Object.assign(c.scentRuntime, { x: 20.5, y: 20.5, layer: 0, sheltered: false, node: tile(20, 20) });
  const loaded = deserializeZombie(JSON.stringify(saved));
  const repaired = loaded.zombie.civilians.find(unit => unit.id === c.id);
  const x = Math.floor(repaired.x), y = Math.floor(repaired.y);
  assert.equal(graph(loaded).walk[tile(x, y)], 1);
  assert.equal(Math.abs(x - 20) + Math.abs(y - 20), 2, 'nearest open ground is two cardinal steps away');
  assert.equal(repaired.layer, 0);
});
