import test from 'node:test';
import assert from 'node:assert/strict';
import { CONFIG } from '../src/config.js';
import { graph, route, flow, keepReach, nodeOf } from '../src/sim/zombie/graph.js';
import { halfWallShape, halfWallMask, TILE } from '../src/render/zombie-renderer.js';
import { zombieGame, zombieGameAt, place, line, quietSiege, zombie, node, position, until, legacySave, settle } from './zombie-helpers.js';

const R = CONFIG.zombie, DIRS = { n: [0, -1], e: [1, 0], s: [0, 1], w: [-1, 0] }, OPPOSITE = { n: 's', s: 'n', e: 'w', w: 'e' };
const edge = (g, a, b) => graph(g.state).adj[a].find(e => e.node === b);
const piece = (g, x, y) => g.z.structures.find(s => s.x === x && s.y === y);
const break_ = (g, x, y) => { const s = piece(g, x, y); s.hp = 0; s.destroyed = true; g.z.structureRevision++; };
const spots = g => new Set(g.z.archers.filter(a => a.layer === 1).map(a => `${a.x},${a.y}`)).size;
// A posted archer's preview path must be walkable edge by edge.
function legitimate(g, access) {
  const nodes = access.path.map(nodeOf);
  assert.equal(nodes[0], node(R.keepDoor.x, R.keepDoor.y), 'starts at the keep door');
  for (let i = 1; i < nodes.length; i++) assert.ok(graph(g.state).adj[nodes[i - 1]].some(e => e.node === nodes[i]), 'every step is a real edge');
  return nodes;
}

// --- Half-wall masonry -----------------------------------------------------
const covers = (rects, px, py) => rects.some(([x, y, w, h]) => px >= x && px < x + w && py >= y && py < y + h);
const maskAt = (g, x, y) => halfWallMask(graph(g.state), x, y);
// Walk the centre line between two tiles: masonry must be unbroken.
function joined(g, x0, y0, x1, y1) {
  for (let i = 0; i <= 2 * TILE; i++) {
    const t = i / (2 * TILE), px = (x0 + (x1 - x0) * t + .5) * TILE, py = (y0 + (y1 - y0) * t + .5) * TILE;
    const tx = Math.floor(px / TILE), ty = Math.floor(py / TILE), s = piece(g, tx, ty);
    if (!s || s.destroyed || !covers(halfWallShape(maskAt(g, tx, ty)).top, px - tx * TILE, py - ty * TILE)) return false;
  }
  return true;
}

test('half wall masonry: lines, corners, T, cross and isolated pieces take their own joined shape', () => {
  const g = zombieGameAt(2);
  line(g, 'halfwall', 7, 10, 7, 16); line(g, 'halfwall', 14, 10, 20, 10); line(g, 'halfwall', 17, 11, 17, 14); line(g, 'halfwall', 15, 12, 19, 12); place(g, 'halfwall', 24, 24);
  for (let y = 10; y < 16; y++) assert.ok(joined(g, 7, y, 7, y + 1), `vertical join at ${y}`);
  for (let x = 14; x < 20; x++) assert.ok(joined(g, x, 10, x + 1, 10), `horizontal join at ${x}`);
  assert.equal(maskAt(g, 7, 13), 5, 'vertical'); assert.equal(maskAt(g, 16, 10), 10, 'horizontal');
  assert.equal(maskAt(g, 17, 10), 14, 'T'); assert.equal(maskAt(g, 17, 12), 15, 'cross'); assert.equal(maskAt(g, 24, 24), 0, 'isolated');
  line(g, 'halfwall', 30, 10, 33, 10); line(g, 'halfwall', 33, 11, 33, 13);
  assert.equal(maskAt(g, 33, 10), 12, 'corner'); assert.ok(joined(g, 32, 10, 33, 10) && joined(g, 33, 10, 33, 11));
  const vertical = halfWallShape(5).top, lone = halfWallShape(0).top;
  assert.ok(!covers(vertical, 1, 10) && !covers(vertical, 18, 10), 'a vertical run is not a horizontal block');
  assert.ok(lone.every(([x, y, w, h]) => x >= 0 && y >= 0 && x + w <= TILE && y + h <= TILE));
});

