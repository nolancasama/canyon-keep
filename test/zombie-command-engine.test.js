// Conditional-order engine behaviour (SPEC §16.11): edge triggering, priority,
// manual override, anti-oscillation, alarms, fallback sequences over real
// routes, automated drawbridge safety, saves and cost.
import test from 'node:test';
import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { CONFIG } from '../src/config.js';
import { createGame } from '../src/sim/campaign.js';
import { invalidate, nodeOf } from '../src/sim/zombie/graph.js';
import { stepOrders } from '../src/sim/zombie/orders.js';
import { line, place, quietSiege, zombie, zombieGameAt, node, legacySave } from './zombie-helpers.js';

const R = CONFIG.zombie, C = R.command, dt = R.dt;
const ok = r => { assert.equal(r.ok, true, r.reason); return r; };
const enemy = (g, x, y, o = {}) => zombie(g, x, y, { speed: 0, hp: 1e9, maxHp: 1e9, ...o });
const north = g => enemy(g, 31, 5), east = g => enemy(g, 60, 31), south = g => enemy(g, 31, 60);
const group = (g, units, name = 'Reserve') => { const r = ok(g.api.createGroup(units.map(u => u.id), name)); return r.id; };
const order = (g, id, cond, action) => ok(g.api.addOrder(id, { cond, action })).id;
const zoneIn = zone => ({ type: 'zoneEntered', zone, count: 1 });
const log = (g, id) => g.api.commandLog(id).map(e => e.text);
function battle(g) { quietSiege(g); enemy(g, 1, 31); for (const a of g.z.archers) a.cooldown = 1e9; }
function solo(siege, x = 20, y = 20) {
  const g = zombieGameAt(siege), [a] = g.z.archers;
  ok(g.api.post(a.id, x, y, 0)); g.z.archers = [a];
  return { g, a, id: group(g, [a]) };
}
// Walks the battle and records the largest single-tick displacement: a real
// route never jumps more than a step's worth.
function walk(g, seconds, units) {
  let jump = 0; const seen = units.map(() => new Set());
  for (let t = 0; t < seconds; t += dt) {
    const before = units.map(u => [u.x, u.y]);
    g.api.step(dt);
    units.forEach((u, i) => { jump = Math.max(jump, Math.hypot(u.x - before[i][0], u.y - before[i][1])); seen[i].add(nodeOf(u)); });
  }
  return { jump, seen };
}

test('orders fire on the edge, re-arm only after the condition clears, and stop at the fire limit', () => {
  const { g, a, id } = solo(2);
  order(g, id, zoneIn('north'), { type: 'stance', stance: 'distance' });
  battle(g);
  let threat = north(g);
  g.api.step(.5);
  assert.equal(a.stance, 'distance');
  a.stance = 'hold';
  g.api.step(2);
  assert.equal(a.stance, 'hold', 'no refire while the condition stays true');
  let fires = 1;
  for (let cycle = 0; cycle < 6; cycle++) {
    threat.hp = 0;
    g.api.step(C.rearmSeconds - .5);
    threat = north(g); a.stance = 'hold'; g.api.step(.5);
    assert.equal(a.stance, 'hold', 'not re-armed before the condition has been false long enough');
    threat.hp = 0;
    g.api.step(C.rearmSeconds + .5);
    threat = north(g); g.api.step(.5);
    if (a.stance === 'distance') fires++;
    a.stance = 'hold';
  }
  assert.equal(fires, C.maxFires);
});

test('one action per group per evaluation, in priority order', () => {
  const { g, a, id } = solo(3);
  order(g, id, zoneIn('north'), { type: 'stance', stance: 'distance' });
  order(g, id, zoneIn('north'), { type: 'soundAlarm', alarm: 'north' });
  const [first, second] = g.api.groups()[0].orders;
  assert.equal(first.action.type, 'stance', 'equal categories keep insertion order');
  assert.ok(second);
  battle(g); north(g);
  g.api.step(dt);
  assert.equal(a.stance, 'distance');
  assert.equal(g.api.alarms().find(x => x.id === 'north').active, false);
  g.api.step(C.evalSeconds);
  assert.equal(g.api.alarms().find(x => x.id === 'north').active, true);
  // Reordering moves the alarm ahead.
  ok(g.api.moveOrder(id, second.id, -1));
  assert.equal(g.api.groups()[0].orders[0].id, second.id);
});

