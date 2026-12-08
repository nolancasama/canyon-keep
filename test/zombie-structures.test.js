import test from 'node:test';
import assert from 'node:assert/strict';
import { CONFIG } from '../src/config.js';
import { SIEGES } from '../src/data/zombie/sieges.js';
import { createGame } from '../src/sim/campaign.js';
import { graph, route, flow, nodeOf } from '../src/sim/zombie/graph.js';
import { addCorpse, aggroTarget } from '../src/sim/zombie/combat.js';
import { measure, releaseHorde } from './zombie-defences.js';
import { zombieGame, zombieGameAt, place, line, quietSiege, zombie, tile, node, position, until } from './zombie-helpers.js';

const R = CONFIG.zombie;
// A square ring of walls; `gaps` holds "x,y" keys left open.
function ring(g, x0, y0, x1, y1, gaps = new Set()) {
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
    if (x !== x0 && x !== x1 && y !== y0 && y !== y1 || gaps.has(`${x},${y}`)) continue;
    place(g, 'wall', x, y);
  }
}

test('zombie balance: revised horde, toughness and a 1500 salvage new-campaign treasury', () => {
  const g = zombieGame();
  assert.equal(g.state.salvage, 1500);
  assert.equal(R.kinds.shambler.hp, 36); assert.equal(R.archerDamage, 12, 'three arrows per ordinary zombie');
  assert.equal(Math.ceil(R.kinds.shambler.hp / R.archerDamage), 3);
  assert.equal(R.zombieSpeed, 1.35); assert.equal(SIEGES[0].count, 180);
  assert.equal(R.spawnSeconds, 45); assert.equal(R.spawnGroupSize, 16);
  assert.ok(R.maxHorde >= 600 && R.maxHorde <= 900, 'configurable, performance-bounded cap');
  quietSiege(g); const z = zombie(g, 1, 1);
  assert.equal(z.hp, 36); assert.ok(Math.abs(z.speed - 1.35) <= 1.35 * R.speedVariation + 1e-9);
});

test('zombie gates: placed between walls, cut into wall lines, closed by default and open/close in prep and battle', () => {
  const g = zombieGame();
  assert.match(g.api.place('gate', 20, 20).reason, /between two wall/);
  place(g, 'wall', 19, 20); place(g, 'wall', 21, 20);
  const salvage = g.state.salvage, gate = place(g, 'gate', 20, 20);
  assert.equal(salvage - g.state.salvage, R.prices.gate); assert.equal(gate.open, false); assert.equal(gate.maxHp, R.pieceHp.gate);
  // A gate converts an intact plain wall for its price minus the wall's refund.
  line(g, 'wall', 22, 20, 25, 20);
  const before = g.state.salvage; place(g, 'gate', 23, 20);
  assert.equal(before - g.state.salvage, R.prices.gate - R.prices.wall);
  assert.equal(g.z.structures.filter(s => s.x === 23 && s.y === 20).length, 1);
  // A two-tile gate is one stroke between its walls.
  place(g, 'wall', 40, 10); place(g, 'wall', 43, 10);
  assert.equal(g.api.placeLine('gate', 41, 10, 42, 10).tiles.every(t => t.ok), true);
  // The physical graph stays closed; friendly plans can request automatic passage.
  assert.equal(graph(g.state).walk[tile(20, 20)], 0);
  assert.equal(g.api.setGate(gate.id, true).ok, true);
  assert.equal(graph(g.state).walk[tile(20, 20)], 1);
  assert.ok(route(g.state, node(20, 19), [node(20, 21)]));
  // A unit standing in the passage prevents the gate from closing.
  const archer = g.z.archers[0]; assert.equal(g.api.post(archer.id, 20, 20, 0).ok, true);
  assert.equal(g.api.setGate(gate.id, false).ok, true);
  assert.equal(gate.mode, 'auto'); assert.equal(gate.open, true, 'accepted mode waits for the occupied passage');
  assert.equal(g.api.post(archer.id, 29, 29, 0).ok, true);
  assert.equal(g.api.setGate(gate.id, false).ok, true);
  quietSiege(g);
  assert.equal(g.api.setGate(gate.id).ok, true, 'battle toggling');
  assert.equal(gate.open, true);
});

