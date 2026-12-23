// Explosive-charge defaults and adaptive scuttle connectors (SPEC §16.21).
import test from 'node:test';
import assert from 'node:assert/strict';
import { CONFIG } from '../src/config.js';
import { createGame } from '../src/sim/campaign.js';
import { graph, route, pieceHeight, breachCostOf, rampThreshold } from '../src/sim/zombie/graph.js';
import { zombieGameAt, place, line, quietSiege, zombie, tile, node, position } from './zombie-helpers.js';

const R = CONFIG.zombie, P = R.prices;
const ok = result => { assert.equal(result.ok, true, result.reason); return result; };
const at = (g, x, y) => g.z.structures.filter(s => s.x === x && s.y === y);
const keepAlive = g => zombie(g, 1, 1, { speed: 0, hp: 1e9, maxHp: 1e9 });

test('charges: new charges default to the maximum threshold; saved settings are kept', () => {
  const g = zombieGameAt(6), charge = place(g, 'charge', 50, 50);
  assert.equal(charge.threshold, R.charge.maxThreshold);
  assert.equal(charge.mode, 'proximity');
  ok(g.api.configureCharge(charge.id, { threshold: 12 }));
  const copy = createGame({ stage: 'zombie' });
  ok(copy.api.zombie.loadZombie(g.api.saveZombie()));
  assert.equal(copy.state.zombie.structures.find(s => s.type === 'charge').threshold, 12, 'a custom threshold survives a save');
  // A save written before this change (threshold 12 default) loads unchanged.
  const old = JSON.parse(g.api.saveZombie());
  old.state.zombie.structures.find(s => s.type === 'charge').threshold = 12;
  const legacy = createGame({ stage: 'zombie' });
  ok(legacy.api.zombie.loadZombie(JSON.stringify(old)));
  assert.equal(legacy.state.zombie.structures.find(s => s.type === 'charge').threshold, 12);
  assert.equal(R.charge.minThreshold, 5); assert.equal(R.charge.maxThreshold, 30);
});

test('connectors: catalog prices, HP and high-wall properties', () => {
  assert.deepEqual([P.connector, P.highconnector], [30, 48]);
  assert.deepEqual([R.pieceHp.connector, R.pieceHp.highconnector], [150, 270]);
  assert.equal(P.connector - P.wall, 20); assert.equal(P.highconnector - P.highwall, 20);
  assert.equal(pieceHeight({ type: 'connector' }), R.wallHeight);
  assert.equal(pieceHeight({ type: 'highconnector' }), R.highWallHeight);
  assert.equal(breachCostOf({ type: 'highconnector' }), breachCostOf({ type: 'highwall' }));
  assert.equal(R.charge.resistance.highconnector, R.charge.resistance.highwall);
});

test('connectors: a standard wall converts in place, keeping health, investment and its age', () => {
  const g = zombieGameAt(6), wall = place(g, 'wall', 30, 35);
  wall.hp = wall.maxHp / 2;
  g.state.siegeIndex++;
  const salvage = g.state.salvage, preview = g.api.preview('connector', 30, 35);
  assert.deepEqual([preview.ok, preview.cost, preview.type, preview.from, preview.height], [true, 20, 'connector', 'wall', R.wallHeight]);
  const result = ok(g.api.place('connector', 30, 35));
  assert.equal(result.id, wall.id, 'the same piece, not a new one');
  assert.equal(g.state.salvage, salvage - 20);
  assert.deepEqual(at(g, 30, 35), [wall], 'no overlapping structures');
  assert.deepEqual([wall.type, wall.maxHp, wall.hp, wall.cost], ['connector', 150, 75, P.connector]);
  assert.deepEqual(wall.invest, [{ prep: 6, salvage: P.wall }, { prep: 7, salvage: 20 }], 'old investment keeps its age');
  assert.equal(g.api.refundOf(30, 35).refund, Math.floor((P.wall + 20) * .5 * R.refunds.earlier));
});

