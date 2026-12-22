import test from 'node:test';
import assert from 'node:assert/strict';
import { CONFIG } from '../src/config.js';
import { ZOMBIE_MAP } from '../src/data/zombie/map.js';
import { createZombieState, serializeZombie, deserializeZombie } from '../src/sim/zombie/zombie.js';
import { clearRubbleTile, generateRubble, isRubble, rubbleAt, rubbleSpeedAt, setRubbleTile } from '../src/sim/zombie/terrain.js';
import { graph, N, W } from '../src/sim/zombie/graph.js';
import { buildingPieces } from '../src/sim/zombie/buildings.js';
import { projectedHarvest } from '../src/sim/zombie/economy.js';
import { buildingAccess } from '../src/sim/zombie/logistics.js';
import { zombieGameAt, place, line, quietSiege, tile, built, legacySave } from './zombie-helpers.js';

const R=CONFIG.zombie;
const ok=result=>{assert.equal(result.ok,true,result.reason);return result;};

test('rubble: walkway is buildable at Siege 1',()=>{
  const g=zombieGameAt(1);
  assert.equal(g.api.preview('walkway',20,20).ok,true);
});

test('rubble: seeded generation is deterministic without consuming battle RNG and protects the starting area',()=>{
  const a=createZombieState(123,{settlementSeed:42,mapStyle:'classic'}),b=createZombieState(123,{settlementSeed:42,mapStyle:'classic'}),bare=createZombieState(123);
  assert.deepEqual(a.zombie.rubble,b.zombie.rubble);
  assert.equal(a.rng.seed,bare.rng.seed);
  assert.equal(bare.zombie.rubble.reduce((n,v)=>n+v,0),0);
  assert.ok(a.zombie.rubble.reduce((n,v)=>n+v,0)>N*.5);
  const k=a.zombie.keep,cx=k.x+k.w/2,cy=k.y+k.h/2;
  for(let y=0;y<W;y++) for(let x=0;x<W;x++) {
    if(Math.hypot(x+.5-cx,y+.5-cy)<=R.terrain.startRadius-R.terrain.startNoise) assert.equal(isRubble(a,x,y),false,`disc ${x},${y}`);
    if(ZOMBIE_MAP.map[y][x]==='#'||ZOMBIE_MAP.map[y][x]==='T') assert.equal(isRubble(a,x,y),false,'features preserved');
  }
  for(const e of ZOMBIE_MAP.entries) for(let dy=-R.terrain.entryMargin;dy<=R.terrain.entryMargin;dy++) for(let dx=-R.terrain.entryMargin;dx<=R.terrain.entryMargin;dx++)
    if(e.x+dx>=0&&e.y+dy>=0&&e.x+dx<W&&e.y+dy<W) assert.equal(isRubble(a,e.x+dx,e.y+dy),false,'entry margin');
  for(let y=k.y;y<k.y+k.h;y++) for(let x=k.x;x<k.x+k.w;x++) assert.equal(isRubble(a,x,y),false,'keep');
  assert.equal(isRubble(a,R.keepDoor.x,R.keepDoor.y),false);
  for(const s of built(a.zombie.structures)) assert.equal(isRubble(a,s.x,s.y),false,'starting building');
  generateRubble(b,43);
  assert.notDeepEqual(a.zombie.rubble,b.zombie.rubble);
});

