import test from 'node:test';
import assert from 'node:assert/strict';
import { CONFIG } from '../src/config.js';
import { graph } from '../src/sim/zombie/graph.js';
import { zombieGame, zombieGameAt, place, line, quietSiege, tile, built, legacySave } from './zombie-helpers.js';

const R = CONFIG.zombie;
const ok = result => { assert.equal(result.ok, true, result.reason); return result; };

test('construction: preview validates placement and salvage, and one wall builds immediately', () => {
  const g = zombieGame(), price = R.prices.wall;
  const initial = g.api.saveZombie();
  assert.equal(ok(g.api.preview('wall', 30, 35)).cost, price);
  assert.equal(g.api.saveZombie(), initial);
  for (const [x, y] of [[-1, 35], [9, 12], [30, 30], [R.keepDoor.x, R.keepDoor.y]]) {
    assert.equal(g.api.place('wall', x, y).ok, false);
  }
  assert.equal(g.api.saveZombie(), initial);
  g.state.salvage = price - 1;
  assert.match(g.api.place('wall', 30, 35).reason, /salvage/i);
  assert.equal(g.z.structures.length, 0);
  g.state.salvage = price;
  const wall = place(g, 'wall', 30, 35);
  assert.equal(g.state.salvage, 0);
  assert.deepEqual(wall.invest, [{ prep: 1, salvage: price }]);
  assert.equal(graph(g.state).walk[tile(30, 35)], 0);
  assert.match(g.api.place('wall', 30, 35).reason, /occupied/i);
  quietSiege(g);
  g.state.salvage = price;
  place(g, 'wall', 31, 35);
  assert.equal(g.state.salvage, 0, 'live construction remains priced during a horde');
});

test('construction: an L drag builds valid affordable tiles in drag order', () => {
  const g = zombieGame(), price = R.prices.wall;
  place(g, 'wall', 31, 35);
  g.state.salvage = price * 3;
  const coords = [[30, 35], [31, 35], [32, 35], [32, 36], [32, 37]];
  const expected = coords.map(([x, y], i) => [x, y, [0, 2, 3].includes(i)]);
  const preview = ok(g.api.previewLine('wall', 30, 35, 32, 37));
  assert.deepEqual(preview.tiles.map(({ x, y, ok }) => [x, y, ok]), expected);
  assert.equal(preview.cost, price * 3);
  assert.equal(g.z.structures.length, 1);
  const result = line(g, 'wall', 30, 35, 32, 37);
  assert.deepEqual(result.tiles.map(({ x, y, ok }) => [x, y, ok]), expected);
  assert.equal(result.cost, preview.cost);
  assert.equal(g.state.salvage, 0);
  assert.equal(g.z.structures.length, 4);
});

test('demolition: single piece quote and removal agree', () => {
  const g = zombieGame(), initial = g.state.salvage;
  const wall = place(g, 'wall', 30, 35);
  const refund = Math.floor(R.prices.wall * R.refunds.earlier);
  assert.deepEqual(g.api.refundOf(30, 35), { refund, pieces: [wall.id] });
  assert.equal(ok(g.api.demolish(30, 35)).refund, refund);
  assert.equal(g.state.salvage, initial - R.prices.wall + refund);
  assert.equal(g.z.structures.length, 0);
  assert.equal(g.api.demolish(30, 35).ok, false);
});

test('demolition: repeated tiles dedupe, buildings count once, and the keep and door are excluded', () => {
  const g = zombieGame(), house = place(g, 'house', 35, 35), wall = place(g, 'wall', 38, 35);
  const housePieces = g.z.structures.filter(s => s.building === house.building);
  for (const piece of housePieces) piece.hp = piece.maxHp / 2;
  wall.hp = wall.maxHp / 4;
  const tiles = [
    { x: 35, y: 35 }, { x: 35, y: 36 }, { x: 35, y: 35 },
    { x: 38, y: 35 }, { x: 38, y: 35 }, { x: 31, y: 31 }, { ...R.keepDoor },
  ];
  const before = g.api.saveZombie(), salvage = g.state.salvage;
  const preview = ok(g.api.previewDemolishMany(tiles));
  assert.equal(preview.count, 2);
  assert.equal(preview.refund, Math.floor(R.economy.prices.house / 2 * R.refunds.earlier) + Math.floor(R.prices.wall / 4 * R.refunds.earlier));
  assert.deepEqual(new Set(preview.pieces.map(s => s.id)), new Set([...housePieces, wall].map(s => s.id)));
  assert.equal(preview.pieces.length, 5);
  assert.deepEqual(preview.excluded.map(({ x, y }) => [x, y]), [[31, 31], [R.keepDoor.x, R.keepDoor.y]]);
  assert.ok(preview.excluded.every(({ reason }) => typeof reason === 'string' && reason.length));
  assert.equal(g.api.saveZombie(), before);
  const result = ok(g.api.demolishMany(tiles));
  assert.deepEqual(result, { ok: true, count: 2, refund: preview.refund, label: 'Demolish 2 Structures' });
  assert.equal(g.z.structures.length, 0);
  assert.equal(g.state.salvage, salvage + preview.refund);
});

