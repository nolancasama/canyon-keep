import { CONFIG } from '../../config.js';
import { CASTLE_MAP, CASTLE_SIZE, directionName } from '../../data/castle/map.js';
import { castleSiege } from '../../data/castle/sieges.js';
import { structureAt, isWalkable, blocksStructure, emit } from '../grid.js';
import * as build from '../build.js';
import { createInhabitants } from '../inhabitants.js';
import { createSiegeState } from '../siege.js';
import { normalizeSkills, SKILLS } from '../frontier/skills.js';
import { resetMechanisms } from '../mechanisms.js';
import { startLogistics, stepLogistics, adjacencyBonuses, ensureStock, adjacent, porterTarget, capacity } from './logistics.js';
import { stepDefenses, murderHolePlacement, installMurderHoles } from './defenses.js';
import { tileGlyph } from './modifiers.js';
import * as economy from './economy.js';

const W=CASTLE_SIZE;
const rules=()=>CONFIG.castle;
const alive=s=>s&&!s.destroyed&&s.hp>0;
const fail=(reason,cost=0)=>({ok:false,valid:false,reason,cost});
const key=(x,y)=>`${x},${y}`;
export const SETTLEMENT=['keep','house','farm','barracks','armory','blacksmith','stables','depot','forager','woodcutter','stonemason'];
export const ROAD_TOOLS=['dirt','paved','courtyard','clearroad'];
export const CASTLE_SAVE_VERSION=2;
const econOn=economy.economyOn;
// Hooks the economy module uses without importing castle.js (no cycle).
export const ctxFor=state=>({
  housing:s=>housing(s),
  soldiers:s=>soldierCount(s),
  complete:project=>completeProject(state,project),
  label:tool=>toolLabel(tool),
});
const round1=n=>Math.round(n*10)/10;
function syncPopulation(state) {state.population=econOn(state)?economy.population(state):housing(state);}
export const toolLabel=type=>({watchtower:'Watchtower',palisade:'Wooden palisade',tower:'Archer tower',wall:'Wall',
  lowwall:'Low wall',highwall:'High wall',gate:'Gate',stairs:'Wall stairs',oil:'Boiling-oil station'})[type]??labelFor(type);
const contains=(s,x,y)=>x>=s.x&&y>=s.y&&x<s.x+s.w&&y<s.y+s.h;
const overlaps=(a,b)=>a.x<b.x+b.w&&a.x+a.w>b.x&&a.y<b.y+b.h&&a.y+a.h>b.y;
const SKILL_LABELS={structural:'Structural',field:'Field engineering',mechanical:'Mechanical'};
export const CASTLE_SKILLS=SKILLS.filter(s=>s!=='communication');

export function settlementCost(type) {
  return type==='keep'?0:rules().buildings[type]??CONFIG.structures[type]?.cost??0;
}

export function initializeCastle(state,options={}) {
  const roads={};
  for(const p of CASTLE_MAP.roads) roads[key(p.x,p.y)]='dirt';
  state.stageId='frontier';
  state.castle={version:CASTLE_SAVE_VERSION,name:options.name??'Your Fortress',keepPlaced:false,roads,priority:'balanced',
    rally:{used:false,active:false,remaining:0},roster:{footmen:0,archers:0,cavalry:0},history:[],
    supplyFactor:1,skillPoints:0,campaignComplete:false,announcedLanes:[],requests:{},repairJobs:[],supplyLog:[]};
  state.gold=rules().startingGold;state.prepGold=state.gold;
  state.structures=[];state.inhabitants=[];state.population=0;
  state.guards=[];state.archers=[];state.cavalry=[];state.militia=[];state.porters=[];
  state.skills=normalizeSkills(options.skills);
  state.scoutReport={siegeIndex:1,bullets:[...castleSiege(1,!!state.castle?.economy).scoutReport]};
  state.rubble=[];state.attackMarkers=[];
  // Sandbox keeps the original rules: place the keep yourself, gold only,
  // instant construction, no settlement clock. Mechanics tests use it.
  if(options.sandbox) {state.castle.sandbox=true;return state;}
  startSettlement(state);
  return state;
}

// A new settlement: a small keep already stands near the zone centre with six
// villagers, a week of food and timber for a few huts.
function startSettlement(state) {
  state.gold=rules().economy.startGold;state.prepGold=state.gold;
  if(!keepOf(state)) {
    const spot=keepSite(state);
    if(spot) placeSettlement(state,'keep',spot.x,spot.y);
  }
  economy.createEconomy(state,ctxFor(state));
  state.population=economy.population(state);
  enlargeKeepReserve(state);
}
function enlargeKeepReserve(state) {
  const keep=keepOf(state);if(!keep) return;
  keep.reserveAmmo=rules().economy.keepAmmo;ensureStock(keep);keep.stock.ammo=keep.reserveAmmo;
}
function keepSite(state) {
  const z=CASTLE_MAP.zone,cx=z.x+z.w/2,cy=z.y+z.h/2,candidates=[];
  for(let y=z.y;y<=z.y+z.h-3;y++) for(let x=z.x;x<=z.x+z.w-3;x++) candidates.push({x,y,d:Math.hypot(x+1.5-cx,y+1.5-cy)});
  candidates.sort((a,b)=>a.d-b.d||a.y-b.y||a.x-b.x);
  return candidates.find(c=>settlementPlacement(state,'keep',c.x,c.y).ok)??null;
}

