import test from 'node:test';
import assert from 'node:assert/strict';
import { createGame } from '../src/sim/campaign.js';
import { CONFIG } from '../src/config.js';
import { zombieSave } from '../src/ui/zombie-save.js';
import { ZombieInterface } from '../src/ui/zombie-interface.js';
import { preparationEconomyKey } from '../src/ui/zombie-economy-panel.js';
import { salvageSiteStatus, workCommute } from '../src/ui/zombie-work-status.js';
import { ZombieRenderer, VIEW, TILE } from '../src/render/zombie-renderer.js';
import { graph } from '../src/sim/zombie/graph.js';
import { setInstantDeployment } from '../src/sim/zombie/zombie.js';
import { place, zombieGameAt } from './zombie-helpers.js';
function startSiege(ui){assert.equal(ui.api.callHordeNow().ok,true);ui.update(0);ui.refresh();}

test('zombie economy preparation key ignores civilian movement but tracks assignments',()=>{
  const state=createGame({stage:'zombie',seed:42}).state,civilian=state.zombie.civilians[0];
  const initial=preparationEconomyKey(state);
  civilian.x=14.5;civilian.y=18.5;civilian.layer=1;civilian.sheltered=true;civilian.contactSeconds=.5;
  assert.equal(preparationEconomyKey(state),initial);
  civilian.job='farm';
  assert.notEqual(preparationEconomyKey(state),initial);
});

test('zombie economy preparation key tracks work targets, designations, terrain and discovery',()=>{
  const state=createGame({stage:'zombie',seed:42,settlementSeed:42}).state,z=state.zombie;
  for(const change of [()=>z.clearCrew++,()=>z.clearance[10]=0,()=>z.rubbleRevision++,()=>z.sites[0].target++,()=>z.sites[0].discovered=!z.sites[0].discovered]){
    const before=preparationEconomyKey(state);change();assert.notEqual(preparationEconomyKey(state),before);
  }
});

test('zombie UI: clearance and site steppers show targets, caps and readiness warnings',t=>{
  const {game,ui}=interfaceFixture(t),z=game.state.zombie,api=game.api.zombie;
  const site={id:1,variant:'depot',x:38,y:35,w:3,h:3,slots:4,reserve:400,target:0,discovered:true};
  z.sites.push(site);z.rubble[35*64+38]=1;z.rubble[35*64+37]=1;z.rubbleRevision++;
  ui.action('sideTab','economy');ui.action('clearCrew','3');
  assert.equal(z.clearCrew,3);
  assert.match(ui.economy.el.innerHTML,/0 current \/ 3 target/);
  ui.action('siteTarget','1:1');assert.equal(site.target,1);
  assert.match(ui.economy.siteInfo(site),/Workers 1\/4 slots · 1 target/);
  ui.action('inspectSite','1');assert.equal(ui.selectedSiteId,1);
  assert.equal(api.designateClearance({mode:'tile',from:{x:37,y:35}}).ok,true);
  ui.action('clearCrew','0');assert.match(ui.economy.warning(),/crew is 0/);
  ui.action('siteTarget','1:4');assert.equal(site.target,4);
  assert.match(ui.economy.siteInfo(site),/All worker slots assigned/);
  const snapshot=structuredClone(z);
  assert.equal(salvageSiteStatus(game.state,site),'Working');
  const civilian=z.civilians.find(c=>c.job==='salvage'),commute=workCommute(game.state,civilian);
  assert.ok(commute.path.length>1);
  assert.deepEqual(z,snapshot,'status and commute reads leave work state unchanged');
  site.reserve=0;assert.equal(salvageSiteStatus(game.state,site),'Exhausted');
});

test('zombie UI: a staffed unreachable site warns, and opening its route refreshes status',t=>{
  const {game,ui}=interfaceFixture(t),z=game.state.zombie,api=game.api.zombie;
  const site={id:1,variant:'warehouse',x:44,y:35,w:3,h:3,slots:4,reserve:400,target:0,discovered:true};
  z.sites.push(site);
  for(let y=33;y<=39;y++)for(let x=42;x<=48;x++)if(x===42||x===48||y===33||y===39)place({api,z},'wall',x,y);
  assert.equal(api.setSiteTarget(site.id,1).ok,true);ui.refresh();
  assert.equal(ui.economy.siteStatuses.get(site.id),'Unreachable');
  assert.match(ui.economy.warning(),/staffed site is unreachable/);
  assert.equal(api.demolish(42,36).ok,true);ui.refresh();
  assert.equal(ui.economy.siteStatuses.get(site.id),'Working');
  assert.doesNotMatch(ui.economy.warning(),/unreachable/);
});

function storageFixture(t){
  const original=Object.getOwnPropertyDescriptor(globalThis,'localStorage');
  const values=new Map();
  Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{
    getItem:key=>values.get(key)??null,setItem:(key,value)=>values.set(key,value),
  }});
  t.after(()=>{if(original)Object.defineProperty(globalThis,'localStorage',original);else delete globalThis.localStorage;});
  return values;
}

test('zombie UI: Continue accepts only saves accepted by the frozen loader, without replacing the live title',t=>{
  const values=storageFixture(t),game=createGame({stage:'zombie',seed:72});
  game.api.zombie.place('wall',29,31);game.api.zombie.completeBlueprints();game.api.zombie.place('stairs',29,31);game.api.zombie.completeBlueprints();
  const saved=game.api.zombie.saveZombie();
  game.api.zombie.returnToTitle();
  const title=game.state;
  assert.equal(zombieSave.valid(),false);
  assert.equal(zombieSave.save(saved),true);
  assert.equal(zombieSave.valid(),true);
  assert.equal(game.state,title);
  assert.equal(game.state.phase,'title');
  const corrupt=JSON.parse(saved);corrupt.state.zombie.keep.x=0;
  for(const text of ['invalid JSON',JSON.stringify({version:99}),JSON.stringify(corrupt)]){
    values.set('canyonKeep.zombie.v1',text);
    assert.equal(zombieSave.valid(),false);
    assert.equal(game.state,title);
  }
  values.set('canyonKeep.zombie.v1',saved);
  assert.equal(zombieSave.valid(),true,'a valid replacement invalidates the rejected-save cache');
  assert.equal(game.api.zombie.loadZombie(zombieSave.load()).ok,true);
  assert.equal(game.state.zombie.structures[0].type,'stairs');
});

test('zombie UI: storage access failures are recoverable',t=>{
  storageFixture(t);
  Object.defineProperty(globalThis,'localStorage',{configurable:true,get(){throw new Error('Storage denied');}});
  assert.equal(zombieSave.load(),null);
  assert.equal(zombieSave.save('{}'),false);
  assert.equal(zombieSave.valid(),false);
});

// Input/controller checks only: this minimal DOM does not claim browser layout,
// visual quality, native Canvas rendering or GPU performance verification.
function interfaceFixture(t,siegeIndex=1){
  const storage=storageFixture(t);
  const originals=['document','window'].map(key=>[key,Object.getOwnPropertyDescriptor(globalThis,key)]);
  const elements=new Map();
  const element=()=>({innerHTML:'',hidden:false,classList:{toggle(){}},listeners:{},addEventListener(type,fn){this.listeners[type]=fn;},querySelectorAll:()=>[],querySelector:()=>null,contains:()=>false,
    append(){},focus(){},setPointerCapture(){},getBoundingClientRect:()=>({left:24,top:36,width:640,height:400})});
  Object.defineProperty(globalThis,'document',{configurable:true,value:{getElementById(id){if(!elements.has(id))elements.set(id,element());return elements.get(id);},createElement:element,addEventListener(){}}});
  Object.defineProperty(globalThis,'window',{configurable:true,value:{addEventListener(){}}});
  t.after(()=>{for(const [key,descriptor] of originals){if(descriptor)Object.defineProperty(globalThis,key,descriptor);else delete globalThis[key];}});
  const {game}=zombieGameAt(siegeIndex,42),canvas=element(),ui=new ZombieInterface(game,canvas,{unlock(){},toggle(){return false;}});
  ui.update(0);
  const point=(x,y)=>({x:(x*TILE-ui.camera.x)*ui.camera.zoom,y:(y*TILE-ui.camera.y)*ui.camera.zoom});
  const event=(x,y,extra={})=>{const p=point(x+.5,y+.5);return {clientX:24+p.x/2,clientY:36+p.y/2,pointerId:1,button:0,preventDefault(){},...extra};};
  const clickAction=(action,value)=>{
    const button={dataset:{action,value},getAttribute:()=>null};
    ui.root.listeners.click({target:{closest:()=>button},detail:1});
  };
  return {game,ui,point,event,storage,clickAction};
}

test('zombie UI: camera hit-testing inverts rendering after zoom, pan and overview at CSS scale',t=>{
  const {ui,point}=interfaceFixture(t);
  for(const camera of [{x:160,y:235,zoom:1.65},{x:-384,y:0,zoom:.625},{x:0,y:0,zoom:1}]){
    Object.assign(ui.camera,camera);
    const p=point(28.5,27.5),css={clientX:24+p.x/2,clientY:36+p.y/2};
    assert.deepEqual(ui.tileAt(ui.canvasPoint(css)),{x:28,y:27});
  }
  ui.camera={x:40,y:180,zoom:1.25};
  const anchor={x:640,y:400},before=ui.worldAt(anchor);
  ui.zoomAt(anchor.x,anchor.y,1.2);
  assert.ok(Math.abs(ui.worldAt(anchor).x-before.x)<1e-9);
  assert.ok(Math.abs(ui.worldAt(anchor).y-before.y)<1e-9);
  ui.overview();
  assert.equal(ui.camera.zoom,VIEW.height/(64*TILE));
  assert.deepEqual(ui.tileAt(point(50.5,20.5)),{x:50,y:20});
});

