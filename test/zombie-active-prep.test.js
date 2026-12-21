// Active preparation, tactical pausing, physical deployment, fog in running
// time only, civilian control, rectangle clearance, rubble-assisted ramps and
// elevated salvage buildings (SPEC §16.31, §16.32).
import test from 'node:test';
import assert from 'node:assert/strict';
import { CONFIG, SIM_DT } from '../src/config.js';
import { createGame } from '../src/sim/campaign.js';
import { createZombieState, serializeZombie, deserializeZombie } from '../src/sim/zombie/zombie.js';
import { graph, route, N, W } from '../src/sim/zombie/graph.js';
import { setRubbleTile, clearRubbleTile, isRubble } from '../src/sim/zombie/terrain.js';
import { damageBuilding } from '../src/sim/zombie/buildings.js';
import { destroyPiece } from '../src/sim/zombie/combat.js';
import { startPrepWork } from '../src/sim/zombie/work.js';
import { zombieGame, place, line, tile, built } from './zombie-helpers.js';

const R = CONFIG.zombie;
const ok = r => assert.equal(r?.ok, true, r?.reason);
const living = g => g.z.civilians.filter(c => c.alive !== false);
// A real campaign map: rubble, salvage sites and their buildings.
function campaign(seed = 123, settlementSeed = 42, { instant = false } = {}) {
  const game = createGame({ stage: 'zombie', seed, settlementSeed });
  const g = { game, api: game.api.zombie, get state() { return game.state; }, get z() { return game.state.zombie; } };
  if (!instant && g.z.reserve.length) ok(g.api.deploy(g.z.reserve.map(a => a.id), 31, 33));
  return g;
}
const explored = g => g.z.fog.explored.reduce((n, v) => n + v, 0);

test('active prep: a visible countdown runs only in running time and starts the siege at zero', () => {
  const g = zombieGame();
  assert.equal(g.z.prepRemaining, R.prep.seconds);
  ok(g.api.prepTick(1));
  assert.ok(Math.abs(g.z.prepRemaining - (R.prep.seconds - 1)) < 1e-6);
  assert.equal(g.state.phase, 'prep');
  const result = g.api.prepTick(R.prep.seconds);
  assert.equal(result.started, true);
  assert.equal(g.state.phase, 'siege', 'the siege starts by itself');
});

test('active prep: speed multiplies running time and early Start Siege still works', () => {
  const g = zombieGame();
  assert.equal(g.api.setSpeed(0), false, 'speed 0 is not a preparation pause');
  assert.equal(g.api.setSpeed(4), true);
  ok(g.api.prepTick(1));
  assert.ok(Math.abs(g.z.prepRemaining - (R.prep.seconds - 4)) < 1e-6);
  ok(g.api.startSiege());
  assert.equal(g.state.phase, 'siege');
});

test('finish preparation: chunked fast-forward matches the natural countdown on a campaign map', () => {
  const natural = campaign(), fast = campaign();
  for (const g of [natural, fast]) {
    const a = g.z.archers[0];
    ok(g.api.post(a.id, 31, 44, 0));
    const k = g.z.keep;
    setRubbleTile(g.state, k.x - 2, k.y + 1, true);
    g.z.fog.explored[(k.y + 1) * W + k.x - 2] = 1;
    ok(g.api.designateClearance({ mode: 'tile', from: { x: k.x - 2, y: k.y + 1 }, to: { x: k.x - 2, y: k.y + 1 } }));
  }
  const total = Math.round(natural.z.prepRemaining / SIM_DT);
  const first = fast.api.finishPreparation({ maxTicks: 7 });
  assert.equal(first.ok, true); assert.equal(first.done, false);
  assert.equal(first.ran, 7); assert.equal(first.remainingTicks, total - 7);
  assert.equal(fast.api.finishPreparation({ maxTicks: 7 }).ran, 0, 'a repeated request cannot advance the active operation');
  const held = fast.z.prepRemaining;
  assert.equal(fast.api.prepTick(1).ran, 0, 'natural countdown cannot run during a chunked finish');
  assert.equal(fast.z.prepRemaining, held);
  let result = first, ran = first.ran;
  while (!result.done) { result = fast.api.finishPreparation({ maxTicks: 137, continuation: result.continuation }); ran += result.ran; }
  assert.equal(ran, total); assert.equal(result.started, true);
  assert.equal(result.remainingTicks, 0); assert.equal(result.phase, 'siege');
  assert.ok(result.summary);
  const countdown = natural.api.prepTick(R.prep.seconds);
  assert.equal(countdown.started, true);
  assert.deepEqual(fast.state, natural.state, 'all simulation and siege-start state agrees');
  assert.equal(fast.api.finishPreparation({ maxTicks: 1 }).started, false, 'the siege cannot start twice');
});

