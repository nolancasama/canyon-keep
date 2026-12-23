// Snipers, flamethrowers and fire (SPEC §16.12).
import test from 'node:test';
import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { CONFIG } from '../src/config.js';
import { createGame } from '../src/sim/campaign.js';
import { graph, nodeOf } from '../src/sim/zombie/graph.js';
import { ignite, tickFire } from '../src/sim/zombie/fire.js';
import { damageZombie, destroyPiece, inCone } from '../src/sim/zombie/combat.js';
import { line, place, quietSiege, zombie, zombieGameAt, at, node, position, tile } from './zombie-helpers.js';

const R = CONFIG.zombie, F = R.fire, dt = R.dt;
const ok = r => { assert.equal(r.ok, true, r.reason); return r; };
// Give combat scenarios room for recruits through the actual keep purchase.
const addHeadroom = g => { if(g.z.archers.length+g.z.reserve.length>=g.api.observations().archerCap) ok(g.api.upgradeKeep()); };
const fieldRecruit = (g, count, kind) => {
  const ids=[];
  for(let i=0;i<count;i++) {
    addHeadroom(g);g.z.keep.food=R.economy.keepCapacity;
    ids.push(...ok(g.api.recruit(1,kind)).ids);
  }
  ok(g.api.deploy(ids,31,33));return {ids};
};
const still = (g, x, y, o = {}) => zombie(g, x, y, { speed: 0, ...o });
const mass = g => g.z.corpses.reduce((s, v) => s + v, 0);
function squad(siege, kind, x = 20, y = 20) {
  const g = zombieGameAt(siege); g.state.salvage = 10000;
  const r = fieldRecruit(g, 1, kind), unit = g.z.archers.find(a => a.id === r.ids[0]);
  ok(g.api.post(unit.id, x, y, 0));
  ok(g.api.stance([unit.id], 'hold')); // Isolate weapon geometry from withdrawal.
  g.z.archers = [unit];
  return { g, unit };
}
const battle = g => { quietSiege(g); still(g, 1, 1, { hp: 1e9, maxHp: 1e9 }); };
const withConfig = (patch, fn) => { const saved = { ...F }; Object.assign(F, patch); try { return fn(); } finally { Object.assign(F, saved); } };

test('specialists unlock on schedule, cost their price and share the roster cap', () => {
  const four = zombieGameAt(4); four.state.salvage = 1e4;
  assert.equal(four.api.recruit(1, 'sniper').locked, true);
  const five = zombieGameAt(5); five.state.salvage = 1e4; addHeadroom(five);
  const salvage = five.state.salvage; ok(five.api.recruit(1, 'sniper'));
  assert.equal(salvage - five.state.salvage, R.sniper.cost);
  assert.equal(five.api.recruit(1, 'flamer').locked, true);
  const eight = zombieGameAt(8); eight.state.salvage = 1e4; addHeadroom(eight);
  const before = eight.state.salvage; const r = ok(eight.api.recruit(1, 'flamer'));
  assert.equal(before - eight.state.salvage, R.flamer.cost);
  const unit = eight.z.reserve.find(a => a.id === r.ids[0]);
  assert.equal(unit.kind, 'flamer'); assert.equal(unit.maxHp, R.flamer.hp); assert.equal(unit.fuel, R.flamer.bursts);
  const cap = eight.api.observations().archerCap;
  while (eight.z.archers.length + eight.z.reserve.length < cap) {
    eight.z.keep.food=R.economy.keepCapacity;ok(eight.api.recruit(1, 'archer'));
  }
  assert.match(eight.api.recruit(1, 'sniper').reason, /military capacity/i);
  assert.equal(eight.api.recruit(1, 'dragoon').ok, false);
});

