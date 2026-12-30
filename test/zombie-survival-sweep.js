// Test helper: the player has looked into every room of a building (SPEC §19.3).
// Status then follows the real rule: Cleared only if no living zombie is inside.
import { tiles } from '../src/sim/zombie/city-layout.js';
import { refreshStatuses } from '../src/sim/zombie/clearance.js';

// `vacate` removes the building's zombies first, for tests about something else.
export function sweep(state, id, { vacate = false } = {}) {
  const z = state.zombie, b = z.city.buildings[id - 1];
  if (vacate) z.zombies = z.zombies.filter(a => z.buildingAt[(a.node ?? 0) % (64 * 64)] !== id);
  b.seen = b.storeys.flatMap(l => l.rooms.flatMap(tiles));
  refreshStatuses(state);
  return b;
}
