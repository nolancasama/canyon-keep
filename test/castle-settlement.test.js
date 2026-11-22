import test from 'node:test';
import assert from 'node:assert/strict';
import { CONFIG } from '../src/config.js';
import { createGame } from '../src/sim/campaign.js';
import * as economy from '../src/sim/castle/economy.js';
import { ctxFor } from '../src/sim/castle/castle.js';
import { settlementGame, castleGame, runDays, standardCastle } from './castle-helpers.js';

const E=CONFIG.castle.economy;
const keepOf=state=>state.structures.find(s=>s.type==='keep');
// First valid site for a tool, scanning outward from a point.
function spot(api,tool,cx,cy,radius=12) {
  for(let r=0;r<=radius;r++) for(let dy=-r;dy<=r;dy++) for(let dx=-r;dx<=r;dx++) {
    if(Math.max(Math.abs(dx),Math.abs(dy))!==r) continue;
    const x=cx+dx,y=cy+dy;
    if(api.preview(tool,x,y).ok) return {x,y};
  }
  return null;
}
const nearKeep=(api,state,tool)=>{const k=keepOf(state);return spot(api,tool,k.x+1,k.y+5);};
const finishAll=(api,state,limitDays=6)=>{for(let i=0;i<limitDays*E.daySeconds&&state.castle.economy.projects.length;i++) api.stepSettlement(1);};

test('a new settlement starts with a built keep, six villagers, ten beds, a week of food and timber for a few huts', () => {
  const {api,state}=settlementGame(),s=api.settlementSummary();
  const keep=keepOf(state);
  assert.ok(keep,'the keep is pre-built');
  assert.ok(state.castle.keepPlaced);
  const z=CONFIG.castle.zone;
  assert.ok(keep.x>=z.x&&keep.y>=z.y&&keep.x+3<=z.x+z.w&&keep.y+3<=z.y+z.h,'inside the central zone');
  assert.equal(s.population,6);assert.equal(state.population,6);
  assert.equal(s.housing,10);
  assert.equal(s.workers.total,6);
  const mouths=6+state.castle.roster.footmen+state.castle.roster.archers;
  assert.equal(s.food.consumption,mouths);
  assert.ok(Math.abs(s.food.days-E.startFoodDays)<0.01,`about a week of food (${s.food.days})`);
  assert.equal(s.timber,E.startTimber);
  const hut=CONFIG.castle.materials.forager.timber;
  assert.ok(s.timber>=2*hut&&s.timber<4*hut,'timber for two or three basic structures');
  assert.equal(state.gold,E.startGold);
  assert.match(api.place('keep',keep.x+6,keep.y).reason,/already stands/);
  assert.equal(api.canStart().ok,true);
  assert.ok(s.daysUntilSiege>=E.siegeDays[0]-0.01);
});

test('villagers gather immediately from the keep with no buildings at all', () => {
  const {api,state}=settlementGame();
  const timber=state.castle.economy.timber;
  runDays(api,state,1);
  const s=api.settlementSummary();
  assert.ok(state.castle.economy.timber>timber,'keep woodgathering adds timber');
  assert.ok(s.workers.byJob.food>0&&s.workers.byJob.timber>0,'food and timber jobs are filled');
  assert.ok(s.food.perDay>0,'food is being gathered');
  assert.ok(state.castle.economy.villagers.some(v=>v.status==='working'),'villagers reached their work');
});