test('demolition: an anchor is excluded alone and removed when the whole span is selected', () => {
  const g = zombieGameAt(7);
  const left = place(g, 'wall', 35, 35), right = place(g, 'wall', 39, 35);
  const bridge = ok(g.api.placeBridge(35, 35, 39, 35));
  assert.match(g.api.history().undo.label, /Build/, 'instant fixtures keep ordinary undo');
  const spanPieces = structuredClone(g.z.structures.filter(p => p.span === bridge.span));
  assert.deepEqual(g.z.structures.filter(p => p.span === bridge.span), spanPieces);
  const anchor = { x: 35, y: 35 }, span = { x: 37, y: 35 };
  const refused = g.api.previewDemolishMany([anchor]);
  assert.equal(refused.ok, false);
  assert.equal(refused.count, 0);
  assert.match(refused.excluded[0].reason, /anchor|bridge|span/i);
  assert.equal(g.api.demolish(anchor.x, anchor.y).ok, false);
  const preview = ok(g.api.previewDemolishMany([anchor, span, { x: 38, y: 35 }, span]));
  assert.equal(preview.count, 2);
  assert.equal(preview.pieces.length, 4);
  assert.ok(preview.pieces.some(p => p.id === left.id));
  assert.equal(preview.refund, Math.floor(bridge.cost * R.refunds.earlier) + Math.floor(R.prices.wall * R.refunds.earlier));
  ok(g.api.demolishMany([anchor, span]));
  assert.deepEqual(g.z.structures.map(p => p.id), [right.id]);
  assert.match(g.api.history().undo.label, /Demolish/, 'demolition is instant and keeps ordinary undo');
});

test('demolition: preview warns of standing soldiers and posts losing the route to the keep', () => {
  const g = zombieGame();
  place(g, 'stairs', 35, 34, { dir: 'w' });
  place(g, 'wall', 35, 35);
  ok(g.api.post(g.z.archers[0].id, 35, 34, 1));
  ok(g.api.post(g.z.archers[1].id, 35, 35, 1));
  const before = g.api.saveZombie();
  const tiles = [{ x: 35, y: 34 }];
  const preview = ok(g.api.previewDemolishMany(tiles));
  assert.match(preview.warnings.join(' '), /stand|standing/i);
  assert.match(preview.warnings.join(' '), /route|access/i);
  assert.equal(g.api.saveZombie(), before);
  ok(g.api.demolishMany(tiles));
});

test('demolition: preview warns when removal of a granary cuts off a farm and house', () => {
  const g = zombieGame();
  for (const side of [[39, 37, 49, 37], [49, 38, 49, 46], [48, 46, 39, 46], [39, 45, 39, 38]]) {
    line(g, 'wall', ...side);
  }
  place(g, 'house', 41, 39);
  place(g, 'farm', 44, 41);
  place(g, 'granary', 46, 39);
  const preview = ok(g.api.previewDemolishMany([{ x: 46, y: 39 }]));
  assert.match(preview.warnings.join(' '), /farm/i);
  assert.match(preview.warnings.join(' '), /house/i);
});

test('refunds: completed works use 75 percent for investments of every age', () => {
  const g = zombieGameAt(3), wall = place(g, 'wall', 30, 35);
  for (const [fraction, current, earlier] of [[1, 75, 75], [.75, 56, 56], [.5, 37, 37], [.25, 18, 18], [0, 0, 0]]) {
    wall.hp = wall.maxHp * fraction;
    wall.destroyed = fraction === 0;
    for (const [prep, refund] of [[3, current], [2, earlier]]) {
      wall.invest = [{ prep, salvage: 100 }];
      assert.deepEqual(g.api.refundOf(30, 35), { refund, pieces: [wall.id] }, `${fraction} hp, prep ${prep}`);
    }
  }
  wall.hp = wall.maxHp;
  wall.destroyed = false;
  wall.rubble = true;
  assert.equal(g.api.refundOf(30, 35).refund, 0);
  const ditch = place(g, 'ditch', 31, 35);
  ditch.hp /= 2;
  assert.equal(g.api.refundOf(31, 35).refund, Math.floor(R.prices.ditch * R.refunds.earlier));
});

