import { CONFIG } from '../../config.js';
import { CASTLE_MAP, CASTLE_SIZE } from '../../data/castle/map.js';
import { emit } from '../grid.js';
import { random } from '../rng.js';
import { field, goalsFor, nextNode, centerOf, navGraph } from './logistics.js';
import { terrainSpeed, tileGlyph } from './modifiers.js';

// Castle Builder settlement economy (prep phase only). Villagers are visible
// sim entities that walk to workplaces and construction projects on the same
// ground graph porters use; food, timber and stone accrue only while they are
// on site. Immigration, births and departures follow housing, food, safety and
// happiness. Everything here is pure and deterministic (sim RNG only).
const W=CASTLE_SIZE,N=W*W,INF=Infinity;
const E=()=>CONFIG.castle.economy;
const alive=s=>s&&!s.destroyed&&s.hp>0;
export const JOB_CATEGORIES=['food','timber','stone','build'];
export const PRIORITY_LEVELS=['off','low','normal','high'];
export const PRODUCTION_TYPES=['forager','woodcutter','stonemason','farm'];
// Road entries settlers use to arrive and leave (not the wilderness tracks).
const ENTRIES=CASTLE_MAP.spawns.filter(s=>/road|bridge/i.test(s.name));
const WALL_PIECES=['wall','highwall','gate','palisade','lowwall','spiked','golem','oil','retractable','launcher'];

export const economyOn=state=>!!state?.castle?.economy;
export const siegeDaysFor=index=>E().siegeDays[index-1]??E().laterSiegeDays;

function hidden(state,key,value) {
  Object.defineProperty(state,key,{value,writable:true,configurable:true,enumerable:false});
  return value;
}
const keepOf=state=>state.structures.find(s=>s.type==='keep'&&!s.destroyed);
const round2=n=>Math.round(n*100)/100;

// ---------- Creation ----------
export function createEconomy(state,ctx) {
  const e=E();
  state.castle.economy={day:0,siegeAt:siegeDaysFor(state.siegeIndex??1),speed:1,
    food:0,timber:e.startTimber,stone:e.startStone,
    priorities:{food:'normal',timber:'normal',stone:'normal',build:'normal'},
    villagers:[],projects:[],nextVillager:1,nextProject:1,
    arrival:0,births:0,starving:0,leaveClock:0,safetyMemory:0,allocClock:0,
    messages:[],status:{code:'growing',message:''},homeless:0};
  for(let i=0;i<e.startVillagers;i++) addVillager(state,'idle');
  state.castle.economy.food=Math.round(e.startFoodDays*mouths(state,ctx)*e.foodPerMouth);
  placeAtKeep(state);
  updateStatus(state,ctx,true);
  return state.castle.economy;
}

function addVillager(state,status,at=null) {
  const econ=state.castle.economy,keep=keepOf(state);
  const v={id:`villager-${econ.nextVillager++}`,x:at?.x??(keep?keep.x+1.5:32),y:at?.y??(keep?keep.y+keep.h+.5:32),
    job:null,slot:null,targetId:null,status,node:null,next:null};
  econ.villagers.push(v);
  return v;
}

// Puts every villager on a walkable tile around the keep (start, after sieges).
export function placeAtKeep(state) {
  const keep=keepOf(state);if(!keep) return;
  const graph=navGraph(state),spots=goalsFor(state,keep,graph).filter(n=>n<N&&!(n%W>=keep.x&&n%W<keep.x+keep.w&&Math.floor(n/W)>=keep.y&&Math.floor(n/W)<keep.y+keep.h));
  state.castle.economy.villagers.forEach((v,i)=>{
    const spot=spots.length?centerOf(spots[i%spots.length]):{x:keep.x-.5,y:keep.y+1.5};
    Object.assign(v,{x:spot.x,y:spot.y,node:null,next:null,job:null,slot:null,targetId:null,status:'idle'});
  });
}

// ---------- Queries ----------
export const population=state=>(state.castle?.economy?.villagers??[]).filter(v=>v.status!=='leaving').length;
export function mouths(state,ctx) {return population(state)+(ctx?.soldiers?.(state)??0);}
export function consumptionPerDay(state,ctx) {return mouths(state,ctx)*E().foodPerMouth;}
export function foodDays(state,ctx) {const c=consumptionPerDay(state,ctx);return c>0?state.castle.economy.food/c:INF;}

