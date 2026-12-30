import { CONFIG } from '../../config.js';
import { createPlayer, stepPlayer, setPlayerInput, playerInteraction, usePlayer, swingPlayer } from './player.js';
import { startSurvival, stepSurvival, survivalObjectives, inspectCandidate, orderSecureEntrance, restoreHeadquarters,
  buildingStoreys, stairCores, playerStorey, buildingFog } from './survival.js';
import { buildingStatus, secureBuildingEntrance, orderSecureBuildingEntrance, repairBarricade, orderClearBuilding, pendingClearMoves, refreshStatuses } from './clearance.js';
import { demolitionStatus, orderDemolition, cancelDemolition, orderDismantle } from './demolition.js';
import { restoreCity } from './city.js';
import { encounterAnnouncement } from '../../data/zombie/sieges.js';
import { ZOMBIE_MAP } from '../../data/zombie/map.js';
import { CAMPAIGN_UNLOCK_KEYS, UNLOCKS } from '../../data/zombie/progression.js';
import { createRng } from '../rng.js';
import { W, N, nodeOf, centerOf, levelOf, nodeCount, graph, friendlyGraph, canStand, route, flow, groundReadiness, keepBaseNodes, keepRoofNodes, carriesDeck, blocksGround, pileHeight, keepDoor, doorNodes, doorSecure, levelNeighbours, sectionNeighbours, sectionNodes, isSpan, isThinDeck, isWalkway, isWalkwayStair, isStairPiece, isGate, isConnector, pieceHeight, ditchDepth, stairEntry } from './graph.js';
import { GATE_MODES, setGateMode, gateStatus, settleGates, tickGates } from './gates.js';
import { accessReport, stairStatus, missingSurface } from './access.js';
import { resetFire } from './fire.js';
import { shotCheck, spawnZombie, stepCombat, pileProgress, startDrawbridge, settleDrawbridges, drawbridgeJammed, detonateCharge, kindOf, sniperModes, investigationResults, investigationStatus } from './combat.js';
import { resetMorale } from './morale.js';
import { pillarAt, derivePillars, foundationTiles, supported as walkwayHeld } from './walkways.js';
import { isRubble, siteAt, cityReserved, generateRubble, generateSites, encodeRubble, decodeRubble, raiseSiteBuildings, generateFertile, encodeFertile, decodeFertile } from './terrain.js';
import { generateUrban, encodeRoads, decodeRoads, encodeWrecks, decodeWrecks } from './urban.js';
import { previewClearance, designateClearance, cancelClearance, setClearCrew, setBuilderCrew, setSiteTarget, discoverSite, startPrepWork, startSiegeEvacuation, stepWork, workInfo, validateWork, orderCivilian, civilianInfo } from './work.js';
import { stepAmbient, ambientStatus } from './ambient.js';
import { rampHeight, isSalvageBuilding } from './graph.js';
import { STANCES, fallbackStatus } from './stance.js';
import { encounterAt, spawnSchedule } from './encounters.js';
import { campaignComplete, garrisonCap, lockedTool, rankForXp, unlocksAtLevel, victoryXp } from './progression.js';
import { debugApi, keepPurseFull, restorePreparation } from './debug.js';
import { inspectZombie, navigationOverlay } from './diagnostics.js';
import { zoneApi, loadZones, resetZones } from './zones.js';
import { commandApi, loadCommand } from './command.js';
import { stepOrders, warnGates, resetOrders, noteManual, soundAlarm, groupFallBack } from './orders.js';
import { isBuilding, buildings, previewBuilding, placeBuilding, rotateHouseLadder, placeStartingSettlement, constructionCost } from './buildings.js';
import { footprintOccupancy, applyFootprintMoves } from './occupancy.js';
import { initializeEconomy, validateEconomy, recruitmentCheck, spendFood, harvest, projectedHarvest, civilianPopulation, housing, stockCapacity } from './economy.js';
import { clearHistory, constructionHistory, forgetSoldierMoves, investment, logisticsPreview, migrateConstruction, refundOf, replayConstruction, selectDemolition, spanPieces, structurePieces, transact, validateInvestments } from './construction.js';
import { planConstruction, plannedAt, plannedStructures, reconcileSupports, supportRemoved, reservedBlueprint, blueprintModels, setBlueprintPriority, cancelBlueprint, completeBlueprint, completeBlueprints, validateBlueprints, keepBlueprint, startKeepUpgrade, applyKeepLevel } from './blueprints.js';
import { groundLayout } from './graph.js';
import { civilianActions, orderCivilians } from './civilian-commands.js';
import { assignWorkers, assignHomes, workerCounts, commuteRoutes, evacuationForecast, resetCivilians, validateCivilians, civilianRecords } from './civilians.js';
import { initFog, recomputeFog, tickFog, encodeFog, visibility, isVisiblePoint, zombieVisible, visibleZombies, seenHeapMass, siteDiscovered } from './fog.js';
import { ensureScent, stepScent, validateScent } from './scent.js';
import { garrisonStatus, syncGarrison } from './garrison.js';

const rules = () => CONFIG.zombie;
const fail = reason => ({ok:false, reason});
const isRoof = (state, n) => keepRoofNodes(state).includes(n);
const at = (state,x,y) => state.zombie.structures.find(s=>s.x===x&&s.y===y);
const hidden = (object,key,value) => Object.defineProperty(object,key,{value,writable:true,configurable:true});
const alive = a => a.hp>0;
const validTile = (x,y) => Number.isInteger(x)&&Number.isInteger(y)&&x>=0&&y>=0&&x<W&&y<W;
const hpOf = type => rules().economy.hp[type] ?? rules().pieceHp[type] ?? rules().wallHp;
const hpOfPiece = s => isSalvageBuilding(s) ? rules().sites.buildings[s.variant]?.hp : hpOf(s.type);
// Headless fixtures may place soldiers on their posts at once. The game never
// sets this: in a real preparation soldiers walk (SPEC §16.31).
export function setInstantDeployment(state,on=true) {
  Object.defineProperty(state.zombie,'instantDeployment',{value:!!on,writable:true,configurable:true});
  if(on) completeBlueprints(state,changed);
}
// Browser fixtures build at once without also skipping soldiers' walks.
// Never saved, never set by the game.
export function setInstantConstruction(state,on=true) {Object.defineProperty(state.zombie,'instantConstruction',{value:!!on,writable:true,configurable:true});}
const instant = state => !!state.zombie.instantDeployment;
// The high connector shares the Scuttle Connector unlock.
const unlockKey = type => type==='highconnector'?'connector':type;
const sideOf = (state,x,y) => {const s=validTile(x,y)&&plannedAt(state,x,y);return !!s&&!isThinDeck(s)&&carriesDeck(s);};
const DIRS={n:[0,-1],e:[1,0],s:[0,1],w:[-1,0]};
function stairEntrance(state,s,dir,layout=graph(state)) {
  if(!Object.hasOwn(DIRS,dir)) return fail('Choose an entrance direction: n, e, s or w');
  const [dx,dy]=DIRS[dir];
  if(!validTile(s.x+dx,s.y+dy)) return fail('Stair entrance is outside the map');
  const timber=isWalkway(s)||isWalkwayStair(s);
  return stairEntry(layout,s.y*W+s.x,dir,pieceHeight(s),timber)!==null?{ok:true}:fail(timber?'A walkway stair needs open ground on its entrance side, not ground under a deck':'Stair entrance needs walkable ground or a deck exactly one level lower');
}
function placementLayout(state) {
  const structures=plannedStructures(state);
  return structures===state.zombie.structures?graph(state):groundLayout({...state,zombie:{...state.zombie,structures}});
}
const CHARGE_MODES=['proximity','manual'];
const validThreshold=t=>Number.isInteger(t)&&t>=rules().charge.minThreshold&&t<=rules().charge.maxThreshold;
const validCharge=s=>CHARGE_MODES.includes(s.mode)&&validThreshold(s.threshold)&&s.state==='armed';
// Anchors are the non-span decks a span rests on, at both ends.
const anchorAt = (state,x,y,lookup=at) => {const s=validTile(x,y)&&lookup(state,x,y);return !!s&&!isSpan(s)&&carriesDeck(s);};
const spanOf = spanPieces;
const SPAN_NAME={bridge:'flying bridge',drawbridge:'drawbridge'};

export function announcedEntries(index, seed) {
  return encounterAt(index, seed).entries.map(entry => ({ ...entry }));
}
export const hordeSize = (index, seed) => encounterAt(index, seed).count;

function campaignEncounter(state) {
  const z=state.zombie, encounter=encounterAt(state.siegeIndex,z.encounterSeed);
  const factor=z.campaign==='survival' ? rules().survival.hordeFactors[state.siegeIndex-1] : null;
  if(!factor) return encounter;
  // Round cumulative wave totals so the schedule always matches the announcement.
  let original=0, allocated=0;
  const waves=encounter.waves.map(wave=>{
    original+=wave.size;
    const through=Math.round(original*factor), size=through-allocated;
    allocated=through;
    return {...wave,size};
  });
  return {...encounter,waves,count:allocated,announcement:encounterAnnouncement(encounter.approach,encounter.mix,allocated)};
}

function prepareEncounter(state) {
  const z=state.zombie, encounter=campaignEncounter(state);
  z.entries=encounter.entries.map(entry=>({...entry}));
  z.totalZombies=encounter.count;
  z.announcement=encounter.announcement;
}

// A `settlementSeed` places the starting House and Farm (DESIGN_DECISIONS
// 2026-12-19). The title screen's New passes a fresh one every game, while
// the siege seed stays fixed. Without it the field is bare, as mechanics
// fixtures and the debug sandbox expect.
export function createZombieState(seed=CONFIG.seed,{settlementSeed,mapStyle="urban",campaign='classic'}={}) {
  const keep={...ZOMBIE_MAP.keep,level:1,hp:rules().keepHp,maxHp:rules().keepHp,door:{hp:rules().doorHp,maxHp:rules().doorHp}};
  const state={stageId:'zombie',phase:'live',siegeIndex:1,salvage:rules().startingSalvage,time:0,tick:0,speed:1,rng:createRng(seed),nextId:1,
    zombie:{keep,structures:[],archers:[],reserve:[],zombies:[],corpses:new Float32Array(N),rubble:new Uint8Array(N),fertile:new Uint8Array(Math.ceil(N/8)),rubbleRevision:0,structureRevision:0,rampRevision:0,postingRevision:0,
      survived:0,spawned:0,spawnIndex:0,killed:0,corpseLost:0,archerMass:0,blasts:[],schedule:[],keepReached:false,
      clearance:{},clearCrew:rules().work.clearCrew,builderCrew:rules().construction.builderCrew,blueprints:[],sites:[],aftermathWorked:0,horde:{countdown:rules().hordes.first,active:false},
      encounterSeed:seed>>>0,seenUnlocks:0,leadership:{xp:0,rank:rankForXp(0),rewarded:0},groups:[],zones:[],alarms:[]}};
  if(campaign!=='survival') for(let i=0;i<rules().startingArchers;i++) state.zombie.reserve.push(newArcher(state));
  initializeEconomy(state);
  ensureScent(state);
  state.zombie.investigation={siege:state.siegeIndex,spent:{},log:[]};
  if(campaign==='survival') {
    const z=state.zombie, cfg=rules().survival;
    z.campaign=campaign;
    z.view='first-person';
    z.tacticalSpeed=1;
    z.settlementSeed=(settlementSeed??seed)>>>0;
    z.civilians=[];
    z.clearCrew=z.builderCrew=0;
    state.salvage=cfg.startingSalvage;
    z.keep.food=cfg.startingFood;
    z.horde.countdown=null;
    const { spawn, dormant } = startSurvival(state,z.settlementSeed);
    createPlayer(state,spawn);
    for(const {node,home} of dormant) {
      const zombie=spawnZombie(state,{x:node%W,y:Math.floor(node%N/W),layer:levelOf(node),ambient:'dormant',exact:true});
      zombie.node=node;
      zombie.dormant=true;
      zombie.home=home;
      zombie.homeNode=node;
    }
  } else if(Number.isInteger(settlementSeed)) {
    state.zombie.settlementSeed=settlementSeed>>>0;
    if(mapStyle==="urban") generateUrban(state,settlementSeed>>>0); else generateRubble(state,settlementSeed>>>0);
    raiseSiteBuildings(state);
    placeStartingSettlement(state,settlementSeed>>>0);assignHomes(state);
    generateFertile(state,settlementSeed>>>0);
  }
  prepareEncounter(state);
  initFog(state);
  resetOrders(state);
  syncGarrison(state);
  writeCheckpoint(state,'Campaign start');
  return state;
}
// Checkpoints (DESIGN_DECISIONS 2026-12-21, continuous gameplay): the whole
// state at campaign start and after each major horde's rewards. Restart
// returns there; nothing is rerolled, because the RNG and timers come too.
function writeCheckpoint(state,label) {
  delete state.checkpoint;
  state.checkpoint={label,siegeIndex:state.siegeIndex,time:state.time,state:structuredClone(state)};
}
export function checkpointInfo(state) {
  const c=state.checkpoint;
  return c?{label:c.label,siegeIndex:c.siegeIndex,time:c.time}:null;
}
export function restoreCheckpoint(state) {
  const c=state.checkpoint;if(!c) return null;
  const next=structuredClone(c.state);next.checkpoint=c;
  if(state.zombie.instantDeployment) setInstantDeployment(next,true);
  return next;
}
// Soldier kinds share one model (SPEC §16.12); only HP, price and weapon differ.
export const SOLDIER_KINDS=['archer','sniper','flamer'];
const UNIT_KEY={archer:'archer',sniper:'sniper',flamer:'flamethrower'};
const maxHpOf=kind=>kind==='sniper'?rules().sniper.hp:kind==='flamer'?rules().flamer.hp:rules().archerHp;
export const recruitCostOf=kind=>kind==='sniper'?rules().sniper.cost:kind==='flamer'?rules().flamer.cost:rules().recruitCost;
// Rounds and fuel refill in every preparation; neither exists in a save.
function supply(a) {
  if(a.kind==='sniper') a.ammo=rules().sniper.ammo; else delete a.ammo;
  if(a.kind==='flamer') a.fuel=rules().flamer.bursts; else delete a.fuel;
  delete a.burst;delete a.burstHits;delete a.burstFrom;delete a.aim;delete a.blocked;delete a.lastShot;delete a.screamCalm;
}
function newArcher(state,kind='archer') {
  const hp=maxHpOf(kind);
  const a={id:state.nextId++, kind,hp,maxHp:hp,stance:'distance',cooldown:0};
  supply(a);resetMorale(a);
  for(const key of ['ordered','lastStand','withdrawing','withdrawKind']) delete a[key];
  return a;
}
// Whole salvage, rounded up, so splitting a repair never makes it cheaper.
const keepRepairCost=hp=>Math.ceil(hp/rules().keepRepair.hpPerSalvage-1e-9);
const isDoorTile=(state,x,y)=>{const d=keepDoor(state.zombie.keep);return x===d.x&&y===d.y;};
const repairCost=p=>p.destroyed||p.rubble||p.hp<=0?p.cost:p.cost*rules().repairRate*(1-p.hp/p.maxHp);
// The validation a structure's repair needs, shared by Repair and Repair All.
function repairCheck(state,s) {
  if(!s||s.type==='charge') return fail('Choose a wall piece');
  const pieces=structurePieces(state,s);
  const farmCost=s.type==='farm'?Math.ceil(rules().economy.replantCost*(1-pieces.reduce((sum,p)=>sum+p.crop,0)/pieces.length)-1e-9):null;
  const prices=farmCost===null?pieces.map(repairCost):pieces.map(()=>farmCost/pieces.length),cost=prices.reduce((sum,price)=>sum+price,0);
  if(isSpan(s)&&!s.anchors.every(p=>anchorAt(state,p.x,p.y))) return fail('Rebuild both bridge anchors first');
  if(isSpan(s)) {
    const heights=s.anchors.map(p=>pieceHeight(at(state,p.x,p.y))),height=s.height??Math.min(...heights);
    if(heights.some(h=>h!==height&&(s.type!=='bridge'||h!==height+1))) return fail('Bridge anchors cannot join the stored span height');
    if(Math.min(...heights)!==height) return fail('Rebuild an anchor at the stored bridge deck height');
    // The paid landing belongs to the end piece. Rebuilding changed anchors
    // must not create a landing on an end that never paid for one.
    if(s.type==='bridge') for(const anchor of s.anchors) {
      const end=spanOf(state,s).find(p=>Math.abs(p.x-anchor.x)+Math.abs(p.y-anchor.y)===1);
      if(pieceHeight(at(state,anchor.x,anchor.y))===height+1&&(!end||end.cost<(rules().prices.bridge+rules().bridgeLandingCost)*(state.zombie.city?rules().survival.city.functions.workshopCostFactor:1))) return fail('Stored span has no paid landing at this anchor');
    }
  }
  // A walkway span between pillars needs something to rest on (SPEC §16.24).
  if(isWalkway(s)&&!s.pillar&&ruined(s)&&!walkwayHeld(state,s.x,s.y)) return fail('Rebuild a neighbouring pillar or wall first');
  return {ok:true,pieces,prices,cost};
}
// Repair records feed the demolition refund (SPEC §16.18), so a repair then
// demolish returns no more than the salvage paid.
function restorePieces(state,pieces,prices) {
  for(const [i,p] of pieces.entries()) {
    const hp=p.maxHp-p.hp,price=prices[i];
    if(hp>0||price>0) {
      const previous=p.type==='farm'&&(p.destroyed||p.hp<=0)?null:p.repair?.prep===state.siegeIndex?p.repair:null;
      p.repair={prep:state.siegeIndex,hp:(previous?.hp??0)+hp,salvage:(previous?.salvage??0)+price};
    }
    p.hp=p.maxHp;p.destroyed=false;p.rubble=false;delete p.fuse;
    if(p.type==='farm') {p.crop=1;p.burning=0;delete p.exposure;delete p.burnedFor;delete p.spread;}
  }
}
// Repair All priority (SPEC §16.20): keep, defences, access, settlement, other.
const REPAIR_TIERS={wall:2,highwall:2,halfwall:2,ditch:2,gate:2,highgate:2,connector:2,highconnector:2,
  stairs:3,highstairs:3,bridge:3,drawbridge:3,walkway:3,walkwaystairs:3,house:4,granary:4,farm:4,salvagebuilding:4};