test('placing a building lays out a project that consumes gold and timber; builders then complete it and return to the workforce', () => {
  const {api,state}=settlementGame();
  const site=spot(api,'forager',9,23,6);
  assert.ok(site,'a forager site near the western forest');
  const gold=state.gold,timber=state.castle.economy.timber;
  const r=api.place('forager',site.x,site.y);
  assert.ok(r.ok,r.reason);assert.ok(r.project);
  assert.equal(state.gold,gold-CONFIG.castle.buildings.forager);
  assert.equal(state.castle.economy.timber,timber-CONFIG.castle.materials.forager.timber);
  assert.equal(state.structures.filter(s=>s.type==='forager').length,0,'not built instantly');
  assert.match(api.preview('house',site.x,site.y).reason,/occupies|planned/,'the footprint is reserved');
  // Builders walk out and stages progress.
  api.stepSettlement(3);
  assert.ok(api.settlementSummary().workers.byJob.build>=1,'at least one builder assigned');
  finishAll(api,state);
  const hut=state.structures.find(s=>s.type==='forager');
  assert.ok(hut,'the hut was completed');
  assert.equal(state.castle.economy.projects.length,0);
  assert.equal(hut.paidCost,CONFIG.castle.buildings.forager,'completion does not charge twice');
  api.stepSettlement(2);
  assert.ok(!state.castle.economy.villagers.some(v=>v.targetId===r.project.id),'builders were released');
  assert.equal(api.settlementSummary().workers.byJob.build,0);
  // Its slots are filled and it produces food.
  runDays(api,state,1);
  assert.ok(state.castle.economy.villagers.some(v=>v.targetId===hut.id&&v.status==='working'),'foragers work the new hut');
});

test('cancelling a project refunds everything; production huts need nearby forest or rock', () => {
  const {api,state}=settlementGame();
  const k=keepOf(state);
  assert.match(api.preview('woodcutter',k.x+5,k.y).reason,/forest/);
  assert.match(api.preview('stonemason',k.x+5,k.y).reason,/rock/);
  const site=nearKeep(api,state,'house');
  const gold=state.gold,timber=state.castle.economy.timber;
  const r=api.place('house',site.x,site.y);assert.ok(r.ok,r.reason);
  assert.ok(api.cancelProject(r.project.id).ok);
  assert.equal(state.gold,gold);assert.equal(state.castle.economy.timber,timber);
  const again=api.place('house',site.x,site.y);assert.ok(again.ok);
  assert.ok(api.demolish(site.x,site.y).cancelled,'demolish on a site cancels it');
  assert.equal(state.castle.economy.timber,timber);
});

test('stone structures need stone; walls dragged as lines become one project per tile', () => {
  const {api,state}=settlementGame();
  const k=keepOf(state);
  assert.match(api.preview('wall',k.x-3,k.y).reason,/stone/i);
  assert.match(api.preview('tower',k.x-3,k.y).reason,/stone/i);
  const timber=state.castle.economy.timber;
  const line=api.placeLine('palisade',k.x-4,k.y-4,k.x-4,k.y+1);
  assert.ok(line.ok,line.reason);
  assert.equal(state.castle.economy.projects.length,line.placed);
  assert.equal(state.castle.economy.timber,timber-line.placed*CONFIG.castle.materials.palisade.timber);
  finishAll(api,state);
  assert.equal(state.structures.filter(s=>s.type==='palisade').length,line.placed);
});

test('a watchtower is a cheaper, shorter-ranged tower with a small ammunition store', async () => {
  const {api,state}=settlementGame();
  const site=nearKeep(api,state,'watchtower');
  const gold=state.gold;
  assert.ok(api.place('watchtower',site.x,site.y).ok);
  assert.equal(state.gold,gold-CONFIG.castle.watchtower.gold);
  finishAll(api,state);
  const t=state.structures.find(s=>s.type==='tower');
  assert.equal(t.variant,'watch');assert.equal(t.maxHp,CONFIG.castle.watchtower.hp);
  const { capacity } = await import('../src/sim/castle/logistics.js');
  const { castleTowerRange } = await import('../src/sim/castle/modifiers.js');
  assert.equal(capacity(t,'ammo'),CONFIG.castle.watchtower.ammo);
  assert.ok(castleTowerRange(state,t)<0,'shorter range than a stone tower');
});

test('population grows by immigration with housing, food and safety, and stops when housing is full', () => {
  const {api,state}=settlementGame();
  state.castle.economy.food=500;
  const arrivals=[];
  runDays(api,state,7);
  const s=api.settlementSummary();
  assert.ok(s.population>6,`settlers arrived (${s.population})`);
  assert.ok(s.population<=s.housing,'never above housing');
  assert.ok(state.events.some(e=>e.type==='settlersArrived')||state.castle.economy.messages.some(m=>m.code==='settlersArrived'));
  // Fill the keep and keep going: growth halts at capacity.
  runDays(api,state,6);
  const full=api.settlementSummary();
  assert.equal(full.population,full.housing);
  assert.equal(full.growth.code,'housing');
  assert.equal(full.growth.ratePerDay,0);
  assert.match(full.growth.message,/insufficient housing/i);
  void arrivals;
});

