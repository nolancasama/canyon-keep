import { CONFIG } from '../../config.js';
import { emit, structureAt } from '../grid.js';
import { damageEnemy } from '../enemies.js';
import { deviceCooldown } from '../frontier/skills.js';
import { militaryUnits } from '../frontier/npcs.js';
import { ensureStock } from './logistics.js';

const alive=s=>s&&!s.destroyed&&s.hp>0;
const living=e=>e.hp>0&&!e.dead;
const center=s=>({x:s.x+s.w/2,y:s.y+s.h/2});
const fail=reason=>({ok:false,reason});
const WALLISH=s=>alive(s)&&CONFIG.structures[s.type]?.family==='wall'&&s.type!=='gate';

// A gate is a fortified passage when wall pieces flank it on opposite sides.
export function fortifiedPassage(state,gate) {
  const at=(dx,dy)=>WALLISH(structureAt(state,gate.x+dx,gate.y+dy));
  return at(-1,0)&&at(1,0)||at(0,-1)&&at(0,1);
}

export function murderHolePlacement(state,x,y) {
  const rules=CONFIG.castle.murderHoles,gate=structureAt(state,x,y);
  if(state.phase!=='prep') return {...fail('Murder holes are built during preparation'),cost:rules.cost};
  if(gate?.type!=='gate') return {...fail('Choose a gate to fit murder holes'),cost:rules.cost};
  if(gate.murderHoles) return {...fail('This gate already has murder holes'),cost:rules.cost};
  if(!fortifiedPassage(state,gate)) return {...fail('The gate must be flanked by walls on both sides'),cost:rules.cost};
  if(state.gold<rules.cost) return {...fail('Not enough gold'),cost:rules.cost};
  return {ok:true,valid:true,reason:'',cost:rules.cost,gate};
}

export function installMurderHoles(state,x,y) {
  const check=murderHolePlacement(state,x,y);
  if(!check.ok) return check;
  const gate=check.gate,rules=CONFIG.castle.murderHoles;
  state.gold-=rules.cost;
  gate.murderHoles=true;gate.maxHp+=rules.hp;gate.hp+=rules.hp;gate.paidCost=(gate.paidCost??gate.cost)+rules.cost;
  gate.holeCooldown=0;ensureStock(gate);gate.stock.ammo=CONFIG.castle.supplies.gate.ammo;
  emit(state,'build',{structureId:gate.id,typeOfStructure:'murderholes',x,y});
  return {ok:true,valid:true,reason:'',cost:rules.cost,structure:gate};
}

const inPassage=(gate,enemy)=>Math.hypot(enemy.x-(gate.x+.5),enemy.y-(gate.y+.5))<=CONFIG.castle.murderHoles.radius;

export function murderHoleStatus(state,gate) {
  const rules=CONFIG.castle.murderHoles;
  if(!alive(gate)||!gate.murderHoles) return {ready:false,reason:'No murder holes'};
  if(state.phase!=='siege') return {ready:false,reason:'Battle only'};
  if((gate.holeCooldown??0)>0) return {ready:false,reason:`Reloading ${gate.holeCooldown.toFixed(1)} s`};
  if((gate.stock?.ammo??0)<rules.ammo) return {ready:false,reason:'Out of stones and arrows — needs a porter'};
  const targets=state.enemies.filter(e=>living(e)&&inPassage(gate,e)).length;
  return {ready:true,targets,reason:targets?`${targets} beneath`:'No enemy in the passage'};
}

export function activateMurderHoles(state,id) {
  const gate=state.structures.find(s=>s.id===id),status=murderHoleStatus(state,gate);
  if(!status.ready) return fail(status.reason);
  const rules=CONFIG.castle.murderHoles;
  const hits=state.enemies.filter(e=>living(e)&&inPassage(gate,e));
  gate.stock.ammo-=rules.ammo;gate.holeCooldown=deviceCooldown(state,rules.cooldown);
  for(const enemy of hits) damageEnemy(state,enemy,rules.damage);
  emit(state,'murderHoles',{structureId:gate.id,x:gate.x+.5,y:gate.y+.5,hits:hits.length});
  return {ok:true,hits:hits.length};
}

const underOil=(station,enemy)=>Math.hypot(enemy.x-(station.x+.5),enemy.y-(station.y+.5))<=CONFIG.castle.oil.radius;

export function oilStatus(state,station) {
  const rules=CONFIG.castle.oil;
  if(!alive(station)||station.type!=='oil') return {ready:false,reason:'Not an oil station'};
  if(state.phase!=='siege') return {ready:false,reason:'Battle only'};
  const charges=Math.floor((station.stock?.ammo??0)/rules.ammoPerCharge);
  if((station.oilPour??0)>0) return {ready:false,charges,reason:'Pouring'};
  if((station.oilCooldown??0)>0) return {ready:false,charges,reason:`Reheating ${station.oilCooldown.toFixed(1)} s`};
  if(charges<1) return {ready:false,charges,reason:'Cauldron empty — needs a porter'};
  const targets=state.enemies.filter(e=>living(e)&&underOil(station,e)).length;
  if(!targets) return {ready:false,charges,targets,reason:'No enemy beneath the wall'};
  return {ready:true,charges,targets,reason:`${targets} beneath`};
}

