import test from 'node:test';
import assert from 'node:assert/strict';
import { CONFIG } from '../src/config.js';
import { graph, route, friendlyAdj, nodeOf, pieceHeight, rampThreshold, edgeCost } from '../src/sim/zombie/graph.js';
import { fallbackFlight, fallbackStatus } from '../src/sim/zombie/stance.js';
import { findRefuge, updateMorale } from '../src/sim/zombie/morale.js';
import { destroyPiece } from '../src/sim/zombie/combat.js';
import { ignite } from '../src/sim/zombie/fire.js';
import { zombieGame, zombieGameAt, place, line, quietSiege, zombie, tile, node, position, until, legacySave } from './zombie-helpers.js';

const R = CONFIG.zombie, dt = R.dt;
const ok = result => { assert.equal(result.ok, true, result.reason); return result; };
const gateNode = node(31, 38);
// The only ground entrance to the keep yard is the gate. Routes cannot take
// an unnoticed detour around its ends; the gate also satisfies readiness.
function yard(type = 'gate', siege = 4) {
  const g = zombieGameAt(siege); g.state.salvage = 10000;
  const wall = type === 'highgate' ? 'highwall' : 'wall';
  line(g, wall, 26, 26, 36, 26); line(g, wall, 36, 27, 36, 38);
  line(g, wall, 35, 38, 26, 38); line(g, wall, 26, 37, 26, 27);
  const gate = place(g, type, 31, 38);
  return { g, gate, a: g.z.archers[0] };
}
function battle(g, units = g.z.archers.slice(0, 1)) {
  g.z.archers = units; quietSiege(g);
  zombie(g, 1, 1, { speed: 0, hp: 1e9, maxHp: 1e9 });
  for (const a of units) a.cooldown = 1e9;
}
function walk(g, units, done, seconds = 15, gate = null) {
  let openings = 0, wasOpen = gate?.open, waited = 0;
  for (let t = 0; t < seconds && !done(); t += dt) {
    const before = units.map(a => [a.x, a.y]);
    g.api.step(dt);
    if (gate?.open && !wasOpen) openings++; wasOpen = gate?.open;
    units.forEach((a, i) => {
      assert.ok(Math.hypot(a.x - before[i][0], a.y - before[i][1]) < .3, 'movement never teleports');
      if (gate && !gate.open) {
        assert.notEqual(nodeOf(a), node(gate.x, gate.y), 'never stands in a physically closed passage');
        if (a.route?.includes(node(gate.x, gate.y)) && a.x === before[i][0] && a.y === before[i][1]) waited++;
      }
    });
  }
  assert.ok(done(), 'movement completed');
  return { openings, waited };
}

test('automatic gate navigation 1: a single preparation post uses a closed automatic passage', () => {
  const { g, gate, a } = yard();
  const preview = ok(g.api.previewPost(a.id, 31, 40));
  assert.ok(preview.access.path.map(nodeOf).includes(gateNode));
  ok(g.api.post(a.id, 31, 40)); assert.equal(nodeOf(a), node(31, 40));
  assert.equal(gate.mode, 'auto'); assert.equal(gate.open, false);
  assert.equal(graph(g.state).walk[gateNode], 0, 'physical graph remains closed');
  assert.ok(route(g.state, node(31, 37), [node(31, 40)]).includes(gateNode));
  assert.equal(route(g.state, node(31, 37), [node(31, 40)], { hostile: true }), null);
});

test('automatic gate navigation 2: preparation group deployment crosses it without posting in the passage', () => {
  const { g, gate } = yard(), ids = g.z.archers.slice(0, 5).map(a => a.id);
  ok(g.api.postGroup(ids, 29, 40, 33, 40));
  assert.ok(g.z.archers.filter(a => ids.includes(a.id)).every(a => Math.floor(a.y) === 40 && nodeOf(a) !== gateNode));
  assert.equal(gate.open, false);
  assert.equal(g.api.previewPost(ids[0], 31, 38).ok, false, 'an automatic passage is not a post');
  assert.equal(g.api.setFallback(ids, 31, 38).ok, false, 'nor a fallback');
});