test('finish preparation: readiness refusal simulates nothing', () => {
  const g = zombieGame();
  for (const [x0, y0, x1, y1] of [[27, 27, 35, 27], [35, 28, 35, 35], [34, 35, 27, 35], [27, 34, 27, 28]]) line(g, 'wall', x0, y0, x1, y1);
  assert.equal(g.api.readiness().ok, false);
  const before = structuredClone(g.state);
  const result = g.api.finishPreparation({ maxTicks: 100 });
  assert.equal(result.ok, false); assert.equal(result.ran, 0);
  assert.deepEqual(g.state, before);
});

test('finish preparation: ignores manual and automatic pauses and does not multiply speed', () => {
  const g = zombieGame();
  g.api.pause(); g.api.setAutoPause(['menu', 'dialog']); g.api.setSpeed(4);
  const before = g.z.prepRemaining;
  const first = g.api.finishPreparation({ maxTicks: 5 });
  assert.equal(first.ran, 5);
  assert.ok(Math.abs(g.z.prepRemaining - (before - 5 * SIM_DT)) < 1e-6);
  assert.equal(g.api.pauseState().manual, true, 'the saved preference stays intact during preparation');
  let result = first;
  while (!result.done) result = g.api.finishPreparation({ maxTicks: 500, continuation: result.continuation });
  assert.equal(result.started, true); assert.equal(g.state.phase, 'siege');
  assert.equal(g.api.pauseState().paused, false, 'normal siege start clears pause reasons');
});

test('tactical pause: any reason holds everything, reasons are independent, and paused time is never caught up', () => {
  const g = zombieGame();
  ok(g.api.prepTick(1));
  const before = structuredClone({ civilians: g.z.civilians.map(c => [c.x, c.y]), remaining: g.z.prepRemaining, clearance: g.z.workTotals });
  g.api.setAutoPause(['menu']);
  assert.equal(g.api.pauseState().paused, true);
  assert.equal(g.api.pauseState().label, 'Menu open');
  const held = g.api.prepTick(30);
  assert.equal(held.ran, 0);
  assert.deepEqual(g.z.civilians.map(c => [c.x, c.y]), before.civilians, 'nobody moves while paused');
  assert.equal(g.z.prepRemaining, before.remaining, 'the countdown is held');
  assert.equal(g.api.pause(), true);
  g.api.setAutoPause([]);
  assert.equal(g.api.pauseState().paused, true, 'closing the menu never resumes a manual pause');
  assert.equal(g.api.pauseState().label, 'Paused');
  g.api.setAutoPause(['menu', 'dialog']);
  assert.equal(g.api.pauseState().label, 'Paused', 'a manual pause is what the player is told');
  assert.equal(g.api.pause(), true);
  assert.equal(g.api.pauseState().manual, false);
  g.api.setAutoPause([]);
  assert.equal(g.api.pauseState().paused, false);
  ok(g.api.prepTick(SIM_DT));
  assert.ok(Math.abs(g.z.prepRemaining - (before.remaining - SIM_DT)) < 1e-6, 'one tick, no burst after a long pause');
});

test('tactical pause: commands still work while paused and take effect on resume', () => {
  const g = campaign();
  g.api.pause();
  const a = g.z.archers[0], from = { x: a.x, y: a.y };
  ok(g.api.post(a.id, 31, 37, 0));
  g.api.prepTick(5);
  assert.deepEqual({ x: a.x, y: a.y }, from, 'the order waits for the clock');
  g.api.pause();
  for (let i = 0; i < 60 && (Math.floor(a.x) !== 31 || Math.floor(a.y) !== 37); i++) g.api.prepTick(.5);
  assert.deepEqual([Math.floor(a.x), Math.floor(a.y)], [31, 37], 'the soldier walked there once time ran');
});

