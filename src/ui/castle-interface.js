import { CONFIG } from '../config.js';
import { CASTLE_SIZE } from '../data/castle/map.js';
import { VIEW } from '../render/castle-renderer.js';
import { TILE } from '../render/terrain.js';
import { SUPPLIERS, porterTarget, capacity } from '../sim/castle/logistics.js';
import { militiaCount, CASTLE_SKILLS, settlementCost, materialCost, footprintOf } from '../sim/castle/castle.js';

const WORLD=CASTLE_SIZE*TILE,SAVE_KEY='canyonKeep.castle.v1';
const esc=v=>String(v).replace(/[&<>"']/g,s=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[s]));
const html=(el,value)=>{if(el&&el._html!==value){el._html=value;el.innerHTML=value;}};
const alive=s=>s&&!s.destroyed&&s.hp>0;
const G=n=>`${Math.round(n)} G`;

// [id, name, icon, description]
const TOOLS={
  keep:['The Keep','♛','Your permanent stronghold: shelter, infirmary, reserve stores and last stand. Place it first, inside the marked zone.'],
  house:['Houses','⌂','Room for more settlers (five with the settlement economy). Houses pay rent and supply porters. Rows of houses make streets — raiders will smash them.'],
  farm:['Farm','≋','Two farmers grow food steadily. Needs open, flat land; fields outside the walls are exposed.'],
  forager:["Forager's Hut",'♣','Two foragers gather food from forest within 4 tiles. More trees nearby, better yield.'],
  woodcutter:["Woodcutter's Camp",'⚘','Two woodcutters fell timber from forest within 4 tiles.'],
  stonemason:['Stonemason','◆','Two masons quarry stone from rock within 4 tiles. Stone builds walls, towers and workshops.'],
  watchtower:['Watchtower','♖','Wooden lookout: cheaper and weaker than a stone tower, shorter range. Shoots from its own small ammunition store and reassures settlers.'],
  palisade:['Wooden palisade','‖','Sharpened timber stakes: cheap early protection that blocks attackers.'],
  barracks:['Barracks','⚔','Room for four footmen and two archers. Beside an armory, archers start with full reserve quivers.'],
  stables:['Stables','♞','Room for three cavalry who sortie through gates. Lends carts to a neighbouring supplier.'],
  tower:['Archer tower','♜','Shoots from a local ammunition reserve that porters refill. Stops when empty.'],
  armory:['Armory','➹','Produces and stores ammunition; porters carry it to towers, stairs caches, gates and oil.'],
  blacksmith:['Blacksmith','⚒','Produces repair materials for engineers mending walls in battle.'],
  depot:['Supply Depot','▦','Stores ammunition and repair materials near the walls. Fed directly by an adjacent armory or blacksmith.'],
  lowwall:['Low wall','▁','Cheap. Enemies climb it slowly; defenders shoot over it. No battlement.'],
  wall:['Standard wall','▥','The main curtain. Archers walk its battlements and shoot over other standard walls.'],
  highwall:['High wall','▮','Thick and tall: enemies deal 40% less damage; archers on it get +2 range and see over everything.'],
  gate:['Gate','╫','Friendly units pass; enemies must break it. Cavalry sortie through gates.'],
  stairs:['Wall stairs','≡','Lets archers and porters climb onto the adjoining battlement. Holds an arrow cache.'],
  oil:['Boiling-oil station','♨','A wall piece with a cauldron. Battle: click it to pour on enemies beneath. 3 charges, refilled by porters.'],
  murderholes:['Murder holes','⁘','Fit to a gate flanked by walls. Battle: click the gate to rain stones on enemies in the passage.'],
  spiked:['Spiked wall','✦','Spikes damage every melee attacker.'],
  golem:['Golem wall','◈','Release a stone guardian in battle — select it to release.'],
  sensor:['Proximity sensor','◎','Walkable trigger for launchers and retractable walls. Link with the Link tool.'],
  launcher:['Launcher','➤','Fires piercing bolts when a linked sensor trips. R rotates.'],
  retractable:['Retractable wall','⇅','Rises when a linked sensor trips.'],
  link:['Link','⚙','Select a sensor, then click launchers or retractable walls to link them.'],
  barricade:['Barricade','╳','Cheap obstacle. Also buildable during battle.'],
  caltrops:['Caltrops','✶','Walkable spikes that slow and wound. Also buildable during battle.'],
  dirt:['Dirt road','░','2 G per tile. Friendly units move 20% faster; attackers 10%.'],
  paved:['Paved road','▒','5 G per tile. Friendly units move 40% faster.'],
  courtyard:['Courtyard','▩','4 G per tile. Open paved square.'],
  clearroad:['Clear road','⌫','Remove a road surface (free).'],
  select:['Inspect','⬚','Select a building to see its stores, routes and status. In battle, click oil stations and murder-hole gates to fire them.'],
  demolish:['Demolish','×','Refunds the paid price scaled by remaining HP. Clears ruins.'],
  repair:['Repair / rebuild','+','Preparation: pay to repair or rebuild ruins. Battle: send an engineer with repair materials.'],
};
const withLink=cats=>({...cats,'Defensive machinery':[...cats['Defensive machinery'],'link']});
const CATEGORY_SETS={sandbox:withLink(CONFIG.castle.categories),economy:withLink(CONFIG.castle.economyCategories)};
const QUICK=['select','demolish','repair'];
const BATTLE_TOOLS=['select','repair','barricade','caltrops','palisade'];
const LINE_TOOLS=t=>!!CONFIG.structures[t]?.line||['dirt','paved','courtyard','clearroad'].includes(t);
const SETTLEMENT_TOOLS=['keep','house','farm','barracks','armory','blacksmith','stables','depot','forager','woodcutter','stonemason'];
const priceOf=t=>t==='watchtower'?CONFIG.castle.watchtower.gold:CONFIG.castle.prices[t]??(CONFIG.structures[t]&&!SETTLEMENT_TOOLS.includes(t)?CONFIG.structures[t].cost:null)??(SETTLEMENT_TOOLS.includes(t)?settlementCost(t):t==='murderholes'?CONFIG.castle.murderHoles.cost:CONFIG.castle.roads[t]?.cost??null);
// "20 G · 15 timber · 12 stone" — materials only with the settlement economy.
const costText=(t,econ)=>{const p=priceOf(t),m=econ?materialCost(t):{timber:0,stone:0};
  return [p?`${p} G`:null,m.timber?`${m.timber} T`:null,m.stone?`${m.stone} S`:null].filter(Boolean).join(' · ');};
const ROADS=['dirt','paved','courtyard','clearroad'];
const JOB_LABELS={food:'Food',timber:'Timber',stone:'Stone',build:'Construction'};
const LEVEL_LABELS={off:'Off',low:'Low',normal:'Norm',high:'High'};
const pct=n=>`${Math.round(n)}`;

export const castleSave={
  load(){try{return globalThis.localStorage?.getItem(SAVE_KEY)??null;}catch{return null;}},
  save(text){try{globalThis.localStorage?.setItem(SAVE_KEY,text);return true;}catch{return false;}},
  clear(){try{globalThis.localStorage?.removeItem(SAVE_KEY);}catch{}},
  // The title polls this often: read only the header instead of parsing the save.
  summary(){const text=this.load();const match=text&&/^\{"version":\d+,"savedSiege":(\d+)/.exec(text);return match?`before siege ${match[1]}`:null;},
};
globalThis.__castleSave=castleSave;

export class CastleInterface {
  constructor(game,canvas,audio) {
    this.game=game;this.canvas=canvas;this.audio=audio;
    this.tool='keep';this.hover=null;this.previewCells=[];this.drag=null;this.pan=null;this.pointers=new Map();
    this.camera={x:(WORLD-VIEW.width)/2,y:(WORLD-VIEW.height)/2,zoom:1};
    this.selectedId=null;this.selectedSensorId=null;this.selectedStructureId=null;this.routes=null;this.routesKey='';
    this.message='';this.messageUntil=0;this.refreshClock=0;this.saveClock=0;this.lastPhase='';this.inspected=false;this.saved=false;
    this.root=document.getElementById('castle-app');
    this.el=Object.fromEntries(['castle-resources','castle-palette','castle-side','castle-status','castle-phase','castle-clock','castle-modal','castle-announcement','castle-info','castle-actions'].map(id=>[id.replace('castle-',''),document.getElementById(id)]));
    this.buildPalette();
    this.root.addEventListener('click',e=>{const b=e.target.closest('[data-action]');if(b&&!b.disabled){this.audio.unlock();this.action(b.dataset.action,b.dataset.value);}});
    this.el.palette.addEventListener('click',e=>{const b=e.target.closest('[data-tool]');if(b&&!b.disabled){this.audio.unlock();this.select(b.dataset.tool);}});
    this.el.palette.addEventListener('toggle',e=>{if(e.target.open)for(const d of this.el.palette.querySelectorAll('details'))if(d!==e.target)d.open=false;},true);
    canvas.addEventListener('pointerdown',e=>this.pointerDown(e));
    canvas.addEventListener('pointermove',e=>this.pointerMove(e));
    canvas.addEventListener('pointerup',e=>this.pointerUp(e));
    canvas.addEventListener('pointercancel',e=>{this.pointers.delete(e.pointerId);this.drag=null;this.pan=null;});
    canvas.addEventListener('pointerleave',()=>{if(!this.drag){this.hover=null;this.previewCells=[];}});
    canvas.addEventListener('wheel',e=>{e.preventDefault();const p=this.canvasPoint(e);this.zoomAt(p.x,p.y,e.deltaY<0?1.15:1/1.15);},{passive:false});
    canvas.addEventListener('contextmenu',e=>e.preventDefault());
    document.addEventListener('keydown',e=>{if(this.active())this.keydown(e);});
    document.addEventListener('keyup',e=>{if(e.code==='Space')this.spaceHeld=false;});
  }
  active(){return !!this.game.state.castle&&this.game.state.phase!=='title';}
  get state(){return this.game.state;}
  get economy(){return this.state.castle?.economy??null;}
  buildPalette() {
    const econ=!!this.state.castle?.economy;this.paletteMode=econ?'economy':'sandbox';
    const button=t=>{const [label,icon]=TOOLS[t]??[t,'?'];const cost=costText(t,econ);return `<button class="tool" data-tool="${t}" title="${esc(TOOLS[t]?.[2]??label)}"><span class="tool-icon" aria-hidden="true">${icon}</span><span class="tool-name">${esc(label)}<small>${cost?cost+(['dirt','paved','courtyard'].includes(t)?' / tile':''):t==='demolish'?(econ?'REFUND / CANCEL':'REFUND'):t==='repair'?'PAY / ENGINEER':t==='select'?'FIRE DEVICES':t==='link'?'CONFIGURE':t==='clearroad'?'FREE':''}</small></span></button>`;};
    // Inspect, demolish and repair stay visible; build categories form an accordion.
    this.el.palette.innerHTML=`<div class="quick-tools">${QUICK.map(button).join('')}</div><h2>CONSTRUCTION</h2>`+Object.entries(CATEGORY_SETS[this.paletteMode]).map(([name,list],i)=>`<details class="palette-group" ${i===0?'open':''}><summary class="palette-category">${name}</summary>${list.map(button).join('')}</details>`).join('');
  }
  get modalOpen(){const s=this.state;return !!s.scoutReport||['victory','defeat'].includes(s.phase);}
  notify(text){this.message=text;this.messageUntil=performance.now()+3500;}
  select(tool) {
    const state=this.state;
    if(state.phase==='siege'&&tool&&!BATTLE_TOOLS.includes(tool)) {this.notify('Only makeshift defenses and engineer repairs during battle');return;}
    this.tool=tool==='select'?null:tool;this.selectedSensorId=null;this.previewCells=[];
    if(this.tool) this.selectedId=null;
    this.refresh(true);
  }
  // ---------- Camera ----------
  canvasPoint(e){const rect=this.canvas.getBoundingClientRect();return {x:(e.clientX-rect.left)/rect.width*VIEW.width,y:(e.clientY-rect.top)/rect.height*VIEW.height};}
  tileAt(p){const c=this.camera,wx=c.x+p.x/c.zoom,wy=c.y+p.y/c.zoom;return {x:Math.max(0,Math.min(CASTLE_SIZE-1,Math.floor(wx/TILE))),y:Math.max(0,Math.min(CASTLE_SIZE-1,Math.floor(wy/TILE)))};}
  clamp() {
    const c=this.camera,vw=VIEW.width/c.zoom,vh=VIEW.height/c.zoom;
    c.x=vw>=WORLD?(WORLD-vw)/2:Math.max(0,Math.min(WORLD-vw,c.x));
    c.y=vh>=WORLD?(WORLD-vh)/2:Math.max(0,Math.min(WORLD-vh,c.y));
  }
  zoomAt(px,py,factor) {
    const c=this.camera,min=VIEW.height/WORLD,next=Math.max(min,Math.min(2.5,c.zoom*factor));
    const wx=c.x+px/c.zoom,wy=c.y+py/c.zoom;c.zoom=next;c.x=wx-px/next;c.y=wy-py/next;this.clamp();
  }
  overview(){const c=this.camera;if(c.zoom<=VIEW.height/WORLD+.01){c.zoom=1;this.centerOn(this.state.structures.find(s=>s.type==='keep')??{x:32,y:32});}else{c.zoom=VIEW.height/WORLD;this.clamp();}}
  centerOn(s){const c=this.camera;c.x=(s.x+(s.w??1)/2)*TILE-VIEW.width/c.zoom/2;c.y=(s.y+(s.h??1)/2)*TILE-VIEW.height/c.zoom/2;this.clamp();}
  // ---------- Pointer ----------
  pointerDown(e) {
    this.audio.unlock();this.canvas.focus({preventScroll:true});
    this.pointers.set(e.pointerId,this.canvasPoint(e));this.canvas.setPointerCapture?.(e.pointerId);
    if(this.pointers.size===2){const [a,b]=[...this.pointers.values()];this.pinch={d:Math.hypot(a.x-b.x,a.y-b.y),mx:(a.x+b.x)/2,my:(a.y+b.y)/2};this.drag=null;this.pan=null;return;}
    const p=this.canvasPoint(e);
    if(e.button===1||e.button===2||this.spaceHeld||(e.pointerType==='touch'&&!this.tool)) {this.pan={x:p.x,y:p.y,moved:0};return;}
    if(e.button!==0) return;
    this.hover=this.tileAt(p);
    if(!this.tool) {this.pan={x:p.x,y:p.y,moved:0,click:true};return;}
    this.drag={start:{...this.hover}};this.preview();
  }
  pointerMove(e) {
    const p=this.canvasPoint(e);
    if(this.pointers.has(e.pointerId)) this.pointers.set(e.pointerId,p);
    if(this.pinch&&this.pointers.size===2) {
      const [a,b]=[...this.pointers.values()],d=Math.hypot(a.x-b.x,a.y-b.y),mx=(a.x+b.x)/2,my=(a.y+b.y)/2;
      this.zoomAt(mx,my,d/Math.max(1,this.pinch.d));this.camera.x-=(mx-this.pinch.mx)/this.camera.zoom;this.camera.y-=(my-this.pinch.my)/this.camera.zoom;this.clamp();
      this.pinch={d,mx,my};return;
    }
    if(this.pan) {const dx=p.x-this.pan.x,dy=p.y-this.pan.y;this.pan.moved+=Math.abs(dx)+Math.abs(dy);if(this.pan.moved>4){this.camera.x-=dx/this.camera.zoom;this.camera.y-=dy/this.camera.zoom;this.clamp();}this.pan.x=p.x;this.pan.y=p.y;return;}
    const tile=this.tileAt(p);
    if(!this.hover||tile.x!==this.hover.x||tile.y!==this.hover.y){this.hover=tile;this.preview();}
  }
  pointerUp(e) {
    this.pointers.delete(e.pointerId);
    if(this.pinch){if(this.pointers.size<2)this.pinch=null;return;}
    if(this.pan){const click=this.pan.click&&this.pan.moved<=4;this.pan=null;if(click){this.hover=this.tileAt(this.canvasPoint(e));this.inspect(this.hover);}return;}
    if(!this.drag) return;
    const start=this.drag.start;this.drag=null;this.hover=this.tileAt(this.canvasPoint(e));
    this.apply(start,this.hover);this.preview();this.refresh(true);
  }
  structureAt(x,y,any=false){return this.state.structures.find(s=>(any||alive(s))&&x>=s.x&&y>=s.y&&x<s.x+s.w&&y<s.y+s.h);}
  projectAt(x,y){return (this.economy?.projects??[]).find(p=>x>=p.x&&y>=p.y&&x<p.x+p.w&&y<p.y+p.h)??null;}
  inspect(tile) {
    const state=this.state,s=this.structureAt(tile.x,tile.y)??this.structureAt(tile.x,tile.y,true);
    const project=state.phase==='prep'&&!s?this.projectAt(tile.x,tile.y):null;
    this.selectedProjectId=project?.id??null;
    if(state.phase==='siege'&&s) {
      if(s.type==='oil'){const r=this.game.api.activateOil(s.id);this.notify(r.ok?`Boiling oil poured on ${r.targets}`:r.reason);this.selectedId=s.id;return;}
      if(s.type==='gate'&&s.murderHoles){const r=this.game.api.activateMurderHoles(s.id);this.notify(r.ok?`Murder holes struck ${r.hits}`:r.reason);this.selectedId=s.id;return;}
      if(s.type==='golem'&&s.golemState!=='active'){const r=this.game.api.releaseGolem(s.id);if(r&&r.reason)this.notify(r.reason);}
    }
    this.selectedId=s?.id??null;this.selectedStructureId=this.selectedId;this.refresh(true);
  }
  apply(start,end) {
    const api=this.game.api,state=this.state,tool=this.tool;let result;
    if(tool==='link') {const s=this.structureAt(end.x,end.y);if(s?.type==='sensor'){this.selectedSensorId=s.id;this.selectedStructureId=s.id;return;}if(s&&this.selectedSensorId&&['launcher','retractable'].includes(s.type)){result=api.toggleLink(this.selectedSensorId,s.id);}else{this.selectedSensorId=null;return;}}
    else if(tool==='demolish') result=api.demolish(end.x,end.y);
    else if(tool==='repair') result=state.phase==='siege'?api.requestRepair(end.x,end.y):api.repair(end.x,end.y);
    else if(LINE_TOOLS(tool)&&(start.x!==end.x||start.y!==end.y)) result=api.placeLine(tool,start.x,start.y,end.x,end.y);
    else {
      const launcher=tool==='launcher'?{facing:this.facing??'E'}:undefined;
      result=api.place(tool,end.x,end.y,launcher);
      if(result?.ok&&tool==='keep') {this.tool='house';this.camera.zoom=1.25;this.centerOn(result.structure);this.notify('The keep stands. Now build homes, farms and workshops around it.');}
    }
    if(result?.cancelled) this.notify('Construction cancelled — materials and gold returned');
    else if(result?.ok&&(result.project||result.placed&&this.economy&&!ROADS.includes(tool))) this.notify(result.project?`Construction site laid out — builders are on their way`:`${result.placed} construction sites laid out`);
    if(result&&!result.ok&&result.reason) this.notify(result.reason);
    else if(result?.ok&&tool==='repair'&&state.phase==='siege') this.notify('Engineer requested — a porter will bring repair materials');
    this.saved=false;
  }
  preview() {
    const api=this.game.api,state=this.state,tool=this.tool;
    if(!this.hover||!tool||!['prep','siege'].includes(state.phase)){this.previewCells=[];return;}
    if(tool==='link'||tool==='select'){this.previewCells=[{...this.hover,result:{ok:true}}];return;}
    if(tool==='demolish'||tool==='repair'){const s=this.structureAt(this.hover.x,this.hover.y,true);this.previewCells=[s?{x:s.x,y:s.y,w:s.w,h:s.h,result:{ok:true}}:{...this.hover,result:{ok:false}}];return;}
    if(this.drag&&LINE_TOOLS(tool)){const r=api.previewLine(tool,this.drag.start.x,this.drag.start.y,this.hover.x,this.hover.y);this.previewCells=(r?.tiles??[]).map(t=>({x:t.x,y:t.y,result:t}));this.lineCost=r?.cost??0;return;}
    const size=footprintOf(tool),r=api.preview(tool,this.hover.x,this.hover.y);
    this.previewCells=[{x:this.hover.x,y:this.hover.y,w:size.w,h:size.h,result:r}];
  }
  keydown(e) {
    if(/INPUT|TEXTAREA|SELECT/.test(e.target.tagName)||e.altKey||e.ctrlKey||e.metaKey) return;
    const k=e.key.toLowerCase(),api=this.game.api,state=this.state,c=this.camera,step=120/c.zoom;
    if(state.scoutReport&&['escape','enter'].includes(k)){e.preventDefault();this.action('dismissScout');return;}
    if(e.code==='Space'){this.spaceHeld=true;if(state.phase==='siege'){e.preventDefault();}}
    if(['w','arrowup'].includes(k)){c.y-=step;this.clamp();e.preventDefault();return;}
    if(['s','arrowdown'].includes(k)){c.y+=step;this.clamp();e.preventDefault();return;}
    if(['a','arrowleft'].includes(k)){c.x-=step;this.clamp();e.preventDefault();return;}
    if(['d','arrowright'].includes(k)){c.x+=step;this.clamp();e.preventDefault();return;}
    if(k==='='||k==='+'){this.zoomAt(VIEW.width/2,VIEW.height/2,1.2);return;}
    if(k==='-'){this.zoomAt(VIEW.width/2,VIEW.height/2,1/1.2);return;}
    if(k==='v'){this.overview();return;}
    if(k==='escape'){this.select(null);this.selectedId=null;return;}
    if(k==='x'&&state.phase==='prep'){this.select('demolish');return;}
    if(k==='r'){if(this.tool==='launcher'){const f=['N','E','S','W'];this.facing=f[(f.indexOf(this.facing??'E')+1)%4];this.notify(`Launcher faces ${this.facing}`);return;}this.select('repair');return;}
    if(k==='l'&&state.phase==='prep'){this.select('link');return;}
    if(state.phase==='prep'&&this.economy&&!state.scoutReport) {
      const sp=this.economy.speed;
      if(k==='p'){this.action('settleSpeed',String(sp===0?(this.previousSettleSpeed??1):0));return;}
      if(k==='f'){this.action('settleSpeed',String(sp>=4?1:sp===0?1:sp*2));return;}
    }
    if(state.phase==='siege') {
      if(k==='p'){this.action('pause');return;}
      if(k==='f'){this.action('speed',String(state.speed>=4?1:state.speed===0?1:state.speed*2));return;}
      if(k==='g'){this.action('rally');return;}
      if(k==='o'){this.action('bestOil');return;}
      if(k==='h'){this.action('bestHoles');return;}
    }
  }
  // ---------- Actions ----------
  action(action,value) {
    const api=this.game.api,state=this.state;let r;
    switch(action) {
      case 'dismissScout': api.dismissScoutReport();break;
      case 'scout': api.openScoutReport();break;
      case 'start': r=api.startSiege();if(!r.ok)this.notify(r.reason);else{this.select(null);this.inspected=false;}break;
      case 'recruit': r=api.recruit();this.notify(r.ok?`Recruited ${r.hired} soldiers for ${r.spent} G`:r.reason);break;
      case 'repairAll': r=api.repairAll();this.notify(r.ok?`Repairs paid: ${r.cost} G`:r.reason);break;
      case 'save': this.save(true);break;
      case 'overview': this.overview();break;
      case 'zoomIn': this.zoomAt(VIEW.width/2,VIEW.height/2,1.25);break;
      case 'zoomOut': this.zoomAt(VIEW.width/2,VIEW.height/2,1/1.25);break;
      case 'pause': api.setSpeed(state.speed===0?(this.previousSpeed??1):0);if(state.speed!==0)this.previousSpeed=state.speed;break;
      case 'speed': api.setSpeed(Number(value));this.previousSpeed=Number(value);break;
      case 'rally': r=api.rallyKeep();this.notify(r.ok?'The horn sounds — the garrison rallies to the keep':r.reason);break;
      case 'bestOil': {const s=api.bestDevice('oil');r=s?api.activateOil(s.id):{reason:'No oil station has enemies beneath it'};this.notify(r.ok?`Boiling oil poured on ${r.targets}`:r.reason);break;}
      case 'bestHoles': {const s=api.bestDevice('holes');r=s?api.activateMurderHoles(s.id):{reason:'No murder-hole gate has enemies in its passage'};this.notify(r.ok?`Murder holes struck ${r.hits}`:r.reason);break;}
      case 'releaseGolem': r=api.releaseGolem(value);if(r?.reason)this.notify(r.reason);break;
      case 'priority': api.setSupplyPriority(value);break;
      case 'settleSpeed': {const n=Number(value);if(n>0)this.previousSettleSpeed=n;api.setSettlementSpeed(n);break;}
      case 'jobPriority': {const [c,l]=String(value).split(':');api.setJobPriority(c,l);this.saved=false;break;}
      case 'cancelProject': r=api.cancelProject(value);this.notify(r.ok?'Construction cancelled — materials and gold returned':r.reason);if(r.ok&&this.selectedProjectId===value)this.selectedProjectId=null;this.saved=false;break;
      case 'skill': r=api.spendCastleSkill(value);this.notify(r.ok?`${value} improved to ${r.level}`:r.reason);break;
      case 'continue': if(api.continueCampaign()){this.inspected=false;this.save(false);this.camera.zoom=1;this.centerOn(this.state.structures.find(s=>s.type==='keep'));}break;
      case 'retry': api.retrySiege();this.inspected=false;break;
      case 'inspect': this.inspected=!this.inspected;break;
      case 'title': api.returnToTitle();break;
      case 'newCastle': if(confirm('Abandon this castle and start fresh? The saved castle will be replaced at the next save.')){api.startCastle({skills:state.skills});this.camera={x:(WORLD-VIEW.width)/2,y:(WORLD-VIEW.height)/2,zoom:1};this.tool=this.state.castle?.economy?null:'keep';}break;
      case 'mute': this.audio.toggle();break;
    }
    this.refresh(true);
  }
  save(manual) {
    const state=this.state;
    if(state.phase!=='prep'){if(manual)this.notify('The castle is saved between sieges');return;}
    const ok=castleSave.save(this.game.api.saveCastle());this.saved=ok;
    if(manual) this.notify(ok?'Castle saved':'This browser blocked saving');
  }
  // ---------- Frame ----------
  update(dt,effects) {
    const on=this.active();
    document.getElementById('classic-app').hidden=on;this.root.hidden=!on;
    if(!on) return;
    this.root.classList.toggle('in-battle',this.state.phase==='siege');
    if(this.paletteMode!==(this.economy?'economy':'sandbox')) this.buildPalette();
    if(this.lastPhase!==this.state.phase){
      if(this.state.phase==='prep'&&!this.state.structures.some(s=>s.type==='keep')){this.tool='keep';this.camera.zoom=1;this.camera.x=(WORLD-VIEW.width)/2;this.camera.y=(WORLD-VIEW.height)/2;}
      else if(this.state.phase==='prep'&&this.tool==='keep'){this.tool=null;this.camera.zoom=1.25;this.centerOn(this.state.structures.find(s=>s.type==='keep'));}
      if(this.state.phase==='prep'&&this.lastPhase==='') this.save(false);
      this.lastPhase=this.state.phase;
    }
    this.refreshClock+=dt;this.saveClock+=dt;
    if(this.saveClock>4&&this.state.phase==='prep'&&!this.saved&&this.state.castle.keepPlaced){this.saveClock=0;this.save(false);}
    if(this.refreshClock>=.15){this.refreshClock=0;this.refresh();}
    const a=this.el.announcement;a.textContent=effects.banner>0&&this.state.phase==='siege'?effects.bannerText:'';a.style.opacity=String(Math.min(1,effects.banner));
  }
  updateRoutes() {
    const state=this.state,s=state.structures.find(x=>x.id===this.selectedId);
    if(state.phase!=='prep'||!s||!SUPPLIERS.includes(s.type)||!alive(s)){this.routes=null;this.routesKey='';return;}
    const key=`${s.id}|${state.flowRevision}|${Object.keys(state.castle.roads).length}`;
    if(key!==this.routesKey){this.routesKey=key;this.routes=this.game.api.supplyRoutes(s.id);}
  }
  refresh(force) {
    if(!this.active()) return;
    const state=this.state,api=this.game.api,prep=state.phase==='prep',battle=state.phase==='siege',over=['victory','defeat'].includes(state.phase);
    this.updateRoutes();
    for(const b of this.el.palette.querySelectorAll('[data-tool]')){const t=b.dataset.tool;b.disabled=over||!!state.scoutReport||battle&&!BATTLE_TOOLS.includes(t)||prep&&t!=='keep'&&t!=='select'&&!state.castle.keepPlaced||prep&&t==='keep'&&state.castle.keepPlaced;b.classList.toggle('active',(this.tool??'select')===t);}
    const housing=api.housing(),food=api.foodBalance(),cap=api.garrisonCapacity(),r=state.castle.roster;
    const soldiers=battle?[...state.guards,...state.archers,...state.cavalry].filter(u=>u.hp>0).length:r.footmen+r.archers+r.cavalry;
    const sum=this.economy?api.settlementSummary():null;this.summary=sum;
    if(sum) {
      const fd=sum.food.days,foodClass=sum.food.stock<=0?'short':fd!=null&&fd<CONFIG.castle.economy.foodDaysLow?'short':'';
      html(this.el.resources,`<div class="resource gold"><span>TREASURY</span><strong>${G(state.gold)}</strong></div><div class="resource"><span>PEOPLE</span><strong>${battle?state.inhabitants.filter(p=>p.hp>0).length:`${sum.population} / ${sum.housing}`}</strong></div><div class="resource" title="Food stored · days it lasts at current consumption"><span>FOOD</span><strong class="${foodClass}">${sum.food.stock}${fd!=null?` · ${fd<10?fd.toFixed(1):Math.round(fd)} d`:''}</strong></div><div class="resource"><span>TIMBER</span><strong>${sum.timber}</strong></div><div class="resource"><span>STONE</span><strong>${sum.stone}</strong></div><div class="resource"><span>GARRISON</span><strong>${soldiers}</strong></div><div class="resource"><span>SIEGE</span><strong>${state.siegeIndex}${state.siegeIndex<=3?' / 3':''}</strong></div>`);
    } else html(this.el.resources,`<div class="resource gold"><span>TREASURY</span><strong>${G(state.gold)}</strong></div><div class="resource"><span>PEOPLE</span><strong>${battle?state.inhabitants.filter(p=>p.hp>0).length:housing}</strong></div><div class="resource"><span>FOOD</span><strong class="${food.surplus<0?'short':''}">${food.supply} / ${food.demand}</strong></div><div class="resource"><span>GARRISON</span><strong>${soldiers}</strong></div><div class="resource"><span>SIEGE</span><strong>${state.siegeIndex}${state.siegeIndex<=3?' / 3':''}</strong></div>`);
    this.el.phase.textContent=battle?`SIEGE ${state.siegeIndex} · ${api.castleSiege().name.toUpperCase()}`:prep?(sum?`DAY ${sum.day} · SIEGE ${state.siegeIndex} IN ${sum.daysUntilSiege<1?'<1 DAY':Math.ceil(sum.daysUntilSiege)+' DAYS'}`:state.castle.keepPlaced?`PREPARATION · BEFORE SIEGE ${state.siegeIndex}`:'CHOOSE YOUR KEEP SITE'):state.phase==='victory'?'VICTORY':'THE KEEP HAS FALLEN';
    this.el.clock.textContent=battle?`${Math.floor(state.time/60)}:${String(Math.floor(state.time%60)).padStart(2,'0')} · ${state.speed===0?'PAUSED':state.speed+'×'}`:sum&&prep?`${sum.speed===0?'PAUSED':sum.speed+'×'} · ZOOM ${Math.round(this.camera.zoom*100)}%`:`ZOOM ${Math.round(this.camera.zoom*100)}%`;
    html(this.el.info,this.infoBox());
    html(this.el.side,prep?this.prepPanel():battle?this.battlePanel():'');
    html(this.el.actions,this.actionsBar());
    html(this.el.modal,state.scoutReport&&prep?this.scoutCard():over&&!this.inspected?this.resultsCard():over?`<div class="castle-inspect"><button data-action="inspect">Show results</button></div>`:'');
    this.el.modal.hidden=!(state.scoutReport&&prep||over);
    this.el.modal.classList.toggle('inspecting',over&&this.inspected);
    const status=performance.now()<this.messageUntil?this.message:this.statusText();
    this.el.status.textContent=status;this.el.status.classList.toggle('invalid',!!this.previewCells[0]&&!(this.previewCells[0].result?.ok??true)&&performance.now()>=this.messageUntil);
  }
  statusText() {
    const state=this.state,cell=this.previewCells[0],tool=this.tool;
    if(state.phase==='prep'&&!state.castle.keepPlaced) return 'Choose where your keep will stand — inside the glowing central zone. It is permanent.';
    const mats=m=>m?[m.timber?`${m.timber} timber`:null,m.stone?`${m.stone} stone`:null].filter(Boolean).map(t=>' · '+t).join(''):'';
    if(cell&&tool) {const r=cell.result??{};if(this.drag&&LINE_TOOLS(tool)){const ok=this.previewCells.filter(c=>c.result?.ok&&!c.result?.skipped);const m=ok.reduce((a,c)=>({timber:a.timber+(c.result.materials?.timber??0),stone:a.stone+(c.result.materials?.stone??0)}),{timber:0,stone:0});const bad=this.previewCells.find(c=>!c.result?.ok)?.result?.reason;return `${ok.length} tiles · ${this.lineCost??0} G${mats(m)}${bad?' — '+bad:''}`;}
      const extra=[r.work&&!r.instant?`${Math.round(r.work)} work-seconds to build`:null,r.yield!=null?`yield ${Math.round(r.yield*100)}%`:null].filter(Boolean).map(t=>' · '+t).join('');
      return r.reason?`${TOOLS[tool]?.[0]??tool}: ${r.reason}`:`${TOOLS[tool]?.[0]??tool}${r.cost!=null?' · '+r.cost+' G':''}${mats(r.materials)}${extra}${r.bonuses?.length?' · '+r.bonuses.join(' · '):''}`;}
    if(state.phase==='siege') return 'Click oil stations or murder-hole gates to fire them. G rallies the keep, O pours oil, H drops stones. Drag with right mouse or Space to pan; wheel to zoom.';
    const s=this.summary;
    if(s&&state.phase==='prep') {
      if(s.workers.idle>0&&s.projects.length===0) return `${s.workers.idle===1?'One worker is':`${s.workers.idle} workers are`} available for construction. ${s.growth.message}`;
      return `${s.growth.message} Click to lay out construction, drag for walls. P pauses the settlement clock, F changes its speed.`;
    }
    return 'Click to build, drag for walls and roads. Select a workshop to see porter routes. Right-drag or Space-drag pans, wheel zooms, V toggles the overview.';
  }
  infoBox() {
    const state=this.state,s=state.structures.find(x=>x.id===this.selectedId);
    const project=this.selectedProjectId&&this.summary?.projects.find(p=>p.id===this.selectedProjectId);
    if(project) {
      const name=TOOLS[project.tool]?.[0]??project.tool;
      return `<strong>${esc(name)} · under construction</strong><span>${Math.round(project.progress*100)}% built · ${project.builders} builder${project.builders===1?'':'s'} on site</span>${project.status==='blocked'?`<span class="warn">${esc(project.reason)}</span>`:project.builders?'':'<span class="muted">Waiting for builders</span>'}<button data-action="cancelProject" data-value="${project.id}">Cancel · full refund</button>`;
    }
    if(s) {
      const name=s.variant==='watch'?TOOLS.watchtower[0]:TOOLS[s.type]?.[0]??s.type,lines=[`<strong>${esc(name)}</strong>`,`<span>${s.destroyed?'In ruins':`${Math.ceil(s.hp)} / ${s.maxHp} HP`}</span>`];
      const job=this.economy&&CONFIG.castle.economy.jobs[s.type];
      if(job) {const on=this.economy.villagers.filter(v=>v.targetId===s.id),working=on.filter(v=>v.status==='working').length;
        lines.push(`<span>${working} of ${job.slots} workers on site${on.length>working?` · ${on.length-working} on the way`:''}</span>`);
        if(s.yieldFactor!=null&&job.tile) lines.push(`<span>${job.tile==='T'?'Forest':'Rock'} nearby: ${Math.round(s.yieldFactor*100)}% yield</span>`);}
      const ammo=capacity(s,'ammo'),rep=capacity(s,'repair');
      if(ammo) lines.push(`<span>Ammunition ${Math.floor(s.stock?.ammo??0)} / ${ammo}</span>`);
      if(rep) lines.push(`<span>Repair materials ${Math.floor(s.stock?.repair??0)} / ${rep}</span>`);
      if(s.supplyStatus==='cutoff') lines.push(`<span class="warn">${esc(state.castle.requests?.[`${s.id}|ammo`]?.reason??'Supply cut off')}</span>`);
      if(s.type==='tower'&&s.outOfAmmo) lines.push('<span class="warn">Out of arrows — waiting for a porter</span>');
      if(state.phase==='siege'&&s.type==='oil'){const o=this.game.api.oilStatus(s.id);lines.push(`<span>${o.charges??0} charges · ${esc(o.reason)}</span><button data-action="bestOil">Pour (O)</button>`);}
      if(state.phase==='siege'&&s.murderHoles){const o=this.game.api.murderHoleStatus(s.id);lines.push(`<span>Murder holes: ${esc(o.reason)}</span>`);}
      if(s.type==='golem'&&state.phase==='siege') lines.push(`<button data-action="releaseGolem" data-value="${s.id}">Release golem</button>`);
      if(this.routes) {lines.push(...this.routes.bonuses.map(b=>`<span class="bonus">＋ ${esc(b)}</span>`));}
      if(s.destroyed&&state.phase==='prep') lines.push(`<span>Rebuild with Repair: ${this.game.api.repairPrice(s.x,s.y)} G</span>`);
      return lines.join('');
    }
    if(this.tool&&TOOLS[this.tool]) {const cost=costText(this.tool,!!this.economy),hp=this.tool==='keep'?CONFIG.castle.keep.hp:this.tool==='watchtower'?CONFIG.castle.watchtower.hp:CONFIG.structures[this.tool]?.hp;return `<strong>${esc(TOOLS[this.tool][0])}</strong>${cost||hp?`<span>${cost}${hp?(cost?' · ':'')+hp+' HP':''}</span>`:''}<span>${esc(TOOLS[this.tool][2])}</span>`;}
    return '<strong>Inspect</strong><span>Select a building. Workshops and depots show porter routes and delivery times.</span>';
  }
  garrisonRows(live) {
    const state=this.state,cap=this.game.api.garrisonCapacity(),r=state.castle.roster;
    const row=(label,have,max,extra='')=>`<div class="g-row"><span>${label}</span><b>${have}${max!=null?' / '+max:''}</b>${extra}</div>`;
    if(!live) return row('Footmen',r.footmen,cap.footmen)+row('Archers',r.archers,cap.archers)+row('Cavalry',r.cavalry,cap.cavalry)+row('Militia (houses)',militiaCount(state),null);
    const group=(label,list)=>{const up=list.filter(u=>u.hp>0),stations={};for(const u of up){const k=u.wallNodeId?'Battlements':u.healingJourney?'Infirmary':u.station??'Keep';stations[k]=(stations[k]??0)+1;}
      return row(label,up.length,list.length,`<small>${Object.entries(stations).map(([k,v])=>`${esc(k)} ${v}`).join(' · ')||'—'}</small>`);};
    const archers=state.archers.filter(u=>u.hp>0),low=archers.filter(u=>(u.quiver??0)<CONFIG.castle.quiverRefill).length;
    return group('Footmen',state.guards)+group('Archers',state.archers)+(archers.length?`<div class="g-note ${low?'warn':''}">${low?`${low} archers low on arrows — fire slowed`:'Quivers supplied'}</div>`:'')+group('Cavalry',state.cavalry)+group('Militia',state.militia);
  }
  prepPanel() {
    const state=this.state,api=this.game.api;
    if(!state.castle.keepPlaced) return `<section class="panel"><h3>Your fortress</h3><p>Every castle starts with its keep. Choose the site carefully: the keep is permanent, and the whole settlement will grow around it.</p><p>The river guards part of the east, but the north, west and south lie open.</p></section>`;
    const food=api.foodBalance(),cost=api.recruitCost(),warnings=api.castleWarnings(),ready=api.readiness().every(r=>r.ok);
    const skills=state.castle.skillPoints>0?`<section class="panel"><h3>Engineering · ${state.castle.skillPoints} point${state.castle.skillPoints>1?'s':''}</h3>${CASTLE_SKILLS.map(k=>`<div class="g-row"><span>${esc(k)}</span><b>${state.skills[k]}</b><button data-action="skill" data-value="${k}" ${state.skills[k]>=CONFIG.frontier.skills.max?'disabled':''}>+1</button></div>`).join('')}</section>`:'';
    const routes=this.routes?`<section class="panel"><h3>${esc(TOOLS[this.routes.type][0])} supply routes</h3><div class="g-row"><span>Stock</span><b>${Math.floor(this.routes.stock.ammo??0)} ammo · ${Math.floor(this.routes.stock.repair??0)} repair</b></div>${this.routes.routes.length?this.routes.routes.map(r=>`<div class="route ${r.status}"><span>${esc(TOOLS[r.type]?.[0]??r.type)} (${r.x}, ${r.y})</span><b>${r.reachable?r.eta+' s':'unreachable'}</b></div>`).join(''):'<p>No towers, stairs, gates or oil stations to supply yet.</p>'}${this.routes.bottlenecks.length?`<p class="warn">${this.routes.bottlenecks.length} narrow bottleneck${this.routes.bottlenecks.length>1?'s':''} shared by several routes (!)</p>`:''}<p class="legend"><i class="fast"></i>fast <i class="slow"></i>slow <i class="far"></i>far <i class="blocked"></i>unreachable</p></section>`:'';
    const sum=this.summary;
    const recruitNote=sum?`<p class="muted">Each recruit is a villager who leaves the workforce.</p>`:'';
    const supplies=sum?`<section class="panel"><h3>Supplies</h3><div class="g-row"><span>Porters in battle</span><b>${porterTarget({...state,inhabitants:[]})}</b></div><p class="muted">Select an armory, blacksmith, depot or the keep to see porter routes.</p></section>`:
      `<section class="panel"><h3>Supplies</h3><div class="g-row"><span>Food</span><b class="${food.surplus<0?'short':''}">${food.supply} for ${food.demand}</b></div><div class="g-row"><span>Porters</span><b>${porterTarget({...state,inhabitants:[]})}</b></div><p class="muted">Select an armory, blacksmith, depot or the keep to see porter routes.</p></section>`;
    return `${sum?this.settlementPanel(sum):''}<section class="panel"><h3>Garrison</h3>${this.garrisonRows(false)}<button data-action="recruit" ${cost?'':'disabled'}>Recruit to capacity · ${cost} G</button>${recruitNote}</section>
      ${supplies}
      ${routes}${skills}
      <section class="panel"><h3>Next: ${esc(api.castleSiege().name)}</h3>${warnings.map(w=>`<p class="warn">${esc(w)}</p>`).join('')||'<p class="muted">No warnings.</p>'}<button data-action="scout">Scout report</button></section>`;
  }
  settlementPanel(sum) {
    const good=sum.growth.code==='growing',meter=(label,value)=>`<div class="s-meter"><span>${label}</span><i><b style="width:${Math.max(0,Math.min(100,value))}%" class="${value<35?'low':value<60?'mid':'high'}"></b></i><em>${pct(value)}</em></div>`;
    const net=Math.round((sum.food.perDay-sum.food.consumption)*10)/10;
    const jobs=['food','timber','stone','build'].map(c=>`<div class="job-row"><span>${JOB_LABELS[c]}</span><b>${sum.workers.byJob[c]}</b><span class="levels">${['off','low','normal','high'].map(l=>`<button data-action="jobPriority" data-value="${c}:${l}" class="${sum.priorities[c]===l?'active':''}" title="${JOB_LABELS[c]} priority: ${l}">${LEVEL_LABELS[l]}</button>`).join('')}</span></div>`).join('');
    const projects=sum.projects.slice(0,5).map(p=>`<div class="project ${p.status}"><span>${esc(TOOLS[p.tool]?.[0]??p.tool)}${p.builders?` · ${p.builders}⚒`:''}</span><i><b style="width:${Math.round(p.progress*100)}%"></b></i><button class="x" data-action="cancelProject" data-value="${p.id}" title="Cancel and refund">×</button></div>`).join('');
    const messages=sum.messages.slice(-3).reverse().map(m=>`<li>${esc(m.text)}</li>`).join('');
    return `<section class="panel settlement"><h3>Settlement · day ${sum.day}</h3>
      <p class="growth ${good?'ok':'warn'}">${esc(sum.growth.message)}${good&&sum.growth.ratePerDay?` <small>(~${sum.growth.ratePerDay}/day)</small>`:''}</p>
      <div class="g-row"><span>People / housing</span><b>${sum.population} / ${sum.housing}${sum.arriving?` · ${sum.arriving} arriving`:''}</b></div>
      <div class="g-row"><span>Food per day</span><b class="${net<0?'short':''}">+${sum.food.perDay} / −${sum.food.consumption}</b></div>
      ${meter('Safety',sum.safety)}${meter('Happiness',sum.happiness)}
      <h4>Workers · ${sum.workers.total}${sum.workers.idle?` · ${sum.workers.idle} idle`:''}</h4>${jobs}
      ${projects?`<h4>Construction · ${sum.projects.length}</h4>${projects}${sum.projects.length>5?`<p class="muted">+${sum.projects.length-5} more queued</p>`:''}`:''}
      ${messages?`<ul class="settle-log">${messages}</ul>`:''}</section>`;
  }
  battlePanel() {
    const state=this.state,api=this.game.api,rally=api.rallyStatus();
    const oil=state.structures.filter(s=>alive(s)&&s.type==='oil'),holes=state.structures.filter(s=>alive(s)&&s.murderHoles);
    const readyOil=oil.filter(s=>api.oilStatus(s.id).ready).length,readyHoles=holes.filter(s=>api.murderHoleStatus(s.id).ready).length;
    const porters=state.porters??[],busy=porters.filter(p=>p.hp>0&&p.job).length,dead=porters.filter(p=>p.hp<=0).length;
    const cut=Object.entries(state.castle.requests??{}).filter(([,r])=>r.status==='cutoff');
    const golems=state.structures.filter(s=>alive(s)&&s.type==='golem');
    const pri=state.castle.priority;
    return `<section class="panel defenses"><h3>Emergency actions</h3>
      <button class="rally ${rally.ready?'ready':''}" data-action="rally" ${rally.ready?'':'disabled'}>Rally the Keep <kbd>G</kbd><small>${esc(rally.reason)}</small></button>
      ${oil.length?`<button data-action="bestOil" ${readyOil?'':'disabled'}>Pour oil <kbd>O</kbd><small>${readyOil} of ${oil.length} ready over enemies</small></button>`:''}
      ${holes.length?`<button data-action="bestHoles" ${readyHoles?'':'disabled'}>Murder holes <kbd>H</kbd><small>${readyHoles} of ${holes.length} gates with enemies below</small></button>`:''}
      ${golems.map(g=>`<button data-action="releaseGolem" data-value="${g.id}" ${g.golemState&&g.golemState!=='dormant'?'disabled':''}>Release golem (${g.x}, ${g.y})</button>`).join('')}
      </section>
      <section class="panel"><h3>Garrison</h3>${this.garrisonRows(true)}</section>
      <section class="panel"><h3>Porters · ${busy} busy · ${porters.length-busy-dead} idle${dead?` · ${dead} lost`:''}</h3>
      <div class="priority">${['balanced','towers','walls','repairs'].map(m=>`<button data-action="priority" data-value="${m}" class="${pri===m?'active':''}">${m}</button>`).join('')}</div>
      ${cut.slice(0,4).map(([k,r])=>{const s=state.structures.find(x=>x.id===k.split('|')[0]);return `<p class="warn">${esc(TOOLS[s?.type]?.[0]??'Post')}${s?` (${s.x}, ${s.y})`:''}: ${esc(r.reason)}</p>`;}).join('')}
      <p class="muted">${state.castle.stats?.deliveries??0} deliveries this siege</p></section>`;
  }
  actionsBar() {
    const state=this.state,api=this.game.api;
    const common=`<button class="quiet" data-action="overview" title="Toggle overview (V)">OVERVIEW <kbd>V</kbd></button><button class="quiet" data-action="zoomOut">−</button><button class="quiet" data-action="zoomIn">+</button>`;
    if(state.phase==='prep') {
      const ready=api.readiness().every(r=>r.ok),repair=api.repairCost();
      const econ=this.economy,clock=econ?`<button class="quiet" data-action="settleSpeed" data-value="${econ.speed===0?(this.previousSettleSpeed??1):0}">${econ.speed===0?'RESUME':'PAUSE'} <kbd>P</kbd></button>${[1,2,4].map(n=>`<button class="speed ${econ.speed===n?'active':''}" data-action="settleSpeed" data-value="${n}">${n}×</button>`).join('')}`:'';
      return `${common}${clock}<button class="quiet" data-action="save">SAVE</button><button class="quiet" data-action="title">TITLE</button><button data-action="repairAll" ${repair?'':'disabled'}>Repair all · ${repair} G</button><button class="primary" data-action="start" ${ready?'':'disabled'}>${econ?'FACE':'START'} SIEGE ${state.siegeIndex}${econ?' NOW':''}</button>`;
    }
    if(state.phase==='siege') return `${common}<button class="quiet" data-action="pause">${state.speed===0?'RESUME':'PAUSE'} <kbd>P</kbd></button>${[1,2,4].map(n=>`<button class="speed ${state.speed===n?'active':''}" data-action="speed" data-value="${n}">${n}×</button>`).join('')}`;
    return common;
  }
  scoutCard() {
    const state=this.state,s=this.game.api.castleSiege();
    return `<div class="result-card castle-card"><div class="eyebrow">SCOUT REPORT · SIEGE ${state.siegeIndex}</div><h2>${esc(s.name)}</h2><ul class="scout-list">${state.scoutReport.bullets.map(b=>`<li>${esc(b)}</li>`).join('')}</ul>${this.economy?`<p class="muted">They will arrive in about ${Math.ceil(this.summary?.daysUntilSiege??0)} days. The settlement clock runs while you build — pause it with P.</p>`:''}<button class="primary" data-action="dismissScout">${state.castle.keepPlaced?'Prepare the castle':'Begin building'}</button></div>`;
  }
  resultsCard() {
    const state=this.state,r=state.results;if(!r) return '';
    const victory=r.result==='victory',lost=Object.entries(r.losses).filter(([,n])=>n>0).map(([k,n])=>`${n} ${k}`).join(', ')||'none';
    const destroyed={};for(const d of r.destroyed) destroyed[d.type]=(destroyed[d.type]??0)+1;
    const final=victory&&state.siegeIndex===3;
    return `<div class="result-card castle-card"><div class="eyebrow">SIEGE ${r.siegeIndex} · ${esc(r.name)}</div><h2>${victory?(final?'The castle endures':'The castle holds'):'The keep has fallen'}</h2>
      <div class="result-row"><span>Enemies defeated</span><b>${r.enemiesDefeated}</b></div>
      <div class="result-row"><span>Bounties already earned</span><b>${G(r.bountyGold)}</b></div>
      <div class="result-row"><span>Keep</span><b>${Math.ceil(r.keepHp)} / ${r.keepMaxHp} HP</b></div>
      <div class="result-row"><span>Structures lost</span><b>${Object.entries(destroyed).map(([k,n])=>`${n} ${esc(TOOLS[k]?.[0]??k)}`).join(', ')||'none'}</b></div>
      <div class="result-row"><span>Fallen</span><b>${esc(lost)}${r.civiliansLost?`, ${r.civiliansLost} civilians`:''}</b></div>
      <div class="result-row"><span>Supply deliveries</span><b>${r.deliveries}${r.cutoffs?` · ${r.cutoffs} cut off`:''}</b></div>
      ${r.income.map(l=>`<div class="result-row"><span>${esc(l.label)}</span><b>+${G(l.amount)}</b></div>`).join('')}
      ${victory?`<div class="result-row total"><span>Treasury after income</span><b>${G(state.gold+r.payout)}</b></div><p>${final?'Three sieges survived. The host will keep coming — continue to defend the same castle.':'Survivors stay. Ruins remain until you repair or clear them.'}${r.skillPoint?' You earned an engineering point.':''}</p><button class="primary" data-action="continue">Repair and prepare for siege ${r.siegeIndex+1}</button>`:
      `<p>Your castle as it stood before this siege is saved. Try a different defense.</p><button class="primary" data-action="retry">Retry siege ${r.siegeIndex}</button>`}
      <button class="quiet" data-action="inspect">Inspect battlefield</button><button class="quiet" data-action="title">Back to title</button></div>`;
  }
}
