import { CONFIG } from '../../config.js';
import { seenHeapMass } from '../../sim/zombie/fog.js';
import {
  keepDoor, graph, W, N, pieceHeight, isGate, isStairPiece, isConnector,
  ditchDepth, rampHeight, rampThreshold
} from '../../sim/zombie/graph.js';

const C = CONFIG.zombie;
import { surface } from './materials.js';
import { firingPositions, garrisonFlag } from '../../sim/zombie/garrison.js';

const flagRaised = state => garrisonFlag(state).raised;

// Surface kinds carry world-space detail (materials.js); the hex is the mean.
const stone = surface('masonry', 0x8d8b80), cap = surface('masonry', 0xaaa595), iron = surface('metal', 0x4a4f50);
const wood = surface('timber', 0x7a5638), plank = surface('timber', 0x9a7a55);
// High ("Concrete") walls are cast slabs; the keep is concrete too.
const highStone = surface('concrete', 0x8a8a84), mortar = surface('masonry', 0x77746b);
// Human scale: a person is ~0.9 tall with eyes at 0.82, so a parapet is
// chest high and its merlons rise to the shoulder.
const PARAPET = .42, MERLON = .3;
const steel = surface('metal', 0x5a6461), rivet = 0xb9bca6, gunmetal = surface('metal', 0x2f3433);
const faces = [
  { dir:'s', dx:0, dz:1, yaw:0 }, { dir:'e', dx:1, dz:0, yaw:Math.PI/2 },
  { dir:'n', dx:0, dz:-1, yaw:Math.PI }, { dir:'w', dx:-1, dz:0, yaw:-Math.PI/2 }
];
const tileOf = p => p.y * W + p.x;
const ruined = p => p.destroyed || p.rubble || p.hp <= 0;
const faceOf = dir => faces.find(f => f.dir === dir) ?? faces[0];

// Local +z faces outwards. Keep the tint tied to the supporting tile even
// when a corbel, ladder or raised bridge extends beyond that tile.
function frame(batch, p, face = faces[0]) {
  const { dx, dz, yaw } = face;
  return (u, h, v, width, height, depth, color, roll = 0, opacity = 1) =>
    batch.box(p.x + .5 + u*dz + v*dx, h, p.y + .5 - u*dx + v*dz,
      width, height, depth, batch.tint(color,p.x,p.y), yaw, 0, roll, opacity);
}

// Coursed stone comes from the texture; geometry adds the plinth that
// meets the ground and a weathered coping course at the top.
function masonry(box, height, color) {
  const plinth = Math.min(.16, height * .25);
  box(0,plinth/2,0,1.04,plinth,1.04,mortar);
  box(0,height/2,0,1,height,1,color);
  box(0,height-.035,0,1.015,.07,1.015,cap);
}

// Breastwork along a wall's outer edge with two merlons per tile. The keep
// has a low rim instead (keep(), DESIGN_DECISIONS 2026-12-28).
function parapet(box, h, color = stone) {
  box(0,h+PARAPET/2,.43,1,PARAPET,.14,color);
  box(0,h+PARAPET+.02,.43,1.01,.04,.17,cap);
  for (const u of [-.25,.25]) {
    box(u,h+PARAPET+MERLON/2,.43,.3,MERLON,.14,color);
    box(u,h+PARAPET+MERLON+.02,.43,.32,.04,.17,cap);
  }
}

// Keep firing windows (DESIGN_DECISIONS 2026-12-28). Every outer face tile
// has a recess in its top storey; the garrison stands on an inner floor at
// windowFloor and shows from the waist up above the sill. Slots the keep's
// level does not yet man are plated over with a welded sheet.
const WINDOW = { sill: C.garrison.windowFloor + .42, top: C.keepHeight - .2, width: .46, depth: .3 };
const gloom = 0x1d1f1c;
const FACE_DIR = { south:'s', east:'e', north:'n', west:'w' };
// The keep is a fortified three-storey apartment block (DESIGN_DECISIONS
// 2026-12-28): poured concrete, floor slabs showing on the faces, windows
// boarded or welded shut below and opened as firing windows on top.
const concrete = surface('concrete', 0x8d897e), slab = surface('concrete', 0xa19c8f), footing = surface('concrete', 0x6f6c63);
const flatRoof = surface('concrete', 0x7b7972), tar = 0x2b2c2a, sand = surface('rubble', 0x9b8a63);
const rust = surface('metal', 0x7d4c36), galv = surface('metal', 0x8a918e), wire = 0x9da3a0;
const STOREY = C.keepHeight / 3;

// Corrugated sheet: a backing plate with raised ribs every ~0.1.
function corrugated(front, u, y, v, width, height, color) {
  front(u,y,v,width,height,.014,color);
  const ribs = Math.max(2, Math.round(width / .1));
  for (let i = 0; i < ribs; i++) front(u - width/2 + (i + .5) * width/ribs, y, v + .012, .03, height, .012, color);
}

