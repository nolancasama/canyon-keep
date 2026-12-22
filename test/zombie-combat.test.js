import test from 'node:test';
import assert from 'node:assert/strict';
import { CONFIG } from '../src/config.js';
import { graph, route, flow } from '../src/sim/zombie/graph.js';
import { canShoot, chooseTarget, aggroTarget, addCorpse, stepCombat } from '../src/sim/zombie/combat.js';
import { zombieGame, zombieGameAt, place, line, quietSiege, zombie, tile, node, at, position } from './zombie-helpers.js';

test('zombie: ground/elevated range and castle eye-height LOS are respected',()=>{
  const g=zombieGame(),a=g.z.archers[0];
  position(a,24,25);
  assert.equal(canShoot(g.state,a,{...at(31,25),hp:22}),true,'ground range seven');
  assert.equal(canShoot(g.state,a,{x:31.51,y:25.5,layer:0,hp:22}),false);
  place(g,'wall',26,25);
  assert.equal(canShoot(g.state,a,{...at(28,25),hp:22}),false,'height-two wall blocks ground eye');
  place(g,'wall',24,25);position(a,24,25,1);
  // An arrow must clear the top and parapet of a wall it passes over, so a
  // wall two tiles ahead hides the ground just behind it from a same-height wall.
  assert.equal(canShoot(g.state,a,{...at(28,25),hp:22}),false,'a wall top + parapet in the way hides close ground behind it');
  assert.equal(canShoot(g.state,a,{...at(24,28),hp:22}),true,'clear ground in range');
  assert.equal(canShoot(g.state,a,{...at(24,33),hp:22}),true,'elevation adds two range (eight tiles)');
  assert.equal(canShoot(g.state,a,{x:24.5,y:34.51,layer:0,hp:22}),false,'beyond seven + two');
  place(g,'wall',29,31);position(a,29,31,1);
  assert.equal(canShoot(g.state,a,{...at(34,31),hp:22}),false,'keep height three blocks eye three');
  position(a,31,31,1);
  assert.equal(canShoot(g.state,a,{...at(34,31),hp:22}),false,'two tiles out is the keep roof\'s dead ground');
  assert.equal(canShoot(g.state,a,{...at(35,31),hp:22}),true,'roof eye four sees past the keep beyond it');
});

test('zombie: elevated archers on another component never attract aggro',()=>{
  const g=zombieGame();
  place(g,'wall',23,25);place(g,'wall',25,25);
  const a=g.z.archers[0];position(a,25,25,1);g.z.archers=[a];
  const enemy=zombie(g,23,25,{layer:1});
  assert.equal(aggroTarget(g.state,enemy),null,'nearby but separate battlement components');
  place(g,'wall',24,25);
  assert.equal(aggroTarget(g.state,enemy)?.id,a.id,'connecting the parapets enables aggro');
  enemy.layer=0;delete enemy.node;
  assert.equal(aggroTarget(g.state,enemy),null,'ground zombies ignore elevated archers');
  position(a,25,25);assert.equal(aggroTarget(g.state,enemy)?.id,a.id);
  position(a,28,25);assert.equal(aggroTarget(g.state,enemy),null,'aggro ends beyond four tiles');
});

test('zombie: archer targeting prioritises own wall, climbers, threatened allies, then keep flow distance',()=>{
  const g=zombieGame();line(g,'wall',23,25,26,25);
  const a=g.z.archers[0],ally=g.z.archers[1];
  position(a,25,25,1);position(ally,26,29);g.z.archers=[a,ally];
  const own=zombie(g,23,25,{layer:1});
  // Most of the way up its climb, so it has risen out of the wall's dead ground.
  const climber=zombie(g,26,24,{climb:{from:node(26,24),to:node(26,25,1),remaining:.2}});
  const rescue=zombie(g,26,28);
  const nearKeep=zombie(g,29,29);
  assert.equal(chooseTarget(g.state,a)?.id,own.id);
  own.hp=0;assert.equal(chooseTarget(g.state,a)?.id,climber.id);
  climber.hp=0;assert.equal(chooseTarget(g.state,a)?.id,rescue.id);
  rescue.hp=0;assert.equal(chooseTarget(g.state,a)?.id,nearKeep.id);
});