// ---------- Settlement queries ----------
export const keepOf=state=>state.structures.find(s=>s.type==='keep'&&!s.destroyed);
export function housing(state) {
  const e=econOn(state),keepRoom=e?rules().economy.keepHousing:rules().keep.housing,houseRoom=e?rules().economy.houseHousing:rules().houseHousing;
  return state.structures.reduce((n,s)=>n+(alive(s)?s.type==='keep'?keepRoom:s.type==='house'?houseRoom:0:0),0);
}
export function foodSupply(state) {
  return state.structures.reduce((n,s)=>n+(alive(s)?s.type==='keep'?rules().keep.food:s.type==='farm'?rules().farmFood:0:0),0);
}
export function garrisonCapacity(state) {
  const cap={footmen:0,archers:0,cavalry:0};
  for(const s of state.structures) if(alive(s)) {
    if(s.type==='keep') for(const k in cap) cap[k]+=rules().keep.garrison[k];
    if(s.type==='barracks') {cap.footmen+=rules().barracks.footmen;cap.archers+=rules().barracks.archers;}
    if(s.type==='stables') cap.cavalry+=rules().stables.cavalry;
  }
  return cap;
}
export function soldierCount(state) {const r=state.castle.roster;return r.footmen+r.archers+r.cavalry;}
export function militiaCount(state) {
  return Math.min(rules().maxMilitia,Math.floor(state.structures.filter(s=>s.type==='house'&&alive(s)).length/rules().militiaPerHouses));
}
export function foodBalance(state) {
  if(econOn(state)) {
    // Per-day production of assigned workers against per-day consumption;
    // the battle factor comes from stored food (one day stored = full strength).
    const s=economy.summary(state,ctxFor(state)),demand=s.food.consumption;
    return {supply:s.food.perDay,demand,factor:demand>0?Math.min(1,state.castle.economy.food/demand):1,
      surplus:round1(s.food.perDay-demand),stock:s.food.stock,days:s.food.days};
  }
  const supply=foodSupply(state),demand=housing(state)+soldierCount(state)+militiaCount(state);
  return {supply,demand,factor:demand>0?Math.min(1,supply/demand):1,surplus:supply-demand};
}
export function recruitCost(state) {
  const cap=garrisonCapacity(state),r=state.castle.roster;
  return Object.keys(cap).reduce((n,k)=>n+Math.max(0,cap[k]-r[k])*rules().recruit[k],0);
}

// With the settlement economy, every recruit is a villager who leaves the
// workforce; recruiting stops while only a few workers would remain.
export function recruitableVillagers(state) {
  if(!econOn(state)) return Infinity;
  return Math.max(0,economy.population(state)-rules().economy.minWorkersAfterRecruit);
}
export function recruit(state) {
  if(!state.castle||state.phase!=='prep') return fail('Recruit during preparation');
  const cap=garrisonCapacity(state),r=state.castle.roster;let hired=0,spent=0;
  const econ=state.castle.economy;
  for(const type of ['footmen','archers','cavalry']) while(r[type]<cap[type]&&state.gold>=rules().recruit[type]&&recruitableVillagers(state)>0) {
    r[type]++;state.gold-=rules().recruit[type];spent+=rules().recruit[type];hired++;
    if(econ) {
      const order=v=>v.status==='idle'?0:v.job==='build'?2:1;
      const v=econ.villagers.filter(x=>x.status!=='leaving'&&x.status!=='arriving').sort((a,b)=>order(a)-order(b))[0];
      econ.villagers.splice(econ.villagers.indexOf(v),1);econ.allocClock=0;
    }
  }
  if(econ) state.population=economy.population(state);
  if(!hired) return fail(!recruitCost(state)?'Garrison already at capacity':recruitableVillagers(state)<1?`Too few villagers — recruits leave the workforce (keep at least ${rules().economy.minWorkersAfterRecruit})`:'Not enough gold to recruit');
  emit(state,'recruit',{hired,spent});
  return {ok:true,hired,spent};
}

// ---------- Placement ----------
const buildableGlyph=(type,x,y)=>type==='farm'?tileGlyph(x,y)==='.':'.h'.includes(tileGlyph(x,y));
function nearSpawn(x,y) {return CASTLE_MAP.spawns.some(p=>Math.max(Math.abs(p.x-x),Math.abs(p.y-y))<CONFIG.spawnSafeColumns);}

// Every settlement building keeps at least one walkable door tile, so a dense
// street plan can never seal a building off from porters and defenders.
function keepsAccess(state,candidate) {
  const blocked=(x,y)=>x<0||y<0||x>=W||y>=W||!isWalkable(x,y,state)||contains(candidate,x,y)||blocksStructure(structureAt(state,x,y))&&!['gate','keep'].includes(structureAt(state,x,y).type);
  const buildings=[candidate,...state.structures.filter(s=>alive(s)&&SETTLEMENT.includes(s.type)&&overlapsRing(s,candidate))];
  return buildings.every(b=>{
    for(let x=b.x;x<b.x+b.w;x++) for(const y of [b.y-1,b.y+b.h]) if(!blocked(x,y)) return true;
    for(let y=b.y;y<b.y+b.h;y++) for(const x of [b.x-1,b.x+b.w]) if(!blocked(x,y)) return true;
    return false;
  });
}
const overlapsRing=(s,c)=>overlaps({x:s.x-1,y:s.y-1,w:s.w+2,h:s.h+2},c);