// Three categories (SPEC §16.20): damaged (standing, below full health, and
// the keep), destroyed (ruins: any piece at zero) and scuttled (connectors
// the player detonated, left as rubble). Demolished pieces are gone from the
// list, so they are never recreated; charges are skipped.
export const REPAIR_CATEGORIES=['damaged','destroyed','scuttled'];
const ruined=p=>p.destroyed||p.rubble||p.hp<=0;
function repairOffer(state,x,y) {
  const s=at(state,x,y),check=repairCheck(state,s);
  if(!check.ok) return {...check,action:null,cost:null,label:null};
  const action=s.type==='farm'?(check.pieces.some(ruined)?'restoreFarm':'replant'):
    check.pieces.some(p=>p.rubble&&isConnector(p))?'restore':check.pieces.some(ruined)?'rebuild':'repair';
  const names={wall:'Steel Wall',highwall:'Concrete Wall',halfwall:'Pallet Barricade',ditch:'Trench',highconnector:'High Scuttle Connector',connector:'Scuttle Connector',walkwaystairs:'Walkway Stair',salvagebuilding:'Salvage Building'};
  const name=names[s.type]??UNLOCKS[s.type]?.name??(s.type[0].toUpperCase()+s.type.slice(1));
  const label=`${{repair:'Repair',rebuild:'Rebuild',restore:'Restore',replant:'Replant',restoreFarm:'Restore'}[action]} ${name}`;
  const needed=check.pieces.some(p=>p.hp!==p.maxHp||p.destroyed||p.rubble||p.fuse!==undefined||p.type==='farm'&&p.crop<1);
  if(!needed&&s.type==='farm') return {ok:false,action,cost:check.cost,reason:'Nothing to repair',label};
  if(state.phase!=='live') return {ok:false,action,cost:check.cost,reason:'Live campaign only',label};
  const unsafe=repairDanger(state,check.pieces);if(unsafe) return {ok:false,action,cost:check.cost,reason:unsafe,label};
  if(state.salvage<check.cost) return {ok:false,action,cost:check.cost,reason:'Not enough salvage',label};
  return {ok:true,action,cost:check.cost,reason:null,label};
}
// Local safety replaces the old preparation-only rule (DESIGN_DECISIONS
// 2026-12-21): no repair with a zombie within reach of the structure, no keep
// repair or upgrade while the keep is being struck. No free emergency repairs.
function zombieNear(state,tiles,radius) {
  for(const a of state.zombie.zombies) if(a.hp>0&&!a.neutralised&&!(a.layer>1))
    for(const t of tiles) if(Math.hypot(a.x-(t.x+.5),a.y-(t.y+.5))<=radius+.5) return true;
  return false;
}
function repairDanger(state,pieces) {
  if(pieces.some(p=>Number.isFinite(p.damagedAt)&&state.time-p.damagedAt<rules().safety.repairSeconds-1e-9)) return 'Recently damaged';
  return zombieNear(state,pieces,rules().safety.repairRadius)?'Zombies are attacking it':null;
}
function keepTiles(state) {
  const k=state.zombie.keep,tiles=[];
  for(let y=k.y;y<k.y+k.h;y++) for(let x=k.x;x<k.x+k.w;x++) tiles.push({x,y});
  return tiles;
}
function keepDanger(state,seconds) {
  const z=state.zombie,hit=z.keepHitAt;
  if(Number.isFinite(hit)&&state.time-hit<seconds-1e-9) return 'The keep is under attack';
  return zombieNear(state,keepTiles(state),rules().safety.repairRadius)?'The keep is under attack':null;
}
function repairCategory(pieces) {
  if(pieces.some(p=>p.rubble&&isConnector(p))) return 'scuttled';
  if(pieces.some(ruined)) return 'destroyed';
  return pieces.some(p=>p.hp<p.maxHp||p.type==='farm'&&p.crop<1)?'damaged':null;
}
function repairCandidates(state) {
  const z=state.zombie,plan=[],seen=new Set();
  const missing=z.keep.maxHp-z.keep.hp;
  if(missing>0) plan.push({keep:true,category:'damaged',tier:1,rank:0,id:0,hp:missing,cost:keepRepairCost(missing)});
  for(const s of z.structures) {
    if(s.type==='charge') continue;
    const key=s.building!=null?`b${s.building}`:isSpan(s)?`s${s.type}:${s.span}`:`p${s.id}`;
    if(seen.has(key)) continue;seen.add(key);
    const pieces=structurePieces(state,s),category=repairCategory(pieces);
    if(!category) continue;
    const first=pieces.reduce((a,b)=>a.id<b.id?a:b);
    // Spans rest on anchors, so they come after everything else in their tier.
    plan.push({category,tier:REPAIR_TIERS[s.type]??5,rank:isSpan(s)||isWalkway(s)&&!s.pillar?1:0,id:first.id,type:s.type,x:first.x,y:first.y,piece:s});
  }
  return plan.sort((a,b)=>a.tier-b.tier||a.rank-b.rank||a.id-b.id);
}
const categoryFilter=categories=>{
  const on=new Set(REPAIR_CATEGORIES.filter(c=>categories?.[c]!==false));
  return item=>on.has(item.category);
};
// Walks the candidates in priority order, as if each chosen one were already
// restored, so a bridge sees the anchors rebuilt before it. With a budget,
// whole structures that fit are taken in order (a later, cheaper one still
// fits when an earlier one does not) and the keep alone may be part-repaired.
// Pieces are put back exactly as they were before it returns.
function evaluateRepairs(state,{categories,budget=Infinity}={}) {
  const keepOn=categoryFilter(categories),chosen=[],skipped=[],saved=new Map();
  let left=budget;
  for(const item of repairCandidates(state).filter(keepOn)) {
    if(item.keep) {
      const unsafe=keepDanger(state,rules().safety.repairSeconds);
      if(unsafe) {skipped.push({keep:true,category:item.category,cost:item.cost,reason:unsafe});continue;}
      if(item.cost<=left+1e-9) {chosen.push(item);left-=item.cost;continue;}
      const hp=Math.floor(Math.max(0,left))*rules().keepRepair.hpPerSalvage;
      if(hp>0) {const cost=keepRepairCost(hp);chosen.push({...item,hp,cost,full:item.cost});left-=cost;}
      else skipped.push({keep:true,category:item.category,cost:item.cost,reason:'Not enough salvage'});
      continue;
    }
    const check=repairCheck(state,item.piece);
    const entry={category:item.category,type:item.type,x:item.x,y:item.y,id:item.id,tier:item.tier};
    if(!check.ok) {skipped.push({...entry,reason:check.reason});continue;}
    const unsafe=repairDanger(state,check.pieces);
    if(unsafe) {skipped.push({...entry,cost:check.cost,reason:unsafe});continue;}
    if(check.cost>left+1e-9) {skipped.push({...entry,cost:check.cost,reason:'Not enough salvage'});continue;}
    left-=check.cost;
    chosen.push({...entry,pieces:check.pieces,prices:check.prices,cost:check.cost});
    for(const p of check.pieces) {
      if(!saved.has(p)) saved.set(p,{hp:p.hp,destroyed:p.destroyed,rubble:p.rubble});
      p.hp=p.maxHp;p.destroyed=false;p.rubble=false;
    }
  }
  for(const [p,v] of saved) Object.assign(p,v);
  return {chosen,skipped};
}
const sumCost=items=>items.reduce((sum,item)=>sum+item.cost,0);
function changed(state) {
  state.zombie.structureRevision++;state.zombie.postingRevision++;
  supportPreparationPosts(state);
  if(state.phase==='live') {tickGates(state,0);assignHomes(state);}
  // Construction never reveals fog: vision changes only in running time
  // (SPEC §16.31), so build–reveal–demolish explores nothing.
}
function supportPreparationPosts(state) {
  // Preparation construction is instantaneous; leave displaced defenders on
  // the closest valid ground tile rather than embedded in a new wall/ruin.
  const g=graph(state);
  for(const a of state.zombie.archers) if(alive(a)&&!supported(g,nodeOf(a))) {
    let target=-1,best=Infinity;
    for(let n=0;n<N;n++) if(g.walk[n]&&canStand(g,n)) {
      const p=centerOf(n),d=Math.hypot(a.x-p.x,a.y-p.y);
      if(d<best) {best=d;target=n;}
    }
    if(target>=0) {Object.assign(a,centerOf(target));a.node=target;a.route=null;delete a.climb;delete a._moveTo;}
  }
}
function supported(g,n) {return n>=0&&n<g.adj.length&&(levelOf(n)!==1?!!g.walk[n]:!!(g.decks[n-N]||g.roof[n-N]));}
function moveToReserve(state,a) {
  const z=state.zombie;
  forgetSoldierMoves(state,a.id);
  z.archers=z.archers.filter(s=>s!==a);
  for(const key of ['x','y','node','layer','post','fallback','route','routeRevision','climb','_moveTo','ordered','lastStand','withdrawing','withdrawKind','returning','recallBlocked']) delete a[key];
  z.reserve.push(a);
}
function reserveInvalidPosts(state) {
  const z=state.zombie,g=graph(state),occupied=new Set(),houses=new Map();let roof=0;
  for(const a of [...z.archers]) {
    const n=nodeOf(a.post),house=levelOf(n)===1?at(state,n%W,Math.floor(n%N/W)):null;
    const count=house?.type==='house'?(houses.get(house.building)??0):0;
    if(!supported(g,n)||occupied.has(n)||isRoof(state,n)&&roof>=rules().roofCapacity||house?.type==='house'&&count>=rules().economy.roofCapacity) {moveToReserve(state,a);continue;}
    occupied.add(n);if(isRoof(state,n)) roof++;
    if(house?.type==='house') houses.set(house.building,count+1);
    Object.assign(a,centerOf(n));a.node=n;
  }
}

// Classic v13 and Survival v16 saves are written whenever no major horde is
// in progress, so a reload can never erase one; the previous save stands
// until it is defeated. Ambient zombies on open ground, corpses and the
// checkpoint travel with the save. Only Classic drops zombies on decks
// or mid-climb. Survival retains the current node and active flight.
const ZOMBIE_SAVED=['id','kind','x','y','hp','maxHp','speed','ambient','group','lane'];
const SURVIVAL_ZOMBIE_SAVED=[...ZOMBIE_SAVED,'layer','node','climb','_moveTo','survivalTarget','attackReadyAt','roam','stagger','dormant','home','homeNode','idleSince'];
export function savedZombie(a) {return Object.fromEntries(ZOMBIE_SAVED.filter(key=>a[key]!==undefined).map(key=>[key,a[key]]));}
export function serializeZombie(state) {
  if(state.stageId!=='zombie'||state.phase!=='live'||state.zombie.debug||state.zombie.horde?.active) return null;
  const survival=state.zombie.campaign==='survival';
  return JSON.stringify({version:survival?16:13,state},function(key,value) {
    if(survival&&this===state.zombie) {
      if(['map','windows','edges','props','buildingAt'].includes(key)) return undefined;
    }
    if(survival&&['layout','storeys','cores'].includes(key)&&this.layoutSeed!==undefined) return undefined;
    if(this===state&&key==='checkpoint') return value?{label:value.label,siegeIndex:value.siegeIndex,time:value.time,save:serializeZombie(value.state)}:undefined;
    if(this===state.zombie&&key==='zombies') {
      const living=value.filter(a=>a.hp>0&&!a.neutralised&&a.ambient);
      if(survival) return living.map(a=>Object.fromEntries(SURVIVAL_ZOMBIE_SAVED.filter(key=>a[key]!==undefined).map(key=>[key,a[key]])));
      return living.filter(a=>a.layer===0&&!a.climb).map(savedZombie);
    }
    if(this===state.zombie&&key==='corpses') {const list=[];for(let t=0;t<N;t++) if(value[t]>0) list.push([t,value[t]]);return {sparse:list};}
    if(this===state.zombie&&(key==='schedule'||key==='command'||key==='fire'||key==='blasts')) return undefined;
    if(this===state.zombie&&key==='rubble') return encodeRubble(state);
    if(this===state.zombie&&key==='fertile') return encodeFertile(state);
    if(this===state.zombie&&key==='roads') return encodeRoads(value);
    if(this===state.zombie&&key==='wrecks') return encodeWrecks(value);
    if(this===state.zombie&&key==='fog') return {explored:encodeFog(state)};
    if(this===state.zombie&&key==='civilians') return savedCivilianRecords(state);
    return isGate(this)&&(key==='motion'||key.startsWith('_gate'))?undefined:value;
  });
}

const CIVILIAN_RUNTIME=['x','y','layer','node','sheltered','contactSeconds','work','carry'];
function savedCivilianRecords(state) {
  const people=new Map(state.zombie.civilians.map(c=>[c.id,c]));
  return civilianRecords(state).map(record=>{
    const c=people.get(record.id);
    if(!Number.isFinite(c.x)) return record;
    const scentRuntime=Object.fromEntries(CIVILIAN_RUNTIME.filter(key=>c[key]!==undefined).map(key=>[key,c[key]]));
    if(c.work?.target?.site) scentRuntime.work={...c.work,target:{...c.work.target,site:c.work.target.site.id}};
    return {...record,scentRuntime};
  });
}

// Source positions and their work phase must resume together. Resetting a
// commuter to home on reload would change the scent deposited at the next step.
function restoreCivilianRuntime(state,version) {
  const node=n=>Number.isSafeInteger(n)&&n>=0&&n<nodeCount(state.zombie);
  const nonnegative=n=>Number.isFinite(n)&&n>=0;
  const object=value=>value&&typeof value==='object'&&!Array.isArray(value);
  for(const c of state.zombie.civilians) {
    const runtime=c.scentRuntime;delete c.scentRuntime;
    if(version<11||runtime===undefined) continue;
    if(!object(runtime)||Object.keys(runtime).some(key=>!CIVILIAN_RUNTIME.includes(key))||
      !Number.isFinite(runtime.x)||!Number.isFinite(runtime.y)||runtime.x<0||runtime.y<0||runtime.x>=W||runtime.y>=W||!validLevel(state,runtime.layer)||
      runtime.node!==undefined&&!node(runtime.node)||runtime.sheltered!==undefined&&typeof runtime.sheltered!=='boolean'||
      runtime.contactSeconds!==undefined&&!nonnegative(runtime.contactSeconds)||runtime.carry!==undefined&&(!nonnegative(runtime.carry)||runtime.carry>rules().work.load)) throw new Error('Invalid saved civilian scent runtime');
    const w=runtime.work;
    if(w!==undefined) {
      if(!object(w)||!['walking','working','farming','idle','commuting','moving','holding','blocked','carrying','evacuating','sheltered','retreating'].includes(w.state)||
        !nonnegative(w.load)||w.load+(runtime.carry??0)>rules().work.load||
        ['safeFor','gather','transition'].some(key=>w[key]!=null&&!nonnegative(w[key]))||
        w.warned!==undefined&&typeof w.warned!=='boolean'||w.cutOffCause!==undefined&&typeof w.cutOffCause!=='string'||
        ['revision','blockedRevision'].some(key=>w[key]!==undefined&&typeof w[key]!=='string')||
        ['path','goals'].some(key=>w[key]!=null&&(!Array.isArray(w[key])||!w[key].every(node)))||
        w.index!==undefined&&(!Number.isSafeInteger(w.index)||w.index<1||w.path&&w.index>w.path.length)) throw new Error('Invalid saved civilian work');
      const target=w.target;
      if(target!=null) {
        if(!object(target)||!['clear','salvage','build'].includes(target.kind)||!node(target.spot)||levelOf(target.spot)===1||
          target.kind==='clear'&&(!node(target.tile)||levelOf(target.tile)===1)||
          target.kind==='build'&&!state.zombie.blueprints.some(bp=>bp.id===target.blueprint&&bp.status!=='Complete')||
          target.kind==='salvage'&&!state.zombie.sites.some(site=>site.id===target.site)) throw new Error('Invalid saved civilian work target');
        if(target.kind==='salvage') target.site=state.zombie.sites.find(site=>site.id===target.site);
      }
    }
    // Canonical records merge carried salvage for older saves. Runtime already
    // records the original split, so replace that merge instead of adding it.
    delete c.carry;Object.assign(c,runtime);
  }
}

// A legacy save can contain someone in a building placed over them. Search
// only the containing footprint for an exit, never through adjacent walls.
function repairGroundOccupant(state, unit, nav) {
  if ((unit.layer ?? 0) !== 0 || !Number.isFinite(unit.x) || !Number.isFinite(unit.y)) return;
  const start = Math.floor(unit.y) * W + Math.floor(unit.x);
  if (nav.walk[start]) return;
  const piece = at(state, start % W, Math.floor(start / W));
  if (!piece || !blocksGround(piece)) return;
  const queue = [start], seen = new Set(queue);
  for (let i = 0; i < queue.length; i++) {
    const tile = queue[i], x = tile % W, y = Math.floor(tile / W);
    for (const [dx, dy] of Object.values(DIRS)) {
      if (!validTile(x + dx, y + dy)) continue;
      const next = (y + dy) * W + x + dx;
      if (seen.has(next)) continue;
      seen.add(next);
      if (nav.walk[next]) {
        Object.assign(unit, centerOf(next)); unit.node = next;
        if (unit.post) unit.route = null;
        delete unit.climb;
        if (unit.post && unit.post.layer === 0 && Math.floor(unit.post.x) === start % W && Math.floor(unit.post.y) === Math.floor(start / W))
          unit.post = centerOf(next);
        if (unit.work) { unit.work.path = null; unit.work.index = 1; unit.work.revision = ''; unit.work.transition = null; }
        return;
      }
      const other = at(state, x + dx, y + dy);
      if (piece.building != null && other?.building === piece.building && blocksGround(other)) queue.push(next);
    }
  }
  // Last resort for a legacy save: a sealed footprint (e.g. a wall line built
  // over someone) must not make the campaign unloadable. Take the nearest open
  // ground tile, even across masonry; it only happens once, at load.
  const wide = [start], visited = new Set(wide);
  for (let i = 0; i < wide.length; i++) {
    const tile = wide[i], x = tile % W, y = Math.floor(tile / W);
    for (const [dx, dy] of Object.values(DIRS)) {
      if (!validTile(x + dx, y + dy)) continue;
      const next = (y + dy) * W + x + dx;
      if (visited.has(next)) continue;
      visited.add(next);
      if (nav.walk[next]) {
        Object.assign(unit, centerOf(next)); unit.node = next; unit.route = null;
        delete unit.climb;
        if (unit.post && unit.post.layer === 0 && Math.floor(unit.post.x) === start % W && Math.floor(unit.post.y) === Math.floor(start / W))
          unit.post = centerOf(next);
        if (unit.work) { unit.work.path = null; unit.work.index = 1; unit.work.revision = ''; unit.work.transition = null; }
        return;
      }
      wide.push(next);
    }
  }
  throw new Error('Cannot repair a unit trapped inside a structure');
}

// Preparation saves preserve the fixed-step remainder exactly: loading cannot
// grant an extra scent step or erase a siege's shared investigative budget.
function validateScentSave(state) {
  validateScent(state);
  const {investigation}=state.zombie;
  const record=value=>value!==null&&typeof value==='object'&&!Array.isArray(value);
  if(!record(investigation)||!Number.isSafeInteger(investigation.siege)||investigation.siege<1||investigation.siege>state.siegeIndex||
    !record(investigation.spent)||!Array.isArray(investigation.log)||Object.values(investigation.spent).some(value=>!Number.isFinite(value)||value<0)) throw new Error('Invalid investigation budget');
  const seen=new Set();
  for(const entry of investigation.log) {
    if(!record(entry)||typeof entry.key!=='string'||seen.has(entry.key)||!Object.hasOwn(investigation.spent,entry.key)||
      !['farm','house','factory','office','depot','warehouse','scrapyard'].includes(entry.kind)||!Number.isSafeInteger(entry.building)||entry.building<1||
      !Number.isFinite(entry.amount)||entry.amount<0||!Number.isFinite(entry.reference)||entry.reference<=0||
      entry.amount!==investigation.spent[entry.key]||entry.amount>entry.reference*rules().investigation.budgets[entry.kind]+1e-9) throw new Error('Invalid investigation log');
    seen.add(entry.key);
  }
  if(Object.keys(investigation.spent).some(key=>!seen.has(key))) throw new Error('Invalid investigation log');
}

const validLevel = (state, layer) => Number.isInteger(layer) && layer >= 0 && layer * N < nodeCount(state.zombie);
function validateSurvivalSave(state) {
  const z=state.zombie, p=z.player, cfg=rules().survival, k=z.keep;
  const validPosition=unit=>validTile(Math.floor(unit?.x),Math.floor(unit?.y));
  const candidate=z.candidates?.find?.(c=>c.id===z.hq?.candidateId);
  const building=z.city?.buildings?.find?.(b=>b.id===z.hq?.candidateId);
  if(z.campaign!=='survival'||z.urbanVersion!==4||z.city?.version!==4||!candidate||!building?.claimable||
    !Object.hasOwn(cfg.city.hq,z.hq.archetype)||building.archetype!==z.hq.archetype||
    typeof z.hq.established!=='boolean'||!Array.isArray(z.hq.entrances)||!z.hq.entrances.length||
    !validTile(k?.x,k?.y)||!validTile(k.x+k.w-1,k.y+k.h-1)||
    ['x','y','w','h'].some(key=>k[key]!==candidate[key]||k[key]!==building[key])||
    !Array.isArray(z.caches)||!Array.isArray(z.survivors)||z.survivors.length!==cfg.groupCount||
    !validPosition(p)||!validLevel(state,p.layer)||!Number.isInteger(p.node)||levelOf(p.node)!==p.layer||
    !p.alive||p.maxHp!==cfg.player.hp||p.maxStamina!==cfg.player.stamina||
    ![p.hp,p.stamina,p.yaw,p.pitch,p.carry?.salvage,p.carry?.food].every(Number.isFinite)||
    p.hp<=0||p.hp>p.maxHp||p.stamina<0||p.stamina>p.maxStamina||
    p.carry.salvage<0||p.carry.food<0||p.carry.salvage+p.carry.food>cfg.player.carry)
    throw new Error('Invalid Survival Campaign save');
}

