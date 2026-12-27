import { siteDiscovered } from '../../sim/zombie/fog.js';
import { World } from './world.js';

export function pieceVisible(state, piece) {
  if (piece.type !== 'salvagebuilding') return true;
  const site = state.zombie.sites.find(s => s.id === piece.site);
  return !site || siteDiscovered(state, site);
}

// The art builders draw every structure in their input. Supply a filtered
// view only at rebuild time so the simulation and its graph stay authoritative.
export class CommanderWorld extends World {
  update(state, elapsed) {
    const hidden = state.zombie.sites.filter(s => !siteDiscovered(state, s)).map(s => s.id).join(',');
    if (this.hidden !== hidden) this.revision = null;
    this.hidden = hidden;
    super.update(state, elapsed);
  }

  rebuild(state) {
    if (!this.hidden) return super.rebuild(state);
    const z = state.zombie;
    const view = Object.create(z);
    view.structures = z.structures.filter(p => pieceVisible(state, p));
    super.rebuild({ ...state, zombie: view });
  }
}