test('deployment: soldiers walk to posts through the friendly graph and never teleport', () => {
  const g = campaign();
  const a = g.z.archers[0], start = { x: a.x, y: a.y };
  ok(g.api.post(a.id, 31, 38, 0));
  assert.deepEqual({ x: a.x, y: a.y }, start, 'no instant move');
  assert.ok(a.route?.length > 0, 'a walking route is planned');
  let last = { x: a.x, y: a.y }, maxStep = 0;
  for (let i = 0; i < 400 && a.route; i++) { g.api.prepTick(SIM_DT); maxStep = Math.max(maxStep, Math.hypot(a.x - last.x, a.y - last.y)); last = { x: a.x, y: a.y }; }
  assert.deepEqual([Math.floor(a.x), Math.floor(a.y)], [31, 38]);
  assert.ok(maxStep < .2, `continuous movement (largest step ${maxStep})`);
  // A disconnected deck is refused rather than reached.
  clearRubbleTile(g.state, 10, 10); place(g, 'wall', 10, 10);
  assert.equal(g.api.post(g.z.archers[1].id, 10, 10, 1).ok, false);
});

test('fog: orders, construction and demolition never reveal; running time does', () => {
  const g = campaign();
  const before = explored(g);
  const a = g.z.archers[0];
  ok(g.api.post(a.id, 31, 44, 0));
  assert.equal(explored(g), before, 'an order reveals nothing');
  const wall = g.api.place('wall', 36, 36);
  if (wall.ok) ok(g.api.demolish(36, 36));
  assert.equal(explored(g), before, 'build and demolish reveal nothing');
  for (let i = 0; i < 40; i++) g.api.prepTick(.5);
  assert.ok(explored(g) > before, 'walking in running time explores');
  const seen = explored(g);
  g.api.pause();
  ok(g.api.post(a.id, 31, 50, 0));
  g.api.prepTick(10);
  assert.equal(explored(g), seen, 'nothing is explored while paused');
  // A load restores exploration exactly; it never reveals around new positions.
  const text = g.api.saveZombie(), copy = createGame({ stage: 'zombie', seed: 123 });
  ok(copy.api.zombie.loadZombie(text));
  assert.equal(copy.state.zombie.fog.explored.reduce((n, v) => n + v, 0), seen);
});

test('clearance: rectangles select explored rubble only, report yield, and cancel as rectangles', () => {
  const g = campaign();
  g.z.fog.explored.fill(0);
  for (let y = 30; y < 33; y++) for (let x = 20; x < 24; x++) { setRubbleTile(g.state, x, y, true); if (x < 22) g.z.fog.explored[y * W + x] = 1; }
  const rect = { mode: 'rect', from: { x: 20, y: 30 }, to: { x: 23, y: 32 } };
  const preview = g.api.previewClearance(rect);
  assert.equal(preview.tiles.length, 6, 'only the explored half');
  assert.equal(preview.yield, 6 * R.rubbleSalvage);
  ok(g.api.designateClearance(rect));
  assert.equal(Object.keys(g.z.clearance).length, 6);
  assert.equal(g.api.previewClearance(rect).fresh, 0, 'already designated tiles are not new');
  ok(g.api.cancelClearance({ mode: 'rect', from: { x: 20, y: 30 }, to: { x: 20, y: 32 } }));
  assert.equal(Object.keys(g.z.clearance).length, 3);
});

test('clearance: preparation workers clear designated rubble and deliver its salvage', () => {
  const g = campaign();
  const before = g.state.salvage;
  const k = g.z.keep;
  setRubbleTile(g.state, k.x - 2, k.y + 1, true); g.z.fog.explored[(k.y + 1) * W + k.x - 2] = 1;
  ok(g.api.designateClearance({ mode: 'tile', from: { x: k.x - 2, y: k.y + 1 }, to: { x: k.x - 2, y: k.y + 1 } }));
  for (let i = 0; i < 120 && isRubble(g.state, k.x - 2, k.y + 1); i++) g.api.prepTick(1);
  assert.equal(isRubble(g.state, k.x - 2, k.y + 1), false, 'cleared during preparation');
  for (let i = 0; i < 60 && g.state.salvage < before + R.rubbleSalvage; i++) g.api.prepTick(1);
  assert.ok(g.state.salvage >= before + R.rubbleSalvage, 'its salvage was delivered');
});