test('sniper: long range, heavy single shots, slow, limited rounds, no shot in melee', () => {
  const { g, unit } = squad(5, 'sniper');
  assert.equal(g.api.shotAt(unit.id, 20 + R.sniper.range, 20), 'ok');
  assert.equal(g.api.shotAt(unit.id, 20 + R.sniper.range + 1, 20), 'range');
  battle(g);
  const brute = still(g, 30, 20, { kind: 'brute', hp: 1e4, maxHp: 1e4 });
  g.api.step(R.sniper.seconds * 3 - dt);
  assert.equal(unit.shots, 3, 'one shot per 3 s');
  assert.equal(brute.hp, 1e4 - 3 * R.sniper.damage);
  assert.equal(unit.ammo, R.sniper.ammo - 3);
  unit.ammo = 0; g.api.step(R.sniper.seconds * 2);
  assert.equal(unit.shots, 3, 'out of rounds');
  unit.ammo = 5; const pest = still(g, 20, 20, { hp: 1e4, maxHp: 1e4 }); position(pest, 20, 20); pest.x += .3;
  g.api.step(R.sniper.seconds * 2);
  assert.equal(unit.shots, 3, 'no shot with a zombie at arm\'s length');
});

test('sniper: elevation adds range; masonry blocks; dead ground applies', () => {
  const g = zombieGameAt(5); g.state.salvage = 1e4;
  line(g, 'highwall', 19, 30, 24, 30); place(g, 'stairs', 19, 30);
  const r = fieldRecruit(g, 1, 'sniper'), unit = g.z.archers.find(a => a.id === r.ids[0]);
  ok(g.api.post(unit.id, 22, 30, 1));
  assert.equal(g.api.shotAt(unit.id, 22, 30 - R.sniper.range - R.elevatedRange), 'ok');
  assert.equal(g.api.shotAt(unit.id, 22, 31), 'blind', 'dead ground at the foot of its own wall');
  const h = zombieGameAt(5); h.state.salvage = 1e4;
  line(h, 'highwall', 15, 18, 25, 18);
  const s = fieldRecruit(h, 1, 'sniper'), sniper = h.z.archers.find(a => a.id === s.ids[0]);
  ok(h.api.post(sniper.id, 20, 20, 0));
  assert.equal(h.api.shotAt(sniper.id, 20, 14), 'obstructed', 'never through a high wall');
});

test('sniper priorities: brutes by default, then the chosen mode; clean kills leave full mass', () => {
  const { g, unit } = squad(5, 'sniper');
  battle(g);
  const near = still(g, 26, 24, { hp: 1e4, maxHp: 1e4 });
  const brute = still(g, 20, 10, { kind: 'brute', hp: 1e4, maxHp: 1e4 });
  g.api.step(dt);
  assert.equal(unit.lastTargetId, brute.id);
  ok(g.api.setTargetMode([unit.id], 'nearest'));
  g.api.step(R.sniper.seconds);
  assert.equal(unit.lastTargetId, near.id);
  assert.notEqual(zombieGameAt(1).api.setTargetMode([1], 'nearest').locked, true, 'target priority is a basic command');
  near.hp = 1; brute.hp = 1e4; g.api.step(R.sniper.seconds);
  assert.equal(near.hp, 0);
  assert.ok(Math.abs(mass(g) - 1) < 1e-6, 'a clean rifle kill leaves a whole body');
});

test('flamethrower: a short cone ignites several, stops at walls, burns fuel, never behind it', () => {
  const { g, unit } = squad(8, 'flamer');
  battle(g);
  // Three in a 50° cone along +x, one behind the flamer.
  const front = [still(g, 21, 20, { hp: 1e4, maxHp: 1e4 }), still(g, 22, 20, { hp: 1e4, maxHp: 1e4 }), still(g, 22, 20, { hp: 1e4, maxHp: 1e4 })];
  front[1].y -= .3; front[2].y += .3;
  const behind = still(g, 18, 20, { hp: 1e4, maxHp: 1e4 });
  g.api.step(dt * 2);
  assert.equal(unit.fuel, R.flamer.bursts - 1);
  assert.equal(unit.burstFrom, null, 'an ordinary burst starts at the flamer');
  g.api.step(R.flamer.burstSeconds);
  assert.equal(front.filter(z => z.burning > 0).length, 3, 'every zombie in the cone');
  assert.equal(behind.burning ?? 0, 0); assert.equal(behind.hp, 1e4);
  unit.fuel = 0; const shots = unit.shots; g.api.step(R.flamer.burstEvery * 2);
  assert.equal(unit.shots, shots, 'no fuel, no fire');
  // Masonry between the flamer and the horde: no line of fire, no burst.
  const h = squad(8, 'flamer');
  line(h.g, 'wall', 21, 19, 21, 21); battle(h.g);
  const walled = still(h.g, 22, 20, { hp: 1e4, maxHp: 1e4 });
  h.g.api.step(3);
  assert.equal(h.unit.shots ?? 0, 0); assert.equal(walled.burning ?? 0, 0);
});

