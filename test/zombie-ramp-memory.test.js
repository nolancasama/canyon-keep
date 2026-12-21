import test from 'node:test';
import assert from 'node:assert/strict';
import { CONFIG } from '../src/config.js';
import { graph, invalidate, nodeOf, flow, rampAvoidanceFlow } from '../src/sim/zombie/graph.js';
import { destroyPiece } from '../src/sim/zombie/combat.js';
import { inspectZombie } from '../src/sim/zombie/diagnostics.js';
import { deserializeZombie, serializeZombie } from '../src/sim/zombie/zombie.js';
import { rampPursuitFixture, runRampPursuitScenario } from './zombie-climb-probe.js';
import { zombieGame, zombieGameAt, place, line, quietSiege, zombie, node, position, until } from './zombie-helpers.js';

const R = CONFIG.zombie;
const tick = g => g.api.step(R.dt);
const pieceAt = (g, x, y) => g.z.structures.find(s => s.x === x && s.y === y && !s.destroyed);

function startedFixture(kind = 'wall') {
  let f;
  if (kind === 'wall') f = rampPursuitFixture();
  else {
    const g = zombieGameAt(3);
    line(g, 'walkway', 20, 20, 24, 20);
    place(g, 'stairs', 19, 20);
    g.z.archers = g.z.archers.slice(0, 1);
    const target = g.z.archers[0];
    assert.equal(g.api.post(target.id, 24, 20, 1).ok, true);
    assert.equal(g.api.stance([target.id], 'hold').ok, true);
    target.hp = target.maxHp = 1e9; target.cooldown = 1e6;
    const ground = node(22, 20), top = node(22, 20, 1);
    g.z.corpses[ground] = R.rampAt; g.z.rampRevision++; invalidate(g.state);
    quietSiege(g);
    const climber = zombie(g, 22, 20, { hp: 1e9, maxHp: 1e9 });
    f = { g, climber, target, ground, top };
  }
  assert.equal(until(f.g, () => f.climber.climb?.transition === 'ramp', 3, R.dt), true, 'fixture starts a corpse-ramp climb');
  return f;
}

function ascendedFixture() {
  const f = startedFixture();
  assert.equal(until(f.g, () => f.climber.layer === 1, 3, R.dt), true);
  assert.equal(nodeOf(f.climber), f.top);
  return f;
}

test('ramp memory: unrelated graph revisions preserve the active climb and elapsed time', () => {
  const { g, climber } = startedFixture();
  const climb = climber.climb, remaining = climb.remaining;
  g.z.rampRevision++; invalidate(g.state);
  tick(g);
  assert.equal(climber.climb, climb, 'valid edge keeps the committed transition');
  assert.ok(Math.abs(climb.remaining - (remaining - R.dt)) < 1e-8, 'only one fixed tick is consumed');
});

for (const kind of ['wall', 'walkway']) for (const progress of [.2, .8]) {
  test(`ramp memory: removed ${kind} ramp at ${progress * 100}% resolves to the nearest valid endpoint`, () => {
    const { g, climber, ground, top } = startedFixture(kind);
    climber.climb.remaining = climber.climb.total * (1 - progress);
    g.z.corpses[ground] = 0; g.z.rampRevision++; invalidate(g.state);
    assert.ok(!graph(g.state).adj[ground].some(e => e.node === top));
    tick(g);
    const expected = progress < .5 ? ground : top;
    assert.equal(nodeOf(climber), expected);
    assert.equal(climber.layer, expected === top ? 1 : 0);
    assert.equal(climber.climb, null, 'missing edge cannot restart');
    assert.equal(Math.floor(climber.x), expected % 64);
    assert.equal(Math.floor(climber.y), Math.floor(expected % 4096 / 64));
  });
}

test('ramp memory: a dead pursuit target is abandoned', () => {
  const { g, climber, target } = ascendedFixture();
  assert.equal(climber._prey, target.id);
  target.hp = 0;
  tick(g);
  assert.notEqual(climber._prey, target.id);
});

test('ramp memory: a target beyond the retained acquisition range is abandoned', () => {
  const { g, climber, target } = ascendedFixture();
  position(target, 31, 31, 1);
  target.route = null;
  tick(g);
  assert.notEqual(climber._prey, target.id);
});

test('ramp memory: a destroyed route releases a living target on the disconnected deck', () => {
  const { g, climber, target } = ascendedFixture();
  destroyPiece(g.state, pieceAt(g, 23, 20));
  tick(g);
  assert.ok(target.hp > 0);
  assert.notEqual(climber._prey, target.id);
});

test('ramp memory: a substantially closer reachable soldier replaces the remembered target', () => {
  const { g, climber, target, walkwaySoldier } = ascendedFixture();
  assert.equal(climber._prey, target.id);
  position(walkwaySoldier, 21, 20, 1);
  walkwaySoldier.route = null;
  tick(g);
  assert.equal(climber._prey, walkwaySoldier.id);
});

test('ramp memory: reverse cooldown chooses an alternative route toward the keep', () => {
  const { g, climber, target, walkwaySoldier, ground } = ascendedFixture();
  target.hp = walkwaySoldier.hp = 0;
  tick(g);
  assert.notEqual(climber.climb?.to, ground, 'do not immediately reverse the corpse ramp');
  assert.ok(climber._moveTo != null || climber.climb, 'take the connected stair route');
  assert.equal(until(g, () => climber.layer === 0, 5, R.dt), true, 'the detour makes purposeful progress and descends by the stair');
  assert.equal(climber._rampMemory.transitions.filter(e => e.reversal).length, 0);
});

