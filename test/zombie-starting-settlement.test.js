import test from 'node:test';
import { built } from './zombie-helpers.js';
import assert from 'node:assert/strict';
import { CONFIG } from '../src/config.js';
import { createGame } from '../src/sim/campaign.js';
import { ZOMBIE_MAP } from '../src/data/zombie/map.js';
import { buildings, buildingPieces, damageBuilding, placeStartingSettlement } from '../src/sim/zombie/buildings.js';
import { buildingAccess } from '../src/sim/zombie/logistics.js';
import { housing, projectedHarvest } from '../src/sim/zombie/economy.js';

// New games start with one free House and Farm around the keep
// (DESIGN_DECISIONS 2026-12-19 "starting settlement").
const R = CONFIG.zombie, E = R.economy, S = E.startingSettlement;
const SEEDS = Array.from({ length: 60 }, (_, i) => i * 7919 + 1);
const ok = result => { assert.equal(result.ok, true, result.reason); return result; };
const newGame = settlementSeed => createGame({ stage: 'zombie', settlementSeed });
const box = pieces => {
  const x=Math.min(...pieces.map(p=>p.x)),y=Math.min(...pieces.map(p=>p.y));
  return {x,y,w:Math.max(...pieces.map(p=>p.x))-x+1,h:Math.max(...pieces.map(p=>p.y))-y+1};
};
// Range-search mechanics remain isolated from terrain when deliberately
// exercising ranges far outside the campaign's cleared starting disc.
const bareSettlement = seed => {
  const game=createGame({stage:'zombie'});
  placeStartingSettlement(game.state,seed);
  return game;
};
const gapOf = (a, b) => Math.max(0, a.x - (b.x + b.w), b.x - (a.x + a.w), a.y - (b.y + b.h), b.y - (a.y + a.h));
const layout = state => state.zombie.structures.map(({ id, building, type, x, y, ladder, dir }) => ({ id, building, type, x, y, ladder, dir }));
function settlement(state) {
  const house = buildings(state, 'house'), farm = buildings(state, 'farm');
  return { house, farm, housePieces: house[0] && buildingPieces(state, house[0]), farmPieces: farm[0] && buildingPieces(state, farm[0]) };
}
function withSettlementConfig(patch, fn) {
  const saved = structuredClone(S);
  Object.assign(S, patch);
  try { return fn(); } finally { for (const key of Object.keys(S)) delete S[key]; Object.assign(S, saved); }
}

test('starting settlement: every seed gives exactly one complete House and Farm on valid, reachable ground', () => {
  const k = ZOMBIE_MAP.keep, door = R.keepDoor;
  for (const seed of SEEDS) {
    const { state } = newGame(seed), s = settlement(state);
    assert.equal(s.house.length, 1, `seed ${seed}: one house`);
    assert.equal(s.farm.length, 1, `seed ${seed}: one farm`);
    assert.equal(built(state.zombie.structures).length, 4+E.farmSize**2, `seed ${seed}: nothing else is built`);
    for (const [type, pieces] of [['house', s.housePieces], ['farm', s.farmPieces]]) {
      assert.equal(pieces.length, type==='farm'?E.farmSize**2:4);
      for (const p of pieces) {
        assert.equal(p.hp, E.hp[type]); assert.equal(p.maxHp, E.hp[type]);
        assert.equal(p.destroyed, false); assert.equal(p.rubble, false);
        if (type === 'farm') assert.equal(p.crop, 1);
      }
      const b = box(pieces), d = gapOf(b, k);
      assert.ok(d >= S[type].min && d <= S[type].max, `seed ${seed}: ${type} ${d} tiles from the keep`);
      // The footprint and a one-tile ring for walls are open ground.
      for (let y = b.y - 1; y <= b.y + b.h; y++) for (let x = b.x - 1; x <= b.x + b.w; x++) {
        assert.equal(ZOMBIE_MAP.map[y]?.[x], '.', `seed ${seed}: ${type} ring at ${x},${y}`);
        assert.ok(!(x === door.x && y === door.y));
        const inside = x >= b.x && x < b.x + b.w && y >= b.y && y < b.y + b.h;
        if (!inside) assert.ok(!state.zombie.structures.some(p => p.x === x && p.y === y), `seed ${seed}: ring is clear`);
      }
      assert.ok(buildingAccess(state, pieces).length > 0, `seed ${seed}: ${type} is reachable on foot`);
    }
    assert.ok(gapOf(box(s.housePieces), box(s.farmPieces)) >= S.clearance, `seed ${seed}: buildings keep their clearance`);
    assert.equal(s.housePieces.filter(p => p.ladder).length, 1);
    const readiness = createGame({ stage: 'zombie', settlementSeed: seed }).api.zombie.readiness();
    assert.equal(readiness.ok, true, `seed ${seed}: every entry still has an open route`);
  }
});