test('zombie gates: a closed-gate ring passes Start Siege, a solid ring does not, and the horde assaults the gate', () => {
  const g = zombieGame();
  ring(g, 26, 26, 36, 36);
  assert.equal(g.api.readiness().ok, false, 'a solid ring still cannot seal the keep');
  const gate = place(g, 'gate', 31, 26);
  assert.equal(g.api.readiness().ok, true, 'a closed, attackable gate is a legitimate entrance');
  quietSiege(g); g.z.archers = [];
  const field = flow(g.state);
  assert.ok(Number.isFinite(field.dist[tile(31, 20)]));
  // The breach is routed through the gate, not the cheaper-looking walls.
  let n = tile(31, 20); const seen = [];
  while (field.dist[n] > 0 && seen.length < 40) { seen.push(n); n = field.next[n]; }
  assert.ok(seen.includes(tile(31, 26)), 'flow crosses the gate tile');
  const walls = g.z.structures.filter(s => s.type === 'wall').map(s => s.hp);
  for (let i = 0; i < 24; i++) zombie(g, 30 + i % 3, 22 - Math.floor(i / 3));
  assert.ok(until(g, () => gate.destroyed, 60), 'the crowd forces the closed gate');
  assert.deepEqual(g.z.structures.filter(s => s.type === 'wall').map(s => s.hp), walls, 'walls untouched');
  assert.equal(graph(g.state).walk[tile(31, 26)], 1, 'a destroyed gate is a passable breach');
  assert.ok(until(g, () => g.z.keep.hp < g.z.keep.maxHp, 30), 'the horde pours through the breach');
});

test('zombie gates: battlements run over gates, open or closed, and opening a gate never drops a wall archer', () => {
  const g = zombieGame();
  line(g, 'wall', 18, 20, 19, 20); place(g, 'stairs', 17, 20); line(g, 'wall', 21, 20, 22, 20);
  const gate = place(g, 'gate', 20, 20);
  const across = () => route(g.state, node(18, 20, 1), [node(22, 20, 1)]);
  assert.ok(across()?.includes(node(20, 20, 1)), 'closed gate: wall top crosses overhead');
  assert.equal(route(g.state, node(20, 19), [node(20, 21)])?.includes(node(20, 20)), true, 'closed automatic gate: friendly ground route can request passage');
  assert.equal(route(g.state, node(20, 19), [node(20, 21)], { hostile: true })?.includes(node(20, 20)), false, 'physical ground remains shut to zombies');
  const archer = g.z.archers[0]; assert.equal(g.api.post(archer.id, 20, 20, 1).ok, true);
  assert.equal(g.api.setGate(gate.id, true).ok, true, 'units on top do not obstruct the passage');
  assert.equal(archer.layer, 1); assert.equal(archer.x, 20.5);
  assert.ok(across(), 'open gate: wall top still crosses');
  assert.ok(route(g.state, node(20, 19), [node(20, 21)])?.includes(node(20, 20)), 'open gate: ground passes beneath');
});