test('a group sent just inside an automatic gate spreads inside, never out through it', () => {
  const { g, gate } = yard(), units = g.z.archers.slice(0, 8), ids = units.map(a => a.id);
  ok(g.api.postGroup(ids, 31, 37, 31, 37)); assert.ok(units.every(a => a.y < 38), 'preparation spread');
  battle(g, units); const r = ok(g.api.move(ids, 31, 37));
  assert.ok(r.assignments.every(p => p.y < 38), 'battle spread'); assert.equal(gate.open, false);
});

for (const kind of ['archer', 'sniper', 'flamer']) test(`automatic gate navigation 3: ${kind} requests only its next step, waits visibly and crosses physically`, () => {
  const { g, gate, a } = yard(); a.kind = kind;
  g.z.archers = [a];
  ok(g.api.post(a.id, 31, 35)); battle(g, [a]);
  ok(g.api.move([a.id], 31, 40));
  g.api.step(dt); assert.equal(g.api.gateStatus(gate.id).motion, null, 'two steps away does not request opening');
  const { waited } = walk(g, [a], () => nodeOf(a) === node(31, 40) && !a.route, 10, gate);
  assert.ok(waited >= Math.floor(R.gateOpenSeconds / dt) - 2, 'opening produces a visible wait');
});

test('automatic gate navigation 4-5: a group shares one opening, then the gate closes after the last soldier clears', () => {
  const { g, gate } = yard(), units = g.z.archers.slice(0, 4);
  units.forEach((a, i) => ok(g.api.post(a.id, 29 + i, 36)));
  battle(g, units); ok(g.api.move(units.map(a => a.id), 31, 41));
  const { openings } = walk(g, units, () => units.every(a => !a.route && a.y > 38.99), 15, gate);
  assert.equal(openings, 1);
  assert.ok(until(g, () => !gate.open && !gate.motion, R.gateHoldSeconds + R.gateCloseSeconds + 2));
  assert.equal(g.api.gateStatus(gate.id).users, 0);
});

for (const faction of ['soldier', 'zombie', 'both']) test(`automatic gate navigation 6: ${faction} obstruction accepts Locked and delays closure until clear`, () => {
  const { g, gate, a } = yard(); battle(g, [a]);
  ok(g.api.setGateMode(gate.id, 'open'));
  if (faction !== 'zombie') position(a, 31, 38);
  const z = faction !== 'soldier' ? zombie(g, 31, 38, { speed: 0, hp: 1e9 }) : null;
  ok(g.api.setGateMode(gate.id, 'locked')); g.api.step(dt);
  const status = g.api.gateStatus(gate.id);
  assert.equal(status.open, true); assert.equal(status.obstructed, faction);
  assert.match(status.message, /[Ww]aiting to close/);
  position(a, 31, 36); if (z) { position(z, 31, 40); z._moveTo = null; }
  assert.ok(until(g, () => !gate.open, R.gateCloseSeconds + 1));
});

test('automatic gate navigation 6: a closing gate reverses when a unit is stepping into its passage', () => {
  const { g, gate, a } = yard(); battle(g, [a]);
  ok(g.api.setGateMode(gate.id, 'open')); ok(g.api.setGateMode(gate.id, 'auto'));
  assert.ok(until(g, () => g.api.gateStatus(gate.id).motion === 'closing', 2));
  const z = zombie(g, 31, 39, { speed: 0, hp: 1e9 }); z._moveTo = gateNode;
  g.api.step(dt); assert.equal(gate.open, true);
  assert.notEqual(g.api.gateStatus(gate.id).motion, 'closing');
});

