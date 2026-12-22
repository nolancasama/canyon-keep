// Progressive trench filling, uninterrupted transitions and congestion (SPEC §16.7).
import test from 'node:test';
import assert from 'node:assert/strict';
import { CONFIG } from '../src/config.js';
import { graph, nodeOf, invalidate, edgeCost, trenchDepth, surfaceHeight } from '../src/sim/zombie/graph.js';
import { addCorpse } from '../src/sim/zombie/combat.js';
import { zombieGameAt, line, place, quietSiege, zombie, tile, node, at, until } from './zombie-helpers.js';
import { trenchProbe } from './zombie-trench-probe.js';

const R = CONFIG.zombie;
const keepAlive = g => zombie(g, 1, 1, { speed: 0, hp: 1e9, maxHp: 1e9 });
const close = (a, b, message) => assert.ok(Math.abs(a - b) < 1e-9, `${message}: ${a} versus ${b}`);

function trenchGame(fills) {
  const g = zombieGameAt(3);
  line(g, 'ditch', 26, 20, 25 + fills.length, 20);
  fills.forEach((share, i) => { g.z.corpses[tile(26 + i, 20)] = share * R.ditchFillMass; });
  g.z.rampRevision++; invalidate(g.state);
  return g;
}
const edgeOf = (g, from, to) => graph(g.state).adj[node(...from)].find(e => e.node === node(...to));

test('trenches: entry, exit and inside speed follow the fill table derived from config', () => {
  // The plan's table: 0/25/50/75/100% fill.
  const table = [[0, .6, 2.2, .6], [.25, .45, 1.65, .7], [.5, .3, 1.1, .8], [.75, .15, .55, .9], [1, 0, 0, 1]];
  for (const [fill, entry, exit, speed] of table) {
    const g = trenchGame([fill, fill]);
    const into = edgeOf(g, [25, 20], [26, 20]), out = edgeOf(g, [27, 20], [28, 20]), along = edgeOf(g, [26, 20], [27, 20]);
    close(trenchDepth(graph(g.state), tile(26, 20)), 1 - fill, `depth at ${fill}`);
    if (fill < 1) {
      close(into.seconds, entry, `entry delay at ${fill}`); close(out.seconds, exit, `exit delay at ${fill}`);
      assert.equal(into.transition, 'ditch-in'); assert.equal(out.transition, 'ditch-out');
    } else {
      assert.equal(into.climb, undefined, 'a full trench has no entry transition');
      assert.equal(out.climb, undefined, 'a full trench has no exit transition');
      close(into.cost, 1, 'full entry is an ordinary step'); close(out.cost, 1, 'full exit is an ordinary step');
    }
    close(along.cost, 1 / speed, `inside speed at ${fill}`);
    // A delay never replaces walking: a trench is never quicker than open ground.
    assert.ok(edgeCost(into) >= 1 - 1e-9 && edgeCost(out) >= 1 - 1e-9);
  }
});

test('trenches: steps between tiles of different fill climb or drop the depth difference', () => {
  const g = trenchGame([0, .5]);
  const up = edgeOf(g, [26, 20], [27, 20]), down = edgeOf(g, [27, 20], [26, 20]);
  assert.equal(up.transition, 'ditch-out'); close(up.seconds, R.ditchOutSeconds * .5, 'climb half a trench');
  assert.equal(down.transition, 'ditch-in'); close(down.seconds, R.ditchInSeconds * .5, 'drop half a trench');
  close(up.walk, .5 / .6 + .5 / .8, 'half a step in each tile at its own speed');
  // Ground → deep → shallower → ground climbs out the full depth in total.
  close(edgeOf(g, [27, 20], [28, 20]).seconds + up.seconds, R.ditchOutSeconds, 'total climb out');
});

function crossing(fill, open = false) {
  const g = zombieGameAt(3), a = g.z.archers[0];
  if (!open) { line(g, 'ditch', 26, 20, 27, 20); for (const x of [26, 27]) g.z.corpses[tile(x, 20)] = fill * R.ditchFillMass; g.z.rampRevision++; invalidate(g.state); }
  assert.equal(g.api.post(a.id, 25, 20).ok, true);
  g.z.archers = [a]; quietSiege(g); keepAlive(g); a.cooldown = 1e9;
  a.route = [node(25, 20), node(26, 20), node(27, 20), node(28, 20)];
  a.routeRevision = `${g.z.structureRevision}:${g.z.rampRevision}:${g.z.rubbleRevision??0}`; a.ordered = true;
  let climbed = false;
  assert.ok(until(g, () => { climbed ||= !!a.climb; return nodeOf(a) === node(28, 20); }, 20, R.dt));
  return { time: g.state.time, climbed };
}