test('connectors: a high wall becomes a high connector with the high wall’s height, breach cost and ramp', () => {
  const g = zombieGameAt(6), wall = place(g, 'highwall', 30, 35);
  wall.hp = wall.maxHp * .8;
  const salvage = g.state.salvage, preview = g.api.preview('connector', 30, 35);
  assert.deepEqual([preview.ok, preview.cost, preview.type, preview.height], [true, 20, 'highconnector', R.highWallHeight]);
  ok(g.api.place('connector', 30, 35));
  assert.equal(g.state.salvage, salvage - 20);
  assert.deepEqual([wall.type, wall.maxHp, wall.cost], ['highconnector', 270, P.highconnector]);
  assert.ok(Math.abs(wall.hp - 270 * .8) < 1e-9, 'health percentage kept');
  const nav = graph(g.state);
  assert.equal(nav.deckHeight[tile(30, 35)], R.highWallHeight);
  assert.equal(rampThreshold(nav, tile(30, 35)), R.rampAtHigh, 'climbing needs a high-wall pile');
  assert.equal(nav.walls[tile(30, 35)], wall); assert.equal(nav.walk[tile(30, 35)], 0);
});

test('connectors: one drag converts standard and high walls and builds on open ground; undo/redo is exact', () => {
  const g = zombieGameAt(6);
  line(g, 'wall', 18, 14, 20, 14); line(g, 'highwall', 21, 14, 23, 14);
  const salvage = g.state.salvage, before = JSON.stringify(g.z.structures);
  const preview = g.api.previewLine('connector', 18, 14, 24, 14);
  assert.deepEqual(preview.tiles.map(t => t.type), ['connector', 'connector', 'connector', 'highconnector', 'highconnector', 'highconnector', 'connector']);
  assert.equal(preview.cost, 6 * 20 + P.connector);
  ok(g.api.placeLine('connector', 18, 14, 24, 14));
  assert.equal(g.state.salvage, salvage - preview.cost);
  for (let x = 18; x <= 24; x++) assert.equal(at(g, x, 14).length, 1, `one piece at ${x}`);
  assert.deepEqual(g.z.structures.filter(s => s.y === 14).map(s => s.type).sort(),
    ['connector', 'connector', 'connector', 'connector', 'highconnector', 'highconnector', 'highconnector']);
  ok(g.api.undo());
  assert.equal(g.state.salvage, salvage); assert.equal(JSON.stringify(g.z.structures), before, 'undo restores the walls');
  ok(g.api.redo());
  assert.equal(g.state.salvage, salvage - preview.cost);
  ok(g.api.undo()); ok(g.api.redo()); ok(g.api.undo());
  assert.equal(g.state.salvage, salvage, 'no salvage created by repeated undo/redo');
});

test('connectors: demolition after conversion never returns more than was paid', () => {
  const g = zombieGameAt(6), start = g.state.salvage;
  place(g, 'highwall', 30, 35);
  ok(g.api.place('connector', 30, 35));
  ok(g.api.demolish(30, 35));
  assert.ok(g.state.salvage < start, 'completed work refunds 75%, never more than was paid');
  // Repair a damaged converted connector, then demolish: the repair returns its own payment only.
  place(g, 'wall', 31, 35); ok(g.api.place('connector', 31, 35));
  const c = at(g, 31, 35)[0], spent = start - g.state.salvage; c.hp = c.maxHp / 2;
  const damaged = g.api.refundOf(31, 35).refund, repair = ok(g.api.repair(31, 35));
  assert.equal(g.api.refundOf(31, 35).refund, Math.floor(at(g, 31, 35)[0].invest.reduce((a, i) => a + i.salvage, 0) * R.refunds.earlier));
  assert.ok(repair.cost > 0 && damaged < g.api.refundOf(31, 35).refund);
  assert.ok(damaged <= spent);
});