test('automatic gate navigation 7-8: zombies use an open gate but never open or cross a closed automatic gate', () => {
  const { g, gate } = yard(); battle(g, []);
  const z = zombie(g, 31, 40, { hp: 1e9, speed: .5 }); gate.hp = gate.maxHp = 1e9;
  for (let t = 0; t < 3; t += dt) { g.api.step(dt); assert.equal(gate.open, false); assert.equal(gate.motion ?? null, null); assert.ok(z.y >= 39); }
  assert.equal(route(g.state, node(31, 40), [node(31, 37)], { hostile: true }), null);
  ok(g.api.setGateMode(gate.id, 'open'));
  assert.ok(route(g.state, node(31, 40), [node(31, 37)], { hostile: true }).includes(gateNode));
  assert.ok(until(g, () => z.y < 38, 12), 'zombie walks through the physically open passage');
});

test('automatic gate navigation 9: Locked blocks friendly access and names the gate to fix', () => {
  const { g, gate, a } = yard(); ok(g.api.setGateMode(gate.id, 'locked'));
  const p = g.api.previewPost(a.id, 31, 40);
  assert.equal(p.ok, false); assert.match(p.reason, /[Ll]ocked gate/);
  assert.deepEqual({ x: p.access.fix.x, y: p.access.fix.y }, { x: 31, y: 38 });
  assert.equal(route(g.state, node(31, 37), [node(31, 40)]), null);
  assert.match(g.api.gateStatus(gate.id).message, /[Ll]ocked/);
});

test('automatic gate navigation 10: Hold Open stays open without users; wrapper toggles back to Automatic', () => {
  const { g, gate, a } = yard(); battle(g, [a]);
  assert.deepEqual(g.api.setGate(gate.id, true), { ok: true, mode: 'open', open: true });
  g.api.step(4); assert.equal(gate.open, true); assert.equal(g.api.gateStatus(gate.id).users, 0);
  ok(g.api.setGate(gate.id)); assert.equal(gate.mode, 'auto');
  assert.ok(until(g, () => !gate.open, 3));
  assert.equal(g.api.setGateMode(a.id, 'auto').ok, false);
  assert.equal(g.api.setGateMode(gate.id, 'closed').ok, false);
  assert.equal(g.api.gateStatus(a.id), null);
});

test('zombie hunters take a physical detour instead of planning a friendly automatic-gate shortcut', () => {
  const g = zombieGame(), a = g.z.archers[0];
  place(g, 'wall', 30, 20); place(g, 'wall', 32, 20);
  const gate = place(g, 'gate', 31, 20);
  ok(g.api.post(a.id, 31, 19)); battle(g, [a]);
  const hunter = zombie(g, 31, 21, { hp: 1e9 });
  g.api.step(.3);
  assert.equal(gate.hp, gate.maxHp, 'hunter does not bash the closed shortcut');
  assert.notEqual(hunter._moveTo, node(31, 20));
  assert.notEqual(hunter.x, 31.5, 'hunter walks around the wall');
  assert.equal(gate.open, false);
});

for (const mode of ['auto', 'locked']) test(`horde arrival preserves a soldier in a ${mode} passage and closure waits until it clears`, () => {
  const { g, gate, a } = yard();
  ok(g.api.setGateMode(gate.id, 'open')); ok(g.api.post(a.id, 31, 38));
  ok(g.api.setGateMode(gate.id, mode)); assert.equal(gate.open, true);
  battle(g, [a]);
  assert.equal(gate.open, true); assert.equal(gate.motion ?? null, null);
  assert.equal(nodeOf(a), gateNode, 'horde arrival does not relocate the soldier');
  assert.equal(graph(g.state).walk[nodeOf(a)], 1);
  ok(g.api.move([a.id], 31, 36));
  assert.ok(until(g, () => !a.route && nodeOf(a) === node(31, 36), 5));
  assert.ok(until(g, () => !gate.open && !gate.motion, R.gateHoldSeconds + R.gateCloseSeconds + .2));
});

