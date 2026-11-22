// Castle Builder sieges escalate from probing raids to a four-front assault.
// Lanes index CASTLE_MAP.spawns: 0 N, 1 E bridge, 2 S, 3 W, 4 NW, 5 NE, 6 SE ford, 7 SW.
const g=(t,type,count,lane,spacing=1.2)=>({t,type,count,lane,spacing});

export const CASTLE_SIEGES={
  1:{name:'The Border Raid',bossHp:0,groups:[
    g(0,'foot',5,0),g(10,'foot',5,3),g(24,'foot',4,0),g(34,'chiseler',2,3,2),g(46,'foot',6,1),
  ],scoutReport:[
    'A raiding band of about twenty-five will test the castle from the north road first.',
    'A second column follows the west road; a pair of chiselers will try to cut through a wall.',
    'A late party crosses the east bridge — the river crossing is a natural choke point.',
    'No siege engines or brutes are expected. Use this raid to see where your layout bends.',
  ]},
  2:{name:'The Baron’s Levy',bossHp:1300,groups:[
    g(0,'foot',7,3),g(6,'foot',7,2),g(20,'chiseler',4,2,1.6),g(30,'powder',3,3,2),
    g(40,'foot',8,5),g(54,'chiseler',4,6,1.6),g(66,'foot',9,2),g(76,'boss',1,0,0),g(82,'foot',6,0),
  ],scoutReport:[
    'Roughly fifty soldiers march on three fronts: west, south and the north-eastern woods.',
    'Chiselers come with the southern column; powder carriers trail the western road.',
    'A second wave will cross the south-east ford — expect pressure on the river side.',
    'A giant brute leads the final push down the north road. Plan a fallback ring.',
  ]},
  3:{name:'The Grand Siege',bossHp:1600,groups:[
    g(0,'foot',7,0),g(5,'foot',7,3),g(10,'foot',7,2),g(20,'chiseler',4,1,1.5),
    g(28,'powder',3,4,1.8),g(36,'foot',9,7),g(46,'chiseler',4,3,1.5),g(54,'powder',3,6,1.8),
    g(62,'boss',1,2,0),g(72,'foot',10,5),g(82,'chiseler',5,0,1.4),g(95,'boss',1,3,0),g(100,'foot',8,1),
  ],scoutReport:[
    'The full host — around seventy-five soldiers — attacks from every direction at once.',
    'Two brutes will come: one from the south, one from the west. Outer walls will be breached.',
    'Powder carriers approach from the ridge and the ford to blast open your walls.',
    'Hold the inner ring and keep the porters moving; this is the battle the castle was built for.',
  ]},
};

// Settlement-economy castles grow from a small keep, so their sieges are
// thinned: fewer soldiers, same number of brutes with scaled HP.
// Factor per siege index; later sieges use `later`.
export const ECONOMY_SIEGE_SCALE={2:0.7,3:0.72,later:0.75};
const ECONOMY_LEADS={
  2:'Roughly thirty-five soldiers march on three fronts: west, south and the north-eastern woods.',
  3:'The full host — around fifty-five soldiers — attacks from every direction at once.',
};
export function castleSiege(index,economy=false) {
  const base=baseSiege(index);
  const f=economy?ECONOMY_SIEGE_SCALE[index]??(index>3?ECONOMY_SIEGE_SCALE.later:1):1;
  if(f===1) return base;
  const scoutReport=[...base.scoutReport];
  if(ECONOMY_LEADS[index]) scoutReport[0]=ECONOMY_LEADS[index];
  // Brutes keep their number but not their full hide: one reaching the keep
  // with most of its HP smashes it in ~20 s, which decided every probed S2.
  return {...base,bossHp:Math.round(base.bossHp*f),groups:base.groups.map(g=>g.type==='boss'?g:{...g,count:Math.max(1,Math.round(g.count*f))}),scoutReport};
}

// Later sieges reuse the third assault, larger and rotated to new fronts, so
// the castle can keep growing after the authored campaign.
function baseSiege(index) {
  if(CASTLE_SIEGES[index]) return CASTLE_SIEGES[index];
  const extra=index-3,scale=1+extra*0.25,base=CASTLE_SIEGES[3];
  return {name:`Siege ${index}: The Endless Host`,bossHp:Math.round(base.bossHp*(1+extra*0.15)),
    groups:base.groups.map(group=>({...group,count:group.type==='boss'?group.count:Math.round(group.count*scale),lane:(group.lane+extra*3)%8})),
    scoutReport:[`Siege ${index}: the host returns larger than before, from rotated directions.`,
      'Expect every front to be tested and at least two brutes.',
      'Your castle’s history is your best intelligence — reinforce what failed last time.',
      'There is no final victory here; survive as long as the castle can hold.']};
}
