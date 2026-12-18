// Run with: node test/zombie-climb-probe.js [A|...|I|all]
import { pathToFileURL } from 'node:url';
import { CONFIG } from '../src/config.js';
import { zombieGameAt, postRoof } from './zombie-helpers.js';
import { releaseHorde } from './zombie-defences.js';
import { TRENCH_LAYOUTS } from './zombie-trench-probe.js';
import { ClimbTracker } from './zombie-climb-tracker.js';

const north = (y=0) => [{id:'north', x:30, y, name:'North', edge:'north'}];
function put(g,type,x,y) { const r=g.api.place(type,x,y); if(!r.ok) throw Error(`${type} ${x},${y}: ${r.reason}`); }
function ring(g) {
  for(let x=26;x<=36;x++) for(const y of [25,36]) put(g,'wall',x,y);
  for(let y=26;y<36;y++) for(const x of [26,36]) put(g,'wall',x,y);
  put(g,'gate',30,25);
}
export function runScenario(name, options={}) {
  const base=name[0], count=options.count ?? ({A:10,B:50,C:200,D:50,E:50,F:50,G:50,H:10,I:10}[base]);
  const g=zombieGameAt(7,777); g.state.salvage=1e6; g.z.keep.hp=g.z.keep.maxHp=1e9;
  // Roof defenders induce door attacks and the keep stair; hold them in place.
  postRoof(g,g.z.archers.slice(0,6)); g.z.archers=g.z.archers.slice(0,6);
  g.api.stance(g.z.archers.map(a=>a.id),'hold');
  // Prevent ranged fire ending the exercise before the stair can be observed.
  for(const a of g.z.archers) { a.cooldown=1e6; a.hp=a.maxHp=1e9; }
  if(base==='E') ring(g);
  if(base==='F') TRENCH_LAYOUTS.ring(g);
  if(base==='G') { for(let x=24;x<=38;x++) { put(g,'wall',x,27); put(g,'ditch',x,26); g.z.corpses[26*64+x]=CONFIG.zombie.ditchFillMass; } }
  if(base==='H') { put(g,'wall',20,20); put(g,'wall',22,20); put(g,'wall',21,20); put(g,'gate',21,20); }
  const dense=base==='D'||name.startsWith('I-D')||base==='H';
  releaseHorde(g,count,north(dense?27:0));
  const tracker=new ClimbTracker(), seconds=options.seconds ?? (base==='C'?180:60), tick=CONFIG.zombie.dt;
  let changed=false, changeResult=null;
  // A display frame at 1/20, 2x or 4x consists of 3, 2 or 4 fixed
  // simulation ticks respectively; observe each tick within the frame.
  const perFrame=name.endsWith('2x')?2:name.endsWith('4x')?4:1;
  const step=name.endsWith('1/20')?3*tick:tick;
  let terminal=null;
  for(let i=0;g.state.time<seconds-1e-8;i++) {
    g.api.step(step); tracker.sample(g.state);
    // Continue observing after roof overrun; finish() only records results,
    // and re-entering siege leaves combat and navigation unchanged.
    if(g.state.phase!=='siege') {
      terminal ??= {phase:g.state.phase, reason:g.state.results?.reason, time:g.state.time};
      if(g.state.phase==='victory') break;
      g.state.phase='siege';
    }
    if(base==='H'&&!changed && g.z.zombies.some(z=>z.climb)) {
      const a=g.z.archers[0]; changeResult={ move:g.api.move([a.id],29,32,0), gate:g.api.setGateMode?.(g.z.structures.find(s=>s.type==='gate').id,'open') };
      changed=true;
    }
    if(base==='C' && g.state.time>=60 && g.z.spawned>=count && g.z.zombies.every(z=>z.hp<=0||z.neutralised)) break;
    if ((i+1)%perFrame===0) { /* frame boundary: no larger physics step */ }
  }
  return {name, tracker, summary:tracker.summary(), time:g.state.time, changed, changeResult, terminal};
}

export function scenarios() { return ['A','B','C','D','E','F','G','H',...['A','D'].flatMap(s=>['1/60','1/20','2x','4x'].map(rate=>`I-${s}-${rate}`))]; }
export function printResult(r) {
  console.table([{ scenario:r.name, ...r.summary, seconds:+r.time.toFixed(1) }]);
  for(const u of r.tracker.units.values()) if(u.restarts||u.stuck||u.stale||u.aborts||u.reclimbs||u.repeatStarts) console.log(`zombie ${u.id}: ${JSON.stringify(u.events)}`);
  if(r.name==='H') console.log('mid-climb commands:',JSON.stringify(r.changeResult));
}
if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  const requested=(process.argv[2]??'all').toUpperCase();
  for(const name of scenarios().filter(n=>requested==='ALL'||n.toUpperCase()===requested||requested==='I'&&n.startsWith('I-'))) printResult(runScenario(name));
}
