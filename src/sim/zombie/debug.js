import { CONFIG } from '../../config.js';
import { createRng } from '../rng.js';

// Debug sandbox (SPEC §16.16). A sandbox is an ordinary Zombie Siege state that
// carries `zombie.debug`; the campaign state it was opened from is parked,
// untouched, until exit. serializeZombie refuses any state with `zombie.debug`,
// so nothing done here can reach a save.
const FULL_PURSE = 999999;
const MAX_SIEGE = 999;
const fail = reason => ({ ok: false, reason });

// Unlimited Salvage refills the treasury around every api call instead of
// special-casing each purchase. The real purse waits in `debug.salvage`.
export function keepPurseFull(state) {
  if (state.zombie?.debug?.unlimitedSalvage) state.salvage = FULL_PURSE;
}

/** The preparation this battle began from, keeping the sandbox's current switches. */
export function restorePreparation(state) {
  const next = structuredClone(state.snapshot), { debug } = state.zombie;
  if (debug) {
    next.zombie.debug = { ...debug };
    // The switch may have changed since the snapshot's treasury was recorded.
    if (!debug.unlimitedSalvage && next.salvage === FULL_PURSE) next.salvage = debug.salvage;
  }
  return next;
}

export function debugApi({ getState, setState, returnToTitle, run, prepareEncounter, changed, create }) {
  let parked = null;
  const sandbox = fn => run((state, ...args) => state.zombie.debug ? fn(state, ...args) : fail('Debug sandbox only'));
  // Siege and seed changes start from a preparation: mid-battle, the one before it.
  const preparation = state => state.phase === 'prep' ? state : restorePreparation(state);
  const reseed = (state, seed) => {
    state.zombie.debug.seed = state.zombie.encounterSeed = seed;
    state.rng = createRng(seed);
    prepareEncounter(state);
  };
  return {
    debugStatus() {
      const debug = getState().zombie?.debug;
      return debug ? { active: true, unlockAll: debug.unlockAll, unlimitedSalvage: debug.unlimitedSalvage, seed: debug.seed } : { active: false };
    },
    // From the title: an empty field. From a campaign: a copy of its castle, as
    // it stood in preparation.
    debugEnter() {
      const origin = getState(), fromTitle = origin.phase === 'title';
      if (!fromTitle && origin.stageId !== 'zombie') return fail('No Zombie Siege');
      if (origin.zombie?.debug) return fail('Already in the debug sandbox');
      const next = fromTitle ? create(CONFIG.seed) : structuredClone(origin.phase === 'prep' ? origin : origin.snapshot);
      next.zombie.debug = { unlockAll: true, unlimitedSalvage: true, salvage: next.salvage, seed: 0 };
      reseed(next, next.zombie.encounterSeed);
      keepPurseFull(next);
      parked = fromTitle ? null : origin;
      setState(next);
      return { ok: true };
    },
    debugExit: sandbox(() => {
      const origin = parked; parked = null;
      if (origin) setState(origin); else returnToTitle();
      return { ok: true, restored: !!origin };
    }),
    debugSet: sandbox((state, key, on) => {
      const { debug } = state.zombie;
      if (!['unlockAll', 'unlimitedSalvage'].includes(key) || typeof on !== 'boolean') return fail('Unknown debug option');
      if (debug[key] === on) return { ok: true };
      debug[key] = on;
      if (key === 'unlimitedSalvage') {
        if (on) debug.salvage = state.salvage;
        else state.salvage = debug.salvage;
      }
      return { ok: true };
    }),
    // Only the encounter changes; the sandbox castle stays.
    debugSiege: sandbox((state, index) => {
      if (!Number.isSafeInteger(index) || index < 1 || index > MAX_SIEGE) return fail(`Choose a siege from 1 to ${MAX_SIEGE}`);
      const next = preparation(state);
      next.siegeIndex = index; next.zombie.survived = index - 1;
      prepareEncounter(next); changed(next);
      if (next !== state) setState(next);
      return { ok: true };
    }),
    // Omitting the seed restores the current one: battles and victories move
    // the generator on, so this makes the next battle repeat the first.
    debugSeed: sandbox((state, seed = state.zombie.debug.seed) => {
      if (!Number.isInteger(seed) || seed !== seed >>> 0) return fail('A seed is a whole number from 0 to 4294967295');
      const next = preparation(state);
      reseed(next, seed); changed(next);
      if (next !== state) setState(next);
      return { ok: true, seed };
    }),
    // Back to preparation with the castle as it stood when the battle began.
    debugRestart: sandbox(state => {
      if (state.phase === 'prep') return fail('Already in preparation');
      setState(restorePreparation(state));
      return { ok: true };
    }),
    // A fresh field: starting castle and garrison, same siege, seed and switches.
    debugReset: sandbox(state => {
      const { debug } = state.zombie, next = create(debug.seed);
      next.siegeIndex = state.siegeIndex; next.zombie.survived = state.siegeIndex - 1;
      next.zombie.debug = { ...debug, salvage: next.salvage };
      prepareEncounter(next);
      setState(next);
      return { ok: true };
    }),
  };
}