test('refunds: high wall upgrades retain investment age and damaged-wall gates inherit only remaining value', () => {
  const g = zombieGameAt(3), wall = place(g, 'wall', 30, 35);
  for (const x of [34, 35, 36]) place(g, 'wall', x, 35);
  const gateSite = g.z.structures.find(p => p.x === 35);
  gateSite.hp /= 2;
  g.state.siegeIndex++;
  const upgraded = ok(g.api.place('highwall', wall.x, wall.y));
  assert.deepEqual(wall.invest, [{ prep: 3, salvage: R.prices.wall }, { prep: 4, salvage: upgraded.cost }]);
  assert.equal(g.api.refundOf(wall.x, wall.y).refund, Math.floor((R.prices.wall + upgraded.cost) * R.refunds.earlier));
  const gate = place(g, 'gate', gateSite.x, gateSite.y);
  const inherited = R.prices.wall / 2, payment = R.prices.gate - inherited;
  assert.deepEqual(gate.invest, [{ prep: 3, salvage: inherited }, { prep: 4, salvage: payment }]);
  assert.equal(g.api.refundOf(gate.x, gate.y).refund, Math.floor((inherited + payment) * R.refunds.earlier));
});

test('refunds: repaired works retain the 75 percent completed-structure refund across hordes', () => {
  const g = zombieGameAt(5), wall = place(g, 'highwall', 30, 35);
  wall.invest[0].prep = 4;
  wall.hp /= 2;
  const salvage = g.state.salvage, damagedRefund = g.api.refundOf(30, 35).refund;
  const repair = ok(g.api.repair(30, 35));
  assert.deepEqual(wall.repair, { prep: 5, hp: wall.maxHp / 2, salvage: repair.cost });
  assert.equal(g.api.refundOf(30, 35).refund, Math.floor(R.prices.highwall * R.refunds.earlier));
  g.state.siegeIndex++;
  assert.equal(g.api.refundOf(30, 35).refund, Math.floor(R.prices.highwall * R.refunds.earlier));
  g.state.siegeIndex--;
  ok(g.api.demolish(30, 35));
  assert.equal(g.state.salvage, salvage - repair.cost + Math.floor(R.prices.highwall * R.refunds.earlier));
});

test('refunds: repeated repairs accumulate only within one preparation', () => {
  const g = zombieGameAt(4), wall = place(g, 'highwall', 30, 35);
  wall.hp = wall.maxHp / 2;
  const first = ok(g.api.repair(30, 35));
  wall.hp = wall.maxHp * .75;
  const second = ok(g.api.repair(30, 35));
  assert.deepEqual(wall.repair, { prep: 4, hp: wall.maxHp * .75, salvage: first.cost + second.cost });
  g.state.siegeIndex++;
  wall.hp = wall.maxHp * .75;
  const third = ok(g.api.repair(30, 35));
  assert.deepEqual(wall.repair, { prep: 5, hp: wall.maxHp * .25, salvage: third.cost });
});

test('construction: logistics preview reads the live gate mode without changing layout or homes', () => {
  const g = zombieGame();
  line(g, 'wall', 25, 36, 37, 36);
  const gate = place(g, 'gate', 31, 36), farm = place(g, 'farm', 31, 41);
  place(g, 'house', 34, 38);
  const entry = records => records.find(s => s.building === farm.building);
  const before = g.api.saveZombie(), locked = g.api.logisticsPreview({ id: gate.id, mode: 'locked' });
  assert.ok(entry(locked.after).steps > entry(locked.before).steps);
  assert.ok(entry(locked.after).factor < entry(locked.before).factor);
  ok(g.api.logisticsPreview({ type: 'granary', x: 40, y: 35 }));
  assert.equal(g.api.saveZombie(), before);
  ok(g.api.setGateMode(gate.id, 'locked'));
  const auto = g.api.logisticsPreview({ id: gate.id, mode: 'auto' });
  assert.ok(entry(auto.after).steps < entry(auto.before).steps);
});