// Nearby resource tiles around a footprint (Chebyshev radius).
export function resourceTiles(type,x,y,w,h) {
  const job=E().jobs[type];if(!job?.tile) return null;
  let n=0;
  for(let ty=y-job.radius;ty<y+h+job.radius;ty++) for(let tx=x-job.radius;tx<x+w+job.radius;tx++) if(tileGlyph(tx,ty)===job.tile) n++;
  return n;
}
export function yieldFactor(type,x,y,w,h) {
  const job=E().jobs[type];if(!job?.tile) return 1;
  return Math.min(1,resourceTiles(type,x,y,w,h)/job.full);
}

function workplaces(state) {
  const keep=keepOf(state),list=[],jobs=E().jobs;
  if(alive(keep)) {
    list.push({id:'keep:forage',job:'keepForage',target:keep,factor:1,...jobs.keepForage});
    list.push({id:'keep:wood',job:'keepWood',target:keep,factor:1,...jobs.keepWood});
  }
  for(const s of state.structures) if(alive(s)&&jobs[s.type]) {
    s.yieldFactor??=round2(yieldFactor(s.type,s.x,s.y,s.w,s.h));
    list.push({id:s.id,job:s.type,target:s,factor:s.yieldFactor,...jobs[s.type]});
  }
  return list;
}

function slotsByCategory(state) {
  const out={food:[],timber:[],stone:[],build:[]};
  for(const wp of workplaces(state)) for(let i=0;i<wp.slots;i++) out[wp.category].push({key:`${wp.id}#${i}`,wp,value:wp.rate*wp.factor});
  for(const c of ['food','timber','stone']) out[c].sort((a,b)=>b.value-a.value||(a.key<b.key?-1:1));
  for(const p of state.castle.economy.projects) if(p.status!=='blocked') for(let i=0;i<E().buildersPerProject;i++) out.build.push({key:`${p.id}#${i}`,project:p,value:0});
  return out;
}

// ---------- Workforce allocation ----------
// Deterministic: safeguards first (food when reserves are low, one builder
// whenever a project waits), then the remaining workers spread over open slots
// by priority weight. Villagers keep their current slot when it is still wanted.
export function allocate(state,ctx) {
  const econ=state.castle.economy,e=E(),slots=slotsByCategory(state);
  const workers=econ.villagers.filter(v=>v.status!=='arriving'&&v.status!=='leaving');
  const target={food:0,timber:0,stone:0,build:0};let left=workers.length;
  const cap=c=>slots[c].length;
  const consumption=consumptionPerDay(state,ctx);
  if(foodDays(state,ctx)<e.foodSafeguardDays&&cap('food')) {
    let produced=0,k=0;
    while(k<cap('food')&&k<left&&produced<consumption) {produced+=slots.food[k].value;k++;}
    target.food=Math.max(k,Math.min(1,left));left-=target.food;
  }
  if(cap('build')&&econ.priorities.build!=='off'&&left>0) {target.build=1;left--;}
  while(left>0) {
    let best=null,bestScore=0;
    for(const c of JOB_CATEGORIES) {
      const w=e.weights[econ.priorities[c]]??0;
      if(!w||target[c]>=cap(c)) continue;
      const score=w/(target[c]+1);
      if(score>bestScore) {best=c;bestScore=score;}
    }
    if(!best) break;
    target[best]++;left--;
  }
  const wanted=new Map();
  for(const c of JOB_CATEGORIES) for(const s of slots[c].slice(0,target[c])) wanted.set(s.key,{...s,category:c});
  const free=[];
  for(const v of workers) {
    if(v.slot&&wanted.has(v.slot)) {wanted.delete(v.slot);continue;}
    free.push(v);
  }
  const open=[...wanted.values()];
  for(const v of free) {
    const slot=open.shift();
    if(slot) assign(v,slot);
    else if(v.job) {v.job=null;v.slot=null;v.targetId='keep';v.status='walking';v.next=null;}
  }
  econ.target=target;
  return target;
}

function assign(v,slot) {
  v.job=slot.category;v.slot=slot.key;v.next=null;
  v.targetId=slot.project?slot.project.id:slot.wp.target.id;
  v.workplace=slot.project?null:slot.wp.id;
  v.status='walking';
}

