import { CONFIG, SIM_DT } from '../config.js';
import { KEEP } from '../data/map.js';
import { SIEGES } from '../data/sieges.js';
import * as build from './build.js';
import { createSiegeState, stepSiege } from './siege.js';
import { triggerPendulum } from './pendulum.js';
import { createInhabitants } from './inhabitants.js';
import { rateDefense, growSettlement } from './settlement.js';
import * as mechanisms from './mechanisms.js';
import { STAGES, stageFor } from '../data/stages.js';
import { initializeFrontier, respondToRequest, finalizeContract } from './frontier/contract.js';
import { requestGuards, guardPosts } from './frontier/npcs.js';
import { startFrontierConstruction, placeEmergency } from './frontier/construction.js';
import { emergencyRepairCheck, startEmergencyRepair, cancelEmergencyRepair } from './frontier/repair.js';
import { releaseGolem, setGolemMode } from './frontier/golems.js';
import { frontierSeed } from './frontier/generator.js';
import { advancedScoutingStatus, purchaseAdvancedScouting, scoutingReport } from './frontier/fronts.js';
import * as castle from './castle/castle.js';
import * as castleEconomy from './castle/economy.js';
import { supplyRoutes, requestRepair, adjacencyBonuses } from './castle/logistics.js';
import { activateOil, activateMurderHoles, bestDevice, rallyKeep, rallyStatus, oilStatus, murderHoleStatus } from './castle/defenses.js';
import { castleSiege } from '../data/castle/sieges.js';
import { createZombieState, stepZombie, zombieApi } from './zombie/zombie.js';

export function calculateResults(state) {
  const rules=CONFIG.rewards, before=state.snapshot;
  const keep=state.structures.find(s=>s.type==='keep');
  const keepBefore=before.structures.find(s=>s.type==='keep');
  const keepDamage=Math.max(0,keepBefore.hp-keep.hp);
  const lost=state.inhabitants.filter(p=>p.hp<=0).length;
  const destroyed=before.structures.filter(s=>!s.destroyed&&s.type!=='keep'&&state.structures.find(now=>now.id===s.id)?.destroyed);
  const totalHp=before.structures.filter(s=>!s.destroyed).reduce((n,s)=>n+s.maxHp,0);
  const damage=before.structures.filter(s=>!s.destroyed).reduce((n,s)=>n+Math.max(0,s.hp-(state.structures.find(now=>now.id===s.id)?.hp??0)),0);
  const bonuses=[
    {key:'completion',label:'Siege completion',amount:rules.completion[state.siegeIndex-1]},
    {key:'allSaved',label:'All inhabitants alive',amount:lost===0?rules.allSaved:0},
    {key:'keepUntouched',label:'No enemy reached the keep',amount:!state.keepReached?rules.keepUntouched:0},
    {key:'lowDamage',label:'Structural damage below 15%',amount:damage<totalHp*rules.damageThreshold?rules.lowDamage:0},
    {key:'economical',label:'Spent less than 70% of prep treasury',amount:before.prepGold-before.gold<before.prepGold*rules.spendingThreshold?rules.economical:0},
  ];
  if(state.phase!=='victory') for(const line of bonuses) line.amount=0;
  const penalties=[
    {key:'inhabitantsLost',label:'Inhabitants lost penalty',amount:-lost*rules.inhabitantLost},
    {key:'keepReached',label:'Keep reached penalty (once)',amount:state.keepReached?-rules.keepReached:0},
    {key:'keepDamage',label:'Keep HP lost penalty',amount:-Math.floor(keepDamage/rules.keepHpPerGold)},
    {key:'civilianBuildings',label:'Houses / farms destroyed penalty',amount:-destroyed.filter(s=>s.type==='house'||s.type==='farm').length*rules.civilianBuildingLost},
  ];
  const rawPayout=[...bonuses,...penalties].reduce((n,line)=>n+line.amount,0);
  const victory=state.phase==='victory';
  const payout=victory?Math.max(rules.floor,rawPayout):0;
  return {siegeIndex:state.siegeIndex,result:state.phase,enemiesDefeated:state.stats.enemiesDefeated,
    ...rateDefense(state),bountyGold:state.stats.bountyGold??0,bountyCounts:{...state.stats.bountyCounts},
    bossDefeated:state.stats.bossDefeated,inhabitantsSaved:state.population-lost,inhabitantsLost:lost,
    enemiesReachedKeep:state.stats.keepReachedEnemies??0,buildingsDestroyed:destroyed.length,
    keepDamage,structuralDamage:damage,bonuses,penalties,rawPayout,payout,
    floorApplied:victory&&rawPayout<rules.floor,treasuryAfter:state.gold+payout};
}

