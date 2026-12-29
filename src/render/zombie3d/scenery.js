import { CONFIG } from '../../config.js';
import { ZOMBIE_MAP } from '../../data/zombie/map.js';
import { isFertile, rubbleVariant, terrainSize } from '../../sim/zombie/terrain.js';
import { ROAD, surfaceAt, reclaimedDepth, wreckAt } from '../../sim/zombie/urban.js';
import { siteDiscovered, visibility } from '../../sim/zombie/fog.js';
import { graph } from '../../sim/zombie/graph.js';

// Match the tactical renderer's coordinate hash, including the salts for
// the condition of a wreck and the placement of street furniture.
function hash(x, y, salt = 0) {
  const n = Math.sin(x * 127.1 + y * 311.7 + salt * 19.9) * 43758.5453;
  return n - Math.floor(n);
}

import { surface } from './materials.js';

const rust = surface('metal', 0x7d4c36);
const iron = surface('metal', 0x3c4040);
const wood = surface('timber', 0x6b553f);
const stone = surface('concrete', 0x86847a);
const debrisStone = surface('rubble', 0x6c685d);
const metal = hex => surface('metal', hex);

// Local coordinates are relative to the tile centre. The same frame lets
// all parts of a vehicle or a sidewalk prop turn together.
function tileFrame(batch, x, z, yaw = 0) {
  const c = Math.cos(yaw), s = Math.sin(yaw);
  return {
    box(dx, h, dz, w, height, d, color, turn = 0, pitch = 0, roll = 0) {
      batch.box(x + .5 + dx * c + dz * s, h, z + .5 - dx * s + dz * c,
        w, height, d, batch.tint(color, x, z), yaw + turn, pitch, roll);
    },
    cylinder(dx, h, dz, r, height, color, taper = 1) {
      batch.cylinder(x + .5 + dx * c + dz * s, h, z + .5 - dx * s + dz * c,
        r * taper, r, height, batch.tint(color, x, z), yaw);
    }
  };
}

function pavement(b, x, z, code, road) {
  if (code === ROAD.sidewalk) {
    b.box(0, .002, 0, 1, .004, .021, 0x484945);
    b.box(0, .002, 0, .021, .004, 1, 0x484945);
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      if (road(x + dx, z + dz) > ROAD.sidewalk)
        b.box(dx * .45, .022, dz * .45, dx ? .1 : 1, .044, dz ? .1 : 1, 0x989890);
    }
    return;
  }
  if (hash(x, z, 42) < .45) {
    const angle = hash(x, z, 43) * Math.PI;
    b.box(-.07, .002, 0, .34, .004, .018, 0x242729, angle);
    b.box(.12, .002, .05, .27, .004, .013, 0x242729, angle - .6);
  }
  const faded = hash(x, z, 83) < .35, length = .6 - hash(x, z, 84) * .3;
  if (!faded && code === ROAD.ew && road(x, z + 1) === code && x % 2 === 0)
    b.box(0, .004, .5, length, .008, .065, 0xbda564);
  if (!faded && code === ROAD.ns && road(x + 1, z) === code && z % 2 === 0)
    b.box(.5, .004, 0, .065, .008, length, 0xbda564);
  if (code === ROAD.crossEW || code === ROAD.crossNS) {
    const ew = code === ROAD.crossEW;
    for (let i = 0; i < 4; i++) {
      if (hash(x + (ew ? i : 0), z + (ew ? 0 : i), 85) <= .3) continue;
      const offset = i * .25 - .375;
      b.box(ew ? offset : 0, .004, ew ? 0 : offset, ew ? .14 : .72, .008, ew ? .72 : .14, 0xaca99c);
    }
  }
}

const rubbleHeight = (tile, street) => (street ? .16 : .32) + hash(tile, 0, 19) * (street ? .26 : .54);

export function propBase(state, tile) {
  if (!state.zombie.rubble[tile]) return 0;
  const wreck = wreckAt(state, tile);
  return wreck ? .7 : rubbleHeight(tile, !!state.zombie.roads?.[tile]);
}

