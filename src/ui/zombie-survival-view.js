export const useNames = {
  refuge: 'Corner shop', apartment: 'Apartment block', warehouse: 'Warehouse',
  office: 'Office tower', supermarket: 'Supermarket', hardware: 'Hardware store',
  shop: 'Shop', grocery: 'Grocery shop', school: 'School', parking: 'Parking garage'
};

export const buildingName = building => useNames[building.use ?? building.archetype];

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
    case 'clear': return 'Hold E — Clear rubble';
    case 'build': return 'Hold E — Build';
    case 'repair': return 'Hold E — Repair';
    case 'secure': return `Hold G — Secure entrance · ${cost} salvage`;
    case 'give': return `E — Give ${need.resource} · ${needText(need)}`;
    case 'contact': return 'E — Contact survivors';
    case 'follow': return 'E — Come with me';
    case 'inspect': return 'E — Inspect headquarters';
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
