import { CONFIG } from '../config.js';
import { N, W, doorNodes, fromKeep, isGate, isSpan, nodeOf } from '../sim/zombie/graph.js';
import { pileProgress } from '../sim/zombie/combat.js';
import { alarmList } from '../sim/zombie/command.js';
import { encounterAt } from '../sim/zombie/encounters.js';
import { pressureStatus } from '../sim/zombie/pressure.js';

const directions = ['East', 'South-east', 'South', 'South-west', 'West', 'North-west', 'North', 'North-east'];
const severityRank = { info: 0, warning: 1, critical: 2 };
const waveNoticeSeconds = 4;
const tileTarget = node => ({ x: node % W, y: Math.floor(node % N / W) });
const standing = piece => piece.hp > 0 && !piece.destroyed && !piece.rubble;

export function compassLocation(keep, target) {
  const dx = target.x + (target.w ?? 1) / 2 - (keep.x + keep.w / 2);
  const dy = target.y + (target.h ?? 1) / 2 - (keep.y + keep.h / 2);
  if (dx === 0 && dy === 0) return 'Centre';
  return directions[(Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) + 8) % 8];
}

function structureAlerts(state, add) {
  const { structures, keep } = state.zombie;
  const intactAtStart = new Set(state.snapshot?.zombie.structures.filter(standing).map(piece => piece.id));
  for (const piece of structures) {
    const target = { x: piece.x, y: piece.y };
    const location = compassLocation(keep, target);
    const selection = { structureId: piece.id };
    if (!standing(piece)) {
      if (intactAtStart.has(piece.id) && !isSpan(piece) && !['charge', 'ditch'].includes(piece.type)) {
        const name = isGate(piece) ? 'gate' : 'wall section';
        add(`loss:${piece.id}`, 'warning', '✕', `${location} ${name} destroyed`, target, selection);
      }
      continue;
    }
    if (isGate(piece)) {
      const { stage, damage } = pressureStatus(piece);
      const label = `${piece.type === 'highgate' ? 'High Gate' : 'Gate'} (${location})`;
      if (stage === 'critical') add(`gate:${piece.id}`, 'critical', '⛩', `${label}: breach imminent`, target, selection);
      else if (stage !== 'holding' || damage !== 'sound') {
        const strain = stage === 'straining' ? 'heavy strain' : stage === 'building' ? 'pressure building' : 'damaged';
        add(`gate:${piece.id}`, 'warning', '⛩', `${label}: ${strain}`, target, selection);
      }
    }
    const progress = pileProgress(state, piece.x, piece.y);
    if (progress >= .8) {
      const status = progress >= 1 ? 'corpse ramp climbable' : 'corpse ramp nearly climbable';
      add(`ramp:${piece.id}`, 'warning', '☠', `${location} wall: ${status}`, target, selection);
    }
  }
}

function groundCompromised(archer, horde) {
  const { compromisedCount, compromisedRadius } = CONFIG.zombie.command;
  let count = 0;
  for (const zombie of horde) {
    if (zombie.layer === 0 && Math.hypot(zombie.x - archer.x, zombie.y - archer.y) <= compromisedRadius + 1e-6) {
      if (++count >= compromisedCount) return true;
    }
  }
  return false;
}

function soldierTarget(soldiers) {
  const xs = soldiers.map(a => Math.floor(a.x)), ys = soldiers.map(a => Math.floor(a.y));
  const x = Math.min(...xs), y = Math.min(...ys);
  return { x, y, w: Math.max(...xs) - x + 1, h: Math.max(...ys) - y + 1 };
}