export function settlementPlacement(state,type,x,y) {
  const def=CONFIG.structures[type],cost=settlementCost(type);
  if(state.phase!=='prep') return fail('Construction is available during preparation',cost);
  if(!Number.isInteger(x)||!Number.isInteger(y)) return fail('Choose a map tile',cost);
  const footprint={type,x,y,w:def.w,h:def.h};
  if(type==='keep') {
    if(keepOf(state)) return fail('The keep is already placed — it is the permanent centre of the castle');
    const z=CASTLE_MAP.zone;
    if(x<z.x||y<z.y||x+def.w>z.x+z.w||y+def.h>z.y+z.h) return fail('Place the keep inside the marked central construction zone');
  } else if(!keepOf(state)) return fail('Place the keep first',cost);
  for(let ty=y;ty<y+def.h;ty++) for(let tx=x;tx<x+def.w;tx++) {
    if(tx<0||ty<0||tx>=W||ty>=W) return fail('Stay inside the map',cost);
    if(!buildableGlyph(type,tx,ty)) return fail(type==='farm'?'Farms need open, flat land':'Build on open ground or highland',cost);
    if(nearSpawn(tx,ty)) return fail('Keep the map entry clear',cost);
    if(state.castle.roads[key(tx,ty)]) return fail('A road runs here — clear it first or build beside it',cost);
    const other=state.structures.find(s=>contains(s,tx,ty));
    if(other) return fail(other.destroyed||other.hp<=0?'Ruins occupy this ground — repair or clear them':'Another structure occupies this tile',cost);
  }
  if(!keepsAccess(state,footprint)) return fail('Would leave a building without any door to the street',cost);
  if(state.gold<cost) return fail('Not enough gold',cost);
  return {ok:true,valid:true,reason:'',cost,bonuses:adjacencyBonuses(state,footprint)};
}

export function placeSettlement(state,type,x,y) {
  const check=settlementPlacement(state,type,x,y);
  if(!check.ok) return check;
  const def=CONFIG.structures[type],hp=type==='keep'?rules().keep.hp:def.hp;
  const structure={id:type==='keep'?'keep':`${type}-${state.nextId++}`,type,x,y,w:def.w,h:def.h,hp,maxHp:hp,
    cost:check.cost,paidCost:check.cost,destroyed:false,castle:true,label:labelFor(type)};
  state.structures.push(structure);ensureStock(structure);
  if(['keep','armory','blacksmith'].includes(type)) for(const r of ['ammo','repair']) structure.stock[r]=CONFIG.castle.supplies[type][r]??0;
  state.gold-=check.cost;state.flowRevision=(state.flowRevision??0)+1;
  if(type==='keep') {
    state.castle.keepPlaced=true;
    // The keep's own household guard arrives with it.
    for(const k of ['footmen','archers','cavalry']) state.castle.roster[k]=Math.max(state.castle.roster[k],rules().keep.garrison[k]);
  }
  syncPopulation(state);
  emit(state,'build',{structureId:structure.id,typeOfStructure:type,x,y});
  return {...check,structure};
}
const labelFor=type=>({keep:'The Keep',house:'Houses',farm:'Farm',barracks:'Barracks',armory:'Armory',blacksmith:'Blacksmith',stables:'Stables',depot:'Supply Depot',
  forager:"Forager's Hut",woodcutter:"Woodcutter's Camp",stonemason:'Stonemason'})[type]??type;

export function roadPlacement(state,tool,x,y) {
  if(state.phase!=='prep') return fail('Roads are laid during preparation');
  if(!Number.isInteger(x)||!Number.isInteger(y)||x<0||y<0||x>=W||y>=W) return fail('Choose a map tile');
  const current=state.castle.roads[key(x,y)];
  if(tool==='clearroad') return current?{ok:true,valid:true,reason:'',cost:0}:fail('No road here');
  const cost=rules().roads[tool].cost;
  if(!isWalkable(x,y,state)||'BF'.includes(tileGlyph(x,y))) return fail('Roads need solid, open ground');
  const s=structureAt(state,x,y);
  if(s&&blocksStructure(s)&&s.type!=='gate') return fail('A building or wall stands here');
  if(current===tool) return {ok:true,valid:true,reason:'',cost:0,skipped:true};
  if(state.gold<cost) return fail('Not enough gold',cost);
  return {ok:true,valid:true,reason:'',cost};
}

export function placeRoad(state,tool,x,y) {
  const check=roadPlacement(state,tool,x,y);
  if(!check.ok||check.skipped) return check;
  if(tool==='clearroad') delete state.castle.roads[key(x,y)];else state.castle.roads[key(x,y)]=tool;
  state.gold-=check.cost;state.flowRevision=(state.flowRevision??0)+1;
  return check;
}

// The watchtower is a tower with a wooden variant's price and statistics.
const watchDiff=state=>build.price(state,'tower')-rules().watchtower.gold;
const baseTool=tool=>tool==='watchtower'?'tower':tool;
export const footprintOf=tool=>{const d=CONFIG.structures[baseTool(tool)];return {w:d?.w??1,h:d?.h??1};};

// Original, instant placement (sandbox mode and project completion).
export function placementNow(state,tool,x,y,options) {
  if(ROAD_TOOLS.includes(tool)) return roadPlacement(state,tool,x,y);
  if(SETTLEMENT.includes(tool)) return settlementPlacement(state,tool,x,y);
  if(tool==='murderholes') return murderHolePlacement(state,x,y);
  if(state.phase==='prep'&&!keepOf(state)) return fail('Place the keep first');
  const type=baseTool(tool);
  if(state.phase==='prep'&&state.castle.roads[key(x,y)]&&CONFIG.structures[type]?.blocks!==false&&type!=='gate'&&!CONFIG.structures[type]?.family) return fail('A road runs here — clear it first');
  if(tool==='watchtower') {
    const view=Object.create(state);view.gold=state.gold+watchDiff(state);
    const r=build.placement(view,'tower',x,y,options);
    return {...r,cost:Math.max(0,(r.cost??0)-watchDiff(state))};
  }
  return build.placement(state,tool,x,y,options);
}

