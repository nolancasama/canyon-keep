// Automatic gates in active preparation and the manual-only preparation
// pause (SPEC §16.33). Before this, preparation forced automatic gates shut
// every tick, so a civilian waiting at one waited forever.
import test from 'node:test';
import assert from 'node:assert/strict';
import { CONFIG, SIM_DT } from '../src/config.js';
import { nodeOf } from '../src/sim/zombie/graph.js';
import { setRubbleTile } from '../src/sim/zombie/terrain.js';
import { setInstantDeployment } from '../src/sim/zombie/zombie.js';
import { zombieGameAt, line, place, node } from './zombie-helpers.js';

const R = CONFIG.zombie;
const ok = r => { assert.equal(r?.ok, true, r?.reason); return r; };
const gateNode = node(31, 38);
const living = g => g.z.civilians.filter(c => c.alive !== false);
const tileOf = c => [Math.floor(c.x), Math.floor(c.y)];

// The keep yard's only ground entrance is an automatic gate at (31, 38).
function yard() {
  const g = zombieGameAt(4); g.state.salvage = 10000;
  line(g, 'wall', 26, 26, 36, 26); line(g, 'wall', 36, 27, 36, 38);
  line(g, 'wall', 35, 38, 26, 38); line(g, 'wall', 26, 37, 26, 27);
  const gate = place(g, 'gate', 31, 38);
  assert.equal(gate.mode, 'auto');
  return { g, gate };
}
// Run preparation, recording what the gate did and checking nobody ever
// stands inside a physically closed passage.
function run(g, gate, seconds, done = () => false) {
  const seen = { opened: 0, maxStep: 0 }; let was = gate.open;
  for (let t = 0; t < seconds && !done(); t += SIM_DT) {
    const before = living(g).map(c => [c.x, c.y]);
    g.api.prepTick(SIM_DT);
    if (gate.open && !was) seen.opened++; was = gate.open;
    living(g).forEach((c, i) => {
      if (c.sheltered || !before[i]) return;
      seen.maxStep = Math.max(seen.maxStep, Math.hypot(c.x - before[i][0], c.y - before[i][1]));
      if (!gate.open && c.layer !== 1) assert.notDeepEqual(tileOf(c), [31, 38], 'never inside a closed passage');
    });
  }
  return seen;
}
const walkers = g => living(g).filter(c => !c.sheltered && c.work);
function moveTo(g, c, x, y) { ok(g.api.orderCivilian(c.id, { kind: 'move', x, y, layer: 0 })); }

test('prep gates: a civilian opens an automatic gate, walks out and back, and it closes behind', () => {
  const { g, gate } = yard();
  g.api.prepTick(SIM_DT);
  const c = walkers(g)[0]; assert.ok(c, 'a working civilian');
  moveTo(g, c, 31, 42);
  const out = run(g, gate, 60, () => tileOf(c)[1] === 42);
  assert.deepEqual(tileOf(c), [31, 42], 'reached the far side');
  assert.ok(out.opened >= 1, 'the gate opened for a civilian');
  assert.ok(out.maxStep < .3, 'no teleport');
  run(g, gate, 5, () => !gate.open && !gate.motion);
  assert.equal(gate.open, false, 'closed after the traffic cleared');
  moveTo(g, c, 31, 34);
  run(g, gate, 60, () => tileOf(c)[1] === 34);
  assert.deepEqual(tileOf(c), [31, 34], 'came back in through the same gate');
  ok(g.api.orderCivilian(c.id, { kind: 'auto' }));
  assert.equal(g.api.civilianInfo(c.id).manual, false, 'resumes its own work');
});

test('prep gates: several civilians cross one gate in both directions without being trapped', () => {
  const { g, gate } = yard();
  g.api.prepTick(SIM_DT);
  const people = walkers(g).slice(0, 4);
  assert.ok(people.length >= 2, `need a crowd, have ${people.length}`);
  people.forEach((c, i) => moveTo(g, c, 29 + i, 42));
  const arrived = () => people.every((c, i) => tileOf(c)[0] === 29 + i && tileOf(c)[1] === 42);
  run(g, gate, 90, arrived);
  assert.ok(arrived(), `all out: ${JSON.stringify(people.map(tileOf))}`);
  // Half go back in while the gate may still be cycling.
  people.forEach((c, i) => moveTo(g, c, 29 + i, i % 2 ? 34 : 44));
  const back = () => people.every((c, i) => tileOf(c)[0] === 29 + i && tileOf(c)[1] === (i % 2 ? 34 : 44));
  run(g, gate, 90, back);
  assert.ok(back(), `all placed: ${JSON.stringify(people.map(tileOf))}`);
  run(g, gate, 5, () => !gate.open && !gate.motion);
  assert.equal(gate.open, false);
});

test('prep gates: rubble beyond the gate slows a civilian but the gate waits for it', () => {
  const { g, gate } = yard();
  for (let y = 39; y < 44; y++) for (let x = 29; x < 34; x++) setRubbleTile(g.state, x, y, true);
  g.api.prepTick(SIM_DT);
  const c = walkers(g)[0];
  moveTo(g, c, 31, 42);
  run(g, gate, 90, () => tileOf(c)[1] === 42);
  assert.deepEqual(tileOf(c), [31, 42]);
  moveTo(g, c, 31, 34);
  run(g, gate, 90, () => tileOf(c)[1] === 34);
  assert.deepEqual(tileOf(c), [31, 34], 'returned over rubble through the gate');
});

