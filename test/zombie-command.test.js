import test from 'node:test';
import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { CONFIG } from '../src/config.js';
import { chooseTarget } from '../src/sim/zombie/combat.js';
import { graph, keepRoofNodes, nodeOf } from '../src/sim/zombie/graph.js';
import { stepOrders } from '../src/sim/zombie/orders.js';
import { updateZones, zoneCount } from '../src/sim/zombie/zones.js';
import { line, node, place, position, quietSiege, until, zombie, zombieGame, zombieGameAt } from './zombie-helpers.js';

const R = CONFIG.zombie;
const interval = .25;
const ids = units => units.map(unit => unit.id);
const squad = (g, id) => g.api.groups().find(group => group.id === id);

function ok(result) {
  assert.equal(result.ok, true, result.reason);
  return result;
}

function refused(result, reason) {
  assert.equal(result.ok, false);
  assert.match(result.reason, reason);
  return result;
}

function group(g, units, name = 'Reserve') {
  ok(g.api.createGroup(ids(units), name));
  return g.api.groups().find(group => group.name === name);
}

function addOrder(g, group, cond, action, enabled = true) {
  const before = new Set(squad(g, group.id).orders.map(order => order.id));
  ok(g.api.addOrder(group.id, { cond, action, enabled }));
  return squad(g, group.id).orders.find(order => !before.has(order.id));
}

const entry = (zone, count = 1, kind) => ({ type: 'zoneEntered', zone, count, ...(kind ? { kind } : {}) });
const stance = (stance = 'distance') => ({ type: 'stance', stance });
const move = (x, y, layer = 0) => ({ type: 'moveTo', x, y, layer });
const alarm = id => ({ type: 'soundAlarm', alarm: id });
const heard = id => ({ type: 'alarmSounded', alarm: id });
const enemy = (g, x, y, options = {}) => zombie(g, x, y, { speed: 0, hp: 1e9, maxHp: 1e9, ...options });
const north = g => enemy(g, 31, 5);
const east = g => enemy(g, 60, 31);
const southwest = g => enemy(g, 12, 59);

function battle(g) {
  quietSiege(g);
  enemy(g, 1, 31);
  for (const unit of g.z.archers) unit.cooldown = 1e9;
}

function commandFixture(siege, x = 20, y = 20) {
  const g = zombieGameAt(siege), [archer] = g.z.archers;
  archer.stance = 'hold';
  ok(g.api.post(archer.id, x, y, 0));
  g.z.archers = [archer];
  return { g, archer, reserve: group(g, [archer]) };
}

function finish(g) {
  for (const unit of g.z.zombies) unit.hp = 0;
  g.api.step(R.dt);
  assert.equal(g.state.phase, 'live');
  assert.equal(g.z.horde.active, false);
  assert.equal(g.state.results.result, 'victory');
  return g.api.results();
}

test('command groups move members between groups, drop casualties and retain individual controls', () => {
  const g = zombieGameAt(4), [a, b, c, d] = g.z.archers;
  const first = group(g, [a, b], 'Vanguard');
  const second = group(g, [b, c], 'Reserve');
  assert.deepEqual(squad(g, first.id).members, [a.id]);
  assert.deepEqual(squad(g, second.id).members, [b.id, c.id]);
  ok(g.api.renameGroup(first.id, 'Outer Wall'));
  ok(g.api.addToGroup(first.id, [b.id]));
  assert.deepEqual(squad(g, second.id).members, [c.id]);
  ok(g.api.removeFromGroup(first.id, [a.id]));
  ok(g.api.setGroupMembers(second.id, [a.id, d.id]));
  assert.deepEqual(squad(g, first.id).members, [b.id]);
  assert.deepEqual(squad(g, second.id).members, [a.id, d.id]);
  ok(g.api.disbandGroup(first.id));
  assert.equal(squad(g, first.id), undefined);
  assert.ok(g.z.archers.includes(b));

  battle(g);
  ok(g.api.move([a.id], 12, 20, 0));
  ok(g.api.move([b.id], 18, 20, 0));
  assert.equal(a.route.at(-1), node(12, 20));
  assert.equal(b.route.at(-1), node(18, 20));
  assert.equal(d.route, null);
  a.hp = 0;
  g.api.step(R.dt);
  assert.deepEqual(squad(g, second.id).members, [d.id]);
  finish(g);
  ok(g.api.continue());
  assert.deepEqual(squad(g, second.id).members, [d.id]);
  assert.equal(g.state.siegeIndex, 5);
});

