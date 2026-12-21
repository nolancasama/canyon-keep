import test from 'node:test';
import assert from 'node:assert/strict';
import { CONFIG } from '../src/config.js';
import { compassLocation, deriveZombieAlerts } from '../src/ui/zombie-alerts.js';
import { place, position, quietSiege, tile, zombie, zombieGame, zombieGameAt } from './zombie-helpers.js';

// Alert logic is tested with full vision; the fog test below covers hidden activity.
const derive = (g, previous, { fog = false } = {}) => {
  g.z.debug = { ...(g.z.debug ?? {}), fogOff: !fog };
  try { return deriveZombieAlerts(g.state, g.api.observations(), previous); }
  finally { if (Object.keys(g.z.debug).length === 1) delete g.z.debug; else g.z.debug.fogOff = false; }
};
const alertFor = (result, key) => result.memory.active.get(key)?.alert;

function southGate(g) {
  place(g, 'wall', 30, 40);
  place(g, 'wall', 32, 40);
  return place(g, 'gate', 31, 40);
}

test('zombie alerts: compass labels use the footprint centre and all eight directions', () => {
  const { keep } = zombieGame().z;
  const targets = [
    [31, 20, 'North'], [41, 21, 'North-east'], [43, 31, 'East'], [42, 42, 'South-east'],
    [31, 42, 'South'], [21, 41, 'South-west'], [20, 31, 'West'], [20, 20, 'North-west'],
  ];
  for (const [x, y, location] of targets) assert.equal(compassLocation(keep, { x, y }), location);
  assert.equal(compassLocation(keep, { ...keep }), 'Centre');
  assert.equal(compassLocation(keep, { x: 30, y: 40, w: 3, h: 2 }), 'South');
});

test('zombie alerts: low keep health and the door are critical, and a door attack can end', () => {
  const g = zombieGame();
  quietSiege(g);
  const { keep } = g.z;
  keep.hp = keep.maxHp * .35;
  assert.equal(alertFor(derive(g), 'keep-health'), undefined);
  keep.hp -= 1;
  const attacker = zombie(g, 31, 34, { _act: 'door' });
  keep.door.hp -= 1;
  const attacking = derive(g);
  for (const key of ['keep-health', 'keep-door']) {
    const alert = alertFor(attacking, key);
    assert.equal(alert.severity, 'critical');
    assert.equal(alert.keep, true);
  }
  assert.equal(alertFor(attacking, 'keep-door').text, 'Keep door under attack');
  attacker._act = 'move';
  assert.equal(alertFor(derive(g, attacking.memory), 'keep-door'), undefined);
  keep.door.hp = 0;
  const broken = derive(g);
  assert.equal(alertFor(broken, 'keep-door').text, 'Keep door broken');
});

test('zombie alerts: gate pressure and damage use the same key and re-announce on severity rise', () => {
  const g = zombieGame();
  const gate = southGate(g), key = `gate:${gate.id}`;
  quietSiege(g);
  assert.equal(alertFor(derive(g), key), undefined);
  gate._gateStress = gate._gatePressure = 7;
  const building = derive(g);
  assert.equal(alertFor(building, key).text, 'Gate (South): pressure building');
  assert.equal(alertFor(building, key).severity, 'warning');
  gate._gateStress = gate._gatePressure = 15;
  const strain = derive(g, building.memory);
  assert.equal(alertFor(strain, key).text, 'Gate (South): heavy strain');
  assert.equal(strain.memory.active.get(key).order, building.memory.active.get(key).order);
  gate.hp = gate.maxHp * .2;
  const critical = derive(g, strain.memory);
  assert.equal(alertFor(critical, key).severity, 'critical');
  assert.equal(alertFor(critical, key).structureId, gate.id);
  assert.ok(critical.memory.active.get(key).order > strain.memory.active.get(key).order);
  gate._gateStress = gate._gatePressure = 0;
  const damaged = derive(g, critical.memory);
  assert.equal(alertFor(damaged, key).text, 'Gate (South): damaged');
  assert.equal(damaged.memory.active.get(key).order, critical.memory.active.get(key).order);
  gate.hp = gate.maxHp;
  const cleared = derive(g, damaged.memory);
  assert.equal(alertFor(cleared, key), undefined);
  gate._gateStress = gate._gatePressure = 7;
  const returned = derive(g, cleared.memory);
  assert.equal(alertFor(returned, key).severity, 'warning');
  assert.ok(returned.memory.active.get(key).order > damaged.memory.active.get(key).order);
});