test('a direct order suspends movement orders for the manual window, then the order runs', () => {
  const { g, a, id } = solo(2);
  order(g, id, zoneIn('north'), { type: 'moveTo', x: 24, y: 20, layer: 0 });
  battle(g);
  ok(g.api.move([a.id], 16, 20, 0));
  north(g);
  g.api.step(.5);
  assert.equal(a.route?.at(-1) ?? nodeOf(a), node(16, 20), 'player order stands');
  assert.match(log(g, id).at(-1), /waiting — suspended by a direct command/);
  g.api.step(C.manualSeconds);
  assert.match(log(g, id).at(-1), /Order 1 — 1 zombies in North Approach → moving to 24,20/);
  g.api.step(6);
  assert.equal(nodeOf(a), node(24, 20));
});

test('a higher-priority movement interrupts a lower one, never the reverse', () => {
  const { g, a, id } = solo(3);
  ok(g.api.addGroupFallback(id, 14, 20, 0));
  order(g, id, zoneIn('east'), { type: 'fallbackTo', letter: 'A' });
  order(g, id, zoneIn('north'), { type: 'moveTo', x: 26, y: 20, layer: 0 });
  assert.equal(g.api.groups()[0].orders[0].action.type, 'fallbackTo', 'retreats insert ahead of repositioning');
  battle(g);
  north(g); g.api.step(.3);
  assert.equal(a.route.at(-1), node(26, 20));
  east(g); g.api.step(.3);
  assert.equal(a.route.at(-1), node(14, 20), 'the retreat interrupts the move');

  const h = solo(3), b = h.a;
  ok(h.g.api.addGroupFallback(h.id, 14, 20, 0));
  order(h.g, h.id, zoneIn('east'), { type: 'fallbackTo', letter: 'A' });
  order(h.g, h.id, zoneIn('north'), { type: 'moveTo', x: 26, y: 20, layer: 0 });
  battle(h.g);
  east(h.g); h.g.api.step(.3);
  north(h.g); h.g.api.step(.3);
  assert.equal(b.route.at(-1), node(14, 20), 'the move waits behind the retreat');
  assert.match(log(h.g, h.id).at(-1), /Order 2 waiting — order 1 in progress/);
});

test('an order that would send the group straight back is refused and logged once', () => {
  const { g, a, id } = solo(3);
  order(g, id, zoneIn('north'), { type: 'moveTo', x: 24, y: 20, layer: 0 });
  order(g, id, zoneIn('east'), { type: 'moveTo', x: 20, y: 20, layer: 0 });
  battle(g);
  north(g); g.api.step(4);
  assert.equal(nodeOf(a), node(24, 20));
  east(g); g.api.step(2);
  assert.equal(nodeOf(a), node(24, 20));
  const refusals = log(g, id).filter(t => /would undo order 1/.test(t));
  assert.equal(refusals.length, 1);
});

test('alarms coordinate groups without feeding back on themselves', () => {
  const g = zombieGameAt(3), [a, b] = g.z.archers;
  ok(g.api.post(a.id, 31, 26, 0)); ok(g.api.post(b.id, 20, 20, 0)); g.z.archers = [a, b];
  const wall = group(g, [a], 'South Wall'), reserve = group(g, [b], 'Reserve');
  order(g, wall, zoneIn('south'), { type: 'soundAlarm', alarm: 'south' });
  order(g, reserve, { type: 'alarmSounded', alarm: 'south' }, { type: 'stance', stance: 'distance' });
  order(g, reserve, { type: 'alarmSounded', alarm: 'south' }, { type: 'soundAlarm', alarm: 'south' });
  battle(g); south(g);
  g.api.step(1);
  assert.equal(b.stance, 'distance');
  const alarm = g.api.alarms().find(x => x.id === 'south');
  assert.equal(alarm.active, true); assert.equal(alarm.by, 'South Wall');
  g.api.step(10);
  const sounded = g.state.zombie.command.log.filter(e => e.kind === 'alarm');
  assert.equal(sounded.length, 1, 'the alarm sounds once');
  assert.ok(log(g, reserve).some(t => /already sounding/.test(t)));
  assert.ok(g.state.zombie.command.log.length < 8, 'no feedback loop');
  // Manual raise and reset; the lockout holds after a reset.
  ok(g.api.resetAlarm('south'));
  assert.match(g.api.raiseAlarm('south').reason, /sounded \d+ s ago/);
  g.api.step(C.alarmSeconds);
  ok(g.api.raiseAlarm('east'));
  assert.notEqual(zombieGameAt(2).api.raiseAlarm('east').locked, true, 'alarms are a basic command');
});