test('rubble: shared construction validation refuses every solid footprint and line previews identify blocked tiles',()=>{
  const g=zombieGameAt(8);
  setRubbleTile(g.state,20,20,1);
  for(const type of ['wall','highwall','gate','highgate','stairs','highstairs','halfwall','ditch','connector','highconnector','farm','house','granary']) {
    const reason=['stairs','highstairs'].includes(type)?'Stairs need a wall, high wall or walkway, or a matching salvage roof opposite the entrance':'Rubble: clear it first';
    assert.equal(g.api.preview(type,20,20).reason,reason,type);
    assert.equal(g.api.place(type,20,20).reason,reason,type);
  }
  const preview=ok(g.api.previewLine('wall',19,20,21,20));
  assert.deepEqual(preview.tiles.map(t=>[t.ok,t.reason]),[[true,undefined],[false,'Rubble: clear it first'],[true,undefined]]);
  const before=graph(g.state),revision=g.z.rubbleRevision,salvage=g.state.salvage;
  assert.equal(clearRubbleTile(g.state,20,20),true);
  assert.equal(g.z.rubbleRevision,revision+1);
  assert.notEqual(graph(g.state),before);
  assert.equal(clearRubbleTile(g.state,20,20),false);
  assert.equal(g.z.rubbleRevision,revision+1,'clearing twice invalidates once');
  assert.equal(g.state.salvage,salvage,'caller owns salvage');
  assert.equal(g.api.preview('wall',20,20).ok,true);
  setRubbleTile(g.state,23,23,1);
  assert.equal(g.api.preview('farm',20,20).reason,'Rubble: clear it first','far corner of 4x4 footprint');
});

test('rubble: timber walkways, timber stair conversions, charges and span tiles may cover rubble',()=>{
  const g=zombieGameAt(8);
  for(const [x,y] of [[20,20],[24,20],[21,20],[22,20],[23,20],[26,20]]) setRubbleTile(g.state,x,y,1);
  place(g,'walkway',20,20);place(g,'walkway',24,20);
  ok(g.api.place('stairs',20,20,{dir:'w'}));
  assert.equal(g.z.structures.find(s=>s.x===20&&s.y===20).type,'walkwaystairs');
  ok(g.api.placeBridge(20,20,24,20));
  place(g,'charge',26,20);
  for(let x=20;x<=24;x++) assert.equal(isRubble(g.state,x,20),true);
  assert.equal(rubbleAt(g.state,tile(22,20)),true);
  assert.equal(rubbleSpeedAt(g.state,22.5,20.5),R.terrain.rubbleSpeed,'ground under span is still rubble');
  place(g,'walkway',20,24);place(g,'walkway',24,24);
  for(let x=21;x<=23;x++) setRubbleTile(g.state,x,24,1);
  ok(g.api.placeLine('drawbridge',20,24,24,24));
});

test('rubble: wall and gate upgrades recheck ground beneath existing pieces',()=>{
  const g=zombieGameAt(8);
  line(g,'wall',19,20,21,20);
  setRubbleTile(g.state,20,20,1);
  assert.equal(g.api.place('highwall',20,20).reason,'Rubble: clear it first');
  assert.equal(g.api.place('gate',20,20).reason,'Rubble: clear it first');
  clearRubbleTile(g.state,20,20);place(g,'gate',20,20);
  setRubbleTile(g.state,20,20,1);
  assert.equal(g.api.place('highgate',20,20).reason,'Rubble: clear it first');
});

test('rubble: walkway to steel wall preserves identity, health and ledger, and supports line conversion and undo',()=>{
  const g=zombieGameAt(1);
  line(g,'walkway',20,20,22,20);
  const middle=g.z.structures.find(s=>s.x===21&&s.y===20),id=middle.id,invest=structuredClone(middle.invest);
  assert.equal(middle.pillar,false,'non-pillar conversion also needs a foundation');
  middle.hp=middle.maxHp/2;
  setRubbleTile(g.state,21,20,1);
  assert.equal(g.api.place('wall',21,20).reason,'Clear the rubble beneath first');
  clearRubbleTile(g.state,21,20);
  const before=g.state.salvage;
  const result=ok(g.api.place('wall',21,20));
  assert.equal(result.cost,R.prices.wall-R.prices.walkway);
  assert.equal(g.state.salvage,before-result.cost);
  assert.equal(middle.id,id);assert.equal(middle.type,'wall');
  assert.equal(middle.hp/middle.maxHp,.5);
  assert.deepEqual(middle.invest,[...invest,{prep:1,salvage:result.cost}]);
  ok(g.api.undo());
  const restored=g.z.structures.find(s=>s.id===id);
  assert.equal(restored.type,'walkway');assert.equal(restored.hp/restored.maxHp,.5);
  assert.deepEqual(restored.invest,invest);assert.equal(g.state.salvage,before);
  const converted=ok(g.api.placeLine('wall',20,20,22,20));
  assert.equal(converted.cost,3*(R.prices.wall-R.prices.walkway));
  assert.ok(g.z.structures.every(s=>s.type==='wall'));
  ok(g.api.undo());assert.ok(g.z.structures.every(s=>s.type==='walkway'));
});