// A keep tile with a window recess on each outer face: solid below the sill
// and above the lintel; in the band between, a core inset by the recess
// depth on those faces plus two jambs per window.
function keepTile(box, h, outer) {
  const { sill, top, depth } = WINDOW, band = top - sill;
  box(0,.06,0,1.04,.12,1.04,footing);
  box(0,sill/2,0,1,sill,1,concrete);
  box(0,(top+h)/2,0,1,h-top,1,concrete);
  const cut = d => outer.some(f => f.dir===d) ? depth : 0;
  const west = cut('w'), east = cut('e'), north = cut('n'), south = cut('s');
  box((west-east)/2,sill+band/2,(north-south)/2,1-west-east,band,1-north-south,concrete);
}

// A window is open when the keep's level provides a firing position there.
function openWindow(state, tile, dir) {

  return firingPositions(state).some(p => (p.tile ?? Math.floor(p.y) * W + Math.floor(p.x)) === tile && FACE_DIR[p.face] === dir);
}

// The garrison flag (DESIGN_DECISIONS 2026-12-28) on the keep's north-west
// corner: hoisted while any firing window is manned, struck when none is.
// Presentation only. It snaps to the state on the first frame and after any
// gap in drawing (a load, the Tactical view was up); otherwise it hoists or
// strikes over ~1.6 s.
function flag(batch, p, h) {
  const box = frame(batch,p), px = -.38, pz = -.38, pole = 1.7;
  box(px,h+pole/2,pz,.045,pole,.045,iron);
  box(px,h+pole+.02,pz,.08,.05,.08,cap);
  box(px,h+.05,pz,.12,.1,.12,iron);
  batch.dynamic(state => {
    const target = flagRaised(state) ? 1 : 0, now = performance.now();
    if (batch.flagLift === undefined || now - batch.flagAt > 500) batch.flagLift = target;
    batch.flagAt = now;
    const step = (batch.frameSeconds ?? 0) / 1.6;
    batch.flagLift += Math.max(-step, Math.min(step, target - batch.flagLift));
    const lift = batch.flagLift, t = batch.clock ?? 0;
    const strips = 6, length = .2 + .36 * lift, high = .34 * (.45 + .55 * lift);
    const y = h + .32 + (pole - .5) * lift;
    for (let i = 0; i < strips; i++) {
      const along = (i + .5) / strips, phase = t * 2.6 - i * .7, wave = Math.sin(phase) * .035 * along * lift;
      // Hanging limp, the cloth droops along the pole; flying, it stands out.
      const droop = (1 - lift) * along * .14, last = i === strips - 1;
      batch.box(p.x + .5 + px + .03 + along * length, y - droop - (last ? .03 : 0), p.y + .5 + pz + wave,
        length / strips + .004, last ? high * .7 : high, .016, batch.tint(i === 3 ? 0xc8b98a : 0x7a2a22, p.x, p.y), Math.sin(phase) * .14 * along * lift);
    }
  });
}

// Steel walls are improvised ramparts (DESIGN_DECISIONS 2026-12-28): a core
// of packed debris faced with corrugated sheet on posts, a steel-plate walk
// on top and a ragged breastwork of sheet offcuts with gaps for firing, the
// wasteland's answer to crenellations. Variation is seeded by tile.
const scrap = surface('rubble', 0x5f5b52), deckPlate = surface('metal', 0x5d5f58), post = surface('metal', 0x3d3b36);
const hash = (x, y, i) => ((Math.imul(x + 1, 73856093) ^ Math.imul(y + 1, 19349663) ^ Math.imul(i + 1, 83492791)) >>> 0) % 1000 / 1000;
function rampart(box, h, p) {
  box(0,h/2-.02,0,.96,h-.04,.96,scrap);
  box(0,h-.02,0,1,.04,1,deckPlate);
  for (const u of [-.3,.32]) box(u,h-.004,hash(p.x,p.y,7)*.5-.25,.26,.006,.3,post);
}
function junkFace(front, h, p, f) {
  const seed = f.dx * 3 + f.dz * 5;
  // Corrugated cladding in two or three salvaged sheets, held by posts.
  const sheets = 2 + Math.floor(hash(p.x,p.y,seed) * 2);
  for (let i = 0; i < sheets; i++) {
    const w = 1 / sheets, u = -.5 + w * (i + .5), sag = (hash(p.x,p.y,seed+i) - .5) * .12;
    corrugated(front,u,h/2 - .04 + sag/2,.475,w + .02,h - .12 - Math.abs(sag),hash(p.x,p.y,seed+i*7) > .45 ? rust : galv);
  }
  for (const u of [-.48,.48]) front(u,h/2,.5,.06,h,.06,post);
  // Debris spilling from the foot of the face.
  for (let i = 0; i < 3; i++) {
    const r = hash(p.x,p.y,seed+20+i);
    front(-.35 + i * .35 + r * .1,.06 + r * .05,.52 + r * .06,.18 + r * .12,.12 + r * .1,.14,i % 2 ? scrap : footing,(r - .5) * .5);
  }
  // Ragged breastwork: three sheet offcuts of uneven height with gaps.
  for (let i = 0; i < 3; i++) {
    const r = hash(p.x,p.y,seed+40+i), tall = PARAPET + MERLON * (.35 + r * .65), w = .24 + r * .06;
    front(-.33 + i * .33,h + tall/2,.45,w,tall,.025,r > .5 ? rust : galv,(r - .5) * .12);
    front(-.33 + i * .33,h + .12,.42,.04,.24,.04,post);
  }
  front(0,h + PARAPET*.45,.452,1,.05,.03,post);
}

