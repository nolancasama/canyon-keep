import { CONFIG } from '../../config.js';

const distance=(enemy,s)=>Math.hypot(Math.max(s.x-enemy.x,0,enemy.x-s.x-s.w),Math.max(s.y-enemy.y,0,enemy.y-s.y-s.h));
const RAIDABLE=['house','farm','barracks','armory','blacksmith','stables','depot'];
export const SIGHT_RADIUS=6;

// Foot raiders commit to one nearby settlement building, like Frontier
// raiders. Buildings used as maze walls are therefore real, destructible
// targets: a street of houses invites raids rather than forming free walls.
// Chiselers are sappers: they commit to the nearest exposed tower or wall
// machine, so towers standing in the open need walls in front of them.
const SAPPED=['tower','oil','launcher'];
export const SAPPER_RADIUS=6;
export function chooseCastleTarget(state,enemy) {
  if(enemy.type==='chiseler') return chooseSapperTarget(state,enemy);
  if(enemy.type!=='foot'||enemy.propertyRaidComplete) return null;
  if(enemy.propertyTargetId) {
    const target=state.structures.find(s=>s.id===enemy.propertyTargetId&&s.hp>0&&!s.destroyed);
    if(target) return target;
    enemy.propertyRaidComplete=true;enemy.propertyTargetId=null;enemy.walkTarget=null;
    return null;
  }
  const candidates=state.structures.filter(s=>RAIDABLE.includes(s.type)&&s.hp>0&&!s.destroyed&&
    distance(enemy,s)<=SIGHT_RADIUS);
  candidates.sort((a,b)=>distance(enemy,a)-distance(enemy,b)||(CONFIG.structures[b.type].cost-CONFIG.structures[a.type].cost)||String(a.id).localeCompare(String(b.id)));
  if(!candidates.length) return null;
  enemy.propertyTargetId=candidates[0].id;enemy.walkTarget=null;
  return candidates[0];
}

function chooseSapperTarget(state,enemy) {
  if(enemy.propertyRaidComplete) return null;
  if(enemy.propertyTargetId) {
    const target=state.structures.find(s=>s.id===enemy.propertyTargetId&&s.hp>0&&!s.destroyed);
    if(target) return target;
    enemy.propertyTargetId=null;enemy.walkTarget=null;
  }
  const candidates=state.structures.filter(s=>SAPPED.includes(s.type)&&s.hp>0&&!s.destroyed&&distance(enemy,s)<=SAPPER_RADIUS);
  candidates.sort((a,b)=>distance(enemy,a)-distance(enemy,b)||String(a.id).localeCompare(String(b.id)));
  if(!candidates.length) return null;
  enemy.propertyTargetId=candidates[0].id;enemy.walkTarget=null;
  return candidates[0];
}