export function deserializeZombie(text) {
  const saved=JSON.parse(text), state=saved?.state;
  // Before v13 every save was a preparation; it becomes the live campaign
  // with the next major horde due in the preparation time that was left.
  if(![1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16].includes(saved?.version)||state?.stageId!=='zombie'||state.phase!==(saved.version<13?'prep':'live')||!state.zombie) throw new Error('Invalid Zombie Siege save');
  const z=state.zombie,survival=saved.version===16;
  if(saved.version===15&&z.campaign==='survival') throw new Error('This Survival save predates the multi-storey update');
  if(saved.version===14&&z.campaign==='survival') throw new Error('This Survival save predates the city update');
  if(survival) validateSurvivalSave(state);
  else for(const key of ['campaign','player','playerInput','hq','survivors','caches','candidates']) delete z[key];
  const k=survival?z.keep:ZOMBIE_MAP.keep;
  if(!Number.isFinite(state.time)||state.time<0||!Number.isSafeInteger(state.tick)||state.tick<0) throw new Error('Invalid Zombie Siege state');
  z.fertile=saved.version>=12?decodeFertile(z.fertile,N):new Uint8Array(Math.ceil(N/8));
  if(saved.version<11) {
    delete z.scent;ensureScent(state);
    z.investigation={siege:state.siegeIndex,spent:{},log:[]};
  } else validateScentSave(state);
  if(z.clearance===undefined) z.clearance={};
  if(z.clearCrew===undefined) z.clearCrew=rules().work.clearCrew;
  if(z.builderCrew===undefined) z.builderCrew=rules().construction.builderCrew;
  if(z.blueprints===undefined) z.blueprints=[];
  if(z.aftermathWorked===undefined) z.aftermathWorked=z.survived;
  if(saved.version<13) {
    // Saves from before active preparation start a full countdown (SPEC §16.31).
    if(z.prepRemaining===undefined) z.prepRemaining=rules().prep.seconds;
    if(!Number.isFinite(z.prepRemaining)||z.prepRemaining<0||z.prepRemaining>rules().prep.seconds) throw new Error('Invalid preparation countdown');
    z.horde={countdown:z.prepRemaining,active:false};delete z.prepRemaining;delete z.ambient;
  } else {
    const h=z.horde,a=z.ambient,limit=survival?rules().survival.firstHorde:Math.max(rules().hordes.first,rules().hordes.interval);
    const validTimer=z.hq?.established===false ? h?.countdown===null : Number.isFinite(h?.countdown)&&h.countdown>=0&&h.countdown<=limit;
    if(!h||typeof h!=='object'||h.active!==false||!validTimer||Object.keys(h).some(key=>!['countdown','active'].includes(key))) throw new Error('Invalid horde countdown');
    if(a!==undefined&&(!a||typeof a!=='object'||!['wandererCountdown','groupCountdown'].every(key=>Number.isFinite(a[key]))||!Number.isSafeInteger(a.nextGroup)||a.nextGroup<1)) throw new Error('Invalid ambient threat state');
    if(Object.hasOwn(z,'prepRemaining')) throw new Error('Invalid horde countdown');
    const alarm=z.alarm;
    if(alarm!==undefined&&(!alarm||typeof alarm!=='object'||typeof alarm.active!=='boolean'||!Number.isFinite(alarm.since)||Object.keys(alarm).some(key=>!['active','since'].includes(key)))) throw new Error('Invalid alarm');
  }
  state.phase='live';
  if(z.terrainWidth!==undefined&&z.terrainWidth!==W||z.terrainHeight!==undefined&&z.terrainHeight!==W) throw new Error('Invalid rubble dimensions');
  for(const key of ['terrainSeed','settlementSeed']) if(z[key]!==undefined&&(!Number.isInteger(z[key])||z[key]!==(z[key]>>>0))) throw new Error('Invalid terrain seed');
  if(saved.version>=8) {
    z.rubble=decodeRubble(z.rubble,survival?nodeCount(z):N);
    if(!Number.isSafeInteger(z.rubbleRevision)||z.rubbleRevision<0) throw new Error('Invalid rubble revision');
  } else {
    z.rubble=new Uint8Array(N);z.rubbleRevision=0;
    // Original v7 campaigns placed free starters without storing their seed.
    // Their zero-investment buildings distinguish them from bare layouts.
    const hadSettlement=z.structures?.some(s=>isBuilding(s)&&s.invest?.length&&s.invest.every(i=>i.prep===0&&i.salvage===0));
    const terrainSeed=z.terrainSeed??z.settlementSeed??(saved.version<7||hadSettlement?(z.encounterSeed??state.rng?.seed):undefined);
    if(terrainSeed!==undefined) generateRubble(state,terrainSeed);
  }
  // Urban maps (stage E) carry a road layer and wrecks; every other save
  // keeps its map exactly and has neither.
  // A save from before v13 never had one; its map is the classic terrain.
  if(saved.version<13) {delete z.mapStyle;delete z.roads;delete z.wrecks;delete z.urbanVersion;}
  // Version-2 urban maps (buried streets, DESIGN_DECISIONS 2026-12-23); older
  // urban saves keep their map and payouts exactly.
  if(z.urbanVersion!==undefined&&(z.mapStyle!=='urban'||z.urbanVersion!==(survival?4:2))) throw new Error('Invalid map style');
  if(z.mapStyle!==undefined) {
    if(z.mapStyle!=='urban') throw new Error('Invalid map style');
    z.roads=decodeRoads(z.roads,N,z.urbanVersion);z.wrecks=decodeWrecks(z.wrecks,N,z.rubble);
  } else if(z.roads!==undefined||z.wrecks!==undefined) throw new Error('Invalid map style');
  if(survival) {
    restoreCity(state);
    restoreHeadquarters(state);
  }
  if(saved.version<6) z.reserve=[];
  if(!Array.isArray(z.reserve)) throw new Error('Invalid reserve');
  if(saved.version<5) {state.salvage=state.gold;delete state.gold;}
  else if(Object.hasOwn(state,'gold')) throw new Error('Invalid Zombie Siege resources');
  delete z.debug;
  if(saved.version<10&&z.keep) z.keep.level=1;
  const keepLevel=z.keep?.level, keepRules=rules().keepLevels[keepLevel-1];
  if(!Number.isInteger(keepLevel)||!keepRules||z.keep.maxHp!==Math.round(rules().keepHp*keepRules.hpMult)) throw new Error('Invalid keep level');
  if(!Number.isSafeInteger(state.siegeIndex)||state.siegeIndex<1||!Number.isFinite(state.salvage)||state.salvage<0||
    !Number.isInteger(state.rng?.seed)||!Number.isSafeInteger(state.nextId)||state.nextId<1||
    !Array.isArray(z.structures)||!Array.isArray(z.archers)||!z.keep||
    ['x','y','w','h'].some(key=>z.keep[key]!==k[key])||!Number.isFinite(z.keep.hp)||z.keep.hp<=0||z.keep.hp>z.keep.maxHp||
    !Number.isInteger(z.survived)||z.survived!==state.siegeIndex-1) throw new Error('Invalid Zombie Siege state');
  if(saved.version<4) {
    const xp=rules().leadership.legacyXpPerSiege*z.survived;
    z.leadership={xp,rank:rankForXp(xp),rewarded:z.survived};
    z.seenUnlocks=state.siegeIndex-1;
    z.encounterSeed=state.rng.seed>>>0;
  }
  const leadership=z.leadership;
  if(!Number.isInteger(leadership?.xp)||leadership.xp<0||leadership.rank!==rankForXp(leadership.xp)||
    !Number.isSafeInteger(leadership.rewarded)||leadership.rewarded<0||leadership.rewarded>z.survived||
    !Number.isSafeInteger(z.seenUnlocks)||z.seenUnlocks<0||z.seenUnlocks>state.siegeIndex||
    !Number.isInteger(z.encounterSeed)||z.encounterSeed!==(z.encounterSeed>>>0)) throw new Error('Invalid Zombie Siege progression');
  // Saves from before the keep had its own door: add it, and clear (with a
  // full refund of the HP-scaled value) any piece built in the doorway.
  if(z.keep.door===undefined) {
    z.keep.door={hp:rules().doorHp,maxHp:rules().doorHp};
    const blocked=z.structures.filter(s=>isDoorTile(state,s.x,s.y));
    if(blocked.some(isSpan)) throw new Error('Invalid saved structure');
    for(const s of blocked) state.salvage+=Number.isFinite(s.cost)&&Number.isFinite(s.hp)&&s.maxHp>0?s.cost*s.hp/s.maxHp:0;
    z.structures=z.structures.filter(s=>!isDoorTile(state,s.x,s.y));
  }
  const door=z.keep.door;
  if(!door||door.maxHp!==Math.round(rules().doorHp*keepRules.doorMult)||!Number.isFinite(door.hp)||door.hp<0||door.hp>door.maxHp) throw new Error('Invalid keep door');
  delete door.nextEntry;
  // v5 saves could keep the wall a constructed gate replaced, on the gate's
  // own tile. Drop that leftover wall; any other shared tile stays invalid.
  if(saved.version===5) {
    const gateTiles=new Set(z.structures.filter(isGate).map(s=>s.y*W+s.x));
    z.structures=z.structures.filter(s=>!(['wall','highwall'].includes(s.type)&&gateTiles.has(s.y*W+s.x)));
  }
  // Salvage-site buildings arrived in v9; older saves regain them from their sites.
  if(saved.version<9) z.structures=z.structures.filter(s=>!isSalvageBuilding(s));
  const occupied=new Set(),ids=new Set();
  for(const s of z.structures) {
    if(!(Object.hasOwn(rules().prices,s.type)||isBuilding(s)||isSalvageBuilding(s)&&saved.version>=9&&Number.isSafeInteger(s.building)&&typeof s.high==='boolean')||!validTile(s.x,s.y)||(z.map??ZOMBIE_MAP).map[s.y][s.x]!=='.'||isDoorTile(state,s.x,s.y)||cityReserved(state,s.x,s.y)||
      (s.x>=k.x&&s.x<k.x+k.w&&s.y>=k.y&&s.y<k.y+k.h)||occupied.has(s.y*W+s.x)||
      !Number.isSafeInteger(s.id)||ids.has(s.id)||!Number.isFinite(s.hp)||s.hp<0||s.hp>hpOfPiece(s)||
      s.maxHp!==hpOfPiece(s)||!Number.isFinite(s.cost)||s.cost<0||
      isGate(s)&&(typeof s.open!=='boolean'||s.mode!==undefined&&!GATE_MODES.includes(s.mode))||
      isStairPiece(s)&&!(saved.version===1&&s.dir===undefined)&&!Object.hasOwn(DIRS,s.dir)||
      isSpan(s)&&(!Number.isSafeInteger(s.span)||!Array.isArray(s.anchors)||s.anchors.length!==2||!s.anchors.every(p=>validTile(p?.x,p?.y)))||
      s.type==='drawbridge'&&(typeof s.raised!=='boolean'||s.motion!=null)||
      s.type==='charge'&&!validCharge(s)||
      s.pillar!==undefined&&(!(isWalkway(s)||isWalkwayStair(s))||typeof s.pillar!=='boolean')) throw new Error('Invalid saved structure');
    if(isGate(s)) {
      s.mode??=s.open?'open':'auto';
      delete s.motion;
      for(const key of Object.keys(s)) if(key.startsWith('_gate')) delete s[key];
    }
    occupied.add(s.y*W+s.x);ids.add(s.id);
  }
  derivePillars(state);
  if(saved.version<8) {
    // Preserve every old footprint and its one-tile building margin.
    for(const s of z.structures) for(let dy=-1;dy<=1;dy++) for(let dx=-1;dx<=1;dx++)
      if(validTile(s.x+dx,s.y+dy)) z.rubble[(s.y+dy)*W+s.x+dx]=0;
  }
  if(z.sites===undefined) {
    z.sites=[];
    if(z.terrainSeed!==undefined) generateSites(state,z.terrainSeed);
  }
  // Older sites become elevated buildings where their footprint is still
  // free (SPEC §16.32); a footprint already built over stays an open site.
  if(saved.version<9) {for(const site of z.sites) delete site.building;raiseSiteBuildings(state);}
  validateWork(state);
  for(const a of z.archers) {
    if(!Number.isSafeInteger(a.id)||ids.has(a.id)||!validTile(Math.floor(a.x),Math.floor(a.y))||!validLevel(state,a.layer)||
      a.kind!==undefined&&!SOLDIER_KINDS.includes(a.kind)||a.targetMode!==undefined&&!sniperModes().includes(a.targetMode)||
      !Number.isFinite(a.hp)||a.hp<=0||a.hp>maxHpOf(a.kind??'archer')||!a.post||!validTile(Math.floor(a.post.x),Math.floor(a.post.y))||!validLevel(state,a.post.layer)||
      a.hold!==undefined&&typeof a.hold!=='boolean'||a.stance!==undefined&&!STANCES.includes(a.stance)||
      a.returning!==undefined&&typeof a.returning!=='boolean'||a.recallBlocked!==undefined&&typeof a.recallBlocked!=='boolean'||
      a.fallback!=null&&(!Number.isFinite(a.fallback.x)||!Number.isFinite(a.fallback.y)||!validTile(Math.floor(a.fallback.x),Math.floor(a.fallback.y))||!validLevel(state,a.fallback.layer))) throw new Error('Invalid saved rifleman');
    // Saves without standing orders still hold their ground; explicit stances
    // and fallbacks persist, independently of the default for new soldiers.
    if(a.fallback===null) delete a.fallback;
    a.kind??='archer';a.maxHp=maxHpOf(a.kind);supply(a);
    ids.add(a.id);if(!survival) {a.route=null;delete a.climb;}resetMorale(a);
  }
  for(const a of z.archers) if(a.priorityKind!==undefined&&!Object.hasOwn(rules().kinds,a.priorityKind)) throw new Error('Invalid saved rifleman');
  for(const a of z.reserve) {
    if(!Number.isSafeInteger(a.id)||a.id<1||ids.has(a.id)||!SOLDIER_KINDS.includes(a.kind)||!Number.isFinite(a.hp)||a.hp<=0||a.maxHp!==maxHpOf(a.kind)||a.hp>a.maxHp||
      ['x','y','node','layer','post','fallback','route','routeRevision','climb','_moveTo','ordered','lastStand','withdrawing','withdrawKind','returning','recallBlocked'].some(key=>Object.hasOwn(a,key))||
      a.loophole!==undefined&&(!Number.isSafeInteger(a.loophole)||a.loophole<0)||
      a.stance!==undefined&&!STANCES.includes(a.stance)||a.targetMode!==undefined&&!sniperModes().includes(a.targetMode)) throw new Error('Invalid reserve soldier');
    ids.add(a.id);
  }
  if(saved.version>=5) {
    if(saved.version<7) migrateConstruction(state);
    else if(Object.hasOwn(z,'projects')||Object.hasOwn(z,'labour')) throw new Error('Invalid construction projects or labour');
    validateEconomy(state,ids);validateCivilians(state);
  }
  // Command groups, zones and custom alarms (SPEC §16.11); older saves have none.
  loadZones(state,z.zones!==undefined,ids);loadCommand(state,ids);
  validateBlueprints(state,ids);
  if([...ids].some(id=>id>=state.nextId)) throw new Error('Invalid saved identifier');
  if(saved.version<5) {
    initializeEconomy(state,{legacy:true});
    migrateConstruction(state);
    validateEconomy(state,ids);
  }
  const corpses=new Float32Array(N),savedZombies=saved.version>=13?z.zombies:[];
  if(saved.version<13) {
    if(!z.corpses||Object.keys(z.corpses).length!==N||Object.values(z.corpses).some(v=>v!==0)) throw new Error('Preparation corpses must be burned');
  } else {
    if(!Array.isArray(z.corpses?.sparse)) throw new Error('Invalid corpses');
    for(const entry of z.corpses.sparse) {
      if(!Array.isArray(entry)||!Number.isSafeInteger(entry[0])||entry[0]<0||entry[0]>=N||!Number.isFinite(entry[1])||entry[1]<=0||corpses[entry[0]]>0) throw new Error('Invalid corpses');
      corpses[entry[0]]=entry[1];
    }
    const nav=graph(state);
    const fields=survival?SURVIVAL_ZOMBIE_SAVED:ZOMBIE_SAVED;
    if(!Array.isArray(savedZombies)||savedZombies.some(a=>!a||typeof a!=='object'||Object.keys(a).some(key=>!fields.includes(key))||
      !Number.isSafeInteger(a.id)||a.id<1||a.id>=state.nextId||ids.has(a.id)||!Object.hasOwn(rules().kinds,a.kind)||
      !['wanderer','group'].includes(a.ambient)&&!(survival&&a.ambient==='dormant')||
      !Number.isFinite(a.x)||!Number.isFinite(a.y)||!validTile(Math.floor(a.x),Math.floor(a.y))||!Number.isFinite(a.hp)||a.hp<=0||!Number.isFinite(a.maxHp)||a.hp>a.maxHp||
      !Number.isFinite(a.speed)||a.speed<=0||a.group!==undefined&&!Number.isSafeInteger(a.group)||!Array.isArray(a.lane)||a.lane.length!==2||!a.lane.every(Number.isFinite))) throw new Error('Invalid saved zombie');
    for(const a of savedZombies) ids.add(a.id);
    // A wall raised over a saved wanderer since cannot happen (saves are whole), but
    // guard anyway: such a zombie is dropped rather than left inside masonry.
    for(let i=savedZombies.length-1;i>=0;i--) if(!survival&&!nav.walk[Math.floor(savedZombies[i].y)*W+Math.floor(savedZombies[i].x)]) savedZombies.splice(i,1);
  }
  z.corpses=corpses;z.schedule=[];z.spawnIndex=0;z.spawned=0;
  z.zombies=savedZombies.map(a=>({layer:0,climb:null,...a,neutralised:false,noRouteSeconds:0,idleSeconds:0}));
  z.corpseLost=0;z.archerMass=0;z.blasts=[];delete z.bountySalvage;delete z.bountyGold;
  for(const s of z.structures) if(s.type==='charge') {s.detected=0;s.triggerTime=0;delete s.chain;}
  for(const s of z.structures) {delete s.burning;delete s.exposure;delete s.burnedFor;delete s.spread;}
  delete z.fire;
  prepareEncounter(state);
  for(const key of ['structureRevision','rampRevision','postingRevision'])
    if(!Number.isSafeInteger(z[key])||z[key]<0) throw new Error('Invalid saved revision');
  if(saved.version===1) {
    // Preserve the castle and treasury; choose the first reachable ground
    // entrance in n/e/s/w order, then any walkable side, or refund the stairs.
    const g=friendlyGraph(graph(state)),seen=new Set([doorNodes(state).ground]),queue=[...seen];
    for(let i=0;i<queue.length;i++) for(const edge of g.adj[queue[i]]) if(edge.node<N&&!seen.has(edge.node)) {seen.add(edge.node);queue.push(edge.node);}
    for(const s of z.structures) if(s.type==='stairs'&&s.dir===undefined) {
      const sides=Object.entries(DIRS).filter(([, [dx,dy]])=>validTile(s.x+dx,s.y+dy)&&g.walk[(s.y+dy)*W+s.x+dx]);
      const chosen=sides.find(([, [dx,dy]])=>seen.has((s.y+dy)*W+s.x+dx))??sides[0];
      if(chosen) s.dir=chosen[0];
      else {s.type='wall';s.cost=rules().prices.wall;state.salvage+=rules().prices.stairs-rules().prices.wall;}
    }
    z.structureRevision++;
  }
  validateInvestments(state,saved.version);
  delete state.snapshot;delete state.results;
  const g=graph(state);
  for(const a of z.archers) repairGroundOccupant(state,a,g);
  if(z.archers.some(a=>!supported(g,nodeOf(a)))||z.archers.filter(a=>isRoof(state,nodeOf(a))).length>rules().roofCapacity) throw new Error('Invalid rifleman location');
  for(const house of buildings(state,'house')) if(z.archers.filter(a=>a.layer===1&&at(state,nodeOf(a)%W,Math.floor(nodeOf(a)%N/W))?.building===house.building).length>rules().economy.roofCapacity) throw new Error('Invalid house roof occupancy');
  // Loading preserves saved work allocations (including migrated idle jobs).
  // Targets fill vacancies on the next ordinary assignment event, not reload.
  const crewTarget=z.clearCrew,builderTarget=z.builderCrew,siteTargets=z.sites.map(site=>({site,target:site.target}));
  z.clearCrew=z.civilians.filter(c=>c.job==='clear').length;
  z.builderCrew=z.civilians.filter(c=>c.job==='builder').length;
  for(const {site} of siteTargets) site.target=z.civilians.filter(c=>c.job==='salvage'&&c.site===site.id).length;
  assignHomes(state);
  z.clearCrew=crewTarget;
  z.builderCrew=builderTarget;
  for(const {site,target} of siteTargets) site.target=target;
  const savedFog=z.fog;
  if(savedFog!==undefined && (!savedFog || typeof savedFog!=='object' || typeof savedFog.explored!=='string')) throw new Error('Invalid fog field');
  restoreCivilianRuntime(state,saved.version);
  if(survival) {
    for(const unit of [z.player,...z.archers,...z.zombies,...z.survivors,...z.civilians]) {
      if(!Number.isFinite(unit.x)) continue;
      const node=nodeOf(unit), climb=unit.climb??unit.work?.climb;
      if(!validLevel(state,unit.layer)||!Number.isInteger(node)||levelOf(node)!==unit.layer||
         unit.layer>1&&!g.walk[node]&&unit.hp!==0&&unit.state!=='joined') throw new Error('Invalid Survival level');
      if(climb?.transition==='city-flight') {
        const edge=g.adj[node]?.find(e=>e.node===climb.to&&e.transition==='city-flight');
        if(!edge||climb.from!==node||climb.direction!==edge.direction||climb.total!==edge.seconds||
           !Number.isFinite(climb.remaining)||climb.remaining<=0||climb.remaining>climb.total)
          throw new Error('Invalid Survival stair flight');
      }
    }
  }
  for(const c of z.civilians) if(!c.sheltered) repairGroundOccupant(state,c,g);
  initFog(state,savedFog?.explored,savedFog===undefined);
  resetOrders(state);
  // Firing positions are saved with their soldiers; one no longer valid (a
  // changed keep, an empty rifle) is reassigned as in play.
  for(const a of z.archers) delete a.loophole;
  syncGarrison(state);
  const checkpoint=saved.version>=13?saved.state.checkpoint:undefined;
  delete state.checkpoint;
  if(checkpoint!==undefined) {
    if(!checkpoint||typeof checkpoint!=='object'||typeof checkpoint.label!=='string'||typeof checkpoint.save!=='string'||
      !Number.isSafeInteger(checkpoint.siegeIndex)||checkpoint.siegeIndex<1||checkpoint.siegeIndex>state.siegeIndex||!Number.isFinite(checkpoint.time)) throw new Error('Invalid checkpoint');
    const inner=deserializeZombie(checkpoint.save);delete inner.checkpoint;
    if(inner.siegeIndex!==checkpoint.siegeIndex||inner.zombie.campaign!==z.campaign) throw new Error('Invalid checkpoint');
    state.checkpoint={label:checkpoint.label,siegeIndex:checkpoint.siegeIndex,time:checkpoint.time,state:inner};
  } else writeCheckpoint(state,z.survived?`Horde ${z.survived} cleared`:'Campaign start');
  return state;
}

