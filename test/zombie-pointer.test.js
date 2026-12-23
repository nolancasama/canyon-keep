import test from 'node:test';
import assert from 'node:assert/strict';
import { ZombieInterface } from '../src/ui/zombie-interface.js';
import { soldierGeometry, VIEW, TILE } from '../src/render/zombie-renderer.js';
import { zombieGameAt, position } from './zombie-helpers.js';
import { zombieSave } from '../src/ui/zombie-save.js';

// Controller/DOM contract checks only; these stubs do not verify browser layout,
// native canvas output, GPU rendering or aesthetic acceptance.
const fixtureOwners=new WeakSet();
function startSiege(ui){assert.equal(ui.api.callHordeNow().ok,true);ui.update(0);ui.refresh();}
function fixture(t,siege=7,cssWidth=1280){
  if(!fixtureOwners.has(t)){
    fixtureOwners.add(t);
    const originals=['document','window','localStorage'].map(key=>[key,Object.getOwnPropertyDescriptor(globalThis,key)]);
    t.after(()=>{for(const [key,descriptor] of originals){if(descriptor)Object.defineProperty(globalThis,key,descriptor);else delete globalThis[key];}});
  }
  const elements=new Map(),stored=new Map();
  const element=()=>{
    const listeners=new Map();
    return {innerHTML:'',hidden:false,style:{},classList:{toggle(){}},
      addEventListener(type,fn){const list=listeners.get(type)??[];list.push(fn);listeners.set(type,list);},
      dispatch(type,event={}){for(const fn of listeners.get(type)??[])fn(event);},
      querySelectorAll:()=>[],querySelector:()=>null,append(){},focus(){},setPointerCapture(){},
      getBoundingClientRect:()=>({left:24,top:36,width:cssWidth,height:cssWidth*VIEW.height/VIEW.width})};
  };
  const doc=element();doc.getElementById=id=>{if(!elements.has(id))elements.set(id,element());return elements.get(id);};doc.createElement=element;
  Object.defineProperty(globalThis,'document',{configurable:true,value:doc});
  Object.defineProperty(globalThis,'window',{configurable:true,value:element()});
  Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{getItem:key=>stored.get(key)??null,setItem:(key,value)=>stored.set(key,value)}});
  const {game}=zombieGameAt(siege,42),canvas=element(),ui=new ZombieInterface(game,canvas,{unlock(){},event(){},toggle(){return false;}});
  ui.update(0);
  const api=game.api.zombie,z=game.state.zombie;
  const screen=(x,y)=>({x:(x-ui.camera.x)*ui.camera.zoom,y:(y-ui.camera.y)*ui.camera.zoom});
  const tile=(x,y)=>screen((x+.5)*TILE,(y+.5)*TILE);
  const body=a=>{const g=soldierGeometry(game.state,a);return screen(g.centerX,g.centerY);};
  const event=(p,extra={})=>({clientX:24+p.x*cssWidth/VIEW.width,clientY:36+p.y*cssWidth/VIEW.width,
    pointerId:1,button:0,preventDefault(){},...extra});
  const click=(p,extra={})=>{ui.pointerMove(event(p,extra));ui.pointerDown(event(p,extra));ui.pointerUp(event(p,extra));};
  const key=(key,extra={})=>ui.keydown({key,code:key===' '?'Space':key,target:{tagName:'CANVAS'},preventDefault(){},...extra});
  const isolate=(a,x=30,y=40,layer=0)=>{
    z.archers.forEach((unit,i)=>position(unit,46+i%5,46+Math.floor(i/5),0));
    position(a,x,y,layer);ui.syncData(true);
  };
  const place=(type,x,y,options)=>{const r=api.place(type,x,y,options);assert.equal(r.ok,true,r.reason);return z.structures.find(s=>s.x===x&&s.y===y);};
  return {game,api,z,ui,canvas,doc,elements,stored,screen,tile,body,event,click,key,isolate,place,cssWidth};
}

