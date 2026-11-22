import { CONFIG } from '../config.js';
import { CASTLE_MAP, CASTLE_SIZE } from '../data/castle/map.js';
import { Renderer } from './renderer.js';
import { TILE } from './terrain.js';
import { wallNetwork } from '../sim/frontier/archers.js';
import { capacity } from '../sim/castle/logistics.js';

const TAU=Math.PI*2,WORLD=CASTLE_SIZE*TILE;
export const VIEW={width:1280,height:800};
const hash=(x,y,n=0)=>{const a=Math.sin(x*127.1+y*311.7+n*19.9)*43758.5453;return a-Math.floor(a);};
function circle(c,x,y,r,color){c.fillStyle=color;c.beginPath();c.arc(x,y,r,0,TAU);c.fill();}
function line(c,x1,y1,x2,y2,color,width=1){c.strokeStyle=color;c.lineWidth=width;c.beginPath();c.moveTo(x1,y1);c.lineTo(x2,y2);c.stroke();}
function bar(c,x,y,w,value,max,color){c.fillStyle='#192021';c.fillRect(x-w/2,y,w,3);c.fillStyle=color??(value/max>.45?'#a4bc84':'#d88a65');c.fillRect(x-w/2,y,w*Math.max(0,Math.min(1,value/max)),3);}
const alive=s=>!s.destroyed&&s.hp>0;

// Cached painted ground for the curated map. Tile occupancy is unchanged.
export function createCastleTerrain() {
  const canvas=document.createElement('canvas');canvas.width=WORLD;canvas.height=WORLD;
  const c=canvas.getContext('2d'),map=CASTLE_MAP.map;
  const at=(x,y)=>map[y]?.[x]??'#';
  for(let y=0;y<CASTLE_SIZE;y++) for(let x=0;x<CASTLE_SIZE;x++) {
    const g=at(x,y),n=hash(x,y),px=x*TILE,py=y*TILE;
    const base={'.':[96,112,74],'S':[104,110,76],'h':[124,126,86],'T':[58,82,56],'#':[104,104,96],'W':[52,92,112],'B':[120,96,66],'F':[86,126,132]}[g]??[96,112,74];
    const v=(n-.5)*14;c.fillStyle=`rgb(${base[0]+v},${base[1]+v},${base[2]+v*.7})`;c.fillRect(px,py,TILE,TILE);
    if(g==='.'||g==='h'||g==='S') {for(let i=0;i<3;i++){const gx=px+hash(x,y,i)*TILE,gy=py+hash(x,y,i+5)*TILE;c.fillStyle=g==='h'?'#a4a8729a':'#7d935a90';c.fillRect(gx,gy,2,1.5);}}
    if(g==='h') {for(const [dx,dy] of [[1,0],[0,1],[-1,0],[0,-1]]) if(at(x+dx,y+dy)!=='h'&&at(x+dx,y+dy)!=='#') {c.strokeStyle='#d3cf9a70';c.lineWidth=1.5;c.beginPath();if(dx)c.moveTo(px+(dx>0?TILE:0),py),c.lineTo(px+(dx>0?TILE:0),py+TILE);else c.moveTo(px,py+(dy>0?TILE:0)),c.lineTo(px+TILE,py+(dy>0?TILE:0));c.stroke();}}
    if(g==='T') {for(let i=0;i<2;i++){const tx=px+4+hash(x,y,i+9)*12,ty=py+4+hash(x,y,i+3)*12;circle(c,tx+1,ty+2,6,'#22352460');circle(c,tx,ty,5.5,i?'#3e6440':'#4a7348');circle(c,tx-1.5,ty-1.5,2.2,'#6f9a63');}}
    if(g==='#') {c.fillStyle='#585a54';c.fillRect(px+1,py+1,TILE-2,TILE-2);c.fillStyle='#8d8c80';c.beginPath();c.moveTo(px+3,py+14);c.lineTo(px+8,py+3+n*4);c.lineTo(px+17,py+6);c.lineTo(px+15,py+16);c.closePath();c.fill();line(c,px+6,py+9,px+12,py+13,'#4b4c46',1);}
    if(g==='W') {line(c,px+3+n*6,py+7,px+11+n*6,py+7,'#8cb9c860',1.2);line(c,px+n*4,py+14,px+7+n*4,py+14,'#7aa9ba50',1);}
    if(g==='F') {for(let i=0;i<3;i++) circle(c,px+4+hash(x,y,i)*12,py+4+hash(x,y,i+2)*12,1.8,'#c4c1a6');}
    if(g==='B') {c.fillStyle='#8a6a44';c.fillRect(px,py+1,TILE,TILE-2);for(let i=0;i<4;i++) line(c,px+i*5+2,py+1,px+i*5+2,py+TILE-1,'#5d4630',1.2);line(c,px,py+1,px+TILE,py+1,'#3e3122',2);line(c,px,py+TILE-1,px+TILE,py+TILE-1,'#3e3122',2);}
    if(g==='S') {c.fillStyle='#e7a96a30';c.fillRect(px,py,TILE,TILE);}
  }
  // Soft river banks.
  c.strokeStyle='#2f4f5a';c.lineWidth=2;
  for(let y=0;y<CASTLE_SIZE;y++) for(let x=0;x<CASTLE_SIZE;x++) if('WF'.includes(at(x,y))) for(const [dx,dy] of [[1,0],[-1,0]]) if(!'WFB'.includes(at(x+dx,y+dy))) {c.beginPath();c.moveTo((x+(dx>0?1:0))*TILE,y*TILE);c.lineTo((x+(dx>0?1:0))*TILE,(y+1)*TILE);c.stroke();}
  return canvas;
}