// SPEC §16.33: running preparation uses battle gate timing, so a blocked
// Locked gate closes over gateCloseSeconds once clear, not instantly.
test('preparation accepts a blocked closing mode and closes once the passage clears', () => {
  const { g, gate, a } = yard(); ok(g.api.setGateMode(gate.id, 'open')); ok(g.api.post(a.id, 31, 38));
  ok(g.api.setGateMode(gate.id, 'locked')); assert.equal(gate.open, true);
  assert.equal(g.api.gateStatus(gate.id).obstructed, 'soldier');
  ok(g.api.post(a.id, 31, 36)); assert.equal(g.api.gateStatus(gate.id).motion, 'closing');
  g.api.prepTick(R.gateCloseSeconds + .2); assert.equal(gate.open, false); assert.equal(gate.motion ?? null, null);
});

test('automatic hold lasts 0.6 seconds and motion-only ticks preserve revision and cached navigation', () => {
  const { g, gate, a } = yard(); ok(g.api.post(a.id, 31, 37)); battle(g, [a]);
  ok(g.api.move([a.id], 31, 40)); g.api.step(dt);
  const openingRevision = g.z.structureRevision, openingGraph = graph(g.state);
  g.api.step(dt); assert.equal(g.z.structureRevision, openingRevision); assert.equal(graph(g.state), openingGraph);
  assert.ok(until(g, () => gate.open, 1, dt));
  // Remove the user at a fixed tick so the hold interval has a known start.
  a.route = null; a.ordered = false; delete a._moveTo; position(a, 31, 36);
  const revision = g.z.structureRevision, nav = graph(g.state);
  g.api.step(R.gateHoldSeconds - 2 * dt);
  assert.equal(g.api.gateStatus(gate.id).motion, null); assert.equal(gate.open, true);
  assert.equal(g.z.structureRevision, revision); assert.equal(graph(g.state), nav);
  g.api.step(3 * dt); assert.equal(g.api.gateStatus(gate.id).motion, 'closing'); assert.equal(gate.open, true);
});

test('automatic gate navigation 11: destruction drops motion and makes a physical ground breach', () => {
  const { g, gate, a } = yard(); ok(g.api.post(a.id, 31, 37)); battle(g, [a]);
  ok(g.api.move([a.id], 31, 40)); g.api.step(.1);
  assert.equal(g.api.gateStatus(gate.id).motion, 'opening');
  destroyPiece(g.state, gate);
  assert.equal(gate.motion ?? null, null); assert.equal(graph(g.state).walk[gateNode], 1);
  assert.ok(route(g.state, node(31, 37), [node(31, 40)], { hostile: true }));
});

test('automatic gate navigation 12: fallback, To Keep and Rally retain real routes through the automatic gate', () => {
  const { g, gate, a } = yard(); ok(g.api.post(a.id, 31, 40));
  ok(g.api.setFallback([a.id], 31, 36)); assert.equal(fallbackStatus(g.state, a), 'available');
  assert.ok(fallbackFlight(g.state, a).includes(gateNode)); battle(g, [a]);
  ok(g.api.fallBack([a.id])); assert.ok(a.route.includes(gateNode));
  walk(g, [a], () => !a.route && a.y < 38, 10, gate);
  position(a, 31, 40); a.route = null; ok(g.api.toKeep([a.id])); assert.ok(a.route.includes(gateNode));
  a.moraleState = 'routing'; a.morale = 40; ok(g.api.rally([a.id])); assert.ok(a.route.includes(gateNode));
});

test('automatic gate navigation 12: rout and refuge planning can escape through it without stopping in it', () => {
  const { g, gate, a } = yard(); ok(g.api.post(a.id, 31, 39)); ok(g.api.setFallback([a.id], 31, 33));
  battle(g, [a]); zombie(g, 31, 41, { speed: 0, hp: 1e9 });
  a.morale = 0; updateMorale(g.state, a, R.morale.evalSeconds);
  assert.equal(a.moraleState, 'routing'); assert.ok(a.route.includes(gateNode));
  assert.notEqual(a.route.at(-1), gateNode);
  const refuge = findRefuge(g.state, a); assert.ok(refuge); assert.notEqual(refuge.at(-1), gateNode);
  walk(g, [a], () => a.y < 38, 10, gate);
});