test('fall back skips a lost fallback, reports it once and never loops', () => {
  const { g, a, id } = solo(4);
  place(g, 'stairs', 19, 14); line(g, 'wall', 20, 14, 24, 14);
  ok(g.api.addGroupFallback(id, 22, 14, 1));
  ok(g.api.addGroupFallback(id, 16, 22, 0, 'Inner Yard'));
  ok(g.api.addGroupFallback(id, 26, 22, 0));
  assert.deepEqual(g.api.groupFallbacks(id).map(f => f.letter), ['A', 'B', 'C']);
  ok(g.api.moveGroupFallback(id, 'C', -1));
  assert.equal(g.api.groupFallbacks(id)[1].x, 26);
  ok(g.api.moveGroupFallback(id, 'B', 1));
  battle(g);
  const wall = g.z.structures.find(s => s.x === 22 && s.y === 14);
  wall.hp = 0; wall.destroyed = true; g.z.structureRevision++; invalidate(g.state);
  assert.equal(g.api.groupFallbacks(id)[0].status, 'lost');
  const first = ok(g.api.groupFallBack(id));
  assert.equal(first.letter, 'B');
  assert.equal(a.route.at(-1), node(16, 22));
  assert.equal(log(g, id).filter(t => /Fallback A skipped — position lost/.test(t)).length, 1);
  g.api.step(5);
  ok(g.api.groupFallBack(id));
  assert.equal(a.route.at(-1), node(26, 22));
  g.api.step(6);
  assert.equal(g.api.groupFallBack(id).reason, 'No eligible fallback');
  assert.equal(log(g, id).filter(t => /skipped/.test(t)).length, 1, 'no retry loop on the lost one');
  // Multiple fallbacks are a basic command from the start (2026-12-23).
  const early = solo(1);
  ok(early.g.api.addGroupFallback(early.id, 16, 22, 0));
  ok(early.g.api.addGroupFallback(early.id, 18, 22, 0));
});

test('a group retreats down integrated stairs and across a flying bridge on real routes', () => {
  const g = zombieGameAt(7), [a, b] = g.z.archers;
  place(g, 'stairs', 13, 14); line(g, 'wall', 14, 14, 20, 14);
  line(g, 'wall', 24, 14, 28, 14);
  ok(g.api.placeBridge(20, 14, 24, 14, 'bridge'));
  ok(g.api.post(a.id, 16, 14, 1)); ok(g.api.post(b.id, 17, 14, 1)); g.z.archers = [a, b];
  const id = group(g, [a, b], 'Outer Wall');
  ok(g.api.addGroupFallback(id, 26, 14, 1, 'East Wall'));
  ok(g.api.addGroupFallback(id, 10, 18, 0, 'Yard'));
  order(g, id, zoneIn('north'), { type: 'fallbackTo', letter: 'A' });
  order(g, id, zoneIn('east'), { type: 'fallbackNext' });
  battle(g); north(g);
  const across = walk(g, 12, [a, b]);
  assert.ok(across.jump < .2, `largest step ${across.jump}`);
  for (const seen of across.seen) assert.ok([21, 22, 23].every(x => seen.has(node(x, 14, 1))), 'crossed every bridge tile');
  assert.ok([a, b].every(u => u.layer === 1 && Math.floor(u.x) >= 24 && Math.floor(u.y) === 14));
  assert.match(log(g, id).at(-1), /retreating to East Wall \(A\)/);
  east(g);
  let climbed = false;
  for (let t = 0; t < 25; t += dt) { g.api.step(dt); if (a.climb || b.climb) climbed = true; }
  assert.ok(climbed, 'came down by the stairs, a timed climb');
  assert.ok([a, b].every(u => u.layer === 0 && Math.hypot(u.x - 10.5, u.y - 18.5) < 2.5));
  assert.equal(g.api.results(), null);
});

test('an automated drawbridge raise waits for defenders to cross, and refuses rather than strand them', () => {
  const setup = () => {
    const g = zombieGameAt(7), [a, b] = g.z.archers;
    place(g, 'stairs', 13, 14); line(g, 'wall', 14, 14, 22, 14);
    line(g, 'wall', 26, 14, 28, 14); place(g, 'stairs', 29, 14);
    ok(g.api.placeBridge(22, 14, 26, 14, 'drawbridge'));
    ok(g.api.post(a.id, 18, 14, 1)); ok(g.api.post(b.id, 20, 20, 0)); g.z.archers = [a, b];
    const bridge = g.z.structures.find(s => s.type === 'drawbridge');
    const id = group(g, [b], 'Bridge Crew');
    order(g, id, zoneIn('north'), { type: 'raiseDrawbridge', piece: bridge.id });
    return { g, a, id, bridge };
  };
  const { g, a, id, bridge } = setup();
  battle(g);
  ok(g.api.move([a.id], 27, 14, 1));
  g.api.step(2.2);
  assert.ok(a.route?.some(n => n === node(24, 14, 1)) || Math.floor(a.x) >= 23, 'crossing');
  north(g); g.api.step(.3);
  assert.equal(bridge.raised, false);
  assert.match(log(g, id).at(-1), /waiting for defenders to clear the drawbridge/);
  g.api.step(6);
  assert.ok(Math.floor(a.x) >= 26 && a.layer === 1, 'the defender made it across');
  assert.ok(bridge.raised || bridge.motion?.to === 'raised');
  assert.match(log(g, id).at(-1), /drawbridge raised — defenders clear/);

  const s = setup();
  battle(s.g);
  Object.assign(s.a, { x: 24.5, y: 14.5, layer: 1, route: null }); delete s.a.node; s.a.post = { x: 24.5, y: 14.5, layer: 1 };
  north(s.g); s.g.api.step(C.raiseWaitSeconds + 1);
  assert.equal(s.bridge.raised, false);
  assert.equal(s.a.layer, 1);
  assert.match(log(s.g, s.id).at(-1), /raise refused — 1 defender crossing/);
});

