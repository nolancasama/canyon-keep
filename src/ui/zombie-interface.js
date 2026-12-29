import { CONFIG } from '../config.js';
import { ZOMBIE_SIZE } from '../data/zombie/map.js';
import { CAMPAIGN_UNLOCK_KEYS, KEEP_UNLOCKS, UNLOCKS } from '../data/zombie/progression.js';
import { VIEW, TILE, soldierGeometry, visibleCandidate } from '../render/zombie-renderer.js';
import { buildingName } from './zombie-survival-view.js';
import { carriesDeck, fromKeep, graph, N, pieceHeight, surfaceHeight, trenchStatus } from '../sim/zombie/graph.js';
import { allUnlocked, campaignStage, garrisonCap, lockedTool, siegeTitle, unlocked, unlocksAtLevel } from '../sim/zombie/progression.js';
import { garrisonStatus } from '../sim/zombie/garrison.js';
import { zombieSave } from './zombie-save.js';
import { rangeOf, sniperModes } from '../sim/zombie/combat.js';
import { CommandPanel } from './zombie-command-panel.js';
import { DebugPanel } from './zombie-debug-panel.js';
import { compassLocation, deriveZombieAlerts } from './zombie-alerts.js';
import { EconomyPanel } from './zombie-economy-panel.js';
import { isVisiblePoint, seenHeapMass, siteDiscovered, visibility, visibleZombies } from '../sim/zombie/fog.js';
import { scentAt, scentedAssets } from '../sim/zombie/scent.js';
import { siteAt } from '../sim/zombie/terrain.js';

const WORLD=ZOMBIE_SIZE*TILE;
const SOLDIER_UNLOCK={archer:'archer',sniper:'sniper',flamer:'flamethrower'};
const SOLDIER_NAME={archer:'Rifleman',sniper:'Sniper',flamer:'Flamethrower'};
// Order feedback on the map (SPEC §16.45).
const CIVILIAN_GLYPH={move:'👣',clear:'⛏',salvage:'⛏',build:'🔨',farm:'🌾',shelter:'⌂',deliver:'📦'};
const SOLDIER_GLYPH={archer:'➶',sniper:'◎',flamer:'🔥'};
const SOLDIER_HINT={archer:'Reliable rifle: 7 tiles (+2 on a wall), steady fire.',sniper:`Rifle: ${CONFIG.zombie.sniper.range} tiles (+2 on a wall), ${CONFIG.zombie.sniper.damage} damage every ${CONFIG.zombie.sniper.seconds} s, ${CONFIG.zombie.sniper.ammo} rounds a siege. Helpless at arm's length.`,flamer:`Flame cone: ${CONFIG.zombie.flamer.range} tiles, sets crowds alight, ${CONFIG.zombie.flamer.bursts} bursts a siege. Burns friends in the cone, wooden gates and bridges; burned bodies are worth less.`};
const MODE_NAME={brute:'Brutes',runner:'Runners',shambler:'Shamblers',climbers:'Climbers',gate:'Gate attackers',keep:'Nearest the keep',nearest:'Nearest'};
const esc=value=>String(value).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const html=(element,value)=>{
  if(element&&element._html!==value&&!element.contains?.(document.activeElement)){
    element._html=value;element.innerHTML=value;
  }
};
const meter=(label,value,max)=>`<span class="meter" role="meter" aria-label="${label}" aria-valuemin="0" aria-valuenow="${value}" aria-valuemax="${max}"><i style="width:${100*value/max}%"></i></span>`;
const salvage=value=>`${Math.floor(value)} salvage`;
// The adaptive Scuttle Connector tool names what each valid tile becomes:
// one tile says its type, height and whether it converts a wall.
const connectorLabel=(cells,cost)=>{
  const ok=cells.filter(c=>c.ok),name=t=>t==='highconnector'?'High connector':'Connector';
  if(ok.length===1){const c=ok[0];return `${name(c.type)} · height ${c.height}${c.from?` · converts ${c.from==='highwall'?'high wall':'wall'}`:''} · ${salvage(cost)}`;}
  if(ok.length>1){const high=ok.filter(c=>c.type==='highconnector').length,low=ok.length-high;
    return `${[low?`${low} connector${low>1?'s':''}`:'',high?`${high} high`:''].filter(Boolean).join(' + ')} · ${salvage(cost)}`;}
  const c=cells[0];return c?.reason?`${c.type?`${name(c.type)} · `:''}${c.reason}`:salvage(cost);
};
const health=(hp,max)=>`<p>${Math.ceil(hp)} / ${max} HP</p>${meter('Health',Math.ceil(hp),max)}`;
const hintText={
  soldier:'Shift-click to add or remove soldiers from your selection.',
  wall:'Drag to build a wall line and leave a route to the keep.',
  stairs:'Soldiers enter stairs from the side marked by the arrow.',
  fallback:'Choose a position your soldiers can retreat to.',
  group:'Give your group a name so you can find it quickly.',
  orders:'Choose when the order fires and what the group does.',
  start:'Watch the alerts for threats you can jump to on the map.',
};
const hintStorageKey='zombie-hints';
const toolShortcuts={stairs:'R rotates',repair:'R selects',demolish:'X selects'};
function readHints(){
  try{
    const saved=JSON.parse(globalThis.localStorage.getItem(hintStorageKey));
    return new Set(Array.isArray(saved)?saved:[]);
  }catch{return new Set();}
}
const pieces=new Set(['wall','highwall','halfwall','ditch','walkway','gate','highgate','stairs','bridge','drawbridge','connector','charge','farm','house','granary']);
const singles=new Set(['stairs','charge','farm','house','granary']);
const clearanceTools=new Set(['clearance','cancelClearance']);
const stairTypes=new Set(['stairs','highstairs','walkwaystairs']);
const connectorTypes=new Set(['connector','highconnector']);
const directions=['n','e','s','w'];
const spans=new Set(['bridge','drawbridge']);
const releasedUnlocks=level=>unlocksAtLevel(level).filter(key=>CAMPAIGN_UNLOCK_KEYS.has(key));
const tools={select:['Inspect / select','↖','Click a soldier, wall, gate or bridge to inspect it.'],wall:['Wall','▥','Drag a wall line. Leave a ground route or gate to the keep.'],gate:['Gate','⛩','Automatic friendly passage; Hold Open lets everyone through; Locked refuses passage.'],highgate:['High Gate','⛩','Drag between high battlements, or upgrade a standard gate. Deck height 3.'],bridge:['Flying Bridge','⌒','Drag between walls, walkways or roofs across open ground. Units cross above while the ground stays open below.'],drawbridge:['Drawbridge','⊓','A shorter, dearer span you can raise in battle (3 s) to cut the walkway. Anyone still on it falls.'],connector:['Scuttle Connector','╫','A marked wall joint. Build on open ground, or drag over walls or walkways to convert them: a high wall becomes a high connector. Detonate in battle to leave a blocking rubble plug.'],post:['Soldier post','➶','Select soldiers (click, Shift-click or drag a box), then click a spot or drag along a wall to spread them out. The keep roof is always reachable through its own door.'],demolish:['Demolish','×','Click or drag across structures. Full refund for work built this preparation, 75% for older work, scaled by remaining health.'],repair:['Repair','+','Repair damaged pieces or rebuild ruins and rubble.']};
const toolCategories=[
  ['Fortifications',['halfwall','ditch','wall','walkway','highwall','gate','highgate','stairs','bridge','drawbridge','connector','charge']],
];

Object.assign(tools,{
  highwall:['High Wall','▥','Drag a high wall line, or upgrade an intact standard wall. Deck height 3.'],
  halfwall:['Half Wall','▱','Drag low stone obstacles. Both factions must vault them; zombies wear them down.'],
  ditch:['Ditch','▰','Drag trenches on open ground. Corpses gradually fill them.'],
  walkway:['Walkway','┅','Drag a raised timber deck over open ground. Soldiers cross and fight on it while the horde walks beneath; reach it from a wall stair. A crowd under a manned walkway wears its posts down.'],
  stairs:['Stairs','≡','Convert an intact wall or walkway, or build beside a matching salvage roof. The arrow marks the ground entrance; R turns it.'],
  charge:['Explosive Charge','✸','Click open ground to bury a charge. It fires when enough zombies gather (Proximity) or on your order (Manual). Hurts walls and riflemen too.']
});
tools.wall[0]='Steel Wall';tools.highwall[0]='Concrete Wall';tools.halfwall[0]='Pallet Barricade';tools.ditch[0]='Trench';
Object.assign(tools,{
  farm:['Farm','♧','A 4×4 crop field. Assign up to two workers in Economy; access to food storage sets yield. Needs cleared ground.'],
  house:['House','⌂','A 2×2 home with a roof deck for two soldiers. R rotates the integrated ladder.'],
  granary:['Granary','▤','A 2×2 food store. Nearby farms and houses use its ground supply routes.'],
  replant:['Replant','♧','Click a farm to restore missing crop for salvage.'],
  clearance:['Clear Rubble','▧','Q selects. Click one rubble tile or drag a rectangle; Shift+drag marks a line. Only explored rubble is marked. Workers clear designated tiles during preparation and the aftermath shift; salvage sites cannot be cleared.'],
  cancelClearance:['Cancel Clearance','⊘','Shift+Q selects. Click or drag a rectangle (Shift+drag for a line) to cancel designations and discard their progress.'],
});
for(const key of ['wall','highwall','gate','highgate','house','granary'])tools[key][2]+=' Needs cleared ground.';
tools.wall[2]+=' Over a walkway, converts it for the difference in price; clear the rubble beneath first.';
tools.walkway[2]+=' Can cross rubble without clearing it.';
toolShortcuts.house='R rotates ladder';
toolShortcuts.clearance='Q selects';toolShortcuts.cancelClearance='Shift+Q selects';

