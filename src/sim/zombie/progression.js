import { CONFIG } from '../../config.js';
import { COMMAND_SLOTS, UNLOCKS } from '../../data/zombie/progression.js';
import { housing } from './economy.js';

const lastSiege = COMMAND_SLOTS.length;

// Debug sandbox (SPEC §16.16): the one override for unlocks, command slots and
// the garrison cap. Encounters read siegeIndex and never see it.
export const allUnlocked = state => !!state.zombie?.debug?.unlockAll;

export function unlocked(state, key) {
  return Object.hasOwn(UNLOCKS, key) && (allUnlocked(state) || state.siegeIndex >= UNLOCKS[key].siege);
}

export function lockedTool(state, key) {
  if (!Object.hasOwn(UNLOCKS, key) || unlocked(state, key)) return null;
  const { name, siege } = UNLOCKS[key];
  return { ok: false, locked: true, reason: `Locked: ${name} unlocks at Siege ${siege}` };
}

export function commandSlots(state) {
  return COMMAND_SLOTS[(allUnlocked(state) ? lastSiege : Math.min(state.siegeIndex, lastSiege)) - 1];
}

// The debug sandbox retains its generous military capacity.
export function garrisonCap(state) {
  const cap=CONFIG.zombie.keepLevels[state.zombie.keep.level-1].military;
  return allUnlocked(state) ? Math.max(cap,housing(state),CONFIG.zombie.economy.debugHousing) : cap;
}

export function unlocksAt(siege) {
  return Object.keys(UNLOCKS).filter(key => UNLOCKS[key].siege === siege);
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
