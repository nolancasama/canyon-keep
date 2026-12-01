// Headless crowd probe: `node test/zombie-crowd-probe.js [count] [seconds] [entries]`.
// Releases a horde on the real siege schedule with no archers and reports
// how many figures stay distinguishable, how many tiles the crowd covers,
// and the simulation cost per tick. `entries` is 1 (one northern entry, the
// worst case) or a siege's announced entry count (3, 5 or 8).
import { performance } from 'node:perf_hooks';
import { crowdStats } from './zombie-crowd.js';
import { zombieGame } from './zombie-helpers.js';
import { releaseHorde } from './zombie-defences.js';
import { announcedEntries } from '../src/sim/zombie/zombie.js';

const count = Number(process.argv[2] ?? 180), seconds = Number(process.argv[3] ?? 30), entryCount = Number(process.argv[4] ?? 1);
const g = zombieGame(777);
g.z.archers = []; g.z.keep.hp = g.z.keep.maxHp = 1e9;
releaseHorde(g, count);
if (entryCount > 1) {
  const siege = { 3: 1, 5: 2, 8: 3 }[entryCount] ?? 3;
  g.z.entries = announcedEntries(siege);
  g.z.schedule = g.z.schedule.map((s, i) => ({ ...s, ...g.z.entries[Math.floor(i / 16) % g.z.entries.length] }));
}
let worst = 0, ticks = 0;
const rows = [];
const started = performance.now();
for (let t = 0; t < seconds; t += 5) {
  const before = performance.now(); g.api.step(5); ticks += 300;
  worst = Math.max(worst, (performance.now() - before) / 300);
  rows.push({ t: t + 5, ...crowdStats(g) });
}
console.table(rows);
console.log(`${count} zombies · mean ${((performance.now() - started) / ticks).toFixed(3)} ms/tick · worst 5 s window ${worst.toFixed(3)} ms/tick`);