test('prep gates: scavengers clear rubble outside the yard and deliver the salvage through the gate', () => {
  const { g, gate } = yard();
  g.z.clearCrew = Math.max(2, g.z.clearCrew ?? 0);
  const before = g.state.salvage;
  const tiles = [[30, 41], [31, 41], [32, 41]];
  for (const [x, y] of tiles) { setRubbleTile(g.state, x, y, true); g.z.fog.explored[y * 64 + x] = 1; }
  ok(g.api.designateClearance({ mode: 'rect', from: { x: 30, y: 41 }, to: { x: 32, y: 41 } }));
  g.api.prepTick(SIM_DT);
  const seen = run(g, gate, 110, () => g.state.salvage >= before + tiles.length * R.rubbleSalvage);
  assert.ok(seen.opened >= 1, 'the crew used the gate');
  assert.equal(g.state.salvage, before + tiles.length * R.rubbleSalvage, 'every tile cleared and delivered');
});

test('prep gates: an archer walks through an automatic gate in preparation', () => {
  const { g, gate } = yard();
  const a = g.z.archers[0];
  // Leave instant fixture deployment: the soldier walks.
  setInstantDeployment(g.state, false);
  ok(g.api.post(a.id, 31, 42, 0));
  assert.ok(a.route?.includes(gateNode), 'route crosses the gate');
  assert.equal(gate.open, false, 'closed until the soldier reaches it');
  let opened = false;
  for (let i = 0; i < 400 && nodeOf(a) !== node(31, 42); i++) { g.api.prepTick(SIM_DT); opened ||= gate.open; }
  assert.equal(nodeOf(a), node(31, 42), 'arrived outside');
  assert.ok(opened, 'the gate opened');
  run(g, gate, 5, () => !gate.open && !gate.motion);
  assert.equal(gate.open, false, 'closed after the soldier passed');
});

test('prep gates: a locked gate stays shut and refuses civilian routes', () => {
  const { g, gate } = yard();
  ok(g.api.setGateMode(gate.id, 'locked'));
  g.api.prepTick(SIM_DT);
  const c = walkers(g)[0];
  assert.equal(g.api.orderCivilian(c.id, { kind: 'move', x: 31, y: 42, layer: 0 }).ok, false);
  run(g, gate, 10);
  assert.equal(gate.open, false);
  assert.match(g.api.gateStatus(gate.id).message, /Soldiers and civilians cannot use it/);
});

test('live gates: Hold Open stays open and Locked closes with normal timing', () => {
  const { g, gate } = yard();
  ok(g.api.setGateMode(gate.id, 'open')); assert.equal(gate.open, true);
  run(g, gate, 3); assert.equal(gate.open, true, 'held open without users');
  ok(g.api.setGateMode(gate.id, 'locked'));
  assert.equal(gate.open, true, 'locking requests a timed closure');
  assert.equal(gate.motion?.to, 'closed');
  run(g, gate, 3); assert.equal(gate.open, false, 'and it stays shut');
});

test('prep gates: a Locked gate held by a soldier in the passage closes after the soldier leaves', () => {
  const { g, gate } = yard(), a = g.z.archers[0];
  ok(g.api.setGateMode(gate.id, 'open')); ok(g.api.post(a.id, 31, 38));
  ok(g.api.setGateMode(gate.id, 'locked'));
  assert.equal(gate.open, true); assert.equal(g.api.gateStatus(gate.id).obstructed, 'soldier');
  assert.match(g.api.gateStatus(gate.id).message, /a friendly unit is in the passage/);
  ok(g.api.post(a.id, 31, 36));
  run(g, gate, R.gateCloseSeconds + .3);
  assert.equal(gate.open, false, 'closed with battle timing once clear');
});

test('manual pause: freezes the countdown, gate animation, civilians and resources, and resumes without a jump', () => {
  const { g, gate } = yard();
  g.api.prepTick(SIM_DT);
  const c = walkers(g)[0];
  moveTo(g, c, 31, 42);
  run(g, gate, 30, () => !!gate.motion);
  assert.ok(gate.motion, 'caught the gate mid-animation');
  ok({ ok: g.api.pause() });
  const snap = () => JSON.stringify({ m: gate.motion, open: gate.open, c: [c.x, c.y], r: g.z.horde.countdown, s: g.state.salvage, f: g.z.fog.explored.reduce((n, v) => n + v, 0) });
  const frozen = snap();
  assert.equal(g.api.prepTick(20).ran, 0);
  assert.equal(snap(), frozen, 'nothing advanced while paused');
  // Building and ordering while paused are allowed and do not resume.
  ok(g.api.place('wall', 40, 30));
  moveTo(g, c, 30, 42);
  assert.equal(g.api.pauseState().manual, true);
  g.api.setAutoPause(['menu']); g.api.setAutoPause([]);
  assert.equal(g.api.pauseState().paused, true, 'closing a menu never resumes');
  ok({ ok: g.api.pause() });
  const r = g.z.horde.countdown;
  g.api.prepTick(SIM_DT);
  assert.ok(Math.abs(g.z.horde.countdown - (r - SIM_DT)) < 1e-6, 'one tick after resume, no catch-up');
});

test('preparation pause: building, ordering, selection and panels are no longer pause reasons', () => {
  const { g } = yard();
  for (const reason of ['construction', 'demolition', 'repair', 'clearance', 'deployment', 'soldiers', 'civilian', 'economy', 'garrison', 'inspection']) {
    g.api.setAutoPause([reason]);
    assert.equal(g.api.pauseState().paused, false, `${reason} does not pause`);
    assert.equal(g.api.setPauseReason(reason).ok, false);
  }
  g.api.setAutoPause(['dialog']);
  assert.equal(g.api.pauseState().label, 'Decision pending', 'a blocking dialog still holds the clock');
  g.api.setAutoPause([]);
  const r = g.z.horde.countdown; g.api.prepTick(1);
  assert.ok(g.z.horde.countdown < r, 'the countdown runs');
});
