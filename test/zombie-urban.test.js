// Urban wasteland maps (DESIGN_DECISIONS 2026-12-21, E).
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { CONFIG } from '../src/config.js';
import { createZombieState, serializeZombie, deserializeZombie } from '../src/sim/zombie/zombie.js';
import { encodeRubble } from '../src/sim/zombie/terrain.js';
import { flow } from '../src/sim/zombie/graph.js';
import { ZOMBIE_MAP } from '../src/data/zombie/map.js';
import { wreckAt, clearPayout } from '../src/sim/zombie/urban.js';
import { stepWork } from '../src/sim/zombie/work.js';

const fingerprint = st => createHash('sha256').update(encodeRubble(st) + JSON.stringify(st.zombie.sites.map(s => [s.x, s.y, s.variant]))).digest('hex').slice(0, 16);

test('urban: the classic generator is byte-identical for existing seeds', () => {
  // Captured from the generator before stage E (2026-12-22).
  const expected = { 1: '6e0fbd19ce3da399', 42: '3b0a02632ee49419', 777: 'b563719a8c7fa170', 123456: '5c04f44b1e0afacc', 3735928559: 'c3863d45e6ffc9fe' };
  for (const [seed, hash] of Object.entries(expected)) {
    const st = createZombieState(9, { settlementSeed: Number(seed), mapStyle: 'classic' });
    assert.equal(fingerprint(st), hash, `seed ${seed}`);
    assert.equal(st.zombie.mapStyle, undefined); assert.equal(st.zombie.roads, undefined);
  }
});

test('urban: generation is deterministic, settles and keeps every entry reachable across 20 seeds', () => {
  for (let i = 1; i <= 20; i++) {
    const seed = i * 7919, a = createZombieState(9, { settlementSeed: seed }), b = createZombieState(9, { settlementSeed: seed });
    assert.equal(a.zombie.mapStyle, 'urban');
    assert.deepEqual([...a.zombie.roads], [...b.zombie.roads]); assert.deepEqual([...a.zombie.wrecks], [...b.zombie.wrecks]);
    assert.equal(encodeRubble(a), encodeRubble(b));
    const types = a.zombie.structures.map(s => s.type);
    assert.ok(types.includes('house') && types.includes('farm'), `seed ${seed} places the starting settlement`);
    const f = flow(a);
    for (const e of ZOMBIE_MAP.entries) assert.ok(Number.isFinite(f.dist[e.y * 64 + e.x]), `seed ${seed}: ${e.name} reaches the keep`);
    assert.ok(a.zombie.wrecks.some(Boolean) && a.zombie.roads.some(Boolean));
    for (let t = 0; t < a.zombie.wrecks.length; t++) if (a.zombie.wrecks[t]) assert.equal(a.zombie.rubble[t], 1, 'a wreck is a rubble tile');
  }
});

test('urban: the road layer and wrecks round-trip through save and checkpoint; corrupt layers are refused', () => {
  const st = createZombieState(9, { settlementSeed: 4242 }), text = serializeZombie(st), back = deserializeZombie(text);
  assert.deepEqual([...back.zombie.roads], [...st.zombie.roads]);
  assert.deepEqual([...back.zombie.wrecks], [...st.zombie.wrecks]);
  assert.deepEqual([...back.zombie.checkpoint ? deserializeZombie(serializeZombie(back)).zombie.roads : back.zombie.roads], [...st.zombie.roads]);
  const bad = JSON.parse(text); bad.state.zombie.roads = bad.state.zombie.roads.replace(/^./, '9');
  assert.throws(() => deserializeZombie(JSON.stringify(bad)));
  const stray = JSON.parse(text); delete stray.state.zombie.mapStyle;
  assert.throws(() => deserializeZombie(JSON.stringify(stray)), /map style/);
  const classic = createZombieState(9, { settlementSeed: 4242, mapStyle: 'classic' });
  assert.equal(deserializeZombie(serializeZombie(classic)).zombie.roads, undefined, 'a classic save gets no road layer');
});

test('urban: clearing a wreck tile pays its wreck scrap only, once, and the wreck is gone', () => {
  const st = createZombieState(9, { settlementSeed: 4242 }), z = st.zombie;
  const tile = z.wrecks.findIndex(Boolean), wreck = wreckAt(st, tile), scrap = CONFIG.zombie.urban.wrecks[wreck.kind].scrap;
  assert.equal(clearPayout(st, tile), scrap);
  z.fog.explored.fill(1);
  const c = z.civilians[0];
  Object.assign(c, { job: 'clear', site: null, x: tile % 64 + .5, y: Math.floor(tile / 64) + 1.5, layer: 0, sheltered: false });
  z.clearance = { [tile]: .999 };
  c.work = { load: 0, state: 'working', target: { kind: 'clear', tile, spot: tile + 64 }, path: null, safeFor: 0, gather: 0 };
  for (let i = 0; i < 5 && z.rubble[tile]; i++) stepWork(st, CONFIG.zombie.dt, { zombies: [] });
  assert.equal(z.rubble[tile], 0); assert.equal(z.wrecks[tile], 0);
  assert.equal(c.work.load, scrap, 'wreck scrap instead of rubble scrap, never both');
  assert.equal(clearPayout(st, tile), CONFIG.zombie.rubbleSalvage);
});
