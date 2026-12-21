// Run with: node test/zombie-climb-probe.js [A|...|I|all]
import { pathToFileURL } from 'node:url';
import { CONFIG } from '../src/config.js';
import { zombieGameAt, postRoof, place, line, quietSiege, zombie, tile, node } from './zombie-helpers.js';
import { graph, invalidate, nodeOf } from '../src/sim/zombie/graph.js';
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

// Stage R: unlike the keep-stair probes, this fixture puts the nearest
// defender outside normal acquisition range but inside ground ramp sense.
// Count completed transitions by zombie id and undirected ramp identity;
// a stream of different climbers cannot be mistaken for one body cycling.
export function rampPursuitFixture({ high = false, rubble = false } = {}) {
  const g = zombieGameAt(7, 777);
  g.state.salvage = 1e6;
  g.z.keep.hp = g.z.keep.maxHp = 1e9;
  for (let y = 19; y <= 23; y++) for (let x = 19; x <= 30; x++) g.z.rubble[tile(x, y)] = 0;
  g.z.rubbleRevision++;
  invalidate(g.state);
  line(g, high ? 'highwall' : 'wall', 20, 20, 25, 20);
  if (high) {
    line(g, 'walkway', 25, 21, 28, 21);
    place(g, 'highstairs', 25, 20, { dir: 's' });
    place(g, 'stairs', 29, 21, { dir: 's' });
  } else {
    line(g, 'walkway', 26, 20, 28, 20);
    // Put the ordinary stair away from the keep. Otherwise the keep flow
    // happens to carry a forgetful climber east into reacquisition range,
    // masking the same targeting error visible on the high-wall fixture.
    place(g, 'stairs', 19, 20, { dir: 's' });
  }
  g.z.archers = g.z.archers.slice(0, 2);
  const [target, walkwaySoldier] = g.z.archers;
  const placements = [[target, 25, 20], [walkwaySoldier, 28, high ? 21 : 20]];
  for (const [soldier, x, y] of placements) {
    const result = g.api.post(soldier.id, x, y, 1);
    if (!result.ok) throw Error(`ramp fixture post: ${result.reason}`);
    soldier.cooldown = 1e6; soldier.hp = soldier.maxHp = 1e9;
  }
  g.api.stance(g.z.archers.map(a => a.id), 'hold');
  const ground = node(20, 21), top = node(20, 20, 1);
  g.z.rubble[ground] = rubble ? 1 : 0;
  g.z.rubbleRevision++;
  const threshold = high ? CONFIG.zombie.rampAtHigh : CONFIG.zombie.rampAt;
  g.z.corpses[ground] = threshold - (rubble ? CONFIG.zombie.rubbleRampHeight : 0);
  g.z.rampRevision++;
  invalidate(g.state);
  if (!graph(g.state).adj[ground].some(e => e.node === top && e.transition === 'ramp')) throw Error('ramp fixture needs its corpse edge');
  quietSiege(g);
  const climber = zombie(g, 20, 21, { hp: 1e9, maxHp: 1e9, speed: CONFIG.zombie.zombieSpeed });
  return { g, climber, target, walkwaySoldier, ground, top, threshold };
}

export function runRampPursuitScenario(options = {}) {
  const fixture = rampPursuitFixture(options), { g, climber, target } = fixture;
  const units = new Map(), starts = [], transitions = [], tick = CONFIG.zombie.dt;
  let previous = null, melee = false, maxElevatedX = 0;
  for (let i = 0; i < Math.ceil((options.seconds ?? 45) / tick); i++) {
    g.api.step(tick);
    const current = climber.climb;
    if (previous && current !== previous.object && nodeOf(climber) === previous.to) {
      const key = [previous.from, previous.to].sort((a, b) => a - b).join(':');
      let unit = units.get(climber.id);
      if (!unit) { unit = { id: climber.id, up: 0, down: 0, reversals: 0, ramps: new Map() }; units.set(climber.id, unit); }
      const prior = unit.ramps.get(key);
      if (prior && prior.from === previous.to && prior.to === previous.from) unit.reversals++;
      const event = { id: climber.id, time: +g.state.time.toFixed(3), ramp: key, from: previous.from, to: previous.to, direction: previous.to >= 4096 ? 'up' : 'down', target: climber._prey };
      unit[event.direction]++; unit.ramps.set(key, event); transitions.push(event);
    }
    if (current?.transition === 'ramp' && current !== previous?.object) starts.push({ id: climber.id, time: g.state.time, from: current.from, to: current.to, target: climber._prey });
    previous = current?.transition === 'ramp' ? { object: current, from: current.from, to: current.to } : null;
    if (climber.layer === 1) maxElevatedX = Math.max(maxElevatedX, climber.x);
    melee ||= climber._act === 'melee' && climber._prey === target.id;
  }
  return { ...fixture, starts, transitions, units, melee, maxElevatedX };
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