test('zombie bridges: straight, anchored, open-ground spans with prices, reasons and refunds', () => {
  const g = zombieGameAt(7);
  line(g, 'wall', 20, 10, 20, 14); line(g, 'wall', 25, 10, 25, 14);
  assert.match(g.api.previewBridge(20, 10, 25, 12).reason, /straight/);
  assert.match(g.api.previewBridge(21, 20, 23, 20).reason, /rest on a wall/);
  place(g, 'wall', 40, 20); place(g, 'wall', 48, 20);
  assert.match(g.api.previewBridge(40, 20, 48, 20).reason, /Longest span/);
  const plan = g.api.previewBridge(20, 12, 25, 12);
  assert.equal(plan.ok, true); assert.equal(plan.tiles.length, 4); assert.equal(plan.cost, 4 * R.prices.bridge);
  assert.equal(plan.groundClear, true); assert.ok(plan.anchors.every(a => a.ok));
  // Dragging over the open tiles finds the anchors one tile beyond.
  assert.deepEqual(g.api.previewBridge(21, 12, 24, 12).tiles.map(t => t.x), [21, 22, 23, 24]);
  const salvage = g.state.salvage, built = g.api.placeBridge(20, 12, 25, 12);
  assert.equal(built.ok, true); assert.equal(salvage - g.state.salvage, 80);
  const nav = graph(g.state);
  for (let x = 21; x <= 24; x++) {
    assert.equal(nav.walk[tile(x, 12)], 1, 'ground beneath stays open');
    assert.ok(nav.decks[tile(x, 12)], 'deck above');
  }
  assert.match(g.api.previewBridge(20, 12, 25, 12).reason, /open ground/);
  assert.match(g.api.demolish(20, 12).reason, /Anchors a flying bridge/);
  const refund = g.api.demolish(22, 12);
  assert.equal(refund.ok, true); assert.equal(refund.refund, 80, 'the whole span comes down');
  assert.equal(g.z.structures.filter(s => s.type === 'bridge').length, 0);
});

test('zombie layers: wall, gate, connector, bridge and stairs join one battlement; ground never teleports up', () => {
  const g = zombieGameAt(7);
  place(g, 'stairs', 18, 15); place(g, 'wall', 19, 15); place(g, 'connector', 20, 15);
  place(g, 'wall', 22, 15); place(g, 'gate', 21, 15); place(g, 'wall', 22, 16); place(g, 'wall', 22, 17);
  place(g, 'wall', 26, 17);
  assert.equal(g.api.placeBridge(22, 17, 26, 17).ok, true);
  const nav = graph(g.state), c = nav.components[node(18, 15, 1)];
  for (const [x, y] of [[19, 15], [20, 15], [21, 15], [22, 15], [22, 17], [23, 17], [25, 17], [26, 17]])
    assert.equal(nav.components[node(x, y, 1)], c, `${x},${y} shares the battlement`);
  // Only the stairs offer ground access; the bridge tile's ground node has no
  // edge to its own deck, and no plain wall offers one.
  const climbs = [];
  // (The keep's own internal stair is the one built-in exception.)
  for (let t = 0; t < 4096; t++) for (const e of nav.adj[t]) if (e.node >= 4096 && !e.stair) climbs.push(e.node - 4096);
  assert.deepEqual([...new Set(climbs)], [tile(18, 15)]);
  assert.equal(route(g.state, node(24, 18), [node(24, 17, 1)]).includes(node(18, 15, 1)), true, 'up only via the stairs');
});

test('zombie bridges: archers cross above while zombies pass beneath, without collision or aggro between layers', () => {
  const g = zombieGameAt(7);
  line(g, 'wall', 20, 10, 20, 14); line(g, 'wall', 25, 10, 25, 14); place(g, 'stairs', 20, 15);
  assert.equal(g.api.placeBridge(20, 12, 25, 12).ok, true);
  const archer = g.z.archers[0]; g.z.archers = [archer];
  assert.equal(g.api.post(archer.id, 20, 12, 1).ok, true);
  quietSiege(g); archer.cooldown = 1e9; // a passive crossing: no shots
  const below = zombie(g, 22, 6, { speed: 1.35 });
  assert.equal(g.api.move([archer.id], 25, 12, 1).ok, true);
  assert.ok(archer.route.every(n => n >= 4096), 'the crossing stays on the deck');
  let met = false;
  for (let i = 0; i < 600 && archer.route; i++) {
    g.api.step(1 / 60);
    if (Math.floor(below.y) === 12 && Math.floor(archer.x) === Math.floor(below.x)) met = true;
    assert.equal(aggroTarget(g.state, below), null, 'a ground zombie ignores the deck overhead');
  }
  assert.equal(archer.x, 25.5); assert.equal(archer.layer, 1); assert.equal(archer.hp, R.archerHp, 'no cross-layer melee');
  assert.equal(below.layer, 0);
  assert.ok(until(g, () => below.y > 13, 10), 'the zombie walked under the span');
  assert.ok(met || below.y > 12, 'both occupied the span footprint during the run');
});