test('trenches: crossing time falls with every quarter of fill and a full trench is open ground', () => {
  const open = crossing(0, true).time, times = [0, .25, .5, .75].map(f => crossing(f).time), full = crossing(1);
  for (let i = 1; i < times.length; i++) assert.ok(times[i] < times[i - 1] - .2, `fill ${i / 4}: ${times[i]} after ${times[i - 1]}`);
  assert.ok(times[3] > open + R.dt, 'three-quarters full still delays');
  assert.ok(Math.abs(full.time - open) <= 2 * R.dt + 1e-9, `full ${full.time} versus open ${open}`);
  assert.equal(full.climbed, false, 'no climbing transition through a full trench');
  assert.ok(times[0] > open + R.ditchInSeconds + R.ditchOutSeconds - .1, 'empty delays add to the walk');
});

test('trenches: a transition under way finishes when fill revises navigation', () => {
  for (const faction of ['zombie', 'archer']) {
    const g = trenchGame([0, 0, 0]), a = g.z.archers[0];
    let unit;
    if (faction === 'archer') {
      assert.equal(g.api.post(a.id, 26, 20).ok, true);
      g.z.archers = [a]; quietSiege(g); keepAlive(g); a.cooldown = 1e9;
      assert.equal(g.api.move([a.id], 28, 21).ok, true); unit = a;
    } else {
      g.z.archers = []; quietSiege(g); keepAlive(g);
      unit = zombie(g, 26, 20, { speed: R.zombieSpeed, hp: 1e9, maxHp: 1e9 });
    }
    assert.ok(until(g, () => unit.climb?.transition === 'ditch-out', 3, R.dt), `${faction} starts climbing out`);
    const climb = unit.climb, began = g.state.time, from = climb.from, total = climb.total;
    g.api.step(climb.total / 3);
    // Bodies fill the neighbouring trench tile: the graph is rebuilt and, for
    // the archer, the best route from its source tile now runs along the trench.
    for (let i = 0; i < Math.ceil(R.ditchFillMass); i++) addCorpse(g.state, at(27, 20));
    assert.ok(g.z.corpses[tile(27, 20)] >= R.ditchFillMass, 'the neighbouring trench is filled');
    g.api.step(R.dt);
    assert.equal(unit.climb, climb, `${faction} keeps the same transition`);
    assert.equal(unit.climb.from, from);
    assert.ok(until(g, () => !unit.climb, total, R.dt), `${faction} completes the climb`);
    assert.ok(g.state.time - began <= total + 2 * R.dt + 1e-9, `${faction} did not restart (${g.state.time - began} > ${total})`);
    assert.notEqual(nodeOf(unit), from);
  }
});

test('trenches: drawn feet follow the remaining depth while climbing out', () => {
  const g = trenchGame([.5]);
  g.z.archers = []; quietSiege(g); keepAlive(g);
  const unit = zombie(g, 26, 20, { speed: R.zombieSpeed, hp: 1e9, maxHp: 1e9 });
  close(surfaceHeight(g.state, node(26, 20)), -.5 * R.ditchDepth, 'half-full trench floor');
  assert.ok(until(g, () => unit.climb?.transition === 'ditch-out', 3, R.dt));
  const start = surfaceHeight(g.state, unit);
  g.api.step(unit.climb.total / 2);
  const middle = surfaceHeight(g.state, unit);
  assert.ok(start < middle && middle < 0, `feet rise from ${start} through ${middle}`);
});

test('trenches: congestion spreads the horde over crossings and nobody stalls beside a trench', () => {
  const r = trenchProbe('single', { count: 90, seconds: 45 });
  assert.equal(r.reentries, 0, 'no zombie re-enters a trench tile it left');
  assert.ok(r.maxStuckSeconds < 8, `longest stall beside a trench ${r.maxStuckSeconds}s`);
  assert.ok(r.crossingColumns >= 3, `crossings used: ${r.crossingColumns}`);
  // The busiest crossing's share is seed-sensitive. Seeds 1-7 and 777 measured
  // 0.49-0.76 before the continuous campaign and 0.51-0.79 after (2026-12-22),
  // so the old 0.55 bound held only for one seed. The bound guards against a
  // single crossing taking nearly the whole horde.
  assert.ok(r.busiestColumnShare <= .85, `busiest crossing share ${r.busiestColumnShare}`);
  const full = trenchProbe('full', { count: 60, seconds: 40 });
  assert.ok(full.maxStuckSeconds < 8);
});

test('trenches: corpse mass by kind is unchanged and bodies beyond full build an ordinary pile', () => {
  assert.deepEqual([R.kinds.runner.corpseMass, R.kinds.brute.corpseMass], [.8, 2]);
  const g = trenchGame([1.3]), nav = graph(g.state);
  close(nav.corpses[tile(26, 20)], 13, 'excess stays above the trench');
  const g2 = zombieGameAt(3); place(g2, 'ditch', 26, 20);
  for (let i = 0; i < 14; i++) addCorpse(g2.state, at(26, 20));
  assert.equal(g2.z.corpses[tile(26, 20)], 14, 'deaths inside stay inside, beyond the fill too');
});
