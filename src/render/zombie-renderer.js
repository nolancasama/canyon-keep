import { CONFIG } from '../config.js';
import { ZOMBIE_MAP, ZOMBIE_SIZE } from '../data/zombie/map.js';
import { drawNavigation } from './zombie-navigation.js';
import { keepDoor, graph, surfaceHeight, isTall, rampThreshold } from '../sim/zombie/graph.js';
import { dropOrigin, rangeOf } from '../sim/zombie/combat.js';
import { usablePositions, garrisonFlag } from '../sim/zombie/garrison.js';

const flagRaised = state => garrisonFlag(state).raised;
import { pressureStatus } from '../sim/zombie/pressure.js';
import { logistics, buildingAccess } from '../sim/zombie/logistics.js';
import { rubbleVariant, isFertile, fertileFootprint } from '../sim/zombie/terrain.js';
import { surfaceAt, reclaimedDepth } from '../sim/zombie/urban.js';
import { visibility, isVisiblePoint, visibleZombies, seenHeapMass, siteDiscovered } from '../sim/zombie/fog.js';
import { useNames } from '../ui/zombie-survival-view.js';

export const TILE = 20;
export const VIEW = { width: 1280, height: 800 };
export const SOLDIER_SCALE = 1.3;
const ZS = 1.4; // zombie sprite scale: readable at 1x on a scaled-down canvas
const zombiePalettes = ['#b9c08f', '#a7b583', '#c7bf98', '#d8a47c', '#667348'];
const zombiePalette = a => a.kind === 'runner' ? 3 : a.kind === 'brute' ? 4 : a.id % 3;
const zombieScale = a => ZS * (a.kind === 'brute' ? 1.5 : 1);
const SPANS = new Set(['bridge', 'drawbridge']);
const SETTLEMENT = new Set(['farm', 'house', 'granary']);
const WORLD = ZOMBIE_SIZE * TILE, N = ZOMBIE_SIZE * ZOMBIE_SIZE, TAU = Math.PI * 2;
const hash = (x, y, seed = 0) => {
  const a = Math.sin(x * 127.1 + y * 311.7 + seed * 19.9) * 43758.5453;
  return a - Math.floor(a);
};
const surface = () => { const c = document.createElement('canvas'); c.width = c.height = WORLD; return c; };
const circle = (c, x, y, r, color) => { c.fillStyle = color; c.beginPath(); c.arc(x, y, r, 0, TAU); c.fill(); };
const line = (c, x, y, a, b, color, width = 1) => {
  c.strokeStyle = color; c.lineWidth = width; c.beginPath(); c.moveTo(x, y); c.lineTo(a, b); c.stroke();
};
/** Visual growth stage of a heap of `height` bodies (0 scattered … 4 ramp). */
export const pileStage = (height,threshold=CONFIG.zombie.rampAt) => {
  const p = height / threshold;
  return p >= 1 ? 4 : p >= .7 ? 3 : p >= .45 ? 2 : p >= .2 ? 1 : 0;
};
/**
 * Half-wall masonry for one tile, in tile pixels, for a mask of joined sides
 * (1 north, 2 east, 4 south, 8 west): the walkable-over top, the stone faces
 * below its south edges and the outline of its open edges. Arms reach the tile
 * border exactly where a neighbour continues, so runs have no gaps. The
 * sixteen shapes are built once.
 */
const HALF = { a: 6, b: 14, face: 4 };
const halfShapes = [];
export function halfWallShape(mask) {
  if (halfShapes[mask]) return halfShapes[mask];
  const { a, b, face } = HALF, n = mask & 1, e = mask & 2, s = mask & 4, w = mask & 8;
  // A lone piece or a line's end still spans most of its tile.
  const flat = !n && !s, x0 = w ? 0 : flat ? 1 : a, x1 = e ? TILE : flat ? TILE - 1 : b;
  const upright = !e && !w && !flat, y0 = n ? 0 : upright ? 2 : a, y1 = s ? TILE : upright ? TILE - 5 : b;
  const top = [[x0, a, x1 - x0, b - a]], faces = [], edges = [];
  if (y0 < a) top.push([a, y0, b - a, a - y0]);
  if (y1 > b) top.push([a, b, b - a, y1 - b]);
  if (s) { if (x0 < a) faces.push([x0, b, a - x0, face]); if (x1 > b) faces.push([b, b, x1 - b, face]); }
  else if (y1 > b) { faces.push([a, y1, b - a, face]); }
  else faces.push([x0, b, x1 - x0, face]);
  // North, then south, then the sides: only where no masonry continues.
  if (n || y0 < a) { if (x0 < a) edges.push([x0, a, a, a]); if (x1 > b) edges.push([b, a, x1, a]); edges.push([a, y0, a, a], [b, y0, b, a]); if (!n) edges.push([a, y0, b, y0]); }
  else edges.push([x0, a, x1, a]);
  if (y1 > b) { edges.push([a, b, a, y1], [b, b, b, y1]); if (!s) edges.push([a, y1, b, y1]); }
  if (!w && flat) edges.push([x0, a, x0, b]); else if (!w) edges.push([a, a, a, b]);
  if (!e && flat) edges.push([x1, a, x1, b]); else if (!e) edges.push([b, a, b, b]);
  return halfShapes[mask] = { top, faces, edges, across: !!(e || w) || flat, along: !!(n || s) };
}
/** Sides where a half wall's masonry continues: other half walls, and the faces of tall walls, gates or the keep. */
export function halfWallMask(nav, x, y) {
  const joins = (px, py) => px >= 0 && py >= 0 && px < ZOMBIE_SIZE && py < ZOMBIE_SIZE && (nav.halfwalls[py * ZOMBIE_SIZE + px] || nav.tall[py * ZOMBIE_SIZE + px] || nav.roof[py * ZOMBIE_SIZE + px]);
  return (joins(x, y - 1) ? 1 : 0) | (joins(x + 1, y) ? 2 : 0) | (joins(x, y + 1) ? 4 : 0) | (joins(x - 1, y) ? 8 : 0);
}
const nodeX = n => ((n % N) % ZOMBIE_SIZE + .5) * TILE;
const nodeY = n => (Math.floor((n % N) / ZOMBIE_SIZE) + .5) * TILE;
const groundNeighbours = n => [n % ZOMBIE_SIZE ? n - 1 : -1, n % ZOMBIE_SIZE < ZOMBIE_SIZE - 1 ? n + 1 : -1, n - ZOMBIE_SIZE, n + ZOMBIE_SIZE].filter(t => t >= 0 && t < N);
// A display trace of an existing distance field, never a second path search.
const supplyTrace = (supply, store, starts) => {
  const valid = starts.filter(n => supply.walk[n] && Number.isFinite(store?.dist[n])).sort((a, b) => store.dist[a] - store.dist[b] || a - b);
  if (!valid.length) return null;
  const path = [valid[0]];
  while (store.dist[path.at(-1)] > 0) {
    const next = groundNeighbours(path.at(-1)).find(n => supply.walk[n] && store.dist[n] === store.dist[path.at(-1)] - 1);
    if (next === undefined) break; path.push(next);
  }
  return path;
};
const HEIGHT_PX = 4;
// Match the painted building signs without loading Three.js in Tactical.
const buildingColors = { apartment: '#c9a46a', supermarket: '#6fb36b', hardware: '#d9822b',
  warehouse: '#8a96a3', office: '#6c9cc9', refuge: '#e0d6b8' };
const buildingIcons = { apartment: '▦', supermarket: '▤', warehouse: '▰', office: '▥', refuge: '⌂' };

export function visibleCandidate(state, choice) {
  const z = state.zombie;
  return choice.inspected || choice.id === z.hq.candidateId ||
    z.sites.some(site => site.building === choice.id && siteDiscovered(state, site));
}
const ACCESS = { connected: '#8ff0c0', isolated: '#ffb35c', blocked: '#ff8a78' };
// Shared with selection hit tests, so figures remain selectable at every height.
export function unitPosition(stateOrGraph, unit, base = 0) {
  return {x:unitX(unit),y:unitY(stateOrGraph,unit,base)};
}
// Feet are the transform origin at every deck height and through a climb.
// Picking, hover and box selection use this same visible-body geometry.
export function soldierGeometry(stateOrGraph, unit) {
  const position=unitPosition(stateOrGraph,unit,2),x=position.x,y=position.y+5,s=SOLDIER_SCALE;
  const left=x-(unit.kind==='flamer'?7:5)*s,right=x+(unit.kind==='sniper'?10:unit.kind==='flamer'?8:8.5)*s;
  return {x,y,centerX:x,centerY:y-7.5*s,left,right,top:y-15*s,bottom:y,radius:Math.max(right-x,x-left,7.5*s)};
}
// A firing window on the keep as the Tactical view draws it (roof at ground
// level, the south face as a strip at its foot), and its rifle's muzzle.
const windowPoint=(k,p)=>({x:p.face==='west'?k.x*TILE+1:p.face==='east'?(k.x+k.w)*TILE-1:p.x*TILE,
  y:p.face==='north'?k.y*TILE+1:p.face==='south'?(k.y+k.h)*TILE-7.5:p.y*TILE-3});
const barrelTip=(k,p)=>{const g=windowPoint(k,p);return{x:g.x+p.nx*6,y:g.y+p.ny*5};};
const climbProgress=unit=>1-Math.max(0,unit.climb.remaining)/(unit.climb.total??CONFIG.zombie.climbSeconds);
const unitX=unit=>unit.climb?nodeX(unit.climb.from)+(nodeX(unit.climb.to)-nodeX(unit.climb.from))*climbProgress(unit):unit.x*TILE;
const unitY=(nav,unit,base=0)=>(unit.climb?nodeY(unit.climb.from)+(nodeY(unit.climb.to)-nodeY(unit.climb.from))*climbProgress(unit):unit.y*TILE)-base-surfaceHeight(nav,unit)*HEIGHT_PX;

function terrain() {
  const canvas = surface(), c = canvas.getContext('2d');
  for (let y = 0; y < ZOMBIE_SIZE; y++) for (let x = 0; x < ZOMBIE_SIZE; x++) {
    const px = x * TILE, py = y * TILE, n = hash(x, y), g = ZOMBIE_MAP.map[y][x];
    const v = Math.round(n * 10);
    c.fillStyle = `rgb(${76 + v},${88 + v},${62 + v})`; c.fillRect(px, py, TILE, TILE);
    for (let i = 0; i < 3; i++) {
      c.fillStyle = i === 0 ? '#a9af7950' : '#2e432f45';
      c.fillRect(px + hash(x, y, i + 1) * 18, py + hash(x, y, i + 5) * 18, 2.5, 1);
    }
    if (g === '#') {
      circle(c, px + 11, py + 13, 10, '#23312c70');
      c.fillStyle = '#696e63'; c.beginPath(); c.moveTo(px + 1, py + 14); c.lineTo(px + 5, py + 3);
      c.lineTo(px + 13, py + 1); c.lineTo(px + 19, py + 10); c.lineTo(px + 15, py + 18); c.closePath(); c.fill();
      line(c, px + 5, py + 4, px + 12, py + 2, '#a2a58a', 2);
      line(c, px + 10, py + 4, px + 14, py + 13, '#4b5149', 1.5);
    } else if (g === 'T') {
      circle(c, px + 12, py + 14, 10, '#1e302b80');
      circle(c, px + 9, py + 9, 9, '#2f4939'); circle(c, px + 6, py + 6, 5, '#456447');
      circle(c, px + 14, py + 9, 5, '#3a583e'); circle(c, px + 6, py + 4, 2, '#7d93604d');
    }
  }
  // Quiet survey grid: construction remains legible without dominating the plain.
  c.strokeStyle = '#d7d0a509'; c.lineWidth = 1; c.beginPath();
  for (let i = 0; i <= ZOMBIE_SIZE; i++) { c.moveTo(i * TILE, 0); c.lineTo(i * TILE, WORLD); c.moveTo(0, i * TILE); c.lineTo(WORLD, i * TILE); }
  c.stroke(); c.strokeStyle = '#b8a97d80'; c.lineWidth = 3; c.strokeRect(1.5, 1.5, WORLD - 3, WORLD - 3);
  return canvas;
}

/** Presentation reads only the frozen Zombie Siege observation contract. */
export class ZombieRenderer {
  constructor(canvas) {
    this.canvas = canvas; this.ground = terrain(); this.terrain = surface(); this.terrainKey = ''; this.sites = surface(); this.siteKey = ''; this.coverage = surface(); this.coverageSource = null;
    this.fog = document.createElement('canvas'); this.fog.width = this.fog.height = ZOMBIE_SIZE; this.fogKey = '';
    this.time = 0; this.cooldowns = new Map(); this.shots = [];
    this.piles = surface(); this.pileKey = '';
    this.heapCounts = new Float32Array(N); this.heapHeights = new Float32Array(N);
  }

  draw(state, ui, dt = 0) {
    if (!state.zombie) return;
    const view = this.canvas, c = view.getContext('2d'), z = state.zombie, cam = ui.camera;
    if (view.width !== VIEW.width || view.height !== VIEW.height) { view.width = VIEW.width; view.height = VIEW.height; }
    const survival = z.campaign === 'survival';
    this.time += dt;
    this.nav = graph(state); this.state=state; this.cutStairs=ui.cutStairs;
    this.visibleEnemies = visibleZombies(state);
    this.cacheTerrain(state); this.cacheSites(state); this.cacheFog(state);
    c.setTransform(1, 0, 0, 1, 0, 0); c.fillStyle = '#182723'; c.fillRect(0, 0, view.width, view.height);
    // The interface uses precisely the inverse of this transform for all hits.
    c.setTransform(cam.zoom, 0, 0, cam.zoom, -cam.x * cam.zoom, -cam.y * cam.zoom);
    c.imageSmoothingEnabled = true; c.drawImage(this.terrain, 0, 0); c.drawImage(this.sites, 0, 0);
    this.byTile = new Map(z.structures.map(s => [s.y * ZOMBIE_SIZE + s.x, s]));
    this.buildings = new Map();
    for (const s of z.structures) if (SETTLEMENT.has(s.type)) {
      if (!this.buildings.has(s.building)) this.buildings.set(s.building, []);
      this.buildings.get(s.building).push(s);
    }
    const chosen = z.structures.find(s => s.id === ui.selectedStructureId);
    this.selectedSpan = SPANS.has(chosen?.type) ? chosen.span : null;
    if (state.phase === 'live' && ui.coverageVisible && ui.coverageData) {
      this.cacheCoverage(ui.coverageData); c.drawImage(this.coverage, 0, 0);
    }
    // Layer order: masonry, heaps against it, the ground crowd, bridge decks
    // over that crowd, then everyone standing at battlement height.
    for (const s of z.structures) if (s.type === 'walkway') this.walkwayBase(c, s); else if (s.type === 'walkwaystairs') this.walkwayStair(c, s, ui); else if (!SPANS.has(s.type)) this.wall(c, s, ui);
    this.scorches(c, z, state);
    this.windowOpen = new Set(usablePositions(state).filter(Boolean).map(p => `${p.tile !== undefined ? p.tile % ZOMBIE_SIZE : Math.floor(p.x)},${p.face}`));
    if (survival) {
      for (const piece of z.standbySite.pieces) {
        this.byTile.set(piece.y * ZOMBIE_SIZE + piece.x, piece);
      }
      for (const piece of z.standbySite.pieces) this.salvageBuilding(c, piece, ui);
    } else {
      this.keep(c, z.keep);
      this.door(c, z.keep, state.phase);
    }
    this.economyOverlays(c, state, ui);
    this.clearance(c, state, ui);
    this.blueprints(c, state);
    const garrisonOverlay = ui.sideTab === 'garrison' || ui.coverageVisible;
    if (garrisonOverlay && state.phase === 'live' && ui.selectedIds?.size) this.roofSlots(c, z);
    this.drawPiles(c, state, ui);
    if (state.phase === 'live' && (!survival || z.hq.established)) this.entries(c, ui.observation?.entries ?? z.entries, ui.blockedEntries);
    if (garrisonOverlay) this.selectedRanges(c, state, ui);
    this.zombies(c, this.visibleEnemies, 0);
    for (const a of z.archers) if (a.hp > 0 && a.layer !== 1&&!a.climb) this.archer(c, a, ui.selectedIds?.has(a.id), ui.hoverUnitId === a.id);
    this.civilians(c, state, ui, 0);
    for (const s of z.structures) if (s.type === 'walkway') this.walkway(c, s, ui);
    for (const s of z.structures) if(SPANS.has(s.type)){c.save();c.translate(0,-Math.max(0,(this.nav.deckHeight[s.y*ZOMBIE_SIZE+s.x]||s.height||2)-2)*HEIGHT_PX);if(s.type==='bridge')this.bridge(c,s,ui);else this.drawbridge(c,s,ui);c.restore();}
    for (const landing of this.nav.landings ?? []) this.landing(c, {x:landing.anchor%ZOMBIE_SIZE,y:Math.floor(landing.anchor/ZOMBIE_SIZE),dir:landing.dir}, this.nav.deckHeight[landing.anchor]);
    if(state.phase==='live'&&ui.coverageVisible&&ui.coverageData?.deckCounts)this.deckCoverage(c,ui.coverageData);
    this.zombies(c, this.visibleEnemies, 1);
    this.civilians(c, state, ui, 1);
    for (const a of z.archers) if (a.hp > 0 && (a.layer === 1||a.climb)) this.archer(c, a, ui.selectedIds?.has(a.id), ui.hoverUnitId === a.id);
    if (!survival || z.hq.established) this.garrison(c, state, ui.keepSelected || ui.sideTab === 'garrison');
    if (!survival) this.keepFlag(c, state);
    if (garrisonOverlay) {
      this.fallbacks(c, state, ui);
      this.commandOverlay(c, ui);
    }
    this.fire(c, state);
    this.arrows(c, state);
    this.blasts(c, z, state);
    if (state.phase === 'live' && cam.zoom > VIEW.height / (ZOMBIE_SIZE * TILE)) this.strainMarks(c, z);
    const posts = usablePositions(state).filter(Boolean).length, manned = z.reserve.filter(a => a.hp > 0 && a.loophole !== undefined).length;
    if (!survival) this.keepLabels(c, z.keep, z.archers, this.visibleEnemies, state.phase === 'live', { manned, posts });
    if (!z.debug?.fogOff) { c.imageSmoothingEnabled = true; c.drawImage(this.fog, 0, 0, WORLD, WORLD); }
    if (survival) this.survivalMarkers(c, state, ui);
    else this.siteBadges(c, state, ui);
    if (ui.debug?.open) drawNavigation(c, this.nav, ui);
    if (ui.keepSelected) { c.strokeStyle = '#ffe4a0'; c.lineWidth = 2; c.strokeRect(z.keep.x * TILE - 2, z.keep.y * TILE - 4, z.keep.w * TILE + 4, z.keep.h * TILE + 5); }
    this.preview(c, ui);
    this.repairHighlight(c, ui);
    this.gestureFeedback(c, ui);
    this.chargeRadii(c, z, ui);
    if (garrisonOverlay) this.orderMarks(c, ui);
    if (ui.hover) {
      c.strokeStyle = '#f8edbf8a'; c.lineWidth = 1 / cam.zoom;
      c.strokeRect(ui.hover.x * TILE + .5, ui.hover.y * TILE + .5, TILE - 1, TILE - 1);
    }
    c.setTransform(1, 0, 0, 1, 0, 0);
    if (!survival || z.hq.established) this.entryArrows(c, state, ui);
    if (ui.box) {
      // Selection box in screen space.
      const b = ui.box, x = Math.min(b.x0, b.x1), y = Math.min(b.y0, b.y1), w = Math.abs(b.x1 - b.x0), h = Math.abs(b.y1 - b.y0);
      c.fillStyle = '#ffe4a01c'; c.fillRect(x, y, w, h);
      c.strokeStyle = '#ffe4a0d0'; c.lineWidth = 1; c.setLineDash([5, 3]); c.strokeRect(x + .5, y + .5, w, h); c.setLineDash([]);
    }
    if (ui.selectedIds?.size > 1) {
      const text = `${ui.selectedIds.size} SOLDIERS SELECTED`;
      c.font = '600 12px system-ui'; const w = c.measureText(text).width + 20;
      c.fillStyle = '#1b2b23e6'; c.fillRect(view.width - w - 14, 12, w, 24);
      this.label(c, text, view.width - w / 2 - 14, 28, '#ffe4a0', '600 12px system-ui');
    }
    if (state.phase === 'live' && state.zombie.pause?.has?.('manual')) {
      if (!ui.debug?.open) { c.fillStyle = '#17252260'; c.fillRect(0, 0, view.width, view.height); }
      this.label(c, 'PAUSED', view.width / 2, 42, '#f5e5b7', '600 20px system-ui');
    }
    if (state.phase === 'live' && ui.coverageVisible) this.legend(c);
    this.soldierTooltip(c, state, ui);
    if (ui.toast && ui.toast.until > performance.now()) {
      const x = Math.max(150, Math.min(view.width - 150, ((ui.toast.x + .5) * TILE - cam.x) * cam.zoom));
      const y = Math.max(45, Math.min(view.height - 30, ((ui.toast.y + .5) * TILE - cam.y) * cam.zoom - 30));
      c.font = '600 13px system-ui'; const w = c.measureText(ui.toast.text).width + 24;
      c.fillStyle = '#221e1bf2'; c.fillRect(x - w / 2, y - 18, w, 30);
      c.strokeStyle = '#da8c63'; c.strokeRect(x - w / 2, y - 18, w, 30);
      this.label(c, ui.toast.text, x, y + 2, '#ffd5ac', '600 13px system-ui');
    }
  }

  survivalMarkers(c, state, ui) {
    const z = state.zombie, cam = ui.camera;
    const counts = { survivors: 0, clues: 0, caches: 0, candidates: 0 };
    const inView = (x, y) => x >= cam.x && y >= cam.y &&
      x <= cam.x + VIEW.width / cam.zoom && y <= cam.y + VIEW.height / cam.zoom;
    const sign = (text, x, y, color) => {
      const font = 'bold 10px system-ui';
      c.font = font;
      const w = Math.ceil(c.measureText(text).width) + 10;
      c.fillStyle = '#152321ef';
      c.fillRect(x - w / 2, y - 10, w, 15);
      this.label(c, text, x, y + 1, color, font);
    };
    c.save();
    for (const site of [...z.sites, z.standbySite.site]) {
      const choice = z.candidates.find(a => a.id === site.building);
      if (choice ? !visibleCandidate(state, choice) : !siteDiscovered(state, site)) continue;
      const x = (site.x + site.w / 2) * TILE, y = (site.y + site.h / 2) * TILE;
      if (!inView(x, y)) continue;
      const color = buildingColors[site.use], home = site.building === z.hq.candidateId;
      if (choice) {
        counts.candidates++;
        c.strokeStyle = home ? '#f7d481' : color;
        c.lineWidth = home ? 2.5 : 1.5;
        c.strokeRect(site.x * TILE - 1, site.y * TILE - 4, site.w * TILE + 2, site.h * TILE + 4);
        circle(c, x - 20, y - 20, 9, '#182423');
        this.label(c, buildingIcons[site.use], x - 20, y - 15, color, 'bold 15px system-ui');
      }
      sign(useNames[site.use], x, y - 35, color);
      if (home) sign(z.hq.established ? 'HQ' : 'Refuge', x, y + 19, '#ffdd91');
    }
    for (const e of z.hq.entrances) {
      const x = (e.x + .5) * TILE, y = (e.y + .5) * TILE;
      circle(c, x, y, 6, '#172320');
      this.label(c, e.secured ? '✓' : '!', x, y + 4, e.secured ? '#96efb4' : '#ffd47b', 'bold 12px system-ui');
    }
    for (const cache of z.caches) {
      if (!cache.seen || !cache.amount) continue;
      const x = (cache.x + .5) * TILE, y = (cache.y + .5) * TILE;
      if (!inView(x, y)) continue;
      const color = cache.resource === 'food' ? '#acdc83' : '#f2ba68';
      c.fillStyle = '#182422';
      c.fillRect(x - 7, y - 6, 14, 12);
      c.strokeStyle = color;
      c.lineWidth = 1.5;
      c.strokeRect(x - 6, y - 5, 12, 10);
      line(c, x - 6, y - 1, x + 6, y - 1, color);
      c.fillStyle = color;
      c.fillRect(x - 1.5, y - 2, 3, 4);
      counts.caches++;
    }
    for (const group of z.survivors) {
      if (!['spotted', 'contacted', 'following'].includes(group.state)) continue;
      const x = group.x * TILE, y = group.y * TILE;
      if (!inView(x, y)) continue;
      const following = group.state === 'following';
      const color = following ? '#a8e8c1' : '#8de2f3';
      circle(c, x, y, 11, '#132725');
      circle(c, x - 3, y - 3, 3, color);
      circle(c, x + 4, y - 2, 2.5, color);
      c.fillStyle = color;
      c.fillRect(x - 7, y + 1, 8, 5);
      c.fillRect(x + 2, y + 2, 5, 4);
      const clue = group.clue === 'SOS' ? group.clue : group.clue.toUpperCase();
      sign(following ? `Following · ${group.size}` : `${clue} · ${group.size}`, x, y + 23, color);
      counts.survivors++;
      if (!following) counts.clues++;
    }
    const p = z.player, x = p.x * TILE, y = p.y * TILE;
    c.translate(x, y);
    c.rotate(p.yaw);
    circle(c, 0, 0, 12, '#112624');
    c.strokeStyle = '#f9edd3';
    c.lineWidth = 2;
    c.beginPath();
    c.arc(0, 0, 11, 0, TAU);
    c.stroke();
    c.fillStyle = '#f9edd3';
    c.beginPath();
    c.moveTo(0, -16);
    c.lineTo(7, 6);
    c.lineTo(0, 3);
    c.lineTo(-7, 6);
    c.closePath();
    c.fill();
    c.restore();
    ui.survivalMap = {
      counts, fortress: false,
      player: { x: p.x, y: p.y, tileX: Math.floor(p.x), tileY: Math.floor(p.y), layer: p.layer, yaw: p.yaw }
    };
  }