export function createCampaignState(seed = CONFIG.seed) {
  const keep = CONFIG.structures.keep;
  const state = {
    phase: 'prep', siegeIndex: 1, gold: CONFIG.startingGold, prepGold: CONFIG.startingGold,
    population: CONFIG.population, rng: { seed: seed >>> 0 }, nextId: 1,
    structures: [{ id: 'keep', type: 'keep', x: KEEP.x, y: KEEP.y, w: keep.w, h: keep.h, hp: keep.hp, maxHp: keep.hp, cost: 0, destroyed: false }],
    pendulum: null, time: 0, tick: 0, speed: 1, flowRevision: 0,
    prepTime: 0, growthReport: null, growthHighlight: null,
    scoutReport: {siegeIndex:1,bullets:[...SIEGES[1].scoutReport]},
    events: [], eventLog: [], eventSequence: 0, enemies: [], golems: [], inhabitants: [],
    rubble: [], attackMarkers: [], explosions: [], arrows: [], bolts: [], schedule: [], spawnIndex: 0,
    keepReached: false,
    campaign: { rewardedSieges: [], history: [], complete: false,
      totals: { payout: 0, enemiesDefeated: 0, inhabitantsSaved: 0, inhabitantsLost: 0, buildingsDestroyed: 0, keepDamage: 0 } },
    stats: { enemiesDefeated: 0, inhabitantsLost: 0, buildingsDestroyed: 0, bossDefeated: false,
      bountyGold: 0, bountyCounts: { foot: 0, chiseler: 0, powder: 0, boss: 0 } },
  };
  createInhabitants(state);
  return state;
}