// ---------- Movement ----------
function rectFor(state,targetId) {
  // Keep jobs and idling happen in the yard around the keep, not inside it.
  if(targetId==='keep') {const k=keepOf(state);return k?{id:'keep-yard',type:'site',x:k.x,y:k.y,w:k.w,h:k.h}:null;}
  if(targetId?.startsWith?.('exit:')) {const p=ENTRIES[Number(targetId.slice(5))]??ENTRIES[0];return {id:targetId,type:'exit',x:p.x,y:p.y,w:1,h:1,exit:true};}
  return state.structures.find(s=>s.id===targetId&&alive(s))??state.castle.economy.projects.find(p=>p.id===targetId)??null;
}

function fieldFor(state,target) {
  const revision=state.flowRevision??0;
  const cache=state.econFields?.revision===revision?state.econFields:hidden(state,'econFields',{revision,map:new Map()});
  const key=`${target.id}@${target.x},${target.y}`;
  let f=cache.map.get(key);
  if(!f) {
    const graph=navGraph(state);
    const goals=target.exit?[target.y*W+target.x]:goalsFor(state,target.type==='project'?{...target,type:'site'}:target,graph);
    f=field(state,goals.filter(g=>g>=N||graph.walk[g]));
    cache.map.set(key,f);
    if(cache.map.size>80) cache.map.delete(cache.map.keys().next().value);
  }
  return f;
}

function moveVillager(state,v,target,dt) {
  const f=fieldFor(state,target),graph=f.graph;
  let node=v.node??(Math.floor(v.y)*W+Math.floor(v.x));
  if(node>=N&&!graph.wall.has(node-N)) node-=N;
  if(v.next!=null&&(v.next<N?!graph.walk[v.next]:!graph.wall.has(v.next-N))) v.next=null;
  v.node=node;
  if(v.next==null) {
    if(!(f.dist[node]<INF)) {
      // Stranded (a building finished on their tile): step to the goal.
      const goal=[...Array(2*N).keys()].find(i=>f.dist[i]===0);
      if(goal==null) return 'blocked';
      const p=centerOf(goal);v.x=p.x;v.y=p.y;v.node=goal;return 'arrived';
    }
    if(f.dist[node]===0) return 'arrived';
    v.next=nextNode(f,node);
    if(v.next==null) return 'arrived';
  }
  const p=centerOf(v.next),speed=E().villagerSpeed*(v.next<N?terrainSpeed(state,Math.floor(p.x),Math.floor(p.y)):1);
  const dx=p.x-v.x,dy=p.y-v.y,length=Math.hypot(dx,dy),move=Math.min(length,speed*dt);
  if(length>0) {v.x+=dx/length*move;v.y+=dy/length*move;}
  if(move>=length-1e-9) {v.x=p.x;v.y=p.y;v.node=v.next;v.next=null;}
  return 'moving';
}

// ---------- Projects ----------
export function addProject(state,spec) {
  const econ=state.castle.economy;
  const work=CONFIG.castle.buildWork[spec.tool??spec.type]??CONFIG.castle.buildWork.default;
  const p={id:`project-${econ.nextProject++}`,type:'project',tool:spec.tool??spec.type,buildType:spec.type,
    x:spec.x,y:spec.y,w:spec.w??1,h:spec.h??1,options:spec.options??null,
    paid:{gold:spec.cost?.gold??0,timber:spec.cost?.timber??0,stone:spec.cost?.stone??0},
    workRequired:work,workDone:0,status:'waiting',reason:''};
  econ.projects.push(p);
  emit(state,'projectPlaced',{projectId:p.id,tool:p.tool,x:p.x,y:p.y});
  return p;
}
export const projectAt=(state,x,y)=>(state.castle?.economy?.projects??[]).find(p=>x>=p.x&&y>=p.y&&x<p.x+p.w&&y<p.y+p.h)??null;
export const projectOverlaps=(state,x,y,w,h)=>(state.castle?.economy?.projects??[]).some(p=>x<p.x+p.w&&x+w>p.x&&y<p.y+p.h&&y+h>p.y);