// The Survival anchor uses the keep's deck and door nodes but has an ordinary
// storefront. Its original salvage pieces live in standbySite until relocation.
function storefront(batch, z, nav) {
  const k = z.keep, door = keepDoor(k), h = nav.deckHeight[tileOf(k)];
  for (let y=k.y; y<k.y+k.h; y++) for (let x=k.x; x<k.x+k.w; x++) {
    const p = {x,y}, box = frame(batch,p);
    box(0,h/2,0,1,h,1,surface('concrete',0xb5a789));
    box(0,h-.025,0,.995,.05,.995,flatRoof);
    box(0,h+.003,.49,1,.006,.025,tar);
    box(.49,h+.003,0,.025,.006,1,tar);
    for (const f of faces) {
      if (nav.roof[tileOf(p)+f.dx+f.dz*W]) continue;
      const front = frame(batch,p,f);
      front(0,h-.07,.51,1,.14,.05,cap);
      front(0,1.37,.59,1,.07,.28,0x7a4336);
      for (const u of [-.44,.44]) front(u,.6,.51,.12,1.2,.06,iron);
      if (x===door.roofX && y===door.roofY && f.dir==='s') {
        front(0,.55,.515,.65,1.1,.05,wood);
        front(.23,.5,.55,.06,.05,.04,rivet);
      } else {
        front(0,.72,.51,.78,.8,.035,0x35434a);
        front(0,.72,.54,.035,.8,.03,iron);
        front(0,.3,.54,.83,.06,.1,cap);
      }
      for (const level of [1.95,2.8]) {
        front(0,level,.51,.62,.48,.04,0x35434a);
        front(0,level-.25,.54,.68,.05,.08,cap);
      }
    }
  }
}