test('command groups cap at eight and order slots follow the campaign including disabled orders', () => {
  const g = zombieGame(), roster = g.z.archers;
  for (let i = 0; i < 8; i++) group(g, [roster[i]], `Group ${i + 1}`);
  refused(g.api.createGroup([roster[8].id], 'Overflow'), /8|eight/i);
  const capacities = [0, 1, 2, 2, 2, 3, 3, 4, 5, 5, 5];
  for (let i = 0; i < capacities.length; i++) {
    const { g, reserve } = commandFixture(i + 1);
    for (let j = 0; j < capacities[i]; j++) addOrder(g, reserve, entry('north'), stance(), false);
    const overflow = g.api.addOrder(reserve.id, { cond: entry('east'), action: stance() });
    refused(overflow, /slot|commands|locked/i);
    assert.equal(squad(g, reserve.id).orders.length, capacities[i]);
  }
});

test('locked conditions, actions and parameters refuse without changing the order', () => {
  const lockedConditions = [
    [2, heard('south')], [3, { type: 'positionCompromised' }],
    [3, { type: 'fallbackLost', letter: 'A' }], [4, { type: 'typeInRange', kind: 'brute' }],
    [5, { type: 'pieceLost', zone: 'north' }], [7, { type: 'fireIn', zone: 'position' }],
    [7, { type: 'groupFear' }], [8, { type: 'sectorsCompromised', count: 2 }],
    [2, entry('north', 2)], [4, entry('north', 1, 'runner')],
  ];
  for (const [siege, cond] of lockedConditions) {
    const { g, reserve } = commandFixture(siege);
    const order = addOrder(g, reserve, entry('east'), stance());
    assert.equal(refused(g.api.updateOrder(reserve.id, order.id, { cond }), /Locked:/).locked, true, cond.type);
    assert.deepEqual(squad(g, reserve.id).orders, [order]);
  }
  const lockedActions = [
    [2, alarm('south')], [3, { type: 'fallbackTo', letter: 'B' }], [3, { type: 'fallbackNext' }],
    [4, { type: 'prioritize', kind: 'brute' }], [5, { type: 'detonate', piece: 999 }],
    [6, { type: 'raiseDrawbridge', piece: 999 }], [6, { type: 'lowerDrawbridge', piece: 999 }],
  ];
  for (const [siege, action] of lockedActions) {
    const { g, reserve } = commandFixture(siege);
    assert.equal(refused(g.api.addOrder(reserve.id, { cond: entry('north'), action }), /Locked:/).locked, true, action.type);
    assert.deepEqual(squad(g, reserve.id).orders, []);
  }
  const { g, reserve } = commandFixture(9);
  for (const cond of [entry('unknown'), entry('north', 0), entry('north', 1, 'dragon'), { type: 'unknown' }]) {
    assert.equal(g.api.addOrder(reserve.id, { cond, action: stance() }).ok, false);
  }
  for (const action of [move(-1, 5), move(5, 5, 2), stance('charge'), alarm('inner')]) {
    assert.equal(g.api.addOrder(reserve.id, { cond: entry('north'), action }).ok, false);
  }
  assert.equal(g.api.addOrder(reserve.id, { cond: entry('north'), action: stance(), enabled: 'false' }).ok, false);
  assert.equal(g.api.addAlarm('Custom').ok, true);
  assert.equal(zombieGameAt(8).api.addAlarm('Locked').locked, true);
  assert.equal(zombieGameAt(2).api.addZone('Locked', 0, 0, 1, 1).locked, true);
});