export function placeNow(state,tool,x,y,options) {
  if(ROAD_TOOLS.includes(tool)) return placeRoad(state,tool,x,y);
  if(SETTLEMENT.includes(tool)) return placeSettlement(state,tool,x,y);
  if(tool==='murderholes') return installMurderHoles(state,x,y);
  const check=placementNow(state,tool,x,y,options);
  if(!check.ok&&!check.valid) return check;
  const type=baseTool(tool),diff=tool==='watchtower'?watchDiff(state):0;
  state.gold+=diff;
  const result=build.place(state,type,x,y,options);
  if(!result.structure) state.gold-=diff;
  if(result.structure) {
    if(tool==='watchtower') {
      const w=rules().watchtower;
      Object.assign(result.structure,{variant:'watch',hp:w.hp,maxHp:w.hp,cost:w.gold,paidCost:w.gold});
      result.cost=Math.max(0,(result.cost??0)-diff);
    }
    // Walls over a road keep the road surface beneath their gate; others clear it.
    if(CONFIG.structures[type]?.blocks!==false&&type!=='gate') delete state.castle.roads[key(x,y)];
    ensureStock(result.structure);
  }
  return result;
}

// ---------- Settlement economy: materials, unlocks and construction projects ----------
export const materialCost=tool=>({timber:CONFIG.castle.materials[tool]?.timber??0,stone:CONFIG.castle.materials[tool]?.stone??0});
const INSTANT=[...ROAD_TOOLS,'murderholes'];

function economyCheck(state,tool,x,y,check) {
  if(!check.ok) return check;
  const econ=state.castle.economy,{w,h}=footprintOf(tool),m=materialCost(tool),cost=check.cost??0;
  const out=(reason)=>({...fail(reason,cost),materials:m});
  if(!INSTANT.includes(tool)&&economy.projectOverlaps(state,x,y,w,h)) return out('Construction is already planned here');
  if(tool==='forager'||tool==='woodcutter') {if(!economy.resourceTiles(tool,x,y,w,h)) return out(`Needs forest within ${rules().economy.jobs[tool].radius} tiles`);}
  if(tool==='stonemason'&&!economy.resourceTiles(tool,x,y,w,h)) return out(`Needs rock within ${rules().economy.jobs.stonemason.radius} tiles`);
  if(tool==='barracks'&&economy.population(state)<rules().economy.barracksPop) return out(`Barracks need a settlement of ${rules().economy.barracksPop} villagers`);
  if(econ.timber<m.timber) return out(`Needs ${m.timber} timber (have ${Math.floor(econ.timber)}) — put villagers on wood`);
  if(econ.stone<m.stone) return out(state.structures.some(s=>alive(s)&&s.type==='stonemason')?`Needs ${m.stone} stone (have ${Math.floor(econ.stone)})`:`Needs ${m.stone} stone — build a Stonemason near rock`);
  const factor=economy.PRODUCTION_TYPES.includes(tool)?economy.yieldFactor(tool,x,y,w,h):null;
  return {...check,materials:m,work:CONFIG.castle.buildWork[tool]??CONFIG.castle.buildWork.default,
    yield:factor,instant:INSTANT.includes(tool)||!!check.replacement};
}

export function placementFor(state,tool,x,y,options) {
  if(tool==='keep'&&econOn(state)) return fail('The keep already stands — it is the heart of the settlement');
  const check=placementNow(state,tool,x,y,options);
  if(!econOn(state)||state.phase!=='prep') return check;
  if(ROAD_TOOLS.includes(tool)&&tool!=='clearroad'&&check.ok&&economy.projectAt(state,x,y)) return fail('Construction is planned here');
  return economyCheck(state,tool,x,y,check);
}

export function placeFor(state,tool,x,y,options) {
  if(!econOn(state)||state.phase!=='prep') return placeNow(state,tool,x,y,options);
  const check=placementFor(state,tool,x,y,options);
  if(!check.ok) return check;
  const econ=state.castle.economy,m=check.materials??materialCost(tool);
  if(check.instant) {
    const result=placeNow(state,tool,x,y,options);
    if(result.ok!==false&&!result.skipped) {econ.timber-=m.timber;econ.stone-=m.stone;}
    return result;
  }
  const {w,h}=footprintOf(tool);
  state.gold-=check.cost??0;econ.timber-=m.timber;econ.stone-=m.stone;
  const project=economy.addProject(state,{tool,type:baseTool(tool),x,y,w,h,options:options??null,cost:{gold:check.cost??0,...m}});
  econ.allocClock=0;
  return {...check,ok:true,valid:true,project};
}

// A finished project becomes the real structure through the original
// placement path, already paid for.
function completeProject(state,project) {
  const gold=state.gold;
  state.gold=1e12;
  let result;
  try {result=placeNow(state,project.tool,project.x,project.y,project.options??undefined);}
  finally {state.gold=gold;}
  if(result?.structure&&project.paid) {result.structure.paidCost=project.paid.gold;result.structure.cost=project.paid.gold||result.structure.cost;}
  return result?.structure?{ok:true,structure:result.structure}:{ok:false,reason:result?.reason??'Cannot be completed here'};
}

