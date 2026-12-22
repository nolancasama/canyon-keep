import test from 'node:test';
import assert from 'node:assert/strict';
import { CONFIG } from '../src/config.js';
import { graph, flow } from '../src/sim/zombie/graph.js';
import { zombieGameAt, place, line, quietSiege, zombie, tile, position } from './zombie-helpers.js';

const C = CONFIG.zombie.charge;
const near = (a, b, eps = 1e-3) => Math.abs(a - b) <= eps;
const charges = g => g.z.structures.filter(s => s.type === 'charge');
const massTotal = g => Object.values(g.z.corpses).reduce((sum, m) => sum + m, 0);
// A stationary, very tough zombie: it measures damage without dying.
const dummy = (g, x, y, extra = {}) => zombie(g, x, y, { speed: 0, hp: 1e6, maxHp: 1e6, ...extra });
// Holds the siege open: a distant, invulnerable zombie with nowhere to go.
const keepAlive = g => dummy(g, 1, 1, { hp: 1e9, maxHp: 1e9 });

function armed(g, x, y, config = {}) {
  const charge = place(g, 'charge', x, y);
  if (Object.keys(config).length) assert.equal(g.api.configureCharge(charge.id, config).ok, true);
  return charge;
}

test('charges: live placement on open ground costs 70 salvage and blocks nothing, even during a horde', () => {
  const g = zombieGameAt(6), salvage = g.state.salvage;
  const charge = armed(g, 50, 50);
  assert.equal(g.state.salvage, salvage - 70);
  assert.deepEqual([charge.mode, charge.threshold, charge.state], ['proximity', C.maxThreshold, 'armed']);
  const nav = graph(g.state);
  assert.equal(nav.walk[tile(50, 50)], 1, 'zombies and archers walk over it');
  assert.equal(nav.walls[tile(50, 50)], null); assert.equal(nav.decks[tile(50, 50)], null);
  place(g, 'wall', 52, 50);
  assert.equal(g.api.place('charge', 52, 50).ok, false, 'not on another piece');
  place(g, 'ditch', 54, 50);
  assert.equal(g.api.place('charge', 54, 50).ok, false, 'one piece per tile: not in a ditch');
  assert.equal(g.api.repairPrice(50, 50), null, 'nothing to repair');
  assert.equal(g.api.demolish(50, 50).refund, Math.floor(70 * CONFIG.zombie.refunds.earlier), 'completed structures refund 75%');
  quietSiege(g);
  assert.equal(g.api.place('charge', 50, 50).ok, true, 'construction remains available during a horde');
});

test('charges: proximity fires only after the threshold holds for the confirmation interval', () => {
  const g = zombieGameAt(6), charge = armed(g, 50, 50, { threshold: 5 });
  quietSiege(g); keepAlive(g);
  const crowd = Array.from({ length: 5 }, (_, i) => dummy(g, 49 + i % 3, 49 + Math.floor(i / 3)));
  g.api.step(1 / 60);
  assert.equal(charge.detected, 5); assert.equal(charge.state, 'triggering');
  // A one-tick spike: the crowd leaves before the 0.3 s confirmation.
  for (const z of crowd) position(z, 20, 50);
  g.api.step(0.5);
  assert.equal(charge.state, 'armed', 'the count dropped, so the trigger resets');
  assert.equal(charge.detected, 0); assert.ok(charge.triggerTime === 0);
  for (const [i, z] of crowd.entries()) position(z, 49 + i % 3, 49 + Math.floor(i / 3));
  g.api.step(0.2);
  assert.equal(charge.state, 'triggering', 'still confirming at 0.2 s');
  g.api.step(0.15);
  assert.equal(charge.state, 'detonated'); assert.equal(charges(g).length, 0, 'spent and removed');
  assert.equal(g.z.blasts.length, 1);
});

test('charges: manual mode never fires itself; manual detonation also overrides proximity mode', () => {
  const g = zombieGameAt(6);
  const manual = armed(g, 50, 50, { mode: 'manual', threshold: 5 }), proximity = armed(g, 20, 50, { threshold: 30 });
  quietSiege(g); keepAlive(g);
  for (let i = 0; i < 10; i++) dummy(g, 49 + i % 3, 49 + Math.floor(i / 3) % 3);
  for (let i = 0; i < 3; i++) dummy(g, 20, 49 + i);
  g.api.step(1);
  assert.equal(manual.state, 'armed'); assert.equal(manual.detected, 10, '10 / 5 shown, but it waits for the player');
  assert.equal(proximity.state, 'armed'); assert.equal(proximity.detected, 3);
  assert.equal(g.api.detonate(proximity.id).ok, true, 'never forced to wait for the threshold (the generic Detonate [X] path)');
  assert.equal(g.api.detonateCharge(manual.id).ok, true);
  assert.equal(g.api.detonateCharge(manual.id).ok, false, 'no duplicate detonation');
  assert.equal(g.api.configureCharge(manual.id, { threshold: 8 }).ok, false, 'a spent charge has no settings');
  assert.equal(g.z.blasts.length, 2);
});

