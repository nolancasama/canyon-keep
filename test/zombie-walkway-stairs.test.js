import test from 'node:test';
import assert from 'node:assert/strict';
import { CONFIG } from '../src/config.js';
import { graph, route, N } from '../src/sim/zombie/graph.js';
import { accessReport } from '../src/sim/zombie/access.js';
import { destroyPiece } from '../src/sim/zombie/combat.js';
import { foundationTiles } from '../src/sim/zombie/walkways.js';
import { serializeZombie, deserializeZombie } from '../src/sim/zombie/zombie.js';
import { zombieGame, zombieGameAt, place, line, quietSiege, zombie, node, legacySave } from './zombie-helpers.js';

// Walkway stairs (SPEC §16.25): the Stairs tool converts a walkway tile into a
// solid timber stair with one ground entrance.
const R = CONFIG.zombie;
const ok = result => { assert.equal(result.ok, true, result.reason); return result; };
const pieceAt = (g, x, y) => g.z.structures.find(s => s.x === x && s.y === y);
const hop = (g, from, to) => graph(g.state).adj[from].find(e => e.node === to);

// A free-standing walkway x=20..24 on row 20 whose west end becomes a stair
// opening west onto open ground at (19,20).
function standalone(siege = 3) {
  const g = zombieGameAt(siege);
  line(g, 'walkway', 20, 20, 24, 20);
  ok(g.api.place('stairs', 20, 20, { dir: 'w' }));
  return g;
}
function postOn(g, x, y) {
  const archer = g.z.archers[0];
  ok(g.api.post(archer.id, x, y, 1));
  return archer;
}

test('walkway stairs: the Stairs tool converts a walkway in place, at the stair premium, and reverts', () => {
  const g = zombieGameAt(3);
  line(g, 'walkway', 20, 20, 24, 20);
  const piece = pieceAt(g, 20, 20), id = piece.id;
  piece.hp = piece.maxHp / 2;
  const salvage = g.state.salvage, premium = R.prices.walkwaystairs - R.prices.walkway;
  const preview = g.api.preview('stairs', 20, 20, { dir: 'w' });
  assert.equal(preview.ok, true, preview.reason);
  assert.equal(preview.type, 'walkwaystairs');
  assert.equal(preview.cost, premium);
  ok(g.api.place('stairs', 20, 20, { dir: 'w' }));
  assert.equal(piece.id, id);
  assert.equal(piece.type, 'walkwaystairs');
  assert.equal(piece.dir, 'w');
  assert.equal(piece.hp, piece.maxHp / 2, 'health fraction kept');
  assert.equal(salvage - g.state.salvage, premium);
  // Solid in its own tile; its deck stays at walkway height.
  const nav = graph(g.state);
  assert.equal(nav.walk[20 * 64 + 20], 0);
  assert.equal(nav.deckHeight[20 * 64 + 20], R.wallHeight);
  assert.deepEqual(foundationTiles(piece), [{ x: 20, y: 20 }]);
  const before = g.state.salvage;
  ok(g.api.unstair(20, 20));
  assert.equal(piece.type, 'walkway');
  assert.equal(typeof piece.pillar, 'boolean');
  assert.ok(Math.abs(g.state.salvage - before - premium / 2) < 1e-9, 'premium refunded by health');
  assert.equal(graph(g.state).walk[20 * 64 + 20], 1, 'open ground again');
});

test('walkway stairs: refusals name the problem', () => {
  const g = zombieGameAt(4);
  line(g, 'walkway', 20, 20, 24, 20);
  assert.match(g.api.preview('stairs', 30, 20).reason, /wall, high wall or walkway/);
  assert.match(g.api.preview('highstairs', 21, 20, { dir: 'n' }).reason, /high wall/);
  // Facing along the walkway would open under the next deck.
  const along = g.api.preview('stairs', 20, 20, { dir: 'e' });
  assert.equal(along.ok, false);
  assert.match(along.reason, /open ground/);
  assert.equal(g.api.place('walkwaystairs', 30, 20).ok, false, 'never built directly');
  // The best entrance for an end tile is open ground, never under the deck.
  assert.notEqual(g.api.bestStairDir(20, 20), 'e');
});

test('walkway stairs: ground to a standalone walkway, both ways, for soldiers and zombies alike', () => {
  const g = standalone();
  const up = hop(g, node(19, 20), node(20, 20, 1)), down = hop(g, node(20, 20, 1), node(19, 20));
  assert.equal(up?.transition, 'stair'); assert.equal(up.seconds, R.stairClimbSeconds);
  assert.equal(down?.transition, 'stair');
  assert.ok(route(g.state, node(19, 20), node(24, 20, 1)), 'ground to the far end');
  assert.ok(route(g.state, node(24, 20, 1), node(19, 20)), 'and back');
  assert.ok(route(g.state, node(19, 20), node(24, 20, 1), { hostile: true }), 'the horde uses the stair too');
  assert.equal(ok(accessReport(g.state, node(23, 20, 1))).stairs[0], pieceAt(g, 20, 20).id);
  ok(g.api.setStairDir(pieceAt(g, 20, 20).id, 'n'));
  assert.equal(hop(g, node(20, 19), node(20, 20, 1))?.transition, 'stair');
  assert.equal(hop(g, node(19, 20), node(20, 20, 1)), undefined, 'one entrance only');
  assert.equal(g.api.setStairDir(pieceAt(g, 20, 20).id, 'e').ok, false);
});

