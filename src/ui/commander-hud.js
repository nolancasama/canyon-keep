import { garrisonStatus } from '../sim/zombie/garrison.js';
import { isGate } from '../sim/zombie/graph.js';
import { siteDiscovered } from '../sim/zombie/fog.js';
import { siteAt } from '../sim/zombie/terrain.js';
import { salvageSiteStatus } from './zombie-work-status.js';

function health(piece) {
  const condition = piece.destroyed || piece.rubble || piece.hp <= 0 ? 'Destroyed' : piece.hp < piece.maxHp ? 'Damaged' : 'Intact';
  return `${Math.ceil(piece.hp)}/${piece.maxHp} HP · ${condition}`;
}

function describeUnit(ui, hit) {
  const a = hit.unit;
  if (hit.kind === 'civilian') {
    const c = ui.api.civilianInfo(a.id);
    return c ? `${c.name} · ${c.occupation}\n${c.status} · ${c.task ?? 'Delivering salvage'}` : '';
  }
  if (hit.kind === 'zombie') return `${a.kind} #${a.id} · ${Math.ceil(a.hp)}/${a.maxHp} HP`;
  const ammo = a.ammo != null ? ` · ${a.ammo} rounds` : a.fuel != null ? ` · ${a.fuel} bursts` : '';
  const post = hit.garrison ? 'Keep garrison' : a.post
    ? `Post ${Math.floor(a.post.x)}, ${Math.floor(a.post.y)} · ${a.post.layer ? 'Raised' : 'Ground'}` : 'Unposted';
  return `${ui.soldierName(a)} #${a.id} · ${Math.ceil(a.hp)}/${a.maxHp} HP${ammo}\n${post} · ${a.stance ?? 'hold'}`;
}

export function describeTarget(ui, hit) {
  if (!hit) return '';
  if (hit.unit) return describeUnit(ui, hit);
  const { x, y, piece, blueprint } = hit;
  const z = ui.state.zombie;
  const lines = [];
  if (hit.id === 'keep') lines.push(`Keep L${z.keep.level} · ${health(z.keep)}`);
  if (piece) {
    lines.push(`${ui.structureName(piece.type)} · ${health(piece)}`);
    if (isGate(piece)) {
      const gate = ui.api.gateStatus(piece.id);
      lines.push(`${gate.mode} · ${gate.open ? 'Open' : 'Closed'}${gate.motion ? ' · ' + gate.motion : ''}`);
    } else if (piece.type === 'drawbridge') {
      const span = z.structures.filter(p => p.span === piece.span && p.type === piece.type);
      const details = ui.drawbridgeDetails(piece, span.reduce((n, p) => n + p.hp, 0), span.reduce((n, p) => n + p.maxHp, 0));
      lines.push(details.state + (details.jammed ? ' · Winch jammed' : ''));
    }
  }
  if (blueprint) {
    const title = blueprint.kind === 'keep' ? `Upgrade to L${blueprint.level}` : `${ui.structureName(blueprint.type)} blueprint`;
    lines.push(`${title} · ${Math.round(blueprint.progress * 100)}%\n${blueprint.status} · ${blueprint.workers ?? 0} builders`);
  }
  if (!lines.length) {
    const site = siteAt(ui.state, x, y);
    if (site && siteDiscovered(ui.state, site)) {
      lines.push(`Salvage site · ${site.reserve} left · ${ui.economy.siteStatuses.get(site.id) ?? salvageSiteStatus(ui.state, site)}`);
    } else lines.push(`Ground · ${x}, ${y}`);
  }
  return lines.join('\n');
}

export function overview(ui) {
  const { keep, debug } = ui.state.zombie;
  const { workers, food, housing } = ui.economy;
  const g = garrisonStatus(ui.state);
  const horde = ui.api.hordeStatus();
  const seconds = Math.max(0, Math.ceil(horde.countdown));
  const clock = Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
  return {
    keep: `Keep L${keep.level} · ${Math.ceil(keep.hp)}/${keep.maxHp} HP`,
    stock: `Salvage ${debug?.unlimitedSalvage ? '∞' : Math.floor(ui.state.salvage)} · Food ${food}`,
    horde: horde.active ? `Horde ${horde.number} active` : 'Horde in ' + clock,
    population: `Civilians ${workers.total}/${housing} · ${workers.idle} idle · ${workers.total - workers.idle} working`,
    military: `Soldiers ${g.deployed + g.returning} deployed · ${g.stationed} reserve · Keep ${g.active}/${g.capacity} manned`,
    alerts: ui.alerts.filter(a => a.severity === 'critical').slice(0, 3).map(a => a.text).join('\n')
  };
}