// Line tools in economy mode: one project per tile, gates where walls cross roads.
function economyLine(state,tool,tiles,preview) {
  const econ=state.castle.economy,view=preview?Object.create(state):state;
  if(preview) {view.gold=state.gold;view.castle={...state.castle,economy:{...econ,projects:[...econ.projects]}};}
  const results=[];let gold=0,timber=0,stone=0;
  for(const {x,y} of tiles) {
    const type=['wall','highwall'].includes(tool)&&state.castle.roads[key(x,y)]?'gate':tool;
    let r;
    if(preview) {
      r=placementFor(view,type,x,y);
      if(r.ok&&!r.skipped) {
        const m=r.materials??{timber:0,stone:0};view.gold-=r.cost??0;view.castle.economy.timber-=m.timber;view.castle.economy.stone-=m.stone;
        if(!r.instant&&!ROAD_TOOLS.includes(type)) view.castle.economy.projects.push({x,y,w:1,h:1});
      }
    } else r=placeFor(state,type,x,y);
    if(r.ok&&!r.skipped) {gold+=r.cost??0;timber+=r.materials?.timber??0;stone+=r.materials?.stone??0;}
    results.push({x,y,type,...r,autoGate:type!==tool});
  }
  return {ok:results.some(r=>r.ok&&!r.skipped),tiles:results,results,cost:gold,materials:{timber,stone},
    placed:results.filter(r=>r.ok&&!r.skipped).length,reason:results.find(r=>!r.ok)?.reason??''};
}

export function lineFor(state,tool,x0,y0,x1,y1,preview=false) {
  const tiles=build.lineTiles(x0,y0,x1,y1);
  if(!ROAD_TOOLS.includes(tool)&&!CONFIG.structures[tool]?.line) return null;
  if(econOn(state)&&state.phase==='prep') return economyLine(state,tool,tiles,preview);
  if(ROAD_TOOLS.includes(tool)) {
    let gold=state.gold;
    const results=tiles.map(({x,y})=>{
      const check=roadPlacement({...state,gold},tool,x,y);
      if(check.ok&&!check.skipped) gold-=check.cost;
      if(!preview&&check.ok) placeRoad(state,tool,x,y);
      return {x,y,...check};
    });
    return {ok:results.some(r=>r.ok&&!r.skipped),tiles:results,results,cost:results.filter(r=>r.ok).reduce((n,r)=>n+r.cost,0),
      placed:results.filter(r=>r.ok&&!r.skipped).length,reason:results.find(r=>!r.ok)?.reason??''};
  }
  if(!keepOf(state)) return {ok:false,tiles:tiles.map(t=>({...t,...fail('Place the keep first')})),results:[],cost:0,reason:'Place the keep first'};
  if(preview) return build.previewLine(state,tool,x0,y0,x1,y1);
  const result=build.placeLine(state,tool,x0,y0,x1,y1);
  for(const r of result.results??[]) if(r.ok&&!r.skipped&&r.type!=='gate'&&CONFIG.structures[r.type]?.blocks!==false) delete state.castle.roads[key(r.x,r.y)];
  for(const s of state.structures) if(CONFIG.castle.supplies[s.type]) ensureStock(s);
  return result;
}

const castleTarget=(state,x,y)=>state.structures.find(s=>alive(s)&&contains(s,x,y))??state.structures.find(s=>contains(s,x,y));

export function demolishFor(state,x,y) {
  if(state.phase!=='prep') return fail('Demolish during preparation only');
  const project=economy.projectAt(state,x,y);
  if(project) {const r=economy.cancelProject(state,project.id);return r.ok?{...r,valid:true,reason:'',cancelled:project.id}:fail(r.reason);}
  const target=castleTarget(state,x,y);
  if(!target) return fail('Choose a structure');
  if(target.type==='keep') return fail('The keep is the permanent centre of the castle');
  if(SETTLEMENT.includes(target.type)) {
    const refund=build.refundValue(target);
    state.structures.splice(state.structures.indexOf(target),1);
    state.rubble=(state.rubble??[]).filter(r=>r.id!==target.id);
    state.gold+=refund;state.flowRevision++;state.population=econOn(state)?economy.population(state):housing(state);
    emit(state,'demolish',{structureId:target.id,x,y,refund});
    return {ok:true,valid:true,reason:'',refund};
  }
  return build.demolish(state,x,y);
}

export function repairPrice(structure) {
  if(!structure) return 0;
  const base=structure.paidCost||structure.cost||CONFIG.structures[structure.type]?.cost||0;
  if(structure.destroyed||structure.hp<=0) return Math.ceil(Math.max(base,CONFIG.structures[structure.type]?.cost??0)*rules().rebuildRate);
  return Math.ceil(base*rules().repairRate*(structure.maxHp-structure.hp)/structure.maxHp);
}

// Preparation repairs cover every castle structure; ruins are rebuilt in place.
export function repairFor(state,x,y) {
  if(state.phase!=='prep') return fail('Repair during preparation only');
  const target=castleTarget(state,x,y);
  if(!target||(!target.destroyed&&target.hp>=target.maxHp)) return fail('Choose a damaged structure or ruin');
  const cost=repairPrice(target);
  if(target.destroyed||target.hp<=0) {
    for(let ty=target.y;ty<target.y+target.h;ty++) for(let tx=target.x;tx<target.x+target.w;tx++) if(structureAt(state,tx,ty)) return fail('Clear the structure built over these ruins first',cost);
  }
  if(state.gold<cost) return fail('Not enough gold',cost);
  state.gold-=cost;
  const rebuilt=target.destroyed||target.hp<=0;
  target.destroyed=false;target.hp=target.maxHp;
  if(rebuilt) {state.rubble=(state.rubble??[]).filter(r=>r.id!==target.id);state.flowRevision++;}
  syncPopulation(state);
  return {ok:true,valid:true,reason:'',cost,rebuilt};
}