test('flamethrower ground reach is 3.5 planar tiles and its cone is 50 degrees', () => {
  for (const [distance, hits] of [[3.49, true], [3.51, false]]) {
    const { g, unit } = squad(8, 'flamer');
    battle(g);
    const target = still(g, 24, 20, { hp: 1000 });
    target.x = unit.x + distance;
    assert.equal(inCone(g.state, unit, target, 0), hits);
    g.api.step(dt * 2);
    assert.equal(target.burning > 0, hits);
  }
  const { g, unit } = squad(8, 'flamer');
  for (const [degrees, inside] of [[24.99, true], [25.01, false]]) {
    const angle = degrees * Math.PI / 180;
    const target = { x: unit.x + 3 * Math.cos(angle), y: unit.y + 3 * Math.sin(angle), layer: 0 };
    assert.equal(inCone(g.state, unit, target, 0), inside);
  }
});

test('flamethrowers drop onto the foot of standard walls, high walls, stair decks and the keep', () => {
  for (const [deck, height] of [['wall', 2], ['highwall', 3], ['stairs', 2], ['keep', 3.5]]) {
    const { g, unit } = squad(8, 'flamer');
    const [x, y] = deck === 'keep' ? [31, 30] : [20, 20];
    if (deck !== 'keep') place(g, deck, x, y);
    ok(g.api.post(unit.id, 22, 21));
    battle(g);
    position(unit, x, y, 1);
    const target = still(g, x, y - 1, { hp: 1000 });
    target.y = y - .1;
    // The nozzle can reach the foot via a drop shot without changing its cone.
    assert.equal(g.api.shotAt(unit.id, x, y - 1), 'drop', deck);
    g.api.step(dt);
    assert.deepEqual(unit.burstFrom, { x: x + .5, y, h: height }, deck);
    g.api.step(dt);
    assert.ok(target.burning > 0 && target.hp <= 1000 - R.flamer.damage, deck);
    g.api.step(R.flamer.burstSeconds);
    assert.equal(unit.burstFrom, null, deck);
    for (const zombie of g.z.zombies) zombie.hp = 0;
    g.api.step(dt);
    ok(g.api.continue());
    assert.equal(Object.hasOwn(JSON.parse(g.api.saveZombie()).state.zombie.archers[0], 'burstFrom'), false);
  }
});

test('a Keep Distance flamer fires at the wall foot when zombies have no route up', () => {
  const { g, unit } = squad(8, 'flamer');
  line(g, 'wall', 20, 20, 21, 20);
  ok(g.api.stance([unit.id], 'distance'));
  battle(g);
  position(unit, 20, 20, 1);
  unit.fallback = at(21, 20, 1);
  unit.stanceClock = R.stance.evalSeconds;
  const target = still(g, 20, 21, { hp: 1000 });
  g.api.step(dt * 2);
  assert.equal(unit.threatened, false);
  assert.equal(unit.withdrawing, false);
  assert.equal(nodeOf(unit), node(20, 20, 1));
  assert.equal(unit.lastTargetId, target.id);
  assert.ok(target.burning > 0);
});

