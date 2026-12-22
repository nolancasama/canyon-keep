import test from 'node:test';
import assert from 'node:assert/strict';
import { CONFIG } from '../src/config.js';
import { graph, route, invalidate } from '../src/sim/zombie/graph.js';
import { destroyPiece } from '../src/sim/zombie/combat.js';
import { serializeZombie, deserializeZombie } from '../src/sim/zombie/zombie.js';
import { zombieGame, zombieGameAt, place, line, quietSiege, zombie, tile, node, settle } from './zombie-helpers.js';

// Walkway connectors (SPEC §16.27): flying bridges and drawbridges anchor on
// walkways, the scuttle connector tool converts a walkway tile, and stairs
// reach walkways (§16.25). Each keeps its own rules.
const R = CONFIG.zombie;
const ok = result => { assert.equal(result.ok, true, result.reason); return result; };
const pieceAt = (g, x, y) => g.z.structures.find(s => s.x === x && s.y === y);
const both = (g, a, b, options) => !!route(g.state, a, b, options) && !!route(g.state, b, a, options);
const friendly = (g, a, b) => both(g, a, b);
const hostile = (g, a, b) => both(g, a, b, { hostile: true });
// One elevated section: components ignore ground and stair edges.
const joined = (g, a, b) => { const c = graph(g.state).components; return c[a] >= 0 && c[a] === c[b]; };
function heap(g, x, y, mass) { g.z.corpses[tile(x, y)] = mass; g.z.rampRevision++; invalidate(g.state); }

// Two walkways on row 20 (x=16..19 and x=24..27), each with a walkway stair
// at its outer end, and an open gap x=20..23 between them.
function twoWalkways(siege = 7) {
  const g = zombieGameAt(siege);
  line(g, 'walkway', 16, 20, 19, 20); line(g, 'walkway', 24, 20, 27, 20);
  ok(g.api.place('stairs', 16, 20, { dir: 'w' }));
  ok(g.api.place('stairs', 27, 20, { dir: 'e' }));
  return g;
}

test('walkway connectors: a flying bridge joins walkway to walkway for both factions, and falls with an anchor', () => {
  const g = twoWalkways();
  assert.equal(joined(g, node(17, 20, 1), node(26, 20, 1)), false, "separate before the bridge");
  const plan = ok(g.api.placeBridge(19, 20, 24, 20));
  assert.equal(plan.height, R.wallHeight);
  assert.ok(friendly(g, node(17, 20, 1), node(26, 20, 1)));
  assert.ok(hostile(g, node(17, 20, 1), node(26, 20, 1)));
  assert.ok(route(g.state, node(21, 21), node(22, 19), { hostile: true }), 'the ground beneath stays open');
  destroyPiece(g.state, pieceAt(g, 24, 20));
  assert.ok(g.z.structures.filter(s => s.type === 'bridge').every(s => s.destroyed), 'span lost its anchor');
  assert.equal(joined(g, node(17, 20, 1), node(25, 20, 1)), false);
});

test('walkway connectors: bridges join walkways to walls, high walls (with a landing) and house roofs', () => {
  const g = twoWalkways();
  place(g, 'wall', 19, 26); place(g, 'wall', 19, 27);
  ok(g.api.place('stairs', 19, 27, { dir: 's' }));
  line(g, 'walkway', 19, 22, 19, 21);
  ok(g.api.placeBridge(19, 22, 19, 26));
  assert.ok(friendly(g, node(17, 20, 1), node(19, 26, 1)), 'walkway to wall');
  assert.ok(hostile(g, node(17, 20, 1), node(19, 26, 1)));
  // Walkway (2) to high wall (3): one level, through the paid landing.
  place(g, 'highwall', 31, 20); place(g, 'highwall', 31, 21);
  const high = ok(g.api.placeBridge(27, 20, 31, 20));
  assert.ok(high.landing, 'landing at the high end');
  assert.ok(friendly(g, node(26, 20, 1), node(31, 21, 1)), 'walkway to high wall');
  // Walkway to a house roof at the same height.
  const h = zombieGame();
  ok(h.api.debugEnter());
  place(h, 'house', 35, 40, { dir: 's' });
  line(h, 'walkway', 35, 36, 35, 34);
  ok(h.api.place('stairs', 35, 34, { dir: 'n' }));
  ok(h.api.placeBridge(35, 36, 35, 40));
  assert.ok(friendly(h, node(35, 33), node(35, 40, 1)), 'ground to roof over the bridge');
  assert.ok(hostile(h, node(35, 33), node(35, 40, 1)));
});

