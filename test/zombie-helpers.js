import assert from 'node:assert/strict';
import { createGame } from '../src/sim/campaign.js';
import { spawnZombie } from '../src/sim/zombie/combat.js';
import { encounterAt } from '../src/sim/zombie/encounters.js';
import { setInstantDeployment, serializeZombie } from '../src/sim/zombie/zombie.js';
import { CONFIG } from '../src/config.js';
import { applyKeepLevel } from '../src/sim/zombie/blueprints.js';

// Mechanics fixtures place soldiers on their posts at once; physical
// deployment has its own tests (zombie-active-prep.test.js).
// Builders (stage D) default to none here so job-count fixtures keep their
// meaning; blueprint tests opt in with { builders: n } or api.setBuilderCrew.
export function zombieGame(seed=123,{instant=true,builders=0}={}) {
  const crew=CONFIG.zombie.construction.builderCrew;
  CONFIG.zombie.construction.builderCrew=builders;
  let game;
  try { game=createGame({stage:'zombie',seed}); } finally { CONFIG.zombie.construction.builderCrew=crew; }
  if(instant) setInstantDeployment(game.state);
  const api=game.api.zombie, reserve=game.state.zombie.reserve;
  if(reserve?.length) {
    const result=api.deploy(reserve.map(a=>a.id),31,33);
    assert.equal(result.ok,true,result.reason);
    assert.equal(result.remaining.length,0,'starting garrison deploys');
  }
  return {game,api:game.api.zombie,get state(){return game.state;},get z(){return game.state.zombie;}};
}

// Isolate a late tool's mechanics at the siege where it is legal to build.
// Keep the starting garrison so the fixture's battle conditions stay fixed.
// Technology follows the keep level (DESIGN_DECISIONS 2026-12-23). Fixture
// convention, not a game rule: a siege-N fixture has the keep level a steady
// player would have by then (keep 2 at Siege 3, 3 at 5, 4 at 7, 5 at 9); keep
// upgrades themselves need no siege. Pass { keepLevel } to fix it.
export const fixtureKeepLevel = siegeIndex => [1, 3, 5, 7, 9].filter(s => s <= siegeIndex).length;
export function zombieGameAt(siegeIndex, seed=123, { keepLevel = null } = {}) {
  const g = zombieGame(seed);
  const { entries, count, announcement } = encounterAt(siegeIndex, seed);
  g.state.siegeIndex = siegeIndex;
  Object.assign(g.z, { survived: siegeIndex - 1, entries, totalZombies: count, announcement });
  const level = keepLevel ?? fixtureKeepLevel(siegeIndex);
  if (level > 1) applyKeepLevel(g.state, level);
  return g;
}

export function place(g,type,x,y,options) {
  // Scenario shorthand: erect the wall, then convert its own footprint.
  // Product conversion/refusal behavior is tested through api.place directly.
  if(['stairs','highstairs'].includes(type)&&!g.z.structures.some(s=>s.x===x&&s.y===y)) {
    const wall=g.api.place(type==='highstairs'?'highwall':'wall',x,y);
    assert.equal(wall.ok,true,wall.reason);
    g.api.completeBlueprints();
  }
  if(['stairs','highstairs'].includes(type)&&options===undefined) options={dir:['s','n','e','w'].find(dir=>g.api.preview(type,x,y,{dir}).ok)??'n'};
  const result=g.api.place(type,x,y,options);
  assert.equal(result.ok,true,`${type} (${x},${y}): ${result.reason??''}`);
  g.api.completeBlueprints();
  return g.z.structures.find(s=>s.x===x&&s.y===y&&!s.destroyed);
}

// Six distinct roof tiles: one archer per position.
export function postRoof(g,archers) {
  archers.forEach((a,i)=>assert.equal(g.api.post(a.id,30+i%3,30+Math.floor(i/3),1).ok,true));
}