test('civilians: info is complete and manual orders move, pin and release a civilian', () => {
  const g = campaign();
  g.api.prepTick(SIM_DT);
  const people = g.api.civilians();
  assert.equal(people.length, living(g).length);
  const info = people[0];
  for (const key of ['id', 'name', 'health', 'occupation', 'task', 'status', 'destination', 'carried', 'capacity']) assert.ok(key in info, key);
  const k = g.z.keep, target = { x: k.x + 1, y: k.y + k.h + 3 };
  ok(g.api.orderCivilian(info.id, { kind: 'move', ...target, layer: 0 }));
  assert.equal(g.api.civilianInfo(info.id).manual, true);
  const c = g.z.civilians.find(p => p.id === info.id);
  for (let i = 0; i < 80 && (Math.floor(c.x) !== target.x || Math.floor(c.y) !== target.y); i++) g.api.prepTick(.5);
  assert.deepEqual([Math.floor(c.x), Math.floor(c.y)], [target.x, target.y], 'walked to the ordered tile');
  g.api.prepTick(5);
  assert.deepEqual([Math.floor(c.x), Math.floor(c.y)], [target.x, target.y], 'holds there');
  ok(g.api.orderCivilian(info.id, { kind: 'auto' }));
  assert.equal(g.api.civilianInfo(info.id).manual, false);
  assert.equal(g.api.orderCivilian(info.id, { kind: 'move', x: -1, y: 0, layer: 0 }).ok, false, 'invalid targets are refused');
});

test('civilians: redirecting a carrier keeps its load, and orders survive a save', () => {
  const g = campaign();
  g.api.prepTick(SIM_DT);
  const c = living(g).find(p => p.work);
  c.work.load = 4;
  const total = g.state.salvage;
  const k = g.z.keep;
  ok(g.api.orderCivilian(c.id, { kind: 'move', x: k.x + 1, y: k.y + k.h + 3, layer: 0 }));
  assert.equal(g.api.civilianInfo(c.id).carried, 4, 'nothing dropped or duplicated');
  assert.equal(g.state.salvage, total);
  const copy = createGame({ stage: 'zombie', seed: 123 });
  ok(copy.api.zombie.loadZombie(g.api.saveZombie()));
  const again = copy.state.zombie.civilians.find(p => p.id === c.id);
  assert.equal(again.order?.kind, 'move');
  assert.equal((again.work?.load ?? 0) + (again.carry ?? 0), 4, 'v11 resumes the original carried-load split');
  ok(copy.api.zombie.orderCivilian(c.id, { kind: 'shelter' }));
  assert.equal(copy.api.zombie.civilianInfo(c.id).task, 'Ordered: shelter');
});

test('civilians: an undiscovered site cannot be ordered or staffed', () => {
  const g = campaign();
  g.api.prepTick(SIM_DT);
  const hidden = g.z.sites.find(s => !s.discovered);
  assert.ok(hidden, 'fixture has an undiscovered site');
  assert.equal(g.api.orderCivilian(living(g)[0].id, { kind: 'salvage', site: hidden.id }).ok, false);
});

test('ramps: rubble adds effective height to corpse piles but never ramps alone', () => {
  const g = zombieGame();
  line(g, 'wall', 20, 20, 24, 20);
  const x = 22, y = 21, t = tile(x, y);
  setRubbleTile(g.state, x, y, true);
  assert.equal(g.api.pileAt(x, y).height, 0, 'rubble alone adds nothing');
  g.z.corpses[t] = R.rampAt - R.rubbleRampHeight;
  g.z.rampRevision++;
  const withRubble = g.api.pileAt(x, y);
  assert.equal(withRubble.rubble, R.rubbleRampHeight);
  assert.ok(withRubble.height >= R.rampAt - 1e-9, 'nine bodies on rubble reach a standard ramp');
  clearRubbleTile(g.state, x, y);
  assert.ok(g.api.pileAt(x, y).height < R.rampAt, 'clearing the rubble removes its contribution');
  assert.equal(g.z.corpses[t], R.rampAt - R.rubbleRampHeight, 'rubble is never counted as corpse mass');
});