test('connectors: refusals — locked, ruins, rubble, gates, stairs, spans and explicit high pieces', () => {
  const locked = zombieGameAt(5, 123, { keepLevel: 2 }); place(locked, 'highwall', 30, 35);
  assert.equal(locked.api.place('connector', 30, 35).locked, true);
  assert.equal(locked.api.place('highconnector', 30, 35).locked, true, 'the high connector shares the unlock');
  const g = zombieGameAt(7);
  const ruin = place(g, 'wall', 30, 35); ruin.hp = 0; ruin.destroyed = true;
  assert.match(g.api.place('connector', 30, 35).reason, /intact/);
  const plug = place(g, 'wall', 31, 35); Object.assign(plug, { hp: 0, destroyed: true, rubble: true });
  assert.equal(g.api.place('connector', 31, 35).ok, false);
  line(g, 'wall', 33, 35, 35, 35); place(g, 'gate', 34, 35);
  assert.equal(g.api.place('connector', 34, 35).ok, false, 'not over a gate');
  place(g, 'stairs', 37, 35);
  assert.equal(g.api.place('connector', 37, 35).ok, false, 'not over stairs');
  place(g, 'wall', 40, 20); place(g, 'wall', 44, 20); ok(g.api.placeBridge(40, 20, 44, 20));
  assert.equal(g.api.place('connector', 42, 20).ok, false, 'not over a bridge');
  place(g, 'halfwall', 46, 20);
  assert.equal(g.api.place('connector', 46, 20).ok, false, 'not over unrelated pieces');
  place(g, 'wall', 48, 20);
  assert.equal(g.api.place('highconnector', 48, 20).ok, false, 'a standard wall never becomes high');
  assert.equal(g.api.place('highconnector', 50, 20).ok, false, 'no high connector on open ground');
  assert.equal(g.api.preview('connector', 50, 20).type, 'connector');
  const connector = place(g, 'connector', 52, 20);
  assert.equal(g.api.place('connector', 52, 20).ok, false, 'a connector is not converted again');
  assert.equal(at(g, 52, 20).length, 1); assert.equal(connector.type, 'connector');
});

test('connectors: conversion keeps posted soldiers, bridge anchors and corpse piles', () => {
  const g = zombieGameAt(7);
  place(g, 'stairs', 24, 14); place(g, 'wall', 25, 14); line(g, 'wall', 29, 14, 31, 14);
  ok(g.api.placeBridge(25, 14, 29, 14));
  const archer = g.z.archers[0]; g.z.archers = [archer];
  ok(g.api.post(archer.id, 25, 14, 1));
  g.z.corpses[tile(25, 15)] = 9; g.z.rampRevision++;
  ok(g.api.place('connector', 25, 14));
  assert.equal(at(g, 25, 14)[0].type, 'connector');
  assert.deepEqual([archer.x, archer.y, archer.layer], [25.5, 14.5, 1], 'the soldier stays on the walkway');
  assert.equal(g.z.corpses[tile(25, 15)], 9, 'corpse pile untouched');
  assert.ok(route(g.state, node(25, 14, 1), [node(30, 14, 1)]), 'the bridge still joins the connector');
  // Detonated: the span anchored on it falls and its occupant drops.
  quietSiege(g); keepAlive(g); archer.cooldown = 1e9;
  position(archer, 27, 14, 1);
  ok(g.api.detonate(at(g, 25, 14)[0].id)); g.api.step(R.fuseSeconds + .1);
  assert.ok(g.z.structures.filter(s => s.type === 'bridge').every(s => s.destroyed));
  assert.equal(archer.layer, 0);
});

