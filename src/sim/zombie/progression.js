import { CONFIG } from '../../config.js';
import { COMMAND_SLOTS, UNLOCKS } from '../../data/zombie/progression.js';
import { housing } from './economy.js';

const lastSiege = COMMAND_SLOTS.length;

// Debug sandbox (SPEC §16.16): the one override for unlocks, command slots and
// the garrison cap. Encounters read siegeIndex and never see it.
export const allUnlocked = state => !!state.zombie?.debug?.unlockAll;

// Technology follows the completed keep level, never siege progression alone
// (DESIGN_DECISIONS 2026-12-23). A keep upgrade still under construction
// unlocks nothing.
export const keepLevel = state => state.zombie?.hq?.established === false ? 0 : state.zombie?.keep?.level ?? 1;
export function unlocked(state, key) {
  return Object.hasOwn(UNLOCKS, key) && (allUnlocked(state) || keepLevel(state) >= UNLOCKS[key].keep);
}

// Why a technology is unavailable: the keep level it needs and the next step
// toward it. Sieges never gate it (DESIGN_DECISIONS 2026-12-23, resource-based keep).
export function lockReason(state, key) {
  const { name, keep } = UNLOCKS[key];
  const building = (state.zombie?.blueprints ?? []).some(bp => bp.kind === 'keep' && bp.level === keep);
  const when = building ? 'keep upgrade under construction' : keepLevel(state) + 1 < keep ? `reach Keep Level ${keep - 1} first`
    : 'upgrade the keep';
  return `Locked: ${key === 'archer' ? 'Rifleman' : name} requires Keep Level ${keep} (${when})`;
}

export function lockedTool(state, key) {
  if (state.zombie?.hq?.established === false) return { ok: false, locked: true, reason: 'Establish headquarters first', keepLevel: 1 };
  if (!Object.hasOwn(UNLOCKS, key) || unlocked(state, key)) return null;
  return { ok: false, locked: true, reason: lockReason(state, key), keepLevel: UNLOCKS[key].keep };
}

export function commandSlots(state) {
  return COMMAND_SLOTS[(allUnlocked(state) ? lastSiege : Math.min(state.siegeIndex, lastSiege)) - 1];
}

// The debug sandbox retains its generous military capacity.
export function garrisonCap(state) {
  const cap=CONFIG.zombie.keepLevels[state.zombie.keep.level-1].military;
  return allUnlocked(state) ? Math.max(cap,housing(state),CONFIG.zombie.economy.debugHousing) : cap;
}

export function unlocksAtLevel(level) {
  return Object.keys(UNLOCKS).filter(key => UNLOCKS[key].keep === level);
}

export function campaignStage(state) {
  return state.siegeIndex > lastSiege ? 'endless' : 'campaign';
}

// Asked at the moment a major horde is defeated, before the index advances.
export function campaignComplete(state, won = state.phase === 'victory') {
  return state.siegeIndex === lastSiege && won;
}

export function siegeTitle(state) {
  return `${campaignStage(state) === 'endless' ? 'Endless — ' : ''}Siege ${state.siegeIndex}`;
}

export function endlessSieges(index) {
  return Math.max(0, index - lastSiege);
}

export function rankForXp(xp) {
  return CONFIG.zombie.leadership.ranks.findLast(rank => xp >= rank.xp).name;
}

export function fearMultiplier(state) {
  const { ranks, fearPerRank } = CONFIG.zombie.leadership;
  const index = ranks.findIndex(rank => rank.name === state.zombie.leadership?.rank);
  return 1 - fearPerRank * Math.max(0, index);
}

export function victoryXp(state, survivors, garrison, ordersCompleted, won = state.phase === 'victory') {
  if (state.zombie.debug || !won || state.siegeIndex <= state.zombie.leadership.rewarded) return 0;
  const config = CONFIG.zombie.leadership;
  const { hp, maxHp } = state.zombie.keep;
  return config.victoryXp +
    Math.round(config.survivorXp * (garrison ? survivors / garrison : 0)) +
    (hp >= config.keepFraction * maxHp ? config.keepXp : 0) +
    Math.min(config.maxOrderXp, config.orderXp * ordersCompleted);
}