test('zombie pointer: CSS near misses, hover and clicks agree at all working scales and heights',t=>{
  for(const width of [1280,760])for(const zoom of [.65,1,1.5,2.5])for(const layer of [0,1]){
    const f=fixture(t,7,width),{ui,z,body,event,click,isolate}=f,a=z.archers[0];
    isolate(a,layer?31:30,layer?31:40,layer);ui.camera.zoom=zoom;ui.centerOn({x:a.x,y:a.y});
    const p=body(a);p.x-=13*VIEW.width/width;
    assert.equal(ui.pointerIntent(p).unit?.id,a.id,`near miss: ${width}px, ${zoom}x, layer ${layer}`);
    ui.pointerMove(event(p));assert.equal(ui.hoverUnitId,a.id);assert.equal(ui.intent.kind,'unit');assert.equal(ui.cursor,'pointer');
    const before=JSON.stringify(z.archers);ui.update(.36);
    assert.equal(JSON.stringify(z.archers),before,'hover cannot change posts or issue an order');
    assert.ok(ui.hoverElapsed>=.35);const hovered=ui.hoverUnitId;click(p);assert.deepEqual([...ui.selectedIds],[hovered]);
    // Selecting enables posting: an outer-ring point on a free roof tile can
    // now become a destination. Hover still follows the current click intent.
    assert.equal(ui.hoverUnitId,ui.pointerIntent(p).unit?.id??null);
    f.canvas.dispatch('pointerleave');assert.equal(ui.hoverUnitId,null);assert.equal(ui.intent.kind,'none');
  }
});

test('zombie pointer: neighbouring figures pick individually and equal distances break by id',t=>{
  const {ui,z,body,click,isolate}=fixture(t),[a,b]=z.archers;isolate(a);position(b,31,40);ui.camera.zoom=1.5;ui.centerOn({x:31,y:40});
  click(body(a));assert.deepEqual([...ui.selectedIds],[a.id]);
  click(body(b),{shiftKey:true});assert.deepEqual([...ui.selectedIds].sort((x,y)=>x-y),[a.id,b.id].sort((x,y)=>x-y));
  click(body(a),{shiftKey:true});assert.deepEqual([...ui.selectedIds],[b.id]);
  position(b,30,40);ui.selectedIds.clear();
  assert.equal(ui.pointerIntent(body(a)).unit.id,Math.min(a.id,b.id));
  z.archers.reverse();assert.equal(ui.pointerIntent(body(a)).unit.id,Math.min(a.id,b.id),'array order cannot change a tie');
});

test('zombie pointer: box selection uses body centres across ground, roof and climbing positions',t=>{
  const {ui,z,body,event,isolate}=fixture(t),[a,b,c]=z.archers;isolate(a,30,40);position(b,31,31,1);
  position(c,31,40);c.climb={from:40*64+31,to:4096+40*64+31,remaining:.5,total:1};
  ui.camera.zoom=1.5;ui.centerOn({x:31,y:35});
  const ps=[a,b,c].map(body),start={x:Math.min(...ps.map(p=>p.x))-2,y:Math.min(...ps.map(p=>p.y))-2},end={x:Math.max(...ps.map(p=>p.x))+2,y:Math.max(...ps.map(p=>p.y))+2};
  ui.pointerDown(event(start));ui.pointerMove(event(end));assert.ok(ui.box);ui.pointerUp(event(end));
  assert.deepEqual([...ui.selectedIds].sort((x,y)=>x-y),[a.id,b.id,c.id].sort((x,y)=>x-y));
});

test('zombie pointer: the forgiving ring yields to a gate but its battlement soldier remains selectable',t=>{
  const {ui,z,body,tile,click,isolate,place}=fixture(t),a=z.archers[0];
  place('wall',29,40);place('wall',31,40);const gate=place('gate',30,40);
  isolate(a,30,40,1);ui.camera.zoom=1;ui.centerOn(gate);
  const under=tile(30,40);under.y-=3;assert.equal(ui.archerAt(under)?.id,a.id,'precondition: the gate is within the soldier hit ring');
  assert.equal(ui.pointerIntent(under).kind,'structure');click(under);assert.equal(ui.selectedStructureId,gate.id);
  click(body(a));assert.deepEqual([...ui.selectedIds],[a.id]);assert.equal(ui.selectedStructureId,null);
});

test('zombie pointer: selected soldiers can still post to a free adjacent wall top',t=>{
  const {api,ui,z,tile,click,isolate,place}=fixture(t),[a,b]=z.archers;
  place('wall',24,30);place('stairs',24,30,{dir:'e'});place('wall',24,29);place('wall',24,28);
  isolate(a);assert.equal(api.post(a.id,24,29,1).ok,true);ui.syncData(true);
  ui.camera.zoom=1;ui.centerOn({x:24,y:29});
  ui.selectedIds=new Set([b.id]);const p=tile(24,28);p.y-=8*ui.camera.zoom;
  assert.equal(ui.archerAt(p)?.id,a.id,'precondition: an occupied neighbour contributes only its outer ring');
  assert.equal(ui.pointerIntent(p).kind,'destination');assert.equal(ui.pointerIntent(p).valid,true);
  click(p);assert.equal(b.x,24.5);assert.equal(b.y,28.5);assert.equal(b.layer,1);assert.equal(ui.selectedIds.size,1);
});