test('zombie UI: preparation resource details and views preserve camera and soldier selection',t=>{
  const {game,ui}=interfaceFixture(t),camera={...ui.camera},id=game.state.zombie.archers[0].id;
  ui.selectedIds=new Set([id]);
  for(const view of ['economy','build']){
    ui.action('sideTab',view);
    assert.deepEqual(ui.camera,camera);
    assert.deepEqual([...ui.selectedIds],[id]);
    // Build shows no economy box: the build palette owns that space.
    if(view==='build')assert.equal(ui.economy.el.hidden,true);else assert.match(ui.economy.el.innerHTML,new RegExp(`data-side-view="${view}"`));
  }
  for(const [resource,text] of [['salvage',/1500 salvage/],['food',/Keep: 40\/60/],['population',/Civilians: 6.*Soldiers: 12/]]){
    ui.action('resource',resource);
    assert.equal(ui.economy.popover.hidden,false);
    assert.match(ui.economy.popover.innerHTML,text);
    assert.match(ui.el.resources.innerHTML,new RegExp(`data-value="${resource}"[^>]*aria-expanded="true"`));
    ui.action('resource',resource);
    assert.equal(ui.economy.popover.hidden,true);
  }
});

test('zombie UI: repeated recruitment adds soldiers to the reserve selection',t=>{
  const {game,ui}=interfaceFixture(t),api=game.api.zombie;
  game.state.zombie.archers.splice(0,2); // Make room under the level-one military cap.
  assert.match(ui.recruitButton('archer'),/Recruit Rifleman/);
  assert.match(ui.recruitButton('archer'),/Reliable rifle/);
  assert.match(ui.archerInfo(game.state.zombie.archers.slice(0,2),true,false),/2 riflemen/);
  assert.equal(api.recruitQuote('archer').ok,true);
  ui.action('recruit','archer');
  const first=[...ui.reserveSelection];
  assert.equal(first.length,1);
  ui.action('recruit','archer');
  assert.equal(ui.reserveSelection.size,2);
  assert.ok(ui.reserveSelection.has(first[0]));
  assert.ok([...ui.reserveSelection].every(id=>game.state.zombie.reserve.some(s=>s.id===id)));
  assert.equal(ui.sideTab,'garrison');
});

test('zombie UI: gate hover shows the live logistics route and access changes',t=>{
  const {game,ui,event}=interfaceFixture(t),api=game.api.zombie;
  assert.equal(api.placeLine('wall',25,36,37,36).ok,true);
  assert.equal(api.place('farm',31,41).ok,true);
  ui.select('gate');ui.pointerMove(event(31,36));ui.refresh();
  const result=api.logisticsPreview({type:'gate',x:31,y:36});
  assert.equal(result.ok,true);const before=result.before[0],after=result.after[0];
  assert.ok(after.steps<before.steps);assert.ok(after.factor>before.factor);
  assert.match(ui.el.info.innerHTML,/creates another entrance/i);
  assert.ok(ui.el.info.innerHTML.includes(`${before.steps} → ${after.steps}`));
  assert.ok(ui.el.info.innerHTML.includes(`${before.factor*100}% → ${after.factor*100}%`));
  ui.pointerMove(event(31,31));ui.refresh();assert.doesNotMatch(ui.el.info.innerHTML,/creates another entrance/i);
});

test('zombie UI: Economy jobs, logistics overlay and instant buildings use the public API',t=>{
  const {game,ui,event}=interfaceFixture(t),api=game.api.zombie;
  const farm=api.place('farm',27,35);assert.equal(farm.ok,true);ui.syncData(true);
  ui.action('sideTab','economy');
  ui.action('workers',`farm:${farm.building}:2`);
  assert.equal(api.workerCounts().farms[0].count,2);
  assert.equal(api.workerCounts().idle,4);
  assert.match(ui.economy.el.innerHTML,/Jobs · 4 idle/);
  assert.match(ui.economy.el.innerHTML,/Harvest forecast/);
  ui.action('economyOverlay','logistics');assert.equal(ui.economy.logisticsVisible,true);
  ui.action('sideTab','economy');ui.select('house');ui.pointerDown(event(35,31));ui.pointerUp(event(35,31));
  assert.equal(game.state.zombie.structures.filter(s=>s.type==='house').length,4);
  assert.doesNotMatch(ui.economy.el.innerHTML,/approve|construction:keep/i);
});

test('zombie UI: locked technology stays visible with its keep requirement; sieges unlock nothing and keep upgrades unlock',t=>{
  const {game,ui,event}=interfaceFixture(t),api=game.api.zombie;
  const button=key=>ui.el.palette.innerHTML.match(new RegExp(`<button [^>]*data-tool="${key}"[^>]*>.*?<\\/button>`))?.[0]??'';
  const lockedButton=key=>ui.el.palette.innerHTML.match(new RegExp(`<button [^>]*data-locked-tool="${key}"[^>]*>.*?<\\/button>`))?.[0]??'';
  assert.match(button('halfwall'),/low stone obstacles/,'basic defences are available at keep level 1');
  assert.match(button('ditch'),/trenches/i);
  assert.equal(button('highwall'),'');
  assert.match(lockedButton('highwall'),/disabled.*High Wall requires Keep Level 2 \(upgrade the keep\).*Keep 2/s);
  assert.match(lockedButton('charge'),/requires Keep Level 3/);
  assert.equal('unlocks' in ui.el,false,'no permanent unlocks panel');

  ui.select('wall');
  ui.select('highwall');
  assert.equal(ui.tool,'wall');
  assert.equal(ui.el.status.textContent,'Locked: High Wall requires Keep Level 2 (upgrade the keep)');
  ui.pointerDown(event(20,22));ui.pointerUp(event(20,22));
  assert.equal(game.state.zombie.structures[0].type,'wall');

  // Beat hordes 1 and 2: sieges unlock nothing; with salvage in hand the
  // horde report reminds the player that the keep upgrade is affordable.
  const z=game.state.zombie;game.state.salvage=5000;
  for(let horde=1;horde<=2;horde++){
    startSiege(ui);z.schedule=[];z.spawned=z.totalZombies;api.step(.1);ui.update(0);ui.refresh();ui.action('continue');ui.update(0);
  }
  assert.equal(game.state.siegeIndex,3);
  assert.match(ui.toast?.text??'',/Keep Level 2 upgrade affordable · select the keep · unlocks .*High Wall/);
  ui.refresh();
  assert.equal(button('highwall'),'','surviving hordes does not unlock high walls');
  assert.match(lockedButton('highwall'),/\(upgrade the keep\)/);

  game.state.salvage=5000;
  assert.equal(api.upgradeKeep().ok,true);
  assert.equal(z.keep.level,2,'the fixture builds instantly');
  ui.update(0);ui.refresh();
  assert.match(ui.toast?.text??'',/Keep Level 2 — Fortified Settlement complete · New: .*High Wall/);
  assert.match(button('highwall'),/High Wall|Concrete Wall/);
  ui.select('highwall');
  assert.equal(ui.tool,'highwall');
});

test('zombie UI: campaign completion opens Endless Mode and labels the saved run',t=>{
  const {game,ui}=interfaceFixture(t,10),api=game.api.zombie;
  startSiege(ui);
  const z=game.state.zombie;
  z.schedule=[];z.spawned=z.totalZombies;
  api.step(.1);ui.update(0);ui.refresh();
  assert.match(ui.el.modal.innerHTML,/Campaign complete/);
  assert.match(ui.el.modal.innerHTML,/Close · Endless Mode begins/);
  assert.equal(game.state.phase,'live');
  assert.equal(game.state.siegeIndex,11,'Endless begins before the report is dismissed');
  ui.action('continue');ui.update(0);
  assert.match(ui.el.resources.innerHTML,/Endless — Siege 11/);
  assert.equal(zombieSave.continueLabel(),'Continue · Endless — Siege 11');
});

test('zombie UI: live HUD preserves a build in progress, camera, alarm and pause controls when a horde arrives',t=>{
  const {game,ui}=interfaceFixture(t);
  const slot=ui.el['phase-actions'],camera={...ui.camera};
  assert.equal(ui.el.palette.hidden,false);
  assert.doesNotMatch(slot.innerHTML,/Start Siege|data-action="start"/);
  assert.match(slot.innerHTML,/Horde 1 in<\/span><strong data-prep-clock>5:00<\/strong>/);
  assert.match(slot.innerHTML,/data-action="pause" aria-pressed="false">Pause \[P\]/);
  assert.match(slot.innerHTML,/data-action="alarm"/);
  ui.select('wall');
  startSiege(ui);ui.update(0);
  assert.equal(game.state.phase,'live');
  assert.equal(game.state.zombie.horde.active,true);
  assert.equal(ui.tool,'wall');
  assert.equal(ui.el.palette.hidden,false);
  assert.deepEqual(ui.camera,camera);
  assert.match(slot.innerHTML,/Horde 1<\/span>/);
  assert.match(slot.innerHTML,/Pause \[P\]/);
  assert.match(slot.innerHTML,/class="speed active" data-action="speed" data-value="1" aria-pressed="true"/);
  ui.action('speed','4');
  assert.match(slot.innerHTML,/class="speed active" data-action="speed" data-value="4" aria-pressed="true"/);
  ui.action('pause');
  assert.match(slot.innerHTML,/Resume \[P\]/);
  assert.doesNotMatch(ui.el.actions.innerHTML,/data-action="(?:start|pause|speed)"/);
});