test('zombie alerts: ramp thresholds follow wall height and only new destruction is announced', () => {
  const g = zombieGameAt(4);
  const high = place(g, 'highwall', 20, 20);
  const existingRuin = place(g, 'wall', 22, 20);
  const wall = place(g, 'wall', 26, 20);
  existingRuin.hp = 0; existingRuin.destroyed = true;
  g.z.structureRevision++;
  quietSiege(g);
  const pile = tile(20, 19), key = `ramp:${high.id}`;
  g.z.corpses[pile] = CONFIG.zombie.rampAt;
  assert.equal(alertFor(derive(g), key), undefined);
  g.z.corpses[pile] = .9 * CONFIG.zombie.rampAtHigh;
  const near = derive(g);
  assert.equal(alertFor(near, key).severity, 'warning');
  assert.equal(alertFor(near, key).text, 'North-west wall: corpse ramp nearly climbable');
  g.z.corpses[pile] = CONFIG.zombie.rampAtHigh;
  g.z.rampRevision++;
  wall.hp = 0; wall.destroyed = true;
  g.z.structureRevision++;
  const climbing = derive(g, near.memory);
  assert.equal(alertFor(climbing, key).text, 'North-west wall: corpse ramp climbable');
  assert.equal(climbing.memory.active.get(key).order, near.memory.active.get(key).order);
  assert.equal(alertFor(climbing, `loss:${existingRuin.id}`), undefined);
  assert.equal(alertFor(climbing, `loss:${wall.id}`).text, 'North-west wall section destroyed');
});

test('zombie alerts: compromised, routing and cut-off soldiers focus the affected members', () => {
  const g = zombieGameAt(4);
  place(g, 'wall', 20, 20);
  const [a, b, c] = g.z.archers;
  const group = g.api.createGroup([a.id, b.id], 'North Watch');
  assert.equal(group.ok, true);
  quietSiege(g);
  position(a, 20, 20, 1);
  position(b, 21, 20, 0);
  position(c, 24, 25, 0);
  a.moraleState = b.moraleState = c.moraleState = 'routing';
  zombie(g, 20, 20, { layer: 1 });
  const result = derive(g);
  const compromised = alertFor(result, `compromised:group:${group.id}`);
  assert.equal(compromised.severity, 'critical');
  assert.deepEqual(compromised.archerIds, [a.id]);
  assert.deepEqual(compromised.target, { x: 20, y: 20, w: 1, h: 1 });
  const routing = alertFor(result, `routing:group:${group.id}`);
  assert.equal(routing.severity, 'warning');
  assert.deepEqual(routing.archerIds, [a.id, b.id]);
  assert.match(routing.text, /North Watch.*routing/);
  assert.equal(alertFor(result, `routing:soldier:${c.id}`).severity, 'warning');
  assert.deepEqual(alertFor(result, `cut-off:group:${group.id}`).archerIds, [a.id]);
  for (let i = 0; i < CONFIG.zombie.command.compromisedCount; i++) zombie(g, 24, 25);
  assert.equal(alertFor(derive(g), `compromised:soldier:${c.id}`).severity, 'critical');
});

