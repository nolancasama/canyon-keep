import { CONFIG } from '../config.js';
import { SITES } from '../data/map.js';
import { siegeName } from '../sim/siege.js';
import { stageFor } from '../data/stages.js';
import { SKILLS, normalizeSkills, classAMaxHp } from '../sim/frontier/skills.js';
import { availableEmergencyGold } from '../sim/frontier/economy.js';
import { createCareerController, CREATION_PRESETS, ACCENTS, normalizeIdentity, validateCreationSkills } from './frontier-career.js';
import { newCreationDraft, creationMarkup, portraitMarkup, skillDescriptions } from './engineer-creation.js';
import { FRONTIER_ARCHETYPES } from '../data/frontier/templates.js';
import { frontierSeed } from '../sim/frontier/generator.js';
import { zombieSave } from './zombie-save.js';

const tools=[['wall','Wall','▥','1','Fortifications'],['gate','Gate','╫','2','Fortifications'],['barricade','Barricade','╳','3','Fortifications'],['tower','Archer tower','♜','4','Fortifications'],['spiked','Spiked Wall','✦','5','Wall Upgrades'],['golem','Golem Wall','◈','6','Wall Upgrades'],['sensor','Proximity Sensor','◎','8','Mechanisms'],['launcher','Launcher','➤','9','Mechanisms'],['retractable','Retractable Wall','⇅','0','Mechanisms'],['link','Link','⚙','L','Mechanisms'],['pendulum',"Titan’s Pendulum",'⚒','7','Special Weapon'],['demolish','Demolish','×','X','Editing'],['repair','Repair','+','R','Editing']];
const palisadeIcon='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path fill="#826b48" d="M3 21V7l2-4 2 4v14m3 0V5l2-4 2 4v16m3 0V7l2-4 2 4v14"/><path d="M2 12h20M2 18h20"/></svg>';
const caltropsIcon='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><path d="m12 12-1-10m1 10L2 19m10-7 10 8m-10-8 6-7M8 3l3-1 2 3M2 16v3h4m13-3 3 4h-4M15 5h3v3"/></svg>';
tools.splice(3,0,['palisade','Palisade',palisadeIcon,'', 'Fortifications'],['caltrops','Caltrops',caltropsIcon,'', 'Fortifications']);
tools.push(['emergencyRepair','Emergency Repair','+','R','Editing']);
const emergencyTools=['barricade','palisade','caltrops','emergencyRepair'];
const canBuild=state=>state.phase==='prep'||frontier(state)&&state.phase==='siege';
const lineTool=type=>!!CONFIG.structures[type]?.line;
const names=Object.fromEntries(tools.map(t=>[t[0],t[1]]));
const replacementStatus=(tool,cells)=>{
  const p=cells.length===1&&cells[0];
  if(!p?.replacement)return '';
  const target=p.autoGate?'gate':tool;
  const label=p.autoGate?`Total: ${CONFIG.structures.gate.cost} G | Net: ${p.cost} G`:p.cost<0?`Refund: ${-p.cost} G`:`Cost: ${p.cost} G`;
  return `Replace ${names[p.replacedType]||p.replacedType} -> ${target==='tower'?'Tower':names[target]} | ${label}${p.reason?' — '+p.reason:''}`;
};
const descriptions={wall:'Solid stone barrier; supports canyon towers.',gate:'Keeps the trade road open; blocks enemies.',barricade:'A cheap obstacle to slow the assault.',tower:'Arrows strike enemies within range.',spiked:'Spikes damage every melee attacker.',golem:'At half HP, opens to release a temporary stone defender.',sensor:'Walkable detector. Link up to three devices; detects enemies only.',launcher:'Trigger fires three piercing bolts. R rotates before placement.',retractable:'Starts lowered. A linked trigger raises it temporarily when clear.',link:'Select a sensor, then click devices to toggle links. Empty ground clears selection.',pendulum:'Cliff-mounted hammer; its sweep also damages your works.',demolish:'Remove military works for their HP-scaled refund.',repair:'Restore damaged military works for gold.'};
const escapeText=value=>String(value).replace(/[&<>"']/g,s=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[s]));
// Compare with the last string written, not el.innerHTML: the browser re-serializes
// attributes (disabled -> disabled=""), so that comparison never matched and the
// buttons were rebuilt every refresh, dropping hover state and clicks.
const html=(el,value)=>{if(el._html!==value){el._html=value;el.innerHTML=value;}};
function findStructure(state,x,y,includeDestroyed=false){return state.structures.find(s=>(includeDestroyed||!s.destroyed&&s.hp>0)&&x>=s.x&&x<s.x+(s.w||1)&&y>=s.y&&y<s.y+(s.h||1));}
const frontier=state=>state.stageId==='frontier';
const ownerName=owner=>typeof owner==='string'?owner:[owner?.name,owner?.role].filter(Boolean).join(' · ');
const money=n=>`${Math.round(Number(n)||0)} G`;
Object.assign(descriptions,{emergencyRepair:'Restore up to 25% HP per siege after 3 seconds without enemy damage. Paid per HP restored; enemy hits interrupt repairs.',palisade:'Cheap timber stakes; a little tougher than a barricade. Prep or siege.',caltrops:'Walkable iron spikes slow and lightly damage enemies; supplies run out.'});

export class Interface {
  constructor(game,canvas,audio,zombiePerspective){
    this.zombiePerspective=zombiePerspective;
    this.game=game;this.canvas=canvas;this.audio=audio;this.tool='wall';this.hover=null;this.drag=null;this.previewCells=[];this.message='';this.messageUntil=0;this.inspected=false;this.lastPhase='';this.previousSpeed=1;this.refreshClock=0;
    this.career=createCareerController();this.contractSession=null;this.developmentAward=0;this.seedSequence=CONFIG.seed;this.seedText=String(CONFIG.seed);this.archetypeChoice='random';this.lastContract=null;
    Object.defineProperty(globalThis,'__frontierCareer',{configurable:true,get:()=>Object.freeze({...this.career.record,skills:Object.freeze(this.career.record.skills),contractSession:this.contractSession,developmentAward:this.developmentAward})});
    this.el=Object.fromEntries(['resources','palette','actions','battle-stats','status','phase-label','clock','results','announcement','mute'].map(id=>[id,document.getElementById(id)]));
    this.el.palette.innerHTML='<h2>CONSTRUCTION</h2>'+[...new Set(tools.map(t=>t[4]))].map((category,i)=>`<details class="palette-group" ${i===0?'open':''}><summary class="palette-category">${category}</summary>${tools.filter(t=>t[4]===category).map(([type,name,icon,key])=>`<button class="tool" data-tool="${type}" title="${name}${key?' ('+key+')':''}" aria-pressed="false"><span class="tool-icon" aria-hidden="true">${icon}</span><span class="tool-name">${name}<small>${CONFIG.structures[type]?CONFIG.structures[type].cost+' GOLD':type==='demolish'?'HP-SCALED REFUND':type==='link'?'CONFIGURE DEVICES':'CLICK TO REPAIR'}</small></span>${key?'<kbd>'+key+'</kbd>':''}</button>`).join('')}</details>`).join('')+'<div id="structure-info" class="structure-info" role="status"></div><p class="palette-note">Drag fortifications to draw a line.<br>Wall upgrades replace existing walls and gates.</p>';
    this.el.skills=document.createElement('div');this.el.skills.className='frontier-skills';this.el.skills.hidden=true;this.el.palette.querySelector('h2').after(this.el.skills);
    this.el.info=document.getElementById('structure-info');this.selectedStructureId=null;this.selectedSensorId=null;this.selectedPendulum=false;this.launcherFacing='E';
    this.el.request=document.createElement('div');this.el.request.className='owner-dialog';this.el.request.hidden=true;canvas.parentElement.append(this.el.request);this.el.request.addEventListener('click',e=>{const b=e.target.closest('[data-action]');if(b&&!b.disabled)this.action(b.dataset.action);});
    this.el.request.addEventListener('change',e=>{if(e.target.matches('[data-guard-post]')){this.guardPostId=e.target.value;this.refresh();}});
    this.el.palette.addEventListener('toggle',e=>{if(e.target.open)for(const group of this.el.palette.querySelectorAll('details'))if(group!==e.target)group.open=false;},true);
    this.el.palette.addEventListener('click',e=>{const b=e.target.closest('[data-tool]');if(b){this.unlock();this.select(b.dataset.tool);}const action=e.target.closest('[data-action]');if(action){this.unlock();this.action(action.dataset.action);}});
    this.el['battle-stats'].addEventListener('click',e=>{const b=e.target.closest('[data-action]');if(b&&!b.disabled){this.unlock();this.action(b.dataset.action);}});
    this.el.actions.addEventListener('click',e=>{const b=e.target.closest('button');if(!b||b.disabled)return;this.unlock();this.action(b.dataset.action,b.dataset.speed);});
    this.el.results.addEventListener('click',e=>{const b=e.target.closest('[data-action]');if(b){this.unlock();this.action(b.dataset.action);}});
    this.el.results.addEventListener('keydown',e=>{if(e.key==='Enter'&&e.target.matches('[data-contract-seed]')){e.preventDefault();this.action('playSeed');}});
    this.el.results.addEventListener('input',e=>{if(this.creation&&e.target.matches('[data-engineer-name]'))this.creation.identity.name=e.target.value;});
    this.el.results.addEventListener('change',e=>{
      if(e.target.name==='zombie-perspective')this.zombiePerspective?.remember(e.target.value);
    });
    this.el.mute.addEventListener('click',()=>{this.unlock();this.toggleMute();});
    canvas.addEventListener('pointermove',e=>{this.hover=this.coordinates(e);this.preview();});
    canvas.addEventListener('pointerleave',()=>{if(!this.drag){this.hover=null;this.previewCells=[];}});
    canvas.addEventListener('pointerdown',e=>{if(e.button!==0)return;this.unlock();this.canvas.focus({preventScroll:true});const state=this.game.state;this.hover=this.coordinates(e);if(frontier(state)&&!state.briefing&&!state.scoutReport&&!state.journalOpen){const property=findStructure(state,this.hover.x,this.hover.y,true);if(property?.owner&&this.tool!=='emergencyRepair'){this.selectedStructureId=property.id;this.requestBuildingId=state.phase==='prep'?property.id:null;this.guardsOpen=property.type==='keep'&&state.phase==='prep';this.refresh();return;}}if(!canBuild(state)||(state.growthReport||state.scoutReport||state.briefing||state.journalOpen)||state.phase==='siege'&&!emergencyTools.includes(this.tool))return;if(!this.tool){this.selectedStructureId=findStructure(state,this.hover.x,this.hover.y)?.id??null;this.refresh();return;}if(['demolish','repair','emergencyRepair'].includes(this.tool)){this.selectedStructureId=findStructure(state,this.hover.x,this.hover.y,true)?.id??null;this.selectedPendulum=state.pendulum?.x===this.hover.x&&state.pendulum?.y===this.hover.y;}this.drag={...this.hover};canvas.setPointerCapture(e.pointerId);this.preview();});
    canvas.addEventListener('pointerup',e=>{if(e.button!==0||!this.drag)return;this.hover=this.coordinates(e);const start=this.drag;this.drag=null;if(canBuild(this.game.state)){let result;const s=findStructure(this.game.state,this.hover.x,this.hover.y);if(this.tool==='link')result=this.linkClick(s);else if(this.tool==='launcher'&&s?.type==='launcher'){this.tool=null;this.selectedStructureId=s.id;}else if(this.tool==='wall'&&s?.autoGate&&start.x===this.hover.x&&start.y===this.hover.y)result=this.game.api.place('wall',this.hover.x,this.hover.y);else if(lineTool(this.tool)&&this.game.state.phase==='prep')result=this.game.api.placeLine(this.tool,start.x,start.y,this.hover.x,this.hover.y);else if(this.tool==='demolish')result=this.game.api.demolish(this.hover.x,this.hover.y);else if(this.tool==='repair')result=this.game.api.repair(this.hover.x,this.hover.y);else if(this.tool==='emergencyRepair')result=this.game.api.emergencyRepair(this.hover.x,this.hover.y);else if(this.tool)result=this.game.api.place(this.tool,this.hover.x,this.hover.y,{facing:this.launcherFacing});if(result){if(result.reason)this.notify(result.reason);else if(result.refund!=null)this.notify(`Demolished · ${result.refund} gold refunded`);else if(result.placed>1)this.notify(`${result.placed} tiles constructed`);}}if(canvas.hasPointerCapture(e.pointerId))canvas.releasePointerCapture(e.pointerId);this.preview();this.refresh();});
    canvas.addEventListener('pointercancel',()=>{this.drag=null;this.preview();});
    canvas.addEventListener('contextmenu',e=>{e.preventDefault();this.select(null);});
    document.addEventListener('keydown',e=>{const state=this.game.state;if(state.stageId==='zombie')return;if(frontier(state)&&(state.briefing||state.journalOpen||this.requestBuildingId)){if(['Escape','Enter'].includes(e.key)){e.preventDefault();this.action(state.briefing?'dismissBriefing':state.journalOpen?'closeJournal':'closeRequest');}return;}if(state.phase!=='title'&&!state.castle)this.keydown(e);});
    document.addEventListener('pointerdown',()=>this.unlock(),{once:true});this.refresh();
  }
  unlock(){this.audio.unlock();}
  coordinates(e){const rect=this.canvas.getBoundingClientRect(),map=stageFor(this.game.state).map.map,w=map[0].length,h=map.length;let x=Math.max(0,Math.min(w-1,Math.floor((e.clientX-rect.left)/rect.width*w))),y=Math.max(0,Math.min(h-1,Math.floor((e.clientY-rect.top)/rect.height*h)));if(this.tool==='pendulum'){const site=(frontier(this.game.state)?stageFor(this.game.state).map.sites:SITES).find(s=>Math.hypot(s.x-x,s.y-y)<2);if(site){x=site.x;y=site.y;}}return{x,y};}
  select(type){if((this.game.state.growthReport||this.game.state.scoutReport||this.game.state.briefing||this.game.state.journalOpen)||type&&!tools.some(t=>t[0]===type)||frontier(this.game.state)&&CONFIG.structures[type]&&!stageFor(this.game.state).allowedTools.includes(type)||type&&this.game.state.phase==='siege'&&(!frontier(this.game.state)||!emergencyTools.includes(type)))return;this.tool=type;this.selectedStructureId=null;this.selectedSensorId=null;this.selectedPendulum=false;this.requestBuildingId=null;this.guardsOpen=false;this.drag=null;this.message='';if(type){const group=this.el.palette.querySelector(`[data-tool="${type}"]`)?.closest('details');if(group)group.open=true;}this.preview();this.refresh();}
  linkClick(s){if(s?.type==='sensor'){this.selectedSensorId=s.id;this.selectedStructureId=s.id;return;}if(s&&['launcher','retractable'].includes(s.type)){if(this.selectedSensorId)return this.game.api.toggleLink(this.selectedSensorId,s.id);this.selectedStructureId=s.id;return;}this.selectedSensorId=null;this.selectedStructureId=null;}
  notify(message){this.message=message;this.messageUntil=performance.now()+3200;}
  keydown(e){if(e.altKey||e.ctrlKey||e.metaKey||/INPUT|TEXTAREA|SELECT/.test(e.target.tagName))return;const k=e.key.toLowerCase();if((this.game.state.growthReport||this.game.state.scoutReport)){if(k==='escape'||k==='enter'){e.preventDefault();this.action(this.game.state.growthReport?'dismissGrowth':'dismissScout');}return;}if(k==='r'&&this.game.state.phase==='prep'&&(this.tool==='launcher'||this.game.state.structures.some(s=>s.id===this.selectedStructureId&&s.type==='launcher'))){e.preventDefault();this.action('rotateLauncher');return;}if(this.game.state.phase==='siege'&&frontier(this.game.state)){const battleTool=k==='r'?'emergencyRepair':tools.find(t=>t[3]&&t[3].toLowerCase()===k&&emergencyTools.includes(t[0]))?.[0];if(battleTool){e.preventDefault();this.unlock();this.select(battleTool);return;}}const tool=tools.find(t=>t[3].toLowerCase()===k&&t[3]);if(tool&&this.game.state.phase==='prep'){e.preventDefault();this.unlock();this.select(tool[0]);return;}if(k==='escape'){e.preventDefault();this.select(null);}if(k===' '){e.preventDefault();this.unlock();this.action('pendulum');}if(k==='p'){e.preventDefault();this.action('pause');}if(k==='f'){e.preventDefault();this.action('cycle');}if(k==='m'){e.preventDefault();this.unlock();this.toggleMute();}}
  toggleMute(){const muted=this.audio.toggle();this.el.mute.innerHTML=`SOUND ${muted?'OFF':'ON'} <kbd>M</kbd>`;this.el.mute.setAttribute('aria-pressed',String(muted));}
  action(action,speed){const api=this.game.api,state=this.game.state;let result;
    this.observeCareer();
    if(state.phase==='title'){this.seedText=this.el.results.querySelector('[data-contract-seed]')?.value??this.seedText;this.archetypeChoice=this.el.results.querySelector('[data-contract-archetype]')?.value??this.archetypeChoice;}
    if(action?.startsWith('skill:')&&state.phase==='title'){result=this.career.spend(action.slice(6));if(result.reason)this.notify(result.reason);this.refresh();return;}
    if(state.phase==='title'&&this.creation){
      const draft=this.creation;
      draft.dirty=true;
      if(action==='creationCancel'){this.creation=null;this.pendingFrontier=null;}
      if(action==='creationBack')draft.confirm=false;
      if(action?.startsWith('portrait:'))draft.identity.portrait=Number(action.split(':')[1]);
      if(action?.startsWith('accent:'))draft.identity.accent=ACCENTS[Number(action.split(':')[1])];
      if(action?.startsWith('preset:')&&!draft.legacy)draft.skills={...CREATION_PRESETS[Number(action.split(':')[1])].skills};
      if(action?.startsWith('allocate:')&&!draft.legacy){const [,key,delta]=action.split(':'),next={...draft.skills,[key]:draft.skills[key]+Number(delta)};
        if(SKILLS.includes(key)&&next[key]>=1&&next[key]<=CONFIG.frontier.skills.creationMax&&SKILLS.reduce((sum,k)=>sum+next[k]-1,0)<=CONFIG.frontier.skills.creationPoints)draft.skills=next;}
      if(action==='creationReview'&&(draft.legacy||validateCreationSkills(draft.skills).ok)){draft.identity=normalizeIdentity(draft.identity);draft.confirm=true;}
      if(action==='creationConfirm'&&draft.confirm){
        const created=draft.legacy?this.career.identify(draft.identity):this.career.create(draft);
        if(created.ok){const pending=this.pendingFrontier;this.creation=null;this.pendingFrontier=null;this.refresh();if(pending)this.action(pending);return;}
      }
      this.refresh();return;
    }
    if(action==='resetCareer'&&state.phase==='title'){
      this.creation=newCreationDraft(this.career.record);this.pendingFrontier=null;this.refresh();return;
    }
    if(['stageFrontier','generateFrontier','playSeed','replayFrontier'].includes(action)&&(this.career.needsCreation||this.career.needsIdentity)){
      this.creation=newCreationDraft(this.career.record,this.career.needsIdentity);this.pendingFrontier=action;this.refresh();return;
    }
    if(['briefing','journal','scoutReport','start','retry','title','stageCanyon','stageFrontier','generateFrontier','playSeed','replayFrontier'].includes(action))this.guardsOpen=false;
    // Castle Builder owns its own screen (src/ui/castle-interface.js).
    if(action==='debugZombie'){api.zombie.debugEnter();globalThis.__zombieUi?.debug.toggle(true);this.refresh();return;}
    // A fresh settlement seed each New game; the siege seed stays fixed.
    if(action==='stageZombie'||action==='stageSurvival'){
      if(action==='stageSurvival'&&!this.zombiePerspective?.survivalAvailable)return;
      const values=new Uint32Array(1);
      const settlementSeed=globalThis.crypto?.getRandomValues?globalThis.crypto.getRandomValues(values)[0]:Math.floor(Math.random()*0x100000000);
      api.selectStage('zombie',{settlementSeed,campaign:action==='stageSurvival'?'survival':'classic'});
      this.refresh();return;
    }
    if(action==='continueZombie'){const loaded=api.zombie.loadZombie(zombieSave.load());if(!loaded.ok)this.notify(loaded.reason);this.refresh();return;}
    if(action==='stageCastle'){api.startCastle({skills:this.career.record.skills});this.refresh();return;}
    if(action==='continueCastle'){const saved=globalThis.__castleSave?.load?.();const loaded=saved?api.loadCastle(saved):{ok:false,reason:'No saved castle'};if(!loaded.ok)this.notify(loaded.reason);this.refresh();return;}
    if(['stageCanyon','stageFrontier','generateFrontier','playSeed','replayFrontier','title'].includes(action)){
      if(action==='title')api.returnToTitle();
      else if(action==='stageCanyon')api.selectStage('canyon');
      else{
        if(action==='replayFrontier'&&!this.lastContract)return;
        let options={skills:this.career.record.skills};
        if(action==='generateFrontier'){const values=new Uint32Array(1);const fresh=globalThis.crypto?.getRandomValues?globalThis.crypto.getRandomValues(values)[0]:Math.floor(Math.random()*0x100000000);this.seedSequence=(fresh>>>0)===this.seedSequence?(fresh+1)>>>0:fresh>>>0;options={...options,generated:true,seed:this.seedSequence,archetype:this.archetypeChoice};}
        if(action==='playSeed'){const entered=this.seedText.trim();options={...options,generated:true,seed:frontierSeed(/^\d+$/.test(entered)?Number(entered):entered),archetype:this.archetypeChoice};this.seedSequence=options.seed;}
        if(action==='replayFrontier')options={...this.lastContract,...options};
        api.selectStage('frontier',options);const contract=this.game.state.contract;
        this.lastContract={generated:contract.generated,seed:contract.seed,archetype:contract.archetype};this.seedText=String(contract.seed);
      }
      this.inspected=false;this.hover=null;this.selectedStructureId=null;this.requestBuildingId=null;this.tool='wall';this.drag=null;this.previewCells=[];this.refresh();return;
    }
    if(action==='briefing'){api.openBriefing();this.requestBuildingId=null;}
    if(action==='dismissBriefing')api.dismissBriefing();
    if(action==='journal'){api.openJournal();this.requestBuildingId=null;}
    if(action==='closeJournal')api.closeJournal();
    if(action==='closeRequest')this.requestBuildingId=null;
    if(action==='guards'){this.guardsOpen=true;this.requestBuildingId=null;}
    if(action==='closeGuards')this.guardsOpen=false;
    if(action?.startsWith('guards:')){const [,postId,count]=action.split(':');result=api.requestGuards(postId,Number(count));}
    if(action?.startsWith('request:')){result=api.respondToRequest(this.requestBuildingId,action.slice(8));if(result?.reason)this.notify(result.reason);else this.requestBuildingId=null;}
    if(state.growthReport&&action!=='dismissGrowth'||state.scoutReport&&!state.growthReport&&!['dismissScout','scoutReport','advancedScouting'].includes(action))return;
    if(action==='advancedScouting')result=api.purchaseAdvancedScouting();
    if(action==='dismissScout')api.dismissScoutReport();
    if(action==='scoutReport')api.openScoutReport();
    if(action==='dismissGrowth')api.dismissGrowthReport();
    if(action==='start'){result=api.startSiege();this.drag=null;this.inspected=false;}
    if(action==='repairAll')result=api.repairAll();
    if(action==='sensorDelay')result=api.cycleSensorDelay(this.selectedSensorId??this.selectedStructureId);
    if(action==='golemMode')result=api.setGolemMode(this.selectedStructureId);
    if(action?.startsWith('releaseGolem:'))result=api.releaseGolem(action.slice(13));
    if(action==='rotateLauncher'){const s=state.structures.find(s=>s.id===this.selectedStructureId&&s.type==='launcher'&&!s.destroyed);if(s)result=api.rotateLauncher(s.id);else this.launcherFacing=['N','E','S','W'][(['N','E','S','W'].indexOf(this.launcherFacing)+1)%4];}
    if(action==='pendulum'){result=api.triggerPendulum();}
    if(action==='speed')api.setSpeed(Number(speed));
    if(action==='pause'&&state.phase==='siege'){if(state.speed===0)api.setSpeed(this.previousSpeed||1);else{this.previousSpeed=state.speed;api.setSpeed(0);}}
    if(action==='cycle'&&state.phase==='siege'){const speeds=[1,2,4];api.setSpeed(speeds[(speeds.indexOf(state.speed)+1)%speeds.length]);}
    if(action==='retry'){api.retrySiege();api.openScoutReport();this.inspected=false;this.hover=null;this.message='';this.previewCells=[];}
    if(action==='continue'){api.continueCampaign();this.inspected=false;this.hover=null;this.message='';this.previewCells=[];}
    if(action==='restart'){api.restartCampaign();this.inspected=false;this.hover=null;this.message='';this.previewCells=[];}
    if(action==='inspect')this.inspected=true;
    if(action==='results')this.inspected=false;
    if(result?.reason)this.notify(result.reason);this.preview();this.refresh();
  }
  preview(){
    this.previewCells=[];this.previewInfo=null;const state=this.game.state;
    if(!this.hover||!this.tool||!canBuild(state)||state.phase==='siege'&&!emergencyTools.includes(this.tool)||state.growthReport||state.scoutReport||state.briefing||state.journalOpen||this.requestBuildingId)return;const{x,y}=this.hover;
    if(this.tool==='link'){const s=findStructure(state,x,y),sensor=state.structures.find(s=>s.id===this.selectedSensorId),valid=s?.type==='sensor'||!!sensor&&['launcher','retractable'].includes(s?.type);this.previewCells=[{x,y,valid}];this.previewInfo={reason:s?.type==='sensor'?'Select this sensor':sensor?valid?'Toggle device link':'Choose a launcher or retractable wall':'Select a sensor first'};}
    else if(lineTool(this.tool)&&this.drag&&state.phase==='prep'&&!(this.tool==='wall'&&this.drag.x===x&&this.drag.y===y&&findStructure(state,x,y)?.autoGate)){const p=this.game.api.previewLine(this.tool,this.drag.x,this.drag.y,x,y);this.previewCells=p.tiles;this.previewInfo=p;}
    else if(this.tool==='emergencyRepair'){const p=this.game.api.previewEmergencyRepair(x,y);this.previewCells=[{x,y,...p,valid:p.ok}];this.previewInfo={...p,reason:p.reason||`Emergency Repair · ${Math.round(p.amount)} HP over ${p.duration.toFixed(2)} s · up to ${money(p.cost)}`};}
    else if(this.tool==='demolish'||this.tool==='repair'){const s=findStructure(state,x,y),p=state.pendulum?.x===x&&state.pendulum?.y===y?state.pendulum:null,protectedBuilding=s&&['keep','house','farm'].includes(s.type);let reason='',valid=false,cost=0;if(this.tool==='demolish'){valid=!!p||!!s&&!protectedBuilding;reason=valid?`Refund ${Math.round(((p||s).paidCost??(p||s).cost)*CONFIG.refundRate*(p?1:s.hp/s.maxHp))} gold`:protectedBuilding?'The settlement belongs to your client.':'Choose a player structure';}else{valid=!!s&&!protectedBuilding;cost=valid?Math.ceil(s.cost*CONFIG.repairRate*(s.maxHp-s.hp)/s.maxHp):0;reason=valid?`Repair cost ${cost} gold`:protectedBuilding?'The settlement belongs to your client.':'Choose a damaged military structure';}this.previewCells=[{x,y,valid,reason,cost}];this.previewInfo={cost,reason};}
    else{const p=this.game.api.preview(this.tool,x,y);this.previewCells=[{x,y,...p}];this.previewInfo={...p,totalCost:p.cost};}
  }
  meter(label,value,fraction,kind=''){return `<div class="stat-meter"><label><span>${label}</span><span>${value}</span></label><div class="meter ${kind}"><i style="width:${Math.max(0,Math.min(1,fraction))*100}%"></i></div></div>`;}
  structureInfo(){const state=this.game.state;if(frontier(state)&&state.phase==='siege'&&this.tool==='emergencyRepair'){const s=this.hover&&findStructure(state,this.hover.x,this.hover.y,true);return s&&!s.owner?`<strong>Emergency Repair · ${escapeText(names[s.type]||s.type)}</strong><span>${Math.ceil(s.hp)} / ${s.maxHp} HP · ${escapeText(s.emergencyRepair?.status||'idle')}</span><span>Allowance restored: ${Math.round(s.emergencyRepairUsed??0)} / ${Math.round(s.maxHp*CONFIG.frontier.repair.allowanceFraction)} HP</span><span>${escapeText(this.previewInfo?.reason||descriptions.emergencyRepair)}</span>`:`<strong>Emergency Repair</strong><span>${escapeText(this.previewInfo?.reason||descriptions.emergencyRepair)}</span>`;}if(frontier(state)){const s=this.hover&&findStructure(state,this.hover.x,this.hover.y,true)||state.structures.find(s=>s.id===this.selectedStructureId);if(s?.owner)return this.propertyInfo(s);}if(state.phase!=='prep')return '';const editing=['demolish','repair','emergencyRepair'].includes(this.tool),s=(editing&&this.hover&&findStructure(state,this.hover.x,this.hover.y,true))||state.structures.find(s=>s.id===(this.selectedSensorId??this.selectedStructureId)&&!s.destroyed),p=editing&&(this.selectedPendulum||this.hover&&state.pendulum?.x===this.hover.x&&state.pendulum?.y===this.hover.y)?state.pendulum:null;
    if(s?.type==='sensor'){const linked=(s.links||[]).map(id=>state.structures.find(d=>d.id===id&&!d.destroyed&&d.hp>0)).filter(Boolean),readiness=s.pending!=null?'delay pending':s.cooldown>0?`cooldown ${Math.ceil(s.cooldown)}s`:'ready';return `<strong>Proximity Sensor</strong><span>Linked to ${linked.length} devices — ${readiness}</span><span>${linked.length?linked.map(d=>escapeText(names[d.type])+` (${d.x}, ${d.y})`).join('<br>'):'Select Link, then click a device.'}</span><button class="configure" data-action="sensorDelay">Delay: ${s.delay??0}s · change</button>`;}
    if(s?.type==='launcher')return `<strong>Launcher</strong><span>${Math.ceil(s.hp)} / ${s.maxHp} HP · Facing ${escapeText(s.facing||'E')}</span><span>${state.structures.some(a=>a.type==='sensor'&&(a.links||[]).includes(s.id))?'Linked to sensor':'Unlinked — choose Link'}</span><button class="configure" data-action="rotateLauncher">Rotate clockwise <kbd>R</kbd></button>`;
    if(s?.type==='golem'&&frontier(state)){const patrol=s.golemMode==='patrol';return `<strong>Golem Wall</strong><span>${Math.ceil(s.hp)} / ${s.maxHp} HP · golem ${CONFIG.frontier.golem.activeHp} HP</span><span>${patrol?`Patrol: ranges ${CONFIG.frontier.golem.patrolLeash} tiles; breach open longer.`:`Guard: holds ${CONFIG.frontier.golem.guardLeash} tiles; returns quickly.`}</span><button class="configure" data-action="golemMode">Mode: ${patrol?'Patrol':'Guard'} · switch</button>`;}
    if(s?.type==='retractable')return `<strong>Retractable Wall</strong><span>${Math.ceil(s.hp)} / ${s.maxHp} HP · ${escapeText(s.status||'lowered')}</span><span>${state.structures.some(a=>a.type==='sensor'&&(a.links||[]).includes(s.id))?'Linked to sensor':'Unlinked — choose Link'}</span>`;
    if(s||p){const item=s||p,hp=s?(s.destroyed?0:Math.max(0,s.hp)):null,refund=Math.round((item.paidCost??item.cost)*CONFIG.refundRate*(s?hp/s.maxHp:1));return `<strong>${escapeText(names[item.type]||item.type||names.pendulum)}</strong><span>${s?Math.ceil(hp)+' / '+s.maxHp+' HP':'Cliff-mounted weapon'} · Refund ${refund} G</span>`;}
    const spec=CONFIG.structures[this.tool];return this.tool?`<strong>${escapeText(names[this.tool])}</strong>${spec?'<span>'+this.game.api.price(this.tool)+' G'+(spec.invulnerable?' · Never damaged':spec.hp?' · '+classAMaxHp(state,this.tool,spec.hp)+' HP':'')+'</span>':''}<span>${escapeText(descriptions[this.tool])}</span>${this.tool==='launcher'?`<button class="configure" data-action="rotateLauncher">Facing ${this.launcherFacing} · Rotate <kbd>R</kbd></button>`:''}`:'<span>Select a construction tool, or click a mechanism to configure it.</span>';
  }
  refresh(){
    if(this.game.state.stageId==='zombie'&&this.game.state.phase!=='title')return;
    if(this.game.state.castle&&this.game.state.phase!=='title')return;
    this.observeCareer();
    document.querySelector('.app').classList.toggle('title-screen',this.game.state.phase==='title');
    document.querySelector('.app').classList.toggle('frontier-screen',frontier(this.game.state)&&this.game.state.phase!=='title');
    if(this.game.state.phase==='title'){this.title();if(!this.creation)this.zombieTitleCard();return;}
    if(frontier(this.game.state)){this.refreshFrontier();return;}
    this.el.palette.hidden=false;this.el.skills.hidden=true;this.el.request.hidden=true;this.canvas.parentElement.classList.remove('frontier-map');for(const b of this.el.palette.querySelectorAll('[data-tool]'))b.hidden=['palisade','caltrops','emergencyRepair'].includes(b.dataset.tool);
    const state=this.game.state,api=this.game.api,prep=state.phase==='prep',battle=state.phase==='siege',capacity=api.capacity(),population=state.population??CONFIG.population,living=state.inhabitants.filter(i=>i.hp>0).length,keep=state.structures.find(s=>s.type==='keep'),boss=state.enemies.find(e=>e.type==='boss'&&e.hp>0),p=state.pendulum;
    html(this.el.resources,`<div class="resource gold"><span>TREASURY</span><strong>${state.gold} <small style="font-size:11px">G</small></strong></div><div class="resource"><span>INHABITANTS</span><strong>${living} <small style="font-size:11px;color:var(--muted)">/ ${population}</small></strong></div><div class="resource"><span>HOUSING</span><strong class="${capacity.housing<population?'short':''}">${capacity.housing}/${population}</strong></div><div class="resource"><span>FOOD</span><strong class="${capacity.food<population?'short':''}">${capacity.food}/${population}</strong></div>`);
    this.el.palette.classList.toggle('prep-tools',prep);this.canvas.parentElement.classList.toggle('prep-map',prep);html(this.el.info,this.structureInfo());this.el.info.hidden=!prep;
    this.blockedRoadTiles=prep?api.blockedRoadTiles():[];
    for(const b of this.el.palette.querySelectorAll('[data-tool]')){b.disabled=!prep||!!state.growthReport||!!state.scoutReport;b.classList.toggle('active',this.tool===b.dataset.tool);b.setAttribute('aria-pressed',String(this.tool===b.dataset.tool));if(CONFIG.structures[b.dataset.tool]){const cost=api.price(b.dataset.tool),label=cost+' GOLD';b.querySelector('small').textContent=label;b.title=`${tools.find(t=>t[0]===b.dataset.tool)[1]} · ${label}`;}}
    this.el['phase-label'].textContent=`SIEGE ${state.siegeIndex} / 3 · ${siegeName(state.siegeIndex)} · ${prep?'PREPARATION':battle?'IN PROGRESS':state.phase.toUpperCase()}`;
    this.el.clock.textContent=prep?'DESIGN · DEFEND · REBUILD':`${Math.floor(state.time/60)}:${String(Math.floor(state.time%60)).padStart(2,'0')} · ${state.speed||'PAUSED'}${state.speed?'×':''}`;
    let stats='',actions='';
    if(prep){stats=`<div><div class="prep-title">${escapeText(siegeName(state.siegeIndex))}</div><div class="prep-sub">${state.siegeIndex===1?'Build your defenses, then test them.':'Protect the growing settlement. Repair breaches and extend your defenses.'}</div></div>`;const requirements=api.readiness(),unmet=requirements.filter(r=>!r.ok),ready=unmet.length===0,repair=api.repairCost(),warnings=api.mechanismWarnings();const advisory=(ready?requirements.map(r=>`<div>✓ ${escapeText(r.message)}</div>`).join('')+'<strong>Ready for battle!</strong>':'<strong>Cannot start siege:</strong>'+unmet.map(r=>`<div>${escapeText(r.message)}${r.id==='tradeRoad'?' Tip: select Gate and click a red-outlined wall.':''}</div>`).join(''))+warnings.map(w=>`<div class="mechanism-warning">${escapeText(w.message??w)}</div>`).join('');actions=`<button class="quiet scout-button" data-action="scoutReport">Scout report</button><button data-action="repairAll" ${repair===0||repair>state.gold||state.growthReport||state.scoutReport?'disabled':''}>Repair all · ${repair} G</button><div class="siege-start"><button data-action="start" class="primary" ${ready&&!state.growthReport&&!state.scoutReport?'':'disabled'}>START SIEGE <span aria-hidden="true">→</span></button><div class="requirements ${ready?'ready':'short'}" role="status">${advisory}</div></div>`;}
    else{const end=state.schedule.length?Math.max(...state.schedule.map(s=>s.t)):1;stats=this.meter('KEEP',`${Math.ceil(Math.max(0,keep?.hp??0))} / ${keep?.maxHp??0}`,(keep?.hp??0)/(keep?.maxHp||1))+this.meter('ASSAULT',`${Math.min(state.spawnIndex??0,state.schedule.length)} / ${state.schedule.length}`,state.time/end,'progress');if(boss)stats+=this.meter('THE BRUTE',`${Math.ceil(boss.hp)} HP`,boss.hp/boss.maxHp,'boss');
      if(battle){actions=`${p?`<button data-action="pendulum" class="pendulum-button ${p.status==='ready'?'ready':''}" ${p.status!=='ready'?'disabled':''}>${p.status==='ready'?'RELEASE TITAN · READY <kbd>SPACE</kbd>':p.status==='released'?'TITAN RELEASED':`<span class="recharge-ring" style="--charge:${(1-(p.resetRemaining??0)/CONFIG.pendulum.reset)*360}deg" aria-hidden="true"></span> RESETTING · ${Math.ceil(p.resetRemaining??0)}s`}</button>`:''}<button data-action="pause" class="speed ${state.speed===0?'active':''}" aria-label="${state.speed===0?'Resume':'Pause'}">${state.speed===0?'▶':'Ⅱ'}</button>${[1,2,4].map(n=>`<button data-action="speed" data-speed="${n}" class="speed ${state.speed===n?'active':''}">${n}×</button>`).join('')}`;}
      else actions=`<button data-action="results">${this.inspected?'Show results':'Siege complete'}</button>`;
    }
    html(this.el['battle-stats'],stats);html(this.el.actions,actions);
    let status='';let invalid=false;
    if(performance.now()<this.messageUntil&&this.message){status=this.message;invalid=true;}
    else if(prep&&this.hover&&this.tool){const info=this.previewInfo,name=tools.find(t=>t[0]===this.tool)?.[1]||'',cost=info?.totalCost??info?.cost;status=`${name}${cost!=null?' · '+(cost<0?'Refund: '+-cost:'Cost: '+cost)+' G':''}${this.previewCells.length>1?' · '+this.previewCells.length+' tiles':''}${info?.reason?' — '+info.reason:''}`;invalid=this.previewCells.some(p=>!p.valid);if(this.tool==='pendulum')status+=' · Orange sweep overlaps damage your buildings.';}
    else if(prep)status='Build across the canyon. Leave a gate for the trade road.';
    else if(battle)status=p?'Space releases the Titan. Its hammer also damages friendly structures.':'Watch the breach: enemies choose the least costly route through your defenses.';
    else status='Inspect the battlefield, or retry with the exact pre-siege castle and treasury.';
    const replacement=prep&&this.hover&&replacementStatus(this.tool,this.previewCells);
    if(replacement){status=replacement;invalid=!this.previewCells[0].valid;}
    this.el.status.textContent=status;this.el.status.classList.toggle('invalid',invalid);this.el.status.classList.toggle('affordable',!!replacement&&!invalid);
    const result=!prep&&!battle;
    this.el.results.hidden=(!result||this.inspected)&&!state.growthReport&&!state.scoutReport;
    if(prep&&state.scoutReport&&!state.growthReport){const report=state.scoutReport;html(this.el.results,`<div class="result-card scout-card" role="dialog" aria-modal="true" aria-labelledby="scout-headline"><h2 id="scout-headline">SIEGE ${report.siegeIndex} — SCOUT REPORT</h2><ul>${report.bullets.map(b=>`<li>${escapeText(b)}</li>`).join('')}</ul><button class="primary" data-action="dismissScout">BEGIN BUILDING</button></div>`);}
    if(state.growthReport){
      const report=state.growthReport,tier=String(report.tier).toUpperCase(),outside=report.outside;
      const shortage=[report.shortage.houses?`${report.shortage.houses} houses`:'',report.shortage.farms?`${report.shortage.farms} farms`:''].filter(Boolean).join(' and ');
      html(this.el.results,`<div class="result-card growth-card" role="dialog" aria-modal="true" aria-labelledby="growth-headline"><div class="eyebrow">YOUR CLIENT'S SETTLEMENT IS GROWING</div><h2 id="growth-headline">${escapeText(tier)} DEFENSE!</h2><div class="growth-summary"><strong>+${report.settlers} settlers</strong><span>+${report.houses} houses · +${report.farms} farms</span></div>${report.repaired?`<p>${report.repaired} civilian buildings rebuilt for free.</p>`:''}${outside?'<p class="notice">New buildings stand outside your walls.</p>':''}${shortage?`<p class="notice">Space is limited: ${escapeText(shortage)} could not be placed.</p>`:''}${report.rebuildShortage?`<p class="notice">${report.rebuildShortage} civilian buildings could not be rebuilt because their sites are occupied.</p>`:''}<p>Your next assignment: Protect the growing settlement.</p><button class="primary" data-action="dismissGrowth">BEGIN PREPARATION</button></div>`);
    }
    if(result&&!this.inspected){
      const victory=state.phase==='victory',complete=state.phase==='complete',r=state.results;
      const row=(label,value)=>`<div class="result-row"><span>${escapeText(label)}</span><strong>${escapeText(value)}</strong></div>`;
      const totals=state.campaign.totals;
      const ratingRows=row(complete?'Final contract rating':'Defense rating',`${r.rating} / 100`)+row('Defense tier',String(r.tier).toUpperCase());
      const breakdown=complete?
        ratingRows+row('Sieges won',state.campaign.history.length)+row('Enemies defeated',totals.enemiesDefeated)+row('Bosses defeated',state.campaign.history.filter(s=>s.bossDefeated).length)+row('Inhabitants saved (all sieges)',totals.inhabitantsSaved)+row('Inhabitants lost',totals.inhabitantsLost)+row('Buildings destroyed',totals.buildingsDestroyed)+row('Total keep HP lost',Math.ceil(totals.keepDamage))+row('Total kill bounties',state.campaign.history.reduce((n,r)=>n+r.bountyGold,0)+' G')+row('Total rewards',totals.payout+' G')+row('Treasury',state.gold+' G'):
        row('Result',victory?'Victory':'Defeat')+ratingRows+row('Enemies defeated',r.enemiesDefeated)+row('Boss defeated',r.bossDefeated?'Yes':'No')+row('Inhabitants saved',r.inhabitantsSaved)+row('Inhabitants lost',r.inhabitantsLost)+row('Enemies that reached the keep',r.enemiesReachedKeep)+row('Buildings destroyed',r.buildingsDestroyed)+`<div class="bounty-summary">${row('Kill bounties (already earned)',r.bountyGold+' G')}<div class="bounty-counts">${Object.entries(r.bountyCounts??state.stats.bountyCounts).map(([type,count])=>`<span>${escapeText({foot:'Foot soldiers',chiseler:'Chiselers',powder:'Powder carriers',boss:'Giant brutes'}[type])}: <strong>${count}</strong></span>`).join('')}</div></div>`+r.bonuses.map(l=>row(l.label,'+'+l.amount+' G')).join('')+r.penalties.map(l=>row(l.label,(l.amount<0?'−':'')+Math.abs(l.amount)+' G')).join('')+(r.floorApplied?row('Payout floor applied',CONFIG.rewards.floor+' G minimum'):'')+(!victory?row('Defeat payout','0 G'):'')+row('Net payout',r.payout+' G')+row('Treasury after',r.treasuryAfter+' G');
      html(this.el.results,`<div class="result-card"><div class="eyebrow">${complete?'THREE SIEGES ENDURED':escapeText(siegeName(state.siegeIndex))}</div><h2>${complete?'CAMPAIGN COMPLETE':victory?'VICTORY':'DEFEAT'}</h2><div class="result-breakdown">${breakdown}</div>${complete?'':victory?`<button class="primary" data-action="continue">${state.siegeIndex===3?'COMPLETE CAMPAIGN':'CONTINUE'}</button>`:'<button class="primary" data-action="retry">RETRY SIEGE</button>'}${!complete&&victory?'<button class="quiet" data-action="retry">Retry Siege</button>':''}<button class="quiet" data-action="inspect">Inspect castle</button><button class="quiet" data-action="restart">Restart Campaign</button></div>`);
    }
    if(result&&!this.inspected&&!this.el.results.querySelector('[data-action="title"]')){const b=document.createElement('button');b.className='quiet';b.dataset.action='title';b.textContent='Back to title';this.el.results.firstElementChild?.append(b);}
    if(this.lastPhase!==state.phase){this.lastPhase=state.phase;this.preview();}
  }
  observeCareer(){
    const state=this.game.state;if(!frontier(state)||state.castle)return;
    const session=this.game.api.frontierSession();
    if(session!==this.contractSession){this.contractSession=session;this.careerToken=this.career.beginContract();this.developmentAward=0;this.lastContract={generated:state.contract.generated,seed:state.contract.seed,archetype:state.contract.archetype};this.seedText=String(state.contract.seed);}
    const award=this.career.award(state.results,this.careerToken,{seed:state.contract.seed,archetype:state.contract.archetype});if(award.awarded)this.developmentAward=award.points;
  }
  skillsPanel(skills,spend=false){
    const levels=normalizeSkills(skills),record=this.career.record;
    const labels={communication:'Communication',structural:'Structural',field:'Field',mechanical:'Mechanical'},descriptions=skillDescriptions(levels);
    // In-game sidebar: one line, details on hover, so the palette accordion keeps its 1366x768 height.
    if(!spend){const short={communication:'Comm',structural:'Struct',field:'Field',mechanical:'Mech'};return `<div class="skills-compact" title="${escapeText(SKILLS.map(key=>`${labels[key]} ${levels[key]}: ${descriptions[key]}`).join('\n'))}"><span>SKILLS</span> ${SKILLS.map(key=>`${short[key]} <b>${levels[key]}</b>`).join(' · ')}</div>`;}
    return `<div class="skills-heading">ENGINEERING SKILLS${spend?` <span>${record.points} development point${record.points===1?'':'s'}</span>`:''}</div>${SKILLS.map(key=>`<div class="skill-row" data-skill="${key}"><div><strong>${labels[key]} <b>${levels[key]} / ${CONFIG.frontier.skills.max}</b></strong><small>${escapeText(descriptions[key])}</small></div>${spend?`<button data-action="skill:${key}" aria-label="Improve ${labels[key]}" ${record.points>0&&levels[key]<CONFIG.frontier.skills.max?'':'disabled'}>+1</button>`:''}</div>`).join('')}${spend?`<div class="career-footer"><span>${record.contractsCompleted} contracts completed · ${CONFIG.frontier.skills.completionPoints} point per completion, ${CONFIG.frontier.skills.exceptionalPoints} for Exceptional</span><button class="quiet" data-action="resetCareer">New career…</button></div>`:''}`;
  }
  zombieTitleCard(){
    let card=this.el.results.querySelector('.zombie-choice');
    if(!card){card=document.createElement('article');card.className='stage-choice zombie-choice';this.el.results.querySelector('.commission-cards').append(card);}
    const continueLabel=zombieSave.continueLabel();
    const retired=zombieSave.retiredMessage();
    const start=this.zombiePerspective?.startView??'tactical',reason=this.zombiePerspective?.reason??'';
    const survival=this.zombiePerspective?.survivalAvailable;
    html(card,`<div class="commission-mark" aria-hidden="true">☠</div><h3>Zombie Siege</h3>
      ${retired?'<p class="notice">'+escapeText(retired)+'</p>':''}
      ${survival?'<p>Scavenge supplies, rescue survivors and choose a headquarters.</p><button class="primary" data-action="stageSurvival">Survival Campaign</button>':'<p>Survival Campaign requires WebGL 2.</p>'}
      <p>Defend the keep through ten sieges, then fight on in Endless Mode.</p>
      <div class="zombie-perspective" role="radiogroup" aria-label="Start in">
        Start in:
        <label><input type="radio" name="zombie-perspective" value="tactical" ${start==='tactical'?'checked':''}>Tactical</label>
        <label title="${escapeText(reason)}"><input type="radio" name="zombie-perspective" value="commander" title="${escapeText(reason)}" ${reason?'disabled':''} ${start==='commander'?'checked':''}>Commander</label>
      </div>
      <div class="contract-buttons"><button class="${survival?'':'primary'}" data-action="stageZombie">Classic Siege</button>${continueLabel?`<button data-action="continueZombie">${escapeText(continueLabel)}</button>`:''}<button class="quiet" data-action="debugZombie" title="Developer testing: any siege, everything unlocked. Your campaign save is not touched.">Debug sandbox</button></div>`);
  }
  title(){
    this.el.palette.hidden=true;this.el.request.hidden=true;this.el.results.hidden=false;this.blockedRoadTiles=[];html(this.el.resources,'');html(this.el.actions,'');html(this.el['battle-stats'],'');this.el['phase-label'].textContent='CANYON KEEP';this.el.clock.textContent='CHOOSE YOUR COMMISSION';this.el.status.textContent='Two commissions. One engineer.';
    const archetypes=`<option value="random" ${this.archetypeChoice==='random'?'selected':''}>Random from seed</option>`+Object.entries(FRONTIER_ARCHETYPES).map(([id,a])=>`<option value="${id}" ${id===this.archetypeChoice?'selected':''}>${escapeText(a.name)}</option>`).join('');
    if(this.creation){
      // Name input events update the draft without rebuilding the form on each HUD tick.
      if(this.creation.dirty){html(this.el.results,creationMarkup(this.creation));this.creation.dirty=false;}
      return;
    }
    const record=this.career.record;
    const careerPanel=record.identity?`<div class="engineer-banner">${portraitMarkup(record.identity)}<div><strong>${escapeText(record.identity.name)}</strong><span>Reputation ${record.reputation.toFixed(1)} / ${Math.max(...Object.values(CONFIG.frontier.skills.reputationScores))} · ${record.history.length?'last '+Math.min(10,record.history.length)+' contracts':'No rated contracts yet'}</span></div><details class="career-history"><summary>Contract history (${record.history.length})</summary>${record.history.slice().reverse().map(item=>`<p>Seed ${escapeText(item.seed??'—')} · ${escapeText(item.archetype)} · ${escapeText(item.rating)} · ${money(item.finalEarnings)}</p>`).join('')||'<p>Your first commission awaits.</p>'}</details></div>${this.skillsPanel(record.skills,true)}`:this.career.needsIdentity?`<p class="career-welcome">An established engineer · ${record.contractsCompleted} contracts completed · ${record.points} development points. Your skills will be preserved when you choose your identity.</p><button data-action="stageFrontier">Name your engineer</button><button data-action="resetCareer">New career…</button>`:'<p class="career-welcome">Create your engineer when you begin your first Frontier commission. Choose a portrait and invest three starting skill points.</p>';
    html(this.el.results,`<div class="result-card title-card"><div class="eyebrow">A CASTLE IS A PROMISE</div><h2>Choose your commission</h2><div class="commission-cards"><article class="stage-choice castle-choice"><div class="commission-mark" aria-hidden="true">♛</div><h3>Castle Builder — Your Fortress</h3><p>Raise a castle from empty land and hold it through escalating sieges.</p><div class="contract-buttons"><button class="primary" data-action="stageCastle">New castle</button>${globalThis.__castleSave?.summary?.()?`<button data-action="continueCastle">Continue · ${escapeText(globalThis.__castleSave.summary())}</button>`:''}</div></article><article class="stage-choice"><div class="commission-mark" aria-hidden="true">♜</div><h3>Canyon Keep Campaign</h3><p>Three sieges in the canyon.</p><button class="primary" data-action="stageCanyon">Play campaign</button></article><article class="stage-choice frontier-choice"><h3>The Frontier Commission</h3><p>Defend an existing town under contract.</p><div class="contract-buttons"><button class="primary" data-action="stageFrontier">Play handcrafted contract</button><button data-action="generateFrontier">Random seed · Next map</button></div><div class="contract-inputs"><label>Settlement archetype<select data-contract-archetype aria-label="Settlement archetype">${archetypes}</select></label><label>Enter seed<input data-contract-seed aria-label="Enter seed" value="${escapeText(this.seedText)}" maxlength="64" autocomplete="off"></label><button data-action="playSeed">Play seed</button></div><button class="quiet replay-contract" data-action="replayFrontier" ${this.lastContract?'':'disabled'}>Replay contract${this.lastContract?' · seed '+this.lastContract.seed:''}</button></article></div><div class="career-panel title-career" aria-label="Frontier engineering career">${careerPanel}</div></div>`);
  }
  propertyInfo(s){const assessment=this.game.state.contract?.assessment.find(a=>a.id===s.id);return `<strong>${escapeText(s.label||s.type)}</strong><span>${escapeText(ownerName(s.owner))}</span><span>Condition: ${Math.ceil(Math.max(0,s.hp))} / ${s.maxHp} HP</span><span>Contract value: ${money(assessment?.assessed??s.value*s.hp/s.maxHp)} · face value ${money(s.value)}</span><span>${escapeText(s.importance)}</span><span>${s.optionalObjective?'Optional property':'Mandatory objective'} · ${escapeText(s.district||'')}</span><span>Promise: ${escapeText(s.promise?.status||'none')}${s.promise?.status==='accepted'?' · '+money(s.promise.reward):''}</span>${s.type==='keep'?`<span>${this.game.state.guards.filter(g=>g.postId===s.id&&g.hp>0).length} guards assigned · autonomous defenders</span>`:''}`;}
  refreshFrontier(){
    const state=this.game.state,api=this.game.api,prep=state.phase==='prep',battle=state.phase==='siege',result=!prep&&!battle,contract=state.contract,keeps=state.structures.filter(s=>s.type==='keep'),boss=state.enemies.find(e=>e.type==='boss'&&e.hp>0),modal=state.briefing||state.scoutReport||state.journalOpen;
    this.el.skills.hidden=!prep;html(this.el.skills,this.skillsPanel(state.skills));
    this.el.palette.hidden=false;this.el.palette.classList.toggle('prep-tools',prep);this.canvas.parentElement.classList.toggle('prep-map',prep);this.canvas.parentElement.classList.add('frontier-map');this.blockedRoadTiles=prep?api.blockedRoadTiles():[];html(this.el.info,this.structureInfo());this.el.info.hidden=false;
    for(const b of this.el.palette.querySelectorAll('[data-tool]')){const type=b.dataset.tool,allowed=stageFor(state).allowedTools,emergency=emergencyTools.includes(type);b.hidden=type==='emergencyRepair'&&!battle||type==='pendulum'&&!stageFor(state).map.sites.length||Array.isArray(allowed)&&CONFIG.structures[type]&&!allowed.includes(type);b.disabled=!!modal||!prep&&!(battle&&emergency);b.title=battle&&!emergency?'Preparation only':`${names[type]}${emergency?' — prep or siege':''}`;b.querySelector('small').textContent=type==='emergencyRepair'?'PAY PER HP · 25% LIMIT':battle&&!emergency?'PREPARATION ONLY':CONFIG.structures[type]?`${CONFIG.structures[type].cost} GOLD${emergency?' · CLASS B':''}`:type==='demolish'?'HP-SCALED REFUND':type==='link'?'CONFIGURE DEVICES':'CLICK TO REPAIR';b.classList.toggle('active',this.tool===type);b.setAttribute('aria-pressed',String(this.tool===type));}
    html(this.el.resources,`<div class="resource gold"><span>${battle?'SPENDABLE IN BATTLE':'CLIENT BUDGET'}</span><strong title="${battle?'Client emergency allowance plus unspent bounties':''}">${money(battle?availableEmergencyGold(state):state.gold)}</strong></div><div class="resource"><span>BOUNTIES EARNED</span><strong>${money(state.emergency?.bountyEarned??state.stats.bountyGold)}</strong></div><div class="resource"><span>COMMUNICATION</span><strong>${state.skills.communication}</strong></div><div class="resource"><span>CIVILIANS</span><strong>${state.inhabitants.filter(i=>i.hp>0).length} / ${state.population}</strong></div>`);
    this.el['phase-label'].textContent=`FRONTIER · ${prep?'PREPARATION':battle?'IN PROGRESS':['victory','complete'].includes(state.phase)?'CONTRACT COMPLETE':'CONTRACT FAILED'} · SEED ${contract.seed??state.rng.seed}`;this.el.clock.textContent=prep?'PROMISE · BUILD · PROTECT':`${Math.floor(state.time/60)}:${String(Math.floor(state.time%60)).padStart(2,'0')} · ${state.speed||'PAUSED'}${state.speed?'×':''}`;
    const nav='<button class="quiet" data-action="briefing">Briefing</button><button class="quiet" data-action="journal">Journal</button>';
    let actions=nav,stats='';
    if(prep){const requirements=api.readiness(),ready=requirements.every(r=>r.ok),repair=api.repairCost();stats='<div><div class="prep-title">A town entrusted to you</div><div class="prep-sub">Click marked owners to negotiate. Protect the keep; decide which districts you can afford to save.</div></div>';actions+=`<button class="quiet" data-action="guards" ${modal?'disabled':''}>Request guards</button><button class="quiet" data-action="scoutReport">Scout report</button><button class="quiet" data-action="repairAll" ${!repair||repair>state.gold||modal?'disabled':''}>Repair · ${money(repair)}</button><div class="siege-start"><button class="primary" data-action="start" ${!ready||modal?'disabled':''}>START SIEGE →</button><div class="requirements ${ready?'ready':'short'}">${requirements.map(r=>escapeText(r.message)).join('<br>')}${api.mechanismWarnings().map(w=>`<div class="mechanism-warning">${escapeText(w.message??w)}</div>`).join('')}</div></div>`;}
    else{stats=`<div class="keep-meters">${keeps.map(keep=>this.meter(escapeText(keep.label||'MANDATORY KEEP'),`${Math.ceil(Math.max(0,keep.hp))} / ${keep.maxHp}`,keep.hp/keep.maxHp)).join('')}</div>`;const assessment=contract.assessment,total=assessment.reduce((n,a)=>n+a.assessed,0),preserved=assessment.reduce((n,a)=>{const s=state.structures.find(s=>s.id===a.id);return n+a.assessed*(s&&!s.destroyed?Math.min(a.hpStart,Math.max(0,s.hp))/a.hpStart:0);},0),promises=state.structures.filter(s=>s.promise?.status==='accepted');stats+=`<div class="frontier-live"><span>Settlement preserved <strong>${(total?preserved/total*100:100).toFixed(1)}%</strong></span><span>Living civilians <strong>${state.inhabitants.filter(i=>i.hp>0).length} / ${state.population}</strong></span><span>Client emergency funds used: <strong>${money(state.emergency?.clientEmergencySpent)} / ${money(state.emergency?.cap??CONFIG.frontier.emergencyCap)}</strong></span><span>Unspent bounty: <strong>${money((state.emergency?.bountyEarned??0)-(state.emergency?.bountySpent??0))}</strong></span><span class="live-promises">${promises.length?promises.map(s=>`${escapeText(s.label)}: <strong class="${s.destroyed||s.hp<=0?'short':''}">${s.destroyed||s.hp<=0?'BROKEN':'standing'}</strong>`).join(' · '):'No active promises'}</span></div>`;if(boss)stats+=this.meter('THE BRUTE',`${Math.ceil(boss.hp)} HP`,boss.hp/boss.maxHp,'boss');if(battle)actions+=`<button class="speed" data-action="pause">${state.speed?'Ⅱ':'▶'}</button>${[1,2,4].map(n=>`<button data-action="speed" data-speed="${n}" class="speed ${state.speed===n?'active':''}">${n}×</button>`).join('')}`;else actions+='<button data-action="results">Show results</button><button class="quiet" data-action="title">Back to title</button>';}
    if(prep)stats=this.frontierBudgetSummary();
    stats+=this.garrisonSummary(prep)+(battle?this.golemSummary():'');
    html(this.el.actions,actions);html(this.el['battle-stats'],stats);this.el.status.textContent=performance.now()<this.messageUntil?this.message:prep?this.previewInfo?.reason||'Click a property to inspect its owner and request. Military works only; leave the trade road open.':battle?this.previewInfo?.reason||'Class B construction · R Emergency Repair · P pause · F speed.':'Damage tint shows the cost to each property. Retry restores your exact preparation.';
    const replacement=prep&&this.hover&&replacementStatus(this.tool,this.previewCells);
    if(prep&&this.previewInfo?.netCost!=null)this.el.status.textContent=`${names[this.tool]} line${this.previewInfo.autoGates?' · '+this.previewInfo.autoGates+' auto-gates (blue ╫)':''} · Total: ${money(this.previewInfo.totalCost)} · Net: ${money(this.previewInfo.netCost)}${this.previewInfo.reason?' — '+this.previewInfo.reason:''}`;
    if(replacement)this.el.status.textContent=replacement;
    this.el.status.classList.toggle('invalid',!!replacement&&!this.previewCells[0].valid);
    this.el.status.classList.toggle('affordable',!!replacement&&this.previewCells[0].valid);
    this.el.results.hidden=!modal&&(!result||this.inspected);
    if(state.briefing)this.frontierBriefing(state.briefing);
    else if(state.journalOpen)this.frontierJournal();
    else if(state.scoutReport){const report=state.scoutReport,status=api.advancedScoutingStatus();html(this.el.results,`<div class="result-card scout-card" role="dialog" aria-modal="true" aria-labelledby="frontier-scout-heading"><div class="eyebrow">THE FRONTIER COMMISSION</div><h2 id="frontier-scout-heading">Scout report</h2><ul>${report.bullets.map(b=>`<li>${escapeText(b)}</li>`).join('')}</ul>${report.advancedBullets?`<div class="advanced-scouting"><h3>Advanced scouting</h3><ul>${report.advancedBullets.map(b=>`<li>${escapeText(b)}</li>`).join('')}</ul></div>`:status.unavailable?'':`<div class="advanced-scouting"><button data-action="advancedScouting" ${status.ok?'':'disabled'}>Purchase Advanced Scouting — ${money(status.cost)}</button>${status.reason?`<small>${escapeText(status.reason)}</small>`:''}</div>`}<button class="primary" data-action="dismissScout">Begin building</button></div>`);}
    else if(result&&!this.inspected)this.frontierResults();
    if(prep&&!modal&&this.guardsOpen)this.guardDialog();else this.ownerDialog(prep&&!modal);if(this.lastPhase!==state.phase){this.lastPhase=state.phase;this.requestBuildingId=null;if(!prep){this.guardsOpen=false;if(battle)this.tool='barricade';}this.preview();}
  }
  frontierBudgetSummary(){
    const state=this.game.state,plan=state.contract.budgetPlan;
    if(!plan)return '';
    return `<div class="frontier-budget" aria-label="Frontier defense budget"><strong>FRONTIER DEFENSE BUDGET</strong><div class="budget-figures"><span>Available gold <b>${money(state.gold)}</b></span>${plan.settlements.map(s=>`<span>${escapeText(s.name)} <b>${money(s.cost)}</b></span>`).join('')}${plan.settlements.length>1?`<span>All settlements <b>${money(plan.combined)}</b></span>`:''}</div><small>Basic walls and gates only; excludes towers, machinery and terrain adjustments.</small></div>`;
  }
  garrisonSummary(prep=false){
    const state=this.game.state,alive=units=>(units||[]).filter(unit=>unit.hp>0).length;
    const counts=`Footmen ${alive(state.guards)} · Archers ${alive(state.archers)} · Cavalry ${alive(state.cavalry)} · Militia ${alive(state.militia)}`;
    const pools=state.infirmaries||[],patients=pools.reduce((sum,i)=>sum+(i.patients?.length??0),0),pool=pools.reduce((sum,i)=>sum+Math.max(0,i.pool),0);
    const keeps=state.structures.filter(s=>s.type==='keep'&&!s.destroyed&&s.hp>0).length;
    return `<div class="frontier-live" aria-label="Garrison and infirmary"><span class="live-promises" title="Autonomous defenders; request footmen posts through the mayor before battle.">${counts}</span><span class="live-promises" title="Conventional units walk back to a functioning keep; golems cannot use the infirmary.">Infirmary <strong>${patients} / ${keeps*CONFIG.frontier.infirmary.patients} patients · ${Math.ceil(pool)} HP left</strong></span>${prep?'<span class="live-promises" title="Blue post flags, green battlements and stairs, gold gate arrows. No direct unit orders.">Map: posts · battlements · sortie gates · keep beds</span>':''}</div>`;
  }
  golemSummary(){
    const state=this.game.state,walls=state.structures.filter(s=>s.type==='golem');
    if(!walls.length)return '';
    const rows=walls.map(w=>{
      const g=(state.golems||[]).find(g=>g.wallId===w.id&&g.status==='active'),mode=w.golemMode==='patrol'?'Patrol':'Guard';
      const status=w.golemState==='destroyed'||w.destroyed?'Destroyed — breach open':g?`${g.phase==='fighting'?'Active':g.phase==='waiting'?'Waiting at breach':'Returning'} · ${Math.ceil(g.hp)} / ${g.maxHp} HP${g.phase==='fighting'?` · ${Math.ceil(g.remaining)} s`:''}`:
        w.golemState==='reforming'?'Reforming':w.golemState==='cooldown'?`Cooldown ${Math.ceil(w.golemTimer)} s · ${Math.ceil(w.hp)} / ${w.maxHp} HP`:`Dormant · ${Math.ceil(w.hp)} / ${w.maxHp} HP`;
      const ready=!w.destroyed&&!w.awakened&&(w.golemState??'dormant')==='dormant';
      return `<span class="golem-row">Golem (${w.x}, ${w.y}) · ${mode} · <strong>${status}</strong>${ready?` <button class="configure" data-action="releaseGolem:${escapeText(w.id)}">Release</button>`:''}</span>`;
    }).join('');
    return `<div class="frontier-live golem-list" aria-label="Golem walls">${rows}</div>`;
  }
  frontierBriefing(b){
    const contract=this.game.state.contract,row=(label,value)=>`<div class="result-row"><span>${escapeText(label)}</span><strong>${escapeText(value)}</strong></div>`;
    const rosters=(b.garrisons||contract.garrisons||[]).map(g=>`<div><strong>${escapeText(g.name)} Garrison</strong> — Footmen ${g.footmen}, Archers ${g.archers}, Cavalry ${g.cavalry}</div>`).join('');
    const objectives=`<div class="garrison-rosters">${rosters}<small>Footmen hold posts; archers need connected battlements; cavalry need gates and rest between sorties. Keep infirmaries have ${CONFIG.frontier.infirmary.patients} beds and ${CONFIG.frontier.infirmary.pool} healing HP each.</small></div>`+(contract.specialObjectives||[]).map(goal=>`<p><strong>${goal.mandatory?'Mandatory':'Optional'}:</strong> ${escapeText(goal.label)} ${goal.location?`(${goal.location.x}, ${goal.location.y})`:''} · ${money(goal.reward??0)} reward${goal.penalty?` / ${money(goal.penalty)} penalty`:''}</p>`).join('');
    html(this.el.results,`<div class="result-card briefing-card" role="dialog" aria-modal="true"><div class="eyebrow">${escapeText(ownerName(contract.mayor))}</div><h2>${escapeText(b.title||'The Frontier Commission')}</h2><p>${escapeText(b.text)}</p><div class="result-breakdown">${row('Contract seed',contract.seed??this.game.state.rng.seed)}${row('Construction budget',money(b.budget))}${row('Property assessed at risk',money(b.totalValueAtRisk))}${row('Base fee',money(b.baseFee))}${row('Main objective',b.mainObjective)}</div><p><strong>Expected threats:</strong> ${escapeText(Array.isArray(b.expectedThreats)?b.expectedThreats.join(' · '):b.expectedThreats)}</p><p><strong>Possible bonuses:</strong> ${escapeText(Array.isArray(b.possibleBonuses)?b.possibleBonuses.map(v=>typeof v==='string'?v:v.label+' '+money(v.amount)).join(' · '):b.possibleBonuses)}</p><p><strong>Damage deductions:</strong> ${escapeText(b.damageRule)}</p><p><strong>Mandatory:</strong> ${escapeText(Array.isArray(b.mandatoryObjectives)?b.mandatoryObjectives.join(' · '):b.mandatoryObjectives)}</p>${objectives}${contract.generation?.fallback?'<p class="notice">Generation used the handcrafted fallback.</p>':''}<button class="primary" data-action="dismissBriefing">Review the settlement</button></div>`);
  }
  frontierJournal(){
    const state=this.game.state,entries=state.journal||[];
    const content=entries.length?entries.map(entry=>{const building=state.structures.find(s=>s.id===entry.buildingId),status=entry.status||entry.choice||building?.promise?.status,defense=entry.selfDefense==='hiredGuard'?'hire a guard':'prepare timber defenses',defenseState=building?.selfDefense?.status==='deferred'?'preparations pending':`${entry.selfDefenseStatus||building?.selfDefense?.status||'recorded'} · ${(entry.defenseStructures||[]).length} timber pieces · ${(entry.defenseGuards||[]).length} hired guards`;return `<article class="journal-entry"><strong>${escapeText(building?.label||entry.label||entry.buildingId)}</strong><span>${escapeText(ownerName(entry.owner||building?.owner))} · ${status==='selfDefend'?'Defend it yourselves':escapeText(status)}${entry.outcome?' · '+escapeText(entry.outcome):''}</span><span>${escapeText(building?.district||entry.district||'')} (${building?.x??entry.x}, ${building?.y??entry.y}) · ${money(entry.reward??building?.promise?.reward)}</span><span>${escapeText(status==='selfDefend'?`Owner will ${defense}; ${defenseState}. No payment or promise.`:status==='declined'?'No obligation and no reward.':entry.condition||entry.completionCondition||'Building must survive the siege.')}</span></article>`;}).join(''):'<p>No owner requests answered yet. Click the gold markers on properties to negotiate.</p>';
    html(this.el.results,`<div class="result-card journal-card" role="dialog" aria-modal="true"><div class="eyebrow">YOUR OBLIGATIONS</div><h2>Contract journal</h2><p>Promises are independent. A broken promise loses its reward and costs one local reputation.</p>${content}<button class="primary" data-action="closeJournal">Return to settlement</button></div>`);
  }
  guardDialog(){
    const state=this.game.state,posts=this.game.api.guardPosts(),limits=CONFIG.frontier.guardRequestLimits,level=state.skills.communication,limit=Object.keys(limits).filter(n=>+n<=level).reduce((n,key)=>Math.max(n,limits[key]),0),guards=state.guards.filter(g=>g.hp>0&&!g.hired),selected=posts.find(p=>p.id===this.guardPostId)||posts.find(p=>p.id==='town')||posts[0],current=guards.filter(g=>g.postId===selected.id).length,elsewhere=guards.filter(g=>g.postId!==(g.homePostId??'keep')&&g.postId!==selected.id).length;
    this.guardPostId=selected.id;this.el.request.hidden=false;this.el.request.classList.add('guard-dialog');this.el.request.style.left='12px';this.el.request.style.top='12px';
    html(this.el.request,`<div class="owner-dialog-heading"><strong>Mayor's guard request</strong><button class="quiet" data-action="closeGuards" aria-label="Close guard request">×</button></div><p>Ask the mayor to post existing guards. Guards defend their posts autonomously during the siege.</p><span>${Object.entries(limits).map(([comm,count])=>`Comm ${comm}: up to ${count} guards`).join(' · ')}</span><span>Your Communication: ${level} · ${guards.filter(g=>g.postId==='keep').length} guards remain at the keep</span><label class="guard-post-label">Named post<select data-guard-post>${posts.map(p=>`<option value="${escapeText(p.id)}" ${selected.id===p.id?'selected':''}>${escapeText(p.name||p.label)} · ${guards.filter(g=>g.postId===p.id).length} guards</option>`).join('')}</select></label><span>${current} assigned here. Requests can be reverted during preparation.</span><div class="guard-counts">${selected.id==='keep'?`<button data-action="guards:keep:${guards.length}" ${guards.every(g=>g.postId==='keep')?'disabled':''}>Recall guards to keep</button>`:Array.from({length:Math.min(guards.length,Math.max(0,limit-elsewhere))+1},(_,count)=>`<button data-action="guards:${escapeText(selected.id)}:${count}" ${count===current?'disabled':''}>${count===0?'Recall':count+' guard'+(count===1?'':'s')}</button>`).join('')}</div>`);
  }
  ownerDialog(visible){
    this.el.request.classList.remove('guard-dialog');
    const state=this.game.state,s=state.structures.find(s=>s.id===this.requestBuildingId),request=state.contract.requests.find(r=>r.buildingId===s?.id);this.el.request.hidden=!visible||!s||!request;if(this.el.request.hidden)return;
    const answered=request.status!=='none'&&request.status!=='pending'&&request.status!=='open'&&request.status!==undefined,required=request.communicationRequired,qualified=state.skills.communication>=required;
    html(this.el.request,`<div class="owner-dialog-heading"><strong>${escapeText(ownerName(s.owner))}</strong><button class="quiet" data-action="closeRequest" aria-label="Close owner request">×</button></div>${this.propertyInfo(s)}<p>“${escapeText(request.dialogue)}”</p><span class="notice">${request.immediate?'Immediate owner payment':'Survival reward'}: ${money(request.reward)}</span>${answered?`<p>Recorded: ${escapeText(request.status)}. See your contract journal.</p>`:`<div class="owner-options"><button data-action="request:promise">Promise · ${money(request.reward)}</button><button data-action="request:decline">Decline</button><button data-action="request:askMore" ${qualified?'':'disabled'}>Ask more · ${money(request.reward*CONFIG.frontier.negotiationMultiplier)}<small>Communication ${required}${qualified?'':' required'}</small></button><button data-action="request:selfDefend">Defend it yourselves</button></div>`}`);
    this.el.request.style.left=`${Math.max(8,Math.min(this.canvas.clientWidth-290,(s.x+(s.w||1)+1)/stageFor(this.game.state).map.map[0].length*this.canvas.clientWidth))}px`;this.el.request.style.top=`${Math.max(8,Math.min(this.canvas.clientHeight*.18,s.y/stageFor(this.game.state).map.map.length*this.canvas.clientHeight))}px`;
  }
  frontierResults(){
    const r=this.game.state.results,row=(label,value)=>`<div class="result-row"><span>${escapeText(label)}</span><strong>${escapeText(value)}</strong></div>`;
    const keeps=this.game.state.structures.filter(s=>s.type==='keep').map(s=>row(s.label||s.id,s.destroyed||s.hp<=0?'LOST':`${Math.ceil(s.hp)} / ${s.maxHp} HP · standing`)).join('');
    const owners=r.ownerRewards.map(p=>row(`${p.label} · ${p.kept?'promise kept':'promise broken'}`,money(p.amount))).join('')||row('No promises accepted',money(0));
    const thanks=r.thankYouPayments.map(p=>row(`${p.label} · thank-you`,money(p.amount))).join('')||row('No thank-you payments',money(0));
    const districts=r.damageByDistrict.map(d=>row(`${d.name} · ${d.destroyed} lost`,`${money(d.liability)} damage`)).join('');
    const properties=r.damageByBuilding.map(p=>row(`${p.label}${p.destroyed?' · DESTROYED':''}`,`${Math.ceil(p.hpStart)} → ${Math.ceil(p.hpEnd)} HP · ${money(p.liability)}`)).join('');
    const military=['footmen','archers','cavalry','militia'].map(type=>row(type[0].toUpperCase()+type.slice(1),`${r.militarySurvivors?.[type]??0} survivors / ${r.militaryLosses?.[type]??0} losses`)).join('');
    const objectives=military+(r.specialObjectives||[]).map(goal=>row(`${goal.mandatory?'Mandatory':'Optional'}: ${goal.label}`,goal.met?'Completed':'Lost')).join('');
    html(this.el.results,`<div class="result-card frontier-results"><div class="eyebrow">THE FRONTIER COMMISSION</div><h2>${r.result==='victory'?'CONTRACT COMPLETE':'CONTRACT FAILED'}</h2><h3>${escapeText(r.rating)}</h3>
      <div class="result-breakdown">${keeps}${row('Total assessed value before',money(r.totalValueBefore))}${row('Value preserved',`${money(r.valuePreserved)} (${r.preservation}%)`)}${row('Civilian losses',r.civilianLosses)}${row('Promises kept / broken',`${r.promisesKept} / ${r.promisesBroken}`)}${row('Development points earned this contract',this.developmentAward)}${objectives}</div>
      <p class="rating-reasons">${r.reasons.map(escapeText).join(' · ')}</p><div class="contract-ledger"><h4>Mayor payment</h4>${row('Base fee'+(r.baseFee?'':' · failed objective'),money(r.baseFee))}${row('Property liability',money(r.liability))}${row('Property damage deduction','−'+money(r.propertyDeduction))}${row('Civilian casualty deduction','−'+money(r.casualtyDeduction))}${row('Deduction charged (capped at base fee)','−'+money(r.deduction))}${r.specialPenalty?row('Special objective penalties (base fee floor 0)','−'+money(r.specialPenalty)):''}${r.bonuses.map(b=>row(b.label,'+'+money(b.amount))).join('')}${row('Mayor payment',money(r.mayorPayment))}
      <h4>Independent owner payments</h4>${owners}${thanks}${row('Owner rewards + thank-you total',money(r.ownerRewardTotal+r.thankYouTotal))}${r.ownerAdvances?row('Owner advances already received',money(r.ownerAdvances))+row('Owner balance adjustment',money(r.ownerAdvanceAdjustment)):''}
      <h4>Engineer earnings</h4>${row('Gross kill bounties',money(r.bountyEarned))}${row('Battlefield construction spending',money(r.constructionSpending))}${row('Emergency repair spending',money(r.repairSpending))}${row('Client emergency funds spent',money(r.clientEmergencySpent))}${row('Bounty spent (included above)',money(r.bountySpent))}${row('Unspent bounty included in earnings',money(r.unspentBounty))}${row('Final earnings',money(r.finalEarnings))}<p>Unspent construction budget belongs to the council.</p><details><summary>Damage by district and building</summary>${districts}${properties}</details></div>
      <button class="primary" data-action="retry">Retry contract</button><button class="quiet" data-action="generateFrontier">Random seed · Next map</button><button class="quiet" data-action="inspect">Inspect damaged settlement</button><button class="quiet" data-action="title">Back to title</button></div>`);
  }
  update(dt,effects){if(this.game.state.castle)return;this.refreshClock+=dt;if(this.refreshClock>=.1){this.refreshClock=0;this.preview();this.refresh();}this.el.announcement.textContent=effects.banner>0&&this.game.state.phase==='siege'?effects.bannerText:'';this.el.announcement.style.opacity=String(Math.min(1,effects.banner));}
}