test('automatic gate navigation 12: alarms and conditional group movement cross it and expose the threat tile', () => {
  const { g, gate, a } = yard(); ok(g.api.post(a.id, 31, 40));
  const id = ok(g.api.createGroup([a.id], 'Reserve')).id;
  ok(g.api.addOrder(id, { cond: { type: 'zoneEntered', zone: 'north', count: 1 }, action: { type: 'soundAlarm', alarm: 'north' } }));
  ok(g.api.addOrder(id, { cond: { type: 'alarmSounded', alarm: 'north' }, action: { type: 'toKeep' } }));
  battle(g, [a]); g.z.zombies[0].hp = 0;
  zombie(g, 31, 5, { speed: 0, hp: 1e9 }); g.api.step(.75);
  assert.ok(a.route?.includes(gateNode));
  const alarm = g.api.commandFeed().find(e => e.kind === 'alarm'); assert.ok(alarm);
  assert.deepEqual(alarm.at, { x: 31, y: 5 });
  walk(g, [a], () => a.y < 38, 10, gate);
});

test('friendly graph is lazy, cached, preserves physical adjacency and charges opening time on entry', () => {
  const empty = zombieGame(); assert.equal(friendlyAdj(graph(empty.state)), graph(empty.state).adj);
  const { g, gate } = yard(), nav = graph(g.state), adj = friendlyAdj(nav);
  assert.equal(friendlyAdj(nav), adj); assert.notEqual(adj, nav.adj);
  assert.equal(nav.adj[node(31, 37)].some(e => e.node === gateNode), false);
  const edge = adj[node(31, 37)].find(e => e.node === gateNode); assert.ok(edge);
  ok(g.api.setGateMode(gate.id, 'open'));
  assert.equal(friendlyAdj(graph(g.state)), graph(g.state).adj);
  assert.ok(Math.abs(edgeCost(edge, R.archerSpeed) - edgeCost(graph(g.state).adj[node(31, 37)].find(e => e.node === gateNode), R.archerSpeed) - R.gateOpenSeconds * R.archerSpeed) < 1e-9);
});

test('friendly gate edges retain ditch transitions and half-wall vault rules', () => {
  const g = zombieGameAt(3); place(g, 'wall', 19, 20); place(g, 'wall', 21, 20); const gate = place(g, 'gate', 20, 20);
  place(g, 'ditch', 20, 19); place(g, 'halfwall', 20, 21);
  const closed = friendlyAdj(graph(g.state)), steps = [[node(20, 19), node(20, 20)], [node(20, 20), node(20, 19)], [node(20, 20), node(20, 21)], [node(20, 21), node(20, 20)]];
  const edges = steps.map(([a, b]) => closed[a].find(e => e.node === b));
  ok(g.api.setGateMode(gate.id, 'open')); const physical = graph(g.state).adj;
  steps.forEach(([a, b], i) => {
    const { gateWaitSeconds, ...extra } = edges[i];
    assert.deepEqual(extra, physical[a].find(e => e.node === b));
    assert.equal(gateWaitSeconds ?? 0, b === node(20, 20) ? R.gateOpenSeconds : 0);
  });
});

test('high gate 1-2: locked before Siege 4 and available with the frozen balance at Siege 4', () => {
  const early = zombieGameAt(3, 123, { keepLevel: 1 }); assert.match(early.api.preview('highgate', 20, 20).reason, /Keep Level 2/);
  const g = zombieGameAt(4); place(g, 'highwall', 19, 20); place(g, 'highwall', 21, 20);
  const gate = place(g, 'highgate', 20, 20);
  assert.equal(gate.maxHp, 200); assert.equal(gate.mode, 'auto'); assert.equal(gate.open, false);
  assert.equal(R.prices.highgate, 70); assert.equal(R.highGateBreachCost, 40);
  assert.equal(R.charge.resistance.highgate, .8); assert.equal(g.api.gateStatus(gate.id).name, 'High Gate');
});

