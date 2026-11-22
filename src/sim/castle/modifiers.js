import { CONFIG } from '../../config.js';
import { CASTLE_MAP } from '../../data/castle/map.js';
import { structureAt } from '../grid.js';

// Small, dependency-free Castle Builder hooks used by the shared simulation.
// Every helper is a no-op outside Castle Builder, so Canyon and Frontier keep
// their original behaviour exactly.
const glyph=(x,y)=>CASTLE_MAP.map[y]?.[x]??'#';
const key=(x,y)=>`${x},${y}`;

export const isCastle=state=>!!state?.castle;
export const roadAt=(state,x,y)=>state.castle?.roads?.[key(x,y)]??null;

function climbableAt(state,x,y) {
  return state.structures.some(s=>s.type==='lowwall'&&!s.destroyed&&s.hp>0&&s.x===x&&s.y===y);
}

export function terrainSpeed(state,x,y,enemy=false) {
  const rules=CONFIG.castle.terrain,tile=glyph(x,y),road=roadAt(state,x,y);
  let factor=road?CONFIG.castle.roads[road][enemy?'enemySpeed':'speed']:tile==='F'?rules.ford:tile==='T'?rules.forest:tile==='h'?rules.hill:1;
  if(climbableAt(state,x,y)) factor*=rules.climb;
  return factor;
}

// Extra breach-flow cost for enemies: climbing a low wall is slow but possible.
export function castlePathCost(state,x,y,structure) {
  if(!state.castle) return 0;
  const tile=glyph(x,y),rules=CONFIG.castle.terrain;
  return (structure?.type==='lowwall'?rules.climbCost:0)+(tile==='F'?.8:tile==='T'?.4:0)-(roadAt(state,x,y)?.08:0);
}

export function enemySpeedFactor(state,enemy) {
  if(!state.castle) return 1;
  return terrainSpeed(state,Math.floor(enemy.x),Math.floor(enemy.y),true);
}

export function friendlySpeedFactor(state,unit) {
  if(!state.castle) return 1;
  return terrainSpeed(state,Math.floor(unit.x),Math.floor(unit.y));
}

export function rallyActive(state) {return !!state.castle?.rally?.active;}

// Damage scales with food supply and the keep rally; never below the hunger floor.
export function unitDamageFactor(state,unit) {
  if(!state.castle) return 1;
  const hunger=state.castle.supplyFactor??1,rules=CONFIG.castle.hunger;
  const fed=rules.minDamage+(1-rules.minDamage)*hunger;
  return fed*(rallyActive(state)&&unit?.rallied?CONFIG.castle.rally.damage:1);
}

export const resistsRetreat=(state,unit)=>rallyActive(state)&&!!unit?.rallied;

export function structureHeight(structure) {
  if(structure?.variant==='watch') return CONFIG.castle.watchtower.height;
  return structure?CONFIG.structures[structure.type]?.height??2:0;
}

export function enemyDamageFactor(state,structure,source) {
  if(!state.castle||source!=='enemy') return 1;
  if(structure.type==='keep') return CONFIG.castle.keepDamageFactor;
  return CONFIG.structures[structure.type]?.enemyDamageFactor??1;
}

export function tileGlyph(x,y) {return glyph(x,y);}

// Wall towers: a tower built into a curtain (orthogonally joined to a wall
// piece) commands more ground; a tower on highland sees further.
export function castleTowerRange(state,tower) {
  if(!state.castle) return 0;
  const joined=[[1,0],[-1,0],[0,1],[0,-1]].some(([dx,dy])=>CONFIG.structures[structureAt(state,tower.x+dx,tower.y+dy)?.type]?.family==='wall');
  return (joined?CONFIG.castle.wallTowerRange:0)+(glyph(tower.x,tower.y)==='h'?CONFIG.castle.hillRange:0)+
    (tower.variant==='watch'?CONFIG.castle.watchtower.range:0);
}