export function cancelProject(state,id) {
  const econ=state.castle?.economy,p=econ?.projects.find(q=>q.id===id);
  if(!p) return {ok:false,reason:'No construction project there'};
  if(state.phase!=='prep') return {ok:false,reason:'Cancel construction during preparation'};
  econ.projects.splice(econ.projects.indexOf(p),1);
  state.gold+=p.paid.gold;econ.timber+=p.paid.timber;econ.stone+=p.paid.stone;
  releaseBuilders(state,p.id);
  emit(state,'projectCancelled',{projectId:p.id});
  return {ok:true,refund:{...p.paid}};
}

function releaseBuilders(state,projectId) {
  for(const v of state.castle.economy.villagers) if(v.targetId===projectId) {v.job=null;v.slot=null;v.targetId='keep';v.status='walking';v.next=null;}
}

function completeProject(state,ctx,p) {
  const result=ctx.complete(p);
  if(!result?.ok) {p.status='blocked';p.reason=result?.reason??'Cannot be completed here';releaseBuilders(state,p.id);return false;}
  const econ=state.castle.economy;
  econ.projects.splice(econ.projects.indexOf(p),1);
  releaseBuilders(state,p.id);
  message(state,'projectComplete',`${ctx.label?.(p.tool)??p.tool} completed.`);
  emit(state,'projectComplete',{projectId:p.id,tool:p.tool,x:p.x,y:p.y,structureId:result.structure?.id});
  econ.allocClock=0;
  return true;
}

// ---------- Safety & happiness ----------
export function safety(state) {
  const s=E().safety,econ=state.castle.economy;
  let towers=0,wall=0;
  for(const x of state.structures) if(alive(x)) {
    if(x.type==='tower') towers+=x.variant==='watch'?s.watchtower:s.tower;
    else if(WALL_PIECES.includes(x.type)) wall++;
  }
  const structural=s.base+Math.min(s.towerCap,towers)+Math.min(s.wallCap,wall*s.wallPiece);
  return Math.round(Math.max(0,Math.min(100,structural+(econ?.safetyMemory??0))));
}
export function happiness(state,ctx) {
  const h=E().happiness,e=E(),econ=state.castle.economy,days=foodDays(state,ctx);
  const food=econ.food<=0?0:days>=e.foodDaysGood?h.fed:days>=e.foodDaysLow?h.low:h.hungry;
  const housed=population(state)<=ctx.housing(state)?h.housed:h.homeless;
  return Math.round(Math.max(0,Math.min(100,h.base+food+housed+safety(state)*h.safety)));
}

export function growthFactors(state,ctx) {
  const e=E(),econ=state.castle.economy,days=foodDays(state,ctx),free=ctx.housing(state)-population(state);
  const foodF=econ.food<=0?0:days>=e.foodDaysGood?1:days>=e.foodDaysLow?.5:0;
  const safetyF=.5+safety(state)/100,happyF=.75+happiness(state,ctx)/200;
  const rate=free>0?e.immigrationBase*foodF*safetyF*happyF:0;
  return {free,days,foodF,safetyF,happyF,rate};
}

const STATUS={
  starving:'Food has run out — villagers are going hungry and some may leave.',
  housing:'Population growth halted: insufficient housing.',
  food_shortage:'Food shortages are discouraging immigration.',
  food_low:'Low food reserves are slowing immigration.',
  unsafe:'Settlers fear the open frontier — towers and walls would reassure them.',
  growing:'New settlers are arriving.',
};
function updateStatus(state,ctx,silent=false) {
  const econ=state.castle.economy,g=growthFactors(state,ctx),e=E();
  const code=econ.food<=0?'starving':g.free<=0?'housing':g.days<e.foodDaysLow?'food_shortage':g.days<e.foodDaysGood?'food_low':safety(state)<e.safety.unsafe?'unsafe':'growing';
  if(econ.status.code!==code&&!silent) message(state,`status:${code}`,STATUS[code]);
  econ.status={code,message:STATUS[code]};
}

export function message(state,code,text) {
  const econ=state.castle.economy;
  econ.messages.push({code,text,day:round2(econ.day)});
  if(econ.messages.length>E().messages) econ.messages.splice(0,econ.messages.length-E().messages);
}

