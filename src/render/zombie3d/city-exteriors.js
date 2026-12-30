import * as THREE from '../../../vendor/three/three.module.js';
import { CONFIG } from '../../config.js';
import { W, N } from '../../sim/zombie/graph.js';
import { coreGeometry, slab } from './city-interiors.js';
import { surface } from './materials.js';
import { buildingSign, USE_COLORS } from './survival-art.js';

const storey = CONFIG.zombie.keepHeight / 3;
export const styles = {
  apartment: { wall: surface('masonry', 0xa5795e), sill: .43, width: .55 },
  office: { wall: surface('concrete', 0x78848a), sill: .24, width: .88 },
  warehouse: { wall: surface('metal', 0x78817c), sill: .64, width: .77 },
  supermarket: { wall: surface('concrete', 0xb7b59e), sill: .18, width: .84 },
  shop: { wall: surface('masonry', 0xb49b7e), sill: .24, width: .79 },
  school: { wall: surface('masonry', 0x9b5b45), sill: .39, width: .84 },
  parking: { wall: surface('concrete', 0x928f83), sill: .1 }
};
const accents = { ...USE_COLORS, grocery: 0x74b088, parking: 0x6b9aab, school: 0xd6a452, collapsed: 0xc27554 };
const trim = surface('concrete', 0xaca99c);
const iron = surface('metal', 0x394449);
const boards = surface('timber', 0x885f43);
const char = surface('concrete', 0x332e2b);
const glass = surface('plain', 0x5d7479);
const directions = {
  n: [0, -1, Math.PI], e: [1, 0, Math.PI / 2],
  s: [0, 1, 0], w: [-1, 0, -Math.PI / 2]
};

// Local coordinates are centred on the edge, with positive depth facing out.
function frame(batch, { x, y, side }) {
  const [dx, dz, yaw] = directions[side];
  return (u, h, v, width, height, depth, color, roll = 0, opacity = 1) =>
    batch.box(x + .5 + dx * (.5 + v) + dz * u, h, y + .5 + dz * (.5 + v) - dx * u,
      width, height, depth, batch.tint(color, x, y), yaw, 0, roll, opacity);
}

export function drawDoorLeaf(batch, door) {
  if (door.state === 'open') {
    // A broken barricade leaves splintered planks on the threshold.
    if (!door.broken) return;
    const box = frame(batch, door);
    box(-.16, .035, .18, .62, .05, .12, boards, .05);
    box(.22, .06, .32, .48, .05, .11, boards, -.6);
    return;
  }
  const box = frame(batch, door);
  if (door.state === 'blocked') {
    // A fallen lintel and broken concrete fill the full opening.
    box(0, .36, 0, .79, .72, .32, surface('rubble', 0x898476));
    box(0, .59, .13, .91, .21, .16, trim, -.48);
    box(-.2, .76, 0, .43, .24, .32, trim, .36);
    box(.2, .22, -.14, .61, .21, .14, iron, .4);
    return;
  }
  const loading = door.kind === 'loading';
  box(0, .475, 0, .77, .95, .055, loading ? iron : boards);
  if (loading) {
    for (let i = 1; i < 8; i++) box(0, i * .12, .03, .76, .014, .012, 0x1b2124);
  }
  if (door.state === 'jammed') {
    box(.28, .49, 0, .09, .075, .1, 0xd7a14c);
    box(0, .19, 0, .78, .075, .09, iron, -.12);
  } else {
    // SPEC §19.4: barricade planks fall away as its hp drops (3 → 1).
    const share = door.maxHp ? door.hp / door.maxHp : 1;
    const planks = share > .66 ? 3 : share > .33 ? 2 : 1;
    for (const h of [.22, .51, .8].slice(0, planks)) box(0, h, 0, .91, .14, .12, boards, h === .51 ? .1 : -.07);
    if (planks === 3) box(0, .49, .071, .92, .08, .07, iron, .88);
    else box(.12, .06, .2, .7, .05, .12, boards, .3);
  }
}

function demolitionMark(batch, door, planted) {
  const box = frame(batch, door);
  // Crossed safety tape on the lintel stays visible with the door open.
  for (const roll of [-.55, .55]) box(0, 1.07, .195, .41, .046, .012, 0xf09b3c, roll);
  if (!planted) return;
  for (const u of [-.43, .43]) {
    box(u, .48, .15, .19, .25, .13, iron);
    box(u, .49, .22, .195, .055, .016, 0xd48036);
    box(u, .55, .22, .05, .038, .02, 0xff5933);
  }
}

