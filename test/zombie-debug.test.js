import test from 'node:test';
import assert from 'node:assert/strict';
import { CONFIG } from '../src/config.js';
import { createGame } from '../src/sim/campaign.js';
import { encounterAt } from '../src/sim/zombie/encounters.js';
import { N, flow, graph, nodeOf, breachCostOf } from '../src/sim/zombie/graph.js';
import { chasePath } from '../src/sim/zombie/combat.js';
import { UNLOCKS } from '../src/data/zombie/progression.js';
import { unlocked } from '../src/sim/zombie/progression.js';
import { zombieGame, line, place, position, quietSiege, zombie } from './zombie-helpers.js';

const sandbox = seed => { const g = zombieGame(seed); assert.equal(g.api.debugEnter().ok, true); return g; };
const win = g => { g.z.schedule = []; g.z.spawnIndex = 0; g.z.spawned = g.z.totalZombies; g.z.zombies = []; g.api.step(.1); assert.equal(g.state.phase, 'victory'); };

test('debug: Siege 1 has every unlock, five order slots and room for specialists, but Siege 1 zombies', () => {
  const plain = zombieGame(), g = sandbox();
  assert.equal(plain.api.commandSlots(), 0);
  assert.ok(Object.keys(UNLOCKS).some(key => !unlocked(plain.state, key)));
  assert.ok(Object.keys(UNLOCKS).every(key => unlocked(g.state, key)));
  assert.equal(g.state.siegeIndex, 1);
  assert.equal(g.api.commandSlots(), 5);
  for (const kind of ['archer', 'sniper', 'flamer']) assert.equal(g.api.recruit(1, kind).ok, true, kind);
  assert.match(plain.api.recruit(1, 'sniper').reason, /Siege 5/);
  const { count, entries, mix } = encounterAt(1, g.z.encounterSeed);
  assert.equal(g.z.totalZombies, count); assert.deepEqual(g.z.entries, entries);
  assert.equal(g.api.startSiege().ok, true);
  assert.equal(g.z.schedule.length, count);
  assert.deepEqual([...new Set(g.z.schedule.map(s => s.kind))], ['shambler']);
  assert.deepEqual([mix.runner || 0, mix.brute || 0], [0, 0]);
  g.api.step(1); assert.ok(g.z.zombies.every(u => u.maxHp === CONFIG.zombie.kinds.shambler.hp));
});

test('debug: high gates, stairs, bridges, obstacles, connectors and charges build together at Siege 1', () => {
  const g = sandbox();
  line(g, 'highwall', 20, 20, 28, 20); line(g, 'highgate', 24, 20, 24, 20);
  place(g, 'highstairs', 22, 20, { dir: 'n' });
  line(g, 'wall', 20, 24, 20, 26); line(g, 'wall', 24, 24, 24, 26); line(g, 'wall', 27, 24, 27, 26);
  assert.equal(g.api.placeBridge(20, 25, 24, 25).ok, true);
  assert.equal(g.api.placeBridge(24, 25, 27, 25, 'drawbridge').ok, true);
  line(g, 'halfwall', 20, 15, 24, 15); line(g, 'ditch', 20, 14, 24, 14);
  place(g, 'connector', 29, 20); place(g, 'charge', 22, 10);
  const types = new Set(g.z.structures.map(s => s.type));
  for (const type of ['highwall', 'highgate', 'highstairs', 'bridge', 'drawbridge', 'halfwall', 'ditch', 'connector', 'charge']) assert.ok(types.has(type), type);
});

test('debug: the switches work on their own, and Unlimited Salvage keeps the real purse', () => {
  const g = sandbox(), start = CONFIG.zombie.startingSalvage;
  assert.ok(g.state.salvage > 1e5);
  line(g, 'highwall', 10, 20, 40, 20); assert.ok(g.state.salvage > 1e5);
  g.api.debugSet('unlimitedSalvage', false); assert.equal(g.state.salvage, start);
  place(g, 'wall', 10, 10); assert.equal(g.state.salvage, start - 10);
  g.api.debugSet('unlockAll', false);
  assert.equal(g.api.preview('highwall', 12, 10).locked, true); assert.equal(g.api.commandSlots(), 0);
  // Switched off mid-battle, a restart must not bring the full purse back.
  g.api.debugSet('unlimitedSalvage', true); g.api.startSiege(); g.api.debugSet('unlimitedSalvage', false);
  g.api.debugRestart(); assert.equal(g.state.salvage, start - 10);
});