test('half wall masonry: destruction opens a gap, rebuilding closes it, and walls are met flush', () => {
  const g = zombieGameAt(2);
  line(g, 'halfwall', 7, 10, 7, 15);
  break_(g, 7, 12);
  assert.equal(maskAt(g, 7, 11) & 4, 0); assert.equal(maskAt(g, 7, 13) & 1, 0); assert.equal(joined(g, 7, 11, 7, 12), false);
  assert.equal(g.api.repair(7, 12).ok, true); assert.ok(joined(g, 7, 11, 7, 12) && joined(g, 7, 12, 7, 13));
  g.api.demolish(7, 14); assert.equal(maskAt(g, 7, 13) & 4, 0);
  place(g, 'wall', 8, 11); assert.equal(maskAt(g, 7, 11) & 2, 2, 'joins the face of a tall wall');
});

// --- Half-wall movement ----------------------------------------------------
test('half wall lines: one vault onto the barrier, none along it or round its corners', () => {
  const g = zombieGameAt(2);
  line(g, 'halfwall', 40, 20, 46, 20); line(g, 'halfwall', 46, 21, 46, 25);
  assert.equal(edge(g, node(43, 19), node(43, 20)).seconds, R.vaultSeconds, 'crossed from the north');
  assert.equal(edge(g, node(43, 21), node(43, 20)).seconds, R.vaultSeconds, 'and from the south');
  for (const [a, b] of [[[42, 20], [43, 20]], [[46, 20], [46, 21]], [[46, 22], [46, 23]]]) for (const [p, q] of [[a, b], [b, a]]) {
    const e = edge(g, node(...p), node(...q)); assert.equal(e.climb, undefined); assert.equal(e.cost, 1 / R.halfWallSpeed);
  }
  assert.equal(graph(g.state).deckHeight[node(43, 20)], 0, 'never a battlement');
  assert.equal(g.api.post(g.z.archers[0].id, 43, 20, 1).ok, false, 'and never an elevated post');
});

for (const faction of ['archer', 'zombie']) test(`half wall lines: a ${faction} vaults once, however far it follows the wall`, () => {
  const g = zombieGameAt(2);
  // Crossing at the far end, walking the whole line lengthwise.
  line(g, 'halfwall', 31, 24, 31, 28); line(g, 'wall', 30, 23, 30, 28); line(g, 'wall', 32, 23, 32, 28);
  let unit;
  if (faction === 'archer') { unit = g.z.archers[0]; g.z.archers = [unit]; assert.equal(g.api.post(unit.id, 31, 22).ok, true); quietSiege(g); zombie(g, 1, 1, { speed: 0, hp: 1e6 }); assert.equal(g.api.move([unit.id], 31, 29).ok, true); }
  else { g.z.archers = []; quietSiege(g); unit = zombie(g, 31, 22, { hp: 1e6 }); }
  let vaults = 0, was = false; const tiles = [];
  for (let i = 0; i < 1200 && nodeOf(unit) !== node(31, 29); i++) {
    g.api.step(R.dt); const now = unit.climb?.transition === 'vault'; if (now && !was) vaults++; was = now;
    if (tiles.at(-1) !== nodeOf(unit)) tiles.push(nodeOf(unit));
  }
  assert.equal(nodeOf(unit), node(31, 29), 'arrives'); assert.equal(vaults, 1);
  assert.equal(new Set(tiles).size, tiles.length, 'never doubles back');
});

test('half wall lines: zombies go round a short barrier, vault a long one, and use a broken segment', () => {
  const walk = (g, x, y) => { const f = flow(g.state), path = [node(x, y)]; while (f.dist[path.at(-1)] > 0 && path.length < 300) path.push(f.next[path.at(-1)]); return path; };
  const onWall = (g, path) => path.filter(n => graph(g.state).halfwalls[n]).length;
  const short = zombieGameAt(2); line(short, 'halfwall', 31, 20, 32, 20); assert.equal(onWall(short, walk(short, 31, 15)), 0);
  const long = zombieGameAt(2); line(long, 'halfwall', 16, 20, 48, 20);
  const over = walk(long, 31, 15); assert.equal(onWall(long, over), 1, 'straight over, not along'); assert.equal(new Set(over).size, over.length);
  break_(long, 32, 20);
  const through = walk(long, 31, 15); assert.equal(onWall(long, through), 0); assert.ok(through.includes(node(32, 20)), 'through the gap');
  assert.equal(edge(long, node(32, 19), node(32, 20)).climb, undefined, 'a gap is ordinary ground');
});