function doorway(box, door, wall, accent) {
  for (const u of [-.44, .44]) {
    box(u, .475, 0, .12, .95, .13, wall);
    box(u * .91, .475, .014, .04, .95, .17, accent);
  }
  box(0, .995, 0, 1, .09, .13, wall);
  if (door.kind === 'loading') {
    box(0, 1.02, .11, .87, .14, .16, iron);
    for (const u of [-.43, .43]) box(u, .14, .11, .08, .28, .09, 0xd39d43);
  }
}

function windowBay(box, wall, style, level, broken, upper) {
  const { sill, width } = style;
  const top = storey - .13, height = top - sill, middle = level + sill + height / 2;
  box(0, level + sill / 2, 0, 1, sill, .1, wall);
  for (const side of [-1, 1]) box(side * (1 + width) / 4, middle, 0, (1 - width) / 2, height, .1, wall);
  box(0, level + sill, 0, width + .04, .037, .17, trim);
  // Upper panes are glass, so a streamed storey shows through (SPEC §21.6).
  if (upper && !broken) box(0, middle, 0, width, height, .05, glass, 0, .42);
  if (broken) {
    box(-width * .26, middle - height * .26, .016, width * .44, height * .39, .026, 0x526065, .21);
    box(width * .31, middle + height * .32, .016, width * .3, height * .22, .026, 0x627879, -.29);
  } else {
    box(0, middle, 0, .027, height, .1, iron);
    if (upper) box(0, middle + height * .2, .03, width, .024, .025, iron);
  }
}

// Whether an exterior edge holds a window on storey `floor` (SPEC §21.4).
function windowOn(b, edge, floor) {
  const layout = b.storeys?.[floor];
  if (!layout) return true;
  const tile = edge.node % N;
  return layout.windows.some(w => w.node % N === tile && w.side === edge.side);
}

function facade(batch, b, edge, window, door) {
  const { archetype, condition, floors, height } = b;
  const style = styles[archetype], accent = accents[b.use];
  const box = frame(batch, edge);
  const index = edge.node + b.layoutSeed + edge.side.charCodeAt(0);
  const damaged = condition === 'damaged', burnt = damaged && index % 5 === 0;
  const wall = burnt ? char : style.wall;
  const front = edge.side === b.facing;
  const retail = archetype === 'shop' || archetype === 'supermarket';
  if (door) doorway(box, door, wall, accent);
  if (archetype === 'parking') {
    box(-.46, height / 2, 0, .08, height, .12, wall);
    box(0, storey + .18, 0, 1, .36, .09, wall);
    box(0, storey + .28, .05, 1, .075, .03, accent);
  } else if (!door) {
    if (window) windowBay(box, wall, style, 0, damaged && index % 3 === 0, false);
    else box(0, (storey - .13) / 2, 0, 1, storey - .13, .1, wall);
  }

  if (archetype === 'warehouse') {
    // The clerestory sits above a double-height loading hall.
    box(0, storey * 1.5, 0, 1, storey, .1, wall);
    box(0, storey + .65, .058, .8, .36, .02, 0x344247);
    for (const u of [-.33, 0, .33]) box(u, storey + .65, .074, .037, .36, .03, iron);
  }
  if (retail && front) {
    box(0, storey - .1, .17, 1, .085, .33, accent);
    box(0, storey - .155, .32, 1, .08, .04, iron);
    if (archetype === 'shop') box(0, storey - .145, .32, 1, .035, .05, 0xe4d6b9);
  }
  for (let floor = 0; floor < floors; floor++) {
    const level = floor * storey;
    if (floor && archetype !== 'parking') {
      if (damaged && floor === floors - 1 && !door && index % 7 === 0) {
        // A missing panel exposes the blackened back of the storey.
        box(0, level + .51, -.12, 1, storey - .13, .045, char);
        box(-.27, level + .18, 0, .46, .34, .1, wall, .12);
      } else if (windowOn(b, edge, floor)) {
        windowBay(box, wall, style, level, damaged && (index + floor) % 4 === 0, true);
      } else {
        box(0, level + (storey - .13) / 2, 0, 1, storey - .13, .1, wall);
      }
      if (archetype === 'apartment' && front && index % 2 === 0) {
        box(0, level + .31, .16, .89, .075, .31, trim);
        box(0, level + .49, .295, .89, .28, .04, iron);
      }
    }
    if (floor < floors - 1 || archetype === 'warehouse') {
      box(0, level + storey - .065, 0, 1, .13, .15, trim);
    }
  }
  if (damaged && index % 7 === 0 && !door) return;
  const parapet = retail ? .37 : .29;
  box(0, height + parapet / 2, 0, 1, parapet, .12, wall);
  box(0, height + parapet, 0, 1, .04, .15, retail || archetype === 'school' ? accent : trim);
}