// The getter remains live after a retry/restart replaces the complete state.
export function createGame(seed = CONFIG.seed) {
  const options=typeof seed==='object'?seed:{};
  seed=options.seed??(typeof seed==='number'?seed:CONFIG.seed);
  let frontierOptions={...options},frontierSession=options.stage==='frontier'?1:0,castleOptions={...options},zombieOptions={settlementSeed:options.settlementSeed,campaign:options.campaign};
  const makeState = stageId => {
    if(stageId==='zombie') return createZombieState(seed,zombieOptions);
    const next=createCampaignState(stageId==='frontier'?frontierSeed(frontierOptions.seed??seed):seed);
    if(stageId==='frontier') {initializeFrontier(next,frontierOptions);startFrontierConstruction(next);}
    if(stageId==='castle') castle.initializeCastle(next,castleOptions);
    return next;
  };
  const inCastle=()=>!!state.castle;
  let state = makeState(options.stage??'canyon');
  const step = () => {
    if(state.stageId==='zombie') {stepZombie(state);return;}
    stepSiege(state, SIM_DT);
    if ((state.phase==='victory'||state.phase==='defeat')&&!state.results) {
      if(state.castle) state.results=castle.castleResults(state);
      else if(stageFor(state).flags.contractPayment) finalizeContract(state);
      else state.results=calculateResults(state);
    }
  };
  const api = {
    selectStage(id,contractOptions={}) {
      if(!STAGES[id]) return false;
      if(id==='frontier') {frontierOptions={...contractOptions,seed:contractOptions.seed??seed};frontierSession++;}
      if(id==='zombie') zombieOptions={settlementSeed:contractOptions.settlementSeed,campaign:contractOptions.campaign};
      state=makeState(id);return true;
    },
    startFrontier: (contractOptions={}) => api.selectStage('frontier',contractOptions),
    // ---- Castle Builder ----
    startCastle(castleStart={}) {castleOptions={...castleStart};state=makeState('castle');return true;},
    saveCastle: () => castle.serializeCastle(state),
    loadCastle(text) {
      try {state=castle.deserializeCastle(text);return {ok:true};}
      catch(error) {return {ok:false,reason:error.message};}
    },
    // Settlement economy (Castle Builder preparation). stepSettlement advances
    // sim seconds; when the siege deadline arrives the siege starts itself.
    stepSettlement(seconds) {
      if(!inCastle()) return false;
      const r=castle.stepSettlement(state,seconds);
      if(r.siegeDue&&state.phase==='prep') {api.startSiege();return 'siege';}
      return state.phase;
    },
    settlementSummary: () => inCastle()?castle.settlementSummary(state):null,
    setJobPriority: (category,level) => inCastle()&&castle.setJobPriority(state,category,level),
    setSettlementSpeed: speed => inCastle()&&castle.setSettlementSpeed(state,speed),
    cancelProject: id => inCastle()?castleEconomy.cancelProject(state,id):{ok:false,reason:'No castle'},
    materialCost: tool => castle.materialCost(tool),
    recruitableVillagers: () => inCastle()?castle.recruitableVillagers(state):0,
    recruit: () => castle.recruit(state),
    recruitCost: () => inCastle()?castle.recruitCost(state):0,
    garrisonCapacity: () => castle.garrisonCapacity(state),
    foodBalance: () => castle.foodBalance(state),
    housing: () => castle.housing(state),
    castleWarnings: () => inCastle()?castle.castleWarnings(state):[],
    setSupplyPriority: mode => inCastle()&&castle.setPriority(state,mode),
    supplyRoutes: id => inCastle()?supplyRoutes(state,id):null,
    adjacencyBonuses: building => inCastle()?adjacencyBonuses(state,building):[],
    requestRepair: (x,y) => requestRepair(state,x,y),
    activateOil: id => activateOil(state,id),
    activateMurderHoles: id => activateMurderHoles(state,id),
    oilStatus: id => oilStatus(state,state.structures.find(s=>s.id===id)),
    murderHoleStatus: id => murderHoleStatus(state,state.structures.find(s=>s.id===id)),
    bestDevice: kind => bestDevice(state,kind),
    rallyKeep: () => rallyKeep(state),
    rallyStatus: () => rallyStatus(state),
    spendCastleSkill: skill => castle.spendSkill(state,skill),
    castleSiege: (index=state.siegeIndex) => castleSiege(index,!!state.castle?.economy),
    frontierSession: () => frontierSession,
    returnToTitle() { state=makeState('canyon');state.phase='title';return true; },
    respondToRequest: (id,choice) => respondToRequest(state,id,choice),
    requestGuards: (postId,count) => requestGuards(state,postId,count),
    guardPosts: () => state.stageId==='frontier'?guardPosts(state):[],
    advancedScoutingStatus: () => advancedScoutingStatus(state),
    purchaseAdvancedScouting: () => purchaseAdvancedScouting(state),
    placeEmergency: (type,x,y) => placeEmergency(state,type,x,y),
    emergencyRepair: (x,y) => startEmergencyRepair(state,x,y),
    previewEmergencyRepair: (x,y) => emergencyRepairCheck(state,x,y),
    releaseGolem: id => releaseGolem(state,id),
    setGolemMode: (id,mode) => setGolemMode(state,id,mode),
    cancelEmergencyRepair: (x,y) => cancelEmergencyRepair(state,x,y),
    openBriefing() {
      if(!state.contract) return false;
      state.contract.briefingOpen=true;state.briefing=state.contract.briefing;return true;
    },
    dismissBriefing() {
      if(!state.contract) return false;
      state.contract.briefingOpen=false;state.briefing=null;return true;
    },
    openJournal() { if(!state.contract) return false;state.journalOpen=true;return true; },
    closeJournal() { state.journalOpen=false;return true; },
    place: (type, x, y, options) => inCastle()&&state.phase==='prep'?castle.placeFor(state, type, x, y, options):build.place(state, type, x, y, options),
    toggleLink: (sensorId,deviceId) => mechanisms.toggleLink(state,sensorId,deviceId),
    cycleSensorDelay: id => mechanisms.cycleSensorDelay(state,id),
    rotateLauncher: id => mechanisms.rotateLauncher(state,id),
    mechanismWarnings: () => mechanisms.mechanismWarnings(state),
    placeLine: (type, x0, y0, x1, y1) => inCastle()&&state.phase==='prep'?castle.lineFor(state,type,x0,y0,x1,y1)??build.placeLine(state, type, x0, y0, x1, y1):build.placeLine(state, type, x0, y0, x1, y1),
    demolish: (x, y) => inCastle()?castle.demolishFor(state,x,y):build.demolish(state, x, y),
    repair: (x, y) => inCastle()?castle.repairFor(state,x,y):build.repair(state, x, y),
    repairAll: () => inCastle()?castle.repairAllFor(state):build.repairAll(state),
    repairCost: () => inCastle()?castle.repairAllCost(state):state.structures.reduce((sum, s) => sum + build.repairCost(s), 0),
    repairPrice: (x,y) => castle.repairPrice(state.structures.find(s=>x>=s.x&&y>=s.y&&x<s.x+s.w&&y<s.y+s.h)),
    preview: (type, x, y) => inCastle()&&state.phase==='prep'?castle.placementFor(state, type, x, y):build.placement(state, type, x, y),
    previewLine: (type, x0, y0, x1, y1) => inCastle()&&state.phase==='prep'?castle.lineFor(state,type,x0,y0,x1,y1,true)??build.previewLine(state, type, x0, y0, x1, y1):build.previewLine(state, type, x0, y0, x1, y1),
    capacity: () => build.capacity(state),
    price: type => build.price(state, type),
    readiness: () => build.readiness(state),
    blockedRoadTiles: () => build.blockedRoadTiles(state),
    canStart: () => build.canStart(state),
    startSiege() {
      const check = build.canStart(state);
      if (state.phase !== 'prep' || !check.ok) return { ok: false, reason: check.reason || 'Preparation only' };
      state.snapshot = structuredClone(state);
      state.growthReport=null;state.growthHighlight=null;state.scoutReport=null;
      if(state.contract) {state.briefing=null;state.contract.briefingOpen=false;state.journalOpen=false;}
      if(state.castle) castle.beginCastleSiege(state);
      else createSiegeState(state);
      return { ok: true };
    },
    triggerPendulum: () => triggerPendulum(state),
    setSpeed(n) {
      if (![0, 1, 2, 4].includes(n)) return false;
      state.speed = n;
      return true;
    },
    tick() { step(); },
    advancePrep(dt) {
      if(state.phase!=='prep'||state.growthReport||!Number.isFinite(dt)||dt<0) return false;
      state.prepTime+=dt;
      if(state.growthHighlight&&state.prepTime>=state.growthHighlight.until) state.growthHighlight=null;
      return true;
    },
    dismissGrowthReport() {
      if(!state.growthReport) return false;
      state.growthReport=null;
      return true;
    },
    openScoutReport() {
      if(state.phase!=='prep') return false;
      if(state.castle) {state.scoutReport={siegeIndex:state.siegeIndex,bullets:[...castleSiege(state.siegeIndex,!!state.castle?.economy).scoutReport]};return true;}
      state.scoutReport=scoutingReport(state);
      return true;
    },
    dismissScoutReport() {
      if(state.phase!=='prep'||!state.scoutReport) return false;
      state.scoutReport=null;
      return true;
    },
    stepSeconds(seconds) {
      if (!Number.isFinite(seconds) || seconds < 0) return false;
      const ticks = Math.round(seconds / SIM_DT);
      for (let i = 0; i < ticks && state.phase === 'siege'; i++) step();
      return state.phase;
    },
    retrySiege() {
      if (!state.snapshot || state.campaign.rewardedSieges.includes(state.siegeIndex)) return false;
      state = structuredClone(state.snapshot);
      return true;
    },
    continueCampaign() {
      if(state.castle) return castle.continueCastle(state);
      if(state.contract) {
        if(state.phase!=='victory'||!state.results) return false;
        state.phase='complete';return true;
      }
      const index=state.siegeIndex;
      if(state.phase!=='victory'||state.campaign.rewardedSieges.includes(index)||!state.results) return false;
      const result=structuredClone(state.results);
      state.gold+=result.payout;
      state.campaign.rewardedSieges.push(index);
      state.campaign.history.push(result);
      for(const key of Object.keys(state.campaign.totals)) state.campaign.totals[key]+=result[key];
      delete state.snapshot;
      if(index===CONFIG.campaignSieges) {
        state.golems=[];
        state.phase='complete';state.campaign.complete=true;
        return true;
      }
      state.siegeIndex++;
      state.prepGold=state.gold;
      state.phase='prep';
      state.time=0;state.tick=0;state.speed=1;
      state.prepTime=0;
      state.enemies=[];state.golems=[];state.arrows=[];state.explosions=[];
      mechanisms.resetMechanisms(state);
      state.schedule=[];state.spawnIndex=0;
      delete state.results;
      // Tower attack timers are battle-local; damage, rubble, and markers persist.
      for(const s of state.structures) {delete s.shotCooldown;}
      growSettlement(state,result.tier);
      api.openScoutReport();
      return true;
    },
    restartCampaign() {
      const id=stageFor(state).id;
      if(id==='frontier') frontierSession++;
      state=makeState(id);return true;
    },
    phase: () => state.phase,
  };
  api.zombie=zombieApi(()=>state,next=>{state=next;},()=>api.returnToTitle());
  // Existing entry points remain useful to headless callers in every mode.
  // Zombie actions never enter Frontier/Castle pipelines.
  const zombieAliases={place:'place',placeLine:'placeLine',demolish:'demolish',repair:'repair',repairPrice:'repairPrice',
    preview:'preview',previewLine:'previewLine',price:'price',readiness:'readiness',canStart:'readiness',
    startSiege:'startSiege',setSpeed:'setSpeed',stepSeconds:'step',retrySiege:'retry',continueCampaign:'continue',recruit:'recruit'};
  for(const [name,zombieName] of Object.entries(zombieAliases)) {
    const original=api[name];api[name]=(...args)=>state.stageId==='zombie'?api.zombie[zombieName](...args):original(...args);
  }
  api.saveZombie=()=>api.zombie.saveZombie();
  api.loadZombie=text=>api.zombie.loadZombie(text);
  return { get state() { return state; }, api };
}