function personalRepair(state,x,y) {
  const {player,keep}=state.zombie;
  if(x===null) {
    const interval=rules().survival.player.repairInterval;
    if(state.salvage<1||keep.hp>=keep.maxHp||keepDanger(state,rules().safety.repairSeconds)) return;
    if(player.work.elapsed+1e-9<(player.work.nextRepair??0)) return;
    state.salvage--;
    keep.hp=Math.min(keep.maxHp,keep.hp+rules().keepRepair.hpPerSalvage);
    player.work.nextRepair=(player.work.nextRepair??0)+interval;
    return;
  }
  if(repairStructure(state,x,y).ok) player.work=null;
}

function repairStructure(state,x,y,record) {
  if(state.phase!=='live') return fail('Live campaign only');
  const check=repairCheck(state,at(state,x,y));if(!check.ok) return check;
  const {pieces,prices,cost}=check;
  const offer=repairOffer(state,x,y);if(!offer.ok) return offer;
  const result={ok:true,cost,action:offer.action,label:offer.label};
  if(!pieces.some(p=>p.hp!==p.maxHp||p.destroyed||p.rubble||p.fuse!==undefined||p.type==='farm'&&p.crop<1)) return result;
  const occupancy=footprintOccupancy(state,pieces.filter(p=>p.destroyed||p.rubble||p.hp<=0));
  if(!occupancy.ok) return occupancy;
  applyFootprintMoves(occupancy);
  record?.(pieces,pieces);
  state.salvage-=cost;
  restorePieces(state,pieces,prices);
  if(!record) changed(state);
  return result;
}

// ---- Continuous simulation (DESIGN_DECISIONS 2026-12-21) ----
// One tick runs everything: work, gates, soldiers, zombies, fog and scent.
// Major hordes arrive on a countdown; ambient wanderers and roaming groups
// come and go between them. Nothing stops when a horde arrives or ends.
export function stepZombie(state,dt=rules().dt) {
  if(state.stageId!=='zombie'||state.phase!=='live'||state.speed===0) return;
  if(state.zombie.player&&state.zombie.pause?.size) return;
  state.time+=dt;state.tick++;
  const z=state.zombie;
  if(!z.command) resetOrders(state);
  startPrepWork(state);
  stepHorde(state,dt);
  if(z.player) stepPlayer(state,dt,personalRepair);
  stepAmbient(state,dt);
  const keepHp=z.keep.hp;
  stepCombat(state,dt);
  if(z.player&&!z.player.alive) {finish(state,'defeat','player_down');return;}
  if(z.blueprints.length) reconcileSupports(state);
  stepReturning(state);
  if(z.keep.hp<keepHp-1e-9) z.keepHitAt=state.time;
  if(stepWork(state,dt)) assignHomes(state);
  if(z.player?.work?.type==='build') {
    const bp=z.blueprints.find(b=>b.id===z.player.work.id);
    if(!bp||bp.progress>=1) z.player.work=null;
    else z.player.work.elapsed=bp.progress*bp.seconds;
  }
  if(!z.alarm?.active) for(const blueprint of z.blueprints) if(blueprint.progress>=1&&blueprint.status!=='Complete') completeBlueprint(state,blueprint,changed);
  stepScent(state,dt);
  tickFog(state,dt);
  if(z.player) {
    stepSurvival(state,dt);
    for(const move of pendingClearMoves(state)) manual(state,move.ids,groupMove(state,move.ids,move.x,move.y,move.layer,false));
    if(z.checkpointRequest) {
      const label=z.checkpointRequest;
      delete z.checkpointRequest;
      writeCheckpoint(state,label);
    }
  }
  warnGates(state);
  stepOrders(state,ORDER_ACTIONS);
  const roof=new Set(keepRoofNodes(state));
  const overrun=!z.city&&z.zombies.filter(a=>a.hp>0&&!a.neutralised&&a.layer===1&&roof.has(nodeOf(a))).length>=rules().roofOverrun;
  if(z.keep.hp<=0||overrun) {finish(state,'defeat',overrun?'refuge_overrun':'keep_destroyed');return;}
  if(z.horde.active&&z.spawnIndex>=z.schedule.length&&z.zombies.every(a=>a.hp<=0||a.neutralised||a.ambient)) hordeDefeated(state);
  // The dead leave the roster in batches; their corpses stay on the field.
  else if(!z.horde.active&&state.tick%600===0) z.zombies=z.zombies.filter(a=>a.hp>0);
}
function stepHorde(state,dt) {
  const z=state.zombie,h=z.horde;
  if(z.hq?.established===false) return;
  if(h.active) {
    const t=state.time-h.startedAt;
    while(z.spawnIndex<z.schedule.length&&z.schedule[z.spawnIndex].t<=t+1e-9) spawnZombie(state,z.schedule[z.spawnIndex++]);
    return;
  }
  h.countdown=Math.max(0,h.countdown-dt);
  if(h.countdown>1e-9) return;
  // A horde arrives when its countdown ends, however completely the keep is
  // walled in (DESIGN_DECISIONS 2026-12-23). Walls and closed gates are
  // breachable: the flow field crosses them at a breach cost, so the horde
  // assaults the barriers. groundReadiness() is advisory only now.
  delete z.hordeBlocked;
  startHorde(state);
}
export function startHorde(state) {
  const z=state.zombie;
  if(z.hq?.established===false) return fail('Establish headquarters first');
  // The debug sandbox can restart a horde from the castle as it arrived.
  if(z.debug) {const c=state.checkpoint;delete state.checkpoint;delete state.snapshot;state.snapshot=structuredClone(state);if(c) state.checkpoint=c;}
  clearHistory(state);
  z.killed=0;z.corpseLost=0;z.archerMass=0;z.blasts=[];delete z.bountySalvage;z.spawned=0;z.spawnIndex=0;z.keepReached=false;
  z.investigation={siege:state.siegeIndex,spent:{},log:[]};
  z.workTotals={salvageDelivered:0,rubbleCleared:0,aftermathSalvage:0,aftermathCleared:0};
  for(const s of z.structures) if(s.type==='charge') {s.state='armed';s.detected=0;s.triggerTime=0;delete s.chain;}
  for(const a of z.archers) {resetMorale(a);supply(a);}
  // Reserve snipers fire from the keep (SPEC §16.46): their rounds refill too.
  for(const a of z.reserve) supply(a);
  resetOrders(state);resetZones(state);
  const encounter=campaignEncounter(state);
  z.totalZombies=encounter.count;
  z.schedule=spawnSchedule(encounter,state.rng.seed);
  z.horde={countdown:0,active:true,number:state.siegeIndex,startedAt:state.time,baseline:{
    structures:z.structures.filter(s=>s.type!=='charge').map(s=>[s.id,s.hp]),keepHp:z.keep.hp,
    garrison:z.archers.filter(alive).length,civilians:z.civilians.filter(c=>c.alive!==false).length}};
  return {ok:true};
}
// A horde is beaten when every zombie it brought is dead or neutralised;
// wanderers never hold it open. Rewards apply once, then the checkpoint.
function hordeDefeated(state) {
  const z=state.zombie,results=report(state,'victory',null),leadership=z.leadership;
  if(state.siegeIndex>leadership.rewarded) {
    leadership.xp+=results.xpEarned;leadership.rank=rankForXp(leadership.xp);leadership.rewarded=state.siegeIndex;
  }
  const gathered=harvest(state);
  results.harvest=gathered.harvest;results.waste=gathered.waste;
  if(state.siegeIndex>z.survived) state.salvage+=Math.min(results.salvagePayout,stockCapacity(state)-state.salvage-z.keep.food);
  results.salvageAfter=state.salvage;
  z.survived++;state.siegeIndex++;
  // The garrison clears the field: horde corpses burn, the neutralised are
  // finished off, the keep's carpenters rehang the door.
  z.zombies=z.zombies.filter(a=>a.hp>0&&!(a.neutralised&&!a.ambient));
  z.corpses.fill(0);z.corpseLost=0;z.archerMass=0;z.blasts=[];z.rampRevision++;
  z.archers=z.archers.filter(alive);
  z.keep.door.hp=z.keep.door.maxHp;delete z.keep.door.nextEntry;delete z.doorBreachedAt;
  for(const a of z.archers) {resetMorale(a);supply(a);}
  for(const a of z.reserve) supply(a);
  resetCivilians(state,{preserveRuntime:true});
  z.horde={countdown:rules().hordes.interval,active:false};
  z.schedule=[];z.spawnIndex=0;z.spawned=0;prepareEncounter(state);
  z.investigation={siege:state.siegeIndex,spent:{},log:[]};
  z.aftermathWorked=z.survived;
  state.results=results;
  clearHistory(state);changed(state);
  writeCheckpoint(state,`Horde ${z.survived} cleared`);
}
export function evacuationStatus(state) {
  const living=state.zombie.civilians.filter(c=>c.alive!==false);
  const cutOff=living.filter(c=>!c.sheltered&&(c.work?.state==='blocked'&&c.work.cutOffCause||c.evacuation?.blocked)).length;
  const sheltered=living.filter(c=>c.sheltered).length;
  return {active:!!state.zombie.alarm?.active,sheltered,cutOff,evacuating:living.length-sheltered-cutOff,total:living.length};
}
export function hordeStatus(state) {
  const z=state.zombie,h=z.horde;
  const remaining=h.active?Math.max(0,z.schedule.length-z.spawnIndex)+z.zombies.filter(a=>alive(a)&&!a.neutralised&&!a.ambient).length:0;
  return {number:state.siegeIndex,active:!!h.active,countdown:h.active?0:h.countdown,elapsed:h.active?state.time-h.startedAt:0,
    total:z.totalZombies,remaining,blocked:z.hordeBlocked??null,
    entries:(z.entries??[]).map(e=>({...e})),announcement:z.announcement??null};
}
// Pause reasons are interface state, not saved: 'manual' is the player's own
// Pause/Resume. The only automatic reasons are blocking overlays (the system
// menu and a confirmation dialog), which the interface reasserts every frame;
// building, ordering, selecting and the sidebar tabs never pause (SPEC §16.33).
// Any reason stops the whole simulation.
const PAUSE_LABEL={manual:'Paused',menu:'Menu open',dialog:'Decision pending'};
export const PAUSE_REASONS=Object.keys(PAUSE_LABEL);
function pauseSet(state) {
  if(!state.zombie.pause) Object.defineProperty(state.zombie,'pause',{value:new Set(),writable:true,configurable:true});
  return state.zombie.pause;
}
export function pauseState(state) {
  const reasons=[...pauseSet(state)].sort((a,b)=>PAUSE_REASONS.indexOf(a)-PAUSE_REASONS.indexOf(b));
  // A manual pause outranks every automatic one in what the player is told.
  const first=reasons.includes('manual')?'manual':reasons[0];
  return {paused:reasons.length>0,manual:reasons.includes('manual'),reasons,label:first?PAUSE_LABEL[first]:null,
    countdown:state.zombie.horde?.active?0:state.zombie.horde?.countdown,blocked:state.zombie.hordeBlocked??null};
}

// Corpse recovery (SPEC §16.8): after a victory the garrison recovers every
// zombie corpse-equivalent on the field, plus the neutralised zombies it
// finishes off (intact mass by kind). Fallen archers are buried, not recovered.
// The field is cleared without salvage. A defeat pays nothing.
export function recoverableMass(state) {
  const z=state.zombie;let mass=0;
  for(let t=0;t<N;t++) mass+=z.corpses[t];
  mass=Math.max(0,mass-(z.archerMass??0));
  for(const a of z.zombies) if(alive(a)&&a.neutralised&&!a.ambient) mass+=kindOf(a).corpseMass;
  return mass;
}
// The horde report compares with the moment the horde arrived (its
// baseline); a defeat without a horde compares with now.
function report(state,result,reason) {
  const z=state.zombie,won=result==='victory';
  const base=z.horde?.baseline??{structures:z.structures.filter(s=>s.type!=='charge').map(s=>[s.id,s.hp]),keepHp:z.keep.hp,
    garrison:z.archers.filter(alive).length,civilians:z.civilians.filter(c=>c.alive!==false).length};
  const recoveryMass=won?recoverableMass(state):0,recoverySalvage=0;
  const victorySalvage=won?rules().victorySalvage:0,salvagePayout=victorySalvage;
  // Damage to the player's defences this horde, by piece id (charges spent
  // are not damage). Pieces built before it arrived are in the baseline.
  const before=new Map(base.structures);
  const investigativeHp=new Map((z.investigation?.log??[]).filter(entry=>!['farm','scrapyard'].includes(entry.kind)).map(entry=>[entry.building,entry.amount]));
  let defenceDamage=0;
  for(const s of z.structures) if(before.has(s.id)) defenceDamage+=Math.max(0,before.get(s.id)-s.hp-(investigativeHp.get(s.building)??0));
  const archersAlive=z.archers.filter(alive).length,garrison=base.garrison;
  const ordersCompleted=new Set(z.command?.completed??[]).size,xpEarned=victoryXp(state,archersAlive,garrison,ordersCompleted,won);
  const rank=rankForXp(z.leadership.xp+xpEarned);
  const gathered=won?projectedHarvest(state):{harvest:0,waste:0};
  return {result,reason,siegeIndex:state.siegeIndex,killed:z.killed,neutralised:z.zombies.filter(a=>a.hp>0&&a.neutralised&&!a.ambient).length,
    harvest:gathered.harvest,waste:gathered.waste,
    salvageDelivered:z.workTotals?.salvageDelivered??0,rubbleCleared:z.workTotals?.rubbleCleared??0,aftermathSalvage:0,aftermathCleared:0,
    civiliansLost:Math.max(0,base.civilians-z.civilians.filter(c=>c.alive!==false).length),
    recoveryMass,corpseLost:z.corpseLost??0,corpseBurned:z.fire?.burned??0,recoverySalvage,victorySalvage,salvagePayout,
    archersAlive,archersLost:Math.max(0,garrison-archersAlive),reserveCount:z.reserve.filter(alive).length,ordersCompleted,xpEarned,rank,promoted:rank!==z.leadership.rank,
    campaignComplete:campaignComplete(state,won),
    defenceDamage,investigation:investigationResults(state),keepHp:z.keep.hp,keepDamage:Math.max(0,base.keepHp-z.keep.hp),
    duration:z.horde?.active?state.time-z.horde.startedAt:0,
    salvageAfter:state.salvage+salvagePayout};
}
function finish(state,result,reason) {
  state.results=report(state,result,reason);
  state.phase=result;
}