test('zombie pointer: house roofs are destinations for deployed and reserve selections',t=>{
  const {api,ui,z,tile,click,isolate,place}=fixture(t),[a,b,c]=z.archers;
  const house=place('house',35,35,{dir:'n'});isolate(a);ui.camera.zoom=1;ui.centerOn(house);
  for(const y of [35,36])for(const x of [35,36])assert.equal(ui.layerAt({x,y}),1);
  click(tile(36,35));assert.equal(ui.selectedStructureId,z.structures.find(s=>s.x===36&&s.y===35).id);
  ui.selectedIds=new Set([a.id]);assert.equal(ui.pointerIntent(tile(35,35)).kind,'destination');click(tile(35,35));
  assert.equal(a.layer,1);assert.equal(Math.floor(a.x),35);assert.equal(Math.floor(a.y),35);
  assert.equal(api.returnToReserve([b.id]).ok,true);ui.selectedIds.clear();ui.reserveSelection=new Set([b.id]);click(tile(36,36));
  assert.equal(z.archers.find(unit=>unit.id===b.id)?.layer,1);
  ui.selectedIds=new Set([c.id]);click(tile(36,35));assert.deepEqual([...ui.selectedIds],[c.id]);assert.notEqual(c.layer,1);
});

test('zombie pointer: selected soldiers drag from a wall to post without a tool',t=>{
  const {ui,z,tile,event,isolate,place}=fixture(t),[a,b]=z.archers;
  place('wall',24,30);place('stairs',24,30,{dir:'e'});place('wall',24,29);place('wall',24,28);
  isolate(a);ui.selectedIds=new Set([a.id,b.id]);ui.camera.zoom=1;ui.centerOn({x:24,y:29});
  const start=tile(24,29),end=tile(24,28);ui.pointerDown(event(start));assert.ok(ui.deploy);ui.pointerMove(event(end));ui.pointerUp(event(end));
  assert.equal(a.layer,1);assert.equal(b.layer,1);
  const ground=tile(25,29);ui.pointerDown(event(ground));assert.ok(ui.box);ui.pointerUp(event(ground));
});

test('zombie pointer: construction, repair, demolish and destinations ignore soldiers',t=>{
  const {ui,z,body,event,click,isolate}=fixture(t),a=z.archers[0];isolate(a,20,22);ui.camera.zoom=1.5;ui.centerOn(a);
  ui.select('wall');const p=body(a);ui.pointerMove(event(p));assert.equal(ui.intent.kind,'build');assert.equal(ui.cursor,'crosshair');click(p);
  const built=z.structures.find(s=>s.x===20&&s.y===22);assert.ok(built,'build click over a body places a wall');
  assert.equal(ui.selectedIds.size,0);
  built.hp-=1;ui.select('repair');assert.equal(ui.pointerIntent(p).kind,'build');
  ui.select('demolish');assert.equal(ui.pointerIntent(p).kind,'build');
  ui.select('select');ui.selectedIds=new Set([a.id]);ui.action('setFallback');assert.equal(ui.pointerIntent(p).kind,'destination');
  ui.cancel();ui.command.pick={kind:'zone'};ui.command.render();assert.equal(ui.pointerIntent(p).kind,'command');assert.equal(ui.previewCells.length,0);assert.equal(ui.groupPlan,null);ui.command.pick=null;
  ui.selectedIds.clear();startSiege(ui);assert.equal(ui.state.phase,'live');ui.selectedIds=new Set([a.id]);ui.action('move');
  assert.equal(ui.pointerIntent(body(a)).kind,'destination');assert.equal(a.route,null);
});

