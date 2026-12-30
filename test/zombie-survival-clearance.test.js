// SPEC §19: indoor infestation, building status, securing any building,
// compromise, functions and delegated clearance.
import test from 'node:test';
import assert from 'node:assert/strict';
import { CONFIG } from '../src/config.js';
import { createGame } from '../src/sim/campaign.js';
import { createZombieState, serializeZombie, deserializeZombie, stepZombie } from '../src/sim/zombie/zombie.js';
import { W, N, centerOf, routeDistances, graph } from '../src/sim/zombie/graph.js';
import { tiles } from '../src/sim/zombie/city-layout.js';
import { spawnZombie } from '../src/sim/zombie/combat.js';
import { housing, stockCapacity } from '../src/sim/zombie/economy.js';
import { recomputeFog } from '../src/sim/zombie/fog.js';
import {
  buildingStatus, noise, refreshStatuses, secureBuildingEntrance, repairBarricade, damageBarricade, settlementFunctions
} from '../src/sim/zombie/clearance.js';
import { sweep } from './zombie-survival-sweep.js';

const cfg = CONFIG.zombie.survival, city = cfg.city, rules = city.clearance;
const start = (seed = 42) => createZombieState(seed, { campaign: 'survival' });
const stand = (unit, node) => Object.assign(unit, centerOf(node), { node });
const exterior = b => b.doors.filter(d => d.kind !== 'interior');
const inside = (z, id) => z.zombies.filter(a => a.hp > 0 && z.buildingAt[a.node % N] === id);
const roomOf = (b, node) => b.storeys.flatMap(l => l.rooms).find(r => tiles(r).includes(node));

// A cleared, vacated building with open entrances whose doors are not jammed.
function openBuilding(state, test = () => true) {
  const z = state.zombie;
  const b = z.city.buildings.find(b => b.claimable && b.id !== z.city.refugeId && test(b) &&
    exterior(b).every(d => d.state === 'open') && !z.survivors.some(g => g.buildingId === b.id));
  assert.ok(b, 'expected an open building');
  sweep(state, b.id, { vacate: true });
  return b;
}

function secureAll(state, b) {
  state.salvage += 100;
  for (const [i] of exterior(b).entries()) assert.ok(secureBuildingEntrance(state, b.id, i, cfg.secureSeconds).ok);
}

test('infestation tiers are seeded, sized and keep a first clearance within reach', () => {
  const tiers = { none: 0, isolated: 0, infested: 0, heavy: 0 };
  for (let seed = 1; seed <= 20; seed++) {
    const state = start(seed), z = state.zombie, refuge = z.city.buildings[z.city.refugeId - 1];
    const again = start(seed);
    assert.deepEqual(again.zombie.city.buildings.map(b => b.infestation), z.city.buildings.map(b => b.infestation));
    assert.equal(refuge.infestation, 'none');
    assert.equal(inside(z, refuge.id).length, 0);
    const dist = routeDistances(state, refuge.doors[0].node);
    const reach = b => Math.min(...exterior(b).map(d => dist[d.node]));
    const seen = new Set();
    for (const b of z.city.buildings.filter(b => b.claimable && b !== refuge).sort((a, b) => reach(a) - reach(b) || a.id - b.id)) {
      if (seen.has(b.archetype)) continue;
      seen.add(b.archetype);
      assert.ok(['none', 'isolated'].includes(b.infestation), `nearest ${b.archetype} is ${b.infestation}`);
    }
    for (const b of z.city.buildings.filter(b => b.claimable)) {
      tiers[b.infestation]++;
      const count = inside(z, b.id).length;
      if (b.infestation === 'heavy') assert.ok(b.w * b.h >= city.infestation.heavyArea);
      const extra = ['infested', 'heavy'].includes(b.infestation)
        ? Math.floor(b.storeys.slice(1).flatMap(l => l.rooms).length / city.infestation.roomsPerExtra) : 0;
      const max = (city.infestation.counts[b.infestation]?.[1] ?? 0) + extra;
      assert.ok(count <= max && (b.infestation === 'none' || count >= 1), `${b.infestation} holds ${count}`);
      for (const a of inside(z, b.id)) {
        assert.equal(a.home, b.id);
        assert.ok(a.dormant);
        const room = roomOf(b, a.node);
        assert.ok(room && !room.cutOff, 'indoor zombies stand in reachable rooms');
        assert.ok(a.node !== b.layout.stair && !b.doors.some(d => d.node === a.node));
      }
    }
    const shared = z.survivors.filter(g => inside(z, g.buildingId).length > 0);
    assert.ok(shared.length >= 1, `seed ${seed}: one survivor building also holds zombies`);
    for (const g of shared) {
      const room = roomOf(z.city.buildings[g.buildingId - 1], g.node);
      assert.ok(inside(z, g.buildingId).every(a => !tiles(room).includes(a.node)));
    }
  }
  for (const tier of Object.keys(tiers)) assert.ok(tiers[tier] > 0, `tier ${tier} appears`);
});