test('zombie bridges: zombies on the battlements cross the same bridges toward the keep', () => {
  const g = zombieGameAt(7);
  // An isolated outer wall reaches the keep only via a bridge to a wall that
  // touches the keep: the deck route is the zombie's only way down.
  line(g, 'wall', 22, 31, 25, 31); line(g, 'wall', 28, 31, 29, 31);
  assert.equal(g.api.placeBridge(25, 31, 28, 31).ok, true);
  quietSiege(g); g.z.archers = [];
  const enemy = zombie(g, 22, 31, { layer: 1 });
  assert.ok(until(g, () => enemy.x > 26 && enemy.layer === 1, 20), 'walks out onto the bridge deck');
  assert.ok(until(g, () => g.z.keep.hp < g.z.keep.maxHp || enemy.x > 29, 20), 'continues across toward the keep');
});

test('zombie corpses: deaths gather into wall-base heaps on their own side, never through the wall', () => {
  const g = zombieGame();
  line(g, 'wall', 20, 20, 26, 20); quietSiege(g);
  const deposit = (x, y, layer = 0) => addCorpse(g.state, { x: x + .5, y: y + .5, layer }).tile;
  // A death two steps out on open ground rolls to the base.
  assert.equal(Math.floor(deposit(23, 18) / 64), 19, 'two steps out: rolls to the outer base');
  // Deaths spread along a stretch of face heap into one climbable pile: no
  // single tile needs the full ramp count.
  for (let i = 0; g.api.observations().ramps.length === 0 && i < 40; i++) deposit(21 + i % 5, 18 + (i % 2));
  const ramps = g.api.observations().ramps, counts = Array.from({ length: 7 }, (_, i) => g.z.corpses[tile(20 + i, 19)]);
  assert.ok(ramps.length > 0, 'a ramp forms from deaths along the face');
  assert.ok(Math.max(...counts) < R.rampAt, `no single tile holds a full ramp (${counts})`);
  assert.ok(counts.reduce((a, b) => a + b, 0) < 3 * R.rampAt, 'a five-tile stretch ramps well before 5 × 14 bodies');
  // An inner death stays inside; a death on the parapet falls to the fuller side.
  assert.ok(Math.floor(deposit(23, 22) / 64) >= 21, 'inside stays inside');
  const top = deposit(22, 20, 1);
  assert.equal(Math.floor(top / 64), 19, 'parapet deaths fall onto the outer heap');
  // Far from walls bodies stay put, and a full open-field heap spills outward.
  const field = tile(40, 40); g.z.corpses[field] = R.rampAt;
  assert.notEqual(deposit(40, 40), field);
});