function keep(batch, z, nav) {
  const k = z.keep, door = keepDoor(k);
  const h = nav.deckHeight[tileOf(k)];
  const { sill, top, width, depth } = WINDOW, band = top - sill, jamb = (1 - width) / 2;
  const mid = (a, lo, n) => a === lo + Math.floor(n / 2);
  for (let y=k.y; y<k.y+k.h; y++) for (let x=k.x; x<k.x+k.w; x++) {
    const p = {x,y}, tile = tileOf(p), box = frame(batch,p);
    const outer = faces.filter(f => !nav.roof[tile+f.dx+f.dz*W]);
    keepTile(box,h,outer);
    // Flat concrete roof with tar-sealed seams.
    box(0,h-.004,0,.995,.02,.995,flatRoof);
    box(0,h+.007,.49,1,.004,.03,tar); box(.49,h+.007,0,.03,.004,1,tar);
    const corner = (x===k.x || x===k.x+k.w-1) && (y===k.y || y===k.y+k.h-1);
    const doorTile = x===door.roofX && y===door.roofY;
    for (const f of outer) {
      const front = frame(batch,p,f);
      const centre = f.dir==='n' || f.dir==='s' ? mid(x,k.x,k.w) : mid(y,k.y,k.h);
      // Top storey: the firing window recess with a concrete sill and lintel.
      for (const u of [-1,1]) front(u*(.5-jamb/2),sill+band/2,.5-depth/2,jamb,band,depth,concrete);
      front(0,sill+band/2,.5-depth+.006,width,band,.012,gloom);
      front(0,sill-.03,.5-depth/2+.04,width+.1,.06,depth+.08,slab);
      front(0,top+.04,.5-.04,width+.14,.08,.1,slab);
      // Floor slabs show as bands on the faces.
      for (const level of [STOREY,2*STOREY]) front(0,level,.51,1.02,.07,.05,slab);
      // Low concrete parapet: the roof is an open observation deck. Murder
      // holes along its foot stand for the machicolations (SPEC §16.3).
      front(0,h+.035,.455,1,.07,.09,concrete);
      front(0,h+.074,.455,1.01,.014,.1,slab);
      for (const u of [-.3,.3]) front(u,h+.006,.37,.12,.006,.07,gloom);
      if (centre && f.dir!=='s') {
        // An old balcony, its railing armoured with corrugated sheet.
        front(0,STOREY+.03,.63,.78,.06,.26,slab);
        corrugated(front,0,STOREY+.28,.75,.78,.44,(x+y)%2 ? rust : galv);
        front(0,STOREY*1.5,.505,.3,.62,.012,gloom);
      } else {
        // Middle storey: a window boarded up with salvaged planks.
        front(0,STOREY*1.5,.505,.42,.5,.012,gloom);
        for (let i=0;i<3;i++) front(0,STOREY*1.5-.15+i*.15,.517,.5,.08,.022,i%2 ? wood : plank,(i-1)*.09);
      }
      if (!(doorTile && f.dir==='s')) {
        // Ground storey: the window welded shut behind a rusted plate.
        front(0,STOREY*.55,.51,.46,.5,.018,rust);
        for (const v of [-.21,.21]) front(v,STOREY*.55,.522,.02,.5,.008,0x3b2d24);
      }
      batch.dynamic(state => {
        // Keep levels follow the tactical drawing (zombie-renderer.js keep()):
        // 2 corrugated cladding on the ground storey, 3 armoured shutters and
        // razor wire on the parapet, 4 riveted plating and corner gun mounts,
        // 5 junk bastions. Nothing rises above the parapet but the low wire
        // and gun mounts. Decorative only: roof and navigation never change.
        const level = k.level ?? 1;
        if (!openWindow(state,tile,f.dir)) {
          front(0,sill+band/2,.5-.03,width+.04,band+.04,.06,rust);
          front(0,sill+band*.55,.5+.002,.05,.2,.012,gloom);
        }
        if (level>=2 && !(doorTile && f.dir==='s')) corrugated(front,0,.6,.53,1,1.04,(x*3+y+f.dx)%2 ? galv : rust);
        if (level>=3) {
          for (const u of [-1,1]) front(u*(width/2+.1),sill+band/2,.52,.15,band+.04,.025,steel);
          for (let i=0;i<5;i++) front(-.4+i*.2,h+.11,.455,.16,.045,.045,wire,(i%2 ? .6 : -.6));
        }
        if (level>=4) {
          for (const u of [-1,1]) {
            front(u*.37,STOREY*1.5,.522,.24,STOREY*.92,.02,steel);
            for (const v of [.12,-.12]) for (const y of [-.38,.38]) front(u*.37+v*.6,STOREY*1.5+y,.535,.03,.03,.012,rivet);
          }
        }
        if (z.blueprints?.some(b => b.kind === 'keep')) {
          for (const u of [-.46,.46]) front(u,h/2,.83,.09,h,.09,wood);
          for (const floor of [h/3,2*h/3,h]) {
            front(0,floor-.045,.72,1,.09,.35,plank);
            front(0,floor-.55,.83,1.44,.07,.07,wood,.82);
          }
        }
      });
    }
    if (x===k.x && y===k.y) flag(batch,p,h);
    if (x===k.x+k.w-1 && y===k.y+k.h-1) {
      // Low rooftop clutter in one corner: a vent box and a cowl.
      box(.18,h+.1,.15,.32,.2,.24,galv);
      box(.18,h+.205,.15,.34,.015,.26,steel);
      batch.cylinder(x+.5-.15,h+.12,y+.5+.22,.05,.05,.24,batch.tint(rust,x,y));
    }
    if (corner) {
      const ox = x===k.x ? -1 : 1, oz = y===k.y ? -1 : 1;
      const cx = x+.5+ox*.5, cz = y+.5+oz*.5, north = oz<0;
      const tint = c => batch.tint(c,x,y);
      batch.dynamic(() => {
        const level = k.level ?? 1;
        // Weapon mounts on the parapet corners: north pair at 4, all at 5.
        if (level>=5 || (level===4 && north)) {
          const mx = cx-ox*.13, mz = cz-oz*.13, top = h+.08;
          batch.cylinder(mx,top+.05,mz,.13,.16,.1,tint(iron));
          batch.box(mx,top+.16,mz,.08,.12,.08,tint(iron));
          batch.box(mx+ox*.1,top+.24,mz+oz*.1,.05,.05,.36,tint(gunmetal),Math.atan2(ox,oz)); // barrel aims out over the corner
        }
        // Citadel: squat junk bastions clasping each corner: a concrete
        // footing, sandbag courses and a ragged crown of sheet metal.
        if (level>=5) {
          const bx = cx+ox*.12, bz = cz+oz*.12, bh = h*.5, size = .82;
          batch.box(bx,.07,bz,size+.08,.14,size+.08,tint(footing));
          batch.box(bx,bh*.35,bz,size,bh*.7,size,tint(concrete));
          for (let i=0;i<3;i++) batch.box(bx,bh*.7+.06+i*.11,bz,size-.04*i,.1,size-.04*i,tint(sand),i*.2);
          const crown = bh*.7+.33;
          for (const [mx,mz] of [[-1,-1],[1,-1],[-1,1],[1,1],[0,-1],[-1,0],[1,0],[0,1]]) {
            const tall = .16 + ((mx+2)*(mz+3)%3)*.06;
            batch.box(bx+mx*size*.44,crown+tall/2,bz+mz*size*.44,mx&&mz ? .14 : .2,tall,mx&&mz ? .14 : .2,tint((mx+mz)%2 ? rust : galv),mx*.2);
          }
          batch.box(bx+ox*size*.5,bh*.55,bz,.02,.16,.05,tint(gloom));
          batch.box(bx,bh*.55,bz+oz*size*.5,.05,.16,.02,tint(gloom));
        }
      });
    }
    if (doorTile) {
      // Steel hatch over the keep stair, in a welded frame.
      box(0,h+.014,0,.7,.028,.72,iron);
      for (let i=0;i<4;i++) box((i-1.5)*.155,h+.03,0,.15,.02,.64,i%2 ? steel : galv);
      for (const v of [-.2,.2]) box(0,h+.043,v,.62,.008,.05,iron);
      box(.22,h+.05,0,.05,.02,.12,iron);
      // The ground-floor entrance: a concrete surround and a welded steel door
      // behind sandbag shoulders.
      box(0,.61,.51,.8,1.22,.06,0x212523);
      box(0,1.27,.54,.94,.12,.14,slab);
      for (const u of [-.42,.42]) box(u,.61,.54,.12,1.22,.14,slab);
      for (const u of [-.66,.66]) for (let i=0;i<3;i++) box(u,.07+i*.12,.64,.28-i*.03,.11,.22,sand,u>0 ? .04 : -.04);
      batch.dynamic(state => {
        const entrance = state.zombie.keep.door;
        if (entrance?.hp<=0) return;
        for (let i=0;i<3;i++) box((i-1)*.235,.597,.55,.225,1.194,.05,i===1 ? rust : steel);
        for (const y of [.22,.6,.98]) box(0,y,.58,.72,.05,.03,iron);
        box(.26,.62,.585,.06,.1,.03,galv);
        if (entrance?.hp < entrance?.maxHp) box(0,.56,.581,.045,.84,.03,0x1a1c1b,.48);
      });
    }
  }
}

