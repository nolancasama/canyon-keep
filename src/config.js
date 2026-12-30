export const SIM_DT = 1 / 60;

// All gameplay tuning is centralized here. Coordinates and map geometry live in map.js.
export const CONFIG = {
  tileSize: 20,
  startingGold: 1000,
  population: 6,
  campaignSieges: 3,
  bounties: { foot: 2, chiseler: 3, powder: 5, boss: 100 },
  bountyFeedback: { mergeSeconds: 0.35, mergeRadius: 2, duration: 1.2, rise: 24, maxLabels: 24 },
  growth: { weights: { inhabitants: 40, keep: 30, civilians: 20, unreached: 10 },
    thresholds: { strong: 80, exceptional: 95 },
    tiers: { standard: { houses: 1, farms: 1 }, strong: { houses: 2, farms: 2 }, exceptional: { houses: 3, farms: 2 } },
    minSpawnDistance: 7, militaryClearance: 1, farmRingOffset: 1, highlightDuration: 8 },
  rewards: { completion: [188, 238, 50], allSaved: 100, keepUntouched: 75,
    lowDamage: 50, economical: 50, damageThreshold: 0.15,
    spendingThreshold: 0.7, inhabitantLost: 40, keepReached: 50,
    keepHpPerGold: 10, civilianBuildingLost: 15, floor: 100 },
  seed: 274139,
  spawnSafeColumns: 3,
  refundRate: 1.0,
  repairRate: 0.5,
  breachCostPerHp: 0.08,
  floorMovementCost: 1,
  structures: {
    wall: { cost: 20, hp: 200, w: 1, h: 1, family: 'wall', supportsTower: true, military: true, line: true },
    gate: { cost: 60, hp: 180, w: 1, h: 1, family: 'wall', supportsTower: true, military: true, line: true },
    spiked: { cost: 35, hp: 170, w: 1, h: 1, family: 'wall', supportsTower: true, military: true, line: true },
    golem: { cost: 90, hp: 240, w: 1, h: 1, family: 'wall', supportsTower: true, military: true, line: true },
    sensor: { cost: 15, hp: 1, w: 1, h: 1, blocks: false, invulnerable: true, military: true },
    launcher: { cost: 70, hp: 200, w: 1, h: 1, family: 'wall', supportsTower: true, military: true, device: true },
    retractable: { cost: 45, hp: 200, w: 1, h: 1, family: 'wall', supportsTower: false, military: true, device: true, retracts: true },
    barricade: { cost: 8, hp: 70, w: 1, h: 1, military: true, line: true },
    palisade: { cost: 12, hp: 100, w: 1, h: 1, military: true, line: true },
    caltrops: { cost: 10, hp: 1, w: 1, h: 1, blocks: false, invulnerable: true, military: true },
    tower: { cost: 120, hp: 250, w: 1, h: 1, military: true },
    house: { cost: 80, hp: 120, w: 2, h: 2, housing: 4 },
    farm: { cost: 70, hp: 100, w: 2, h: 2, food: 6 },
    pendulum: { cost: 400, hp: null, w: 1, h: 1 },
    keep: { cost: 0, hp: 2000, w: 3, h: 3, housing: 6, food: 6 },
  },
  tower: { range: 6.5, damage: 12, rate: 1, projectileSpeed: 18 },
  spiked: { dps: 12, feedbackInterval: 0.2 },
  sensor: { radius: 1.5, delays: [0, 0.5, 1, 2], cooldown: 6, maxLinks: 3, flashDuration: 0.35 },
  launcher: { bolts: 3, interval: 0.25, damage: 30, range: 12, laneRadius: 0.45,
    cooldown: 5, projectileSpeed: 24, muzzleDuration: 0.12 },
  retractable: { rise: 0.4, hold: 8, lower: 0.4, cooldown: 6, occupancyRadius: 0.6, wait: 1.5 },
  golem: { awakenFraction: 0.5, hp: 350, damage: 35, radius: 1.2, interval: 1.2,
    knockback: 1, knockbackStep: 0.1, stun: 0.8, leash: 3.5, duration: 30,
    speed: 1.6, chaseRadius: 2.5 },
  enemies: {
    foot: { hp: 40, speed: 1.6, structDps: 8, unitDps: 10 },
    chiseler: { hp: 50, speed: 1.3, structDps: 24, unitDps: 4 },
    powder: { hp: 18, speed: 1.5, structDps: 6, unitDps: 6 },
    boss: { hp: 1200, hpBySiege: [1200, 1700, 2000], speed: 0.55, structDps: 0, unitDps: 40,
      windup: 1.4, slamDamage: 260, slamRadius: 1.6 },
  },
  explosion: { chainDelay: 0.12, radius: 2.5, unitDamage: 60, bossDamage: 140,
    structureDamage: 70, structureTileCap: 6 },
  pendulum: { duration: 1.1, reset: 20, radius: 2.2, damage: 160,
    bossDamage: 450, structureDamage: 120, knockback: 2, stun: 1.2,
    slowFactor: 0.5, slowDuration: 2, knockbackStep: 0.1, drumSpeed: Math.PI },
  inhabitants: { hp: 30, fleeSpeed: 2.2, alertRadius: 7, idleRadius: 2,
    chaseRadius: 2.5 },
  combat: { attackRange: 0.7, separationRadius: 0.55, separationStrength: 0.7,
    bossSlamCooldown: 0, inhabitantWanderSpeed: 0.45, spawnSpacing: 0.18,
    chiselChipInterval: 0.16, pillageRadius: 1.5 },
  frontier: {
    budget: 1950, baseFee: 600, damageLiability: 0.5, casualtyPenalty: 25,
    enclosure: { clearance: 2, coreDistance: 14 },
    budgets: { min: 1000, max: 6000, roundTo: 10, archetypes: {
      compact: { districts: ['town'], weights: [1], equipmentAllowance: 0.35 },
      twin: { districts: ['town','sister'], weights: [1,0.5], equipmentAllowance: 0.25 },
      outpost: { districts: ['town','outpost'], weights: [1,0.6], equipmentAllowance: 0.25 },
      handcrafted: { districts: ['town','farms','hamlet'], weights: [1,0,0], equipmentAllowance: 0.25 },
    } },
    scouting: { advancedCost: 50 },
    thankYouThreshold: 150, thankYouRate: 0.05, thankYouCap: 80,
    negotiationMultiplier: 1.5, starterCommunication: 2, propertySightRadius: 7,
    guards: { count: 4, hp: 100, speed: 2, damage: 10, interval: 1, engageRadius: 4, leashRadius: 5 },
    garrison: { costs: { footmen: 1, archers: 1.2, cavalry: 2 }, baseBudget: 2,
      sizeBudget: 0.35, wealthBudget: 0.002, fortificationBudget: 0.5, difficultyBudget: 0.03,
      minBudget: 3, maxBudget: 8, wealthRange: [0.65,1.35],
      archetypeBudget: { compact: 1, twin: 0.85, outpost: 0.9 },
      typeWeights: { footmen: 1, archers: 1, cavalry: 0.65 }, poorCavalryWeight: 0.25,
      poorThreshold: 0.9, subsetChance: 0.5 },
    // Reusable golem walls. HP fraction carries across forms; the canyon keeps
    // the one-shot CONFIG.golem behaviour.
    golem: { activeHp: 160, guardLeash: 1.5, patrolLeash: 4, activeDuration: 20, cooldown: 30,
      idleReturn: { guard: 2, patrol: 4 }, returnHpFraction: 0.3, occupancyRadius: 0.6,
      reformTime: 0.5, repathInterval: 0.5 },
    infirmary: { patients: 2, rate: 3, pool: 120, retreatFraction: 0.3, recoverFraction: 0.85,
      combatRadius: 1, retryInterval: 1 },
    archers: { hp: 60, speed: 1.8, range: 5, damage: 6, interval: 1.4, projectileSpeed: 18,
      retreatFraction: 0.35, recoverFraction: 0.85, fallDamage: 12, fallStun: 1, scanInterval: 0.5 },
    cavalry: { hp: 130, speed: 3.2, damage: 10, interval: 1.1, chargeDamage: 10,
      retreatFraction: 0.4, recoverFraction: 0.8, sortieDuration: 8, cooldown: 12, restDuration: 2,
      targetRadius: 18, groupRadius: 2.5, maxGroup: 3, outnumbered: 3,
      caltropsFactor: 0.55, narrowFactor: 0.65, denseFactor: 0.65, narrowBlocked: 2,
      decisionInterval: 0.75, priorityRadius: 5, specialistPriority: 3, roadPriority: 2 },
    militia: { hp: 55, speed: 1.7, damage: 5, interval: 1.2, engageRadius: 3, leashRadius: 4,
      retreatFraction: 0.3, countPerDistrict: 1 },
    ownerDefense: { pieces: 2 }, guardRequestLimits: { 2: 2, 3: 4 },
    gateHp: 130,
    breachWeights: { foot: { hp: 0.16, gate: 1 }, chiseler: { hp: 0.035, gate: 0.5 },
      powder: { hp: 0.2, gate: 1 }, boss: { hp: 0.05, gate: 1 } },
    emergencyCap: 120, maxConstructionSites: 3, maxMakeshiftStructures: 12, buildTime: 2, fieldBuildReduction: 0.3,
    repair: { allowanceFraction: 0.25, damageFreeSeconds: 3, duration: 5,
      priceMultiplier: 1.5, fieldMultipliers: [1, 0.85, 0.7, 0.55] },
    starterField: 1, enemyBuildClearance: 1,
    skills: { starter: { communication: 2, structural: 1, field: 1, mechanical: 1 }, max: 4,
      structuralHpPerLevel: 0.05, mechanicalCooldownPerLevel: 0.08, minBuildTime: 1.1,
      creationPoints: 3, creationMax: 3,
      // Mechanical return-speed bonus for reusable Frontier golems, by level.
      golemReturnBonus: [0, 0, 0.1, 0.15],
      reputationScores: { 'Exceptional Engineering': 4, 'Strong Defense': 3, 'Acceptable Defense': 2, 'Costly Victory': 1, 'Contract Failed': 0 },
      completionPoints: 1, exceptionalPoints: 2 },
    generator: { maxAttempts: 20, objectiveSpawnDistance: 7, minDefensiveTiles: 12,
      minDistrictValue: 300,
      guardCounts: [3,4,5], farmIntactFraction: 0.8, specialReward: 80, specialPenalty: 60,
      footCount: [3,5], extraWaveCount: [0,2], placementAttempts: 160,
      centreJitter: { x: 3, y: 4 }, ringRadius: { x: 19, y: 17 }, farRadius: { x: 24, y: 23 },
      spawnDistrictDistance: 12, spawnSlide: 28, edgeMargin: 5 },
    // Generated sieges: unequal multi-directional fronts. Strength weights
    // approximate threat; bands drive the approximate scout intel.
    fronts: { strength: { foot: 1, chiseler: 1.5, powder: 2, boss: 8 },
      plans: { single: {}, mainSecondary: { main: [62,75] }, mainDiversion: { main: [70,82] }, encirclement: { main: [52,60] } },
      bands: { major: 0.5, secondary: 0.2 }, waveTwoChance: 0.35, waveTwoMain: 0.7, waveSplit: 46, warningLead: 5, mainSpawns: 2 },
    caltrops: { uses: 10, damage: 4, slowFactor: 0.5, slowDuration: 2 },
    bonuses: { allCivilians: 80, workshop: 60 },
    rating: { exceptional: 95, strong: 80, acceptable: 60, strongCasualties: 1 },
    property: {
      keep: { value: 1000 }, house: { value: 140 }, shop: { value: 240, hp: 140 },
      warehouse: { value: 400, hp: 200 }, workshop: { value: 300, hp: 180, initialHp: 108 },
      farm: { value: 180 }, hamlet: { value: 160 },
      barn: { value: 70, hp: 80 },
    },
    requests: {
      merchant: { reward: 120, communication: 2 }, farmer: { reward: 80, communication: 3 },
      workshop: { reward: 90, communication: 2 }, elder: { reward: 100, communication: 3 },
    },
    siege: { bossHp: 720, groups: [
      { t: 0, type: 'foot', count: 4, spacing: 1.5, lane: 0 },
      { t: 8, type: 'foot', count: 4, spacing: 2, lane: 1 },
      { t: 18, type: 'foot', count: 3, spacing: 2, lane: 2 },
      { t: 28, type: 'chiseler', count: 3, spacing: 2, lane: 1 },
      { t: 38, type: 'powder', count: 2, spacing: 2, lane: 1 },
      { t: 48, type: 'foot', count: 4, spacing: 2, lane: 0 },
      { t: 62, type: 'chiseler', count: 3, spacing: 2, lane: 2 },
      { t: 74, type: 'boss', count: 1, spacing: 0, lane: 1 },
      { t: 84, type: 'foot', count: 3, spacing: 2, lane: 1 },
    ] },
  },
};