function mound(b, state, tile, street) {
  const variant = rubbleVariant(state, tile);
  const height = rubbleHeight(tile, street);
  const angle = hash(tile, 3, 21) * Math.PI;
  const dx = (hash(tile, 1, 21) - .5) * .23, dz = (hash(tile, 2, 21) - .5) * .23;
  // A low spoil heap with broken slabs and blocks tumbled over it, so the
  // silhouette is ragged rather than a cone.
  b.cylinder(dx, height * .3, dz, .62, height * .6, debrisStone, .6);
  for (let i = 0; i < 3; i++) {
    const size = .2 + hash(tile, i, 23) * .17, ox = (hash(tile, i, 24) - .5) * .42, oz = (hash(tile, i, 25) - .5) * .42;
    b.box(dx + ox, height * (.42 + i * .17), dz + oz, size * 1.3, size * .6, size,
      i === 1 ? debrisStone : stone, hash(tile, i, 26) * 3, (hash(tile, i, 27) - .5) * .9, (hash(tile, i, 28) - .5) * .9);
  }
  const slab = street && hash(tile, 4, 20) < .5;
  if (slab || variant === 0) {
    b.box(dx, height, dz, .48, .12, .34, slab ? 0x474b4b : stone, angle, .23, .14);
  } else if (variant === 1) {
    for (const side of [-1, 1])
      b.box(dx + side * .1, height, dz, .17, .13, .27, side > 0 ? rust : 0x926747, angle + side * .18, .12);
  } else {
    b.box(dx, height, dz, .74, .08, .13, variant === 2 ? stone : wood, angle, 0, .32);
    b.box(dx, height, dz, .61, .055, .075, iron, angle + 1.2, 0, -.27);
  }
  b.box(-dx - .19, .08, -dz + .22, .29, .18, .22, surface('concrete', 0x908b7c), angle, .21);
  return height;
}

const wreckPaint = {
  car: [0x874733, 0x626c74, 0x77734c, 0x435e69],
  van: [0x737879, 0x827a66],
  truck: [0x5d663f, 0x714a35],
  bus: [0x997c38],
  container: [0x4a5c6b, 0x754839, 0x4f6146]
};

function vehicle(batch, x, z, wreck, junction) {
  const { kind, dir, part } = wreck;
  const hx = x - part * (1 - dir), hz = z - part * dir;
  const yaw = -dir * Math.PI / 2 + (hash(hx, hz, 45) - .5) * (junction ? 1.1 : .14);
  const b = tileFrame(batch, x, z, yaw);
  const last = part === CONFIG.zombie.urban.wrecks[kind].length - 1;
  const paint = wreckPaint[kind], burned = hash(hx, hz, 86) < .28;
  const body = metal(burned ? 0x403531 : paint[Math.floor(hash(hx, hz, 87) * paint.length)]);
  const w = kind === 'car' ? .49 : .62;
  const start = part ? -.5 : -.41, end = last ? .41 : .5;
  const centre = (start + end) / 2, length = end - start;
  if (kind === 'container') {
    b.box(centre, .34, 0, length, .68, w, body);
    for (let i = 0; i < 5; i++)
      b.box(start + (i + .5) * length / 5, .34, 0, .035, .69, w + .018, rust);
    return;
  }
  const car = kind === 'car', bus = kind === 'bus';
  b.box(centre, .18, 0, length, .21, w, body);
  for (const dx of [-.28, .28]) {
    if (bus && part === 1) continue;
    for (const side of [-1, 1])
      b.box(dx, .095, side * w / 2, .18, .19, .07, 0x1b1c1c, 0, 0, .14);
  }
  if (kind === 'truck' && part) {
    b.box(centre, .48, 0, length, .42, w, body);
    b.box(centre, .68, 0, length, .03, w + .01, rust);
    for (const dx of [-.32, 0, .32]) b.box(dx, .48, 0, .05, .43, w + .02, iron);
    return;
  }
  const cabin = car ? .46 : kind === 'truck' ? .6 : length - .04;
  const cx = kind === 'truck' ? -.08 : centre;
  const top = car ? .45 : bus ? .68 : .57;
  b.box(cx, (.28 + top) / 2, 0, cabin, top - .28, w - .04, burned ? 0x191817 : 0x263234);
  b.box(cx, top, 0, cabin + .02, .045, w - .03, body);
  for (const dx of [-1, 1])
    b.box(cx + dx * cabin * .43, (top + .28) / 2, 0, .035, top - .28, w - .03, body);
  if (!part) b.box(start, .16, 0, .045, .07, w + .025, iron);
  b.box(centre, .29, w * .42, .28, .015, .09, rust, .15);
  if (hash(hx, hz, 89) < .3) b.cylinder(-.33, .14, 0, .32, .28, 0x676052, .45);
}

function lamp(b, x, z, corner) {
  const condition = hash(x, z, corner ? 92 : 96);
  const tilt = condition < .45 ? 0 : condition < .76 ? .42 : 1.49;
  const length = corner ? 1.27 : 1.66;
  const dx = Math.sin(tilt) * length, h = Math.cos(tilt) * length;
  b.box(dx / 2, h / 2, 0, .06, length, .06, iron, 0, 0, -tilt);
  if (corner) {
    b.box(dx, h, 0, .17, .43, .195, 0x222725, 0, 0, -tilt);
    for (const [i, color] of [0x743e31, 0x826c30, 0x36523e].entries()) {
      const offset = (1 - i) * .132;
      b.box(dx + Math.sin(tilt) * offset, h + Math.cos(tilt) * offset, .101,
        .12, .1, .025, color, 0, 0, -tilt);
    }
  } else {
    b.box(dx, h, .17, .12, .08, .39, iron);
    b.box(dx, h - .045, .29, .1, .02, .14, 0xa29d84);
  }
}