export function repairAllCost(state) {
  return state.structures.filter(s=>!s.destroyed&&s.hp>0&&s.hp<s.maxHp).reduce((n,s)=>n+repairPrice(s),0);
}
export function repairAllFor(state) {
  if(state.phase!=='prep') return fail('Repair during preparation only');
  const cost=repairAllCost(state);
  if(state.gold<cost) return fail('Not enough gold',cost);
  state.gold-=cost;for(const s of state.structures) if(!s.destroyed&&s.hp>0) s.hp=s.maxHp;
  return {ok:true,valid:true,reason:'',cost};
}

export function setPriority(state,mode) {
  if(!['balanced','towers','walls','repairs'].includes(mode)) return false;
  state.castle.priority=mode;return true;
}

export function spendSkill(state,skill) {
  if(state.phase!=='prep'||!CASTLE_SKILLS.includes(skill)) return fail('Choose an engineering skill');
  if(state.castle.skillPoints<1) return fail('No engineering points');
  if(state.skills[skill]>=CONFIG.frontier.skills.max) return fail(`${SKILL_LABELS[skill]} is already at maximum`);
  state.skills[skill]++;state.castle.skillPoints--;
  return {ok:true,skill,level:state.skills[skill]};
}

// ---------- Readiness ----------
export function castleReadiness(state) {
  const keep=keepOf(state);
  const list=[{id:'keep',ok:!!keep&&alive(keep),message:keep?'Keep placed':'Place the keep in the central zone'}];
  return list;
}
export function castleWarnings(state) {
  const warnings=[],food=foodBalance(state),cap=garrisonCapacity(state),r=state.castle.roster;
  if(econOn(state)) {
    const s=economy.summary(state,ctxFor(state));
    if(s.food.days!=null&&s.food.days<1) warnings.push('Less than a day of food stored — soldiers will fight weakened');
    else if(food.surplus<0&&s.food.days!=null&&s.food.days<s.daysUntilSiege) warnings.push(`Food is running down: ${s.food.perDay}/day produced for ${s.food.consumption} mouths`);
    if(s.projects.length&&!s.workers.byJob.build) warnings.push('Construction is waiting — no builders assigned');
  } else if(food.surplus<0) warnings.push(`Food shortage: ${food.supply} food for ${food.demand} mouths — soldiers will fight weakened`);
  const missing=Object.keys(cap).filter(k=>r[k]<cap[k]);
  if(missing.length) warnings.push(`Barracks space unfilled (${missing.join(', ')}) — recruit before the siege`);
  if(state.structures.some(s=>alive(s)&&s.type==='tower')&&!state.structures.some(s=>alive(s)&&['armory','depot'].includes(s.type))) warnings.push('No armory or depot: towers will only have the keep reserve to draw on');
  return warnings;
}

// ---------- Siege lifecycle ----------
function perimeterSpot(state,building,slot,inside=null) {
  const tiles=[];
  for(let x=building.x-1;x<=building.x+building.w;x++) for(let y=building.y-1;y<=building.y+building.h;y++) {
    if(contains(building,x,y)) continue;
    if(x<0||y<0||x>=W||y>=W||!isWalkable(x,y,state)||blocksStructure(structureAt(state,x,y))) continue;
    tiles.push({x,y});
  }
  if(inside) tiles.sort((a,b)=>Math.hypot(a.x-inside.x,a.y-inside.y)-Math.hypot(b.x-inside.x,b.y-inside.y));
  const p=tiles[slot%Math.max(1,tiles.length)]??{x:building.x-1,y:building.y};
  return {x:p.x+.5,y:p.y+.5};
}

function makeUnit(state,type,id,point,keep,extra={}) {
  const table=type==='guard'?CONFIG.frontier.guards:type==='archer'?CONFIG.frontier.archers:CONFIG.frontier[type];
  const hunger=rules().hunger,factor=state.castle.supplyFactor,maxHp=Math.round(table.hp*(hunger.minHp+(1-hunger.minHp)*factor));
  return {id,type,role:type==='guard'?'footman':type,name:{guard:'Footman',archer:'Archer',cavalry:'Cavalry',militia:'Militia'}[type],
    keepId:keep.id,postId:extra.postId??'keep',homePostId:'keep',x:point.x,y:point.y,postX:point.x,postY:point.y,hp:maxHp,maxHp,
    status:'holding',targetId:null,attackCooldown:0,sheltered:false,station:extra.station??'Keep',...extra};
}

// Footmen hold the inner side of gates nearest the keep, then the keep itself.
function footmanPosts(state,keep,count) {
  const kc={x:keep.x+1.5,y:keep.y+1.5};
  const gates=state.structures.filter(s=>alive(s)&&s.type==='gate').sort((a,b)=>Math.hypot(a.x-kc.x,a.y-kc.y)-Math.hypot(b.x-kc.x,b.y-kc.y));
  const posts=[];
  for(const gate of gates) for(let i=0;i<2&&posts.length<count-Math.min(2,count);i++) posts.push({building:gate,slot:i,station:`Gate (${gate.x}, ${gate.y})`});
  while(posts.length<count) posts.push({building:keep,slot:posts.length,station:'Keep'});
  return posts;
}