function gate(batch, p, h, byTile) {
  const tile = tileOf(p);
  const across = byTile.has(tile-1) || byTile.has(tile+1);
  const box = frame(batch,p,across ? faces[0] : faces[1]);
  const gap = h-.48;
  for (const u of [-.43,.43]) {
    box(u,gap/2,0,.14,gap,.84,p.type==='highgate' ? highStone : scrap);
    box(u,gap-.08,0,.19,.16,.94,cap);
    if (p.type==='highgate') box(u,h+.12,0,.22,.24,.91,cap);
  }
  box(0,h-.24,0,1,.48,1,p.type==='highgate' ? highStone : scrap);
  box(0,h-.05,0,1,.1,1,cap);
  batch.dynamic(() => {
    if (p.open) {
      for (const side of [-1,1]) box(side*.35,gap/2,.23,.1,gap,.46,wood);
      return;
    }
    for (let i=-2;i<=2;i++) box(i*.14,gap/2,0,.137,gap,.14,i%2 ? wood : plank);
    for (const v of [-.08,.08]) for (const y of [.23,gap-.2]) box(0,y,v,.71,.09,.04,iron);
  });
}

function steps(batch, p, h, nav, dir) {
  const f = faceOf(dir), box = frame(batch,p,f);
  const lower = nav.deckHeight[tileOf(p)+f.dx+f.dz*W];
  const start = h-lower===1 ? lower : 0;
  const timber = p.type==='walkwaystairs';
  // Cast concrete steps, built into steel or concrete walls alike.
  const stairStone = p.type==='highstairs' ? highStone : footing;
  const count = Math.ceil((h-start)/.18);
  if (start) box(0,start/2,0,1,start,1,stairStone);
  for (let i=0;i<count;i++) {
    const rise = (h-start)*(i+1)/count;
    const v = .5-(i+.5)/count;
    box(0,start+rise/2,v,.88,rise,1/count,timber ? wood : stairStone);
    box(0,start+rise-.025,v,.9,.05,1/count,timber ? plank : cap);
  }
  for (const u of [-.46,.46]) box(u,h/2,0,.08,h,1,timber ? wood : stairStone);
}

function timberDeck(batch,p,h,nav) {
  const tile = tileOf(p), box = frame(batch,p);
  if (p.pillar) {
    box(0,h/2,0,.18,h,.18,wood);
    box(0,.1,0,.32,.2,.32,stone);
    for (const side of [-1,1]) box(side*.21,h-.4,0,.08,.62,.09,wood,-side*.75);
  }
  const vertical = p.anchors && p.anchors[0].x === p.anchors[1].x;
  for (let i=0;i<5;i++) {
    const along = (i-2)*.2;
    box(vertical ? 0 : along,h-.075,vertical ? along : 0,vertical ? 1 : .195,.15,vertical ? .195 : 1,i%2 ? plank : wood);
  }
  for (const f of faces) {
    if (nav.deckHeight[tile+f.dx+f.dz*W]===h) continue;
    const edge = frame(batch,p,f);
    edge(0,h+.32,.46,1,.06,.055,plank);
    for (const u of [-.43,.43]) edge(u,h+.16,.46,.055,.32,.055,wood);
  }
}