test('ramp memory: reverse cooldown allows the ramp when it is the only route', () => {
  const { g, climber, target, walkwaySoldier, ground } = ascendedFixture();
  destroyPiece(g.state, pieceAt(g, 19, 20));
  destroyPiece(g.state, pieceAt(g, 21, 20));
  target.hp = walkwaySoldier.hp = 0;
  tick(g);
  assert.equal(climber.climb?.to, ground, 'an isolated deck must permit immediate descent');
  assert.ok(climber.climb.remaining > 0);
  assert.equal(until(g, () => climber.layer === 0, 3, R.dt), true);
});

test('ramp memory: pursuit fixes the targeting loop even with reverse cooldown disabled', () => {
  const cooldown = R.rampReverseCooldown;
  try {
    R.rampReverseCooldown = 0;
    for (const high of [false, true]) {
      const result = runRampPursuitScenario({ high, seconds: 15 });
      assert.equal(result.units.get(result.climber.id).reversals, 0);
      assert.equal(result.melee, true, 'retained prey is reached without a cooldown');
    }
  } finally { R.rampReverseCooldown = cooldown; }
});

test('ramp memory: replacements acquired during a climb retain their full ramp acquisition range', () => {
  const { g, climber, target, walkwaySoldier, top } = startedFixture();
  position(walkwaySoldier, 26, 20, 1);
  walkwaySoldier.post = { x: 26, y: 20, layer: 1 }; walkwaySoldier.route = null;
  target.hp = 0;
  tick(g);
  assert.equal(climber._prey, walkwaySoldier.id);
  assert.equal(climber._pursuit.acquireRange, R.aggroRange + R.rampAggroBonus);
  until(g, () => nodeOf(climber) === top, 3, R.dt);
  tick(g);
  assert.equal(climber._prey, walkwaySoldier.id, 'a replacement beyond normal range survives arrival');
});

test('ramp memory: three actual reversals within the window force fresh target evaluation', () => {
  const { g, climber, target, walkwaySoldier, ground, top } = ascendedFixture();
  destroyPiece(g.state, pieceAt(g, 19, 20));
  destroyPiece(g.state, pieceAt(g, 21, 20));
  walkwaySoldier.hp = 0;
  // Exercise the loop failsafe independently of the normal cooldown. Moving
  // the prey between layers forces actual, completed reversals by this body.
  const cooldown = R.rampReverseCooldown;
  try {
    R.rampReverseCooldown = 0;
    for (const destination of [ground, top, ground]) {
      const x = destination % 64, y = Math.floor(destination % 4096 / 64), layer = destination >= 4096 ? 1 : 0;
      position(target, x, y, layer);
      target.post = { x, y, layer }; target.route = null; target.climb = null;
      assert.equal(until(g, () => nodeOf(climber) === destination, 3, R.dt), true,
        JSON.stringify({ destination, time: g.state.time, zombie: inspectZombie(g.state, climber.id) }));
    }
  } finally { R.rampReverseCooldown = cooldown; }
  assert.equal(climber._rampMemory.transitions.filter(e => e.reversal).length, 3);
  tick(g);
  const info = inspectZombie(g.state, climber.id);
  assert.equal(info.rampLoops, 1);
  assert.equal(info.pursuit.abandonReason, 'ramp-loop');
  assert.equal(climber._rampMemory.reevaluate, false);
});

test('ramp memory: falling from a destroyed deck during descent keeps existing fall damage', () => {
  const { g, climber, target, ground, top } = startedFixture('walkway');
  until(g, () => nodeOf(climber) === top, 3, R.dt);
  target.hp = 0;
  // Isolate the ramp's own walkway tile so descent is the only exit.
  destroyPiece(g.state, pieceAt(g, 21, 20));
  destroyPiece(g.state, pieceAt(g, 23, 20));
  tick(g);
  assert.equal(climber.climb?.to, ground, JSON.stringify(inspectZombie(g.state, climber.id)));
  const hp = climber.hp;
  destroyPiece(g.state, pieceAt(g, 22, 20));
  assert.equal(nodeOf(climber), ground);
  assert.equal(climber.hp, hp - R.fallDamage);
});

test('ramp memory: avoidance fields follow base-flow invalidation', () => {
  const { g, ground, top } = startedFixture();
  const original = rampAvoidanceFlow(g.state, top, ground), base = flow(g.state);
  assert.equal(rampAvoidanceFlow(g.state, top, ground), original, 'reuse the shared field');
  base.graph.flow = null; // Gate pressure can change breach weights without replacing the graph.
  assert.notEqual(rampAvoidanceFlow(g.state, top, ground), original);
});

test('ramp memory: pursuit and reversal state stay out of saves without a version change', () => {
  const { climber } = ascendedFixture();
  assert.ok(climber._pursuit);
  assert.ok(climber._rampMemory);
  assert.equal(Object.getOwnPropertyDescriptor(climber, '_pursuit').enumerable, false);
  assert.equal(Object.getOwnPropertyDescriptor(climber, '_rampMemory').enumerable, false);
  const unitJson = JSON.parse(JSON.stringify(climber));
  assert.equal(Object.hasOwn(unitJson, '_pursuit'), false);
  assert.equal(Object.hasOwn(unitJson, '_rampMemory'), false);
  const prep = zombieGame(), saved = prep.api.saveZombie();
  assert.equal(JSON.parse(saved).version, 12);
  const loaded = deserializeZombie(saved);
  assert.equal(loaded.stageId, 'zombie');
  assert.equal(loaded.zombie.archers.length, prep.z.archers.length);
  const roundTrip = serializeZombie(loaded);
  assert.equal(serializeZombie(deserializeZombie(roundTrip)), roundTrip);
});