// Castle Builder: the player owns every building. Canyon and Frontier never
// create these types; `height` drives battlement line of sight (0 = ground).
Object.assign(CONFIG.structures, {
  lowwall: { cost: 8, hp: 90, w: 1, h: 1, blocks: false, climb: true, military: true, line: true, height: 1 },
  highwall: { cost: 55, hp: 420, w: 1, h: 1, family: 'wall', supportsTower: true, military: true, line: true, height: 3, enemyDamageFactor: 0.6 },
  oil: { cost: 85, hp: 260, w: 1, h: 1, family: 'wall', supportsTower: true, military: true, height: 2 },
  stairs: { cost: 10, hp: 80, w: 1, h: 1, blocks: false, military: true },
  barracks: { cost: 140, hp: 260, w: 3, h: 2, settlement: true, height: 2 },
  armory: { cost: 120, hp: 200, w: 2, h: 2, settlement: true, height: 2 },
  blacksmith: { cost: 110, hp: 200, w: 2, h: 2, settlement: true, height: 2 },
  stables: { cost: 130, hp: 200, w: 3, h: 2, settlement: true, height: 1 },
  depot: { cost: 70, hp: 160, w: 2, h: 2, settlement: true, height: 1 },
});
for (const type of ['wall', 'gate', 'spiked', 'golem', 'launcher', 'retractable', 'tower', 'house', 'keep']) {
  CONFIG.structures[type].height ??= { tower: 3, keep: 3, house: 2 }[type] ?? 2;
}
CONFIG.structures.farm.height = 0;

