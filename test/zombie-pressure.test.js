import test from 'node:test';
import assert from 'node:assert/strict';
import { CONFIG } from '../src/config.js';
import { N, flow, graph, breachCostOf } from '../src/sim/zombie/graph.js';
import { damageZombie } from '../src/sim/zombie/combat.js';
import { stalemate, masonryDps, tickGatePressure } from '../src/sim/zombie/pressure.js';
import { zombieGame, zombieGameAt, place, line, quietSiege, zombie, position, until, tile } from './zombie-helpers.js';

const R = CONFIG.zombie;

// A wall right across the approach with one gatehouse in it. A wave that never
// comes keeps the siege "still due", so the stalemate rule stays out of it.
function barrier({ type = 'gate', width = 1, due = true } = {}) {
  const g = zombieGameAt(8, 5); g.state.salvage = 1e6;
  line(g, type === 'highgate' ? 'highwall' : 'wall', 0, 20, 63, 20);
  line(g, type, 30, 20, 29 + width, 20);
  const gates = g.z.structures.filter(s => s.type === type);
  g.z.archers = []; quietSiege(g); g.z.keep.hp = g.z.keep.maxHp = 1e9;
  // Only the prescribed crowd contributes to pressure and stalemate timing.
  g.z.ambient = { wandererCountdown: 1e9, groupCountdown: 1e9, nextGroup: 1 };
  if (due) g.z.schedule = [{ t: 1e9 }];
  return { g, gates, gate: gates[0] };
}
const crowd = (g, count, options = {}) => Array.from({ length: count }, (_, i) =>
  zombie(g, count > 60 ? 4 + i % 56 : 27 + i % 8, 16 - Math.floor(i / (count > 60 ? 56 : 8)), options));
// Seconds from the first zombie's touch to the breach, or null if it holds.
function breach(setup, count, { limit = 45, ...options } = {}) {
  const { g, gates } = barrier(setup); crowd(g, count, options);
  let contact = null;
  for (let i = 0; i < Math.ceil((limit + 15) / .1) && g.state.phase === 'live'; i++) {
    g.api.step(.1);
    if (contact === null && g.z.zombies.some(z => z._act === 'push')) contact = g.state.time;
    if (gates.some(s => s.destroyed)) return g.state.time - contact;
  }
  assert.ok(contact !== null, 'the crowd reached the gate');
  assert.ok(gates.every(s => s.hp === s.maxHp), 'a crowd it can hold does no damage at all');
  return null;
}
const within = (value, low, high, label) => assert.ok(value !== null && value >= low && value <= high, `${label}: ${value?.toFixed(1)} s, wanted ${low}-${high}`);

test('gate pressure: small crowds hold, larger ones breach in the designed times', () => {
  for (const count of [1, 5, 10]) assert.equal(breach({}, count), null, `${count} at a gate`);
  within(breach({}, 15), 30, 45, '15 at a gate');
  within(breach({}, 25), 12, 20, '25 at a gate');
  within(breach({}, 40), 6, 10, '40 at a gate');
  within(breach({}, 200), 4, 10, '200 at a gate');
});

test('gate pressure: a High Gate withstands more', () => {
  for (const count of [10, 15]) assert.equal(breach({ type: 'highgate' }, count), null, `${count} at a High Gate`);
  within(breach({ type: 'highgate' }, 25), 35, 50, '25 at a High Gate');
  within(breach({ type: 'highgate' }, 40), 15, 25, '40 at a High Gate');
});

test('gate pressure: a wider gatehouse is no stronger, and locking adds nothing', () => {
  const one = breach({}, 25);
  for (const width of [2, 3]) assert.ok(Math.abs(breach({ width }, 25) - one) < 3, `${width} wide`);
  const { g, gate } = barrier(); assert.equal(g.api.setGateMode(gate.id, 'locked').ok, true);
  crowd(g, 25); let contact = null;
  for (let i = 0; i < 600 && !gate.destroyed && g.state.phase === 'live'; i++) { g.api.step(.1); if (contact === null && g.z.zombies.some(z => z._act === 'push')) contact = g.state.time; }
  assert.ok(Math.abs(g.state.time - contact - one) < .5, 'locked falls exactly as fast');
});

test('gate pressure: mass counts, so brutes press harder and runners less', () => {
  const pressure = kind => { const { g, gate } = barrier(); crowd(g, 4).forEach(z => { z.kind = kind; }); g.api.step(15); return g.api.gateStatus(gate.id).pressure.value; };
  assert.equal(pressure('shambler'), 4); assert.equal(pressure('runner'), 2); assert.equal(pressure('brute'), 12);
});