test('noise wakes only same-building sleepers within the radius; awake zombies leash home and sleep', () => {
  const state = start(), z = state.zombie;
  const b = z.city.buildings.find(b => inside(z, b.id).length >= 2);
  const [a, ...rest] = inside(z, b.id);
  const others = z.zombies.filter(o => o.home !== b.id);
  const far = rest.filter(o => Math.hypot(o.x - a.x, o.y - a.y) > rules.noiseRadius);
  const woken = noise(state, a.x, a.y, a.layer);
  assert.ok(woken >= 1);
  assert.ok(!a.dormant);
  assert.ok(far.every(o => o.dormant));
  assert.ok(others.every(o => o.dormant));
  // No chain: a second sleeper outside the radius stays asleep afterwards.
  stand(z.player, z.city.buildings[z.city.refugeId - 1].layout.stair);
  z.player.layer = 0;
  for (let t = 0; t < rules.leashSeconds + cfg.giveUpSeconds + 5; t += CONFIG.zombie.dt) stepZombie(state);
  assert.ok(a.dormant, 'the woken zombie sleeps again');
  assert.equal(z.buildingAt[a.node % N], b.id, 'and is back in its building');
});

test('status runs unexplored → infested → cleared → secured/habitable without leaking unseen zombies', () => {
  const state = start(), z = state.zombie;
  const b = z.city.buildings.find(b => b.claimable && b.id !== z.city.refugeId && inside(z, b.id).length > 0 &&
    exterior(b).every(d => d.state === 'open') && !z.survivors.some(g => g.buildingId === b.id));
  refreshStatuses(state);
  assert.equal(buildingStatus(state, b.id).status, 'unexplored');
  assert.match(buildingStatus(state, b.id).lines.join('|'), /Unexplored rooms remain \(\d+\)/);
  sweep(state, b.id);
  const infested = buildingStatus(state, b.id);
  assert.equal(infested.status, 'infested');
  assert.ok(infested.lines.includes('Hostile activity detected'));
  assert.ok(!infested.lines.some(l => /zombie/i.test(l)), 'no zombie counts or places');
  assert.equal(secureBuildingEntrance(state, b.id, 0, cfg.secureSeconds).reason, 'Clear the building first');
  for (const a of inside(z, b.id)) a.hp = 0;
  sweep(state, b.id);
  assert.equal(buildingStatus(state, b.id).status, 'cleared');
  assert.ok(buildingStatus(state, b.id).lines.includes('Building cleared'));
  // An unseen zombie walking into an open cleared building changes nothing.
  const room = b.layout.rooms.find(r => !r.cutOff);
  const node = tiles(room).find(t => graph(state).walk[t] && t !== b.layout.stair);
  z.fog.visible[node] = 0;
  const intruder = spawnZombie(state, { ...centerOf(node), exact: true, ambient: 'wanderer' });
  stand(intruder, node);
  refreshStatuses(state);
  assert.equal(buildingStatus(state, b.id).status, 'cleared');
  intruder.hp = 0;
  secureAll(state, b);
  assert.ok(['secured', 'habitable'].includes(buildingStatus(state, b.id).status));
  assert.ok(buildingStatus(state, b.id).entrances.every(e => e.secured && e.hp === rules.barricadeHp));
});