test('zone counts include sector boundaries and overlapping rectangles, and respect thresholds and zombie kinds', () => {
  const { g, archer, reserve } = commandFixture(5);
  ok(g.api.addZone('Kill box', 30, 23, 32, 25));
  ok(g.api.addZone('Overlap', 31, 24, 33, 26));
  const zone = g.api.zones().find(zone => zone.name === 'Kill box');
  addOrder(g, reserve, entry(zone.id, 2, 'runner'), stance());
  battle(g);
  enemy(g, 31, 24, { kind: 'runner' }); // seven tiles from keep centre
  enemy(g, 31, 25);                    // six tiles from keep centre
  enemy(g, 31, 23, { hp: 0, kind: 'runner' });
  g.api.step(interval - R.dt);
  assert.equal(archer.stance, 'hold');
  g.api.step(R.dt);
  assert.equal(archer.stance, 'hold');
  const counts = new Map(g.api.zones().map(zone => [zone.name, zone]));
  assert.equal(g.api.zones().find(zone => zone.id === 'north').count, 1);
  assert.equal(g.api.zones().find(zone => zone.id === 'inner').count, 1);
  assert.equal(counts.get('Overlap').count, 2);
  assert.equal(counts.get('Kill box').count, 2);
  assert.deepEqual(counts.get('Kill box').kinds, { shambler: 1, runner: 1, brute: 0 });
  // Neutralised zombies don't count (the flag is recomputed each tick, so
  // set it after stepping and recount directly).
  const trapped = enemy(g, 30, 24, { kind: 'runner' });
  trapped.neutralised = true;
  assert.equal(zoneCount(updateZones(g.state), zone.id, 'runner'), 1);
  trapped.hp = 0;
  enemy(g, 32, 24, { kind: 'runner' });
  g.api.step(interval);
  assert.equal(archer.stance, 'distance');
});

test('wall-mounted condition follows the anchor section and ignores ground and other decks', () => {
  const { g, archer, reserve } = commandFixture(2);
  line(g, 'wall', 20, 14, 22, 14);
  line(g, 'wall', 25, 14, 27, 14);
  addOrder(g, reserve, { type: 'wallMounted', x: 20, y: 14, name: 'Outer Wall' }, stance());
  battle(g);
  enemy(g, 21, 13);
  enemy(g, 26, 14, { layer: 1 });
  g.api.step(interval);
  assert.equal(archer.stance, 'hold');
  enemy(g, 22, 14, { layer: 1 });
  g.api.step(interval);
  assert.equal(archer.stance, 'distance');
  assert.match(g.api.commandLog(reserve.id).at(-1).text, /Outer Wall/i);
});

test('group-threatened uses the Keep Distance walkable-threat threshold', () => {
  const { g, archer, reserve } = commandFixture(2);
  addOrder(g, reserve, { type: 'groupThreatened' }, stance());
  battle(g);
  const approaching = enemy(g, 20 + R.stance.threatSteps + 1, 20);
  g.api.step(interval);
  assert.equal(archer.stance, 'hold');
  position(approaching, 20 + R.stance.threatSteps, 20);
  g.api.step(interval);
  assert.equal(archer.stance, 'distance');
});

