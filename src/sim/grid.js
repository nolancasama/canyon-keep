import { MAP, WIDTH, HEIGHT } from '../data/map.js';
import { CONFIG } from '../config.js';
import { rebuildFlow } from './pathing.js';
import { stageFor } from '../data/stages.js';
import { noteEnemyStructureDamage } from './frontier/repair.js';
import { awakenFrontierGolem, frontierGolemDied } from './frontier/golems.js';
import { enemyDamageFactor } from './castle/modifiers.js';

export function inBounds(x, y, state) {
  const map=state?stageFor(state).map.map:MAP;
  return Number.isInteger(x) && Number.isInteger(y) && x >= 0 && y >= 0 && x < map[0].length && y < map.length;
}

export function tileAt(x, y, state) { return inBounds(x, y, state) ? (state ? stageFor(state).map.map : MAP)[y][x] : '#'; }
// Castle Builder adds highland, forest, bridge and ford glyphs; other maps never use them.
export function isWalkable(x, y, state) { return '.CKShTBF'.includes(tileAt(x, y, state)); }

// Castle Builder keeps a per-revision occupancy grid: every structure change
// there bumps flowRevision. Other modes keep the original linear search.
function castleOccupancy(state) {
  const cache = state.castleOccupancy;
  if (cache && cache.revision === state.flowRevision && cache.structures === state.structures && cache.count === state.structures.length) return cache.grid;
  const size = 64, grid = new Array(size * size).fill(null);
  for (const s of state.structures) {
    if (s.destroyed || !(s.hp > 0)) continue;
    for (let y = s.y; y < s.y + (s.h ?? 1); y++) for (let x = s.x; x < s.x + (s.w ?? 1); x++)
      if (x >= 0 && y >= 0 && x < size && y < size && !grid[y * size + x]) grid[y * size + x] = s;
  }
  Object.defineProperty(state, 'castleOccupancy', { value: { revision: state.flowRevision, structures: state.structures, count: state.structures.length, grid },
    writable: true, configurable: true, enumerable: false });
  return grid;
}

export function structureAt(state, x, y) {
  if (state.castle) {
    if (!Number.isInteger(x) || !Number.isInteger(y) || x < 0 || y < 0 || x >= 64 || y >= 64) return null;
    const s = castleOccupancy(state)[y * 64 + x];
    return s && !s.destroyed && s.hp > 0 ? s : null;
  }
  return state.structures.find(s => !s.destroyed && s.hp > 0 && x >= s.x && y >= s.y &&
    x < s.x + (s.w ?? 1) && y < s.y + (s.h ?? 1)) ?? null;
}

// Occupancy and blocking are distinct: tools still select walkable mechanisms.
export function blocksStructure(structure) {
  return !!structure && CONFIG.structures[structure.type]?.blocks !== false &&
    (!CONFIG.structures[structure.type]?.retracts || structure.status === 'raised') &&
    !(structure.type === 'golem' && structure.awakened);
}

export function blockingAt(state, x, y) { return blocksStructure(structureAt(state, x, y)); }

export function emit(state, type, data = {}) {
  const event = { ...data, ...(data.id !== undefined ? { entityId: data.id } : {}),
    id: state.nextEventId = (state.nextEventId ?? 0) + 1, type, t: state.time ?? 0 };
  (state.events ??= []).push(event);
  (state.eventLog ??= []).push({ ...event });
  return event;
}

export function damageStructure(state, structure, damage, source = 'environment') {
  if (!structure || structure.destroyed || structure.hp <= 0) return false;
  const rules=CONFIG.structures[structure.type];
  // Castle low walls and stairs are walkable yet physical: they can be smashed.
  if (rules?.invulnerable || (!blocksStructure(structure) && !rules?.climb && structure.type !== 'stairs')) return false;
  const hpBefore=structure.hp;
  structure.hp = Math.max(0, structure.hp - damage*enemyDamageFactor(state,structure,source));
  if(structure.hp<hpBefore&&source==='enemy'&&state.stageId==='frontier'&&state.phase==='siege') noteEnemyStructureDamage(state,structure);
  if(state.stageId==='frontier'&&state.phase==='siege'&&structure.hp<=0&&
    ['wall','gate','tower','spiked','golem','launcher','sensor','retractable','pendulum','lowwall','highwall','oil','stairs'].includes(structure.type)) {
    for(let y=structure.y;y<structure.y+structure.h;y++) for(let x=structure.x;x<structure.x+structure.w;x++)
      (state.destroyedClassATiles??=[]).push({x,y});
  }
  // Frontier golem walls are reusable: a dormant wall at or below the threshold
  // releases its golem; cooling or fully destroyed walls fall through.
  if (state.stageId === 'frontier' && state.phase === 'siege' && structure.type === 'golem') {
    if (structure.hp > 0 && structure.hp <= structure.maxHp * CONFIG.golem.awakenFraction &&
      (structure.golemState ?? 'dormant') === 'dormant' && awakenFrontierGolem(state, structure, 'damage')) return true;
    if (structure.hp <= 0) structure.golemState = 'destroyed';
  } else if (state.phase === 'siege' && structure.type === 'golem' && structure.hp <= structure.maxHp * CONFIG.golem.awakenFraction) {
    const x = structure.x + .5, y = structure.y + .5;
    structure.awakened = true;
    structure.destroyed = true;
    state.structures.splice(state.structures.indexOf(structure), 1);
    const golem = { id: state.nextId++, type: 'golem', wallId: structure.id, x, y,
      originX: x, originY: y, hp: CONFIG.golem.hp, maxHp: CONFIG.golem.hp,
      remaining: CONFIG.golem.duration, attackCooldown: 0, status: 'active' };
    (state.golems ??= []).push(golem);
    state.flowRevision = (state.flowRevision ?? 0) + 1;
    for (const enemy of state.enemies) { enemy.walkTarget = null; }
    rebuildFlow(state);
    emit(state, 'golemAwaken', { id: golem.id, structureId: structure.id, x, y });
    return true;
  }
  if (structure.hp > 0) return false;
  structure.destroyed = true;
  if (state.stats && structure.type !== 'keep') {
    state.stats.buildingsDestroyed = (state.stats.buildingsDestroyed ?? 0) + 1;
  }
  state.flowRevision = (state.flowRevision ?? 0) + 1;
  (state.rubble ??= []).push({ id: structure.id, type: structure.type,
    x: structure.x, y: structure.y, w: structure.w ?? 1, h: structure.h ?? 1 });
  emit(state, 'structureDestroyed', { structureId: structure.id, typeOfStructure: structure.type,
    x: structure.x, y: structure.y });
  return true;
}

export function damageGolem(state, golem, damage) {
  if (golem.status !== 'active' || damage <= 0) return false;
  golem.hp = Math.max(0, golem.hp - damage);
  if (golem.hp > 0) return false;
  golem.status = 'crumbled';
  emit(state, 'golemCrumble', { id: golem.id, x: golem.x, y: golem.y });
  if (golem.frontier) frontierGolemDied(state, golem);
  return true;
}