test('construction saves: v5 and v6 refund only approved unfinished tiles before saving as v13', () => {
  const g = zombieGame(), wall = place(g, 'wall', 30, 35);
  ok(g.api.returnToReserve([g.z.archers[0].id]));
  const legacy = legacySave(g);
  const { state } = legacy;
  const z = state.zombie;
  delete z.structures[0].invest;
  Object.assign(z.civilians[0], { job: 'construction', site: 'keep' });
  const tile = (x, cost, done = false, progress = 0) => ({ x, y: 35, cost, work: 2, done, progress });
  const project = (status, tiles) => ({
    id: state.nextId++, type: 'wall', name: 'Steel Wall', status, priority: 'normal', tiles,
    salvage: tiles.reduce((sum, tile) => sum + tile.cost, 0),
  });
  z.projects = [
    project('planned', [tile(34, 10)]),
    project('approved', [tile(30, 10, true, 2), tile(31, 10, false, 1), tile(32, 10)]),
  ];
  z.labour = { preparation: 1, total: 100, spent: 3 };
  state.salvage -= 20;
  const copy = zombieGame();
  for (const version of [5, 6]) {
    const saved = structuredClone(legacy);
    saved.version = version;
    if (version === 5) delete saved.state.zombie.reserve;
    ok(copy.api.loadZombie(JSON.stringify(saved)));
    assert.deepEqual(copy.z.reserve, version === 6 ? z.reserve : []);
    assert.deepEqual(copy.z.archers.map(a => a.id), z.archers.map(a => a.id));
    assert.equal(copy.state.salvage, state.salvage + 20);
    assert.equal(built(copy.z.structures).length, 1);
    assert.deepEqual(built(copy.z.structures)[0], { ...wall, invest: [{ prep: 0, salvage: wall.cost }] });
    assert.deepEqual(copy.api.refundOf(wall.x, wall.y), { refund: Math.floor(wall.cost * R.refunds.earlier), pieces: [wall.id] });
    assert.equal(copy.z.civilians[0].job, 'idle');
    assert.equal(copy.z.civilians[0].site, null);
    assert.equal(Object.hasOwn(copy.z, 'projects'), false);
    assert.equal(Object.hasOwn(copy.z, 'labour'), false);
    const canonical = copy.api.saveZombie();
    assert.equal(JSON.parse(canonical).version, 13);
    ok(copy.api.loadZombie(canonical));
    assert.equal(copy.api.saveZombie(), canonical);
  }
});

test('construction saves: v7 rejects missing and invalid ledgers and future or fractional prep indices', () => {
  const g = zombieGame();
  place(g, 'wall', 30, 35);
  const text = g.api.saveZombie();
  for (const invest of [undefined, [{ prep: 1, salvage: -1 }], [{ prep: 1, salvage: '10' }],
    [{ prep: 1, salvage: null }], [{ prep: -1, salvage: 10 }], [{ prep: 2, salvage: 10 }],
    [{ prep: .5, salvage: 10 }]]) {
    const invalid = legacySave(g, 7);
    invalid.state.zombie.structures[0].invest = invest;
    assert.equal(g.api.loadZombie(JSON.stringify(invalid)).ok, false, JSON.stringify(invest));
    assert.equal(g.api.saveZombie(), text);
  }
});

test('construction: sandbox economy tools add idle people, preserve food toggles and damage whole buildings', () => {
  const g = zombieGame();
  ok(g.api.debugEnter());
  ok(g.api.debugSet('unlimitedFood', false));
  ok(g.api.debugSet('unlimitedSalvage', false));
  const food = g.z.keep.food;
  ok(g.api.takeInSurvivor());
  assert.equal(g.z.keep.food, food - R.economy.foodCosts.survivor);
  ok(g.api.debugSet('unlimitedFood', true));
  assert.equal(g.z.keep.food, R.economy.keepCapacity);
  assert.equal(g.api.debugAddCivilians(3, 'construction').ok, false);
  ok(g.api.debugAddCivilians(3, 'idle'));
  assert.equal(g.z.civilians.length, 10);
  const farm = place(g, 'farm', 35, 35), house = place(g, 'house', 40, 35), granary = place(g, 'granary', 43, 35);
  ok(g.api.debugDamageBuilding(house.building, 20));
  assert.ok(g.z.structures.filter(s => s.building === house.building).every(s => s.hp === 140));
  for (const s of [farm, house, granary]) {
    ok(g.api.debugDestroyBuilding(s.building));
    assert.ok(g.z.structures.filter(p => p.building === s.building).every(p => p.destroyed));
  }
  ok(g.api.debugEvacuate());
  assert.ok(g.z.civilians.every(c => c.evacuation));
});
