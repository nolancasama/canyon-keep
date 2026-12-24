import test from 'node:test';
import assert from 'node:assert/strict';
import { createGame } from '../src/sim/campaign.js';
import { CONFIG } from '../src/config.js';
import { population, militaryPopulation } from '../src/sim/zombie/economy.js';
import { place, line, zombie, legacySave } from './zombie-helpers.js';

const fresh = () => {
  const game = createGame({stage:'zombie', seed:123});
  return {game, api:game.api.zombie, get state(){return game.state;}, get z(){return game.state.zombie;}};
};
const ok = r => { assert.equal(r.ok,true,r.reason); return r; };
const ids = g => g.z.reserve.map(a=>a.id);
const win = g => { g.z.schedule=[]; g.z.spawnIndex=0; g.z.totalZombies=g.z.spawned; for(const u of g.z.zombies) u.hp=0; g.api.step(.1); assert.equal(g.state.phase,'live'); assert.equal(g.z.horde.active,false); };

test('reserve: campaign and fresh sandbox start with twelve unlocated soldiers', () => {
  const g=fresh();
  assert.equal(g.z.reserve.length,CONFIG.zombie.startingArchers); assert.equal(g.z.archers.length,0);
  for(const a of g.z.reserve) for(const key of ['x','y','node','layer','post','route','fallback','climb','_moveTo']) assert.equal(Object.hasOwn(a,key),false,key);
  ok(g.api.debugEnter()); ok(g.api.debugReset());
  assert.equal(g.z.reserve.length,12); assert.equal(g.z.archers.length,0);
});

test('reserve: recruitment pays normally and population is independent of deployment', () => {
  const g=fresh(), pop=population(g.state), salvage=g.state.salvage, food=g.z.keep.food;
  ok(g.api.dismiss(ids(g).slice(0,2)));
  const r=ok(g.api.recruit(2));
  assert.equal(r.cost,2*CONFIG.zombie.recruitCost); assert.equal(g.state.salvage,salvage-r.cost);
  assert.equal(g.z.keep.food,food-r.food); assert.equal(population(g.state),pop);
  assert.ok(r.ids.every(id=>g.z.reserve.some(a=>a.id===id)));
  assert.equal(militaryPopulation(g.state),12); assert.match(g.api.recruit().reason,/Military capacity/);
  ok(g.api.deploy(r.ids,31,33)); assert.equal(population(g.state),pop);
});

test('reserve: preview is pure, click deploys in selection order and return preserves identity', () => {
  const g=fresh(), selected=ids(g).slice(0,3), before=structuredClone(g.state);
  const p=ok(g.api.previewDeploy(selected,31,33)); assert.deepEqual(g.state,before);
  const r=ok(g.api.deploy(selected,31,33)); assert.deepEqual(r,p); assert.deepEqual(r.deployed,selected);
  assert.equal(new Set(r.cells.map(c=>c.node)).size,3);
  const a=g.z.archers.find(u=>u.id===selected[0]); a.hp--; a.xp=7;
  const pop=population(g.state), persistent=[a.id,a.hp,a.kind,a.xp];
  // Return walks to the keep door (SPEC §16.46): still deployed until it arrives.
  const order=ok(g.api.returnToReserve([a.id])); assert.deepEqual(order.returning,[a.id]);
  assert.equal(a.returning,true); assert.equal(g.z.reserve.some(u=>u.id===a.id),false);
  for(let i=0;i<600&&!g.z.reserve.some(u=>u.id===a.id);i++) g.api.step(1/60);
  const returned=g.z.reserve.find(u=>u.id===a.id);
  assert.deepEqual([returned.id,returned.hp,returned.kind,returned.xp],persistent); assert.equal(population(g.state),pop);
  for(const key of ['x','y','node','layer','post','route','fallback','climb','_moveTo']) assert.equal(Object.hasOwn(returned,key),false,key);
  assert.equal(g.api.deploy([99999],31,33).reason,'Choose reserve soldiers');
  assert.equal(g.api.deploy([returned.id],-1,-1).ok,false);
});