test('zombie UI: Move, Fall Back and stance keep selection, and Escape clears pending banners',t=>{
  const {game,ui,event}=interfaceFixture(t),api=game.api.zombie,banner=ui.el.pending;
  ui.seenHints.add('wall');ui.seenHints.add('soldier');
  const key=k=>ui.keydown({key:k,code:k,target:{tagName:'CANVAS'},preventDefault(){}});
  ui.select('wall');
  assert.equal(banner.hidden,false);
  assert.match(banner.textContent,/Steel Wall.*10 salvage per tile.*Esc cancels/);
  key('Escape');
  assert.equal(banner.hidden,true);
  assert.equal(banner.textContent,'');

  startSiege(ui);
  const [soldier]=game.state.zombie.archers;
  setInstantDeployment(game.state,false);
  ui.action('archer',soldier.id);
  key('e');
  assert.equal(banner.textContent,'Move · click a destination · Esc cancels');
  key('Escape');
  assert.equal(ui.movePending,false);
  assert.equal(banner.hidden,false);
  assert.equal(banner.textContent,'Post soldiers · click a position or drag along a walkway · Esc cancels');
  assert.deepEqual([...ui.selectedIds],[soldier.id]);

  let retreats=0;
  const fallBack=api.fallBack;
  api.fallBack=(...args)=>{retreats++;return fallBack(...args);};
  const from={x:soldier.x,y:soldier.y,layer:soldier.layer};
  key('e');ui.pointerDown(event(30,37));ui.pointerUp(event(30,37));
  assert.deepEqual({x:soldier.x,y:soldier.y,layer:soldier.layer},from,'issuing the order never teleports');
  assert.ok(soldier.route?.length,'the order plans a walking route');
  assert.equal(soldier.route.at(-1),37*64+30,'the route reaches the clicked ground destination');
  assert.equal(ui.movePending,false);
  assert.equal(banner.textContent,'Post soldiers · click a position or drag along a walkway · Esc cancels');
  assert.deepEqual([...ui.selectedIds],[soldier.id]);
  key('b');
  assert.equal(retreats,1);
  assert.deepEqual([...ui.selectedIds],[soldier.id]);
  key('h');
  assert.deepEqual([...ui.selectedIds],[soldier.id]);
  assert.match(ui.el.info.innerHTML,/data-value="hold" aria-pressed="true"/);
});

function commandClick(root,cmd,value,detail=1){
  root.listeners.click({target:{closest:()=>({dataset:{cmd,value}})},detail,stopPropagation(){}});
}

test('zombie UI: group roster describes the group, selects its soldiers and focuses on double-click or Z',t=>{
  const {game,ui}=interfaceFixture(t,4),api=ui.api,panel=ui.command;
  assert.match(panel.el['group-create'].innerHTML,/disabled aria-describedby="zombie-group-create-reason"/);
  assert.match(panel.el['group-create'].innerHTML,/Select soldiers to form a group/);
  const [a,b]=game.state.zombie.archers;
  const group=api.createGroup([a.id,b.id],'North watch');
  assert.equal(group.ok,true);
  assert.equal(api.addGroupFallback(group.id,31,31,1).ok,true);
  startSiege(ui);
  a.stance='hold';b.stance='distance';a.moraleState='routing';
  game.state.zombie.command.groups[group.id]={activeFallback:0};
  ui.refresh();
  const roster=panel.el.groups;
  assert.match(roster.innerHTML,/North watch<\/strong><span>2 soldiers<\/span><span>Mixed · Fallback A/);
  assert.match(roster.innerHTML,/⚠<\/span> Routing/);
  assert.match(roster.innerHTML,/aria-pressed="false"/);

  let focused;
  const focus=ui.focusUnits.bind(ui);
  ui.focusUnits=(ids=[...ui.selectedIds])=>{focused=ids;focus(ids);};
  ui.overview();
  const overview={...ui.camera};
  commandClick(roster,'selectGroup',String(group.id));
  assert.deepEqual([...ui.selectedIds],[a.id,b.id]);
  assert.match(roster.innerHTML,/aria-pressed="true"/);
  assert.match(ui.el.info.innerHTML,/2 soldiers/);
  assert.equal(focused,undefined);
  commandClick(roster,'selectGroup',String(group.id),2);
  assert.deepEqual(focused,[a.id,b.id]);
  assert.notDeepEqual(ui.camera,overview);
  focused=null;
  ui.keydown({key:'z',target:{tagName:'BUTTON'}});
  assert.deepEqual(focused,[a.id,b.id]);
});

