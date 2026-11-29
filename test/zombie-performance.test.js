import test from 'node:test';
import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { CONFIG } from '../src/config.js';
import { zombieGame, quietSiege, zombie } from './zombie-helpers.js';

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
