import test from 'node:test';
import assert from 'node:assert/strict';
import { CONFIG } from '../src/config.js';
import { buildingPieces } from '../src/sim/zombie/buildings.js';
import { projectedHarvest } from '../src/sim/zombie/economy.js';
import { ignitePiece, tickFire } from '../src/sim/zombie/fire.js';
import { createZombieState } from '../src/sim/zombie/zombie.js';
import { isRubble, isFertile } from '../src/sim/zombie/terrain.js';
import { ZOMBIE_MAP } from '../src/data/zombie/map.js';
import { zombieGame, place, built } from './zombie-helpers.js';

const E=CONFIG.zombie.economy;
const ok=result=>{assert.equal(result.ok,true,result.reason);return result;};

test('fertile terrain is deterministic, avoids protected footprints, and round-trips without migrating old saves',()=>{
  const a=createZombieState(1,{settlementSeed:42}),b=createZombieState(1,{settlementSeed:42});
  assert.deepEqual(a.zombie.fertile,b.zombie.fertile);
  assert.ok(a.zombie.fertile.some(Boolean));
  const k=a.zombie.keep;
  for(let y=k.y;y<k.y+k.h;y++) for(let x=k.x;x<k.x+k.w;x++) assert.equal(isFertile(a,x,y),false);
  for(const site of a.zombie.sites) for(let y=site.y;y<site.y+site.h;y++) for(let x=site.x;x<site.x+site.w;x++) assert.equal(isFertile(a,x,y),false);
  for(const entry of ZOMBIE_MAP.entries) assert.equal(isFertile(a,entry.x,entry.y),false);
  const g=zombieGame(),save=JSON.parse(g.api.saveZombie());
  save.state.zombie.fertile=Array.from(a.zombie.fertile,byte=>byte.toString(16).padStart(2,'0')).join('');
  ok(g.api.loadZombie(JSON.stringify(save)));assert.deepEqual(g.z.fertile,a.zombie.fertile);
  save.version=11;ok(g.api.loadZombie(JSON.stringify(save)));assert.ok(g.z.fertile.every(byte=>byte===0));
  save.version=12;ok(g.api.loadZombie(JSON.stringify(save)));ok(g.api.debugEnter());
  assert.ok(g.z.fertile.every(byte=>byte===0));ok(g.api.debugExit());
  assert.deepEqual(g.z.fertile,a.zombie.fertile);
});

test('fertile farms apply the bonus at the footprint threshold before rounding',()=>{
  const g=zombieGame(),farm=place(g,'farm',35,35),pieces=buildingPieces(g.state,farm),width=ZOMBIE_MAP.map[0].length;
  const set=p=>{const tile=p.y*width+p.x;g.z.fertile[tile>>3]|=1<<(tile&7);};
  pieces.slice(0,7).forEach(set);
  assert.equal(projectedHarvest(g.state).farms[0].fertile,false);
  assert.equal(projectedHarvest(g.state).harvest,30);
  set(pieces[7]);
  for(const piece of pieces) piece.crop=0.5;
  const result=projectedHarvest(g.state);
  assert.equal(result.farms[0].fertile,true);assert.equal(result.harvest,22);
});

test('rubble farms: fire spreads between crops at the far edges of a 4x4 footprint',()=>{
  const g=zombieGame(),farm=place(g,'farm',35,35),pieces=buildingPieces(g.state,farm);
  const corner=pieces.find(p=>p.x===38&&p.y===38),chance=CONFIG.zombie.fire.pieceSpreadChance;
  assert.equal(ignitePiece(g.state,corner),true);
  CONFIG.zombie.fire.pieceSpreadChance=1;
  try { tickFire(g.state,CONFIG.zombie.fire.pieceSpreadAfter,()=>{},()=>{}); }
  finally { CONFIG.zombie.fire.pieceSpreadChance=chance; }
  assert.equal(pieces.find(p=>p.x===37&&p.y===38).crop,0);
  assert.equal(pieces.find(p=>p.x===38&&p.y===37).crop,0);
  assert.equal(pieces.find(p=>p.x===35&&p.y===35).crop,1,'distant crops survive the first spread');
});

