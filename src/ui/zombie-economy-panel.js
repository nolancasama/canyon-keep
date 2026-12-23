import { CONFIG } from '../config.js';
import { buildings, buildingPieces, standing } from '../sim/zombie/buildings.js';
import { foodStores, population, housing, houseHousing } from '../sim/zombie/economy.js';
import { scentAt, scentLevel } from '../sim/zombie/scent.js';
import { buildingAccess } from '../sim/zombie/logistics.js';
import { fromKeep, N, W } from '../sim/zombie/graph.js';
import { salvageSiteStatus, workCommute } from './zombie-work-status.js';

const names={wall:'Steel Wall',highwall:'Concrete Wall',halfwall:'Pallet Barricade',ditch:'Trench',stairs:'Stairs',highstairs:'High Stairs',walkway:'Walkway',walkwaystairs:'Walkway Stair',gate:'Gate',highgate:'High Gate',bridge:'Flying Bridge',drawbridge:'Drawbridge',connector:'Scuttle Connector',highconnector:'High Scuttle Connector',charge:'Explosive Charge',farm:'Farm',house:'House',granary:'Granary'};
const esc=v=>String(v).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const number=v=>Number.isFinite(v)?Math.round(v*10)/10:'unreachable';
const button=(action,label,value='',extra='')=>`<button data-action="${action}" data-value="${value}" ${extra}>${label}</button>`;
const set=(el,markup)=>{if(el&&el._html!==markup){const active=el.contains?.(document.activeElement)?document.activeElement:null,key=active?.dataset,label=active?.getAttribute?.('aria-label');el._html=markup;el.innerHTML=markup;if(key?.action){const next=el.querySelector(`[data-action="${key.action}"][data-value="${key.value}"]`)??(label?el.querySelector(`[data-action="${key.action}"][aria-label="${label}"]`):null);next?.focus({preventScroll:true});}}};
const tier=a=>!a?'No food access':a.distance>16?'Distant supply':a.distance>8?'Reduced supply':'Full supply';
// Player-facing building names count buildings of a type (Farm 1, Farm 2), never internal ids.
let labelState=null;
const label=(type,id)=>{const i=labelState?buildings(labelState,type).findIndex(b=>b.building===id):-1;return i<0?names[type]:`${names[type]} ${i+1}`;};
const storeName=id=>id==='keep'?'Keep':label('granary',id);

export function preparationEconomyKey(s){
  const z=s.zombie;
  return JSON.stringify([s.phase,s.siegeIndex,s.salvage,z.structureRevision,z.rubbleRevision,z.rampRevision,z.clearCrew,z.builderCrew,(z.blueprints??[]).map(b=>[b.id,b.status,Math.round(b.progress*20),b.priority]),z.clearance,z.sites,z.farmTargets,z.keep.food,z.structures.filter(p=>p.building||p.mode).map(p=>[p.id,p.hp,p.food,p.crop,p.mode,p.burning]),z.civilians.map(c=>[c.id,c.job,c.site,c.home,c.alive]),z.archers.filter(a=>a.hp>0).length,z.reserve.filter(a=>a.hp>0).length]);
}

