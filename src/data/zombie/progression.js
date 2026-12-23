import { CONFIG } from '../../config.js';

const descriptions = {
  wall: ['Wall', 'Channel the horde and give archers a battlement.'],
  gate: ['Gate', 'Close a ground passage while keeping the walkway above it.'],
  highgate: ['High Gate', 'Give soldiers an automatic ground passage beneath a high battlement.'],
  stairs: ['Stairs', 'Give the garrison access to a standard battlement.'],
  archer: ['Archer', 'Shoot into the approaches and cover other defenders.'],
  stances: ['Stances', 'Hold a post or withdraw from approaching threats.'],
  basicFallback: ['Basic Fallback', 'Give each archer a position to retreat to.'],
  corpseRecovery: ['Corpse Clearance', 'After a victory the remains are cleared and burned. Salvage comes from rubble and salvage sites.'],
  halfwall: ['Half Wall', 'Delay the horde with low stone obstacles it must vault.'],
  orders: ['Conditional Orders', 'Let groups respond automatically when a condition is met.'],
  ditch: ['Ditch', 'Slow an approach until corpses fill the trench.'],
  walkway: ['Walkway', 'Raise a timber deck so soldiers cross and fight above the horde without walling the ground.'],
  alarms: ['Sector Alarms', 'Call attention to a threatened sector.'],
  zoneCounts: ['Zone Counts', 'Detect when enough zombies enter a zone.'],
  highwall: ['High Wall', 'Raise a tougher battlement that takes more corpses to reach.'],
  highstairs: ['High Stairs', 'Connect a high battlement to ground or a lower deck.'],
  multiFallback: ['Multiple Fallbacks', 'Plan several retreat positions for a group.'],
  fallbackConditions: ['Fallback Conditions', 'React when a position or a fallback is compromised or cut off.'],
  sniper: ['Sniper', 'Take long-range shots at dangerous targets.'],
  targetPriority: ['Target Priority', 'Choose which threats the garrison shoots first.'],
  charge: ['Explosive Charge', 'Break up a concentrated horde and clear corpse piles.'],
  connector: ['Scuttle Connector', 'Cut off a battlement after zombies reach it.'],
  detonate: ['Detonate Action', 'Trigger a charge through a conditional order.'],
  emergencyConditions: ['Emergency Conditions', 'React when a wall, gate or span is lost.'],
  bridge: ['Flying Bridge', 'Join battlements without closing the ground route below.'],
  drawbridge: ['Drawbridge', 'Cross a gap and raise the span when the line is overrun.'],
  raiseDrawbridge: ['Raise Drawbridge Action', 'Cut a span through a conditional order.'],
  lowerDrawbridge: ['Lower Drawbridge Action', 'Restore a span through a conditional order.'],
  flamethrower: ['Flamethrower', 'Set tightly packed zombies alight at short range.'],
  fire: ['Fire Conditions', 'Let orders respond to nearby fires.'],
  sectorsCompromised: ['Compromised Sectors', 'Detect breaches on several battlements.'],
  customAlarms: ['Custom Alarms', 'Name alarms for positions important to your defence.'],
};

const progression = CONFIG.zombie.progression;
// Each technology needs a keep level; `siege` is when that keep upgrade first
// becomes available (CONFIG.zombie.keepLevels).
export const UNLOCKS = Object.fromEntries(Object.entries(descriptions).map(([key, [name, purpose]]) => {
  const keep = progression.unlockKeepLevels[key];
  return [key, { keep, siege: CONFIG.zombie.keepLevels[keep - 1].siege, name, purpose }];
}));
export const COMMAND_SLOTS = progression.commandSlots;
// Technologies announced to the player (the rest are internal flags).
export const CAMPAIGN_UNLOCK_KEYS = new Set([
  'wall', 'gate', 'stairs', 'archer', 'halfwall', 'ditch', 'walkway', 'highwall', 'highstairs', 'highgate',
  'sniper', 'charge', 'connector', 'detonate', 'bridge', 'drawbridge', 'raiseDrawbridge', 'lowerDrawbridge', 'flamethrower', 'fire',
]);

// Keep level briefings: what completing each upgrade brings.
export const KEEP_UNLOCKS = {
  1: { title: 'Keep Level 1 — Survival Settlement', why: 'Walls, gates, stairs, half walls, trenches and walkways; houses, farms and granaries; archers.' },
  2: { title: 'Keep Level 2 — Fortified Settlement', why: 'High walls, high gates and high stairs for a stronger inner curtain. Existing walls and gates can be raised in place.' },
  3: { title: 'Keep Level 3 — Specialized Fortress', why: 'Snipers, explosive charges and scuttle connectors for corpse piles, dangerous zombies and lost battlements.' },
  4: { title: 'Keep Level 4 — Industrial Fortress', why: 'Flying bridges, drawbridges and flamethrowers join and isolate your defences.' },
  5: { title: 'Keep Level 5 — Citadel', why: 'The largest garrison and the strongest keep.' },
};

export const SIEGE_UNLOCKS = {
  1: { title: 'Siege 1 — First Contact', why: 'Walls and gates shape the approach. Stairs give archers a way onto the battlements and fallbacks give them somewhere to go if a post is overrun.' },
  2: { title: 'Siege 2 — The Growing Pile', why: 'Half walls slow concentrated attacks. Use the delay to shoot into the approach before corpses pile against your main line.' },
  3: { title: 'Siege 3 — Divided Forces', why: 'Ditches buy time against fast attackers. Walkways carry defenders between sections above the horde, but a crowd beneath a manned walkway brings it down. Cover each announced route and leave room to shift defenders between them.' },
  4: { title: 'Siege 4 — The Second Line', why: 'High walls take more bodies to climb, high stairs give archers access, and High Gates join the high battlements above a ground passage.' },
  5: { title: 'Siege 5 — Priority Targets', why: 'Brutes hit harder and batter gates. Snipers on high walls or the keep roof pick them off from 12 tiles, but carry few rounds and are helpless at close quarters. Groups can now be ordered to target a zombie type first.' },
  6: { title: 'Siege 6 — Desperate Measures', why: 'Charges can thin a crowded rush and clear heaps. Scuttle connectors let you cut off a captured walkway after your archers withdraw.' },
  7: { title: 'Siege 7 — Elevated Defenses', why: 'Flying bridges join fighting positions across open ground. Drawbridges give defenders a retreat across the gap, then let them cut the route behind them.' },
  8: { title: 'Siege 8 — Trial by Fire', why: 'Huge, dense waves. Flamethrowers set a packed approach alight, but fire spreads, burns wooden gates and bridges, ruins the remains you sell, and burning zombies can shake your defenders. Keep them out of stone corridors you need intact, and friends out of the flame.' },
  9: { title: 'Siege 9 — The Great Encirclement', why: 'Attacks start on every front together. Spread the garrison and prepare routes to reinforce weak sections.' },
  10: { title: 'Siege 10 — The Last Stand', why: 'Fast runners, brutes and heavy follow-up waves test the whole castle. Combine your defences and keep an escape route to the refuge.' },
};