test('zombie pointer: cursors refresh on tools, invalid previews, Space and cancellation without moving',t=>{
  const {ui,z,canvas,doc,body,tile,event,key,isolate}=fixture(t),a=z.archers[0];isolate(a);ui.camera.zoom=1.5;ui.centerOn(a);
  ui.pointerMove(event(body(a)));assert.equal(canvas.style.cursor,'pointer');
  assert.equal(ui.pointerState.kind,'unit');assert.equal(ui.pointerState.unitId,a.id);assert.ok(Object.isFrozen(ui.pointerState));
  ui.select('wall');assert.equal(canvas.style.cursor,'crosshair');
  ui.pointerMove(event(tile(31,31)));assert.equal(ui.intent.valid,false);assert.equal(canvas.style.cursor,'not-allowed');
  key(' ');assert.equal(canvas.style.cursor,'grab');
  const p=tile(30,40);ui.pointerDown(event(p));assert.equal(canvas.style.cursor,'grabbing');
  ui.pointerMove(event({x:p.x+80,y:p.y+40}));ui.pointerUp(event({x:p.x+80,y:p.y+40}));assert.equal(canvas.style.cursor,'grab');
  doc.dispatch('keyup',{code:'Space'});assert.notEqual(canvas.style.cursor,'grab');assert.equal(z.structures.length,0,'a pan drag builds nothing');
  key('Escape');assert.equal(ui.tool,'select');ui.pointerMove(event(tile(20,22)));assert.equal(canvas.style.cursor,'default');
  ui.pointerDown(event(tile(20,22),{button:1}));assert.equal(ui.cursor,'grabbing');ui.pointerUp(event(tile(20,22),{button:1}));assert.equal(ui.selectedIds.size,0);
});

test('zombie pointer: Space pans while a clicked tool button still has the focus, and builds nothing',t=>{
  const {ui,canvas,key,z}=fixture(t);ui.select('wall');
  const button={tagName:'BUTTON',closest:selector=>selector.split(',').includes('button')?{}:null};
  key(' ',{target:button});assert.equal(ui.spaceHeld,true);assert.equal(canvas.style.cursor,'grab');assert.equal(z.structures.length,0);
});

test('zombie pointer: right-click and Escape cancel destinations before selection and never issue orders',t=>{
  const {ui,z,key,event,tile}=fixture(t),a=z.archers[0];startSiege(ui);assert.equal(ui.state.phase,'live');
  ui.selectedIds=new Set([a.id]);ui.action('move');assert.equal(ui.movePending,true);
  const before=JSON.stringify({salvage:ui.state.salvage,archers:z.archers,structures:z.structures});
  ui.pointerDown(event(tile(30,40),{button:2}));assert.equal(ui.movePending,false);assert.equal(ui.selectedIds.size,1);
  ui.action('move');key('Escape');assert.equal(ui.movePending,false);assert.equal(ui.selectedIds.size,1);
  key('Escape');assert.equal(ui.selectedIds.size,0);
  assert.equal(JSON.stringify({salvage:ui.state.salvage,archers:z.archers,structures:z.structures}),before);
});

test('zombie pointer: chorded right press and Escape cancel build and demolition until left release',t=>{
  for(const tool of ['wall','demolish'])for(const cancel of ['right','escape']){
    const {ui,game,api,tile,event,key}=fixture(t);
    if(tool==='demolish')assert.equal(api.placeLine('wall',20,22,22,22).ok,true);
    ui.select(tool);const before=JSON.stringify({salvage:game.state.salvage,structures:game.state.zombie.structures,history:api.history()});
    ui.pointerDown(event(tile(20,22),{buttons:1}));ui.pointerMove(event(tile(22,22),{button:-1,buttons:1}));assert.ok(ui.drag);
    if(cancel==='right')ui.pointerMove(event(tile(22,22),{button:2,buttons:3}));else key('Escape');
    ui.pointerUp(event(tile(22,22),{button:0,buttons:0}));
    assert.equal(JSON.stringify({salvage:game.state.salvage,structures:game.state.zombie.structures,history:api.history()}),before,`${tool} ${cancel}`);
  }
});

test('zombie pointer: chorded right press and Escape cancel reserve deployment until left release',t=>{
  for(const cancel of ['right','escape']){
    const {ui,z,api,tile,event,key}=fixture(t),id=z.archers[0].id;
    assert.equal(api.returnToReserve([id]).ok,true);
    ui.action('reserve',String(id));
    const start=tile(20,22),end=tile(22,22);
    ui.pointerDown(event(start,{buttons:1}));
    ui.pointerMove(event(end,{button:-1,buttons:1}));
    assert.ok(ui.deploy?.reserve);
    assert.ok(ui.previewCells.some(cell=>cell.reserve&&cell.unit));
    if(cancel==='right')ui.pointerMove(event(end,{button:2,buttons:3}));else key('Escape');
    ui.pointerUp(event(end));
    assert.equal(ui.deploy,null);
    assert.deepEqual(z.reserve.map(a=>a.id),[id]);
    assert.equal(z.archers.some(a=>a.id===id),false);
  }
});

