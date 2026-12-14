import test from 'node:test';
import assert from 'node:assert/strict';
import { ZombieRenderer } from '../src/render/zombie-renderer.js';
import { zombieGame, zombieGameAt, line } from './zombie-helpers.js';

// Regression: a gate built through construction left the wall it replaced on
// the same tile; the renderer's gate strain marks then passed that wall to
// pressureStatus() and every frame threw (`ruleOf(...)` undefined).
const ok=r=>{assert.equal(r.ok,true,r.reason);return r;};
const atTile=(g,x,y)=>g.z.structures.filter(s=>s.x===x&&s.y===y);

test('gate overlap: a constructed gate replaces the wall it is cut into',()=>{
  const g=zombieGame();line(g,'wall',25,36,37,36);
  const wall=atTile(g,31,36)[0],p=ok(g.api.plan('gate',31,36)).project;ok(g.api.approveProject(p.id));
  assert.equal(p.tiles[0].done,true);
  assert.deepEqual(atTile(g,31,36).map(s=>s.type),['gate']);
  assert.equal(g.z.structures.some(s=>s.id===wall.id),false);
});

test('gate overlap: a constructed High Gate replaces its high wall; a saved castle reloads',()=>{
  const g=zombieGameAt(4);line(g,'highwall',25,36,37,36);
  const p=ok(g.api.plan('highgate',31,36)).project;ok(g.api.approveProject(p.id));
  assert.equal(p.tiles[0].done,true);
  assert.deepEqual(atTile(g,31,36).map(s=>s.type),['highgate']);
  assert.equal(ok(zombieGame(9).api.loadZombie(g.api.saveZombie())).ok,true);
});

test('gate overlap: a save already holding the leftover wall loads with the gate only',()=>{
  const g=zombieGame();line(g,'wall',25,36,37,36);
  const p=ok(g.api.plan('gate',31,36)).project;ok(g.api.approveProject(p.id));
  // Recreate the bad save the old completion path wrote: wall first, gate after.
  g.z.structures.unshift({id:g.state.nextId++,type:'wall',x:31,y:36,hp:wallHp(g),maxHp:wallHp(g),cost:10,destroyed:false,rubble:false});
  const legacy=JSON.parse(g.api.saveZombie()); legacy.version=5; delete legacy.state.zombie.reserve;
  const copy=zombieGame(9);ok(copy.api.loadZombie(JSON.stringify(legacy)));
  assert.deepEqual(atTile(copy,31,36).map(s=>s.type),['gate']);
});
function wallHp(g){return g.z.structures.find(s=>s.type==='wall').maxHp;}

test('gate overlap: strain marks survive overlapping coordinates and keep one mark per gatehouse',()=>{
  const gate=(id,x,y,extra={})=>({id,type:'gate',x,y,hp:100,maxHp:100,open:false,destroyed:false,_gateStress:30,_gatePressure:30,_gateCrowd:8,...extra});
  const structures=[
    // Non-gate pieces listed first, on the same tiles as the gates after them.
    {id:1,type:'wall',x:31,y:36,hp:50,maxHp:50},
    {id:2,type:'farm',x:32,y:36,hp:30,maxHp:30,building:9},
    {id:3,type:'house',x:40,y:20,hp:30,maxHp:30,building:10},
    {id:4,type:'granary',x:20,y:20,hp:30,maxHp:30,building:11},
    {id:5,type:'wall',x:30,y:36,hp:50,maxHp:50},{id:6,type:'wall',x:33,y:36,hp:50,maxHp:50},
    gate(7,31,36),gate(8,32,36),
    // Open, destroyed and broken gates never get a mark.
    gate(12,10,10,{open:true}),gate(13,12,10,{destroyed:true}),gate(14,14,10,{hp:0}),
  ];
  const z={structures,keep:{x:28,y:28,w:8,h:6}},marks=[];
  const fake={byTile:new Map(structures.map(s=>[s.y*64+s.x,s])),time:0,
    gateAxis:ZombieRenderer.prototype.gateAxis,strainMark:(c,x,y,stage)=>marks.push(stage)};
  assert.doesNotThrow(()=>ZombieRenderer.prototype.strainMarks.call(fake,{},z));
  assert.equal(marks.length,1,'one mark for the two-leaf gatehouse');
  assert.equal(marks[0],2,'straining under a crowd above hold');
});