// --- Directional stairs ----------------------------------------------------
for (const dir of Object.keys(DIRS)) test(`stairs facing ${dir}: climb and descend by that side only`, () => {
  const g = zombieGame(), [x, y] = [20, 20], deck = node(x, y, 1);
  place(g, 'stairs', x, y, { dir });
  for (const [side, [dx, dy]] of Object.entries(DIRS)) {
    const ground = node(x + dx, y + dy), open = side === dir;
    assert.equal(!!edge(g, ground, deck), open, `${side} ascent`); assert.equal(!!edge(g, deck, ground), open, `${side} descent`);
  }
  assert.equal(graph(g.state).walk[node(x, y)], 0, 'solid at ground level');
  assert.equal(g.api.stairAccess(piece(g, x, y).id).status, 'connected');
  const [dx, dy] = DIRS[dir], a = g.z.archers[0]; g.z.archers = [a]; quietSiege(g); zombie(g, 1, 1, { speed: 0, hp: 1e6 });
  position(a, x + dx, y + dy); assert.equal(g.api.move([a.id], x, y, 1).ok, true); g.api.step(R.stairClimbSeconds - .1);
  assert.equal(a.layer, 0, 'not there yet'); g.api.step(.3); assert.equal(a.layer, 1, 'up');
  assert.equal(g.api.move([a.id], x + dx, y + dy).ok, true); assert.ok(until(g, () => a.layer === 0, 3), 'and down');
});

// A sealed yard round the keep with a closed gate in its south face.
function ring() {
  const g = zombieGame(); g.state.salvage = 5000;
  line(g, 'wall', 26, 26, 36, 26); line(g, 'wall', 36, 27, 36, 38); line(g, 'wall', 35, 38, 26, 38); line(g, 'wall', 26, 37, 26, 27);
  return g;
}

test('stair status: walkable is not connected; rotation, gates and destruction update it', () => {
  const g = ring(); place(g, 'gate', 31, 38); g.api.setGateMode(piece(g, 31, 38).id, 'locked');
  const id = place(g, 'stairs', 28, 38, { dir: 's' }).id, status = () => g.api.stairAccess(id);
  assert.equal(graph(g.state).walk[node(28, 39)], 1); assert.equal(status().status, 'isolated');
  assert.equal(status().message, 'Stair entrance: South — isolated from keep');
  assert.equal(g.api.bestStairDir(28, 38), 'n', 'the suggested side is inside the yard');
  assert.equal(g.api.preview('stairs', 33, 38, { dir: 's' }).ok, true, 'isolated outposts are allowed');
  assert.equal(g.api.preview('stairs', 33, 38, { dir: 's' }).access.status, 'isolated');
  assert.equal(g.api.preview('stairs', 33, 38, { dir: 'e' }).ok, false, 'an entrance into a wall is not');
  g.api.setStairDir(id, 'n'); assert.equal(status().message, 'Stair entrance: North — connected to keep');
  g.api.setStairDir(id, 's'); g.api.setGate(piece(g, 31, 38).id, true); assert.equal(status().status, 'connected', 'through the open gate');
  g.api.setGate(piece(g, 31, 38).id, false); assert.equal(status().status, 'connected', 'closed automatic gates connect friendly areas');
  g.api.setGateMode(piece(g, 31, 38).id, 'locked'); settle(g, R.gateCloseSeconds + .1); assert.equal(status().status, 'isolated');
  break_(g, 34, 38); assert.equal(status().status, 'connected', 'through a breach');
  place(g, 'wall', 28, 39); assert.equal(status().status, 'blocked');
});

// --- Deployment ------------------------------------------------------------
test('deployment A: six archers on six segments of a wall with one south stair', () => {
  const g = zombieGame(); line(g, 'wall', 24, 38, 29, 38); place(g, 'stairs', 26, 38, { dir: 's' });
  for (let i = 0; i < 6; i++) {
    const p = g.api.previewPost(g.z.archers[i].id, 24 + i, 38, 1); assert.equal(p.ok, true, p.reason);
    const nodes = legitimate(g, p.access); assert.ok(nodes.includes(node(26, 39)), 'by the south entrance');
    assert.deepEqual(p.access.stairs, [piece(g, 26, 38).id]); assert.equal(p.access.height, R.wallHeight);
    assert.equal(g.api.post(g.z.archers[i].id, 24 + i, 38, 1).ok, true);
  }
  assert.equal(spots(g), 6);
  assert.equal(g.api.post(g.z.archers[6].id, 24, 38, 1).reason, 'Another rifleman is posted there');
  assert.equal(g.api.post(g.z.archers[0].id, 24, 38, 1).ok, true, 'its own place is not occupied');
});

