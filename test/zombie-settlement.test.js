import test from 'node:test';
import assert from 'node:assert/strict';
import { CONFIG } from '../src/config.js';
import { totalFood, spendFood, housing, projectedHarvest } from '../src/sim/zombie/economy.js';
import { buildingPieces, damageBuilding, trampleFarms } from '../src/sim/zombie/buildings.js';
import { buildingAccess, logistics } from '../src/sim/zombie/logistics.js';
import { graph, route, canStand, nodeOf } from '../src/sim/zombie/graph.js';
import { destroyPiece } from '../src/sim/zombie/combat.js';
import { ignitePiece } from '../src/sim/zombie/fire.js';
import { zombieGame, zombieGameAt, place, line, quietSiege, zombie, tile, node, built, legacySave, settle } from './zombie-helpers.js';

const R = CONFIG.zombie, E = R.economy;
const ok = result => { assert.equal(result.ok, true, result.reason); return result; };
const pieces = (g, building) => buildingPieces(g.state, building);
function farmWorkers(g, farm) {
  for (const c of g.z.civilians.slice(0, 2)) Object.assign(c, { job: 'farm', site: farm.building });
}
function win(g) {
  quietSiege(g);
  g.api.step(1 / 60);
  assert.equal(g.state.phase, 'live');
  assert.equal(g.z.horde.active, false);
}
function v4Fixture(g) {
  const saved = legacySave(g, 4);
  saved.state.gold = saved.state.salvage;
  delete saved.state.salvage;
  delete saved.state.zombie.keep.food;
  for (const field of ['civilians', 'legacyHousing', 'harvested']) delete saved.state.zombie[field];
  for (const piece of saved.state.zombie.structures) delete piece.invest;
  return saved;
}

test('settlement: v4 salvage migration preserves purchasing power, structures and campaign progress', () => {
  const g = zombieGameAt(7), wall = place(g, 'wall', 20, 20);
  wall.hp = wall.maxHp / 2;
  place(g, 'wall', 22, 20);
  const gate = place(g, 'gate', 21, 20);
  ok(g.api.setGateMode(gate.id, 'locked'));
  const fixture = v4Fixture(g), old = fixture.state;
  const copy = zombieGame(9);
  ok(copy.api.loadZombie(JSON.stringify(fixture)));
  assert.equal(copy.state.salvage, old.gold);
  assert.equal(Object.hasOwn(copy.state, 'gold'), false);
  assert.deepEqual(built(copy.z.structures), old.zombie.structures.map(piece => ({ ...piece, invest: [{ prep: 0, salvage: piece.cost }] })));
  assert.deepEqual(copy.z.archers, old.zombie.archers);
  for (const field of ['survived', 'leadership', 'seenUnlocks', 'encounterSeed']) assert.deepEqual(copy.z[field], old.zombie[field]);
  assert.equal(copy.z.legacyHousing, Math.max(0, 12 + 2 * copy.z.survived + 6 - E.keepCivilianHousing));
  assert.equal(housing(copy.state), 12 + 2 * copy.z.survived + 6);
  assert.equal(copy.z.keep.food, 40);
  assert.equal(copy.z.civilians.length, 6);
  assert.ok(copy.z.civilians.every(c => c.job === 'idle' && c.site === null && c.home === 'keep'));
  const price = R.prices.wall;
  ok(copy.api.place('wall', 23, 20));
  assert.equal(copy.state.salvage, old.gold - price);
});

test('settlement: separate capacities block intake without evicting an over-capacity population', () => {
  const g = zombieGame();
  assert.equal(housing(g.state), 8);
  assert.equal(g.z.archers.length + g.z.civilians.length, 18);
  ok(g.api.takeInSurvivor()); ok(g.api.takeInSurvivor());
  const salvage = g.state.salvage, food = totalFood(g.state);
  assert.match(g.api.recruit().reason, /Military capacity/);
  assert.match(g.api.takeInSurvivor().reason, /housing/i);
  assert.equal(g.state.salvage, salvage); assert.equal(totalFood(g.state), food);
  g.z.civilians.push({ id: g.state.nextId++, job: 'idle', site: null, home: 'keep' });
  const soldiers = g.z.archers.map(a => [a.id, a.hp]);
  const text = g.api.saveZombie(), copy = zombieGame();
  ok(copy.api.loadZombie(text));
  assert.equal(copy.z.archers.length + copy.z.reserve.length + copy.z.civilians.length, 21);
  assert.deepEqual(copy.z.archers.map(a => [a.id, a.hp]), soldiers);
  assert.ok(copy.z.civilians.every(c => c.alive !== false));
  assert.equal(copy.api.takeInSurvivor().ok, false);
});

