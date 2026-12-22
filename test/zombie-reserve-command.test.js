import test from 'node:test';
import assert from 'node:assert/strict';
import { destroyPiece } from '../src/sim/zombie/combat.js';
import { canStand, graph, nodeOf } from '../src/sim/zombie/graph.js';
import { line, place, quietSiege, zombie, zombieGameAt } from './zombie-helpers.js';

const ok = result => { assert.equal(result.ok, true, result.reason); return result; };

test('reserve group members survive alarms and conditional orders without acting', () => {
  const g = zombieGameAt(9), [field, held] = g.z.archers;
  field.stance = held.stance = 'hold';
  const group = ok(g.api.createGroup([field.id, held.id], 'Garrison')).id;
  ok(g.api.addOrder(group, { cond: { type: 'alarmSounded', alarm: 'north' }, action: { type: 'stance', stance: 'distance' } }));
  ok(g.api.returnToReserve([held.id]));
  const before = structuredClone(g.z.reserve.find(a => a.id === held.id));
  quietSiege(g);
  zombie(g, 1, 1, { speed: 0, hp: 1e9, maxHp: 1e9 });
  ok(g.api.raiseAlarm('north'));
  g.api.step(.5);
  assert.equal(field.stance, 'distance');
  assert.deepEqual(g.z.reserve.find(a => a.id === held.id), before);
  assert.deepEqual(g.api.groups().find(a => a.id === group).members, [field.id, held.id]);
});

test('a destroyed wall post leaves its surviving soldier deployed on valid terrain after horde defeat', () => {
  const g = zombieGameAt(1), [soldier] = g.z.archers;
  place(g, 'stairs', 25, 24);
  line(g, 'wall', 26, 24, 30, 24);
  ok(g.api.post(soldier.id, 28, 24, 1));
  quietSiege(g);
  const wall = g.z.structures.find(s => s.x === 28 && s.y === 24 && !s.destroyed);
  destroyPiece(g.state, wall);
  g.api.step(.1);
  assert.equal(g.state.phase, 'live');
  assert.equal(g.z.horde.active, false);
  ok(g.api.continue());
  assert.equal(g.z.archers.some(a => a.id === soldier.id), true);
  assert.equal(g.z.reserve.some(a => a.id === soldier.id), false);
  assert.equal(canStand(graph(g.state), nodeOf(soldier)), true);
});