test('reserve: wall drag spreads, skips occupied cells and deploys a partial fit', () => {
  const g=fresh(); place(g,'stairs',25,24); line(g,'wall',26,24,30,24);
  const selected=ids(g); const first=ok(g.api.deploy([selected[0]],28,24,28,24,1));
  const result=ok(g.api.deploy(selected.slice(1,8),26,24,30,24,1));
  assert.ok(result.deployed.length>0); assert.ok(result.remaining.length>0);
  assert.ok(result.cells.every(c=>c.node!==first.cells[0].node));
  assert.deepEqual(result.deployed,selected.slice(1,1+result.deployed.length));
  assert.ok(result.remaining.every(id=>g.z.reserve.some(a=>a.id===id)));
});

test('reserve: active hordes permit transfers, reserves defend from the keep and reports count deployed soldiers', () => {
  const g=fresh(), selected=ids(g), deployed=selected[0]; ok(g.api.deploy([deployed],31,33));
  ok(g.api.startSiege());
  ok(g.api.deploy([selected[1]],32,33));
  ok(g.api.returnToReserve([selected[1]]));
  for(let i=0;i<300&&!g.z.reserve.some(a=>a.id===selected[1]);i++) g.api.step(1/60);
  const roster=g.z.reserve.map(a=>[a.id,a.hp,a.kind]);
  assert.equal(roster.length,11);
  // The keep's firing positions (SPEC §16.46) shoot; nobody inside is hurt.
  const enemy=zombie(g,30,33,{speed:0,hp:1e9,maxHp:1e9}); g.api.step(1);
  assert.ok(enemy.hp<1e9); enemy.hp=0;
  assert.deepEqual(g.z.reserve.map(a=>[a.id,a.hp,a.kind]),roster); win(g);
  const result=g.api.results(); assert.equal(result.archersAlive,1); assert.equal(result.reserveCount,11);
  ok(g.api.continue()); assert.equal(g.z.archers[0].id,deployed); assert.deepEqual(g.z.reserve.map(a=>[a.id,a.hp,a.kind]),roster);
  ok(g.api.returnToReserve([deployed]));
  for(let i=0;i<300&&!g.z.reserve.some(a=>a.id===deployed);i++) g.api.step(1/60);
  assert.equal(g.z.reserve.some(a=>a.id===deployed),true);
});

test('reserve: checkpoint restart restores both rosters; v6 and v7 retain reserves and v5 keeps soldiers deployed', () => {
  const g=fresh(); ok(g.api.deploy(ids(g).slice(0,2),31,33));
  const before=structuredClone({archers:g.z.archers,reserve:g.z.reserve});
  const checkpoint=structuredClone(g.state.checkpoint.state.zombie);
  const text=g.api.saveZombie(), copy=fresh(); assert.equal(JSON.parse(text).version,13); ok(copy.api.loadZombie(text));
  // A walking soldier's path is replanned from its saved post after a load.
  assert.deepEqual(copy.z.archers,before.archers.map(a=>({...a,route:null}))); assert.deepEqual(copy.z.reserve,before.reserve);
  ok(g.api.startSiege()); g.z.keep.hp=0; g.api.step(.1); assert.equal(g.state.phase,'defeat'); ok(g.api.retry());
  assert.deepEqual(g.z.archers,checkpoint.archers); assert.deepEqual(g.z.reserve,checkpoint.reserve);
  const old=legacySave(copy,6);
  ok(copy.api.loadZombie(JSON.stringify(old))); assert.deepEqual(copy.z.reserve,before.reserve);
  old.version=5; delete old.state.zombie.reserve;
  ok(copy.api.loadZombie(JSON.stringify(old))); assert.equal(copy.z.reserve.length,0);
  assert.deepEqual(copy.z.archers.map(a=>a.id),before.archers.map(a=>a.id));
  const all=[...copy.z.archers,...copy.z.civilians].map(a=>a.id); assert.equal(new Set(all).size,all.length);
});
