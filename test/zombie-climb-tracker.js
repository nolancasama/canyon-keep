import { keepRoofNodes, nodeOf } from '../src/sim/zombie/graph.js';
import { isStuck } from '../src/sim/zombie/diagnostics.js';

// Sample after each simulation tick. Object identity and remaining are retained
// separately because the simulation mutates the same climb object in place.
export class ClimbTracker {
  constructor() { this.units = new Map(); this.edges = new Map(); this.events = []; }
  sample(state) {
    const time = state.time, roof = new Set(keepRoofNodes(state)), seen = new Set();
    for (const u of state.zombie.zombies) {
      seen.add(u.id);
      let r = this.units.get(u.id);
      if (!r) { r = { id:u.id, events:[], starts:0, completions:0, aborts:0, restarts:0, descents:0, reclimbs:0, maxDuration:0, roof:false, reachedRoof:false, keep:false, stale:false, exempt:false, stuck:false, edges:new Map() }; this.units.set(u.id,r); }
      const log = (type, detail = {}) => { const e = { time:+time.toFixed(3), id:u.id, type, ...detail }; r.events.push(e); this.events.push(e); };
      const c = u.climb, prev = r.active, atRoof = roof.has(nodeOf(u));
      if (atRoof && !r.roof) { r.reachedRoof = true; log('roof arrival', { node:nodeOf(u) }); }
      if (!atRoof && r.roof && u.hp > 0 && !u.neutralised) { r.descents++; r.leftRoof = true; log('roof departure', { node:nodeOf(u), act:u._act, prey:u._prey }); }
      r.roof = atRoof;
      if (u._act === 'keep' || u._act === 'door') r.keep = true;
      if (prev && (!c || c !== prev.object)) {
        // A completed climb may chain straight into the next edge in the same tick.
        if ((!c ? nodeOf(u) === prev.to : c.from === prev.to && c.to !== prev.to) && u.hp > 0 && !u.neutralised) { r.completions++; log('complete', { to:prev.to }); }
        else if (!c || c.from !== prev.from || c.to !== prev.to) { r.aborts++; log('abort', { from:prev.from, to:prev.to, node:nodeOf(u), hp:u.hp, neutralised:!!u.neutralised }); }
      }
      if (c && prev && (c !== prev.object || c.remaining > prev.remaining + 1e-8) && c.from === prev.from && c.to === prev.to) {
        r.restarts++; log('restart', { from:c.from, to:c.to, before:prev.remaining, remaining:c.remaining, replaced:c !== prev.object });
      }
      if (c && (!prev || (c !== prev.object && (c.from !== prev.from || c.to !== prev.to)))) {
        const key = `${c.from}->${c.to}`, old = r.edges.get(key) ?? 0;
        r.starts++; r.edges.set(key,old+1);
        if (old) { r.repeatStarts = (r.repeatStarts ?? 0)+1; log('repeat edge', { edge:key, reason:r.leftRoof ? 'after roof departure' : 'no roof departure recorded' }); }
        if (r.leftRoof && roof.has(c.to) && !roof.has(c.from)) { r.reclimbs++; r.leftRoof = false; log('roof reclimb', { from:c.from, to:c.to }); }
        if (!this.edges.has(key)) this.edges.set(key,new Set()); this.edges.get(key).add(u.id);
        log('start', { from:c.from, to:c.to, total:c.total, stair:!!c.stair, transition:c.transition ?? null, remaining:c.remaining });
        r.active = { object:c, from:c.from, to:c.to, start:time, total:c.total, remaining:c.remaining };
      } else if (c && prev) { prev.object=c; prev.remaining=c.remaining; }
      else if (!c) r.active = null;
      if (r.active) {
        const duration = time-r.active.start; r.maxDuration=Math.max(r.maxDuration,duration);
        if (duration > 3*r.active.total + 1e-8 && !r.stuck) { r.stuck=true; log('stuck climb', { duration, total:r.active.total }); }
        if ((u.hp <= 0 || u.neutralised) && !r.stale) { r.stale=true; log('stale climb', { hp:u.hp, neutralised:!!u.neutralised }); }
        if (r.stuck && !isStuck(u) && isStuck({ ...u, climb:null }) && !r.exempt) { r.exempt=true; log('stale climb hides isStuck'); }
      }
    }
    for (const r of this.units.values()) if (!seen.has(r.id) && r.active && !r.removed) { r.removed=true; r.stale=true; const e={time,id:r.id,type:'removed with climb'}; r.events.push(e); this.events.push(e); }
  }
  summary() {
    const units=[...this.units.values()], sum=k=>units.reduce((n,r)=>n+(r[k]||0),0);
    return { spawned:units.length, climbers:units.filter(r=>r.starts).length, completions:sum('completions'), aborts:sum('aborts'), repeats:sum('repeatStarts'), descents:sum('descents'), reclimbs:sum('reclimbs'), restarts:sum('restarts'), stuck:units.filter(r=>r.stuck).length, stale:units.filter(r=>r.stale).length, exempt:units.filter(r=>r.exempt).length, roof:units.filter(r=>r.reachedRoof).length, keep:units.filter(r=>r.keep).length, sharedEdges:[...this.edges.values()].filter(s=>s.size>1).length, maxEdgeUsers:Math.max(0,...[...this.edges.values()].map(s=>s.size)) };
  }
}