test('settlement: v7 rejects invalid store balances, crops, footprints, shared HP and civilian or harvest identities', () => {
  const g = zombieGame();
  place(g, 'house', 35, 35); place(g, 'granary', 40, 35); place(g, 'farm', 44, 35);
  const fixture = JSON.parse(g.api.saveZombie()), copy = zombieGame();
  ok(copy.api.loadZombie(JSON.stringify(fixture)));
  const cases = [
    ['negative keep food', state => { state.zombie.keep.food = -1; }],
    ['overfull keep', state => { state.zombie.keep.food = E.keepCapacity + 1; }],
    ['negative granary food', state => { state.zombie.structures.find(s => s.type === 'granary' && s.food !== undefined).food = -1; }],
    ['overfull granary', state => { state.zombie.structures.find(s => s.type === 'granary' && s.food !== undefined).food = E.granaryCapacity + 1; }],
    ['crop outside its range', state => { state.zombie.structures.find(s => s.type === 'farm').crop = 1.1; }],
    ['incomplete footprint', state => { state.zombie.structures.splice(state.zombie.structures.findIndex(s => s.type === 'farm'), 1); }],
    ['mismatched shared HP', state => { state.zombie.structures.find(s => s.type === 'house').hp--; }],
    ['duplicate civilian identity', state => { state.zombie.civilians[1].id = state.zombie.civilians[0].id; }],
    ['unearned harvest index', state => { state.zombie.harvested = 1; }],
  ];
  for (const [reason, mutate] of cases) {
    const invalid = structuredClone(fixture); mutate(invalid.state);
    assert.equal(copy.api.loadZombie(JSON.stringify(invalid)).ok, false, reason);
  }
});

test('settlement: v7 round-trips a damaged house and destroyed granary and farm', () => {
  const g = zombieGame(), house = place(g, 'house', 35, 35), granary = place(g, 'granary', 40, 35), farm = place(g, 'farm', 44, 35);
  damageBuilding(g.state, house, 20);
  ok(g.api.setStairDir(house.id, 'e'));
  granary.food = 75; destroyPiece(g.state, granary); destroyPiece(g.state, farm);
  const saved = g.api.saveZombie(), copy = zombieGame();
  ok(copy.api.loadZombie(saved));
  const persistent = structures => structures.map(({ burning, exposure, burnedFor, spread, ...piece }) => piece);
  assert.deepEqual(persistent(copy.z.structures), persistent(g.z.structures));
  const canonical = copy.api.saveZombie(), reloaded = zombieGame();
  ok(reloaded.api.loadZombie(canonical));
  assert.equal(reloaded.api.saveZombie(), canonical, 'canonical v7 save is stable');
  assert.ok(copy.z.structures.filter(s => s.type === 'house').every(s => s.hp === 140 && !s.destroyed));
  assert.ok(copy.z.structures.filter(s => s.type === 'farm').every(s => s.destroyed && s.crop === 0));
  assert.equal(copy.z.structures.find(s => s.type === 'granary' && s.food !== undefined).food, 0);
});