test('groups, fallback plans, zones, alarms and orders survive a save; older saves load with none', () => {
  const g = zombieGameAt(9), [a, b] = g.z.archers;
  const id = group(g, [a, b], 'Southern Defense');
  ok(g.api.addGroupFallback(id, 20, 20, 0, 'Yard'));
  const zone = ok(g.api.addZone('Gate Mouth', 28, 40, 34, 44)).id;
  const alarm = ok(g.api.addAlarm('Gatehouse')).id;
  order(g, id, { type: 'zoneEntered', zone, count: 15 }, { type: 'soundAlarm', alarm });
  order(g, id, { type: 'alarmSounded', alarm }, { type: 'fallbackTo', letter: 'A' });
  ok(g.api.setGroupPriority(id, 'brute'));
  const copy = createGame({ stage: 'zombie' });
  ok(copy.api.zombie.loadZombie(g.api.saveZombie()));
  assert.deepEqual(copy.api.zombie.groups(), g.api.groups());
  assert.deepEqual(copy.api.zombie.zones().map(z => z.name).at(-1), 'Gate Mouth');
  assert.ok(copy.api.zombie.alarms().some(x => x.name === 'Gatehouse'));
  assert.ok(copy.state.zombie.archers.filter(u => [a.id, b.id].includes(u.id)).every(u => u.priorityKind === 'brute'));
  const legacy = legacySave(g, 3);
  legacy.version = 3; delete legacy.state.zombie.groups; delete legacy.state.zombie.zones; delete legacy.state.zombie.alarms;
  legacy.state.gold = legacy.state.salvage; delete legacy.state.salvage;
  delete legacy.state.zombie.leadership; delete legacy.state.zombie.seenUnlocks; delete legacy.state.zombie.encounterSeed;
  for (const u of legacy.state.zombie.archers) delete u.priorityKind;
  const old = createGame({ stage: 'zombie' });
  ok(old.api.zombie.loadZombie(JSON.stringify(legacy)));
  assert.deepEqual(old.api.zombie.groups(), []);
  const bad = JSON.parse(g.api.saveZombie()); bad.state.zombie.groups[0].members.push(9999);
  assert.equal(createGame({ stage: 'zombie' }).api.zombie.loadZombie(JSON.stringify(bad)).ok, false);
});

test('horde defeat XP counts completed orders once each, at most three', () => {
  const { g, a, id } = solo(3);
  order(g, id, zoneIn('north'), { type: 'stance', stance: 'distance' });
  order(g, id, zoneIn('north'), { type: 'soundAlarm', alarm: 'north' });
  battle(g); const threat = north(g);
  g.api.step(1);
  threat.hp = 0; for (const z of g.z.zombies) z.hp = 0;
  g.api.step(dt);
  assert.equal(g.state.phase, 'live');
  assert.equal(g.z.horde.active, false);
  assert.equal(g.state.results.result, 'victory');
  assert.equal(g.api.results().ordersCompleted, 2);
});

test('the evaluator stays cheap with 900 zombies and 8 groups of 5 orders', () => {
  const g = zombieGameAt(9), roster = g.z.archers;
  for (let i = 0; i < 8; i++) {
    const id = group(g, [roster[i]], `G${i}`);
    for (const zone of ['north', 'east', 'south', 'west', 'inner'])
      order(g, id, { type: 'zoneEntered', zone, count: 50 }, { type: 'stance', stance: 'distance' });
  }
  battle(g);
  for (let i = 0; i < 900; i++) enemy(g, i % 64, 2 + Math.floor(i / 64) * 4 % 60);
  const ticks = 600, actions = { move() {}, setFallback() {}, fallBack() {}, toKeep() {}, detonate() {}, drawbridge() {} };
  const started = performance.now();
  for (let i = 0; i < ticks; i++) { g.state.time += dt; stepOrders(g.state, actions); }
  const perTick = (performance.now() - started) / ticks;
  assert.ok(perTick < .1, `${perTick.toFixed(3)} ms/tick`);
});
