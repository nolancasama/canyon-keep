import test from 'node:test';
import assert from 'node:assert/strict';
import { CONFIG } from '../src/config.js';
import { shotCheck, chooseTarget } from '../src/sim/zombie/combat.js';
import { surfaceHeight, graph } from '../src/sim/zombie/graph.js';
import { zombieGameAt, place, quietSiege, zombie, position, at, tile } from './zombie-helpers.js';

test('elevation firing: high archers cover captured lower decks and coverage exposes both surfaces', () => {
  const g=zombieGameAt(4),wall=place(g,'highwall',20,20);
  assert.equal(g.api.place('stairs',20,20,{dir:'s'}).ok,true);
  place(g,'wall',23,20);
  const a=g.z.archers[0];g.z.archers=[a];
  assert.equal(g.api.post(a.id,20,20,1).ok,true);
  assert.equal(surfaceHeight(g.state,a),3);
  assert.equal(g.api.shotAt(a.id,23,20,1),'ok');
  const cover=g.api.coverage(a.id);
  assert.equal(cover.counts[tile(23,20)],0,'solid tile has no ground coverage');
  assert.equal(cover.deckCounts[tile(23,20)],1,'lower deck is covered');
  quietSiege(g);const z=zombie(g,23,20,{layer:1});
  assert.equal(chooseTarget(g.state,a),z,'a lower-deck zombie is a real target');
  assert.equal(wall.type,'highstairs');
});

test('elevation firing: intervening lower masonry still blocks a descending arrow', () => {
  const g=zombieGameAt(4);place(g,'highwall',20,20);place(g,'wall',24,20);
  const a=g.z.archers[0];position(a,20,20,1);
  assert.equal(shotCheck(g.state,a,at(25,20)),'obstructed','arrow intersects standard wall and its lip');
  assert.equal(g.api.demolish(24,20).ok,true);
  assert.equal(shotCheck(g.state,a,at(25,20)),'ok','same shot clears after destruction');
});

test('elevation firing: high parapets have larger dead ground; half walls have no lip', () => {
  const g=zombieGameAt(4);place(g,'wall',20,20);place(g,'highwall',30,20);
  const a=g.z.archers[0],b=g.z.archers[1];position(a,20,20,1);position(b,30,20,1);
  // Match direction and distance: standard clears at two tiles; high does not.
  assert.equal(shotCheck(g.state,a,at(20,22)),'ok');
  assert.equal(shotCheck(g.state,b,at(30,22)),'blind');
  assert.equal(shotCheck(g.state,b,at(30,23)),'ok');
  place(g,'halfwall',40,41);position(a,40,40);
  assert.equal(shotCheck(g.state,a,at(40,43)),'ok','low stone has no .6 parapet');
});

test('elevation firing: ditch feet follow fill, rim blocks deep near targets', () => {
  const g=zombieGameAt(3);place(g,'ditch',40,42);
  const a=g.z.archers[0];position(a,40,40);
  assert.equal(surfaceHeight(g.state,at(40,42)),-CONFIG.zombie.ditchDepth);
  assert.equal(shotCheck(g.state,a,at(40,42)),'obstructed','arrow enters below the rim');
  g.z.corpses[tile(40,42)]=CONFIG.zombie.ditchFillMass;g.z.rampRevision++;
  assert.equal(surfaceHeight(graph(g.state),at(40,42)),0);
  assert.equal(shotCheck(g.state,a,at(40,42)),'ok');
});