test('compromised positions require three nearby ground zombies or one on the group deck', () => {
  const { g, archer, reserve } = commandFixture(4);
  addOrder(g, reserve, { type: 'positionCompromised' }, stance());
  battle(g);
  enemy(g, 19, 20);
  enemy(g, 20, 22);
  const approaching = enemy(g, 23, 20);
  g.api.step(interval);
  assert.equal(archer.stance, 'hold');
  position(approaching, 22, 20);
  g.api.step(interval);
  assert.equal(archer.stance, 'distance');

  const h = zombieGameAt(4), [a, b, c] = h.z.archers;
  h.z.archers = [a, b, c];
  for (const unit of h.z.archers) unit.stance = 'hold';
  place(h, 'stairs', 19, 14);
  line(h, 'wall', 20, 14, 27, 14);
  place(h, 'stairs', 19, 18);
  line(h, 'wall', 20, 18, 24, 18);
  ok(h.api.post(a.id, 20, 14, 1));
  ok(h.api.post(b.id, 21, 14, 1));
  ok(h.api.post(c.id, 20, 18, 1));
  const deckGroup = group(h, [a, b, c]);
  addOrder(h, deckGroup, { type: 'positionCompromised' }, stance());
  battle(h);
  enemy(h, 24, 18, { layer: 1 });
  h.api.step(interval);
  assert.ok([a, b, c].every(unit => unit.stance === 'hold'));
  enemy(h, 27, 14, { layer: 1 });
  h.api.step(interval);
  assert.ok([a, b, c].every(unit => unit.stance === 'distance'));
});

test('type in range triggers only for the chosen kind within weapon range', () => {
  const { g, archer, reserve } = commandFixture(5);
  addOrder(g, reserve, { type: 'typeInRange', kind: 'runner' }, stance());
  battle(g);
  enemy(g, 20, 22);
  const runner = enemy(g, 20 + R.archerRange + 1, 20, { kind: 'runner' });
  g.api.step(interval);
  assert.equal(archer.stance, 'hold');
  position(runner, 20 + R.archerRange, 20);
  g.api.step(interval);
  assert.equal(archer.stance, 'distance');
});

test('piece lost reports destruction in the selected sector only', () => {
  const { g, archer, reserve } = commandFixture(6);
  const n = place(g, 'connector', 31, 15);
  const e = place(g, 'connector', 48, 31);
  addOrder(g, reserve, { type: 'pieceLost', zone: 'north' }, stance());
  battle(g);
  ok(g.api.detonate(e.id));
  g.api.step(R.fuseSeconds + interval);
  assert.equal(e.destroyed, true);
  assert.equal(archer.stance, 'hold');
  ok(g.api.detonate(n.id));
  g.api.step(R.fuseSeconds - interval);
  assert.equal(archer.stance, 'hold');
  g.api.step(interval * 2);
  assert.equal(n.destroyed, true);
  assert.equal(archer.stance, 'distance');
});

test('compromised sectors count distinct sectors with mounted zombies', () => {
  const { g, archer, reserve } = commandFixture(9);
  line(g, 'wall', 30, 14, 33, 14);
  line(g, 'wall', 47, 30, 47, 33);
  addOrder(g, reserve, { type: 'sectorsCompromised', count: 2 }, stance());
  battle(g);
  enemy(g, 30, 14, { layer: 1 });
  enemy(g, 31, 14, { layer: 1 });
  enemy(g, 49, 31);
  g.api.step(interval);
  assert.equal(archer.stance, 'hold');
  enemy(g, 47, 31, { layer: 1 });
  g.api.step(interval);
  assert.equal(archer.stance, 'distance');
});

test('group fear follows morale; fire stays dormant until fire exists', () => {
  const { g, archer, reserve } = commandFixture(8);
  addOrder(g, reserve, { type: 'fireIn', zone: 'position' }, alarm('north'));
  addOrder(g, reserve, { type: 'groupFear' }, alarm('east'));
  battle(g);
  g.api.step(1);
  assert.ok(g.api.alarms().every(alarm => !alarm.active));
  archer.morale = 5;
  g.api.step(1);
  const live = new Map(g.api.alarms().map(a => [a.id, a.active]));
  assert.equal(live.get('east'), true);
  assert.equal(live.get('north'), false);
  assert.match(g.api.commandLog(reserve.id).at(-1).text, /East Alarm/);
});