export function zombieApi(getState,setState,returnToTitle) {
  const current=()=>getState().stageId==='zombie'?getState():null;
  const read=fn=>(...args)=>{const state=current();return state?fn(state,...args):fail('No Zombie Siege');};
  const run=fn=>(...args)=>{const state=current();if(!state) return fail('No Zombie Siege');
    keepPurseFull(state);const result=fn(state,...args);const after=current();if(after) {keepPurseFull(after);if(after.zombie) syncGarrison(after);}return result;};
  const prep=state=>state.phase==='live';
  const settleConstruction=state=>{changed(state);keepPurseFull(state);return reconcileSupports(state);};
  const construct=(kind,fn)=>run((state,...args)=>{
    // The debug sandbox and headless fixtures build at once, with ordinary undo.
    if(kind!=='build'&&kind!=='upgrade'||instant(state)||state.zombie.instantConstruction||state.zombie.debug) return transact(state,kind,settleConstruction,record=>fn(state,record,...args));
    return planConstruction(state,kind,assignHomes,(draft,record)=>fn(draft,record,...args));
  });
  // The line's candidate tiles let a two-tile gate share one stroke.
  function previewPiece(state,type,x,y,options=null) {
      const bp=reservedBlueprint(state,x,y);
      const check=checkPiece(state,type,x,y,options,bp);
      if(!bp||!check.ok) return check;
      if(!check.replaces) return fail('Tile reserved by a blueprint');
      return {...check,type:check.type??type,conversion:true,fromBlueprint:bp.id};
  }
  function checkPiece(state,type,x,y,options,bp) {
      if(state.zombie.hq?.established===false) return lockedTool(state,type);
      const size=isBuilding({type})?(type==='farm'?rules().economy.farmSize:2):1;
      if(bp&&bp.pieces.length!==1) return fail('Tile reserved by a blueprint');
      if(size>1) for(let dy=0;dy<size;dy++) for(let dx=0;dx<size;dx++) if(reservedBlueprint(state,x+dx,y+dy)) return fail('Tile reserved by a blueprint');
      if(isBuilding({type})) return previewBuilding(state,type,x,y,options);
      const planned=options instanceof Set?options:null;
      let cost=api.price(type);
      if(!prep(state)) return {...fail('Live campaign only'),cost};
      if(cost===null) return {...fail('Unknown piece'),cost};
      const locked=lockedTool(state,unlockKey(type));if(locked) return locked;
      if(isSpan({type})) return {...fail(`Drag a ${SPAN_NAME[type]} from wall to wall`),cost};
      if(!validTile(x,y)||(state.zombie.map??ZOMBIE_MAP).map[y][x]!=='.'||cityReserved(state,x,y)) return {...fail('Unbuildable ground'),cost};
      const k=state.zombie.keep;
      if(x>=k.x&&x<k.x+k.w&&y>=k.y&&y<k.y+k.h) return {...fail('The keep is permanent'),cost};
      if(isDoorTile(state,x,y)) return {...fail('Keep the keep entrance clear'),cost};
      const existing=plannedAt(state,x,y);
      const anchored=()=>state.zombie.structures.some(s=>isSpan(s)&&s.anchors?.some(p=>p.x===x&&p.y===y)&&!reservedBlueprint(state,s.x,s.y));
      const walkwayWall=type==='wall'&&isWalkway(existing)&&carriesDeck(existing);
      if(walkwayWall&&foundationTiles({...existing,type:'wall'}).some(p=>isRubble(state,p.x,p.y))) return {...fail('Clear the rubble beneath first'),cost};
      if(['wall','highwall','gate','highgate','halfwall','ditch','connector','highconnector'].includes(type)&&isRubble(state,x,y)) return {...fail('Rubble: clear it first'),cost};
      if(type==='walkwaystairs') return {...fail('Use the Stairs tool on a walkway'),cost};
      if(walkwayWall) {
        cost-=api.price('walkway');
        if(state.salvage<cost) return {...fail('Not enough salvage'),cost};
        return {ok:true,cost,replaces:existing.id,conversion:true,type:'wall'};
      } else if(type==='stairs'||type==='highstairs') {
        if(!existing) {
          const dir=options?.dir??'n', step=Object.hasOwn(DIRS,dir)&&DIRS[dir];
          if(!step) return {...fail('Choose an entrance direction: n, e, s or w'),cost};
          const roof=plannedAt(state,x-step[0],y-step[1]);
          if(siteAt(state,x,y)||ZOMBIE_MAP.spawns.some(e=>e.x===x&&e.y===y)) return {...fail('Unbuildable ground'),cost};
          if(!isSalvageBuilding(roof)||!carriesDeck(roof)||pieceHeight(roof)!==pieceHeight({type})) return {...fail('Stairs need a wall, high wall or walkway, or a matching salvage roof opposite the entrance'),cost};
          const stair={type,x,y};
          const layout=placementLayout(state), entrance=stairEntrance(state,stair,dir,layout);
          if(!entrance.ok) return {...entrance,cost};
          const [dx,dy]=step;
          if(!layout.walk[(y+dy)*W+x+dx]) return {...fail('Stair entrance needs walkable ground'),cost};
          if(state.salvage<cost) return {...fail('Not enough salvage'),cost};
          return {ok:true,cost,type,dir,access:stairStatus(state,stair,dir,layout)};
        }
        if(!existing||!['wall','highwall','walkway'].includes(existing.type)||existing.destroyed||existing.rubble||existing.hp<=0) return {...fail('Stairs convert an intact wall, high wall or walkway'),cost};
        if(!isWalkway(existing)&&isRubble(state,x,y)) return {...fail('Rubble: clear it first'),cost};
        // A walkway tile becomes a timber walkway stair in place (SPEC §16.25).
        const stairType={highwall:'highstairs',walkway:'walkwaystairs'}[existing.type]??'stairs',dir=options?.dir??'n';
        if(type==='highstairs'&&stairType!=='highstairs') return {...fail('High stairs need a high wall'),cost};
        const lockedStairs=lockedTool(state,stairType==='walkwaystairs'?'walkway':stairType);if(lockedStairs) return lockedStairs;
        cost=api.price(stairType)-api.price(existing.type);
        const layout=placementLayout(state), entrance=stairEntrance(state,existing,dir,layout);
        if(!entrance.ok) return {...entrance,cost};
        if(state.salvage<cost) return {...fail('Not enough salvage'),cost};
        return {ok:true,cost,replaces:existing.id,conversion:true,type:stairType,dir,access:stairStatus(state,existing,dir,layout)};
      } else if(isConnector({type})&&existing) {
        // One adaptive tool (SPEC §16.21): a standard wall becomes a standard
        // connector, a high wall a high one, in place and at the catalog
        // difference; health %, investment and its age carry over.
        if(!['wall','highwall','walkway'].includes(existing.type)||existing.destroyed||existing.rubble||existing.hp<=0) return {...fail('Scuttle connectors convert intact walls, high walls or walkways only'),cost};
        const connectorType=existing.type==='highwall'?'highconnector':'connector';
        if(type==='highconnector'&&connectorType!=='highconnector') return {...fail('High scuttle connectors convert an intact high wall'),cost};
        cost=api.price(connectorType)-api.price(existing.type);
        if(state.salvage<cost) return {...fail('Not enough salvage'),cost,type:connectorType,from:existing.type};
        return {ok:true,cost,replaces:existing.id,conversion:true,type:connectorType,from:existing.type,height:pieceHeight({type:connectorType})};
      } else if(type==='highconnector') {
        return {...fail('High scuttle connectors convert an intact high wall'),cost};
      } else if(type==='highwall'&&existing?.type==='wall'&&!existing.destroyed&&!existing.rubble&&existing.hp>0) {
        if(anchored()) return {...fail('Demolish the anchored span before changing its height'),cost};
        cost-=api.price('wall');
      } else if(isGate({type})) {
        // A gate is cut into a wall line: it needs a wall-family piece (or a
        // gate of this stroke) on both sides along one axis.
        const high=type==='highgate';
        if(high&&existing?.type==='gate'&&carriesDeck(existing)&&anchored()) return {...fail('Demolish the anchored span before changing its height'),cost};
        const side=(px,py)=>sideOf(state,px,py)&&(!high||pieceHeight(plannedAt(state,px,py))===rules().highWallHeight)||!!planned?.has(py*W+px);
        if(!(side(x-1,y)&&side(x+1,y)||side(x,y-1)&&side(x,y+1))) return {...fail(high?'High Gates go between two high wall sections at height 3':'Gates go between two wall sections'),cost};
        if(existing) {
          if(existing.rubble||existing.destroyed||existing.hp<=0||!(high?['highwall','gate']:['wall']).includes(existing.type)) return {...fail(high?'High Gates replace intact high walls or standard gates only':'Gates replace intact plain walls only'),cost};
          if(bp||high&&existing.type==='gate') {
            cost-=api.price(existing.type);
          } else cost=Math.max(0,cost-existing.cost*existing.hp/existing.maxHp);
        }
      } else if(existing) return {...fail('Tile occupied; repair or demolish first'),cost};
      if((type==='ditch'||type==='charge'||type==='walkway')&&ZOMBIE_MAP.spawns.some(e=>e.x===x&&e.y===y)) return {...fail('Keep entry tiles clear'),cost};
      const made=type==='connector'?{type,height:pieceHeight({type})}:{};
      if(state.salvage<cost) return {...fail('Not enough salvage'),cost,...made};
      return {ok:true,cost,...made,...(existing?{replaces:existing.id,...(type==='highwall'||type==='highgate'&&existing.type==='gate'?{conversion:true}:{})}:{})};
  }
  function placePiece(state,record,type,x,y,options=null) {
      if(isBuilding({type})) {
        const check=previewPiece(state,type,x,y,options);if(!check.ok) return check;
        const size=type==='farm'?rules().economy.farmSize:2, footprint=[];
        for(let dy=0;dy<size;dy++) for(let dx=0;dx<size;dx++) footprint.push({x:x+dx,y:y+dy});
        const occupancy=state.zombie.blueprintPlanning&&!instant(state)?{ok:true,moves:[]}:footprintOccupancy(state,footprint);if(!occupancy.ok) return occupancy;
        applyFootprintMoves(occupancy);
        const result=placeBuilding(state,type,x,y,options);
        if(result.ok) record([],state.zombie.structures.filter(s=>s.building===result.building));
        return result;
      }
      const check=previewPiece(state,type,x,y,options);if(!check.ok) return check;
      const z=state.zombie;
      const old=check.replaces?z.structures.find(s=>s.id===check.replaces):null;
      if(type!=='charge') {
        const occupancy=state.zombie.blueprintPlanning&&!instant(state)?{ok:true,moves:[]}:footprintOccupancy(state,[{x,y}],options instanceof Set?options:null);if(!occupancy.ok) return occupancy;
        applyFootprintMoves(occupancy);
      }
      if(check.conversion) {
        const s=old,fraction=s.hp/s.maxHp,oldMaxHp=s.maxHp;
        record([s],[s]);
        s.type=check.type??type;s.maxHp=hpOf(s.type);s.hp=s.maxHp*fraction;s.cost=api.price(s.type);
        s.invest.push(investment(state,check.cost));
        if(s.repair?.prep===state.siegeIndex) s.repair.hp*=s.maxHp/oldMaxHp;
        if(isGate(s)) {s.mode??=s.open?'open':'auto';s.open??=false;}
        if(check.dir) s.dir=check.dir;
        if(!isWalkway(s)&&!isWalkwayStair(s)) delete s.pillar;
        state.salvage-=check.cost;return {ok:true,id:s.id,cost:check.cost};
      }
      const inherited=old?old.invest.map(({prep,salvage})=>({prep,salvage:salvage*old.hp/old.maxHp})):[];
      const s={id:state.nextId++,type,x,y,hp:hpOf(type),maxHp:hpOf(type),cost:old?api.price(type):check.cost,
        invest:[...inherited,investment(state,check.cost)],destroyed:false,rubble:false};
      if(check.dir) s.dir=check.dir;
      if(isStairPiece(s)) delete z.clearance[y*W+x];
      if(old?.repair?.prep===state.siegeIndex) s.repair={...old.repair,hp:old.repair.hp*s.maxHp/old.maxHp};
      record(old?[old]:[],[s]);
      if(old) z.structures.splice(z.structures.indexOf(old),1);
      if(isGate(s)) {s.mode='auto';s.open=false;}
      if(type==='walkway') s.pillar=pillarAt(state,x,y);
      if(type==='charge') Object.assign(s,{mode:'proximity',threshold:rules().charge.maxThreshold,state:'armed',detected:0,triggerTime:0});
      state.salvage-=check.cost;z.structures.push(s);return {ok:true,id:s.id,cost:check.cost};
  }
  const api={
    price:type=>constructionCost(getState(),Object.hasOwn(rules().economy.prices,type)?rules().economy.prices[type]:Object.hasOwn(rules().prices,type)?rules().prices[type]:null),
    preview:run(previewPiece),
    place:construct('build',placePiece),
    setStairDir:run((state,id,dir)=>{
      if(!prep(state)) return fail('Live campaign only');
      const s=state.zombie.structures.find(s=>s.id===id);
      if(!s||!(isStairPiece(s)||s.type==='house'&&s.ladder)||!carriesDeck(s)) return fail('Choose an intact stair');
      if(s.type==='house') {const result=rotateHouseLadder(state,s,dir);if(result.ok) changed(state);return result;}
      const check=stairEntrance(state,s,dir);if(!check.ok) return check;
      s.dir=dir;changed(state);return {ok:true,dir};
    }),
    // Where a stair opens and whether the garrison can walk there from the
    // keep: {dir,entrance,status:'connected'|'isolated'|'blocked',message}.
    stairAccess:run((state,id)=>{
      const s=state.zombie.structures.find(s=>s.id===id);
      return s&&(isStairPiece(s)||s.type==='house'&&s.ladder)&&carriesDeck(s)?stairStatus(state,s,s.dir):null;
    }),
    // The most useful entrance for a stair in this wall: the side with the
    // shortest walk from the keep, else any physically valid side, else null.
    bestStairDir:run((state,x,y)=>{
      const s=plannedAt(state,x,y);
      if(!s) return Object.keys(DIRS).find(dir=>previewPiece(state,'stairs',x,y,{dir}).ok||previewPiece(state,'highstairs',x,y,{dir}).ok)??null;
      if(!(['wall','highwall','walkway'].includes(s.type)||isStairPiece(s))||!carriesDeck(s)) return null;
      const layout=placementLayout(state);
      const open=Object.keys(DIRS).map(dir=>stairStatus(state,s,dir,layout)).filter(a=>a.valid);
      return open.reduce((best,a)=>!best||a.distance<best.distance?a:best,null)?.dir??null;
    }),
    // One archer's deployment, checked without moving it: `access` holds the
    // quickest walk from the keep ({path,stairs,height}), or the reason there
    // is none and the tile that would `fix` it (SPEC §16.9).
    previewPost:run((state,id,x,y,layer=0)=>postCheck(state,id,x,y,layer)),
    unstair:construct('upgrade',(state,record,x,y)=>{
      if(!prep(state)) return fail('Live campaign only');
      const s=at(state,x,y);
      if(!s||!isStairPiece(s)||!carriesDeck(s)) return fail('Choose an intact stair');
      if(reservedBlueprint(state,x,y)) return fail('Tile reserved by a blueprint');
      const occupancy=state.zombie.blueprintPlanning&&!instant(state)?{ok:true,moves:[]}:footprintOccupancy(state,[s]);if(!occupancy.ok) return occupancy;
      applyFootprintMoves(occupancy);
      const type={highstairs:'highwall',walkwaystairs:'walkway'}[s.type]??'wall',premium=api.price(s.type)-api.price(type);
      const refund=premium*s.hp/s.maxHp;
      record([s],[s]);
      // The refunded stair premium must leave the ledger before a later demolition.
      let remaining=premium;
      for(let i=s.invest.length-1;i>=0&&remaining>0;i--) {
        const entry=s.invest[i],remove=Math.min(remaining,entry.salvage);
        entry.salvage-=remove;remaining-=remove;
      }
      s.type=type;s.cost=api.price(type);delete s.dir;if(type==='walkway') s.pillar=pillarAt(state,s.x,s.y);state.salvage+=refund;return {ok:true,refund};
    }),
    previewLine:run((state,type,x0,y0,x1,y1)=>isSpan({type})?bridge(state,x0,y0,x1,y1,null,type):line(state,type,x0,y0,x1,y1,null)),
    placeLine:construct('build',(state,record,type,x0,y0,x1,y1)=>isSpan({type})?bridge(state,x0,y0,x1,y1,record,type):line(state,type,x0,y0,x1,y1,record)),
    previewBridge:run((state,x0,y0,x1,y1,type='bridge')=>bridge(state,x0,y0,x1,y1,null,type)),
    placeBridge:construct('build',(state,record,x0,y0,x1,y1,type='bridge')=>bridge(state,x0,y0,x1,y1,record,type)),
    // Drawbridges (SPEC §16.6): raise (true), lower (false) or toggle.
    // Instant in preparation; in battle the span moves for drawbridgeSeconds,
    // and the route changes when it finishes. A jammed or fallen span cannot
    // move, and one already moving must finish first.
    operateDrawbridge:run((state,id,raise)=>operateDrawbridge(state,id,raise)),
    setGateMode:run((state,id,mode)=>setGateMode(state,id,mode)),
    gateStatus:run((state,id)=>gateStatus(state,id)),
    setGate:run((state,id,open)=>{
      const s=state.zombie.structures.find(s=>s.id===id);
      return setGateMode(state,id,open===undefined?(s?.mode==='open'?'auto':'open'):open?'open':'auto');
    }),
    pileAt:run((state,x,y)=>{
      if(!validTile(x,y)) return null;
      const s=at(state,x,y),g=graph(state);
      if(s&&blocksGround(s)) return {progress:pileProgress(state,x,y),wall:true};
      const tile=y*W+x,base=g.walk[tile]&&[[1,0],[-1,0],[0,1],[0,-1]].some(([dx,dy])=>validTile(x+dx,y+dy)&&g.walls[(y+dy)*W+x+dx]);
      const bodies=pileHeight(state.zombie.corpses,g.walk,g.walls,tile,g.ditches),height=rampHeight(state.zombie.corpses,g.walk,g.walls,tile,g.ditches,state.zombie.rubble);
      return {progress:height/rules().rampAt,count:state.zombie.corpses[tile],wall:false,base,bodies,rubble:height-bodies,height};
    }),
    refundOf:read(refundOf),
    previewDemolishMany:read((state,tiles)=>{
      const result=selectDemolition(state,tiles);
      return {...result,pieces:result.pieces.map(({id,x,y,type})=>({id,x,y,type}))};
    }),
    demolishMany:construct('demolish',(state,record,tiles)=>{
      const {ok,pieces,count,refund,excluded,reason}=selectDemolition(state,tiles,false);
      if(!ok) return fail(reason??excluded[0]?.reason??'Choose a wall piece');
      record(pieces,[]);
      const remove=new Set(pieces);
      state.zombie.structures=state.zombie.structures.filter(p=>!remove.has(p));
      state.salvage+=refund;
      return {ok:true,count,refund};
    }),
    demolish:(x,y)=>api.demolishMany([{x,y}]),
    undo:read(state=>replayConstruction(state,'undo',settleConstruction,reconcileSupports,supportRemoved)),
    redo:read(state=>replayConstruction(state,'redo',settleConstruction,reconcileSupports,supportRemoved)),
    history:read(constructionHistory),
    repairPrice:run((state,x,y)=>{
      const check=repairCheck(state,at(state,x,y));return check.ok?check.cost:null;
    }),
    repairQuote:run((state,x,y)=>repairOffer(state,x,y)),
    repair:construct('repair',(state,record,x,y)=>repairStructure(state,x,y,record)),
    // Repair All (SPEC §16.20). `categories` ({damaged, destroyed, scuttled},
    // each on unless false) picks what is included. The quote gives every
    // category's own count and price (as if it alone were chosen), the
    // combined plan with its price, what the treasury covers, and what would
    // be skipped and why (anchors not standing, not enough salvage).
    repairAllQuote:run((state,{categories}={})=>{
      const full=evaluateRepairs(state,{categories}),partial=evaluateRepairs(state,{categories,budget:state.salvage});
      const covered=new Set(partial.chosen.map(item=>item.id));
      const summary=items=>({count:items.length,cost:sumCost(items)});
      const each=Object.fromEntries(REPAIR_CATEGORIES.map(c=>{
        const alone=evaluateRepairs(state,{categories:Object.fromEntries(REPAIR_CATEGORIES.map(o=>[o,o===c]))});
        return [c,{...summary(alone.chosen),enabled:categories?.[c]!==false,blocked:alone.skipped.length}];
      }));
      const plan=full.chosen;
      return {ok:true,available:prep(state),salvage:state.salvage,...summary(plan),categories:each,
        affordable:plan.length>0&&partial.chosen.length===plan.length&&!partial.chosen.some(item=>item.full),
        partial:summary(partial.chosen),pieces:plan.flatMap(item=>(item.pieces??[]).map(p=>p.id)),keep:plan.some(item=>item.keep),
        keepIncluded:partial.chosen.some(item=>item.keep),
        tiles:plan.flatMap(item=>(item.pieces??[]).map(p=>({x:p.x,y:p.y,included:covered.has(item.id),category:item.category}))),
        structures:plan.map(({keep,type,x,y,cost,hp,category})=>keep?{keep:true,cost,hp,category}:{type,x,y,cost,category}),
        skipped:full.skipped.map(({keep,type,x,y,category,reason})=>keep?{keep:true,category,reason}:{type,x,y,category,reason})};
    }),
    // One transaction. Without `partial` it refuses unless the whole plan is
    // affordable; with it, it takes what the treasury covers in priority order,
    // skipping what does not fit or whose anchors are not standing.
    repairAll:construct('repair',(state,record,{partial=false,categories}={})=>{
      if(!prep(state)) return fail('Live campaign only');
      const plan=evaluateRepairs(state,{categories}).chosen;
      if(!plan.length) return fail('Nothing to repair');
      const {chosen,skipped}=evaluateRepairs(state,{categories,budget:state.salvage});
      const cost=sumCost(chosen);
      if(!partial&&(chosen.length<plan.length||chosen.some(item=>item.full))) return {...fail('Not enough salvage'),count:plan.length,cost:sumCost(plan),salvage:state.salvage};
      if(!chosen.length) return {...fail('Not enough salvage'),count:0,total:plan.length};
      if(cost>state.salvage+1e-9) return fail('Not enough salvage');
      const pieces=chosen.flatMap(item=>item.pieces??[]);
      const occupancy=footprintOccupancy(state,pieces.filter(p=>p.destroyed||p.rubble||p.hp<=0));
      if(!occupancy.ok) return occupancy;
      applyFootprintMoves(occupancy);
      if(pieces.length) record(pieces,pieces);
      for(const item of chosen) {
        if(item.keep) {const keep=state.zombie.keep;keep.hp=item.hp>=keep.maxHp-keep.hp?keep.maxHp:keep.hp+item.hp;}
        else restorePieces(state,item.pieces,item.prices);
      }
      state.salvage=Math.max(0,state.salvage-cost);
      const list=category=>chosen.filter(item=>item.category===category).map(item=>item.keep?{keep:true}:{type:item.type,x:item.x,y:item.y});
      const verb=new Set(chosen.map(item=>item.category)).size===1?{damaged:'Repair',destroyed:'Rebuild',scuttled:'Restore'}[chosen[0].category]:'Repair';
      return {ok:true,count:chosen.length,total:plan.length,cost,complete:chosen.length===plan.length&&!chosen.some(item=>item.full),
        label:`${verb} ${chosen.length} Structure${chosen.length===1?'':'s'}`,
        repaired:chosen.map(item=>item.keep?{keep:true}:{type:item.type,x:item.x,y:item.y}),
        byCategory:{damaged:list('damaged'),destroyed:list('destroyed'),scuttled:list('scuttled')},
        skipped:skipped.map(({keep,type,x,y,category,reason})=>keep?{keep:true,category,reason}:{type,x,y,category,reason})};
    }),
    // Keep upgrades (DESIGN_DECISIONS 2026-12-23, resource-based keep): the
    // previous level, salvage and builders are enough, whatever the siege.
    // Builders complete it over simulation time and only then do its benefits
    // and technologies arrive.
    keepUpgradeQuote:run(state=>{
      const level=state.zombie.keep.level, spec=rules().keepLevels[level], project=keepBlueprint(state);
      const next=spec?{level:level+1,cost:spec.cost,military:spec.military,hpMult:spec.hpMult,doorMult:spec.doorMult,mounts:spec.mounts,
        seconds:spec.buildSeconds,unlocks:unlocksAtLevel(level+1).filter(key=>CAMPAIGN_UNLOCK_KEYS.has(key)).map(key=>key==='archer'?'Rifleman':UNLOCKS[key].name)}:null;
      const quick=instant(state)||state.zombie.instantConstruction||state.zombie.debug;
      const builders=state.zombie.builderCrew>0;
      const reason=!prep(state)?'Live campaign only':state.zombie.hq?.established===false?'Establish headquarters first':!next?'Maximum level':project?'Keep upgrade under construction':
        keepDanger(state,rules().safety.keepUpgradeSeconds)?'The keep is under attack':state.salvage<next.cost?'Not enough salvage':
        !quick&&!builders?'No builders assigned (Economy tab)':null;
      const progress=project?{id:project.id,level:project.level,progress:project.progress,status:project.status,workers:project.workers,
        secondsRemaining:project.workers>0?(1-project.progress)*project.seconds/project.workers**rules().construction.workerExponent:null,
        refund:Math.floor(project.cost*(1-rules().construction.cancelPenalty*project.progress))}:null;
      return {level,next,ok:!reason,reason,eligible:!!next,project:progress,military:garrisonCap(state)};
    }),
    upgradeKeep:run(state=>{
      const quote=api.keepUpgradeQuote();if(!quote.ok) return quote;
      const next=quote.next;
      // The debug sandbox and instant fixtures finish at once.
      if(instant(state)||state.zombie.instantConstruction||state.zombie.debug) {
        state.salvage-=next.cost;applyKeepLevel(state,next.level);
        return {ok:true,level:state.zombie.keep.level,cost:next.cost,instant:true};
      }
      const bp=startKeepUpgrade(state,next.level,next.cost);
      changed(state);keepPurseFull(state);
      return {ok:true,level:state.zombie.keep.level,target:next.level,cost:next.cost,blueprint:bp.id};
    }),
    // Keep repair (SPEC §16.15). The quote: full price, the fixed step, and
    // what the treasury's whole salvage buys when that is less than a full repair.
    keepRepair:run(state=>{
      const {hp,maxHp}=state.zombie.keep,missing=Math.max(0,maxHp-hp),{step,hpPerSalvage}=rules().keepRepair;
      const offer=amount=>{const restored=Math.min(amount,missing),cost=keepRepairCost(restored);return {hp:restored,cost,affordable:restored>0&&state.salvage>=cost};};
      return {ok:true,available:prep(state)&&!keepDanger(state,rules().safety.repairSeconds),hp,maxHp,missing,full:offer(missing),step:offer(step),budget:offer(Math.floor(state.salvage)*hpPerSalvage)};
    }),
    repairKeep:construct('repair',(state,_record,amount=Infinity)=>{
      if(!prep(state)) return fail('Live campaign only');
      const unsafe=keepDanger(state,rules().safety.repairSeconds);if(unsafe) return fail(unsafe);
      if(typeof amount!=='number'||!(amount>0)) return fail('Invalid repair amount');
      const keep=state.zombie.keep,missing=keep.maxHp-keep.hp;
      if(!(missing>0)) return fail('The keep is undamaged');
      const restored=Math.min(amount,missing),cost=keepRepairCost(restored);
      if(state.salvage<cost) return {...fail('Not enough salvage'),cost};
      state.salvage-=cost;keep.hp=restored===missing?keep.maxHp:keep.hp+restored;
      return {ok:true,cost,restored,hp:keep.hp};
    }),
    visibility:read(visibility), isVisiblePoint:read(isVisiblePoint), zombieVisible:read(zombieVisible), visibleZombies:read(visibleZombies), seenHeapMass:read(seenHeapMass), siteDiscovered:read(siteDiscovered),
    post:run((state,id,x,y,layer=0)=>{
      const check=postCheck(state,id,x,y,layer);if(!check.ok) return check;
      const a=state.zombie.archers.find(a=>a.id===id),target=check.node;
      if(!sendToPost(state,a,target)) return fail('No route from where it stands');
      state.zombie.postingRevision++;tickGates(state,0);return {ok:true,walking:!!a.route?.length};
    }),
    // Group deployment in preparation: a click spreads the selection over the
    // nearest free positions on that level; a drag lays it evenly along the
    // walkway section between the two tiles, round corners included. All
    // assignments are validated before any archer moves.
    previewGroup:run((state,ids,x0,y0,x1=x0,y1=y0,layer=0)=>group(state,ids,x0,y0,x1,y1,layer,true)),
    postGroup:run((state,ids,x0,y0,x1=x0,y1=y0,layer=0)=>group(state,ids,x0,y0,x1,y1,layer,false)),
    previewDeploy:run((state,ids,x0,y0,x1=x0,y1=y0,layer=0)=>deploy(state,ids,x0,y0,x1,y1,layer,true)),
    // Orders never reveal fog: soldiers see only as they walk (SPEC §16.31).
    deploy:run((state,ids,x0,y0,x1=x0,y1=y0,layer=0)=>deploy(state,ids,x0,y0,x1,y1,layer,false)),
    // Soldiers walk back to the keep door and join the garrison only on
    // arrival (SPEC §16.46). Fixtures with instant deployment step at once.
    returnToReserve:run((state,ids)=>{
      if(!prep(state)) return fail('Live campaign only');
      const soldiers=living(state,ids);if(!soldiers) return fail('Choose living soldiers');
      if(!instant(state)) return manual(state,ids,recall(state,ids));
      for(const a of soldiers) moveToReserve(state,a);
      state.zombie.postingRevision++;tickGates(state,0);return {ok:true,ids:[...ids],returning:[],arrived:[...ids]};
    }),
    // Recall Garrison: every deployed soldier not already on the way back.
    recallGarrison:run(state=>{
      if(!prep(state)) return fail('Live campaign only');
      const ids=state.zombie.archers.filter(a=>alive(a)&&!a.returning).map(a=>a.id);
      if(!ids.length) return fail(state.zombie.archers.some(alive)?'Everyone is already returning':'No deployed soldiers');
      if(instant(state)) {for(const id of ids) moveToReserve(state,state.zombie.archers.find(a=>a.id===id));state.zombie.postingRevision++;tickGates(state,0);return {ok:true,ids,returning:[],arrived:ids,refused:[]};}
      return manual(state,ids,recall(state,ids));
    }),
    garrisonStatus:run(state=>garrisonStatus(state)),
    // Personnel decisions (SPEC §16.20): preparation only, permanent, outside
    // construction history, no refund. Deployed and reserve soldiers alike.
    dismiss:run((state,ids)=>retire(state,ids,false)),
    convertToCivilian:run((state,ids)=>retire(state,ids,true)),
    // Battle move: the group spreads over free positions around the clicked
    // tile, keeping its formation where it can. Archers that cannot get
    // there stay put and are listed in `refused` with the reason.
    previewMove:run((state,ids,x,y,layer=0)=>groupMove(state,ids,x,y,layer,true)),
    move:run((state,ids,x,y,layer=0)=>manual(state,ids,groupMove(state,ids,x,y,layer,false))),
    // Fall Back: to the archer's designated fallback (or another free spot on
    // that section) when it has one, otherwise to its post or as near as it
    // can get.
    fallBack:run((state,ids)=>manual(state,ids,fallBackOrder(state,ids))),
    // To Keep: through the keep's own door and stair (or any wall joined to
    // the roof), one archer per roof tile while there is room, then the
    // keep's foot.
    toKeep:run((state,ids)=>manual(state,ids,toKeepOrder(state,ids))),
    // Standing orders (SPEC §16.5): 'hold' (Hold Ground, the default) or
    // 'distance' (Keep Distance). Omitted, it toggles the whole selection.
    // A change keeps any withdrawal already under way.
    stance:run((state,ids,value)=>{
      if(!state.phase==='live') return fail('Live campaign only');
      const archers=living(state,ids);if(!archers) return fail('Choose riflemen');
      if(value===undefined) value=archers.every(a=>a.stance==='distance')?'hold':'distance';
      if(!STANCES.includes(value)) return fail('Unknown stance');
      for(const a of archers) a.stance=value;
      return {ok:true,stance:value};
    }),
    // Designated fallback positions, in preparation or battle: a click spreads
    // the selection over free positions around that spot on its level; a drag
    // lays them along the walkway between the two tiles. Positions other
    // archers are posted to or fall back to are left free. Each archer must
    // have a route from its post (from where it stands, in battle).
    previewFallback:run((state,ids,x0,y0,x1=x0,y1=y0,layer=0)=>fallbackPlan(state,ids,x0,y0,x1,y1,layer,true)),
    setFallback:run((state,ids,x0,y0,x1=x0,y1=y0,layer=0)=>fallbackPlan(state,ids,x0,y0,x1,y1,layer,false)),
    clearFallback:run((state,ids)=>{
      if(!state.phase==='live') return fail('Live campaign only');
      const archers=living(state,ids);if(!archers) return fail('Choose riflemen');
      let cleared=0;for(const a of archers) if(a.fallback) {delete a.fallback;cleared++;}
      state.zombie.postingRevision++;return {ok:true,cleared};
    }),
    // Every living archer's fallback with its status: 'available', 'blocked'
    // (no route there now) or 'lost' (nothing to stand on there any more).
    fallbacks:run((state,ids=null)=>state.zombie.archers.filter(a=>alive(a)&&a.fallback&&(!ids||ids.includes(a.id)))
      .map(a=>({id:a.id,x:a.fallback.x,y:a.fallback.y,layer:a.fallback.layer,status:fallbackStatus(state,a)}))),
    // Rally restores heart to shaken or fleeing archers. Each archer can be
    // rallied once per cooldown; it does not shield them from new fear.
    rally:run((state,ids)=>{
      if(state.phase!=='live') return fail('Live campaign only');
      const archers=living(state,ids);if(!archers) return fail('Choose riflemen');
      const m=rules().morale,rallied=[],refused=[];
      for(const a of archers) {
        if(state.time<a.rallyReady-1e-9) {refused.push({id:a.id,reason:`Rallied recently (${Math.ceil(a.rallyReady-state.time)} s)`});continue;}
        a.morale=Math.min(100,a.morale+m.rallyBoost);a.calmUntil=state.time+m.rallyCalm;a.rallyReady=state.time+m.rallyCooldown;
        if(a.moraleState==='routing'&&a.morale>=m.recoverAbove) {a.moraleState='shaken';a.lastStand=false;if(!a.ordered) a.route=null;}
        if(a.moraleState==='shaken'&&a.morale>=m.steadyAbove) a.moraleState='steady';
        rallied.push(a.id);
      }
      if(!rallied.length) return {...fail(refused[0].reason),refused};
      return {ok:true,rallied,refused};
    }),
    recruitQuote:run((state,kind)=>{
      if(![...SOLDIER_KINDS,'survivor'].includes(kind)) return {kind,ok:false,reason:'Unknown recruit'};
      const salvage=kind==='survivor'?0:recruitCostOf(kind),food=state.zombie.hq?0:rules().economy.foodCosts[kind];
      const locked=kind==='survivor'?null:lockedTool(state,UNIT_KEY[kind]);
      const check=recruitmentCheck(state,1,kind,salvage,garrisonCap(state));
      return {kind,salvage,food,housing:1,unlocked:!locked,
        unlockKeep:kind==='survivor'?null:UNLOCKS[UNIT_KEY[kind]]?.keep??null,
        ok:!locked&&check.ok,reason:locked?locked.reason:check.reason==='Housing capacity reached'?'Housing full':check.reason??null};
    }),
    recruit:run((state,count=1,kind='archer')=>{
      if(!prep(state)) return fail('Live campaign only');
      if(!SOLDIER_KINDS.includes(kind)) return fail('Unknown soldier');
      const locked=lockedTool(state,UNIT_KEY[kind]);if(locked) return locked;
      if(!Number.isSafeInteger(count)||count<1) return fail('Invalid recruit count');
      const z=state.zombie,cap=garrisonCap(state);
      const cost=count*recruitCostOf(kind),check=recruitmentCheck(state,count,kind,cost,cap);if(!check.ok) return check;
      if(z.hq) {
        const recruits=z.civilians.filter(c=>c.alive!==false&&c.job==='idle'&&!c.order).slice(0,count);
        z.civilians=z.civilians.filter(c=>!recruits.includes(c));
      }
      spendFood(state,check.food);state.salvage-=cost;const ids=[];
      for(let i=0;i<count;i++) {const a=newArcher(state,kind);z.reserve.push(a);ids.push(a.id);}
      z.postingRevision++;return {ok:true,ids,cost,food:check.food};
    }),
    takeInSurvivor:run(state=>{
      if(!prep(state)) return fail('Live campaign only');
      const check=recruitmentCheck(state,1,'survivor',0);if(!check.ok) return check;
      spendFood(state,check.food);const id=state.nextId++;
      state.zombie.civilians.push({id,job:'idle',site:null,home:'keep'});assignHomes(state);return {ok:true,id,food:check.food};
    }),
    replant:(x,y)=>current()?.zombie.structures.some(s=>s.x===x&&s.y===y&&s.type==='farm')?api.repair(x,y):fail('Choose a farm in preparation'),
    projectedHarvest:run(state=>projectedHarvest(state)),
    // A sniper's own target preference (SPEC §16.12); a group's prioritize order overrides it.
    setTargetMode:run((state,ids,mode)=>{
      if(!state.phase==='live') return fail('Live campaign only');
      const locked=lockedTool(state,'targetPriority');if(locked) return locked;
      const archers=living(state,ids);if(!archers) return fail('Choose soldiers');
      if(!sniperModes().includes(mode)) return fail('Unknown target priority');
      const snipers=archers.filter(a=>a.kind==='sniper');if(!snipers.length) return fail('Choose a sniper');
      for(const a of snipers) a.targetMode=mode;
      return {ok:true,count:snipers.length};
    }),
    // Explosive charges (SPEC §16.8): mode and threshold in preparation and
    // while armed in battle; manual detonation in battle in either mode.
    configureCharge:run((state,id,{mode,threshold}={})=>{
      if(state.phase!=='live') return fail('Live campaign only');
      const s=state.zombie.structures.find(s=>s.id===id&&s.type==='charge');
      if(!s||s.state==='detonated') return fail('Choose an armed charge');
      if(mode!==undefined&&!CHARGE_MODES.includes(mode)) return fail('Mode is proximity or manual');
      if(threshold!==undefined&&!validThreshold(threshold)) return fail(`Threshold is ${rules().charge.minThreshold}–${rules().charge.maxThreshold} zombies`);
      if(mode!==undefined) s.mode=mode;
      if(threshold!==undefined) s.threshold=threshold;
      if(s.mode==='manual'||s.detected<s.threshold) {s.triggerTime=0;if(s.state==='triggering') s.state='armed';}
      return {ok:true,mode:s.mode,threshold:s.threshold};
    }),
    detonateCharge:run((state,id)=>{
      if(state.phase!=='live') return fail('Live campaign only');
      const s=state.zombie.structures.find(s=>s.id===id&&s.type==='charge');
      if(!s||s.state==='detonated') return fail('Choose an armed charge');
      detonateCharge(state,s);return {ok:true};
    }),
    detonate:run((state,id)=>detonatePiece(state,id)),
    readiness:run(state=>state.phase==='live'?groundReadiness(state,state.zombie.entries):{...fail('Live campaign only'),blockedEntries:[]}),
    seeUnlocks:run(state=>{
      if(!prep(state)) return fail('Live campaign only');
      const z=state.zombie;
      // Once per siege, a reminder when the next keep upgrade is affordable.
      // Sieges unlock nothing (DESIGN_DECISIONS 2026-12-23, resource-based keep).
      const level=z.keep.level+1,spec=rules().keepLevels[level-1];
      const shown=state.siegeIndex>z.seenUnlocks&&!!spec&&!keepBlueprint(state)&&state.salvage>=spec.cost;
      if(state.siegeIndex>z.seenUnlocks) z.seenUnlocks=state.siegeIndex;
      return {ok:true,shown,...(shown?{eligibleLevel:level}:{})};
    }),
    coverage:run((state,archerId=null)=>coverage(state,archerId)),
    // The full reason one archer can or cannot hit a ground tile: the same
    // geometry the weapons use ('ok'|'drop'|'range'|'blind'|'obstructed').
    shotAt:run((state,id,x,y,layer=0)=>{const a=state.zombie.archers.find(a=>a.id===id&&alive(a));return a&&validTile(x,y)&&validLevel(state,layer)?shotCheck(state,a,{x:x+.5,y:y+.5,layer}):null;}),
    observations:run(state=>{
      const z=state.zombie,g=graph(state),compromised=new Set();
      for(const a of z.zombies) if(alive(a)&&a.layer===1&&g.components[nodeOf(a)]>=0) compromised.add(g.components[nodeOf(a)]);
      return {compromisedComponents:[...compromised].sort((a,b)=>a-b),battlementComponents:g.components.slice(N,2*N),deckHeight:g.deckHeight.slice(),ditchDepth:Float32Array.from({length:N},(_,t)=>ditchDepth(g,t)),corpses:z.corpses.slice(),pileHeights:pileHeights(state,g),ramps:g.ramps.map(r=>({...r})),entries:structuredClone(z.entries),
        totalZombies:z.totalZombies,remaining:Math.max(0,z.totalZombies-z.spawned)+z.zombies.filter(a=>alive(a)&&!a.neutralised).length,
        archerCap:garrisonCap(state),
        door:{...doorNodes(state),hp:z.keep.door.hp,maxHp:z.keep.door.maxHp,secure:doorSecure(state)}};
    }),
    // Continuous campaign (DESIGN_DECISIONS 2026-12-21). `callHordeNow` is a
    // test/debug hook, never offered in the player interface; `startSiege` is
    // its legacy name.
    callHordeNow:run(state=>{
      if(state.phase!=='live') return fail('Live campaign only');
      if(state.zombie.horde.active) return fail('A horde is already here');
      return startHorde(state);
    }),
    startSiege:(...args)=>api.callHordeNow(...args),
    hordeStatus:read(hordeStatus),
    ambientStatus:read(ambientStatus),
    checkpointInfo:read(checkpointInfo),
    // Whole ticks regardless of pause (headless runs and tests).
    step:run((state,seconds)=>{
      if(!Number.isFinite(seconds)||seconds<0) return false;
      for(let i=0,ticks=Math.round(seconds/rules().dt);i<ticks&&state.phase==='live';i++) stepZombie(state);
      return state.phase;
    }),
    setSpeed:run((state,speed)=>{
      if(![1,2,4].includes(speed)) return false;
      if(state.zombie.player) {
        state.zombie.tacticalSpeed=speed;
        if(state.zombie.view!=='tactical') return true;
      }
      state.speed=speed;return true;
    }),
    setPlayerView:run((state,view)=>{
      const z=state.zombie;
      if(!z.player||!['first-person','tactical'].includes(view)) return false;
      if(z.view===view) return true;
      z.view=view;
      state.speed=view==='tactical' ? z.tacticalSpeed??1 : 1;
      if(view==='tactical') setPlayerInput(state,{});
      return true;
    }),
    setPlayerInput:run(setPlayerInput), swingPlayer:run(swingPlayer), usePlayer:run(usePlayer),
    playerInteraction:read(playerInteraction), survivalObjectives:read(survivalObjectives),
    buildingStoreys:read(buildingStoreys), stairCores:read(stairCores), playerStorey:read(playerStorey), buildingFog:read(buildingFog),
    inspectCandidate:run(inspectCandidate), orderSecureEntrance:run(orderSecureEntrance),
    // SPEC §19: building status, securing any building, barricade repair and soldier sweeps.
    buildingStatus:read((state,id)=>state.zombie.city?buildingStatus(state,id):null),
    buildingStatuses:read(state=>state.zombie.city?state.zombie.city.buildings.map(b=>buildingStatus(state,b.id)):[]),
    secureBuildingEntrance:run(secureBuildingEntrance),
    orderSecureBuildingEntrance:run(orderSecureBuildingEntrance),
    demolitionStatus:read(demolitionStatus), orderDemolition:run(orderDemolition),
    cancelDemolition:run(cancelDemolition), orderDismantle:run(orderDismantle),
    repairBarricade:run(repairBarricade),
    orderClearBuilding:run((state,ids,id)=>orderClearBuilding(state,ids,id,(s,group,x,y,layer)=>manual(s,group,groupMove(s,group,x,y,layer,false)))),
    refreshBuildingStatuses:run(state=>{if(state.zombie.city) refreshStatuses(state);return true;}),
    survivalStatus:read(state=>{
      const z=state.zombie;
      if(!z.player) return null;
      return structuredClone({view:z.view,player:z.player,hq:z.hq,candidates:z.candidates,
        caches:z.caches.filter(c=>c.seen),survivors:z.survivors.filter(g=>g.state!=='hidden'),
        notice:z.survivalNotice,objectives:survivalObjectives(state),horde:hordeStatus(state)});
    }),
    // Pause is the player's own pause reason; speed only scales running time.
    pause:run(state=>{const set=pauseSet(state);if(set.has('manual')) set.delete('manual');else set.add('manual');return true;}),
    // Automatic pause reasons, owned by the interface: `reasons` replaces every
    // automatic reason at once; the manual pause is untouched.
    setAutoPause:run((state,reasons=[])=>{
      const set=pauseSet(state),manual=set.has('manual');set.clear();if(manual) set.add('manual');
      for(const reason of reasons) if(reason!=='manual'&&PAUSE_REASONS.includes(reason)) set.add(reason);
      return pauseState(state);
    }),
    setPauseReason:run((state,reason,on=true)=>{
      if(!PAUSE_REASONS.includes(reason)) return fail('Unknown pause reason');
      if(on) pauseSet(state).add(reason);else pauseSet(state).delete(reason);return pauseState(state);
    }),
    pauseState:read(pauseState),
    // Advance the live campaign by `seconds` of running time (whole ticks,
    // times the speed). Nothing moves while any pause reason holds, and
    // paused time is never caught up.
    tick:run((state,seconds=rules().dt)=>{
      if(state.phase!=='live'||!Number.isFinite(seconds)||seconds<0) return {ok:false,phase:state.phase};
      const ticks=Math.round(seconds/rules().dt)*Math.max(1,state.speed||1),before=state.siegeIndex,wasActive=state.zombie.horde.active;
      let ran=0;
      for(let i=0;i<ticks&&state.phase==='live';i++) {if(pauseSet(state).size) break;stepZombie(state);ran++;}
      return {ok:true,ran,phase:state.phase,hordeStarted:!wasActive&&!!state.zombie.horde?.active,hordeDefeated:state.siegeIndex>before,...pauseState(state)};
    }),
    prepTick:(...args)=>api.tick(...args),
    civilianInfo:read((state,id)=>civilianInfo(state,id)),
    civilians:read(state=>state.zombie.civilians.filter(c=>c.alive!==false).map(c=>civilianInfo(state,c.id))),
    investigationStatus:read(investigationStatus),
    orderCivilian:run((state,id,order)=>order?.kind==='secure' ? orderSecureEntrance(state,id,order.index) : orderCivilian(state,id,order)),
    // Direct civilian control (SPEC §16.45): what a click offers, and group orders.
    civilianActions:read((state,ids,x,y,layer=0)=>civilianActions(state,ids,x,y,layer)),
    orderCivilians:run((state,ids,order)=>orderCivilians(state,ids,order)),
    // The player's evacuation alarm (DESIGN_DECISIONS 2026-12-21, stage C).
    // Not the command panel's custom alarms (z.alarms), which only signal
    // soldiers' orders. Everyone walks to shelter; jobs and loads are kept.
    soundEvacuation:run(state=>{
      if(state.phase!=='live') return fail('Live campaign only');
      if(state.zombie.alarm?.active) return fail('The alarm is already sounding');
      state.zombie.alarm={active:true,since:state.time};
      startSiegeEvacuation(state);
      return {ok:true,...evacuationStatus(state)};
    }),
    allClear:run(state=>{
      if(state.phase!=='live') return fail('Live campaign only');
      if(!state.zombie.alarm?.active) return fail('The alarm is not sounding');
      state.zombie.alarm={active:false,since:state.time};
      // Shelterers wait out the usual resume time, and only where it is safe.
      for(const c of state.zombie.civilians) if(c.alive!==false&&c.work&&c.sheltered&&c.order?.kind!=='shelter') c.work.safeFor=0;
      return {ok:true};
    }),
    evacuationStatus:read(evacuationStatus),
    // The horde report is non-modal: dismissing it changes nothing else.
    dismissReport:run(state=>{if(state.phase!=='live'||!state.results) return fail('No report');delete state.results;return {ok:true};}),
    continue:(...args)=>api.dismissReport(...args),
    restartFromCheckpoint:run(state=>{
      if(!['live','defeat'].includes(state.phase)) return fail('No campaign');
      const next=restoreCheckpoint(state);if(!next) return fail('No checkpoint');
      clearHistory(state);setState(next);return {ok:true,label:next.checkpoint.label};
    }),
    retry:(...args)=>api.restartFromCheckpoint(...args),
    returnToTitle,
    saveZombie:()=>current()?serializeZombie(current()):null,
    loadZombie:text=>{try {const state=deserializeZombie(text),keepInstant=current()?.zombie?.instantDeployment;if(current()) clearHistory(current());if(keepInstant) setInstantDeployment(state,true);setState(state);return {ok:true};}catch(error){return fail(error.message);}},
    results:()=>current()?.results?structuredClone(current().results):null,
    // Debug sandbox and read-only navigation diagnostics (SPEC §16.16).
    ...debugApi({getState,setState,returnToTitle,run,prepareEncounter,changed,create:createZombieState}),
    inspectZombie:run(inspectZombie),
    navigation:run(navigationOverlay),
    ...zoneApi(run),
    ...commandApi(run,{
      route:(state,from,to)=>route(state,from,[to]),
      soundAlarm:(state,id,by)=>soundAlarm(state,id,by),
      groupFallBack:(state,group)=>groupFallBack(state,group,ORDER_ACTIONS),
    }),
  };
  api.build=api.place;api.buildLine=api.placeLine;api.buildBridge=api.placeBridge;
  api.addCivilians=api.debugAddCivilians;
  Object.assign(api,{
    previewClearance:read(previewClearance),designateClearance:run(designateClearance),cancelClearance:run(cancelClearance),
    setClearCrew:run(setClearCrew),setBuilderCrew:run(setBuilderCrew),setSiteTarget:run(setSiteTarget),discoverSite:run(discoverSite),workInfo:read(workInfo),
    blueprints:read(blueprintModels),setBlueprintPriority:run(setBlueprintPriority),cancelBlueprint:run(cancelBlueprint),
    completeBlueprints:run(state=>completeBlueprints(state,settleConstruction)),
    logisticsPreview:read((state,candidate)=>logisticsPreview(state,candidate,(view,option)=>option.mode!==undefined?
      setGateMode(view,option.id,option.mode):placePiece(view,()=>{},option.type,option.x,option.y,option))),
    assignWorkers:run((state,job,count,site=null)=>{const result=assignWorkers(state,job,count,site);if(result.ok) changed(state);return result;}),
    workerCounts:run(workerCounts),commuteRoutes:run(commuteRoutes),evacuationForecast:run(evacuationForecast),
  });
  function line(state,type,x0,y0,x1,y1,record) {
    const locked=prep(state)&&lockedTool(state,unlockKey(type));
    if(locked) return {...locked,tiles:[],cost:0};
    if(![x0,y0,x1,y1].every(Number.isInteger)||![x0,y0,x1,y1].every(n=>n>=0&&n<W)) return {...fail('Invalid line'),tiles:[],cost:0};
    const coords=[{x:x0,y:y0}];let x=x0,y=y0;
    while(x!==x1) {x+=Math.sign(x1-x);coords.push({x,y});}
    while(y!==y1) {y+=Math.sign(y1-y);coords.push({x,y});}
    let budget=state.salvage;
    const planned=new Set(coords.map(({x,y})=>y*W+x));
    const tiles=coords.map(({x,y})=>{let check=previewPiece(state,type,x,y,planned);
      if(check.ok&&budget<check.cost) check={...check,...fail('Not enough salvage')};
      if(check.ok) {
        budget-=check.cost;
        if(record) {
          check={...check,...placePiece(state,record,type,x,y,planned)};
          // The next stair conversion may need the graph for this stroke's layout.
          if(type==='stairs'||type==='highstairs'||type==='walkwaystairs') state.zombie.structureRevision++;
        }
      }
      return {x,y,...check};});
    const ok=tiles.some(t=>t.ok),cost=tiles.filter(t=>t.ok).reduce((sum,t)=>sum+t.cost,0);
    const refusal=(!ok&&tiles.find(t=>t.locked))||tiles.find(t=>!t.ok);
    return {ok,tiles,cost,...(refusal?{reason:refusal.reason}:{}),...(!ok&&refusal?.locked?{locked:true}:{})};
  }
  // A span (flying bridge or drawbridge) is all-or-nothing: a straight run of open ground tiles
  // whose two ends rest on wall-family battlements. Dragging may start on the
  // anchors or on the first open tile; anchors are found one tile beyond.
  function bridge(state,x0,y0,x1,y1,record,type='bridge') {
    const anchoredAt=(x,y)=>anchorAt(state,x,y,plannedAt);
    const price=constructionCost(state,rules().prices[type]),maxSpan=type==='drawbridge'?rules().drawbridgeMaxSpan:rules().bridgeMaxSpan,none={ok:false,tiles:[],cost:0,anchors:[],landing:null,groundClear:true};
    if(!prep(state)) return {...none,reason:'Live campaign only'};
    if(!isSpan({type})) return {...none,reason:'Unknown bridge type'};
    const locked=lockedTool(state,type);if(locked) return {...none,...locked};
    if(![x0,y0,x1,y1].every(Number.isInteger)||!validTile(x0,y0)||!validTile(x1,y1)) return {...none,reason:'Invalid line'};
    if(x0!==x1&&y0!==y1) return {...none,reason:'Bridges run in a straight line'};
    const axes=x0===x1&&y0===y1?[[1,0],[0,1]]:[[Math.sign(x1-x0),Math.sign(y1-y0)]];
    let best=null;
    for(const [dx,dy] of axes) {
      const coords=[];
      for(let x=x0,y=y0;;x+=dx,y+=dy) {coords.push({x,y});if(x===x1&&y===y1) break;}
      if(!anchoredAt(coords[0].x,coords[0].y)) coords.unshift({x:coords[0].x-dx,y:coords[0].y-dy});
      const last=coords.at(-1);
      if(!anchoredAt(last.x,last.y)) coords.push({x:last.x+dx,y:last.y+dy});
      const ends=[coords[0],coords.at(-1)],span=coords.slice(1,-1);
      const k=state.zombie.keep,tiles=span.map(({x,y})=>{
        let reason=null;
        if(!validTile(x,y)||(state.zombie.map??ZOMBIE_MAP).map[y][x]!=='.'||cityReserved(state,x,y)) reason='Unbuildable ground';
        else if(x>=k.x&&x<k.x+k.w&&y>=k.y&&y<k.y+k.h) reason='The keep is permanent';
        else if(isDoorTile(state,x,y)) reason='Keep the keep entrance clear';
        else if(reservedBlueprint(state,x,y)) reason='Tile reserved by a blueprint';
        else if(at(state,x,y)) reason='Bridges span open ground only';
        return {x,y,ok:!reason,cost:price,...(reason?{reason}:{})};
      });
      const anchored=ends.every(p=>anchoredAt(p.x,p.y));
      let reason=tiles.find(t=>!t.ok)?.reason??null;
      if(!reason&&!anchored) reason='Both ends must rest on a wall battlement, walkway or roof';
      const heights=anchored?ends.map(p=>pieceHeight(plannedAt(state,p.x,p.y))):[],difference=Math.abs(heights[0]-heights[1]);
      if(!reason&&difference!==0&&(type!=='bridge'||difference!==1)) reason=type==='drawbridge'?'Drawbridge anchors must have equal heights':'Bridge anchors must have equal heights or differ by exactly one level';
      if(!reason&&!span.length) reason='Drag across the open ground between two walls';
      if(!reason&&span.length>maxSpan) reason=`Longest ${type==='drawbridge'?'drawbridge ':''}span is ${maxSpan} tiles`;
      let landing=null;
      if(anchored&&type==='bridge'&&difference===1&&span.length) {
        const high=ends[heights[0]>heights[1]?0:1],near=span.find(p=>Math.abs(p.x-high.x)+Math.abs(p.y-high.y)===1);
        if(near) {
          const dir=near.x<high.x?'w':near.x>high.x?'e':near.y<high.y?'n':'s';
          landing={x:high.x,y:high.y,dir,cost:constructionCost(state,rules().bridgeLandingCost)};
          tiles.find(t=>t.x===near.x&&t.y===near.y).cost+=landing.cost;
        }
      }
      const cost=tiles.reduce((sum,t)=>sum+t.cost,0);
      if(!reason&&state.salvage<cost) reason='Not enough salvage';
      const plan={ok:!reason,tiles:reason?tiles.map(t=>({...t,ok:false,reason:t.reason??reason})):tiles,cost,
        anchors:ends.map(p=>({...p,ok:anchoredAt(p.x,p.y)})),height:anchored?Math.min(...heights):null,landing,groundClear:true,...(reason?{reason}:{})};
      if(!best||plan.ok&&!best.ok) best=plan;
    }
    if(!record||!best.ok) return best;
    const span=state.nextId,anchors=best.anchors.map(({x,y})=>({x,y}));
    const height=best.height;
    const pieces=best.tiles.map(t=>({id:state.nextId++,type,x:t.x,y:t.y,height,hp:hpOf(type),maxHp:hpOf(type),...(type==='drawbridge'?{raised:false}:{}),
      cost:t.cost,invest:[investment(state,t.cost)],destroyed:false,rubble:false,span,anchors:anchors.map(p=>({...p}))}));
    record([],pieces);
    state.zombie.structures.push(...pieces);state.salvage-=best.cost;
    return {...best,span};
  }
  return api;
}

