export const useNames = {
  refuge: 'Corner shop', apartment: 'Apartment block', warehouse: 'Warehouse',
  office: 'Office tower', supermarket: 'Supermarket', hardware: 'Hardware store',
  shop: 'Shop', grocery: 'Grocery shop', school: 'School', parking: 'Parking garage'
};

export const buildingName = building => useNames[building.use ?? building.archetype];

export function demolitionAlert(d) {
  if (d.held) return 'Demolition held — people inside';
  return d.planted ? `Demolition in ${Math.ceil(d.fuse)} s` : '';
}

export function needText(need) {
  if (need.waiting) return 'Establish a headquarters first';
  if (need.tiles.length) return `Clear ${need.tiles.length} rubble tiles`;
  if (need.amount) return `Need ${need.amount} ${need.resource}`;
  return 'Ready to leave';
}

export function promptText(target) {
  if (!target) return '';
  const { type, need, resource, amount, cost } = target;
  switch (type) {
    case 'search': return `Hold E — Search · ${amount} ${resource}`;
    case 'deliver': return 'E — Deliver supplies';
    case 'clear': return target.reason ? `Hold E — Clear rubble · ${target.reason}` : 'Hold E — Clear rubble';
    case 'build': return 'Hold E — Build';
    case 'repair': return 'Hold E — Repair';
    case 'secure': return target.reason ? `G — ${target.reason}` : `Hold G — Secure entrance · ${cost} salvage`;
    case 'dismantle': return `Hold E — Dismantle ${target.name ?? 'building'}`;
    case 'charges': return 'Hold E — Place charges';
    case 'mend': return target.reason ? `Barricade damaged — ${target.reason}` : `Hold E — Repair barricade · ${cost} salvage`;
    case 'give': return `E — Give ${need.resource} · ${needText(need)}`;
    case 'contact': return 'E — Contact survivors';
    case 'follow': return 'E — Come with me';
    case 'inspect': return 'E — Inspect building';
    case 'claim': return target.reason ?? 'E — Claim headquarters';
    case 'force': return `Hold E · ${target.reason} · ${target.duration} s`;
    case 'blocked': return `Blocked — ${target.reason}`;
    case 'pass': return 'E — Pass barricade';
    case 'ascend': return 'E — Ascend to roof';
    case 'descend': return 'E — Descend to ground';
    case 'radio': return 'R — Use radio';
    default: return '';
  }
}

// Screen direction in radians, clockwise from the top of the screen.
export function vignetteDirection(player, attacker) {
  const angle = Math.atan2(attacker.x - player.x, player.y - attacker.y) - player.yaw;
  return Math.atan2(Math.sin(angle), Math.cos(angle));
}

// Sample the last tick of movement. Door jumps and debug placement snap.
export function interpolatePlayer(previous, player, fraction) {
  const { x, y, h, yaw, pitch, node, layer, transition } = player;
  const pose = { x, y, h, yaw, pitch, node, layer, transition };
  if (!previous || previous.layer !== layer || Math.hypot(x - previous.x, y - previous.y, h - previous.h) > 1)
    return pose;
  const back = 1 - Math.max(0, Math.min(1, fraction));
  pose.x -= (x - previous.x) * back;
  pose.y -= (y - previous.y) * back;
  pose.h -= (h - previous.h) * back;
  return pose;
}

// SPEC §19.3 status words and badge colours, shared by the card, the
// first-person line and the Tactical badges.
export const STATUS = {
  unexplored: { word: 'Unexplored', color: '#9aa3a0', icon: '?' },
  investigating: { word: 'Investigating', color: '#e8d27a', icon: '…' },
  infested: { word: 'Infested', color: '#ff6b5a', icon: '!' },
  cleared: { word: 'Cleared', color: '#8fd3ff', icon: '✓' },
  secured: { word: 'Secured', color: '#b9a2ff', icon: '▣' },
  habitable: { word: 'Habitable', color: '#7ee39a', icon: '⌂' },
  compromised: { word: 'Compromised', color: '#ff3d6e', icon: '✕' },
  collapsed: { word: 'Collapsed', color: '#6f6a64', icon: '▦' },
  demolished: { word: 'Demolished', color: '#9aa3a0', icon: '▦' },
};

// '1st floor', '2nd floor', '3rd floor' (storey 0 is the ground floor).
export function storeyLabel(storey) {
  return storey ? `${storey}${['th', 'st', 'nd', 'rd'][storey] ?? 'th'} floor` : 'Ground floor';
}

// SPEC §21.6: above the ground floor the line names the storey.
export function statusLine(status, storey = 0) {
  if (!status) return '';
  const word = STATUS[status.status]?.word ?? status.status;
  const name = storey ? `${status.name} · ${storeyLabel(storey)}` : status.name;
  return [`${name}: ${word}`, ...status.lines.slice(0, 2)].join(' · ');
}