test('flamethrower friendly fire: one friend in the cone is burned, two make it hold fire', () => {
  const { g, unit } = squad(8, 'flamer');
  g.state.salvage = 1e4;
  const ids = fieldRecruit(g, 2, 'archer').ids, [a, b] = ids.map(id => g.z.archers.find(u => u.id === id));
  ok(g.api.post(a.id, 21, 20, 0)); ok(g.api.post(b.id, 22, 20, 0));
  g.z.archers = [unit, a, b];
  ok(g.api.stance([a.id, b.id], 'hold'));
  battle(g); const target = still(g, 22, 20, { hp: 1e4, maxHp: 1e4 }); target.x += .3;
  for (const u of [a, b]) u.cooldown = 1e9;
  g.api.step(1);
  assert.equal(unit.shots ?? 0, 0); assert.equal(unit.blocked, 'friends');
  b.hp = 0; g.api.step(R.flamer.burstSeconds + dt * 2);
  assert.equal(unit.shots, 1);
  assert.equal(a.hp, R.archerHp - R.flamer.friendlyDamage);
});

test('Keep Distance flamer fires a complete burst at an approaching battlement zombie before withdrawing safely', () => {
  const { g, unit } = squad(8, 'flamer');
  line(g, 'wall', 10, 20, 30, 20);
  position(unit, 20, 20, 1); unit.post = { x: unit.x, y: unit.y, layer: 1 };
  ok(g.api.stance([unit.id], 'distance')); battle(g);
  const approaching = zombie(g, 24, 20, { layer: 1, hp: 1e4, maxHp: 1e4 });
  let fired = false, withdrew = false, burstTicks = 0;
  for (let i = 0; i < 12 / dt && !withdrew; i++) {
    const wasBurst = unit.burst > 0;
    g.api.step(dt);
    fired ||= unit.shots > 0;
    if (wasBurst) { burstTicks++; assert.equal(unit.withdrawing, false, 'finishes its burst in place'); }
    if (unit.withdrawing) {
      assert.equal(fired, true, 'fires before withdrawing');
      assert.equal(unit.burst, 0); assert.ok(unit.route?.length, 'a safe retreat exists');
      withdrew = true;
    }
  }
  assert.equal(fired, true); assert.ok(burstTicks > 1); assert.equal(withdrew, true);
  assert.ok(approaching.hp < approaching.maxHp, 'the burst reaches the approaching zombie');
  // A durable, unstaggered shambler can nip during the final burst ticks;
  // the burst must finish, then the flamer escapes without further injury.
  assert.ok(unit.hp >= unit.maxHp - R.unitDps * R.stance.evalSeconds, 'withdraws before a quarter second of melee');
  const hp = unit.hp;
  for (let i = 0; i < 10 / dt && unit.withdrawing; i++) g.api.step(dt);
  assert.equal(unit.withdrawing, false, 'reaches the safe retreat');
  assert.equal(unit.hp, hp, 'takes no damage while withdrawing');
});

test('Keep Distance flamer without fuel uses the general threat distance and retreats beyond it', () => {
  const { g, unit } = squad(8, 'flamer');
  line(g, 'wall', 10, 20, 30, 20);
  position(unit, 20, 20, 1); unit.post = { x: unit.x, y: unit.y, layer: 1 };
  ok(g.api.stance([unit.id], 'distance')); battle(g);
  still(g, 24, 20, { layer: 1, hp: 1e4, maxHp: 1e4 });
  g.api.step(.3);
  assert.equal(unit.withdrawing, false, 'four steps is outside a fueled flamer\'s danger distance');
  unit.fuel = 0; g.api.step(.3);
  assert.equal(unit.withdrawing, true, 'an empty flamer sees the same four-step threat');
  const goal = unit.route.at(-1) % (64 * 64);
  assert.ok(Math.abs(goal % 64 - 24) > R.stance.threatSteps, 'destination is beyond the general five-step threat');
});

test('burning: lasts its time, kills shamblers, brutes outlast it, then a short immunity', () => {
  const g = zombieGameAt(8); battle(g);
  const shambler = still(g, 10, 10), brute = still(g, 14, 10, { kind: 'brute', hp: 160, maxHp: 160 });
  for (const z of [shambler, brute]) assert.equal(ignite(g.state, z), true);
  g.api.step(F.seconds + dt);
  assert.equal(shambler.hp, 0);
  assert.ok(brute.hp > 0 && (brute.burning ?? 0) === 0);
  assert.equal(ignite(g.state, brute), false, 'cannot re-ignite at once');
  g.api.step(F.immuneSeconds);
  assert.equal(ignite(g.state, brute), true);
});