// Rendered heap heights, in bodies; zero where nothing lies. A heap on rubble
// is drawn as tall as it climbs (SPEC §16.31), so a ramp never looks short.
function pileHeights(state,g) {
  const corpses=state.zombie.corpses,out=new Float32Array(N);
  for(let t=0;t<N;t++) if(corpses[t]) out[t]=rampHeight(corpses,g.walk,g.walls,t,g.ditches,state.zombie.rubble);
  return out;
}
// A successful direct order suspends the movement orders of the members'
// groups for a few seconds (SPEC §16.11).
function manual(state,ids,result) {if(result?.ok&&Array.isArray(ids)) noteManual(state,ids);return result;}
// Fall Back: to the archer's designated fallback (or another free spot on
// that section) when it has one, otherwise to its post or as near as it can
// get. Shared by the player's order and conditional orders.
function fallBackOrder(state,ids) {
  return order(state,ids,(a,planned)=>{
    const g=friendlyGraph(graph(state));let section=[];
    if(a.fallback) {
      const target=nodeOf(a.fallback),held=heldNodes(state,ids),ends=new Set(planned.map(p=>p.path.at(-1)));
      if(destination(state,target%W,Math.floor(target%N/W),levelOf(target))!==null) section=sectionNodes(g,target,rules().stance.sectionSearch).filter(n=>canStand(g,n)&&!held.has(n)&&!ends.has(n));
    }
    const target=nodeOf(a.post),exact=route(state,nodeOf(a),[target]);if(exact) return [...section,target];
    const seen=new Set([nodeOf(a)]),queue=[nodeOf(a)];
    for(let i=0;i<queue.length;i++) for(const edge of g.adj[queue[i]]) if(!seen.has(edge.node)) {seen.add(edge.node);queue.push(edge.node);}
    return [...section,...queue.filter(n=>canStand(g,n)).sort((a,b)=>{const p=centerOf(a),q=centerOf(b),t=centerOf(target);return Math.hypot(p.x-t.x,p.y-t.y)-Math.hypot(q.x-t.x,q.y-t.y)||a-b;})];
  },'No route back to its post');
}
function toKeepOrder(state,ids) {
  return order(state,ids,(a,planned)=>{
    const held=heldNodes(state,ids),ends=new Set(planned.map(p=>p.path.at(-1)));
    const roof=keepRoofNodes(state),door=doorNodes(state).roof;
    const near=n=>Math.hypot(centerOf(n).x-a.x,centerOf(n).y-a.y);
    const free=roof.filter(n=>!held.has(n)&&!ends.has(n)).sort((p,q)=>(p===door)-(q===door)||near(p)-near(q)||p-q);
    const base=keepBaseNodes(state).sort((p,q)=>near(p)-near(q)||p-q),open=base.filter(n=>!held.has(n)&&!ends.has(n));
    return [...free,...roof.filter(n=>!free.includes(n)),...open,...base.filter(n=>!open.includes(n))];
  },'No route to the keep');
}
function operateDrawbridge(state,id,raise) {
  if(!state.phase==='live') return fail('Live campaign only');
  const s=state.zombie.structures.find(s=>s.id===id);
  if(s?.type!=='drawbridge') return fail('Choose a drawbridge');
  const span=spanOf(state,s);
  if(span.some(p=>p.destroyed||p.hp<=0)) return fail('The drawbridge has fallen');
  if(s.motion) return fail(`Already ${s.motion.to==='raised'?'raising':'lowering'}`);
  raise=raise===undefined?!s.raised:!!raise;
  if(s.raised===raise) return {ok:true,raised:raise};
  if(drawbridgeJammed(state,s)) return fail('Winch jammed: repair between sieges');
  // There is no instant preparation operation any more: the winch always
  // takes its battle time (DESIGN_DECISIONS 2026-12-21).
  startDrawbridge(state,span,raise);
  return {ok:true,raised:raise,seconds:rules().drawbridgeSeconds};
}
function detonatePiece(state,id) {
  if(state.phase!=='live') return fail('Live campaign only');
  const s=state.zombie.structures.find(s=>s.id===id);
  if(s?.type==='charge') {
    if(s.state==='detonated') return fail('Choose an armed charge');
    detonateCharge(state,s);return {ok:true};
  }
  if(!s||!isConnector(s)||s.destroyed||s.rubble||s.hp<=0||s.fuse!==undefined) return fail('Choose an intact unfused connector');
  s.fuse=rules().fuseSeconds;return {ok:true};
}
// The paths conditional orders act through: the same as the player's.
const ORDER_ACTIONS={
  move:(state,ids,x,y,layer)=>groupMove(state,ids,x,y,layer,false),
  setFallback:(state,ids,x,y,layer)=>fallbackPlan(state,ids,x,y,x,y,layer,false),
  fallBack:(state,ids)=>fallBackOrder(state,ids),
  toKeep:(state,ids)=>toKeepOrder(state,ids),
  detonate:(state,id)=>detonatePiece(state,id),
  drawbridge:(state,id,raise)=>operateDrawbridge(state,id,raise),
};
function destination(state,x,y,layer) {
  if(!validTile(x,y)||!validLevel(state,layer)) return null;
  const n=layer*N+y*W+x,g=graph(state);
  return canStand(g,n)&&(layer===1?g.components[n]>=0:g.walk[n])?n:null;
}
function roofRoom(state,ids,target,planned=[]) {
  const house=levelOf(target)===1?at(state,target%W,Math.floor(target%N/W)):null;
  if(house?.type==='house') {
    const onHouse=n=>Number.isInteger(n)&&levelOf(n)===1&&at(state,n%W,Math.floor(n%N/W))?.building===house.building;
    const others=state.zombie.archers.filter(a=>alive(a)&&!ids.includes(a.id)&&(onHouse(nodeOf(a))||onHouse(a.route?.at(-1)))).length;
    return others+planned.filter(onHouse).length+1<=rules().economy.roofCapacity;
  }
  if(!isRoof(state,target)) return true;
  const others=state.zombie.archers.filter(a=>alive(a)&&!ids.includes(a.id)&&
    (isRoof(state,nodeOf(a))||isRoof(state,a.route?.at(-1)))).length;
  return others+planned.filter(n=>isRoof(state,n)).length+1<=rules().roofCapacity;
}
// Removes soldiers from service and from every reference to them: groups
// (which own the conditional orders and fallback plans), target priority and
// construction history. A convert becomes one idle civilian with a fresh ID.
function retire(state,ids,convert) {
  if(state.phase!=='live') return fail('Live campaign only');
  const z=state.zombie;
  if(!Array.isArray(ids)||ids.length===0||new Set(ids).size!==ids.length) return fail('Choose soldiers');
  const soldiers=ids.map(id=>z.archers.find(a=>a.id===id&&alive(a))??z.reserve.find(a=>a.id===id&&alive(a)));
  if(!soldiers.every(Boolean)) return fail('Choose living soldiers');
  if(convert&&civilianPopulation(state)+soldiers.length>housing(state)) return fail('Housing capacity reached');
  const leaving=new Set(ids),kinds={};
  for(const a of soldiers) {kinds[a.kind??'archer']=(kinds[a.kind??'archer']??0)+1;forgetSoldierMoves(state,a.id);}
  const deployed=z.archers.some(a=>leaving.has(a.id));
  z.archers=z.archers.filter(a=>!leaving.has(a.id));
  z.reserve=z.reserve.filter(a=>!leaving.has(a.id));
  for(const g of z.groups??[]) g.members=g.members.filter(id=>!leaving.has(id));
  const civilians=[];
  if(convert) {
    for(let i=0;i<soldiers.length;i++) {const id=state.nextId++;z.civilians.push({id,job:'idle',site:null,home:'keep'});civilians.push(id);}
    assignHomes(state);
  }
  if(deployed) {z.postingRevision++;tickGates(state,0);}
  return {ok:true,ids:[...ids],count:ids.length,kinds,civilians};
}
function living(state,ids) {
  if(!Array.isArray(ids)||ids.length===0||new Set(ids).size!==ids.length) return null;
  const archers=ids.map(id=>state.zombie.archers.find(a=>a.id===id&&alive(a)));
  return archers.every(Boolean)?archers:null;
}
// Battle orders. Each archer gets the first goal it can reach (roof capacity
// counts archers already heading there). Unreachable archers are refused
// individually; the order fails only if nobody can go.
// Recall (SPEC §16.46): the soldiers walk to the ground tile at the keep door
// by the ordinary friendly routes and stay deployed, fighting as they go,
// until they reach it. Those with no route are refused with the reason.
function recall(state,ids) {
  const door=doorNodes(state).ground;
  const result=order(state,ids,()=>[door],'No route back to the keep');
  if(!result.ok) return {...result,returning:[]};
  const returning=result.assignments.map(p=>p.id);
  for(const id of returning) state.zombie.archers.find(a=>a.id===id).returning=true;
  return {...result,returning,arrived:[]};
}
// After combat each tick: returning soldiers at the door enter the keep's
// reserve; one whose route ended elsewhere (a morale flight, a recomputed
// castle) heads back again, or stops where it is when no way remains.
function stepReturning(state) {
  const z=state.zombie,door=doorNodes(state).ground;let entered=false;
  for(const a of [...z.archers]) {
    if(!a.returning||!alive(a)||a.route?.length||a.climb) continue;
    if(nodeOf(a)===door) {moveToReserve(state,a);entered=true;continue;}
    const path=route(state,nodeOf(a),[door]);
    if(path) {a.route=path;a.routeRevision=`${z.structureRevision}:${z.rampRevision}:${z.rubbleRevision??0}`;a.ordered=true;continue;}
    delete a.returning;a.recallBlocked=true;a.ordered=false;
    a.post={x:a.x,y:a.y,layer:a.layer??0};
  }
  if(entered) {z.postingRevision++;tickGates(state,0);syncGarrison(state);}
}
function order(state,ids,goalsFor,unreachable='Cannot reach destination') {
  if(state.phase!=='live') return fail('Live campaign only');
  if(!Array.isArray(ids)||ids.length===0||new Set(ids).size!==ids.length) return fail('Choose riflemen');
  const planned=[],refused=[];
  for(const id of ids) {
    const a=state.zombie.archers.find(a=>a.id===id&&alive(a));if(!a) return fail('Choose living riflemen');
    let path=null,full=false;
    for(const goal of goalsFor(a,planned)) {
      if(!canStand(graph(state),goal)) continue;
      if(!roofRoom(state,ids,goal,planned.map(p=>p.path.at(-1)))) {full=true;continue;}
      path=route(state,nodeOf(a),[goal]);if(path) break;
    }
    // "Full" only when the roof was the obstacle, not the route.
    if(path) planned.push({a,path});
    else refused.push({id,reason:full&&route(state,nodeOf(a),keepRoofNodes(state))?'Keep roof is full':unreachableReason(state,a,unreachable)});
  }
  if(!planned.length) return {...fail(refused[0].reason),refused};
  commit(state,planned);
  return {ok:true,refused,assignments:planned.map(({a,path})=>({id:a.id,...centerOf(path.at(-1))}))};
}
function commit(state,planned) {
  const rev=`${state.zombie.structureRevision}:${state.zombie.rampRevision}:${state.zombie.rubbleRevision??0}`;
  // A battle order also moves the post: there is no later return to it.
  for(const {a,path} of planned) {a.route=path;a.routeRevision=rev;a.ordered=true;a.lastStand=false;delete a.climb;delete a.returning;delete a.recallBlocked;const p=centerOf(path.at(-1));a.post={x:p.x,y:p.y,layer:p.layer};}
}
// Why an archer has no route: name the physical cause where it is clear.
function unreachableReason(state,a,fallback,target=null) {
  const g=friendlyGraph(graph(state)),here=nodeOf(a);
  for(const n of target===null?[here]:[here,target]) {
    const access=accessReport(state,n);
    if(!access.ok&&/locked gate/i.test(access.reason)) return access.reason;
  }
  if(levelOf(here)===1&&!g.adj[here].some(edge=>edge.node<N)) {
    const seen=new Set([here]),queue=[here];
    for(let i=0;i<queue.length;i++) for(const edge of g.adj[queue[i]]) {
      if(edge.node<N) return fallback;
      if(!seen.has(edge.node)) {seen.add(edge.node);queue.push(edge.node);}
    }
    return 'Cut off on a walkway with no stairs';
  }
  return fallback;
}
// Tiles other archers hold or are walking to.
function heldNodes(state,ids) {
  const held=new Set();
  for(const a of state.zombie.archers) if(alive(a)&&!ids.includes(a.id)) {held.add(nodeOf(a));if(a.route?.length) held.add(a.route.at(-1));}
  return held;
}
const level=levelNeighbours;
function levelPath(g,start,end) {
  const previous=new Map([[start,start]]),queue=[start];
  for(let i=0;i<queue.length;i++) {
    const n=queue[i];
    if(n===end) {const path=[n];while(path.at(-1)!==start) path.push(previous.get(path.at(-1)));return path.reverse();}
    for(const m of level(g,n)) if(!previous.has(m)) {previous.set(m,n);queue.push(m);}
  }
  return null;
}
/**
 * Up to `count` free standing nodes on one level: evenly along `line` when
 * given, then the nearest free nodes outward from it (or from `start`).
 * Roof capacity counts archers outside the group already there or heading
 * there, or, given `reserved` nodes (fallback planning), those reserved.
 */