test('starting settlement: the same seed repeats exactly, different seeds vary, and the siege seed is untouched', () => {
  const a = newGame(42).state, b = newGame(42).state, bare = createGame({ stage: 'zombie' }).state;
  assert.deepEqual(layout(a), layout(b));
  const positions = new Set(SEEDS.map(seed => JSON.stringify(layout(newGame(seed).state).map(p => [p.type, p.x, p.y]))));
  assert.ok(positions.size >= SEEDS.length * 0.75, `${positions.size} distinct layouts from ${SEEDS.length} seeds`);
  const sides = new Set(SEEDS.map(seed => {
    const h = box(settlement(newGame(seed).state).housePieces), k = ZOMBIE_MAP.keep;
    const side = (lo, keepLo, keepW) => lo + 2 <= keepLo ? -1 : lo >= keepLo + keepW ? 1 : 0;
    return `${side(h.x, k.x, k.w)},${side(h.y, k.y, k.h)}`;
  }));
  assert.ok(sides.size >= 6, 'houses appear in many directions around the keep');
  // Placement has its own generator: encounters and battle randomness match a bare game.
  assert.equal(a.rng.seed, bare.rng.seed);
  assert.deepEqual(a.zombie.entries, bare.zombie.entries);
  assert.equal(a.zombie.encounterSeed, bare.zombie.encounterSeed);
});

test('starting settlement: resources, units and food match a bare start; the House houses and the Farm farms', () => {
  const { state, api } = newGame(7), bare = createGame({ stage: 'zombie' }).state;
  assert.equal(state.salvage, R.startingSalvage);
  assert.equal(state.zombie.reserve.length, R.startingArchers);
  assert.equal(state.zombie.civilians.length, E.startingCivilians);
  assert.equal(state.zombie.keep.food, E.startingFood);
  assert.equal(state.zombie.civilians.filter(c => c.job === 'farm').length, E.workersPerFarm);
  const house = settlement(state).house[0], farm = settlement(state).farm[0];
  const tier = buildingAccess(state, buildingPieces(state, house))[0].access.housing;
  assert.equal(housing(state), housing(bare) + tier);
  assert.ok(projectedHarvest(state).harvest > 0, 'starting farm is staffed');
  ok(api.zombie.assignWorkers('farm', E.workersPerFarm, farm.building));
  assert.ok(projectedHarvest(state).harvest > 0, 'a staffed starting farm yields food');
});

test('starting settlement: demolition refunds nothing, while damage and repair work as usual', () => {
  const { state, api } = newGame(11), z = state.zombie;
  const { housePieces, farmPieces } = settlement(state);
  const quote = ok(api.zombie.previewDemolishMany([{ x: farmPieces[0].x, y: farmPieces[0].y }]));
  assert.equal(quote.refund, 0);
  const before = state.salvage;
  ok(api.zombie.demolish(farmPieces[0].x, farmPieces[0].y));
  assert.equal(state.salvage, before, 'no free salvage from a starting farm');
  assert.equal(buildings(state, 'farm').length, 0);
  damageBuilding(state, housePieces[0], 80); z.structureRevision++;
  const salvage = state.salvage;
  assert.equal(api.zombie.repair(housePieces[0].x, housePieces[0].y).ok, false, 'recent damage blocks repairs');
  api.zombie.step(R.safety.repairSeconds);
  ok(api.zombie.repair(housePieces[0].x, housePieces[0].y));
  const paid = salvage - state.salvage;
  assert.ok(paid > 0, 'repairs are charged');
  assert.equal(housePieces[0].hp, E.hp.house);
  const { refund } = ok(api.zombie.demolish(housePieces[0].x, housePieces[0].y));
  assert.ok(refund <= paid + 1e-9, `demolishing the repaired house refunds ${refund}, at most the ${paid} repair`);
  assert.ok(state.salvage <= salvage + 1e-9, 'no net salvage from the starting house');
});

test('starting settlement: save and load never duplicate it, and bare saves stay bare', () => {
  const game = newGame(99), text = game.api.zombie.saveZombie();
  for (let i = 0; i < 3; i++) {
    ok(game.api.zombie.loadZombie(text));
    const s = settlement(game.state);
    assert.equal(s.house.length, 1); assert.equal(s.farm.length, 1);
    assert.equal(built(game.state.zombie.structures).length, 4+E.farmSize**2);
  }
  assert.equal(game.api.zombie.saveZombie(), text, 'round trip is exact');
  const bare = createGame({ stage: 'zombie' }), old = bare.api.zombie.saveZombie();
  const loader = createGame({ stage: 'zombie', settlementSeed: 5 });
  ok(loader.api.zombie.loadZombie(old));
  assert.equal(loader.state.zombie.structures.length, 0, 'an existing save gains no buildings');
});