test('ramps: a high wall needs 17 bodies over rubble and 22 without', () => {
  const g = zombieGame();
  g.state.siegeIndex = 4; g.z.survived = 3;
  line(g, 'highwall', 20, 20, 24, 20);
  const x = 22, y = 21, t = tile(x, y);
  g.z.corpses[t] = R.rampAtHigh - R.rubbleRampHeight; g.z.rampRevision++;
  assert.ok(g.api.pileAt(x, y).height < R.rampAtHigh);
  setRubbleTile(g.state, x, y, true);
  assert.ok(g.api.pileAt(x, y).height >= R.rampAtHigh - 1e-9);
});

test('salvage buildings: non-scrapyard sites carry a 3×3 roof at the configured height', () => {
  const state = createZombieState(123, { settlementSeed: 42 }), z = state.zombie, nav = graph(state);
  let checked = 0;
  for (const site of z.sites) {
    const pieces = z.structures.filter(s => s.type === 'salvagebuilding' && s.site === site.id);
    if (site.variant === 'scrapyard') { assert.equal(pieces.length, 0); assert.equal(site.building ?? null, null); continue; }
    if (site.building == null) continue;
    checked++;
    const spec = R.sites.buildings[site.variant];
    assert.equal(pieces.length, 9);
    assert.ok(pieces.every(p => p.high === (spec.height === 'high') && p.hp === spec.hp && p.building === site.building));
    for (const p of pieces) {
      const t = p.y * W + p.x;
      assert.ok(!nav.walk[t], 'the ground under a building is solid');
      assert.ok(nav.decks[t], 'its roof is a deck');
      assert.equal(nav.deckHeight[t], spec.height === 'high' ? R.highWallHeight : R.wallHeight);
    }
  }
  assert.ok(checked > 0, 'the fixture has at least one building');
});

test('salvage buildings: roofs connect to matching walls, cannot be demolished and collapse cleanly', () => {
  const g = campaign();
  const site = g.z.sites.find(s => s.building != null && !R.sites.buildings[s.variant].height.startsWith('h'));
  assert.ok(site, 'fixture has a standard-roof building');
  site.discovered = true;
  const roof = g.z.structures.filter(s => s.building === site.building);
  assert.equal(g.api.demolish(roof[0].x, roof[0].y).ok, false, 'salvage buildings cannot be demolished');
  // A wall against the west side joins the roof at the same height.
  for (let y = site.y; y < site.y + 3; y++) for (const x of [site.x - 1]) { clearRubbleTile(g.state, x, y); }
  const wall = g.api.place('wall', site.x - 1, site.y + 1);
  ok(wall);
  const nav = graph(g.state), from = N + (site.y + 1) * W + site.x - 1, to = N + (site.y + 1) * W + site.x;
  assert.ok(route(g.state, from, [to]), 'wall top walks onto the roof');
  // Collapse: the roof deck goes; reserve and site remain.
  const reserve = site.reserve;
  damageBuilding(g.state, roof[0], roof[0].hp);
  destroyPiece(g.state, roof[0]);
  const after = graph(g.state);
  assert.ok(roof.every(p => p.destroyed && p.hp === 0));
  assert.ok(!after.decks[site.y * W + site.x], 'no roof deck after collapse');
  assert.equal(site.reserve, reserve, 'collapse never takes the reserve');
  assert.ok(nav !== after, 'navigation was rebuilt');
});

test('salvage buildings: saves round-trip exactly and v8 saves gain buildings from their sites', () => {
  const state = createZombieState(123, { settlementSeed: 42 }), text = serializeZombie(state);
  assert.equal(JSON.parse(text).version, 12);
  assert.equal(serializeZombie(deserializeZombie(text)), text);
  const old = JSON.parse(text); old.version = 8;
  old.state.zombie.structures = old.state.zombie.structures.filter(s => s.type !== 'salvagebuilding');
  for (const site of old.state.zombie.sites) delete site.building;
  delete old.state.zombie.prepRemaining;
  const migrated = deserializeZombie(JSON.stringify(old));
  assert.equal(migrated.zombie.prepRemaining, R.prep.seconds);
  assert.equal(migrated.zombie.structures.filter(s => s.type === 'salvagebuilding').length, state.zombie.structures.filter(s => s.type === 'salvagebuilding').length);
  assert.deepEqual(built(migrated.zombie.structures).map(s => s.id), built(state.zombie.structures).map(s => s.id));
  const bad = JSON.parse(text); bad.state.zombie.structures.find(s => s.type === 'salvagebuilding').high = 'yes';
  assert.throws(() => deserializeZombie(JSON.stringify(bad)));
});