function furniture(b, pick) {
  if (pick < .18) {
    b.cylinder(0, .14, 0, .095, .28, rust);
    b.cylinder(0, .28, 0, .115, .08, 0x79362c, .45);
    b.box(0, .19, 0, .28, .075, .08, 0x5c2b23);
  } else if (pick < .42) {
    b.box(0, .45, 0, .04, .9, .04, iron);
    b.box(0, .84, 0, .37, .19, .04, 0x6f796a);
  } else if (pick < .62) {
    for (const dx of [-.25, .25]) b.box(dx, .11, 0, .05, .22, .19, iron);
    b.box(0, .22, 0, .7, .06, .22, wood);
    b.box(0, .36, -.1, .7, .23, .042, wood);
  } else if (pick < .8) {
    b.box(0, .19, 0, .29, .38, .28, 0x3f4743);
    b.box(0, .38, 0, .34, .06, .32, iron);
  } else {
    for (const dx of [-.36, -.12, .12, .36]) b.box(dx, .22, 0, .04, .44, .05, iron);
    b.box(0, .28, 0, .87, .04, .04, iron, 0, 0, .09);
  }
}

function props(batch, state, x, z, code, road, buried, height) {
  const seed = state.zombie.terrainSeed ?? 0, density = CONFIG.zombie.urban.propDensity;
  const roll = hash(x + seed % 997, z, 51);
  const b = tileFrame(batch, x, z, road(x + 1, z) > 1 ? Math.PI / 2 : 0);
  if (code === ROAD.sidewalk) {
    const corner = [[1, 1], [-1, 1], [1, -1], [-1, -1]].find(([dx, dz]) => road(x + dx, z + dz) === ROAD.junction);
    if (corner && roll < .6) {
      lamp(tileFrame(batch, x, z, Math.atan2(corner[0], corner[1])), x, z, true);
      return;
    }
    if ((x + z) % 4 === 0 && hash(x, z, 95) < .55) {
      lamp(b, x, z, false);
      return;
    }
    if (!buried && roll < density) furniture(b, hash(x, z + seed % 991, 52));
  } else if ((code === ROAD.ew || code === ROAD.ns) && !buried && roll < .025) {
    const barrier = tileFrame(batch, x, z, code === ROAD.ew ? Math.PI / 2 : 0);
    for (let i = 0; i < 4; i++) barrier.box(i * .2 - .3, .16, 0, .2, .18, .13, i % 2 ? 0xc9c1a8 : 0x9a4a36);
    for (const dx of [-.3, .3]) barrier.box(dx, .045, 0, .11, .09, .26, iron);
  } else if (!code && !buried && roll < density * .6) {
    if (hash(x, z, 53) < .55) {
      b.box(0, .47, 0, .11, .94, .09, 0x46372c);
      for (const side of [-1, 1]) b.box(side * .18, .85, 0, .055, .58, .045, wood, 0, 0, -side * .68);
    } else {
      for (const dx of [-.35, 0, .35]) b.box(dx, .23, 0, .05, .46, .05, wood);
      b.box(0, .31, 0, .84, .055, .05, wood, 0, 0, .13);
      b.box(0, .13, 0, .84, .055, .05, wood);
    }
  }
  if (buried && hash(x, z, 102) < .16) {
    for (const side of [-1, 1]) b.box(side * .07, height + .054, 0, .04, .17, .04, 0x737c47, 0, 0, side * .35);
  }
}

function siteMarker(batch, site, nav, width) {
  const x = site.x + Math.floor(site.w / 2), z = site.y + Math.floor(site.h / 2);
  const b = tileFrame(batch, x, z);
  const deck = nav.deckHeight[z * width + x];
  if (!site.building) {
    // Scrap drums and stacked steel in the open yard.
    for (const dx of [-.28, .28]) {
      b.cylinder(dx, .3, -.16, .14, .6, rust);
      b.cylinder(dx, .41, -.16, .145, .035, iron);
    }
    for (let i = 0; i < 3; i++) b.box(0, .13 + i * .12, .25, .68, .12, .23, iron, i * .2);
  }
  const base = deck || .55;
  const support = deck ? .5 : 1.05;
  b.box(0, base + .5 - support / 2, 0, .044, support, .044, iron);
  b.box(0, base + .55, 0, .28, .24, .28, 0xe2ac4d, Math.PI / 4);
  b.box(0, base + .55, 0, .29, .07, .29, iron, Math.PI / 4);
}