CONFIG.castle = {
  startingGold: 2000,
  keep: { hp: 2200, housing: 6, food: 6, garrison: { footmen: 2, archers: 2, cavalry: 0 } },
  buildings: { house: 60, farm: 50 },
  // Castle Builder prices for shared structures; Canyon and Frontier keep theirs.
  prices: { wall: 12, gate: 40, tower: 90, spiked: 25, golem: 70, launcher: 60, retractable: 35, sensor: 12,
    lowwall: 5, highwall: 35, oil: 70, stairs: 8,
    barricade: 6, palisade: 9, caltrops: 8 },
  keepDamageFactor: 0.55,
  // Construction categories shown in the palette, in order.
  categories: {
    Settlement: ['keep', 'house', 'farm'],
    Military: ['barracks', 'stables', 'tower'],
    Logistics: ['armory', 'blacksmith', 'depot'],
    Fortifications: ['lowwall', 'wall', 'highwall', 'gate', 'stairs'],
    'Defensive machinery': ['oil', 'murderholes', 'spiked', 'golem', 'sensor', 'launcher', 'retractable', 'barricade', 'caltrops'],
    'Roads and access': ['dirt', 'paved', 'courtyard', 'clearroad'],
  },
  roads: { dirt: { cost: 2, speed: 1.2, enemySpeed: 1.1 }, paved: { cost: 5, speed: 1.4, enemySpeed: 1.15 },
    courtyard: { cost: 4, speed: 1.35, enemySpeed: 1.15 } },
  terrain: { ford: 0.55, forest: 0.7, hill: 0.9, climb: 0.35, climbCost: 4, narrowCost: 0.25 },
  houseFood: 0, farmFood: 9, houseHousing: 4,
  barracks: { footmen: 4, archers: 2 }, stables: { cavalry: 3 },
  recruit: { footmen: 15, archers: 20, cavalry: 35 },
  militiaPerHouses: 2, maxMilitia: 6,
  // Underfed garrisons keep fighting at reduced strength.
  hunger: { minHp: 0.6, minDamage: 0.7 },
  income: { base: 400, perCivilian: 8, perHouse: 15 },
  rebuildRate: 0.6, repairRate: 0.5,
  supplies: {
    keep: { ammo: 40, repair: 20, produce: { ammo: 0, repair: 0 } },
    armory: { ammo: 150, produce: { ammo: 0.9 }, prepRestock: 120 },
    blacksmith: { repair: 60, produce: { repair: 0.25 }, prepRestock: 45 },
    depot: { ammo: 100, repair: 40 },
    tower: { ammo: 30, request: 15 }, stairs: { ammo: 40, request: 20 },
    gate: { ammo: 12, request: 6 }, oil: { ammo: 18, request: 6 },
    batch: { ammo: 15, repair: 10 },
  },
  porters: { hp: 30, speed: 2.1, cartSpeed: 3.1, cartBatch: 1.5, perCivilians: 4, min: 2, max: 12,
    load: 1, unload: 0.8, adjacentLoad: 0.4, dispatchInterval: 0.5, dangerRadius: 3, dangerCost: 10,
    wallDanger: 2, maxRisk: 3, stairCost: 1.5, wallCost: 1.1, congestion: 0.5, fieldRefresh: 2 },
  adjacencyGap: 1, adjacencyTransfer: 2,
  quiver: 24, barracksQuiver: 36, emptyQuiverInterval: 3, quiverRefill: 6,
  highRange: 2, hillRange: 1, wallTowerRange: 1.5, keepRange: 6, keepRate: 1.5,
  murderHoles: { cost: 70, hp: 60, damage: 45, splash: 18, radius: 1.25, cooldown: 6, ammo: 3 },
  oil: { charges: 3, ammoPerCharge: 6, damage: 70, burn: 10, burnDuration: 3, radius: 1.7, cooldown: 8, pour: 0.9 },
  rally: { radius: 10, threatRadius: 9, keepFraction: 0.6, duration: 25, damage: 1.25 },
  repair: { allowance: 0.25, materials: 10, duration: 4, damageFree: 3 },
  overlay: { fast: 10, slow: 20 },
  zone: { x: 24, y: 24, w: 16, h: 16 },
  // Wooden watchtower: a cheaper, weaker variant of the archer tower.
  watchtower: { gold: 30, hp: 140, range: -1.5, ammo: 18, height: 2 },
  // ---- Settlement economy (off when a castle is created with sandbox:true) ----
  economy: {
    daySeconds: 30,
    startVillagers: 6, startTimber: 45, startStone: 0, startFoodDays: 7, startGold: 1600, keepAmmo: 100,
    keepHousing: 10, houseHousing: 5,
    siegeDays: [8, 12, 12], laterSiegeDays: 10,
    foodPerMouth: 1,
    villagerSpeed: 2.2, allocInterval: 1, buildersPerProject: 3,
    // Production per worker per day while working on site. Forest/rock buildings
    // scale with nearby resource tiles (full yield at `full` tiles in `radius`).
    jobs: {
      keepForage: { category: 'food', rate: 1.5, slots: 2 },
      keepWood: { category: 'timber', rate: 1.5, slots: 2 },
      forager: { category: 'food', rate: 4.5, slots: 2, tile: 'T', radius: 4, full: 8 },
      farm: { category: 'food', rate: 6, slots: 2 },
      woodcutter: { category: 'timber', rate: 8, slots: 2, tile: 'T', radius: 4, full: 8 },
      stonemason: { category: 'stone', rate: 5, slots: 2, tile: '#', radius: 4, full: 6 },
    },
    weights: { off: 0, low: 1, normal: 2, high: 3 },
    foodSafeguardDays: 3, starvingWork: 0.7, leaveAfterDays: 1, populationFloor: 6,
    minWorkersAfterRecruit: 3, barracksPop: 12,
    immigrationBase: 1.6, maxArrivalGroup: 2, birthDays: 8, birthHappiness: 60,
    foodDaysGood: 5, foodDaysLow: 2,
    safety: { base: 15, tower: 6, watchtower: 5, towerCap: 35, wallPiece: 0.4, wallCap: 25,
      victory: 20, civilianLost: 4, buildingLost: 3, decayPerDay: 2, unsafe: 25 },
    happiness: { base: 30, fed: 30, low: 15, hungry: 5, housed: 15, homeless: -20, safety: 0.25 },
    messages: 20,
  },
  // Materials per structure (gold prices stay in `prices`/`buildings`).
  materials: {
    forager: { timber: 15 }, woodcutter: { timber: 15 }, stonemason: { timber: 20 },
    house: { timber: 20 }, farm: { timber: 20 }, depot: { timber: 15 },
    watchtower: { timber: 20 }, palisade: { timber: 1 }, barricade: { timber: 1 },
    lowwall: { timber: 2 }, stairs: { timber: 3 }, gate: { timber: 8 },
    wall: { stone: 3 }, highwall: { stone: 6 }, tower: { timber: 10, stone: 12 },
    oil: { stone: 6 }, murderholes: { stone: 6 },
    armory: { timber: 20, stone: 15 }, blacksmith: { timber: 20, stone: 15 },
    barracks: { timber: 30, stone: 10 }, stables: { timber: 30, stone: 10 },
    spiked: { timber: 4, stone: 3 }, golem: { stone: 12 }, launcher: { timber: 10, stone: 4 },
    retractable: { stone: 6 }, sensor: { timber: 2 },
  },
  // Construction effort in worker-seconds (sim time at 1×).
  buildWork: { palisade: 4, barricade: 2, lowwall: 3, wall: 6, highwall: 10, gate: 10, stairs: 4,
    watchtower: 20, tower: 40, oil: 20, spiked: 8, golem: 20, launcher: 15, retractable: 15, sensor: 4, caltrops: 3,
    house: 30, farm: 30, forager: 24, woodcutter: 24, stonemason: 30, depot: 30,
    armory: 45, blacksmith: 45, barracks: 60, stables: 60, default: 15 },
};
for (const [type, def] of Object.entries({ forager: { hp: 90 }, woodcutter: { hp: 90 }, stonemason: { hp: 140 } }))
  CONFIG.structures[type] = { cost: 0, w: 2, h: 2, settlement: true, height: 1, ...def };