test('zombie: unlimited arrows deal twelve damage at one shot/s and melee halves fire rate',()=>{
  const damage=(distance,seconds=1.1)=>{
    const g=zombieGame(),a=g.z.archers[0];position(a,25,25);Object.assign(a,{hp:1e6,cooldown:0,stance:'hold'});g.z.archers=[a];
    const target=zombie(g,25+distance,25,{hp:1e6,maxHp:1e6,speed:0});
    for(let i=0;i<Math.round(seconds*60);i++) stepCombat(g.state,1/60);
    return 1e6-target.hp;
  };
  assert.equal(damage(2),24);assert.equal(damage(.5),12);
  // Three tiles: outside the ground archer's fear radius, so it never flees.
  assert.equal(damage(3,40),480,'archer keeps firing beyond a Castle-style quiver');
});

test('zombie: shared breach-cost flow prefers an open detour and eight idle seconds trigger wall bashing',()=>{
  const g=zombieGame();line(g,'wall',26,22,26,28);g.z.archers=[];
  const field=flow(g.state),start=node(25,25),wallNodes=new Set(g.z.structures.map(s=>node(s.x,s.y)));
  let next=start;const visited=new Set();
  while(next>=0&&!visited.has(next)&&field.dist[next]>0) {
    visited.add(next);assert.equal(wallNodes.has(next),false,'open route avoids expensive breaches');next=field.next[next];
  }
  assert.equal(field.dist[next],0);assert.equal(flow(g.state),field,'horde shares one cached field');
  // Only a zombie that cannot move on bashes: the tile ahead is packed solid.
  const idle=zombieGame();const wall=place(idle,'wall',25,24);idle.z.archers=[];
  zombie(idle,25,25,{speed:0});const ahead=flow(idle.state).next[node(25,25)],hp=wall.hp;
  // Equally short ways round are packed too, deeply enough to stay full.
  for(const n of new Set([ahead,node(26,25),node(25,26)])) for(let i=0;i<60;i++) zombie(idle,n%64,Math.floor(n/64),{speed:0});
  stepCombat(idle.state,7.9);assert.equal(wall.hp,hp);
  stepCombat(idle.state,.11);assert.ok(wall.hp<hp,'anti-idle bashes an adjacent wall after eight seconds');
});

test('zombie: corpse pile-up slides off walls, creates typed-array ramps at fourteen and invalidates flow',()=>{
  const g=zombieGame();place(g,'wall',26,25);
  const before=flow(g.state),revision=g.z.rampRevision;
  assert.ok(g.z.corpses instanceof Float32Array);
  const body={...at(26,25,1),hp:0};
  addCorpse(g.state,body);
  const base=g.z.corpses.findIndex(n=>n===1);
  assert.ok(base>=0);assert.notEqual(base,tile(26,25),'wall death falls to a ground base');
  assert.equal(Math.abs(base%64-26)+Math.abs(Math.floor(base/64)-25),1);
  for(let i=1;i<13;i++) addCorpse(g.state,{...body});
  assert.equal(graph(g.state).ramps.length,0,'thirteen is below the ramp threshold');
  addCorpse(g.state,{...body});
  assert.equal(g.z.corpses[base],14);
  assert.ok(g.z.rampRevision>revision);
  assert.ok(graph(g.state).ramps.some(r=>r.ground===base&&r.wall===tile(26,25)));
  assert.ok(graph(g.state).adj[base].some(e=>e.node===node(26,25,1)&&e.climb));
  assert.notEqual(flow(g.state),before,'new ramp recomputes the shared field');
});