test('loading repairs a civilian inside solid geometry but preserves a sheltered civilian', () => {
  const state = createZombieState(123, { settlementSeed: 42 });
  startPrepWork(state);
  const nav = graph(state);
  const piece = state.zombie.structures.find(s => !nav.walk[s.y * W + s.x] &&
    [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => nav.walk[(s.y + dy) * W + s.x + dx]));
  assert.ok(piece);
  const saved = JSON.parse(serializeZombie(state));
  const [moving, sheltered] = saved.state.zombie.civilians;
  for (const [record, indoors] of [[moving, false], [sheltered, true]]) {
    Object.assign(record.scentRuntime, { x: piece.x + .5, y: piece.y + .5, layer: 0, node: piece.y * W + piece.x, sheltered: indoors });
  }
  const loaded = deserializeZombie(JSON.stringify(saved));
  const repaired = loaded.zombie.civilians.find(c => c.id === moving.id);
  const retained = loaded.zombie.civilians.find(c => c.id === sheltered.id);
  assert.ok(nav.walk[repaired.node]);
  assert.equal(repaired.work.path, null);
  assert.equal(repaired.work.index, 1);
  assert.equal(repaired.work.revision, '');
  assert.deepEqual([retained.x, retained.y, retained.node], [piece.x + .5, piece.y + .5, piece.y * W + piece.x]);
});

test('standalone roof stairs preserve rubble, connect both ways and survive save and collapse', () => {
  for (const high of [false, true]) {
    let fixture;
    for (let seed = 1; seed <= 20 && !fixture; seed++) {
      const g = campaign(123, seed);
      g.state.siegeIndex = 5; g.z.survived = 4;
      g.z.fog.explored.fill(1);
      for (const site of g.z.sites.filter(s => s.building != null && (R.sites.buildings[s.variant].height === 'high') === high)) {
        for (const [dx, dy, dir] of [[-1,0,'w'],[1,0,'e'],[0,-1,'n'],[0,1,'s']]) {
          const x=site.x+1+dx*2, y=site.y+1+dy*2, type=high?'highstairs':'stairs';
          if (g.api.preview(type,x,y,{dir}).ok) { fixture={g,site,x,y,dir,type}; break; }
        }
        if (fixture) break;
      }
    }
    assert.ok(fixture, 'a suitable roof and entrance exist');
    const {g,site,x,y,dir,type}=fixture, [dx,dy]={n:[0,-1],e:[1,0],s:[0,1],w:[-1,0]}[dir];
    setRubbleTile(g.state,x,y,true);
    const designation={mode:'tile',from:{x,y}};
    assert.deepEqual(g.api.designateClearance(designation).tiles,[tile(x,y)]);
    const preview=g.api.preview(type,x,y,{dir});
    ok(preview); assert.equal(preview.cost,g.api.price(type));
    assert.equal(g.api.preview(high?'stairs':'highstairs',x,y,{dir}).ok,false);
    assert.equal(g.api.preview(type,x,y,{dir:dir==='n'?'s':'n'}).ok,false);
    const placed=g.api.place(type,x,y,{dir}); ok(placed);
    assert.equal(placed.cost,preview.cost);
    assert.ok(isRubble(g.state,x,y));
    assert.equal(g.z.clearance[tile(x,y)],undefined);
    assert.deepEqual(g.api.previewClearance(designation).tiles,[]);
    const ground=tile(x+dx,y+dy), stair=N+tile(x,y), roof=N+tile(x-dx,y-dy);
    assert.ok(route(g.state,ground,[roof])); assert.ok(route(g.state,roof,[ground]));
    const copy=deserializeZombie(serializeZombie(g.state));
    assert.equal(copy.zombie.structures.find(s=>s.id===placed.id).dir,dir);
    assert.ok(route(copy,ground,[roof]));
    const roofPiece=g.z.structures.find(s=>s.building===site.building);
    damageBuilding(g.state,roofPiece,roofPiece.hp); destroyPiece(g.state,roofPiece);
    assert.ok(graph(g.state).decks[tile(x,y)]);
    assert.equal(graph(g.state).decks[roof-N],null);
    assert.ok(route(g.state,ground,[stair]));
    ok(g.api.demolish(x,y));
    assert.ok(isRubble(g.state,x,y));
  }
});
