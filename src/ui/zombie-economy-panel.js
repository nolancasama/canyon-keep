import { CONFIG } from '../config.js';
import { zombieApi } from '../sim/zombie/zombie.js';
import { buildings, buildingPieces, standing } from '../sim/zombie/buildings.js';
import { foodStores, population, housing } from '../sim/zombie/economy.js';
import { buildingAccess, logistics as supplyRoutes } from '../sim/zombie/logistics.js';
import { fromKeep, N, W } from '../sim/zombie/graph.js';

const names={wall:'Steel Wall',highwall:'Concrete Wall',halfwall:'Pallet Barricade',ditch:'Trench',stairs:'Stairs',highstairs:'High Stairs',gate:'Gate',highgate:'High Gate',bridge:'Flying Bridge',drawbridge:'Drawbridge',connector:'Scuttle Connector',charge:'Explosive Charge',farm:'Farm',house:'House',granary:'Granary'};
const esc=v=>String(v).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const number=v=>Number.isFinite(v)?Math.round(v*10)/10:'unreachable';
const button=(action,label,value='',extra='')=>`<button data-action="${action}" data-value="${value}" ${extra}>${label}</button>`;
const set=(el,markup)=>{if(el&&el._html!==markup){const active=el.contains?.(document.activeElement)?document.activeElement:null,key=active?.dataset,label=active?.getAttribute?.('aria-label');el._html=markup;el.innerHTML=markup;if(key?.action){const next=el.querySelector(`[data-action="${key.action}"][data-value="${key.value}"]`)??(label?el.querySelector(`[data-action="${key.action}"][aria-label="${label}"]`):null);next?.focus({preventScroll:true});}else if(key?.projectPriority)el.querySelector(`[data-project-priority="${key.projectPriority}"]`)?.focus({preventScroll:true});}};
const tier=a=>!a?'No food access':a.distance>16?'Distant supply':a.distance>8?'Reduced supply':'Full supply';
// Player-facing building names count buildings of a type (Farm 1, Farm 2), never internal ids.
let labelState=null;
const label=(type,id)=>{const i=labelState?buildings(labelState,type).findIndex(b=>b.building===id):-1;return i<0?names[type]:`${names[type]} ${i+1}`;};
const storeName=id=>id==='keep'?'Keep':label('granary',id);

export function preparationEconomyKey(s){
  const z=s.zombie;
  return JSON.stringify([s.phase,s.siegeIndex,s.salvage,z.structureRevision,z.labour,z.keep.food,z.structures.filter(p=>p.building||p.mode).map(p=>[p.id,p.hp,p.food,p.crop,p.mode,p.burning]),z.civilians.map(c=>[c.id,c.job,c.site,c.home,c.alive]),z.projects,z.archers.filter(a=>a.hp>0).length]);
}