export function beginCastleSiege(state) {
  const keep=keepOf(state),c=state.castle;
  const food=foodBalance(state);c.supplyFactor=food.factor;
  syncPopulation(state);
  createInhabitants(state);
  for(const person of state.inhabitants) {
    const home=state.structures.find(s=>s.id===person.homeId)??keep,p=perimeterSpot(state,home,person.id);
    person.x=p.x;person.y=p.y;person.status='idle';
  }
  const barracks=state.structures.filter(s=>alive(s)&&s.type==='barracks'),stables=state.structures.filter(s=>alive(s)&&s.type==='stables');
  const armoryNear=b=>state.structures.some(a=>alive(a)&&a.type==='armory'&&adjacent(a,b));
  state.guards=footmanPosts(state,keep,c.roster.footmen).map((post,i)=>{
    const kc={x:keep.x+1.5,y:keep.y+1.5};
    return makeUnit(state,'guard',`footman-${i+1}`,perimeterSpot(state,post.building,post.slot,kc),keep,{station:post.station});
  });
  state.archers=Array.from({length:c.roster.archers},(_,i)=>{
    const home=barracks[i%Math.max(1,barracks.length)]??keep;
    const unit=makeUnit(state,'archer',`archer-${i+1}`,perimeterSpot(state,home,i),keep,{station:'Battlements'});
    unit.quiver=home.type==='barracks'&&armoryNear(home)?rules().barracksQuiver:rules().quiver;return unit;
  });
  state.cavalry=Array.from({length:c.roster.cavalry},(_,i)=>{
    const home=stables[i%Math.max(1,stables.length)]??keep;
    return makeUnit(state,'cavalry',`cavalry-${i+1}`,perimeterSpot(state,home,i),keep,{station:home.type==='stables'?'Stables':'Keep'});
  });
  const houses=state.structures.filter(s=>alive(s)&&s.type==='house');
  state.militia=Array.from({length:militiaCount(state)},(_,i)=>{
    const home=houses[i*rules().militiaPerHouses]??keep;
    return makeUnit(state,'militia',`militia-${i+1}`,perimeterSpot(state,home,i),keep,{postId:home.id,station:'Streets'});
  });
  c.rally={used:false,active:false,remaining:0};c.announcedLanes=[];
  c.stats={deliveries:0,cutoffs:0};
  c.prepStructures=state.structures.filter(s=>!s.destroyed).map(s=>({id:s.id,type:s.type,hp:s.hp}));
  c.rosterBefore={...c.roster};c.porterTarget=porterTarget(state);
  createSiegeState(state);
  startLogistics(state);
  // The castle spends its own treasury; there is no client allowance.
  if(state.emergency) {state.emergency.cap=state.emergency.constructionFunds;}
  return {ok:true};
}

export function stepCastle(state,dt) {
  stepLogistics(state,dt);
  stepDefenses(state,dt);
  const c=state.castle;
  // Announce each new attack direction once, when its first soldier appears.
  for(let i=c.lastAnnounced??0;i<state.spawnIndex;i++) {
    const lane=state.schedule[i].lane;
    if(!c.announcedLanes.includes(lane)) {c.announcedLanes.push(lane);emit(state,'castleFront',{lane,name:directionName(lane),
      x:CASTLE_MAP.spawns[lane].x,y:CASTLE_MAP.spawns[lane].y});}
  }
  c.lastAnnounced=state.spawnIndex;
}

export function castleResults(state) {
  const c=state.castle,victory=state.phase==='victory',keep=state.structures.find(s=>s.type==='keep'),income=rules().income;
  const before=new Map((c.prepStructures??[]).map(s=>[s.id,s]));
  const destroyed=state.structures.filter(s=>before.has(s.id)&&(s.destroyed||s.hp<=0)).map(s=>({id:s.id,type:s.type,x:s.x,y:s.y}));
  const civiliansLost=state.inhabitants.filter(p=>p.hp<=0).length,civilians=state.inhabitants.length-civiliansLost;
  const houses=state.structures.filter(s=>s.type==='house'&&alive(s)).length;
  const losses={footmen:state.guards.filter(u=>u.hp<=0).length,archers:state.archers.filter(u=>u.hp<=0).length,
    cavalry:state.cavalry.filter(u=>u.hp<=0).length,militia:state.militia.filter(u=>u.hp<=0).length,porters:(state.porters??[]).filter(u=>u.hp<=0).length};
  const lines=victory?[
    {label:'Royal stipend',amount:income.base},
    {label:`Taxes from ${civilians} surviving inhabitants`,amount:civilians*income.perCivilian},
    {label:`Rents from ${houses} standing houses`,amount:houses*income.perHouse},
  ]:[];
  const keepBefore=before.get(keep?.id)?.hp??keep?.maxHp??0;
  return {stageId:'castle',siegeIndex:state.siegeIndex,name:castleSiege(state.siegeIndex,!!state.castle?.economy).name,result:state.phase,
    enemiesDefeated:state.stats.enemiesDefeated,bountyGold:state.stats.bountyGold??0,bountyCounts:{...state.stats.bountyCounts},
    income:lines,payout:lines.reduce((n,l)=>n+l.amount,0),destroyed,civilians,civiliansLost,losses,
    keepHp:keep?.hp??0,keepMaxHp:keep?.maxHp??0,keepDamage:Math.max(0,keepBefore-(keep?.hp??0)),
    deliveries:c.stats?.deliveries??0,cutoffs:c.stats?.cutoffs??0,rallyUsed:!!c.rally?.used,
    breaches:destroyed.filter(s=>CONFIG.structures[s.type]?.family==='wall'||s.type==='lowwall').length,
    skillPoint:victory?1:0};
}