export class ZombieInterface {
  constructor(game,canvas,audio) {
    this.game=game;this.canvas=canvas;this.audio=audio;
    this.root=document.getElementById('zombie-app');
    this.el=Object.fromEntries(['resources','palette','side','status','pending','phase-actions','keep','clock','modal','menu','info','actions','alerts','alert-announcement','civilian-menu'].map(id=>[id,document.getElementById(`zombie-${id}`)]));
    this.camera={x:(WORLD-VIEW.width)/2,y:(WORLD-VIEW.height)/2,zoom:1};
    this.tool='select';this.sideTab='build';this.sideCollapsed=false;this.menuOpen=false;this.menuSpeed=null;this.rosterFilter='all';this.hover=null;this.pointer=null;this.hoverUnitId=null;this.hoverElapsed=0;this.intent={kind:'none'};this.previewCells=[];this.lineCost=0;
    // The stair preview faces the side with the shortest walk from the keep
    // until R chooses a direction by hand.
    this.stairDir='n';this.stairAuto=true;this.accessPlan=null;this.cutStairs=new Set();
    this.selectedIds=new Set();this.reserveSelection=new Set();this.startReserveModal=false;this.personnelModal=null;this.repairAllHover=false;this.selectedStructureId=null;this.previewAnchors=[];this.bridgePlan=null;this.coverageVisible=false;
    this.coverageData=null;this.observation=null;this.blockedEntries=[];this.readiness=null;
    this.pointers=new Map();this.drag=null;this.pan=null;this.pinch=null;this.spaceHeld=false;
    this.gestureEffects=[];this.cursorLabel='';this.clearancePreview=null;this.selectedSiteId=null;
    // Direct civilian control (SPEC §16.45): the selected civilians (the first
    // is the one the panel describes) and an open action menu.
    this.civilianIds=new Set();this.civilianMenu=null;this.civilianActionCheck=null;
    this.lastState=null;this.lastPhase='';this.dataKey='';this.observationClock=0;this.refreshClock=0;
    this.toast=null;this.message='';this.messageUntil=0;this.movePending=false;this.saved=false;
    this.preparationFinish=null;
    this.seenHints=readHints();this.alerts=[];this.alertNew=new Map();
    this.command=new CommandPanel(this);this.debug=new DebugPanel(this);this.economy=new EconomyPanel(this);
    document.getElementById('zombie-advanced').addEventListener('toggle',e=>{if(this.command.open!==e.currentTarget.open)this.command.toggle(e.currentTarget.open);});
    for(const type of ['click','change','pointerdown','pointerup'])this.root.addEventListener(type,e=>{if(this.preparationFinish){e.preventDefault();e.stopImmediatePropagation();}},true);
    this.root.addEventListener('change',e=>{if(e.target.matches?.('[data-sniper-mode]')){const r=this.api.setTargetMode([...this.selectedIds],e.target.value);this.handleResult(r,r.ok?`Snipers target ${MODE_NAME[e.target.value].toLowerCase()} first`:null);if(this.state.phase==='live')this.save();this.refresh();}});
    this.root.addEventListener('click',e=>{if(this.toggleRepairOptions(e))return;const button=e.target.closest('[data-action]');if(this.menuOpen&&!this.el.menu.contains?.(button))return;if(button&&!button.disabled&&(button.getAttribute('aria-disabled')!=='true'||['undo','redo'].includes(button.dataset.action))){this.audio?.unlock();this.rosterClick(button.dataset.action,button.dataset.value,e.shiftKey,e.detail);}const tool=e.target.closest('[data-tool]');if(!this.menuOpen&&tool?.dataset.tool&&!tool.disabled)this.select(tool.dataset.tool);});
    this.root.addEventListener('pointerover',e=>{const on=!!e.target.closest?.('[data-action="repairAll"]:enabled');if(on!==this.repairAllHover)this.repairAllHover=on;});
    this.root.addEventListener('pointerleave',()=>{this.repairAllHover=false;});
    document.addEventListener('focusin',e=>{if(this.menuOpen&&!this.el.menu.contains?.(e.target))this.el.menu.querySelector?.('[data-action="resume"]')?.focus();});
    const startHint=e=>{
      if(!this.active()||!e.target.closest('[data-action="start"]:enabled'))return;
      this.showHint('start',()=>this.readiness?.ok,3200);this.renderPending();
    };
    this.el['phase-actions'].addEventListener('focusin',startHint);
    this.el['phase-actions'].addEventListener('pointerover',startHint);
    canvas.addEventListener('pointerdown',e=>this.pointerDown(e));
    canvas.addEventListener('pointermove',e=>this.pointerMove(e));
    canvas.addEventListener('pointerup',e=>this.pointerUp(e));
    canvas.addEventListener('pointercancel',e=>{this.pointers.delete(e.pointerId);this.drag=null;this.box=null;this.deploy=null;this.pan=null;this.pinch=null;this.commandPress=null;this.refreshPointer();});
    canvas.addEventListener('pointerleave',()=>{this.pointer=null;this.hoverUnitId=null;this.hoverElapsed=0;this.intent={kind:'none'};if(!this.drag&&!this.pan){this.hover=null;this.previewCells=[];}this.updateCursor();});
    canvas.addEventListener('wheel',e=>{if(!this.active()||this.menuOpen)return;e.preventDefault();const p=this.canvasPoint(e);this.zoomAt(p.x,p.y,e.deltaY<0?1.15:1/1.15);},{passive:false});
    canvas.addEventListener('contextmenu',e=>e.preventDefault());
    if(typeof ResizeObserver!=='undefined'&&canvas.parentElement?.parentElement)new ResizeObserver(()=>this.fitView()).observe(canvas.parentElement.parentElement);
    document.addEventListener('keydown',e=>{if(this.active())this.keydown(e);});
    document.addEventListener('keyup',e=>this.keyup(e));
    window.addEventListener('blur',()=>{this.spaceHeld=false;this.pointers.clear();this.pan=null;this.drag=null;this.box=null;this.deploy=null;this.pinch=null;this.commandPress=null;this.refreshPointer();});
  }
  // The Repair All options disclosure survives toolbar re-renders: it is
  // toggled here, synchronously, so a re-render between press and the async
  // toggle event cannot close it again.
  toggleRepairOptions(e){
    const summary=e.target.closest?.('.zombie-repair-block summary');if(summary?.tagName!=='SUMMARY')return false;
    e.preventDefault?.();this.repairOptionsOpen=!this.repairOptionsOpen;if(summary.parentElement)summary.parentElement.open=this.repairOptionsOpen;return true;
  }
  get state(){return this.game.state;}
  get selectedConnectorId(){return connectorTypes.has(this.selectedStructure()?.type)?this.selectedStructureId:null;}
  set selectedConnectorId(id){this.selectedStructureId=id;}
  selectedStructure(){return this.selectedStructureId==null?null:this.state.zombie.structures.find(s=>s.id===this.selectedStructureId)??null;}
  get keepSelected(){return this.selectedStructureId==='keep';}
  onKeep(tile){const k=this.state.zombie.keep;return tile.x>=k.x&&tile.y>=k.y&&tile.x<k.x+k.w&&tile.y<k.y+k.h;}
  get api(){return this.game.api.zombie;}
  get finishingPreparation(){return !!this.preparationFinish;}
  alarmButton(){
    const z=this.state.zombie,on=!!z.alarm?.active,a=this.api.evacuationStatus?.();
    const detail=on&&a?` · ${a.sheltered} sheltered${a.evacuating?`, ${a.evacuating} on the way`:''}${a.cutOff?`, ${a.cutOff} cut off`:''}`:'';
    return `<button class="zombie-alarm${on?' sounding':''}" data-action="alarm" aria-pressed="${on}" title="${on?'Send civilians back to their work':'Every civilian stops work and walks to the keep'}">${on?'All clear':'Sound alarm'} [A]</button>${detail?`<span class="zombie-alarm-status${a.cutOff?' warn':''}">${esc(detail.slice(3))}</span>`:''}`;
  }
  get deploymentState(){return Object.freeze({active:this.state.phase==='live'&&this.reserveSelection.size>0,selected:Object.freeze([...this.reserveSelection]),confirmingStart:this.startReserveModal});}
  get pointerState(){return Object.freeze({kind:this.intent.kind,unitId:this.intent.unit?.id??null,structureId:this.intent.structure?.id??null,valid:this.intent.valid,hoverUnitId:this.hoverUnitId,cursor:this.cursor,panning:!!this.pan,dragging:!!(this.drag||this.box||this.deploy||this.pinch)});}
  active(){return this.state.stageId==='zombie'&&this.state.phase!=='title';}
  toolPrice(key){
    if(key==='stairs')return this.api.price('stairs')-this.api.price('wall');
    return this.api.price(key);
  }
  buildPalette(){
    // Locked technology stays visible: price, the keep level it needs and why
    // it is unavailable (DESIGN_DECISIONS 2026-12-23).
    const category=(name,buttons)=>`<section class="zombie-tool-category"><h2>${esc(name)}</h2>${buttons.join('')}</section>`;
    const economyCategories=[['Settlement',['house','farm','granary']],['Reclamation',['clearance','cancelClearance']]];
    const lockedHQ=this.state.zombie.hq?.established===false;
    const available=this.sideTab==='economy'?(lockedHQ?economyCategories.slice(1):economyCategories):lockedHQ?[]:toolCategories;
    const categories=available.map(([name,keys])=>{
      const buttons=keys.map(key=>{
        const [label,icon,description]=tools[key],lock=lockedTool(this.state,key);
        const price=pieces.has(key)?`<small class="tool-price">${salvage(this.toolPrice(key))}</small>`:'';
        if(lock){
          const info=UNLOCKS[key],title=`${label} — Locked. ${lock.reason.replace(/^Locked: /,'')}. ${info.purpose.replace(/\barchers\b/g,'riflemen').replace(/\barcher\b/g,'rifleman')}`;
          return `<button class="tool locked" data-locked-tool="${key}" disabled aria-disabled="true" title="${esc(title)}"><span class="tool-icon" aria-hidden="true">🔒</span><span class="tool-name">${label}${price}<small class="tool-lock">Keep ${info.keep}</small></span></button>`;
        }
        return `<button class="tool" data-tool="${key}" title="${esc(description)}"><span class="tool-icon" aria-hidden="true">${icon}</span><span class="tool-name">${label}${price}</span></button>`;
      });
      return category(name,buttons);
    });
    const history=this.api.history();
    // Toolbar labels stay short; the title names the step Undo/Redo would replay.
    const historyTitle=(action,entry)=>entry?.reason??`${action==='undo'?'Undo':'Redo'}${entry?` ${entry.label}`:''} (${action==='undo'?'Ctrl+Z':'Ctrl+Y'})`;
    const controls=['undo','redo'].map(action=>`<button data-action="${action}" disabled>${action==='undo'?'↶ Undo':'↷ Redo'}</button>`).join('');
    const historyText=(action,entry)=>`${action==='undo'?'↶ Undo':'↷ Redo'}${entry?`: ${entry.label}`:''}`;
    html(this.el.palette,categories.join(''));
    const management=document.getElementById('zombie-management');
    html(management,`<div class="zombie-management-row zombie-history-row">${controls}</div><div class="zombie-management-row"><button data-tool="repair" title="Repair, rebuild, restore or replant one structure. R selects.">Repair</button>${this.repairAllButton()}<button class="danger" data-tool="demolish" title="Click or drag across structures to demolish them. X selects.">Demolish</button></div>`);
    // The toolbar skips re-rendering while it holds focus, so its live state is patched in place.
    for(const action of ['undo','redo']){const button=management?.querySelector(`[data-action="${action}"]`),entry=history[action];if(button){if(button.textContent!==historyText(action,entry))button.textContent=historyText(action,entry);button.disabled=!entry;button.setAttribute('aria-disabled',String(!!entry&&!entry.ok));button.title=historyTitle(action,entry);}}
    for(const button of management?.querySelectorAll('[data-tool]')??[]){button.classList.toggle('active',this.tool===button.dataset.tool);button.setAttribute('aria-pressed',String(this.tool===button.dataset.tool));}
    const live=management?.querySelector('.zombie-repair-block');
    if(live){const next=document.createElement('div');next.innerHTML=this.repairAllButton();const fresh=next.firstElementChild;
      if(fresh&&live.innerHTML!==fresh.innerHTML)live.innerHTML=fresh.innerHTML;}
    this.paletteKey=this.unlockKey();
  }
  // Repair All (SPEC §16.20). The quote is cached per layout, treasury, keep
  // health and the chosen categories (all on by default).
  repairAllQuote(){
    const s=this.state,z=s.zombie,c=this.repairCategories??={damaged:true,destroyed:true,scuttled:true};
    const key=`${z.structureRevision}:${s.salvage}:${z.keep.hp}:${z.structures.length}:${c.damaged}${c.destroyed}${c.scuttled}`;
    if(this.repairQuoteCache?.state!==s||this.repairQuoteCache.key!==key)this.repairQuoteCache={state:s,key,value:this.api.repairAllQuote({categories:{...c}})};
    return this.repairQuoteCache.value;
  }
  repairAllButton(){
    const q=this.repairAllQuote(),whole=n=>Math.ceil(n-1e-9),plural=n=>`${n} structure${n===1?'':'s'}`;
    const names={damaged:['Damaged','Repair damaged structures: standing pieces and the keep, back to full health.'],
      destroyed:['Ruins','Rebuild destroyed structures: ruins rebuilt as they were, at their rebuild price. Bridges wait for their anchors.'],
      scuttled:['Scuttled','Restore scuttled connectors: detonated connectors rebuilt at their height, ready to blow again.']};
    const rows=Object.entries(q.categories).map(([key,c])=>`<button class="zombie-repair-cat${c.enabled?' on':''}" data-action="repairCategory" data-value="${key}" aria-pressed="${c.enabled}" title="${esc(names[key][1])}${c.blocked?` ${c.blocked} cannot be rebuilt yet.`:''}"><span>${c.enabled?'☑':'☐'} ${names[key][0]}</span><small>${c.count?`${c.count} · ${whole(c.cost)}`:'none'}</small></button>`).join('');
    const skipped=q.skipped.filter(s=>!/salvage/.test(s.reason));
    const note=skipped.length?`<p class="zombie-hint" title="${esc(skipped.map(s=>`${s.type} ${s.x},${s.y}: ${s.reason}`).join('\n'))}">${skipped.length} can't be rebuilt yet (anchors down)</p>`:'';
    const any=Object.values(q.categories).some(c=>c.enabled);
    let button;
    if(!q.count)button=`<button class="zombie-repair-all" data-action="repairAll" disabled title="${any?'Nothing to repair':'Choose at least one category'}">✚ Repair All<small>${any?'Nothing to repair':'Nothing selected'}</small></button>`;
    else if(q.affordable)button=`<button class="zombie-repair-all" data-action="repairAll" title="Repair, rebuild and restore the chosen categories in one step. Corpses stay where they lie. Undo reverses it.">✚ Repair All · ${whole(q.cost)} salvage<small>${plural(q.count)} · you have ${whole(q.salvage)}</small></button>`;
    else button=`<button class="zombie-repair-all short" data-action="repairAll" data-value="partial" ${q.partial.count?'':'disabled'} title="Not enough salvage for all ${q.count} (${whole(q.cost)} salvage, you have ${whole(q.salvage)}).">Repair Affordable · ${whole(q.partial.cost)} salvage<small>${q.partial.count} of ${q.count}</small></button>`;
    return `<div class="zombie-repair-block">${button}<details${this.repairOptionsOpen?' open':''}><summary>Repair All options</summary><div class="zombie-repair-cats" role="group" aria-label="Repair All categories">${rows}</div></details>${note}</div>`;
  }
  // Tiles Repair All would touch while its button is hovered; amber ones are out of reach.
  get repairHighlight(){
    if(!this.repairAllHover||this.state.phase!=='live')return null;
    const q=this.repairAllQuote();return q.count?{tiles:q.tiles,keep:q.keep?{...this.state.zombie.keep,included:q.keepIncluded}:null}:null;
  }
  repairAllFeedback(result,spent){
    const now=performance.now(),keep=this.state.zombie.keep,spots=result.repaired.slice(0,8).map(r=>r.keep?{x:keep.x+(keep.w-1)/2,y:keep.y+(keep.h-1)/2}:r);
    this.gestureEffects=this.gestureEffects.filter(e=>now-e.at<1200).slice(-7);
    spots.forEach((p,i)=>this.gestureEffects.push({x:p.x,y:p.y,at:now+i*60,amount:i===0?-spent:null,kind:'build'}));
    this.audio?.tone?.(300,.14,'triangle',.04,420);this.audio?.noise?.(.12,.02,900);
  }
  unlockKey(){const z=this.state.zombie;return `${this.state.siegeIndex}:${z.keep?.level}:${(z.blueprints??[]).some(bp=>bp.kind==='keep')}:${allUnlocked(this.state)}`;}
  recruitButton(kind){
    const q=this.api.recruitQuote(kind),civilian=kind==='survivor',name=civilian?'Civilian':SOLDIER_NAME[kind];
    const reason=q.reason;
    const z=this.state.zombie,count=[...z.archers,...z.reserve].filter(a=>a.hp>0).length;
    return `<button data-action="${civilian?'survivor':'recruit'}" data-value="${kind}" ${q.ok?'':'disabled'} title="${esc(reason||SOLDIER_HINT[kind]||'Recruit Civilian')}">${civilian?'':'%GLYPH% '}Recruit ${name}<small class="recruit-cost">${q.salvage?`${q.salvage} salvage · `:''}${q.food} food · ${civilian?`Civilian housing ${z.civilians.filter(c=>c.alive!==false).length} / ${this.economy.housing}`:`Soldiers ${count} / ${garrisonCap(this.state)}`}</small>${reason?`<small class="recruit-reason">${esc(reason)}</small>`:''}</button>`.replace('%GLYPH%',SOLDIER_GLYPH[kind]??'');
  }
  select(tool){
    if(this.state.phase!=='live'&&tool!=='select')return;
    if(this.state.zombie.hq?.established===false&&tool!=='select'&&!clearanceTools.has(tool)){
      this.notify('Establish headquarters first');return;
    }
    if(clearanceTools.has(tool))this.setSideTab('economy');
    if(pieces.has(tool))this.setSideTab(['farm','house','granary'].includes(tool)?'economy':'build');
    const locked=pieces.has(tool)&&lockedTool(this.state,tool);
    if(locked){this.handleResult(locked);return;}
    this.audio?.unlock();this.tool=this.tool===tool?'select':tool;this.stairAuto=true;this.movePending=false;this.fallbackPending=false;this.previewCells=[];
    if(pieces.has(tool)||clearanceTools.has(tool)||['repair','demolish','replant'].includes(tool)){this.selectedConnectorId=null;this.selectedSiteId=null;this.reserveSelection.clear();}
    if(tool==='wall')this.showHint('wall',()=>this.tool==='wall');
    this.preview();this.refresh();
  }
  // A build tool can only be active while Build shows; Post (placing soldiers)
  // is the Garrison's one tool. Leaving drops the tool and any unfinished gesture.
  toolAllowed(tool=this.tool,tab=this.sideTab){return ['select','repair','demolish'].includes(tool)||(tool==='post'?tab==='garrison':['farm','house','granary'].includes(tool)||clearanceTools.has(tool)?tab==='economy':tab==='build');}
  setSideCollapsed(collapsed){
    if(this.sideCollapsed===collapsed)return;this.sideCollapsed=collapsed;this.root.classList.toggle('sidebar-collapsed',collapsed);
    const parent=collapsed?document.querySelector?.('.zombie-wrap'):document.querySelector?.('.zombie-context');
    if(parent){
      const status=document.getElementById('zombie-survival-status');
      if(collapsed){
        parent.append(this.el['alert-announcement'],this.el.alerts);
        if(status)parent.append(status);
      }else{
        parent.prepend(this.el.alerts);
        if(status)parent.prepend(status);
        parent.prepend(this.el['alert-announcement']);
      }
    }
    if(typeof Event!=='undefined')window.dispatchEvent?.(new Event('resize'));
    this.fitView();
  }
  // The battlefield takes the shape of the space it has: logical height stays
  // 800, width follows the theater's aspect (1.6 = the original 1280×800, up to
  // 2.4), so collapsing the sidebar widens the view instead of letterboxing it.
  fitView(){
    const wrap=this.canvas.parentElement,theater=wrap?.parentElement;if(!theater?.clientWidth)return;
    const narrow=typeof window!=='undefined'&&window.innerWidth<=760,status=parseFloat(getComputedStyle(theater).getPropertyValue('--zombie-status-height'))||34;
    const aspect=narrow?1.6:Math.max(1.6,Math.min(2.4,theater.clientWidth/Math.max(1,theater.clientHeight-status-8)));
    const width=Math.round(800*aspect);if(width===VIEW.width)return;
    const c=this.camera;c.x+=(VIEW.width-width)/2/c.zoom;VIEW.width=width;wrap.style.setProperty('--zombie-aspect',String(width/800));this.clamp();
  }
  setSideTab(tab,expand=true){
    if(!['build','economy','garrison'].includes(tab))return;
    if(expand)this.setSideCollapsed(false);
    if(tab!=='garrison'&&this.reserveSelection.size){this.reserveSelection.clear();this.previewCells=[];this.groupPlan=null;this.deploy=null;}
    if(!this.toolAllowed(this.tool,tab)){
      this.tool='select';this.previewCells=[];this.previewAnchors=[];this.bridgePlan=null;this.drag=null;this.deploy=null;this.box=null;this.accessPlan=null;this.economy.previewData=null;
    }
    this.sideTab=tab;
  }
  canvasPoint(e){const rect=this.canvas.getBoundingClientRect();return {x:(e.clientX-rect.left)/rect.width*VIEW.width,y:(e.clientY-rect.top)/rect.height*VIEW.height};}
  worldAt(p){const c=this.camera;return {x:(c.x+p.x/c.zoom)/TILE,y:(c.y+p.y/c.zoom)/TILE};}
  tileAt(p){const world=this.worldAt(p);return {x:Math.max(0,Math.min(ZOMBIE_SIZE-1,Math.floor(world.x))),y:Math.max(0,Math.min(ZOMBIE_SIZE-1,Math.floor(world.y)))};}
  commandTileAt(p){
    const {x,y}=this.worldAt(p);
    return x>=0&&y>=0&&x<ZOMBIE_SIZE&&y<ZOMBIE_SIZE ? {x:Math.floor(x),y:Math.floor(y)} : null;
  }
  clamp(){const c=this.camera,vw=VIEW.width/c.zoom,vh=VIEW.height/c.zoom;c.x=vw>=WORLD?(WORLD-vw)/2:Math.max(0,Math.min(WORLD-vw,c.x));c.y=vh>=WORLD?(WORLD-vh)/2:Math.max(0,Math.min(WORLD-vh,c.y));this.commandPress=null;this.refreshPointer();}
  zoomAt(px,py,factor){const c=this.camera,next=Math.max(VIEW.height/WORLD,Math.min(2.5,c.zoom*factor)),wx=c.x+px/c.zoom,wy=c.y+py/c.zoom;c.zoom=next;c.x=wx-px/next;c.y=wy-py/next;this.clamp();}
  centerOn(target){const c=this.camera;c.x=(target.x+(target.w??1)/2)*TILE-VIEW.width/c.zoom/2;c.y=(target.y+(target.h??1)/2)*TILE-VIEW.height/c.zoom/2;this.clamp();}
  centerPlayer(){
    const p=this.state.zombie.player;
    this.overviewCamera=null;
    this.centerOn({x:p.x-.5,y:p.y-.5});
  }
  focusAlert(key){
    const alert=this.alerts.find(a=>a.key===key);
    if(!alert||this.state.phase!=='live')return;
    this.setSideTab(alert.structureId&&['farm','house','granary'].includes(this.state.zombie.structures.find(s=>s.id===alert.structureId)?.type)?'economy':'garrison');
    this.movePending=false;this.fallbackPending=false;this.command.cancelPick();
    this.selectedStructureId=alert.keep?'keep':alert.structureId??null;
    this.selectedIds=new Set(alert.archerIds??[]);
    this.previewCells=[];
    if(this.camera.zoom<1.2)this.camera.zoom=1.5;
    this.overviewCamera=null;this.centerOn(alert.target);
    this.canvas.focus({preventScroll:true});
  }
  // Far outposts and entries never force the working view to shrink.
  frameEntries(){
    const z=this.state.zombie,k=z.keep,cx=k.x+k.w/2,cy=k.y+k.h/2,pad=3;
    let x0=k.x,y0=k.y,x1=k.x+k.w,y1=k.y+k.h;
    // Settlement buildings (the starting House and Farm lie up to 11 tiles
    // out) are framed from further away; the zoom floor still holds.
    const include=(x,y,w=1,h=1,reach=10)=>{if(Math.hypot(x+w/2-cx,y+h/2-cy)>reach)return;x0=Math.min(x0,x);y0=Math.min(y0,y);x1=Math.max(x1,x+w);y1=Math.max(y1,y+h);};
    for(const a of z.archers)if(a.hp>0)include(a.x-.5,a.y-.5);
    for(const s of z.structures)if(s.hp>0&&!s.destroyed)include(s.x,s.y,1,1,s.building!=null?24:10);
    this.camera.zoom=Math.max(1.35,Math.min(1.8,VIEW.width/((x1-x0+2*pad)*TILE),VIEW.height/((y1-y0+2*pad)*TILE)));
    this.centerOn({x:x0-pad,y:y0-pad,w:x1-x0+2*pad,h:y1-y0+2*pad});this.workingCamera={...this.camera};this.overviewCamera=null;
  }
  overview(){
    if(this.camera.zoom<=VIEW.height/WORLD+.01){Object.assign(this.camera,this.overviewCamera??this.workingCamera??{...this.camera,zoom:1.5});this.overviewCamera=null;this.clamp();}
    else{this.overviewCamera={...this.camera};this.camera.zoom=VIEW.height/WORLD;this.clamp();}
  }
  focusUnits(ids=[...this.selectedIds]){
    const selected=new Set(ids),units=this.state.zombie.archers.filter(a=>a.hp>0&&selected.has(a.id));
    if(!units.length){this.notify('Select soldiers to focus [Z]');return;}
    let x0=Infinity,y0=Infinity,x1=-Infinity,y1=-Infinity;
    for(const a of units){const g=soldierGeometry(this.state,a);x0=Math.min(x0,g.left);x1=Math.max(x1,g.right);y0=Math.min(y0,g.top);y1=Math.max(y1,g.bottom);}
    this.camera.zoom=Math.max(1.2,Math.min(2,VIEW.width/(x1-x0+TILE*6),VIEW.height/(y1-y0+TILE*6)));
    this.camera.x=(x0+x1)/2-VIEW.width/this.camera.zoom/2;this.camera.y=(y0+y1)/2-VIEW.height/this.camera.zoom/2;this.overviewCamera=null;this.clamp();this.refresh();
  }
  rosterClick(action,value,shift,detail=1){
    if(['reserve','reserveAll','returnReserve','recruit','continueDeployment','confirmStart','personnelCancel','personnelConfirm','civilianOrder'].includes(action))this.canvas.focus({preventScroll:true});
    const now=performance.now(),double=detail!==0&&action==='archer'&&this.rosterLast?.value===value&&now-this.rosterLast.at<450;
    this.rosterLast=detail!==0&&action==='archer'?{value,at:now}:null;this.action(action,value,shift);
    if(double){this.rosterLast=null;this.focusUnits([Number(value)]);}
  }
  // Left: select, box-select, build, deploy, order. Middle or Space+drag: pan.
  // Right (anywhere, any time): cancel the unfinished action, nothing more.
  pointerDown(e){
    if(!this.active()||this.menuOpen||this.preparationFinish||this.perspective?.inspecting!=null)return;
    if(e.button===2){e.preventDefault?.();this.cancel();return;}
    if(this.state.phase==='defeat')return;
    this.audio?.unlock();this.canvas.focus({preventScroll:true});const p=this.canvasPoint(e);
    this.pointers.set(e.pointerId,p);this.canvas.setPointerCapture?.(e.pointerId);
    if(this.pointers.size===2){const [a,b]=[...this.pointers.values()];this.pinch={d:Math.hypot(a.x-b.x,a.y-b.y),mx:(a.x+b.x)/2,my:(a.y+b.y)/2};this.drag=null;this.pan=null;this.box=null;this.deploy=null;this.commandPress=null;return;}
    if(e.button===1||this.spaceHeld){e.preventDefault?.();this.pan={x:p.x,y:p.y,moved:0};this.drag=null;this.box=null;this.deploy=null;this.commandPress=null;this.pointer=p;this.refreshPointer();return;}
    if(e.button!==0)return;
    this.pointer=p;this.pointerShift=!!e.shiftKey;this.hover=this.tileAt(p);this.lastClient={x:e.clientX,y:e.clientY};this.preview();this.refreshPointer();
    // Wait for release so a drag or second finger cannot place a target.
    if(this.intent.kind==='command'){this.commandPress={id:e.pointerId,x:e.clientX,y:e.clientY,pick:this.command.pick};return;}
    const prep=this.state.phase==='live';
    if(this.intent.kind==='build'){this.drag={start:{...this.hover},tiles:[{...this.hover}]};this.preview();}
    else if(prep&&this.reserveSelection.size&&this.intent.kind==='destination'){this.deploy={start:{...this.hover},layer:this.layerAt(this.hover),p0:p,moved:0,reserve:true};this.preview();}
    // Set Fallback: a click or a drag along a wall marks the fallback positions.
    else if(this.fallbackPending&&this.selectedIds.size){this.deploy={start:{...this.hover},layer:this.layerAt(this.hover),p0:p,moved:0,fallback:true};this.preview();}
    else if(prep&&this.selectedIds.size&&(this.intent.kind==='destination'&&this.layerAt(this.hover)===1||this.intent.kind==='unit'&&this.selectedIds.has(this.intent.unit.id))){this.deploy={start:{...this.hover},layer:this.layerAt(this.hover),p0:p,moved:0,shift:e.shiftKey};this.preview();}
    else this.box={x0:p.x,y0:p.y,x1:p.x,y1:p.y,shift:e.shiftKey};
  }
  pointerMove(e){
    if(!this.active()||this.menuOpen)return;
    // A second mouse button pressed during a drag is delivered as pointermove.
    if(e.button===2&&(this.drag||this.deploy||this.box)){e.preventDefault?.();this.cancel();return;}
    const shiftChanged=this.pointerShift!==!!e.shiftKey;
    const p=this.canvasPoint(e);this.pointer=p;this.pointerShift=!!e.shiftKey;if(this.pointers.has(e.pointerId))this.pointers.set(e.pointerId,p);
    if(this.commandPress?.id===e.pointerId&&Math.hypot(e.clientX-this.commandPress.x,e.clientY-this.commandPress.y)>6)this.commandPress=null;
    if(this.pinch&&this.pointers.size===2){const [a,b]=[...this.pointers.values()],d=Math.hypot(a.x-b.x,a.y-b.y),mx=(a.x+b.x)/2,my=(a.y+b.y)/2;this.zoomAt(mx,my,d/Math.max(1,this.pinch.d));this.camera.x-=(mx-this.pinch.mx)/this.camera.zoom;this.camera.y-=(my-this.pinch.my)/this.camera.zoom;this.clamp();this.pinch={d,mx,my};return;}
    if(this.pan){const dx=p.x-this.pan.x,dy=p.y-this.pan.y;this.pan.moved+=Math.abs(dx)+Math.abs(dy);if(this.pan.moved>4){this.camera.x-=dx/this.camera.zoom;this.camera.y-=dy/this.camera.zoom;this.clamp();}this.pan.x=p.x;this.pan.y=p.y;return;}
    if(this.box){this.box.x1=p.x;this.box.y1=p.y;}
    if(this.deploy)this.deploy.moved=Math.max(this.deploy.moved,Math.abs(p.x-this.deploy.p0.x)+Math.abs(p.y-this.deploy.p0.y));
    const tile=this.tileAt(p);if(!this.hover||tile.x!==this.hover.x||tile.y!==this.hover.y){if(this.drag&&this.tool==='demolish')this.addDemolitionTiles(tile);this.hover=tile;this.preview();
      // What the pointer is over now matters more than the last order's text,
      // and its toast would cover the next wall top.
      if(this.groupPlan||this.tool==='stairs'){this.messageUntil=0;this.toast=null;}}else if(shiftChanged&&clearanceTools.has(this.tool))this.preview();this.refreshPointer();
  }
  pointerUp(e){
    if(this.menuOpen||this.preparationFinish)return;
    this.pointers.delete(e.pointerId);if(this.pinch){if(this.pointers.size<2)this.pinch=null;return;}
    if(!this.active()||e.button===2)return;
    const p=this.canvasPoint(e);this.pointer=p;this.pointerShift=!!e.shiftKey;this.hover=this.tileAt(p);
    if(this.pan){this.pan=null;this.refreshPointer();return;}
    if(this.commandPress?.id===e.pointerId){
      const press=this.commandPress,tile=this.commandTileAt(p);this.commandPress=null;
      if(e.button===0&&!this.spaceHeld&&press.pick===this.command.pick&&Math.hypot(e.clientX-press.x,e.clientY-press.y)<=6&&
        tile&&p.x>=0&&p.y>=0&&p.x<VIEW.width&&p.y<VIEW.height)this.command.pickAt(tile);
      this.refreshPointer();return;
    }
    if(this.box){const box=this.box;this.box=null;if(Math.abs(box.x1-box.x0)+Math.abs(box.y1-box.y0)<=6)this.inspect(p,box.shift);else this.boxSelect(box);return;}
    if(this.deploy){const d=this.deploy;this.deploy=null;
      if(d.reserve){const result=this.api.deploy([...this.reserveSelection],d.start.x,d.start.y,this.hover.x,this.hover.y,d.layer);if(result.ok){this.reserveSelection=new Set(result.remaining);this.audio?.event({type:'reserveDeploy'});this.handleResult(result,`${result.deployed.length} deployed${result.remaining.length?` · ${result.remaining.length} remain in reserve`:''}`,true);}else this.handleResult(result);this.refresh();}
      else if(d.fallback)this.setFallback(d.start,this.hover,d.layer);
      else if(d.start.x===this.hover.x&&d.start.y===this.hover.y)this.inspect(p,d.shift||e.shiftKey);
      else{const result=this.api.postGroup([...this.selectedIds],d.start.x,d.start.y,this.hover.x,this.hover.y,d.layer);this.handleResult(result,`${result.assignments?.length??0} riflemen heading to the line`,true);this.afterOrder(result);}
      this.preview();return;}
    if(!this.drag)return;if(this.tool==='demolish')this.addDemolitionTiles(this.hover);const gesture=this.drag,start=gesture.start;this.drag=null;let result;const before=this.state.salvage;
    if(clearanceTools.has(this.tool)){
      const input=this.clearanceInput(start),cancel=this.tool==='cancelClearance';
      const count=this.clearancePreview?.tiles.length??0;
      result=cancel?this.api.cancelClearance(input):this.api.designateClearance(input);
      this.handleResult(result,result?.ok?`${cancel?'Cancelled':'Designated'} ${count} clearance tile${count===1?'':'s'}`:null);this.preview();return;
    }
    if(pieces.has(this.tool)){
      if(spans.has(this.tool))result=this.api.placeBridge(start.x,start.y,this.hover.x,this.hover.y,this.tool);
      else if(singles.has(this.tool))result=this.api.place(this.tool==='stairs'?(this.previewCells[0]?.toolType??'stairs'):this.tool,this.hover.x,this.hover.y,{dir:this.stairDir});
      else result=this.api.placeLine(this.tool,start.x,start.y,this.hover.x,this.hover.y);
    }
    else if(this.tool==='replant')result=this.api.replant(this.hover.x,this.hover.y);
    else if(this.tool==='demolish')result=this.api.demolishMany(gesture.tiles);
    else if(this.tool==='repair'&&this.onKeep(this.hover)){this.action('selectKeep');return;}
    else if(this.tool==='repair')result=this.api.repair(this.hover.x,this.hover.y);
    if(this.tool==='stairs'&&result?.ok)this.showHint('stairs',()=>this.tool==='stairs',3200);
    if(result?.ok&&(pieces.has(this.tool)||this.tool==='demolish'))this.gestureFeedback(this.state.salvage-before,this.tool==='demolish'?'demolish':'build');
    this.handleResult(result,result?.refund!=null?`${salvage(result.refund)} refunded`:result?.cost!=null?`${salvage(result.cost)} spent`:null,true);this.preview();
  }
  addDemolitionTiles(tile){const tiles=this.drag.tiles,last=tiles[tiles.length-1],dx=tile.x-last.x,dy=tile.y-last.y,steps=Math.max(Math.abs(dx),Math.abs(dy));for(let i=1;i<=steps;i++)tiles.push({x:Math.round(last.x+dx*i/steps),y:Math.round(last.y+dy*i/steps)});}
  gestureFeedback(amount,kind){const now=performance.now();this.gestureEffects=this.gestureEffects.filter(e=>now-e.at<1200).slice(-7);this.gestureEffects.push({x:this.hover.x,y:this.hover.y,at:now,amount,kind});this.audio?.tone?.(kind==='build'?240:130,.12,'triangle',.035,kind==='build'?340:65);this.audio?.noise?.(.1,.025,700);}
  structureAt(tile){return this.state.zombie.structures.find(s=>s.x===tile.x&&s.y===tile.y);}
  discoveredSiteAt(tile){const site=siteAt(this.state,tile.x,tile.y);return site&&siteDiscovered(this.state,site)?site:null;}
  // A plain drag marks a rectangle; Shift+drag marks a wall-rule line (SPEC §16.31).
  clearanceInput(from=this.drag?.start??this.hover){return {mode:from.x===this.hover.x&&from.y===this.hover.y?'tile':this.pointerShift?'line':'rect',from:{...from},to:{...this.hover}};}
  layerAt(tile){
    const z=this.state.zombie;
    if(z.city){
      const id=z.buildingAt[tile.y*ZOMBIE_SIZE+tile.x];
      if(z.city.buildings[id-1]?.claimable){
        const roof=this.perspective?.survivalHud?.roofs?.has(id);
        return roof||!visibility(this.state,tile.x,tile.y)?1:0;
      }
    }
    const s=this.structureAt(tile);
    return this.onKeep(tile)||carriesDeck(s)||s?.type==='drawbridge'&&s.hp>0&&!s.destroyed?1:0;
  }
  unitHit(p){
    const c=this.camera,rect=this.canvas.getBoundingClientRect(),sx=rect.width/VIEW.width,sy=rect.height/VIEW.height;
    let found=null,best=Infinity;
    for(const a of this.state.zombie.archers){
      if(a.hp<=0)continue;const g=soldierGeometry(this.state,a),x=(g.centerX-c.x)*c.zoom,y=(g.centerY-c.y)*c.zoom;
      const dx=(x-p.x)*sx,dy=(y-p.y)*sy,d=dx*dx+dy*dy;
      const body=p.x>=(g.left-c.x)*c.zoom&&p.x<=(g.right-c.x)*c.zoom&&p.y>=(g.top-c.y)*c.zoom&&p.y<=(g.bottom-c.y)*c.zoom;
      if((d<=14*14||body)&&(d<best||d===best&&a.id<found.unit.id)){found={unit:a,body};best=d;}
    }
    return found;
  }
  archerAt(p){return this.unitHit(p)?.unit??null;}
  pickArcher(p){const intent=this.pointerIntent(p);return intent.kind==='unit'?intent.unit:null;}
  // This is the read-only semantic surface for hover, cursor and click.
  pointerIntent(p,shift=false){
    if(!this.active())return {kind:'none'};
    if(this.pan||this.spaceHeld)return {kind:'pan'};
    if(!p)return {kind:this.command.picking?'command':this.movePending||this.fallbackPending?'destination':this.state.phase==='live'&&(pieces.has(this.tool)||clearanceTools.has(this.tool)||this.tool==='repair'||this.tool==='demolish')?'build':'none'};
    const tile=this.tileAt(p),structure=this.structureAt(tile),prep=this.state.phase==='live',ids=[...this.selectedIds],layer=this.layerAt(tile);
    if(prep&&clearanceTools.has(this.tool))return {kind:'build',valid:!!this.clearancePreview?.tiles.length};
    if(prep&&(pieces.has(this.tool)||['repair','demolish','replant'].includes(this.tool))){
      const current=this.hover?.x===tile.x&&this.hover?.y===tile.y&&this.previewCells.length;
      const cost=this.tool==='repair'?this.api.repairPrice(tile.x,tile.y):null;
      const valid=current?this.previewCells.some(c=>c.ok):this.tool==='replant'?structure?.type==='farm':this.tool==='demolish'?!!structure:this.tool==='repair'?this.onKeep(tile)||cost!=null&&this.state.salvage>=cost:this.api.preview(this.tool,tile.x,tile.y,{dir:this.stairDir}).ok;
      return {kind:'build',structure,valid};
    }
    if(this.command.picking){
      const target=this.commandTileAt(p);
      return {kind:'command',valid:!!target&&this.command.pickLayer(target)!==undefined};
    }
    // A pending civilian order takes the next click as its target.
    if(this.civilianPick&&this.selectedCivilianId!=null)return {kind:'destination',civilian:true,valid:this.civilianPick==='salvage'?!!this.discoveredSiteAt(tile):this.civilianPick==='clear'?!!this.state.zombie.rubble?.[tile.y*ZOMBIE_SIZE+tile.x]:true};
    // Selected civilians: another civilian selects, a soldier selects, and
    // anything else is an order whose meaning depends on what is clicked.
    if(prep&&this.civilianSelection().length&&!ids.length&&!this.reserveSelection.size&&this.tool==='select'){
      const person=this.civilianHit(p);if(person)return {kind:'civilian',civilian:person};
      const soldier=this.unitHit(p);if(soldier?.body)return {kind:'unit',unit:soldier.unit};
      const r=this.civilianActionsAt(tile,layer);
      return {kind:'civilianCommand',tile,layer,actions:r.actions,reason:r.reason,valid:r.actions.length>0};
    }
    if((this.movePending||this.fallbackPending)&&ids.length){
      return {kind:'destination',structure,valid:this.destinationValid(ids,tile,layer)};
    }
    const hit=this.unitHit(p),interactive=['gate','highgate','connector','highconnector','drawbridge','charge'].includes(structure?.type);
    if(prep&&this.reserveSelection.size){
      if(hit)return {kind:'unit',unit:hit.unit};
      return {kind:'destination',structure,valid:this.api.previewDeploy([...this.reserveSelection],tile.x,tile.y,tile.x,tile.y,layer).ok};
    }
    const freeTop=prep&&ids.length&&layer===1&&!this.archerOn(tile,1);
    // A wall archer is drawn over the wall top north of its own. While posting,
    // the tile decides: a free top is a position, a taken one is its archer.
    if(hit&&!freeTop&&(hit.body||!interactive))return {kind:'unit',unit:hit.unit};
    // Civilians come after soldiers, so a crowd never steals a soldier click.
    const person=!ids.length&&this.civilianHit(p);if(person)return {kind:'civilian',civilian:person};
    const z=this.state.zombie;
    if(z.campaign==='survival'&&!ids.length){
      const candidate=z.candidates.find(a=>tile.x>=a.x&&tile.y>=a.y&&tile.x<a.x+a.w&&tile.y<a.y+a.h);
      if(candidate&&visibleCandidate(this.state,candidate))return {kind:'candidate',candidate};
    }
    // A salvage building is its site: clicking its roof opens the site.
    if(structure?.type==='salvagebuilding'&&!ids.length){const site=this.state.zombie.sites.find(s=>s.id===structure.site);if(site&&siteDiscovered(this.state,site))return {kind:'site',site};}
    const zombie=!ids.length&&this.debug.zombieAt(p);if(zombie)return {kind:'zombie',unit:zombie};
    const holder=prep&&ids.length&&layer===1?this.archerOn(tile,1):null;
    if(holder)return {kind:'unit',unit:holder};
    if(interactive&&(!prep||!ids.length)&&(!prep||!shift)&&(hit||!prep||!ids.length))return {kind:'structure',structure};
    if(structure&&!ids.length)return {kind:'structure',structure};
    if(ids.length)return {kind:'destination',structure,valid:this.destinationValid(ids,tile,layer)};
    const site=!ids.length&&this.discoveredSiteAt(tile);
    return structure?{kind:'structure',structure}:site?{kind:'site',site}:this.onKeep(tile)?{kind:'keep'}:{kind:'none'};
  }
  // Planning a group's routes is dear, and the pointer is re-read every frame:
  // one answer per tile, selection and castle, refreshed as units move. In
  // battle one soldier who can go is enough to offer the order.
  destinationValid(ids,tile,layer){
    const prep=this.state.phase==='live',z=this.state.zombie,now=performance.now(),key=[this.state.phase,this.fallbackPending,tile.x,tile.y,layer,z.postingRevision,prep?z.structureRevision:'',ids].join();
    if(this.destinationCheck?.key===key&&this.destinationCheck.state===this.state&&now-this.destinationCheck.at<(prep?1000:400))return this.destinationCheck.ok;
    const r=this.fallbackPending?this.api.previewFallback(ids,tile.x,tile.y,tile.x,tile.y,layer):prep?(ids.length===1&&!this.movePending?this.api.previewPost(ids[0],tile.x,tile.y,layer):this.api.previewGroup(ids,tile.x,tile.y,tile.x,tile.y,layer)):{ok:ids.some(id=>this.api.previewMove([id],tile.x,tile.y,layer).ok)};
    this.destinationCheck={key,state:this.state,at:performance.now(),ok:r.ok};return r.ok;
  }
  refreshPointer(){
    if(this.pointer){const tile=this.tileAt(this.pointer),changed=!this.hover||tile.x!==this.hover.x||tile.y!==this.hover.y;this.hover=tile;if(changed)this.preview();const intent=this.pointerIntent(this.pointer,this.pointerShift),id=intent.kind==='unit'?intent.unit.id:null;
      const moved=id!==this.hoverUnitId;
      if(id!==this.hoverUnitId||this.drag||this.box||this.deploy||this.pan||this.pinch)this.hoverElapsed=0;this.hoverUnitId=id;this.intent=intent;
      // Moving on or off a figure swaps posting for selecting: redo the plan shown.
      if(moved&&this.selectedIds.size)this.preview();}
    else this.intent=this.pointerIntent(null);
    this.updateCursor();
  }
  updateCursor(){
    const kind=this.intent.kind;
    this.cursor=this.pan?'grabbing':this.spaceHeld?'grab':['unit','structure','keep','zombie','site','civilian','candidate'].includes(kind)?'pointer':['build','destination','command','civilianCommand'].includes(kind)?this.intent.valid===false?'not-allowed':'crosshair':'default';
    if(this.canvas.style)this.canvas.style.cursor=this.cursor;
  }
  archerOn(tile,layer){return this.state.zombie.archers.find(a=>a.hp>0&&a.layer===layer&&Math.floor(a.x)===tile.x&&Math.floor(a.y)===tile.y);}
  inspect(p,shift=false){
    const tile=this.tileAt(p),intent=this.pointerIntent(p,shift),a=intent.unit,prep=this.state.phase==='live';
    if(intent.kind==='candidate'){this.perspective.inspectCandidate(intent.candidate.id);return;}
    if(intent.civilian&&this.civilianPick){this.civilianOrderAt(tile);this.refresh();return;}
    this.civilianMenu=null;
    if(intent.kind==='civilian'){this.selectCivilian(intent.civilian.id,shift);this.selectedSiteId=null;this.selectedStructureId=null;this.selectedIds.clear();this.reserveSelection.clear();this.setSideTab('economy');this.refresh();return;}
    if(intent.kind==='civilianCommand'){this.civilianCommand(intent);this.refresh();return;}
    this.clearCivilian();
    this.selectedSiteId=null;
    if(intent.kind==='site'){this.selectedSiteId=intent.site.id;this.selectedStructureId=null;this.selectedIds.clear();this.setSideTab('economy');this.refresh();return;}
    if(intent.kind==='unit'){this.reserveSelection.clear();if(!shift)this.selectedIds.clear();if(shift&&this.selectedIds.has(a.id))this.selectedIds.delete(a.id);else this.selectedIds.add(a.id);this.selectedConnectorId=null;this.setSideTab('garrison');this.refresh();return;}
    if(intent.kind==='zombie'){this.debug.inspect(a.id);this.refresh();return;}
    const s=this.structureAt(tile);
    // Connectors and gates are battle controls. Move [E] takes precedence.
    if(intent.kind==='structure'){this.selectedStructureId=s.id;this.selectedIds.clear();this.setSideTab(['farm','house','granary'].includes(s.type)?'economy':prep&&!this.state.zombie.horde?.active?'build':'garrison');this.refresh();return;}
    if(this.selectedIds.size){
      const ids=[...this.selectedIds],layer=this.layerAt(tile);
      this.orderSoldiers(ids,tile,layer);
      return;
    }
    this.selectedStructureId=s?.id??(this.onKeep(tile)?'keep':null);if(this.selectedStructureId!=null)this.setSideTab(prep&&(this.selectedStructureId==='keep'||s&&['farm','house','granary'].includes(s.type))?'economy':prep?'build':'garrison');this.refresh();
  }
  // Every living archer whose figure (drawn at its own height) lies in the box.
  boxSelect(box){
    this.reserveSelection.clear();
    const c=this.camera,x0=Math.min(box.x0,box.x1),x1=Math.max(box.x0,box.x1),y0=Math.min(box.y0,box.y1),y1=Math.max(box.y0,box.y1);
    if(!box.shift)this.selectedIds.clear();this.clearCivilian();
    for(const a of this.state.zombie.archers){if(a.hp<=0)continue;const pos=soldierGeometry(this.state,a),x=(pos.centerX-c.x)*c.zoom,y=(pos.centerY-c.y)*c.zoom;if(x>=x0&&x<=x1&&y>=y0&&y<=y1)this.selectedIds.add(a.id);}
    // No soldier in the box: select the civilians in it (SPEC §16.45).
    if(!this.selectedIds.size&&this.state.phase==='live'){
      const nav=graph(this.state),inside=[];
      for(const person of this.state.zombie.civilians){if(person.alive===false||person.sheltered||!Number.isFinite(person.x))continue;const tile=Math.floor(person.y)*ZOMBIE_SIZE+Math.floor(person.x),lift=person.layer===1?(nav.deckHeight[tile]||CONFIG.zombie.wallHeight)*4:0,x=(person.x*TILE-c.x)*c.zoom,y=(person.y*TILE-lift-5-c.y)*c.zoom;if(x>=x0&&x<=x1&&y>=y0&&y<=y1)inside.push(person.id);}
      if(inside.length){inside.sort((a,b)=>a-b);this.selectedCivilianId=inside[0];this.civilianIds=new Set(inside);this.selectedStructureId=null;this.setSideTab('economy');this.notify(`${inside.length} civilian${inside.length>1?'s':''} selected`);this.refresh();return;}
    }
    this.selectedStructureId=null;this.movePending=false;this.movePlan=null;
    if(this.selectedIds.size){this.setSideTab('garrison');this.notify(`${this.selectedIds.size} rifle${this.selectedIds.size>1?'men':'man'} selected`);}
    this.refresh();
  }
  /**
   * Right-click and Escape cancel the innermost unfinished action or selection.
   * An idle Escape opens the menu; right-click never opens it.
   * Never builds, refunds, moves, swings gates or lights fuses.
   */
  cancel(){
    if(this.reserveSelection.size){this.reserveSelection.clear();this.deploy=null;this.previewCells=[];this.groupPlan=null;this.refresh();return true;}
    if(this.command.cancelPick()){this.notify('Cancelled');this.refresh();return true;}
    if(this.civilianMenu){this.civilianMenu=null;this.refresh();return true;}
    if(this.civilianPick){this.civilianPick=null;this.notify('Order cancelled');this.refresh();return true;}
    if(this.selectedCivilianId!=null&&this.tool==='select'&&!this.drag&&!this.box){this.clearCivilian();this.refresh();return true;}
    const cancelled=!!(this.drag||this.deploy||this.box||this.movePending||this.fallbackPending||this.tool!=='select'||this.selectedIds.size||this.selectedStructureId!=null);
    this.groupPlan=null;this.accessPlan=null;this.cursorLabel='';this.demolitionPreview=null;
    if(this.drag||this.deploy||this.box){this.drag=null;this.deploy=null;this.box=null;this.previewCells=[];this.previewAnchors=[];this.bridgePlan=null;this.lineCost=0;this.notify('Cancelled');}
    else if(this.movePending||this.fallbackPending){this.movePending=false;this.fallbackPending=false;this.movePlan=null;this.previewCells=[];this.notify('Order cancelled');}
    else if(this.tool!=='select'){this.tool='select';this.previewCells=[];this.previewAnchors=[];this.bridgePlan=null;}
    else if(this.selectedIds.size||this.selectedStructureId!=null){this.selectedIds.clear();this.selectedStructureId=null;}
    this.refresh();return cancelled;
  }
  openMenu(){
    if(this.menuOpen||this.state.phase!=='live'||this.startReserveModal||this.personnelModal)return;
    this.perspective?.release();
    this.menuOpen=true;this.menuState=this.state;this.menuPhase=this.state.phase;this.menuSpeed=null;
    if(this.menuSpeed!=null)this.api.setSpeed(0);this.spaceHeld=false;this.pointers.clear();this.pan=null;this.pinch=null;this.el.menu.hidden=false;this.refresh();this.el.menu.querySelector?.('[data-action="resume"]')?.focus();
  }
  closeMenu(restore=true){
    if(!this.menuOpen)return;const speed=this.menuSpeed;this.menuOpen=false;this.menuSpeed=null;this.el.menu.hidden=true;
    if(restore&&speed!=null&&this.state===this.menuState&&this.state.phase===this.menuPhase)this.api.setSpeed(speed);
    if(restore)(this.perspective?.commander?this.perspective.canvas:this.canvas).focus({preventScroll:true});
  }
  // Destination markers for a confirmed order, shown briefly.
  markOrder(result,kind='move'){this.orderMarks={kind,cells:(result.assignments??[]).map(p=>({x:Math.floor(p.x),y:Math.floor(p.y),ok:true})),until:performance.now()+1600};}
  orderSoldiers(ids,tile,layer){
    const prep=this.state.phase==='live';
    const result=prep?(ids.length===1?this.api.post(ids[0],tile.x,tile.y,layer):this.api.postGroup(ids,tile.x,tile.y,tile.x,tile.y,layer)):this.api.move(ids,tile.x,tile.y,layer);
    if(prep&&ids.length===1&&result?.ok)result.assignments=[{id:ids[0],x:tile.x+.5,y:tile.y+.5}];
    this.handleResult(result,prep?(ids.length===1?'Rifleman heading to post':`${ids.length} riflemen heading to posts`):this.orderText(result,'moving'),prep);
    this.afterOrder(result);
  }
  afterOrder(result,kind='move'){
    if(!result?.ok)return;
    this.markOrder(result,kind);
    this.movePending=false;this.fallbackPending=false;this.movePlan=null;this.previewCells=[];this.groupPlan=null;
    this.refresh();
  }
  setFallback(start,end,layer){
    const ids=[...this.selectedIds],result=this.api.setFallback(ids,start.x,start.y,end.x,end.y,layer);
    this.handleResult(result,this.orderText(result,'will fall back there'));
    this.afterOrder(result,'fallback');
  }
  orderText(result,verb){
    if(!result?.ok)return null;const n=result.assignments?.length??0,refused=result.refused??[];
    return `${n} rifle${n===1?'man':'men'} ${verb}${refused.length?` · ${refused.map(r=>`#${r.id}: ${r.reason}`).join(' · ')}`:''}`;
  }
  preview(){
    this.cursorLabel='';this.demolitionPreview=null;this.clearancePreview=null;
    if(!pieces.has(this.tool)||this.state.phase!=='live'||this.command.picking||this.fallbackPending)this.economy.previewData=null;
    this.previewCells=[];this.previewAnchors=[];this.bridgePlan=null;this.lineCost=0;this.groupPlan=null;this.accessPlan=null;
    if(!this.active()||!this.hover||this.command.picking)return;
    if(this.state.phase==='live'&&clearanceTools.has(this.tool)){
      const r=this.api.previewClearance(this.clearanceInput()),cancel=this.tool==='cancelClearance';
      const tiles=cancel?r.tiles.filter(tile=>Object.hasOwn(this.state.zombie.clearance,tile)):r.tiles;
      this.clearancePreview={tiles,cancel};this.previewCells=tiles.map(tile=>({x:tile%ZOMBIE_SIZE,y:Math.floor(tile/ZOMBIE_SIZE),ok:true,clearance:true,cancel}));
      const fresh=cancel?0:(r.fresh??tiles.length),scrap=fresh*CONFIG.zombie.rubbleSalvage;
      this.cursorLabel=cancel?`Cancel ${tiles.length} tile${tiles.length===1?'':'s'}`:`Clear ${tiles.length} tile${tiles.length===1?'':'s'}${fresh!==tiles.length?` (${fresh} new)`:''} · +${scrap} salvage when cleared`;return;
    }
    if(this.state.phase==='live'&&this.reserveSelection.size){
      const start=this.deploy?.reserve?this.deploy.start:this.hover,layer=this.deploy?.reserve?this.deploy.layer:this.layerAt(this.hover);
      const r=this.api.previewDeploy([...this.reserveSelection],start.x,start.y,this.hover.x,this.hover.y,layer);this.groupPlan={...r,reserve:true};
      const ids=[...this.reserveSelection],kindOf=id=>this.state.zombie.reserve.find(a=>a.id===id)?.kind??'archer';
      this.previewCells=r.ok?r.cells.map((p,i)=>({x:Math.floor(p.x),y:Math.floor(p.y),layer:p.layer,ok:true,reserve:true,unit:{id:-1-i,kind:kindOf(ids[i]),x:p.x,y:p.y,layer:p.layer,node:p.node}})):[{...this.hover,ok:false,reason:r.reason}];return;
    }
    // Where Set Fallback would put each selected archer.
    if(this.fallbackPending&&this.selectedIds.size){
      const start=this.deploy?.fallback?this.deploy.start:this.hover,layer=this.deploy?.fallback?this.deploy.layer:this.layerAt(this.hover);
      const r=this.api.previewFallback([...this.selectedIds],start.x,start.y,this.hover.x,this.hover.y,layer);this.groupPlan={...r,fallback:true};
      this.previewCells=r.ok?r.assignments.map(p=>({x:Math.floor(p.x),y:Math.floor(p.y),ok:true,fallback:true})):[...(r.cells??[]).map(p=>({x:Math.floor(p.x),y:Math.floor(p.y),ok:false,reason:r.reason})),{...this.hover,ok:false,reason:r.reason}];return;}
    // Where a pending battle move would send each selected archer.
    if(this.state.phase==='live'&&this.movePending&&this.selectedIds.size){
      const r=this.api.previewMove([...this.selectedIds],this.hover.x,this.hover.y,this.layerAt(this.hover));this.groupPlan=r;this.accessPlan=r.ok?{ok:true,path:r.path,stairs:[]}:null;
      this.previewCells=r.ok?r.assignments.map(p=>({x:Math.floor(p.x),y:Math.floor(p.y),ok:true})):[{...this.hover,ok:false,reason:r.reason}];return;}
    if(this.state.phase!=='live')return;
    const posting=this.selectedIds.size&&(this.tool==='post'||this.tool==='select');
    // Over a posted archer a click selects it, so there is nothing to preview.
    if(posting&&!this.deploy){if(this.pointer&&this.intent.kind==='unit'&&!this.selectedIds.has(this.intent.unit.id))return;const on=this.archerOn(this.hover,this.layerAt(this.hover));if(on&&!this.selectedIds.has(on.id))return;}
    if(posting&&this.selectedIds.size===1&&!this.deploy){
      const r=this.api.previewPost([...this.selectedIds][0],this.hover.x,this.hover.y,this.layerAt(this.hover));
      this.groupPlan={...r,assignments:r.ok?[this.hover]:[]};this.accessPlan=r.access??null;
      this.previewCells=[{...this.hover,ok:r.ok,reason:r.reason,post:true}];return;}
    // Group deployment: a drag along a walkway, or a hover with a group selected.
    if(posting||this.deploy){
      const start=this.deploy?.start??this.hover,layer=this.deploy?.layer??this.layerAt(this.hover);
      const r=this.api.previewGroup([...this.selectedIds],start.x,start.y,this.hover.x,this.hover.y,layer);this.groupPlan=r;this.accessPlan=r.access??null;
      this.previewCells=r.ok?r.assignments.map(p=>({x:Math.floor(p.x),y:Math.floor(p.y),ok:true,post:true})):[...(r.cells??[]).map(p=>({x:Math.floor(p.x),y:Math.floor(p.y),ok:false,reason:r.reason})),{...this.hover,ok:false,reason:r.reason}];return;}
    this.economy.previewData=null;
    if(this.tool==='stairs'){if(this.stairAuto)this.stairDir=this.api.bestStairDir(this.hover.x,this.hover.y)??this.stairDir;const [dx,dy]={n:[0,-1],e:[1,0],s:[0,1],w:[-1,0]}[this.stairDir];const roof=this.structureAt({x:this.hover.x-dx,y:this.hover.y-dy});const toolType=!this.structureAt(this.hover)&&roof?.type==='salvagebuilding'&&roof.high?'highstairs':'stairs';const r=this.api.preview(toolType,this.hover.x,this.hover.y,{dir:this.stairDir});this.previewCells=[{...this.hover,...r,toolType,dir:this.stairDir}];this.lineCost=r.cost??0;}
    else if(['farm','house','granary'].includes(this.tool)){const r=this.api.preview(this.tool,this.hover.x,this.hover.y,{dir:this.stairDir}),size=this.tool==='farm'?CONFIG.zombie.economy.farmSize:2;this.previewCells=Array.from({length:size*size},(_,i)=>({...r,x:this.hover.x+i%size,y:this.hover.y+Math.floor(i/size),cost:(r.cost??0)/(size*size),dir:this.stairDir}));this.lineCost=r.cost??0;}
    else if(this.tool==='charge'){const r=this.api.preview('charge',this.hover.x,this.hover.y);this.previewCells=[{...this.hover,...r,charge:true}];this.lineCost=r.cost??0;}
    else if(pieces.has(this.tool)){const start=this.drag?.start??this.hover,r=this.api.previewLine(this.tool,start.x,start.y,this.hover.x,this.hover.y);this.previewCells=r.tiles;this.lineCost=r.cost;
      if(spans.has(this.tool)){this.bridgePlan=r;this.previewAnchors=r.anchors??[];if(!r.tiles.length&&r.reason)this.previewCells=[{...this.hover,ok:false,reason:r.reason}];}}
    else if(this.tool==='replant'){this.previewCells=[{...this.hover,ok:this.structureAt(this.hover)?.type==='farm'}];}
    else if(this.tool==='demolish'){const r=this.api.previewDemolishMany(this.drag?.tiles??[this.hover]);this.previewCells=[...r.pieces.map(p=>({...p,ok:true})),...r.excluded.filter(p=>!this.onKeep(p)).map(p=>({...p,ok:false,excluded:true}))];this.cursorLabel=`${r.count} pieces · +${Math.floor(r.refund)} salvage${r.warnings.length?' · '+r.warnings.join(' · '):''}${r.excluded.length?' · '+r.excluded.map(p=>p.reason).join(' · '):''}`;this.demolitionPreview=r;}
    else if(this.tool==='repair'){
      if(this.onKeep(this.hover)){const k=this.api.keepRepair();this.cursorLabel=k.missing>0?`Repair Keep · click for options`:'Keep undamaged';this.previewCells=[{...this.hover,ok:k.missing>0,keep:true,reason:k.missing>0?null:'Keep undamaged'}];return;}
      const q=this.api.repairQuote(this.hover.x,this.hover.y);
      this.cursorLabel=q.label?`${q.label} · ${salvage(q.cost)}`:q.reason??'';
      this.previewCells=[{...this.hover,ok:q.ok,cost:q.cost,reason:q.reason,keep:this.onKeep(this.hover)}];}
    if(pieces.has(this.tool)){this.previewCells=this.previewCells.map(c=>({...c,unaffordable:!c.ok&&/salvage|afford/i.test(c.reason??'')}));const blocked=this.previewCells.find(c=>!c.ok),rubble=this.previewCells.find(c=>!c.ok&&/rubble/i.test(c.reason??'')),conversion=this.tool==='wall'&&this.previewCells.some(c=>c.ok&&this.structureAt(c)?.type==='walkway');
      const cost=this.tool==='connector'?connectorLabel(this.previewCells,this.lineCost):`${conversion?'Convert walkway · ':''}${salvage(this.lineCost)}`;
      this.cursorLabel=!this.previewCells.some(c=>c.ok)&&blocked?blocked.reason:rubble?`${cost} · ${rubble.reason}`:cost;}
  }
  // passive: a map toast only. It never takes the status line, which carries live build previews.
  notify(text,banner=false,ms=3200,passive=false){
    if(!text)return;const until=performance.now()+ms;if(!passive){this.message=text;this.messageUntil=until;}let x=this.hover?.x??this.state.zombie.keep.x,y=this.hover?.y??this.state.zombie.keep.y;
    if(banner)this.bannerFailure={text,until};
    if(this.selectedIds.size){let n=0;x=0;y=0;for(const a of this.state.zombie.archers)if(this.selectedIds.has(a.id)&&a.hp>0){x+=a.x;y+=a.y;n++;}if(n){x/=n;y/=n;}else{x=this.state.zombie.keep.x;y=this.state.zombie.keep.y;}}
    this.toast={text,x,y,until};
  }
  warnOnce(kind,text,siege=this.state.siegeIndex){
    this.feedbackWarnings??=new Set();const key=`${siege}:${kind}`;
    if(this.feedbackWarnings.has(key))return false;
    this.feedbackWarnings.add(key);this.notify(text,false,8000,true);return true;
  }
  exploredInvestigation(entry){
    const z=this.state.zombie,site=z.sites.find(s=>s.id===entry.building&&s.variant===entry.kind);
    const pieces=z.structures.filter(p=>p.building===entry.building&&(p.type===entry.kind||p.type==='salvagebuilding'&&p.variant===entry.kind));
    const tiles=pieces.length?pieces:site?Array.from({length:site.w*site.h},(_,i)=>({x:site.x+i%site.w,y:site.y+Math.floor(i/site.w)})):[];
    return tiles.length>0&&tiles.every(p=>z.fog?.explored[p.y*ZOMBIE_SIZE+p.x]);
  }
  handleResult(result,success,banner=false){
    if(!result)return;
    const refusals=result.refused?.map(r=>`#${r.id}: ${r.reason}`).join(' · ');
    if(!result.ok)this.notify(result.refused?.length>1?`None can go · ${refusals}`:refusals||result.reason,banner);
    else{
      if(banner){
        this.bannerFailure=null;
        this.notify(result.reason||refusals,true);
      }
      if(success)this.notify(success);
      if(this.state.phase==='live'){this.dataKey='';this.syncData(true);this.save();this.checkStairs(success);this.checkFallbacks(success);}
    }
    this.refresh();
  }
  // Construction can also cut a staircase off from the keep (or a new one may
  // open onto ground the garrison cannot reach): warn, but never forbid it.
  checkStairs(success){
    const before=this.knownCutStairs??new Set(),fresh=[...this.cutStairs].filter(id=>!before.has(id));this.knownCutStairs=new Set(this.cutStairs);
    if(!fresh.length)return;
    const first=this.api.stairAccess(fresh[0]);
    this.notify(`${success?`${success} · `:''}${fresh.length>1?`${fresh.length} staircases are now cut off from the keep`:`${first.message}. Select it and press R to turn it`}`);
  }
  // Construction can strand fallbacks (a wall demolished, stairs removed):
  // say so when more are lost or cut off than before.
  checkFallbacks(success){
    const bad=(this.api.fallbacks()??[]).filter(f=>f.status!=='available').length,before=this.badFallbacks??0;this.badFallbacks=bad;
    if(bad>before)this.notify(`${success?`${success} · `:''}${bad} fallback position${bad>1?'s':''} lost or cut off — select the riflemen to see them`);
  }
  save(){const text=this.api.saveZombie();if(text)this.saved=zombieSave.save(text);}
  syncData(force=false){
    if(!this.active())return;const s=this.state,z=s.zombie,key=`${s.siegeIndex}:${s.phase}:${z.structureRevision}:${z.rampRevision}:${z.postingRevision}`;
    // Coverage follows the one selected archer, or the whole garrison.
    const focus=this.selectedIds.size===1?[...this.selectedIds][0]:null;
    if(force||key!==this.dataKey||focus!==this.coverageFocus){this.dataKey=key;
      this.cutStairs=new Set(s.phase==='live'?z.structures.filter(p=>stairTypes.has(p.type)&&this.api.stairAccess(p.id)?.connected===false).map(p=>p.id):[]);
      this.coverageFocus=focus;this.observation=this.api.observations();if(s.phase==='live'){this.coverageData=this.api.coverage(focus);this.readiness=this.api.readiness();this.blockedEntries=this.readiness.blockedEntries??[];}else{this.coverageData=null;this.readiness=null;this.blockedEntries=[];}this.observationClock=0;}
    else if(s.phase==='live'&&this.observationClock>=.15){this.observation=this.api.observations();this.observationClock=0;}
    else return;
    this.debug.refreshData();
  }
  action(action,value,shift=false,structure=null){
    if(!this.active()||this.preparationFinish)return;const api=this.api;let result;
    if(this.state.zombie.hq&&(action==='survivor'||action==='upgradeKeep'&&!this.state.zombie.hq.established))return;
    if(this.economy.action(action,value))return;
    switch(action){
      case 'sideTab':if(!this.sideCollapsed&&value===this.sideTab)this.setSideCollapsed(true);else this.setSideTab(value);break;
      case 'menu':this.openMenu();break;
      case 'resume':this.closeMenu();break;
      case 'rosterFilter':this.rosterFilter=value;break;
      case 'coverage':if(this.state.phase==='live')this.coverageVisible=!this.coverageVisible;break;
      case 'rotateStair':{let s=this.selectedStructure();if(this.state.phase!=='live')break;if(this.tool==='stairs'||this.tool==='house'){this.stairAuto=false;this.stairDir=directions[(directions.indexOf(this.stairDir)+1)%4];this.preview();}else if(s?.type==='house'||stairTypes.has(s?.type)){if(s.type==='house')s=this.state.zombie.structures.find(p=>p.building===s.building&&p.ladder);const start=directions.indexOf(s.dir);for(let i=1;i<4;i++){result=api.setStairDir(s.id,directions[(start+i)%4]);if(result.ok)break;}}break;}
      case 'undo':case 'redo':if(this.state.phase==='live')result=api[action]();break;
      case 'unstair':{const s=this.selectedStructure();if(this.state.phase==='live'&&stairTypes.has(s?.type))result=api.unstair(s.x,s.y);break;}
      case 'overview':this.overview();break;
      case 'centerPlayer':{
        this.centerPlayer();
        this.canvas.focus({preventScroll:true});break;
      }
      case 'alert':this.focusAlert(value);break;
      case 'zoomIn':this.zoomAt(VIEW.width/2,VIEW.height/2,1.25);break;
      case 'zoomOut':this.zoomAt(VIEW.width/2,VIEW.height/2,1/1.25);break;
      case 'mute':this.audio?.toggle();break;
      case 'debug':this.debug.toggle();if(this.debug.open)this.setSideCollapsed(false);if(this.menuOpen)this.closeMenu();else if(!this.debug.open&&this.debug.root.contains?.(document.activeElement))this.canvas.focus({preventScroll:true});break;
      case 'selectKeep':if(this.el.info.contains?.(document.activeElement))this.canvas.focus({preventScroll:true});this.setSideTab(this.state.phase==='live'?'economy':'garrison');this.selectedIds.clear();this.selectedStructureId='keep';break;
      case 'upgradeKeep':result=api.upgradeKeep();if(result.ok)this.save();break;
      case 'cancelKeepUpgrade':result=api.cancelBlueprint(Number(value));if(result.ok){this.notify(`Keep upgrade cancelled · +${result.refund} salvage`);this.save();}break;
      case 'repairKeep':result=api.repairKeep(value==='full'?undefined:Number(value));if(result.ok){if(this.el.info.contains?.(document.activeElement))this.canvas.focus({preventScroll:true});this.handleResult(result,`Keep repaired · ${Math.round(result.restored)} HP for ${salvage(result.cost)}`);result=null;}break;
      // The player's evacuation alarm (DESIGN_DECISIONS 2026-12-21): one sound per toggle.
      case 'alarm':{const on=!this.state.zombie.alarm?.active;result=on?api.soundEvacuation():api.allClear();if(result.ok){this.audio?.alarm?.(on);this.notify(on?'Alarm: civilians are heading for the keep':'All clear: civilians return to work',false,4000);}break;}
      case 'restartCheckpoint':{const info=api.checkpointInfo();if(!info||!window.confirm(`Restart from ${info.label}? Everything since then is lost.`))break;result=api.restartFromCheckpoint();if(result.ok){this.closeMenu(false);this.selectedIds.clear();this.selectedConnectorId=null;this.tool='select';this.save();}break;}
      case 'continueDeployment':this.startReserveModal=false;this.setSideTab('garrison');this.selectedIds.clear();this.selectedStructureId=null;this.tool='select';this.reserveSelection=new Set(this.state.zombie.reserve.filter(a=>a.hp>0).map(a=>a.id));break;
      case 'reserveAll':this.selectedIds.clear();this.selectedStructureId=null;this.tool='select';this.reserveSelection=new Set(this.state.zombie.reserve.filter(a=>a.hp>0).map(a=>a.id));break;
      case 'reserve':if(this.state.phase!=='live')break;this.selectedIds.clear();this.selectedStructureId=null;this.tool='select';if(shift){const id=Number(value);if(!this.reserveSelection.delete(id))this.reserveSelection.add(id);}else this.reserveSelection=new Set([Number(value)]);break;
      case 'returnReserve':result=api.returnToReserve([...this.selectedIds]);if(result.ok){this.selectedIds.clear();this.handleResult(result,this.recallText(result));result=null;}break;
      case 'recallGarrison':result=api.recallGarrison();if(result.ok){this.selectedIds.clear();this.handleResult(result,this.recallText(result));result=null;}break;
      // Dismiss and Convert are permanent, so both ask first (SPEC §16.20).
      case 'personnel':if(this.state.phase!=='live')break;{const ids=this.reserveSelection.size?[...this.reserveSelection]:[...this.selectedIds];if(ids.length&&['dismiss','convert'].includes(value))this.personnelModal={action:value,ids};}break;
      case 'personnelCancel':this.personnelModal=null;break;
      case 'personnelConfirm':{const m=this.personnelModal;this.personnelModal=null;if(!m)break;
        result=m.action==='dismiss'?api.dismiss(m.ids):api.convertToCivilian(m.ids);
        if(result.ok){const n=result.count,who=`${n} soldier${n===1?'':'s'}`;this.selectedIds.clear();this.reserveSelection.clear();this.previewCells=[];this.groupPlan=null;this.deploy=null;
          this.handleResult(result,m.action==='dismiss'?`${who} dismissed · military capacity freed`:`${who} became civilian${n===1?'':'s'} · assign work in Economy`);result=null;}break;}
      case 'repairCategory':{const c=this.repairAllQuote()&&this.repairCategories;if(value in c)c[value]=!c[value];break;}
      case 'repairAll':{if(this.state.phase!=='live')break;const r=api.repairAll({partial:value==='partial',categories:{...this.repairCategories}});
        if(r.ok){
          // Say what happened per category, and what was left out and why.
          const spent=Math.ceil(r.cost-1e-9),things=n=>`structure${n===1?'':'s'}`;this.repairAllFeedback(r,r.cost);
          const done=[['damaged','repaired'],['destroyed','rebuilt'],['scuttled','restored']].filter(([k])=>r.byCategory[k].length).map(([k,verb])=>[r.byCategory[k].length,verb]);
          const what=done.length===1?`${done[0][0]} ${things(r.complete?r.count:r.total)} ${done[0][1]}`:done.map(([n,verb])=>`${n} ${verb}`).join(', ');
          const waiting=r.skipped.filter(s=>!/salvage/.test(s.reason)).length,wait=waiting?` ${waiting} waiting for anchors.`:'';
          this.handleResult(r,r.complete?`${what} · ${spent} salvage spent.${wait}`:done.length===1?`${r.count} of ${r.total} ${things(r.total)} ${done[0][1]} · Insufficient salvage.${wait}`:`${r.count} of ${r.total} done: ${what} · Insufficient salvage.${wait}`);}
        else result=r;break;}
      case 'recruit':result=api.recruit(1,value||'archer');if(result.ok){this.selectedIds.clear();this.selectedStructureId=null;this.setSideTab('garrison');this.tool='select';for(const id of result.ids)this.reserveSelection.add(id);}else if(result.reason?.startsWith('Military capacity reached')){this.warnOnce('capacity','Military capacity reached - upgrade the keep');result=null;}break;
      case 'move':if(!this.selectedIds.size)break;this.movePending=!this.movePending;this.fallbackPending=false;this.movePlan=null;this.preview();break;
      case 'setFallback':if(!this.selectedIds.size)break;this.fallbackPending=!this.fallbackPending;this.movePending=false;if(this.fallbackPending)this.showHint('fallback',()=>this.fallbackPending&&this.selectedIds.size>0);this.preview();break;
      case 'repairPiece':case 'demolishPiece':{
        const piece=this.selectedStructure();
        if(this.state.phase==='live'&&piece){
          const demolish=action==='demolishPiece';
          result=demolish?api.demolish(piece.x,piece.y):api.repair(piece.x,piece.y);
          if(result.ok&&this.el.info.contains?.(document.activeElement))this.canvas.focus({preventScroll:true});
          if(result.ok&&demolish)this.selectedStructureId=null;
          this.handleResult(result,result.ok?(demolish?`Demolished · ${salvage(result.refund)} refunded`:`Repaired · ${salvage(result.cost)} spent`):null,true);
          result=null;
        }
        break;
      }
      case 'clearFallback':result=api.clearFallback([...this.selectedIds]);if(result.ok){this.handleResult(result,`${result.cleared} fallback${result.cleared===1?'':'s'} cleared`);result=null;}break;
      case 'fallBack':case 'toKeep':{
        // A whole command group falls back along its plan (SPEC §16.11).
        const group=action==='fallBack'&&this.command.group();
        const whole=group&&group.fallbacks.length&&group.members.length===this.selectedIds.size&&group.members.every(id=>this.selectedIds.has(id));
        result=whole?api.groupFallBack(group.id):api[action]([...this.selectedIds]);
        if(result.ok){this.handleResult(result,this.orderText(result,action==='toKeep'?'heading for the keep':'falling back'));this.afterOrder(result);result=null;}
        break;}
      // Standing orders change the selection's stance and keep it selected,
      // so a fallback can be set next.
      case 'stance':result=api.stance([...this.selectedIds],value||undefined);if(result.ok){this.handleResult(result,result.stance==='distance'?'Keep Distance: they will withdraw from reachable threats':'Hold Ground: they stay at their posts');result=null;}break;
      case 'drawbridge':{const s=structure??this.selectedStructure();if(s?.type==='drawbridge'){result=api.operateDrawbridge(s.id);if(result.ok){this.notify(result.raised?(result.seconds?'Raising drawbridge…':'Drawbridge raised'):(result.seconds?'Lowering drawbridge…':'Drawbridge lowered'));if(this.state.phase==='live'){this.dataKey='';this.save();}result=null;}}break;}
      case 'rally':result=api.rally([...this.selectedIds]);if(result.ok){this.handleResult(result,`Rallied ${result.rallied.length}${result.refused.length?` · ${result.refused.length} rallied recently`:''}`);result=null;}break;
      case 'detonate':{const s=this.selectedStructure();if(s?.type==='charge'){result=api.detonateCharge(s.id);if(result.ok){if(this.el.info.contains?.(document.activeElement))this.canvas.focus({preventScroll:true});this.notify('Charge detonated');this.selectedStructureId=null;result=null;}}else result=api.detonate(this.selectedConnectorId);break;}
      case 'chargeMode':{const s=this.selectedStructure();if(s?.type==='charge'){result=api.configureCharge(s.id,{mode:s.mode==='manual'?'proximity':'manual'});if(result.ok){this.notify(`Charge set to ${result.mode==='manual'?'Manual':'Proximity'}`);if(this.state.phase==='live'){this.dataKey='';this.save();}result=null;}}break;}
      case 'chargeThreshold':{const s=this.selectedStructure();if(s?.type==='charge'){const c=CONFIG.zombie.charge,t=Math.max(c.minThreshold,Math.min(c.maxThreshold,s.threshold+Number(value)));result=api.configureCharge(s.id,{threshold:t});if(result.ok){if(this.state.phase==='live'){this.dataKey='';this.save();}result=null;}}break;}
      case 'gate':case 'gateMode':{const gate=structure??this.selectedStructure();if(gate?.type==='drawbridge'){this.action('drawbridge');return;}if(['gate','highgate'].includes(gate?.type)){result=api.setGateMode(gate.id,value??(gate.mode==='open'?'auto':'open'));if(result.ok){this.notify(api.gateStatus(gate.id).message);this.toast=null;}}break;}
      case 'upgradeGate':{const gate=this.selectedStructure();if(this.state.phase==='live'&&gate?.type==='gate'){result=api.place('highgate',gate.x,gate.y);if(result.ok&&this.el.info.contains?.(document.activeElement))this.canvas.focus({preventScroll:true});}break;}
      case 'pause':api.pause();break;
      case 'speed':api.setSpeed(Number(value));break;
      case 'civilianOrder':{if(this.selectedCivilianId==null)break;if(['move','clear','salvage'].includes(value)){this.civilianPick=this.civilianPick===value?null:value;break;}
        this.civilianPick=null;this.civilianMenu=null;
        if(value==='hold'){const ids=this.civilianSelection(),r=ids.map(id=>{const c=this.state.zombie.civilians.find(p=>p.id===id);return c&&Number.isFinite(c.x)?api.orderCivilian(id,{kind:'move',x:Math.floor(c.x),y:Math.floor(c.y),layer:c.layer===1?1:0}):{ok:false,reason:'Not out on the map'};});
          const ok=r.filter(x=>x.ok).length;this.handleResult(ok?{ok:true}:r[0],ok?`${ok>1?`${ok} civilians`:'Civilian'} waiting here`:null);break;}
        this.runCivilianOrder({kind:value});break;}
      case 'civilianMenu':{const m=this.civilianMenu,a=m?.actions[Number(value)];this.civilianMenu=null;if(a)this.runCivilianOrder(a.order,m.tile,a);break;}
      case 'selectAll':this.reserveSelection.clear();this.clearCivilian();this.selectedIds=new Set(this.state.zombie.archers.filter(a=>a.hp>0).map(a=>a.id));this.selectedConnectorId=null;break;
      case 'archer':this.reserveSelection.clear();this.clearCivilian();if(shift){const id=Number(value);if(!this.selectedIds.delete(id))this.selectedIds.add(id);}else this.selectedIds=new Set([Number(value)]);this.selectedConnectorId=null;this.setSideTab('garrison');if(this.state.phase==='live')this.tool='select';break;
      case 'continue':{const damaged=(this.state.results?.investigation??[]).filter(e=>this.exploredInvestigation(e));const completedSiege=this.state.siegeIndex-1;result=api.dismissReport();if(result.ok){this.save();this.aftermathNotice=null;const warnings=[];if(damaged.some(e=>e.kind==='farm'))warnings.push('Farm damaged: food production reduced');for(const kind of new Set(damaged.filter(e=>['factory','office','depot','warehouse'].includes(e.kind)).map(e=>e.kind)))warnings.push(`${kind[0].toUpperCase()+kind.slice(1)} requires repairs`);if(warnings.length){this.aftermathNotice=[this.aftermathNotice,...warnings].filter(Boolean).join(' · ');this.feedbackWarnings??=new Set();for(const e of damaged)this.feedbackWarnings.add(`${completedSiege}:damage:${e.kind}`);}}break;}
      case 'retry':result=api.retry();if(result.ok){this.selectedIds.clear();this.selectedConnectorId=null;this.tool='select';this.save();}break;
      case 'title':if(this.state.zombie.horde?.active&&!window.confirm('Return to title? The campaign resumes from the save made before this horde.'))break;if(this.state.phase==='live')this.save();this.closeMenu(false);api.returnToTitle();break;
    }
    if(result)this.handleResult(result);this.syncData();
    // Turning a stair, a gate or a bridge changes what the pointer is over.
    if(this.state.phase==='live'&&!this.drag)this.preview();
    this.refresh();
    if(this.preparationFinish)this.el['phase-actions'].append(this.preparationFinish.indicator);
  }
  keydown(e){
    if(this.preparationFinish){if(e.key!=='Tab')e.preventDefault();return;}
    if(this.personnelModal){if(e.key==='Escape'){e.preventDefault();this.canvas.focus({preventScroll:true});this.action('personnelCancel');}return;}
    if(this.startReserveModal){if(e.key==='Escape'||e.key==='Enter'){e.preventDefault();this.canvas.focus({preventScroll:true});this.action(e.key==='Escape'?'continueDeployment':'confirmStart');}return;}
    if(this.menuOpen){if(e.key==='Escape'){e.preventDefault();this.closeMenu();return;}if(e.key==='Tab'){const items=[...this.el.menu.querySelectorAll('button:not([disabled]),input[type="range"],input[type="checkbox"],summary')].filter(item=>item.getClientRects().length);if(items.length){const i=items.indexOf(document.activeElement);if(e.shiftKey&&i<=0){e.preventDefault();items[items.length-1].focus();}else if(!e.shiftKey&&(i<0||i===items.length-1)){e.preventDefault();items[0].focus();}}}return;}
    if(this.perspective?.keydown(e))return;
    if(e.key==='Escape'&&this.economy.resource){this.economy.resource=null;this.refresh();return;}
    if(e.key==='Escape'&&this.command.picking){this.cancel();return;}
    if(/INPUT|TEXTAREA|SELECT/.test(e.target.tagName)||e.target.isContentEditable)return;
    if(e.key==='Escape'){e.preventDefault();if(!this.cancel()){if(this.state.phase==='live'&&this.api.results())this.action('continue');else this.openMenu();}return;}
    if((e.ctrlKey||e.metaKey)&&!e.altKey&&this.state.phase==='live'&&(e.key.toLowerCase()==='z'||e.key.toLowerCase()==='y')){e.preventDefault();this.action(e.key.toLowerCase()==='y'||e.shiftKey?'redo':'undo');return;}
    if(e.altKey||e.ctrlKey||e.metaKey)return;
    if(e.key==='Enter'&&e.target.closest?.('button,summary'))return;
    if(e.code==='Space'&&e.target.closest?.('button:focus-visible,summary,[data-debug],[data-action="debug"],[data-action="repairKeep"],[data-action="selectKeep"],[data-alarm-focus]'))return;
    const k=e.key.toLowerCase(),c=this.camera,step=120/c.zoom;
    this.pointerShift=!!e.shiftKey;
    if(k==='shift'){if(clearanceTools.has(this.tool))this.preview();this.refreshPointer();return;}
    if(e.code==='Space'){this.spaceHeld=true;this.refreshPointer();e.preventDefault();return;}
    if(['w','arrowup'].includes(k)){c.y-=step;this.clamp();e.preventDefault();return;}
    if(['s','arrowdown'].includes(k)){c.y+=step;this.clamp();e.preventDefault();return;}
    if(['a','arrowleft'].includes(k)){c.x-=step;this.clamp();e.preventDefault();return;}
    if(['d','arrowright'].includes(k)){c.x+=step;this.clamp();e.preventDefault();return;}
    if(k==='v'){this.overview();return;}if(k==='='||k==='+'){this.zoomAt(VIEW.width/2,VIEW.height/2,1.2);return;}if(k==='-'){this.zoomAt(VIEW.width/2,VIEW.height/2,1/1.2);return;}
    if(k==='z'){this.focusUnits();return;}
    if(k==='c'){this.action('coverage');return;}
    if(k==='o'){this.setSideTab('garrison');this.command.toggle();document.getElementById('zombie-advanced').open=this.command.open;this.refresh();return;}
    if(k==='i'){this.action('debug');return;}
    if(k==='h'&&this.selectedIds.size){this.action('stance');return;}
    if(k==='f'&&this.selectedIds.size){this.action('setFallback');return;}
    // One key map for the continuous campaign: battle orders act on the
    // selected soldiers, building keys otherwise (DESIGN_DECISIONS 2026-12-21).
    if(this.state.phase==='live'){
      const soldiers=this.selectedIds.size>0,charge=['charge','connector','highconnector'].includes(this.selectedStructure()?.type);
      if(k==='p')this.action('pause');else if(['1','2','4'].includes(k))this.action('speed',k);
      else if(k==='a')this.action('alarm');
      else if((k==='e'||k==='m')&&soldiers)this.action('move');else if(k==='b'&&soldiers)this.action('fallBack');else if(k==='k'&&soldiers)this.action('toKeep');
      else if(k==='q')this.select(e.shiftKey?'cancelClearance':'clearance');
      else if(k==='x'){if(charge)this.action('detonate');else this.select('demolish');}
      else if(k==='r'){if(soldiers&&this.tool==='select')this.action('rally');else if(['stairs','house'].includes(this.tool)||this.selectedStructure()?.type==='house'||stairTypes.has(this.selectedStructure()?.type))this.action('rotateStair');else this.select('repair');}
      else if(k==='g')this.action('gate',e.shiftKey?'locked':undefined);
    }
  }
  keyup(e){if(this.perspective?.commander){this.perspective.keyup(e);return;}if(e.code==='Space')this.spaceHeld=false;const changed=this.pointerShift!==!!e.shiftKey;this.pointerShift=!!e.shiftKey;if(changed&&clearanceTools.has(this.tool))this.preview();this.refreshPointer();}
  update(dt){
    this.gestureEffects=this.gestureEffects.filter(e=>performance.now()-e.at<1200);
    const on=this.active();this.root.hidden=!on;if(!on){this.closeMenu(false);this.lastPhase='';this.lastState=null;this.debug.toggle(false);return;}
    const s=this.state,entered=this.lastState!==s;
    if(this.menuOpen&&(s!==this.menuState||s.phase!==this.menuPhase))this.closeMenu(false);
    if(entered){this.selectedIds.clear();this.reserveSelection.clear();this.clearCivilian();this.prepSaveClock=0;this.startReserveModal=false;this.personnelModal=null;this.repairAllHover=false;this.selectedConnectorId=null;this.selectedSiteId=null;this.dataKey='';this.tool='select';this.previewCells=[];this.clearancePreview=null;this.movePending=false;this.fallbackPending=false;this.badFallbacks=null;this.knownCutStairs=null;this.lastKeepHP=null;this.keepFlashUntil=0;this.alertMemory=null;this.alertNew.clear();this.bannerFailure=null;this.hint=null;this.lastState=s;}
    if(this.lastPhase!==s.phase||entered){
      this.setSideTab(s.phase==='live'?'build':'garrison',false);
      this.groupPlan=null;this.accessPlan=null;this.previewCells=[];this.clearancePreview=null;
      if(entered||s.phase==='live')this.debug.inspect(null);
      // A siege's new tools are announced once, as a passing toast; they then sit in their Build categories.
      const seen=s.phase==='live'&&!s.zombie.debug&&s.zombie.hq?.established!==false?this.api.seeUnlocks():null;
      const unlockText=seen?.shown?this.unlockBriefing(seen.eligibleLevel):null,aftermath=s.phase==='live'?this.aftermathNotice:null;
      if(unlockText||aftermath)this.notify([unlockText,aftermath].filter(Boolean).join(' · '),false,unlockText?8000:9000,true);
      if(false&&scentedAssets(s).some(a=>{const tiles=a.pieces?.length?a.pieces:Array.from({length:a.w*a.h},(_,i)=>({x:a.x+i%a.w,y:a.y+Math.floor(i/a.w)}));return tiles.some(p=>s.zombie.fog?.explored[p.y*ZOMBIE_SIZE+p.x]&&scentAt(s,p.x,p.y)>=CONFIG.zombie.scent.levels.high);})){this.warnOnce('exposed','Exposed workplace: recent human activity may attract zombies');}
      this.aftermathNotice=null;
      if(s.phase==='live'){this.save();this.dataKey='';if(entered||this.framedSiege!==s.siegeIndex){
        this.framedSiege=s.siegeIndex;
        if(s.zombie.player){this.camera.zoom=1.5;this.centerPlayer();}
        else this.frameEntries();
      }}
      this.lastPhase=s.phase;this.syncData(true);this.knownCutStairs??=new Set(this.cutStairs);this.refresh();
    }
    const events=s.zombie.blueprintEvents??[];
    const fresh=events.slice(events.indexOf(this.lastBlueprintEvent)+1);
    this.lastBlueprintEvent=events.at(-1);
    const messages=fresh.filter(e=>e.message).map(e=>e.message);
    if(messages.length)this.notify(messages.join(' · '));
    // Hordes are events inside the live campaign, not phases (DESIGN_DECISIONS 2026-12-21).
    const hordeActive=!!s.zombie.horde?.active;
    if(!entered&&this.lastHordeActive===false&&hordeActive){
      this.notify(`Horde ${s.siegeIndex} has arrived${s.zombie.announcement?` · ${s.zombie.announcement}`:''}`,false,7000,true);this.audio?.tone?.(110,.8,'sawtooth',.05,70);
      // Bring the soldiers forward, unless the player is mid-placement.
      if(this.tool==='select'&&!this.civilianPick&&!this.movePending)this.setSideTab('garrison');
      if(scentedAssets(s).some(a=>{const tiles=a.pieces?.length?a.pieces:Array.from({length:a.w*a.h},(_,i)=>({x:a.x+i%a.w,y:a.y+Math.floor(i/a.w)}));return tiles.some(p=>s.zombie.fog?.explored[p.y*ZOMBIE_SIZE+p.x]&&scentAt(s,p.x,p.y)>=CONFIG.zombie.scent.levels.high);}))this.warnOnce('exposed','Exposed workplace: recent human activity may attract zombies');
    }
    if(!entered&&this.lastSiegeIndex!=null&&s.siegeIndex>this.lastSiegeIndex){
      const seen=!s.zombie.debug?this.api.seeUnlocks():null,unlockText=seen?.shown?this.unlockBriefing(seen.eligibleLevel):null;
      this.notify([`Horde ${s.siegeIndex-1} beaten · checkpoint saved`,unlockText].filter(Boolean).join(' · '),false,unlockText?9000:6000,true);
      this.save();this.dataKey='';
    }
    // Technologies arrive when builders finish a keep upgrade, not before.
    const keepLevel=s.zombie.keep?.level??1;
    if(!entered&&this.lastKeepLevel!=null&&keepLevel>this.lastKeepLevel&&s.phase==='live'){
      const brief=this.keepBriefing(keepLevel);
      this.notify(brief,false,9000,true);this.dataKey='';
    }
    this.lastKeepLevel=keepLevel;
    this.lastHordeActive=hordeActive;this.lastSiegeIndex=s.siegeIndex;
    if(!this.toolAllowed())this.setSideTab(this.sideTab,false);
    if(s.phase==='live'){
      this.syncPause();
      // Active preparation changes the settlement as it runs: keep the
      // autosave current while time is moving (SPEC §16.31).
      if(!this.api.pauseState().paused&&!s.zombie.debug){this.prepSaveClock=(this.prepSaveClock??0)+dt;if(this.prepSaveClock>=CONFIG.zombie.prep.saveEvery){this.prepSaveClock=0;this.save();}}
      for(const id of this.civilianIds)if(!s.zombie.civilians.some(c=>c.id===id&&c.alive!==false))this.civilianIds.delete(id);
      if(this.selectedCivilianId!=null&&!s.zombie.civilians.some(c=>c.id===this.selectedCivilianId&&c.alive!==false)){const next=this.civilianIds.values().next().value;if(next!=null)this.selectedCivilianId=next;else this.clearCivilian();}
    }
    this.observationClock+=dt;this.refreshClock+=dt;this.syncData();this.refreshPointer();if(this.hoverUnitId!=null)this.hoverElapsed+=dt;
    for(const id of this.selectedIds)if(!s.zombie.archers.some(a=>a.id===id&&a.hp>0))this.selectedIds.delete(id);
    if(this.refreshClock>=.15){this.refreshClock=0;this.refresh();}
  }
  renderHud(prep,battle,alive,cap){
    const s=this.state,z=s.zombie,now=performance.now();
    const hp=Math.ceil(z.keep.hp);
    const base=z.hq?(z.hq.established?'Headquarters':buildingName(z.city.buildings[z.hq.candidateId-1])):'Keep';
    if(battle&&this.lastKeepHP!=null&&z.keep.hp<this.lastKeepHP)this.keepFlashUntil=now+450;
    this.lastKeepHP=z.keep.hp;
    this.el.keep.classList.toggle('damaged',battle&&now<this.keepFlashUntil);
    html(this.el.keep,`<span>${base}</span><strong>${hp} / ${z.keep.maxHp}</strong>${meter(`${base} health`,hp,z.keep.maxHp)}`);
    const horde=this.api.hordeStatus(),phase=!prep?'Defeat':battle?`Horde ${horde.number} attacking`:'Holding out';
    const siege=z.hq?'Survival':campaignStage(s)==='endless'?siegeTitle(s):`Siege ${s.siegeIndex}`;
    const remaining=visibleZombies(s).length;
    const chips=!prep?'':z.hq?`<div class="resource"><span>Salvage</span><strong>${Math.floor(s.salvage)}</strong></div>
      <div class="resource"><span>Food</span><strong>${this.economy.food}</strong></div>
      <div class="resource"><span>Civilians</span><strong>${this.economy.workers.total} / ${this.economy.housing}</strong></div>`:this.economy.chips();
    html(this.el.resources,`<div class="resource" title="${esc(siege)}${z.debug?' · Debug sandbox':''}"><strong>${esc(siege)}</strong><span>${z.debug?'Sandbox · ':''}${phase}</span></div>${prep?chips:''}${remaining||battle?`<div class="resource${battle?' short':''}" title="${battle?'Major horde zombies and others currently in vision':'Wandering zombies currently in vision'}"><span>${battle?'Visible horde':'Zombies seen'}</span><strong>${remaining}</strong></div>`:''}`);
    for(const b of this.el.resources.querySelectorAll('[data-action="resource"]'))b.setAttribute('aria-expanded',String(this.economy.resource===b.dataset.value));
    const slot=this.el['phase-actions'];
    const reason=[prep?this.economy.warning():'',prep&&this.economy.evacuation?.blocked?`${this.economy.evacuation.blocked} civilians cannot reach shelter`:''].filter(Boolean).join(' · ');
    // The next major horde is a countdown, not a phase (DESIGN_DECISIONS
    // 2026-12-21); Pause is the player's own, shown apart from automatic ones.
    const p=prep?this.api.pauseState():null,manual=!!p?.manual;
    const pause=manual?'Resume':'Pause';
    const waiting=z.hq?.established===false;
    const left=prep&&!battle&&!waiting?Math.ceil(horde.countdown-1e-9):0,clock=battle?`${horde.remaining} left`:`${Math.floor(left/60)}:${String(left%60).padStart(2,'0')}`;
    const clockState=prep?(p.paused?(manual?'Paused':`Paused · ${p.label}`):horde.blocked&&!battle?`Held · ${horde.blocked}`:`Running${s.speed>1?` · ${s.speed}×`:''}`):'';
    const speeds=label=>`<div class="zombie-speeds" role="group" aria-label="${label}">${[1,2,4].map(speed=>`<button class="speed${s.speed===speed?' active':''}" data-action="speed" data-value="${speed}" aria-pressed="${s.speed===speed}">${speed}×</button>`).join('')}</div>`;
    if(this.hudPhase!==s.phase&&slot.contains?.(document.activeElement))this.canvas.focus({preventScroll:true});
    this.hudPhase=s.phase;
    const timer=waiting?'':`<div class="zombie-prep-clock${p?.paused?' paused':''}${battle||left<=15&&!p?.paused?' urgent':''}" role="timer" aria-label="${battle?`Horde ${horde.number} attacking, ${horde.remaining} left`:`Horde ${horde.number} arrives in ${clock}`}" title="The next major horde. Work goes on unless you sound the alarm."><span data-prep-label>${battle?`Horde ${horde.number}`:`Horde ${horde.number} in`}</span><strong data-prep-clock>${clock}</strong><small data-prep-state>${esc(clockState)}</small></div>`;
    html(slot,prep?`${timer}<button data-action="pause" aria-pressed="${manual}">${pause} [P]</button>${speeds('Simulation speed')}${waiting&&!z.civilians.length?'':this.alarmButton()}<span id="zombie-start-reason" class="${reason?'warn':''}">${esc(reason)}</span>`:'');
    // The action slot stays operable and current while its buttons keep focus.
    if(slot.contains?.(document.activeElement)){
      const pauseButton=slot.querySelector('[data-action="pause"]');
      if(pauseButton){pauseButton.textContent=`${pause} [P]`;if(prep)pauseButton.setAttribute('aria-pressed',String(manual));}
      const clockText=slot.querySelector('[data-prep-clock]');if(clockText)clockText.textContent=clock;
      const labelText=slot.querySelector('[data-prep-label]');if(labelText)labelText.textContent=battle?`Horde ${horde.number}`:`Horde ${horde.number} in`;
      const alarm=slot.querySelector('[data-action="alarm"]'),sounding=!!z.alarm?.active;
      if(alarm){alarm.textContent=`${sounding?'All clear':'Sound alarm'} [A]`;alarm.classList.toggle('sounding',sounding);alarm.setAttribute('aria-pressed',String(sounding));}
      const stateText=slot.querySelector('[data-prep-state]');if(stateText)stateText.textContent=clockState;
      for(const button of slot.querySelectorAll('[data-action="speed"]')){
        const active=Number(button.dataset.value)===s.speed;
        button.classList.toggle('active',active);button.setAttribute('aria-pressed',String(active));
      }
    }
    const restart=this.el.menu.querySelector?.('[data-action="restartCheckpoint"]');if(restart){const info=this.api.checkpointInfo();restart.textContent=info?`Restart from ${info.label}`:'No checkpoint';restart.disabled=!info||!!z.debug;}
    const sound=this.el.menu.querySelector?.('[data-action="mute"]');if(sound){sound.textContent=this.audio?.muted?'Sound off':'Sound on';sound.setAttribute('aria-pressed',String(!this.audio?.muted));}
    this.el.menu.querySelector?.('[data-action="debug"]')?.setAttribute('aria-expanded',String(this.debug.open));
  }
  renderAlerts(battle){
    const el=this.el.alerts,now=performance.now();
    const announcedThrough=this.alertMemory?.order??0;
    const {alerts,memory}=deriveZombieAlerts(this.state,this.observation,this.alertMemory);
    this.alerts=alerts;this.alertMemory=memory;
    for(const key of this.alertNew.keys())if(!memory.active.has(key))this.alertNew.delete(key);
    for(const [key,{order}] of memory.active){
      if(this.alertNew.get(key)?.order!==order)this.alertNew.set(key,{order,until:now+2400});
    }
    const speech=this.el['alert-announcement'];
    const announced=alerts.filter(a=>memory.active.get(a.key).order>announcedThrough);
    if(announced.length||!battle&&speech.textContent)speech.textContent=announced.map(a=>`${a.severity}: ${a.text}`).join('. ');
    const status=a=>a.severity+(this.alertNew.get(a.key).until>now?' · New':'');
    const button=a=>`<button class="zombie-alert ${a.severity}" data-action="alert" data-value="${esc(a.key)}"><span class="zombie-alert-icon" aria-hidden="true">${esc(a.icon)}</span><span><small>${status(a)}</small><span data-alert-text>${esc(a.text)}</span></span></button>`;
    const focused=document.activeElement;
    if(el.contains?.(focused)&&!alerts.some(a=>a.key===focused.dataset.value))this.canvas.focus({preventScroll:true});
    const markup=alerts.map(button).join('');
    if(el.contains?.(document.activeElement)&&el.contains(focused)&&el._html!==markup){
      // Keep the focused button in place while the alerts around it change.
      for(const child of [...el.children])if(child!==focused)child.remove();
      const index=alerts.findIndex(a=>a.key===focused.dataset.value);
      if(index>=0){
        const a=alerts[index];
        focused.className=`zombie-alert ${a.severity}`;
        focused.querySelector('.zombie-alert-icon').textContent=a.icon;
        focused.querySelector('small').textContent=status(a);
        focused.querySelector('[data-alert-text]').textContent=a.text;
        focused.insertAdjacentHTML('beforebegin',alerts.slice(0,index).map(button).join(''));
        focused.insertAdjacentHTML('afterend',alerts.slice(index+1).map(button).join(''));
        el._html=markup;
      }
    }else html(el,markup);
    el.hidden=!battle||!alerts.length;
  }
  showHint(key,active,duration=Infinity){
    const phase=this.state.phase;
    if(this.seenHints.has(key)||phase!=='live')return;
    this.hint={key,active,phase,until:performance.now()+duration};
  }
  renderPending(over=false){
    const now=performance.now(),hint=this.hint;
    if(hint&&(hint.phase!==this.state.phase||now>=hint.until||!hint.active()))this.hint=null;
    if(this.hint&&!this.seenHints.has(this.hint.key)){
      this.seenHints.add(this.hint.key);
      try{globalThis.localStorage.setItem(hintStorageKey,JSON.stringify([...this.seenHints]));}catch{}
    }
    const failure=now<this.bannerFailure?.until?this.bannerFailure.text:'';
    const pending=over?'':[this.pendingAction(),failure,hintText[this.hint?.key]].filter(Boolean).join(' · ');
    if(this.el.pending.textContent!==pending)this.el.pending.textContent=pending;
    this.el.pending.hidden=!pending;
  }
  // Preparation runs in real time (SPEC §16.33): building, ordering, selecting
  // and the sidebar tabs never pause. Only blocking overlays hold the clock;
  // the player's own Pause [P] is separate and outlives them.
  autoPauseReasons(){
    const r=[];
    if(this.menuOpen)r.push('menu');
    if(this.startReserveModal||this.personnelModal||this.perspective?.inspecting!=null)r.push('dialog');
    return r;
  }
  syncPause(){if(this.active()&&this.state.phase==='live')this.api.setAutoPause(this.autoPauseReasons());}
  clearCivilian(){this.selectedCivilianId=null;this.civilianPick=null;this.civilianIds.clear();this.civilianMenu=null;}
  // The selected civilians, the described one first.
  civilianSelection(){const ids=[...this.civilianIds];if(this.selectedCivilianId!=null&&!ids.includes(this.selectedCivilianId))ids.unshift(this.selectedCivilianId);return ids;}
  selectCivilian(id,shift=false){
    if(!shift||this.selectedCivilianId==null){this.clearCivilian();this.selectedCivilianId=id;this.civilianIds.add(id);return;}
    this.civilianPick=null;this.civilianMenu=null;this.civilianIds.add(this.selectedCivilianId);
    if(this.civilianIds.has(id)){this.civilianIds.delete(id);if(this.selectedCivilianId===id)this.selectedCivilianId=this.civilianIds.values().next().value??null;}
    else this.civilianIds.add(id);
    if(this.selectedCivilianId==null)this.clearCivilian();
  }
  // What a click on this tile would do; one answer per tile, selection and
  // world revision, refreshed each second as civilians move.
  civilianActionsAt(tile,layer,ids=this.civilianSelection()){
    const z=this.state.zombie,now=performance.now(),key=[tile.x,tile.y,layer,ids,z.structureRevision,z.rubbleRevision,(z.blueprints??[]).length,z.alarm?.active].join();
    if(z.city&&ids.length&&!z.alarm?.active){
      const node=tile.y*ZOMBIE_SIZE+tile.x;
      const building=z.city.buildings.find(b=>b.demolition&&!b.demolition.planted&&
        (b.id===z.buildingAt[node]||b.doors.some(d=>d.kind!=='interior'&&d.outside===node)));
      if(building){
        const label=building.demolition.method==='manual'?'Dismantle':'Place charges';
        return {actions:[{kind:'dismantle',label,order:{kind:'dismantle',id:building.id,label}}]};
      }
    }
    const entrance=layer===0&&z.hq?.entrances.find(e=>!e.secured&&e.x===tile.x&&e.y===tile.y);
    if(entrance&&ids.length&&!z.alarm?.active){
      if(entrance.state==='jammed')return {actions:[],reason:'Force the jammed door first'};
      const cost=CONFIG.zombie.survival.secureCost;
      return {actions:[{kind:'secure',label:`Secure entrance · ${salvage(cost)}`,order:{kind:'secure',index:entrance.index}}]};
    }
    if(this.civilianActionCheck?.key===key&&this.civilianActionCheck.state===this.state&&now-this.civilianActionCheck.at<1000)return this.civilianActionCheck.result;
    const result=this.api.civilianActions(ids,tile.x,tile.y,layer);
    this.civilianActionCheck={key,state:this.state,at:now,result};return result;
  }
  civilianCommand(intent){
    if(!intent.actions.length){this.notify(intent.reason??'Civilians cannot do anything there');return;}
    if(intent.actions.length===1){this.runCivilianOrder(intent.actions[0].order,intent.tile,intent.actions[0]);return;}
    // Several sensible actions (the keep): a small menu at the click.
    this.civilianMenu={tile:intent.tile,actions:intent.actions,at:this.lastClient??null};
  }
  runCivilianOrder(order,tile=null,action=null,ids=this.civilianSelection()){
    if(!ids.length)return;
    this.civilianActionCheck=null;
    if(order.kind==='dismantle'){
      const result=this.api.orderDismantle(ids,order.id);
      this.handleResult(result,`${order.label} · Civilian order issued`);
      if(result.ok)this.save?.();
      return;
    }
    if(order.kind==='secure'){
      const result=this.api.orderSecureEntrance(ids[0],order.index);
      this.handleResult(result,'Civilian securing entrance');
      return;
    }
    const result=this.api.orderCivilians(ids,order),n=result.assigned?.length??0;
    const verb={move:'moving',clear:'clearing rubble',salvage:'gathering salvage',farm:'working the farm',build:'helping build',shelter:'returning to shelter',deliver:'delivering salvage',auto:'back on the work plan'}[order.kind]??'ordered';
    const who=n>1?`${n} civilians`:'Civilian',short=result.refused?.length&&n?` · ${result.refused.length} could not: ${result.refused[0].reason}`:'';
    this.handleResult(result,result.ok?`${who} ${verb}${short}`:null);
    if(result.ok&&tile){const now=performance.now();this.gestureEffects=this.gestureEffects.filter(e=>now-e.at<1200).slice(-7);this.gestureEffects.push({x:tile.x,y:tile.y,at:now,kind:'order',glyph:CIVILIAN_GLYPH[order.kind]??''});}
    if(result.ok)this.save?.();
  }
  // Civilians are hit by their drawn figure, which stands on its deck height.
  civilianHit(p){
    const c=this.camera,nav=graph(this.state);let best=null,bestD=11*11;
    for(const person of this.state.zombie.civilians){
      if(person.alive===false||person.sheltered||!Number.isFinite(person.x)||!Number.isFinite(person.y))continue;
      const tile=Math.floor(person.y)*ZOMBIE_SIZE+Math.floor(person.x),lift=person.layer===1?(nav.deckHeight[tile]||CONFIG.zombie.wallHeight)*4:0;
      const x=(person.x*TILE-c.x)*c.zoom,y=(person.y*TILE-lift-5-c.y)*c.zoom,d=(x-p.x)**2+(y-p.y)**2;
      if(d<bestD||d===bestD&&person.id<best.id){best=person;bestD=d;}
    }
    return best;
  }
  civilianPanel(){
    const info=this.api.civilianInfo(this.selectedCivilianId);if(!info||info.ok===false)return '';
    const ids=this.civilianSelection(),many=ids.length>1,people=ids.map(id=>this.api.civilianInfo(id)).filter(i=>i&&i.ok!==false);
    const siege=!!this.state.zombie.alarm?.active,pick=siege?null:this.civilianPick,b=(value,label,title)=>`<button data-action="civilianOrder" data-value="${value}" aria-pressed="${pick===value}" title="${esc(title)}" ${siege?'disabled':''}>${label}</button>`;
    const status=siege?({evacuating:'Evacuating',sheltered:'Sheltered',blocked:'Evacuation route blocked'}[info.status]??info.status):info.status;
    const where=info.destination?`${info.destination.x}, ${info.destination.y}${info.destination.layer?' (raised)':''}`:'—';
    const carrying=people.some(i=>i.carried>0&&i.status!=='sheltered'),manual=people.some(i=>i.manual);
    const head=many?`<h2>${ids.length} civilians</h2><p>${people.filter(i=>i.manual).length} on manual orders · carrying ${people.reduce((n,i)=>n+i.carried,0)} · showing #${info.id}</p>`
      :`<h2>${esc(info.name)}</h2><p>${esc(info.occupation)} · <b>${esc(status)}</b> · ${info.manual?'Manual order':'Automatic'}</p>`;
    // Clicking the map gives the work orders (SPEC §16.45); the panel keeps
    // the orders that have no map target.
    return `${head}${siege?'<p class="zombie-hint">Civilians shelter until you sound the all-clear</p>':''}
      <div class="zombie-civilian-orders" role="group" aria-label="Civilian orders">${b('hold','Wait here','Stop and wait where they stand')}${b('shelter','To shelter','Go home and stay there')}${carrying?b('deliver','Deliver','Carry the load to the keep now, then carry on'):''}${manual?b('auto',info.resumes&&!many?`Resume auto · ${esc(info.resumes)}`:'Resume auto','Back to the automatic work plan'):''}</div>
      <p>${esc(info.task)}${info.workplace?` · ${esc(info.workplace)}`:''} · to ${esc(where)} · carrying ${info.carried}/${info.capacity}</p>${health(Math.round(info.health*100),100)}${pick?`<p class="zombie-hint">${pick==='move'?'Click a destination':pick==='clear'?'Click a rubble tile':'Click a salvage site'} · Esc cancels</p>`:`<p class="zombie-hint">Click the map: ground, rubble, a site, a farm, a blueprint or the keep. Shift-click or drag adds civilians.</p>`}`;
  }
  // The action menu for a click with several sensible actions.
  renderCivilianMenu(){
    const el=this.el['civilian-menu'];if(!el)return;const m=this.civilianMenu;
    if(!m){if(!el.hidden){el.hidden=true;el.innerHTML='';}return;}
    const html=`<div class="zombie-civilian-menu-title">Civilians at ${m.tile.x}, ${m.tile.y}</div>${m.actions.map((a,i)=>`<button data-action="civilianMenu" data-value="${i}">${CIVILIAN_GLYPH[a.kind]??''} ${esc(a.label)}</button>`).join('')}`;
    if(el.innerHTML!==html)el.innerHTML=html;el.hidden=false;
    const wrap=this.canvas.parentElement?.getBoundingClientRect?.();
    if(wrap&&m.at&&el.style){el.style.left=`${Math.max(4,Math.min(wrap.width-180,m.at.x-wrap.left+8))}px`;el.style.top=`${Math.max(4,Math.min(wrap.height-120,m.at.y-wrap.top+8))}px`;}
  }
  civilianOrderAt(tile){
    const kind=this.civilianPick;this.civilianPick=null;
    const order=kind==='move'?{kind,x:tile.x,y:tile.y,layer:this.layerAt(tile)}:kind==='clear'?{kind,x:tile.x,y:tile.y}:{kind:'salvage',site:this.discoveredSiteAt(tile)?.id??siteAt(this.state,tile.x,tile.y)?.id};
    this.runCivilianOrder(order,tile);
  }
  refresh(){
    if(!this.active())return;this.syncPause();this.economy.sync();this.refreshPointer();const s=this.state,z=s.zombie,prep=s.phase==='live',battle=!!z.horde?.active,over=s.phase==='defeat',alive=z.archers.filter(a=>a.hp>0).length,cap=this.observation?.archerCap??garrisonCap(s);
    this.root.classList.toggle('debug-sandbox',!!z.debug);
    this.root.classList.toggle('in-battle',battle);
    this.renderHud(prep,battle,alive,cap);
    this.renderAlerts(battle);this.renderCivilianMenu();
    this.el.clock.textContent=`Day ${Math.floor(s.time/60)}:${String(Math.floor(s.time%60)).padStart(2,'0')} · Zoom ${Math.round(this.camera.zoom*100)}%`;
    // A recall whose way back was cut mid-route (SPEC §16.46): say so once.
    const cutOff=z.archers.filter(a=>a.hp>0&&a.recallBlocked).length;
    if(cutOff>(this.recallCutOff??0))this.notify(`${cutOff===1?'A soldier':`${cutOff} soldiers`} cannot get back to the keep and will hold where they are`);
    this.recallCutOff=cutOff;
    const tab=this.sideTab,build=tab==='build',economy=tab==='economy',garrison=tab==='garrison';
    for(const button of document.getElementById('zombie-side-tabs').querySelectorAll('[data-action="sideTab"]')){button.setAttribute('aria-pressed',String(button.dataset.value===tab));button.setAttribute('aria-expanded',String(!this.sideCollapsed));}
    const waiting=z.hq?.established===false;
    this.el.palette.hidden=!prep||garrison||waiting&&build;
    const management=document.getElementById('zombie-management');if(management)management.hidden=!prep||waiting;
    if(prep)this.buildPalette();
    for(const button of this.el.palette.querySelectorAll('[data-tool]')){
      const key=button.dataset.tool;
      button.classList.toggle('active',this.tool===key);
      button.setAttribute('aria-pressed',String(this.tool===key));
      button.classList.toggle('unaffordable',prep&&pieces.has(key)&&s.salvage<this.toolPrice(key));
    }
    const piece=this.selectedStructure(),connector=connectorTypes.has(piece?.type)?piece:null;
    const selected=z.archers.filter(a=>a.hp>0&&this.selectedIds.has(a.id));
    if(selected.length)this.showHint('soldier',()=>this.selectedIds.size>0&&!this.movePending&&!this.fallbackPending);
    // Fallbacks are shown for the selection only, not all through a battle.
    this.selectedStair=prep&&piece&&stairTypes.has(piece.type)?this.api.stairAccess(piece.id):null;
    this.selectedFallbacks=selected.length?this.api.fallbacks(selected.map(a=>a.id))??[]:[];
    const tool=prep&&(pieces.has(this.tool)||clearanceTools.has(this.tool)||['repair','demolish','replant'].includes(this.tool))?this.toolInfo(this.tool):'';
    const economicPiece=piece&&['farm','house','granary'].includes(piece.type);
    const site=!piece&&!selected.length&&z.sites.find(site=>site.id===this.selectedSiteId&&siteDiscovered(s,site));
    const civilian=this.selectedCivilianId!=null?this.civilianPanel():"";
    const inspection=civilian&&(economy||build||garrison)?civilian:economy?(site?this.economy.siteInfo(site):economicPiece?this.economy.buildingInfo(piece):this.keepSelected?this.keepInfo():''):garrison?(piece&&!economicPiece?this.structureInfo(piece):this.keepSelected?this.keepInfo():selected.length?this.archerInfo(selected,prep,battle):'<p class="zombie-hint">Select soldiers to issue orders.</p>'):build?(piece?(economicPiece?this.economy.buildingInfo(piece):this.structureInfo(piece)):this.keepSelected?this.keepInfo():''):'';
    const toolCard=waiting&&build?'<h2>Headquarters</h2><p>Inspect a marked building to compare sites. Secure the entrances to unlock defenses.</p>':(build||economy&&!inspection)?tool:'';
    if(economy&&(economicPiece||site))this.economy.renderInspector(toolCard+inspection);
    else html(this.el.info,toolCard+inspection);
    this.el.info.hidden=!inspection&&!toolCard;
    if(this.el.info.contains?.(document.activeElement)&&selected.length)this.updateFocusedCommands(selected);
    if(this.el.info.contains?.(document.activeElement)&&piece)this.updateFocusedStructure(piece);
    const live=z.archers.filter(a=>a.hp>0),kinds=[...new Set(live.map(a=>a.kind??'archer'))];
    if(this.rosterFilter!=='all'&&!kinds.includes(this.rosterFilter))this.rosterFilter='all';
    const reserves=z.reserve.filter(a=>a.hp>0),summary=Object.entries(SOLDIER_NAME).map(([kind,name])=>{const n=reserves.filter(a=>(a.kind??'archer')===kind).length;return n?`${n} ${n===1?name:kind==='archer'?'Riflemen':name+'s'}`:'';}).filter(Boolean).join(' · ');
    const gs=garrisonStatus(s);
    // Keep garrison defence (SPEC §16.46): firing positions are not the military cap.
    const keepGarrison=`<h2>Keep Garrison: ${gs.stationed} soldier${gs.stationed===1?'':'s'}</h2><p class="zombie-garrison-lines" data-keep-garrison>Active defenders <b>${gs.active} / ${gs.capacity}</b> · Reserves ${gs.reserves}<br>Deployed elsewhere ${gs.deployed}${gs.returning?` · Returning ${gs.returning}`:''} · Keep level ${gs.level}</p>${prep?`<button data-action="recallGarrison" ${gs.deployed>0?'':'disabled'} title="Every deployed soldier walks back to the keep and joins its garrison on arrival.">Recall Garrison</button>`:''}`;
    html(this.el.side,`<div class="zombie-section"><h2>Garrison</h2><p>Soldiers ${alive+reserves.length} / ${garrisonCap(s)}</p>${keepGarrison}<h2>Available Reserves</h2><p>${summary||'No reserves'}</p>${prep?`<button data-action="reserveAll" ${reserves.length?'':'disabled'}>Select all</button>${this.reserveSelection.size?`<p class="zombie-hint">Click or drag to deploy selected soldiers.</p>${this.personnelButtons()}`:''}`:''}<div class="zombie-reserves zombie-roster">${reserves.map(a=>prep?`<button data-action="reserve" data-value="${a.id}" aria-pressed="${this.reserveSelection.has(a.id)}" class="${this.reserveSelection.has(a.id)?'active':''}">${SOLDIER_GLYPH[a.kind??'archer']} ${SOLDIER_NAME[a.kind??'archer']} #${a.id}<small>${Math.ceil(a.hp)} HP${a.loophole!==undefined?' · defending':''}</small></button>`:`<span>${SOLDIER_GLYPH[a.kind??'archer']} ${SOLDIER_NAME[a.kind??'archer']} #${a.id} · ${Math.ceil(a.hp)} HP${a.loophole!==undefined?' · defending':''}</span>`).join('')}</div><h2>Deployed Soldiers</h2><button data-action="selectAll">Select all deployed</button>${kinds.length>1?`<div class="zombie-filters">${[['all','All'],...kinds.map(k=>[k,k==='archer'?'Riflemen':`${SOLDIER_NAME[k]}s`])].map(([k,n])=>`<button data-action="rosterFilter" data-value="${k}" aria-pressed="${this.rosterFilter===k}">${n}</button>`).join('')}</div>`:''}<div class="zombie-roster">${live.filter(a=>this.rosterFilter==='all'||(a.kind??'archer')===this.rosterFilter).map(a=>`<button data-action="archer" data-value="${a.id}" aria-pressed="${this.selectedIds.has(a.id)}" class="${this.selectedIds.has(a.id)?'active':''} morale-${a.moraleState??'steady'}" title="Select ${SOLDIER_NAME[a.kind??'archer']} ${a.id}: ${Math.ceil(a.hp)} HP · ${this.moraleLabel(a)}">${SOLDIER_GLYPH[a.kind??'archer']}${a.id}${a.returning?' ↩':''}${a.moraleState==='routing'?' ⚠':a.moraleState==='shaken'||a.hp/a.maxHp<.35?' !':''}<small>${Math.ceil(a.hp)} HP</small></button>`).join('')}</div></div>`);
    const recruitment=document.getElementById('zombie-recruitment');
    html(recruitment,`<h2>Recruitment</h2>${Object.keys(SOLDIER_NAME).map(kind=>this.recruitButton(kind)).join('')}`);
    const civilianRecruitment=document.getElementById('zombie-civilian-recruitment');
    html(civilianRecruitment,z.hq?'':this.recruitButton('survivor'));if(civilianRecruitment)civilianRecruitment.hidden=!economy||!prep||!!z.hq;
    this.el.side.hidden=!garrison;recruitment.hidden=!garrison||!prep||waiting;
    document.getElementById('zombie-group-section').hidden=!garrison;
    const advanced=document.getElementById('zombie-advanced');advanced.hidden=!garrison;if(advanced.open!==this.command.open)advanced.open=this.command.open;
    for(const button of this.el.side.querySelectorAll('[data-action="archer"]')){
      button.classList.toggle('active',this.selectedIds.has(Number(button.dataset.value)));
    }
    const stairButtons=this.selectedStair&&!piece.destroyed&&piece.hp>0?'<button data-action="rotateStair">Rotate entrance [R]</button><button data-action="unstair">Convert back to wall</button>':'';
    // Contextual commands only; the box disappears when there are none.
    const actions=`${garrison&&prep?`<button data-action="coverage" aria-pressed="${this.coverageVisible}">Coverage [C]</button>`:''}${build?stairButtons:''}${garrison&&battle&&connector?`<button class="danger" data-action="detonate" ${connector.hp<=0||connector.destroyed||connector.rubble||connector.fuse!==undefined?'disabled':''}>Detonate [X]</button>`:''}`;
    html(this.el.actions,actions);this.el.actions.hidden=!actions;
    this.el.actions.querySelector('[data-action="coverage"]')?.setAttribute('aria-pressed',String(this.coverageVisible));
    for(const button of this.el.actions.querySelectorAll('[data-action="economyOverlay"]'))button.setAttribute('aria-pressed',String(this.economy[`${button.dataset.value}Visible`]));
    const content=document.getElementById('zombie-tab-content');
    this.root.classList.toggle('build-fill',build&&prep);
    const order=build?[this.el.info,this.el.palette,this.el.actions]:economy?[this.el.info,civilianRecruitment,this.el.palette,document.getElementById('zombie-economy'),this.el.actions]:[this.el.info,recruitment,this.el.side,document.getElementById('zombie-group-section'),advanced,this.el.actions];
    if(this.layoutTab!==tab){for(const element of order)content.append(element);this.layoutTab=tab;}
    this.economy.render();this.command.render(true);this.debug.render();
    const reserveCount=z.reserve.filter(a=>a.hp>0).length;
    // A defeated horde's report is non-modal (DESIGN_DECISIONS 2026-12-21):
    // it sits in a corner while the campaign keeps running.
    const report=prep&&!!s.results&&!this.personnelModal;
    html(this.el.modal,over||report?this.resultsCard():this.personnelModal&&prep?this.personnelCard():'');this.el.modal.hidden=!over&&!report&&!(this.personnelModal&&prep);
    this.el.modal.classList.toggle('report',report);
    if(!this.el.modal.hidden)this.perspective?.release();
    this.renderPending(over);
    this.el.status.textContent=performance.now()<this.messageUntil?this.message:this.statusText();
    this.el.status.classList.toggle('invalid',this.previewCells.some(cell=>!cell.ok));
  }
  pileText(progress){
    if(!(progress>0))return '';const pct=Math.min(99,Math.floor(progress*100));
    return progress>=1?'Corpse pile: climbable':progress>=.8?`Corpse pile: ${pct}% — climbing imminent`:`Corpse pile: ${pct}%`;
  }
  toolInfo(tool){
    const [name,icon,description]=tools[tool];
    const price=clearanceTools.has(tool)?'Free designation · workers clear it during preparation and the aftermath shift':pieces.has(tool)?`${salvage(this.toolPrice(tool))}${singles.has(tool)?'':' per tile'}`:tool==='repair'?'Price varies with damage':'Refund varies with condition';
    const treasury=this.state.zombie.debug?.unlimitedSalvage?'Unlimited salvage':`${salvage(this.state.salvage)} available`;
    const logistics=this.gateLogisticsText(tool);
    return `<div class="zombie-tool-card"><h2><span aria-hidden="true">${icon}</span> ${name}</h2><p><b>${price}</b> · ${treasury}</p><p>${esc(description)}</p>${logistics?`<p>${esc(logistics)}</p>`:''}<p class="zombie-hint">${toolShortcuts[tool]?`${toolShortcuts[tool]} · `:''}Esc cancels</p></div>`;
  }
  gateLogisticsText(tool){
    if(!['gate','highgate'].includes(tool)||!this.hover||this.state.phase!=='live')return '';
    const {x,y}=this.hover,key=[tool,x,y,this.economy.key].join(':');
    if(this.gateLogisticsCache?.state===this.state&&this.gateLogisticsCache.key===key)return this.gateLogisticsCache.text;
    let text='';
    if(this.api.preview(tool,x,y).ok){
      const result=this.api.logisticsPreview({type:tool,x,y});
      if(result.ok){const changes=result.after.flatMap(after=>{const before=result.before.find(row=>row.building===after.building);if(!before||before.steps===after.steps&&before.factor===after.factor)return [];const steps=n=>Number.isFinite(n)?n:'unreachable';return [`${after.type} · steps ${steps(before.steps)} → ${steps(after.steps)} · access ${before.factor*100}% → ${after.factor*100}%`];});text=`Creates another entrance${changes.length?' · '+changes.join('; '):' · no supply route change'}`;}
    }
    this.gateLogisticsCache={state:this.state,key,text};return text;
  }
  buildChip(){
    if(!this.drag||!this.previewCells.length||!pieces.has(this.tool)||singles.has(this.tool))return '';
    const valid=this.previewCells.filter(tile=>tile.ok),blocked=this.previewCells.length-valid.length;
    return `${valid.length} ${valid.length===1?'tile':'tiles'} · ${salvage(valid.reduce((cost,tile)=>cost+tile.cost,0))}${blocked?` · ${blocked} blocked`:''}`;
  }
  moraleLabel(a){const m=Math.round(a.morale??100);return a.moraleState==='routing'?(a.lastStand?`Cornered · last stand (${m})`:`Fleeing (${m})`):a.moraleState==='shaken'?`Shaken (${m})`:`Steady (${m})`;}
  selectionStance(selected){
    const first=selected[0].stance==='distance'?'distance':'hold';
    return selected.every(a=>(a.stance==='distance'?'distance':'hold')===first)?first:null;
  }
  rallyReason(selected){
    return selected.some(a=>this.state.time>=(a.rallyReady??0))?'':'All selected soldiers rallied recently.';
  }
  commandGrid(selected,battle){
    const stance=this.selectionStance(selected),reason=battle?this.rallyReason(selected):'';
    const button=(action,label,extra='')=>`<button data-action="${action}" ${extra}>${label}</button>`;
    return `<div class="zombie-orders" role="group" aria-label="Soldier commands">
      ${battle?button('move','Move [E]',`class="zombie-order-main" aria-pressed="${this.movePending}"`)+button('fallBack','Fall Back [B]','class="zombie-order-main"')+button('toKeep','To Keep [K]')+button('rally','Rally [R]',`aria-describedby="zombie-rally-reason" ${reason?'disabled':''}`):''}
      ${button('setFallback','Set Fallback [F]',`class="zombie-order-fallback" aria-pressed="${this.fallbackPending}"`)}
      <div class="zombie-stance" role="group" aria-label="Stance [H]">${[['hold','Hold Ground'],['distance','Keep Distance']].map(([value,label])=>button('stance',`<span aria-hidden="true">✓</span> ${label} [H]`,`data-value="${value}" aria-pressed="${stance===value}"`)).join('')}</div>
    </div>${battle?`<p id="zombie-rally-reason" class="zombie-hint" ${reason?'':'hidden'}>${reason}</p>`:''}`;
  }
  updateFocusedCommands(selected){
    const info=this.el.info,stance=this.selectionStance(selected);
    for(const button of info.querySelectorAll('[data-action="stance"],[data-action="move"],[data-action="setFallback"]')){
      const {action,value}=button.dataset;
      button.setAttribute('aria-pressed',String(action==='stance'?stance===value:action==='move'?this.movePending:this.fallbackPending));
    }
    const label=info.querySelector('[data-selection-stance]');
    if(label)label.textContent=stance==='hold'?'Hold Ground':stance==='distance'?'Keep Distance':'Mixed';
    const rally=info.querySelector('[data-action="rally"]');
    if(rally){
      const reason=this.rallyReason(selected),note=info.querySelector('#zombie-rally-reason');
      note.textContent=reason;note.hidden=!reason;rally.disabled=!!reason;
    }
  }
  // Return to Reserve keeps the soldier; Convert keeps the person; Dismiss keeps neither.
  personnelButtons(){
    return '<div class="zombie-personnel"><button data-action="personnel" data-value="convert" title="Leave military service but stay in the settlement as an idle civilian. No refund.">Convert to civilian</button><button class="danger" data-action="personnel" data-value="dismiss" title="Leave the settlement for good, freeing military capacity. No refund.">Dismiss soldiers</button></div>';
  }
  personnelCard(){
    const {action,ids}=this.personnelModal,z=this.state.zombie,units=ids.map(id=>z.archers.find(a=>a.id===id)??z.reserve.find(a=>a.id===id)).filter(Boolean);
    const kinds=Object.entries(SOLDIER_NAME).map(([kind,name])=>{const n=units.filter(a=>(a.kind??'archer')===kind).length;return n?`${n} ${n===1?name.toLowerCase():kind==='archer'?'riflemen':name.toLowerCase()+'s'}`:'';}).filter(Boolean).join(' · ');
    const n=units.length,who=`${n} soldier${n===1?'':'s'}`,dismiss=action==='dismiss';
    const text=dismiss?`They leave the settlement permanently and free ${n} military place${n===1?'':'s'}. Recruitment costs are not refunded.`:`They leave military service and stay as idle civilians you can assign in Economy. They use civilian housing. Recruitment costs are not refunded.`;
    return `<div class="result-card" role="dialog" aria-modal="true" aria-label="${dismiss?'Dismiss soldiers':'Convert to civilians'}"><h2>${dismiss?`Dismiss ${who}?`:`Convert ${who} to civilians?`}</h2><p><strong>${esc(kinds)}</strong></p><p>${text} This cannot be undone.</p><button data-action="personnelCancel">Cancel</button><button class="${dismiss?'danger':'primary'}" data-action="personnelConfirm">${dismiss?'Dismiss':'Convert'}</button></div>`;
  }
  archerInfo(selected,prep,battle){
    const one=selected.length===1?selected[0]:null,count={steady:0,shaken:0,routing:0};for(const a of selected)count[a.moraleState??'steady']++;
    const byKind=kind=>selected.filter(a=>(a.kind??'archer')===kind);
    const composition=Object.entries(SOLDIER_NAME).map(([kind,name])=>[byKind(kind).length,kind,name.toLowerCase()]).filter(([n])=>n).map(([n,kind,name])=>`${n} ${n===1?name:kind==='archer'?(name==='Rifleman'?'Riflemen':'riflemen'):name+'s'}`).join(' · ');
    const stance=this.selectionStance(selected);
    const fb=this.fallbackSummary(selected);
    const snipers=byKind('sniper'),flamers=byKind('flamer'),mode=snipers[0]?.priorityKind??snipers[0]?.targetMode??'brute';
    const modes=snipers.length&&unlocked(this.state,'targetPriority')?`<label class="zombie-command-row"><span>Sniper targets</span><select data-sniper-mode aria-label="Sniper target priority">${sniperModes().map(m=>`<option value="${m}" ${m===mode?'selected':''}>${MODE_NAME[m]}</option>`).join('')}</select></label>${snipers.some(a=>a.priorityKind)?'<p class="zombie-hint">Their group\'s Prioritize order overrides this.</p>':''}`:'';
    const groups=this.api.groups().filter(g=>g.members.some(id=>this.selectedIds.has(id)));
    const header=one?this.soldierHeader(one):`<h2>${selected.length} soldiers selected</h2><p>${composition}</p><p>${count.steady} steady · ${count.shaken} shaken · ${count.routing} fleeing</p>`;
    return `${header}${prep?`<button data-action="returnReserve" title="They walk back to the keep and join its garrison on arrival.">Return to keep</button>${this.personnelButtons()}`:''}<p>Stance · <span data-selection-stance>${stance==='hold'?'Hold Ground':stance==='distance'?'Keep Distance':'Mixed'}</span></p>
      ${prep||battle?this.commandGrid(selected,battle):''}
      ${!one&&snipers.length?`<p>${snipers.reduce((n,a)=>n+(a.ammo??CONFIG.zombie.sniper.ammo),0)} rounds</p>`:''}${modes}
      ${!one&&flamers.length?`<p>${flamers.reduce((n,a)=>n+(a.fuel??CONFIG.zombie.flamer.bursts),0)} bursts of fuel</p>`:''}
      ${flamers.some(a=>a.blocked==='friends')?'<p class="pile-warning">Holding fire: friends in the flame</p>':''}
      <p class="${fb.bad?'pile-warning':''}">${fb.text}</p>
      ${selected.some(a=>a.fallback)?'<button data-action="clearFallback">Clear fallback</button>':''}
      ${groups.length?`<p>Groups · ${groups.map(g=>esc(g.name)).join(' · ')}</p>`:''}`;
  }
  recallText(r){
    const n=r.returning?.length??0,arrived=r.arrived?.length??0,refused=r.refused?.length??0;
    const head=n?`${n} soldier${n===1?'':'s'} returning to the keep`:`${arrived} soldier${arrived===1?'':'s'} back in the keep`;
    return refused?`${head} · ${refused} cannot get back: ${r.refused[0].reason}`:head;
  }
  soldierName(a){return SOLDIER_NAME[a.kind??'archer'];}
  structureName(type){return tools[type]?.[0]??type;}
  soldierHeader(a){
    const kind=a.kind??'archer',hp=Math.ceil(a.hp),morale=Math.round(a.morale??100);
    const where=a.layer?(this.onKeep(a)?'Keep roof':`Battlement height ${Number(surfaceHeight(this.state,a).toFixed(1))}`):'Ground';
    const doing=a.lastStand?'Last stand':a.moraleState==='routing'?'Fleeing':a.returning?'Returning to the keep':a.withdrawing?'Withdrawing':a.route?.length||a.climb?'Moving':a.recallBlocked?'Holding · no way back to the keep':'Holding';
    return `<h2><span aria-hidden="true">${SOLDIER_GLYPH[kind]}</span> ${SOLDIER_NAME[kind]} #${a.id}</h2>
      <p>${hp} / ${a.maxHp} HP</p>${meter('Soldier health',hp,a.maxHp)}
      <div class="zombie-morale morale-${a.moraleState??'steady'}"><p>Morale · ${this.moraleLabel(a)}</p>${meter('Morale',morale,100)}</div>
      <p>${where} · ${rangeOf(a)}-tile range${a.ammo!=null?` · ${a.ammo} rounds`:a.fuel!=null?` · ${a.fuel} bursts`:''}</p><p>${doing}</p>`;
  }
  // "Fallback: 3 set · 1 blocked", from the simulation's own status.
  fallbackSummary(selected){
    const list=this.selectedFallbacks??[],n={available:0,blocked:0,lost:0};for(const f of list)n[f.status]++;
    if(!list.length)return {text:'Fallback: none — Keep Distance finds the nearest safe place',bad:false};
    const parts=[`${list.length===selected.length?(list.length===1?'set':`${list.length} set`):`${list.length} of ${selected.length} set`}`];
    if(n.blocked)parts.push(`${n.blocked} cut off`);if(n.lost)parts.push(`${n.lost} position${n.lost>1?'s':''} gone`);
    return {text:`Fallback: ${parts.join(' · ')}`,bad:!!(n.blocked||n.lost)};
  }
  doorLine(){
    const d=this.observation?.door??this.state.zombie.keep.door;
    const broken=d.secure===false||d.hp<=0,attacked=this.alertMemory?.active.has('keep-door');
    const condition=broken?'Broken · zombies can climb the stair':attacked?'Under attack':d.hp<d.maxHp?'Damaged':'Intact';
    return `<p class="${broken||attacked?'pile-warning':''}">Door · ${condition} · ${Math.ceil(d.hp)} / ${d.maxHp} HP</p>`;
  }
  // Keep repair (SPEC §16.15). Prices come from the api's own quote.
  keepInfo(){
    const z=this.state.zombie,q=this.api.keepUpgradeQuote(),n=q.next,count=[...z.archers,...z.reserve].filter(a=>a.hp>0).length;
    // Keep upgrades are built by the Builders crew (DESIGN_DECISIONS 2026-12-23).
    const p=q.project,nextLine=n?`<p>Next: Level ${n.level} · ${n.cost} salvage · ${n.seconds} s for one builder · ${this.state.salvage>=n.cost?'ready to build':`${n.cost-Math.floor(this.state.salvage)} more salvage needed`}</p><p>Soldiers ${n.military} · Keep HP ×${n.hpMult} · Door HP ×${n.doorMult}${n.mounts?` · Mounts ${n.mounts}`:''}</p>${n.unlocks.length?`<p class="zombie-keep-unlocks">Unlocks: ${esc(n.unlocks.join(', '))}</p>`:''}`:'<p>Maximum keep level.</p>';
    const project=p?`<div class="zombie-keep-project" data-keep-project="${p.id}"><p>Upgrading to Level ${p.level} · ${Math.floor(p.progress*100)}% · <b>${esc(p.status)}</b>${p.secondsRemaining!=null?` · ~${Math.ceil(p.secondsRemaining)} s`:''}</p><div class="meter progress"><i style="width:${(p.progress*100).toFixed(1)}%"></i></div><p class="zombie-hint">The keep stays in use. Benefits and technologies arrive when the builders finish. Builders: Economy tab.</p><button data-action="cancelKeepUpgrade" data-value="${p.id}">Cancel upgrade · +${p.refund}</button></div>`:'';
    const gs=garrisonStatus(this.state);
    const upgrade=`<p>Keep level ${q.level} · Soldiers ${count} / ${garrisonCap(this.state)}</p><p>Garrison · ${gs.active} / ${gs.capacity} firing positions manned · ${gs.reserves} in reserve</p>${project||nextLine}${p?'':`<button data-action="upgradeKeep" ${q.ok?'':'disabled'} title="${esc(q.reason||'Upgrade keep')}">Upgrade keep${n?` · ${salvage(n.cost)}`:''}</button>${q.reason&&n?`<p class="zombie-hint">${esc(q.reason)}</p>`:''}`}`;
    let r=this.api.keepRepair(),head=`<h2>Keep · Centre</h2><div class="zombie-inspection-hp">${health(r.hp,r.maxHp)}</div>${this.state.phase==='live'?`<p>Civilian housing ${z.civilians.filter(c=>c.alive!==false).length}/${this.economy.housing} · Food held ${z.keep.food}/${CONFIG.zombie.economy.keepCapacity}</p>${upgrade}`:this.doorLine()}`;
    const threats=[...(this.alertMemory?.active.values()??[])].filter(({alert})=>alert.keep);
    // Threats show whether or not a repair is on offer: a safe repair can be
    // available mid-horde in the continuous campaign.
    const threatList=threats.length?`<ul class="zombie-keep-threats" aria-label="Active keep threats">${threats.map(({alert})=>`<li>${esc(alert.text)}</li>`).join('')}</ul>`:'';
    if(!r.available||!(r.missing>0))return head+threatList;
    head+=threatList;
    const button=(value,label,offer)=>`<button data-action="repairKeep" data-value="${value}" ${offer.affordable?'':'disabled'}>${label} · ${salvage(offer.cost)}</button>`;
    const {step}=CONFIG.zombie.keepRepair;
    return head+`<p>Missing ${Math.ceil(r.missing)} HP · full repair <b class="${r.full.affordable?'':'short'}">${salvage(r.full.cost)}</b></p>`+
      (r.missing>step?button(step,`Repair ${step} HP`,r.step):'')+button('full','Repair fully',r.full)+
      (!r.full.affordable&&r.budget.affordable?button(r.budget.hp,`Spend what I have: ${Math.floor(r.budget.hp)} HP`,r.budget):'')+
      `<p class="zombie-hint">1 salvage restores ${CONFIG.zombie.keepRepair.hpPerSalvage} HP. Damage stays until you repair it; the door is rehung free after each victory.</p>`;
  }
  // How the gate is faring against the crowd: words and a bar, never a countdown.
  pressureLine(status){
    const p=status.pressure;
    if(status.open)return '<p class="zombie-hint">Open: the crowd walks through and puts no strain on it.</p>';
    if(!this.state.zombie.horde?.active&&!this.state.zombie.zombies.some(a=>a.hp>0))return `<p class="zombie-hint">Holds against about ${p.hold} zombies pushing together. Brutes push like ${CONFIG.zombie.pressureMass.brute}, runners like half. Larger crowds break it faster.</p>`;
    const words={holding:'Holding',building:'Pressure building',straining:'Heavy strain',critical:'Breach imminent'}[p.stage],trend=p.trend==='steady'?' · steady':p.trend==='rising'?' ▲ rising':' ▼ easing';
    return `<div class="gate-pressure ${p.stage}"><p><b>${words}</b>${trend}</p><div class="gate-pressure-bar" role="img" aria-label="Crowd pressure ${Math.round(p.stress)}, holds ${p.hold}"><i style="width:${Math.min(100,Math.round(p.stress/p.hold*50))}%"></i></div><p class="zombie-hint">Pressure ${Math.round(p.stress)} · holds up to ${p.hold}${p.crowd?` · ${p.crowd} pushing`:''}</p></div>`;
  }
  gateDetails(status,broken){
    if(broken)return '<p class="pile-warning">Destroyed · open breach</p>';
    const physical=status.motion==='opening'?'Opening':status.motion==='closing'?'Closing':status.open?'Open':'Closed';
    const damaged=status.pressure.damage!=='sound';
    return `<p>Gate · ${physical}${damaged?' · <span class="pile-warning">Damaged leaves</span>':''}</p>${this.pressureLine(status)}<p>${esc(status.message)}</p>${status.obstructed?`<p class="pile-warning">Obstructed · ${esc(status.obstructed)}</p>`:''}`;
  }
  chargeStatus(s){
    const status=s.state==='triggering'?'<b class="charge-trigger">Triggering</b>':s.state==='detonated'?'Detonated':'Armed';
    const nearby=visibleZombies(this.state).filter(z=>Math.hypot(z.x-s.x-.5,z.y-s.y-.5)<=CONFIG.zombie.charge.detectRadius).length;
    return `<p>${status} · ${s.mode==='proximity'?'Proximity':'Manual'} · blast ${CONFIG.zombie.charge.blastRadius} tiles</p><p class="charge-count"><b>${nearby}</b> visible zombies nearby · threshold ${s.threshold}</p>`;
  }
  drawbridgeDetails(s,total,max){
    const broken=s.destroyed||s.hp<=0,jammed=total<CONFIG.zombie.jamBelow*max;
    const moving=s.motion?.to==='raised'?'Raising':'Lowering';
    const state=broken?'Fallen · elevated route severed':s.motion?`${moving} · ${Math.round((1-s.motion.remaining/s.motion.total)*100)}%`:s.raised?'Raised · walkway cut':'Lowered · walkway open';
    return {state,jammed:jammed&&!broken,text:`<p>${state}${jammed&&!broken?' · <span class="pile-warning">Winch jammed</span>':''}</p>`,label:s.motion?`${moving}…`:`${s.raised?'Lower':'Raise'} drawbridge`,busy:broken||!!s.motion};
  }
  // Refresh readouts and control state without replacing the focused control.
  updateFocusedStructure(s){
    const info=this.el.info,broken=s.destroyed||s.rubble||s.hp<=0;
    const gate=info.querySelector('[data-gate-status]');
    if(gate){
      const status=this.api.gateStatus(s.id);
      html(info.querySelector('.zombie-inspection-hp'),health(s.hp,s.maxHp));
      html(gate,this.gateDetails(status,broken));
      for(const button of info.querySelectorAll('[data-action="gateMode"]')){
        button.setAttribute('aria-pressed',String(status.mode===button.dataset.value));
        button.setAttribute('aria-disabled',String(broken));
      }
    }
    const charge=info.querySelector('[data-charge-status]');
    if(charge){
      html(info.querySelector('.zombie-inspection-hp'),health(s.hp,s.maxHp));
      html(charge,this.chargeStatus(s));
      const live=s.state!=='detonated',mode=info.querySelector('[data-action="chargeMode"]');
      if(mode){
        mode.textContent=s.mode==='proximity'?'Switch to Manual':'Switch to Proximity';
        mode.setAttribute('aria-disabled',String(!live));
        info.querySelector('[data-charge-threshold]').textContent=`Threshold ${s.threshold}`;
        for(const button of info.querySelectorAll('[data-action="chargeThreshold"]')){
          const {minThreshold,maxThreshold}=CONFIG.zombie.charge;
          const limit=Number(button.dataset.value)<0?s.threshold<=minThreshold:s.threshold>=maxThreshold;
          button.setAttribute('aria-disabled',String(!live||limit));
        }
      }
      info.querySelector('[data-action="detonate"]')?.setAttribute('aria-disabled',String(!live));
    }
    const bridge=info.querySelector('[data-bridge-status]');
    if(bridge){
      const span=this.state.zombie.structures.filter(p=>p.type===s.type&&p.span===s.span);
      const total=span.reduce((sum,p)=>sum+p.hp,0),max=span.reduce((sum,p)=>sum+p.maxHp,0),details=this.drawbridgeDetails(s,total,max);
      html(info.querySelector('.zombie-inspection-hp'),health(total,max));
      html(bridge,details.text);
      const button=info.querySelector('[data-action="drawbridge"]');
      if(button){button.textContent=`${details.label} [G]`;button.setAttribute('aria-disabled',String(details.busy));}
    }
  }
  structureInfo(s){
    const broken=s.destroyed||s.rubble||s.hp<=0,progress=broken||!isVisiblePoint(this.state,s.x,s.y)?0:this.api.pileAt(s.x,s.y)?.progress,pile=this.pileText(progress);
    const pileLine=pile?`<p class="pile-warning">${pile}</p>${meter('Corpse ramp progress',Math.min(100,Math.floor(progress*100)),100)}`:'';
    const location=compassLocation(this.state.zombie.keep,s);
    const heading=name=>`<h2>${esc(name)} · ${location}</h2>`;
    const head=(name,hp=s.hp,max=s.maxHp)=>heading(name)+`<div class="zombie-inspection-hp">${health(hp,max)}</div><p>Refund · ${salvage(this.api.refundOf(s.x,s.y).refund)}</p>`;
    const landing=graph(this.state).landings?.some(l=>spans.has(s.type)?l.span===s.span:l.anchor===s.y*ZOMBIE_SIZE+s.x);
    const landingLine=landing?'<p class="zombie-hint">Internal stair to the high wall · no ground access</p>':'';
    if(s.type==='charge'){
      const c=CONFIG.zombie.charge,live=s.state!=='detonated',battle=this.state.phase==='live',prox=s.mode==='proximity';
      return head('Explosive charge')+`<div data-charge-status>${this.chargeStatus(s)}</div>`+
        (live?`<div class="charge-controls"><button data-action="chargeMode">${prox?'Switch to Manual':'Switch to Proximity'}</button><button data-action="chargeThreshold" data-value="-1" aria-disabled="${s.threshold<=c.minThreshold}" aria-label="Lower threshold">−</button><span data-charge-threshold>Threshold ${s.threshold}</span><button data-action="chargeThreshold" data-value="1" aria-disabled="${s.threshold>=c.maxThreshold}" aria-label="Raise threshold">+</button></div>`:'')+
        `<p class="zombie-hint">Damage falls off from the centre. It also hits riflemen, walls, gates and bridges, and scatters corpse piles: blast kills leave little to recover.</p>`+
        (live&&battle?'<div class="zombie-danger-zone"><button class="danger" data-action="detonate">Detonate now [X]</button></div>':'');
    }
    if(s.type==='ditch'){const tile=s.y*ZOMBIE_SIZE+s.x,t=trenchStatus(isVisiblePoint(this.state,s.x,s.y)?this.state.zombie.corpses[tile]??0:seenHeapMass(this.state,tile)),bodies=v=>Number.isInteger(v)?v:v.toFixed(1);return heading('Trench')+`<p>Corpse mass ${bodies(t.mass)} / ${CONFIG.zombie.ditchFillMass} · fill ${Math.round(t.fill*100)}%${t.excess>0?` · ${bodies(t.excess)} heaped above`:''}${isVisiblePoint(this.state,s.x,s.y)?'':' · last seen'}</p><p>${t.depth>0?`Depth ${Math.round(t.depth*100)}% · entry +${t.entry.toFixed(2)} s · exit +${t.exit.toFixed(2)} s · inside ${Math.round(t.speed*100)}% speed`:'Filled level: crossed like open ground'}</p><p class="zombie-hint">Bodies fill this trench before building a pile; each quarter filled eases the crossing. Demolish in preparation for a full refund.</p>`;}
    if(s.type==='walkway')return head('Walkway')+`<p>${broken?'Collapsed · elevated route severed':`Raised deck · height ${pieceHeight(s)} · ${s.pillar?'on its own pillar':'span between pillars'}`}</p><p class="zombie-hint">The ground below stays open. Zombies beneath a manned walkway wear it down; an empty one is left alone.${s.pillar?'':' Falls if the pillars or wall beside it are lost.'}</p>`;
    if(s.type==='halfwall')return head('Half wall')+`<p>${broken?'Destroyed · open ground':''}</p><p class="zombie-hint">Both factions vault this low wall. Zombies scrambling across wear it down. No battlement or bridge anchor.</p>`;
    if(stairTypes.has(s.type))return head(s.type==='highstairs'?'High stairs':s.type==='walkwaystairs'?'Walkway stair':'Stairs')+`<p>${broken?'Destroyed · ':''}Entrance ${esc(s.dir?.toUpperCase()??'?')}</p>${this.selectedStair?`<p class="${this.selectedStair.connected?'stair-connected':'pile-warning'}">${this.selectedStair.message}</p>`:''}${pileLine}${landingLine}<p class="zombie-hint">Only the arrow side gives access. ${s.type==='highstairs'?'Can join a standard deck one level below.':s.type==='walkwaystairs'?'Ground connects to the walkway. Solid timber: it blocks its own tile.':'Ground connects to the battlement.'} Rotate [R] or convert back in preparation.</p>`;
    if(connectorTypes.has(s.type))return head(s.type==='highconnector'?'High scuttle connector':'Scuttle connector')+`<p>${s.rubble?'Rubble plug · ground sealed':s.destroyed?'Ruined connector':s.fuse!=null?`Fuse lit · ${s.fuse.toFixed(1)} s`:`Deck height · ${pieceHeight(s)}`}</p>${pileLine}<p class="zombie-hint">Detonation removes the battlement and seals the ground. Adjacent walls stay intact; a bridge anchored here falls.</p>`;
    if(['gate','highgate'].includes(s.type)){
      const status=this.api.gateStatus(s.id);
      const upgrade=this.state.phase==='live'&&s.type==='gate'&&!broken?this.api.preview('highgate',s.x,s.y):null;
      const modes=broken?'':`<div class="gate-modes" role="group" aria-label="Gate mode [G / Shift+G]">${[['auto','Automatic'],['open','Hold Open'],['locked','Locked']].map(([mode,name])=>`<button data-action="gateMode" data-value="${mode}" aria-pressed="${status.mode===mode}">${name}</button>`).join('')}</div><p class="zombie-hint">G toggles Hold Open / Automatic · Shift+G locks</p>`;
      return head(status.name)+`<div data-gate-status>${this.gateDetails(status,broken)}</div>${modes}${upgrade?(upgrade.ok?`<button data-action="upgradeGate">Upgrade to High Gate · ${salvage(upgrade.cost)}</button>`:`<p class="zombie-hint">High Gate: ${esc(upgrade.reason)}</p>`):''}${pileLine}${landingLine}`;
    }
    if(spans.has(s.type)){
      const span=this.state.zombie.structures.filter(p=>p.type===s.type&&p.span===s.span),anchors=s.anchors.map(p=>{const a=this.structureAt(p);return a&&!spans.has(a.type)&&a.hp>0&&!a.destroyed&&!a.rubble;});
      const ends=`<p>${anchors.map((ok,i)=>`End ${i+1}: ${ok?'anchored':'anchor lost'}`).join(' · ')}</p>`;
      const total=span.reduce((sum,p)=>sum+p.hp,0),max=span.reduce((sum,p)=>sum+p.maxHp,0);
      const landingRow=broken?'<p>Landing · unavailable</p>':landingLine||'<p>Landing · level deck</p>';
      if(s.type==='bridge')return head('Flying bridge',total,max)+`<p>${broken?'Collapsed · elevated route severed':`Open walkway · ${span.length}-tile span`}</p>${ends}${landingRow}<p class="zombie-hint">Units cross on a flat deck; the ground below stays open. Losing an anchor drops the whole span.</p>`;
      const bridge=this.drawbridgeDetails(s,total,max);
      const operate=this.state.phase==='live'?`<button data-action="drawbridge" aria-disabled="${bridge.busy}">${bridge.label} [G]</button>`:'';
      return head('Drawbridge',total,max)+`<div data-bridge-status>${bridge.text}</div><p>${span.length}-tile span</p>${ends}${landingRow}${operate}<p class="zombie-hint">${broken?'Rebuild between sieges.':`Raising takes ${CONFIG.zombie.drawbridgeSeconds} s in battle and anyone still on the span falls. Zombies standing on it wear it down. The ground below stays open.`}</p>`;
    }
    const prep=this.state.phase==='live',travel=!broken?`<p>Stair access · ${fromKeep(this.state,N+s.y*ZOMBIE_SIZE+s.x)?'Connected to keep':'Cut off from keep'}</p>`:'';
    const repair=prep?this.api.repairPrice(s.x,s.y):null;
    const controls=prep?`<div class="zombie-inspection-actions"><button data-action="repairPiece" ${!repair||this.state.salvage<repair?'disabled':''}>Repair${repair?` · ${salvage(repair)}`:''}</button><button data-action="demolishPiece">Demolish</button></div>`:'';
    return head(s.type==='highwall'?'High wall':'Wall')+`<p>${broken?'Destroyed':`Deck height · ${pieceHeight(s)}`}</p>${pileLine}${travel}${broken?'':landingLine||'<p>Bridge landing · none</p>'}${controls}`;
  }
  pendingAction(){
    const cancel=' · Esc cancels';
    if(this.reserveSelection.size){const p=this.groupPlan,n=p?.cells?.length??0,total=this.reserveSelection.size;return (p?.reserve?(p.ok?(n===total?`Deploy ${n}`:`Room for ${n} of ${total}`):p.reason):'Click or drag to deploy selected soldiers.')+cancel;}
    if(this.command.picking)return this.command.pickText();
    if(this.selectedIds.size&&this.movePending)return 'Move · click a destination'+cancel;
    if(this.selectedIds.size&&this.fallbackPending)return 'Set Fallback · click or drag along a wall'+cancel;
    if(this.state.phase!=='live')return '';
    if(this.intent?.kind==='civilianCommand'){const i=this.intent,n=this.civilianSelection().length,who=n>1?`${n} civilians`:'Civilian';return (i.actions.length>1?`${who} · click to choose: ${i.actions.map(a=>a.label).join(' / ')}`:i.actions.length?`${who} · ${CIVILIAN_GLYPH[i.actions[0].kind]??''} ${i.actions[0].label}`:`${who} · ⊘ ${i.reason??'cannot go there'}`)+cancel;}
    if(clearanceTools.has(this.tool))return `${tools[this.tool][0]} · click a tile, drag a rectangle, Shift+drag a line${cancel}`;
    if(pieces.has(this.tool)){
      const action=singles.has(this.tool)?'click to build':'drag to build';
      return `${tools[this.tool][0]} · ${action} · ${salvage(this.toolPrice(this.tool))}${singles.has(this.tool)?'':' per tile'}${cancel}`;
    }
    if(this.tool==='post'||this.tool==='select'&&this.selectedIds.size)return `Post soldiers · click a position or drag along a walkway${cancel}`;
    if(this.tool==='repair'||this.tool==='demolish')return `${tools[this.tool][0]} · ${this.tool==='demolish'?'click or drag across structures':'click a structure'}${cancel}`;
    return '';
  }
  statusText(){
    if(this.state.phase==='live'&&clearanceTools.has(this.tool))return this.cursorLabel||`${tools[this.tool][0]} · click a tile, drag a rectangle, Shift+drag a line`;
    if(this.state.phase==='live'&&pieces.has(this.tool)&&this.hover&&this.economy.previewData)return this.economy.previewData.text;
    if(this.state.phase==='live'&&spans.has(this.tool)&&this.bridgePlan){const name=this.tool==='drawbridge'?'Drawbridge':'Flying bridge';const p=this.bridgePlan,ends=p.anchors?.filter(a=>a.ok).length??0;
      return p.ok?`${name} · ${p.tiles.length}-tile span · ${salvage(p.cost)} · both ends connect${p.landing?' · internal stair included · no ground access':''} · ground passage stays open`:`${name}${p.tiles.length?` · ${p.tiles.length} tiles · ${salvage(p.cost)}`:''} · ${ends}/2 ends connect · ${p.reason}`;}
    if(this.groupPlan?.reserve){const p=this.groupPlan,n=p.cells.length,total=this.reserveSelection.size;return p.ok?(n===total?`Deploy ${n}`:`Room for ${n} of ${total}`):p.reason;}
    if(this.state.phase==='live'&&this.tool==='demolish'&&this.demolitionPreview)return `Demolish · refund ${salvage(this.demolitionPreview.refund)} · ${this.cursorLabel}`;
    if(this.state.phase==='live'&&this.previewCells.length){const bad=this.previewCells.find(cell=>!cell.ok);if(this.tool==='stairs'){const cell=this.previewCells[0];return cell.ok?`${cell.access?.message??'Ready'} · ${salvage(cell.cost)} · R rotates`:`${cell.reason} · R rotates`;}if(pieces.has(this.tool))return `${this.previewCells.filter(cell=>cell.ok).length} valid tiles · ${salvage(this.lineCost)}${bad?` · ${bad.reason}`:''}`;const cell=this.previewCells[0];if(this.tool==='repair')return this.cursorLabel||cell.reason;}
    if(this.groupPlan){const p=this.groupPlan,n=p.assignments?.length??0,refused=p.refused??[];
      if(!p.ok)return p.reason;const via=this.state.phase==='live'&&p.access?.ok?this.accessText(p.access):'';
      return `${via}${n} rifle${n===1?'man':'men'} ${p.fallback?'will fall back here':this.state.phase==='live'?'will stand here':'will go here'}${refused.length?` · cannot go: ${refused.map(r=>`#${r.id} (${r.reason})`).join(', ')}`:''} · right-click cancels`;}
    if(this.hover&&this.state.phase==='live'&&isVisiblePoint(this.state,this.hover.x,this.hover.y)){const pile=this.pileText(this.api.pileAt(this.hover.x,this.hover.y)?.progress);if(pile)return pile;}
    // The siege's announcement (where and what attacks) is the default preparation line; entry arrows on the map show the sides.
    const z=this.state.zombie;
    if(z.hq&&this.intent.kind==='candidate')return `Inspect ${buildingName(this.intent.candidate)}`;
    const announcement=z.announcement&&z.hq?.established!==false?`${z.announcement} · `:'';
    return this.state.phase==='live'?(this.state.zombie.debug?'Debug sandbox: nothing is saved.':announcement+(this.saved?(this.state.zombie.horde?.active?'Saving resumes when this horde is beaten.':'Saved automatically.'):'Saving unavailable in this browser.')):'';
  }
  surfaceName(access){const h=access.height;return h===CONFIG.zombie.keepHeight?'Keep roof':h>0?`${h===CONFIG.zombie.highWallHeight?'High battlement':'Battlement'}, height ${h}`:'Ground';}
  accessText(access){const n=access.stairs.length;return `${this.surfaceName(access)} · reached from the keep${n?` by ${n} staircase${n>1?'s':''}`:''} · `;}
  // Plain text: shown as a canvas toast and in the status line, never as markup.
  // A reminder that the next keep upgrade is affordable; sieges unlock nothing (DESIGN_DECISIONS 2026-12-23, resource-based keep).
  unlockBriefing(level){
    const brief=KEEP_UNLOCKS[level];if(!brief)return '';
    const names=releasedUnlocks(level).map(key=>key==='archer'?'Rifleman':UNLOCKS[key].name);
    return `Keep Level ${level} upgrade affordable · select the keep${names.length?` · unlocks ${names.join(', ')}`:''}`;
  }
  keepBriefing(level){
    const brief=KEEP_UNLOCKS[level],names=releasedUnlocks(level).map(key=>key==='archer'?'Rifleman':UNLOCKS[key].name);
    return `${brief?.title??`Keep Level ${level}`} complete${names.length?` · New: ${names.join(', ')}`:` · Military capacity ${garrisonCap(this.state)}`}`;
  }
  resultsCard(){
    const r=this.api.results();if(!r)return '';const won=r.result==='victory',lost=r.archersLost??0;
    if(r.reason==='player_down'){
      const checkpoint=this.api.checkpointInfo();
      return `<div class="result-card" role="dialog" aria-modal="true" aria-label="Defeat">
        <div class="eyebrow">Survival Campaign · Defeat</div><h1>You are down</h1>
        <p>${checkpoint?`Resume from “${esc(checkpoint.label)}”.`:'No checkpoint available.'}</p>
        <button class="primary" data-action="retry" ${checkpoint?'':'disabled'}>Restart from checkpoint</button>
        <button class="quiet" data-action="title">Return to title</button></div>`;
    }
    const economyResults=`<div class="result-row"><span>Harvest · waste</span><b>${r.harvest??0} · ${r.waste??0} food</b></div><div class="result-row"><span>Civilians lost</span><b>${r.civiliansLost??0}</b></div>`;
    const leadership=`${economyResults}<div class="result-row"><span>Leadership XP earned</span><b>${this.state.zombie.debug?'None in the sandbox':`+${r.xpEarned} XP`}</b></div><div class="result-row"><span>${r.promoted?'Promoted to':'Leadership rank'}</span><b>${esc(r.rank)}</b></div>`;
    const continueLabel=r.campaignComplete?'Close · Endless Mode begins':'Close report';
    const delivered=r.salvageDelivered??0,earned=delivered+(r.victorySalvage??0);
    const income=`<div class="result-row"><span>Salvage delivered</span><b>${salvage(delivered)}</b></div><div class="result-row"><span>Rubble cleared</span><b>${r.rubbleCleared??0} tiles</b></div><div class="result-row"><span>Horde reward</span><b>${salvage(r.victorySalvage??0)}</b></div><div class="result-row total"><span>Total earned</span><b>${salvage(earned)}</b></div>`;
    const investigated=(r.investigation??[]).filter(e=>this.exploredInvestigation(e));
    const facilities=new Map();for(const p of this.state.zombie.structures)if(['farm','house','salvagebuilding'].includes(p.type)){const key=`${p.type}:${p.building}`,group=facilities.get(key)??[];group.push(p);facilities.set(key,group);}
    const repairs=[...facilities.values()].filter(group=>group.every(p=>this.state.zombie.fog?.explored[p.y*ZOMBIE_SIZE+p.x])&&group.some(p=>p.destroyed||p.hp<p.maxHp||p.type==='farm'&&p.crop<1)).length;
    const scavenged=investigated.length?`<h2>Scavenged by the horde</h2>${investigated.map(e=>`<div class="result-row"><span>${esc(e.kind[0].toUpperCase()+e.kind.slice(1))} ${esc(e.building)}</span><b>-${Math.round(e.damageFraction*100)}%</b></div>`).join('')}<div class="result-row"><span>Facilities needing repair</span><b>${repairs}</b></div>`:'';
    const outcome=won?`<p>The campaign keeps running. Checkpoint saved: restart from here in the menu.</p>${income}<div class="result-row sub"><span>Remains cleared · no income</span><b>${(r.recoveryMass??0).toFixed(1)}</b></div><div class="result-row"><span>Zombies eliminated</span><b>${r.killed+r.neutralised}</b></div><div class="result-row"><span>Surviving riflemen</span><b>${r.archersAlive}${lost?` (${lost} lost)`:''}</b></div><div class="result-row"><span>Defence damage · keep damage</span><b>${Math.round(r.defenceDamage)} · ${Math.round(r.keepDamage)} HP</b></div>${scavenged}${leadership}<div class="result-row total"><span>Salvage after reward</span><b>${this.state.zombie.debug?.unlimitedSalvage?'∞':salvage(r.salvageAfter)}</b></div><button class="primary" data-action="continue">${continueLabel}</button>`:`${economyResults}<p>${r.reason==='refuge_overrun'?'Zombies overran the keep roof.':'The keep was destroyed.'}</p><p>${(c=>c?`Restart returns the campaign to the checkpoint “${esc(c.label)}”.`:'No checkpoint is available.')(this.api.checkpointInfo())}</p><button class="primary" data-action="retry">Restart from checkpoint</button>`;
    return `<div class="result-card"><div class="eyebrow">${won?`Horde ${r.siegeIndex} beaten`:siegeTitle(this.state)}</div><h1>${r.campaignComplete?'Campaign complete':won?'The keep endures':'The refuge has fallen'}</h1>${outcome}<button class="quiet" data-action="title">Return to title</button></div>`;
  }
}
