import test from 'node:test';
import assert from 'node:assert/strict';
import { CONFIG } from '../src/config.js';
import { graph, route, invalidate, surfaceHeight } from '../src/sim/zombie/graph.js';
import { zombieGame, zombieGameAt, place, line, quietSiege, zombie, tile, node, until, built } from './zombie-helpers.js';

const R = CONFIG.zombie;
const edge = (g, from, to) => graph(g.state).adj[from].find(e => e.node === to);
const roster = g => g.z.archers.map(({ id, x, y, layer, hp, maxHp, post }) => ({ id, x, y, layer, hp, maxHp, post }));
function legacySave(g) {
  const saved = JSON.parse(g.api.saveZombie());
  saved.version = 1;
  saved.state.gold = saved.state.salvage; delete saved.state.salvage;
  for (const s of saved.state.zombie.structures) {
    delete s.invest;
    if (s.type === 'stairs') delete s.dir;
  }
  return JSON.stringify(saved);
}

test('zombie elevation: integrated stairs preserve wall identity and HP fraction, charge the difference and refund damage-scaled conversion', () => {
  const g = zombieGame();
  assert.equal(g.api.place('stairs', 20, 20, { dir: 's' }).ok, false, 'stairs require an existing wall');
  const wall = place(g, 'wall', 20, 20), id = wall.id;
  wall.hp = wall.maxHp * .4;
  const salvage = g.state.salvage;
  assert.equal(g.api.preview('stairs', 20, 20, { dir: 's' }).cost, R.prices.stairs - R.prices.wall);
  assert.equal(g.state.salvage, salvage, 'preview is read-only');
  const converted = g.api.place('stairs', 20, 20, { dir: 's' });
  assert.equal(converted.ok, true);
  assert.equal(converted.id, id);
  assert.equal(g.z.structures.length, 1);
  assert.equal(wall.type, 'stairs'); assert.equal(wall.dir, 's');
  assert.equal(wall.hp / wall.maxHp, .4);
  assert.equal(salvage - g.state.salvage, R.prices.stairs - R.prices.wall);
  const beforeRotate = g.state.salvage;
  assert.equal(g.api.setStairDir(id, 'e').ok, true);
  assert.equal(wall.dir, 'e'); assert.equal(g.state.salvage, beforeRotate, 'rotation is free');
  const restored = g.api.unstair(20, 20);
  assert.equal(restored.ok, true);
  assert.equal(restored.refund, (R.prices.stairs - R.prices.wall) * .4);
  assert.equal(g.state.salvage, beforeRotate + restored.refund);
  assert.equal(wall.type, 'wall'); assert.equal(wall.id, id);
  assert.equal(wall.hp / wall.maxHp, .4); assert.equal(wall.dir, undefined);
});

test('zombie elevation: a directional stair has only its inward entrance, and captured deck zombies descend by a timed edge', () => {
  const g = zombieGame();
  place(g, 'wall', 20, 20);
  assert.equal(g.api.place('stairs', 20, 20, { dir: 's' }).ok, true);
  const top = node(20, 20, 1), entrance = node(20, 21);
  assert.equal(edge(g, entrance, top)?.seconds, R.stairClimbSeconds);
  assert.equal(edge(g, top, entrance)?.seconds, R.stairClimbSeconds);
  for (const outside of [node(20, 19), node(19, 20), node(21, 20)]) {
    assert.equal(edge(g, outside, top), undefined, 'other faces do not give ground access');
    assert.equal(edge(g, top, outside), undefined, 'other faces do not give a descent');
  }
  assert.deepEqual(route(g.state, top, entrance, { hostile: true }), [top, entrance]);
  quietSiege(g); g.z.archers = [];
  const captured = zombie(g, 20, 20, { layer: 1 });
  g.api.step(.1);
  assert.equal(captured.climb?.to, entrance, 'a captured walkway can descend inward');
  assert.equal(captured.climb?.total, R.stairClimbSeconds);
  assert.equal(captured.layer, 1, 'still on the source layer during the timed transition');
  assert.ok(until(g, () => captured.layer === 0, 3), 'descent completes');
});