test('zombie alerts: waves and command alarms use their actual locations and clear when over', () => {
  const g = zombieGameAt(4);
  assert.deepEqual(derive(g).alerts, []);
  assert.equal(g.api.callHordeNow().ok, true);
  const opening = alertFor(derive(g), 'wave:1');
  assert.equal(opening.severity, 'info');
  assert.match(opening.text, /Wave 1 arriving \(North-east/);
  g.state.time = 34;
  const alarm = g.api.raiseAlarm('north');
  assert.equal(alarm.ok, true, alarm.reason);
  const result = derive(g);
  assert.equal(alertFor(result, 'wave:1'), undefined);
  assert.equal(alertFor(result, 'wave:2').severity, 'info');
  const raised = alertFor(result, 'alarm:north');
  assert.equal(raised.severity, 'info');
  assert.deepEqual(raised.target, g.z.command.alarms.north.at);
  assert.match(raised.text, /North Alarm raised/);
  assert.equal(g.api.resetAlarm('north').ok, true);
  g.state.time += 4;
  assert.deepEqual(derive(g, result.memory).alerts, []);
});

test('zombie alerts: severity precedes recency, the strip caps at three, and updates are pure', () => {
  const g = zombieGameAt(4);
  const gate = southGate(g);
  assert.equal(g.api.callHordeNow().ok, true);
  gate._gateStress = gate._gatePressure = 15;
  const first = derive(g);
  assert.deepEqual(first.alerts.map(a => a.severity), ['warning', 'info']);
  const [archer] = g.z.archers;
  archer.moraleState = 'routing';
  g.z.keep.hp = 1;
  const previous = structuredClone(first.memory), state = structuredClone(g.state);
  const result = derive(g, first.memory);
  assert.deepEqual(result.alerts.map(a => a.key), ['keep-health', `routing:soldier:${archer.id}`, `gate:${gate.id}`]);
  assert.ok(alertFor(result, 'wave:1'), 'the capped info alert keeps its announcement order');
  assert.deepEqual(derive(g, first.memory), result);
  assert.deepEqual(first.memory, previous);
  assert.deepEqual(g.state, state);
  gate.hp = 1;
  const escalated = derive(g, result.memory);
  assert.deepEqual(escalated.alerts.map(a => a.key), [`gate:${gate.id}`, 'keep-health', `routing:soldier:${archer.id}`]);
});

test('zombie alerts: civilian warnings aggregate deaths and blocked routes without repeated announcements', () => {
  const g = zombieGame();
  quietSiege(g);
  const [a, b, c] = g.z.civilians;
  Object.assign(a, { x: 25.5, y: 25.5, sheltered: false, evacuation: { blocked: true } });
  b.alive = false;
  const before = structuredClone(g.state), first = derive(g);
  assert.equal(alertFor(first, 'economy:civilians-blocked').text, '1 civilians cannot reach shelter');
  assert.equal(alertFor(first, 'economy:civilians-lost').text, '1 civilian lost');
  assert.deepEqual(g.state, before, 'alerts never change civilian simulation state');
  c.alive = false;
  const second = derive(g, first.memory);
  assert.equal(alertFor(second, 'economy:civilians-lost').text, '2 civilians lost');
  assert.equal(second.memory.active.get('economy:civilians-lost').order, first.memory.active.get('economy:civilians-lost').order);
  a.evacuation.blocked = false;
  const clear = derive(g, second.memory);
  a.evacuation.blocked = true; g.state.time = 1;
  const throttled = derive(g, clear.memory);
  assert.equal(alertFor(throttled, 'economy:civilians-blocked'), undefined);
  g.state.time = 8;
  assert.ok(alertFor(derive(g, throttled.memory), 'economy:civilians-blocked'));
});

test('zombie alerts: farms and granaries report one building alert with escalation and destruction targets', () => {
  const g = zombieGame(), farm = place(g, 'farm', 20, 20), granary = place(g, 'granary', 24, 20);
  quietSiege(g);
  zombie(g, 20, 20);
  const first = derive(g), farmKey = `economy:building:${farm.building}`, granaryKey = `economy:building:${granary.building}`;
  assert.match(alertFor(first, farmKey).text, /farm being trampled/);
  assert.equal(alertFor(first, farmKey).structureId, farm.id);
  assert.equal(alertFor(first, granaryKey), undefined);
  farm.burning = 2; granary.hp--;
  const burning = derive(g, first.memory);
  assert.match(alertFor(burning, farmKey).text, /farm burning/);
  assert.equal(alertFor(burning, farmKey).severity, 'critical');
  assert.ok(burning.memory.active.get(farmKey).order > first.memory.active.get(farmKey).order);
  assert.match(alertFor(burning, granaryKey).text, /granary threatened/);
  for (const piece of g.z.structures.filter(p => p.building === granary.building)) Object.assign(piece, { hp: 0, destroyed: true });
  const destroyed = derive(g, burning.memory);
  assert.match(alertFor(destroyed, `economy:loss:${granary.building}`).text, /granary destroyed/);
  assert.equal(alertFor(destroyed, `loss:${granary.id}`), undefined, 'buildings are never mislabeled as wall sections');
  assert.equal([...destroyed.memory.active.keys()].filter(key => key === `economy:loss:${granary.building}`).length, 1);
});

test('zombie alerts: fog hides ramp and horde alerts outside vision and reveals them in sight', () => {
  const g = zombieGameAt(4), high = place(g, 'highwall', 20, 20), key = `ramp:${high.id}`;
  quietSiege(g);
  g.z.corpses[tile(20, 19)] = CONFIG.zombie.rampAtHigh;
  g.z.rampRevision++;
  assert.equal(g.api.visibility(20, 19), 0, 'the wall lies outside the keep vision');
  assert.equal(alertFor(derive(g, undefined, { fog: true }), key), undefined, 'a hidden heap raises no alert');
  assert.equal(alertFor(derive(g), key).text, 'North-west wall: corpse ramp climbable', 'with full vision the same heap alerts');
});