test('zombie: corpse mounds slow ground movement only at the configured four-body threshold',()=>{
  const distance=count=>{
    const g=zombieGame();g.z.archers=[];
    const z=zombie(g,24,31,{speed:.9});
    g.z.corpses[tile(24,31)]=count;
    const x=z.x;stepCombat(g.state,.25);return z.x-x;
  };
  const clear=distance(0),three=distance(3),four=distance(4);
  assert.ok(clear>0);assert.ok(Math.abs(clear-three)<1e-9);
  assert.ok(Math.abs(four/clear-.85)<1e-8,`${four/clear} should be .85`);
  const archerDistance=count=>{
    const g=zombieGame(),a=g.z.archers[0];position(a,24,31);g.z.archers=[a];
    quietSiege(g);zombie(g,1,1,{speed:0});
    g.z.corpses[tile(24,31)]=count;
    assert.equal(g.api.move([a.id],26,31).ok,true);
    const x=a.x;g.api.step(.25);return a.x-x;
  };
  assert.ok(Math.abs(archerDistance(4)/archerDistance(0)-.85)<1e-8,'ground archers share the corpse slowdown');
});

test('zombie: zombies take 1.5 seconds to climb a corpse ramp and spread along its battlement',()=>{
  const g=zombieGame();
  line(g,'wall',25,26,29,26);line(g,'wall',29,27,29,30);
  // This ramp is the shortest route from its ground tile to the keep base.
  g.z.corpses[tile(25,25)]=14;g.z.rampRevision++;
  const z=zombie(g,25,25,{speed:.9});g.z.archers=[];
  // Observe the actual ramp transition even if the normal field prefers the
  // shorter open ground route at this particular location.
  z.climb={from:node(25,25),to:node(25,26,1),remaining:1.5};
  stepCombat(g.state,1.4);assert.equal(z.layer,0);assert.ok(z.climb);
  stepCombat(g.state,.1);assert.equal(z.layer,1);assert.ok(!z.climb);
  const x=z.x,y=z.y;
  for(let i=0;i<120;i++) stepCombat(g.state,1/60);
  assert.ok(z.x!==x||z.y!==y,'climbed zombie follows the connected parapet');
  assert.ok(g.api.observations().compromisedComponents.length>0);
});

test('zombie: scuttle fuse isolates a component and rubble blocks ground AND battlement flow',()=>{
  const g=zombieGameAt(6);place(g,'stairs',25,25);const connector=place(g,'connector',26,25);line(g,'wall',27,25,29,25);
  const wall=g.z.structures.find(s=>s.x===27),wallHp=wall.hp;
  const before=flow(g.state);
  assert.ok(route(g.state,node(28,25,1),[node(24,25)]));
  quietSiege(g);g.z.archers=[];
  const onTile=zombie(g,26,25,{layer:1,hp:40,speed:0});
  zombie(g,28,25,{layer:1,hp:1e6,speed:0});
  assert.equal(g.api.detonate(connector.id).ok,true);
  assert.equal(g.api.detonate(connector.id).ok,false,'one fuse only');
  stepCombat(g.state,.9);assert.equal(connector.rubble,false);
  stepCombat(g.state,.11);assert.equal(connector.rubble,true);
  assert.equal(wall.hp,wallHp,'adjacent wall is untouched');
  assert.equal(onTile.hp,10,'the tile takes thirty blast damage');
  assert.notEqual(Math.floor(onTile.x),26,'blast pushes to a neighbour');
  assert.equal(route(g.state,node(28,25,1),[node(24,25)]),null);
  const after=flow(g.state);assert.notEqual(after,before);
  assert.equal(after.adj[node(26,25)].length,0,'rubble is not a ground breach');
  assert.equal(graph(g.state).adj[node(26,25,1)].length,0,'rubble has no battlement');
  assert.equal(graph(g.state).walk[tile(26,25)],0,'rubble must remain unwalkable');
  g.z.corpses[tile(26,24)]=100;g.z.rampRevision++;
  assert.ok(!graph(g.state).ramps.some(r=>r.wall===tile(26,25)),'rubble never becomes a ramp');
});