export function line(g,type,x0,y0,x1,y1) {
  const result=g.api.placeLine(type,x0,y0,x1,y1);
  assert.equal(result.ok,true,`${type} line: ${result.reason??''}`);
  g.api.completeBlueprints();
  return result;
}

export function quietSiege(g) {
  assert.equal(g.api.startSiege().ok,true);
  g.z.schedule=[];
  g.z.spawnIndex=0;
  g.z.spawned=0;
  g.z.totalZombies=0;
}

export function zombie(g,x,y,options={}) {
  spawnZombie(g.state,{x,y});
  const unit=g.z.zombies.at(-1);
  Object.assign(unit,{x:x+.5,y:y+.5,layer:0,...options});
  delete unit.node;
  g.z.totalZombies=g.z.spawned;
  return unit;
}

export const tile=(x,y)=>y*64+x;
export const node=(x,y,layer=0)=>tile(x,y)+layer*4096;
export const at=(x,y,layer=0)=>({x:x+.5,y:y+.5,layer});
export function position(unit,x,y,layer=0) {
  Object.assign(unit,at(x,y,layer));
  delete unit.node;delete unit._moveTo;
}

export function until(g,predicate,seconds,dt=1/10) {
  for(let i=0;i<Math.ceil(seconds/dt)&&!predicate();i++) g.api.step(dt);
  return predicate();
}
// Player-built and starting structures, without the seeded salvage-site
// buildings every campaign map now carries (SPEC §16.32).
export const built=structures=>structures.filter(s=>s.type!=='salvagebuilding');

// ---- Continuous campaign helpers (DESIGN_DECISIONS 2026-12-21) ----

// An old-format save made from the current calm state: phase 'prep', a
// preparation countdown and dense, empty corpses, as v1–v12 saves held them.
// Callers then reshape the version-specific fields they are testing.
export function legacySave(g,version=12) {
  const saved=JSON.parse(serializeZombie(g.state));
  const s=saved.state,z=s.zombie;
  saved.version=version;s.phase='prep';
  z.prepRemaining=Math.min(z.horde.countdown,CONFIG.zombie.prep.seconds);
  for(const key of ['horde','ambient','alarm','hordeBlocked','keepHitAt']) delete z[key];
  delete s.checkpoint;delete s.results;
  z.zombies=[];
  // Saves from before keep levels (v10) had the level-1 keep.
  if(version<10&&z.keep) {
    z.keep.level=1;z.keep.hp=Math.min(z.keep.hp,CONFIG.zombie.keepHp);z.keep.maxHp=CONFIG.zombie.keepHp;
    z.keep.door.hp=Math.min(z.keep.door.hp,CONFIG.zombie.doorHp);z.keep.door.maxHp=CONFIG.zombie.doorHp;
  }
  if(z.blueprints) z.blueprints=z.blueprints.filter(bp=>bp.kind!=='keep');
  z.corpses=Object.fromEntries(Array.from({length:64*64},(_,t)=>[t,0]));
  return saved;
}

// Step until the active horde is defeated; returns whether it was.
export function untilHordeDefeated(g,seconds=600,dt=1/10) {
  const index=g.state.siegeIndex;
  return until(g,()=>g.state.siegeIndex>index||g.state.phase==='defeat',seconds,dt)&&g.state.siegeIndex>index;
}

// Defeat the active horde at once: every horde zombie dies and nothing more is
// scheduled. Rewards, checkpoint and countdown follow the live rules.
export function beatHorde(g) {
  assert.equal(g.z.horde.active,true,'a horde is active');
  g.z.schedule=[];g.z.spawnIndex=g.z.entries?.length??0;
  for(const unit of g.z.zombies) if(!unit.ambient) unit.hp=0;
  g.z.totalZombies=g.z.spawned;
  assert.equal(untilHordeDefeated(g,30),true,'horde defeated');
}

// Let timed motions (gates, drawbridges, deployment walks) finish.
export const settle=(g,seconds=5)=>{for(let i=0;i<seconds*10;i++) g.api.step(.1);};
