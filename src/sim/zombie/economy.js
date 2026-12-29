import { CONFIG } from '../../config.js';
import { buildings, buildingPieces, standing } from './buildings.js';
import { logistics, buildingAccess } from './logistics.js';
import { doorNodes } from './graph.js';
import { fertileFootprint } from './terrain.js';
import { settlementFunctions } from './clearance.js';

const E=()=>CONFIG.zombie.economy;
export const population=state=>state.zombie.archers.filter(a=>a.hp>0).length+state.zombie.reserve.filter(a=>a.hp>0).length+state.zombie.civilians.filter(c=>c.alive!==false).length;
export const militaryPopulation=state=>state.zombie.archers.filter(a=>a.hp>0).length+state.zombie.reserve.filter(a=>a.hp>0).length;
export const civilianPopulation=state=>state.zombie.civilians.filter(c=>c.alive!==false).length;
export function houseHousing(state,house) {
  if(!standing(house)) return 0;
  const capacity=buildingAccess(state,buildingPieces(state,house))[0]?.access.housing??0;
  return house.hp/house.maxHp<CONFIG.zombie.condition.houseHalfBelow?Math.floor(capacity/2):capacity;
}
export function housing(state) {
  const hq=state.zombie.hq;
  const base=hq ? hq.established ? hq.housing : CONFIG.zombie.survival.city.hq.shop.housing : E().keepCivilianHousing;
  return base+(hq?settlementFunctions(state).housing:0)+state.zombie.legacyHousing+buildings(state,'house').reduce((n,s)=>n+houseHousing(state,s),0);
}
export function stockCapacity(state) {
  const hq=state.zombie.hq;
  if(!hq) return Infinity;
  const base=hq.established ? hq.storage : state.zombie.candidates[0].w * state.zombie.candidates[0].h * CONFIG.zombie.survival.city.hq.shop.storage;
  return base+settlementFunctions(state).storage;
}