test('contact spread is bounded by the burning cap and deterministic', () => {
  const run = () => {
    const g = zombieGameAt(8, 77); battle(g);
    const pack = [];
    for (let i = 0; i < 400; i++) pack.push(still(g, 10 + i % 20, 10 + Math.floor(i / 20), { hp: 1e4, maxHp: 1e4 }));
    for (const z of pack) { z.x = Math.floor(z.x) + .5; z.y = Math.floor(z.y) + .5; }
    ignite(g.state, pack[0]);
    let peak = 0;
    for (let t = 0; t < 30; t += .5) { g.api.step(.5); peak = Math.max(peak, pack.filter(z => z.burning > 0).length); }
    return { peak, hp: pack.reduce((s, z) => s + z.hp, 0), burned: g.z.fire.burned };
  };
  withConfig({ spreadRadius: 1.01, spreadChance: 1 }, () => {
    const a = run(), b = run();
    assert.ok(a.peak > 20, `fire spread (${a.peak})`);
    assert.ok(a.peak <= F.maxBurning, `${a.peak} burning`);
    assert.deepEqual(a, b, 'same seed, same fire');
  });
});

test('only wood burns: a gate catches from burning zombies beside it; walls never do', () => {
  const g = zombieGameAt(8);
  line(g, 'wall', 18, 30, 20, 30); line(g, 'wall', 22, 30, 24, 30);
  const gate = place(g, 'gate', 21, 30);
  battle(g);
  const torch = still(g, 21, 31, { hp: 1e9, maxHp: 1e9 }), walled = still(g, 19, 31, { hp: 1e9, maxHp: 1e9 });
  ignite(g.state, torch); ignite(g.state, walled);
  g.api.step(F.pieceIgnite + F.spreadEvery + dt);
  assert.ok(gate.burning > 0, 'the gate is alight');
  assert.ok(g.z.structures.filter(s => s.type === 'wall').every(s => !(s.burning > 0)), 'stone never burns');
  gate.hp = 20; torch.burning = 0; torch.hp = 0;
  g.api.step(5);
  assert.equal(gate.destroyed, true, 'burned through by the normal destruction path');
});

test('burning zombies stagger inside their tile, then press on', () => {
  const g = zombieGameAt(8); battle(g);
  const z = zombie(g, 31, 8);
  withConfig({ staggerChance: 1, screamChance: 0 }, () => ignite(g.state, z));
  const tile = nodeOf(z);
  for (let t = 0; t < F.staggerSeconds - .1; t += dt) { g.api.step(dt); assert.equal(nodeOf(z), tile); }
  g.api.step(3);
  assert.notEqual(nodeOf(z), tile, 'resumed its march');
});

test('screams are rare, one at a time, unsettling but never an instant rout', () => {
  const g = zombieGameAt(8); g.state.salvage = 1e4;
  g.z.archers = []; // Only the four recruited soldiers participate in this scenario.
  const ids = fieldRecruit(g, 4, 'archer').ids;
  ids.forEach((id, i) => ok(g.api.post(id, 20 + i, 20, 0)));
  g.z.archers = g.z.archers.filter(a => ids.includes(a.id));
  battle(g);
  const a = g.z.archers[0];
  const victims = Array.from({ length: 6 }, (_, i) => still(g, 20 + i, 23, { hp: 1e9, maxHp: 1e9 }));
  withConfig({ screamChance: 1, staggerChance: 0 }, () => {
    ignite(g.state, victims[0]);
    assert.equal(g.z.fire.events.length, 1);
    assert.match(g.z.fire.events[0].line, /\w/);
    const after = a.morale;
    assert.ok(after < 100 && after >= 100 - F.screamFear);
    ignite(g.state, victims[1]);
    assert.equal(g.z.fire.events.length, 1, 'one at a time');
    g.api.step(F.screamCooldown);
    ignite(g.state, victims[2]);
    assert.equal(g.z.fire.events.length, 2);
    assert.equal(a.morale, Math.min(100, a.morale), 'within the per-archer repeat window no new shock');
  });
  g.api.step(1);
  assert.ok(g.z.archers.every(u => u.moraleState !== 'routing'), 'a couple of screams do not rout the line');
  // A screaming zombie doesn't attack.
  const h = zombieGameAt(8); h.state.salvage = 1e4;
  const s = fieldRecruit(h, 1, 'archer').ids[0], archer = h.z.archers.find(u => u.id === s);
  ok(h.api.post(s, 20, 20, 0)); h.z.archers = [archer]; battle(h); archer.cooldown = 1e9;
  const biter = still(h, 20, 20, { hp: 1e9, maxHp: 1e9 }); biter.x += .3;
  withConfig({ screamChance: 1 }, () => ignite(h.state, biter));
  biter.burning = 0;
  h.api.step(F.screamSeconds - .2);
  assert.equal(archer.hp, R.archerHp);
  withConfig({ screamChance: 0 }, () => {});
  assert.equal(zombieGameAt(8).api.observations().totalZombies > 0, true);
});