test('high connectors: manual detonation leaves rubble, severs the walkway and keeps the neighbours', () => {
  const g = zombieGameAt(7);
  line(g, 'highwall', 18, 20, 24, 20);
  ok(g.api.place('connector', 21, 20));
  const piece = at(g, 21, 20)[0];
  assert.equal(piece.type, 'highconnector');
  const archer = g.z.archers[0]; g.z.archers = [archer];
  quietSiege(g); keepAlive(g); archer.cooldown = 1e9; archer.hp = 1e6;
  position(archer, 21, 20, 1);
  const climber = zombie(g, 18, 20, { layer: 1, speed: 0, hp: 1e6, maxHp: 1e6 });
  const onTop = zombie(g, 21, 20, { layer: 1, speed: 0, hp: 1e6, maxHp: 1e6 });
  g.z.corpses[tile(20, 21)] = 7; g.z.corpses[tile(22, 19)] = 5;
  const neighbours = [20, 22].map(x => at(g, x, 20)[0]);
  assert.ok(route(g.state, node(18, 20, 1), [node(24, 20, 1)]));
  ok(g.api.detonate(piece.id));
  assert.equal(g.api.detonate(piece.id).ok, false, 'already fused');
  g.api.step(R.fuseSeconds + .1);
  assert.deepEqual([piece.rubble, piece.destroyed, piece.hp], [true, true, 0]);
  const nav = graph(g.state);
  assert.equal(nav.decks[tile(21, 20)], null, 'no high battlement remains');
  assert.equal(nav.walk[tile(21, 20)], 0, 'the plug still blocks the ground');
  assert.equal(route(g.state, node(18, 20, 1), [node(24, 20, 1)]), null, 'walkway severed');
  assert.ok(neighbours.every(s => s.hp === s.maxHp && !s.destroyed), 'neighbouring walls intact');
  // Existing rule: occupants are thrown to the nearest neighbouring surface.
  for (const unit of [archer, onTop]) assert.notEqual(Math.floor(unit.x), 21, 'occupants leave the blown tile');
  assert.ok(archer.hp < 1e6 && onTop.hp < 1e6, 'occupants are hurt');
  assert.equal(g.z.corpses[tile(20, 21)], 7); assert.equal(g.z.corpses[tile(22, 19)], 5, 'nearby piles survive');
  assert.equal(climber.layer, 1);
  // The horde can still mount a neighbouring high wall through a corpse ramp.
  g.z.corpses[tile(23, 21)] = R.rampAtHigh; g.z.rampRevision++;
  assert.ok(graph(g.state).ramps.some(r => r.wall === tile(23, 20)), 'a pile against the next wall becomes a ramp');
});

test('high connectors: conditional orders and the command validator accept them', () => {
  const g = zombieGameAt(7);
  line(g, 'highwall', 18, 20, 22, 20); ok(g.api.place('connector', 20, 20));
  const piece = at(g, 20, 20)[0], [archer] = g.z.archers;
  ok(g.api.post(archer.id, 30, 40, 0)); g.z.archers = [archer];
  ok(g.api.createGroup([archer.id], 'Wall'));
  const group = g.api.groups().find(x => x.name === 'Wall');
  ok(g.api.addOrder(group.id, { cond: { type: 'zoneEntered', zone: 'north', count: 1 }, action: { type: 'detonate', piece: piece.id }, enabled: true }));
  quietSiege(g); keepAlive(g); archer.cooldown = 1e9;
  zombie(g, 31, 5, { speed: 0, hp: 1e9, maxHp: 1e9 });
  g.api.step(.5);
  assert.ok(piece.fuse != null || piece.rubble, 'the order lit the fuse');
  g.api.step(R.fuseSeconds + .1);
  assert.equal(piece.rubble, true);
});

test('high connectors: saves round-trip, and repair rebuilds the high connector', () => {
  const g = zombieGameAt(7);
  line(g, 'highwall', 18, 20, 20, 20); ok(g.api.place('connector', 19, 20));
  const text = g.api.saveZombie(), copy = createGame({ stage: 'zombie' });
  ok(copy.api.zombie.loadZombie(text));
  assert.deepEqual(copy.state.zombie.structures, g.z.structures);
  const piece = at(g, 19, 20)[0];
  Object.assign(piece, { hp: 0, destroyed: true, rubble: true });
  assert.equal(g.api.repairPrice(19, 20), P.highconnector);
  ok(g.api.repair(19, 20));
  assert.deepEqual([piece.type, piece.hp, piece.rubble], ['highconnector', 270, false]);
});