test('gate pressure: killing pushers relieves it at once; damage done stays until repaired', () => {
  const { g, gate } = barrier(); const horde = crowd(g, 30);
  assert.ok(until(g, () => gate.hp < gate.maxHp * .7, 60));
  const pressed = g.api.gateStatus(gate.id).pressure;
  assert.ok(['straining', 'critical'].includes(pressed.stage)); assert.equal(pressed.damage, 'damaged');
  for (const z of horde.slice(0, 24)) damageZombie(g.state, z, 1e9);
  const hp = gate.hp; g.api.step(R.dt); assert.equal(gate.hp, hp, 'no further damage from the very next tick');
  assert.equal(g.api.gateStatus(gate.id).pressure.trend, 'falling');
  g.api.step(15);
  const relieved = g.api.gateStatus(gate.id).pressure;
  assert.ok(relieved.stress <= 6.1 && relieved.stage !== 'straining'); assert.equal(gate.hp, hp, 'permanent damage persists');
  for (const z of horde) if (z.hp > 0) damageZombie(g.state, z, 1e9);
  g.api.step(R.dt); assert.equal(gate._gatePressure, 0);
});

test('gate pressure: bodies nearby that are not pushing do not count', () => {
  const { g, gate } = barrier(); const horde = crowd(g, 12);
  assert.ok(until(g, () => gate._gatePressure === 12, 30));
  // Cut off from the crush by a gap: near, heading for the gate, not touching it.
  for (const z of horde) z.hp = 0;
  zombie(g, 30, 17, { speed: 0 }); g.api.step(R.dt); assert.equal(gate._gatePressure, 0, 'a gap breaks the push');
  zombie(g, 30, 19, { speed: 0 }); g.api.step(R.dt); assert.equal(gate._gatePressure, 1);
  zombie(g, 30, 18, { speed: 0 }); g.api.step(R.dt); assert.equal(gate._gatePressure, 3, 'the chain joins up');
  const high = zombie(g, 30, 19, { speed: 0 }); high.layer = 1; high.neutralised = true; g.api.step(R.dt);
  assert.equal(gate._gatePressure, 3, 'nobody on the battlement pushes');
  // The far side of the wall, right beside the gate, on its way to the keep.
  zombie(g, 30, 21, { speed: 0 }); g.api.step(R.dt); assert.equal(gate._gatePressure, 3);
});

test('gate pressure: an open gate takes none, and closing starts from nothing', () => {
  const { g, gate } = barrier(); crowd(g, 30);
  assert.ok(until(g, () => gate.hp < gate.maxHp, 30));
  assert.equal(g.api.setGateMode(gate.id, 'open').ok, true);
  assert.equal(gate._gateStress, undefined); const hp = gate.hp;
  g.api.step(10); assert.equal(gate.hp, hp); assert.ok(g.z.zombies.some(z => z.y > 21), 'they walk through');
  const saved = zombieGame(); place(saved, 'wall', 19, 20); place(saved, 'wall', 21, 20); const s = place(saved, 'gate', 20, 20);
  Object.assign(s, { _gateStress: 9, _gatePressure: 9, _gateAvoid: 5 });
  assert.doesNotMatch(saved.api.saveZombie(), /_gate/);
});

test('gate pressure: failure updates navigation and the crowd pours in', () => {
  const { g, gate } = barrier(); crowd(g, 40);
  assert.equal(graph(g.state).walk[tile(30, 20)], 0);
  assert.ok(until(g, () => gate.destroyed, 40));
  assert.equal(graph(g.state).walk[tile(30, 20)], 1); assert.equal(gate._gateStress, undefined);
  assert.ok(until(g, () => g.z.zombies.filter(z => z.y > 21).length >= 35, 30));
});

test('gate pressure: one battle warning per crisis, with its location', () => {
  const { g, gate } = barrier(); crowd(g, 40);
  assert.ok(until(g, () => gate.destroyed, 40));
  const warnings = g.api.commandFeed().filter(e => /give way/.test(e.text));
  assert.equal(warnings.length, 1); assert.equal(warnings[0].count, 1);
  assert.deepEqual(warnings[0].at, { x: 30, y: 20 });
});

// Sealed in a cell, a zombie has nothing but masonry to work on.
function cell(kind, count, type = 'wall') {
  const g = zombieGameAt(8, 5); g.state.salvage = 1e6; g.z.archers = [];
  for (const [x, y] of [[19, 19], [20, 19], [21, 19], [19, 20], [21, 20], [19, 21], [20, 21], [21, 21]]) place(g, type, x, y);
  quietSiege(g); g.z.schedule = [{ t: 1e9 }]; g.z.totalZombies = 1e6;
  // Ambient reinforcements would change the deliberately isolated cell's DPS.
  g.z.ambient = { wandererCountdown: 1e9, groupCountdown: 1e9, nextGroup: 1 };
  for (let i = 0; i < count; i++) zombie(g, 20, 20, { kind });
  return g;
}
const firstLoss = (g, limit) => { for (let i = 0; i < Math.ceil(limit / .5) && g.state.phase === 'live'; i++) { g.api.step(.5); if (g.z.structures.some(s => s.destroyed)) return g.state.time; } return null; };

