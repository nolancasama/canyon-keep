import test from 'node:test';
import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { CONFIG } from '../src/config.js';
import { stepCombat, investigationStatus } from '../src/sim/zombie/combat.js';
import { graph, nodeOf } from '../src/sim/zombie/graph.js';
import { ensureScent, assetScent, investigationAsset } from '../src/sim/zombie/scent.js';
import { zombieGame, place, quietSiege, zombie, position, tile } from './zombie-helpers.js';

const R = CONFIG.zombie.investigation;
const cell = (x,y) => Math.floor(y / 2) * 32 + Math.floor(x / 2);
function smell(g, x, y, amount = 100) {
  ensureScent(g.state).cells[cell(x,y)] = amount;
  g.z.scent.revision++;
}
function fixture(type = 'house', count = 30) {
  const g = zombieGame(), asset = place(g,type,24,24);
  quietSiege(g);g.z.archers=[];g.z.civilians=[];
  const units=[];
  for(let i=0;i<count;i++) units.push(zombie(g,23,24,{speed:1,investigationNext:0}));
  smell(g,24,24);
  return {g,asset,units,key:`${type}:${asset.building}`};
}
function tick(g, seconds, dt=1/60) {
  for(let i=0;i<Math.round(seconds/dt);i++) {g.state.time+=dt;stepCombat(g.state,dt);}
}

test('investigation: global and per-asset limits share one budget, consume scent and exhaust commitments',()=>{
  const {g,asset,units,key}=fixture();
  tick(g,1/60);
  assert.equal(units.filter(u=>u.investigation).length,Math.min(Math.floor(units.length*R.maxShare),R.maxPerAsset));
  tick(g,9);
  const ledger=g.z.investigation,entry=ledger.log.find(e=>e.key===key);
  assert.ok(entry,'investigative damage was applied');
  assert.ok(Math.abs(ledger.spent[key]-asset.maxHp*R.budgets.house)<1e-8);
  assert.equal(entry.amount,ledger.spent[key]);
  assert.equal(units.some(u=>u.investigation),false);
  assert.ok(units.some(u=>u.investigationExhausted?.includes(key)));
  assert.ok(assetScent(g.state,asset)<100);
  const status=investigationStatus(g.state);
  status.log[0].amount=999;
  assert.notEqual(ledger.log[0].amount,999);
});

test('investigation: committed walkers travel graph edges without switching scent and live prey interrupts immediately',()=>{
  const {g,units,key}=fixture('house',5),u=units[0];
  position(u,20,24);u.speed=1;
  for(const other of units.slice(1)) position(other,40,40);
  const before={x:u.x,y:u.y};tick(g,1/60);
  assert.equal(u.investigation?.key,key);
  assert.equal(u.investigation.state,'walking');
  assert.ok(Math.hypot(u.x-before.x,u.y-before.y)<=u.speed/60+1e-8,'the commitment does not teleport');
  const route=[...u.investigation.path],nav=graph(g.state);
  assert.equal(route[0],tile(20,24));
  for(let i=1;i<route.length;i++) assert.ok(nav.adj[route[i-1]].some(e=>e.node===route[i]));
  smell(g,24,24,1);tick(g,.1);
  assert.equal(u.investigation?.key,key,'falling scent does not cancel a commitment');
  g.z.archers=[{id:g.state.nextId++,kind:'archer',x:u.x+.1,y:u.y,layer:0,node:nodeOf(u),hp:100,maxHp:100,cooldown:100,stance:'hold',morale:100}];
  tick(g,1/60);
  assert.equal(u.investigation,undefined);
  assert.ok(u.investigationExhausted.includes(key));
  assert.equal(u._act,'melee');
});

test('investigation: unreachable assets are exhausted once and never retried after a route opens',()=>{
  const {g,units,key}=fixture('house',5),u=units[0];
  // A physical enclosure: direct normal movement has no edge through masonry.
  for(let x=22;x<=27;x++) for(const y of [22,27]) placeDuringFixture(g,x,y);
  for(let y=23;y<=26;y++) for(const x of [22,27]) placeDuringFixture(g,x,y);
  for(const other of units) position(other,20,24);
  tick(g,1/60);
  assert.equal(u.investigation,undefined);
  assert.ok(u.investigationExhausted.includes(key));
  for(const p of g.z.structures.filter(p=>p.type==='wall')) {p.hp=0;p.destroyed=true;}
  g.z.structureRevision++;
  tick(g,2);
  assert.equal(u.investigation,undefined);
  assert.equal(u.investigationExhausted.filter(k=>k===key).length,1);
});
function placeDuringFixture(g,x,y) {
  const phase=g.state.phase;g.state.phase='prep';
  place(g,'wall',x,y);g.state.phase=phase;
}

test('investigation: lifetime condition floor survives fresh siege budgets and ordinary repairs restore farms',()=>{
  const {g,asset,units,key}=fixture('house',5),pieces=g.z.structures.filter(p=>p.building===asset.building);
  for(const p of pieces) p.hp=p.maxHp*R.minCondition+1;
  tick(g,1);
  assert.ok((g.z.investigation.spent[key]??0)>0);
  assert.ok(pieces.every(p=>Math.abs(p.hp-p.maxHp*R.minCondition)<1e-8&&!p.destroyed));
  g.z.investigation={siege:2,spent:{},log:[]};g.state.siegeIndex=2;
  for(const u of units) {delete u.investigationExhausted;u.investigationNext=0;position(u,23,24);}
  smell(g,24,24);tick(g,1);
  assert.equal(g.z.investigation.spent[key],undefined,'another siege cannot lower the floor');
  const farmGame=zombieGame(),farm=place(farmGame,'farm',20,20),farmPieces=farmGame.z.structures.filter(p=>p.building===farm.building);
  for(const p of farmPieces) p.crop=.6;
  assert.equal(farmGame.api.repairQuote(20,20).ok,true);
  assert.equal(farmGame.api.repair(20,20).ok,true);
  assert.ok(farmPieces.every(p=>p.crop===1));
  farmPieces[0].crop=.5;
  assert.equal(farmGame.api.repairAllQuote().categories.damaged.count,1);
  assert.equal(farmGame.api.repairAll().ok,true);
  assert.ok(farmPieces.every(p=>p.crop===1));
});