test('rubble: a 4x4 farm keeps its price, worker capacity, full harvest, mean repair price and undo footprint',()=>{
  const g=zombieGameAt(1);ok(g.api.returnToReserve(g.z.archers.map(a=>a.id)));
  const before=g.state.salvage,farm=place(g,'farm',30,35),pieces=buildingPieces(g.state,farm);
  assert.equal(pieces.length,16);assert.equal(before-g.state.salvage,40);
  ok(g.api.assignWorkers('farm',2,farm.building));
  assert.equal(g.z.civilians.filter(c=>c.site===farm.building&&c.job==='farm').length,2);
  assert.equal(buildingAccess(g.state,pieces)[0].access.factor,1);
  assert.equal(projectedHarvest(g.state).harvest,30);
  for(const p of pieces) p.crop=.5;
  assert.equal(g.api.repairPrice(30,35),5);
  ok(g.api.repair(30,35));assert.ok(pieces.every(p=>p.crop===1));
  ok(g.api.undo());assert.ok(g.z.structures.filter(p=>p.building===farm.building).every(p=>p.crop===.5));
  ok(g.api.demolish(33,38));assert.equal(g.z.structures.length,0);
  ok(g.api.undo());assert.equal(g.z.structures.length,16);
  for(const p of g.z.structures) {p.crop=0;p.hp=0;p.destroyed=true;}
  assert.equal(g.api.repairPrice(30,35),10);
  ok(g.api.repair(30,35));assert.ok(g.z.structures.every(p=>p.crop===1&&!p.destroyed));
});

test('rubble: corpse recovery pays nothing and horde defeat pays exactly 300 once',()=>{
  const g=zombieGameAt(1),before=g.state.salvage;
  quietSiege(g);g.z.corpses[tile(20,20)]=25;g.z.corpseLost=3;
  g.api.step(1/60);
  assert.equal(g.state.phase,'live');assert.equal(g.z.horde.active,false);assert.equal(g.state.siegeIndex,2);
  const results=g.api.results();
  assert.equal(results.recoveryMass,25);assert.equal(results.corpseLost,3);
  assert.equal(results.recoverySalvage,0);assert.equal(results.victorySalvage,300);assert.equal(results.salvagePayout,300);
  assert.equal(g.state.salvage,before+300,'payout is immediate');
  ok(g.api.dismissReport());assert.equal(g.state.salvage,before+300);assert.equal(g.z.corpses.reduce((a,b)=>a+b,0),0);
  assert.equal(g.api.dismissReport().ok,false);g.api.step(1/60);assert.equal(g.state.salvage,before+300);
});