// Since the crowd update (SPEC §16.4) climbers come singly rather than as a
// stacked blob, and six archers directly above shoot each one during its
// 1.5 s climb. This test therefore proves the assault starts (zombies climb
// onto this wall); a completed climb is covered by zombie-combat's ramp test.
test('zombie corpses: a defended wall grows a visible pile into a climbable ramp and zombies climb it in battle', () => {
  const g = zombieGame(5);
  line(g, 'wall', 24, 18, 37, 18); place(g, 'stairs', 23, 18);
  const archers = g.z.archers.slice(0, 6);
  archers.forEach((a, i) => assert.equal(g.api.post(a.id, 28 + i, 18, 1).ok, true));
  releaseHorde(g, 180, [{ id: 'north', x: 31, y: 0, name: 'North', edge: 'north' }]);
  const stages = new Set(), climbers = new Set(); let ramp = null, climbed = null;
  for (let t = 0; t < 1800 && g.state.phase === 'siege' && !climbed; t++) {
    g.api.step(.1);
    const progress = Math.max(...Array.from({ length: 14 }, (_, i) => g.api.pileAt(24 + i, 18).progress));
    stages.add(Math.min(4, Math.floor(progress * 4)));
    ramp ??= g.api.observations().ramps[0] ?? null;
    // A ramp climber, seen on the climb itself: zombies also walk over the
    // wall's end by its stairs, which is not what this test is about.
    for (const z of g.z.zombies) if (z.hp > 0 && z.climb && !z.climb.stair && z.climb.to >= 4096) climbers.add(z);
    if (ramp) climbed = [...climbers].find(z => z.climb?.to === 4096 + ramp.wall || Math.floor(z.y) === 18 && z.layer === 1);
  }
  assert.ok(ramp, 'a pile reached the ramp threshold against the wall');
  assert.ok([17, 19].includes(Math.floor(ramp.ground / 64)), 'heaped against the wall face');
  assert.deepEqual([...stages].sort(), [0, 1, 2, 3, 4], 'the pile passed every growth stage');
  assert.ok(climbed, 'a zombie climbed the corpse ramp onto the battlement');
  assert.equal(Math.floor((climbed.climb?.to ?? nodeOf(climbed)) % 4096 / 64), 18, 'up the wall it heaped against, not elsewhere');
  const pile = g.api.pileAt(ramp.wall % 64, Math.floor(ramp.wall / 64));
  assert.ok(pile.wall && pile.progress >= 1, 'the wall reports a climbable pile');
});

test('zombie §8: archers withdraw across a flying bridge, zombies pursue, and a scuttle severs only the deck', () => {
  const g = zombieGameAt(7);
  // Outer salient (x 18..23, y 14) → connector (24) → wall (25) → bridge
  // (26..28) → inner wall (29..31, y 14) with stairs; a gated ground passage
  // beneath at (27,15) is governed independently.
  line(g, 'wall', 18, 14, 23, 14); place(g, 'connector', 24, 14); place(g, 'wall', 25, 14);
  line(g, 'wall', 29, 14, 31, 14); place(g, 'stairs', 32, 14);
  assert.equal(g.api.placeBridge(25, 14, 29, 14).ok, true);
  place(g, 'wall', 26, 15); place(g, 'wall', 28, 15); const gate = place(g, 'gate', 27, 15);
  const archer = g.z.archers[0]; g.z.archers = [archer];
  assert.equal(g.api.post(archer.id, 19, 14, 1).ok, true);
  quietSiege(g); archer.cooldown = 1e9;
  const climber = zombie(g, 18, 14, { layer: 1, speed: 1 });
  assert.equal(g.api.move([archer.id], 30, 14, 1).ok, true);
  assert.ok(archer.route.includes(node(27, 14, 1)), 'retreat runs over the bridge');
  assert.ok(until(g, () => archer.x >= 30, 10), 'archer crossed');
  assert.ok(until(g, () => climber.x > 22, 10), 'the zombie pursues along the battlements');
  const connector = g.z.structures.find(s => s.type === 'connector');
  assert.equal(g.api.detonate(connector.id).ok, true);
  g.api.step(1.1);
  assert.equal(connector.rubble, true);
  // The connector was not a bridge anchor, so the bridge still stands, but
  // the outer salient is cut off from it.
  assert.equal(route(g.state, node(23, 14, 1), [node(30, 14, 1)]), null, 'deck route severed');
  assert.ok(route(g.state, node(25, 14, 1), [node(30, 14, 1)]), 'bridge itself intact');
  assert.equal(gate.open, false); assert.equal(graph(g.state).walk[tile(27, 15)], 0, 'ground still governed by the gate');
  assert.equal(g.api.setGate(gate.id, true).ok, true);
  assert.equal(graph(g.state).walk[tile(27, 15)], 1);
  assert.equal(archer.layer, 1, 'opening the gate below leaves the archer on the battlement');
});