test('zombie pointer: Ctrl+Z undoes construction while Z focuses the selected soldier',t=>{
  const {ui,z,key,place,isolate}=fixture(t),a=z.archers[0];
  isolate(a);place('wall',20,22);
  ui.selectedIds=new Set([a.id]);
  ui.camera.zoom=.65;
  const camera={...ui.camera};
  key('z',{ctrlKey:true});
  assert.equal(z.structures.length,0);
  assert.deepEqual(ui.camera,camera);
  key('z');
  assert.notDeepEqual(ui.camera,camera);
});

test('zombie camera: preparation stays at working zoom with distant entries and outposts, and V returns to it',t=>{
  const {ui,z,key,place}=fixture(t);place('wall',20,22);place('wall',50,50);z.entries=[{x:0,y:0},{x:63,y:63}];ui.frameEntries();
  assert.ok(ui.camera.zoom>=1.35&&ui.camera.zoom<=1.8);
  const k=z.keep,c=ui.camera;assert.ok(k.x*TILE>=c.x&&k.y*TILE>=c.y);assert.ok((k.x+k.w)*TILE<=c.x+VIEW.width/c.zoom&&(k.y+k.h)*TILE<=c.y+VIEW.height/c.zoom);
  const working={...c};key('v');assert.equal(c.zoom,VIEW.height/(64*TILE));key('v');assert.deepEqual(c,working);
  for(const zoom of [1.2,1.8,2.5]){Object.assign(c,{x:-9999,y:9999,zoom});ui.clamp();assert.ok(c.x>=0);assert.ok(c.y>=0);assert.ok(c.x+VIEW.width/zoom<=64*TILE+.000001);assert.ok(c.y+VIEW.height/zoom<=64*TILE+.000001);}
});

test('zombie camera: Z focuses living selections, uses minimum for spread groups and leaves an empty selection alone',t=>{
  const {ui,z,key,body,isolate}=fixture(t),[a,b]=z.archers;isolate(a);ui.selectedIds=new Set([a.id]);key('z');
  assert.ok(ui.camera.zoom>=1.2&&ui.camera.zoom<=2);let p=body(a);assert.ok(Math.abs(p.x-VIEW.width/2)<25);assert.ok(Math.abs(p.y-VIEW.height/2)<25);
  position(a,1,1);position(b,62,62);ui.selectedIds=new Set([a.id,b.id]);key('z');assert.equal(ui.camera.zoom,1.2);assert.ok(ui.camera.x>=0&&ui.camera.y>=0);
  const c={...ui.camera};ui.selectedIds.clear();key('z');assert.deepEqual(ui.camera,c);assert.match(ui.toast.text,/select.*soldier/i);
  a.hp=0;ui.selectedIds=new Set([a.id]);key('z');assert.deepEqual(ui.camera,c,'dead selections do not move the camera');
});

test('zombie camera: logical soldier and group double-clicks survive sidebar rerenders',t=>{
  const {ui,z,api,elements}=fixture(t),[a,b]=z.archers;
  const root=elements.get('zombie-app'),soldier=()=>({disabled:false,getAttribute:()=>null,dataset:{action:'archer',value:String(a.id)}});
  const rootClick=()=>root.dispatch('click',{target:{closest:()=>soldier()},shiftKey:false,detail:1});
  ui.camera.zoom=.65;rootClick();assert.deepEqual([...ui.selectedIds],[a.id]);assert.equal(ui.camera.zoom,.65);
  ui.update(.16);rootClick();assert.ok(ui.camera.zoom>=1.2&&ui.camera.zoom<=2);assert.deepEqual([...ui.selectedIds],[a.id]);
  const created=api.createGroup([a.id,b.id],'Focus group');assert.equal(created.ok,true,created.reason);
  const groups=elements.get('zombie-groups'),group=()=>({disabled:false,dataset:{cmd:'selectGroup',value:String(created.id)}});
  const groupClick=()=>groups.dispatch('click',{target:{closest:()=>group()},stopPropagation(){},detail:1});
  ui.camera.zoom=.65;groupClick();assert.equal(ui.selectedIds.size,2);assert.equal(ui.camera.zoom,.65);
  ui.update(.16);groupClick();assert.ok(ui.camera.zoom>=1.2&&ui.camera.zoom<=2);assert.equal(ui.selectedIds.size,2);
});