  cacheTerrain(state) {
    // Buildings change the ground under them (no road markings under crops).
    const occupied = new Set();
    for (const s of state.zombie.structures) if (['farm', 'house', 'granary'].includes(s.type)) occupied.add(s.y * ZOMBIE_SIZE + s.x);
    const z = state.zombie, key = `${z.terrainSeed}:${z.rubbleRevision}:${z.fog?.revision ?? -1}:${!!z.debug?.fogOff}:${occupied.size}:${[...occupied].reduce((a, t) => (a * 31 + t) | 0, 7)}`;
    if (this.terrainState === z && this.terrainKey === key) return;
    this.terrainState = z; this.terrainKey = key;
    const c = this.terrain.getContext('2d'); c.clearRect(0, 0, WORLD, WORLD); c.drawImage(this.ground, 0, 0);
    const rubbleAt = (x, y) => x >= 0 && y >= 0 && x < ZOMBIE_SIZE && y < ZOMBIE_SIZE && z.rubble?.[y * ZOMBIE_SIZE + x];
    const fertileAt = tile => !!z.fog?.explored[tile] && isFertile(state, tile % ZOMBIE_SIZE, Math.floor(tile / ZOMBIE_SIZE));
    // Fertile soil is part of the ground, underneath rubble and the fog veil.
    for (let tile = 0; tile < N; tile++) {
      if (!fertileAt(tile)) continue;
      const tx = tile % ZOMBIE_SIZE, ty = Math.floor(tile / ZOMBIE_SIZE), x = tx * TILE, y = ty * TILE;
      c.fillStyle = '#284b2580'; c.fillRect(x, y, TILE, TILE);
      if (hash(tx, ty, 31) < .28) {
        const sx = x + 4 + hash(tx, ty, 32) * 12, sy = y + 6 + hash(tx, ty, 33) * 10;
        line(c, sx, sy + 2, sx, sy - 2, '#99b975aa');
        line(c, sx, sy, sx - 2, sy - 2, '#99b975aa');
        line(c, sx, sy, sx + 2, sy - 3, '#99b975aa');
      }
    }
    // Urban maps (stage E): the street grid sits under everything else.
    if (z.roads) this.drawRoads(c, state, occupied);
    // Pass 1: dusty broken ground, so ruins read as a different surface from
    // cleared grass at any zoom. Tones vary per tile; nothing rises above units.
    for (let tile = 0; tile < (z.rubble?.length ?? 0); tile++) if (z.rubble[tile] && !z.wrecks?.[tile]) {
      const x = tile % ZOMBIE_SIZE * TILE, y = Math.floor(tile / ZOMBIE_SIZE) * TILE, tone = hash(tile, 9, 1);
      const dust = tone < .33 ? '#5b5749' : tone < .66 ? '#615c4d' : '#565345';
      if (z.roads?.[tile]) {
        // A buried street (2026-12-23): drifts of debris over a thin veil, so
        // the asphalt, a kerb or a marking still shows at the edges.
        c.globalAlpha = .5; c.fillStyle = dust; c.fillRect(x, y, TILE, TILE);
        c.globalAlpha = .92;
        for (let i = 0; i < 4; i++) { c.beginPath(); c.ellipse(x + 3 + hash(tile, i, 12) * 14, y + 3 + hash(tile, i, 13) * 14, 5 + hash(tile, i, 14) * 5, 4 + hash(tile, i, 15) * 4, hash(tile, i, 16) * 3, 0, TAU); c.fill(); }
        c.globalAlpha = 1;
      } else {
        c.globalAlpha = fertileAt(tile) ? .62 : 1;
        c.fillStyle = dust; c.fillRect(x, y, TILE, TILE);
        c.globalAlpha = 1;
      }
      for (let i = 0; i < 5; i++) { c.fillStyle = i % 2 ? '#6c6655' : '#4c4a3e'; c.fillRect(x + hash(tile, i, 5) * 17, y + hash(tile, i, 6) * 17, 2 + hash(tile, i, 7) * 2, 2); }
    }
    // Pass 2: a soft shadowed lip where ruins meet cleared ground; on an open
    // street, scattered spill from the drift beside it.
    for (let tile = 0; tile < (z.rubble?.length ?? 0); tile++) if (z.roads?.[tile] && !z.rubble[tile]) {
      const tx = tile % ZOMBIE_SIZE, ty = Math.floor(tile / ZOMBIE_SIZE), x = tx * TILE, y = ty * TILE;
      if (this.reclaimDepths(state)[tile] > 0) continue;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) if (rubbleAt(tx + dx, ty + dy)) {
        for (let i = 0; i < 3; i++) {
          const along = 2 + hash(tile, i + dx * 3 + dy * 7, 17) * 16, into = hash(tile, i, 18) * 6;
          const px = dx ? (dx > 0 ? x + TILE - into : x + into) : x + along, py = dy ? (dy > 0 ? y + TILE - into : y + into) : y + along;
          c.fillStyle = i % 2 ? '#6a6553c0' : '#57534590'; c.fillRect(px - 1.5, py - 1, 2.5 + hash(tile, i, 19) * 2, 2);
        }
      }
    }
    for (let tile = 0; tile < (z.rubble?.length ?? 0); tile++) if (z.rubble[tile] && !z.wrecks?.[tile]) {
      const tx = tile % ZOMBIE_SIZE, ty = Math.floor(tile / ZOMBIE_SIZE), x = tx * TILE, y = ty * TILE;
      if (z.roads?.[tile]) continue;
      c.fillStyle = '#2f2e2655';
      if (!rubbleAt(tx, ty - 1) && ty > 0) c.fillRect(x, y, TILE, 2);
      if (!rubbleAt(tx, ty + 1) && ty < ZOMBIE_SIZE - 1) c.fillRect(x, y + TILE - 2, TILE, 2);
      if (!rubbleAt(tx - 1, ty) && tx > 0) c.fillRect(x, y, 2, TILE);
      if (!rubbleAt(tx + 1, ty) && tx < ZOMBIE_SIZE - 1) c.fillRect(x + TILE - 2, y, 2, TILE);
    }
    // Pass 3: debris (brick piles, slabs, wall stubs, girders) over the dust.
    for (let tile = 0; tile < (z.rubble?.length ?? 0); tile++) if (z.rubble[tile] && !z.wrecks?.[tile]) {
      // About a third of the ruins are bare dust, which breaks up the tiling.
      if (hash(tile, 3, 11) < .32) continue;
      const x = tile % ZOMBIE_SIZE * TILE, y = Math.floor(tile / ZOMBIE_SIZE) * TILE, variant = rubbleVariant(state, tile);
      c.fillStyle = '#3e3d3350'; c.beginPath(); c.ellipse(x + 10, y + 12, 8, 5, 0, 0, TAU); c.fill();
      if (z.roads?.[tile] && hash(tile, 4, 20) < .5) {
        // Street debris: tilted asphalt slabs, a twisted rail, broken glass.
        c.fillStyle = '#2f3233'; c.save(); c.translate(x + 6 + hash(tile, 1, 21) * 8, y + 6 + hash(tile, 2, 21) * 8); c.rotate(hash(tile, 3, 21) * 3);
        c.fillRect(-4, -2.5, 8, 5); c.fillStyle = '#45494a'; c.fillRect(-4, -2.5, 8, 1.5); c.restore();
        if (hash(tile, 5, 22) < .5) line(c, x + 3, y + 14, x + 9, y + 11 + hash(tile, 6, 22) * 4, '#6c5a48', 1.2);
        for (let i = 0; i < 3; i++) { c.fillStyle = '#b9c8c470'; c.fillRect(x + 2 + hash(tile, i, 23) * 15, y + 2 + hash(tile, i, 24) * 15, 1, 1); }
        continue;
      }
      if (variant === 0) {
        for (let i = 0; i < 7; i++) { c.fillStyle = i % 2 ? '#948d78' : '#7d7766'; c.fillRect(x + 2 + hash(tile, i, 2) * 12, y + 4 + hash(tile, i, 3) * 10, 4, 2.5); }
      } else if (variant === 1) {
        for (let i = 0; i < 6; i++) { c.fillStyle = i % 2 ? '#91664c' : '#7f6650'; c.fillRect(x + 3 + (i % 3) * 4, y + 5 + Math.floor(i / 3) * 5 + hash(tile, i) * 2, 3, 2); }
        line(c, x + 4, y + 15, x + 15, y + 13, '#a39a80', 1);
      } else if (variant === 2) {
        line(c, x + 4, y + 15, x + 4, y + 5, '#8e8a76', 3); line(c, x + 4, y + 15, x + 15, y + 15, '#8e8a76', 3);
        line(c, x + 6, y + 14, x + 13, y + 8, '#3f4038', 2); c.fillStyle = '#a3967a'; c.fillRect(x + 12, y + 5, 4, 3);
      } else {
        line(c, x + 2, y + 6, x + 17, y + 14, '#8f8b77', 2); line(c, x + 4, y + 14, x + 15, y + 5, '#3e4038', 2);
        c.fillStyle = '#9b7f5f'; c.fillRect(x + 6, y + 9, 6, 4); c.fillStyle = '#33362f'; c.fillRect(x + 14, y + 14, 3, 2);
      }
    }
    if (z.roads) { this.drawWrecks(c, z); this.drawProps(c, state); }
  }

  // Road layer codes from src/sim/zombie/urban.js: 1 sidewalk, 2 east-west
  // lane, 3 north-south lane, 4 junction, 5/6 crosswalks. What lies under the
  // rubble (DESIGN_DECISIONS 2026-12-23): cracked asphalt with broken
  // markings, damaged paving, bare foundations where buildings stood, and in
  // the starting settlement dug-up soil and gravel where streets once ran.
  drawRoads(c, state, occupied) {
    const z = state.zombie, road = (x, y) => x < 0 || y < 0 || x >= ZOMBIE_SIZE || y >= ZOMBIE_SIZE ? 0 : z.roads[y * ZOMBIE_SIZE + x];
    const depthAt = this.reclaimDepths(state);
    for (let tile = 0; tile < N; tile++) {
      const code = z.roads[tile], tx = tile % ZOMBIE_SIZE, ty = Math.floor(tile / ZOMBIE_SIZE), x = tx * TILE, y = ty * TILE, tone = hash(tx, ty, 41);
      const depth = depthAt[tile];
      // Reclaimed ground: survivors broke up the pavement for building and farming.
      if (depth > 0 || occupied.has(tile)) {
        if (!code && depth > 0) {
          c.globalAlpha = Math.min(.7, .25 + depth * .5);
          c.fillStyle = tone < .5 ? '#5a4c3b' : '#544737'; c.fillRect(x, y, TILE, TILE); c.globalAlpha = 1;
          if (hash(tx, ty, 61) < .3) line(c, x + 3, y + 5 + hash(tx, ty, 62) * 10, x + 17, y + 5 + hash(tx, ty, 63) * 10, '#463a2c90', 1);
          continue;
        }
        if (!code) continue;
        c.fillStyle = tone < .33 ? '#5d4f3d' : tone < .66 ? '#615241' : '#58493a'; c.fillRect(x, y, TILE, TILE);
        for (let i = 0; i < 6; i++) { c.fillStyle = i % 2 ? '#8a8270' : '#6f6858'; c.fillRect(x + hash(tile, i, 64) * 18, y + hash(tile, i, 65) * 18, 1.5, 1.5); }
        if (code > 1 && depth < .5 && !occupied.has(tile) && hash(tx, ty, 66) < .55) {
          // A remnant of asphalt near the settlement's edge.
          c.fillStyle = '#383b3c'; c.beginPath();
          const ax = x + 2 + hash(tx, ty, 67) * 6, ay = y + 2 + hash(tx, ty, 68) * 6;
          c.moveTo(ax, ay); c.lineTo(ax + 7 + hash(tx, ty, 69) * 5, ay + 1); c.lineTo(ax + 9, ay + 8 + hash(tx, ty, 70) * 3); c.lineTo(ax + 1, ay + 7); c.closePath(); c.fill();
        } else if (code === 1 && depth < .5 && hash(tx, ty, 71) < .4) { c.fillStyle = '#6f716a'; c.fillRect(x + 3, y + 4, 6, 5); c.fillRect(x + 11, y + 11, 5, 4); }
        continue;
      }
      if (!code) {
        // A cleared former building: its foundation slab, cracked, with rebar stubs.
        if (!z.rubble[tile] && surfaceAt(state, tile) === 'footprint') {
          c.fillStyle = tone < .5 ? '#5f5e56' : '#5a5951'; c.fillRect(x, y, TILE, TILE);
          c.fillStyle = '#4b4a4470'; if (tx % 3 === 0) c.fillRect(x, y, 1, TILE); if (ty % 3 === 0) c.fillRect(x, y, TILE, 1);
          if (hash(tx, ty, 72) < .35) line(c, x + 4, y + 3 + hash(tx, ty, 73) * 12, x + 15, y + 6 + hash(tx, ty, 74) * 10, '#3d3c37', 1);
          if (hash(tx, ty, 75) < .15) { line(c, x + 6, y + 6, x + 7, y + 3, '#6b4a33', 1.5); line(c, x + 9, y + 6, x + 10, y + 2, '#6b4a33', 1.5); }
        }
        continue;
      }
      if (code === 1) {
        c.fillStyle = tone < .5 ? '#5d5f58' : '#595b54'; c.fillRect(x, y, TILE, TILE);
        c.fillStyle = '#4a4c4670'; c.fillRect(x + 9, y, 1, TILE); c.fillRect(x, y + 9, TILE, 1);
        // Heaved and missing slabs.
        if (hash(tx, ty, 76) < .25) { c.fillStyle = '#4d4a40'; c.fillRect(x + (hash(tx, ty, 77) < .5 ? 0 : 10), y + (hash(tx, ty, 78) < .5 ? 0 : 10), 9, 9); }
        // The kerb: a pale edge where the sidewalk meets the carriageway, chipped.
        c.fillStyle = '#7a7b72';
        const kerb = (kx, ky, kw, kh) => { if (hash(kx, ky, 79) > .12) c.fillRect(kx, ky, kw, kh); };
        if (road(tx, ty - 1) > 1) kerb(x, y, TILE, 2);
        if (road(tx, ty + 1) > 1) kerb(x, y + TILE - 2, TILE, 2);
        if (road(tx - 1, ty) > 1) kerb(x, y, 2, TILE);
        if (road(tx + 1, ty) > 1) kerb(x + TILE - 2, y, 2, TILE);
        continue;
      }
      c.fillStyle = tone < .33 ? '#36393a' : tone < .66 ? '#393c3c' : '#333637'; c.fillRect(x, y, TILE, TILE);
      if (hash(tx, ty, 42) < .45) { const cx = x + 3 + hash(tx, ty, 43) * 12, cy = y + 3 + hash(tx, ty, 44) * 12; line(c, cx, cy, cx + 5, cy + 3, '#26292a', 1); line(c, cx + 5, cy + 3, cx + 7, cy + 8, '#26292a', 1); }
      if (hash(tx, ty, 80) < .12) { c.fillStyle = '#2a2b29'; c.beginPath(); c.ellipse(x + 10, y + 10, 4 + hash(tx, ty, 81) * 3, 3, hash(tx, ty, 82) * 3, 0, TAU); c.fill(); }
      // Faded, broken markings: some dashes are simply gone.
      const faded = hash(tx, ty, 83) < .35;
      if (!faded && code === 2 && road(tx, ty + 1) === 2 && tx % 2 === 0) { c.fillStyle = '#c8b46a70'; c.fillRect(x + 3, y + TILE - 1, 12 - hash(tx, ty, 84) * 6, 2); }
      if (!faded && code === 3 && road(tx + 1, ty) === 3 && ty % 2 === 0) { c.fillStyle = '#c8b46a70'; c.fillRect(x + TILE - 1, y + 3, 2, 12 - hash(tx, ty, 84) * 6); }
      if (code === 5) for (let i = 0; i < 4; i++) if (hash(tx + i, ty, 85) > .3) { c.fillStyle = '#b9b8ad66'; c.fillRect(x + 1 + i * 5, y + 3, 3, 14); }
      if (code === 6) for (let i = 0; i < 4; i++) if (hash(tx, ty + i, 85) > .3) { c.fillStyle = '#b9b8ad66'; c.fillRect(x + 3, y + 1 + i * 5, 14, 3); }
    }
  }

  reclaimDepths(state) {
    const z = state.zombie;
    if (this.reclaimSeed === z.terrainSeed && this.reclaimState === z) return this.reclaimCache;
    const depths = new Float32Array(N);
    if (z.roads) for (let tile = 0; tile < N; tile++) depths[tile] = reclaimedDepth(state, tile % ZOMBIE_SIZE, Math.floor(tile / ZOMBIE_SIZE));
    this.reclaimSeed = z.terrainSeed; this.reclaimState = z; this.reclaimCache = depths;
    return depths;
  }

  // Wrecks: each tile draws its own part, so a half-cleared bus reads as one.
  // Condition comes from the vehicle's head tile: intact-but-dead, burned out,
  // overturned, or half buried by a neighbouring collapse.
  drawWrecks(c, z) {
    const colors = { car: [['#6e4535', '#4d3027'], ['#5b6168', '#3f444a'], ['#6b6648', '#4a4632'], ['#3f4f5a', '#2c3840']], van: [['#666a6c', '#474b4d'], ['#76705e', '#514c3f']],
      truck: [['#56603f', '#3c4430'], ['#6a4a35', '#4a3326']], bus: [['#86733a', '#5d5129']], container: [['#4a5c6b', '#36444f'], ['#6b4637', '#4a3026'], ['#4f6146', '#374432']] };
    const lengths = { car: 1, van: 1, truck: 2, bus: 3, container: 2 };
    for (let tile = 0; tile < N; tile++) {
      const value = z.wrecks[tile];
      if (!value || !z.rubble[tile]) continue;
      const kind = ['car', 'van', 'truck', 'bus', 'container'][(value & 7) - 1], dir = value >> 3 & 1, part = value >> 4, last = part === lengths[kind] - 1;
      const tx = tile % ZOMBIE_SIZE, ty = Math.floor(tile / ZOMBIE_SIZE), hx = tx - part * (1 - dir), hy = ty - part * dir;
      const junction = z.roads?.[tile] === 4, roll = hash(hx, hy, 86), burned = roll < .28, overturned = !burned && lengths[kind] === 1 && roll > .9;
      const palette = colors[kind][Math.floor(hash(hx, hy, 87) * colors[kind].length)];
      const [body, shade] = burned ? ['#3b3430', '#24201d'] : palette;
      c.save(); c.translate(tx * TILE + TILE / 2, ty * TILE + TILE / 2); if (dir) c.rotate(Math.PI / 2);
      c.rotate((hash(hx, hy, 45) - .5) * (junction ? 1.1 : .14));
      const head = part === 0 ? 2 : 0, tail = last ? 2 : 0, w = kind === 'car' ? 9 : 12;
      c.fillStyle = '#1f211f66'; c.fillRect(-10 + head, -w / 2 + 1.5, 20 - head - tail + 1, w);
      c.fillStyle = shade; c.fillRect(-10 + head, -w / 2, 20 - head - tail, w);
      c.fillStyle = body; c.fillRect(-10 + head + 1, -w / 2 + 1, 18 - head - tail, w - 3);
      if (overturned) {
        // Wheels up: the dark underside and four tyres.
        c.fillStyle = '#2a2826'; c.fillRect(-7, -w / 2 + 2, 14, w - 5);
        for (const [wx, wy] of [[-6, -w / 2], [5, -w / 2], [-6, w / 2 - 3], [5, w / 2 - 3]]) { c.fillStyle = '#151515'; c.fillRect(wx, wy, 3, 3); }
      } else if (kind === 'container') for (let i = -8; i < 9; i += 3) line(c, i, -w / 2 + 1, i, w / 2 - 2, shade, 1);
      else if (kind === 'bus') for (let i = -7; i < 8; i += 4) { c.fillStyle = '#1e2326'; c.fillRect(i, -w / 2 + 1, 2.5, 2); c.fillRect(i, w / 2 - 3, 2.5, 2); }
      else if (part === 0) { c.fillStyle = burned ? '#141414' : '#1e2326'; c.fillRect(-6, -w / 2 + 1.5, 4, w - 4); c.fillRect(3, -w / 2 + 1.5, 3, w - 4); }
      // Rust and scorch: no two wrecks alike.
      c.fillStyle = burned ? '#1a1715a0' : '#2a201b80'; c.beginPath(); c.ellipse(-3 + hash(tx, ty, 46) * 6, 0, 3 + hash(tx, ty, 47) * 3, w / 3, 0, 0, TAU); c.fill();
      if (burned) { c.fillStyle = '#7a3f2470'; c.fillRect(-8 + hash(tx, ty, 88) * 10, -w / 2 + 1, 4, 2); }
      c.restore();
      // Half buried by the collapse beside it.
      if (hash(hx, hy, 89) < .3) {
        const x = tx * TILE, y = ty * TILE;
        c.fillStyle = '#5e5a4bcc'; c.beginPath(); c.ellipse(x + (dir ? 10 : 4), y + (dir ? 4 : 10), 7, 5, 0, 0, TAU); c.fill();
        for (let i = 0; i < 4; i++) { c.fillStyle = i % 2 ? '#8b846f' : '#6f6a58'; c.fillRect(x + 1 + hash(tile, i, 90) * 9, y + 1 + hash(tile, i, 91) * 9, 3, 2); }
      }
    }
  }

  // Props are render-only (DESIGN_DECISIONS 2026-12-21, E; 2026-12-23):
  // derived from tile and seed, never saved, no collision. Dead traffic
  // lights stand, lean or lie at junction corners; streetlights line the
  // sidewalks; small street furniture hides under rubble, tall poles do not.
  drawProps(c, state) {
    const z = state.zombie, density = CONFIG.zombie.urban.propDensity, seed = z.terrainSeed ?? 0, depthAt = this.reclaimDepths(state);
    const road = (x, y) => x < 0 || y < 0 || x >= ZOMBIE_SIZE || y >= ZOMBIE_SIZE ? -1 : z.roads[y * ZOMBIE_SIZE + x];
    const pole = (x, y, angle, length, color, head) => {
      const ex = x + Math.cos(angle) * length, ey = y + Math.sin(angle) * length;
      c.strokeStyle = '#11131266'; c.lineWidth = 2.5; c.beginPath(); c.moveTo(x + 1, y + 1); c.lineTo(ex + 1, ey + 1); c.stroke();
      line(c, x, y, ex, ey, color, 2.6); head(ex, ey, angle);
    };
    for (let tile = 0; tile < N; tile++) {
      const code = z.roads[tile], tx = tile % ZOMBIE_SIZE, ty = Math.floor(tile / ZOMBIE_SIZE), x = tx * TILE, y = ty * TILE;
      if (depthAt[tile] > 0) continue; // the settlement has taken its street furniture
      const roll = hash(tx + seed % 997, ty, 51), buried = !!z.rubble[tile];
      if (code === 1) {
        // A junction corner: the junction lies diagonally from this sidewalk tile.
        const corner = [[1, 1], [-1, 1], [1, -1], [-1, -1]].find(([dx, dy]) => road(tx + dx, ty + dy) === 4);
        if (corner && roll < .6) {
          const state3 = hash(tx, ty, 92), [dx, dy] = corner;
          const angle = state3 < .45 ? -Math.PI / 2 : state3 < .75 ? -Math.PI / 2 + (hash(tx, ty, 93) < .5 ? .5 : -.5) : Math.atan2(dy, dx) + (hash(tx, ty, 94) - .5) * .6;
          const length = state3 < .75 ? 13 : 22;
          pole(x + 10, y + 10, angle, length, '#2f3331', (ex, ey) => {
            c.fillStyle = '#151715'; c.fillRect(ex - 4, ey - 7, 8, 14); c.fillStyle = '#2b2f2b'; c.fillRect(ex - 3, ey - 6, 6, 12);
            for (let i = 0; i < 3; i++) circle(c, ex, ey - 4 + i * 4, 1.6, ['#5a2a24', '#5a4e24', '#24452f'][i]);
          });
          continue;
        }
        if ((tx + ty) % 4 === 0 && hash(tx, ty, 95) < .55) {
          const s3 = hash(tx, ty, 96), angle = s3 < .55 ? -Math.PI / 2 : s3 < .8 ? -Math.PI / 2 + .45 : hash(tx, ty, 97) * TAU;
          pole(x + 4, y + 16, angle, s3 < .8 ? 14 : 22, '#2c2f2f', (ex, ey) => { c.fillStyle = '#1d201e'; c.fillRect(ex - 3, ey - 2, 6, 4); c.fillStyle = '#9b977a'; c.fillRect(ex - 2, ey - 1, 4, 2); });
          continue;
        }
        if (buried || roll >= density) continue;
        const pick = hash(tx, ty + seed % 991, 52);
        if (pick < .18) { c.fillStyle = '#7b3b31'; c.fillRect(x + 7, y + 8, 5, 6); c.fillStyle = '#5a2a23'; c.fillRect(x + 6, y + 9, 7, 2); }
        else if (pick < .42) { line(c, x + 10, y + 16, x + 10 + (hash(tx, ty, 98) - .5) * 6, y + 6, '#3b3e3c', 1.5); c.fillStyle = '#6f7a6c'; c.fillRect(x + 6, y + 3, 9, 5); }
        else if (pick < .62) { c.fillStyle = '#5c4b3a'; c.fillRect(x + 3, y + 9, 13, 3); c.fillStyle = '#3d342a'; c.fillRect(x + 4, y + 12, 2, 3); if (hash(tx, ty, 99) < .5) c.fillRect(x + 13, y + 12, 2, 3); }
        else if (pick < .8) { c.fillStyle = '#3f4743'; c.fillRect(x + 7, y + 7, 6, 8); c.fillStyle = '#2d3330'; c.fillRect(x + 6, y + 6, 8, 2); }
        else { for (let i = 0; i < 4; i++) line(c, x + 2 + i * 5, y + 14, x + 4 + i * 5, y + 6 + hash(tx + i, ty, 100) * 4, '#4c4c44', 1); line(c, x + 1, y + 9, x + 19, y + 11, '#4c4c44', 1); }
      } else if (code >= 2 && code <= 3 && !buried && roll < .025) {
        // A broken traffic barrier across a lane.
        c.save(); c.translate(x + 10, y + 10); c.rotate((code === 3 ? Math.PI / 2 : 0) + (hash(tx, ty, 101) - .5) * .5);
        for (let i = 0; i < 4; i++) { c.fillStyle = i % 2 ? '#c9c1a8' : '#9a4a36'; c.fillRect(-8 + i * 4, -1.5, 4, 3); }
        c.restore();
      } else if (!code && !buried && roll < density * .6) {
        if (hash(tx, ty, 53) < .55) {
          // A dead tree: bare branches over the lot.
          line(c, x + 10, y + 17, x + 10, y + 7, '#3a3026', 2); line(c, x + 10, y + 10, x + 5, y + 5, '#3a3026', 1.5);
          line(c, x + 10, y + 9, x + 15, y + 4, '#3a3026', 1.5); line(c, x + 7, y + 7, x + 6, y + 3, '#3a3026', 1);
        } else { for (let i = 0; i < 3; i++) line(c, x + 2 + i * 7, y + 6 + (i === 1 ? 3 : 0), x + 2 + i * 7, y + 15, '#4b4339', 1.5); line(c, x + 1, y + 8, x + 12, y + 9, '#4b4339', 1); line(c, x + 1, y + 12, x + 19, y + 12, '#4b4339', 1); }
      }
      // Weeds push through the debris.
      if (buried && hash(tx, ty, 102) < .16) for (let i = 0; i < 3; i++) {
        const wx = x + 3 + hash(tx, ty, 103 + i) * 14, wy = y + 5 + hash(tx, ty, 106 + i) * 12;
        line(c, wx, wy, wx - 1.5, wy - 3, '#5f6f3c', 1); line(c, wx, wy, wx + 1.5, wy - 3, '#6f7f45', 1);
      }
    }
  }

  cacheSites(state) {
    const z = state.zombie, sites = (z.sites ?? []).filter(site => siteDiscovered(state, site));
    const key = `${z.terrainSeed}:${sites.map(s => `${s.id}:${s.variant}:${s.x}:${s.y}`).join('|')}`;
    if (this.siteState === z && this.siteKey === key) return;
    this.siteState = z; this.siteKey = key;
    const c = this.sites.getContext('2d'); c.clearRect(0, 0, WORLD, WORLD);
    for (const site of sites) {
      const x = site.x * TILE, y = site.y * TILE, w = site.w * TILE, h = site.h * TILE;
      c.fillStyle = '#555343'; c.fillRect(x + 2, y + 3, w - 4, h - 5);
      c.strokeStyle = '#999077'; c.lineWidth = 1; c.setLineDash([4, 4]); c.strokeRect(x + 1, y + 1, w - 2, h - 2); c.setLineDash([]);
      if (site.variant === 'scrapyard') {
        for (let i = 0; i < 2; i++) {
          const px = x + 8 + i * 24, py = y + 12 + i * 13;
          c.fillStyle = i ? '#797461' : '#786657'; c.fillRect(px, py, 18, 10); c.fillStyle = '#3a443d'; c.fillRect(px + 5, py + 1, 8, 4);
          for (const dx of [3, 14]) { circle(c, px + dx, py + 10, 2.3, '#323a33'); }
        }
        for (let i = 0; i < 8; i++) line(c, x + 6 + i * 5, y + 44 + i % 3 * 3, x + 14 + i * 4, y + 39 + i % 4 * 3, '#9a8870', 2);
      } else if (site.variant === 'depot') {
        for (let i = 0; i < 3; i++) { c.fillStyle = ['#7e7359', '#69736a', '#82755e'][i]; c.fillRect(x + 7 + i * 16, y + 9 + i % 2 * 9, 13, 31); for (let j = 0; j < 4; j++) line(c, x + 9 + i * 16, y + 14 + i % 2 * 9 + j * 6, x + 18 + i * 16, y + 14 + i % 2 * 9 + j * 6, '#a09575', 1); }
        c.fillStyle = '#a18a62'; c.fillRect(x + 9, y + 44, 10, 9); c.strokeStyle = '#5e523c'; c.strokeRect(x + 9, y + 44, 10, 9);
      } else if (site.variant === 'factory') {
        c.fillStyle = '#867c65'; c.fillRect(x + 10, y + 8, 10, 28); c.fillStyle = '#4a4c3f'; c.fillRect(x + 11, y + 7, 8, 4);
        for (let i = 0; i < 5; i++) line(c, x + 10, y + 13 + i * 5, x + 20, y + 13 + i * 5, '#625f4e');
        line(c, x + 27, y + 15, x + 49, y + 47, '#96937d', 4); line(c, x + 27, y + 47, x + 49, y + 24, '#747b6d', 4); line(c, x + 7, y + 48, x + 52, y + 48, '#6c6b58', 3);
      } else {
        c.fillStyle = '#8d8369'; c.beginPath(); c.moveTo(x + 6, y + 15); c.lineTo(x + 30, y + 8); c.lineTo(x + 48, y + 24); c.lineTo(x + 39, y + 31); c.lineTo(x + 52, y + 45); c.lineTo(x + 9, y + 49); c.closePath(); c.fill();
        for (let i = 0; i < 5; i++) line(c, x + 12 + i * 7, y + 19, x + 16 + i * 6, y + 44, '#625f50', 2);
        line(c, x + 27, y + 10, x + 39, y + 31, '#b0a17e', 2);
      }
    }
  }

  cacheFog(state) {
    const z = state.zombie, key = `${z.fog?.revision ?? -1}:${!!z.debug?.fogOff}`;
    this.canvas.dataset.fogEnabled = String(!z.debug?.fogOff);
    this.canvas.dataset.fogRevision = String(z.fog?.revision ?? -1);
    if (this.fogState === z.fog && this.fogKey === key) return;
    this.fogState = z.fog; this.fogKey = key;
    const c = this.fog.getContext('2d'), pixels = c.createImageData(ZOMBIE_SIZE, ZOMBIE_SIZE);
    for (let tile = 0; tile < N; tile++) {
      const v = visibility(state, tile % ZOMBIE_SIZE, Math.floor(tile / ZOMBIE_SIZE)), i = tile * 4;
      pixels.data[i] = v === 1 ? 34 : 10; pixels.data[i + 1] = v === 1 ? 40 : 15; pixels.data[i + 2] = v === 1 ? 44 : 16; pixels.data[i + 3] = v === 2 ? 0 : v === 1 ? 120 : 172;
    }
    c.putImageData(pixels, 0, 0);
  }

  siteBadges(c, state, ui) {
    for (const site of state.zombie.sites ?? []) if (siteDiscovered(state, site)) {
      const workers = state.zombie.civilians.filter(p => p.alive !== false && p.job === 'salvage' && p.site === site.id);
      const supplied = ui.economy?.siteStatuses?.get?.(site.id) ?? ui.siteStatuses?.get?.(site.id) ?? ui.siteStatuses?.[site.id];
      const status = supplied ?? (site.reserve <= 0 ? 'Exhausted' : workers.some(p => p.work?.warned) ? 'Unreachable' : workers.some(p => ['retreating', 'sheltered'].includes(p.work?.state)) ? 'Unsafe' : workers.length ? 'Working' : 'Idle');
      const x = (site.x + site.w / 2) * TILE, y = (site.y + site.h) * TILE + 11;
      const text = `${workers.length}/${site.slots} · ${Math.ceil(site.reserve)} · ${status}`;
      c.font = '600 9px system-ui'; const w = c.measureText(text).width + 8;
      c.fillStyle = '#18271ee8'; c.fillRect(x - w / 2, y - 10, w, 14); this.label(c, text, x, y, status === 'Unsafe' || status === 'Unreachable' ? '#efbb86' : '#dddbb4', '600 9px system-ui');
      if (ui.selectedSiteId === site.id) { c.strokeStyle = '#ffce70'; c.lineWidth = 2; c.strokeRect(site.x * TILE, site.y * TILE, site.w * TILE, site.h * TILE); }
    }
  }

  // Planned construction (DESIGN_DECISIONS 2026-12-21, D): a dashed blue
  // footprint, amber while waiting on danger or clearance, with a progress
  // bar under its first tile. Blueprints are walkable and draw nothing solid.
  blueprints(c, state) {
    const list = state.zombie.blueprints ?? [];
    if (!list.length) return;
    c.save();
    for (const bp of list) {
      if (bp.kind === 'keep') { this.keepScaffold(c, state.zombie.keep, bp); continue; }
      const stalled = /Interrupted|Waiting for (safe|footprint)/.test(bp.status);
      const stroke = stalled ? '#f0b45a' : bp.priority ? '#9fe3ff' : '#7fb6e8';
      for (const p of bp.tiles) {
        const x = p.x * TILE, y = p.y * TILE;
        c.fillStyle = stalled ? '#f0b45a1c' : '#7fb6e822'; c.fillRect(x + 1, y + 1, 18, 18);
        c.strokeStyle = stroke; c.lineWidth = bp.priority ? 1.8 : 1.2; c.setLineDash([4, 3]); c.strokeRect(x + 1.5, y + 1.5, 17, 17); c.setLineDash([]);
      }
      const { x, y } = bp.tiles[0], px = x * TILE, py = y * TILE;
      c.fillStyle = '#1d2a33'; c.fillRect(px + 3, py + 15, 14, 3);
      c.fillStyle = stroke; c.fillRect(px + 3, py + 15, 14 * bp.progress, 3);
    }
    c.restore();
  }

  // A keep upgrade under construction (DESIGN_DECISIONS 2026-12-23): timber
  // scaffolding around the walls and a progress bar; nothing covers the roof.
  keepScaffold(c, k, bp) {
    const x = k.x * TILE, y = k.y * TILE, w = k.w * TILE, h = k.h * TILE, pad = 7;
    const stalled = !/^Building/.test(bp.status), wood = stalled ? '#9b7a4f' : '#c39a5c';
    c.save();
    c.strokeStyle = wood; c.lineWidth = 1.5;
    for (let i = 0; i <= 6; i++) {
      const px = x - pad + (w + 2 * pad) * i / 6;
      line(c, px, y - pad, px, y - pad + 5, wood, 2); line(c, px, y + h + pad - 6, px, y + h + pad - 1, wood, 2);
    }
    for (let i = 0; i <= 6; i++) {
      const py = y - pad + (h + 2 * pad) * i / 6;
      line(c, x - pad, py, x - pad + 5, py, wood, 2); line(c, x + w + pad - 5, py, x + w + pad, py, wood, 2);
    }
    c.setLineDash([5, 3]); c.strokeRect(x - pad, y - pad, w + 2 * pad, h + 2 * pad); c.setLineDash([]);
    for (let i = 0; i < 4; i++) line(c, x - pad + i * (w + 2 * pad) / 4, y - pad, x - pad + (i + 1) * (w + 2 * pad) / 4, y - pad + 5, '#8c6c43', 1);
    const bw = w + 2 * pad, by = y - pad - 22;
    c.fillStyle = '#1d2a33e6'; c.fillRect(x - pad, by, bw, 5);
    c.fillStyle = stalled ? '#f0b45a' : '#e1b968'; c.fillRect(x - pad, by, bw * bp.progress, 5);
    this.label(c, `Keep → Lv ${bp.level} · ${Math.floor(bp.progress * 100)}%${stalled ? ` · ${bp.status}` : ''}`, x + w / 2, by - 3, stalled ? '#ffcf8f' : '#f3dfae', '600 9px system-ui');
    c.restore();
  }

  clearance(c, state, ui) {
    c.save();
    for (const [tile, progress] of Object.entries(state.zombie.clearance ?? {})) {
      const x = Number(tile) % ZOMBIE_SIZE * TILE, y = Math.floor(Number(tile) / ZOMBIE_SIZE) * TILE;
      c.fillStyle = progress > 0 ? '#e6cb8240' : '#e6cb8218'; c.fillRect(x + 1, y + 1, 18, 18);
      c.strokeStyle = progress > 0 ? '#ffdfa0' : '#c4bd87'; c.lineWidth = progress > 0 ? 1.8 : 1; c.setLineDash([3, 2]); c.strokeRect(x + 1.5, y + 1.5, 17, 17); c.setLineDash([]);
      for (let i = 0; i < 3; i++) line(c, x + 3 + i * 5, y + 16, x + 7 + i * 5, y + 4, '#d6cf9770');
      if (progress > 0) { c.fillStyle = '#26352b'; c.fillRect(x + 3, y + 15, 14, 3); c.fillStyle = '#f3d48a'; c.fillRect(x + 3, y + 15, 14 * progress, 3); }
    }
    c.restore();
  }

  // Coverage classes from the simulation's own shot geometry: teal by how
  // many archers can hit a tile; dead ground hatched (red where nobody covers
  // it, darker red under the keep, green where a supporting wall does); grey
  // where masonry blocks every shot in range.
  cacheCoverage(data) {
    if (this.coverageSource === data) return;
    this.coverageSource = data;
    const c = this.coverage.getContext('2d'); c.clearRect(0, 0, WORLD, WORLD);
    const colors = ['#14231d32', '#308ea377', '#3dc6bf99', '#acf0d7b8'];
    const hatch = { 3: '#ff7a5ccc', 4: '#8ff0a0d0', 6: '#ff4f6fd8' };
    for (let n = 0; n < N; n++) {
      if (ZOMBIE_MAP.map[Math.floor(n / ZOMBIE_SIZE)][n % ZOMBIE_SIZE] !== '.') continue;
      const x = (n % ZOMBIE_SIZE) * TILE, y = Math.floor(n / ZOMBIE_SIZE) * TILE, cls = data.classes?.[n] ?? 0;
      c.fillStyle = cls === 5 ? '#59585266' : colors[Math.min(3, data.counts[n])]; c.fillRect(x, y, TILE, TILE);
      if (hatch[cls]) {
        c.strokeStyle = hatch[cls]; c.lineWidth = 1.6; c.beginPath();
        for (let i = -TILE; i < TILE; i += 6) { c.moveTo(x + Math.max(0, i), y + Math.max(0, -i)); c.lineTo(x + Math.min(TILE, i + TILE), y + Math.min(TILE, TILE - i)); }
        c.stroke();
      }
    }
    for (const route of data.routes) {
      c.fillStyle = '#e46e508f';
      for (const n of route.uncovered) c.fillRect((n % ZOMBIE_SIZE) * TILE + 1, Math.floor(n / ZOMBIE_SIZE) * TILE + 1, TILE - 2, TILE - 2);
      if (!route.points.length) continue;
      c.lineWidth = 5; c.strokeStyle = '#162522ba'; c.beginPath();
      c.moveTo(route.points[0].x * TILE, route.points[0].y * TILE);
      for (let i = 1; i < route.points.length; i++) c.lineTo(route.points[i].x * TILE, route.points[i].y * TILE);
      c.stroke(); c.strokeStyle = '#ffe0a0'; c.lineWidth = 1.6; c.setLineDash([5, 4]); c.stroke(); c.setLineDash([]);
    }
  }

  // Gate passages run across their wall line: horizontal walls get a
  // north–south passage, vertical walls an east–west one.
  gateAxis(s) {
    const solid = (x, y) => { const o = this.byTile?.get(y * ZOMBIE_SIZE + x); return o && !SPANS.has(o.type); };
    return solid(s.x - 1, s.y) || solid(s.x + 1, s.y) ? 'h' : 'v';
  }

  gate(c, s, ui) {
    const x = s.x * TILE, y = s.y * TILE, h = this.gateAxis(s) === 'h', high = s.type === 'highgate', lift = high ? HEIGHT_PX : 0;
    if (s.destroyed || s.hp <= 0) {
      // Splintered doors and fallen stone: visibly broken, visibly passable.
      c.fillStyle = '#3c3b31aa'; c.fillRect(x + 2, y + 6, 16, 10);
      for (let i = 0; i < 6; i++) {
        const a = hash(s.x, s.y, i) * TAU, px = x + 4 + hash(s.x, s.y, i + 9) * 12, py = y + 6 + hash(s.x, s.y, i + 3) * 10;
        line(c, px, py, px + Math.cos(a) * 6, py + Math.sin(a) * 6, i % 2 ? '#6d4b2e' : '#8a6339', 2.2);
      }
      for (const [px, py] of h ? [[x, y + 4], [x + 15, y + 4]] : [[x + 4, y], [x + 4, y + 15]]) { c.fillStyle = '#6d6f61'; c.fillRect(px, py, 5, 5); }
      return;
    }
    const component = ui.observation?.battlementComponents[s.y * ZOMBIE_SIZE + s.x];
    const compromised = component >= 0 && ui.observation?.compromisedComponents.includes(component);
    c.fillStyle = '#18231c80'; c.fillRect(x + 3, y + 5, TILE, TILE);
    // Stone piers either side of the passage.
    c.fillStyle = high ? '#475463' : '#5c665c';
    if (h) { c.fillRect(x, y + 4 - lift, 5, 16 + lift); c.fillRect(x + 15, y + 4 - lift, 5, 16 + lift); } else { c.fillRect(x, y + 4 - lift, 20, 4 + lift); c.fillRect(x, y + 16, 20, 4); }
    if (high) {
      c.fillStyle = '#8294a3';
      for (const px of [x, x + 16]) { c.fillRect(px, y - 4, 4, 24); line(c, px, y + 10, px + 4, y + 10, '#2e4051', 1.5); }
    }
    // Passage or door leaves.
    const px = h ? x + 5 : x, py = h ? y + 4 - lift : y + 8 - lift, pw = h ? 10 : 20, ph = h ? 16 + lift : 8 + lift;
    const progress = s.motion ? 1 - Math.max(0, s.motion.remaining) / s.motion.total : 0;
    const opened = s.motion ? s.motion.to === 'open' ? progress : 1 - progress : s.open ? 1 : 0;
    c.fillStyle = '#211d18'; c.fillRect(px, py, pw, ph);
    // Under a crowd the leaves bow inwards and judder; hurt ones hang off true.
    const strain = pressureStatus(s), stage = ['holding', 'building', 'straining', 'critical'].indexOf(strain.stage);
    const bow = stage * 1.1, judder = stage ? Math.sin(this.time * (14 + stage * 8) + s.x) * stage * .55 : 0;
    const sag = { sound: 0, damaged: 1.5, critical: 3, broken: 3 }[strain.damage];
    // Hinged leaves narrow across the opening and swing into the passage.
    for (const side of [-1, 1]) {
      const hingeX = h ? px + (side < 0 ? 0 : pw) : px, hingeY = h ? py : py + (side < 0 ? 0 : ph);
      const reach = (h ? pw : ph) / 2 * (1 - opened * .86), swing = opened * (high ? 6 : 4), dir = -side;
      const points = h ? [[hingeX, py], [hingeX + dir * reach, py + swing], [hingeX + dir * reach, py + ph], [hingeX, py + ph - swing]]
        : [[px, hingeY], [px + swing, hingeY + dir * reach], [px + pw, hingeY + dir * reach], [px + pw - swing, hingeY]];
      for (const i of [1, 2]) { points[i][0] += h ? judder : bow * side; points[i][1] += h ? bow + (side > 0 ? sag : 0) : judder; }
      if (!h && side > 0) { points[1][0] += sag; points[2][0] += sag; }
      c.fillStyle = high ? '#5a3c2b' : '#7a5532'; c.strokeStyle = '#30271f'; c.lineWidth = high ? 1.7 : 1;
      c.beginPath(); points.forEach(([a,b],i)=>i?c.lineTo(a,b):c.moveTo(a,b)); c.closePath(); c.fill(); c.stroke();
      for (const t of [.3,.72]) {
        const a = points[0], b = points[1], d = points[3], e = points[2];
        line(c,a[0]+(d[0]-a[0])*t,a[1]+(d[1]-a[1])*t,b[0]+(e[0]-b[0])*t,b[1]+(e[1]-b[1])*t,high?'#9b9fa1':'#302b27',high?2:1.5);
      }
    }
    // The walkway over the passage stays continuous with the battlements.
    c.fillStyle = compromised ? '#a35950' : high ? '#b4c2ce' : '#c4b48a';
    if (h) c.fillRect(x, y + 1 - lift, TILE, high ? 7 : 5); else c.fillRect(x + 7, y - lift, high ? 7 : 6, TILE);
    c.strokeStyle = high ? '#2e4052' : '#4b564b'; c.lineWidth = 1;
    if (h) c.strokeRect(x + .5, y + 1.5 - lift, 19, high ? 6 : 4); else c.strokeRect(x + 7.5, y + .5 - lift, high ? 6 : 5, 19);
    c.fillStyle = compromised ? '#f1937b' : high ? '#e1edf0' : '#e0d5ad';
    for (let i = 0; i < 4; i++) h ? c.fillRect(x + i * 5, y - lift, 3.5, high ? 4 : 2.5) : c.fillRect(x + 6, y + i * 5 - lift, high ? 4 : 2.5, 3.5);
    if (high) {
      // Twin turrets rise over the battlement: the gatehouse silhouette that
      // tells a High Gate from the low, plain standard gate at any zoom.
      for (const [tx, ty] of h ? [[x - 1, y - 12], [x + 15, y - 12]] : [[x + 5, y - 12], [x + 5, y + 5]]) {
        const tw = h ? 6 : 10;
        c.fillStyle = '#2e4052'; c.fillRect(tx - .5, ty - .5, tw + 1, 13);
        c.fillStyle = '#8294a3'; c.fillRect(tx + .5, ty + 2, tw - 1, 10);
        c.fillStyle = compromised ? '#f1937b' : '#e1edf0'; c.fillRect(tx - .5, ty, tw + 1, 2.5);
        c.fillRect(tx - .5, ty - 2, 2, 2); c.fillRect(tx + tw - 1.5, ty - 2, 2, 2);
        c.fillStyle = '#1c2a36'; c.fillRect(tx + tw / 2 - .7, ty + 5, 1.4, 4);
      }
    }
    const mode = s.mode ?? (s.open ? 'open' : 'auto');
    if (mode !== 'auto') {
      const mx = x + 10, my = y + 14;
      c.fillStyle = '#182522ed'; c.fillRect(mx - 4, my - 4, 8, 8);
      if (mode === 'open') { line(c,mx-2.5,my+1,mx,my-2,'#b4f0d6',1.4); line(c,mx,my-2,mx+2.5,my+1,'#b4f0d6',1.4); }
      else { c.strokeStyle='#ffe0a0';c.lineWidth=1;c.beginPath();c.arc(mx,my-1.5,1.8,Math.PI,TAU);c.stroke();c.fillStyle='#ffe0a0';c.fillRect(mx-2.5,my-1,5,4); }
    }
    if (s.hp < s.maxHp) {
      for (let i = 0; i < Math.ceil((1 - s.hp / s.maxHp) * 4); i++) line(c, px + 2 + i * 2, py + 2 + i * 3, px + 5 + i * 2, py + 6 + i * 3, '#1c140d', 1.2);
      // Daylight through split timbers, and a hinge torn from the pier.
      if (sag) line(c, px + pw * .6, py + ph * .25, px + pw * .45, py + ph * .8, '#e9c98f', sag > 2 ? 2 : 1.2);
      if (sag > 2) line(c, x + 14, y + 8 - lift, x + 18, y + 4 - lift, '#c9ccd0', 1.8);
      c.fillStyle = '#242e26'; c.fillRect(x + 2, y + 20, 16, 2); c.fillStyle = '#e5a479'; c.fillRect(x + 2, y + 20, 16 * s.hp / s.maxHp, 2);
    }
    if (s.id === ui.selectedStructureId) { c.strokeStyle = '#ffce70'; c.lineWidth = 2; c.strokeRect(x - 2, y - 2 - lift, 24, 24 + lift); }
  }

  // Over everyone, on the keep's side of the gate, where the crowd is not.
  // One mark per gatehouse, on its first leaf.
  strainMarks(c, z) {
    // Only the gate itself is tested: never whatever else the tile map holds
    // there, so nothing but an intact, closed gate reaches pressureStatus.
    const closedGate = s => (s?.type === 'gate' || s?.type === 'highgate') && !s.open && !s.destroyed && s.hp > 0;
    const leaves = new Map();
    for (const s of z.structures) if (closedGate(s)) leaves.set(s.y * ZOMBIE_SIZE + s.x, s);
    for (const s of leaves.values()) if (!leaves.has(s.y * ZOMBIE_SIZE + s.x - 1) && !leaves.has((s.y - 1) * ZOMBIE_SIZE + s.x)) {
      const stage = ['holding', 'building', 'straining', 'critical'].indexOf(pressureStatus(s).stage);
      if (stage <= 0) continue;
      const h = this.gateAxis(s) === 'h', dx = h ? 0 : Math.sign(z.keep.x + z.keep.w / 2 - s.x) || 1, dy = h ? Math.sign(z.keep.y + z.keep.h / 2 - s.y) || 1 : 0;
      this.strainMark(c, s.x * TILE + 10 + dx * 23, s.y * TILE + 11 + dy * (dy < 0 ? 38 : 25), stage);
    }
  }

  // Chevrons pressing on the gate, one per stage; the last is a red alarm.
  strainMark(c, x, y, stage) {
    const critical = stage === 3, pulse = critical ? 1 + .2 * Math.sin(this.time * 12) : 1;
    c.fillStyle = critical ? '#7c1d14ee' : '#182522e0'; c.strokeStyle = critical ? '#ffd0b0' : '#f0b35a'; c.lineWidth = 1.2;
    c.beginPath(); c.arc(x, y, (critical ? 9 : 8) * pulse, 0, TAU); c.fill(); c.stroke();
    if (critical) { c.fillStyle = '#fff1dd'; c.fillRect(x - 1.2, y - 5, 2.4, 6); c.fillRect(x - 1.2, y + 2.4, 2.4, 2.4); return; }
    for (let i = 0; i < stage; i++) { const top = y - 2.4 + (i - (stage - 1) / 2) * 3.6; line(c, x - 3, top, x, top + 2.8, '#ffd489', 1.5); line(c, x, top + 2.8, x + 3, top, '#ffd489', 1.5); }
  }

  // A thin timber deck with rails, raised to battlement height. It is drawn
  // over the ground crowd and slightly translucent so walkers beneath show.
  bridge(c, s, ui) {
    const x = s.x * TILE, y = s.y * TILE, h = s.anchors?.[0]?.y === s.anchors?.[1]?.y;
    if (s.destroyed || s.hp <= 0) {
      for (let i = 0; i < 3; i++) {
        const a = hash(s.x, s.y, i) * TAU, px = x + 4 + hash(s.x, s.y, i + 4) * 12, py = y + 8 + hash(s.x, s.y, i + 7) * 8;
        line(c, px, py, px + Math.cos(a) * 7, py + Math.sin(a) * 7, '#5e4630aa', 2.5);
      }
      return;
    }
    c.fillStyle = '#0e171340';
    if (h) c.fillRect(x, y + 12, TILE, 8); else c.fillRect(x + 5, y + 6, 12, TILE);
    c.globalAlpha = .9;
    c.fillStyle = '#8c6b45';
    if (h) c.fillRect(x, y + 1, TILE, 10); else c.fillRect(x + 4, y - 3, 12, TILE);
    c.strokeStyle = '#5b4229'; c.lineWidth = 1; c.beginPath();
    for (let i = 0; i <= 4; i++) if (h) { c.moveTo(x + i * 5, y + 1); c.lineTo(x + i * 5, y + 11); } else { c.moveTo(x + 4, y - 3 + i * 5); c.lineTo(x + 16, y - 3 + i * 5); }
    c.stroke();
    c.globalAlpha = 1;
    // Rails on both long edges.
    if (h) { line(c, x, y + 1.5, x + TILE, y + 1.5, '#3d2c1b', 1.6); line(c, x, y + 10.5, x + TILE, y + 10.5, '#3d2c1b', 1.6); }
    else { line(c, x + 4.5, y - 3, x + 4.5, y + 17, '#3d2c1b', 1.6); line(c, x + 15.5, y - 3, x + 15.5, y + 17, '#3d2c1b', 1.6); }
    const component = ui.observation?.battlementComponents[s.y * ZOMBIE_SIZE + s.x];
    if (component >= 0 && ui.observation?.compromisedComponents.includes(component)) { c.fillStyle = '#c0584a55'; h ? c.fillRect(x, y + 1, TILE, 10) : c.fillRect(x + 4, y - 3, 12, TILE); }
    if (s.hp < s.maxHp) { c.fillStyle = '#242e26'; c.fillRect(x + 2, y + 12, 16, 2); c.fillStyle = '#e5a479'; c.fillRect(x + 2, y + 12, 16 * s.hp / s.maxHp, 2); }
    if (this.selectedSpan != null && s.span === this.selectedSpan) { c.strokeStyle = '#ffce70'; c.lineWidth = 2; h ? c.strokeRect(x, y - 1, TILE, 14) : c.strokeRect(x + 2, y - 5, 16, 24); }
  }

  // Walkway (SPEC §16.24): a narrow timber deck on posts. The arms reach only
  // toward decks it joins, so a run reads as a plank line with open ground on
  // both sides, never a filled wall tile. Base pass: ground shadow and posts,
  // drawn under the crowd; deck pass: planks over it.
  walkwayArms(s, ghosts = null) {
    const arms = [], tile = s.y * ZOMBIE_SIZE + s.x;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const x = s.x + dx, y = s.y + dy;
      if (x < 0 || y < 0 || x >= ZOMBIE_SIZE || y >= ZOMBIE_SIZE) continue;
      const other = y * ZOMBIE_SIZE + x;
      if (this.nav.decks[other] || this.nav.roof[other] || ghosts?.has(other)) arms.push([dx, dy]);
    }
    return this.nav.decks[tile] || s.id < 0 ? arms : [];
  }
  walkwayBase(c, s) {
    const x = s.x * TILE, y = s.y * TILE;
    if (s.destroyed || s.hp <= 0) {
      if (s.pillar) { c.fillStyle = '#3a2a1a'; c.fillRect(x + 8, y + 13, 4, 4); }
      for (let i = 0; i < 3; i++) {
        const a = hash(s.x, s.y, i) * TAU, px = x + 4 + hash(s.x, s.y, i + 4) * 12, py = y + 6 + hash(s.x, s.y, i + 7) * 10;
        line(c, px, py, px + Math.cos(a) * 6, py + Math.sin(a) * 6, '#6d5538aa', 2.2);
      }
      return;
    }
    c.fillStyle = '#0b13104a';
    c.beginPath(); c.ellipse(x + 10, y + 17, 7, 2.6, 0, 0, TAU); c.fill();
    if (s.pillar) {
      c.fillStyle = '#3a2a1a'; c.fillRect(x + 8.2, y + 9, 3.6, 8.5);
      c.fillStyle = '#5b4a39'; c.fillRect(x + 7, y + 16.5, 6, 1.8);
    }
  }
  walkway(c, s, ui, ghosts = null) {
    if (s.destroyed || s.hp <= 0) return;
    const x = s.x * TILE, y = s.y * TILE, cx = x + 10, cy = y + 6, half = 5.5;
    const arms = this.walkwayArms(s, ghosts);
    c.save(); c.globalAlpha = s.id < 0 ? c.globalAlpha : .8;
    c.fillStyle = '#a3845c'; c.strokeStyle = '#4b3722'; c.lineWidth = 1;
    // Hub, then one plank run per joined side (to the tile edge).
    c.fillRect(cx - half, cy - half, half * 2, half * 2);
    for (const [dx, dy] of arms) {
      if (dx) c.fillRect(dx > 0 ? cx : x - .5, cy - half, 10.5, half * 2);
      else c.fillRect(cx - half, dy > 0 ? cy : cy - 10.5, half * 2, 10.5);
    }
    const horizontal = !arms.length || arms.some(([dx]) => dx);
    c.beginPath();
    for (let i = -2; i <= 2; i++) {
      if (horizontal) { c.moveTo(cx + i * 4, cy - half); c.lineTo(cx + i * 4, cy + half); }
      else { c.moveTo(cx - half, cy + i * 4); c.lineTo(cx + half, cy + i * 4); }
    }
    c.stroke();
    c.globalAlpha = 1;
    // Edge beams along each plank run.
    for (const [dx, dy] of arms.length ? arms : [[1, 0], [-1, 0]]) {
      if (dx) { const x1 = dx > 0 ? x + TILE : x; line(c, cx, cy - half, x1, cy - half, '#3d2c1b', 1.2); line(c, cx, cy + half, x1, cy + half, '#3d2c1b', 1.2); }
      else { const y1 = dy > 0 ? cy + 10 : cy - 10; line(c, cx - half, cy, cx - half, y1, '#3d2c1b', 1.2); line(c, cx + half, cy, cx + half, y1, '#3d2c1b', 1.2); }
    }
    c.restore();
    if (s.id < 0) return;
    const component = ui.observation?.battlementComponents[s.y * ZOMBIE_SIZE + s.x];
    if (component >= 0 && ui.observation?.compromisedComponents.includes(component)) { c.fillStyle = '#c0584a55'; c.fillRect(cx - half, cy - half, half * 2, half * 2); }
    if (s.hp < s.maxHp) { c.fillStyle = '#242e26'; c.fillRect(x + 3, y + 13, 14, 2); c.fillStyle = '#e5a479'; c.fillRect(x + 3, y + 13, 14 * s.hp / s.maxHp, 2); }
    if (ui.selectedStructureId === s.id) { c.strokeStyle = '#ffce70'; c.lineWidth = 2; c.strokeRect(cx - half - 2, cy - half - 2, half * 2 + 4, half * 2 + 4); }
  }

  // Walkway stair (SPEC §16.25): a solid timber flight in its own tile, rising
  // from the entrance edge to a landing at walkway deck height. Neighbouring
  // walkway planks run to this tile's edge, so the deck meets the landing.
  walkwayStair(c, s, ui) {
    const x = s.x * TILE, y = s.y * TILE;
    if (s.destroyed || s.hp <= 0) { this.walkwayBase(c, { ...s, pillar: true }); return; }
    const angle = ({ n: Math.PI, e: -Math.PI / 2, s: 0, w: Math.PI / 2 })[s.dir] ?? Math.PI;
    if (s.id >= 0) { c.fillStyle = '#0b13104a'; c.fillRect(x + 3, y + 5, TILE, TILE - 3); }
    c.save(); c.beginPath(); c.rect(x, y, TILE, TILE); c.clip(); c.translate(x + 10, y + 10); c.rotate(angle);
    // Local +y points at the entrance: the landing is at -y, the foot at +y.
    c.fillStyle = '#4b3722'; c.fillRect(-9, -10, 18, 20);
    c.fillStyle = '#a3845c'; c.fillRect(-8, -10, 16, 5.5);
    line(c, -8, -4.5, 8, -4.5, '#3d2c1b', 1.2);
    for (let i = 0; i < 5; i++) {
      const ty = -3.5 + i * 2.8;
      c.fillStyle = i % 2 ? '#8c6b45' : '#c4a678'; c.fillRect(-7, ty, 14, 2);
      line(c, -7, ty, 7, ty, '#f0dcb0aa', .7);
    }
    // Stringers along both sides, posts at the four corners.
    line(c, -7.5, -5, -7.5, 10, '#3d2c1b', 1.6); line(c, 7.5, -5, 7.5, 10, '#3d2c1b', 1.6);
    c.fillStyle = '#3a2a1a';
    for (const [px, py] of [[-9, -10], [6.5, -10], [-9, 7.5], [6.5, 7.5]]) c.fillRect(px, py, 2.5, 2.5);
    c.restore();
    this.entranceArrow(c, x, y, s.dir, this.cutStairs?.has(s.id) ? '#ffb35c' : undefined);
    if (s.id < 0) return;
    if (s.hp < s.maxHp) { c.fillStyle = '#242e26'; c.fillRect(x + 2, y + 20, 16, 2); c.fillStyle = '#e5a479'; c.fillRect(x + 2, y + 20, 16 * s.hp / s.maxHp, 2); }
    if (s.id === ui.selectedStructureId) { c.strokeStyle = '#ffce70'; c.lineWidth = 2; c.strokeRect(x - 2, y - 2, 24, 24); }
  }

  /**
   * A drawbridge: an iron-banded timber deck in two leaves, one hinged at each
   * anchor. Raising swings each leaf up toward its anchor, so the deck shrinks
   * back from the middle and the leaves stand as dark bars at the wall faces;
   * a raised span leaves a dashed gap. Drawn per tile from the shared motion.
   */
  drawbridge(c, s, ui) {
    const x = s.x * TILE, y = s.y * TILE, [a0, a1] = s.anchors, h = a0.y === a1.y;
    if (s.destroyed || s.hp <= 0) { this.bridge(c, s, ui); return; }
    const up = s.motion ? (s.motion.to === 'raised' ? 1 - s.motion.remaining / s.motion.total : s.motion.remaining / s.motion.total) : s.raised ? 1 : 0;
    const pos = h ? s.x : s.y, lo = Math.min(h ? a0.x : a0.y, h ? a1.x : a1.y), hi = Math.max(h ? a0.x : a0.y, h ? a1.x : a1.y);
    const half = (hi - lo - 1) / 2, reach = (1 - up) * half;
    // Deck present on this tile: [lo+1, lo+1+reach] ∪ [hi-reach, hi], clipped to [pos, pos+1].
    const segments = [[lo + 1, lo + 1 + reach], [hi - reach, hi]].map(([p, q]) => [Math.max(pos, p), Math.min(pos + 1, q)]).filter(([p, q]) => q - p > 1e-3);
    const rect = (p, q, inset, width) => h ? [p * TILE, y + inset, (q - p) * TILE, width] : [x + inset, p * TILE, width, (q - p) * TILE];
    if (up > .02) {
      // The open gap: a faint dashed outline of the deck that is not there.
      c.strokeStyle = '#c9b48a66'; c.lineWidth = 1; c.setLineDash([3, 3]);
      h ? c.strokeRect(x + .5, y + 1.5, TILE - 1, 9) : c.strokeRect(x + 4.5, y + .5, 11, TILE - 1); c.setLineDash([]);
    }
    const compromised = (() => { const k = ui.observation?.battlementComponents[s.y * ZOMBIE_SIZE + s.x]; return k >= 0 && ui.observation?.compromisedComponents.includes(k); })();
    for (const [p, q] of segments) {
      c.fillStyle = '#0e171340'; c.fillRect(...rect(p, q, h ? 12 : 6, h ? 6 : 10));
      c.fillStyle = compromised ? '#8a5446' : '#6b5132'; c.fillRect(...rect(p, q, h ? 1 : 4, h ? 10 : 12));
      // Iron bands across the planks.
      c.fillStyle = '#3b4246';
      for (let k = Math.ceil(p * 4); k / 4 < q; k++) { const at = k / 4; if (at > p) c.fillRect(...(h ? [at * TILE - .8, y + 1, 1.6, 10] : [x + 4, at * TILE - .8, 12, 1.6])); }
      c.strokeStyle = '#2b2116'; c.lineWidth = 1.2; c.strokeRect(...rect(p, q, h ? 1 : 4, h ? 10 : 12));
    }
    // Leaves standing at the wall faces, with their chains to the anchors.
    for (const [face, dir] of [[lo + 1, 1], [hi, -1]]) {
      if (up <= .02 || !(face === pos + (dir > 0 ? 0 : 1))) continue;
      const fx = h ? face * TILE : x + 10, fy = h ? y + 6 : face * TILE, thick = 2 + 4 * up;
      c.fillStyle = '#2e2418'; h ? c.fillRect(fx - (dir > 0 ? 0 : thick), y - 1, thick, 14) : c.fillRect(x + 3, fy - (dir > 0 ? 0 : thick), 14, thick);
      c.strokeStyle = '#a6acb0'; c.lineWidth = 1; c.setLineDash([1.5, 1.5]);
      const tip = (1 - up) * half * TILE * dir;
      h ? (line(c, fx, y + 2, fx + tip, y + 2, '#a6acb0', 1), line(c, fx, y + 10, fx + tip, y + 10, '#a6acb0', 1))
        : (line(c, x + 5, fy, x + 5, fy + tip, '#a6acb0', 1), line(c, x + 15, fy, x + 15, fy + tip, '#a6acb0', 1));
      c.setLineDash([]);
    }
    if (s.hp < s.maxHp) { c.fillStyle = '#242e26'; c.fillRect(x + 2, y + 12, 16, 2); c.fillStyle = '#e5a479'; c.fillRect(x + 2, y + 12, 16 * s.hp / s.maxHp, 2); }
    if (this.selectedSpan != null && s.span === this.selectedSpan) { c.strokeStyle = '#ffce70'; c.lineWidth = 2; h ? c.strokeRect(x, y - 1, TILE, 14) : c.strokeRect(x + 2, y - 2, 16, 24); }
  }

  // Fire (SPEC §16.12), drawn in light batched strokes: flame cones while a
  // flamethrower fires, sniper tracers, flickering flames on burning zombies
  // and wooden pieces, and a burning zombie's scream as a subtitle.
  fire(c, state) {
    const z = state.zombie, t = this.time, cfg = CONFIG.zombie;
    for (const a of z.archers) {
      if (a.hp <= 0) continue;
      const feet = soldierGeometry(this.nav, a), x = feet.x + (a.kind === 'flamer' ? 7 : 9) * SOLDIER_SCALE, y = feet.y - (a.kind === 'flamer' ? 7 : 10) * SOLDIER_SCALE;
      if (a.burst > 0) {
        // The cone runs from the nozzle (or the machicolation opening it sprays
        // through) to the ground at full planar range, so an elevated burst is
        // drawn descending onto the crowd it actually reaches.
        const half = cfg.flamer.coneDegrees / 2 * Math.PI / 180, R = cfg.flamer.range;
        const o = a.burstFrom ? { x: a.burstFrom.x * TILE, y: a.burstFrom.y * TILE - a.burstFrom.h * HEIGHT_PX } : { x, y };
        const ex = (a.x + R * Math.cos(a.aim)) * TILE, ey = (a.y + R * Math.sin(a.aim)) * TILE - (a.layer === 1 ? 0 : 2);
        const r = Math.max(TILE, Math.hypot(ex - o.x, ey - o.y)), aim = Math.atan2(ey - o.y, ex - o.x);
        const grad = c.createRadialGradient(o.x, o.y, 2, o.x, o.y, r);
        grad.addColorStop(0, '#fff1a8d0'); grad.addColorStop(.45, '#ff9a2fa0'); grad.addColorStop(1, '#c2341000');
        c.fillStyle = grad; c.beginPath(); c.moveTo(o.x, o.y);
        c.arc(o.x, o.y, r * (.92 + .08 * Math.sin(t * 40)), aim - half, aim + half); c.closePath(); c.fill();
        if (a.burstFrom) line(c, x, y, o.x, o.y, '#ffb35ccc', 2);
      }
      if (a.lastShot && state.time - a.lastShot.t < .18 && isVisiblePoint(state, a.lastShot.x, a.lastShot.y)) {
        const tx = a.lastShot.x * TILE, ty = a.lastShot.y * TILE - (a.lastShot.layer ? 7 : 2);
        const o = dropOrigin(state, a, a.lastShot);
        if (o) line(c, o.x * TILE, o.y * TILE - o.h * HEIGHT_PX, tx, ty, '#fff3c8e0', 1.2);
        else line(c, x, y, tx, ty, '#fff3c8e0', 1.2);
      }
    }
    const flame = (x, y, size, seed) => {
      const f = Math.sin(t * 17 + seed) * .25 + 1;
      c.moveTo(x - size, y); c.quadraticCurveTo(x - size * .6, y - size * 2.2 * f, x, y - size * 3 * f);
      c.quadraticCurveTo(x + size * .6, y - size * 2.2 * f, x + size, y); c.closePath();
    };
    c.fillStyle = '#ff8a1ee6'; c.beginPath();
    for (const u of this.visibleEnemies) if (u.burning > 0) { const p = unitPosition(this.nav, u, 0); flame(p.x, p.y - 2, 2.6, u.id); }
    for (const s of z.structures) if (s.burning > 0 && !s.destroyed && s.hp > 0) for (let i = 0; i < 3; i++) flame(s.x * TILE + 5 + i * 5, s.y * TILE + 14 - (s.type === 'gate' ? 4 : s.type === 'highgate' ? 8 : s.type === 'highwall' || s.type === 'highstairs' || s.type === 'highconnector' ? 12 : 8), 3, s.id * 3 + i);
    c.fill();
    c.fillStyle = '#ffe58ad0'; c.beginPath();
    for (const u of this.visibleEnemies) if (u.burning > 0) { const p = unitPosition(this.nav, u, 0); flame(p.x, p.y - 2, 1.2, u.id + 2); }
    c.fill();
    const screamer = z.fire?.screaming != null && this.visibleEnemies.find(u => u.id === z.fire.screaming);
    if (screamer?.scream) {
      const p = unitPosition(this.nav, screamer, 0), text = `“${screamer.scream.line}”`;
      c.font = 'italic 600 12px Georgia, serif'; const w = c.measureText(text).width + 14;
      c.fillStyle = '#1a0f0cdd'; c.fillRect(p.x - w / 2, p.y - 34, w, 18);
      this.label(c, text, p.x, p.y - 21, '#ffd2b0', 'italic 600 12px Georgia, serif');
    }
  }

  // The Command panel's group plan (SPEC §16.11): lettered fallbacks with the
  // route from the group, custom zones, and the wall or point an order uses.
  commandOverlay(c, ui) {
    const o = ui.commandOverlay;
    if (!o) return;
    if (o.pick) {
      c.save();
      c.strokeStyle = '#a8f4d0'; c.fillStyle = '#a8f4d099'; c.lineWidth = 1.5;
      if (o.pick.kind === 'zone') {
        const size = ZOMBIE_SIZE * TILE;
        c.strokeStyle = '#a8f4d055';
        c.beginPath();
        for (let i = 0; i <= size; i += TILE) {
          c.moveTo(i, 0); c.lineTo(i, size);
          c.moveTo(0, i); c.lineTo(size, i);
        }
        c.stroke();
        if (o.corner && ui.hover && ui.intent?.kind === 'command') {
          const x = Math.min(o.corner.x, ui.hover.x), y = Math.min(o.corner.y, ui.hover.y);
          c.fillStyle = '#a8f4d033';
          c.fillRect(x * TILE, y * TILE, (Math.abs(o.corner.x - ui.hover.x) + 1) * TILE, (Math.abs(o.corner.y - ui.hover.y) + 1) * TILE);
        }
      } else {
        const { x: left, y: top, zoom } = ui.camera;
        const right = left + VIEW.width / zoom, bottom = top + VIEW.height / zoom;
        for (const [i, layer] of o.targets) {
          const x = (i % ZOMBIE_SIZE) * TILE, y = Math.floor(i / ZOMBIE_SIZE) * TILE;
          if (x + TILE < left || x > right || y + TILE < top || y > bottom) continue;
          if (o.pick.kind === 'anchor') c.strokeRect(x + 1, y + 1, TILE - 2, TILE - 2);
          else c.fillRect(x + TILE / 2 - 2, y + TILE / 2 - (layer ? 5 : 1), 4, 3);
        }
      }
      if (ui.hover && ui.intent?.kind === 'command') {
        c.strokeStyle = ui.intent.valid ? '#daffed' : '#ff9b91'; c.lineWidth = 2;
        c.strokeRect(ui.hover.x * TILE + 1, ui.hover.y * TILE + 1, TILE - 2, TILE - 2);
      }
      c.restore();
    }
    const color = { available: '#f2d27a', blocked: '#ffb35c', lost: '#ff6f6f' };
    for (const z of o.zones) {
      const x = z.x0 * TILE, y = z.y0 * TILE, w = (z.x1 - z.x0 + 1) * TILE, h = (z.y1 - z.y0 + 1) * TILE;
      c.fillStyle = '#e8c56a14'; c.fillRect(x, y, w, h);
      c.strokeStyle = '#e8c56acc'; c.lineWidth = 1.5; c.setLineDash([6, 4]); c.strokeRect(x + .5, y + .5, w - 1, h - 1); c.setLineDash([]);
      this.label(c, `${z.name} · ${z.count}`, x + w / 2, y + 10, '#ffe7a8', '600 10px system-ui');
    }
    if (o.corner) { c.strokeStyle = '#ffe7a8'; c.lineWidth = 2; c.strokeRect(o.corner.x * TILE + 1, o.corner.y * TILE + 1, TILE - 2, TILE - 2); }
    for (const f of o.fallbacks) {
      const col = color[f.status] ?? color.available, fx = (f.x + .5) * TILE, fy = (f.y + .5) * TILE - (f.layer ? 7 : 2);
      if (f.path?.length > 1) {
        c.globalAlpha = .8; c.setLineDash([3, 4]); c.strokeStyle = col; c.lineWidth = 1.4; c.beginPath();
        f.path.forEach((p, i) => { const px = p.x * TILE, py = p.y * TILE - (p.layer ? 7 : 2); i ? c.lineTo(px, py) : c.moveTo(px, py); });
        c.stroke(); c.setLineDash([]); c.globalAlpha = 1;
      }
      c.fillStyle = '#16201c'; c.beginPath(); c.arc(fx, fy, 8, 0, Math.PI * 2); c.fill();
      c.strokeStyle = col; c.lineWidth = 2; c.stroke();
      this.label(c, f.letter, fx, fy + 4, col, '700 11px system-ui');
      if (f.status === 'lost') { line(c, fx - 6, fy - 6, fx + 6, fy + 6, col, 1.6); line(c, fx + 6, fy - 6, fx - 6, fy + 6, col, 1.6); }
    }
    if (o.anchor) { c.strokeStyle = '#ffb35c'; c.lineWidth = 2; c.strokeRect(o.anchor.x * TILE - 1, o.anchor.y * TILE - 1, TILE + 2, TILE + 2); }
    if (o.point) { const px = (o.point.x + .5) * TILE, py = (o.point.y + .5) * TILE - (o.point.layer ? 7 : 2); line(c, px - 6, py, px + 6, py, '#9ff0c9', 2); line(c, px, py - 6, px, py + 6, '#9ff0c9', 2); }
  }

  // Assigned fallbacks of the selected archers: a thin line from each archer
  // to a small flag, green when reachable, amber when cut off, red when gone.
  fallbacks(c, state, ui) {
    if (!ui.selectedFallbacks?.length) return;
    const color = { available: '#9ff0c9', blocked: '#ffb35c', lost: '#ff6f6f' };
    for (const f of ui.selectedFallbacks) {
      const a = state.zombie.archers.find(u => u.id === f.id);
      if (!a || a.hp <= 0) continue;
      const fx = f.x * TILE, fy = f.y * TILE - (f.layer ? 7 : 2), col = color[f.status] ?? color.available;
      c.globalAlpha = .95; c.setLineDash([4, 3]);
      line(c, a.x * TILE, a.y * TILE - (a.layer ? 7 : 2), fx, fy, col, 1.6); c.setLineDash([]); c.globalAlpha = 1;
      line(c, fx, fy + 4, fx, fy - 9, '#1b2420', 2.4); line(c, fx, fy + 4, fx, fy - 9, col, 1.2);
      c.fillStyle = col; c.beginPath(); c.moveTo(fx, fy - 9); c.lineTo(fx + 7, fy - 6.5); c.lineTo(fx, fy - 4); c.closePath(); c.fill();
      if (f.status === 'lost') { line(c, fx - 4, fy - 1, fx + 4, fy + 7, col, 1.6); line(c, fx + 4, fy - 1, fx - 4, fy + 7, col, 1.6); }
    }
  }

  // A 3×3 salvage building drawn as one roofed block, lifted like a wall of
  // its deck height so roof soldiers stand on it: standard roofs at wall
  // height, high roofs (factory, office) at high-wall height.
  salvageBuilding(c, s, ui) {
    const x = s.x * TILE, y = s.y * TILE, lift = s.high ? 4 : 0, top = y - 2 - lift;
    const same = (dx, dy) => { const n = this.byTile?.get((s.y + dy) * ZOMBIE_SIZE + s.x + dx); return n?.type === 'salvagebuilding' && n.building === s.building; };
    const style = {
      depot: { roof: '#6f7a62', seam: '#5b654f', face: '#454c3d', trim: '#9aa585' },
      warehouse: { roof: '#80684f', seam: '#664f3b', face: '#54443a', trim: '#b39572' },
      factory: { roof: '#5b5e63', seam: '#44474c', face: '#4b3a34', trim: '#8f9aa3' },
      office: { roof: '#8d8f88', seam: '#73756f', face: '#56606a', trim: '#c4c9c1' },
    }[s.variant] ?? { roof: '#6f6a5c', seam: '#58544a', face: '#4a463d', trim: '#a39d88' };
    const south = !same(0, 1), north = !same(0, -1), west = !same(-1, 0), east = !same(1, 0);
    const z = this.state?.zombie;
    const site = z?.sites?.find(p => p.id === s.site) ?? (z?.standbySite?.site.id === s.site ? z.standbySite.site : null);
    const col = site ? s.x - site.x : 1, row = site ? s.y - site.y : 1;
    c.fillStyle = '#18231c88'; c.fillRect(x + 4, y + 6, TILE, TILE);
    // Front wall on the south edge: taller for a high building, with windows.
    if (south) {
      const faceTop = top + TILE, faceH = 6 + lift + 2;
      c.fillStyle = style.face; c.fillRect(x, faceTop, TILE, faceH);
      if (s.variant === 'office' || s.variant === 'factory') for (let i = 0; i < 3; i++) { c.fillStyle = s.variant === 'office' ? '#a9c4d4' : '#d8a35a88'; c.fillRect(x + 2 + i * 6, faceTop + 2, 4, Math.max(2, faceH - 5)); }
      else if (col === 1) { c.fillStyle = '#2c2a24'; c.fillRect(x + 4, faceTop + 1, 12, faceH - 1); for (let i = 0; i < 3; i++) line(c, x + 4, faceTop + 2 + i * 2.5, x + 16, faceTop + 2 + i * 2.5, '#5d594c', 1); }
    }
    c.fillStyle = style.roof; c.fillRect(x, top, TILE, TILE);
    // Roof texture per variant.
    if (s.variant === 'depot') for (let i = 2; i < TILE; i += 4) line(c, x + i, top + 1, x + i, top + TILE - 1, style.seam, 1);
    else if (s.variant === 'warehouse') { for (let i = 3; i < TILE; i += 5) line(c, x + 1, top + i, x + TILE - 1, top + i, style.seam, 1); if (row === 1) line(c, x, top + 10, x + TILE, top + 10, style.trim, 2); }
    else if (s.variant === 'factory') { if (row !== 1) { c.fillStyle = '#9fb6c2'; c.fillRect(x + 3, top + 6, 14, 6); line(c, x + 10, top + 6, x + 10, top + 12, style.seam, 1); } if (col === 0 && row === 0) { c.fillStyle = '#3b3532'; c.fillRect(x + 5, top - 10, 7, 16); c.fillStyle = '#7c5e4d'; c.fillRect(x + 5, top - 12, 7, 3); } }
    else if (s.variant === 'office') { if (col === 1 && row === 1) { c.fillStyle = '#6d7070'; c.fillRect(x + 4, top + 4, 12, 9); c.fillStyle = '#4c4f50'; circle(c, x + 10, top + 8.5, 3, '#4c4f50'); } else { c.fillStyle = '#7f817a'; c.fillRect(x + 2, top + 2, 2, 2); } }
    // Parapet on the outer edges, so the block reads as one roof.
    c.fillStyle = style.trim;
    if (north) c.fillRect(x, top, TILE, 2); if (south) c.fillRect(x, top + TILE - 2, TILE, 2);
    if (west) c.fillRect(x, top, 2, TILE); if (east) c.fillRect(x + TILE - 2, top, 2, TILE);
    if (s.high) { c.fillStyle = '#e1edf055'; if (north) c.fillRect(x, top - 1, TILE, 1); }
    if (south && col === 1 && s.hp < s.maxHp) { c.fillStyle = '#242e26'; c.fillRect(x - 8, top + TILE + 9 + lift, 36, 3); c.fillStyle = '#e5a479'; c.fillRect(x - 8, top + TILE + 9 + lift, 36 * s.hp / s.maxHp, 3); }
  }

  wall(c, s, ui) {
    if (SETTLEMENT.has(s.type)) { this.settlement(c, s, ui); return; }
    if (s.type === 'gate' || s.type === 'highgate') { this.gate(c, s, ui); return; }
    if (s.type === 'ditch') { this.ditch(c,s,ui); return; }
    if (s.type === 'charge') { this.charge(c, s, ui); return; }
    if (s.type === 'halfwall') { this.halfwall(c,s,ui); return; }
    if (s.type === 'salvagebuilding') {
      // Undiscovered ruins stay hidden under the fog (SPEC §16.32).
      const site = this.state?.zombie.sites?.find(p => p.id === s.site);
      if (site && !siteDiscovered(this.state, site)) return;
      if (!(s.destroyed || s.hp <= 0)) { this.salvageBuilding(c, s, ui); return; }
    }
    const x = s.x * TILE, y = s.y * TILE;
    if (s.rubble || s.destroyed || s.hp <= 0) {
      c.fillStyle = s.rubble ? '#343d38' : '#56574a'; c.fillRect(x + 1, y + 3, 18, 16);
      for (let i = 0; i < 5; i++) { c.fillStyle = i % 2 ? '#747465' : '#92907a'; c.fillRect(x + 2 + (i * 7 % 14), y + 4 + (i * 5 % 12), 6, 5); }
      if (s.rubble) { line(c, x + 3, y + 4, x + 17, y + 17, '#e9ab67', 2); line(c, x + 17, y + 4, x + 3, y + 17, '#e9ab67', 2); }
      return;
    }
    const component = ui.observation?.battlementComponents[s.y * ZOMBIE_SIZE + s.x];
    const compromised = component >= 0 && ui.observation?.compromisedComponents.includes(component);
    c.fillStyle = '#18231c80'; c.fillRect(x + 3, y + 5, TILE, TILE);
    const high=s.type==='highwall'||s.type==='highstairs'||s.type==='highconnector',lift=high?4:0,connector=s.type==='connector'||s.type==='highconnector';
    if (high) {
      // Concrete wall: cast slabs with a pale coping.
      c.fillStyle = '#5d6264'; c.fillRect(x, y + 4-lift, TILE, 16+lift);
      line(c, x, y + 14, x + TILE, y + 14, '#3f4546'); line(c, x + 10, y + 14, x + 10, y + 19, '#3f4546');
      c.fillStyle = compromised ? '#a35950' : connector ? '#b0a77f' : '#b9bcb6'; c.fillRect(x, y + 1-lift, TILE, 11);
      c.strokeStyle = '#41494b'; c.lineWidth = 1; c.strokeRect(x + .5, y + 1.5-lift, 19, 11);
      c.fillStyle = compromised ? '#f1937b' : '#d9dbd2';
      for (let i = 0; i < 4; i++) c.fillRect(x + i * 5, y-lift, 3.5, 4);
    } else {
      // Steel wall (DESIGN_DECISIONS 2026-12-28): an improvised rampart of
      // packed debris behind corrugated sheets, a steel walk on top and a
      // ragged breastwork of sheet offcuts. Variation is seeded by tile.
      const seed = (s.x * 7 + s.y * 13) % 5;
      for (let i = 0; i < 7; i++) { c.fillStyle = (i + seed) % 3 ? '#7d4c36' : '#7f8784'; c.fillRect(x + i * 2.9, y + 11, 2.2, 9); }
      line(c, x, y + 11, x + TILE, y + 11, '#3a2f27', 1);
      c.fillStyle = '#2e2a25'; c.fillRect(x + 1, y + 19, 5, 2); c.fillRect(x + 12, y + 18.5, 6, 2.5);
      c.fillStyle = compromised ? '#a35950' : connector ? '#8e8466' : '#6a6a62'; c.fillRect(x, y + 1, TILE, 10);
      c.fillStyle = '#56544d'; c.fillRect(x + 3 + seed, y + 4, 5, 3); c.fillRect(x + 11, y + 6 - seed % 2, 4, 2);
      c.strokeStyle = '#2e2c28'; c.lineWidth = 1; c.strokeRect(x + .5, y + 1.5, 19, 9.5);
      for (let i = 0; i < 3; i++) {
        const tall = 3 + (seed + i * 2) % 3;
        c.fillStyle = compromised ? '#f1937b' : (seed + i) % 2 ? '#9a6246' : '#a7aea9';
        c.fillRect(x + 1 + i * 6.5, y + 2 - tall, 4.6, tall + 1);
      }
    }
    if(high){line(c,x,y+10,x+TILE,y+10,'#41494b',2);line(c,x+2,y-3,x+18,y-3,'#eceee8',1.5);}
    if (s.type === 'stairs'||s.type === 'highstairs') this.stairs(c,s);
    if (connector) this.connectorMark(c, x, y, lift);
    if (s.hp < s.maxHp) { c.fillStyle = '#242e26'; c.fillRect(x + 2, y + 20, 16, 2); c.fillStyle = '#e5a479'; c.fillRect(x + 2, y + 20, 16 * s.hp / s.maxHp, 2); }
    if (s.id === ui.selectedStructureId) { c.strokeStyle = '#ffce70'; c.lineWidth = 2; c.strokeRect(x - 2, y - 2, 24, 24); }
    if (s.fuse != null) {
      const a = this.time * 30; circle(c, x + 10, y - 3, 3 + Math.sin(a), '#ffe9a0');
      for (let i = 0; i < 5; i++) { const angle = a + i * TAU / 5; line(c, x + 10 + Math.cos(angle) * 4, y - 3 + Math.sin(angle) * 4, x + 10 + Math.cos(angle) * 10, y - 3 + Math.sin(angle) * 10, '#ffac4e', 1.5); }
    }
  }

  // The same charge band marks standard and high connectors; the high one
  // sits on the raised battlement and carries a deck-height tag.
  connectorMark(c, x, y, lift) {
    c.fillStyle = '#433d30'; c.fillRect(x + 7, y + 1 - lift, 6, 17 + lift);
    for (let i = 0; i < 4; i++) line(c, x + 7, y + 3 - lift + i * 4, x + 13, y + 6 - lift + i * 4, '#e3b35e', 2);
    if (lift) this.label(c, '3', x + 2, y + 2, '#ffe2a6', 'bold 6px system-ui');
  }

  settlement(c, s, ui) {
    const pieces = this.buildings.get(s.building) ?? [s], selected = pieces.some(p => p.id === ui.selectedStructureId);
    const x = s.x * TILE, y = s.y * TILE;
    if (s.type === 'farm') {
      const crop = Math.max(0, Math.min(1, s.crop ?? 1));
      c.fillStyle = s.burning > 0 ? '#322c25' : '#67513b'; c.fillRect(x, y, TILE, TILE);
      // Each tile keeps its own crop condition: missing stalks and flattened
      // furrows communicate trampling independently of colour.
      for (let row = 0; row < 4; row++) {
        line(c, x, y + 4 + row * 4, x + TILE, y + 4 + row * 4, '#352f23', 1.5);
        for (let col = 0; col < 4; col++) {
          const px = x + 4 + col * 4, py = y + 4 + row * 4;
          if ((row * 4 + col) / 16 < crop && !s.destroyed) {
            line(c, px, py + 1, px, py - 2, '#c4c56d', 1.4);
            line(c, px - 1.5, py - 1, px + 1, py - 1, '#8fa95c', 1.4);
          } else line(c, px - 1, py, px + 2, py + 1, s.burning > 0 ? '#292721' : '#96836a', 1);
        }
      }
      // Borders follow the actual building footprint, including old 2×2 saves.
      const has = (dx, dy) => pieces.some(p => p.x === s.x + dx && p.y === s.y + dy);
      for (const [dx, dy, ax, ay, bx, by] of [[0, -1, 0, 1, 20, 1], [0, 1, 0, 19, 20, 19], [-1, 0, 1, 0, 1, 20], [1, 0, 19, 0, 19, 20]]) if (!has(dx, dy)) {
        line(c, x + ax, y + ay, x + bx, y + by, '#a6996c', 2);
        for (let t = 0; t <= 1; t += .5) circle(c, x + ax + (bx - ax) * t, y + ay + (by - ay) * t, 1.3, '#62553e');
      }
      if (selected) { c.strokeStyle = '#ffce70'; c.lineWidth = 1.5; c.strokeRect(x + 1, y + 1, 18, 18); }
      return;
    }
    // Solid settlements are a single footprint, keeping a house roof visibly
    // continuous under soldiers drawn later by the existing archer renderer.
    const first = pieces.reduce((a, b) => a.y < b.y || a.y === b.y && a.x < b.x ? a : b);
    if (s !== first) return;
    const w = TILE * 2, h = TILE * 2;
    if (s.destroyed || s.hp <= 0) {
      c.fillStyle = '#403d31'; c.fillRect(x + 2, y + 3, w - 4, h - 5);
      for (let i = 0; i < 10; i++) line(c, x + 3 + i * 3, y + 7 + (i % 4) * 7, x + 11 + i * 2, y + 11 + (i % 4) * 7, '#8b7755', 2);
      return;
    }
    c.fillStyle = '#15221c88'; c.fillRect(x + 3, y + 4, w, h);
    c.fillStyle = '#715b42'; c.fillRect(x + 1, y + 1, w - 2, h - 1);
    for (let i = 1; i < 5; i++) line(c, x + 2, y + i * 8, x + w - 2, y + i * 8, '#403b2d', 1);
    if (s.type === 'house') {
      c.fillStyle = '#ac9573'; c.fillRect(x + 1, y - 7, w - 2, h - 7);
      c.strokeStyle = '#4b4938'; c.lineWidth = 2; c.strokeRect(x + 1, y - 7, w - 2, h - 7);
      for (let i = 1; i < 5; i++) line(c, x + 2, y - 6 + i * 6, x + w - 2, y - 6 + i * 6, '#85765a');
      const ladder = pieces.find(p => p.ladder);
      if (ladder) {
        const lx = ladder.x * TILE, ly = ladder.y * TILE;
        c.save(); c.translate(lx + 10, ly + 8); c.rotate(({ n: Math.PI, e: -Math.PI / 2, s: 0, w: Math.PI / 2 })[ladder.dir] ?? 0);
        for (const dx of [-3, 3]) line(c, dx, -5, dx, 10, '#e3cb8c', 1.8);
        for (let i = 0; i < 5; i++) line(c, -3, -4 + i * 3, 3, -4 + i * 3, '#51432e', 1.2);
        c.restore(); this.entranceArrow(c, lx, ly, ladder.dir, this.cutStairs?.has(ladder.id) ? '#ffb35c' : '#d5ffe9');
      }
    } else {
      c.fillStyle = '#645740'; c.beginPath(); c.moveTo(x - 1, y + 6); c.lineTo(x + w / 2, y - 9); c.lineTo(x + w + 1, y + 6); c.lineTo(x + w + 1, y + h - 9); c.lineTo(x - 1, y + h - 9); c.closePath(); c.fill();
      line(c, x + w / 2, y - 9, x + w / 2, y + h - 10, '#b2a17b', 2);
      for (let i = 0; i < 4; i++) line(c, x + 2, y + 8 + i * 5, x + w - 2, y + 8 + i * 5, '#887758', 1);
      const food = pieces.find(p => p.food !== undefined)?.food ?? 0, fill = Math.min(1, food / CONFIG.zombie.economy.granaryCapacity);
      c.fillStyle = '#242e26'; c.fillRect(x + 5, y + h - 7, w - 10, 4);
      c.fillStyle = '#d3bd6a'; c.fillRect(x + 5, y + h - 7, (w - 10) * fill, 4);
      for (let i = 1; i < 4; i++) line(c, x + 5 + i * (w - 10) / 4, y + h - 7, x + 5 + i * (w - 10) / 4, y + h - 3, '#242e26');
    }
    if (s.hp < s.maxHp) { c.fillStyle = '#242e26'; c.fillRect(x + 4, y + h + 1, w - 8, 2); c.fillStyle = '#e5a479'; c.fillRect(x + 4, y + h + 1, (w - 8) * s.hp / s.maxHp, 2); }
    if (selected) { c.strokeStyle = '#ffce70'; c.lineWidth = 2; c.strokeRect(x - 1, y - 9, w + 2, h + 12); }
  }

  civilian(c, x, y, id, blocked = false, person = null, layer = 0) {
    const tile = Math.floor(y) * ZOMBIE_SIZE + Math.floor(x), lift = layer ? (this.nav.deckHeight[tile] || this.nav.height?.[tile] || CONFIG.zombie.wallHeight) * HEIGHT_PX : 0;
    const px = x * TILE, py = y * TILE - lift, working = person?.work?.state === 'working', step = working ? 0 : Math.sin(this.time * 6 + id) * 1.7;
    circle(c, px, py + 1, 3.5, '#15221b55');
    line(c, px - 1, py - 2, px - 2 - step, py + 2, '#222d30', 1.5);
    line(c, px + 1, py - 2, px + 2 + step, py + 2, '#222d30', 1.5);
    c.fillStyle = '#d2b47a'; c.fillRect(px - 2.4, py - 7, 4.8, 6);
    circle(c, px, py - 9, 2.3, '#e2c5a2');
    // Broad hat and ochre clothing distinguish workers from armed soldiers.
    line(c, px - 3.8, py - 10, px + 3.8, py - 10, '#514c32', 1.8);
    if (working) {
      const swing = Math.sin(this.time * 7 + id) * 3;
      line(c, px + 2, py - 5, px + 7, py - 6 + swing, '#d6c19a', 1.8);
      line(c, px + 7, py - 10 + swing, px + 7, py - 2 + swing, '#4e4936', 1.5); line(c, px + 4, py - 10 + swing, px + 10, py - 10 + swing, '#b3b0a0', 1.8);
    }
    if ((person?.work?.load ?? 0) > 0) { c.fillStyle = '#a48858'; c.fillRect(px - 7, py - 6, 5, 6); line(c, px - 7, py - 3, px - 2, py - 3, '#e0c990'); }
    if (person?.work?.state === 'retreating') { line(c, px - 7, py - 4, px - 11, py - 4, '#efba7b'); line(c, px - 8, py, px - 12, py, '#efba7b'); }
    if (blocked) this.label(c, '!', px, py - 14, '#ffc78b', 'bold 9px system-ui');
  }

  civilians(c, state, ui, layer = 0) {
    // Active preparation gives civilians real bodies (SPEC §16.31): draw them
    // where they are, like in battle. Before the first tick, the old
    // presentation-only commute stands in.
    const bodies = state.phase !== 'live' || (state.zombie.civilians ?? []).some(p => p.alive !== false && p.work && Number.isFinite(p.x));
    const chosen = ui.selectedCivilianId != null ? state.zombie.civilians?.find(p => p.id === ui.selectedCivilianId && p.alive !== false && !p.sheltered && Number.isFinite(p.x)) : null;
    if (chosen && (chosen.layer === 1 ? 1 : 0) === layer) {
      const tile = Math.floor(chosen.y) * ZOMBIE_SIZE + Math.floor(chosen.x), lift = layer ? (this.nav.deckHeight[tile] || CONFIG.zombie.wallHeight) * HEIGHT_PX : 0;
      const path = chosen.work?.path;
      if (path?.length) {
        c.save(); c.setLineDash([3, 3]); c.strokeStyle = '#ffce70b0'; c.lineWidth = 1.2; c.beginPath(); c.moveTo(chosen.x * TILE, chosen.y * TILE - lift);
        for (const n of path) { const deck = n >= N ? (this.nav.deckHeight[n % N] || CONFIG.zombie.wallHeight) * HEIGHT_PX : 0; c.lineTo(nodeX(n), nodeY(n) - deck); }
        c.stroke(); c.setLineDash([]); const end = path.at(-1), endLift = end >= N ? (this.nav.deckHeight[end % N] || CONFIG.zombie.wallHeight) * HEIGHT_PX : 0;
        c.strokeRect(nodeX(end) - 5, nodeY(end) - endLift - 5, 10, 10); c.restore();
      }
      c.strokeStyle = '#ffce70'; c.lineWidth = 1.5; c.beginPath(); c.ellipse(chosen.x * TILE, chosen.y * TILE - lift + 1, 7, 4, 0, 0, TAU); c.stroke();
    }
    // The rest of a multiple civilian selection (SPEC §16.45): rings, no routes.
    for (const id of ui.civilianIds ?? []) {
      if (id === ui.selectedCivilianId) continue;
      const p = state.zombie.civilians?.find(q => q.id === id && q.alive !== false && !q.sheltered && Number.isFinite(q.x));
      if (!p || (p.layer === 1 ? 1 : 0) !== layer) continue;
      const tile = Math.floor(p.y) * ZOMBIE_SIZE + Math.floor(p.x), lift = layer ? (this.nav.deckHeight[tile] || CONFIG.zombie.wallHeight) * HEIGHT_PX : 0;
      c.strokeStyle = '#ffce70c0'; c.lineWidth = 1.2; c.beginPath(); c.ellipse(p.x * TILE, p.y * TILE - lift + 1, 7, 4, 0, 0, TAU); c.stroke();
    }
    if (bodies) {
      for (const person of state.zombie.civilians ?? []) if (person.alive !== false && !person.sheltered && Number.isFinite(person.x) && Number.isFinite(person.y) && (person.layer === 1 ? 1 : 0) === layer) this.civilian(c, person.x, person.y, person.id, person.evacuation?.blocked || person.work?.warned, person, layer);
      return;
    }
    // Routes already carry the simulation's figure cap and cached ground
    // graph. This ping-pong is presentation time only; workers never move sim.
    for (const route of ui.economy?.routes ?? ui.economy?.commutes ?? []) {
      const path = route.path; if (!path?.length) continue;
      const length = Math.max(1, path.length - 1), phase = (this.time * 1.2 + route.id * .73) % (length * 2), at = Math.min(path.length - 1, phase <= length ? phase : length * 2 - phase);
      const i = Math.floor(at), a = path[i], b = path[Math.min(path.length - 1, i + 1)], f = at - i;
      const deck = a >= N ? 1 : 0; if (deck !== layer) continue;
      this.civilian(c, a % N % ZOMBIE_SIZE + .5 + (b % N % ZOMBIE_SIZE - a % N % ZOMBIE_SIZE) * f, Math.floor(a % N / ZOMBIE_SIZE) + .5 + (Math.floor(b % N / ZOMBIE_SIZE) - Math.floor(a % N / ZOMBIE_SIZE)) * f, route.id, false, null, deck);
    }
  }

  economyOverlays(c, state, ui) {
    const economy = ui.economy, debug = ui.debug?.open ? economy?.debugRoutes : null, debugView = ui.debug?.economyView?.();
    const supplyOn = economy?.logisticsVisible || debug?.has('supply') || debugView?.supply, workersOn = economy?.logisticsVisible || debug?.has('workers') || debugView?.workers;
    const selected = state.zombie.structures.find(s => s.id === ui.selectedStructureId && SETTLEMENT.has(s.type));
    if (!supplyOn && !workersOn && !selected) return;
    const supply = logistics(state);
    c.save();
    const routeLine = (path, color, dash) => {
      if (!path?.length) return;
      c.strokeStyle = '#172923bb'; c.lineWidth = 3; c.setLineDash(dash); c.beginPath(); path.forEach((n, i) => { const y = nodeY(n) - (n >= N ? (this.nav.deckHeight[n % N] || CONFIG.zombie.wallHeight) * HEIGHT_PX : 0); i ? c.lineTo(nodeX(n), y) : c.moveTo(nodeX(n), y); }); c.stroke();
      c.strokeStyle = color; c.lineWidth = 1.3; c.stroke();
    };
    if (workersOn) for (const route of economy?.routes ?? economy?.commutes ?? []) routeLine(route.path, '#e3c78e', [1, 4]);
    // Follow the cached supply-distance gradient, rather than running another
    // pathfinder. Rebuild these display paths only when that cache changes.
    if (supplyOn || selected) {
      if (this.supplyRoutesSource !== supply) {
        this.supplyRoutesSource = supply; this.supplyRoutes = [];
        for (const [id, pieces] of this.buildings) {
          const first = pieces[0]; if (first.hp <= 0 || !['farm', 'house'].includes(first.type)) continue;
          const access = buildingAccess(state, pieces)[0]; if (!access) continue;
          const targets = first.type === 'farm' ? pieces.map(p => p.y * ZOMBIE_SIZE + p.x) : [...new Set(pieces.flatMap(p => groundNeighbours(p.y * ZOMBIE_SIZE + p.x)))];
          const path = supplyTrace(supply, access.store, targets); if (!path) continue;
          this.supplyRoutes.push({ id, store: access.store.id, type: first.type, path });
        }
      }
      for (const route of this.supplyRoutes) if (supplyOn || route.id === selected?.building || route.store === selected?.building) routeLine(route.path, route.type === 'farm' ? '#a4d799' : '#8fcfe5', route.type === 'farm' ? [6, 3] : []);
    }
    c.restore();
  }

  entranceArrow(c,x,y,dir,color='#d5ffe9'){
    const [dx,dy]=({n:[0,-1],e:[1,0],s:[0,1],w:[-1,0]})[dir]??[0,-1],cx=x+10,cy=y+10;
    line(c,cx-dx*3,cy-dy*3,cx+dx*7,cy+dy*7,'#192b29',3.5);
    line(c,cx-dx*3,cy-dy*3,cx+dx*7,cy+dy*7,color,1.5);
    c.fillStyle=color;c.beginPath();c.moveTo(cx+dx*8,cy+dy*8);c.lineTo(cx+dx*3-dy*3,cy+dy*3+dx*3);c.lineTo(cx+dx*3+dy*3,cy+dy*3-dx*3);c.closePath();c.fill();
  }

  stairs(c,s){
    const x=s.x*TILE,y=s.y*TILE,angle=({n:Math.PI,e:-Math.PI/2,s:0,w:Math.PI/2})[s.dir]??Math.PI;
    // The recess and every tread stay inside this wall tile, including at height changes.
    c.save();c.beginPath();c.rect(x,y,TILE,TILE);c.clip();c.translate(x+10,y+10);c.rotate(angle);
    c.fillStyle='#263b40';c.fillRect(-6,-8,12,16);
    for(let i=0;i<6;i++){c.fillStyle=i%2?'#688b8e':'#a7c7c2';c.fillRect(-5,-7+i*2.5,10,1.8);}
    // Amber: in preparation, an entrance the garrison cannot walk to.
    c.restore();this.entranceArrow(c,x,y,s.dir,this.cutStairs?.has(s.id)?'#ffb35c':undefined);
    if(s.type==='highstairs')this.label(c,'3',x+3,y+4,'#effaff','bold 6px system-ui');
  }

  // A recess in the high anchor, descending only to the adjoining flat deck.
  // Project each tread at its own height: the opening never reaches ground.
  landing(c,s,height=CONFIG.zombie.highWallHeight){
    const [dx,dy]=({n:[0,-1],e:[1,0],s:[0,1],w:[-1,0]})[s.dir],cx=(s.x+.5)*TILE,cy=s.y*TILE+(dy?15:14);
    const point=(u,v)=>[cx-dy*u+dx*v,cy+dx*u+dy*v-(height-Math.max(0,v)/10)*HEIGHT_PX];
    c.fillStyle='#182b34';c.strokeStyle='#263d4b';c.lineWidth=2;
    c.beginPath();for(const [i,[u,v]] of [[-6,-3],[6,-3],[6,10],[-6,10]].entries()){const p=point(u,v);i?c.lineTo(...p):c.moveTo(...p);}c.closePath();c.fill();c.stroke();
    for(let i=0;i<4;i++){
      const a=point(-5,i*2.5),b=point(5,i*2.5),d=point(-5,(i+1)*2.5),e=point(5,(i+1)*2.5);
      c.fillStyle=i%2?'#8098a4':'#b9cbd0';c.beginPath();c.moveTo(...a);c.lineTo(...b);c.lineTo(...e);c.lineTo(...d);c.closePath();c.fill();
      line(c,...a,...b,'#e1eef0',1);
    }
    const a=point(-5,10),b=point(5,10);line(c,...a,...b,'#ddc58c',1.5);
  }

  halfwall(c,s,ui){
    const x=s.x*TILE,y=s.y*TILE;
    // A fallen segment is a gap with a few loose stones, never a low band.
    if(s.destroyed||s.hp<=0){for(let i=0;i<4;i++){c.fillStyle=i%2?'#8a8b7299':'#6c6a5699';c.fillRect(x+3+hash(s.x,s.y,i)*12,y+4+hash(s.x,s.y,i+4)*12,3,2);}return;}
    const shape=halfWallShape(halfWallMask(this.nav,s.x,s.y));
    c.fillStyle='#20291d70';for(const [px,py,w,h] of shape.top)c.fillRect(x+px+(shape.across?0:3),y+py+(shape.across?6:2),w,h);
    c.fillStyle='#74775f';for(const [px,py,w,h] of shape.faces)c.fillRect(x+px,y+py,w,h);
    c.fillStyle='#b0b196';for(const [px,py,w,h] of shape.top)c.fillRect(x+px,y+py,w,h);
    // Paler capstones and joints, at a spacing that runs on across tiles.
    c.fillStyle='#c4c2a3';
    for(const [px,py,w,h] of shape.top){if(w>=h){for(let i=Math.ceil(px/10)*10;i<px+w;i+=10)c.fillRect(x+i,y+py+1,Math.min(5,px+w-i),h-2);}else for(let i=Math.ceil(py/10)*10;i<py+h;i+=10)c.fillRect(x+px+1,y+i,w-2,Math.min(5,py+h-i));}
    c.strokeStyle='#5a5d49';c.lineWidth=1;c.beginPath();for(const [ax,ay,bx,by] of shape.edges){c.moveTo(x+ax,y+ay);c.lineTo(x+bx,y+by);}c.stroke();
    if(s.hp<s.maxHp){c.fillStyle='#242e26';c.fillRect(x+2,y+17,16,2);c.fillStyle='#e5a479';c.fillRect(x+2,y+17,16*s.hp/s.maxHp,2);}
    if(s.id===ui.selectedStructureId){c.strokeStyle='#ffce70';c.lineWidth=2;c.strokeRect(x-1,y+4,22,15);}
  }

  ditch(c,s,ui){
    // Depth reads from the shadowed back wall and the dark floor: both shrink
    // as bodies settle in, until a full trench is a level, filled seam.
    const tile=s.y*ZOMBIE_SIZE+s.x,x=s.x*TILE,y=s.y*TILE,mass=isVisiblePoint(this.state,s.x,s.y)?this.state.zombie.corpses[tile]??0:seenHeapMass(this.state,tile),fill=Math.min(1,mass/CONFIG.zombie.ditchFillMass),depth=1-fill;
    const mix=(a,b,t)=>`rgb(${a.map((v,i)=>Math.round(v+(b[i]-v)*t)).join(',')})`;
    c.fillStyle='#403d2a';c.fillRect(x,y,TILE,TILE);
    c.fillStyle=mix([23,30,25],[74,68,47],fill);c.fillRect(x+2,y+2,16,16);
    if(depth>0){
      const wall=2+depth*9;
      c.fillStyle=mix([12,16,13],[56,52,36],fill);c.fillRect(x+2,y+2,16,wall);
      c.fillStyle='#686045';c.fillRect(x+2,y+2,2,16);c.fillRect(x+2,y+2,16,1.5);
      c.fillStyle='rgba(0,0,0,.25)';c.fillRect(x+16,y+2+wall,2,16-wall);
    }
    if(fill){
      // Bodies settle from the floor up, as lumps rather than a flat sheet.
      const top=y+18-fill*14;
      c.fillStyle=`rgba(118,104,70,${.45+fill*.45})`;c.fillRect(x+3,top,14,y+18-top);
      c.fillStyle='rgba(158,140,96,.55)';
      for(let i=0;i<Math.ceil(fill*5);i++){const bx=x+4+(i*7%11),by=top+1+(i*5%Math.max(1,y+16-top));c.fillRect(bx,by,4,2);}
    }
    if(fill>=1){c.strokeStyle='rgba(30,26,16,.55)';c.lineWidth=1;c.strokeRect(x+2.5,y+2.5,15,15);}
    if(s.id===ui.selectedStructureId){c.strokeStyle='#ffce70';c.lineWidth=2;c.strokeRect(x+.5,y+.5,19,19);}
  }

  // A buried powder keg: a squat barrel in a shallow pit with a fuse lamp that
  // blinks slowly when armed and fast while the proximity trigger confirms.
  charge(c, s, ui) {
    const x = s.x * TILE + 10, y = s.y * TILE + 11, selected = s.id === ui.selectedStructureId;
    c.fillStyle = '#1b2318a0'; c.beginPath(); c.ellipse(x, y + 5, 8, 3.5, 0, 0, TAU); c.fill();
    c.fillStyle = '#6d4a2a'; c.fillRect(x - 5.5, y - 5, 11, 10);
    c.fillStyle = '#8a5f37'; c.fillRect(x - 5.5, y - 5, 11, 3);
    line(c, x - 5.5, y - 1, x + 5.5, y - 1, '#3b2a1a', 1.2); line(c, x - 5.5, y + 3, x + 5.5, y + 3, '#3b2a1a', 1.2);
    c.strokeStyle = '#2a1d12'; c.lineWidth = 1; c.strokeRect(x - 5, y - 4.5, 10, 9.5);
    line(c, x, y - 5, x + 3, y - 9, '#c9b98a', 1.2);
    const rate = s.state === 'triggering' ? 18 : s.mode === 'manual' ? 2 : 4, lit = Math.sin(this.time * rate) > 0;
    circle(c, x + 3, y - 9, s.state === 'triggering' ? 2.6 : 1.8, lit ? (s.state === 'triggering' ? '#ff5a3a' : s.mode === 'manual' ? '#7fd3ff' : '#ffc24a') : '#5a4a2a');
    if (selected) { c.strokeStyle = '#ffce70'; c.lineWidth = 2; c.strokeRect(s.x * TILE + .5, s.y * TILE + .5, 19, 19); }
  }

  // Detection and blast radii, only while a charge is selected, hovered, or
  // about to be placed: never a permanent clutter on the field.
  chargeRadii(c, z, ui) {
    const C = CONFIG.zombie.charge, shown = [];
    const hovered = ui.hover && this.byTile?.get(ui.hover.y * ZOMBIE_SIZE + ui.hover.x);
    for (const s of z.structures) if (s.type === 'charge' && (s.id === ui.selectedStructureId || s === hovered)) shown.push({ x: s.x, y: s.y, s });
    if (ui.tool === 'charge' && ui.hover && this.state.phase === 'live') shown.push({ x: ui.hover.x, y: ui.hover.y, s: null });
    for (const { x, y, s } of shown) {
      const cx = (x + .5) * TILE, cy = (y + .5) * TILE;
      const grad = c.createRadialGradient(cx, cy, 0, cx, cy, C.blastRadius * TILE);
      grad.addColorStop(0, '#ff6a3a55'); grad.addColorStop(1, '#ff6a3a08');
      c.fillStyle = grad; c.beginPath(); c.arc(cx, cy, C.blastRadius * TILE, 0, TAU); c.fill();
      c.strokeStyle = '#ff9a6ad0'; c.lineWidth = 1.5; c.beginPath(); c.arc(cx, cy, C.blastRadius * TILE, 0, TAU); c.stroke();
      c.strokeStyle = '#ffe08ac0'; c.lineWidth = 1.2; c.setLineDash([4, 3]); c.beginPath(); c.arc(cx, cy, C.detectRadius * TILE - 2, 0, TAU); c.stroke(); c.setLineDash([]);
      if (s && s.state !== 'detonated') {
        const text = `${s.detected ?? 0} / ${s.threshold}${s.mode === 'manual' ? ' · manual' : ''}`;
        this.label(c, text, cx, cy - C.blastRadius * TILE - 6, s.state === 'triggering' ? '#ffb39a' : '#ffe9b5', 'bold 8px system-ui');
      }
    }
  }

  // Blast marks stay for the siege; they are cheap filled ellipses.
  scorches(c, z, state) {
    for (const b of z.blasts ?? []) {
      if (!isVisiblePoint(state, b.x, b.y)) continue;
      const age = state.time - b.t, x = b.x * TILE, y = b.y * TILE;
      c.fillStyle = `rgba(22,18,12,${Math.max(.28, .6 - age * .05)})`;
      c.beginPath(); c.ellipse(x, y, b.radius * TILE * .55, b.radius * TILE * .45, (b.id % 7) * .4, 0, TAU); c.fill();
      c.fillStyle = 'rgba(40,30,20,.35)'; c.beginPath(); c.ellipse(x, y, b.radius * TILE * .85, b.radius * TILE * .7, (b.id % 5) * .6, 0, TAU); c.fill();
    }
  }

  // Flash, shock ring, dust and debris. Every particle is a closed-form
  // function of the blast's age and id: no particle state, no physics, a hard
  // cap of 24 debris chips and 6 dust puffs per blast for 1.6 s.
  blasts(c, z, state) {
    for (const b of z.blasts ?? []) {
      if (!isVisiblePoint(state, b.x, b.y)) continue;
      const age = state.time - b.t;
      if (age < 0 || age > 1.6) continue;
      const x = b.x * TILE, y = b.y * TILE, R = b.radius * TILE;
      if (age < .14) { c.fillStyle = `rgba(255,240,190,${.85 * (1 - age / .14)})`; c.beginPath(); c.arc(x, y, R * (.6 + age * 3), 0, TAU); c.fill(); }
      if (age < .55) {
        const p = age / .55;
        c.strokeStyle = `rgba(255,170,90,${.9 * (1 - p)})`; c.lineWidth = 4 * (1 - p) + 1;
        c.beginPath(); c.arc(x, y, R * (.25 + p), 0, TAU); c.stroke();
        c.fillStyle = `rgba(255,120,40,${.45 * (1 - p)})`; c.beginPath(); c.arc(x, y, R * .5 * (1 - p * .5), 0, TAU); c.fill();
      }
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * TAU + b.id, p = Math.min(1, age / 1.6), d = R * (.2 + .7 * Math.sqrt(p));
        c.fillStyle = `rgba(120,108,88,${.42 * (1 - p)})`;
        c.beginPath(); c.arc(x + Math.cos(a) * d, y + Math.sin(a) * d * .8 - age * 6, 6 + 10 * p, 0, TAU); c.fill();
      }
      if (age < .9) {
        c.fillStyle = '#3a3226';
        for (let i = 0; i < 24; i++) {
          const h = Math.imul(b.id * 97 + i, 2654435761) >>> 0, a = (h % 628) / 100, v = R * (1.2 + (h >>> 10) % 100 / 60);
          const px = x + Math.cos(a) * v * age, py = y + Math.sin(a) * v * age * .7 - (70 * age - 90 * age * age);
          c.fillRect(px - 1.2, py - 1.2, 2.4, 2.4);
        }
      }
    }
  }

  deckCoverage(c,data){
    for(let n=0;n<N;n++)if(this.nav.deckHeight[n]){const count=data.deckCounts[n],x=(n%ZOMBIE_SIZE)*TILE,y=Math.floor(n/ZOMBIE_SIZE)*TILE-this.nav.deckHeight[n]*HEIGHT_PX+10;c.fillStyle=count?'#75f0d7':'#f0846b';c.fillRect(x+6,y+1,8,4);c.strokeStyle='#172b29';c.lineWidth=1;c.strokeRect(x+5.5,y+.5,9,5);}
  }

  // The keep as a fortified apartment block seen from above (DESIGN_DECISIONS
  // 2026-12-28): a flat concrete roof inside a low parapet, its south face
  // showing the storeys, and each keep level's improvised armour.
  keep(c, k) {
    const x = k.x * TILE, y = k.y * TILE, w = k.w * TILE, h = k.h * TILE;
    const level = k.level ?? 1, front = 9;
    c.fillStyle = '#16221b80'; c.fillRect(x + 5, y + 8, w + 2, h + 2);
    // Junk bastions sit behind the block at the corners (level 5).
    if (level >= 5) {
      for (const [bx, by] of [[x - 7, y - 7], [x + w - 7, y - 7], [x - 7, y + h - 13], [x + w - 7, y + h - 13]]) {
        c.fillStyle = '#6f6c63'; c.fillRect(bx, by, 14, 14);
        c.fillStyle = '#9b8a63'; c.fillRect(bx + 1, by + 3, 12, 3); c.fillRect(bx + 1, by + 7, 12, 3);
        for (let i = 0; i < 4; i++) { c.fillStyle = i % 2 ? '#8a918e' : '#8d5a3f'; c.fillRect(bx + i * 3.5, by - 2 + (i % 2), 3, 3); }
      }
    }
    // South face: three storeys of concrete, slab lines and windows.
    c.fillStyle = '#6f6c63'; c.fillRect(x, y + h - front, w, front);
    line(c, x, y + h - front + 3, x + w, y + h - front + 3, '#a19c8f', 1);
    line(c, x, y + h - front + 6, x + w, y + h - front + 6, '#a19c8f', 1);
    for (let i = 0; i < k.w; i++) {
      const wx = x + i * TILE;
      const open = this.windowOpen?.has(`${k.x + i},south`);
      c.fillStyle = open ? '#121915' : '#7d4c36'; c.fillRect(wx + 7, y + h - front, 6, 3);
      c.fillStyle = '#9a7a55'; c.fillRect(wx + 6.5, y + h - front + 4, 7, 1.2);
      if (level >= 2) { for (let r = 0; r < 6; r++) { c.fillStyle = r % 2 ? '#8a918e' : '#7d4c36'; c.fillRect(wx + 1 + r * 3.1, y + h - 2.5, 2, 2.5); } }
      if (level >= 4) { c.fillStyle = '#5a6461'; c.fillRect(wx + 2, y + h - front + 3.5, 3.5, 2.5); c.fillRect(wx + 14.5, y + h - front + 3.5, 3.5, 2.5); }
    }
    // Flat roof: concrete, tar-sealed seams, a low parapet and murder holes.
    c.fillStyle = '#7b7972'; c.fillRect(x, y, w, h - front);
    for (let i = 1; i < k.w; i++) line(c, x + i * TILE, y + 2, x + i * TILE, y + h - front - 1, '#2b2c2a', .8);
    for (let i = 1; i < k.h; i++) line(c, x + 2, y + i * TILE - 3, x + w - 2, y + i * TILE - 3, '#2b2c2a', .8);
    c.strokeStyle = '#a7a296'; c.lineWidth = 2.4; c.strokeRect(x + 1.2, y + 1.2, w - 2.4, h - front - 2.4);
    c.fillStyle = '#1d1f1c';
    for (let i = 0; i < k.w; i++) { c.fillRect(x + i * TILE + 4, y + 3, 3, 1.4); c.fillRect(x + i * TILE + 13, y + 3, 3, 1.4); c.fillRect(x + i * TILE + 4, y + h - front - 4.4, 3, 1.4); c.fillRect(x + i * TILE + 13, y + h - front - 4.4, 3, 1.4); }
    // Rooftop clutter in the south-east corner: a vent box and a cowl.
    c.fillStyle = '#8a918e'; c.fillRect(x + w - 15, y + h - front - 13, 8, 6);
    c.fillStyle = '#5a6461'; c.fillRect(x + w - 15, y + h - front - 13, 8, 1.5);
    circle(c, x + w - 4.5, y + h - front - 6, 1.8, '#7d4c36');
    // Razor wire coiled along the parapet (level 3).
    if (level >= 3) {
      c.strokeStyle = '#c3c8c4'; c.lineWidth = .8; c.beginPath();
      for (let i = 0; i <= w; i += 3) c.lineTo(x + i, y - .5 + (i / 3 % 2 ? 1.6 : -.6));
      c.stroke();
    }
    if (level >= 4) {
      const mounts = level >= 5 ? [[6, 6], [w - 6, 6], [6, h - 16], [w - 6, h - 16]] : [[6, 6], [w - 6, 6]];
      for (const [mx, my] of mounts) { c.fillStyle = '#34443d'; c.beginPath(); c.arc(x + mx, y + my, 4, 0, Math.PI * 2); c.fill(); c.strokeStyle = '#c1c4a5'; c.lineWidth = 1; c.stroke(); }
    }
  }

  // Garrison flag (DESIGN_DECISIONS 2026-12-28) on the keep's north-west
  // corner: hoisted while any firing window is manned, struck when none is.
  // Drawn over units so it reads at normal zoom.
  keepFlag(c, state) {
    const k = state.zombie.keep, now = performance.now();
    const target = flagRaised(state) ? 1 : 0;
    // Snap on a new campaign or after a gap in drawing (e.g. the Commander
    // view was up), so both perspectives agree the moment they are shown.
    if (this.flagState?.state !== state || now - this.flagState.at > 500) this.flagState = { state, lift: target, at: now };
    const f = this.flagState, step = Math.min(.1, (now - f.at) / 1000) / 1.6;
    f.lift += Math.max(-step, Math.min(step, target - f.lift)); f.at = now;
    const px = k.x * TILE + 5, base = k.y * TILE + 4, top = base - 30, lift = f.lift;
    line(c, px, base, px, top, '#1b1f1d', 3.2); line(c, px, base, px, top, '#8d948c', 1.6);
    c.fillStyle = '#c9c2a0'; c.fillRect(px - 2, top - 2, 4, 3);
    const fy = base - 9 + (top + 2 - (base - 9)) * lift, wave = Math.sin(now / 260) * 1.6 * lift;
    const fw = 8 + 9 * lift, fh = 5 + 3 * lift;
    c.fillStyle = '#1c120f';
    c.beginPath(); c.moveTo(px + 1, fy - 1); c.lineTo(px + 2 + fw, fy - 1 + wave); c.lineTo(px + 2 + fw - 2.5, fy + fh / 2 + 1); c.lineTo(px + 2 + fw, fy + fh + 1 + wave); c.lineTo(px + 1, fy + fh + 1 + (1 - lift) * 3); c.fill();
    c.fillStyle = lift > .5 ? '#b8382b' : '#7d3a30';
    c.beginPath(); c.moveTo(px + 1, fy); c.lineTo(px + 1 + fw, fy + wave); c.lineTo(px + 1 + fw - 2.5, fy + fh / 2); c.lineTo(px + 1 + fw, fy + fh + wave); c.lineTo(px + 1, fy + fh + (1 - lift) * 3); c.fill();
    c.fillStyle = '#e3d6a6'; c.fillRect(px + 1 + fw * .45, fy + .5 + wave * .45, 1.6, fh - 1);
  }

  // The keep's own entrance on its south face, and the head of its internal
  // stair on the roof tile above. A battered door shows splits and an HP bar;
  // a broken one is a dark, splintered opening.
  door(c, k, phase) {
    const d = keepDoor(k), door = k.door ?? { hp: 1, maxHp: 1 };
    const cx = (d.x + .5) * TILE, face = (d.roofY + 1) * TILE - 7;
    c.fillStyle = '#3d463f'; c.beginPath(); c.moveTo(cx - 8, face + 9); c.lineTo(cx - 8, face - 4); c.arc(cx, face - 4, 8, Math.PI, 0); c.lineTo(cx + 8, face + 9); c.fill();
    if (door.hp > 0) {
      c.fillStyle = '#7a5532'; c.beginPath(); c.moveTo(cx - 6, face + 9); c.lineTo(cx - 6, face - 3); c.arc(cx, face - 3, 6, Math.PI, 0); c.lineTo(cx + 6, face + 9); c.fill();
      line(c, cx - 2, face - 7, cx - 2, face + 9, '#4b321d', 1); line(c, cx + 2, face - 7, cx + 2, face + 9, '#4b321d', 1);
      c.fillStyle = '#2b2622'; c.fillRect(cx - 6, face - 1, 12, 1.6); c.fillRect(cx - 6, face + 5, 12, 1.6);
      if ((k.level ?? 1) >= 2) { c.fillStyle = '#a4a68e'; c.fillRect(cx - 6, face + 1, 12, 2); if (k.level >= 5) c.fillRect(cx - 6, face - 5, 12, 2); }
      const damage = 1 - door.hp / door.maxHp;
      for (let i = 0; i < Math.ceil(damage * 4); i++) line(c, cx - 4 + i * 2.5, face - 4 + i * 2, cx - 1 + i * 2.5, face + 1 + i * 2, '#1c140d', 1.2);
      if (damage > 0) { c.fillStyle = '#242e26'; c.fillRect(cx - 9, face + 11, 18, 2.5); c.fillStyle = '#e5a479'; c.fillRect(cx - 9, face + 11, 18 * door.hp / door.maxHp, 2.5); }
    } else {
      c.fillStyle = '#0f1310'; c.beginPath(); c.moveTo(cx - 6, face + 9); c.lineTo(cx - 6, face - 3); c.arc(cx, face - 3, 6, Math.PI, 0); c.lineTo(cx + 6, face + 9); c.fill();
      for (let i = 0; i < 4; i++) line(c, cx - 7 + i * 4, face + 8, cx - 5 + i * 4 + (i % 2 ? 3 : -3), face + 13, i % 2 ? '#6d4b2e' : '#8a6339', 2);
    }
    // Stair head: three steps descending into the roof.
    const sx = d.roofX * TILE, sy = d.roofY * TILE;
    c.fillStyle = '#2f3c37cc'; c.fillRect(sx + 5, sy + 4, 10, 9);
    for (let i = 0; i < 3; i++) line(c, sx + 6, sy + 6 + i * 3, sx + 14, sy + 6 + i * 3, door.hp > 0 ? '#cfe3d6' : '#ffb59a', 1.2);
    if (phase === 'live') this.label(c, '▲ DOOR', cx, (d.y + 1) * TILE - 2, '#e8dcb0', 'bold 7px system-ui');
  }

  // Free keep-roof positions while archers are selected in preparation.
  roofSlots(c, z) {
    const k = z.keep, cap = CONFIG.zombie.roofCapacity;
    const held = new Set(z.archers.filter(a => a.hp > 0 && a.layer === 1).map(a => Math.floor(a.y) * ZOMBIE_SIZE + Math.floor(a.x)));
    let left = cap - z.archers.filter(a => a.hp > 0 && a.layer === 1 && a.x >= k.x && a.x < k.x + k.w && a.y >= k.y && a.y < k.y + k.h).length;
    for (let y = k.y; y < k.y + k.h; y++) for (let x = k.x; x < k.x + k.w; x++) {
      if (left <= 0 || held.has(y * ZOMBIE_SIZE + x)) continue;
      left--;
      c.strokeStyle = '#a8f0dcaa'; c.lineWidth = 1.2; c.setLineDash([2, 2]);
      c.beginPath(); c.arc((x + .5) * TILE, (y + .5) * TILE - 4, 5, 0, TAU); c.stroke(); c.setLineDash([]);
    }
  }

  // Destination rings for a confirmed battle order, fading out.
  orderMarks(c, ui) {
    const m = ui.orderMarks, now = performance.now();
    if (!m || m.until < now) return;
    const a = Math.min(1, (m.until - now) / 600), rgb = m.kind === 'fallback' ? '159,240,201' : '255,228,160';
    for (const p of m.cells) {
      c.strokeStyle = `rgba(${rgb},${a})`; c.lineWidth = 1.6;
      c.beginPath(); c.ellipse((p.x + .5) * TILE, (p.y + .5) * TILE + 2, 7, 4.5, 0, 0, TAU); c.stroke();
      line(c, (p.x + .5) * TILE, (p.y + .5) * TILE - 6, (p.x + .5) * TILE, (p.y + .5) * TILE, `rgba(${rgb},${a})`, 1.4);
    }
  }

  // Drawn after archers so roof defenders never cover the keep's status.
  keepLabels(c, k, archers, zombies, battle, garrison = null) {
    const x = k.x * TILE, y = k.y * TILE, w = k.w * TILE, h = k.h * TILE;
    let occupants = 0, hostile = 0;
    for (const a of archers) if (a.hp > 0 && a.layer === 1 && a.x >= k.x && a.x < k.x + k.w && a.y >= k.y && a.y < k.y + k.h) occupants++;
    for (const a of zombies) if (a.hp > 0 && a.layer === 1 && a.x >= k.x && a.x < k.x + k.w && a.y >= k.y && a.y < k.y + k.h) hostile++;
    // In battle the HUD carries the keep's HP, so the name box over the north
    // face goes and the fight at its machicolations stays visible.
    if (!battle) {
      c.fillStyle = '#182d26ed'; c.fillRect(x - 8, y - 25, w + 16, 17);
      this.label(c, `KEEP  ${Math.ceil(k.hp)} / ${k.maxHp}`, x + w / 2, y - 13, '#f5e6b9', 'bold 9px system-ui');
    }
    c.fillStyle = '#293d31'; c.fillRect(x - 8, y - 8, w + 16, 3);
    c.fillStyle = k.hp / k.maxHp > .4 ? '#a5d0a1' : '#eb8467'; c.fillRect(x - 8, y - 8, (w + 16) * Math.max(0, k.hp / k.maxHp), 3);
    // Beside the keep, clear of the doorway on its south face; see-through in battle.
    if (battle) c.globalAlpha = .55;
    c.fillStyle = '#182d26eb'; c.fillRect(x + w + 4, y + h - 16, 58, 14);
    this.label(c, `ROOF ${occupants}/${CONFIG.zombie.roofCapacity}${hostile ? `  ! ${hostile}` : ''}`, x + w + 33, y + h - 6, hostile ? '#ffac8b' : '#c6e6d8', 'bold 9px system-ui');
    // Keep firing positions manned (SPEC §16.46), above the roof count.
    if (garrison?.posts) {
      c.fillStyle = '#182d26eb'; c.fillRect(x + w + 4, y + h - 32, 58, 14);
      this.label(c, `KEEP ${garrison.manned}/${garrison.posts}`, x + w + 33, y + h - 22, garrison.manned ? '#e8dba6' : '#a8b3a8', 'bold 9px system-ui');
    }
    c.globalAlpha = 1;
  }

  // Heaps are cached off-screen and redrawn only when a body is added or the
  // walls change. Live pulses for near-climbable and climbable piles are cheap
  // per-frame overlays on top.
  drawPiles(c, state, ui) {
    const z = state.zombie, actualHeights = ui.observation?.pileHeights;
    const counts = this.heapCounts, heights = this.heapHeights;
    let sum = 0, weighted = 0;
    for (let n = 0; n < N; n++) {
      const v = z.debug?.fogOff || z.fog?.visible[n] ? 2 : z.fog?.explored[n] ? 1 : 0;
      counts[n] = v === 2 ? z.corpses[n] ?? 0 : v === 1 ? seenHeapMass(state, n) : 0;
      heights[n] = v === 2 ? actualHeights?.[n] ?? counts[n] : Math.max(0, counts[n] - (this.byTile.get(n)?.type === 'ditch' ? CONFIG.zombie.ditchFillMass : 0));
      if (counts[n]) { sum += counts[n]; weighted = (weighted + counts[n] * (n + 1)) % 1e9; }
    }
    const key = `${sum}:${weighted}:${z.structureRevision}:${z.fog?.revision}:${!!z.debug?.fogOff}`;
    if (key !== this.pileKey) { this.pileKey = key; this.paintPiles(counts, heights, z); }
    if (sum) c.drawImage(this.piles, 0, 0);
    if (!heights || ui.camera.zoom <= VIEW.height / (ZOMBIE_SIZE * TILE)) return;
    const pulse = .5 + .5 * Math.sin(this.time * 5);
    for (let n = 0; n < N; n++) {
      if (!z.debug?.fogOff && !z.fog?.visible[n]) continue;
      const p = heights[n] / this.pileThreshold(n);
      if (p < .8) continue;
      // A heap beneath a standing walkway climbs straight up to its deck (SPEC §16.26).
      const over = this.byTile?.get(n), under = over?.type === 'walkway' && !over.destroyed && over.hp > 0;
      if (!this.leanOf(n) && !under) continue;
      const x = nodeX(n), y = nodeY(n), lean = this.leanOf(n) ?? [0, 0];
      const mx = x + lean[0] * 6, my = y + lean[1] * 6, horizontal = lean[0] !== 0;
      c.beginPath(); c.ellipse(mx, my + 1, horizontal ? 21 : 18, horizontal ? 18 : 21, 0, 0, TAU);
      if (p >= 1) { c.fillStyle = `rgba(255,110,70,${.1 + .12 * pulse})`; c.fill(); }
      else { c.strokeStyle = `rgba(255,190,90,${.3 + .35 * pulse})`; c.lineWidth = 1.3; c.setLineDash([4, 3]); c.stroke(); c.setLineDash([]); }
    }
  }

  // Direction from a ground tile toward the solid wall its heap leans on.
  leanOf(n) {
    const x = n % ZOMBIE_SIZE, y = Math.floor(n / ZOMBIE_SIZE);
    for (const [dx, dy] of [[0, 1], [0, -1], [1, 0], [-1, 0]]) {
      const o = this.byTile?.get((y + dy) * ZOMBIE_SIZE + x + dx);
      if (isTall(o) && !((o.type === 'gate' || o.type === 'highgate') && o.open)) return [dx, dy];
    }
    return null;
  }

  pileThreshold(n){const lean=this.leanOf(n);return lean?rampThreshold(this.nav,n+lean[0]+lean[1]*ZOMBIE_SIZE):CONFIG.zombie.rampAt;}

  paintPiles(counts, heights, z) {
    const c = this.piles.getContext('2d'); c.clearRect(0, 0, WORLD, WORLD);
    const order = [];
    for (let n = 0; n < N; n++) if (counts[n]) order.push(n);
    // Painter's order: higher rows first so southern heaps overlap northern ones.
    // A trench holds its first ditchFillMass bodies below ground (clipped to
    // the pit); only the excess heaps up above the filled trench.
    const capacity = CONFIG.zombie.ditchFillMass;
    for (const n of order) {
      const ditch=this.byTile.get(n)?.type==='ditch';
      if(!ditch){this.pile(c,n,counts[n],heights?.[n]??counts[n]);continue;}
      // Only the filled depth shows bodies; the empty part above stays a dark pit.
      const fill=Math.min(1,counts[n]/capacity),pit=TILE-4;
      c.save();c.beginPath();c.rect((n%ZOMBIE_SIZE)*TILE+2,Math.floor(n/ZOMBIE_SIZE)*TILE+2+pit*(1-fill),pit,pit*fill);c.clip();
      this.pile(c,n,Math.min(counts[n],capacity),0);c.restore();
      const excess=counts[n]-capacity;
      if(excess>0) this.pile(c,n,excess,heights?.[n]??excess);
    }
  }

  /**
   * One heap in five stages by climb progress (height / rampAt):
   * 0 scattered bodies, 1 small mound, 2 growing heap, 3 large pile leaning
   * on the wall, 4 a corpse ramp reaching the battlement top.
   */
  pile(c, n, count, height, lean = this.leanOf(n)) {
    const stage = pileStage(height,this.pileThreshold(n)), x = nodeX(n), y = nodeY(n), tx = n % ZOMBIE_SIZE, ty = Math.floor(n / ZOMBIE_SIZE);
    const [dx, dy] = lean ?? [0, 0], px = -dy, py = dx;
    const leanPx = [0, 2, 4, 7, 9][stage], lift = [0, 3, 7, 11, 14][stage], radius = [7, 9, 12, 15, 17][stage];
    const mx = x + dx * leanPx, my = y + dy * leanPx;
    if (stage === 4 && lean) {
      // A long heap from the plain up onto the parapet, lit along its spine.
      const cx = x + dx * 5, cy = y + dy * 5, angle = Math.atan2(dy, dx);
      c.fillStyle = '#16120e70'; c.beginPath(); c.ellipse(cx + 2, cy + 4, 20, 16, angle, 0, TAU); c.fill();
      c.fillStyle = '#5a4f3cf8'; c.beginPath(); c.ellipse(cx, cy, 20, 16, angle, 0, TAU); c.fill();
      c.strokeStyle = '#5b2b22dd'; c.lineWidth = 1.8; c.stroke();
      c.fillStyle = '#8a7a58'; c.beginPath(); c.ellipse(cx + dx * 4, cy + dy * 4 - 2, 12, 8, angle, 0, TAU); c.fill();
    } else if (stage >= 1) {
      // Earthy mound with a dark blood-soaked rim, lit on its upper face.
      c.fillStyle = '#16120e66'; c.beginPath(); c.ellipse(mx + 2, my + 4, radius, radius * .7, 0, 0, TAU); c.fill();
      c.fillStyle = ['', '#544a38dd', '#574c39ee', '#5a4f3cf6'][stage];
      c.beginPath(); c.ellipse(mx, my + 2, radius, radius * .72, 0, 0, TAU); c.fill();
      c.strokeStyle = '#5b2b22aa'; c.lineWidth = 1.2; c.stroke();
      c.fillStyle = '#7d6f5299'; c.beginPath(); c.ellipse(mx - 1, my - lift * .5, radius * .62, radius * .42, 0, 0, TAU); c.fill();
    }
    if (stage === 0) { c.fillStyle = '#5b2b2240'; c.beginPath(); c.ellipse(x, y + 2, 7, 4, 0, 0, TAU); c.fill(); }
    const bodies = Math.min(count, [3, 8, 14, 20, 26][stage] + (count > 20 ? 4 : 0));
    const palette = ['#9a9d7c', '#8a8f70', '#a59d80'], skin = '#c2bd98';
    for (let i = 0; i < bodies; i++) {
      const h1 = hash(tx, ty, i), h2 = hash(tx, ty, i + 31), h3 = hash(tx, ty, i + 67), t = bodies > 1 ? i / (bodies - 1) : 0;
      let bx, by;
      if (stage === 4 && lean) {
        const along = -13 + t * 30 + (h1 - .5) * 3, side = (h2 - .5) * 26 * (1 - t * .35);
        bx = x + dx * along + px * side; by = y + dy * along + py * side - t * 4;
      } else {
        const spread = radius * (1 - t * .45);
        bx = mx + (h1 - .5) * 2 * spread; by = my + (h2 - .5) * 1.4 * spread - lift * t;
      }
      const a = h3 * TAU, ca = Math.cos(a), sa = Math.sin(a);
      // Limbs, then torso and head: a sprawled body silhouette.
      c.strokeStyle = '#20261a'; c.lineWidth = 1.6; c.beginPath();
      c.moveTo(bx + ca * 2.5, by + sa * 2.5); c.lineTo(bx + Math.cos(a + .7) * 7, by + Math.sin(a + .7) * 7);
      c.moveTo(bx + ca * 2.5, by + sa * 2.5); c.lineTo(bx + Math.cos(a - .8) * 6.5, by + Math.sin(a - .8) * 6.5);
      c.moveTo(bx - ca * 3, by - sa * 3); c.lineTo(bx - Math.cos(a + .35) * 7.5, by - Math.sin(a + .35) * 7.5);
      c.moveTo(bx - ca * 3, by - sa * 3); c.lineTo(bx - Math.cos(a - .35) * 7.5, by - Math.sin(a - .35) * 7.5);
      c.stroke();
      c.fillStyle = palette[i % 3]; c.beginPath(); c.ellipse(bx, by, 4.3, 2.3, a, 0, TAU); c.fill();
      c.strokeStyle = '#1b2014'; c.lineWidth = 1.1; c.stroke();
      c.fillStyle = skin; c.beginPath(); c.arc(bx + ca * 5.4, by + sa * 5.4, 2, 0, TAU); c.fill(); c.stroke();
    }
    if (stage === 4 && lean) {
      // Chevrons point up the slope: this heap is a way onto the wall.
      for (let k = 0; k < 2; k++) {
        const along = -2 + k * 6, cx = x + dx * along, cy = y + dy * along - 1;
        c.strokeStyle = '#ffd59a'; c.lineWidth = 1.4; c.beginPath();
        c.moveTo(cx + px * 3 - dx * 1.5, cy + py * 3 - dy * 1.5); c.lineTo(cx + dx * 1.5, cy + dy * 1.5); c.lineTo(cx - px * 3 - dx * 1.5, cy - py * 3 - dy * 1.5); c.stroke();
      }
    }
  }

  entries(c, entries, blocked = []) {
    for (const e of entries) {
      const x = (e.x + .5) * TILE, y = (e.y + .5) * TILE, danger = blocked.includes(e.id);
      circle(c, x, y, 13 + Math.sin(this.time * 3) * 1.5, danger ? '#e8755a44' : '#e0ba7044');
      c.strokeStyle = danger ? '#ff9877' : '#ecd399'; c.lineWidth = danger ? 3 : 1.8; c.beginPath(); c.arc(x, y, 9, 0, TAU); c.stroke();
      this.label(c, danger ? '!' : '▼', x, y + 4, danger ? '#ffd3b4' : '#ffe6ac', 'bold 12px system-ui');
      const lx = Math.max(77, Math.min(WORLD - 77, x)), ly = e.edge === 'south' ? y - 22 : y + 30;
      c.fillStyle = '#1b2b23ed'; c.fillRect(lx - 73, ly - 11, 146, 17);
      this.label(c, danger ? 'SEALED · HORDE WILL BREACH' : e.name.toUpperCase(), lx, ly + 1, danger ? '#ffad89' : '#e7c78e', '600 9px system-ui');
    }
  }

  // Screen-space signposts only: no DOM hit target and no pointer capture.
  entryArrows(c, state, ui) {
    const z = state.zombie, cam = ui.camera, entries = ui.observation?.entries ?? z.entries ?? [];
    if (state.phase !== 'live') return;
    // During a major horde only entries still sending zombies are signposted.
    const threatened = new Set(), active = !!z.horde?.active;
    if (active) {
      // The schedule and the horde retain spawn order throughout battle.
      for (let i = 0; i < (z.schedule?.length ?? 0); i++) {
        const unit = z.zombies[i];
        // Entries are announced briefing information, not live positions (fog keeps them).
        if (i >= z.spawnIndex || unit?.hp > 0 && !unit.neutralised) threatened.add(z.schedule[i].id);
      }
    }
    const k = Math.min(1.8, VIEW.width / (this.canvas.getBoundingClientRect?.().width || VIEW.width));
    const cx = VIEW.width / 2, cy = VIEW.height / 2, left = 22 * k, right = VIEW.width - left;
    const top = 16 * k, bottom = VIEW.height - 16 * k, marks = [];
    const feed = ui.command?.el?.feed, showing = feed && !feed.hidden && feed.offsetWidth;
    const feedRight = showing ? (feed.offsetWidth + 40) * k : 0, feedBottom = showing ? (feed.offsetHeight + 30) * k : 0;
    const compass = { 'north-west': 'NW', 'north-east': 'NE', 'east-north': 'ENE', 'east-south': 'ESE', 'south-east': 'SE', 'south-west': 'SW', 'west-south': 'WSW', 'west-north': 'WNW' };
    for (const e of entries) {
      if (active && !threatened.has(e.id)) continue;
      const x = ((e.x + .5) * TILE - cam.x) * cam.zoom, y = ((e.y + .5) * TILE - cam.y) * cam.zoom;
      if (x >= 0 && x <= VIEW.width && y >= 0 && y <= VIEW.height) continue;
      const dx = x - cx, dy = y - cy, tx = dx ? (dx < 0 ? left - cx : right - cx) / dx : Infinity;
      const ty = dy ? (dy < 0 ? top - cy : bottom - cy) / dy : Infinity, t = Math.min(tx, ty);
      const mx = cx + dx * t, edge = tx < ty ? dx < 0 ? 'w' : 'e' : dy < 0 ? 'n' : 's';
      // While it shows messages, the battle feed owns the top-left corner.
      const my = mx < feedRight ? Math.max(cy + dy * t, feedBottom) : cy + dy * t;
      const label = compass[e.id] ?? e.edge?.slice(0, 1).toUpperCase() ?? '?';
      const merged = marks.find(m => Math.hypot(m.x - mx, m.y - my) < 110 * k);
      if (merged) { merged.labels.push(label); merged.x = (merged.x + mx) / 2; merged.y = (merged.y + my) / 2; }
      else marks.push({x:mx,y:my,dx,dy,edge,labels:[label]});
    }
    for (const m of marks) {
      const text = m.labels.join('/'), angle = Math.atan2(m.dy, m.dx);
      c.font = `600 ${11 * k}px system-ui`; const width = c.measureText(text).width + 14 * k;
      const ly = m.y + (m.edge === 's' ? -18 : 22) * k;
      const lx = Math.max(width / 2 + 5, Math.min(VIEW.width - width / 2 - 5, m.x));
      c.fillStyle = '#172920e8'; c.fillRect(lx - width / 2, ly - 12 * k, width, 17 * k);
      this.label(c, text, lx, ly, '#eed8a0', `600 ${11 * k}px system-ui`);
      c.save(); c.translate(m.x, m.y); c.rotate(angle);
      c.fillStyle = '#e5c780'; c.strokeStyle = '#24372b'; c.lineWidth = 1.3 * k;
      c.beginPath(); c.moveTo(9 * k, 0); c.lineTo(-5 * k, -5 * k); c.lineTo(-2 * k, 0); c.lineTo(-5 * k, 5 * k); c.closePath(); c.fill(); c.stroke(); c.restore();
    }
  }

  soldierTooltip(c, state, ui) {
    if (ui.hoverUnitId == null || (ui.hoverElapsed ?? 0) < .35 || ui.drag || ui.box || ui.deploy || ui.pan || ui.pinch || ui.movePending || ui.fallbackPending || ui.command?.picking || ui.command?.pick) return;
    const a = state.zombie.archers.find(unit => unit.id === ui.hoverUnitId && unit.hp > 0);
    if (!a) return;
    const kind = {archer:'Rifleman',sniper:'Sniper',flamer:'Flamethrower'}[a.kind] ?? 'Rifleman';
    const group = state.zombie.groups?.find(g => g.members.includes(a.id));
    const post = a.post ?? a, order = a.moraleState === 'routing' ? a.lastStand ? 'Last stand' : 'Retreating' : a.route?.length ? 'Moving to order' : `Post ${Math.floor(post.x)}, ${Math.floor(post.y)}`;
    const lines = [`${kind} ${a.id} · ${Math.ceil(a.hp)} / ${a.maxHp} HP`, `Morale ${Math.round(a.morale ?? 100)} · ${a.moraleState ?? 'steady'}`, `${group ? `${group.name} · ` : ''}${order}`];
    const k = Math.min(1.8, VIEW.width / (this.canvas.getBoundingClientRect?.().width || VIEW.width));
    c.font = `600 ${12 * k}px system-ui`;
    const width = Math.min(VIEW.width - 32, Math.max(...lines.map(text => c.measureText(text).width)) + 24 * k), height = 65 * k;
    const p = soldierGeometry(this.nav, a), sx = (p.x - ui.camera.x) * ui.camera.zoom;
    // Beside the soldier but two tiles clear of it, so neighbouring posts stay
    // visible and clickable; above the feet line unless there is no room.
    const zoom = ui.camera.zoom, gap = TILE * 2.2 * zoom, sy = (p.centerY - ui.camera.y) * zoom;
    const x = sx + gap + width < VIEW.width - 8 ? sx + gap : sx - gap - width;
    const y = Math.max(8, Math.min(VIEW.height - height - 8, sy - gap / 2 - height > 8 ? sy - gap / 2 - height : sy + gap));
    c.fillStyle = '#15271ff5'; c.fillRect(x, y, width, height); c.strokeStyle = '#b4c8ac'; c.lineWidth = 1; c.strokeRect(x + .5, y + .5, width - 1, height - 1);
    c.fillStyle = '#f1eed6';
    lines.forEach((text,i)=>c.fillText(text,x+12*k,y+(18+i*18)*k));
  }

  selectedRanges(c, state, ui) {
    if (!ui.selectedIds?.size) return;
    const selected = state.zombie.archers.filter(a => a.hp > 0 && ui.selectedIds.has(a.id));
    c.save();
    // Fainter in a crowd, but a full garrison keeps visible rings.
    c.globalAlpha = Math.max(.45, Math.max(1, selected.length) ** -.25);
    for (const a of selected) {
      const radius = rangeOf(a) * TILE, x = a.x * TILE, y = a.y * TILE;
      const color = a.kind === 'sniper' ? '#c0b5dfa6' : a.kind === 'flamer' ? '#e4bd98a6' : '#9de5d5a6';
      if (a.kind === 'flamer' && a.aim != null && (a.burst > 0 || a.cooldown > 0)) {
        const half = CONFIG.zombie.flamer.coneDegrees * Math.PI / 360;
        c.fillStyle = '#e4bd9824'; c.beginPath(); c.moveTo(x, y);
        c.arc(x, y, radius, a.aim - half, a.aim + half); c.closePath(); c.fill();
      }
      c.strokeStyle = '#153e3d99'; c.lineWidth = 3; c.beginPath(); c.arc(x, y, radius, 0, TAU); c.stroke();
      c.strokeStyle = color; c.lineWidth = 1; c.setLineDash([5, 5]); c.stroke(); c.setLineDash([]);
    }
    c.restore();
  }

  // One path per occupied body palette, one for heads and one for climbing.
  // `layer` 0 draws the ground crowd, 1 draws battlement walkers and climbers;
  // omitted, it draws everyone.
  zombies(c, zombies, layer) {
    const shown = a => a.hp > 0 && (layer === undefined || (layer === 1) === (a.layer === 1 || !!a.climb));
    for (let palette = 0; palette < zombiePalettes.length; palette++) {
      let started = false;
      for (const a of zombies) if (zombiePalette(a) === palette && shown(a)) {
        if (!started) {
          c.fillStyle = zombiePalettes[palette]; c.strokeStyle = '#141c12'; c.lineWidth = 1.6; c.beginPath();
          started = true;
        }
        const x = unitX(a), y = unitY(this.nav,a), s = zombieScale(a), runner = a.kind === 'runner';
        const sway = Math.sin(this.time * (3 + a.id % 3) + a.id) * .6;
        const shoulder = runner ? x + 2 * s : x, w = runner ? 2 : 2.6 + a.id % 3 * .3;
        const stride = runner ? 1.5 : 1;
        c.moveTo(shoulder - w * s, y - 3 * s); c.lineTo(shoulder + w * s, y - 3 * s);
        c.lineTo(x + (w + 1) * s, y + s); c.lineTo(x + s, y + s);
        c.lineTo(x + (2 + sway) * s * stride, y + 5 * s); c.lineTo(x, y + 5 * s);
        c.lineTo(x - s, y + 2 * s); c.lineTo(x - 2 * s * stride, y + 5 * s); c.lineTo(x - 3 * s * stride, y + 5 * s); c.closePath();
      }
      if (started) { c.stroke(); c.fill(); }
    }
    c.fillStyle = '#e4ddb0'; c.beginPath();
    for (const a of zombies) if (shown(a)) {
      const s = zombieScale(a), runner = a.kind === 'runner';
      const x = unitX(a) + (runner ? 2 * s : 0), y = unitY(this.nav,a) - 5 * s;
      const radius = (runner ? 1.9 : 2.3) * s;
      c.moveTo(x + radius, y); c.arc(x, y, radius, 0, TAU);
    }
    c.fill();
    c.strokeStyle = '#d7d29a'; c.lineWidth = 1.2; c.beginPath();
    for (const a of zombies) if (a.climb && a.climb.transition !== 'landing' && shown(a)) {
      const x=unitX(a),y=unitY(this.nav,a);
      c.moveTo(x - 3, y); c.lineTo(x - 5, y - 8); c.moveTo(x + 3, y); c.lineTo(x + 5, y - 9);
    }
    c.stroke();
  }

  archer(c, a, selected, hovered = false) {
    const feet=soldierGeometry(this.nav,a);
    let {x,y}=feet;
    c.save();
    // On the keep's internal stair: a faded figure moving between the
    // doorway and the stair head, with the direction of travel.
    const stair = a.climb?.stair ? 1 - Math.max(0, a.climb.remaining) / (a.climb.total ?? CONFIG.zombie.stairSeconds) : null;
    const landing = a.climb?.transition === 'landing';
    if (stair !== null) {
      c.globalAlpha = .45 + .25 * Math.sin(this.time * 6);
    }
    if (a.moraleState === 'shaken') x += Math.sin(this.time * 38 + a.id) * .7;
    if (a.route?.length) {
      c.strokeStyle = selected ? '#e7d58ee0' : '#a1d5c25e'; c.lineWidth = selected ? 1.8 : 1; c.setLineDash([4, 3]); c.beginPath(); c.moveTo(x, y);
      for (const n of a.route) c.lineTo(nodeX(n), nodeY(n)-surfaceHeight(this.nav,n)*HEIGHT_PX+3); c.stroke(); c.setLineDash([]);
    }
    circle(c, x, y + 3, 6, '#142b2780');
    if (hovered) { c.strokeStyle = '#e9f9e7aa'; c.lineWidth = 2; c.beginPath(); c.ellipse(x, y + 5, 13, 4, 0, 0, TAU); c.stroke(); }
    if (selected) { c.strokeStyle = '#ffe4a0'; c.lineWidth = 2.2; c.beginPath(); c.ellipse(x, y + 4, 9.5, 2.8, 0, 0, TAU); c.stroke(); }
    c.translate(x,y); c.scale(SOLDIER_SCALE,SOLDIER_SCALE); x=0; y=-5;
    // A single dark silhouette separates the larger soldiers from masonry;
    // pale hover edging is independent of the gold selection ring.
    c.strokeStyle = hovered ? '#efffe5' : '#10252b'; c.lineWidth = hovered ? 2.8 : 1.8;
    c.beginPath(); c.moveTo(x-3,y-10); c.lineTo(x+3,y-10); c.lineTo(x+4.5,y-3); c.lineTo(x+3,y+5); c.lineTo(x-3,y+5); c.lineTo(x-4.5,y-3); c.closePath(); c.stroke();
    c.beginPath();c.arc(x,y-7,3,0,TAU);c.stroke();
    c.fillStyle = '#1a3540'; c.fillRect(x - 4.5, y - 4.5, 9, 8);
    c.fillStyle = selected ? '#74d9db' : '#4caeb7'; c.beginPath(); c.moveTo(x - 3.5, y - 5); c.lineTo(x + 3.5, y - 5); c.lineTo(x + 4, y + 2); c.lineTo(x - 4, y + 2); c.closePath(); c.fill();
    circle(c, x, y - 7, 2.8, '#ecd8aa'); c.fillStyle = '#294b4c'; c.fillRect(x - 3, y - 10, 6, 3);
    if (a.kind === 'sniper') {
      // Dark coat and a long rifle instead of a bow.
      c.fillStyle = selected ? '#a99ad8' : '#7f72b4'; c.fillRect(x - 3.5, y - 5, 7, 7);
      line(c, x - 2, y - 2, x + 9, y - 5, '#2a2a2a', 2); line(c, x - 2, y - 2, x + 9, y - 5, '#c9b98d', .8);
    } else if (a.kind === 'flamer') {
      // Heavy red tunic, fuel tank on the back, nozzle forward.
      c.fillStyle = selected ? '#f08a5a' : '#c4552e'; c.fillRect(x - 4, y - 5, 8, 7);
      c.fillStyle = '#5b5a52'; c.fillRect(x - 6.5, y - 6, 3, 7);
      line(c, x + 2, y - 1, x + 7, y - 2, '#3b3732', 2.2);
    } else {
      // Rifleman: a short rifle held across the body (the sniper's is longer).
      line(c, x - 3, y, x + 6.5, y - 3.5, '#2a2a2a', 1.9); line(c, x - 3, y, x + .5, y - 1.3, '#8a6a42', 1.9);
    }
    const step=landing?Math.sin(climbProgress(a)*Math.PI*4)*1.5:0;
    line(c, x - 2, y + 2, x - 2, y + 5+step, '#d1c39d', 1.6); line(c, x + 2, y + 2, x + 2, y + 5-step, '#d1c39d', 1.6);
    const pips = 4, hp = a.hp / a.maxHp * pips;
    for (let i = 0; i < pips; i++) { c.fillStyle = '#162923'; c.fillRect(x - 7 + i * 3.5, y - 15, 3, 3); c.fillStyle = hp > i ? (hp > 1.5 ? '#b5e7c4' : '#ff9a78') : '#45534b'; c.fillRect(x - 7 + i * 3.5, y - 15, Math.min(1, Math.max(0, hp - i)) * 3, 3); }
    // Nerve: a thin bar under the HP pips once it has been shaken.
    const morale = a.morale ?? 100;
    if (morale < 99.5) { c.fillStyle = '#162923'; c.fillRect(x - 7, y - 11.5, 13.5, 1.8); c.fillStyle = morale >= 60 ? '#e6d48a' : morale >= 25 ? '#f0a35c' : '#ff6b5a'; c.fillRect(x - 7, y - 11.5, 13.5 * morale / 100, 1.8); }
    // Resting Keep Distance is unmarked; Hold Ground has a small square glyph.
    if (a.withdrawing) { c.strokeStyle = '#ffe4a0'; c.lineWidth = 1.6; c.beginPath(); c.moveTo(x - 6, y - 7); c.lineTo(x - 10, y - 4); c.lineTo(x - 6, y - 1); c.stroke(); }
    else if ((a.stance ?? 'hold') === 'hold') { c.fillStyle = '#9fd3e6'; c.fillRect(x - 9, y - 5.5, 3, 3); }
    if (a.moraleState === 'shaken') this.label(c, '!', x + 7, y - 13, '#ffd36b', 'bold 9px system-ui');
    else if (a.moraleState === 'routing') {
      if (a.lastStand) { c.strokeStyle = '#ff6b5a'; c.lineWidth = 1.4; c.beginPath(); c.arc(x, y - 2, 9, 0, TAU); c.stroke(); }
      else if (a.route?.length) {
        // Speed lines trailing away from the direction of flight.
        const n = a.route[0], dx = nodeX(n) - feet.x, dy = nodeY(n)-surfaceHeight(this.nav,n)*HEIGHT_PX+3-feet.y, d = Math.hypot(dx, dy) || 1;
        for (let i = -1; i <= 1; i++) line(c, x - dx / d * 6 + i * dy / d * 3, y - dy / d * 6 - i * dx / d * 3, x - dx / d * 11 + i * dy / d * 3, y - dy / d * 11 - i * dx / d * 3, '#ffb3a080', 1);
      }
      this.label(c, a.lastStand ? '!!' : '!!', x + 8, y - 13, '#ff7a64', 'bold 9px system-ui');
    }
    if (stair !== null) { c.globalAlpha = 1; this.label(c, a.climb.to >= N ? '▲' : '▼', x, y - 19, '#cfe3d6', 'bold 8px system-ui'); }
    c.restore();
  }

  // Keep firing windows (SPEC §16.46, DESIGN_DECISIONS 2026-12-28): the
  // garrison is inside, so only a rifle barrel shows from each manned window,
  // pointing out from its face; empty windows show only while the keep or
  // the Garrison tab is in view. Waiting reserves are not drawn.
  garrison(c, state, showEmpty) {
    const z = state.zombie, positions = usablePositions(state), byIndex = new Map();
    for (const a of z.reserve) if (a.hp > 0 && a.loophole !== undefined) byIndex.set(a.loophole, a);
    for (const p of positions) {
      if (!p) continue;
      const a = byIndex.get(p.index), g = windowPoint(z.keep, p);
      if (!a) {
        if (!showEmpty) continue;
        c.strokeStyle = '#d7e8cf88'; c.lineWidth = 1; c.setLineDash([1.5, 1.5]);
        c.beginPath(); c.arc(g.x, g.y, 2.6, 0, TAU); c.stroke(); c.setLineDash([]);
        continue;
      }
      const tip = barrelTip(z.keep, p), long = a.kind === 'sniper';
      c.fillStyle = '#121915'; c.fillRect(g.x - 2.5, g.y - 2, 5, 4);
      line(c, g.x, g.y, tip.x + (long ? p.nx * 2 : 0), tip.y + (long ? p.ny * 1.6 : 0), '#1c1d1b', 2.4);
      line(c, g.x, g.y, tip.x + (long ? p.nx * 2 : 0), tip.y + (long ? p.ny * 1.6 : 0), long ? '#c9b98d' : '#8f9590', .9);
      if ((a.cooldown ?? 0) > (long ? CONFIG.zombie.sniper.seconds : 1 / CONFIG.zombie.archerRate) - .08) circle(c, tip.x + p.nx * 2, tip.y + p.ny * 1.6, 2.2, '#ffe9a0');
    }
  }

  arrows(c, state) {
    const z = state.zombie;
    if (this.lastTime != null && state.time < this.lastTime) { this.cooldowns.clear(); this.shots.length = 0; }
    this.lastTime = state.time;
    // Keep firing positions: the arrow leaves from the soldier's own position.
    const positions = usablePositions(state);
    for (const a of z.reserve) {
      const before = this.cooldowns.get(a.id); this.cooldowns.set(a.id, a.cooldown);
      const p = a.loophole === undefined ? null : positions[a.loophole];
      if (!p || a.hp <= 0 || before == null || a.cooldown <= before + .1) continue;
      const target = z.zombies.find(e => e.id === a.lastTargetId);
      if (!target) continue;
      const from = barrelTip(z.keep, p), to = unitPosition(this.nav, target, 3);
      this.shots.push({ x: from.x, y: from.y, tx: to.x, ty: to.y, gx: target.x, gy: target.y, at: this.time });
    }
    for (const a of z.archers) {
      const before = this.cooldowns.get(a.id); this.cooldowns.set(a.id, a.cooldown);
      // Combat is instant in the API. Cooldown resets supply cosmetic shot timing.
      if (state.phase !== 'live' || a.hp <= 0 || before == null || a.cooldown <= before + .1) continue;
      // The simulation records whom each archer actually shot.
      const target = z.zombies.find(e => e.id === a.lastTargetId) ?? null;
      // A machicolation shot leaves from the opening on the wall face, not over the parapet.
      if (target) {const drop=dropOrigin(state,a,target),g=soldierGeometry(this.nav,a),from=drop?{x:drop.x*TILE,y:drop.y*TILE-drop.h*HEIGHT_PX}:{x:g.x+7*SOLDIER_SCALE,y:g.y-8*SOLDIER_SCALE},to=unitPosition(this.nav,target,3);this.shots.push({x:from.x,y:from.y,tx:to.x,ty:to.y,gx:target.x,gy:target.y,at:this.time});}
    }
    for (let i = this.shots.length - 1; i >= 0; i--) {
      const s = this.shots[i], t = (this.time - s.at) / .12;
      if (t > 1) { this.shots.splice(i, 1); continue; }
      // A muzzle flash, then a short bright tracer racing to the target.
      if (t < .35) circle(c, s.x, s.y, 2.6 * (1 - t), '#fff1b8');
      const p = Math.min(1, t * 1.4), tail = Math.max(0, p - .22);
      // A shot can enter fog; its displayed flight ends at the visibility edge.
      if (!isVisiblePoint(state, s.x / TILE + (s.gx - s.x / TILE) * p, s.y / TILE + (s.gy - s.y / TILE) * p)) { this.shots.splice(i, 1); continue; }
      line(c, s.x + (s.tx - s.x) * tail, s.y + (s.ty - s.y) * tail, s.x + (s.tx - s.x) * p, s.y + (s.ty - s.y) * p, '#fff3c4', 1.2);
    }
  }

  preview(c, ui) {
    for (const p of ui.previewAnchors ?? []) {
      const x = p.x * TILE, y = p.y * TILE;
      c.strokeStyle = p.ok ? '#9ff0c9' : '#ff9f8a'; c.lineWidth = 2; c.setLineDash([3, 2]);
      c.strokeRect(x - 1.5, y - 1.5, TILE + 3, TILE + 3); c.setLineDash([]);
    }
    if (ui.selectedStair && !ui.previewCells?.length) this.stairEntrance(c, ui.selectedStair);
    // Posting and fallback previews are garrison overlays, while construction
    // previews remain visible in Build.
    if (ui.groupPlan && ui.sideTab !== 'garrison' && !ui.coverageVisible) return;
    if (!ui.previewCells?.length) return;
    if (ui.accessPlan) this.accessPath(c, ui);
    const footprint = ui.tool === 'farm' ? CONFIG.zombie.economy.farmSize ?? 4 : 2;
    const cells = SETTLEMENT.has(ui.tool) && ui.previewCells.length === 1 && !ui.previewCells[0].ok
      ? Array.from({ length: footprint * footprint }, (_, i) => ({ ...ui.previewCells[0], x: ui.previewCells[0].x + i % footprint, y: ui.previewCells[0].y + Math.floor(i / footprint) }))
      : ui.previewCells;
    for (const p of cells) {
      const x = p.x * TILE, y = p.y * TILE;
      if (p.clearance) {
        const color = p.cancel ? '#f0ac92' : '#f1d48c';
        c.fillStyle = p.cancel ? '#d56d544d' : '#edcd6750'; c.fillRect(x + 1, y + 1, 18, 18);
        c.strokeStyle = color; c.lineWidth = 1.5; c.setLineDash([3, 2]); c.strokeRect(x + 1, y + 1, 18, 18); c.setLineDash([]);
        for (let i = 0; i < 3; i++) line(c, x + 3 + i * 5, y + 16, x + 7 + i * 5, y + 4, color);
        continue;
      }
      // A translucent copy of the soldier who will stand here.
      if (p.reserve && p.ok && p.unit) {
        c.save(); c.globalAlpha = .5 + .12 * Math.sin(this.time * 5); this.archer(c, p.unit, false); c.restore();
      }
      const resultType = p.type ?? ui.tool;
      if (p.ok && (resultType === 'gate' || resultType === 'highgate')) {
        c.save(); c.globalAlpha = .7;
        this.gate(c, {id:-1,type:resultType,x:p.x,y:p.y,hp:1,maxHp:1,open:false,mode:'auto'}, ui);
        c.restore();
      }
      if (p.ok && p.fromBlueprint && ['wall','highwall','connector','highconnector'].includes(resultType)) {
        c.save(); c.globalAlpha = .7;
        this.wall(c, {id:-1,type:resultType,x:p.x,y:p.y,hp:1,maxHp:1}, ui);
        c.restore();
      }
      if (SPANS.has(ui.tool) && ui.bridgePlan?.anchors?.length === 2) {
        const plan=ui.bridgePlan,height=plan.height??Math.min(...plan.anchors.map(a=>this.nav.deckHeight[a.y*ZOMBIE_SIZE+a.x]||CONFIG.zombie.wallHeight));
        c.save();c.globalAlpha=.65;c.translate(0,-Math.max(0,height-2)*HEIGHT_PX);
        this.bridge(c,{id:-1,x:p.x,y:p.y,type:ui.tool,anchors:plan.anchors,hp:1,maxHp:1},ui);c.restore();
      }
      if (p.access && p.ok) {
        // A proposed staircase: its treads, its entrance tile and its status.
        if (p.type === 'walkwaystairs') this.walkwayStair(c, { id: -1, x: p.x, y: p.y, dir: p.dir, type: p.type, hp: 1, maxHp: 1 }, ui);
        else this.stairs(c, { x: p.x, y: p.y, dir: p.dir, type: p.type });
        this.stairEntrance(c, p.access);
        c.strokeStyle = ACCESS[p.access.status]; c.lineWidth = 2; c.strokeRect(x, y, TILE, TILE);
        this.chip(c, ui, p.x, p.y - (p.dir === 'n' ? 1 : 0), `${p.access.message} · ${p.cost} salvage`, ACCESS[p.access.status]);
        continue;
      }
      if (p.ok && (ui.tool === 'stairs' || ui.tool === 'highstairs')) {
        c.save(); c.globalAlpha = .65; this.stairs(c, { ...p, type: p.type ?? ui.tool }); c.restore();
      }
      if (p.fallback && p.ok) {
        // A planned fallback: a green flag, not a filled destination.
        c.strokeStyle = '#9ff0c9'; c.lineWidth = 1.2; c.setLineDash([2, 2]); c.strokeRect(x + 2, y + 2, 16, 16); c.setLineDash([]);
        line(c, x + 9, y + 16, x + 9, y + 3, '#9ff0c9', 1.4);
        c.fillStyle = '#9ff0c9'; c.beginPath(); c.moveTo(x + 9, y + 3); c.lineTo(x + 16, y + 5.5); c.lineTo(x + 9, y + 8); c.closePath(); c.fill();
        continue;
      }
      const amber = p.unaffordable || p.excluded, red = ui.tool === 'demolish' && !p.excluded || !p.ok && !amber;
      c.fillStyle = amber ? '#e4aa4c77' : red ? '#df6f6277' : '#a7eadb66'; c.fillRect(x + 1, y + 1, 18, 18);
      c.strokeStyle = amber ? '#ffd17e' : red ? '#ffab98' : '#d9fff0'; c.lineWidth = 1.2; c.setLineDash(amber ? [6, 2] : red ? [1, 2] : [4, 2]); c.strokeRect(x + 1, y + 1, 18, 18); c.setLineDash([]);
      // A diagonal survey pattern marks a valid ghost, a cross marks an
      // invalid one. Placement validity stays legible without hue cues.
      if (!red && !amber) for (let i = 0; i < 3; i++) line(c, x + 3 + i * 5, y + 16, x + 7 + i * 5, y + 4, '#d9fff078', 1);
      // A connector ghost shows the charge band it will carry, raised for a high one.
      if (p.ok && ui.tool === 'walkway') { c.save(); c.globalAlpha = .7; this.walkway(c, { id: -1, type: 'walkway', x: p.x, y: p.y, hp: 1, maxHp: 1 }, ui, new Set(cells.filter(q => q.ok).map(q => q.y * ZOMBIE_SIZE + q.x))); c.restore(); }
      if (p.ok && ui.tool === 'connector' && !p.fromBlueprint) { c.save(); c.globalAlpha = .9; this.connectorMark(c, x, y, p.type === 'highconnector' ? 4 : 0); c.restore(); }
      if (p.dir && (ui.tool === 'stairs' || ui.tool === 'highstairs')) this.entranceArrow(c,x,y,p.dir,p.ok?'#d5ffe9':'#ffd1ad');
      if (p.dir && ui.tool === 'house') {
        const origin = ui.hover, dx = ['e', 's'].includes(p.dir) ? 1 : 0, dy = ['s', 'w'].includes(p.dir) ? 1 : 0;
        if (origin && p.x === origin.x + dx && p.y === origin.y + dy) this.entranceArrow(c,x,y,p.dir,p.ok?'#d5ffe9':'#ffd1ad');
      }
      if (!p.ok) { line(c, x + 5, y + 5, x + 15, y + 15, '#ffd2b7', 1.5); line(c, x + 15, y + 5, x + 5, y + 15, '#ffd2b7', 1.5); }
    }
    if (ui.bridgePlan?.landing) {
      c.save();c.globalAlpha=.85;this.landing(c,ui.bridgePlan.landing);c.restore();
    }
    const bad = ui.previewCells.find(p => !p.ok);
    const build = ui.buildChip?.();
    const fertile = ui.tool === 'farm' && cells.length === footprint * footprint && cells.every(p => p.x >= 0 && p.y >= 0 && p.x < ZOMBIE_SIZE && p.y < ZOMBIE_SIZE && this.state.zombie.fog?.explored[p.y * ZOMBIE_SIZE + p.x]) && fertileFootprint(this.state, cells);
    const fertileLabel = fertile ? `Fertile land +${Math.round(CONFIG.zombie.fertile.bonus * 100)}%` : '';
    const cursorLabel = [ui.cursorLabel, fertileLabel].filter(Boolean).join(' · ');
    if (cursorLabel && ui.hover) this.chip(c, ui, ui.hover.x, ui.hover.y, cursorLabel, bad ? ACCESS.blocked : ACCESS.connected);
    else if (build && ui.hover) this.chip(c, ui, ui.hover.x, ui.hover.y, build, bad ? ACCESS.blocked : ACCESS.connected);
    else if (SPANS.has(ui.tool) && ui.bridgePlan && ui.hover) this.chip(c,ui,ui.hover.x,ui.hover.y,`${ui.bridgePlan.cost} salvage${ui.bridgePlan.landing?' · internal stair included':''}`,ui.bridgePlan.ok?ACCESS.connected:ACCESS.blocked);
    // Deployment and stairs say beside the pointer what will happen, or why not.
    if (ui.hover && this.state.phase === 'live' && (ui.groupPlan || bad && ui.tool === 'stairs')) {
      const plan=ui.groupPlan, count=plan?.cells?.length??0, total=ui.reserveSelection?.size??0;
      const text = bad ? bad.reason : plan?.reserve ? (count===total?`Deploy ${count}`:`Room for ${count} of ${total}`) : ui.accessPlan?.ok ? ui.surfaceName(ui.accessPlan) : null;
      if (text) this.chip(c, ui, ui.hover.x, ui.hover.y, text, bad ? ACCESS.blocked : ACCESS.connected);
    }
  }

  // Repair All hover: green tiles will be repaired, amber ones are out of reach.
  repairHighlight(c, ui) {
    const h = ui.repairHighlight;
    if (!h) return;
    const mark = (x, y, w, h2, included) => {
      const color = included ? '#8fe08a' : '#e7b458';
      c.globalAlpha = .22; c.fillStyle = color; c.fillRect(x, y, w, h2);
      c.globalAlpha = .9; c.strokeStyle = color; c.lineWidth = 1.5; c.strokeRect(x + 1, y + 1, w - 2, h2 - 2);
    };
    c.save();
    for (const t of h.tiles) mark(t.x * TILE, t.y * TILE, TILE, TILE, t.included);
    if (h.keep) mark(h.keep.x * TILE, h.keep.y * TILE, h.keep.w * TILE, h.keep.h * TILE, h.keep.included);
    c.restore();
  }

  gestureFeedback(c, ui) {
    // Selected civilians: the hovered tile shows what a click will do.
    if (ui.hover && ui.intent?.kind === 'civilianCommand') {
      const i = ui.intent, x = ui.hover.x * TILE, y = ui.hover.y * TILE, a = i.actions?.[0];
      c.save(); c.strokeStyle = i.valid ? '#ffce70' : '#ff9b91'; c.lineWidth = 1.5; c.setLineDash([3, 2]);
      c.strokeRect(x + 1, y + 1, TILE - 2, TILE - 2); c.setLineDash([]);
      const glyph = !i.valid ? '⊘' : i.actions.length > 1 ? '…' : { move: '👣', clear: '⛏', salvage: '⛏', build: '🔨', farm: '🌾', shelter: '⌂', deliver: '📦' }[a?.kind] ?? '';
      if (glyph) this.label(c, glyph, x + TILE / 2, y - 6, i.valid ? '#ffe1a2' : '#ff9b91', '12px system-ui');
      c.restore();
    }
    for (const effect of ui.gestureEffects ?? []) {
      const age = (performance.now() - effect.at) / 1000;
      if (age < 0 || age > .8) continue;
      const x = (effect.x + .5) * TILE, y = (effect.y + .5) * TILE;
      // A civilian order: a closing ring on the target and the action's glyph.
      if (effect.kind === 'order') {
        c.save(); c.globalAlpha = Math.max(0, 1 - age / .8); c.strokeStyle = '#ffce70'; c.lineWidth = 2;
        c.beginPath(); c.ellipse(x, y, 12 - age * 8, 7 - age * 4.5, 0, 0, TAU); c.stroke();
        if (effect.glyph) this.label(c, effect.glyph, x, y - 12 - age * 10, '#ffe1a2', '13px system-ui');
        c.restore(); continue;
      }
      c.save(); c.globalAlpha = Math.max(0, 1 - age / .8);
      for (let i = 0; i < 12; i++) {
        const angle = i * Math.PI * 2 / 12, distance = age * (10 + i % 3 * 4);
        circle(c, x + Math.cos(angle) * distance, y + Math.sin(angle) * distance * .45 - age * 8, 1.5 + (i % 3), '#d9c7a4');
      }
      if (effect.amount != null) this.label(c, `${effect.amount >= 0 ? '+' : '−'}${Math.floor(Math.abs(effect.amount))}`, x, y - 12 - age * 24, effect.amount >= 0 ? '#b9edb2' : '#ffe1a2', 'bold 13px system-ui');
      c.restore();
    }
  }

  // The tile a staircase opens onto, in its status colour, with a way-in arrow.
  stairEntrance(c, access) {
    if (!access.entrance) return;
    const x = access.entrance.x * TILE, y = access.entrance.y * TILE, color = ACCESS[access.status];
    c.globalAlpha = .28; c.fillStyle = color; c.fillRect(x + 1, y + 1, 18, 18); c.globalAlpha = 1;
    c.strokeStyle = color; c.lineWidth = 1.5; c.setLineDash([4, 2]); c.strokeRect(x + 1, y + 1, 18, 18); c.setLineDash([]);
    if (access.valid) this.entranceArrow(c, x, y, { n: 's', s: 'n', e: 'w', w: 'e' }[access.dir], color);
  }

  // The way from the keep to a deployment position: over ground, up stairs and
  // along the battlements at their own heights, or the piece that blocks it.
  accessPath(c, ui) {
    const plan = ui.accessPlan;
    if (plan.path?.length > 1) {
      c.lineJoin = 'round';
      for (const [color, width] of [['#12221dcc', 4], ['#8ff0c0', 2]]) {
        c.strokeStyle = color; c.lineWidth = width; c.beginPath();
        plan.path.forEach((p, i) => {
          const px = p.x * TILE, py = p.y * TILE - Math.max(0, surfaceHeight(this.nav, p)) * HEIGHT_PX;
          i ? c.lineTo(px, py) : c.moveTo(px, py);
        });
        c.stroke();
      }
      c.lineJoin = 'miter';
    }
    for (const s of this.state.zombie.structures) if (plan.stairs?.includes(s.id)) { c.strokeStyle = '#8ff0c0'; c.lineWidth = 2; c.strokeRect(s.x * TILE - 1, s.y * TILE - 1, TILE + 2, TILE + 2); }
    if (plan.fix) {
      const x = plan.fix.x * TILE, y = plan.fix.y * TILE;
      c.strokeStyle = ACCESS.isolated; c.lineWidth = 2; c.strokeRect(x - 1, y - 1, TILE + 2, TILE + 2);
      if (plan.fix.dir) this.entranceArrow(c, x, y, plan.fix.dir, ACCESS.isolated);
    }
  }

  // A short caption above a tile, at constant screen size and kept in view.
  chip(c, ui, tx, ty, text, color) {
    // Sized for a 1280-wide canvas shown at about two thirds scale.
    const k = 1.35 / ui.camera.zoom, cam = ui.camera;
    c.font = `600 ${11 * k}px system-ui`;
    const max = Math.min(VIEW.width / cam.zoom - 22 * k, 640 * k), key = `${k}:${text}`;
    this.chipLayouts ??= new Map();
    let layout = this.chipLayouts.get(key);
    if (!layout) {
      const rows = []; let row = '';
      for (const word of String(text).split(/\s+/)) {
        const next = row ? `${row} ${word}` : word;
        if (row && c.measureText(next).width > max) { rows.push(row); row = word; } else row = next;
      }
      if (row) rows.push(row);
      layout = { rows, width: Math.min(max, Math.max(0, ...rows.map(row => c.measureText(row).width))) + 14 * k };
      if (this.chipLayouts.size >= 48) this.chipLayouts.clear();
      this.chipLayouts.set(key, layout);
    }
    const w = layout.width, h = (layout.rows.length * 15 + 4) * k, left = cam.x + 4 * k, right = cam.x + VIEW.width / cam.zoom - w - 4 * k;
    const x = Math.max(left, Math.min(right, (tx + .5) * TILE - w / 2)), y = Math.max(cam.y + 4 * k, ty * TILE - 14 - h);
    c.fillStyle = '#15241fee'; c.fillRect(x, y, w, h); c.strokeStyle = color; c.lineWidth = k; c.strokeRect(x, y, w, h);
    for (const [i, row] of layout.rows.entries()) this.label(c, row, x + w / 2, y + (13.5 + i * 15) * k, '#f3f0dc', `600 ${11 * k}px system-ui`);
  }

  label(c, text, x, y, color, font) { c.fillStyle = color; c.font = font; c.textAlign = 'center'; c.fillText(text, x, y); c.textAlign = 'left'; }

  legend(c) {
    const x = 18, y = this.canvas.height - 55;
    c.fillStyle = '#142722ee'; c.fillRect(x, y, 560, 40); c.strokeStyle = '#59756a'; c.strokeRect(x + .5, y + .5, 559, 39);
    c.font = '11px system-ui'; c.fillStyle = '#dce6cc'; c.fillText('FIRING COVERAGE', x + 12, y + 15);
    const items = [['#308ea3', '1'], ['#3dc6bf', '2'], ['#acf0d7', '3+'], ['#ff7a5c', 'Wall dead ground', true], ['#ff4f6f', 'Keep dead ground', true], ['#8ff0a0', 'Covered by support', true], ['#8a8880', 'Blocked'], ['#d77757', 'Uncovered route']];
    let px = x + 12;
    for (const [color, text, hatched] of items) {
      c.fillStyle = color; if (hatched) { c.strokeStyle = color; c.lineWidth = 1.4; c.beginPath(); for (let i = 0; i < 3; i++) { c.moveTo(px + i * 4, y + 31); c.lineTo(px + i * 4 + 4, y + 23); } c.stroke(); } else c.fillRect(px, y + 23, 11, 8);
      c.fillStyle = '#e4e5cc'; c.fillText(text, px + 15, y + 31); px += 22 + c.measureText(text).width;
    }
  }
}