// All expensive read models are keyed by economic inputs. No forecast or route
// query runs from the renderer's frame loop.
export class EconomyPanel {
  constructor(ui){
    this.ui=ui;this.view='build';this.logisticsVisible=false;this.resource=null;this.routes=[];this.commutes=this.routes;
    this.el=document.getElementById('zombie-economy');this.popover=document.getElementById('zombie-resource-details');
  }
  get state(){labelState=this.ui.state;return labelState;}
  sync(){
    const s=this.state,z=s.zombie;
    const prep=s.phase==='live';
    const key=prep?preparationEconomyKey(s):JSON.stringify([s.phase,z.structureRevision,z.rubbleRevision,z.rampRevision,z.clearCrew,z.builderCrew,(z.blueprints??[]).map(b=>[b.id,b.status,Math.round(b.progress*20),b.priority]),z.sites,z.keep.food,z.structures.filter(p=>p.type==='granary'&&p.food!==undefined).map(p=>[p.building,p.hp,p.food]),z.civilians.map(c=>[c.id,c.job,c.site,c.home,c.alive,c.sheltered,c.work?.state])]);
    if(this.stateRef===s&&this.key===key)return;
    this.stateRef=s;this.key=key;this.previewKey=null;
    this.workers=this.ui.api.workerCounts();
    this.siteStatuses=new Map(z.sites.filter(site=>site.discovered).map(site=>[site.id,salvageSiteStatus(s,site)]));
    if(prep){
      this.stores=foodStores(s);this.food=this.stores.reduce((n,store)=>n+store.holder.food,0);this.population=population(s);this.housing=housing(s);this.workers=this.ui.api.workerCounts();
      this.harvest=this.ui.api.projectedHarvest();
      const people=new Map(z.civilians.map(c=>[c.id,c]));
      this.routes=this.ui.api.commuteRoutes().map(line=>['clear','salvage'].includes(people.get(line.id)?.job)?workCommute(s,people.get(line.id)):line);this.commutes=this.routes;this.evacuation=this.ui.api.evacuationForecast();
    }else{
      this.stores=[{id:'keep',holder:z.keep,capacity:CONFIG.zombie.economy.keepCapacity},...z.structures.filter(p=>p.type==='granary'&&p.food!==undefined&&standing(p)).map(p=>({id:p.building,holder:p,capacity:CONFIG.zombie.economy.granaryCapacity}))];
      this.food=this.stores.reduce((n,store)=>n+store.holder.food,0);
      this.civilianStatus={sheltered:z.civilians.filter(c=>c.alive!==false&&c.sheltered).length,atRisk:z.civilians.filter(c=>c.alive!==false&&!c.sheltered).length,lost:z.civilians.filter(c=>c.alive===false).length};
    }
  }
  action(action,value){
    const ui=this.ui,api=ui.api;
    if(action==='resource'){this.resource=this.resource===value?null:value;ui.refresh();return true;}
    if(action==='closeResource'){this.resource=null;ui.refresh();return true;}
    if(action==='economyOverlay'){this[`${value}Visible`]=!this[`${value}Visible`];ui.refresh();return true;}
    if(action==='inspectSite'){
      const site=this.state.zombie.sites.find(s=>s.id===Number(value)&&s.discovered);if(!site)return true;
      ui.selectedSiteId=site.id;ui.selectedStructureId=null;ui.selectedIds.clear();ui.reserveSelection.clear();ui.setSideTab('economy',false);ui.refresh();return true;
    }
    if(this.state.phase!=='live')return false;
    let r;
    switch(action){
      case 'prepView':this.view=value;break;
      case 'workers':{const [job,site,count]=value.split(':');r=api.assignWorkers(job,Number(count),site==='keep'?'keep':Number(site));break;}
      case 'clearCrew':{const count=Number(value),reason=this.clearIncreaseReason();r=count>this.state.zombie.clearCrew&&reason?{ok:false,reason}:api.setClearCrew(count);break;}
      case 'siteTarget':{const [id,count]=value.split(':').map(Number),site=this.state.zombie.sites.find(s=>s.id===id),reason=site&&this.siteIncreaseReason(site);r=!site?{ok:false,reason:'Choose a discovered site'}:count>site.target&&reason?{ok:false,reason}:api.setSiteTarget(id,count);break;}
      case 'builderCrew':r=api.setBuilderCrew(Number(value));break;
      case 'blueprintPriority':{const bp=(this.state.zombie.blueprints??[]).find(b=>b.id===Number(value));r=api.setBlueprintPriority(Number(value),!bp?.priority);break;}
      case 'cancelBlueprint':r=api.cancelBlueprint(Number(value));break;
      case 'survivor':r=api.takeInSurvivor();break;
      default:return false;
    }
    if(r){ui.handleResult(r);if(r.ok)ui.save();}ui.refresh();return true;
  }
  chips(){
    const z=this.state.zombie;
    return [['salvage','Salvage',z.debug?.unlimitedSalvage?'∞':Math.floor(this.state.salvage),'Construction, repairs and recruitment'],['food','Food',`${this.food}/${this.stores.reduce((n,s)=>n+s.capacity,0)}`,'Food stores, harvest forecast and projected waste'],['population','Civilian housing',`${this.workers.total}/${this.housing}`,'Housing for civilians']].map(([id,label,value,hint])=>button('resource',`<span>${label}</span><strong>${value}</strong>`,id,`class="resource" title="${hint}" aria-expanded="${this.resource===id}" aria-controls="zombie-resource-details"`)).join('');
  }
  renderPopover(){
    if(!this.popover)return;
    if(this.state.phase!=='live'){this.popover.hidden=true;return;}
    const s=this.state,z=s.zombie,w=this.workers;
    let content='';
    if(this.resource==='salvage')content=`${Math.floor(s.salvage)} salvage available for construction, repairs and recruitment.`;
    if(this.resource==='food')content=`${this.stores.map(t=>`${storeName(t.id)}: ${t.holder.food}/${t.capacity}`).join('<br>')}<p>Expected next harvest: ${this.harvest.harvest}</p>${this.harvest.farms.map(f=>`<p>${label("farm",f.building)}: ${f.harvest} food (${f.waste} waste)</p>`).join('')}<p>Projected waste: ${this.harvest.waste}</p>`;
    if(this.resource==='population')content=`<p>Civilians: ${w.total} · Soldiers: ${[...z.archers,...z.reserve].filter(a=>a.hp>0).length}</p><p>Civilian housing: ${w.total} / ${this.housing} · Idle civilians: ${w.idle}</p>`;
    this.popover.hidden=!content||s.phase!=='live';set(this.popover,content?`<h2>${esc(this.resource)} details</h2>${content}${button('closeResource','Close')}`:'');
  }
  warning(){
    const z=this.state.zombie,warnings=[];
    if(Object.keys(z.clearance).length&&z.clearCrew===0)warnings.push('Clearance designated, but the clearance crew is 0');
    for(const site of z.sites)if(site.discovered&&site.target>0&&this.siteStatuses?.get(site.id)==='Unreachable')warnings.push(`${this.siteName(site)}: staffed site is unreachable`);
    return warnings.join(' · ');
  }
  siteName(site){return `${site.variant[0].toUpperCase()+site.variant.slice(1)} ${site.id}`;}
  feedback(kind,id,pieces,site=null){
    const state=this.state, tiles=pieces.length?pieces:Array.from({length:site.w*site.h},(_,i)=>({x:site.x+i%site.w,y:site.y+Math.floor(i/site.w)}));
    const explored=tiles.filter(p=>state.zombie.fog?.explored[p.y*W+p.x]);
    const level=scentLevel(Math.max(0,...explored.map(p=>scentAt(state,p.x,p.y))));
    const entry=state.zombie.investigation?.log.find(e=>e.kind===kind&&e.building===id);
    return `${level?`<p>Recent human activity: ${level}</p>`:''}${entry&&tiles.length&&explored.length===tiles.length?`<p>Investigated this siege: -${Math.round(entry.amount/entry.reference*100)}%</p>`:''}`;
  }
  clearIncreaseReason(){
    const farmWorkers=this.workers.farms.reduce((n,f)=>n+f.count,0);
    return this.state.zombie.clearCrew>=this.workers.total-farmWorkers?'No civilians available after farm assignments':'';
  }
  siteIncreaseReason(site){
    if(site.reserve<=0)return 'Site exhausted';
    if(site.target>=site.slots)return 'All worker slots assigned';
    const z=this.state.zombie,farms=this.workers.farms.reduce((n,f)=>n+f.count,0);
    const clearance=Object.keys(z.clearance).length?z.clearCrew:0;
    const targets=z.sites.filter(s=>s.discovered&&s.reserve>0).reduce((n,s)=>n+s.target,0);
    return farms+clearance+targets>=this.workers.total?'No civilians available; reduce another crew target':'';
  }
  workStepper(action,target,value,label,reason){
    const next=n=>value==null?String(n):`${value}:${n}`;
    return `<div class="economy-stepper" role="group" aria-label="${esc(label)}">${button(action,'−',next(Math.max(0,target-1)),`aria-label="Fewer ${esc(label)}" ${target?'':'disabled'}`)}<b title="Worker target">${target}</b>${button(action,'+',next(target+1),`aria-label="More ${esc(label)}" ${reason?'disabled':''}`)}</div>${reason?`<p class="zombie-hint work-refusal">${esc(reason)}</p>`:''}`;
  }
  crewInfo(){
    const z=this.state.zombie,target=z.clearCrew,count=this.workers.clear,prep=this.state.phase==='live';
    return `<section class="economy-work-row" aria-label="Clearance crew"><h3>Clearance crew</h3><p>${count} current / ${target} target · ${Object.keys(z.clearance).length} designated tiles</p>${prep?this.workStepper('clearCrew',target,null,'clearance crew',this.clearIncreaseReason()):''}</section>`;
  }
  // Worker construction (DESIGN_DECISIONS 2026-12-21, D): the builders crew
  // and every waiting blueprint, with priority and cancel.
  builderInfo(){
    const z=this.state.zombie,target=z.builderCrew??0,count=this.workers.builders??0,prep=this.state.phase==='live';
    const total=z.civilians.filter(c=>c.alive!==false).length,reason=target>=total?'No civilians available':'';
    const sites=this.ui.api.blueprints?.()??[];
    const rows=sites.map(b=>{
      const refund=Math.floor(b.cost*(1-CONFIG.zombie.construction.cancelPenalty*b.progress));
      const eta=b.secondsRemaining==null?'':` · ${Math.ceil(b.secondsRemaining)} s`;
      return `<li data-blueprint-id="${b.id}"><span>${esc(b.type==='keep'?`Keep → Level ${b.level}`:names[b.type]??b.type)} · ${Math.floor(b.progress*100)}% · <b>${esc(b.status)}</b>${eta}</span> ${button('blueprintPriority',b.priority?'★ Priority':'☆ Priority',b.id,`aria-pressed="${b.priority}"`)} ${button('cancelBlueprint',`Cancel · +${refund}`,b.id)}</li>`;
    }).join('');
    return `<section class="economy-work-row" aria-label="Builders"><h3>Builders</h3><p>${count} current / ${target} target · ${sites.length} blueprint${sites.length===1?'':'s'}</p>${prep?this.workStepper('builderCrew',target,null,'builders',reason):''}${rows?`<ul class="economy-blueprints">${rows}</ul>`:'<p class="zombie-hint">With no blueprints, builders clear designated rubble.</p>'}</section>`;
  }
  siteInfo(site){
    const count=this.workers.sites.find(s=>s.site===site.id)?.count??0,status=this.siteStatuses.get(site.id)??'Idle';
    // Elevated salvage buildings (SPEC §16.32): the roof is a free deck.
    const pieces=this.state.zombie.structures.filter(s=>s.type==='salvagebuilding'&&s.site===site.id),first=pieces[0];
    const standingRoof=pieces.filter(p=>!p.destroyed&&p.hp>0);
    const condition=first?Math.max(0,Math.min(1,first.hp/first.maxHp)):Math.max(0,Math.min(1,site.reserve/(site.startingReserve||site.reserve||1)));
    const speed=first?CONFIG.zombie.condition.gatherFloor+(1-CONFIG.zombie.condition.gatherFloor)*condition:1;
    const quote=first&&this.state.phase==='live'?this.ui.api.repairQuote(first.x,first.y):null;
    const feedback=`<p>Condition ${Math.round(condition*100)}% · Gathering ${Math.round(speed*100)}% speed${quote?.cost?` · Repair ${Math.ceil(quote.cost)} salvage`:''}</p>${this.feedback(site.variant,first?.building??site.id,pieces,site)}`;
    const roof=!first?'<p>Open yard · no roof</p>':!standingRoof.length?'<p>Building collapsed · its rubble stays a work site</p>':
      `<p>${first.high?'High':'Standard'} roof · deck height ${first.high?CONFIG.zombie.highWallHeight:CONFIG.zombie.wallHeight} · ${Math.ceil(first.hp)}/${first.maxHp} HP</p><p>Roof ${standingRoof.some(p=>fromKeep(this.state,N+p.y*W+p.x))?'reachable from the keep':'not connected · build a stair or wall to it'}</p>`;
    return `<section class="economy-work-row" data-site-id="${site.id}"><h3>${button('inspectSite',esc(this.siteName(site)),site.id)}</h3><p>${site.reserve} reserve · <b>${status}</b></p>${feedback}${roof}<p>Workers ${count}/${site.slots} slots · ${site.target} target</p>${this.state.phase==='live'?this.workStepper('siteTarget',site.target,site.id,`${this.siteName(site)} workers`,this.siteIncreaseReason(site)):''}</section>`;
  }
  stepper(job,count,site='keep',max=this.workers.total){return `<div class="economy-stepper">${button('workers','−',`${job}:${site}:${Math.max(0,count-1)}`,`aria-label="Fewer farm ${site} workers" ${count?'':'disabled'}`)}<b>${count}/2</b>${button('workers','+',`${job}:${site}:${count+1}`,`aria-label="More farm ${site} workers" ${count>=max?'disabled':''}`)}</div>`;}
  render(){
    if(!this.el)return;const prep=this.state.phase==='live',view=this.ui.sideTab??this.view;this.el.hidden=view!=='economy';
    if(this.el.hidden){this.renderPopover();return;}
    let body='';
    if(view==='build')body='';
    if(view==='economy')body=prep?`<h2>Jobs · ${this.workers.idle} idle</h2>${buildings(this.state,'farm').filter(standing).map(f=>`<p>${label("farm",f.building)} · Workers ${this.workers.farms.find(w=>w.site===f.building)?.count??0}/${CONFIG.zombie.economy.workersPerFarm}</p>`).join('')}<p>Civilian housing ${this.workers.total}/${this.housing} · Food ${this.food}/${this.stores.reduce((n,s)=>n+s.capacity,0)}</p>${this.stores.map(t=>`<p>${storeName(t.id)}: ${t.holder.food}/${t.capacity} food</p>`).join('')}<p>Harvest forecast: ${this.harvest.harvest} food · Projected waste: ${this.harvest.waste}</p>${button('economyOverlay','Logistics [L]','logistics',`aria-pressed="${this.logisticsVisible}"`)}`:`<p>Civilians: ${this.civilianStatus.sheltered} sheltered · ${this.civilianStatus.atRisk} at risk · ${this.civilianStatus.lost} lost</p>${this.stores.map(t=>`<p>${storeName(t.id)}: ${t.holder.food}/${t.capacity} food</p>`).join('')}${button('economyOverlay','Logistics [L]','logistics',`aria-pressed="${this.logisticsVisible}"`)}`;
    body+=`${this.crewInfo()}${this.builderInfo()}${this.state.zombie.sites.filter(site=>site.discovered).map(site=>this.siteInfo(site)).join('')}`;
    set(this.el,`<div class="economy-view" data-side-view="${view}">${body}</div>`);this.renderPopover();
  }
  buildingInfo(s){
    const pieces=buildingPieces(this.state,s),prep=this.state.phase==='live';
    const crop=s.type==='farm'?pieces.reduce((n,p)=>n+p.crop,0)/pieces.length:0,condition=s.type==='farm'?crop:Math.max(0,s.hp/s.maxHp);
    const capacity=s.type==='house'?buildingAccess(this.state,pieces)[0]?.access.housing??0:0;
    const quote=prep?this.ui.api.repairQuote(s.x,s.y):null;
    const effect=s.type==='farm'?`Yield ${Math.round(crop*100)}%`:s.type==='house'?`Housing ${houseHousing(this.state,s)} of ${capacity}`:'';
    const feedback=['farm','house'].includes(s.type)?`<p>Condition ${Math.round(condition*100)}% · ${effect}${quote?.cost?` · Repair ${Math.ceil(quote.cost)} salvage`:''}</p>${this.feedback(s.type,s.building,pieces)}`:'';
    if(!prep)return `<h2>${label(s.type,s.building)}</h2>${feedback}<p>${Math.ceil(s.hp)}/${s.maxHp} HP</p>${s.type==='granary'?`<p>Food ${pieces.find(p=>p.food!==undefined)?.food??0}/${CONFIG.zombie.economy.granaryCapacity}</p>`:s.type==='farm'?`<p>Crop ${Math.round(crop*100)}%</p>`:''}`;
    const access=buildingAccess(this.state,pieces)[0],w=this.workers.farms.find(w=>w.site===s.building)?.count??0;
    let body=`<h2>${label(s.type,s.building)}</h2>${feedback}<p>${Math.ceil(s.hp)}/${s.maxHp} HP</p><p>Refund: ${Math.floor(this.ui.api.refundOf(s.x,s.y).refund)} salvage</p>`;
    if(s.type==='farm'){
      const crop=pieces.reduce((n,p)=>n+p.crop,0)/pieces.length,target=this.state.zombie.farmTargets?.[s.building]??CONFIG.zombie.economy.workersPerFarm;
      const short=w<CONFIG.zombie.economy.workersPerFarm?(target<CONFIG.zombie.economy.workersPerFarm?`Held at ${target} by you`:`${CONFIG.zombie.economy.workersPerFarm-w} worker${CONFIG.zombie.economy.workersPerFarm-w===1?'':'s'} short: no idle civilians`):'';
      body+=`<p>Crop ${Math.round(crop*100)}% · Workers ${w}/${CONFIG.zombie.economy.workersPerFarm}</p>${this.stepper('farm',target,s.building,CONFIG.zombie.economy.workersPerFarm)}${short?`<p>${short}</p>`:''}<p>Projected harvest ${this.harvest.farms.find(f=>f.building===s.building)?.harvest??0} · Food access: ${access?storeName(access.store.id):'No reachable store'} (${Math.round((access?.access.factor??0)*100)}%)</p>`;
    }
    if(s.type==='house'){
      const ladder=pieces.find(p=>p.ladder),occupants=this.state.zombie.archers.filter(a=>a.hp>0&&a.layer===1&&pieces.some(p=>p.x===Math.floor(a.x)&&p.y===Math.floor(a.y))).length;
      body+=`<p>Capacity ${access?.access.housing??0} · Residents ${this.state.zombie.civilians.filter(c=>c.alive!==false&&c.home===s.building).length}</p><p>Food access: ${tier(access)} · ${number(access?.distance??Infinity)} steps</p><p>Roof occupancy ${occupants}/2 · Ladder ${ladder&&fromKeep(this.state,N+ladder.y*W+ladder.x)?'reachable':'unreachable'}</p>${prep?button('rotateStair','Rotate ladder [R]'):''}`;
    }
    if(s.type==='granary'){
      const served=buildings(this.state).filter(standing).filter(b=>['house','farm'].includes(b.type)&&buildingAccess(this.state,buildingPieces(this.state,b))[0]?.store.id===s.building);
      body+=`<p>Food ${pieces.find(p=>p.food!==undefined)?.food??0}/${CONFIG.zombie.economy.granaryCapacity}</p><p>Connected farms ${served.filter(p=>p.type==='farm').length} · Served houses ${served.filter(p=>p.type==='house').length}</p>${pieces.some(p=>p.burning)?'<p class="pile-warning">⚠ Granary burning</p>':''}`;
    }
    return body;
  }
  renderInspector(content){set(this.ui.el.info,content);}
}