test('settlement: soldiers charge their equipment and food costs; failed payment is not partial', () => {
  for (const [kind, price, food] of [['archer', R.recruitCost, 20], ['sniper', R.sniper.cost, 15], ['flamer', R.flamer.cost, 15]]) {
    const g = zombieGameAt(8), salvage = g.state.salvage;
    ok(g.api.dismiss([g.z.archers[0].id]));
    const result = ok(g.api.recruit(1, kind));
    assert.equal(result.food, food);
    assert.equal(g.z.keep.food, 40 - food);
    assert.equal(g.state.salvage, salvage - price);
    const h = zombieGameAt(8); ok(h.api.dismiss([h.z.archers[0].id])); h.z.keep.food = food - 1;
    const before = h.state.salvage;
    assert.equal(h.api.recruit(1, kind).ok, false);
    assert.equal(h.state.salvage, before); assert.equal(h.z.keep.food, food - 1);
    if (price > 0) {
      h.z.keep.food = 40; h.state.salvage = price - 1;
      assert.equal(h.api.recruit(1, kind).ok, false);
      assert.equal(h.z.keep.food, 40); assert.equal(h.state.salvage, price - 1);
    }
  }
  const g = zombieGame(), salvage = g.state.salvage;
  ok(g.api.takeInSurvivor());
  assert.equal(g.z.keep.food, 32); assert.equal(g.state.salvage, salvage);
  assert.deepEqual(g.z.civilians.at(-1), { id: g.z.civilians.at(-1).id, job: 'idle', site: null, home: 'keep' });
});

test('settlement: harvest fills the nearest store then reachable overflow, and reports waste without mutating projections', () => {
  const g = zombieGame(), granary = place(g, 'granary', 35, 35), farm = place(g, 'farm', 37, 35);
  farmWorkers(g, farm); granary.food = 90; g.z.keep.food = 55;
  const before = g.api.saveZombie(), projected = projectedHarvest(g.state);
  assert.deepEqual([projected.harvest, projected.stored, projected.waste], [30, 15, 15]);
  assert.equal(projected.stores.find(s => s.id === granary.building).food, 100);
  assert.equal(projected.stores.find(s => s.id === 'keep').food, 60);
  assert.equal(g.api.saveZombie(), before, 'projection changes no state');
  win(g);
  assert.deepEqual([g.api.results().harvest, g.api.results().waste], [30, 15]);
  const result = ok(g.api.continue());
  assert.equal(result.ok, true);
  assert.equal(granary.food, E.granaryCapacity); assert.equal(g.z.keep.food, E.keepCapacity);
});

test('settlement: food spending uses granaries nearest the keep first and the keep last', () => {
  const g = zombieGame(), near = place(g, 'granary', 34, 34), far = place(g, 'granary', 43, 40);
  near.food = 12; far.food = 20; g.z.keep.food = 40;
  assert.equal(spendFood(g.state, 15), true);
  assert.deepEqual([near.food, far.food, g.z.keep.food], [0, 17, 40]);
  assert.equal(spendFood(g.state, 20), true);
  assert.deepEqual([near.food, far.food, g.z.keep.food], [0, 0, 37]);
  assert.equal(spendFood(g.state, 38), false);
  assert.equal(totalFood(g.state), 37, 'insufficient spending is atomic');
});

test('settlement: granary damage shares HP and destruction loses only that building food', () => {
  const g = zombieGame(), one = place(g, 'granary', 35, 35), two = place(g, 'granary', 40, 35);
  one.food = 80; two.food = 25;
  damageBuilding(g.state, pieces(g, one)[2], 50);
  assert.ok(pieces(g, one).every(s => s.hp === E.hp.granary - 50));
  assert.equal(totalFood(g.state), 145, 'damage does not spill food');
  destroyPiece(g.state, pieces(g, one)[3]);
  assert.ok(pieces(g, one).every(s => s.destroyed && s.hp === 0));
  assert.equal(one.food, 0); assert.equal(two.food, 25); assert.equal(g.z.keep.food, 40);
  assert.equal(totalFood(g.state), 65);
  const nav = graph(g.state);
  assert.equal(nav.walk[tile(two.x, two.y)], 0); assert.equal(nav.decks[tile(two.x, two.y)], null);
});