test('rubble farms: ragged starting-disc seeds retain room for both starting buildings',()=>{
  for(const settlementSeed of [418919,117191754]) {
    const state=createZombieState(1,{settlementSeed});
    assert.equal(state.zombie.structures.filter(p=>p.type==='house').length,4,`seed ${settlementSeed}: starting house`);
    assert.equal(state.zombie.structures.filter(p=>p.type==='farm').length,16,`seed ${settlementSeed}: starting farm`);
    assert.ok(built(state.zombie.structures).every(p=>!isRubble(state,p.x,p.y)),`seed ${settlementSeed}: starting footprints clear`);
  }
});

test('rubble farms: a new 4x4 footprint keeps the farm price, yield, workers and whole-building undo',()=>{
  const g=zombieGame(),salvage=g.state.salvage,farm=place(g,'farm',35,35);
  const pieces=buildingPieces(g.state,farm),saved=structuredClone(pieces);
  assert.equal(pieces.length,16);
  assert.deepEqual([...new Set(pieces.map(p=>p.x))],[35,36,37,38]);
  assert.deepEqual([...new Set(pieces.map(p=>p.y))],[35,36,37,38]);
  assert.ok(pieces.every(p=>p.building===farm.building&&p.crop===1));
  assert.equal(g.state.salvage,salvage-40);
  assert.equal(pieces.reduce((sum,p)=>sum+p.cost,0),40);
  assert.equal(g.z.civilians.filter(c=>c.job==='farm'&&c.site===farm.building).length,2);
  assert.equal(projectedHarvest(g.state).harvest,30);
  assert.equal(ok(g.api.previewDemolishMany([farm])).refund,40);
  ok(g.api.undo());assert.equal(g.z.structures.length,0);assert.equal(g.state.salvage,salvage);
  ok(g.api.redo());assert.deepEqual(buildingPieces(g.state,farm),saved);
  ok(g.api.demolish(38,38));assert.equal(g.z.structures.length,0);
  ok(g.api.undo());assert.deepEqual(buildingPieces(g.state,farm),saved);
});

test('rubble farms: repair charges mean missing crop independently of footprint size',()=>{
  const g=zombieGame(),farm=place(g,'farm',35,35),pieces=buildingPieces(g.state,farm);
  for(const p of pieces) p.crop=0.5;
  assert.equal(projectedHarvest(g.state).harvest,15);
  assert.equal(g.api.repairPrice(38,38),Math.ceil(E.replantCost*0.5));
  assert.equal(ok(g.api.repair(38,38)).cost,5);
  assert.ok(pieces.every(p=>p.crop===1));
  ok(g.api.undo());assert.ok(buildingPieces(g.state,farm).every(p=>p.crop===0.5));
  for(const p of buildingPieces(g.state,farm)) Object.assign(p,{crop:0,hp:0,destroyed:true});
  assert.equal(g.api.repairPrice(38,38),10);
  assert.equal(ok(g.api.repair(38,38)).cost,10);
  assert.ok(buildingPieces(g.state,farm).every(p=>p.crop===1&&p.hp===p.maxHp&&!p.destroyed));
});

test('rubble farms: a saved legacy 2x2 farm remains valid with its old mean-crop harvest and repair',()=>{
  const g=zombieGame(),farm=place(g,'farm',35,35),save=JSON.parse(g.api.saveZombie());
  save.version=7;
  save.state.zombie.structures=save.state.zombie.structures.filter(p=>p.x<37&&p.y<37);
  for(const p of save.state.zombie.structures) {p.cost=10;p.invest=[{prep:1,salvage:10}];p.crop=0.5;}
  const copy=zombieGame();ok(copy.api.loadZombie(JSON.stringify(save)));
  assert.equal(buildingPieces(copy.state,farm).length,4);
  assert.equal(projectedHarvest(copy.state).harvest,15);
  assert.equal(copy.api.repairPrice(36,36),5);
  ok(copy.api.repair(36,36));assert.equal(projectedHarvest(copy.state).harvest,30);
});