function drawbridge(batch, p, h) {
  const [a,b] = p.anchors;
  const across = a.y===b.y, low = Math.min(across ? a.x : a.y,across ? b.x : b.y)+1;
  const length = (Math.abs(across ? a.x-b.x : a.y-b.y)-1)/2;
  const yaw = across ? 0 : -Math.PI/2;
  batch.dynamic(() => {
    const m = p.motion;
    const raised = m ? (m.to==='raised' ? 1-m.remaining/m.total : m.remaining/m.total) : Number(!!p.raised);
    const angle = raised*Math.PI/2, cos = Math.cos(angle), sin = Math.sin(angle);
    for (const sign of [-1,1]) {
      const hinge = sign>0 ? low : low+length*2;
      const leaf = (offset, lift, width, height, depth, color, side = 0) => {
        const along = hinge + sign*(offset*cos-lift*sin);
        batch.box(across ? along : p.x+.5+side,h+offset*sin+lift*cos,across ? p.y+.5+side : along,
          width,height,depth,batch.tint(color,p.x,p.y),yaw,0,sign*angle);
      };
      const worn = Math.ceil((1-p.hp/p.maxHp)*length*4);
      for (let i=0;i<length*4;i++) {
        const color = i<worn ? 0x48392f : i%2 ? wood : plank;
        leaf((i+.5)*.25,-.075,.245,.15,.91,color);
      }
      for (const offset of [.04,length-.04]) leaf(offset,-.075,.08,.17,.95,iron);
      for (const side of [-.42,.42]) {
        leaf(length/2,.26,length,.05,.05,plank,side);
        for (const offset of [.04,length-.04]) leaf(offset,.13,.05,.26,.05,wood,side);
      }
    }
  });
}

function building(batch,p,h,byTile) {
  const box = frame(batch,p);
  const house = p.type==='house', granary = p.type==='granary';
  // Salvage buildings are the same ruined city as the skyline: offices and
  // factories wear the window facade, depots and warehouses corrugated metal.
  const facade = p.type==='salvagebuilding' && (p.variant==='office' || p.variant==='factory');
  const color = house ? surface('concrete',0xa48d6d) : granary ? wood :
    facade ? surface('facade',({ factory:0x8a6a5a, office:0x8a9396 })[p.variant]) :
    ({ depot:surface('metal',0x6c7560), warehouse:surface('metal',0x86705a) })[p.variant] ?? stone;
  const granarySide = byTile.get(tileOf(p)-1)?.building===p.building ? 1 : -1;
  const body = granary ? h-.43 : h;
  box(0,body/2,0,1,body,1,color);
  if (!granary) {
    for (let i=0;i<5;i++) box((i-2)*.2,h-.065,0,.195,.13,.99,house ? plank : 0x65635a);
  }
  for (const f of faces) {
    if (p.building != null && byTile.get(tileOf(p)+f.dx+f.dz*W)?.building===p.building) continue;
    const front = frame(batch,p,f);
    front(0,body-.07,.51,1,.14,.05,cap);
    for (const u of [-.45,.45]) front(u,body/2,.51,.09,body,.07,house ? wood : iron);
    if (granary || p.variant==='warehouse' || p.variant==='depot') {
      for (let i=0;i<7;i++) front(0,.12+i*.2,.51,.79,.17,.04,granary ? plank : iron);
    } else if (!facade) {
      for (let y=.86;y<h-.25;y+=1) {
        front(0,y,.51,.65,.53,.04,0x35434a);
        front(0,y,.54,.045,.53,.025,cap);
        front(0,y-.28,.54,.73,.06,.09,cap);
      }
    }
    if (p.ladder && p.dir===f.dir) {
      for (const u of [-.17,.17]) front(u,h/2,.59,.045,h,.05,wood);
      for (let y=.1;y<h;y+=.15) front(0,y,.59,.36,.04,.045,plank);
    }
  }
  if (granary) {
    box(0,h-.24,0,1.06,.1,1.01,0x675445,-granarySide*.37);
    for (let i=0;i<4;i++) box((i-1.5)*.22,h-.19-(i-1.5)*.085*granarySide,0,.04,.04,1.02,iron);
  }
  if (p.variant==='factory') box(0,h+.04,0,.66,.08,.32,0x83959b);
  if (p.variant==='office') box(0,h+.09,0,.49,.18,.39,iron);
}