test('rubble: v13 round-trip preserves every rubble bit and seed, and rejects malformed fields',()=>{
  const state=createZombieState(12,{settlementSeed:94});
  clearRubbleTile(state,5,5);setRubbleTile(state,20,20,1);
  const text=serializeZombie(state),saved=JSON.parse(text),loaded=deserializeZombie(text);
  assert.equal(saved.version,13);assert.equal(typeof saved.state.zombie.rubble,'string');
  assert.deepEqual(loaded.zombie.rubble,state.zombie.rubble);
  assert.equal(loaded.zombie.terrainSeed,94);assert.equal(serializeZombie(loaded),text);
  const old=legacySave({state},8),migrated=deserializeZombie(JSON.stringify(old));
  assert.deepEqual(migrated.zombie.rubble,state.zombie.rubble,'v8 rubble survives migration');
  assert.equal(migrated.zombie.terrainSeed,94);
  assert.equal(JSON.parse(serializeZombie(migrated)).version,13);
  for(const field of [null,[],{},'','x'.repeat(N/4),'0'.repeat(N/4-1),'0'.repeat(N/4+1)]) {
    const invalid=structuredClone(saved);invalid.state.zombie.rubble=field;
    assert.throws(()=>deserializeZombie(JSON.stringify(invalid)),/rubble/i);
  }
});

test('rubble: legacy v7 protects all existing structures and neighbours, retains 2x2 farms and leaves bare saves clear',()=>{
  const g=zombieGameAt(7),farm=place(g,'farm',20,20);
  // A real v7 farm had four crop tiles and quarter-price ledgers.
  g.z.structures=g.z.structures.filter(s=>s.building!==farm.building||s.x<22&&s.y<22);
  for(const p of g.z.structures) {p.cost=10;p.invest=[{prep:7,salvage:10}];}
  place(g,'wall',44,40);
  const saved=legacySave(g,7);
  delete saved.state.zombie.rubble;delete saved.state.zombie.rubbleRevision;
  saved.state.zombie.settlementSeed=70;
  const loaded=deserializeZombie(JSON.stringify(saved));
  assert.ok(loaded.zombie.rubble.some(v=>v===1));
  assert.equal(loaded.zombie.structures.filter(s=>s.type==='farm').length,4);
  for(const p of built(loaded.zombie.structures)) for(let dy=-1;dy<=1;dy++) for(let dx=-1;dx<=1;dx++) assert.equal(isRubble(loaded,p.x+dx,p.y+dy),false);
  delete saved.state.zombie.settlementSeed;
  assert.equal(deserializeZombie(JSON.stringify(saved)).zombie.rubble.some(v=>v===1),false);
});

test('rubble: original v7 free settlements migrate even though their terrain seed was never persisted',()=>{
  const state=createZombieState(123,{settlementSeed:42}),saved=legacySave({state},7);
  for(const key of ['rubble','rubbleRevision','terrainSeed','settlementSeed','terrainWidth','terrainHeight']) delete saved.state.zombie[key];
  const loaded=deserializeZombie(JSON.stringify(saved));
  assert.equal(loaded.zombie.terrainSeed,123,'use the saved encounter seed for original campaign saves');
  assert.ok(loaded.zombie.rubble.some(Boolean));
  for(const p of built(loaded.zombie.structures)) for(let dy=-1;dy<=1;dy++) for(let dx=-1;dx<=1;dx++) assert.equal(isRubble(loaded,p.x+dx,p.y+dy),false);
});

test('rubble: debug edits are instant, sandbox-only, salvage-free and report terrain speed',()=>{
  const g=zombieGameAt(1);
  assert.equal(g.api.toggleRubble(20,20).ok,false);
  ok(g.api.debugEnter());ok(g.api.debugSet('unlimitedSalvage',false));
  const salvage=g.state.salvage;
  ok(g.api.toggleRubble(20,20));
  assert.deepEqual(g.api.rubbleInfo(20,20),{rubble:true,speed:R.terrain.rubbleSpeed});
  assert.equal(g.api.place('wall',20,20).reason,'Rubble: clear it first','sandbox shares validation');
  ok(g.api.clearRubbleRect(21,21,19,19));
  assert.deepEqual(g.api.rubbleInfo(20,20),{rubble:false,speed:1});
  assert.equal(g.state.salvage,salvage);
  ok(g.api.debugAddSalvage(10));assert.equal(g.state.salvage,salvage+10);
});
