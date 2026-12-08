import test from 'node:test';
import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { CONFIG } from '../src/config.js';
import { zombieGame, quietSiege, zombie } from './zombie-helpers.js';
import { createZombieState, zombieApi } from '../src/sim/zombie/zombie.js';

test('zombie: 600 live zombies run 3600 fixed ticks in under twenty seconds',()=>{
  const g=zombieGame();quietSiege(g);g.z.archers=[];
  // A durable keep and no shooters prevent an early result or a falling live
  // count from making this benchmark cheaper than its advertised workload.
  g.z.keep.hp=g.z.keep.maxHp=1e9;
  for(let y=2;y<12;y++) for(let x=2;x<62;x++) zombie(g,x,y,{hp:1e9,maxHp:1e9});
  assert.equal(g.z.zombies.length,600);
  const started=performance.now();
  g.api.step(60);
  const elapsed=performance.now()-started;
  assert.equal(g.state.tick,3600);
  assert.equal(g.state.phase,'siege');
  assert.equal(g.z.zombies.filter(z=>z.hp>0&&!z.neutralised).length,600);
  assert.ok(elapsed<20_000,`3600 ticks with 600 live zombies took ${(elapsed/1000).toFixed(2)} s`);
  assert.ok(3600/(elapsed/1000)>180,'minimum simulation tick budget');
});

const median=values=>[...values].sort((a,b)=>a-b)[Math.floor(values.length/2)];
function constructionGame() {
  const state=createZombieState(7);
  return {state,api:zombieApi(()=>state,()=>{},()=>{})};
}

function constructionRingSample() {
  const {state,api}=constructionGame(),timings={};
  const measure=(name,fn)=>{
    const start=performance.now(),result=fn();
    timings[name]=performance.now()-start;
    return result;
  };
  // Keep this workload equivalent to .ai/perf-plan.mjs, including cold forecasts
  // before and after approval and the ordinary starting labour/salvage budget.
  const sides=[[21,21,41,21],[41,22,41,41],[40,41,21,41],[21,40,21,22]];
  sides.forEach((side,i)=>{
    const result=measure(`planLine ${i+1}`,()=>api.planLine('wall',...side));
    assert.equal(result.ok,true,result.reason);
    assert.equal(result.rejected.length,0);
    assert.equal(result.project.tiles.length,[21,20,20,19][i]);
  });
  for(const [type,x,y] of [['house',24,24],['farm',44,30]]) {
    const result=measure(`plan ${type}`,()=>api.plan(type,x,y));
    assert.equal(result.ok,true,result.reason);
    assert.equal(result.project.tiles.length,1);
  }
  assert.equal(state.zombie.projects.reduce((n,p)=>n+p.tiles.length,0),82);
  assert.equal(measure('forecast before',()=>api.constructionForecast()).length,6);
  const approved=measure('approveAllAffordable',()=>api.approveAllAffordable());
  assert.equal(approved.ok,true,approved.reason);
  assert.equal(approved.approved.length,6);
  assert.equal(measure('forecast after',()=>api.constructionForecast()).length,6);
  const id=state.zombie.projects[3].id;
  assert.equal(measure('setPriority',()=>api.setPriority(id,'high')).ok,true);
  assert.equal(measure('moveProject',()=>api.moveProject(id,'up')).ok,true);
  return timings;
}

test('construction performance: ring planning and scheduling stay within interactive budgets',()=>{
  constructionRingSample(); // Warm code paths without warming the measured states' caches.
  const samples=Array.from({length:3},constructionRingSample);
  // Three times the desktop budgets leaves room for slower CI hosts. Compare
  // fresh-state medians so an isolated GC pause does not fail the benchmark.
  for(const name of Object.keys(samples[0])) {
    const limit=name.startsWith('plan')?75:name==='approveAllAffordable'?240:120;
    const elapsed=median(samples.map(sample=>sample[name]));
    assert.ok(elapsed<=limit,`${name} median ${elapsed.toFixed(2)} ms exceeds ${limit} ms`);
  }
});

function constructionScaleSample(count) {
  const {state,api}=constructionGame();
  // Four open-ground rows avoid terrain, the keep and its entrance. Individual
  // projects expose replay of earlier queue entries as well as per-tile cost.
  const start=performance.now();
  const results=Array.from({length:count},(_,i)=>api.plan('wall',7+i%50,20+2*Math.floor(i/50)));
  const elapsed=performance.now()-start;
  for(const result of results) {
    assert.equal(result.ok,true,result.reason);
    assert.equal(result.rejected.length,0);
    assert.equal(result.project.tiles.length,1);
  }
  assert.equal(state.zombie.projects.length,count);
  assert.equal(state.zombie.projects.reduce((n,p)=>n+p.tiles.length,0),count);
  return elapsed;
}

test('construction performance: quadrupling planned tiles stays below quadratic scaling',()=>{
  constructionScaleSample(50);
  constructionScaleSample(200);
  const small=[],large=[];
  for(let i=0;i<3;i++) {
    // Alternate order to avoid consistently favouring one fixture's warmup.
    if(i%2) {large.push(constructionScaleSample(200));small.push(constructionScaleSample(50));}
    else {small.push(constructionScaleSample(50));large.push(constructionScaleSample(200));}
  }
  const fifty=median(small),twoHundred=median(large),limit=fifty*8+5;
  assert.ok(twoHundred<=limit,
    `200 tiles took ${twoHundred.toFixed(2)} ms versus ${fifty.toFixed(2)} ms for 50; limit ${limit.toFixed(2)} ms`);
});