// Wall stubs of collapsed and demolished buildings. They stand only on tiles
// that still hold rubble, so a cleared tile is open ground in the view as in
// the sim. Drawn into the fixed batch, which rebuilds on every rubble
// revision (the facade batch does not).
export function buildCityShells(state, batch) {
  for (const b of state.zombie.city.buildings) if (!b.claimable) shell(batch, b, state.zombie.rubble);
}

function shell(batch, b, rubble) {
  // The actual spoil mounds come from terrain rubble, including clearance.
  for (const side of ['n', 's', 'e', 'w']) {
    const horizontal = side === 'n' || side === 's';
    for (let i = 0; i < (horizontal ? b.w : b.h); i++) {
      const x = b.x + (horizontal ? i : side === 'e' ? b.w - 1 : 0);
      const y = b.y + (horizontal ? (side === 's' ? b.h - 1 : 0) : i);
      if (!rubble[y * W + x]) continue;
      const pick = (b.layoutSeed + 3 * x + 7 * y) % 11;
      if (pick > 4) continue;
      const box = frame(batch, { x, y, side });
      const h = .65 + pick * .27;
      box(0, h / 2, 0, .97, h, .115, styles[b.archetype].wall);
      box(-.2, h + .09, 0, .54, .24, .11, char, .19);
      box(.28, h + .13, 0, .025, .32, .025, iron, .18);
    }
  }
}

// Additional sign faces for city uses absent from the shared art library.
const extras = new Map();
const shade = new THREE.MeshBasicMaterial({ color: 0x1d2324 });
const lettering = new THREE.PlaneGeometry(1.4, .34);
function signMaterial(use) {
  if (USE_COLORS[use]) return buildingSign(use).material[4];
  if (!extras.has(use)) {
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 124;
    const c = canvas.getContext('2d');
    c.fillStyle = '#2b2a27';
    c.fillRect(0, 0, 512, 124);
    c.fillStyle = '#' + accents[use].toString(16);
    c.fillRect(0, 0, 512, 10);
    c.fillRect(0, 114, 512, 10);
    c.fillStyle = '#ebe3cf';
    c.font = 'bold 64px Arial, sans-serif';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillText(use === 'collapsed' ? 'Collapsed' : use.toUpperCase(), 256, 66, 480);
    const map = new THREE.CanvasTexture(canvas);
    map.colorSpace = THREE.SRGBColorSpace;
    extras.set(use, new THREE.MeshLambertMaterial({ map }));
  }
  return extras.get(use);
}

export function disposeCitySigns(group) {
  for (const mesh of group?.children ?? []) if (mesh.isInstancedMesh) mesh.dispose();
  for (const material of extras.values()) {
    material.map.dispose();
    material.dispose();
  }
  extras.clear();
  shade.dispose();
  lettering.dispose();
}

function addSign(batch, b, signs) {
  const use = b.claimable ? b.use : 'collapsed';
  const door = b.doors[0];
  const distance = b.facing === 'n' ? -1 : 1;
  const x = door ? door.x + .5 : b.x + b.w / 2;
  const z = b.facing === 'n' ? b.y : b.y + b.h;
  const height = door ? storey + .17 : 1.28;
  const roll = door ? 0 : -.07;
  const yaw = directions[b.facing][2];
  batch.box(x, height, z + distance * .095, 1.42, .36, .04, batch.tint(0x292825, b.x, b.y), yaw, 0, roll);
  if (!door) {
    for (const offset of [-.54, .54]) {
      batch.box(x + offset, .62, z, .05, 1.24, .06, batch.tint(iron, b.x, b.y));
    }
  }
  if (!signs.has(use)) signs.set(use, []);
  const label = new THREE.Object3D();
  label.position.set(x, height, z + distance * .117);
  label.rotation.set(0, yaw, roll);
  label.updateMatrix();
  signs.get(use).push(label.matrix);
}