export function continueCastle(state) {
  if(state.phase!=='victory'||!state.results) return false;
  const result=state.results,c=state.castle;
  state.gold+=result.payout;c.skillPoints+=result.skillPoint;
  c.history.push(structuredClone(result));
  if(state.siegeIndex>=3) c.campaignComplete=true;
  // Survivors persist; the dead leave empty barracks beds to recruit into.
  c.roster={footmen:state.guards.filter(u=>u.hp>0).length,archers:state.archers.filter(u=>u.hp>0).length,cavalry:state.cavalry.filter(u=>u.hp>0).length};
  // Workshops restock between sieges; the keep's reserve is refilled.
  for(const s of state.structures) if(alive(s)) {
    ensureStock(s);
    const table=CONFIG.castle.supplies[s.type];
    if(s.type==='keep') {s.stock.ammo=capacity(s,'ammo');s.stock.repair=table.repair;}
    if(s.type==='armory') s.stock.ammo=Math.min(table.ammo,s.stock.ammo+table.prepRestock);
    if(s.type==='blacksmith') s.stock.repair=Math.min(table.repair,s.stock.repair+table.prepRestock);
    delete s.reserved;delete s.castleRepairUsed;delete s.lastEnemyDamageAt;delete s.emergencyRepairUsed;
    delete s.shotCooldown;delete s.holeCooldown;delete s.oilCooldown;delete s.oilPour;s.outOfAmmo=false;s.supplyStatus=null;
  }
  delete state.snapshot;delete state.results;
  state.siegeIndex++;state.phase='prep';state.time=0;state.tick=0;state.speed=1;state.prepTime=0;
  state.enemies=[];state.golems=[];state.arrows=[];state.bolts=[];state.explosions=[];state.porters=[];
  state.guards=[];state.archers=[];state.cavalry=[];state.militia=[];state.inhabitants=[];
  state.constructionSites=[];state.emergency=null;state.schedule=[];state.spawnIndex=0;
  state.events=[];state.eventLog=[];state.attackMarkers=[];
  c.requests={};c.repairJobs=[];c.supplyLog=[];c.rally={used:false,active:false,remaining:0};c.lastAnnounced=0;
  resetMechanisms(state);
  state.flowRevision++;
  if(econOn(state)) economy.afterSiege(state,ctxFor(state),{victory:true,civiliansLost:result.civiliansLost??0,
    buildingsLost:(result.destroyed??[]).filter(d=>SETTLEMENT.includes(d.type)).length});
  syncPopulation(state);state.prepGold=state.gold;
  state.scoutReport={siegeIndex:state.siegeIndex,bullets:[...castleSiege(state.siegeIndex,!!state.castle?.economy).scoutReport]};
  return true;
}

// ---------- Settlement clock (preparation) ----------
export function stepSettlement(state,dt) {
  if(!econOn(state)||state.phase!=='prep'||!Number.isFinite(dt)||dt<=0) return {siegeDue:false};
  const r=economy.stepEconomy(state,dt,ctxFor(state));
  syncPopulation(state);
  return r;
}
export function settlementSummary(state) {return econOn(state)?economy.summary(state,ctxFor(state)):null;}
export function setJobPriority(state,category,level) {
  if(!econOn(state)||!economy.JOB_CATEGORIES.includes(category)||!economy.PRIORITY_LEVELS.includes(level)) return false;
  state.castle.economy.priorities[category]=level;state.castle.economy.allocClock=0;return true;
}
export function setSettlementSpeed(state,speed) {
  if(!econOn(state)||![0,1,2,4].includes(speed)) return false;
  state.castle.economy.speed=speed;return true;
}

// ---------- Persistence ----------
const VOLATILE=['flow','breachFlows','propertyFlows','snapshot','events','eventLog'];
export function serializeCastle(state) {
  if(!state.castle) return null;
  if(state.phase!=='prep') throw new Error('The castle is saved between sieges');
  const copy={};
  for(const [k,v] of Object.entries(state)) if(!VOLATILE.includes(k)) copy[k]=v;
  return JSON.stringify({version:CASTLE_SAVE_VERSION,savedSiege:state.siegeIndex,state:copy});
}

export function deserializeCastle(text) {
  const data=typeof text==='string'?JSON.parse(text):text;
  if(!data||![1,CASTLE_SAVE_VERSION].includes(data.version)||!data.state?.castle) throw new Error('Unrecognized castle save');
  const state={...data.state,events:[],eventLog:[]};
  state.phase='prep';state.flowRevision=(state.flowRevision??0)+1;
  if(data.version===1&&!state.castle.sandbox) migrateV1(state);
  return state;
}

// Version-1 castles predate the settlement economy: keep their layout, gold
// and garrison, and give them villagers equal to their old housed population.
function migrateV1(state) {
  const oldPopulation=state.population||housing(state);
  if(!keepOf(state)) {const spot=keepSite(state);if(spot) placeSettlement(state,'keep',spot.x,spot.y);}
  const gold=state.gold;
  economy.createEconomy(state,ctxFor(state));
  state.gold=gold;
  const econ=state.castle.economy;
  while(econ.villagers.length<oldPopulation) econ.villagers.push({...econ.villagers[0],id:`villager-${econ.nextVillager++}`});
  economy.placeAtKeep(state);
  econ.food=Math.round(rules().economy.startFoodDays*economy.consumptionPerDay(state,ctxFor(state)));
  enlargeKeepReserve(state);
  syncPopulation(state);
}