test('a zombie that notices someone inside breaks a barricade and compromises the building', () => {
  const state = start(), z = state.zombie;
  z.zombies = [];
  const b = openBuilding(state, b => exterior(b).length === 1);
  secureAll(state, b);
  const status = buildingStatus(state, b.id).status;
  assert.ok(['secured', 'habitable'].includes(status));
  const door = exterior(b)[0];
  // The player waits just inside the barricaded door, within hearing range.
  stand(z.player, door.node);
  z.player.layer = 0;
  const attacker = spawnZombie(state, { ...centerOf(door.outside), exact: true, ambient: 'wanderer' });
  stand(attacker, door.outside);
  const salvage = state.salvage;
  let hit = false;
  for (let i = 0; i < 2000 && door.state === 'barricaded'; i++) {
    stepZombie(state);
    hit ||= door.hp < door.maxHp;
  }
  assert.ok(hit, 'the barricade was worn');
  assert.equal(door.state, 'open');
  assert.ok(door.broken);
  for (let i = 0; i < 20; i++) stepZombie(state);
  assert.equal(buildingStatus(state, b.id).status, 'compromised');
  assert.match(z.survivalNotice.text, /compromised/);
  // The sweep was reset: only what the player has looked at since counts.
  assert.equal(b.cleared, false, 'the building must be swept again');
  assert.equal(state.salvage, salvage);
});

test('a zombie entering a secured building compromises it; re-clearing and re-securing restores it', () => {
  const state = start(), z = state.zombie;
  const b = openBuilding(state);
  secureAll(state, b);
  refreshStatuses(state);
  const node = tiles(b.layout.rooms.find(r => !r.cutOff)).find(t => graph(state).walk[t] && t !== b.layout.stair);
  const intruder = spawnZombie(state, { ...centerOf(node), exact: true, ambient: 'wanderer' });
  stand(intruder, node);
  refreshStatuses(state);
  assert.equal(buildingStatus(state, b.id).status, 'compromised');
  assert.ok(buildingStatus(state, b.id).lines.includes('Security lost — clear the building again'));
  intruder.hp = 0;
  sweep(state, b.id);
  assert.ok(['secured', 'habitable'].includes(buildingStatus(state, b.id).status));
});

test('repair restores a damaged barricade for its salvage cost', () => {
  const state = start(), z = state.zombie;
  const b = openBuilding(state);
  secureAll(state, b);
  const door = exterior(b)[0];
  assert.equal(repairBarricade(state, b.id, 0, 1).reason, 'Nothing to repair');
  damageBarricade(state, b, door, 50);
  assert.equal(door.hp, rules.barricadeHp - 50);
  const salvage = state.salvage;
  assert.deepEqual(repairBarricade(state, b.id, 0, rules.repairSeconds / 2), { ok: true, repaired: false, progress: rules.repairSeconds / 2 });
  assert.equal(door.hp, rules.barricadeHp - 50);
  assert.ok(repairBarricade(state, b.id, 0, rules.repairSeconds / 2).repaired);
  assert.equal(door.hp, rules.barricadeHp);
  assert.equal(state.salvage, salvage - rules.repairCost);
});

test('habitable buildings add their function and lose it when compromised', () => {
  // With fewer lots, the three intact buildings need not all be unoccupied
  // on a particular seed. Pick a city that can exercise all three rewards.
  const available = (z, types) => b => types.includes(b.archetype) && b.condition === 'intact' &&
    !z.survivors.some(g => g.buildingId === b.id);
  const functions = [['apartment'], ['warehouse', 'supermarket'], ['office', 'parking']];
  let state;
  for (let seed = 0; seed < 40; seed++) {
    const next = start(seed);
    if (functions.every(types => next.zombie.city.buildings.some(available(next.zombie, types)))) {
      state = next;
      break;
    }
  }
  assert.ok(state);
  const z = state.zombie;
  const apartment = openBuilding(state, available(z, functions[0]));
  const baseHousing = housing(state);
  secureAll(state, apartment);
  refreshStatuses(state);
  assert.equal(buildingStatus(state, apartment.id).status, 'habitable');
  const fn = buildingStatus(state, apartment.id).function;
  assert.equal(fn.kind, 'housing');
  assert.ok(fn.active && fn.value > 0);
  assert.equal(housing(state), baseHousing + fn.value);
  const node = tiles(apartment.layout.rooms.find(r => !r.cutOff)).find(t => graph(state).walk[t] && t !== apartment.layout.stair);
  stand(spawnZombie(state, { ...centerOf(node), exact: true, ambient: 'wanderer' }), node);
  refreshStatuses(state);
  assert.equal(housing(state), baseHousing);

  const storage = openBuilding(state, available(z, functions[1]));
  const baseStorage = stockCapacity(state);
  secureAll(state, storage);
  refreshStatuses(state);
  assert.equal(stockCapacity(state), baseStorage + buildingStatus(state, storage.id).function.value);

  const lookout = openBuilding(state, available(z, functions[2]));
  secureAll(state, lookout);
  refreshStatuses(state);
  assert.equal(settlementFunctions(state).lookouts.length, 1);
  z.fog.signature = null;
  recomputeFog(state);
  assert.ok(z.fog.sources.some(s => s.id === `lookout:${lookout.id}`));
});

