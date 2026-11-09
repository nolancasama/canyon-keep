import { CONFIG } from '../../config.js';

export const CASTLE_SIZE=64;
const SIZE=CASTLE_SIZE;

// Hand-authored Castle Builder ground. Glyphs: '.' open ground, 'h' buildable
// highland, 'T' forest (walkable, unbuildable), '#' rock, 'W' river,
// 'B' bridge, 'F' ford, 'S' entry. The river covers the east only, so the
// north, west and south stay exposed while its two crossings form chokepoints.
const cells=Array.from({length:SIZE},()=>Array(SIZE).fill('.'));
const fill=(x0,y0,x1,y1,glyph,keep=()=>true)=>{
  for(let y=Math.max(0,y0);y<=Math.min(SIZE-1,y1);y++) for(let x=Math.max(0,x0);x<=Math.min(SIZE-1,x1);x++) if(keep(x,y)) cells[y][x]=glyph;
};
const blob=(cx,cy,rx,ry,glyph,wobble=0)=>fill(cx-rx-1,cy-ry-1,cx+rx+1,cy+ry+1,glyph,(x,y)=>{
  const dx=(x-cx)/rx,dy=(y-cy)/ry;return dx*dx+dy*dy<=1+wobble*Math.sin(x*1.7+y*2.3);
});

// Highland: a north-west ridge and a southern knoll, both buildable vantage points.
blob(13,13,7,5,'h',.12);
blob(19,49,5,4,'h',.1);
blob(41,14,3,3,'h');
// Forests at the margins slow attackers and cannot be built on.
blob(4,24,3,6,'T',.15);
blob(56,7,6,4,'T',.15);
blob(55,58,7,4,'T',.15);
blob(9,58,4,3,'T',.1);
// Rock outcrops: natural obstacles, never a sealed flank.
for(const [x0,y0,x1,y1] of [[24,11,27,13],[11,30,13,33],[52,15,55,17],[34,54,36,56],[16,20,17,21],[57,40,59,42]]) fill(x0,y0,x1,y1,'#');

export const riverColumn=y=>46+Math.round(2*Math.sin(y/9));
const crossings={bridge:[29,31],ford:[49,52]};
const features=[];
for(let y=0;y<SIZE;y++) {
  const x=riverColumn(y);
  const kind=y>=crossings.bridge[0]&&y<=crossings.bridge[1]?'B':y>=crossings.ford[0]&&y<=crossings.ford[1]?'F':'W';
  for(let dx=0;dx<3;dx++) cells[y][x+dx]=kind;
  features.push({kind:kind==='W'?'river':kind==='B'?'bridge':'ford',x,y,w:3,h:1});
}

// Old dirt tracks from every edge meet at the central construction zone.
const roads=[],roadSet=new Set();
function road(x0,y0,x1,y1) {
  for(let x=Math.min(x0,x1);x<=Math.max(x0,x1);x++) for(let y=Math.min(y0,y1);y<=Math.max(y0,y1);y++) {
    const key=`${x},${y}`;
    if(roadSet.has(key)||'#W'.includes(cells[y][x])) continue;
    if(cells[y][x]==='T') cells[y][x]='.';
    roadSet.add(key);roads.push({x,y});
  }
}
const track=points=>{for(let i=1;i<points.length;i++) road(...points[i-1],...points[i]);};
track([[32,0],[32,8],[30,8],[30,24]]);
track([[0,34],[10,34],[10,36],[24,36]]);
track([[63,30],[50,30],[40,30],[40,31]]);
track([[30,63],[30,52],[28,52],[28,40]]);
track([[63,50],[54,50],[44,50],[44,44],[40,44],[40,40]]);

const spawns=[
  {x:32,y:0,name:'North road'},{x:63,y:30,name:'East bridge'},{x:30,y:63,name:'South road'},
  {x:0,y:34,name:'West road'},{x:0,y:5,name:'North-west ridge'},{x:63,y:12,name:'North-east woods'},
  {x:63,y:50,name:'South-east ford'},{x:0,y:61,name:'South-west fields'},
];
for(const p of spawns) cells[p.y][p.x]='S';

export const CASTLE_MAP={
  id:'castle',map:cells.map(row=>row.join('')),keep:null,spawns,sites:[],roads,features,
  zone:{...CONFIG.castle.zone},
  districts:[],
  crossings,
};

export const directionName=lane=>spawns[lane]?.name??'the frontier';