test('settlement: trampling changes only the crossed farm tile, with brute scaling and no dead or roof trampling', () => {
  const g = zombieGame(), farm = place(g, 'farm', 35, 35), cells = pieces(g, farm);
  zombie(g, 35, 35); zombie(g, 36, 35, { kind: 'brute' });
  zombie(g, 35, 36, { hp: 0 }); zombie(g, 36, 36, { layer: 1 });
  trampleFarms(g.state, 1);
  assert.deepEqual(cells.map(s => s.crop), [1 - E.tramplePerSecond, 1 - E.tramplePerSecond * E.bruteTrample, ...Array(E.farmSize**2-2).fill(1)]);
  const nav = graph(g.state);
  for (const s of cells) {
    assert.equal(nav.walk[tile(s.x, s.y)], 1);
    assert.equal(nav.decks[tile(s.x, s.y)], null);
    assert.equal(nav.tall[tile(s.x, s.y)], 0);
  }
  const edge = nav.adj[tile(35, 35)].find(e => e.node === tile(36, 35));
  assert.equal(edge.cost, 1, 'crops add no movement penalty');
});

test('settlement: fire destroys all crop tiles together and preparation replant pays for missing crop', () => {
  const g = zombieGame(), farm = place(g, 'farm', 35, 35);
  // Burn each crop tile and extinguish it before the next, keeping the
  // simultaneous-fire cap independent from the size of the farm footprint.
  for (const s of pieces(g, farm)) { assert.equal(ignitePiece(g.state, s), true);s.burning=0; }
  assert.ok(pieces(g, farm).every(s => s.crop === 0 && s.destroyed && s.hp === 0));
  const salvage = g.state.salvage;
  assert.equal(ok(g.api.replant(35, 35)).cost, 10);
  assert.equal(g.state.salvage, salvage - 10);
  assert.ok(pieces(g, farm).every(s => s.crop === 1 && !s.destroyed && s.hp === s.maxHp));
});

test('settlement: half crop means half harvest, and disconnected farms yield nothing', () => {
  const g = zombieGame(); ok(g.api.returnToReserve(g.z.archers.map(a=>a.id)));
  const farm = place(g, 'farm', 30, 35);
  farmWorkers(g, farm);
  assert.equal(projectedHarvest(g.state).harvest, 30);
  for (const s of pieces(g, farm)) s.crop = .5;
  assert.equal(projectedHarvest(g.state).harvest, 15);
  line(g, 'wall', 29, 34, 34, 34); line(g, 'wall', 34, 35, 34, 39);
  line(g, 'wall', 33, 39, 29, 39); line(g, 'wall', 29, 38, 29, 35);
  assert.equal(projectedHarvest(g.state).harvest, 0);
});

test('settlement: horde defeat harvests once across report dismissal and save reload, while defeat restart harvests nothing', () => {
  const g = zombieGame(); ok(g.api.returnToReserve(g.z.archers.map(a=>a.id)));
  const farm = place(g, 'farm', 30, 35);
  farmWorkers(g, farm);
  const salvage = g.state.salvage;
  win(g);
  const reward = g.api.results().salvagePayout;
  assert.deepEqual([g.api.results().harvest, g.api.results().waste], [30, 10]);
  const result = ok(g.api.continue());
  assert.equal(result.ok, true);
  assert.equal(g.z.harvested, 1); assert.equal(g.z.keep.food, 60);
  assert.equal(g.state.salvage, salvage + reward);
  const copy = zombieGame(); ok(copy.api.loadZombie(g.api.saveZombie()));
  assert.equal(copy.api.continue().ok, false);
  assert.deepEqual([copy.z.keep.food, copy.z.harvested, copy.state.salvage], [60, 1, salvage + reward]);
  quietSiege(copy); copy.z.keep.hp = 0; copy.api.step(1 / 60);
  assert.equal(copy.state.phase, 'defeat');
  assert.deepEqual([copy.api.results().harvest, copy.api.results().waste], [0, 0]);
  ok(copy.api.retry());
  assert.deepEqual([copy.z.keep.food, copy.z.harvested, copy.state.salvage], [60, 1, salvage + reward]);
});