function darkInterior(batch, b) {
  // One inset shell per storey stays in the scene; a storey's shell hides
  // while that storey's interior is streamed (SPEC §21.6).
  const height = b.archetype === 'warehouse' ? storey * 2 : storey;
  const count = b.archetype === 'warehouse' ? 1 : b.floors;
  for (let s = 0; s < count; s++) {
    const mesh = new THREE.Mesh(batch.geometries.get('box'), shade);
    mesh.position.set(b.x + b.w / 2, s * storey + height / 2, b.y + b.h / 2);
    mesh.scale.set(b.w - .25, height - .16, b.h - .25);
    batch.citySigns.add(mesh);
    const key = `${b.id}:${s}`;
    batch.dynamic(() => { mesh.visible = !batch.cityStreamed.storeys?.has(key); });
  }
}

// The stair core's head on the roof: a small stair house over the opening,
// open through a door frame where the top flight arrives (SPEC §21.5).
function stairHouse(batch, b, core) {
  const g = coreGeometry(core), { x0, x1, y0, y1 } = g.hole;
  const base = b.height, tall = 1.12, wall = styles[b.archetype].wall;
  const paint = color => batch.tint(color, b.x, b.y);
  const put = (x, h, z, w, height, d, color) => batch.box(x, h, z, w, height, d, paint(color));
  put(x0 + .05, base + tall / 2, (y0 + y1) / 2, .1, tall, y1 - y0, wall);
  put(x1 - .05, base + tall / 2, (y0 + y1) / 2, .1, tall, y1 - y0, wall);
  put((x0 + x1) / 2, base + tall / 2, g.outer - g.dir * .05, x1 - x0, tall, .1, wall);
  // The inner face: solid over the up column, a doorway over the down column.
  const face = g.inner - g.dir * .05;
  put(x0 + .5, base + tall / 2, face, 1, tall, .1, wall);
  for (const u of [x0 + 1.06, x1 - .06]) put(u, base + .5, face, .12, 1, .13, iron);
  put(x0 + 1.5, base + (tall + 1) / 2, face, 1, tall - 1, .12, wall);
  put(x0 + 1.5, base + 1.01, face, .9, .05, .15, trim);
  put((x0 + x1) / 2, base + tall + .05, (y0 + y1) / 2, x1 - x0 + .16, .1, y1 - y0 + .16, trim);
}

export function buildCityExteriors(state, batch) {
  const z = state.zombie;
  const signs = new Map();
  batch.facadeIds = [];
  for (const mesh of batch.citySigns.children) if (mesh.isInstancedMesh) mesh.dispose();
  batch.citySigns.clear();
  for (const b of z.city.buildings) {
    if (!b.demolished) addSign(batch, b, signs);
    // Ruins draw their shells in the rubble-aware fixed batch (buildCityShells).
    if (!b.claimable) continue;
    batch.facadeIds.push(b.id);
    darkInterior(batch, b);
    const entrance = b.doors.find(door => door.kind !== 'interior');
    if (entrance) batch.dynamic(() => {
      if (!b.demolition) return;
      demolitionMark(batch, entrance, b.demolition.planted);
      if (b.demolition.planted) batch.chargeIds.push(b.id);
    });
    const roof = surface('roof', 0x666962), cores = b.cores ?? [];
    slab(batch, { x0: b.x, x1: b.x + b.w, y0: b.y, y1: b.y + b.h }, cores.map(core => coreGeometry(core).hole),
      b.height, .13, batch.tint(roof, b.x, b.y));
    for (const core of cores) stairHouse(batch, b, core);
    for (const edge of b.layout.walls) {
      const [dx, dz] = directions[edge.side];
      if (z.buildingAt[edge.node + dx + dz * W] !== b.id) facade(batch, b, edge, false);
    }
    for (const edge of b.layout.windows) facade(batch, b, edge, true);
    for (const door of b.doors) {
      if (door.kind === 'interior') continue;
      facade(batch, b, door, false, door);
      batch.dynamic(() => drawDoorLeaf(batch, door));
    }
  }
  if (typeof document !== 'undefined') {
    for (const [use, transforms] of signs) {
      const mesh = new THREE.InstancedMesh(lettering, signMaterial(use), transforms.length);
      mesh.name = 'sign:' + use;
      transforms.forEach((matrix, index) => mesh.setMatrixAt(index, matrix));
      batch.citySigns.add(mesh);
    }
  }
}