// ---------- Step ----------
// Advances the settlement by dt sim-seconds. Returns {siegeDue}.
export function stepEconomy(state,dt,ctx) {
  const econ=state.castle.economy,e=E();
  let remaining=dt;
  while(remaining>1e-9) {
    const step=Math.min(.25,remaining);remaining-=step;
    stepOnce(state,step,ctx);
    if(econ.day>=econ.siegeAt) return {siegeDue:true};
  }
  return {siegeDue:econ.day>=econ.siegeAt};
}

function stepOnce(state,dt,ctx) {
  const econ=state.castle.economy,e=E(),days=dt/e.daySeconds;
  econ.day+=days;
  econ.allocClock-=dt;
  if(econ.allocClock<=0) {econ.allocClock=e.allocInterval;allocate(state,ctx);}
  const work=econ.food<=0?e.starvingWork:1;
  const wps=new Map(workplaces(state).map(w=>[w.id,w]));
  for(const v of [...econ.villagers]) {
    const target=rectFor(state,v.targetId);
    if(v.status==='leaving') {
      if(!target||moveVillager(state,v,target,dt)!=='moving') econ.villagers.splice(econ.villagers.indexOf(v),1);
      continue;
    }
    if(!target) {if(v.targetId&&v.targetId!=='keep') {v.job=null;v.slot=null;v.targetId='keep';v.status='walking';}continue;}
    if(v.status==='working') {
      if(v.job==='build') {
        const p=econ.projects.find(q=>q.id===v.targetId);
        if(p) {p.workDone+=dt*work;p.status='building';}
      } else {
        const wp=wps.get(v.workplace);
        if(wp) econ[wp.category]+=wp.rate*wp.factor*work*days;
      }
      continue;
    }
    const r=moveVillager(state,v,target,dt);
    if(r!=='moving') {
      if(v.status==='arriving') {v.status='idle';v.targetId=null;}
      else if(v.job) v.status='working';
      else {v.status='idle';v.targetId=null;}
    }
  }
  for(const p of [...econ.projects]) if(p.status!=='blocked'&&p.workDone>=p.workRequired) completeProject(state,ctx,p);
  for(const p of econ.projects) if(p.status==='building'&&!econ.villagers.some(v=>v.targetId===p.id&&v.status==='working')) p.status='waiting';
  // Consumption and starvation.
  econ.food=Math.max(0,econ.food-consumptionPerDay(state,ctx)*days);
  if(econ.food<=0) {
    econ.starving+=days;
    if(econ.starving>=e.leaveAfterDays) {
      econ.leaveClock+=days;
      if(econ.leaveClock>=1||econ.starving-days<e.leaveAfterDays) {econ.leaveClock=0;depart(state);}
    }
  } else {econ.starving=0;econ.leaveClock=0;}
  // Immigration and births.
  const g=growthFactors(state,ctx);
  if(g.free>0) econ.arrival+=g.rate*days;
  if(econ.arrival>=1&&g.free>0) {
    const group=Math.min(g.free,Math.floor(econ.arrival),1+Math.floor(random(state)*e.maxArrivalGroup));
    econ.arrival-=group;
    const entry=Math.floor(random(state)*ENTRIES.length),p=ENTRIES[entry];
    for(let i=0;i<group;i++) {const v=addVillager(state,'arriving',{x:p.x+.5,y:p.y+.5});v.targetId='keep';}
    message(state,'settlersArrived',group===1?'A new settler is arriving.':`${group} new settlers are arriving.`);
    emit(state,'settlersArrived',{count:group,x:p.x,y:p.y});
  }
  if(g.free<=0) econ.arrival=Math.min(econ.arrival,.99);
  if(happiness(state,ctx)>=e.birthHappiness&&g.days>=e.foodDaysGood&&g.free>0) {
    econ.births+=days*population(state)/10/e.birthDays;
    if(econ.births>=1) {econ.births-=1;addVillager(state,'idle');placeNew(state);message(state,'birth','A child is born in the settlement.');emit(state,'villagerBorn',{});}
  }
  // Event memory (victories, losses) fades back toward the structural level.
  const decay=e.safety.decayPerDay*days;
  econ.safetyMemory=econ.safetyMemory>0?Math.max(0,econ.safetyMemory-decay):Math.min(0,econ.safetyMemory+decay);
  econ.homeless=Math.max(0,population(state)-ctx.housing(state));
  updateStatus(state,ctx);
}

