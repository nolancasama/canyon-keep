export const ZOMBIE_SIZE = 64;

// Hand-authored, exposed plain. These isolated features leave generous room
// around the keep for three rings; none divides the map into safe flanks.
const cells = Array.from({ length: ZOMBIE_SIZE }, () => Array(ZOMBIE_SIZE).fill('.'));
const features = [
  { kind: 'rock', x: 9, y: 12, w: 3, h: 2 },
  { kind: 'rock', x: 52, y: 17, w: 2, h: 3 },
  { kind: 'rock', x: 14, y: 51, w: 2, h: 2 },
  { kind: 'rock', x: 49, y: 53, w: 3, h: 2 },
  { kind: 'forest', x: 3, y: 35, w: 3, h: 4 },
  { kind: 'forest', x: 38, y: 5, w: 4, h: 3 },
  { kind: 'forest', x: 57, y: 43, w: 3, h: 4 },
  { kind: 'forest', x: 25, y: 57, w: 4, h: 3 },
];
for (const feature of features) {
  for (let y = feature.y; y < feature.y + feature.h; y++) {
    for (let x = feature.x; x < feature.x + feature.w; x++) cells[y][x] = feature.kind === 'rock' ? '#' : 'T';
  }
}

export const ZOMBIE_ENTRIES = [
  { id: 'north-west', x: 16, y: 0, name: 'North-west plain', edge: 'north' },
  { id: 'north-east', x: 47, y: 0, name: 'North-east plain', edge: 'north' },
  { id: 'east-north', x: 63, y: 16, name: 'East upper plain', edge: 'east' },
  { id: 'east-south', x: 63, y: 47, name: 'East lower plain', edge: 'east' },
  { id: 'south-east', x: 47, y: 63, name: 'South-east plain', edge: 'south' },
  { id: 'south-west', x: 16, y: 63, name: 'South-west plain', edge: 'south' },
  { id: 'west-south', x: 0, y: 47, name: 'West lower plain', edge: 'west' },
  { id: 'west-north', x: 0, y: 16, name: 'West upper plain', edge: 'west' },
];
for (const entry of ZOMBIE_ENTRIES) cells[entry.y][entry.x] = 'S';

export const ZOMBIE_MAP = {
  id: 'zombie', map: cells.map(row => row.join('')),
  keep: { x: 30, y: 30, w: 3, h: 3 },
  spawns: ZOMBIE_ENTRIES, entries: ZOMBIE_ENTRIES, features, sites: [],
};