test('charges: configuration is validated in live play, calm detonation works, and configuration resets a pending trigger', () => {
  const g = zombieGameAt(6), charge = armed(g, 50, 50);
  assert.equal(g.api.configureCharge(charge.id, { threshold: 4 }).ok, false);
  assert.equal(g.api.configureCharge(charge.id, { threshold: 31 }).ok, false);
  assert.equal(g.api.configureCharge(charge.id, { threshold: 7.5 }).ok, false);
  assert.equal(g.api.configureCharge(charge.id, { mode: 'remote' }).ok, false);
  assert.deepEqual(g.api.configureCharge(charge.id, { mode: 'manual', threshold: 30 }), { ok: true, mode: 'manual', threshold: 30 });
  const calm = armed(g, 20, 50, { mode: 'manual' });
  assert.equal(g.api.detonateCharge(calm.id).ok, true, 'detonation is available between hordes');
  assert.equal(calm.state, 'detonated');
  assert.equal(g.api.configureCharge(charge.id, { mode: 'proximity', threshold: 5 }).ok, true);
  quietSiege(g); keepAlive(g);
  for (let i = 0; i < 6; i++) dummy(g, 50, 48 + i % 4);
  g.api.step(1 / 60);
  assert.equal(charge.state, 'triggering');
  assert.equal(g.api.configureCharge(charge.id, { mode: 'manual' }).ok, true);
  assert.equal(charge.state, 'armed'); g.api.step(1);
  assert.equal(charge.state, 'armed', 'switching to manual cancels the pending proximity trigger');
});

test('charges: damage falls off linearly with distance, hits every layer, and shoves survivors', () => {
  const g = zombieGameAt(6), charge = armed(g, 50, 50, { mode: 'manual' });
  quietSiege(g); keepAlive(g);
  const at0 = dummy(g, 50, 50), at1 = dummy(g, 51, 50), at2 = dummy(g, 50, 52), at3 = dummy(g, 53, 50);
  const before = { x: at1.x, y: at1.y };
  g.api.detonateCharge(charge.id);
  assert.ok(near(1e6 - at0.hp, C.unitDamage), 'full damage at the centre');
  assert.ok(near(1e6 - at1.hp, C.unitDamage * (1 - 1 / C.blastRadius)));
  assert.ok(near(1e6 - at2.hp, C.unitDamage * (1 - 2 / C.blastRadius)));
  assert.equal(at3.hp, 1e6, 'nothing beyond the blast radius');
  assert.ok(at1.x > before.x && at1.x < 52, 'pushed outward but kept inside its tile');
});

test('charges: friendly fire kills nearby archers and wounds those further out', () => {
  const g = zombieGameAt(6), charge = armed(g, 50, 50, { mode: 'manual' });
  const [a, b] = g.z.archers;
  assert.equal(g.api.post(a.id, 51, 50).ok, true); assert.equal(g.api.post(b.id, 52, 50).ok, true);
  quietSiege(g); keepAlive(g);
  g.api.detonateCharge(charge.id);
  assert.equal(a.hp, 0, '90 damage at one tile kills an archer');
  assert.ok(near(b.hp, CONFIG.zombie.archerHp - C.unitDamage * (1 - 2 / C.blastRadius)), 'wounded at two tiles');
  assert.equal(g.z.archerMass, 1, 'the fallen archer is buried, not recovered');
});

test('charges: structures take resisted damage; the keep and its door are immune', () => {
  const g = zombieGameAt(6);
  const wall = place(g, 'wall', 50, 49), high = place(g, 'highwall', 52, 49), half = place(g, 'halfwall', 50, 51), ditch = place(g, 'ditch', 49, 50);
  const charge = armed(g, 50, 50, { mode: 'manual' });
  const door = CONFIG.zombie.keepDoor, nearKeep = armed(g, door.x + 1, door.y + 1, { mode: 'manual' });
  quietSiege(g); keepAlive(g);
  g.api.detonateCharge(charge.id);
  const f1 = 1 - 1 / C.blastRadius, fHigh = 1 - Math.hypot(2, 1) / C.blastRadius;
  assert.ok(near(wall.hp, 150 - C.structureDamage * f1));
  assert.ok(near(high.hp, 270 - C.structureDamage * fHigh * C.resistance.highwall), 'high walls resist');
  assert.equal(half.destroyed, true, '60 HP half wall at one tile is blown apart');
  assert.equal(graph(g.state).halfwalls[tile(50, 51)], null);
  assert.equal(ditch.destroyed, false, 'a ditch is a hole: nothing to blow up'); assert.equal(ditch.hp, ditch.maxHp);
  const keepHp = g.z.keep.hp, doorHp = g.z.keep.door.hp;
  g.api.detonateCharge(nearKeep.id);
  assert.equal(g.z.keep.hp, keepHp); assert.equal(g.z.keep.door.hp, doorHp);
});