test('investigation: farms and every salvage variant use their own shared budget and reference',()=>{
  const farm=fixture('farm');
  for(const u of farm.units) u.speed=0; // Isolate investigation from ordinary crop trampling.
  tick(farm.g,4);
  assert.ok(Math.abs(farm.g.z.investigation.spent[farm.key]-R.budgets.farm)<1e-8);
  assert.ok(farm.g.z.structures.filter(p=>p.building===farm.asset.building).every(p=>p.crop>=R.minCondition&&!p.destroyed));
  for(const variant of ['factory','office','depot','warehouse']) {
    const {g,asset}=fixture();
    for(const p of g.z.structures) if(p.building===asset.building) Object.assign(p,{type:'salvagebuilding',variant,hp:CONFIG.zombie.sites.buildings[variant].hp,maxHp:CONFIG.zombie.sites.buildings[variant].hp,high:['factory','office'].includes(variant)});
    g.z.structureRevision++;
    tick(g,9);
    assert.ok(Math.abs(g.z.investigation.spent[`${variant}:${asset.building}`]-asset.maxHp*R.budgets[variant])<1e-8,variant);
  }
});

test('investigation: scrapyard budgets keep their original reserve floor over multiple sieges',()=>{
  const {g,units}=fixture();g.z.structures=[];g.z.structureRevision++;
  const yard={id:1,variant:'scrapyard',x:24,y:24,w:3,h:3,reserve:800,startingReserve:800};g.z.sites=[yard];
  tick(g,9);
  assert.ok(Math.abs(g.z.investigation.spent['scrapyard:1']-80)<1e-8);
  assert.ok(Math.abs(yard.reserve-720)<1e-8);
  yard.reserve=81;g.z.investigation={siege:2,spent:{},log:[]};g.state.siegeIndex=2;
  for(const u of units) {delete u.investigationExhausted;u.investigationNext=0;position(u,23,24);}
  smell(g,24,24);tick(g,1);
  assert.ok(Math.abs(yard.reserve-80)<1e-8);
  assert.ok(Math.abs(g.z.investigation.spent['scrapyard:1']-1)<1e-8);
});

test('investigation: dwell and total travel time are bounded; deck and climbing zombies do not select scent',()=>{
  const {g,units,key}=fixture('house',10),u=units[0];
  u.speed=0;position(u,20,24);
  for(const other of units.slice(1)) position(other,40,40);
  tick(g,1/60);
  assert.equal(u.investigation?.key,key);
  tick(g,R.maxSeconds+1);
  assert.equal(u.investigation,undefined);
  assert.ok(u.investigationExhausted.includes(key));
  assert.equal(g.z.investigation.spent[key],undefined,'walking has no investigative damage');
  const deck=units[1];position(deck,24,24,1);deck.investigationNext=0;
  tick(g,1/60);
  assert.equal(deck.investigation,undefined);
});

function perfFixture(scent) {
  const g=zombieGame();quietSiege(g);g.z.archers=[];g.z.civilians=[];
  for(let i=0;i<10;i++) {
    const x=15+i%5*4,y=16+Math.floor(i/5)*5;
    g.z.sites.push({id:i+1,variant:'scrapyard',x,y,w:3,h:3,reserve:800,startingReserve:800});
    if(scent) smell(g,x,y);
  }
  for(let i=0;i<900;i++) zombie(g,15+i%25,20+Math.floor(i/25)%12,{investigationNext:(i%60)/60});
  return g;
}
test('investigation performance: 900 zombies and ten scented assets remain within the 1.3x tick budget',t=>{
  // Paired median batches reduce scheduling/JIT noise in the concurrent suite.
  // A generous absolute floor tolerates sub-millisecond measurement variation.
  const plain=perfFixture(false),scented=perfFixture(true),times=[[],[]];
  const measure=g=>{const start=performance.now();tick(g,1);return performance.now()-start;};
  for(let i=0;i<2;i++) {measure(plain);measure(scented);}
  for(let i=0;i<5;i++) {
    for(const n of i%2?[1,0]:[0,1]) times[n].push(measure(n?scented:plain));
  }
  const median=a=>a.sort((x,y)=>x-y)[Math.floor(a.length/2)],without=median(times[0]),withScent=median(times[1]);
  t.diagnostic(`900 zombies / 10 assets: no scent ${without.toFixed(1)}ms, scent ${withScent.toFixed(1)}ms per 60 ticks; ratio ${(withScent/without).toFixed(3)}x`);
  assert.ok(withScent<=without*1.3+20,`scent ${withScent.toFixed(1)}ms exceeds 1.3x baseline ${without.toFixed(1)}ms plus 20ms scheduling allowance`);
  assert.equal(scented.z.sites.length,10);
  assert.ok(investigationAsset(scented.state,'scrapyard:1'));
});