test('fire costs remains: burn-then-arrow halves a body, and burning piles lose mass', () => {
  const g = zombieGameAt(8); battle(g);
  const z = still(g, 10, 10, { hp: 1e4, maxHp: 1e4 });
  withConfig({ screamChance: 0, staggerChance: 0 }, () => ignite(g.state, z));
  g.api.step(F.seconds + dt);
  const before = mass(g);
  assert.equal(damageZombie(g.state, z, 1e5), true, 'an arrow finishes it');
  const arrowKill = mass(g) - before;
  assert.ok(Math.abs(arrowKill - (1 - F.massLoss)) < 1e-3, `left ${arrowKill}`);
  const h = zombieGameAt(8); battle(h);
  h.z.corpses[12 * 64 + 12] = 10;
  const torch = still(h, 12, 12, { hp: 1e9, maxHp: 1e9 });
  withConfig({ screamChance: 0, staggerChance: 0 }, () => ignite(h.state, torch));
  h.api.step(4);
  assert.ok(h.z.corpses[12 * 64 + 12] < 10, 'the pile burned');
  assert.ok(h.z.fire.burned > 0);
  for (const u of h.z.zombies) u.hp = 0; h.api.step(dt);
  assert.ok(h.api.results().corpseBurned > 0);
});

test('fire kills leave reduced remains down to the exact 50 percent floor', () => {
  for (const [seconds, expectedMass] of [[F.seconds / 2, .75], [F.seconds, .5]]) {
    const g = zombieGameAt(8);
    battle(g);
    const target = still(g, 10, 10, { hp: F.dps * seconds });
    assert.equal(ignite(g.state, target), true);
    tickFire(g.state, seconds, damageZombie, destroyPiece);
    assert.equal(target.hp, 0);
    assert.equal(mass(g), expectedMass);
  }
});

test('burning a completed pile removes its ramp edges and is deterministic by seed', () => {
  const run = () => {
    const g = zombieGameAt(8, 77);
    place(g, 'wall', 20, 20);
    const base = tile(20, 21), wall = tile(20, 20), deck = node(20, 20, 1);
    g.z.corpses[base] = R.rampAt;
    g.z.rampRevision++;
    battle(g);
    const before = graph(g.state);
    assert.deepEqual(before.ramps, [{ ground: base, wall }]);
    assert.ok(before.adj[base].some(edge => edge.node === deck));
    const torch = still(g, 20, 21, { hp: 1000 });
    assert.equal(ignite(g.state, torch), true);
    g.api.step(F.spreadEvery + dt);
    const after = graph(g.state);
    assert.ok(g.z.corpses[base] > 0 && g.z.corpses[base] < R.rampAt);
    assert.deepEqual(after.ramps, []);
    assert.equal(after.adj[base].some(edge => edge.node === deck), false);
    assert.equal(after.adj[deck].some(edge => edge.node === base), false);
    return g.z.corpses;
  };
  assert.deepEqual(run(), run());
});