test('high gate 3: needs opposite carried high decks, accepts high-wall replacement and planned multi-tile strokes', () => {
  const g = zombieGameAt(4); g.state.salvage = 5000;
  assert.match(g.api.preview('highgate', 20, 20).reason, /high|height 3/i);
  place(g, 'wall', 19, 20); place(g, 'wall', 21, 20); assert.equal(g.api.preview('highgate', 20, 20).ok, false);
  place(g, 'highwall', 29, 20); place(g, 'highwall', 33, 20);
  const preview = g.api.previewLine('highgate', 30, 20, 32, 20); assert.ok(preview.tiles.every(t => t.ok));
  assert.ok(g.api.placeLine('highgate', 30, 20, 32, 20).tiles.every(t => t.ok));
  line(g, 'highwall', 39, 20, 41, 20); const salvage = g.state.salvage; place(g, 'highgate', 40, 20);
  assert.equal(salvage - g.state.salvage, R.prices.highgate - R.prices.highwall);
});

test('high gate 4 and 10: joins high decks at height 3, never joins standard battlements or creates a height transition', () => {
  const g = zombieGameAt(4); g.state.salvage = 5000;
  place(g, 'highstairs', 18, 20, { dir: 's' }); place(g, 'highwall', 19, 20); place(g, 'highwall', 21, 20);
  const gate = place(g, 'highgate', 20, 20); place(g, 'wall', 20, 19);
  assert.equal(pieceHeight(gate), 3); assert.equal(rampThreshold(graph(g.state), tile(20, 20)), R.rampAtHigh);
  assert.ok(route(g.state, node(19, 20, 1), [node(21, 20, 1)]).includes(node(20, 20, 1)));
  assert.equal(graph(g.state).adj[node(20, 20, 1)].some(e => e.node === node(20, 19, 1)), false);
  assert.equal(route(g.state, node(20, 20, 1), [node(20, 19, 1)]), null);
  ok(g.api.post(g.z.archers[0].id, 20, 20, 1));
});

test('high gate 5-7: ground passage follows all three modes and automatic battle timing', () => {
  const { g, gate, a } = yard('highgate'); ok(g.api.post(a.id, 31, 37));
  ok(g.api.setGateMode(gate.id, 'locked')); assert.equal(route(g.state, node(31, 37), [node(31, 40)]), null);
  ok(g.api.setGateMode(gate.id, 'open')); assert.equal(graph(g.state).walk[gateNode], 1);
  ok(g.api.setGateMode(gate.id, 'auto'));
  assert.ok(until(g, () => !gate.open && !gate.motion, R.gateHoldSeconds + R.gateCloseSeconds + .2));
  assert.equal(graph(g.state).walk[gateNode], 0);
  battle(g, [a]); ok(g.api.move([a.id], 31, 40));
  assert.ok(walk(g, [a], () => !a.route && nodeOf(a) === node(31, 40), 10, gate).waited > 0);
});

test('high gate 8: damage, repair, demolition and destruction use standard gate accounting and navigation', () => {
  const { g, gate } = yard('highgate'); gate.hp = gate.maxHp / 2;
  assert.equal(g.api.repairPrice(gate.x, gate.y), R.prices.highgate / 4);
  ok(g.api.repair(gate.x, gate.y)); assert.equal(gate.hp, gate.maxHp);
  assert.equal(ok(g.api.demolish(gate.x, gate.y)).refund, Math.floor(R.prices.highgate / 2 + R.prices.highgate / 4));
  assert.equal(graph(g.state).walk[gateNode], 1);
  const next = place(g, 'highgate', gate.x, gate.y); battle(g, []); next.hp = 1;
  for (let i = 0; i < 24; i++) zombie(g, 31, 39, { speed: 0, hp: 1e9 }); assert.ok(until(g, () => next.destroyed, 5));
  assert.equal(graph(g.state).walk[gateNode], 1); assert.equal(graph(g.state).decks[gateNode], null);
});

