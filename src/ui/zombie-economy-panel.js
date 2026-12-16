import { CONFIG } from '../config.js';
import { buildings, buildingPieces, standing } from '../sim/zombie/buildings.js';
import { foodStores, population, housing } from '../sim/zombie/economy.js';
import { buildingAccess } from '../sim/zombie/logistics.js';
import { fromKeep, N, W } from '../sim/zombie/graph.js';

const names={wall:'Steel Wall',highwall:'Concrete Wall',halfwall:'Pallet Barricade',ditch:'Trench',stairs:'Stairs',highstairs:'High Stairs',gate:'Gate',highgate:'High Gate',bridge:'Flying Bridge',drawbridge:'Drawbridge',connector:'Scuttle Connector',highconnector:'High Scuttle Connector',charge:'Explosive Charge',farm:'Farm',house:'House',granary:'Granary'};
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
  return JSON.stringify([s.phase,s.siegeIndex,s.salvage,z.structureRevision,z.keep.food,z.structures.filter(p=>p.building||p.mode).map(p=>[p.id,p.hp,p.food,p.crop,p.mode,p.burning]),z.civilians.map(c=>[c.id,c.job,c.site,c.home,c.alive]),z.archers.filter(a=>a.hp>0).length]);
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
    const prep=s.phase==='prep';
    const key=prep?preparationEconomyKey(s):JSON.stringify([s.phase,z.keep.food,z.structures.filter(p=>p.type==='granary'&&p.food!==undefined).map(p=>[p.building,p.hp,p.food]),z.civilians.map(c=>[c.alive,c.sheltered])]);
    if(this.stateRef===s&&this.key===key)return;
    this.stateRef=s;this.key=key;this.previewKey=null;
    if(prep){
      this.stores=foodStores(s);this.food=this.stores.reduce((n,store)=>n+store.holder.food,0);this.population=population(s);this.housing=housing(s);this.workers=this.ui.api.workerCounts();
      this.harvest=this.ui.api.projectedHarvest();
      this.routes=this.ui.api.commuteRoutes();this.commutes=this.routes;this.evacuation=this.ui.api.evacuationForecast();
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
    if(this.state.phase!=='prep')return false;
    let r;
    switch(action){
      case 'prepView':this.view=value;break;
      case 'workers':{const [job,site,count]=value.split(':');r=api.assignWorkers(job,Number(count),site==='keep'?'keep':Number(site));break;}
      case 'survivor':r=api.takeInSurvivor();break;
      case 'replant':{const s=ui.selectedStructure();if(s)r=api.replant(s.x,s.y);break;}
      default:return false;
    }
    if(r){ui.handleResult(r);if(r.ok)ui.save();}ui.refresh();return true;
  }
  chips(){
    const z=this.state.zombie;
    return [['salvage','Salvage',z.debug?.unlimitedSalvage?'∞':Math.floor(this.state.salvage),'Construction, repairs and recruitment'],['food','Food',`${this.food}/${this.stores.reduce((n,s)=>n+s.capacity,0)}`,'Food stores, harvest forecast and projected waste'],['population','Population',`${this.population}/${this.housing}`,'Civilians and soldiers share housing']].map(([id,label,value,hint])=>button('resource',`<span>${label}</span><strong>${value}</strong>`,id,`class="resource" title="${hint}" aria-expanded="${this.resource===id}" aria-controls="zombie-resource-details"`)).join('');
  }
  renderPopover(){
    if(!this.popover)return;
    if(this.state.phase!=='prep'){this.popover.hidden=true;return;}
    const s=this.state,z=s.zombie,w=this.workers;
    let content='';
    if(this.resource==='salvage')content=`${Math.floor(s.salvage)} salvage available for construction, repairs and recruitment.`;
    if(this.resource==='food')content=`${this.stores.map(t=>`${storeName(t.id)}: ${t.holder.food}/${t.capacity}`).join('<br>')}<p>Expected next harvest: ${this.harvest.harvest}</p>${this.harvest.farms.map(f=>`<p>${label("farm",f.building)}: ${f.harvest} food (${f.waste} waste)</p>`).join('')}<p>Projected waste: ${this.harvest.waste}</p>`;
    if(this.resource==='population')content=`<p>Civilians: ${w.total} · Soldiers: ${z.archers.filter(a=>a.hp>0).length}</p><p>Housing: ${this.housing} · Idle civilians: ${w.idle}</p>`;
    this.popover.hidden=!content||s.phase!=='prep';set(this.popover,content?`<h2>${esc(this.resource)} details</h2>${content}${button('closeResource','Close')}`:'');
  }
  warning(){return '';}
  stepper(job,count,site='keep',max=this.workers.total){return `<div class="economy-stepper">${button('workers','−',`${job}:${site}:${Math.max(0,count-1)}`,`aria-label="Fewer farm ${site} workers" ${count?'':'disabled'}`)}<b>${count}/2</b>${button('workers','+',`${job}:${site}:${count+1}`,`aria-label="More farm ${site} workers" ${count>=max?'disabled':''}`)}</div>`;}
  render(){
    if(!this.el)return;const prep=this.state.phase==='prep',view=this.ui.sideTab??this.view;this.el.hidden=!['build','economy'].includes(view);
    if(this.el.hidden){this.renderPopover();return;}
    let body='';
    if(view==='build')body='';
    if(view==='economy')body=prep?`<h2>Jobs · ${this.workers.idle} idle</h2>${buildings(this.state,'farm').filter(standing).map(f=>`<label>${label("farm",f.building)}${this.stepper('farm',this.workers.farms.find(w=>w.site===f.building)?.count??0,f.building,Math.min(2,this.workers.total))}</label>`).join('')}${button('survivor',`Take in survivor · ${CONFIG.zombie.economy.foodCosts.survivor} food`)}<p>Housing ${this.population}/${this.housing} · Food ${this.food}/${this.stores.reduce((n,s)=>n+s.capacity,0)}</p>${this.stores.map(t=>`<p>${storeName(t.id)}: ${t.holder.food}/${t.capacity} food</p>`).join('')}<p>Harvest forecast: ${this.harvest.harvest} food · Projected waste: ${this.harvest.waste}</p>${this.harvest.farms.map(f=>`<p>${label("farm",f.building)}: ${f.harvest} food</p>`).join('')}${this.harvest.waste?`<p class="pile-warning">Food storage full — ${this.harvest.waste} food will be wasted</p>`:''}<p>${this.evacuation?.blocked?`${this.evacuation.blocked} civilians cannot reach shelter`:'All civilians can reach shelter'}</p>${button('economyOverlay','Logistics [L]','logistics',`aria-pressed="${this.logisticsVisible}"`)}`:`<p>Civilians: ${this.civilianStatus.sheltered} sheltered · ${this.civilianStatus.atRisk} at risk · ${this.civilianStatus.lost} lost</p>${this.stores.map(t=>`<p>${storeName(t.id)}: ${t.holder.food}/${t.capacity} food</p>`).join('')}${button('economyOverlay','Logistics [L]','logistics',`aria-pressed="${this.logisticsVisible}"`)}`;
    set(this.el,`<div class="economy-view" data-side-view="${view}">${body}</div>`);this.renderPopover();
  }
  buildingInfo(s){
    const pieces=buildingPieces(this.state,s),prep=this.state.phase==='prep';
    if(!prep)return `<h2>${label(s.type,s.building)}</h2><p>${Math.ceil(s.hp)}/${s.maxHp} HP</p>${s.type==='granary'?`<p>Food ${pieces.find(p=>p.food!==undefined)?.food??0}/${CONFIG.zombie.economy.granaryCapacity}</p>`:s.type==='farm'?`<p>Crop ${Math.round(pieces.reduce((n,p)=>n+p.crop,0)/pieces.length*100)}%</p>`:''}`;
    const access=buildingAccess(this.state,pieces)[0],w=this.workers.farms.find(w=>w.site===s.building)?.count??0;
    let body=`<h2>${label(s.type,s.building)}</h2><p>${Math.ceil(s.hp)}/${s.maxHp} HP</p><p>Refund: ${Math.floor(this.ui.api.refundOf(s.x,s.y).refund)} salvage</p>`;
    if(s.type==='farm'){
      const crop=pieces.reduce((n,p)=>n+p.crop,0)/pieces.length,price=Math.ceil(CONFIG.zombie.economy.replantCost*(1-crop));
      body+=`<p>Crop ${Math.round(crop*100)}% · Workers ${w}/2</p>${prep?this.stepper('farm',w,s.building,Math.min(2,this.workers.total)):''}<p>Max yield ${CONFIG.zombie.economy.baseYield} · Expected ${this.harvest.farms.find(f=>f.building===s.building)?.harvest??0}</p><p>Delivery: ${access?storeName(access.store.id):'No reachable store'} · ${number(access?.distance??Infinity)} walking steps · Access ${Math.round((access?.access.factor??0)*100)}%</p>${prep?button('replant',`Replant · ${Number.isFinite(price)?price:Math.ceil(10*(1-crop))} salvage`):''}`;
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