test('debug: the campaign is set aside untouched, and a sandbox can never be saved', () => {
  const g = zombieGame(); place(g, 'wall', 10, 10);
  const origin = g.state, before = g.api.saveZombie();
  assert.equal(g.api.debugEnter().ok, true);
  assert.notEqual(g.state, origin); assert.ok(g.z.structures.length === 1, 'the castle is copied');
  assert.equal(g.api.saveZombie(), null);
  line(g, 'highwall', 12, 12, 20, 12); g.api.debugSiege(7); g.api.debugSeed(99);
  g.api.startSiege(); win(g);
  assert.equal(g.api.results().xpEarned, 0);
  assert.equal(g.api.continue().ok, true);
  assert.equal(g.state.siegeIndex, 8); assert.equal(g.z.leadership.xp, 0); assert.equal(g.api.saveZombie(), null);
  assert.equal(g.api.debugEnter().ok, false);
  assert.equal(g.api.debugExit().ok, true);
  assert.equal(g.state, origin); assert.equal(g.api.saveZombie(), before);
  assert.equal(g.api.debugStatus().active, false);
  for (const call of ['debugExit', 'debugRestart', 'debugReset', 'debugSeed']) assert.equal(g.api[call]().ok, false);
});

test('debug: opened mid-battle it copies the preparation, and exit resumes that battle', () => {
  const g = zombieGame(); g.api.startSiege(); g.api.step(3);
  const battle = g.state, tick = battle.tick;
  g.api.debugEnter(); assert.equal(g.state.phase, 'prep'); assert.equal(g.z.zombies.length, 0);
  g.api.startSiege(); g.api.step(2);
  g.api.debugExit(); assert.equal(g.state, battle); assert.equal(battle.tick, tick); assert.equal(battle.phase, 'siege');
});

test('debug: opens from the title without a campaign and returns there; other modes cannot open it', () => {
  const game = createGame({ stage: 'canyon' });
  assert.equal(game.api.zombie.debugEnter().ok, false);
  game.api.returnToTitle();
  assert.equal(game.api.zombie.debugEnter().ok, true); assert.equal(game.state.stageId, 'zombie');
  game.api.zombie.debugExit(); assert.equal(game.state.phase, 'title');
});

test('debug: choosing a siege changes only the encounter, endless sieges included', () => {
  const g = sandbox(); line(g, 'highwall', 10, 20, 14, 20); const pieces = g.z.structures.length;
  for (const index of [10, 13, 1]) {
    assert.equal(g.api.debugSiege(index).ok, true);
    const expected = encounterAt(index, g.z.encounterSeed);
    assert.equal(g.z.totalZombies, expected.count); assert.equal(g.z.announcement, expected.announcement);
    assert.equal(g.z.structures.length, pieces);
  }
  g.api.startSiege(); g.api.step(1);
  g.api.debugSiege(5); assert.equal(g.state.phase, 'prep'); assert.equal(g.z.zombies.length, 0); assert.equal(g.state.siegeIndex, 5);
  for (const bad of [0, 1.5, NaN, '3']) assert.equal(g.api.debugSiege(bad).ok, false);
});

test('debug: one seed always gives the same battle; restart and reset return to preparation', () => {
  const g = sandbox(), run = () => { g.api.startSiege(); g.api.step(4); return JSON.stringify(g.z.zombies.map(u => [u.kind, u.x, u.y, u.speed])); };
  g.api.debugSiege(6); g.api.debugSeed(4242); line(g, 'highwall', 10, 20, 14, 20);
  const first = run();
  assert.equal(g.api.debugRestart().ok, true); assert.equal(g.z.structures.length, 5); assert.equal(run(), first);
  g.api.debugRestart(); g.api.debugSeed(7); assert.notEqual(run(), first);
  win(g); g.api.continue(); g.api.debugSiege(6); g.api.debugSeed(4242); g.z.archers.length = 0;
  assert.equal(g.api.debugStatus().seed, 4242);
  g.api.debugReset();
  assert.deepEqual([g.state.phase, g.state.siegeIndex, g.z.structures.length, g.z.archers.length, g.z.reserve.length, g.state.rng.seed], ['prep', 6, 0, 0, 12, 4242]);
  assert.equal(g.api.debugStatus().unlockAll, true);
  for (const bad of [-1, 1.5, NaN, 2 ** 32]) assert.equal(g.api.debugSeed(bad).ok, false);
});

// ---------- Navigation diagnostics ----------

test('diagnostics: reading them every tick never changes the battle', () => {
  const run = watched => {
    const g = zombieGame(5); line(g, 'wall', 20, 22, 40, 22); line(g, 'gate', 30, 22, 30, 22); g.api.startSiege();
    for (let i = 0; i < 900; i++) {
      g.api.step(CONFIG.zombie.dt);
      if (watched) { g.api.navigation(); for (const u of g.z.zombies.slice(0, 20)) g.api.inspectZombie(u.id); }
    }
    return JSON.stringify([g.z.zombies, g.z.keep, g.z.structures, g.z.archers, g.state.rng]);
  };
  assert.equal(run(true), run(false));
});