test('high gate 8: charges apply its 0.8 resistance and contact fire burns it through the usual destruction path', () => {
  const g = zombieGameAt(8); g.state.salvage = 5000;
  place(g, 'highwall', 19, 20); place(g, 'highwall', 21, 20); const gate = place(g, 'highgate', 20, 20);
  const charge = place(g, 'charge', 20, 21); ok(g.api.configureCharge(charge.id, { mode: 'manual' })); battle(g, []);
  ok(g.api.detonateCharge(charge.id));
  const expected = R.charge.structureDamage * (1 - 1 / R.charge.blastRadius) * .8;
  assert.ok(Math.abs(gate.maxHp - gate.hp - expected) < 1e-6);
  const torch = zombie(g, 20, 21, { speed: 0, hp: 1e9 }); assert.equal(ignite(g.state, torch), true);
  g.api.step(R.fire.pieceIgnite + R.fire.spreadEvery + dt); assert.ok(gate.burning > 0);
  assert.ok(g.z.structures.filter(s => s.type === 'highwall').every(s => !(s.burning > 0)));
  gate.hp = 1; torch.hp = 0; g.api.step(1);
  assert.equal(gate.destroyed, true); assert.equal(graph(g.state).walk[tile(20, 20)], 1);
});

test('high gate 9: upgrading preserves id, mode, open and proportional HP, charging only the price difference', () => {
  const g = zombieGameAt(4); place(g, 'wall', 19, 20); place(g, 'wall', 21, 20);
  const gate = place(g, 'gate', 20, 20); gate.hp = gate.maxHp / 2; ok(g.api.setGateMode(gate.id, 'open'));
  place(g, 'highwall', 19, 20); place(g, 'highwall', 21, 20);
  const salvage = g.state.salvage, id = gate.id; const upgraded = place(g, 'highgate', 20, 20);
  assert.equal(upgraded.id, id); assert.equal(upgraded.mode, 'open'); assert.equal(upgraded.open, true);
  assert.equal(upgraded.hp, R.pieceHp.highgate / 2); assert.equal(salvage - g.state.salvage, R.prices.highgate - R.prices.gate);
});

test('high gate 9: an anchored span refuses a gate upgrade with the high-wall conversion reason', () => {
  const g = zombieGameAt(7); g.state.salvage = 5000;
  line(g, 'wall', 18, 20, 20, 20); const gate = place(g, 'gate', 19, 20); place(g, 'wall', 19, 24);
  ok(g.api.placeBridge(19, 20, 19, 24));
  const refused = g.api.preview('highgate', 19, 20); assert.equal(refused.ok, false); assert.match(refused.reason, /[Aa]nchor|span|bridge/);
  assert.equal(gate.type, 'gate'); assert.equal(g.api.place('highgate', 19, 20).reason, refused.reason);
});

