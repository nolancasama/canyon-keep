// Run `node test/garrison-balance-comparison.js` in this checkout. For the
// rooftop baseline, extract revision ca50a5bf9d43da4cd63091521a973c41d870e144
// to a separate directory, copy this script into its test/ directory, and run
// the same command there. Both runs use their revision's unmodified simulation.
// Candidate pairs are in range and in front of their position; blocked counts
// include obstruction and parapet blindness at the start of the encounter.
import { createGame } from '../src/sim/campaign.js';
import { shotCheck } from '../src/sim/zombie/combat.js';
import { firingPositions, positionUnit, syncGarrison } from '../src/sim/zombie/garrison.js';
import { applyKeepLevel } from '../src/sim/zombie/blueprints.js';
import { place, zombie } from './zombie-helpers.js';

function run(layout) {
  const game = createGame({ stage: 'zombie', seed: 123 });
  const g = { game, api: game.api.zombie, get state() { return game.state; }, get z() { return game.state.zombie; } };
  applyKeepLevel(g.state, 2);
  g.state.salvage = 10000;
  if (layout === 'ring') {
    for (let y = 28; y <= 34; y++) for (let x = 28; x <= 34; x++) {
      if (x === 28 || x === 34 || y === 28 || y === 34) place(g, 'wall', x, y);
    }
  } else if (layout === 'adjacent high wall') {
    place(g, 'highwall', 29, 31);
  }
  syncGarrison(g.state);
  // Fixed, stationary horde isolates firing performance from navigation.
  for (let i = 0; i < 32; i++) {
    const a = i * Math.PI * 2 / 32;
    zombie(g, Math.round(31 + 7 * Math.cos(a)), Math.round(31 + 7 * Math.sin(a)), { speed: 0 });
  }
  let blocked = 0, eligible = 0;
  for (const p of firingPositions(g.state)) {
    const a = g.z.reserve.find(u => u.loophole === p.index);
    if (!a) continue;
    const shooter = positionUnit(a, p);
    for (const target of g.z.zombies) {
      if ((target.x - p.x) * p.nx + (target.y - p.y) * p.ny <= 0) continue;
      const result = shotCheck(g.state, shooter, target);
      if (result === 'range') continue;
      eligible++;
      if (result === 'obstructed' || result === 'blind') blocked++;
    }
  }
  for (let i = 0; i < 600; i++) g.api.step(1 / 60);
  return { layout, blocked, eligible, kills: g.z.killed ?? 0 };
}

for (const layout of ['open', 'ring', 'adjacent high wall']) console.log(JSON.stringify(run(layout)));