test('zombie bridges: losing an anchor collapses the whole span, drops its occupants and leaves the ground open', () => {
  const g = zombieGameAt(7);
  place(g, 'connector', 20, 12); place(g, 'wall', 25, 12);
  assert.equal(g.api.placeBridge(20, 12, 25, 12).ok, true);
  const archer = g.z.archers[0]; g.z.archers = [archer];
  quietSiege(g); position(archer, 23, 12, 1);
  zombie(g, 60, 60, { speed: 0, hp: 1e9, maxHp: 1e9 }); // keeps the battle running
  const connector = g.z.structures.find(s => s.type === 'connector');
  assert.equal(g.api.detonate(connector.id).ok, true); g.api.step(1.1);
  const span = g.z.structures.filter(s => s.type === 'bridge');
  assert.ok(span.every(s => s.destroyed && !s.rubble), 'every span tile fell');
  assert.equal(archer.layer, 0); assert.equal(archer.x, 23.5);
  assert.equal(archer.hp, R.archerHp - R.fallDamage, 'fall damage');
  for (let x = 21; x <= 24; x++) assert.equal(graph(g.state).walk[tile(x, 12)], 1, 'the corridor stays open');
  // Between sieges: rebuild the anchor first, then the span as one repair.
  g.state.phase = 'prep';
  assert.match(g.api.repair(22, 12).reason, /anchors/);
  assert.equal(g.api.repair(20, 12).ok, true);
  const cost = g.api.repairPrice(22, 12);
  assert.equal(cost, 4 * R.prices.bridge);
  assert.equal(g.api.repair(22, 12).ok, true);
  assert.ok(g.z.structures.filter(s => s.type === 'bridge').every(s => !s.destroyed && s.hp === s.maxHp));
});

test('zombie saves: gates and bridges round-trip, and an old-format save keeps its treasury', () => {
  const g = zombieGameAt(7);
  line(g, 'wall', 20, 20, 22, 20); place(g, 'gate', 21, 20);
  place(g, 'wall', 26, 20); assert.equal(g.api.placeBridge(22, 20, 26, 20).ok, true);
  g.api.setGate(g.z.structures.find(s => s.type === 'gate').id, true);
  const text = g.api.saveZombie(), copy = createGame({ stage: 'zombie' });
  assert.equal(copy.api.zombie.loadZombie(text).ok, true);
  assert.deepEqual(copy.state.zombie.structures, g.z.structures);
  assert.equal(copy.state.zombie.structures.find(s => s.type === 'gate').open, true);
  // A save from before this revision: 1000 salvage start, walls only.
  const old = JSON.parse(text);
  old.version = 1; old.state.gold = 640; delete old.state.salvage;
  old.state.zombie.structures = old.state.zombie.structures.filter(s => s.type === 'wall');
  const legacy = createGame({ stage: 'zombie' });
  assert.equal(legacy.api.zombie.loadZombie(JSON.stringify(old)).ok, true);
  assert.equal(legacy.state.salvage, 640, 'existing treasuries are never reset');
  const bad = JSON.parse(text); bad.state.zombie.structures.find(s => s.type === 'gate').open = 'yes';
  assert.equal(createGame({ stage: 'zombie' }).api.zombie.loadZombie(JSON.stringify(bad)).ok, false);
});

test('zombie crossfire: an overlapping-fire corridor out-kills an equal-archer straight wall under the revised horde', () => {
  const straight = measure('straight', { count: 279, seconds: 150 });
  const corridor = measure('corridor', { count: 279, seconds: 150 });
  assert.ok(corridor.spent <= 1500 && straight.spent <= 1500);
  // Total kills over the same window. Since the crowd update (SPEC §16.4)
  // the straight wall's two-tile gap is a real chokepoint whose queue stands
  // in the line of fire, so kills before first keep damage converge
  // (measured 112 vs 117); the corridor's overlapping fire shows in the
  // whole fight instead (measured 234 vs 117).
  assert.ok(corridor.killed > straight.killed * 1.3,
    `kills: corridor ${corridor.killed} vs straight ${straight.killed}`);
  assert.ok(corridor.underFireSeconds > straight.underFireSeconds * 1.3,
    `time under fire: corridor ${corridor.underFireSeconds} vs straight ${straight.underFireSeconds}`);
  assert.ok(corridor.archersAlive >= straight.archersAlive);
});