test('gate saves migrate old open/closed modes, round-trip high gates and reject corrupt values', () => {
  const { g, gate } = yard('highgate'); line(g, 'wall', 18, 20, 20, 20);
  const gate2 = place(g, 'gate', 19, 20); ok(g.api.setGateMode(gate.id, 'locked'));
  ok(g.api.setGateMode(gate2.id, 'open')); const saved = JSON.parse(g.api.saveZombie());
  const copy = zombieGame(); ok(copy.api.loadZombie(JSON.stringify(saved)));
  assert.deepEqual(copy.z.structures, g.z.structures); assert.equal(copy.state.siegeIndex, g.state.siegeIndex);
  for (const oldOpen of [false, true]) {
    const legacy = legacySave(g), s = legacy.state.zombie.structures.find(s => s.id === gate2.id);
    delete s.mode; s.open = oldOpen; const loaded = zombieGame(); ok(loaded.api.loadZombie(JSON.stringify(legacy)));
    assert.equal(loaded.z.structures.find(s => s.id === gate2.id).mode, oldOpen ? 'open' : 'auto');
  }
  for (const [key, value] of [['mode', 'closed'], ['mode', null], ['open', 'yes'], ['open', 1]]) {
    const bad = structuredClone(saved); bad.state.zombie.structures.find(s => s.id === gate.id)[key] = value;
    assert.equal(zombieGame().api.loadZombie(JSON.stringify(bad)).ok, false, `${key}=${value} is corrupt`);
  }
  gate.motion = { to: 'open', remaining: .3, total: .6 };
  assert.equal(JSON.parse(g.api.saveZombie()).state.zombie.structures.find(s => s.id === gate.id).motion, undefined, 'motion is never persisted');
});

test('gate simulation is deterministic across the same seed, commands and fixed steps', () => {
  const run = () => {
    const { g, gate, a } = yard(); ok(g.api.post(a.id, 31, 36)); battle(g, [a]); ok(g.api.move([a.id], 31, 41));
    const history = [];
    for (let i = 0; i < 400; i++) { g.api.step(dt); history.push([a.x, a.y, gate.open, gate.motion ? { ...gate.motion } : null, g.z.structureRevision]); }
    return history;
  };
  assert.deepEqual(run(), run());
});

for (const state of ['ordered', 'withdrawing', 'routing']) test(`gate revision never restarts a soldier's in-progress stair climb (${state})`, () => {
  const g = zombieGame(), a = g.z.archers[0]; place(g, 'stairs', 20, 20, { dir: 's' }); place(g, 'wall', 21, 20);
  place(g, 'wall', 39, 20); place(g, 'wall', 41, 20); const gate = place(g, 'gate', 40, 20);
  ok(g.api.post(a.id, 20, 21)); battle(g, [a]); ok(g.api.move([a.id], 21, 20, 1));
  g.api.step(.1); assert.ok(a.climb); const before = a.climb.remaining, target = a.climb.to;
  if (state === 'withdrawing') a.withdrawing = true;
  if (state === 'routing') { a.moraleState = 'routing'; a.ordered = false; }
  ok(g.api.setGateMode(gate.id, 'open')); g.api.step(dt);
  assert.equal(a.climb.to, target); assert.ok(a.climb.remaining < before, 'existing climb makes progress after unrelated revision');
  assert.ok(until(g, () => a.layer === 1, R.stairClimbSeconds + .2));
});

test('gate revision preserves zombie stair climbs and committed walking steps', () => {
  const g = zombieGame(); place(g, 'stairs', 20, 20, { dir: 's' }); place(g, 'wall', 39, 20); place(g, 'wall', 41, 20);
  const gate = place(g, 'gate', 40, 20); battle(g, []);
  const z = zombie(g, 20, 21, { hp: 1e9 });
  const edge = graph(g.state).adj[node(20, 21)].find(e => e.node === node(20, 20, 1));
  z.node = node(20, 21); z.climb = { from: z.node, to: edge.node, remaining: .4, total: edge.seconds, stair: true };
  ok(g.api.setGateMode(gate.id, 'open')); g.api.step(dt);
  assert.ok(z.climb); assert.equal(z.climb.to, edge.node); assert.ok(z.climb.remaining < .4);
  const walker = zombie(g, 31, 20, { hp: 1e9 }); walker.node = node(31, 20); walker._moveTo = node(31, 21);
  ok(g.api.setGateMode(gate.id, 'locked')); const oldY = walker.y; g.api.step(dt);
  assert.equal(walker._moveTo, node(31, 21)); assert.ok(walker.y > oldY);
});