test('zombie elevation: invalid stair entrances refuse conversion and rotation without spending salvage', () => {
  const g = zombieGame();
  const wall = place(g, 'wall', 20, 20); place(g, 'wall', 20, 19);
  const salvage = g.state.salvage;
  const blocked = g.api.place('stairs', 20, 20, { dir: 'n' });
  assert.equal(blocked.ok, false); assert.match(blocked.reason, /ground|lower/);
  assert.equal(wall.type, 'wall'); assert.equal(g.state.salvage, salvage);
  assert.equal(g.api.place('stairs', 20, 20, { dir: 'up' }).ok, false);
  assert.equal(g.api.place('stairs', 20, 20, { dir: 's' }).ok, true);
  assert.equal(g.api.setStairDir(wall.id, 'n').ok, false);
  assert.equal(wall.dir, 's');
  place(g, 'wall', 0, 20);
  assert.equal(g.api.preview('stairs', 0, 20, { dir: 'w' }).ok, false, 'outside-map entrances are refused');
});

test('zombie elevation: high walls build by line and upgrade in place at the difference while preserving HP fraction', () => {
  const g = zombieGameAt(4);
  const wall = place(g, 'wall', 20, 20); wall.hp = wall.maxHp / 2;
  const salvage = g.state.salvage, id = wall.id;
  const upgraded = g.api.place('highwall', 20, 20);
  assert.equal(upgraded.ok, true); assert.equal(upgraded.cost, R.prices.highwall - R.prices.wall);
  assert.equal(salvage - g.state.salvage, upgraded.cost);
  assert.equal(wall.id, id); assert.equal(wall.maxHp, 270); assert.equal(wall.hp, 135);
  assert.equal(graph(g.state).deckHeight[tile(20, 20)], 3);
  const stairSalvage = g.state.salvage;
  assert.equal(g.api.place('stairs', 20, 20, { dir: 's' }).ok, true);
  assert.equal(wall.type, 'highstairs'); assert.equal(wall.hp, 135);
  assert.equal(stairSalvage - g.state.salvage, R.prices.highstairs - R.prices.highwall);
  assert.equal(g.api.unstair(20, 20).refund, (R.prices.highstairs - R.prices.highwall) / 2);
  const built = line(g, 'highwall', 24, 20, 26, 20);
  assert.equal(built.cost, 3 * R.prices.highwall);
  for (let x = 24; x <= 26; x++) assert.equal(graph(g.state).deckHeight[tile(x, 20)], 3);
});

test('zombie elevation: unequal adjacent decks stay separate until a high stair joins the standard deck', () => {
  const g = zombieGameAt(4);
  place(g, 'highwall', 20, 20); place(g, 'wall', 21, 20);
  const high = node(20, 20, 1), low = node(21, 20, 1);
  assert.equal(edge(g, high, low), undefined); assert.equal(edge(g, low, high), undefined);
  assert.notEqual(graph(g.state).components[high], graph(g.state).components[low]);
  assert.equal(route(g.state, high, low), null, 'no hidden height change through plain wall faces');
  assert.equal(g.api.place('stairs', 20, 20, { dir: 'e' }).ok, true);
  const transition = edge(g, high, low);
  assert.equal(transition?.seconds, R.stairClimbSeconds); assert.equal(transition?.climb, true);
  assert.deepEqual(route(g.state, high, low), [high, low]);
  assert.deepEqual(route(g.state, low, high), [low, high]);
  assert.notEqual(graph(g.state).components[high], graph(g.state).components[low], 'different heights retain distinct battlement identities');
  const nav = graph(g.state);
  assert.equal(surfaceHeight(nav, high), 3); assert.equal(surfaceHeight(nav, low), 2);
  assert.equal(surfaceHeight(nav, { climb: { from: high, to: low, remaining: .6, total: 1.2 } }), 2.5);
});