function soldierAlerts(state, observation, horde, add) {
  const { archers, groups, keep } = state.zombie;
  const byMember = new Map();
  for (const group of groups ?? []) for (const id of group.members) byMember.set(id, group);
  const mounted = new Set(observation?.compromisedComponents);
  const threats = new Map();
  const report = (archer, kind, severity, icon, text) => {
    const group = byMember.get(archer.id);
    const key = group ? `${kind}:group:${group.id}` : `${kind}:soldier:${archer.id}`;
    if (!threats.has(key)) threats.set(key, { severity, icon, text, group, soldiers: [] });
    threats.get(key).soldiers.push(archer);
  };
  for (const archer of archers) {
    if (archer.hp <= 0) continue;
    const node = nodeOf(archer);
    if (archer.layer === 1 ? mounted.has(observation?.battlementComponents?.[node - N]) : groundCompromised(archer, horde)) {
      report(archer, 'compromised', 'critical', '⚑', 'position compromised');
    }
    if (archer.moraleState === 'routing') report(archer, 'routing', 'warning', '➶', 'routing');
    if (node >= 0 && !fromKeep(state, node)) report(archer, 'cut-off', 'warning', '⚑', 'cut off from the keep');
  }
  for (const [key, { severity, icon, text, group, soldiers }] of threats) {
    const target = soldierTarget(soldiers), location = compassLocation(keep, target);
    const name = group ? `${group.name} (${soldiers.length})` : `Soldier #${soldiers[0].id}`;
    add(key, severity, icon, `${name} (${location}): ${text}`, target, { archerIds: soldiers.map(a => a.id) });
  }
}

function informationAlerts(state, keepTarget, add) {
  const z = state.zombie;
  if (z.schedule.length) {
    const encounter = encounterAt(state.siegeIndex, z.encounterSeed);
    encounter.waves.forEach(({ start, size, entries }, index) => {
      if (!size || state.time < start || state.time >= start + waveNoticeSeconds) return;
      const { x, y } = entries[0];
      const locations = [...new Set(entries.map(entry => compassLocation(z.keep, entry)))].join(' / ');
      add(`wave:${index + 1}`, 'info', '➜', `Wave ${index + 1} arriving (${locations})`, { x, y });
    });
  }
  for (const { id, name } of alarmList(state)) {
    const alarm = z.command?.alarms?.[id];
    if (!alarm?.active) continue;
    const target = alarm.at ? { x: alarm.at.x, y: alarm.at.y } : keepTarget;
    add(`alarm:${id}`, 'info', '⚑', `${name} raised (${compassLocation(z.keep, target)})`, target, id === 'keep' ? { keep: true } : undefined);
  }
}

// Keep announcements for all active conditions so the three-item display can
// change without re-announcing alerts which were merely outside its cutoff.
export function deriveZombieAlerts(state, observation, previous) {
  const active = new Map();
  if (state.phase !== 'siege') return { alerts: [], memory: { active, order: 0 } };
  let order = previous?.order ?? 0;
  const add = (key, severity, icon, text, target, selection) => {
    const alert = { key, severity, icon, text, target, ...selection };
    const prior = previous?.active.get(key);
    const reannounce = !prior || severityRank[severity] > severityRank[prior.alert.severity];
    active.set(key, { alert, order: reannounce ? ++order : prior.order });
  };

  const { keep, zombies } = state.zombie;
  const keepTarget = { x: keep.x, y: keep.y, w: keep.w, h: keep.h };
  const horde = zombies.filter(zombie => zombie.hp > 0 && !zombie.neutralised);
  if (keep.hp < .35 * keep.maxHp) add('keep-health', 'critical', '✚', 'Keep health below 35%', keepTarget, { keep: true });
  const door = observation?.door ?? { ...doorNodes(), secure: keep.door?.hp > 0 };
  const doorBroken = !door.secure, doorAttacked = horde.some(zombie => zombie._act === 'door');
  if (doorBroken || doorAttacked) {
    add('keep-door', 'critical', '⚠', `Keep door ${doorBroken ? 'broken' : 'under attack'}`, tileTarget(door.ground), { keep: true });
  }
  structureAlerts(state, add);
  soldierAlerts(state, observation, horde, add);
  informationAlerts(state, keepTarget, add);

  const alerts = [...active.values()]
    .sort((a, b) => severityRank[b.alert.severity] - severityRank[a.alert.severity] || b.order - a.order)
    .slice(0, 3).map(entry => entry.alert);
  return { alerts, memory: { active, order } };
}