test('zombie UI: conditional cards show enabled priority and the editor changes only the current step fields',t=>{
  const {game,ui}=interfaceFixture(t,3),api=ui.api,panel=ui.command;
  const [soldier]=game.state.zombie.archers;
  const group=api.createGroup([soldier.id],'North watch');
  assert.equal(group.ok,true);
  assert.equal(api.addOrder(group.id,{cond:{type:'wallMounted',x:29,y:31,name:'North wall'},action:{type:'fallbackTo',letter:'A'},enabled:true}).ok,true);
  assert.equal(api.addOrder(group.id,{cond:{type:'zoneEntered',zone:'north',count:2},action:{type:'stance',stance:'hold'},enabled:true}).ok,true);
  const orders=()=>api.groups().find(g=>g.id===group.id).orders;
  const [retreat,hold]=orders();
  commandClick(panel.el.groups,'selectGroup',String(group.id),0);
  assert.equal(panel.el.content.hidden,true);
  commandClick(panel.el.command,'toggle');
  assert.equal(panel.el.content.hidden,false);
  assert.match(panel.el.tabs.innerHTML,/Orders.*Fallbacks.*Zones.*Alarms/);
  const cards=()=>panel.el.body.innerHTML.match(/<li class="zombie-order-card.*?<\/li>/gs);
  assert.match(cards()[0],/Priority 1 · <b>Top<\/b>/);
  assert.match(cards()[0],/<b>IF<\/b> Zombies mount North wall/);
  assert.match(cards()[0],/<b>THEN<\/b> Retreat to Fallback A/);
  commandClick(panel.el.command,'orderUp',String(hold.id));
  assert.deepEqual(orders().map(o=>o.id),[hold.id,retreat.id]);
  commandClick(panel.el.command,'orderDown',String(hold.id));
  assert.deepEqual(orders().map(o=>o.id),[retreat.id,hold.id]);
  commandClick(panel.el.command,'orderToggle',String(retreat.id));
  assert.match(cards()[0],/zombie-order-card inactive/);
  assert.doesNotMatch(cards()[0],/<b>Top<\/b>/);
  assert.match(cards()[1],/Priority 2 · <b>Top<\/b>/);

  startSiege(ui);ui.action('pause');
  commandClick(panel.el.command,'editOrder',String(hold.id));
  assert.equal(api.pauseState().manual,true);
  assert.equal(panel.el.editor.hidden,false);
  assert.match(panel.el['condition-fields'].innerHTML,/cond.zone.*cond.count/s);
  assert.doesNotMatch(panel.el['condition-fields'].innerHTML,/pickAnchor/);
  assert.match(panel.el['condition-fields'].innerHTML,/cond.kind/,'target priority is a basic command');
  assert.match(panel.el['condition-type'].innerHTML,/fireIn"\s+disabled>.*Keep 4/);
  const condition=panel.el['condition-type'];
  const selector={tagName:'SELECT',dataset:{field:'condType'},value:'wallMounted'};
  document.activeElement=selector;
  panel.el.editor.contains=condition.contains=node=>node===selector;
  const unchanged=condition.innerHTML;
  panel.el.command.listeners.change({target:{closest:()=>selector}});
  assert.equal(condition.innerHTML,unchanged);
  assert.equal(document.activeElement,selector);
  assert.match(panel.el['condition-fields'].innerHTML,/pickAnchor/);
  assert.doesNotMatch(panel.el['condition-fields'].innerHTML,/cond.zone|cond.count/);
  document.activeElement=null;
  panel.field('actionType','toKeep');
  assert.equal(panel.el['action-fields'].innerHTML,'');
});

test('zombie UI: a paused wall pick highlights, fills the draft and cancels without saving',t=>{
  const {game,ui,event}=interfaceFixture(t,3),api=ui.api,panel=ui.command;
  const [soldier]=game.state.zombie.archers;
  assert.equal(api.place('wall',29,31).ok,true);
  assert.equal(api.place('wall',29,32).ok,true);
  const group=api.createGroup([soldier.id],'North watch');
  const added=api.addOrder(group.id,{cond:{type:'wallMounted',x:29,y:31,name:'North wall'},action:{type:'toKeep'},enabled:true});
  assert.equal(added.ok,true);
  const order=()=>api.groups().find(g=>g.id===group.id).orders[0];
  const original=structuredClone(order());
  const cmd=(name,value)=>commandClick(panel.el.command,name,value);
  const key=(k,tagName='CANVAS')=>ui.keydown({key:k,code:k,target:{tagName},preventDefault(){}});
  const click=(x,y)=>{const e=event(x,y);ui.pointerDown(e);ui.pointerUp(e);};
  const select=()=>commandClick(panel.el.groups,'selectGroup',String(group.id),0);
  const pick=()=>{cmd('editOrder',String(original.id));cmd('pickAnchor');};
  startSiege(ui);ui.action('pause');select();key('o');pick();
  assert.match(ui.el.pending.textContent,/^Pick a wall for this condition · Esc cancels/);
  const {renderer,context,calls}=zombieRenderProbe();
  renderer.commandOverlay(context,ui);
  for(const y of [31,32])assert.ok(calls.some(c=>c.method==='strokeRect'&&c.args[0]===29*TILE+1&&c.args[1]===y*TILE+1));
  click(28,32);
  assert.equal(panel.picking,true,'open ground leaves the pick pending');

  ui.pointerDown(event(29,32,{button:1}));ui.pointerMove(event(29,31));ui.pointerUp(event(29,31,{button:1}));
  key('=');
  const first=event(29,32),second=event(29,31,{pointerId:2});
  ui.pointerDown(first);ui.pointerDown(second);ui.pointerUp(second);ui.pointerUp(first);
  assert.equal(panel.picking,true,'pan and zoom leave the pick pending');

  click(29,32);
  assert.equal(panel.picking,false);
  assert.equal(panel.draft.cond.y,32);
  assert.match(panel.el['condition-fields'].innerHTML,/Watching Wall 29,32/);
  assert.deepEqual(order(),original);
  cmd('saveOrder');
  assert.equal(order().cond.y,32);
  assert.equal(panel.el.editor.hidden,true);
  const saved=structuredClone(order());

  for(const cancel of [
    ()=>key('Escape','SELECT'),
    ()=>ui.pointerDown(event(29,31,{button:2})),
    ()=>cmd('toggle'),
    ()=>{ui.selectedIds.clear();ui.refresh();},
  ]){
    if(!panel.open)cmd('toggle');
    select();pick();cancel();
    assert.equal(panel.picking,false);
    assert.doesNotMatch(ui.el.pending.textContent,/Pick a wall/);
    assert.deepEqual(order(),saved);
  }
});

test('zombie UI: a battlefield alert focuses and selects its target',t=>{
  const {game,ui,clickAction}=interfaceFixture(t),z=game.state.zombie;
  place({api:ui.api,z},'wall',30,40);
  place({api:ui.api,z},'wall',32,40);
  const gate=place({api:ui.api,z},'gate',31,40);
  startSiege(ui);
  gate._gateStress=gate._gatePressure=30;gate.hp=1;
  ui.action('overview');ui.refresh();
  assert.equal(ui.el.alerts.hidden,false);
  assert.match(ui.el.alerts.innerHTML,/critical · New.*Gate \(South\): breach imminent/);
  clickAction('alert',`gate:${gate.id}`);
  assert.equal(ui.camera.zoom,1.5);
  assert.equal(ui.camera.x,(gate.x+.5)*TILE-VIEW.width/3);
  assert.equal(ui.camera.y,(gate.y+.5)*TILE-VIEW.height/3);
  assert.equal(ui.selectedStructureId,gate.id);
  assert.match(ui.el.info.innerHTML,/Gate · South/);

  z.keep.hp=1;ui.camera.zoom=2;ui.refresh();
  clickAction('alert','keep-health');
  assert.equal(ui.camera.zoom,2);
  assert.equal(ui.keepSelected,true);
  assert.match(ui.el.info.innerHTML,/Keep health below 35%/);
});

test('zombie UI: gate mode buttons call the gate API and Detonate sits in a danger area',t=>{
  const {game,ui,clickAction}=interfaceFixture(t,7),api=ui.api,z=game.state.zombie;
  place({api,z},'wall',30,40);
  place({api,z},'wall',32,40);
  const gate=place({api,z},'gate',31,40);
  const charge=place({api,z},'charge',22,22);
  ui.selectedStructureId=gate.id;
  const modes=[],setMode=api.setGateMode;
  api.setGateMode=(...args)=>{modes.push(args);return setMode(...args);};
  for(const [mode,label] of [['open','Hold Open'],['locked','Locked'],['auto','Automatic']]){
    ui.refresh();
    assert.match(ui.el.info.innerHTML,new RegExp(`data-action="gateMode" data-value="${mode}"[^>]*>${label}</button>`));
    clickAction('gateMode',mode);
    assert.equal(gate.mode,mode);
  }
  assert.deepEqual(modes,[[gate.id,'open'],[gate.id,'locked'],[gate.id,'auto']]);
  startSiege(ui);ui.selectedStructureId=charge.id;ui.refresh();
  assert.match(ui.el.info.innerHTML,/<div class="zombie-danger-zone"><button class="danger" data-action="detonate">Detonate now \[X\]/);
});

test('zombie UI: the renderer shows valid drag cost and the banner shows placement and post refusals',t=>{
  const {game,ui,event}=interfaceFixture(t),z=game.state.zombie;
  place({api:ui.api,z},'wall',20,22);
  place({api:ui.api,z},'wall',21,22);
  ui.select('wall');
  assert.match(ui.el.info.innerHTML,/10 salvage per tile.*1480 salvage available/);
  ui.pointerDown(event(20,22));ui.pointerMove(event(27,22));
  const {renderer,context,calls}=zombieRenderProbe();
  renderer.state=game.state;
  renderer.preview(context,ui);
  assert.equal(ui.previewCells.filter(cell=>!cell.ok).length,2);
  assert.match(calls.filter(c=>c.method==='fillText').map(c=>c.args[0]).join(' '),/60 salvage/);

  ui.pointerMove(event(21,22));
  const reason=ui.api.previewLine('wall',20,22,21,22).reason;
  ui.pointerUp(event(21,22));
  assert.ok(ui.el.pending.textContent.includes(reason));
  ui.bannerFailure.until=0;ui.refresh();
  assert.equal(ui.el.pending.textContent.includes(reason),false);
  const [soldier]=z.archers;
  ui.action('archer',soldier.id);
  const postReason=ui.api.previewPost(soldier.id,20,22,1).reason;
  ui.pointerDown(event(20,22));ui.pointerUp(event(20,22));
  assert.ok(postReason);
  assert.ok(ui.el.pending.textContent.includes(postReason));
});

test('zombie UI: the first wall hint follows the action banner and is remembered across interfaces',t=>{
  const {game,ui,storage}=interfaceFixture(t);
  const hint='Drag to build a wall line and leave a route to the keep.';
  ui.select('wall');
  assert.ok(ui.el.pending.textContent.endsWith(`Esc cancels · ${hint}`));
  assert.deepEqual(JSON.parse(storage.get('zombie-hints')),['wall']);
  assert.equal(ui.api.saveZombie().includes('zombie-hints'),false);
  ui.cancel();assert.equal(ui.el.pending.hidden,true);
  ui.select('wall');assert.equal(ui.el.pending.textContent.includes(hint),false);
  const reopened=new ZombieInterface(game,ui.canvas);
  reopened.update(0);reopened.select('wall');
  assert.ok(reopened.el.pending.textContent.endsWith('Esc cancels'));
});

test('zombie UI: drag previews, partial invalid tiles, refunds and autosave use public commands',t=>{
  const {game,ui,event}=interfaceFixture(t),api=game.api.zombie;
  ui.select('wall');ui.pointerDown(event(20,22));ui.pointerMove(event(23,24));
  assert.equal(ui.previewCells.length,6);assert.equal(ui.lineCost,60);
  assert.equal(game.state.salvage,1500,'preview cannot charge');
  ui.pointerUp(event(23,24));
  assert.equal(game.state.zombie.structures.length,6);assert.equal(game.state.salvage,1440);
  assert.equal(zombieSave.valid(),true);
  const saved=createGame({stage:'zombie'});assert.equal(saved.api.zombie.loadZombie(zombieSave.load()).ok,true);
  assert.equal(saved.state.zombie.structures.length,6);
  ui.hover={x:20,y:22};ui.preview();assert.equal(ui.previewCells[0].ok,false);
  ui.select('demolish');ui.preview();assert.match(ui.statusText(),/refund 7 salvage/);
  ui.pointerDown(event(20,22));ui.pointerUp(event(20,22));assert.equal(game.state.salvage,1447);
  let coverageCalls=0;const coverage=api.coverage;api.coverage=()=>{coverageCalls++;return coverage();};
  ui.syncData(true);const cached=ui.coverageData;
  for(let i=0;i<30;i++)ui.update(1/60);
  assert.equal(coverageCalls,1);assert.equal(ui.coverageData,cached,'steady preparation reuses the overlay');
});

test('zombie UI: elevated posts, shift selection, refused battle orders, detonation and speed',t=>{
  const {game,ui,point}=interfaceFixture(t,6),api=game.api.zombie;
  for(const [type,x,y] of [['stairs',29,31],['wall',28,31],['connector',27,31],['wall',20,20]]){if(type==='stairs')assert.equal(api.place('wall',x,y).ok,true);assert.equal(api.place(type,x,y).ok,true);}
  ui.syncData(true);
  const archer=game.state.zombie.archers[0];
  ui.action('archer',archer.id);ui.inspect(point(28.5,31.5));
  assert.equal(archer.layer,1);assert.equal(archer.x,28.5);
  assert.equal(ui.selectedIds.size,1,'a successful post keeps the selection');ui.action('archer',archer.id);
  ui.inspect(point(27.5,31.5));assert.equal(archer.x,27.5,'a selected archer can post onto a connector');
  startSiege(ui);assert.equal(game.state.phase,'live');
  ui.action('archer',archer.id);
  const other=game.state.zombie.archers[1];
  const p=point(other.x,other.y);p.y-=2*ui.camera.zoom;ui.inspect(p,true);
  assert.equal(ui.selectedIds.size,2);
  ui.action('move');ui.inspect(point(20.5,20.5));
  assert.match(ui.toast.text,/No route|Cannot reach|No staircase/);assert.equal(ui.selectedIds.size,2);
  assert.equal(archer.route,null,'a refused atomic order leaves existing routes alone');
  ui.movePending=false;ui.selectedIds.clear();
  ui.inspect(point(27.5,31.5));
  // The archer is also on this connector: selecting another spot on the joint
  // targets the piece without hitting the elevated defender above it.
  if(!ui.selectedConnectorId)ui.inspect(point(27.95,31.95));
  assert.equal(ui.selectedConnectorId,game.state.zombie.structures.find(s=>s.type==='connector').id);
  ui.action('detonate');const connector=game.state.zombie.structures.find(s=>s.type==='connector');
  assert.equal(connector.fuse,1);api.step(1.1);assert.equal(connector.rubble,true);
  ui.action('pause');assert.equal(api.pauseState().manual,true);ui.action('speed','4');assert.equal(game.state.speed,4);
});

test('zombie UI: a free wall top beside a posted archer takes the next one, with its route previewed',t=>{
  const {game,ui,event}=interfaceFixture(t),api=game.api.zombie,archers=game.state.zombie.archers;
  api.placeLine('wall',24,26,24,33);api.place('stairs',24,30,{dir:'e'});ui.syncData(true);
  const click=(x,y,extra)=>{const e=event(x,y,extra);ui.pointerMove(e);ui.pointerDown(e);ui.pointerUp(e);};
  // A figure is drawn half a tile north of its tile: going north, each press
  // at the centre of a free wall top lands on the previous, larger archer.
  for(const zoom of [2,1,.7]){
    ui.camera.zoom=zoom;ui.centerOn({x:28,y:30});
    archers.forEach((a,i)=>{assert.equal(api.post(a.id,40+i,45).ok,true);});
    for(let i=0;i<8;i++){
      ui.action('archer',archers[i].id);ui.pointerMove(event(24,33-i));
      assert.equal(ui.previewCells[0].ok,true);assert.ok(ui.accessPlan.path.length>1);assert.deepEqual(ui.accessPlan.stairs,[game.state.zombie.structures.find(s=>s.type==='stairs').id]);
      assert.match(ui.statusText(),/Battlement, height 2 · reached from the keep by 1 staircase/);
      click(24,33-i);assert.equal(archers[i].layer,1,`archer ${i} at zoom ${zoom}`);assert.equal(Math.floor(archers[i].y),33-i);assert.equal(ui.selectedIds.size,1);
    }
  }
  // Shift-click in the roster gathers a group; an unreachable wall refuses it whole.
  ui.action('archer',archers[8].id);ui.action('archer',archers[9].id,true);assert.equal(ui.selectedIds.size,2);
  api.placeLine('wall',20,40,23,40);ui.pointerMove(event(21,40));
  assert.ok(ui.previewCells.every(c=>!c.ok));assert.match(ui.statusText(),/No staircase connects this wall/);
  click(21,40);assert.equal(ui.selectedIds.size,2,'a refusal keeps the selection');assert.equal(archers[8].layer,0);
  ui.pointerDown(event(21,40,{button:2}));ui.cancel();assert.equal(ui.selectedIds.size,0);
  assert.doesNotMatch(ui.statusText(),/No staircase|will stand/,'a cancelled plan leaves no text behind');
});

test('zombie UI: the stair tool faces the keep until R turns it, and warns about isolated entrances',t=>{
  const {game,ui,event}=interfaceFixture(t),api=game.api.zombie,key=k=>ui.keydown({key:k,code:'',target:{tagName:'CANVAS'},preventDefault(){}});
  game.state.salvage=5000;for(const l of [[26,26,36,26],[36,27,36,38],[35,38,26,38],[26,37,26,27]])api.placeLine('wall',...l);
  ui.select('stairs');
  for(const [x,y,dir] of [[30,38,'n'],[30,26,'s'],[26,32,'e'],[36,32,'w']]){ui.pointerMove(event(x,y));assert.equal(ui.stairDir,dir);assert.equal(ui.previewCells[0].access.status,'connected');}
  key('r');assert.equal(ui.stairDir,'n');assert.equal(ui.previewCells[0].ok,false,'into the next wall');
  key('r');assert.equal(ui.stairDir,'e');assert.equal(ui.previewCells[0].access.status,'isolated');assert.match(ui.statusText(),/Stair entrance: East — isolated from keep · 5 salvage/);
  ui.pointerDown(event(36,32));ui.pointerUp(event(36,32));
  const s=game.state.zombie.structures.find(s=>s.type==='stairs');assert.equal(s.dir,'e','a deliberate outpost is allowed');
  assert.ok(ui.cutStairs.has(s.id));assert.match(ui.toast.text,/isolated from keep/);
  key('Escape');ui.selectedStructureId=s.id;ui.refresh();assert.match(ui.structureInfo(s),/East — isolated from keep/);
  key('r');assert.equal(s.dir,'w');assert.equal(ui.cutStairs.size,0);assert.equal(ui.selectedStair.connected,true);
});

test('zombie UI: box selection spans heights; a drag deploys a group; a battle click moves it, spread out',t=>{
  const {game,ui,event}=interfaceFixture(t),api=game.api.zombie,z=()=>game.state.zombie;
  api.place('wall',19,20);api.place('stairs',19,20);for(let x=20;x<=26;x++)api.place('wall',x,20);
  const [a,b,c,d,e,f]=z().archers;
  api.post(a.id,22,20,1);api.post(b.id,24,20,1);api.post(c.id,22,23);api.post(d.id,24,23);api.post(e.id,40,40);api.post(f.id,31,31,1);
  ui.syncData(true);
  // One click selects, Shift-click adds.
  ui.pointerDown(event(22,23));ui.pointerUp(event(22,23));assert.deepEqual([...ui.selectedIds],[c.id]);
  ui.pointerDown(event(24,23,{shiftKey:true}));ui.pointerUp(event(24,23,{shiftKey:true}));assert.deepEqual([...ui.selectedIds].sort((p,q)=>p-q),[c.id,d.id]);
  // A box over the wall and the ground below picks wall-top and ground archers alike.
  ui.pointerDown(event(21,19));ui.pointerMove(event(25,24));assert.ok(ui.box);ui.pointerUp(event(25,24));
  assert.deepEqual([...ui.selectedIds].sort((p,q)=>p-q),[a.id,b.id,c.id,d.id].sort((p,q)=>p-q));
  assert.match(ui.toast.text,/4 riflemen selected/);
  // A raised start automatically lays the selected soldiers along the wall.
  ui.selectedIds=new Set([a.id,b.id,c.id,d.id]);
  ui.pointerDown(event(20,20));ui.pointerMove(event(26,20));
  assert.equal(ui.previewCells.filter(p=>p.ok).length,4,'preview shows four positions');
  assert.equal(c.layer,0,'preview moves nobody');
  ui.pointerUp(event(26,20));
  assert.ok([a,b,c,d].every(u=>u.layer===1&&u.y===20.5));assert.equal(new Set([a,b,c,d].map(u=>u.x)).size,4);
  // Battle: box-select the four, then Move to the ground below; they spread out and walk.
  startSiege(ui);assert.equal(game.state.phase,'live');
  setInstantDeployment(game.state,false);
  // A distant, motionless zombie keeps the siege running.
  game.state.zombie.zombies.push({id:9999,x:1.5,y:1.5,layer:0,hp:1e9,maxHp:1e9,speed:0,neutralised:false,noRouteSeconds:0,idleSeconds:0,climb:null});
  game.state.zombie.totalZombies=game.state.zombie.spawned=game.state.zombie.zombies.length;game.state.zombie.schedule=[];
  ui.pointerDown(event(19,19));ui.pointerMove(event(27,21));ui.pointerUp(event(27,21));
  assert.equal(ui.selectedIds.size,4);
  ui.action('move');assert.equal(ui.movePending,true);
  ui.hover={x:23,y:26};ui.preview();assert.equal(ui.previewCells.filter(p=>p.ok).length,4,'destination preview');
  ui.pointerDown(event(23,26));ui.pointerUp(event(23,26));
  assert.equal(ui.movePending,false);assert.ok([a,b,c,d].every(u=>u.route?.length),'every archer has a route');
  assert.equal(new Set([a,b,c,d].map(u=>u.route.at(-1))).size,4,'distinct destinations');
  assert.equal(ui.orderMarks.cells.length,4);
  api.step(.1);assert.ok([a,b,c,d].every(u=>u.y<21.5),'nobody teleports');
  // Move, stance and Rally all preserve the selected group.
  assert.equal(ui.selectedIds.size,4,'a successful order keeps the selection');
  ui.action('stance','distance');assert.ok([a,b,c,d].every(u=>u.stance==='distance'));assert.equal(ui.selectedIds.size,4);
  ui.action('rally');assert.ok([a,b,c,d].every(u=>u.rallyReady>game.state.time));
});

test('zombie UI: right-click and Escape cancel only the unfinished action; panning is middle or Space drag',t=>{
  const {game,ui,event}=interfaceFixture(t,7),api=game.api.zombie;
  const snapshot=()=>JSON.stringify({salvage:game.state.salvage,structures:game.state.zombie.structures,archers:game.state.zombie.archers.map(a=>[a.x,a.y,a.layer,a.route])});
  // Cancel a wall drag: nothing is built or charged, the preview disappears.
  ui.select('wall');ui.pointerDown(event(20,22));ui.pointerMove(event(24,22));
  assert.equal(ui.previewCells.length,5);const before=snapshot();
  ui.pointerDown(event(24,22,{button:2,pointerId:2}));
  assert.equal(ui.drag,null);assert.equal(ui.previewCells.length,0);
  ui.pointerUp(event(24,22));assert.equal(snapshot(),before,'releasing the left button afterwards builds nothing');
  assert.equal(ui.tool,'wall','the tool stays for the next stroke');
  ui.pointerDown(event(24,22,{button:2}));assert.equal(ui.tool,'select','a second right-click leaves the tool');
  // A gate and a bridge stroke are cancelled the same way.
  for(const x of [20,22])api.place('wall',x,25);api.place('wall',26,25);
  for(const tool of ['gate','bridge']){ui.select(tool);ui.pointerDown(event(21,25));ui.pointerMove(event(25,25));ui.pointerDown(event(25,25,{button:2}));ui.pointerUp(event(25,25));}
  assert.equal(game.state.zombie.structures.length,3,'no gate or bridge was placed');
  // Demolish tool armed: right-click demolishes nothing.
  ui.select('demolish');ui.hover={x:20,y:25};ui.preview();const armed=snapshot();
  ui.pointerDown(event(20,25,{button:2}));ui.pointerUp(event(20,25,{button:2}));assert.equal(snapshot(),armed);assert.equal(ui.tool,'select');
  // Group deployment drag cancelled.
  const [a,b]=game.state.zombie.archers;ui.selectedIds=new Set([a.id,b.id]);
  ui.pointerDown(event(30,40));ui.pointerMove(event(34,40));const deploy=snapshot();
  ui.pointerDown(event(34,40,{button:2}));ui.pointerUp(event(34,40));assert.equal(snapshot(),deploy);assert.equal(ui.deploy,null);
  // Battle: a pending move is cancelled first, then the selection.
  startSiege(ui);ui.selectedIds=new Set([a.id,b.id]);ui.action('move');
  const battle=snapshot();
  ui.pointerDown(event(30,40,{button:2}));assert.equal(ui.movePending,false);assert.equal(ui.selectedIds.size,2);
  ui.pointerDown(event(30,40,{button:2}));assert.equal(ui.selectedIds.size,0);
  assert.equal(snapshot(),battle,'no archer moved');
  // Escape does exactly the same.
  ui.selectedIds=new Set([a.id]);ui.action('move');
  const key=k=>ui.keydown({key:k,code:k,target:{tagName:'CANVAS'},preventDefault(){}});
  key('Escape');assert.equal(ui.movePending,false);assert.equal(ui.selectedIds.size,1);
  key('Escape');assert.equal(ui.selectedIds.size,0);
  // Camera: right-drag never pans; middle-drag and Space+left-drag do.
  const cam=()=>({...ui.camera});ui.camera={x:200,y:200,zoom:1};
  let c0=cam();ui.pointerDown(event(30,30,{button:2}));ui.pointerMove(event(34,34,{button:2}));ui.pointerUp(event(34,34,{button:2}));assert.deepEqual(cam(),c0);
  ui.pointerDown(event(30,30,{button:1}));ui.pointerMove(event(34,34));ui.pointerUp(event(34,34,{button:1}));assert.notDeepEqual(cam(),c0);
  c0=cam();ui.keydown({key:' ',code:'Space',target:{tagName:'CANVAS'},preventDefault(){}});
  ui.pointerDown(event(30,30));ui.pointerMove(event(26,26));ui.pointerUp(event(26,26));ui.keyup?.({code:'Space'});
  assert.notDeepEqual(cam(),c0);assert.equal(ui.selectedIds.size,0,'a Space-drag pans instead of box-selecting');
});

test('zombie renderer: 600 figures are batched into five paths and leave observations unchanged',()=>{
  const calls={beginPath:0,fill:0,stroke:0};
  const context=new Proxy({}, {get(target,key){if(key in target)return target[key];return (...args)=>{if(key in calls)calls[key]++;};},set(target,key,value){target[key]=value;return true;}});
  const units=Array.from({length:600},(_,i)=>({id:i+1,x:2+i%60,y:2+Math.floor(i/60),layer:0,hp:22}));
  units[0].climb={from:130,to:4096+131,remaining:.75,total:1.5};
  const before=structuredClone(units),renderer=Object.create(ZombieRenderer.prototype);renderer.time=1;renderer.nav=graph(createGame({stage:'zombie'}).state);
  renderer.zombies(context,units);
  assert.equal(calls.beginPath,5);assert.equal(calls.fill,4);assert.equal(calls.stroke,4);
  assert.deepEqual(units,before);
});

test('zombie UI: Set Fallback keeps the selection; posting keeps its Shift behavior; lost fallbacks are reported',t=>{
  const {game,ui,event}=interfaceFixture(t,7),api=game.api.zombie,z=()=>game.state.zombie;
  api.place('wall',19,20);api.place('stairs',19,20);for(let x=20;x<=26;x++)api.place('wall',x,20);
  api.place('wall',19,26);api.place('stairs',19,26);for(let x=20;x<=23;x++)api.place('wall',x,26);for(let x=27;x<=29;x++)api.place('wall',x,26);
  assert.equal(api.placeBridge(23,26,27,26,'drawbridge').ok,true);
  const [a,b,c]=z().archers;ui.syncData(true);
  // Preparation posting still accepts Shift to keep the selection.
  ui.selectedIds=new Set([a.id]);ui.pointerDown(event(30,40,{shiftKey:true}));ui.pointerUp(event(30,40,{shiftKey:true}));
  assert.equal(a.x,30.5);assert.deepEqual([...ui.selectedIds],[a.id],'Shift keeps it');
  ui.pointerDown(event(31,40));ui.pointerUp(event(31,40));assert.equal(a.x,31.5);assert.equal(ui.selectedIds.size,1,'selection persists');
  assert.ok(ui.orderMarks?.cells.length,'the destination is still marked');
  // An invalid order keeps the selection and explains.
  ui.selectedIds=new Set([a.id]);ui.pointerDown(event(31,31));ui.pointerUp(event(31,31));
  ui.selectedIds=new Set([a.id]);ui.pointerDown(event(10,12));ui.pointerUp(event(10,12));
  assert.deepEqual([...ui.selectedIds],[a.id]);assert.ok(ui.toast.text);
  // Stance keeps the selection; Set Fallback (F) then a drag along the wall assigns three spread positions.
  ui.selectedIds=new Set([a.id,b.id,c.id]);ui.action('stance','distance');assert.equal(ui.selectedIds.size,3);
  const key=k=>ui.keydown({key:k,code:k,target:{tagName:'CANVAS'},preventDefault(){}});
  key('f');assert.equal(ui.fallbackPending,true);
  ui.pointerDown(event(21,20));ui.pointerMove(event(25,20));
  assert.equal(ui.previewCells.filter(p=>p.ok&&p.fallback).length,3,'preview');assert.ok([a,b,c].every(u=>!u.fallback));
  ui.pointerUp(event(25,20));
  assert.ok([a,b,c].every(u=>u.fallback?.layer===1&&u.fallback.y===20.5));assert.equal(new Set([a,b,c].map(u=>u.fallback.x)).size,3);
  assert.deepEqual([...ui.selectedIds],[a.id,b.id,c.id]);assert.equal(ui.fallbackPending,false);assert.equal(ui.orderMarks.kind,'fallback');
  // Right-click and Escape cancel a pending Set Fallback without assigning anything.
  ui.selectedIds=new Set([a.id]);key('f');ui.pointerDown(event(22,20,{button:2}));assert.equal(ui.fallbackPending,false);assert.equal(ui.selectedIds.size,1);
  key('f');key('Escape');assert.equal(ui.fallbackPending,false);assert.equal(a.fallback.x!==undefined,true);
  // Selecting the archers shows their fallbacks; demolishing one's wall is reported.
  ui.selectedIds=new Set([a.id,b.id,c.id]);ui.refresh();assert.equal(ui.selectedFallbacks.length,3);
  ui.selectedIds.clear();ui.select('demolish');const lost=Math.floor(a.fallback.x);
  ui.pointerDown(event(lost,20));ui.pointerUp(event(lost,20));
  assert.match(ui.toast.text,/fallback position.* lost or cut off/);
  // A plain click selects the drawbridge; G begins its timed live raising.
  ui.select('select');ui.pointerDown(event(25,26));ui.pointerUp(event(25,26));
  assert.equal(z().structures.find(s=>s.id===ui.selectedStructureId)?.type,'drawbridge');
  key('g');
  for(let i=0;i<100&&!z().structures.filter(s=>s.type==='drawbridge').every(s=>s.raised);i++)api.step(.1);
  assert.ok(z().structures.filter(s=>s.type==='drawbridge').every(s=>s.raised));
});

// These probes inspect drawing commands and read-only geometry, not native
// canvas output, aesthetics or browser performance.
import { soldierGeometry, unitPosition, SOLDIER_SCALE } from '../src/render/zombie-renderer.js';

function zombieRenderProbe(){
  const calls=[];
  const context=new Proxy({}, {
    get(target,key){
      if(key in target)return target[key];
      return (...args)=>{calls.push({method:key,args,fillStyle:target.fillStyle,strokeStyle:target.strokeStyle,globalAlpha:target.globalAlpha});if(key==='measureText')return {width:String(args[0]).length*7};};
    },
    set(target,key,value){target[key]=value;return true;},
  });
  const renderer=Object.create(ZombieRenderer.prototype);
  renderer.time=0;renderer.canvas={getBoundingClientRect:()=>({width:1280})};
  return {renderer,context,calls};
}

test('zombie renderer: every weapon ring uses its own world-space range on both layers at every zoom',()=>{
  const {renderer,context,calls}=zombieRenderProbe();
  const ranges={archer:[7,9],sniper:[12,14],flamer:[3.5,3.5]};
  for(const [kind,layers] of Object.entries(ranges))for(const layer of [0,1]){
    const a={id:1,kind,hp:40,x:24.25,y:20.75,layer},state={zombie:{archers:[a]}};
    const before=structuredClone(state);
    for(const zoom of [.6,1,2]){
      calls.length=0;context.setTransform(zoom,0,0,zoom,-100*zoom,-200*zoom);
      renderer.selectedRanges(context,state,{selectedIds:new Set([a.id]),camera:{x:100,y:200,zoom}});
      assert.deepEqual(calls.find(c=>c.method==='setTransform').args,[zoom,0,0,zoom,-100*zoom,-200*zoom]);
      assert.deepEqual(calls.filter(c=>c.method==='arc').map(c=>c.args),[[a.x*TILE,a.y*TILE,layers[layer]*TILE,0,Math.PI*2]],`${kind}, layer ${layer}, zoom ${zoom}`);
      assert.equal(calls.filter(c=>c.method==='stroke').length,2,'the readable two-stroke single ring is preserved');
      assert.ok(calls.filter(c=>c.method==='stroke').every(c=>c.globalAlpha===1));
    }
    assert.deepEqual(state,before,'range presentation leaves the soldier unchanged');
  }
});

test('zombie renderer: mixed selections retain each soldier position, kind colour and fade without vanishing',()=>{
  const {renderer,context,calls}=zombieRenderProbe();
  const units=['archer','sniper','flamer'].map((kind,i)=>({id:i+1,kind,hp:40,x:20.25+i,y:21.75+i,layer:i%2}));
  const draw=archers=>{
    calls.length=0;renderer.selectedRanges(context,{zombie:{archers}},{selectedIds:new Set(archers.map(a=>a.id))});
    return calls.filter(c=>c.method==='stroke');
  };
  const mixed=draw(units);
  assert.deepEqual(calls.filter(c=>c.method==='arc').map(c=>c.args.slice(0,3)),[[405,435,140],[425,455,280],[445,475,70]]);
  assert.equal(new Set(mixed.filter((c,i)=>i%2===1).map(c=>c.strokeStyle)).size,3,'weapon kinds have distinct restrained accents');
  assert.ok(mixed.every(c=>c.globalAlpha<1&&c.globalAlpha>.5),'a small mixed selection is slightly fainter');
  const large=draw(Array.from({length:30},(_,i)=>({...units[i%3],id:i+1})));
  assert.equal(large.length,60,'all selected soldiers still have their own rings');
  assert.ok(large.every(c=>c.globalAlpha<mixed[0].globalAlpha&&c.globalAlpha>=.35),'a full garrison is fainter still, never invisible');
});

test('zombie renderer: a flamer cone needs a real aim and an active burst or its cooldown',()=>{
  const {renderer,context,calls}=zombieRenderProbe();
  const a={id:1,kind:'flamer',hp:50,x:20.5,y:21.5,layer:1};
  const draw=patch=>{
    calls.length=0;renderer.selectedRanges(context,{zombie:{archers:[{...a,...patch}]}},{selectedIds:new Set([1])});
    return calls.filter(c=>c.method==='arc');
  };
  for(const patch of [{burst:1},{cooldown:2},{aim:null,burst:1},{aim:0,burst:0,cooldown:0}]){
    assert.equal(draw(patch).length,1,'without aim or burst activity only the circle is drawn');
    assert.equal(calls.some(c=>c.method==='fill'),false);
  }
  const half=CONFIG.zombie.flamer.coneDegrees*Math.PI/360;
  for(const patch of [{aim:0,burst:1,cooldown:0},{aim:1.2,burst:0,cooldown:2}]){
    const arcs=draw(patch);
    assert.equal(arcs.length,2);assert.deepEqual(arcs[0].args,[410,430,70,patch.aim-half,patch.aim+half]);
    assert.ok(calls.some(c=>c.method==='moveTo'&&c.args[0]===410&&c.args[1]===430));
    assert.equal(calls.filter(c=>c.method==='fill').length,1,'the cone has a light fill');
  }
});

test('zombie renderer: Hold Ground has a small square while only withdrawing shows the bright chevron',()=>{
  const {renderer,context,calls}=zombieRenderProbe();renderer.nav=graph(createGame({stage:'zombie'}).state);
  const a={id:1,kind:'archer',hp:40,maxHp:40,x:20.5,y:21.5,layer:0};
  const draw=patch=>{calls.length=0;renderer.archer(context,{...a,...patch},false);};
  draw({stance:'hold'});
  assert.ok(calls.some(c=>c.method==='fillRect'&&c.fillStyle==='#9fd3e6'&&c.args[2]===3&&c.args[3]===3));
  draw({stance:'distance'});
  assert.equal(calls.some(c=>c.method==='fillRect'&&c.fillStyle==='#9fd3e6'||c.method==='stroke'&&c.strokeStyle==='#ffe4a0'),false,'resting default has no stance mark');
  draw({stance:'distance',withdrawing:true});
  assert.ok(calls.some(c=>c.method==='stroke'&&c.strokeStyle==='#ffe4a0'));
});

test('zombie renderer: soldier geometry preserves feet through ground, high gates and climbs',()=>{
  const {game}=zombieGameAt(4,42),state=game.state,api=game.api.zombie;
  assert.equal(api.place('highwall',20,20).ok,true);
  assert.equal(api.place('highwall',22,20).ok,true);
  const placed=api.place('highgate',21,20);assert.equal(placed.ok,true);
  const nav=graph(state),tile=20*64+21;
  assert.equal(nav.deckHeight[tile],3,'fixture has an actual high gate deck');
  const unit={id:1,kind:'archer',hp:40,x:21.5,y:20.5,layer:0};
  const ground=soldierGeometry(nav,unit),original=unitPosition(nav,unit,2);
  assert.equal(SOLDIER_SCALE,1.3);assert.equal(ground.x,original.x);assert.equal(ground.y,original.y+5);
  assert.equal(ground.centerY,ground.y-7.5*SOLDIER_SCALE);
  assert.equal(ground.bottom,ground.y);assert.equal(ground.top,ground.y-15*SOLDIER_SCALE);
  unit.layer=1;
  const deck=soldierGeometry(nav,unit);assert.equal(ground.y-deck.y,3*4);
  const from=tile,to=4096+tile;
  unit.climb={from,to,remaining:.5,total:1};
  const before=structuredClone(unit),climbing=soldierGeometry(nav,unit);
  assert.equal(climbing.y,(ground.y+deck.y)/2);assert.equal(climbing.centerY,climbing.y-7.5*SOLDIER_SCALE);
  assert.deepEqual(unit,before,'geometry does not alter a climb');
  assert.ok(soldierGeometry(nav,{...unit,kind:'sniper'}).right>climbing.right,'the rifle silhouette has its own extent');
});

test('zombie renderer: gate leaf geometry follows motion and mode marks differ',()=>{
  const {renderer,context,calls}=zombieRenderProbe();
  const s={id:8,type:'gate',x:20,y:20,hp:120,maxHp:120,open:false,mode:'auto'},ui={selectedStructureId:null};
  renderer.byTile=new Map([[20*64+19,{type:'wall'}]]);
  const draw=patch=>{calls.length=0;renderer.gate(context,{...s,...patch},ui);return structuredClone(calls);};
  const path=items=>items.filter(c=>['moveTo','lineTo'].includes(c.method)).map(c=>[c.method,...c.args]);
  const closed=draw({}),opening=draw({motion:{to:'open',remaining:.5,total:1}});
  const closing=draw({open:true,motion:{to:'closed',remaining:.5,total:1}});
  assert.notDeepEqual(path(opening),path(closed),'half-open doors are visibly between their endpoints');
  assert.deepEqual(path(opening),path(closing),'the same openness draws the same hinged geometry in either direction');
  const held=draw({mode:'open',open:true}),locked=draw({mode:'locked'});
  assert.equal(closed.some(c=>c.strokeStyle==='#b4f0d6'),false);
  assert.ok(held.some(c=>c.method==='stroke'&&c.strokeStyle==='#b4f0d6'),'Hold Open has an open chevron');
  assert.ok(locked.some(c=>c.method==='fillRect'&&c.fillStyle==='#ffe0a0'&&c.args[2]===5&&c.args[3]===4),'Locked has a lock body');
  // Pressure bows the leaves; holding and merely scratched gates stay still.
  const scratched=draw({hp:119}),strained=draw({_gateStress:20,_gatePressure:20});
  assert.deepEqual(path(scratched).slice(0,8),path(closed).slice(0,8),'a gate that holds does not move');
  assert.notDeepEqual(path(strained),path(closed),'a straining gate visibly bends');
  const marks=patch=>{calls.length=0;const gate={...s,...patch};renderer.byTile.set(20*64+20,gate);renderer.strainMarks(context,{structures:[gate],keep:{x:30,y:30,w:3,h:3}});renderer.byTile.delete(20*64+20);return calls.filter(c=>c.method==='arc');};
  assert.equal(marks({}).length,0);
  assert.equal(marks({_gateStress:7,_gatePressure:7}).length,1,'building pressure is marked');
  assert.ok(marks({_gateStress:30,_gatePressure:30,hp:20})[0].args[1]>20*20+20,'on the keep side, clear of the crowd');
  const high=draw({type:'highgate',maxHp:200,hp:200});
  assert.ok(high.some(c=>c.method==='fillRect'&&c.fillStyle==='#8294a3'&&c.args[1]===396),'high gate piers rise with high battlements');
  assert.ok(high.some(c=>c.method==='stroke'&&c.strokeStyle==='#9b9fa1'),'high gate leaves carry heavier iron bands');
});

test('zombie renderer: entry arrows merge, omit visible entries, and clear finished threats',()=>{
  const {renderer,context,calls}=zombieRenderProbe();
  const entries=[{id:'north-west',x:30,y:0},{id:'north-east',x:31,y:0},{id:'south-east',x:31,y:31}];
  const state={phase:'live',zombie:{entries,zombies:[],schedule:[],spawnIndex:0,horde:{active:false}}};
  const ui={camera:{x:200,y:300,zoom:1.5}};
  const labels=()=>calls.filter(c=>c.method==='fillText').map(c=>c.args[0]);
  renderer.entryArrows(context,state,ui);
  assert.deepEqual(labels(),['NW/NE'],'two nearby off-screen entries merge; the visible entry has no arrow');
  state.zombie.horde.active=true;state.zombie.schedule=[{id:'north-west'},{id:'north-east'}];state.zombie.spawnIndex=1;
  state.zombie.zombies=[{hp:0,neutralised:false}];calls.length=0;
  renderer.entryArrows(context,state,ui);assert.deepEqual(labels(),['NE'],'future spawns remain a threat');
  state.zombie.spawnIndex=2;state.zombie.zombies.push({hp:10,neutralised:false});calls.length=0;
  renderer.entryArrows(context,state,ui);assert.deepEqual(labels(),['NE'],'a spawned living threat keeps its entry arrow');
  state.zombie.zombies[1].neutralised=true;calls.length=0;
  renderer.entryArrows(context,state,ui);assert.deepEqual(labels(),[],'a finished entry stops advertising a threat');
});

test('zombie renderer: delayed hover tooltip reports the soldier without mutating or issuing an order',()=>{
  const {renderer,context,calls}=zombieRenderProbe(),game=createGame({stage:'zombie',seed:42}),state=game.state;
  assert.equal(game.api.zombie.deploy([state.zombie.reserve[0].id],31,33).ok,true);
  renderer.nav=graph(state);
  const a=state.zombie.archers[0];state.zombie.groups=[{id:1,name:'North Watch',members:[a.id]}];
  const before=structuredClone(state.zombie),ui={hoverUnitId:a.id,hoverElapsed:.34,camera:{x:200,y:300,zoom:1.5}};
  const texts=()=>calls.filter(c=>c.method==='fillText').map(c=>c.args[0]);
  renderer.soldierTooltip(context,state,ui);assert.deepEqual(texts(),[]);
  ui.hoverElapsed=.35;renderer.soldierTooltip(context,state,ui);
  assert.match(texts()[0],/Rifleman.*HP/);assert.match(texts()[1],/Morale/);assert.match(texts()[2],/North Watch.*Post/);
  for(const pending of ['drag','box','deploy','pan','pinch','movePending','fallbackPending']){
    calls.length=0;renderer.soldierTooltip(context,state,{...ui,[pending]:true});assert.deepEqual(texts(),[],pending);
  }
  calls.length=0;renderer.soldierTooltip(context,state,{...ui,command:{picking:true}});assert.deepEqual(texts(),[]);
  calls.length=0;renderer.soldierTooltip(context,state,{...ui,hoverUnitId:null});assert.deepEqual(texts(),[]);
  assert.deepEqual(state.zombie,before,'hover rendering does not change selection, routes, morale or simulation state');
});

// Direct civilian control (SPEC §16.45): input/controller checks only.
test('zombie UI: civilians are selected by click, ordered by the next click, grouped with Shift and by a box',t=>{
  const {game,ui,point}=interfaceFixture(t),api=game.api.zombie,z=game.state.zombie;
  api.step(CONFIG.zombie.dt);
  const at=(x,y,extra={})=>{const p=point(x,y);return {clientX:24+p.x/2,clientY:36+p.y/2,pointerId:1,button:0,preventDefault(){},...extra};};
  const click=(e)=>{ui.pointerDown(e);ui.pointerUp(e);ui.update(0);};
  const k=z.keep,people=z.civilians.filter(c=>c.alive!==false&&!c.sheltered&&Number.isFinite(c.x));
  // Spread three civilians out on open ground so each can be clicked alone.
  const spots=[[k.x-3,k.y+k.h+5],[k.x+1,k.y+k.h+5],[k.x+5,k.y+k.h+5]];
  people.slice(0,3).forEach((c,i)=>{Object.assign(c,{x:spots[i][0]+.5,y:spots[i][1]+.5,layer:0});c.node=spots[i][1]*64+spots[i][0];c.work.path=null;});
  const [a,b,c]=people;
  click(at(a.x,a.y-.1));
  assert.equal(ui.selectedCivilianId,a.id,'a click selects');
  assert.match(ui.el.info.innerHTML,/Civilian #/);
  // Hovering open ground shows the move; clicking orders it.
  const goal={x:k.x+1,y:k.y+k.h+9};
  ui.pointerMove(at(goal.x+.5,goal.y+.5));ui.refreshPointer();
  assert.equal(ui.intent.kind,'civilianCommand');
  assert.deepEqual(ui.intent.actions.map(x=>x.kind),['move']);
  assert.match(ui.pendingAction(),/Move here/);
  click(at(goal.x+.5,goal.y+.5));
  assert.equal(a.order?.kind,'move');
  assert.equal(a.order.node,goal.y*64+goal.x);
  assert.equal(ui.selectedCivilianId,a.id,'the selection stays for the next order');
  assert.ok(ui.gestureEffects.some(e=>e.kind==='order'),'a marker shows the target');
  // Shift adds; a plain click on another replaces.
  click(at(b.x,b.y-.1,{shiftKey:true}));
  assert.deepEqual(ui.civilianSelection().sort(),[a.id,b.id].sort());
  assert.match(ui.el.info.innerHTML,/2 civilians/);
  click(at(c.x,c.y-.1));
  assert.deepEqual(ui.civilianSelection(),[c.id]);
  // The keep offers several actions to a carrier: a menu, then a choice.
  c.work.load=3;ui.civilianActionCheck=null;
  click(at(k.x+1.5,k.y+1.5));
  assert.deepEqual(ui.civilianMenu?.actions.map(x=>x.kind),['shelter','deliver']);
  ui.renderCivilianMenu();
  assert.equal(ui.el['civilian-menu'].hidden,false);
  assert.match(ui.el['civilian-menu'].innerHTML,/Deliver salvage/);
  ui.action('civilianMenu','1');
  assert.equal(ui.civilianMenu,null);
  assert.equal(c.work.state,'carrying','the chosen action runs');
  // Escape/right-click closes a menu first, then clears the selection.
  click(at(k.x+1.5,k.y+1.5));
  assert.ok(ui.civilianMenu);
  ui.pointerDown(at(k.x+1.5,k.y+1.5,{button:2}));
  assert.equal(ui.civilianMenu,null);
  assert.deepEqual(ui.civilianSelection(),[c.id]);
  ui.pointerDown(at(k.x+1.5,k.y+1.5,{button:2}));
  assert.deepEqual(ui.civilianSelection(),[]);
  // A box with no soldiers in it selects the civilians inside.
  const p0=point(k.x-4,k.y+k.h+4),p1=point(k.x+7,k.y+k.h+6.5);
  ui.boxSelect({x0:p0.x,y0:p0.y,x1:p1.x,y1:p1.y,shift:false});
  assert.ok(ui.civilianSelection().length>=2,'several civilians selected');
  assert.equal(ui.selectedIds.size,0);
  // Resume auto from the panel releases every selected civilian.
  ui.action('civilianOrder','auto');
  for(const id of ui.civilianSelection())assert.equal(z.civilians.find(p=>p.id===id).order,undefined);
});
