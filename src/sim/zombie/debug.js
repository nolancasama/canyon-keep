import { CONFIG } from '../../config.js';
import { createRng } from '../rng.js';
import { foodStores } from './economy.js';
import { isBuilding, standing, damageBuilding } from './buildings.js';
import { destroyPiece } from './combat.js';
import { assignHomes, startEvacuation } from './civilians.js';
import { clearHistory } from './construction.js';
import { clearRubbleTile, isRubble, rubbleSpeedAt, setRubbleTile, terrainSize } from './terrain.js';
import { discoverSite, instantClearDesignated } from './work.js';
import { revealMap, fogInfo, visibility } from './fog.js';
import { commanderStandable, setPlayerInput } from './player.js';
import { W, N, graph, invalidate, rampHeight, pileHeight, rampThreshold, isSalvageBuilding, route, doorNodes, centerOf, surfaceHeight, nodeOf } from './graph.js';
import { refreshStatuses } from './clearance.js';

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
  if (state.zombie?.debug?.unlimitedFood ?? state.zombie?.debug?.unlimitedSalvage) {
    for (const store of foodStores(state)) store.holder.food = store.capacity;
  }
}

const rememberFood = state => foodStores(state).map(store => ({ id: store.id, food: store.holder.food }));
function restoreFood(state, food) {
  for (const store of foodStores(state)) store.holder.food = food?.find(saved => saved.id === store.id)?.food ?? 0;
}

/** The preparation this battle began from, keeping the sandbox's current switches. */
export function restorePreparation(state) {
  const next = structuredClone(state.snapshot), { debug } = state.zombie;
  if (debug) {
    const foodWasUnlimited = next.zombie.debug?.unlimitedFood ?? next.zombie.debug?.unlimitedSalvage;
    next.zombie.debug = { ...debug };
    // The switch may have changed since the snapshot's treasury was recorded.
    if (!debug.unlimitedSalvage && next.salvage === FULL_PURSE) next.salvage = debug.salvage;
    if (!debug.unlimitedFood && foodWasUnlimited) restoreFood(next, debug.food);
  }
  return next;
}