const ROAD_STYLE={dirt:['#9a8460','#86704f'],paved:['#a7a596','#7d7c70'],courtyard:['#b7b19b','#968f78']};

export class CastleRenderer extends Renderer {
  constructor(canvas,audio) {
    super(canvas,audio);
    this.world=document.createElement('canvas');this.world.width=WORLD;this.world.height=WORLD;
    this.castleTerrain=createCastleTerrain();this.splashes=[];this.lastEventCount=0;
  }
  draw(state,ui,dt) {
    const view=this.canvas;
    if(view.width!==VIEW.width||view.height!==VIEW.height) {view.width=VIEW.width;view.height=VIEW.height;}
    this.effects.update(dt);this.effects.ingest(state);this.visualTime+=dt;
    this.collectSplashes(state,dt);
    const c=this.world.getContext('2d');
    c.save();
    c.drawImage(this.castleTerrain,0,0);
    this.roads(c,state);
    this.effects.ground(c);
    if(state.phase==='prep'&&!state.structures.some(s=>s.type==='keep')) this.keepZone(c);
    for(const r of state.rubble||[]){c.fillStyle='#55574b';for(let i=0;i<Math.min(12,6*(r.w||1));i++)c.fillRect((r.x+.15+(i%3)*.24*(r.w||1))*TILE,(r.y+.2+Math.floor(i/3)*.32)*TILE,5,4);}
    for(const s of state.structures) if(s.destroyed&&['house','farm','barracks','armory','blacksmith','stables','depot','forager','woodcutter','stonemason'].includes(s.type)) this.ruin(c,s);
    for(const m of state.attackMarkers||[]){line(c,m.x*TILE-5,m.y*TILE-5,m.x*TILE+5,m.y*TILE+5,'#b7624e99',2);line(c,m.x*TILE+5,m.y*TILE-5,m.x*TILE-5,m.y*TILE+5,'#b7624e99',2);}
    this.overlays(c,state,ui);
    for(const s of state.structures) if(alive(s)) this.castleStructure(c,s,state);
    for(const site of state.constructionSites||[]) this.constructionSite(c,site);
    const econ=state.castle?.economy;
    if(econ) for(const p of econ.projects) this.project(c,p,state);
    for(const s of state.structures) if(s.type==='golem'&&alive(s)&&s.golemState&&s.golemState!=='dormant') this.golemStatus(c,s,state);
    for(const g of state.golems||[]) if(g.frontier&&g.status==='active') this.golemBar(c,g);
    if(state.phase==='prep') this.battlementAccess(c,state,ui);
    this.mechanismLinks(c,state,ui);
    if(ui.routes) this.supplyOverlay(c,state,ui.routes);
    this.oilEffects(c,state);
    for(const h of state.inhabitants||[]) if(h.hp>0&&!h.sheltered) this.inhabitant(c,h,state);
    if(econ&&state.phase==='prep') for(const v of econ.villagers) this.villager(c,v);
    for(const p of state.porters||[]) if(p.hp>0) this.porter(c,p);
    for(const g of state.guards||[]) if(g.hp>0) {this.guard(c,g);if(g.rallied&&state.castle?.rally?.active) this.rallyMark(c,g);}
    for(const g of state.militia||[]) if(g.hp>0&&!g.sheltered) this.guard(c,g);
    for(const g of state.archers||[]) if(g.hp>0) {this.archer(c,g);if(state.phase==='siege'&&(g.quiver??1)<1) this.emptyQuiver(c,g);}
    for(const g of state.cavalry||[]) if(g.hp>0) this.cavalry(c,g);
    for(const g of state.golems||[]) if(g.hp>0&&g.status!=='crumbled') this.golem(c,g,state);
    for(const e of [...(state.enemies||[])].filter(e=>e.hp>0&&!e.dead).sort((a,b)=>a.y-b.y)) {this.enemy(c,e,state);if(e.burn>0) this.burning(c,e);}
    for(const a of state.arrows||[]){const target=state.enemies.find(e=>e.id===a.targetId);const angle=target?Math.atan2(target.y-a.y,target.x-a.x):0;c.save();c.translate(a.x*TILE,a.y*TILE);c.rotate(angle);line(c,-7,0,4,0,'#f1dfa5',1.5);line(c,4,0,1,-2,'#f1dfa5');c.restore();}
    for(const b of state.bolts||[]){c.save();c.translate(b.x*TILE,b.y*TILE);c.rotate(Math.atan2(b.dy,b.dx));line(c,-13,0,5,0,'#34403d',4);line(c,-12,0,5,0,'#ffe5a1',2);c.restore();}
    this.rally(c,state);
    this.castlePreview(c,state,ui);
    this.effects.draw(c);
    c.restore();
    // Camera: one transform for world drawing, so hit testing is its exact inverse.
    const v=view.getContext('2d'),cam=ui.camera;
    v.setTransform(1,0,0,1,0,0);v.fillStyle='#141c1d';v.fillRect(0,0,view.width,view.height);
    const shakeX=this.effects.shake>0?Math.sin(this.visualTime*145)*this.effects.shake:0,shakeY=this.effects.shake>0?Math.cos(this.visualTime*123)*this.effects.shake*.6:0;
    v.setTransform(cam.zoom,0,0,cam.zoom,-cam.x*cam.zoom+shakeX,-cam.y*cam.zoom+shakeY);
    v.imageSmoothingEnabled=cam.zoom<1;
    v.drawImage(this.world,0,0);
    v.setTransform(1,0,0,1,0,0);
    this.edgeWarnings(v,state,cam);
    if(state.phase==='siege'&&state.speed===0){v.fillStyle='#11202475';v.fillRect(0,0,view.width,view.height);v.fillStyle='#f0dfac';v.font='24px Georgia';v.textAlign='center';v.fillText('PAUSED',view.width/2,70);v.font='12px system-ui';v.fillText('P TO RESUME',view.width/2,93);v.textAlign='left';}
  }
  roads(c,state) {
    const roads=state.castle?.roads??{};
    for(const [key,type] of Object.entries(roads)) {
      const [x,y]=key.split(',').map(Number),[fill,edge]=ROAD_STYLE[type]??ROAD_STYLE.dirt,px=x*TILE,py=y*TILE;
      c.fillStyle=fill;c.fillRect(px,py,TILE,TILE);
      if(type==='paved') {c.strokeStyle=edge;c.lineWidth=1;for(let i=0;i<2;i++)for(let j=0;j<2;j++)c.strokeRect(px+i*10+(j%2)*3+1,py+j*10+1,8,8);}
      else if(type==='courtyard') {c.strokeStyle=edge;c.lineWidth=1;c.strokeRect(px+.5,py+.5,TILE-1,TILE-1);circle(c,px+10,py+10,1.5,edge);}
      else {for(let i=0;i<3;i++) c.fillStyle=edge,c.fillRect(px+hash(x,y,i)*16,py+hash(x,y,i+7)*16,3,2);}
    }
  }
  keepZone(c) {
    const z=CASTLE_MAP.zone,pulse=.5+Math.sin(this.visualTime*3)*.25;
    c.save();c.fillStyle=`rgba(240,210,140,${.08+pulse*.06})`;c.fillRect(z.x*TILE,z.y*TILE,z.w*TILE,z.h*TILE);
    c.setLineDash([8,6]);c.strokeStyle=`rgba(244,214,150,${.5+pulse*.4})`;c.lineWidth=3;c.strokeRect(z.x*TILE,z.y*TILE,z.w*TILE,z.h*TILE);c.setLineDash([]);
    c.fillStyle='#f6e4b2';c.font='bold 16px Georgia';c.textAlign='center';c.fillText('PLACE YOUR KEEP HERE',(z.x+z.w/2)*TILE,(z.y+z.h/2)*TILE);c.restore();
  }
  ruin(c,s) {
    const x=s.x*TILE,y=s.y*TILE,w=s.w*TILE,h=s.h*TILE;
    c.save();c.fillStyle='#3d363080';c.fillRect(x,y,w,h);c.strokeStyle='#c99073';c.setLineDash([4,3]);c.strokeRect(x+1,y+1,w-2,h-2);c.setLineDash([]);
    line(c,x+5,y+5,x+w-5,y+h-5,'#a4775f90',2);line(c,x+w-5,y+5,x+5,y+h-5,'#a4775f90',2);
    c.fillStyle='#e5c3a8';c.font='9px system-ui';c.textAlign='center';c.fillText('RUINS',x+w/2,y+h/2+3);c.restore();
  }
  castleStructure(c,s,state) {
    const x=s.x*TILE,y=s.y*TILE,w=s.w*TILE,h=s.h*TILE,health=s.hp/s.maxHp;
    const custom={barracks:1,armory:1,blacksmith:1,stables:1,depot:1,lowwall:1,stairs:1,forager:1,woodcutter:1,stonemason:1};
    if(s.type==='tower'&&s.variant==='watch') {this.watchtower(c,s,state);this.stockBadge(c,s,state);return;}
    if(!custom[s.type]) {
      this.structure(c,s,state);
      if(s.type==='highwall') {c.save();c.fillStyle='#2b302c55';c.fillRect(x+4,y+15,18,7);c.fillStyle=health>.5?'#9b9886':'#837c69';c.fillRect(x,y,20,20);c.fillStyle='#ddd3b2';for(let i=0;i<4;i++)c.fillRect(x+i*5,y-3,4,5);c.strokeStyle='#4f554b';c.lineWidth=2;c.strokeRect(x+1,y+1,18,18);line(c,x+1,y+8,x+19,y+8,'#6a6d5f',1);line(c,x+1,y+14,x+19,y+14,'#6a6d5f',1);c.restore();}
      if(s.type==='oil') {const charges=Math.floor((s.stock?.ammo??0)/CONFIG.castle.oil.ammoPerCharge);circle(c,x+10,y+10,6.5,'#2c2a26');circle(c,x+10,y+10,4.5,charges>0||state.phase==='prep'?'#d98a3a':'#5b4a38');if(charges>0&&state.phase==='siege'){c.save();c.globalAlpha=.4+Math.sin(this.visualTime*5+s.x)*.2;circle(c,x+10,y+10,8,'#ffb45a55');c.restore();}line(c,x+3,y+4,x+17,y+4,'#a7a08a',2);}
      if(s.type==='gate'&&s.murderHoles) {c.save();for(const [dx,dy] of [[6,6],[14,6],[6,14],[14,14]]) circle(c,x+dx,y+dy,1.8,'#141614');c.strokeStyle='#d5b16c';c.lineWidth=1.5;c.strokeRect(x-1,y-1,22,22);c.restore();}
    } else {
      c.fillStyle='#17201f55';c.fillRect(x+4,y+5,w,h);
      if(s.type==='lowwall') {
        const n=d=>state.structures.some(a=>alive(a)&&a.type==='lowwall'&&a.x===s.x+d[0]&&a.y===s.y+d[1]);
        c.fillStyle='#a8a189';c.fillRect(x+6,y+6,8,8);
        for(const d of [[1,0],[-1,0],[0,1],[0,-1]]) if(n(d)) c.fillRect(x+(d[0]>0?10:d[0]<0?0:6),y+(d[1]>0?10:d[1]<0?0:6),d[0]?10:8,d[1]?10:8);
        line(c,x+6,y+7,x+14,y+7,'#d8cfae',1.5);
      } else if(s.type==='stairs') {
        c.fillStyle='#8c8673';c.fillRect(x+2,y+2,16,16);for(let i=0;i<5;i++) line(c,x+3,y+4+i*3,x+17,y+4+i*3,i%2?'#5e5b4e':'#cfc6a5',1.4);
      } else if(s.type==='barracks') {
        c.fillStyle='#b7a789';c.fillRect(x+2,y+8,w-4,h-10);c.fillStyle='#7d3f35';c.beginPath();c.moveTo(x,y+12);c.lineTo(x+8,y+1);c.lineTo(x+w-8,y+1);c.lineTo(x+w,y+12);c.closePath();c.fill();
        line(c,x+10,y+3,x+w-10,y+3,'#b5675a',2);for(let i=0;i<3;i++){c.fillStyle='#3b4038';c.fillRect(x+10+i*18,y+h-14,8,12);}
        line(c,x+w/2-6,y+16,x+w/2+6,y+30,'#d9cfa8',2);line(c,x+w/2+6,y+16,x+w/2-6,y+30,'#d9cfa8',2);
      } else if(s.type==='armory') {
        c.fillStyle='#8f9488';c.fillRect(x+2,y+6,w-4,h-8);c.fillStyle='#4f5a5b';c.fillRect(x,y+2,w,8);for(let i=0;i<4;i++){c.fillStyle='#d1cbb1';c.fillRect(x+i*10+1,y-1,6,4);}
        for(let i=0;i<5;i++) line(c,x+12+i*4,y+15,x+14+i*4,y+33,'#e3d6a3',1.5);line(c,x+10,y+24,x+34,y+24,'#7c5b3a',3);
      } else if(s.type==='blacksmith') {
        c.fillStyle='#6f655a';c.fillRect(x+2,y+9,w-4,h-11);c.fillStyle='#3b3a37';c.beginPath();c.moveTo(x,y+14);c.lineTo(x+w/2,y+2);c.lineTo(x+w,y+14);c.closePath();c.fill();
        c.fillStyle='#4c4a45';c.fillRect(x+w-12,y-4,7,14);if(state.phase==='siege'){c.save();c.globalAlpha=.5;circle(c,x+w-8,y-8-Math.sin(this.visualTime*2)*2,4,'#aaa59a');c.restore();}
        c.fillStyle='#262624';c.fillRect(x+10,y+22,18,6);c.fillRect(x+14,y+28,10,6);circle(c,x+30,y+30,3,'#f0973e');
      } else if(s.type==='stables') {
        c.fillStyle='#9c7650';c.fillRect(x+2,y+9,w-4,h-11);for(let i=6;i<w-4;i+=6) line(c,x+i,y+12,x+i,y+h-3,'#c79d6c',1);
        c.fillStyle='#5d4b37';c.beginPath();c.moveTo(x,y+13);c.lineTo(x+w/2,y);c.lineTo(x+w,y+13);c.closePath();c.fill();
        c.strokeStyle='#e2c88f';c.lineWidth=2.5;c.beginPath();c.arc(x+w/2,y+26,6,Math.PI*.15,Math.PI*.85,true);c.stroke();
      } else if(s.type==='forager'||s.type==='woodcutter'||s.type==='stonemason') {
        this.hut(c,s);
      } else if(s.type==='depot') {
        c.fillStyle='#6d6a55';c.fillRect(x+1,y+1,w-2,h-2);
        for(const [dx,dy,sz] of [[4,4,14],[20,6,14],[8,20,14],[23,22,12]]){c.fillStyle='#b48a56';c.fillRect(x+dx,y+dy,sz,sz);c.strokeStyle='#6a4d2e';c.lineWidth=1.2;c.strokeRect(x+dx+.5,y+dy+.5,sz-1,sz-1);line(c,x+dx,y+dy,x+dx+sz,y+dy+sz,'#6a4d2e',1);}
      }
      if(health<.95) bar(c,x+w/2,y-8,Math.max(20,w),s.hp,s.maxHp);
    }
    this.stockBadge(c,s,state);
  }
  // Production huts: thatched (forager, woodcutter) or slate (stonemason).
  hut(c,s) {
    const x=s.x*TILE,y=s.y*TILE,w=s.w*TILE,h=s.h*TILE,stone=s.type==='stonemason';
    c.fillStyle=stone?'#8b8879':'#9a7a52';c.fillRect(x+4,y+12,w-14,h-15);
    for(let i=0;i<3;i++) line(c,x+5,y+17+i*7,x+w-11,y+17+i*7,stone?'#6b695d':'#7a5c3a',1);
    c.fillStyle=stone?'#55585a':'#c9a85e';c.beginPath();c.moveTo(x+1,y+15);c.lineTo(x+(w-10)/2+2,y+2);c.lineTo(x+w-7,y+15);c.closePath();c.fill();
    if(!stone) for(let i=0;i<5;i++) line(c,x+5+i*5,y+13,x+9+i*4,y+5,'#a7894a',1);
    c.fillStyle='#2f2a22';c.fillRect(x+(w-10)/2-1,y+h-11,6,8);
    if(s.type==='forager') {for(const [dx,dy] of [[w-8,h-8],[w-5,h-14]]) {circle(c,x+dx,y+dy,3.2,'#7b5a37');circle(c,x+dx,y+dy-1,1.3,'#c3424a');circle(c,x+dx+1.5,y+dy,1.1,'#d65a5a');}}
    if(s.type==='woodcutter') {for(let i=0;i<3;i++){circle(c,x+w-6,y+h-5-i*4,2.2,'#8a6a42');circle(c,x+w-6,y+h-5-i*4,1,'#c9a36a');}line(c,x+w-12,y+10,x+w-4,y+18,'#cfcfc4',1.5);}
    if(s.type==='stonemason') {c.fillStyle='#b8b5a6';c.fillRect(x+w-10,y+h-10,7,6);c.fillRect(x+w-8,y+h-16,6,5);c.strokeStyle='#5a5a52';c.lineWidth=1;c.strokeRect(x+w-9.5,y+h-9.5,6,5);}
    if(s.hp<s.maxHp*.95) bar(c,x+w/2,y-8,Math.max(20,w),s.hp,s.maxHp);
  }
  watchtower(c,s,state) {
    const x=s.x*TILE,y=s.y*TILE,health=s.hp/s.maxHp;
    c.fillStyle='#17201f55';c.fillRect(x+4,y+5,20,20);
    for(const dx of [3,15]) {c.fillStyle='#6d5134';c.fillRect(x+dx,y+3,3,16);}
    line(c,x+4,y+16,x+16,y+5,'#5a4229',1.5);line(c,x+16,y+16,x+4,y+5,'#5a4229',1.5);
    c.fillStyle=health>.5?'#a07a4c':'#86663f';c.fillRect(x-1,y-2,22,8);
    for(let i=0;i<5;i++) line(c,x+i*4+1,y-2,x+i*4+1,y+6,'#6f5232',1);
    c.fillStyle='#7d4b34';c.beginPath();c.moveTo(x-2,y-2);c.lineTo(x+10,y-10);c.lineTo(x+22,y-2);c.closePath();c.fill();
    if(state.phase==='siege'&&!s.outOfAmmo) circle(c,x+10,y+2,1.6,'#f1dfa5');
    if(health<.95) bar(c,x+10,y-16,20,s.hp,s.maxHp);
  }
  // Construction sites: staked outline, then timber frame, then the walls rise.
  project(c,p,state) {
    const x=p.x*TILE,y=p.y*TILE,w=p.w*TILE,h=p.h*TILE,q=Math.min(1,p.workDone/p.workRequired);
    c.save();
    c.fillStyle='#6f5d4555';c.fillRect(x+1,y+1,w-2,h-2);
    c.setLineDash([3,3]);c.strokeStyle=p.status==='blocked'?'#ff8f73':'#e7cf98';c.lineWidth=1.2;c.strokeRect(x+1.5,y+1.5,w-3,h-3);c.setLineDash([]);
    for(const [px,py] of [[x+2,y+2],[x+w-4,y+2],[x+2,y+h-4],[x+w-4,y+h-4]]) {c.fillStyle='#8c6a42';c.fillRect(px,py,2.5,2.5);}
    if(q>=1/3) {
      c.strokeStyle='#a98455';c.lineWidth=2;
      for(let i=1;i<Math.max(2,p.w*2);i++) line(c,x+i*w/Math.max(2,p.w*2),y+3,x+i*w/Math.max(2,p.w*2),y+h-3,'#a98455',1.6);
      line(c,x+3,y+h*.35,x+w-3,y+h*.35,'#a98455',1.4);
    }
    if(q>=2/3) {
      const rise=(q-2/3)*3;c.globalAlpha=.55+rise*.35;
      c.fillStyle=['wall','highwall','tower','oil','gate','stonemason','armory','blacksmith'].includes(p.tool)?'#a39f8c':'#b58f5e';
      c.fillRect(x+3,y+h-3-(h-6)*rise,w-6,(h-6)*rise);c.globalAlpha=1;
    }
    bar(c,x+w/2,y-6,Math.max(16,w-4),q,1,'#e2c37a');
    if(state.phase==='prep'&&p.status==='building'&&Math.sin(this.visualTime*9+p.x)>.6) circle(c,x+w-4,y+4,1.8,'#f8e7b0');
    c.restore();
  }
  villager(c,v) {
    const x=v.x*TILE,y=v.y*TILE,moving=v.status==='walking'||v.status==='arriving'||v.status==='leaving';
    const bob=moving?Math.sin(this.visualTime*11+x*.3)*1.1:0,work=v.status==='working';
    const tunic={food:'#8fae5f',timber:'#a7784a',stone:'#9a9a90',build:'#d3a35a'}[v.job]??'#b9ae92';
    c.save();
    if(v.status==='leaving') c.globalAlpha=.55;
    circle(c,x,y+3,3.6,'#22302b80');
    c.fillStyle=tunic;c.fillRect(x-2,y-2+bob,4,6);circle(c,x,y-4.5+bob,2.3,'#d9be98');
    if(work) {const a=Math.sin(this.visualTime*10+x)*.8;line(c,x+2,y-1,x+2+Math.cos(a)*4,y-1-Math.abs(Math.sin(a))*4,'#e6dcc0',1.2);}
    if(v.status==='arriving') {c.fillStyle='#7b5a37';c.fillRect(x-5,y-3+bob,3,4);}
    c.restore();
  }
  stockBadge(c,s,state) {
    if(!state.castle) return;
    const x=s.x*TILE,y=s.y*TILE,w=s.w*TILE,h=s.h*TILE;
    const cap=capacity(s,'ammo'),rcap=capacity(s,'repair');
    if(!cap&&!rcap) return;
    if(state.phase==='siege'||['armory','blacksmith','depot','keep'].includes(s.type)) {
      if(cap) bar(c,x+w/2,y+h+1,Math.max(16,w-4),s.stock?.ammo??0,cap,'#e5c56b');
      if(rcap) bar(c,x+w/2,y+h+5,Math.max(16,w-4),s.stock?.repair??0,rcap,'#8ec3d1');
    }
    if(state.phase!=='siege') return;
    const empty=cap&&(s.stock?.ammo??0)<1;
    if(s.supplyStatus==='cutoff'||empty&&['tower','oil','stairs','gate'].includes(s.type)) {
      const pulse=.6+Math.sin(this.visualTime*6)*.4;c.save();c.globalAlpha=pulse;c.fillStyle='#2a1612';c.font='bold 9px system-ui';c.textAlign='center';
      const text=s.supplyStatus==='cutoff'?'CUT OFF':'NO AMMO';const tw=c.measureText(text).width+6;c.fillRect(x+w/2-tw/2,y-20,tw,11);c.fillStyle='#ff9a7a';c.fillText(text,x+w/2,y-12);c.restore();
    } else if(s.supplyStatus==='enroute') {
      c.save();c.fillStyle='#f3dc93';c.font='bold 10px system-ui';c.textAlign='center';c.fillText('▾',x+w/2,y-12+Math.sin(this.visualTime*5)*2);c.restore();
    }
  }
  battlementAccess(c,state,ui) {
    c.save();
    for(const node of wallNetwork(state)) {
      const x=(node.x+.5)*TILE,y=(node.y+.5)*TILE;
      if(node.access){c.strokeStyle='#a8e4c0';c.lineWidth=2;c.strokeRect(x-5,y-5,10,10);line(c,x-4,y+3,x+4,y-3,'#cff2bd',1.5);}
      else {c.fillStyle='#8fc4b230';c.fillRect(x-3,y-3,6,6);}
    }
    c.restore();
  }
  porter(c,p) {
    const x=p.x*TILE,y=p.y*TILE-(p.layer===1?5:0),bob=p.status==='idle'?0:Math.sin(this.visualTime*12+x)*1.2;
    c.save();circle(c,x,y+3,5,'#263630');
    if(p.cart){c.fillStyle='#7b5a37';c.fillRect(x-8,y-1,9,7);circle(c,x-6,y+7,2,'#2b2b25');circle(c,x-1,y+7,2,'#2b2b25');}
    c.fillStyle='#c7a46a';c.fillRect(x-2.5,y-2+bob,5,7);circle(c,x,y-5+bob,2.8,'#d8bc97');
    if(p.carrying){c.fillStyle=p.carrying.resource==='repair'?'#8ec3d1':'#e5c56b';c.fillRect(x+1,y-6+bob,6,5);c.strokeStyle='#4b3b25';c.lineWidth=1;c.strokeRect(x+1.5,y-5.5+bob,5,4);}
    if(p.status==='repairing'){line(c,x+4,y-8,x+9,y-3+Math.sin(this.visualTime*14)*2,'#e8e3d0',1.5);}
    c.restore();
  }
  emptyQuiver(c,g){c.save();c.fillStyle='#ff9a7a';c.font='bold 8px system-ui';c.textAlign='center';c.fillText('LOW',g.x*TILE,g.y*TILE-16);c.restore();}
  rallyMark(c,g){c.save();c.strokeStyle='#ffd77a';c.lineWidth=1.2;c.beginPath();c.arc(g.x*TILE,g.y*TILE+2,8,0,TAU);c.stroke();c.restore();}
  burning(c,e){c.save();c.globalAlpha=.7;for(let i=0;i<3;i++)circle(c,e.x*TILE+(i-1)*3,e.y*TILE-8-Math.abs(Math.sin(this.visualTime*9+i))*4,2,i%2?'#ffb24f':'#ff6c3a');c.restore();}
  collectSplashes(state,dt) {
    const events=state.events||[];
    if(events.length<this.lastEventCount) {this.lastEventCount=0;this.splashes=[];}
    for(let i=this.lastEventCount;i<events.length;i++) {const e=events[i];if(e.type==='oilSplash') this.splashes.push({x:e.x,y:e.y,r:e.radius,age:0});}
    this.lastEventCount=events.length;
    for(const s of this.splashes) s.age+=dt;
    this.splashes=this.splashes.filter(s=>s.age<6).slice(-12);
  }
  oilEffects(c,state) {
    for(const s of this.splashes) {const q=Math.min(1,s.age/.25),fade=Math.max(0,1-s.age/6);c.save();c.globalAlpha=.55*fade;c.fillStyle='#3e2c17';c.beginPath();c.ellipse(s.x*TILE,s.y*TILE,s.r*TILE*q,s.r*TILE*.8*q,0,0,TAU);c.fill();c.globalAlpha=.35*fade*(s.age<2?1:.5);c.fillStyle='#ff9b3b';c.beginPath();c.ellipse(s.x*TILE,s.y*TILE,s.r*TILE*q*.7,s.r*TILE*.55*q,0,0,TAU);c.fill();c.restore();}
    for(const s of state.structures) if(s.type==='oil'&&s.oilPour>0) {
      const q=1-s.oilPour/CONFIG.castle.oil.pour,x=(s.x+.5)*TILE,y=(s.y+.5)*TILE,r=CONFIG.castle.oil.radius*TILE;
      c.save();c.strokeStyle='#ffcf7a';c.lineWidth=1.5;c.setLineDash([4,4]);c.beginPath();c.arc(x,y,r,0,TAU);c.stroke();c.setLineDash([]);
      for(let i=0;i<8;i++){const a=i/8*TAU+this.visualTime;const len=r*q;c.strokeStyle=i%2?'#ffb347':'#e0752e';c.lineWidth=3-q*1.5;c.beginPath();c.moveTo(x,y);c.lineTo(x+Math.cos(a)*len,y+Math.sin(a)*len);c.stroke();}
      circle(c,x,y,5+q*4,'#ffdd8a');c.restore();
    }
  }
  rally(c,state) {
    const r=state.castle?.rally;if(!r?.active) return;
    const x=r.x*TILE,y=r.y*TILE,pulse=(this.visualTime*.8)%1;
    c.save();c.strokeStyle=`rgba(255,215,122,${.8-pulse*.7})`;c.lineWidth=4;c.beginPath();c.arc(x,y,CONFIG.castle.rally.radius*TILE*pulse,0,TAU);c.stroke();
    c.strokeStyle='#ffd77a66';c.lineWidth=2;c.setLineDash([6,6]);c.beginPath();c.arc(x,y,CONFIG.castle.rally.radius*TILE,0,TAU);c.stroke();c.setLineDash([]);
    c.fillStyle='#ffe7a8';c.font='bold 13px Georgia';c.textAlign='center';c.fillText(`RALLY · ${Math.ceil(r.remaining)} s`,x,y-48);c.restore();
  }
  supplyOverlay(c,state,data) {
    const color={fast:'#8fe08a',slow:'#f2c25c',far:'#f08a5c',blocked:'#ff5d5d'};
    c.save();c.lineJoin='round';c.lineCap='round';
    for(const r of data.routes) {
      if(!r.reachable) {const x=(r.x+.5)*TILE,y=(r.y+.5)*TILE;c.strokeStyle=color.blocked;c.lineWidth=3;line(c,x-7,y-7,x+7,y+7,color.blocked,3);line(c,x+7,y-7,x-7,y+7,color.blocked,3);continue;}
      c.strokeStyle='#10161788';c.lineWidth=6;c.beginPath();r.path.forEach((p,i)=>i?c.lineTo(p.x*TILE,p.y*TILE):c.moveTo(p.x*TILE,p.y*TILE));c.stroke();
      c.strokeStyle=color[r.status];c.lineWidth=3;c.setLineDash(r.status==='fast'?[]:[7,4]);c.beginPath();r.path.forEach((p,i)=>i?c.lineTo(p.x*TILE,p.y*TILE):c.moveTo(p.x*TILE,p.y*TILE));c.stroke();c.setLineDash([]);
      for(const p of r.path) if(p.wall) circle(c,p.x*TILE,p.y*TILE,2,'#dff7ff');
      const end=r.path.at(-1)??{x:r.x+.5,y:r.y+.5};
      c.fillStyle='#111a1bdd';c.font='bold 11px system-ui';const text=`${r.eta}s${r.cart?' · cart':''}`,tw=c.measureText(text).width+8;c.fillRect(end.x*TILE-tw/2,end.y*TILE-26,tw,15);c.fillStyle=color[r.status];c.textAlign='center';c.fillText(text,end.x*TILE,end.y*TILE-15);c.textAlign='left';
    }
    for(const b of data.bottlenecks) {c.strokeStyle='#ff9f4a';c.lineWidth=2;c.beginPath();c.arc(b.x*TILE,b.y*TILE,7,0,TAU);c.stroke();c.fillStyle='#ffcf9a';c.font='bold 9px system-ui';c.fillText('!',b.x*TILE-1.5,b.y*TILE+3);}
    c.restore();
  }
  castlePreview(c,state,ui) {
    if(!ui.hover||!ui.tool||!['prep','siege'].includes(state.phase)) return;
    for(const cell of ui.previewCells||[]) {
      const r=cell.result??cell,valid=r.ok??r.valid,x=cell.x,y=cell.y,w=cell.w??1,h=cell.h??1;
      c.fillStyle=ui.tool==='demolish'?'#f4ab6855':ui.tool==='repair'?'#8acbd955':valid?'#b0df9855':'#ed765966';
      c.fillRect(x*TILE,y*TILE,w*TILE,h*TILE);c.strokeStyle=valid?'#d6f6b5':'#ffc2a2';c.lineWidth=1.5;c.strokeRect(x*TILE+.75,y*TILE+.75,w*TILE-1.5,h*TILE-1.5);
      if(r.autoGate&&valid){c.fillStyle='#e0faff';c.font='bold 13px system-ui';c.textAlign='center';c.fillText('╫',x*TILE+10,y*TILE+15);c.textAlign='left';}
    }
    const first=ui.previewCells?.[0];
    if(first&&(first.w??1)>1) {
      const r=first.result??first,x=first.x*TILE,y=first.y*TILE;
      c.save();c.font='bold 11px system-ui';const lines=[`${r.cost??0} G`,...(r.bonuses??[]).map(b=>'＋ '+b)];
      const width=Math.max(...lines.map(t=>c.measureText(t).width))+10;c.fillStyle='#101818dd';c.fillRect(x,y-16-lines.length*13,width,lines.length*13+6);
      lines.forEach((t,i)=>{c.fillStyle=i?'#bfe8a8':'#f0d28a';c.fillText(t,x+5,y-16-lines.length*13+13+i*13);});c.restore();
    }
    if(['tower','watchtower'].includes(ui.tool)) {const range=CONFIG.tower.range+(ui.tool==='watchtower'?CONFIG.castle.watchtower.range:0);c.save();c.fillStyle='#afd5c116';c.strokeStyle='#cce0c18a';c.beginPath();c.arc((ui.hover.x+.5)*TILE,(ui.hover.y+.5)*TILE,range*TILE,0,TAU);c.fill();c.stroke();c.restore();}
    if(['forager','woodcutter','stonemason'].includes(ui.tool)) {const r=CONFIG.castle.economy.jobs[ui.tool].radius,x=ui.hover.x,y=ui.hover.y;c.save();c.setLineDash([5,4]);c.strokeStyle=ui.tool==='stonemason'?'#d9d6c6aa':'#a9e39aaa';c.lineWidth=1.5;c.strokeRect((x-r)*TILE,(y-r)*TILE,(2+2*r)*TILE,(2+2*r)*TILE);c.restore();}
    if(ui.tool==='oil'||ui.hoverOil) {const p=ui.hoverOil??ui.hover;c.save();c.strokeStyle='#ffb45a';c.setLineDash([4,4]);c.beginPath();c.arc((p.x+.5)*TILE,(p.y+.5)*TILE,CONFIG.castle.oil.radius*TILE,0,TAU);c.stroke();c.restore();}
  }
  // Off-screen attack directions are pinned to the viewport edge during battle.
  edgeWarnings(v,state,cam) {
    if(state.phase!=='siege') return;
    const live=state.enemies.filter(e=>e.hp>0);
    const groups=new Map();
    for(const e of live) {
      const sx=(e.x*TILE-cam.x)*cam.zoom,sy=(e.y*TILE-cam.y)*cam.zoom;
      if(sx>=0&&sy>=0&&sx<=VIEW.width&&sy<=VIEW.height) continue;
      const key=`${Math.round(Math.max(0,Math.min(VIEW.width,sx))/160)},${Math.round(Math.max(0,Math.min(VIEW.height,sy))/160)}`;
      const g=groups.get(key)??{x:0,y:0,n:0};g.x+=Math.max(14,Math.min(VIEW.width-14,sx));g.y+=Math.max(14,Math.min(VIEW.height-14,sy));g.n++;groups.set(key,g);
    }
    v.save();v.font='bold 11px system-ui';v.textAlign='center';
    for(const g of groups.values()) {const x=g.x/g.n,y=g.y/g.n;circle(v,x,y,11,'#7a2b22dd');v.fillStyle='#ffd9c2';v.fillText(String(g.n),x,y+4);}
    v.restore();
  }
}