test('soldiers sweep a building room by room with ordinary moves and combat', () => {
  const game = createGame({ stage: 'zombie', seed: 42, campaign: 'survival' });
  const { state } = game, z = state.zombie, api = game.api.zombie;
  // Establish the refuge so a soldier can be recruited.
  const group = z.survivors[0];
  Object.assign(group, centerOf(z.hq.entrances[0].node), { node: z.hq.entrances[0].node, state: 'following' });
  stepZombie(state);
  state.salvage += 200;
  for (const e of z.hq.entrances) secureBuildingEntrance(state, z.hq.candidateId, e.index, cfg.secureSeconds);
  assert.ok(z.hq.established || z.hq.entrances.every(e => e.secured));
  if (!z.hq.established) for (const e of z.hq.entrances) e.secured = true;
  z.hq.established = true;
  assert.ok(api.recruit().ok, 'recruit a soldier');
  const soldier = z.reserve[0];
  const out = z.hq.entrances[0].outside;
  const deployed = api.deploy([soldier.id], out % W, Math.floor(out / W));
  assert.ok(deployed.ok, deployed.reason);
  const dist = routeDistances(state, out);
  const target = z.city.buildings.filter(b => b.claimable && b.id !== z.hq.candidateId &&
    exterior(b).some(d => d.state === 'open' && Number.isFinite(dist[d.outside])))
    .sort((a, b) => Math.min(...exterior(a).map(d => dist[d.outside])) - Math.min(...exterior(b).map(d => dist[d.outside])))[0];
  const kills = z.killed ?? 0;
  const result = api.orderClearBuilding([soldier.id], target.id);
  assert.ok(result.ok, result.reason);
  assert.ok(result.stops >= 1);
  assert.equal(z.clearOrders.length, 1);
  const seenBefore = target.seen?.length ?? 0;
  for (let i = 0; i < 4000 && z.clearOrders.length; i++) stepZombie(state);
  assert.ok((target.seen?.length ?? 0) > seenBefore, 'the soldier saw inside');
  assert.ok((z.killed ?? 0) >= kills, 'no automatic outcome: kills only through combat');
});

test('save and load keep indoor zombies, statuses and barricades; nothing spawns indoors later', () => {
  const state = start(), z = state.zombie;
  const b = openBuilding(state);
  secureAll(state, b);
  damageBarricade(state, b, exterior(b)[0], 10);
  refreshStatuses(state);
  const homes = z.zombies.filter(a => a.home).length;
  const copy = deserializeZombie(serializeZombie(state));
  const saved = copy.zombie.city.buildings[b.id - 1];
  assert.deepEqual([saved.status, saved.cleared, saved.seen.length], [b.status, b.cleared, b.seen.length]);
  assert.equal(exterior(saved)[0].hp, rules.barricadeHp - 10);
  assert.deepEqual(copy.zombie.zombies.filter(a => a.home).map(a => [a.id, a.home, a.homeNode, !!a.dormant]),
    z.zombies.filter(a => a.home).map(a => [a.id, a.home, a.homeNode, !!a.dormant]));
  for (let i = 0; i < 1200; i++) stepZombie(copy);
  assert.ok(copy.zombie.zombies.filter(a => a.home).length <= homes);
});