function farm(batch,p) {
  const box = frame(batch,p);
  for (let i=0;i<4;i++) box(0,.026,(i-1.5)*.25,.99,.052,.16,0x654a32);
  batch.dynamic(() => {
    const count = Math.ceil(12*(p.crop ?? 1));
    for (let i=0;i<count;i++) {
      const u = (i%3-1)*.31, v = (Math.floor(i/3)-1.5)*.25;
      box(u,.14,v,.09,.19,.11,i%2 ? 0xb6ae63 : 0x81924f,.18);
    }
  });
}

function debris(box, tile) {
  for (let i=0;i<9;i++) {
    const h=.07+.04*((i+tile)%4);
    box((i%3-1)*.28,h/2,(Math.floor(i/3)-1)*.26,.24,h,.22,i%3 ? stone : wood);
  }
  box(0,.24,.06,.6,.08,.13,wood,.19);
}

// Damage by HP fraction: jagged cracks down each exposed face, missing
// coping stones, and fallen blocks at the foot. Deterministic per piece.
const crackColor = 0x4a453e, scar = 0x45413a, chipped = 0xa29d90;
function wear(batch,p,h,exposed) {
  const box = frame(batch,p), masonryPiece = !['bridge','walkway','walkwaystairs'].includes(p.type) && !isStairPiece(p);
  const seed = (p.id ?? p.x*131+p.y) * 9.73;
  const rand = i => { const n = Math.sin(seed + i*12.9898)*43758.5453; return n-Math.floor(n); };
  batch.dynamic(() => {
    const damage = 1-p.hp/p.maxHp;
    if (!(damage>0.02)) return;
    if (!masonryPiece) {
      for (let i=0;i<Math.ceil(damage*5);i++) box((rand(i)-.5)*.8,h-.009,(rand(i+9)-.5)*.8,.1,.02,.18,scar,0,1);
      return;
    }
    let k = 0;
    for (const f of exposed) {
      const face = frame(batch,p,f);
      const cracks = damage > .55 ? 2 : 1;
      for (let c=0;c<cracks;c++) {
        let u = (rand(k++)-.5)*.6, y = h-.04;
        const segments = 2+Math.round(damage*4);
        for (let i=0;i<segments && y>.08;i++) {
          const lean = (i%2 ? 1 : -1)*(.35+rand(k++)*.4), len = .1+rand(k++)*.1;
          const du = Math.sin(lean)*len, dy = Math.cos(lean)*len;
          face(u+du/2,y-dy/2,.506,.014,len,.01,crackColor,lean);
          u = Math.max(-.45,Math.min(.45,u+du)); y -= dy;
        }
      }
      // Spalled stone: paler freshly broken patches near the top.
      for (let i=0;i<Math.floor(damage*4);i++) face((rand(k++)-.5)*.75,h-.1-rand(k++)*.3,.505,.1+rand(k++)*.1,.07+rand(k++)*.06,.012,chipped,(rand(k++)-.5)*.6);
      // Fallen blocks at the foot of the face.
      for (let i=0;i<Math.round(damage*5);i++) {
        const size = .07+rand(k++)*.09;
        face((rand(k++)-.5)*.9,size/2,.58+rand(k++)*.25,size*1.4,size,size,stone,rand(k++)*3);
      }
    }
  });
}

function construction(batch,z,nav) {
  for (const bp of z.blueprints ?? []) {
    const color = /Interrupted|Waiting for (safe|footprint)/.test(bp.status) ? 0xe5aa55 : 0x84cef2;
    for (const p of bp.pieces ?? []) {
      const box = frame(batch,p), h = pieceHeight(p) || (p.type==='halfwall' ? C.halfWallHeight : .18);
      const bottom = p.type==='bridge' || p.type==='drawbridge' || p.type==='walkway' ? h-.15 : 0;
      box(0,(bottom+h)/2,0,.95,h-bottom,.95,color,0,.32);
      for (const u of [-.46,.46]) for (const v of [-.46,.46]) box(u,(bottom+h)/2,v,.035,h-bottom,.035,color);
    }
    const p = bp.kind==='keep' ? z.keep : bp.tiles[0];
    const box = frame(batch,p), h = bp.kind==='keep' ? nav.deckHeight[tileOf(p)]+.44 : (pieceHeight(bp.pieces?.[0]) || .55)+.12;
    box(0,h,0,.88,.08,.08,iron);
    if (bp.progress>0) box((bp.progress-1)*.43,h,0,.86*bp.progress,.085,.09,color);
  }
}