const mixHex = (a, b, t) => {
  const c = i => Math.round(((a >> i) & 255) * (1 - t) + ((b >> i) & 255) * t) << i;
  return c(16) | c(8) | c(0);
};
const grounds = new Map();
const groundOf = (kind, hex) => {
  const key = kind + hex;
  if (!grounds.has(key)) grounds.set(key, surface(kind, hex));
  return grounds.get(key);
};

export function buildScenery(state, batch) {
  const z = state.zombie, { width, height } = terrainSize(state), nav = graph(state);
  const map = z.map?.map ?? ZOMBIE_MAP.map;
  const road = (x, y) => x < 0 || y < 0 || x >= width || y >= height ? 0 : z.roads?.[y * width + x] ?? 0;
  const occupied = new Set(z.structures.filter(s => ['house', 'farm', 'granary'].includes(s.type))
    .map(s => s.y * width + s.x));
  // Reserve ground around survival props so procedural street furniture
  // cannot overlap a cache, a survivor at their door, or an entrance.
  const reserved = new Set();
  if (z.campaign === 'survival') {
    for (const cache of z.caches) reserved.add(cache.y * width + cache.x);
    for (const building of z.city.buildings) {
      for (const door of building.doors) reserved.add(door.outside);
    }
    for (const group of z.survivors) if (group.state !== 'following') reserved.add(group.node);
  }
  for (let tile = 0; tile < width * height; tile++) {
    if (nav.ditches[tile]) continue;
    const x = tile % width, y = Math.floor(tile / width), b = tileFrame(batch, x, y);
    const code = road(x, y), surface = surfaceAt(state, tile), buried = !!z.rubble?.[tile];
    const depth = z.roads ? reclaimedDepth(state, x, y) : 0;
    const fertile = visibility(state, x, y) > 0 && isFertile(state, x, y);
    const soil = depth || occupied.has(tile), tone = hash(x, y, 41);
    // Gentle continuous variation (quantised to share materials), not a checkerboard.
    const shade = Math.round(tone * 5) / 5;
    let ground = groundOf('soil', mixHex(0x63644b, 0x6a6b51, shade));
    if (soil) ground = groundOf('soil', mixHex(0x6c5b48, 0x74624d, shade));
    else if (surface === 'road') ground = groundOf('asphalt', tone < .5 ? 0x393c3d : 0x414345);
    else if (surface === 'sidewalk') ground = groundOf('concrete', 0x73736b);
    else if (surface === 'footprint') ground = groundOf('concrete', 0x66655e);
    if (fertile) ground = groundOf('soil', tone < .5 ? 0x526741 : 0x596c44);
    b.box(0, -.055, 0, 1, .11, 1, ground);
    if (map[y]?.[x] === '#') {
      b.cylinder(0, .39, 0, .54, .78, stone, .45);
      b.box(.18, .44, -.14, .47, .64, .48, 0x73756a, tone, .28);
      continue;
    }
    if (map[y]?.[x] === 'T') {
      b.cylinder(0, .48, 0, .105, .96, wood);
      b.cylinder(0, 1.13, 0, .52, 1.08, 0x3a503c, .45);
      b.cylinder(.12, 1.61, 0, .35, .72, 0x465f45, .45);
      continue;
    }
    if (!soil && code) pavement(b, x, y, code, road);
    if (depth > 0 && depth < .5 && code && !occupied.has(tile) && tone < .55)
      b.box(.08, .008, -.12, .43, .016, .38, code === ROAD.sidewalk ? stone : 0x444747, tone);
    if (!buried && !soil && surface === 'footprint' && tone < .4)
      b.box(0, .002, 0, .78, .004, .02, 0x43423d, hash(x, y, 72) * Math.PI);
    if (!buried && !occupied.has(tile) && (fertile || depth > 0 && tone < .48))
      b.box(.29 - tone * .5, .012, .21, .07, .025, .05, fertile ? 0x7d944e : 0x8a8270, tone * 6, .1);
    const wreck = wreckAt(state, tile);
    if (buried && wreck) vehicle(batch, x, y, wreck, code === ROAD.junction);
    const moundHeight = buried && !wreck ? mound(b, state, tile, !!code) : 0;
    if (z.roads && !z.buildingAt?.[tile] && !soil && !wreck && !nav.walls[tile] && !nav.halfwalls[tile] && !reserved.has(tile))
      props(batch, state, x, y, code, road, buried, moundHeight);
  }
  if (z.campaign === 'survival') return;
  for (const site of z.sites ?? []) {
    if (siteDiscovered(state, site)) siteMarker(batch, site, nav, width);
  }
}