export function debugApi({ getState, setState, returnToTitle, run, prepareEncounter, changed, create }) {
  let parked = null;
  const sandbox = fn => run((state, ...args) => state.zombie.debug ? fn(state, ...args) : fail('Debug sandbox only'));
  // Siege and seed changes start from a preparation: mid-battle, the one before it.
  const preparation = state => state.phase === 'live' && !state.zombie.horde?.active ? state : restorePreparation(state);
  const reseed = (state, seed) => {
    state.zombie.debug.seed = state.zombie.encounterSeed = seed;
    state.rng = createRng(seed);
    prepareEncounter(state);
  };
  const chosenBuilding = (state, id) => state.zombie.structures.find(s => (isBuilding(s) || isSalvageBuilding(s)) && (s.building === id || s.id === id));
  const damage = (state, id, amount) => {
    const piece = chosenBuilding(state, id);
    if (!piece || !standing(piece)) return fail('Choose a standing farm, house or granary');
    if (!Number.isFinite(amount) || amount <= 0) return fail('Choose positive damage');
    if (damageBuilding(state, piece, amount) <= 0) destroyPiece(state, piece);
    changed(state);
    if (state.phase === 'live') assignHomes(state);
    return { ok: true, building: piece.building, hp: piece.hp, destroyed: piece.destroyed };
  };
  return {
    debugPlacePlayer: sandbox((state, node, yaw = 0, pitch = 0) => {
      const player = state.zombie.player;
      if (state.phase !== 'live' || !player?.alive) return fail('Live Survival player only');
      if (!Number.isInteger(node) || node < 0 || node >= 2 * N ||
          !Number.isFinite(yaw) || !Number.isFinite(pitch) || !commanderStandable(graph(state), node))
        return fail('Choose a standable node and a finite look direction');
      setPlayerInput(state, {});
      Object.assign(player, centerOf(node), {
        node, layer: Number(node >= N), h: surfaceHeight(state, node), yaw, pitch,
        transition: null, work: null, sprinting: false
      });
      return { ok: true };
    }),
    // SPEC §19 fixtures: look into every room of a building (optionally after
    // removing its zombies); status then follows the ordinary rules.
    debugSweepBuilding: sandbox((state, id, vacate = false) => {
      const z = state.zombie, b = z.city?.buildings[id - 1];
      if (!b?.claimable) return fail('Choose a standing Survival building');
      if (vacate) z.zombies = z.zombies.filter(a => z.buildingAt[(a.node ?? nodeOf(a)) % N] !== id);
      b.seen = b.layout.rooms.flatMap(r => { const out = []; for (let y = r.y; y < r.y + r.h; y++) for (let x = r.x; x < r.x + r.w; x++) out.push(y * W + x); return out; });
      refreshStatuses(state);
      return { ok: true, status: b.status };
    }),
    setFog: sandbox((state, on) => { if (typeof on !== 'boolean') return fail('Choose on or off'); if (!!state.zombie.debug.fogOff !== !on) { state.zombie.debug.fogOff = !on; state.zombie.fog.revision++; } return { ok: true }; }),
    revealMap: sandbox(state => { revealMap(state); return { ok: true }; }),
    fogInfo: sandbox(fogInfo),
    instantClearDesignated: sandbox(instantClearDesignated),
    revealSites: sandbox(state => {
      for (const site of state.zombie.sites) discoverSite(state, site.id);
      return { ok: true, count: state.zombie.sites.length };
    }),
    debugStatus() {
      const debug = getState().zombie?.debug;
      return debug ? { active: true, unlockAll: debug.unlockAll, unlimitedSalvage: debug.unlimitedSalvage,
        unlimitedFood: debug.unlimitedFood, seed: debug.seed } : { active: false };
    },
    // From the title: an empty field. From a campaign: a copy of its castle, as
    // it stood in preparation.
    debugEnter() {
      const origin = getState(), fromTitle = origin.phase === 'title';
      if (!fromTitle && origin.stageId !== 'zombie') return fail('No Zombie Siege');
      if (origin.zombie?.debug) return fail('Already in the debug sandbox');
      const calm = origin.phase === 'live' && !origin.zombie.horde?.active;
      const next = fromTitle ? create(CONFIG.seed) : structuredClone(calm ? origin : origin.checkpoint?.state ?? origin);
      delete next.checkpoint; delete next.snapshot; delete next.results; next.phase = 'live';
      next.zombie.fertile = new Uint8Array(Math.ceil(N / 8));
      next.zombie.debug = { unlockAll: true, unlimitedSalvage: true, unlimitedFood: true,
        salvage: next.salvage, food: rememberFood(next), seed: 0 };
      reseed(next, next.zombie.encounterSeed);
      keepPurseFull(next);
      parked = fromTitle ? null : origin;
      if (parked) clearHistory(parked);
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
      if (!['unlockAll', 'unlimitedSalvage', 'unlimitedFood'].includes(key) || typeof on !== 'boolean') return fail('Unknown debug option');
      if (key === 'unlimitedFood') debug.foodExplicit = true;
      if (debug[key] === on) return { ok: true };
      debug[key] = on;
      if (key === 'unlimitedSalvage') {
        if (on) debug.salvage = state.salvage;
        else state.salvage = debug.salvage;
        // Preserve the original combined switch until food is set separately.
        if (!debug.foodExplicit) {
          debug.unlimitedFood = on;
          if (on) debug.food = rememberFood(state); else restoreFood(state, debug.food);
        }
      }
      if (key === 'unlimitedFood') {
        if (on) debug.food = rememberFood(state); else restoreFood(state, debug.food);
      }
      return { ok: true };
    }),
    debugAddCivilians: sandbox((state, count = 1, job = 'idle') => {
      if (state.phase !== 'live') return fail('Live campaign only');
      if (!Number.isSafeInteger(count) || count < 1 || count > CONFIG.zombie.economy.debugHousing) return fail('Choose a positive civilian count');
      if (job !== 'idle') return fail('New civilians start idle');
      const ids = [];
      for (let i = 0; i < count; i++) {
        const id = state.nextId++; ids.push(id);
        state.zombie.civilians.push({ id, job, site: null, home: 'keep' });
      }
      assignHomes(state); changed(state);
      return { ok: true, ids };
    }),
    debugAddSalvage: sandbox((state, amount) => {
      if (!Number.isFinite(amount) || amount <= 0) return fail('Choose positive salvage');
      if (state.zombie.debug.unlimitedSalvage) state.zombie.debug.salvage += amount;
      else state.salvage += amount;
      return { ok: true, amount };
    }),
    debugDamageBuilding: sandbox(damage),
    debugDestroyBuilding: sandbox((state, id) => {
      const piece = chosenBuilding(state, id);
      return piece ? damage(state, id, piece.hp) : fail('Choose a standing farm, house or granary');
    }),
    toggleRubble: sandbox((state, x, y) => {
      const { width, height } = terrainSize(state);
      if (!Number.isInteger(x) || !Number.isInteger(y) || x < 0 || y < 0 || x >= width || y >= height) return fail('Choose a map tile');
      const rubble = !isRubble(state, x, y);
      setRubbleTile(state, x, y, rubble);
      return { ok: true, rubble, speed: rubbleSpeedAt(state, x, y) };
    }),
    clearRubbleRect: sandbox((state, x0, y0, x1, y1) => {
      if (![x0, y0, x1, y1].every(Number.isInteger)) return fail('Choose map tiles');
      const { width, height } = terrainSize(state);
      const left = Math.max(0, Math.min(x0, x1)), right = Math.min(width - 1, Math.max(x0, x1));
      const top = Math.max(0, Math.min(y0, y1)), bottom = Math.min(height - 1, Math.max(y0, y1));
      let cleared = 0;
      for (let y = top; y <= bottom; y++) for (let x = left; x <= right; x++) if (clearRubbleTile(state, x, y)) cleared++;
      return { ok: true, cleared };
    }),
    rubbleInfo: sandbox((state, x, y) => ({ rubble: isRubble(state, x, y), speed: rubbleSpeedAt(state, x, y) })),
    // Set or skip the countdown to the next major horde.
    debugPrepTime: sandbox((state, seconds) => {
      const limit = Math.max(CONFIG.zombie.hordes.first, CONFIG.zombie.hordes.interval);
      if (state.phase !== 'live' || state.zombie.horde.active) return fail('Only while no horde is here');
      if (!Number.isFinite(seconds) || seconds < 0 || seconds > limit) return fail(`Choose 0–${limit} seconds`);
      state.zombie.horde.countdown = seconds; return { ok: true, remaining: seconds };
    }),
    // Height a heap climbs at (x,y): bodies, the rubble's share and the threshold
    // of the deck it would reach (the walkway above, or the tallest face beside).
    rampInfo: sandbox((state, x, y) => {
      if (!Number.isInteger(x) || !Number.isInteger(y) || x < 0 || y < 0 || x >= W || y >= W) return fail('Choose a map tile');
      const nav = graph(state), z = state.zombie, tile = y * W + x;
      const bodies = pileHeight(z.corpses, nav.walk, nav.walls, tile, nav.ditches), height = rampHeight(z.corpses, nav.walk, nav.walls, tile, nav.ditches, z.rubble);
      const faces = [tile, tile - 1, tile + 1, tile - W, tile + W].filter(t => t >= 0 && t < N && (t === tile ? nav.decks[t]?.type === 'walkway' : nav.walls[t] && nav.decks[t]));
      const threshold = faces.length ? Math.min(...faces.map(t => rampThreshold(nav, t))) : null;
      return { ok: true, corpses: z.corpses[tile], bodies, rubble: height - bodies, height, threshold, ramp: threshold !== null && height >= threshold };
    }),
    // A heap of `mass` bodies on one ground tile, e.g. beneath a walkway or by a building.
    debugPile: sandbox((state, x, y, mass) => {
      if (!Number.isInteger(x) || !Number.isInteger(y) || x < 0 || y < 0 || x >= W || y >= W) return fail('Choose a map tile');
      if (!Number.isFinite(mass) || mass < 0) return fail('Choose a mass of zero or more');
      state.zombie.corpses[y * W + x] = mass; state.zombie.rampRevision++; invalidate(state);
      return { ok: true, mass };
    }),
    // Who may walk from the keep door onto a salvage building's roof.
    roofAccess: sandbox((state, siteId) => {
      const site = state.zombie.sites.find(s => s.id === siteId), pieces = state.zombie.structures.filter(s => isSalvageBuilding(s) && s.site === siteId);
      if (!site || !pieces.length) return fail('Choose a site with a building');
      const roof = pieces.filter(p => !p.destroyed && p.hp > 0).map(p => N + p.y * W + p.x);
      const path = roof.length ? route(state, doorNodes(state).ground, roof) : null;
      return { ok: true, standing: roof.length > 0, connected: !!path, steps: path ? path.length - 1 : null, height: pieces[0].high ? CONFIG.zombie.highWallHeight : CONFIG.zombie.wallHeight };
    }),
    fogAt: sandbox((state, x, y) => ({ ok: true, state: ['unexplored', 'explored', 'visible'][visibility(state, x, y)] })),
    debugEvacuate: sandbox(state => {
      if (state.phase !== 'live') return fail('Live campaign only');
      const forecast = startEvacuation(state);
      return { ok: true, ...forecast };
    }),
    // Only the encounter changes; the sandbox castle stays.
    debugSiege: sandbox((state, index) => {
      if (!Number.isSafeInteger(index) || index < 1 || index > MAX_SIEGE) return fail(`Choose a siege from 1 to ${MAX_SIEGE}`);
      const next = preparation(state);
      if (index !== next.siegeIndex) clearHistory(next);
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
    // Back to the castle as it stood when the horde arrived.
    debugRestart: sandbox(state => {
      if (!state.snapshot) return fail('No horde to restart');
      setState(restorePreparation(state));
      return { ok: true };
    }),
    // A fresh field: starting castle and garrison, same siege, seed and switches.
    debugReset: sandbox(state => {
      const { debug } = state.zombie, next = create(debug.seed);
      next.siegeIndex = state.siegeIndex; next.zombie.survived = state.siegeIndex - 1;
      next.zombie.debug = { ...debug, salvage: next.salvage, food: rememberFood(next) };
      prepareEncounter(next);
      setState(next);
      return { ok: true };
    }),
  };
}