test('walkway connectors: a drawbridge between walkways raises and lowers the route', () => {
  const g = twoWalkways();
  ok(g.api.placeBridge(19, 20, 24, 20, 'drawbridge'));
  const draw = g.z.structures.find(s => s.type === 'drawbridge');
  assert.ok(friendly(g, node(17, 20, 1), node(26, 20, 1)));
  assert.ok(joined(g, node(17, 20, 1), node(26, 20, 1)));
  ok(g.api.operateDrawbridge(draw.id, true));
  settle(g, R.drawbridgeSeconds + .1);
  assert.equal(joined(g, node(17, 20, 1), node(26, 20, 1)), false, "raised: cut");
  ok(g.api.operateDrawbridge(draw.id, false));
  settle(g, R.drawbridgeSeconds + .1);
  assert.ok(joined(g, node(17, 20, 1), node(26, 20, 1)), "lowered: open");
});

test('walkway connectors: the connector tool converts a walkway tile; detonation cuts the deck for both factions', () => {
  const g = zombieGameAt(6);
  line(g, 'walkway', 20, 20, 26, 20);
  ok(g.api.place('stairs', 20, 20, { dir: 'w' }));
  const piece = pieceAt(g, 23, 20), id = piece.id, salvage = g.state.salvage;
  const preview = g.api.preview('connector', 23, 20);
  assert.equal(preview.ok, true, preview.reason);
  assert.equal(preview.cost, R.prices.connector - R.prices.walkway);
  ok(g.api.place('connector', 23, 20));
  assert.equal(piece.id, id); assert.equal(piece.type, 'connector');
  assert.equal(piece.pillar, undefined, 'no walkway pillar flag on masonry');
  assert.equal(salvage - g.state.salvage, R.prices.connector - R.prices.walkway);
  assert.equal(g.api.preview('highconnector', 22, 20).ok, false);
  assert.ok(friendly(g, node(19, 20), node(26, 20, 1)));
  // The save format accepts it.
  assert.equal(deserializeZombie(serializeZombie(g.state)).zombie.structures.find(s => s.id === id).type, 'connector');
  quietSiege(g);
  zombie(g, 5, 60, { speed: 0, hp: 1e6, maxHp: 1e6 });
  ok(g.api.detonate(id));
  for (let i = 0; i < 15; i++) g.api.step(0.1);
  assert.equal(piece.rubble, true);
  assert.equal(joined(g, node(21, 20, 1), node(25, 20, 1)), false, "deck cut");
  assert.equal(route(g.state, node(21, 20, 1), node(25, 20, 1), { hostile: true }), null, 'the horde cannot cross either');
});

test('walkway connectors: a span on a walkway that loses its support falls in the same collapse', () => {
  const g = zombieGameAt(7);
  // 24 rests only on the pillar at 25; the bridge from 19 lands on 24.
  place(g, 'wall', 19, 20); place(g, 'wall', 19, 21);
  ok(g.api.place('stairs', 19, 21, { dir: 's' }));
  line(g, 'walkway', 24, 20, 25, 20);
  const end = pieceAt(g, 24, 20);
  end.pillar = false;
  ok(g.api.placeBridge(19, 20, 24, 20));
  destroyPiece(g.state, pieceAt(g, 25, 20));
  assert.equal(end.destroyed, true, 'unsupported walkway fell');
  assert.ok(g.z.structures.filter(s => s.type === 'bridge').every(s => s.destroyed), 'and took the span');
});

test('walkway connectors: a corpse ramp onto a walkway leads across its bridge to the wall beyond', () => {
  const g = zombieGameAt(7);
  line(g, 'walkway', 16, 20, 19, 20);
  place(g, 'wall', 24, 20);
  ok(g.api.placeBridge(19, 20, 24, 20));
  assert.equal(route(g.state, node(17, 21), node(24, 20, 1), { hostile: true }), null, 'no way up yet');
  heap(g, 17, 20, R.rampAt);
  assert.ok(route(g.state, node(17, 21), node(24, 20, 1), { hostile: true }), 'ramp, walkway, bridge, wall');
});

test('walkway connectors: every connector reaches walkways in the Siege 1 debug sandbox', () => {
  const g = zombieGame();
  ok(g.api.debugEnter());
  line(g, 'walkway', 16, 20, 19, 20); line(g, 'walkway', 24, 20, 27, 20);
  ok(g.api.place('stairs', 16, 20, { dir: 'w' }));
  ok(g.api.placeBridge(19, 20, 24, 20));
  line(g, 'walkway', 16, 30, 19, 30); line(g, 'walkway', 22, 30, 25, 30);
  ok(g.api.placeBridge(19, 30, 22, 30, 'drawbridge'));
  ok(g.api.place('connector', 17, 20));
  assert.ok(friendly(g, node(15, 20), node(27, 20, 1)));
});