test('diagnostics: a keep route is the flow field itself and the zombie takes the step shown', () => {
  const g = zombieGame(); quietSiege(g); g.z.archers.length = 1; position(g.z.archers[0], 31, 31, 1);
  const u = zombie(g, 30, 8); g.api.step(CONFIG.zombie.dt);
  const i = g.api.inspectZombie(u.id), field = flow(g.state);
  assert.deepEqual([i.decision, i.via, i.chasing, i.routeValid, i.attacking, i.breach], ['move', 'keep', false, true, null, null]);
  assert.equal(i.next.node, u._moveTo);
  for (let n = 1; n < i.path.length - 1; n++) assert.equal(i.path[n + 1].node, field.next[i.path[n].node]);
  assert.equal(field.dist[i.goal.node], 0);
  g.api.step(1.2); assert.equal(nodeOf(u), i.path[1].node);
});

test('diagnostics: an unavoidable gate is shown as the planned breach, then as the attack with its HP', () => {
  const g = zombieGame(); line(g, 'wall', 25, 25, 37, 25); line(g, 'wall', 25, 37, 37, 37);
  line(g, 'wall', 25, 26, 25, 36); line(g, 'wall', 37, 26, 37, 36); line(g, 'gate', 31, 25, 31, 25);
  g.z.archers.length = 1; position(g.z.archers[0], 31, 31, 1); quietSiege(g);
  const gate = g.z.structures.find(s => s.type === 'gate'), u = zombie(g, 31, 20); g.api.step(CONFIG.zombie.dt);
  let i = g.api.inspectZombie(u.id);
  assert.equal(i.breach.id, gate.id); assert.equal(i.breach.breachCost, CONFIG.zombie.gateBreachCost); assert.equal(i.attacking, null);
  g.api.step(5); i = g.api.inspectZombie(u.id);
  assert.equal(i.decision, 'push'); assert.equal(i.attacking.id, gate.id); assert.equal(i.attacking.hp, gate.hp); assert.equal(gate.hp, gate.maxHp, 'one zombie only leans on it');
});

test('diagnostics: hunting, melee and keep attacks are told apart', () => {
  const g = zombieGame(); quietSiege(g); g.z.archers.length = 1; const a = g.z.archers[0]; position(a, 20, 20, 0); a.hp = a.maxHp = 1e6;
  a.stance = 'hold';
  const u = zombie(g, 23, 20, { hp: 1e6, maxHp: 1e6 }); g.api.step(CONFIG.zombie.dt);
  let i = g.api.inspectZombie(u.id);
  assert.equal(i.chasing, true); assert.equal(i.prey.id, a.id);
  assert.deepEqual(i.path.slice(1).map(p => p.node), chasePath(g.state, { node: i.next.node }, a)); assert.equal(i.goal.node, nodeOf(a));
  g.api.step(4); i = g.api.inspectZombie(u.id); assert.equal(i.decision, 'melee'); assert.equal(i.prey.id, a.id);
  a.hp = 0; position(u, 33, 31, 0); u._moveTo = null; g.api.step(CONFIG.zombie.dt); i = g.api.inspectZombie(u.id);
  assert.equal(i.decision, 'keep'); assert.equal(i.chasing, false); assert.equal(i.attacking.type, 'keep'); assert.equal(i.attacking.hp, g.z.keep.hp);
});

test('diagnostics: a hunter that stops to hit the keep is no longer shown as chasing', () => {
  const g = zombieGame(); quietSiege(g); g.z.archers.length = 1; position(g.z.archers[0], 30, 33, 0); g.z.archers[0].hp = 1e6;
  const u = zombie(g, 33, 31, { hp: 1e6, _via: 'chase' }); g.api.step(CONFIG.zombie.dt);
  const i = g.api.inspectZombie(u.id);
  assert.deepEqual([i.decision, i.prey?.id, i.via, i.chasing], ['keep', g.z.archers[0].id, 'chase', false]);
});

test('diagnostics: a cut-off zombie reports its invalid route and then its neutralisation', () => {
  const g = zombieGame(); g.z.archers.length = 1; position(g.z.archers[0], 31, 31, 1);
  line(g, 'wall', 10, 10, 13, 10); quietSiege(g);
  const u = zombie(g, 11, 10, { layer: 1, hp: 1e6 }), keeper = zombie(g, 2, 2, { hp: 1e6, speed: 0 }); g.api.step(1);
  let i = g.api.inspectZombie(u.id);
  assert.deepEqual([i.routeValid, i.via, i.layer, i.neutralised], [false, 'mill', 1, false]);
  g.api.step(CONFIG.zombie.neutralSeconds + 1); i = g.api.inspectZombie(u.id);
  assert.equal(i.neutralised, true); assert.equal(i.decision, 'neutralised');
  assert.equal(g.api.inspectZombie(keeper.id).stuck, true, 'a zombie making no progress is stuck');
  assert.equal(g.api.inspectZombie(-1), null);
});