test('zombie camera: located alarms are accessible buttons and focus only when clicked',t=>{
  const {ui,api,elements}=fixture(t);startSiege(ui);assert.equal(ui.state.phase,'live');
  const before={...ui.camera};api.commandFeed=()=>[{kind:'alarm',time:ui.state.time,text:'North is threatened',count:1,at:{x:10,y:15}},{kind:'blocked',time:ui.state.time,text:'No route',count:1}];
  ui.command.renderFeed();const feed=elements.get('zombie-command-feed');
  assert.match(feed.innerHTML,/<button data-alarm-focus="10,15"[^>]*aria-label="Focus alarm:/);assert.equal((feed.innerHTML.match(/<button /g)??[]).length,1);assert.deepEqual(ui.camera,before);
  let prevented=false;ui.keydown({key:' ',code:'Space',target:{tagName:'BUTTON',closest:()=>({})},preventDefault(){prevented=true;}});
  assert.equal(prevented,false,'native keyboard activation stays available');assert.equal(ui.spaceHeld,false);
  feed.dispatch('click',{target:{closest:()=>({dataset:{alarmFocus:'10,15'}})}});
  const focused={...ui.camera};assert.notDeepEqual(focused,before);assert.ok(focused.x>=0&&focused.y>=0);
  ui.centerOn({x:10,y:15});assert.deepEqual(ui.camera,focused,'the button uses the location camera operation');
});

test('zombie gate controls: modes, keys, live status and preparation autosave use the public API',t=>{
  const {ui,z,api,key,place}=fixture(t);place('wall',29,40);place('wall',31,40);const gate=place('gate',30,40);ui.selectedStructureId=gate.id;ui.refresh();
  const info=()=>ui.structureInfo(gate);
  assert.match(info(),/<h2>Gate · South<\/h2>/);assert.match(info(),/Closed/);assert.match(info(),/120 \/ 120 HP/);
  for(const [mode,label] of [['auto','Automatic'],['open','Hold Open'],['locked','Locked']]){
    ui.action('gateMode',mode);assert.equal(gate.mode,mode);assert.match(info(),new RegExp(`data-value="${mode}" aria-pressed="true">${label}`));assert.match(info(),new RegExp(api.gateStatus(gate.id).message.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')));
    const saved=JSON.parse(zombieSave.load());assert.equal(saved.state.zombie.structures.find(s=>s.id===gate.id).mode,mode);
  }
  key('g');assert.equal(gate.mode,'open');key('g');assert.equal(gate.mode,'auto');key('G',{shiftKey:true});assert.equal(gate.mode,'locked');assert.match(info(),/Shift\+G/);
  startSiege(ui);assert.equal(ui.state.phase,'live');ui.selectedStructureId=gate.id;ui.action('gateMode','open');ui.action('gateMode','locked');
  assert.equal(api.gateStatus(gate.id).motion,'closing');ui.update(.16);assert.match(ui.el.info.innerHTML,/Closing/);
  assert.ok(z.structures.includes(gate));
});

test('zombie High Gate: locked palette, instant upgrades and high battlement body picking',t=>{
  const f=fixture(t,4),{ui,z,api,place,body,click,isolate}=f;place('highwall',29,40);place('highwall',31,40);let gate=place('gate',30,40);
  ui.selectedStructureId=gate.id;ui.refresh();const preview=api.preview('highgate',30,40);assert.equal(preview.ok,true,preview.reason);
  assert.match(ui.structureInfo(gate),new RegExp(`Upgrade to High Gate · ${preview.cost} salvage`));
  ui.action('gateMode','open');const originalId=gate.id,salvage=ui.state.salvage;
  ui.action('upgradeGate');gate=z.structures.find(s=>s.id===originalId);
  assert.equal(gate.type,'highgate');assert.equal(ui.state.salvage,salvage-preview.cost);assert.equal(gate.id,originalId);assert.equal(gate.mode,'open');assert.match(ui.structureInfo(gate),/<h2>High Gate · South<\/h2>/);
  const a=z.archers[0];isolate(a,30,40,1);ui.select('select');ui.selectedIds.clear();ui.camera.zoom=1.5;ui.centerOn(gate);click(body(a));assert.deepEqual([...ui.selectedIds],[a.id]);
  const locked=fixture(t,1);
  assert.doesNotMatch(locked.ui.el.palette.innerHTML,/data-tool="highgate"/);
  assert.match(locked.ui.el.palette.innerHTML,/data-locked-tool="highgate" disabled[^>]*title="High Gate — Locked. High Gate requires Keep Level 2 \(upgrade available at Siege 3\)/);
});
