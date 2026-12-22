import test from 'node:test';
import assert from 'node:assert/strict';
import { zombieGame, place, quietSiege, zombie } from './zombie-helpers.js';

// Both plans buy forty wall-family pieces, including two stairs: 410 salvage.
// The ring has a two-tile north entrance. The salient's two separated arms
// project north along the same open approach. All twelve archers face the
// announced threat in either plan, so geometry supplies the extra firing time.
function defence(kind) {
  const g=zombieGame(777),positions=[];
  if(kind==='ring') {
    for(let y=26;y<=36;y++) for(let x=25;x<=36;x++) {
      if(x!==25&&x!==36&&y!==26&&y!==36) continue;
      if(y===26&&(x===30||x===31)) continue;
      positions.push({x,y,type:y===36&&(x===25||x===36)?'stairs':'wall'});
    }
  } else {
    for(const x of [28,34]) for(let y=9;y<=28;y++) positions.push({x,y,type:y===28?'stairs':'wall'});
  }
  assert.equal(positions.length,40);
  for(const p of positions) place(g,p.type,p.x,p.y);
  for(let i=0;i<12;i++) {
    // One archer per position, as near the gap (or the corridor mouth) as fits.
    const k=i%6,left=i<6,x=kind==='ring'?(left?Math.max(25,29-k):Math.min(36,32+k)):(left?28:34),y=kind==='ring'?(k===5?27:26):10+k;
    const posted=g.api.post(g.z.archers[i].id,x,y,1);assert.equal(posted.ok,true,`${kind} (${x},${y}): ${posted.reason}`);
  }
  assert.equal(g.state.salvage,1090);
  quietSiege(g);
  // A compact opening wave deliberately exceeds one volley's capacity. The
  // very thin default 60-second trickle would let both plans kill everyone,
  // hiding the wall-geometry comparison behind the same perfect score.
  for(let i=0;i<180;i++) {
    const col=i%3,row=Math.floor(i/3)%3,offset=(Math.floor(i/9)%20-9.5)*.015;
    zombie(g,30+col,1+row,{x:30.5+col+offset,y:1.5+row+offset});
  }
  return g;
}

test('zombie: a salient kills more than an equal-salvage plain ring before the keep is touched',()=>{
  const run=kind=>{
    const g=defence(kind),hp=g.z.keep.hp,salvage=g.state.salvage;
    for(let ticks=0;ticks<360&&g.z.horde.active&&g.z.keep.hp===hp;ticks++) g.api.step(.25);
    assert.ok(g.z.keep.hp<hp||!g.z.horde.active,`${kind} reaches a meaningful stopping point`);
    return {salvage,killed:g.z.killed,time:g.state.time};
  };
  const ring=run('ring'),salient=run('salient');
  assert.equal(salient.salvage,ring.salvage,'identical construction spend');
  assert.ok(salient.killed>ring.killed,`salient ${salient.killed} kills vs ring ${ring.killed} before first keep damage`);
});