test('zombie elevation: drawbridges refuse unequal anchors, and equal high bridge anchors carry high decks', () => {
  const g = zombieGameAt(7);
  place(g, 'wall', 20, 20); place(g, 'highwall', 24, 20);
  const salvage = g.state.salvage;
  for (const type of ['drawbridge']) {
    const plan = g.api.previewBridge(20, 20, 24, 20, type);
    assert.equal(plan.ok, false); assert.match(plan.reason, /height/);
    assert.equal(g.api.placeBridge(20, 20, 24, 20, type).ok, false);
  }
  assert.equal(g.state.salvage, salvage);
  assert.equal(g.api.place('highwall', 20, 20).ok, true);
  assert.equal(g.api.placeBridge(20, 20, 24, 20).ok, true);
  const nav = graph(g.state);
  for (let x = 21; x < 24; x++) {
    assert.equal(nav.deckHeight[tile(x, 20)], 3);
    assert.equal(nav.walk[tile(x, 20)], 1);
  }
});

test('zombie elevation: high walls need the high corpse-ramp threshold', () => {
  const g = zombieGameAt(4);
  place(g, 'wall', 20, 20); place(g, 'highwall', 24, 20);
  g.z.corpses[tile(20, 19)] = R.rampAt;
  g.z.corpses[tile(24, 19)] = R.rampAt;
  g.z.rampRevision++; invalidate(g.state);
  assert.ok(edge(g, node(20, 19), node(20, 20, 1)), 'standard threshold makes a standard ramp');
  assert.equal(edge(g, node(24, 19), node(24, 20, 1)), undefined, 'the same pile is too short for a high wall');
  g.z.corpses[tile(24, 19)] = R.rampAtHigh;
  g.z.rampRevision++; invalidate(g.state);
  assert.equal(edge(g, node(24, 19), node(24, 20, 1))?.seconds, R.climbSeconds);
});

test('zombie elevation: keep-touching walls give no way up from the ground and join the taller roof through timed edges', () => {
  const g = zombieGame();
  place(g, 'wall', 29, 31);
  const wall = node(29, 31, 1), roof = node(30, 31, 1), ground = node(28, 31);
  assert.equal(edge(g, wall, roof)?.seconds, R.keepJoinSeconds);
  assert.equal(edge(g, ground, wall), undefined, 'touching the keep is not an exterior staircase');
  assert.equal(edge(g, wall, ground)?.seconds, R.keepJoinSeconds, 'units can still scramble down beside the keep');
  assert.equal(graph(g.state).deckHeight[tile(30, 31)], 3.5);
  assert.notEqual(graph(g.state).components[wall], graph(g.state).components[roof]);
  assert.ok(route(g.state, ground, roof));
});

test('zombie elevation migration: v1 stairs prefer a side with a ground route to the keep, preserving castle, treasury and archers', () => {
  const g = zombieGame();
  place(g, 'stairs', 21, 21, { dir: 'e' });
  for (const [x, y] of [[20, 20], [22, 20], [21, 19]]) place(g, 'wall', x, y);
  assert.equal(route(g.state, node(21, 20), node(31, 33)), null, 'north side is an isolated ground pocket');
  assert.ok(route(g.state, node(22, 21), node(31, 33)), 'east entrance has a ground route to the keep');
  g.state.salvage = 410;
  const expectedRoster = roster(g), expectedPieces = g.z.structures.map(s => ({ id: s.id, type: s.type, x: s.x, y: s.y, hp: s.hp }));
  const copy = zombieGame();
  assert.equal(copy.api.loadZombie(legacySave(g)).ok, true);
  assert.equal(copy.state.salvage, 410);
  assert.deepEqual(roster(copy), expectedRoster);
  assert.deepEqual(built(copy.z.structures).map(s => ({ id: s.id, type: s.type, x: s.x, y: s.y, hp: s.hp })), expectedPieces);
  assert.equal(copy.z.structures.find(s => s.type === 'stairs').dir, 'e');
  assert.equal(JSON.parse(copy.api.saveZombie()).version, 11);
});