test('starting settlement: distances spread over the whole range instead of piling at its outer edge', () => {
  // Outer rings hold ~1.5x the sites of inner ones, so drawing sites directly
  // would pull the mean about 0.2 tiles outward; an even draw stays central.
  const games = 1500, counts = { house: new Map(), farm: new Map() };
  for (let i = 0; i < games; i++) {
    const s = settlement(newGame(i * 104729 + 3).state);
    for (const [type, pieces] of [['house', s.housePieces], ['farm', s.farmPieces]]) {
      const d = gapOf(box(pieces), ZOMBIE_MAP.keep);
      counts[type].set(d, (counts[type].get(d) ?? 0) + 1);
    }
  }
  for (const type of ['house', 'farm']) {
    const { min, max } = S[type], even = games / (max - min + 1);
    let sum = 0;
    for (let d = min; d <= max; d++) {
      const n = counts[type].get(d) ?? 0;
      sum += n * d;
      assert.ok(n > even * 0.7 && n < even * 1.3, `${type} at ${d} tiles: ${n} of ${games} (even share ${even.toFixed(0)})`);
    }
    const mean = sum / games;
    assert.ok(Math.abs(mean - (min + max) / 2) < 0.08, `${type} mean distance ${mean.toFixed(3)} against the range centre ${(min + max) / 2}`);
  }
});

// A rectangular wall ring with one tile of clearance around the keep, House
// and Farm, one wall swapped for a gate: an upper bound on a practical enclosure.
function enclosureCost(boxes) {
  const x0 = Math.min(...boxes.map(b => b.x)) - 2, y0 = Math.min(...boxes.map(b => b.y)) - 2;
  const x1 = Math.max(...boxes.map(b => b.x + b.w)) + 1, y1 = Math.max(...boxes.map(b => b.y + b.h)) + 1;
  return (2 * (x1 - x0 + 1 + y1 - y0 + 1) - 4 - 1) * R.prices.wall + R.prices.gate;
}
test('starting settlement: enclosing it is affordable from starting salvage but costs clearly more than the keep alone', () => {
  const keepOnly = enclosureCost([ZOMBIE_MAP.keep]);
  for (const seed of SEEDS) {
    const s = settlement(newGame(seed).state), cost = enclosureCost([ZOMBIE_MAP.keep, box(s.housePieces), box(s.farmPieces)]);
    assert.ok(cost <= R.startingSalvage * 0.7, `seed ${seed}: enclosure ${cost} leaves ${R.startingSalvage - cost} salvage`);
    assert.ok(cost >= keepOnly * 1.5, `seed ${seed}: enclosure ${cost} against ${keepOnly} for the keep alone`);
  }
});

test('starting settlement: wide ranges near rocks, forests, entries and the edge still leave a clear ring for walls', () => {
  withSettlementConfig({ house: { min: 14, max: 28 }, farm: { min: 14, max: 28 } }, () => {
    for (let seed = 1; seed <= 120; seed++) {
      const { state } = bareSettlement(seed);
      for (const type of ['house', 'farm']) {
        const pieces = buildings(state, type)[0] && buildingPieces(state, buildings(state, type)[0]);
        assert.ok(pieces, `seed ${seed}: ${type} placed`);
        const b = box(pieces);
        for (let y = b.y - 1; y <= b.y + b.h; y++) for (let x = b.x - 1; x <= b.x + b.w; x++)
          assert.equal(ZOMBIE_MAP.map[y]?.[x], '.', `seed ${seed}: ${type} at ${b.x},${b.y} ring tile ${x},${y}`);
      }
    }
  });
});

test('starting settlement: an empty range widens step by step, and an impossible one leaves the building out', () => {
  // min above max: the first pass has no candidates and must widen to reach 27.
  withSettlementConfig({ house: { min: 27, max: 25 }, expandStep: 2, maxRange: 29 }, () => {
    const { state } = bareSettlement(3), h = settlement(state).housePieces;
    assert.ok(h, 'the widened search finds a house site');
    assert.equal(gapOf(box(h), ZOMBIE_MAP.keep), 27);
  });
  withSettlementConfig({ house: { min: 40, max: 41 }, maxRange: 45 }, () => {
    const { state } = newGame(3), s = settlement(state);
    assert.equal(s.house.length, 0, 'no valid site: no house rather than a bad one');
    assert.equal(s.farm.length, 1, 'the farm is still placed');
    assert.equal(state.salvage, R.startingSalvage);
  });
});