export function foodStores(state) {
  return logistics(state).stores.map(store=>({...store,
    holder:store.id==='keep'?state.zombie.keep:state.zombie.structures.find(s=>s.building===store.id&&s.food!==undefined),
    capacity:store.id==='keep' ? (state.zombie.hq ? stockCapacity(state)-state.salvage : E().keepCapacity) : E().granaryCapacity}));
}
export const totalFood=state=>foodStores(state).reduce((n,s)=>n+s.holder.food,0);
export function spendFood(state,amount) {
  if(!Number.isFinite(amount)||amount<0) return false;
  if(state.zombie.debug?.unlimitedFood??state.zombie.debug?.unlimitedSalvage) return true;
  const stores=foodStores(state);
  if(stores.reduce((n,s)=>n+s.holder.food,0)<amount) return false;
  const door=doorNodes(state).ground;
  stores.sort((a,b)=>(a.id==='keep')-(b.id==='keep')||a.dist[door]-b.dist[door]||a.id-b.id);
  for(const s of stores) {const used=Math.min(amount,s.holder.food);s.holder.food-=used;amount-=used;}
  return true;
}
export function recruitmentCheck(state,count,kind,salvageCost,cap=housing(state)) {
  if(state.zombie.hq) {
    if(kind==='survivor') return {ok:false,reason:'Find survivors in the city'};
    if(state.zombie.civilians.filter(c=>c.alive!==false && c.job==='idle' && !c.order).length<count) return {ok:false,reason:'Not enough idle civilians'};
    if(state.salvage<salvageCost) return {ok:false,reason:'Not enough salvage'};
    return {ok:true,food:0};
  }
  if(kind==='survivor' ? civilianPopulation(state)+count>housing(state) : militaryPopulation(state)+count>cap)
    return {ok:false,reason:kind==='survivor'?'Housing capacity reached':state.zombie.keep.level===5?'Military capacity reached':'Military capacity reached - upgrade the keep'};
  if(state.salvage<salvageCost) return {ok:false,reason:'Not enough salvage'};
  const food=count*E().foodCosts[kind];
  if(!(state.zombie.debug?.unlimitedFood??state.zombie.debug?.unlimitedSalvage)&&totalFood(state)<food) return {ok:false,reason:'Not enough food'};
  return {ok:true,food};
}
// Projection uses virtual store balances and never changes crop, stores or guards.
export function projectedHarvest(state) {
  const stores=foodStores(state),balances=new Map(stores.map(s=>[s.id,s.holder.food]));
  let harvest=0,waste=0;
  const farms=[];
  for(const farm of buildings(state,'farm')) {
    if(!standing(farm)) continue;
    const pieces=buildingPieces(state,farm),routes=buildingAccess(state,pieces);
    const workers=state.zombie.civilians.filter(c=>c.alive!==false&&c.job==='farm'&&c.site===farm.building).length;
    const crop=pieces.reduce((sum,s)=>sum+s.crop,0)/pieces.length;
    const fertile=fertileFootprint(state,pieces);
    const yieldFood=Math.floor(E().baseYield*crop*Math.min(1,workers/E().workersPerFarm)*(routes[0]?.access.factor??0)*(fertile?1+CONFIG.zombie.fertile.bonus:1));
    let left=yieldFood;
    for(const {store} of routes) {
      const entry=stores.find(s=>s.id===store.id),room=entry.capacity-balances.get(store.id),put=Math.min(room,left);
      balances.set(store.id,balances.get(store.id)+put);left-=put;
    }
    harvest+=yieldFood;waste+=left;farms.push({building:farm.building,harvest:yieldFood,waste:left,fertile});
  }
  return {harvest,waste,stored:harvest-waste,farms,stores:[...balances].map(([id,food])=>({id,food}))};
}
export function harvest(state) {
  if(state.phase!=='live'||state.zombie.harvested>=state.siegeIndex) return {harvest:0,waste:0,stored:0};
  const result=projectedHarvest(state);
  for(const store of result.stores) foodStores(state).find(s=>s.id===store.id).holder.food=store.food;
  state.zombie.harvested=state.siegeIndex;
  return result;
}
export function initializeEconomy(state,{legacy=false}={}) {
  const z=state.zombie;
  z.keep.food=E().startingFood;
  z.legacyHousing=legacy?Math.max(0,E().legacyCap+E().legacyGrowth*z.survived+E().startingCivilians-E().keepCivilianHousing):0;
  z.harvested=z.survived;
  z.farmTargets={};
  z.civilians=Array.from({length:E().startingCivilians},()=>({id:state.nextId++,job:'idle',site:null,home:'keep'}));
}
export function validateEconomy(state,ids) {
  const z=state.zombie,integer=n=>Number.isSafeInteger(n)&&n>=0;
  if(!Number.isFinite(z.keep.food)||z.keep.food<0||z.keep.food>(z.hq?stockCapacity(state)-state.salvage:E().keepCapacity)||!integer(z.legacyHousing)||
    !integer(z.harvested)||z.harvested>z.survived||!Array.isArray(z.civilians)) throw new Error('Invalid settlement economy');
  const groups=new Map();
  for(const s of z.structures) if(!['house','farm','granary','salvagebuilding'].includes(s.type)&&s.building!==undefined) throw new Error('Invalid building identifier');
  // Salvage-site buildings (SPEC §16.32) are validated with their site; their
  // group identifiers still share the saved identifier space.
  const salvageGroups=new Set(z.structures.filter(s=>s.type==='salvagebuilding').map(s=>s.building));
  for(const id of salvageGroups) {if(!integer(id)||id===0||ids.has(id)) throw new Error('Invalid building');ids.add(id);}
  for(const s of z.structures) if(['house','farm','granary'].includes(s.type)) {
    if(!integer(s.building)||s.building===0||ids.has(s.building)||typeof s.destroyed!=='boolean'||s.destroyed!==(s.hp===0)||s.rubble) throw new Error('Invalid building');
    const group=groups.get(s.building)??[];group.push(s);groups.set(s.building,group);
  }
  for(const [id,pieces] of groups) {
    const size=pieces[0].type==='farm'&&pieces.length===E().farmSize**2?E().farmSize:2;
    if(pieces.length!==size**2||pieces.some(s=>s.type!==pieces[0].type||s.hp!==pieces[0].hp||s.destroyed!==pieces[0].destroyed)||
      Math.max(...pieces.map(s=>s.x))-Math.min(...pieces.map(s=>s.x))!==size-1||Math.max(...pieces.map(s=>s.y))-Math.min(...pieces.map(s=>s.y))!==size-1) throw new Error('Invalid building footprint');
    if(pieces[0].type==='farm'&&pieces.some(s=>!Number.isFinite(s.crop)||s.crop<0||s.crop>1)||
      pieces[0].type==='granary'&&(pieces.filter(s=>s.food!==undefined).length!==1||pieces.some(s=>s.food!==undefined&&(!Number.isFinite(s.food)||s.food<0||s.food>E().granaryCapacity||s.destroyed&&s.food!==0)))||
      pieces[0].type==='house'&&(pieces.filter(s=>s.ladder===true).length!==1||pieces.some(s=>typeof s.ladder!=='boolean'||s.ladder&&!['n','e','s','w'].includes(s.dir)))) throw new Error('Invalid building contents');
    if(pieces[0].type==='farm'&&pieces.every(s=>s.crop===0)!==pieces[0].destroyed) throw new Error('Invalid farm condition');
    if(pieces[0].type==='house') {
      const ladder=pieces.find(s=>s.ladder),step={n:[0,-1],e:[1,0],s:[0,1],w:[-1,0]}[ladder.dir];
      if(pieces.some(s=>s.x===ladder.x+step[0]&&s.y===ladder.y+step[1])) throw new Error('Invalid house ladder');
    }
    ids.add(id);
  }
  if(!Object.hasOwn(z,'farmTargets')) z.farmTargets={};
  if(!z.farmTargets||typeof z.farmTargets!=='object'||Object.getPrototypeOf(z.farmTargets)!==Object.prototype||Object.entries(z.farmTargets).some(([key,value])=>
    !/^[1-9]\d*$/.test(key)||String(Number(key))!==key||groups.get(Number(key))?.[0].type!=='farm'||!Number.isSafeInteger(value)||value<0||value>E().workersPerFarm)) throw new Error('Invalid farm targets');
  for(const c of z.civilians) {
    if(!integer(c.id)||c.id===0||ids.has(c.id)||!['farm','idle','clear','salvage','builder'].includes(c.job)||
      !(c.home==='keep'||groups.get(c.home)?.[0].type==='house')||
      !(c.job==='farm'?groups.get(c.site)?.[0].type==='farm':c.job==='salvage'?(z.sites??[]).some(s=>s.id===c.site):c.site===null)||c.alive!==undefined&&typeof c.alive!=='boolean') throw new Error('Invalid civilian');
    ids.add(c.id);
  }
}