export function activateOil(state,id) {
  const station=state.structures.find(s=>s.id===id),status=oilStatus(state,station);
  if(!status.ready) return fail(status.reason);
  const rules=CONFIG.castle.oil;
  station.stock.ammo-=rules.ammoPerCharge;station.oilPour=rules.pour;station.oilCooldown=deviceCooldown(state,rules.cooldown);
  emit(state,'oilPour',{structureId:station.id,x:station.x+.5,y:station.y+.5,radius:rules.radius});
  return {ok:true,targets:status.targets};
}

// The ready device covering the most enemies, for one-click battle buttons.
export function bestDevice(state,kind) {
  const list=state.structures.filter(s=>kind==='oil'?s.type==='oil':s.type==='gate'&&s.murderHoles)
    .map(s=>({s,status:kind==='oil'?oilStatus(state,s):murderHoleStatus(state,s)}))
    .filter(e=>e.status.ready&&e.status.targets>0).sort((a,b)=>b.status.targets-a.status.targets||String(a.s.id).localeCompare(String(b.s.id)));
  return list[0]?.s??null;
}

export function rallyStatus(state) {
  const rules=CONFIG.castle.rally,rally=state.castle?.rally;
  if(!rally||state.phase!=='siege') return {ready:false,reason:'Battle only'};
  if(rally.used) return {ready:false,reason:rally.active?`Rallied · ${rally.remaining.toFixed(0)} s`:'Already used this siege'};
  const keep=state.structures.find(s=>s.type==='keep'&&alive(s));
  if(!keep) return {ready:false,reason:'The keep has fallen'};
  const c=center(keep);
  const near=state.enemies.some(e=>living(e)&&Math.hypot(e.x-c.x,e.y-c.y)<=rules.threatRadius);
  if(!near&&keep.hp>keep.maxHp*rules.keepFraction) return {ready:false,reason:'Available when the inner castle is threatened'};
  return {ready:true,reason:'Sound the horn'};
}

export function rallyKeep(state) {
  const status=rallyStatus(state);
  if(!status.ready) return fail(status.reason);
  const rules=CONFIG.castle.rally,keep=state.structures.find(s=>s.type==='keep'&&alive(s)),c=center(keep);
  state.castle.rally={used:true,active:true,remaining:rules.duration,x:c.x,y:c.y};
  const ring=[];
  for(let x=keep.x-1;x<=keep.x+keep.w;x++) for(let y=keep.y-1;y<=keep.y+keep.h;y++) {
    if(x>=keep.x&&x<keep.x+keep.w&&y>=keep.y&&y<keep.y+keep.h) continue;
    if(!structureAt(state,x,y)) ring.push({x:x+.5,y:y+.5});
  }
  let slot=0;
  for(const unit of militaryUnits(state)) {
    if(unit.hp<=0) continue;
    const footman=unit.type==='guard';
    if(!footman&&Math.hypot(unit.x-c.x,unit.y-c.y)>rules.radius) continue;
    unit.rallied=true;unit.retreating=false;
    // Footmen regroup on the keep's perimeter: the last defensive position.
    if(footman&&ring.length) {const p=ring[slot++%ring.length];unit.postX=p.x;unit.postY=p.y;unit.path=undefined;unit.pathGoal=null;}
  }
  emit(state,'rally',{x:c.x,y:c.y,radius:rules.radius});
  return {ok:true};
}

export function stepDefenses(state,dt) {
  const oil=CONFIG.castle.oil;
  for(const s of state.structures) {
    if(s.holeCooldown>0) s.holeCooldown=Math.max(0,s.holeCooldown-dt);
    if(s.oilCooldown>0) s.oilCooldown=Math.max(0,s.oilCooldown-dt);
    if(s.oilPour>0) {
      s.oilPour=Math.max(0,s.oilPour-dt);
      // The scalding oil lands when the pour animation finishes.
      if(s.oilPour===0&&alive(s)) {
        const hits=state.enemies.filter(e=>living(e)&&underOil(s,e));
        for(const e of hits) {e.burn=oil.burnDuration;e.burnSlow=oil.burnDuration;damageEnemy(state,e,oil.damage);}
        emit(state,'oilSplash',{structureId:s.id,x:s.x+.5,y:s.y+.5,radius:oil.radius,hits:hits.length});
      }
    }
  }
  for(const e of state.enemies) if(living(e)&&e.burn>0) {
    const step=Math.min(dt,e.burn);e.burn-=step;e.burnSlow=Math.max(0,(e.burnSlow??0)-dt);
    damageEnemy(state,e,oil.burn*step);
  }
  const rally=state.castle.rally;
  if(rally?.active) {
    rally.remaining=Math.max(0,rally.remaining-dt);
    if(rally.remaining===0) {rally.active=false;emit(state,'rallyEnd',{x:rally.x,y:rally.y});}
  }
}