test('zombie elevation migration: v1 stairs use an isolated walkable side, or revert and refund 5 salvage when fully enclosed', () => {
  const g = zombieGame();
  const stair = place(g, 'stairs', 21, 21, { dir: 'n' });
  const archer = g.z.archers[0];
  assert.equal(g.api.post(archer.id, 21, 21, 1).ok, true);
  for (const [x, y] of [[20, 20], [22, 20], [21, 19], [20, 21], [22, 21], [21, 22]]) place(g, 'wall', x, y);
  const isolated = zombieGame();
  assert.equal(isolated.api.loadZombie(legacySave(g)).ok, true);
  assert.equal(isolated.z.structures.find(s => s.id === stair.id).dir, 'n', 'walkable side is retained even without a ground route');
  place(g, 'wall', 21, 20); g.state.salvage = 410;
  const expectedRoster = roster(g), copy = zombieGame();
  assert.equal(copy.api.loadZombie(legacySave(g)).ok, true);
  const restored = copy.z.structures.find(s => s.id === stair.id);
  assert.equal(restored.type, 'wall'); assert.equal(restored.dir, undefined);
  assert.equal(copy.state.salvage, 415); assert.deepEqual(roster(copy), expectedRoster);
  assert.equal(built(copy.z.structures).length, built(g.z.structures).length, 'the castle is preserved');
});

test('zombie elevation: a Keep Distance archer retreats from a captured outer wall to its high-wall fallback by the stair, never stepping straight up', () => {
  const g = zombieGameAt(4);
  line(g, 'wall', 24, 22, 30, 22); place(g, 'wall', 30, 23);
  line(g, 'highwall', 24, 24, 30, 24);
  place(g, 'highstairs', 30, 24, { dir: 'n' });   // high deck ↔ standard deck at (30,23)
  place(g, 'highstairs', 24, 24, { dir: 's' });   // high deck ↔ inner ground
  const [a] = g.z.archers;
  assert.equal(g.api.post(a.id, 28, 22, 1).ok, true, 'reachable: ground, high stair, high wall, transition stair, outer wall');
  assert.equal(g.api.stance([a.id], 'distance').ok, true);
  assert.equal(g.api.setFallback([a.id], 27, 24, 27, 24, 1).ok, true);
  g.z.archers = [a]; quietSiege(g);
  zombie(g, 1, 1, { speed: 0, hp: 1e9, maxHp: 1e9 });
  zombie(g, 24, 22, { layer: 1, hp: 1e9, maxHp: 1e9 });   // the outer wall is captured at its far end
  const nav = graph(g.state), seen = [];
  assert.equal(nav.deckHeight[tile(28, 22)], R.wallHeight); assert.equal(nav.deckHeight[tile(27, 24)], R.highWallHeight);
  until(g, () => {
    const n = a.climb ? null : a.node ?? node(Math.floor(a.x), Math.floor(a.y), a.layer);
    if (n != null && seen.at(-1) !== n) seen.push(n);
    return a.layer === 1 && Math.floor(a.x) === 27 && Math.floor(a.y) === 24 && !a.route?.length;
  }, 30, 1 / 30);
  assert.equal(Math.floor(a.x), 27); assert.equal(Math.floor(a.y), 24); assert.equal(a.layer, 1);
  assert.equal(surfaceHeight(g.state, a), R.highWallHeight, 'on the high wall');
  // Every change of node was a real edge of the graph, and the only change of
  // height went through the transition stair at (30,23) → (30,24).
  for (let i = 1; i < seen.length; i++) assert.ok(edge(g, seen[i - 1], seen[i]), `no jump from ${seen[i - 1]} to ${seen[i]}`);
  const heights = seen.map(n => surfaceHeight(g.state, n));
  const changes = seen.slice(1).map((n, i) => [seen[i], n]).filter((_, i) => heights[i] !== heights[i + 1]);
  assert.deepEqual(changes, [[node(30, 23, 1), node(30, 24, 1)]]);
});