test('zombie: a disconnected, archer-free component neutralises after fifteen seconds and clears the horde',()=>{
  const g=zombieGame();place(g,'wall',25,25);quietSiege(g);g.z.archers=[];
  const trapped=zombie(g,25,25,{layer:1});
  stepCombat(g.state,14.9);assert.equal(trapped.neutralised,false);
  stepCombat(g.state,.11);assert.equal(trapped.neutralised,true);
  const index=g.state.siegeIndex;
  g.api.step(1/60);assert.equal(g.state.phase,'live');
  assert.equal(g.state.siegeIndex,index+1);
  assert.equal(g.z.horde.active,false);
  assert.equal(g.state.results.result,'victory');
  assert.equal(g.z.zombies.filter(z=>z.hp>0&&!z.neutralised).length,0);
});

test('zombie: scuttle blast hits physical occupants, not adjacent walkers with cached crossing nodes',()=>{
  const g=zombieGameAt(6);place(g,'stairs',25,25);
  const connector=place(g,'connector',26,25);place(g,'wall',27,25);
  quietSiege(g);g.z.archers=[];
  const approaching=zombie(g,25,25,{layer:1,x:25.6,node:node(25,25,1),_moveTo:node(26,25,1),hp:40,speed:0});
  const departing=zombie(g,27,25,{layer:1,x:27.1,node:node(26,25,1),_moveTo:node(27,25,1),hp:40,speed:0});
  const occupant=zombie(g,26,25,{layer:1,x:26.1,node:node(25,25,1),_moveTo:node(26,25,1),hp:40,speed:0});
  assert.equal(g.api.detonate(connector.id).ok,true);
  stepCombat(g.state,1.01);
  assert.equal(approaching.hp,40);assert.equal(departing.hp,40);
  assert.equal(Math.floor(approaching.x),25);assert.equal(Math.floor(departing.x),27);
  assert.equal(occupant.hp,10);assert.equal(Math.floor(occupant.x),25,'push uses the actual blast tile neighbours');
});

test('zombie: restoring a route resets the continuous neutralisation timer',()=>{
  const g=zombieGame();place(g,'wall',25,25);g.z.archers=[];
  const trapped=zombie(g,25,25,{layer:1,speed:0});
  stepCombat(g.state,10);assert.equal(trapped.noRouteSeconds,10);
  place(g,'stairs',26,25);
  stepCombat(g.state,.1);assert.equal(trapped.noRouteSeconds,0);
  assert.equal(g.api.demolish(26,25).ok,true);
  stepCombat(g.state,14.9);assert.equal(trapped.neutralised,false);
  stepCombat(g.state,.11);assert.equal(trapped.neutralised,true);
});

test('zombie: keep receives half damage, roof archers require roof attackers, and eight roof zombies overrun',()=>{
  const g=zombieGame();quietSiege(g);
  // With the roof empty, a zombie at the keep's foot batters the keep itself
  // (a garrisoned roof would send it to the door instead).
  const a=g.z.archers[0];position(a,10,10);a.cooldown=100;g.z.archers=[a];
  const z=zombie(g,29,31,{x:29.9,speed:0,hp:1e6}),hp=g.z.keep.hp;
  stepCombat(g.state,1);assert.equal(g.z.keep.hp,hp-4);assert.equal(a.hp,40);
  position(a,30,31,1);position(z,30,31,1);
  stepCombat(g.state,1);assert.equal(a.hp,34,'roof attackers can melee roof archers');
  g.z.archers=[];
  for(let i=1;i<8;i++) zombie(g,31,31,{layer:1,hp:1e6,speed:0});
  g.api.step(1/60);assert.equal(g.state.phase,'defeat');
  assert.ok(g.z.keep.hp>0,'roof overrun is an independent defeat');
});