function heaps(batch,state,visible) {
  const masses = visible.corpses;
  for (let tile=0;tile<N;tile++) masses[tile]=seenHeapMass(state,tile);
  for (let tile=0;tile<N;tile++) {
    const mass=masses[tile];
    if (!mass && !visible.ditches[tile]) continue;
    const p = {x:tile%W,y:Math.floor(tile/W)}, box = frame(batch,p);
    const depth = ditchDepth(visible,tile);
    if (visible.ditches[tile]) {
      const filled = C.ditchDepth-depth;
      box(0,-depth-.045,0,1,.09,1,filled ? 0x58433a : 0x483b2e);
      for (const f of faces) {
        const drop = depth-ditchDepth(visible,tile+f.dx+f.dz*W);
        if (drop>0) frame(batch,p,f)(0,-depth+drop/2,.49,1,drop,.025,0x6f5942);
      }
      if (filled) for (let i=0;i<4;i++) box((i-1.5)*.22,-depth-.02,0,.18,.04,.72,i%2 ? 0x61483e : 0x3f3940);
      if (mass<=C.ditchFillMass) continue;
    }
    const height = rampHeight(masses,visible.walk,visible.walls,tile,visible.ditches,visible.terrainRubble);
    const wall = visible.decks[tile]?.type==='walkway' ? tile :
      faces.map(f => tile+f.dx+f.dz*W).find(n => visible.walls[n] && visible.decks[n]);
    const top = wall===undefined ? Math.min(.65,.08*height) :
      visible.deckHeight[wall]*Math.min(1,height/rampThreshold(visible,wall));
    const slope = faces.find(f => tile+f.dx+f.dz*W===wall);
    const pile = frame(batch,p,slope);
    const tiers = Math.max(1,Math.ceil(top/.2));
    for (let i=0;i<tiers;i++) {
      const fraction = (i+1)/tiers, width = .94-.36*fraction, v = slope ? .48-width/2 : 0;
      const h = (i+.5)*top/tiers;
      pile(0,h,v,.9-.22*fraction,top/tiers,width,i%2 ? 0x4a3d36 : 0x514747);
      for (const u of [-.24,.24]) pile(u,h,v-width/2,.29,top/tiers,.14,i%2 ? 0x6d5446 : 0x43474a,.13);
    }
  }
}

export function buildFortress(state,batch) {
  const z = state.zombie, nav = graph(state);
  const byTile = new Map(z.structures.map(p => [tileOf(p),p]));
  const landings = new Map(nav.landings.map(l => [l.anchor,l.dir]));
  const spans = new Set();
  if (z.campaign==='survival') storefront(batch,z,nav);
  else keep(batch,z,nav);
  for (const p of z.structures) {
    const tile = tileOf(p), box = frame(batch,p), h = nav.deckHeight[tile] || pieceHeight(p);
    if (ruined(p)) { debris(box,tile); continue; }
    if (p.type==='ditch') continue;
    if (p.type==='farm') { farm(batch,p); continue; }
    if (p.type==='charge') {
      box(0,.08,0,.42,.16,.35,iron);
      for (const x of [-.11,0,.11]) box(x,.17,0,.095,.09,.3,0xad4430);
      box(0,.23,0,.17,.05,.1,0xe3954e);
      continue;
    }
    if (p.type==='drawbridge') {
      if (!spans.has(p.span)) drawbridge(batch,p,h);
      spans.add(p.span);
      continue;
    }
    if (p.type==='walkway' || p.type==='bridge') timberDeck(batch,p,h,nav);
    else if (p.type==='house' || p.type==='granary' || p.type==='salvagebuilding') building(batch,p,h,byTile);
    else if (isStairPiece(p) || landings.has(tile)) steps(batch,p,h,nav,landings.get(tile) ?? p.dir);
    else if (p.type==='halfwall') masonry(box,C.halfWallHeight,stone);
    else {
      const junk = !isGate(p) && h!==C.highWallHeight;
      if (isGate(p)) gate(batch,p,h,byTile);
      else if (junk) rampart(box,h,p);
      else masonry(box,h,highStone);
      for (const f of faces) {
        const other = tile+f.dx+f.dz*W;
        if (nav.deckHeight[other]===h || nav.roof[other] || landings.has(other)) continue;
        const front = frame(batch,p,f);
        if (junk) junkFace(front,h,p,f); else parapet(front,h,isGate(p) && p.type==='gate' ? scrap : highStone);
        if (isConnector(p)) {
          front(0,h-.36,.52,.86,.19,.07,iron);
          for (const u of [-.25,0,.25]) front(u,h-.36,.57,.13,.14,.04,0xbb5535);
        }
      }
    }
    const exposed = faces.filter(f => { const n = byTile.get(tile+f.dx+f.dz*W); return !n || ruined(n) || n.type!==p.type; });
    wear(batch,p,p.type==='halfwall' ? C.halfWallHeight : h,exposed);
  }
  // Cancellation and instant upgrades can change the project list without a
  // navigation revision. Draw the current plans with their live progress.
  batch.dynamic(() => construction(batch,z,nav));
  // Ramp revisions track climb thresholds, not individual deaths or partial
  // trench fills. Reuse the same seen-mass buffer between frames.
  const visible = {...nav,corpses:new Float32Array(N)};
  batch.dynamic(current => heaps(batch,current,visible));
}