function placeNew(state) {
  const v=state.castle.economy.villagers.at(-1),keep=keepOf(state);
  if(!keep) return;
  const spots=goalsFor(state,keep).filter(n=>n<N);
  const n=spots.find(i=>!(i%W>=keep.x&&i%W<keep.x+keep.w&&Math.floor(i/W)>=keep.y&&Math.floor(i/W)<keep.y+keep.h));
  if(n!=null) {const p=centerOf(n);v.x=p.x;v.y=p.y;}
}

function depart(state) {
  const econ=state.castle.economy;
  if(population(state)<=E().populationFloor) return false;
  const order=v=>v.status==='idle'?0:v.job==='build'?1:v.job==='stone'?2:v.job==='timber'?3:4;
  const v=econ.villagers.filter(x=>x.status!=='leaving'&&x.status!=='arriving').sort((a,b)=>order(a)-order(b))[0];
  if(!v) return false;
  v.status='leaving';v.job=null;v.slot=null;v.next=null;
  v.targetId=`exit:${Math.floor(random(state)*ENTRIES.length)}`;
  message(state,'villagerLeft','A hungry villager has left the settlement.');
  emit(state,'villagerLeft',{id:v.id});
  return true;
}

// ---------- Siege hooks ----------
// Removes villagers killed in a siege and applies safety memory.
export function afterSiege(state,ctx,{victory,civiliansLost,buildingsLost}) {
  const econ=state.castle.economy,s=E().safety;
  for(let i=0;i<civiliansLost&&econ.villagers.length;i++) econ.villagers.pop();
  const before=safety(state);
  econ.safetyMemory+=(victory?s.victory:0)-civiliansLost*s.civilianLost-buildingsLost*s.buildingLost;
  econ.siegeAt=econ.day+siegeDaysFor(state.siegeIndex);
  econ.villagers=econ.villagers.filter(v=>v.status!=='leaving');
  placeAtKeep(state);
  if(victory&&safety(state)>=before) message(state,'safetyUp','Successful defense has improved settlement safety.');
  if(civiliansLost) message(state,'losses',`${civiliansLost} villager${civiliansLost>1?'s':''} fell in the siege.`);
  econ.allocClock=0;
  updateStatus(state,ctx,true);
}

// ---------- Summary ----------
export function summary(state,ctx) {
  const econ=state.castle.economy,g=growthFactors(state,ctx),byJob={food:0,timber:0,stone:0,build:0};
  const wps=new Map(workplaces(state).map(w=>[w.id,w]));let idle=0;const perDay={food:0,timber:0,stone:0};
  for(const v of econ.villagers) {
    if(v.status==='arriving'||v.status==='leaving') continue;
    if(v.job) byJob[v.job]++;else idle++;
    const wp=v.job&&v.job!=='build'?wps.get(v.workplace):null;
    if(wp) perDay[wp.category]+=wp.rate*wp.factor;
  }
  const consumption=consumptionPerDay(state,ctx);
  return {day:Math.floor(econ.day)+1,dayFraction:econ.day%1,daysUntilSiege:Math.max(0,econ.siegeAt-econ.day),speed:econ.speed,
    population:population(state),housing:ctx.housing(state),arriving:econ.villagers.filter(v=>v.status==='arriving').length,
    workers:{total:econ.villagers.filter(v=>v.status!=='arriving'&&v.status!=='leaving').length,idle,byJob},
    food:{stock:Math.floor(econ.food),perDay:round2(perDay.food),consumption:round2(consumption),days:consumption>0?round2(econ.food/consumption):null},
    timber:Math.floor(econ.timber),stone:Math.floor(econ.stone),production:{timber:round2(perDay.timber),stone:round2(perDay.stone)},
    safety:safety(state),happiness:happiness(state,ctx),
    growth:{...econ.status,ratePerDay:round2(g.rate)},homeless:econ.homeless,
    projects:econ.projects.map(p=>({id:p.id,tool:p.tool,x:p.x,y:p.y,w:p.w,h:p.h,progress:round2(Math.min(1,p.workDone/p.workRequired)),
      builders:econ.villagers.filter(v=>v.targetId===p.id&&v.status==='working').length,status:p.status,reason:p.reason})),
    priorities:{...econ.priorities},messages:econ.messages.slice(-6)};
}
