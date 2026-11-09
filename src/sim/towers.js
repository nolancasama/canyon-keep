import { CONFIG } from '../config.js';
import { emit } from './grid.js';
import { damageEnemy } from './enemies.js';
import { castleTowerRange } from './castle/modifiers.js';

export function stepTowers(state,dt) {
  const config=CONFIG.tower;
  for(const tower of state.structures) {
    // A Castle Builder keep shoots from its reserve: a limited last stand.
    const keep=state.castle&&tower.type==='keep';
    if(tower.type!=='tower'&&!keep||tower.hp<=0||tower.destroyed) continue;
    const cx=tower.x+(keep?tower.w/2:.5),cy=tower.y+(keep?tower.h/2:.5),range=keep?CONFIG.castle.keepRange:config.range+castleTowerRange(state,tower);
    tower.shotCooldown=Math.max(0,(tower.shotCooldown||0)-dt);
    if(tower.shotCooldown>1e-8) continue;
    // Castle towers fire from a local ammunition reserve that porters refill.
    if(state.castle&&(tower.stock?.ammo??0)<1) {tower.outOfAmmo=true;continue;}
    let target=null,distance=Infinity;
    for(const enemy of state.enemies) if(enemy.hp>0) {
      const d=Math.hypot(enemy.x-cx,enemy.y-cy);
      if(d<=range && d<distance) {target=enemy;distance=d;}
    }
    if(target) {
      if(state.castle) {tower.stock.ammo-=1;tower.outOfAmmo=false;}
      tower.shotCooldown=1/(keep?CONFIG.castle.keepRate:config.rate);
      state.arrows.push({id:state.nextId++,x:cx,y:cy,targetId:target.id,damage:config.damage});
      emit(state,'arrow',{x:cx,y:cy,targetId:target.id});
    }
  }
  const remaining=[];
  for(const arrow of state.arrows) {
    const target=state.enemies.find(enemy=>enemy.id===arrow.targetId);
    if(!target || target.hp<=0) continue;
    const dx=target.x-arrow.x,dy=target.y-arrow.y,distance=Math.hypot(dx,dy),travel=(arrow.projectileSpeed??config.projectileSpeed)*dt;
    if(distance<=travel) damageEnemy(state,target,arrow.damage);
    else {arrow.x+=dx/distance*travel;arrow.y+=dy/distance*travel;remaining.push(arrow);}
  }
  state.arrows=remaining;
}