// All expensive read models are keyed by economic inputs. No forecast or route
// query runs from the renderer's frame loop.
export class EconomyPanel {
  constructor(ui){
    this.ui=ui;this.view='blueprints';this.logisticsVisible=false;this.constructionVisible=false;this.selectedProjectId=null;this.resource=null;this.routes=[];this.commutes=this.routes;this.forecast=[];
    this.el=document.getElementById('zombie-economy');this.popover=document.getElementById('zombie-resource-details');
    ui.root.addEventListener('change',e=>{if(e.target.matches?.('[data-project-priority]')){ui.handleResult(ui.api.setPriority(Number(e.target.dataset.projectPriority),e.target.value));ui.refresh();}});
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
      this.forecast=this.ui.api.constructionForecast();this.routes=this.ui.api.commuteRoutes();this.commutes=this.routes;this.evacuation=this.ui.api.evacuationForecast();
    }else{
      this.stores=[{id:'keep',holder:z.keep,capacity:CONFIG.zombie.economy.keepCapacity},...z.structures.filter(p=>p.type==='granary'&&p.food!==undefined&&standing(p)).map(p=>({id:p.building,holder:p,capacity:CONFIG.zombie.economy.granaryCapacity}))];
      this.food=this.stores.reduce((n,store)=>n+store.holder.food,0);
      this.civilianStatus={sheltered:z.civilians.filter(c=>c.alive!==false&&c.sheltered).length,atRisk:z.civilians.filter(c=>c.alive!==false&&!c.sheltered).length,lost:z.civilians.filter(c=>c.alive===false).length};
    }
  }
  projectAt(tile){return this.state.zombie.projects.find(p=>p.tiles.some(t=>!t.done&&tile.x>=t.x&&tile.y>=t.y&&tile.x<t.x+(['farm','house','granary'].includes(p.type)?2:1)&&tile.y<t.y+(['farm','house','granary'].includes(p.type)?2:1)));}
  action(action,value){
    const ui=this.ui,api=ui.api;
    if(action==='resource'){this.resource=this.resource===value?null:value;ui.refresh();return true;}
    if(action==='closeResource'){this.resource=null;ui.refresh();return true;}
    if(action==='economyOverlay'){this[`${value}Visible`]=!this[`${value}Visible`];ui.refresh();return true;}
    if(this.state.phase!=='prep')return false;
    let r;
    switch(action){
      case 'prepView':this.view=value;break;
      case 'inspectProject':this.selectedProjectId=Number(value);ui.selectedStructureId=null;ui.selectedIds.clear();ui.tool='select';break;
      case 'approveProject':r=api.approveProject(Number(value));break;
      case 'approveAll':r=api.approveAllAffordable();break;
      case 'cancelProject':r=api.cancelProject(Number(value));if(this.selectedProjectId===Number(value))this.selectedProjectId=null;break;
      case 'moveProject':{const [id,direction]=value.split(':');r=api.moveProject(Number(id),direction);break;}
      case 'workers':{const [job,site,count]=value.split(':');r=api.assignWorkers(job,Number(count),site==='keep'?'keep':Number(site));break;}
      case 'survivor':r=api.takeInSurvivor();break;
      case 'replant':{const s=ui.selectedStructure();if(s)r=api.replant(s.x,s.y);break;}
      default:return false;
    }
    if(r){ui.handleResult(r);if(r.ok)ui.save();}ui.refresh();return true;
  }
  chips(){
    const z=this.state.zombie,l=z.labour;
    return [['salvage','Salvage',z.debug?.unlimitedSalvage?'∞':Math.floor(this.state.salvage),'Construction, repairs and recruitment'],['food','Food',`${this.food}/${this.stores.reduce((n,s)=>n+s.capacity,0)}`,'Food stores, harvest forecast and projected waste'],['population','Population',`${this.population}/${this.housing}`,'Civilians and soldiers share housing'],['work','Work',`${Math.max(0,l.total-l.spent)}/${l.total}`,'Work left / total this preparation']].map(([id,label,value,hint])=>button('resource',`<span>${label}</span><strong>${value}</strong>`,id,`class="resource" title="${hint}" aria-expanded="${this.resource===id}" aria-controls="zombie-resource-details"`)).join('');
  }
  renderPopover(){
    if(!this.popover)return;
    if(this.state.phase!=='prep'){this.popover.hidden=true;return;}
    const s=this.state,z=s.zombie,w=this.workers,l=z.labour;
    let content='';
    if(this.resource==='salvage')content=`${Math.floor(s.salvage)} salvage available. Planned blueprints are free; approval pays the whole project cost. Cancelling approved work refunds unbuilt tiles.`;
    if(this.resource==='food')content=`${this.stores.map(t=>`${storeName(t.id)}: ${t.holder.food}/${t.capacity}`).join('<br>')}<p>Expected next harvest: ${this.harvest.harvest}</p>${this.harvest.farms.map(f=>`<p>${label("farm",f.building)}: ${f.harvest} food (${f.waste} waste)</p>`).join('')}<p>Projected waste: ${this.harvest.waste}</p>`;
    if(this.resource==='population')content=`<p>Civilians: ${w.total} · Soldiers: ${z.archers.filter(a=>a.hp>0).length}</p><p>Housing: ${this.housing} · Idle civilians: ${w.idle}</p>`;
    if(this.resource==='work')content=`<p>Builders: ${w.construction} × ${CONFIG.zombie.construction.civilianLabour} work · Garrison labour: ${CONFIG.zombie.construction.garrisonLabour}</p><p>Work spent: ${number(l.spent)} / ${l.total}</p><p>Queued: ${z.projects.filter(p=>p.tiles.some(t=>!t.done)).length} · Still needed: ${number(this.forecast.reduce((n,p)=>n+p.workNeeded-p.workDone,0))} work</p>`;
    this.popover.hidden=!content||s.phase!=='prep';set(this.popover,content?`<h2>${esc(this.resource)} details</h2>${content}${button('closeResource','Close')}`:'');
  }
  unfinished(){return this.forecast.filter(f=>f.tilesDone<f.tilesTotal).length;}
  warning(){const n=this.unfinished();return n?`${n} unfinished project${n===1?'':'s'} at siege` : '';}
  stepper(job,count,site='keep',max=this.workers.total){return `<div class="economy-stepper">${button('workers','−',`${job}:${site}:${Math.max(0,count-1)}`,`aria-label="Fewer ${job==='farm'?`farm ${site}`:'construction'} workers" ${count?'':'disabled'}`)}<b>${count}${job==='farm'?'/2':''}</b>${button('workers','+',`${job}:${site}:${count+1}`,`aria-label="More ${job==='farm'?`farm ${site}`:'construction'} workers" ${count>=max?'disabled':''}`)}</div>`;}
  projectCard(p,compact=false,readonly=false){
    const f=this.forecast.find(f=>f.id===p.id),cost=p.salvage,short=cost>this.state.salvage,done=f?.workDone??0,total=f?.workNeeded??p.tiles.reduce((n,t)=>n+t.work,0),complete=f?.status==='complete';
    if(readonly){const finished=p.tiles.filter(t=>t.done).length;return `<article class="economy-project" data-project="${p.id}"><h3>${esc(names[p.type]??p.name)}</h3><p>${finished}/${p.tiles.length} tiles complete · ${esc(p.status)}</p><progress aria-label="Construction progress" value="${finished}" max="${p.tiles.length||1}"></progress></article>`;}
    return `<article class="economy-project ${short&&p.status==='planned'?'unaffordable':''}" data-project="${p.id}"><h3>${button('inspectProject',`${esc(names[p.type]??p.name)} · ${['farm','house','granary'].includes(p.type)?'2×2':`${p.tiles.length} tile${p.tiles.length===1?'':'s'}`}`,p.id)}</h3><p>${cost} salvage ${short&&p.status==='planned'?'· Unaffordable':''} · ${number(done)}/${number(total)} work</p><progress aria-label="Construction progress" value="${done}" max="${total||1}"></progress><p>${esc(f?.status??p.status)} · <b>${complete?'Complete':f?.finishesThisPreparation?'finishes this preparation':'unfinished at siege'}</b></p>${compact?'':`<label>Priority <select data-project-priority="${p.id}" aria-label="Project ${p.id} priority">${['high','normal','low'].map(v=>`<option value="${v}" ${p.priority===v?'selected':''}>${v}</option>`).join('')}</select></label><div class="economy-buttons">${button('moveProject','↑',`${p.id}:up`,'aria-label="Move project up"')}${button('moveProject','↓',`${p.id}:down`,'aria-label="Move project down"')}</div>`}<div class="economy-buttons">${p.status==='planned'?button('approveProject',`Approve · ${cost} salvage`,p.id,short?'disabled':''):''}${button('cancelProject',p.status==='planned'?'Cancel blueprint':'Cancel unbuilt',p.id)}</div></article>`;
  }
  render(){
    if(!this.el)return;const prep=this.state.phase==='prep',view=this.ui.sideTab??this.view;this.el.hidden=!['build','economy'].includes(view);
    if(this.el.hidden){this.renderPopover();return;}
    const projects=this.state.zombie.projects,planned=projects.filter(p=>p.status==='planned');let budget=this.state.salvage,total=0;
    for(const p of planned)if(p.salvage<=budget){budget-=p.salvage;total+=p.salvage;}
    let body='';
    if(view==='build')body=prep?`<h2>Blueprints</h2><p class="zombie-hint">Plan freely on the map. Approve to spend salvage and available work.</p>${button('approveAll',`Approve all affordable · ${total} salvage`,'',planned.length?'':'disabled')}${planned.map(p=>this.projectCard(p,true)).join('')||'<p>No planned blueprints.</p>'}<details ${this.unfinished()?'open':''} class="economy-queue"><summary>Construction queue · ${this.unfinished()} unfinished</summary>${projects.map(p=>this.projectCard(p)).join('')||'<p>No construction queued.</p>'}</details>`:`<p>Construction is closed during the siege</p><details ${projects.some(p=>p.tiles.some(t=>!t.done))?'open':''} class="economy-queue"><summary>Construction queue</summary>${projects.map(p=>this.projectCard(p,false,true)).join('')||'<p>No construction queued.</p>'}</details>`;
    if(view==='economy')body=prep?`<h2>Jobs · ${this.workers.idle} idle</h2><label>Construction${this.stepper('construction',this.workers.construction)}</label>${buildings(this.state,'farm').filter(standing).map(f=>`<label>${label("farm",f.building)}${this.stepper('farm',this.workers.farms.find(w=>w.site===f.building)?.count??0,f.building,Math.min(2,this.workers.total))}</label>`).join('')}${button('survivor',`Take in survivor · ${CONFIG.zombie.economy.foodCosts.survivor} food`)}<p>Housing ${this.population}/${this.housing} · Food ${this.food}/${this.stores.reduce((n,s)=>n+s.capacity,0)}</p>${this.stores.map(t=>`<p>${storeName(t.id)}: ${t.holder.food}/${t.capacity} food</p>`).join('')}<p>Harvest forecast: ${this.harvest.harvest} food · Projected waste: ${this.harvest.waste}</p>${this.harvest.farms.map(f=>`<p>${label("farm",f.building)}: ${f.harvest} food</p>`).join('')}${this.harvest.waste?`<p class="pile-warning">Food storage full — ${this.harvest.waste} food will be wasted</p>`:''}<p>${this.evacuation?.blocked?`${this.evacuation.blocked} civilians cannot reach shelter`:'All civilians can reach shelter'}</p>${button('economyOverlay','Logistics [L]','logistics',`aria-pressed="${this.logisticsVisible}"`)}`:`<p>Civilians: ${this.civilianStatus.sheltered} sheltered · ${this.civilianStatus.atRisk} at risk · ${this.civilianStatus.lost} lost</p>${this.stores.map(t=>`<p>${storeName(t.id)}: ${t.holder.food}/${t.capacity} food</p>`).join('')}${button('economyOverlay','Logistics [L]','logistics',`aria-pressed="${this.logisticsVisible}"`)}`;
    set(this.el,`<div class="economy-view" data-side-view="${view}">${body}</div>`);this.renderPopover();
  }
  buildingInfo(s){
    const pieces=buildingPieces(this.state,s),prep=this.state.phase==='prep';
    if(!prep)return `<h2>${label(s.type,s.building)}</h2><p>${Math.ceil(s.hp)}/${s.maxHp} HP</p>${s.type==='granary'?`<p>Food ${pieces.find(p=>p.food!==undefined)?.food??0}/${CONFIG.zombie.economy.granaryCapacity}</p>`:s.type==='farm'?`<p>Crop ${Math.round(pieces.reduce((n,p)=>n+p.crop,0)/pieces.length*100)}%</p>`:''}`;
    const access=buildingAccess(this.state,pieces)[0],w=this.workers.farms.find(w=>w.site===s.building)?.count??0;
    let body=`<h2>${label(s.type,s.building)}</h2><p>${Math.ceil(s.hp)}/${s.maxHp} HP</p>`;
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
  selectedInfo(){const p=this.state.zombie.projects.find(p=>p.id===this.selectedProjectId);return p?`<h2>Blueprint · ${names[p.type]}</h2>${this.projectCard(p)}`:'';}
  renderInspector(content){set(this.ui.el.info,content);}
  preview(type,start,end,dir){
    const key=JSON.stringify([this.key,type,start,end,dir]);if(key===this.previewKey&&this.previewData)return this.previewData;
    this.previewKey=key;
    // Isolated read-only planning quote. Campaign state is never passed to an
    // instant builder, and quote affordability never prevents a free blueprint.
    const s=this.state,z=s.zombie,copy={...s,salvage:Number.MAX_SAFE_INTEGER,zombie:{...z,structures:z.structures.map(p=>({...p})),archers:z.archers.map(p=>({...p})),civilians:z.civilians.map(p=>({...p})),projects:structuredClone(z.projects),labour:{...z.labour}}};
    const api=zombieApi(()=>copy,()=>{},()=>{});
    const projected=this.ui.api.projectedState();projected.salvage=Number.MAX_SAFE_INTEGER;
    const projectedApi=zombieApi(()=>projected,()=>{},()=>{});
    const stair=type==='stairs'?projectedApi.preview(type,end.x,end.y,{dir}):null;
    const bridge=['bridge','drawbridge'].includes(type)?projectedApi.previewBridge(start.x,start.y,end.x,end.y,type):null;
    const single=['farm','house','granary','stairs','charge'].includes(type);
    const result=['bridge','drawbridge'].includes(type)?api.planBridge(start.x,start.y,end.x,end.y,type):single?api.plan(type,end.x,end.y,{dir}):api.planLine(type,start.x,start.y,end.x,end.y);
    if(!result.ok)return this.previewData={ok:false,text:result.reason,cells:[{...end,ok:false,reason:result.reason,dir,access:stair?.access}],cost:0,bridge};
    const p=result.project,f=api.constructionForecast().find(f=>f.id===p.id),size=['farm','house','granary'].includes(type)?2:1;
    const cells=[...p.tiles.flatMap(t=>Array.from({length:size*size},(_,i)=>({...t,x:t.x+i%size,y:t.y+Math.floor(i/size),ok:true,cost:t.cost/(size*size),access:stair?.access,charge:type==='charge'}))),...(result.rejected??[]).map(t=>({...t,ok:false}))];
    const supply=supplyRoutes(s),dist=supply.stores[0].dist;
    const reachable=p.tiles.every(t=>Array.from({length:size*size},(_,i)=>(t.y+Math.floor(i/size))*W+t.x+i%size).some(n=>[n,n%W?n-1:-1,n%W<W-1?n+1:-1,n-W,n+W].some(m=>m>=0&&m<W*W&&supply.walk[m]&&Number.isFinite(dist[m]))));
    let text=`${p.tiles.length} valid tiles · ${p.salvage} salvage${result.rejected?.length?` · ${result.rejected.length} blocked`:''} · ${number(f.workNeeded)} work · ${f.finishesThisPreparation?'finishes this preparation':'unfinished at siege'} · ${reachable?'site reachable':'site unreachable'}`;
    if(stair?.access)text=`${stair.access.message} · ${p.salvage} salvage · ${text}`;
    const logistics=['gate','highgate','farm','house','granary'].includes(type)?this.ui.api.logisticsPreview({type,x:end.x,y:end.y,dir}):null;
    const steps=v=>Number.isFinite(v)?v:'unreachable';
    if(logistics?.ok){
      if(['gate','highgate'].includes(type)){
        const changes=logistics.after.filter(a=>{const b=logistics.before.find(b=>b.building===a.building);return b&&(a.steps!==b.steps||a.factor!==b.factor);});
        text+=` · creates another entrance${changes.length?': '+changes.map(a=>{const b=logistics.before.find(b=>b.building===a.building);return `${label(a.type,a.building)}: steps ${steps(b.steps)} → ${steps(a.steps)} · efficiency ${b.factor*100}% → ${a.factor*100}%`;}).join('; '):' · no supply route change'}`;
      }else if(type==='granary')text+=` · serves ${logistics.after.filter(a=>a.steps!==logistics.before.find(b=>b.building===a.building)?.steps).map(a=>`${label(a.type,a.building)}`).join(', ')||'no closer houses/farms'}`;
      else{const a=logistics.after.find(a=>!logistics.before.some(b=>b.building===a.building));text+=` · ${type==='house'?'food access':'delivery access'} ${a?.factor*100||0}% · ${steps(a?.steps)} steps`;if(type==='farm'){const projected=this.ui.api.projectedState(),pa=zombieApi(()=>projected,()=>{},()=>{}),r=pa.build(type,end.x,end.y,{dir});if(r.ok){const farm=projected.zombie.structures.find(s=>s.id===r.id),a=buildingAccess(projected,buildingPieces(projected,farm))[0];text+=` · delivery store ${a?storeName(a.store.id):'unreachable'}`;}}}
    }
    return this.previewData={ok:true,text,cells,cost:p.salvage,work:f.workNeeded,finishes:f.finishesThisPreparation,reachable,project:p,logistics,bridge};
  }
}
