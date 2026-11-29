// Headless balance probe: `node test/zombie-probe.js [count] [seconds]`.
// Prints the crossfire comparison table recorded in DESIGN_DECISIONS.md.
import { measure } from './zombie-defences.js';
const count = Number(process.argv[2] ?? 180), seconds = Number(process.argv[3] ?? 120);
console.table(['straight', 'salient', 'corridor'].map(kind => measure(kind, { count, seconds })));