Object.assign(CONFIG.castle.buildings, { forager: 20, woodcutter: 20, stonemason: 40 });
// Economy palette: the keep is pre-built and production huts lead the list.
CONFIG.castle.economyCategories = {
  Settlement: ['house', 'forager', 'woodcutter', 'farm', 'stonemason'],
  Military: ['watchtower', 'tower', 'barracks', 'stables'],
  Logistics: ['armory', 'blacksmith', 'depot'],
  Fortifications: ['palisade', 'lowwall', 'wall', 'highwall', 'gate', 'stairs'],
  'Defensive machinery': ['oil', 'murderholes', 'spiked', 'golem', 'sensor', 'launcher', 'retractable', 'barricade', 'caltrops'],
  'Roads and access': ['dirt', 'paved', 'courtyard', 'clearroad'],
};

// Frontier properties are client-owned. Canyon never creates these types.
for (const type of ['shop', 'warehouse', 'workshop', 'barn']) CONFIG.structures[type] = {
  cost: 0, hp: CONFIG.frontier.property[type].hp, w: 2, h: 2, civilian: true,
};

// Zombie Siege has independent balance and no Castle/Frontier resources.
CONFIG.zombie = {
  startingSalvage: 1500, startingArchers: 12,
  scent: { cell: 2, workGain: 1.0, walkGain: 0.3, shelterGain: 0.5, max: 100, prune: 0.05, halfLife: 150, step: 0.5, levels: { low: 10, moderate: 30, high: 60, veryHigh: 85 } },
  investigation: { threshold: 30, radius: 10, maxShare: 0.2, maxPerAsset: 6, dwell: 8, maxSeconds: 25, evalEvery: 1, scentConsume: 0.5,
    budgets: { farm: 0.4, house: 0.25, factory: 0.15, office: 0.15, depot: 0.15, warehouse: 0.15, scrapyard: 0.1 },
    minCondition: 0.1, dps: { farm: 0.02, house: 4, building: 6, scrapyard: 2 } },
  condition: { houseHalfBelow: 0.5, gatherFloor: 0.5 },
  terrain: { rubbleSpeed: 0.65, startRadius: 12, startNoise: 1.5, startCoherence: 0.5, entryMargin: 2, clearPatchShare: 0.1, clearPatchSize: 3 },
  fertile: { patches: 3, minRadius: 6, maxRadius: 9, minDistance: 10, maxDistance: 22, bonus: 0.5, shareNeeded: 0.5 },
  rubbleSalvage: 2,
  // Urban wasteland (DESIGN_DECISIONS 2026-12-21, E): new campaigns only.
  // Streets every `streetSpacing` tiles: sidewalk, two asphalt lanes, sidewalk.
  // Version 2 (DESIGN_DECISIONS 2026-12-23): streets mostly buried. Road
  // cover = roadCover ± roadCoverVariation from smooth noise (cell tiles),
  // +roadSpill beside a ruined block, −junctionClear on junctions/crossings.
  // Only roadScrapShare of road rubble pays rubble scrap.
  urban: { streetSpacing: 12, lotShare: 0.3, blockRubble: 0.8, wreckDensity: 0.06,
    roadCover: 0.66, roadCoverVariation: 0.3, roadCoverCell: 5, roadSpill: 0.18, junctionClear: 0.15, roadScrapShare: 0.05, junctionWrecks: 0.12,
    wrecks: { car: { share: 0.5, length: 1, scrap: 5 }, van: { share: 0.2, length: 1, scrap: 6 }, truck: { share: 0.12, length: 2, scrap: 7 },
      bus: { share: 0.1, length: 3, scrap: 8 }, container: { share: 0.08, length: 2, scrap: 9 } },
    propDensity: 0.22 },
  // Self-preservation (DESIGN_DECISIONS 2026-12-21): retreat within 6 tiles,
  // resume only after 8 s with no zombie within 9 tiles of the work.
  work: { clearSeconds: 6, gatherSeconds: 1, load: 15, threatRadius: 6, dangerRadius: 9, resumeSeconds: 8, clearCrew: 2 },
  construction: {
    builderCrew: 3, maxWorkersPerSite: 4, extraWorker: 1, workerExponent: 0.8, cancelPenalty: 0.25, defaultSeconds: 5,
    buildSeconds: { halfwall: 2, walkway: 3, wall: 5, highwall: 10, gate: 12, highgate: 18,
      house: 15, farm: 20, granary: 18, stairs: 7, highstairs: 12, walkwaystairs: 5,
      connector: 10, highconnector: 15, bridge: 12, drawbridge: 18, charge: 5, ditch: 6 },
  },
  sites: { count: 6, slots: 4, nearReserve: 400, farReserve: 800, nearMin: 13, nearMax: 16, farMin: 20, farMax: 28, margin: 1, angleJitter: 0.2, nearTarget: 2,
    // Elevated salvage buildings (DESIGN_DECISIONS 2026-12-20 "Active
    // preparation"). The scrapyard stays an open yard. HP is shared by the
    // whole building; tileCost prices repairs only (it is never paid to occupy).
    buildings: {
      depot: { height: 'standard', hp: 420, tileCost: 8 },
      warehouse: { height: 'standard', hp: 480, tileCost: 8 },
      factory: { height: 'high', hp: 640, tileCost: 12 },
      office: { height: 'high', hp: 560, tileCost: 12 },
    } },
  // Legacy preparation duration is retained only for pre-v13 migration.
  prep: { seconds: 120, saveEvery: 5 },
  hordes: { first: 300, interval: 300 },
  survival: {
    city: {
      coverage: [0.4, 0.5], buildings: [26, 36], intactShare: 0.4, damagedShare: 0.4,
      districtSize: 16, roadCover: 0.18, roadVariation: 0.12,
      maxStoreys: 4, forceSeconds: 3, stairSeconds: 1.2, flightSeconds: 1.6, rampSeconds: 3,
      landingReason: 'Stair flight blocked by rubble', blockedFlightChance: 0.5,
      windowChance: 0.4, fixtureSpacing: [3, 4], furnishedShare: 2 / 3,
      // Furniture plus containers per walkable storey area, excluding
      // stock / parking grids, which use the fixture spacing above.
      blockingDensity: 0.05,
      refuge: { cacheRange: 15, caches: 2, candidateRange: 30, archetypes: 3, safeRadius: 8 },
      // SPEC §19.2 infestation tiers: odds of none/isolated/infested/heavy by
      // condition; footprints ≥ largeArea roll one tier up with largeBump;
      // heavy needs ≥ heavyArea tiles.
      infestation: {
        odds: { intact: [0.5, 0.32, 0.15, 0.03], damaged: [0.22, 0.36, 0.3, 0.12] },
        counts: { isolated: [1, 2], infested: [3, 5], heavy: [6, 9] },
        largeArea: 48, largeBump: 0.3, heavyArea: 36, roomsPerExtra: 2,
      },
      // SPEC §19.2-19.5: noise wakes dormant zombies of the same building within
      // noiseRadius tiles; an awake indoor zombie with nothing to chase returns
      // home and sleeps after leashSeconds; rooms count as seen at roomSeenShare.
      clearance: {
        noiseRadius: 6, leashSeconds: 20, roomSeenShare: 0.5, statusSeconds: 0.5,
        barricadeHp: 120, barricadeDps: 6, repairSeconds: 2, repairCost: 3,
        lookoutRadius: 10, lookoutPerStorey: 1.5,
      },
      demolition: {
        secondsPerTileStorey: 1.5, chargeSalvage: 20, plantSeconds: 6, fuseSeconds: 10,
        blastWakeRadius: 20, blastCallRadius: 24, rubbleSalvage: { manual: 3, controlled: 1 },
      },
      functions: { workshopCostFactor: 0.8 },
      // Land use (DESIGN_DECISIONS 2026-12-29): lots ranked by smooth seeded
      // noise; the lowest `industrialShare` and the highest `commercialShare`
      // share form those districts. Weights choose among archetypes that fit.
      landUse: { cell: 22, industrialShare: 0.2, commercialShare: 0.3,
        residential: { apartment: 6, office: 1 },
        commercial: { office: 3, apartment: 1, supermarket: 2 },
        industrial: { warehouse: 5, parking: 3, office: 1 } },
      dimensions: {
        shop: { w: [4, 6], h: [5, 7], floors: [1, 2] },
        apartment: { w: [7, 9], h: [9, 12], floors: [3, 4] },
        office: { w: [7, 9], h: [8, 11], floors: [3, 4] },
        warehouse: { w: [9, 11], h: [10, 13], floors: [1, 1], doubleHeight: true },
        supermarket: { w: [9, 11], h: [10, 13], floors: [1, 1] },
        school: { w: [9, 11], h: [12, 14], floors: [2, 2] },
        parking: { w: [8, 10], h: [10, 12], floors: [1, 1] },
      },
      containers: {
        grocery: [['shelf', 'food', 12], ['fridge', 'food', 8]],
        hardware: [['toolbox', 'salvage', 15], ['shelf', 'salvage', 20]],
        apartment: [['fridge', 'food', 8], ['locker', 'salvage', 8]],
        office: [['locker', 'salvage', 10]],
        warehouse: [['pallet', 'salvage', 25], ['pallet', 'salvage', 25], ['pallet', 'salvage', 25]],
        supermarket: [['shelf', 'food', 15], ['shelf', 'food', 15], ['fridge', 'food', 15]],
        school: [['shelf', 'food', 10], ['locker', 'salvage', 10]],
        parking: [['vehicle', 'salvage', 15], ['vehicle', 'salvage', 15]],
      },
      hq: {
        shop: { housing: 3, storage: 10, posts: 2 },
        apartment: { perFlat: 2, storage: 6, posts: 6 },
        office: { perRoom: 1, storage: 5, posts: 5 },
        warehouse: { housing: 4, storage: 12, posts: 2 },
        supermarket: { housing: 5, storage: 11, posts: 3 },
        school: { perRoom: 1, storage: 4, posts: 4 },
        parking: { housing: 2, storage: 3, posts: 2 },
      },
      inspection: {
        damagedHpShare: 0.65,
        metresPerTile: 2, rounding: 10, visionPerStorey: 1,
        ratings: {
          defensibility: [1, 2, 3, 4], visibility: [5, 3, 2, 1],
          housing: [10, 6, 4, 3], storage: [600, 350, 200, 100],
          windowPosts: [6, 4, 2, 1], expansion: [30, 15, 8, 1],
        },
      },
    },
    startingSalvage: 40, startingFood: 20,
    firstHorde: 360, hordeFactors: [0.25, 0.4, 0.6, 0.8],
    wandererCap: 6, wandererGrace: 15, roamDistance: 12, noticeRange: 7, hearingRange: 3, sprintHearingRange: 5,
    giveUpSeconds: 10, attackRange: 0.8, attackWindup: 0.5, attackDamage: 8, attackInterval: 1.2,
    vision: 8, elevatedVision: 12,
    player: {
      walkSpeed: 1.55, sprintFactor: 1.8, sprintDrain: 20, staminaRegen: 15, staminaDelay: 1,
      transitionSeconds: 1.1, hp: 100, stamina: 100, hpRegen: 2, hpDelay: 6,
      reach: 1.5, carry: 30, searchSeconds: 3, clearSeconds: 4, repairInterval: 1,
      melee: { windup: 0.15, cooldown: 0.75, cost: 12, range: 1.4, arc: 40,
        damage: 13, knockback: 0.4, stagger: 0.6, targets: 2 },
    },
    inspectionRadius: 12, inspectionCount: 3,
    secureSeconds: 5, secureCost: 10, contactRange: 1.5, joinRange: 2, survivorHp: 40,
    injuredSpeed: 0.5, needFood: 10, rubbleMin: 2, rubbleMax: 4, groupCount: 5,
    firstMin: 8, firstMax: 12,
    groupMin: 1, groupMax: 3, holdoutSize: 3, injuredSalvage: 5, bringsMax: 10,
  },
  ambient: { grace: 180, wandererInterval: 40, wandererMin: 1, wandererMax: 2,
    wandererCap: 4, capPerHorde: 2, groupMinInterval: 150, groupMaxInterval: 240,
    groupSize: 4, groupPerHorde: 2, groupCap: 20, hordeExclusion: 60,
    structureDistance: 20, runnerHorde: 4, runnerShare: 0.2 },
  safety: { repairSeconds: 5, repairRadius: 3, keepUpgradeSeconds: 10 },
  // Rubble beneath a heap stands in for this many bodies of height. It is
  // never corpse mass, and it never spreads to neighbouring heaps.
  rubbleRampHeight: 5,
  economy: {
    startingFood: 40, startingCivilians: 6, keepCivilianHousing: 8, keepCapacity: 60, granaryCapacity: 100,
    prices: {house:35, farm:40, granary:50}, hp: {house:160, farm:1, granary:200},
    foodCosts: {archer:20, sniper:15, flamer:15, survivor:8},
    baseYield:30, workersPerFarm:2, farmSize:4, roofCapacity:2, replantCost:10,
    tramplePerSecond:.04, bruteTrample:3, lossOnDestroyed:1,
    access:[{max:8,factor:1,housing:4},{max:16,factor:.75,housing:4},{max:Infinity,factor:.5,housing:2}],
    legacyCap:12, legacyGrowth:2, debugHousing:1000,
    // New games start with one free House and Farm (DESIGN_DECISIONS
    // 2026-12-19). Ranges are tiles between the keep's outer edge and the
    // footprint; a range widens by `expandStep` up to `maxRange` if empty.
    startingSettlement: { house:{min:3,max:6}, farm:{min:6,max:7}, clearance:2, expandStep:2, maxRange:24 },
  },
  refunds: { current: 1, earlier: 0.75 },
  civilians: { speed:1.2, contactRadius:.6, contactSeconds:1, commuteCap:40 },
  keepHp: 2200, keepDamageFactor: 0.5, keepHeight: 3.5,
  // Commander movement (DESIGN_DECISIONS 2026-12-28): bodyRadius is the
  // collision cylinder; hatchRadius / doorRadius are the trapdoor and keep-door
  // prompt reach; transitionSeconds is the descend/ascend move.
  commander: { eyeHeight: .82, walkSpeed: 1.55, sprintFactor: 1.8, parapetInset: .1, bodyRadius: .2,
    hatchRadius: .55, doorRadius: .9, transitionSeconds: 1.1, fov: 74, lookSensitivity: .0025 },
  // buildSeconds: one builder's simulation time for the upgrade to this level
  // (worker construction, DESIGN_DECISIONS 2026-12-23). No siege requirement:
  // the previous level, salvage and builders are enough (DESIGN_DECISIONS 2026-12-23, resource-based keep).
  keepLevels: [
    {cost:0,military:12,hpMult:1,doorMult:1,visualHeight:1,mounts:0},
    {cost:350,buildSeconds:30,military:16,hpMult:1.25,doorMult:1.25,visualHeight:1,mounts:0},
    {cost:600,buildSeconds:45,military:20,hpMult:1.5,doorMult:1.5,visualHeight:1.5,mounts:0},
    {cost:900,buildSeconds:60,military:24,hpMult:1.8,doorMult:1.75,visualHeight:1.5,mounts:2},
    {cost:1300,buildSeconds:90,military:30,hpMult:2.2,doorMult:2,visualHeight:1.5,mounts:4},
  ],
  wallHeight: 2, highWallHeight: 3, halfWallHeight: 0.55, wallHp: 150,
  prices: { wall: 10, stairs: 15, highwall: 28, highstairs: 33, halfwall: 4, ditch: 6, connector: 30, highconnector: 48, gate: 40, highgate: 70, bridge: 20, drawbridge: 45, walkway: 6, walkwaystairs: 11, charge: 70 },
  // Per-piece durability. Gates are the weak point a horde prefers to breach;
  // spans are never bashed and instead collapse when an anchor is lost.
  pieceHp: { wall: 150, stairs: 150, highwall: 270, highstairs: 270, halfwall: 60, ditch: 1, connector: 150, highconnector: 270, gate: 120, highgate: 200, bridge: 100, drawbridge: 120, walkway: 90, walkwaystairs: 90, charge: 1 },
  // Explosive charge (SPEC §16.8). Falloff f = 1 − d/blastRadius (planar).
  // Units take unitDamage×f (friendly fire), pieces structureDamage×f×
  // resistance (keep, door and ditches immune), corpse mass within the blast
  // loses pileStrip×f. A blast kill leaves massCentre…massEdge of a corpse.
  // Proximity mode fires after `threshold` living zombies stay within
  // detectRadius for confirmSeconds. Manual detonation is always available.
  // New charges start at maxThreshold (SPEC §16.21); saved ones keep theirs.
  charge: {
    blastRadius: 2.5, detectRadius: 2.5, minThreshold: 5, maxThreshold: 30, confirmSeconds: 0.3,
    unitDamage: 150, structureDamage: 220, pileStrip: 0.6, massCentre: 0.15, massEdge: 0.5, knockback: 0.35,
    resistance: { wall: 1, stairs: 1, gate: 1, highgate: 0.8, connector: 1, highconnector: 0.65, halfwall: 1, highwall: 0.65, highstairs: 0.65, bridge: 1.3, drawbridge: 1.3, walkway: 1.3, walkwaystairs: 1.3, house:1, granary:1, farm:1 },
  },
  // Integrated stairs have one entrance and a fixed traversal time for both
  // factions. Ditches fill before bodies contribute to a ramp (SPEC §16.7).
  stairClimbSeconds: 1.2, keepJoinSeconds: 1, vaultSeconds: 1.75, halfWallSpeed: 0.8, halfWallWear: 1,
  ditchDepth: 1, ditchInSeconds: 0.6, ditchOutSeconds: 2.2, ditchSpeed: 0.6, ditchFillMass: 10, ditchFillBuckets: 4,
  // Breach costs are walking-equivalents (tiles) of the time a breach takes, so
  // the horde takes any open way round, then a gate, and masonry last (SPEC §16.17).
  gateBreachCost: 24, highGateBreachCost: 40,
  gateOpenSeconds: 0.6, gateCloseSeconds: 0.8, gateHoldSeconds: 0.6, gateApproachSteps: 4,
  // Walkways (SPEC §16.24): each ground zombie beneath a manned walkway tile
  // wears it by walkwayWear[kind] HP/s. Zombies never stop for it.
  walkwayWear: { shambler: 0.5, runner: 0.25, brute: 4 },
  bridgeMaxSpan: 6, bridgeLandingCost: 10, bridgeLandingSeconds: 1.2, fallDamage: 10,
  // Retractable drawbridge (SPEC §16.6): a shorter, dearer span the player
  // raises and lowers in drawbridgeSeconds. Each zombie standing on its deck
  // wears it by drawbridgeWear HP/s (shared over the span); below jamBelow of
  // its HP the winch jams until repaired; at 0 the span falls.
  drawbridgeMaxSpan: 4, drawbridgeSeconds: 3, drawbridgeWear: 2, jamBelow: 0.35,
  archerHp: 40, archerRange: 7, elevatedRange: 2, archerDamage: 12,
  archerRate: 1, archerSpeed: 2, meleeRadius: 0.8, priorityRadius: 3,
  eyeHeight: 1, meleeFireFactor: 0.5,
  rescueRadius: 2, roofCapacity: 6,
  // Keep garrison defence (SPEC §16.46, DESIGN_DECISIONS 2026-12-24/28): undeployed
  // soldiers of these kinds man up to positions[keepLevel-1] firing windows in
  // the keep's upper faces, one per outer face-tile slot. A window shooter
  // stands on an inner floor at windowFloor (eye windowFloor + archerEye) and
  // shoots from windowOut tiles outside its face. Each covers the half-plane in
  // front of its own face. Level 5's value is provisional.
  garrison: { positions: [4, 6, 8, 10, 12], kinds: ['archer', 'sniper'], inset: 0.22, windowFloor: 2.4, windowOut: 0.02 },
  zombieSpeed: 1.35, speedVariation: 0.1,
  kinds: {
    shambler: { hp: 36, speedMultiplier: 1, wallDpsMultiplier: 1, unitDpsMultiplier: 1, corpseMass: 1 },
    runner: { hp: 22, speedMultiplier: 1.6, wallDpsMultiplier: 0.5, unitDpsMultiplier: 1, corpseMass: 0.8 },
    brute: { hp: 160, speedMultiplier: 0.7, wallDpsMultiplier: 3, unitDpsMultiplier: 2, corpseMass: 2 },
  },
  unitDps: 6, wallDps: 8, aggroRange: 4, antiIdleSeconds: 8, breachCost: 150, highBreachCost: 270,
  // Masonry (walls, high walls, stairs, connectors) loses masonryDps per zombie;
  // wallDps is for the keep and its door only. Gates are not bashed at all.
  masonryDps: { shambler: 0.12, runner: 0.04, brute: 2.5 },
  // Gate pressure (SPEC §16.17). A pushing crowd's mass, at most `cap`, drives
  // stress with a short lag; HP is lost at rate × (pressure − hold). `depth` is
  // how many tiles back the crush reaches. The rest are display thresholds.
  pressureMass: { shambler: 1, runner: 0.5, brute: 3 },
  gatePressure: {
    depth: 6, cap: 60, buildSeconds: 2.5, reliefSeconds: 2,
    gate: { hold: 10, rate: 0.7 }, highgate: { hold: 15, rate: 0.5 },
    buildingAt: 0.5, damagedHp: 0.75, criticalHp: 0.35, criticalSeconds: 5,
  },
  // A gate whose crowd stays too small for gatePatience goes out of favour
  // (gateAvoidCost) for gateAvoidSeconds, one gatehouse at a time.
  gatePatience: 20, gateAvoidSeconds: 40, gateAvoidCost: 60,
  // With every wave in and nothing lost on either side for `seconds`, the last
  // zombies tear at what blocks them, so a siege always ends.
  stalemate: { seconds: 45, gateDps: 1, masonryDps: 1.2 },
  corpseSlowAt: 4, corpseSlow: 0.85, rampAt: 14, rampAtHigh: 22, climbSeconds: 1.5,
  // Deaths within corpseGatherSteps ground steps of a wall base roll to the
  // fullest unfinished pile there, so heaps form instead of thin smears.
  corpseGatherSteps: 2, corpseAttraction: 2.5, pileSpread: 0.5,
  // Zombies within rampSense steps of a ramp sense archers on its battlement
  // from further. 2 was tried with the spread crowd (SPEC §16.4): ramp
  // assaults then overran corridor archers and a corridor lost to a plain wall.
  rampAggroBonus: 3, rampSense: 1,
  // A ramp hunter remembers its prey across the change of acquisition range.
  pursuitRetainBonus: 3, pursuitCloserRatio: 0.5,
  rampReverseCooldown: 6, rampLoopReversals: 3, rampLoopWindow: 30,
  fuseSeconds: 1, blastDamage: 30, neutralSeconds: 15,
  maxHorde: 900, spawnSeconds: 45,
  spawnGroupSize: 16, spawnGroupWindow: 0.4,
  progression: {
    // Technology is unlocked by keep level (DESIGN_DECISIONS 2026-12-23):
    // surviving hordes only makes the next keep upgrade available. Ordinary
    // command functions are available from the start; equipment actions
    // arrive with their equipment.
    unlockKeepLevels: {
      wall: 1, gate: 1, stairs: 1, archer: 1, halfwall: 1, ditch: 1, walkway: 1, corpseRecovery: 1,
      stances: 1, basicFallback: 1, multiFallback: 1, fallbackConditions: 1, orders: 1, alarms: 1, zoneCounts: 1,
      targetPriority: 1, emergencyConditions: 1, sectorsCompromised: 1, customAlarms: 1,
      highwall: 2, highstairs: 2, highgate: 2,
      sniper: 3, charge: 3, connector: 3, detonate: 3,
      bridge: 4, drawbridge: 4, raiseDrawbridge: 4, lowerDrawbridge: 4, flamethrower: 4, fire: 4,
    },
    commandSlots: [0, 1, 2, 2, 2, 3, 3, 4, 5, 5],
  },
  leadership: {
    victoryXp: 100, survivorXp: 60, keepXp: 30, keepFraction: 0.75,
    orderXp: 15, maxOrderXp: 45, legacyXpPerSiege: 150, fearPerRank: 0.04,
    ranks: [
      { name: 'Recruit', xp: 0 }, { name: 'Sergeant', xp: 150 }, { name: 'Lieutenant', xp: 400 },
      { name: 'Captain', xp: 750 }, { name: 'Commander', xp: 1200 },
    ],
  },
  // Specialists (SPEC §16.12). They share the archer's model and orders;
  // only the weapon differs. Ammunition and fuel refill every preparation.
  sniper: { cost: 120, hp: 40, range: 12, damage: 75, seconds: 3, ammo: 24 },
  flamer: { cost: 150, hp: 50, range: 3.5, coneDegrees: 50, burstSeconds: 1.5, burstEvery: 4, bursts: 10, damage: 10, friendlyDamage: 10, friendlyFear: 12, maxFriends: 1 },
  // Fire (SPEC §16.12). Zombies burn for `seconds` at `dps`; contact spread is
  // checked every spreadEvery s and capped at maxBurning. Only `combustible`
  // pieces burn. A zombie's corpse mass loses massLoss × min(1, burn/seconds).
  fire: {
    seconds: 6, dps: 8, immuneSeconds: 4, staggerChance: .35, staggerSeconds: 1.5, staggerSpeed: .6,
    spreadEvery: .5, spreadChance: .25, spreadRadius: .5, maxBurning: 150,
    combustible: ['gate', 'highgate', 'bridge', 'drawbridge', 'walkway', 'walkwaystairs', 'house', 'granary', 'farm'], pieceIgnite: 1, pieceSeconds: 8, pieceDps: 6,
    pieceSpreadAfter: 4, pieceSpreadChance: .3, maxBurningPieces: 12,
    massLoss: .5, pileBurn: .015,
    screamChance: .03, screamCooldown: 6, screamSeconds: 2.5,
    screamLines: ["I'm burning! Help me!", 'Please — put it out!', 'What is happening to me?', 'Help! Somebody help!'],
    fearEach: .6, fearRadius: 4, fearCap: 6, screamFear: 25, screamRadius: 8, screamRepeat: 10,
    pieceFear: 4, pieceFearRadius: 3, fireDeathShock: 1.5,
  },
  command: {
    maxGroups: 8, maxFallbacks: 4, maxZones: 8, maxAlarms: 4,
    innerRadius: 6, evalSeconds: 0.25, rearmSeconds: 3, maxFires: 4,
    manualSeconds: 8, undoSeconds: 15, undoRadius: 2,
    raiseWaitSeconds: 10, alarmSeconds: 20, compromisedRadius: 2, compromisedCount: 3,
    feedLines: 4, feedSeconds: 6, groupLogLines: 10, maxNameLength: 48,
  },
  endless: { hpPerSiege: 0.04, maxHpBonus: 0.40, maxRunnerShare: 0.30, maxBruteShare: 0.08 },
  // Entry indices follow the clockwise order in ZOMBIE_ENTRIES.
  encounters: [
    { waves: [
      { start: 0, entries: [0, 1, 2], size: 180 },
    ] },
    { waves: [
      { start: 0, seconds: 44, entries: [0, 1], size: 250, groupSize: 20 },
    ] },
    { mix: { runner: 0.15 }, waves: [
      { start: 0, seconds: 50, entries: [7, 3, 5], size: 330, groupSize: 18 },
    ] },
    { mix: { runner: 0.16 }, waves: [
      { start: 0, seconds: 24, entries: [1, 5, 6], size: 135 },
      { start: 34, seconds: 27, entries: [6, 7], size: 285, groupSize: 22 },
    ] },
    { mix: { runner: 0.18, brute: 0.04 }, waves: [
      { start: 0, seconds: 32, entries: [0, 3, 4], size: 240, groupSize: 20 },
      { start: 29, seconds: 30, entries: [0, 4], size: 240, groupSize: 20 },
    ] },
    { mix: { runner: 0.22, brute: 0.04 }, waves: [
      { start: 0, seconds: 16, entries: [2, 3], size: 200, groupSize: 25, groupWindow: 0.25 },
      { start: 20, seconds: 14, entries: [4, 5], size: 180, groupSize: 24, groupWindow: 0.25 },
      { start: 38, seconds: 14, entries: [2, 5], size: 180, groupSize: 24, groupWindow: 0.25 },
    ] },
    { mix: { runner: 0.20, brute: 0.05 }, waves: [
      { start: 0, seconds: 24, entries: [6, 7], size: 240, groupSize: 24 },
      { start: 19, seconds: 25, entries: [6, 7], size: 280, groupSize: 28 },
      { start: 39, seconds: 18, entries: [1, 2], size: 120 },
    ] },
    { mix: { runner: 0.24, brute: 0.06 }, waves: [
      { start: 0, seconds: 22, entries: [0, 1, 3], size: 380, groupSize: 32, groupWindow: 0.25 },
      { start: 24, seconds: 22, entries: [4, 5, 7], size: 380, groupSize: 32, groupWindow: 0.25 },
    ] },
    { mix: { runner: 0.26, brute: 0.07 }, waves: [
      { start: 0, seconds: 38, entries: [0, 1], size: 210, groupSize: 24 },
      { start: 0, seconds: 38, entries: [2, 3], size: 210, groupSize: 24 },
      { start: 0, seconds: 38, entries: [4, 5], size: 210, groupSize: 24 },
      { start: 0, seconds: 38, entries: [6, 7], size: 210, groupSize: 24 },
    ] },
    { mix: { runner: 0.30, brute: 0.08 }, waves: [
      { start: 0, seconds: 28, entries: [0, 2, 4, 6], size: 320, groupSize: 20 },
      { start: 12, seconds: 12, entries: [1, 3, 5, 7], size: 200, groupSize: 25, groupWindow: 0.25 },
      { start: 33, seconds: 18, entries: [2, 3], size: 280, groupSize: 32, groupWindow: 0.25 },
      { start: 39, seconds: 18, entries: [0, 5], size: 100 },
    ] },
  ],
  // Corpse recovery clears the field but pays no salvage.
  victorySalvage: 300, recoverySalvage: 0, recruitCost: 0,
  roofOverrun: 8, repairRate: 0.5,
  // Keep repair (SPEC §16.15): preparation only, 1 salvage per hpPerSalvage HP,
  // rounded up to whole salvage. `step` is the fixed partial repair on offer.
  keepRepair: { hpPerSalvage: 5, step: 100 },
  // Debug diagnostics (SPEC §16.16): display thresholds the sim never reads.
  // A tile is congested from crowdTile zombies; a zombie is stuck after
  // stuckSeconds without progress while neither fighting nor breaking anything.
  diagnostics: { crowdTile: 6, stuckSeconds: 3 },
  // Crowd movement (SPEC §16.4). Each zombie walks to its own spot inside a
  // tile (laneGround/laneDeck from the tile centre) and picks among equally
  // short next tiles by crowding (crowdWeight per body), favouring the
  // field's own choice by steerBias. Soft separation (radius, strength per
  // second, at most separationStep a tick, separationSamples neighbours per
  // tile) keeps silhouettes apart. A zombie following the field waits rather
  // than step into a tile already holding crowdFull, so a bottleneck grows a
  // pressing crowd instead of a stack. No general slowdown: a 45% crowd slow
  // made a two-tile gap out-kill a salient (DESIGN_DECISIONS 2026-12-01).
  separationRadius: 0.55, separationStrength: 7, separationStep: 0.05, separationSamples: 12,
  laneGround: 0.33, laneDeck: 0.18, crowdFull: 8, crowdWeight: 1, steerBias: 0.9,
  // A crowded way on may give way to a step up to steerSlack tiles longer,
  // each extra tile weighing steerDetour bodies (trench crossings, SPEC §16.7).
  steerSlack: 1.5, steerDetour: 1,
  trenchCrowdCalm: 3, trenchCrowdCost: 0.6, trenchCrowdSeconds: 1,
  dt: SIM_DT,
  fog: { keep: 14, civilian: 3, soldier: 8, sniper: 12, elevationBonus: 3, evalSeconds: 0.25 },
  // The keep's own doorway and internal stair (SPEC §16.1). The door tile is
  // the ground tile outside the doorway; the stair lands on the roof tile
  // inside it. Zombies must batter the door down before using the stair.
  // Zombies enter the stair one at a time (stairGap seconds apart), so a
  // breached keep is still a choke point its roof archers can hold.
  keepDoor: { x: 31, y: 33, roofX: 31, roofY: 32 }, doorHp: 260, stairSeconds: 3, stairGap: 0.75,
  // Zombies within doorSense tiles of the doorway hunt the roof's archers.
  doorSense: 2,
  // Firing geometry (heights in wall units). An arrow must clear every surface
  // it crosses and a parapet lip wherever surfaces change height. Archers on a
  // wide deck step to the parapet facing their target (parapetReach inside it).
  // With these values the dead ground is ~1.2 tiles beyond a wall face and
  // ~1.8 tiles beyond the keep's.
  parapetHeight: 0.6, parapetReach: 0.3, targetHeight: 0.6, archerEye: 1.1,
  // Morale (SPEC §16.2). 0–100; thresholds have hysteresis.
  morale: {
    evalSeconds: 0.25, shakenBelow: 60, steadyAbove: 75, routBelow: 25, holdRoutBelow: 18, recoverAbove: 55,
    minRoutSeconds: 4, recovery: 5, safeRecovery: 12, shakenFire: 0.7, courageSpread: 0.18,
    // Fear per second for each source near the archer.
    sameDeck: 14, sameDeckRadius: 3, sameDeckNear: 4, sameDeckNearRadius: 6, climbing: 7, climbRadius: 4,
    // Morale recovers at `recovery` (safeRecovery with no zombie within
    // safeRadius) minus the current fear, so fear must exceed it to erode.
    // Heaps from pileFrom of a ramp worry archers on the wall they lean on.
    pileWarn: 2.5, pileFrom: 0.6, groundNear: 8, groundRadius: 2.5, crowd: 0.25, crowdBelow: 0.3, crowdRadius: 4, crowdFree: 10,
    neighbourCompromised: 2.5, neighbourRadius: 6, trapped: 3, deathShock: 18, deathRadius: 4,
    // Hold Ground damps fear by holdFactor and routs only below holdRoutBelow;
    // Keep Distance (the default) takes fear undamped and routs below routBelow
    // (SPEC §16.5). Hold Ground was the old opt-in Hold at 0.6/12.
    supportRadius: 3, supportEach: 0.15, supportMax: 0.5, holdFactor: 0.8, withdrawFactor: 0.5, keepFactor: 0.5,
    rallyBoost: 35, rallyCooldown: 20, rallyCalm: 4, safeRadius: 7,
  },
  // Keep Distance (SPEC §16.5). Every evalSeconds an archer counts zombies
  // that could reach it within threatSteps of hostile walking (ramps cost
  // their climb; a secure keep door is shut). Any such zombie starts a
  // withdrawal, to its fallback first. The bow is idle on the move and for
  // settleSeconds after arriving; a new withdrawal waits cooldown seconds.
  // sectionSearch bounds the other positions tried on a fallback section.
  // Fueled flamers wait until flamerThreatSteps and always finish a burst.
  stance: { evalSeconds: 0.25, threatSteps: 5, flamerThreatSteps: 2, settleSeconds: 0.75, cooldown: 1.5, sectionSearch: 12 },
};