function spread(state,start,count,ids,line=null,reserved=null) {
  const g=friendlyGraph(graph(state)),held=reserved??heldNodes(state,ids),roof=new Set(keepRoofNodes(state));
  let roofLeft=rules().roofCapacity-(reserved?[...reserved].filter(n=>roof.has(n)).length:
    state.zombie.archers.filter(a=>alive(a)&&!ids.includes(a.id)&&(roof.has(nodeOf(a))||roof.has(a.route?.at(-1)))).length);
  const out=[],used=new Set();
  const take=n=>{
    if(out.length>=count||used.has(n)||held.has(n)||!canStand(g,n)) return;
    const house=levelOf(n)===1?at(state,n%W,Math.floor(n%N/W)):null;
    if(house?.type==='house') {
      if(reserved) {
        const same=p=>levelOf(p)===1&&at(state,p%W,Math.floor(p%N/W))?.building===house.building;
        if([...reserved,...out].filter(same).length>=rules().economy.roofCapacity) return;
      } else if(!roofRoom(state,ids,n,out)) return;
    }
    if(roof.has(n)) {if(roofLeft<=0) return;roofLeft--;}
    used.add(n);out.push(n);
  };
  const seeds=line??[start];
  if(line) {
    const free=line.filter(n=>!held.has(n)&&canStand(g,n));
    if(free.length>=count) for(let i=0;i<count;i++) take(free[count===1?Math.floor((free.length-1)/2):Math.round(i*(free.length-1)/(count-1))]);
    else free.forEach(take);
  }
  const seen=new Set(seeds),queue=[...seeds];
  for(let i=0;i<queue.length&&out.length<count;i++) {
    take(queue[i]);
    for(const m of sectionNeighbours(g,queue[i])) if(!seen.has(m)) {seen.add(m);queue.push(m);}
  }
  return out;
}
// Match archers to positions. Along a line: in order of their projection on
// it. Otherwise: keep each archer's offset from the group's centre (capped),
// greedily by the closest pairs.
function arrange(archers,nodes,line=null) {
  if(line) {
    const a0=centerOf(line[0]),a1=centerOf(line.at(-1)),dx=a1.x-a0.x,dy=a1.y-a0.y;
    const index=new Map(line.map((n,i)=>[n,i]));
    const sortedNodes=[...nodes].sort((p,q)=>(index.get(p)??1e9)-(index.get(q)??1e9));
    const sortedArchers=[...archers].sort((p,q)=>(p.x*dx+p.y*dy)-(q.x*dx+q.y*dy)||p.id-q.id);
    return sortedArchers.map((a,i)=>({a,node:sortedNodes[i]}));
  }
  const cx=archers.reduce((s,a)=>s+a.x,0)/archers.length,cy=archers.reduce((s,a)=>s+a.y,0)/archers.length;
  const anchor=centerOf(nodes[0]),pairs=[];
  for(const a of archers) {
    let ox=a.x-cx,oy=a.y-cy;const length=Math.hypot(ox,oy);if(length>2) {ox*=2/length;oy*=2/length;}
    for(const n of nodes) {const p=centerOf(n);pairs.push({a,node:n,d:Math.hypot(p.x-anchor.x-ox,p.y-anchor.y-oy)});}
  }
  pairs.sort((p,q)=>p.d-q.d||p.a.id-q.a.id||p.node-q.node);
  const result=[],doneA=new Set(),doneN=new Set();
  for(const p of pairs) if(!doneA.has(p.a)&&!doneN.has(p.node)) {doneA.add(p.a);doneN.add(p.node);result.push(p);}
  return result;
}
function postCheck(state,id,x,y,layer) {
  if(state.phase!=='live') return fail('Live campaign only');
  if(!state.zombie.archers.some(a=>a.id===id&&alive(a))) return fail('Choose a living rifleman');
  const target=destination(state,x,y,layer);if(target===null) return fail(missingSurface(state,x,y,layer));
  if(!roofRoom(state,[id],target)) return fail('Keep roof is full');
  const access=accessReport(state,target);if(!access.ok) return {...fail(access.reason),access};
  if(state.zombie.archers.some(a=>a.id!==id&&alive(a)&&nodeOf(a.post??a)===target)) return fail('Another rifleman is posted there');
  return {ok:true,node:target,access};
}
// A posting order in preparation (SPEC §16.31): the post is set at once, and
// the soldier walks there on the friendly graph while time runs. Returns false,
// changing nothing, when there is no route from where it stands.
function postRoute(state,a,target) {
  if(instant(state)) return [];
  const from=a.climb?a.climb.from:nodeOf(a);
  return from===target?[]:route(state,from,[target]);
}
function sendToPost(state,a,target,path=postRoute(state,a,target)) {
  if(!path) return false;
  const p=centerOf(target);a.post={x:p.x,y:p.y,layer:p.layer};delete a._moveTo;delete a.blocked;delete a.returning;delete a.recallBlocked;
  if(instant(state)) {Object.assign(a,p);a.node=target;a.route=null;delete a.climb;return true;}
  if(a.climb) {Object.assign(a,centerOf(a.climb.from));a.node=a.climb.from;delete a.climb;}
  a.route=path.length?path:null;a.routeRevision=`${state.zombie.structureRevision}:${state.zombie.rampRevision}:${state.zombie.rubbleRevision??0}`;
  return true;
}
function deploy(state,ids,x0,y0,x1,y1,layer,preview) {
  const rejected=reason=>({ok:false,reason,deployed:[],remaining:Array.isArray(ids)?[...ids]:[],cells:[]});
  if(state.phase!=='live') return rejected('Live campaign only');
  if(!Array.isArray(ids)||!ids.length||new Set(ids).size!==ids.length||!ids.every(id=>state.zombie.reserve.some(a=>a.id===id&&alive(a)))) return rejected('Choose reserve soldiers');
  const start=destination(state,x0,y0,layer),end=destination(state,x1,y1,layer);
  if(start===null||end===null) return rejected(start===null?missingSurface(state,x0,y0,layer):missingSurface(state,x1,y1,layer));
  const access=accessReport(state,start);if(!access.ok) return rejected(access.reason);
  const g=friendlyGraph(graph(state)),line=start===end?null:levelPath(g,start,end);
  if(start!==end&&!line) return rejected(layer===1&&g.deckHeight[start-N]!==g.deckHeight[end-N]?'These walls have different heights: deploy to each separately':'Drag along one connected walkway or open ground');
  const nodes=spread(state,start,ids.length,[],line),cells=nodes.map(n=>({...centerOf(n),node:n}));
  if(!nodes.length) return rejected('No free position there');
  const deployed=ids.slice(0,nodes.length),remaining=ids.slice(nodes.length);
  if(!preview) {
    // Reserves leave the keep by its door and walk to their places.
    const door=doorNodes(state).ground;
    for(let i=0;i<deployed.length;i++) {
      const a=state.zombie.reserve.find(a=>a.id===deployed[i]),node=nodes[i];
      state.zombie.reserve=state.zombie.reserve.filter(s=>s!==a);state.zombie.archers.push(a);delete a.loophole;
      Object.assign(a,centerOf(instant(state)?node:door));a.node=instant(state)?node:door;a.route=null;
      if(!sendToPost(state,a,node)) {Object.assign(a,centerOf(node));a.node=node;a.post={x:a.x,y:a.y,layer:a.layer};}
      a.ordered=false;a.lastStand=false;a.withdrawing=false;
      const group=state.zombie.groups.find(g=>g.members.includes(a.id));
      if(group?.priorityKind) a.priorityKind=group.priorityKind;else delete a.priorityKind;
    }
    state.zombie.postingRevision++;tickGates(state,0);
  }
  return {ok:true,deployed,remaining,cells};
}
function group(state,ids,x0,y0,x1,y1,layer,preview) {
  if(state.phase!=='live') return fail('Live campaign only');
  const archers=living(state,ids);if(!archers) return fail('Choose living riflemen');
  const start=destination(state,x0,y0,layer),end=destination(state,x1,y1,layer);
  if(start===null||end===null) return {...fail(start===null?missingSurface(state,x0,y0,layer):missingSurface(state,x1,y1,layer)),cells:[]};
  // Every position lies on one level section, so one route serves them all.
  const access=accessReport(state,start);if(!access.ok) return {...fail(access.reason),access,cells:[]};
  const g=friendlyGraph(graph(state)),line=start===end?null:levelPath(g,start,end);
  if(start!==end&&!line) return {...fail(layer===1&&g.deckHeight[start-N]!==g.deckHeight[end-N]?'These walls have different heights: deploy to each separately':'Drag along one connected walkway or open ground'),cells:[]};
  const nodes=spread(state,start,archers.length,ids,line);
  const cells=nodes.map(n=>({...centerOf(n),node:n}));
  if(nodes.length<archers.length) {
    const roof=keepRoofNodes(state).includes(start);
    return {...fail(roof?`Keep roof is full: room for ${nodes.length} of ${archers.length}`:`Room for ${nodes.length} of ${archers.length} riflemen here`),cells};
  }
  const plan=arrange(archers,nodes,line),assignments=plan.map(({a,node})=>({id:a.id,...centerOf(node),node}));
  // Every soldier needs a route from where it stands before anyone moves.
  const paths=plan.map(({a,node})=>postRoute(state,a,node)),stuck=plan.filter((_,i)=>!paths[i]);
  if(stuck.length) return {...fail(`No route from where #${stuck[0].a.id} stands`),cells,refused:stuck.map(({a})=>({id:a.id,reason:unreachableReason(state,a,'No route from where it stands')}))};
  if(preview) return {ok:true,assignments,cells,access};
  plan.forEach(({a,node},i)=>sendToPost(state,a,node,paths[i]));
  state.zombie.postingRevision++;
  tickGates(state,0);
  return {ok:true,assignments,cells,access};
}
function fallbackPlan(state,ids,x0,y0,x1,y1,layer,preview) {
  if(!state.phase==='live') return fail('Live campaign only');
  const archers=living(state,ids);if(!archers) return fail('Choose living riflemen');
  const start=destination(state,x0,y0,layer),end=destination(state,x1,y1,layer);
  if(start===null||end===null) return {...fail('Choose a wall top, bridge, keep roof or open ground'),cells:[]};
  const g=friendlyGraph(graph(state)),line=start===end?null:levelPath(g,start,end);
  if(start!==end&&!line) return {...fail('Drag along one connected walkway or open ground'),cells:[]};
  // Leave free the positions other archers are posted to or fall back to.
  const reserved=new Set();
  for(const a of state.zombie.archers) if(alive(a)&&!ids.includes(a.id)) {reserved.add(nodeOf(a.post));if(a.fallback) reserved.add(nodeOf(a.fallback));}
  const nodes=spread(state,start,archers.length,ids,line,reserved),cells=nodes.map(n=>({...centerOf(n),node:n}));
  if(nodes.length<archers.length) {
    const roof=keepRoofNodes(state).includes(start);
    return {...fail(roof?`Keep roof is full: room for ${nodes.length} of ${archers.length}`:`Room for ${nodes.length} of ${archers.length} riflemen here`),cells};
  }
  const plan=arrange(archers,nodes,line),assignments=[],refused=[];
  for(const {a,node} of plan) {
    const from=nodeOf(a);
    if(from===node||route(state,from,[node])) assignments.push({id:a.id,...centerOf(node),node});
    else refused.push({id:a.id,reason:unreachableReason(state,a,'No route from where it stands',node)});
  }
  if(!assignments.length) return {...fail(refused[0].reason),refused,cells};
  if(!preview) {
    for(const p of assignments) state.zombie.archers.find(a=>a.id===p.id).fallback={x:p.x,y:p.y,layer:p.layer};
    state.zombie.postingRevision++;
  }
  return {ok:true,assignments,refused,cells};
}
function groupMove(state,ids,x,y,layer,preview) {
  if(state.phase!=='live') return fail('Live campaign only');
  const archers=living(state,ids);if(!archers) return fail('Choose living riflemen');
  const target=destination(state,x,y,layer);if(target===null) return {...fail('Invalid destination'),cells:[]};
  // Spare positions let an archer that can't reach its first spot take another.
  const nodes=spread(state,target,archers.length*2,ids),cells=nodes.map(n=>({...centerOf(n),node:n}));
  if(!nodes.length) return {...fail(keepRoofNodes(state).includes(target)?'Keep roof is full':'No free position there'),cells};
  const plan=arrange(archers,nodes.slice(0,archers.length)),taken=new Set(),planned=[],refused=[];
  const roof=new Set(keepRoofNodes(state));
  for(const {a,node} of [...plan,...archers.filter(a=>!plan.some(p=>p.a===a)).map(a=>({a,node:null}))]) {
    let path=null;
    for(const goal of [node,...nodes].filter(n=>n!==null&&!taken.has(n))) {if(!roofRoom(state,ids,goal,[...taken])) continue;path=route(state,nodeOf(a),[goal]);if(path) break;}
    if(path) {taken.add(path.at(-1));planned.push({a,path});}
    else refused.push({id:a.id,reason:roof.has(target)&&node===null?'Keep roof is full':unreachableReason(state,a,'No route from its position',target)});
  }
  const assignments=planned.map(({a,path})=>({id:a.id,...centerOf(path.at(-1)),node:path.at(-1)}));
  if(!planned.length) return {...fail(refused[0]?.reason??'Cannot reach destination'),refused,cells};
  if(!preview) commit(state,planned);
  return {ok:true,assignments,refused,cells,path:planned[0].path.map(centerOf)};
}
// Coverage classes, per ground tile: 0 none, 1 one archer, 2 overlapping,
// 3 wall dead ground, 4 dead ground covered by supporting fire, 5 in range
// but obstructed, 6 keep dead ground. One selected archer, or everyone.
export const COVER={NONE:0,ONE:1,OVERLAP:2,BLIND:3,SUPPORTED:4,OBSTRUCTED:5,KEEP_BLIND:6};
function coverage(state,archerId=null) {
  const z=state.zombie,key=`${z.structureRevision}:${z.rampRevision}:${z.rubbleRevision??0}:${z.postingRevision}:${archerId}:${state.tick}`;
  if(z.coverageCache?.key===key) return structuredClone(z.coverageCache.value);
  const counts=new Uint8Array(N),classes=new Uint8Array(N),deckCounts=new Uint8Array(N),deckClasses=new Uint8Array(N),g=graph(state);
  const archers=z.archers.filter(a=>alive(a)&&(archerId==null||a.id===archerId)),roof=new Set(keepRoofNodes(state));
  for(let layer=0;layer<=1;layer++) for(let i=0;i<N;i++) if(layer?g.deckHeight[i]>0:g.walk[i]) {
    const target=centerOf(layer*N+i);let ok=0,blind=0,keepBlind=0,obstructed=0;
    for(const a of archers) {
      const shot=shotCheck(state,a,target);
      if(shot==='ok'||shot==='drop') ok++;
      else if(shot==='blind') {blind++;if(roof.has(nodeOf(a))) keepBlind++;}
      else if(shot==='obstructed') obstructed++;
    }
    (layer?deckCounts:counts)[i]=Math.min(255,ok);
    (layer?deckClasses:classes)[i]=ok?(blind?COVER.SUPPORTED:ok>1?COVER.OVERLAP:COVER.ONE):keepBlind?COVER.KEEP_BLIND:blind?COVER.BLIND:obstructed?COVER.OBSTRUCTED:COVER.NONE;
  }
  const f=flow(state),routes=z.entries.map(entry=>{
    const points=[],uncovered=[];let node=nodeOf({...entry,layer:0});const seen=new Set();
    while(node>=0&&!seen.has(node)&&Number.isFinite(f.dist[node])) {
      seen.add(node);points.push(centerOf(node));if(node<N&&counts[node]===0) uncovered.push(node);
      if(f.dist[node]===0) break;node=f.next[node];
    }
    return {entryId:entry.id,points,uncovered};
  });
  const value={counts,classes,deckCounts,deckClasses,routes,archerId};hidden(z,'coverageCache',{key,value});return structuredClone(value);
}