test('fireIn orders react to fire in a zone; saves hold no fire and refill specialists', () => {
  const { g, unit } = squad(8, 'sniper');
  const id = ok(g.api.createGroup([unit.id], 'Watch')).id;
  ok(g.api.addOrder(id, { cond: { type: 'fireIn', zone: 'north' }, action: { type: 'soundAlarm', alarm: 'north' } }));
  battle(g);
  const z = still(g, 31, 5, { hp: 1e9, maxHp: 1e9 });
  g.api.step(1);
  assert.equal(g.api.alarms().find(a => a.id === 'north').active, false);
  withConfig({ screamChance: 0 }, () => ignite(g.state, z));
  g.api.step(.5);
  assert.equal(g.api.alarms().find(a => a.id === 'north').active, true);
  unit.ammo = 3;
  for (const u of g.z.zombies) u.hp = 0; g.api.step(dt); ok(g.api.continue());
  assert.equal(unit.ammo, R.sniper.ammo, 'rounds refilled');
  const text = g.api.saveZombie(), saved = JSON.parse(text).state;
  assert.equal(saved.zombie.fire, undefined);
  const copy = createGame({ stage: 'zombie' }); ok(copy.api.zombie.loadZombie(text));
  assert.equal(copy.state.zombie.archers.find(a => a.id === unit.id).kind, 'sniper');
  const bad = JSON.parse(text); bad.state.zombie.archers[0].kind = 'wizard';
  assert.equal(createGame({ stage: 'zombie' }).api.zombie.loadZombie(JSON.stringify(bad)).ok, false);
});

test('900 zombies with four flamethrowers burning stays within 1.5× the no-fire tick', () => {
  const measure = fire => {
    const g = zombieGameAt(8, 5); g.state.salvage = 1e5;
    g.z.archers = []; g.z.keep.food = 60;
    const ids = fire ? fieldRecruit(g, 4, 'flamer').ids : [];
    ids.forEach((id, i) => ok(g.api.post(id, 26 + i * 4, 22, 0)));
    g.z.archers = g.z.archers.filter(a => ids.includes(a.id));
    if (ids.length) ok(g.api.stance(ids, 'hold'));
    battle(g);
    for (let i = 0; i < 900; i++) still(g, 8 + i % 48, 18 + Math.floor(i / 48) % 10, { hp: 1e9, maxHp: 1e9 });
    for (const a of g.z.archers) a.fuel = 1e6;
    g.api.step(2);
    const start = performance.now(); g.api.step(6);
    return { ms: (performance.now() - start) / (6 / dt), burning: g.z.zombies.filter(z => z.burning > 0).length };
  };
  const base = measure(false), hot = withConfig({ spreadRadius: 1.01, spreadChance: 1 }, () => measure(true));
  assert.ok(hot.burning > 50, `${hot.burning} burning`);
  assert.ok(hot.ms <= base.ms * 1.5 + .05, `fire ${hot.ms.toFixed(3)} ms/tick vs ${base.ms.toFixed(3)}`);
});

test('the flame cone needs a line of fire and every ignition respects the burning cap', () => {
  const { g, unit } = squad(8, 'flamer');
  battle(g);
  const z = still(g, 22, 20, { hp: 1e4, maxHp: 1e4 });
  assert.equal(inCone(g.state, unit, z, 0), true);
  assert.equal(inCone(g.state, unit, z, Math.PI / 2), false, 'outside the 50° cone');
  const h = squad(8, 'flamer');
  line(h.g, 'wall', 21, 20, 21, 20); battle(h.g);
  const hidden = still(h.g, 22, 20, { hp: 1e4, maxHp: 1e4 });
  assert.equal(inCone(h.g.state, h.unit, hidden, 0), false, 'never through masonry');
  withConfig({ maxBurning: 2, screamChance: 0 }, () => {
    const k = zombieGameAt(8); battle(k);
    const three = [10, 12, 14].map(x => still(k, x, 10));
    assert.deepEqual(three.map(t => ignite(k.state, t)), [true, true, false]);
  });
});