test('deployment B: a north-south wall with an east stair takes singles and a dragged group', () => {
  const g = zombieGame(); line(g, 'wall', 24, 26, 24, 33); place(g, 'stairs', 24, 30, { dir: 'e' });
  for (let i = 0; i < 8; i++) assert.equal(g.api.post(g.z.archers[i].id, 24, 33 - i, 1).ok, true);
  assert.equal(spots(g), 8);
  g.z.archers.forEach((a, i) => position(a, 40 + i, 45));
  const ids = g.z.archers.slice(0, 5).map(a => a.id), r = g.api.postGroup(ids, 24, 26, 24, 33, 1);
  assert.equal(r.ok, true); assert.equal(spots(g), 5); assert.ok(r.access.path.length > 1);
  const all = g.z.archers.map(a => a.id), before = g.z.archers.map(nodeOf);
  assert.equal(g.api.postGroup(all, 24, 26, 24, 33, 1).ok, false, 'twelve do not fit on eight');
  assert.deepEqual(g.z.archers.map(nodeOf), before, 'and nobody moved');
});

test('deployment C: a high inner wall is reached through its stairs only, and the missing one is named', () => {
  const g = zombieGameAt(4); g.state.salvage = 5000;
  line(g, 'wall', 22, 37, 29, 37); line(g, 'highwall', 24, 36, 27, 36); place(g, 'stairs', 22, 37, { dir: 's' });
  const [a, b] = g.z.archers;
  assert.equal(g.api.post(a.id, 28, 37, 1).ok, true);
  const cut = g.api.previewPost(b.id, 26, 36, 1); assert.equal(cut.ok, false); assert.match(cut.reason, /need a stair transition/); assert.ok(cut.access.fix);
  place(g, 'stairs', 25, 36, { dir: 's' });
  const p = g.api.previewPost(b.id, 27, 36, 1); assert.equal(p.ok, true, p.reason); assert.equal(p.access.height, R.highWallHeight);
  const nodes = legitimate(g, p.access); assert.equal(p.access.stairs.length, 2);
  for (let i = 1; i < nodes.length; i++) if (graph(g.state).deckHeight[nodes[i] % 4096] !== graph(g.state).deckHeight[nodes[i - 1] % 4096] && nodes[i] >= 4096) assert.equal(edge(g, nodes[i - 1], nodes[i]).transition, 'stair');
  assert.equal(g.api.post(b.id, 27, 36, 1).ok, true);
  assert.equal(g.api.postGroup(g.z.archers.slice(2, 5).map(u => u.id), 24, 36, 27, 36, 1).ok, true, 'groups too');
  assert.match(g.api.previewGroup(g.z.archers.slice(5, 7).map(u => u.id), 24, 36, 24, 37, 1).reason, /different heights/);
});

test('deployment D: an isolated wall says why, and works once a route is opened', () => {
  const g = ring(), a = g.z.archers[0], why = (x, y) => g.api.post(a.id, x, y, 1).reason;
  assert.match(why(30, 38), /No staircase connects this wall/);
  place(g, 'stairs', 28, 38, { dir: 's' });
  assert.match(why(30, 38), /faces south, away from the reachable area: rotate it to face north/);
  line(g, 'wall', 20, 45, 24, 45); place(g, 'stairs', 22, 45, { dir: 'n' });
  assert.match(why(20, 45), /cut off from the keep/);
  place(g, 'gate', 31, 38); g.api.setGateMode(piece(g, 31, 38).id, 'locked'); assert.match(why(20, 45), /[Ll]ocked gate/);
  assert.equal(a.layer, 0, 'refusals move nobody');
  g.api.setGate(piece(g, 31, 38).id, true); assert.equal(g.api.post(a.id, 20, 45, 1).ok, true);
  g.api.setStairDir(piece(g, 28, 38).id, 'n'); assert.equal(g.api.post(a.id, 30, 38, 1).ok, true);
});