test('charges: a blast that destroys a weakened wall opens the ground, drops its defenders and brings down an anchored bridge', () => {
  const g = zombieGameAt(7);
  line(g, 'wall', 44, 40, 44, 42); line(g, 'wall', 48, 40, 48, 42);
  assert.equal(g.api.placeBridge(44, 41, 48, 41).ok, true);
  const anchor = g.z.structures.find(s => s.x === 44 && s.y === 41);
  const charge = armed(g, 43, 41, { mode: 'manual' });
  quietSiege(g); keepAlive(g);
  const [a] = g.z.archers; position(a, 46, 41, 1);
  anchor.hp = 50;
  const revision = g.z.structureRevision;
  g.api.detonateCharge(charge.id);
  assert.equal(anchor.destroyed, true);
  assert.ok(g.z.structureRevision > revision);
  const nav = graph(g.state);
  assert.equal(nav.walls[tile(44, 41)], null); assert.equal(nav.walk[tile(44, 41)], 1, 'a passable breach');
  assert.ok(Number.isFinite(flow(g.state).dist[tile(43, 41)]));
  assert.ok(g.z.structures.filter(s => s.type === 'bridge').every(s => s.destroyed), 'the span falls with its anchor');
  assert.equal(a.layer, 0, 'the archer on the bridge fell to the ground');
});

test('charges: a charge caught in another blast goes off once, on the next tick', () => {
  const g = zombieGameAt(6), first = armed(g, 50, 50, { mode: 'manual' }), second = armed(g, 52, 50, { mode: 'manual' });
  quietSiege(g); keepAlive(g);
  const victims = Array.from({ length: 4 }, (_, i) => zombie(g, 51, 49 + i % 3, { speed: 0 }));
  g.api.detonateCharge(first.id);
  assert.equal(second.state, 'armed'); assert.equal(second.chain, true);
  g.api.step(1 / 60);
  assert.equal(second.state, 'detonated'); assert.equal(g.z.blasts.length, 2);
  assert.equal(g.z.killed, victims.length, 'each zombie killed and counted once');
  g.api.step(1);
  assert.equal(g.z.blasts.length, 2, 'no repeat');
});

test('corpse mass: blast kills leave fractional remains, centre least, rim most', () => {
  const g = zombieGameAt(6), charge = armed(g, 50, 50, { mode: 'manual' });
  quietSiege(g); keepAlive(g);
  zombie(g, 50, 50, { speed: 0 }); zombie(g, 50, 52, { speed: 0, hp: 10 });
  g.api.detonateCharge(charge.id);
  assert.equal(g.z.killed, 2);
  assert.ok(near(g.z.corpses[tile(50, 50)], C.massCentre), 'centre: 0.15 of a body');
  assert.ok(near(g.z.corpses[tile(50, 52)], C.massCentre + (C.massEdge - C.massCentre) * 2 / C.blastRadius));
  assert.ok(massTotal(g) < 1, 'two zombies, under one corpse-equivalent');
});

test('corpse mass: a blast scatters existing piles with falloff and accounts every bit of mass', () => {
  const g = zombieGameAt(6);
  place(g, 'wall', 45, 45);
  const charge = armed(g, 46, 46, { mode: 'manual' });
  quietSiege(g); keepAlive(g);
  g.z.corpses[tile(45, 46)] = 16; g.z.corpses[tile(46, 46)] = 4; g.z.corpses[tile(60, 60)] = 7;
  g.z.rampRevision++;
  assert.ok(graph(g.state).ramps.some(r => r.ground === tile(45, 46)), 'a corpse ramp leans on the wall');
  const before = massTotal(g);
  g.api.detonateCharge(charge.id);
  const f1 = 1 - 1 / C.blastRadius;
  assert.ok(near(g.z.corpses[tile(45, 46)], 16 * (1 - C.pileStrip * f1)));
  assert.ok(near(g.z.corpses[tile(46, 46)], 4 * (1 - C.pileStrip)), 'centre loses the most');
  assert.equal(g.z.corpses[tile(60, 60)], 7, 'far piles untouched');
  assert.ok(near(before - massTotal(g), g.z.corpseLost), 'what is gone is exactly what is counted lost');
  assert.ok(!graph(g.state).ramps.some(r => r.ground === tile(45, 46)), 'the ramp is knocked below climbing height');
  assert.ok(g.z.structures.find(s => s.x === 45 && s.y === 45).hp < 150, 'but the wall beside it is damaged too');
});