test('diagnostics: the overlay is the live graph: costs, stairs, ramps, crowds', () => {
  const g = zombieGame(); line(g, 'wall', 20, 20, 24, 20); line(g, 'gate', 22, 20, 22, 20); place(g, 'stairs', 20, 20, { dir: 's' });
  const stair = 20 * 64 + 20; g.z.archers.length = 1; position(g.z.archers[0], 31, 31, 1); quietSiege(g);
  let d = g.api.navigation();
  assert.equal(d.next, flow(g.state).next); assert.equal(d.walk, graph(g.state).walk);
  for (const b of d.breaches) assert.equal(b.cost, breachCostOf(graph(g.state).walls[b.tile]));
  assert.deepEqual(d.stairs, [{ tile: stair, entry: stair + 64 }]); assert.equal(d.ramps.length, 0);
  g.z.corpses[19 * 64 + 23] = CONFIG.zombie.rampAt; g.z.rampRevision++;
  for (let k = 0; k < CONFIG.zombie.diagnostics.crowdTile; k++) zombie(g, 5, 5);
  d = g.api.navigation();
  assert.ok(d.ramps.some(r => r.ground === 19 * 64 + 23 && r.wall === 20 * 64 + 23));
  assert.deepEqual(d.crowds, [{ node: 5 * 64 + 5, count: CONFIG.zombie.diagnostics.crowdTile, stuck: 0 }]); assert.ok(d.crowds[0].node < N);
});

// ---------- Keep repair ----------

test('keep repair: 1 salvage per 5 HP, partial or full, rounded up and never above the maximum', () => {
  const g = zombieGame(), { keep } = g.z; let salvage = g.state.salvage;
  assert.equal(g.api.repairKeep().ok, false, 'undamaged'); assert.equal(g.state.salvage, salvage);
  keep.hp = keep.maxHp - 1000;
  const q = g.api.keepRepair(); assert.deepEqual([q.missing, q.full.cost, q.step.hp, q.step.cost], [1000, 200, 100, 20]);
  assert.deepEqual([g.api.repairKeep(100).cost, g.state.salvage, keep.hp], [20, salvage -= 20, keep.maxHp - 900]);
  assert.deepEqual([g.api.repairKeep(500).cost, g.state.salvage, keep.hp], [100, salvage -= 100, keep.maxHp - 400]);
  keep.hp = keep.maxHp - 61.3;
  assert.deepEqual([g.api.repairKeep(100).cost, g.state.salvage, keep.hp], [13, salvage -= 13, keep.maxHp]);
  for (const bad of [0, -5, NaN, '100']) { keep.hp = 100; assert.equal(g.api.repairKeep(bad).ok, false); assert.equal(keep.hp, 100); }
});

test('keep repair: a short treasury is refused the full price but can be spent on part of it', () => {
  const g = zombieGame(), { keep } = g.z; keep.hp = keep.maxHp - 1000; g.state.salvage = 37.5;
  const q = g.api.keepRepair(); assert.equal(q.full.affordable, false); assert.deepEqual(q.budget, { hp: 185, cost: 37, affordable: true });
  assert.equal(g.api.repairKeep().ok, false); assert.equal(g.state.salvage, 37.5);
  assert.equal(g.api.repairKeep(q.budget.hp).ok, true); assert.deepEqual([g.state.salvage, keep.hp], [.5, keep.maxHp - 815]);
  assert.equal(g.api.keepRepair().budget.affordable, false);
});

test('keep repair: preparation only; damage and repairs carry through saves and into the next siege', () => {
  const g = zombieGame(), { keep } = g.z; line(g, 'wall', 10, 10, 11, 10); g.z.structures[0].hp = 50;
  keep.hp = 1000; keep.door.hp = 100; g.api.repairKeep(200);
  assert.deepEqual([keep.hp, keep.door.hp, g.z.structures[0].hp], [1200, 100, 50], 'only the keep itself');
  const loaded = zombieGame(); assert.equal(loaded.api.loadZombie(g.api.saveZombie()).ok, true); assert.equal(loaded.z.keep.hp, 1200);
  g.api.startSiege(); const salvage = g.state.salvage;
  assert.equal(g.api.repairKeep(100).reason, 'Preparation only'); assert.equal(g.api.keepRepair().available, false); assert.deepEqual([g.state.salvage, keep.hp], [salvage, 1200]);
  win(g); assert.equal(g.api.repairKeep(100).ok, false);
  g.api.continue(); assert.equal(g.z.keep.hp, 1200, 'victory repairs nothing'); assert.equal(g.z.keep.door.hp, g.z.keep.door.maxHp);
});