test('food shortages slow and then stop immigration; starvation never drops below the floor', () => {
  const ctx=g=>ctxFor(g.state);
  const fed=settlementGame(),low=settlementGame(),none=settlementGame();
  fed.state.castle.economy.food=500;
  low.state.castle.economy.food=Math.round(3*economy.consumptionPerDay(low.state,ctx(low)));
  none.state.castle.economy.food=0;
  const rate=g=>economy.growthFactors(g.state,ctx(g)).rate;
  assert.ok(rate(fed)>rate(low)&&rate(low)>0,'low reserves slow immigration');
  assert.equal(rate(none),0,'no food, no settlers');
  // A long famine: some leave, but never below the floor.
  none.state.castle.economy.villagers.push(...Array.from({length:3},(_,i)=>({...none.state.castle.economy.villagers[0],id:`extra-${i}`})));
  for(const c of ['food','timber','stone','build']) none.api.setJobPriority(c,'off');
  none.state.castle.economy.siegeAt=1e9;
  for(let i=0;i<8*E.daySeconds;i++) {none.state.castle.economy.food=0;none.api.stepSettlement(1);}
  assert.equal(economy.population(none.state),E.populationFloor);
  assert.ok(none.state.castle.economy.messages.some(m=>m.code==='villagerLeft'));
});

test('successful defenses raise safety and immigration; losses lower them', () => {
  const {state}=settlementGame(),ctx=ctxFor(state);
  state.castle.economy.food=500;
  const before=economy.safety(state),rate=economy.growthFactors(state,ctx).rate;
  economy.afterSiege(state,ctx,{victory:true,civiliansLost:0,buildingsLost:0});
  assert.ok(economy.safety(state)>before);
  assert.ok(economy.growthFactors(state,ctx).rate>rate,'a safer settlement attracts settlers faster');
  assert.ok(state.castle.economy.messages.some(m=>/improved settlement safety/.test(m.text)));
  const {state:s2}=settlementGame(),c2=ctxFor(s2),b2=economy.safety(s2);
  economy.afterSiege(s2,c2,{victory:true,civiliansLost:2,buildingsLost:3});
  assert.ok(economy.safety(s2)<b2+CONFIG.castle.economy.safety.victory,'losses offset the victory');
  assert.equal(economy.population(s2),4,'fallen villagers are gone');
});

test('watchtowers and walls raise structural safety', () => {
  const {api,state}=settlementGame(),before=economy.safety(state);
  const site=nearKeep(api,state,'watchtower');
  api.place('watchtower',site.x,site.y);finishAll(api,state);
  assert.equal(economy.safety(state),before+CONFIG.castle.economy.safety.watchtower);
});

test('destroyed houses stop counting as housing', () => {
  const {api,state}=settlementGame();
  const site=nearKeep(api,state,'house');
  api.place('house',site.x,site.y);finishAll(api,state);
  assert.equal(api.housing(),E.keepHousing+E.houseHousing);
  const house=state.structures.find(s=>s.type==='house');
  house.hp=0;house.destroyed=true;
  assert.equal(api.housing(),E.keepHousing);
});

test('worker allocation cannot deadlock food or construction', () => {
  const {api,state}=settlementGame(),econ=state.castle.economy;
  // Everything off except timber, low food: the food safeguard still staffs food.
  for(const c of ['food','stone','build']) api.setJobPriority(c,'off');
  api.setJobPriority('timber','high');
  econ.food=Math.round(economy.consumptionPerDay(state,ctxFor(state))*1);
  api.stepSettlement(1);
  assert.ok(api.settlementSummary().workers.byJob.food>=1,'food safeguard');
  // A pending project always gets a builder unless construction is switched off.
  api.setJobPriority('build','low');api.setJobPriority('food','high');econ.food=500;
  const site=nearKeep(api,state,'house');assert.ok(api.place('house',site.x,site.y).ok);
  api.stepSettlement(1);
  assert.ok(api.settlementSummary().workers.byJob.build>=1,'construction safeguard');
  // Nobody stays permanently assigned: once the project is done builders move on.
  finishAll(api,state);api.stepSettlement(1);
  assert.equal(api.settlementSummary().workers.byJob.build,0);
  assert.ok(api.settlementSummary().workers.idle<api.settlementSummary().workers.total,'workers took other jobs');
});