test('deployment: gatehouse, connector, spans and roof accept archers; raised, ruined and half walls do not', () => {
  const g = zombieGameAt(7); g.state.salvage = 5000;
  line(g, 'wall', 20, 20, 23, 20); place(g, 'stairs', 20, 20, { dir: 's' }); place(g, 'gate', 22, 20); g.api.demolish(21, 20); place(g, 'connector', 21, 20);
  line(g, 'wall', 27, 20, 28, 20); line(g, 'drawbridge', 23, 20, 27, 20); line(g, 'wall', 32, 20, 33, 20); line(g, 'bridge', 28, 20, 32, 20);
  const [a, b] = g.z.archers, can = (x, y) => g.api.post(a.id, x, y, 1);
  for (const x of [20, 21, 22, 25, 28, 30, 33]) assert.equal(can(x, 20).ok, true, `x ${x}: ${can(x, 20).reason}`);
  assert.equal(can(31, 31).ok, true, 'keep roof');
  const bridge = g.z.structures.find(s => s.type === 'drawbridge');
  assert.equal(g.api.operateDrawbridge(bridge.id, true).ok, true); settle(g, R.drawbridgeSeconds + .1);
  assert.match(can(25, 20).reason, /Drawbridge is raised/); assert.match(can(33, 20).reason, /Drawbridge is raised/);
  assert.equal(g.api.operateDrawbridge(bridge.id, false).ok, true); settle(g, R.drawbridgeSeconds + .1); assert.equal(can(33, 20).ok, true);
  assert.equal(can(31, 31).ok, true); break_(g, 21, 20); assert.match(g.api.post(b.id, 21, 20, 1).reason, /Destroyed/);
});

test('deployment E: legacy stairs are migrated to a connected side and take archers', () => {
  const g = ring(); place(g, 'stairs', 28, 38, { dir: 's' });
  const saved = legacySave(g, 1); for (const s of saved.state.zombie.structures) delete s.dir;
  saved.state.gold = saved.state.salvage; delete saved.state.salvage;
  const copy = zombieGame(); assert.equal(copy.api.loadZombie(JSON.stringify(saved)).ok, true);
  const s = piece(copy, 28, 38); assert.equal(s.dir, 'n', 'inside the sealed yard'); assert.equal(copy.api.stairAccess(s.id).status, 'connected');
  assert.equal(copy.api.post(copy.z.archers[0].id, 33, 38, 1).ok, true);
  const again = zombieGame(); assert.equal(again.api.loadZombie(copy.api.saveZombie()).ok, true);
  assert.equal(again.z.archers[0].layer, 1); assert.equal(again.api.post(again.z.archers[1].id, 34, 38, 1).ok, true);
});

test('keep walls: no way up from outside, but roof, wall and the keep door still join', () => {
  const g = zombieGame(); line(g, 'wall', 27, 31, 29, 31);
  for (const [x, y] of [[29, 30], [29, 32], [28, 30], [26, 31]]) for (let w = 27; w <= 29; w++) assert.equal(edge(g, node(x, y), node(w, 31, 1)), undefined);
  const p = g.api.previewPost(g.z.archers[0].id, 27, 31, 1); assert.equal(p.ok, true, p.reason);
  const nodes = legitimate(g, p.access); assert.ok(nodes.includes(node(R.keepDoor.roofX, R.keepDoor.roofY, 1)), 'through the keep door and over the roof');
  assert.equal(route(g.state, node(26, 31), [node(27, 31, 1)], { hostile: true }), null, 'zombies need the door, a ramp or stairs');
});

test('navigation cache: the keep search runs once per castle, not per preview', () => {
  const g = zombieGame(); line(g, 'wall', 24, 38, 29, 38); place(g, 'stairs', 26, 38, { dir: 's' });
  const first = keepReach(g.state); for (let i = 0; i < 6; i++) g.api.previewPost(g.z.archers[0].id, 24 + i, 38, 1);
  assert.equal(keepReach(g.state), first); place(g, 'wall', 30, 38); assert.notEqual(keepReach(g.state), first);
});

for (const dir of Object.keys(DIRS)) test(`stairs facing ${dir}: the battlement is refused when only the far side is open ground`, () => {
  // Every side but the entrance and its opposite is walled; the entrance is boxed in.
  const g = zombieGame(), [dx, dy] = DIRS[dir], x = 20, y = 20, ex = x + dx, ey = y + dy; g.state.salvage = 5000;
  place(g, 'stairs', x, y, { dir });
  for (const [bx, by] of Object.values(DIRS)) if (ex + bx !== x || ey + by !== y) place(g, 'wall', ex + bx, ey + by);
  const r = g.api.post(g.z.archers[0].id, x, y, 1); assert.equal(r.ok, false);
  assert.ok(r.reason.includes('rotate it to face')); assert.equal(g.api.stairAccess(piece(g, x, y).id).status, 'isolated');
  assert.equal(g.api.setStairDir(piece(g, x, y).id, OPPOSITE[dir]).ok, true); assert.equal(g.api.post(g.z.archers[0].id, x, y, 1).ok, true);
});