test('masonry: ordinary zombies barely mark stone; a brute needs a minute, and longer on a high wall', () => {
  assert.equal(firstLoss(cell('shambler', 1), 200), null);
  assert.equal(firstLoss(cell('runner', 8), 200), null);
  assert.ok((firstLoss(cell('shambler', 8), 95) ?? 95) > 90);
  const wall = firstLoss(cell('brute', 1), 300), high = firstLoss(cell('brute', 1, 'highwall'), 300);
  within(wall, 50, 75, 'brute at a wall'); assert.ok(high > wall * 1.5, `high wall ${high}`);
  assert.ok(firstLoss(cell('brute', 4), 300) < 30, 'brutes together still make a breach');
});

test('stalemate: the last survivors under a held gate end the siege; waves still due keep it waiting', () => {
  for (const type of ['gate', 'highgate']) {
    const { g, gate } = barrier({ type, due: false }); crowd(g, 3);
    g.api.step(R.stalemate.seconds - 5); assert.equal(stalemate(g.state), false); assert.equal(gate.hp, gate.maxHp);
    assert.ok(until(g, () => gate.destroyed, 240 - g.state.time), type);
  }
  const { g, gate } = barrier(); const [z] = crowd(g, 3);
  g.api.step(70); assert.equal(stalemate(g.state), false); assert.equal(gate.hp, gate.maxHp);
  g.z.schedule = []; g.api.step(R.stalemate.seconds + 1); assert.equal(stalemate(g.state), true);
  assert.equal(masonryDps(g.state, z), R.stalemate.masonryDps);
  damageZombie(g.state, z, 1e9); g.api.step(R.dt); assert.equal(stalemate(g.state), false, 'a death restarts the clock');
});

test('routing: open ways round beat gates, gates beat masonry, high walls come last', () => {
  const crosses = (g, from) => { const f = flow(g.state); const hit = []; let n = from; for (let i = 0; i < f.next.length && n >= 0 && f.dist[n] > 0; i++, n = f.next[n]) if (graph(g.state).walls[n % N] && n < N) hit.push(graph(g.state).walls[n].type); assert.ok(n < 0 || f.dist[n] <= 0, 'flow reaches its goal without cycling'); return hit; };
  const g = zombieGameAt(8, 5); g.state.salvage = 1e6;
  line(g, 'wall', 0, 20, 63, 20); line(g, 'gate', 8, 20, 8, 20);
  assert.deepEqual(crosses(g, tile(30, 10)), ['gate'], 'a gate 22 tiles away beats the wall in front');
  g.api.demolish(60, 20);
  assert.deepEqual(crosses(g, tile(50, 10)), [], 'a gap beats both');
  assert.deepEqual(crosses(g, tile(8, 18)), ['gate'], 'but not at any distance');
  const cost = type => breachCostOf({ type });
  assert.ok(cost('gate') < cost('highgate') && cost('highgate') + R.gateAvoidCost < cost('wall') && cost('wall') < cost('highwall'));
});

test('routing: a crowd too small for its gate leaves for another and does not flip-flop', () => {
  const g = zombieGameAt(8, 5); g.state.salvage = 1e6;
  line(g, 'wall', 0, 20, 63, 20); line(g, 'gate', 24, 20, 24, 20); line(g, 'gate', 38, 20, 38, 20);
  const gates = g.z.structures.filter(s => s.type === 'gate');
  g.z.archers = []; quietSiege(g); g.z.keep.hp = g.z.keep.maxHp = 1e9; g.z.schedule = [{ t: 1e9 }];
  // Eight at each: neither gate would ever fall to its own crowd.
  for (let i = 0; i < 8; i++) { zombie(g, 23 + i % 3, 16 - Math.floor(i / 3)); zombie(g, 37 + i % 3, 16 - Math.floor(i / 3)); }
  let last = null, changes = 0;
  for (let i = 0; i < 360 && !gates.some(s => s.destroyed) && g.state.phase === 'live'; i++) {
    g.api.step(.5);
    const aim = gates.map(s => s._gateAvoid != null).join();
    if (last !== null && aim !== last) changes++;
    last = aim;
  }
  assert.ok(gates.some(s => s.destroyed), 'joined up, they force one of them');
  assert.ok(g.state.time > R.gatePatience); assert.ok(changes <= 2, `${changes} changes of mind`);
});

test('gate pressure: 900 zombies at one gate stay cheap', () => {
  const { g, gate } = barrier(); gate.hp = gate.maxHp = 1e9;
  // Already packed against the wall, so only a moment needs simulating.
  for (let i = 0; i < 900; i++) zombie(g, 12 + i % 37, 19 - Math.floor(i / 37 / 8));
  g.api.step(3);
  const before = gate.hp, started = performance.now();
  for (let i = 0; i < 60; i++) tickGatePressure(g.state, R.dt);
  const ms = (performance.now() - started) / 60;
  assert.ok(before < gate.maxHp); assert.ok(ms < 1, `${ms.toFixed(3)} ms per tick`);
  assert.ok(gate._gateCrowd > 60); assert.ok(gate.hp < gate.maxHp);
});