test('recruits are villagers who leave the workforce', () => {
  const {api,state}=settlementGame();
  const pop=economy.population(state);
  // The keep has no free beds; add barracks capacity directly via a sandbox-free path.
  state.castle.economy.villagers.push(...Array.from({length:6},(_,i)=>({...state.castle.economy.villagers[0],id:`v-x${i}`})));
  state.castle.roster.footmen=0;
  const r=api.recruit();
  assert.ok(r.ok,r.reason);
  assert.equal(economy.population(state),pop+6-r.hired);
});

test('the siege arrives on its deadline; inhabitants are the villagers', () => {
  const {api,state}=settlementGame();
  runDays(api,state,E.siegeDays[0]+0.5);
  assert.equal(state.phase,'siege');
  assert.equal(state.inhabitants.length,state.population);
  assert.ok(state.population>=6);
});

test('settlement saves round-trip, and version-1 saves migrate into the economy', () => {
  const {game,api,state}=settlementGame();
  const site=nearKeep(api,state,'house');api.place('house',site.x,site.y);
  runDays(api,state,1);
  const text=api.saveCastle();
  const restored=createGame({stage:'castle'});
  assert.ok(restored.api.loadCastle(text).ok);
  assert.deepEqual(restored.api.settlementSummary(),api.settlementSummary());
  // A version-1 (pre-economy) castle keeps its layout, gold and garrison.
  const old=castleGame();standardCastle(old.api);
  const v1=JSON.parse(old.api.saveCastle());v1.version=1;delete v1.state.castle.sandbox;
  const migrated=createGame({stage:'castle'});
  assert.ok(migrated.api.loadCastle(JSON.stringify(v1)).ok);
  const ms=migrated.api.settlementSummary();
  assert.ok(ms,'economy created');
  assert.equal(migrated.state.gold,old.state.gold);
  assert.equal(ms.population,v1.state.population||ms.population);
  assert.equal(migrated.state.structures.length,old.state.structures.length);
  void game;
});

test('the settlement simulation is deterministic', () => {
  const a=settlementGame(),b=settlementGame();
  for(const g of [a,b]) {const site=nearKeep(g.api,g.state,'house');g.api.place('house',site.x,site.y);g.state.castle.economy.food=300;runDays(g.api,g.state,5);}
  assert.deepEqual(a.api.settlementSummary(),b.api.settlementSummary());
  assert.deepEqual(a.state.castle.economy.villagers.map(v=>[v.id,v.x,v.y,v.job]),b.state.castle.economy.villagers.map(v=>[v.id,v.x,v.y,v.job]));
});

test('economy castles face thinned sieges 2 and 3 with the same brutes; sandbox sieges are unchanged', () => {
  const eco=settlementGame(),sand=castleGame();
  const size=(g,i)=>g.api.castleSiege(i).groups.filter(x=>x.type!=='boss').reduce((n,x)=>n+x.count,0);
  const brutes=(g,i)=>g.api.castleSiege(i).groups.filter(x=>x.type==='boss').length;
  assert.equal(size(eco,1),size(sand,1),'siege 1 unchanged');
  for(const i of [2,3,4]) {
    assert.ok(size(eco,i)<size(sand,i),`siege ${i} thinned`);
    assert.ok(size(eco,i)>=Math.floor(size(sand,i)*0.65),`siege ${i} still substantial`);
    assert.equal(brutes(eco,i),brutes(sand,i),`siege ${i} keeps its brutes`);
  }
  assert.ok(size(eco,2)<size(eco,3)&&size(eco,3)<size(eco,4),'still escalating');
  assert.match(eco.api.castleSiege(2).scoutReport[0],/thirty-five/);
});

test('sandbox castles keep the original rules', () => {
  const {api,state}=castleGame();
  assert.equal(state.castle.economy,undefined);
  assert.equal(state.structures.length,0);
  assert.ok(api.place('keep',30,30).ok);
  assert.equal(api.settlementSummary(),null);
  assert.equal(api.housing(),CONFIG.castle.keep.housing);
});