test('walkway stairs: ground, walkway, standard wall at one level; a high stair climbs from the walkway', () => {
  const g = standalone(4);
  place(g, 'wall', 25, 20);
  assert.ok(route(g.state, node(19, 20), node(25, 20, 1)), 'no wall stair needed');
  assert.ok(route(g.state, node(25, 20, 1), node(19, 20)));
  // A high stair facing the walkway joins height 2 to height 3.
  place(g, 'highwall', 24, 21); place(g, 'highwall', 24, 22);
  ok(g.api.place('highstairs', 24, 21, { dir: 'n' }));
  assert.equal(hop(g, node(24, 20, 1), node(24, 21, 1))?.transition, 'stair');
  assert.ok(route(g.state, node(19, 20), node(24, 22, 1)), 'ground to high wall');
  assert.ok(route(g.state, node(24, 22, 1), node(19, 20)), 'and back');
});

test('walkway stairs: wall, walkway and house roof join at one level; a walkway joins the keep roof', () => {
  const g = zombieGame();
  ok(g.api.debugEnter());
  place(g, 'house', 35, 38, { dir: 's' });
  line(g, 'walkway', 35, 37, 35, 35);
  ok(g.api.place('stairs', 35, 35, { dir: 'e' }));
  place(g, 'wall', 34, 36);
  const roof = node(35, 38, 1), wall = node(34, 36, 1), ground = node(36, 35);
  for (const [a, b] of [[ground, roof], [roof, ground], [wall, roof], [roof, wall]]) assert.ok(route(g.state, a, b), `${a} -> ${b}`);
  assert.equal(graph(g.state).components[roof], graph(g.state).components[wall]);
  // Beside the keep: a walkway reached by a walkway stair reaches the roof.
  const h = zombieGameAt(3);
  line(h, 'walkway', 33, 31, 35, 31);
  ok(h.api.place('stairs', 35, 31, { dir: 'e' }));
  assert.ok(route(h.state, node(36, 31), node(32, 31, 1)), 'ground to keep roof');
  assert.ok(route(h.state, node(32, 31, 1), node(36, 31)), 'keep roof to ground');
});

test('walkway stairs: a soldier reaching the walkway only by its stair fights from it', () => {
  const g = standalone();
  const archer = postOn(g, 23, 20);
  quietSiege(g);
  const target = zombie(g, 23, 24, { speed: 0, hp: 1e6, maxHp: 1e6 });
  for (let i = 0; i < 40; i++) g.api.step(0.1);
  assert.equal(archer.layer, 1);
  assert.ok(target.hp < target.maxHp, 'shots land from the walkway');
});

test('walkway stairs: losing the stair drops its soldier, never teleports, collapses unsupported spans', () => {
  const g = zombieGameAt(3);
  line(g, 'walkway', 20, 20, 22, 20);
  ok(g.api.place('stairs', 20, 20, { dir: 'w' }));
  const span = pieceAt(g, 21, 20);
  span.pillar = false;
  // Only the stair holds the span up once its far pillar is gone.
  destroyPiece(g.state, pieceAt(g, 22, 20));
  assert.equal(span.destroyed, false, 'the stair carries the span');
  const archer = postOn(g, 20, 20);
  quietSiege(g);
  destroyPiece(g.state, pieceAt(g, 20, 20));
  assert.equal(archer.layer, 0);
  assert.equal(Math.floor(archer.x), 20); assert.equal(Math.floor(archer.y), 20);
  assert.ok(archer.hp <= archer.maxHp - R.fallDamage + 1e-9, 'fall damage');
  assert.equal(span.destroyed, true, 'unsupported span falls');
  assert.equal(graph(g.state).walk[20 * 64 + 20], 1);
});

test('walkway stairs: a debug sandbox and a normal campaign at Siege 1 build them', () => {
  const g = zombieGame();
  assert.equal(g.api.preview('walkway', 20, 20).ok, true);
  ok(g.api.debugEnter());
  line(g, 'walkway', 20, 20, 22, 20);
  ok(g.api.place('stairs', 20, 20, { dir: 'w' }));
  assert.equal(pieceAt(g, 20, 20).type, 'walkwaystairs');
});

test('walkway stairs: saves keep them; older saves still load', () => {
  const g = standalone();
  const text = serializeZombie(g.state), loaded = deserializeZombie(text);
  const shape = z => z.structures.filter(s => s.type.startsWith('walkway')).map(s => [s.type, s.x, s.y, s.dir, s.hp]);
  assert.deepEqual(shape(loaded.zombie), shape(g.z));
  assert.deepEqual(shape(deserializeZombie(JSON.stringify(legacySave(g, 12))).zombie), shape(g.z), 'legacy preparation saves preserve walkway stairs');
  const broken = JSON.parse(text);
  delete broken.state.zombie.structures.find(s => s.type === 'walkwaystairs').dir;
  assert.throws(() => deserializeZombie(JSON.stringify(broken)));
  const plain = zombieGameAt(3);
  line(plain, 'walkway', 20, 20, 24, 20);
  assert.equal(deserializeZombie(serializeZombie(plain.state)).zombie.structures.filter(s => s.type === 'walkway').length, 5);
  assert.ok(N > 0);
});