test('settlement: gate mode changes real walking access tiers and housing despite unchanged straight-line distance', () => {
  const g = zombieGame(); g.state.salvage = 4000;
  line(g, 'wall', 25, 36, 37, 36);
  const gate = place(g, 'gate', 31, 36), house = place(g, 'house', 31, 38), farm = place(g, 'farm', 31, 41);
  farmWorkers(g, farm);
  const direct = buildingAccess(g.state, pieces(g, house))[0];
  assert.equal(direct.distance, 4); assert.equal(direct.access.factor, 1); assert.equal(housing(g.state), 12);
  const cached = logistics(g.state); assert.equal(logistics(g.state), cached);
  ok(g.api.setGateMode(gate.id, 'locked'));
  const detour = buildingAccess(g.state, pieces(g, house))[0];
  assert.ok(detour.distance > 16); assert.equal(detour.access.factor, .5); assert.equal(housing(g.state), 10);
  assert.notEqual(logistics(g.state), cached);
  assert.ok(buildingAccess(g.state, pieces(g, farm))[0].distance > 16);
  ok(g.api.setGateMode(gate.id, 'auto'));
  settle(g);
  assert.equal(buildingAccess(g.state, pieces(g, house))[0].distance, 4);
  ok(g.api.setGateMode(gate.id, 'open'));
  settle(g);
  assert.equal(buildingAccess(g.state, pieces(g, house))[0].distance, 4);
});

test('settlement: house ladder and equal-height wall join give access, roof posting is limited to two, collapse drops defenders', () => {
  const g = zombieGame(), house = place(g, 'house', 35, 35, { dir: 'n' });
  place(g, 'wall', 37, 35);
  const roof = node(35, 35, 1), entrance = node(35, 34), wall = node(37, 35, 1);
  assert.equal(graph(g.state).adj[entrance].find(e => e.node === roof)?.seconds, R.stairClimbSeconds);
  assert.ok(route(g.state, entrance, wall), 'ladder leads across the house roof onto the wall');
  assert.equal(graph(g.state).components[roof], graph(g.state).components[wall]);
  ok(g.api.setStairDir(house.id, 'w'));
  assert.equal(graph(g.state).adj[entrance].some(e => e.node === roof), false);
  assert.equal(graph(g.state).adj[node(34, 36)].find(e => e.node === node(35, 36, 1))?.seconds, R.stairClimbSeconds);
  const [a, b, c, d] = g.z.archers;
  ok(g.api.post(d.id, 37, 35, 1));
  ok(g.api.post(a.id, 35, 35, 1)); ok(g.api.post(b.id, 36, 36, 1));
  assert.equal(g.api.post(c.id, 36, 35, 1).ok, false, 'third soldier cannot occupy a different tile of the same roof');
  const preview = g.api.previewGroup([a.id, b.id, c.id], 35, 35, 36, 36, 1);
  assert.equal(preview.ok, false, 'group deployment also respects the whole-roof cap');
  const hp = [a.hp, b.hp];
  damageBuilding(g.state, pieces(g, house)[3], 40);
  assert.ok(pieces(g, house).every(s => s.hp === 120));
  destroyPiece(g.state, pieces(g, house)[2]);
  assert.ok(pieces(g, house).every(s => s.destroyed && s.hp === 0));
  for (const [i, soldier] of [a, b].entries()) {
    assert.equal(soldier.layer, 0); assert.equal(soldier.hp, hp[i] - R.fallDamage);
    assert.equal(canStand(graph(g.state), nodeOf(soldier)), true);
  }
});

test('settlement: demolishing any house tile checks bridges anchored on the whole roof', () => {
  const g = zombieGameAt(7), house = place(g, 'house', 35, 35);
  place(g, 'wall', 39, 35);
  ok(g.api.placeBridge(36, 35, 39, 35));
  const before = g.api.saveZombie();
  assert.match(g.api.demolish(35, 36).reason, /Anchors a flying bridge/);
  assert.equal(g.api.saveZombie(), before, 'refusal preserves the whole house and span');
  destroyPiece(g.state, house);
  assert.ok(g.z.structures.filter(s => s.type === 'bridge').every(s => s.destroyed), 'combat collapse drops supported spans');
});
