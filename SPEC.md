# Canyon Keep — Frozen Prototype Spec

Standalone 2D top-down castle-engineering / siege-defense prototype.
Source brief: the user's "CASTLE DEFENSE — Standalone 2D Gameplay Prototype" plan.
This file is that brief **as accepted and amended by the design lead**. Where the
two disagree, this file wins. Unrelated to `../castlerush` — never read, import or
modify it.

Guiding principle: *a small castle-engineering game, not road-side tower defense.*
The player is the client's hired fortress engineer. Gold funds military works;
the client owns and automatically grows houses, farms and the population.
Designing, testing, repairing and improving the castle is the fun.
Prefer a finished minimal mechanic over an elaborate unfinished one. No scope
beyond this file (no elaborate RPG, crafting, multiplayer, or
ladders/tunneling/flanking AI). Frontier's procedural contracts, small career
record and emergency construction are stage-specific exceptions below.

## Reading this specification: shared systems and stage boundaries

Section 1 specifies the shared technical contract. Sections 2–12 specify the
**Canyon campaign**, including its map, balance, construction restrictions,
three-siege progression, civilian behavior and treasury. Section 13 specifies
**The Frontier Commission** and explicitly overrides shared behavior only for
that stage. Section 14 specifies **Castle Builder — Your Fortress**, which
overrides the engineer-for-hire premise for that mode only: there the player
owns and builds the whole settlement. The 2026-10-24 frozen design decision governs Frontier's scope.
Shared grid, structures, combat, mechanisms, rendering and snapshot machinery
are reused through stage descriptors; Frontier career storage is UI-owned.

---

## 1. Tech contract

- HTML5 Canvas 2D, vanilla JS **ES modules**, CSS for HUD/menus. No engine, no
  build step, **no runtime npm dependencies**.
- `package.json` with `"type": "module"`, scripts `"start": "node serve.js"`,
  `"test": "node --test test/"`. `serve.js` is a zero-dependency static server
  on port 5180 (configurable via `PORT`). `start.bat` runs it and opens the browser.
- **Simulation is pure and headless**: everything under `src/sim/` and `src/data/`
  and `src/config.js` must run in Node with no DOM, no `window`, no `Math.random`,
  no `Date.now`. Seeded RNG (`src/sim/rng.js`, mulberry32) lives in game state.
- Fixed timestep: `SIM_DT = 1/60`. Render loop interpolation is optional. Speed
  controls (pause, 1×, 2×, 4×) run 0/1/2/4 sim ticks per 1/60 s of real time
  (accumulator, capped to avoid spiral of death).
- Game state is one plain JSON-serializable object (no class instances with
  hidden state, no Maps/Sets in persisted state — use arrays/objects; transient
  per-swing hit sets may use arrays of ids). `structuredClone` snapshots must work.
- Debug/acceptance surface: `window.__game` exposes `{ state, api }` where `api`
  has `place(type,x,y,{facing}?)`, `placeLine(type,x0,y0,x1,y1)`, `demolish(x,y)`,
  `toggleLink(sensorId,deviceId)`, `cycleSensorDelay(sensorId)`,
  `rotateLauncher(id)`, `mechanismWarnings()`,
  `canStart()`, `readiness()`, `price(type)`, `blockedRoadTiles()`,
  `startSiege()`, `triggerPendulum()`, `setSpeed(n)`, `stepSeconds(s)` (runs sim
  synchronously), `retrySiege()`, `restartCampaign()`, `phase()`.

### Module layout (frozen)

```
index.html  styles.css  serve.js  start.bat  package.json
src/config.js            ALL tunable numbers (economy, HP, damage, speeds, radii, timings, rewards)
src/data/map.js          hand-authored ASCII map + zone/site metadata
src/data/sieges.js       scripted wave schedules for sieges 1–3
src/sim/rng.js           seeded RNG
src/sim/grid.js          tile queries, terrain, occupancy
src/sim/build.js         placement validity, cost, line placement, demolish/refund, repair, trade-road check, capacity
src/sim/pathing.js       breach-cost flow field (Dijkstra) toward the keep
src/sim/enemies.js       enemy spawning, movement, target selection, attacks, boss windup
src/sim/towers.js        archer targeting + arrows
src/sim/explosions.js    powder-carrier detonation queue + chain reactions
src/sim/pendulum.js      Titan's Pendulum state machine + sweep hit detection
src/sim/inhabitants.js   idle/flee/shelter behaviour
src/sim/golems.js        temporary leashed wall defenders, slams and expiry
src/sim/mechanisms.js    device registry, sensor detection, links, bolts, retractable timers
src/sim/siege.js         createSiegeState, stepSiege(state, dt), end conditions, event log
src/sim/campaign.js      campaign state, snapshots, retry, rewards/penalties, population growth
src/sim/settlement.js    performance rating, deterministic client settlement growth
src/render/*.js          terrain cache, structures, units, effects, overlays (reads state only)
src/ui/*.js              HUD, build palette, results screen, input → api calls
src/main.js              boot, loop, wiring
test/*.test.js           node:test suites on sim modules only
```

Renderer and UI **never mutate sim state** except through the api functions.
Visual effects (dust, debris, shake, floating numbers) are driven by events the sim
pushes onto `state.events` (observed with a renderer-owned cursor), so sim stays pure.

## 2. Map — The Canyon Keep (`src/data/map.js`)

- Grid **64 × 36 tiles**, tile = 20 logical px → 1280 × 720 logical canvas,
  scaled to fit the window (letterboxed, crisp). Whole map always visible:
  **no camera scrolling** (amended from brief; the map fits one screen).
- ASCII legend: `#` cliff (impassable, unbuildable), `.` canyon floor (buildable),
  `C` castle-zone floor (buildable),
  `K` keep footprint (3×3), `S` enemy spawn edge tiles, `1`/`2`/`3` pendulum
  mount sites (cliff tiles that anchor a pendulum; impassable).
- Shape requirements:
  - Spawn at the far **left** map edge. Canyon winds with **at least two clear
    bends** (e.g. east, then south-east, then east again) before opening into
    the basin on the right third of the map.
  - Width profile: entrance stretch 5–6 tiles; **one choke of 3 tiles** about
    40% along; mid stretch 6–8; widening to the basin; basin ≈ 20 × 18 tiles of
    `C` with the keep near the back (right) wall.
  - Exactly 3 pendulum sites, each on a cliff edge at a different stretch
    (one before the choke, one at a bend in the mid stretch, one near the basin
    mouth). Each site's metadata: pivot tile, arm length (tiles), start angle,
    end angle — the sweep arc must cross the full canyon width at that point.
  - Cliffs fully enclose everything else; the only entry is the spawn edge.
- Terrain must read instantly: sandy floor with subtle noise, dark layered cliffs
  with a lighter rim/shadow edge where cliff meets floor, castle zone a slightly
  greener/paler tint with a faint dashed border.
  Render terrain once to an offscreen canvas.

## 3. Structures & construction (`src/sim/build.js`, values in config)

| Type | Cost | HP | Size | Notes |
|---|---:|---:|---|---|
| Wall | 20 | 200 | 1×1 | blocks; drag to place lines; auto-connects visually |
| Gate | 60 | 180 | 1×1 | blocks enemies; **counts as open for the trade-road check** |
| Spiked Wall | 35 | 170 | 1×1 | blocking wall; deals 12 DPS to every enemy attacking it in melee |
| Golem Wall | 90 | 240 | 1×1 | blocking dormant defender; awakens once at ≤50% HP during battle |
| Proximity Sensor | 15 | invulnerable | 1×1 | walkable detector; links up to three devices |
| Launcher | 70 | 200 | 1×1 | supporting wall; trigger-controlled directional piercing volley |
| Retractable Wall | 45 | 200 raised | 1×1 | lowered by default; temporary triggered blocker; no tower support |
| Barricade | 8 | 70 | 1×1 | cheap forward obstacle |
| Archer tower | 120 | 250 | 1×1 | range 6.5 tiles, 12 dmg, 1.0 shot/s, arrows are visible projectiles |
| House (client-owned) | free growth | 120 | 2×2 | +4 housing |
| Farm (client-owned) | free growth | 100 | 2×2 | +6 food |
| Titan's Pendulum | 400 | — | site | one only, on a site; not attackable |
| Keep (pre-placed) | — | 2000 | 3×3 | goal; housing 6, food 6; not demolishable |

Rules:
- Houses and farms have no player tools. Placement, line placement, previews,
  demolition, replacement and repair cannot change houses, farms or the keep,
  including destroyed civilian footprints. Repair all affects military works only.
  Civilian construction and rebuilding are automatic and charge no gold.
- Floor tiles (`.`/`C`) only; no overlap with cliffs, keep, other
  structures, or the spawn column + 2 tiles in front of it.
- **Towers**: anywhere in the castle zone (`C`), or on canyon floor only if
  **orthogonally adjacent to a supporting wall-family piece** (wall, gate,
  spiked, golem or launcher; "integrated into the castle"). Retractable walls
  never support towers. CONFIG family, supportsTower,
  military and line flags define replacement, support, settlement and drag rules.
  Demolishing a wall that would leave a canyon tower unsupported is refused
  with a reason.
- **Trade-road rule:** preparation construction may seal the canyon or enclose
  the keep. Start Siege requires a 4-connected route from the spawn edge to
  the keep over floor/**gate** tiles, blocked by walls, barricades,
  towers, houses, farms and cliffs. Sensors and lowered retractable walls are
  traversable. Terrain, overlap, footprint, tower support,
  spawn safety and gold checks still apply to placement. Enemies treat gates
  as solid; their pathing is unchanged.
- Wall, gate, spiked, golem, launcher and retractable tools replace any other living wall-family piece atomically
  with a full-HP structure, including inside a sealed line. The net is the new
  price minus the old structure's HP-scaled refund; only a positive net amount
  must be affordable. Failure leaves the state unchanged. The replacement records
  its full purchase price, preserves adjacent tower support, and updates occupancy,
  flow field and wall connections. Other occupied tiles remain invalid.
- In preparation in either stage, the Tower tool also replaces a living,
  player-owned ordinary wall atomically. Gates, special walls, towers and
  non-player structures cannot be replaced by towers. Affordability uses the
  full tower price minus the wall's HP-scaled refund (100 G for an intact wall,
  110 G at half health); the tower records its full purchase price for refunds.
  Outside `C`, the new tower needs an orthogonal supporting neighbour, and
  replacing the wall must not leave another tower unsupported. Towers remain
  single-placement tools and cannot be built during Frontier battle.
- Left-click places; drag with Wall, Gate, Spiked Wall, Golem Wall or Barricade places a 4-connected line
  (L-shaped: horizontal then vertical leg); family lines replace crossed family
  pieces and skip matching existing structures at no charge.
  Preview shows each tile green/red and the total net cost or refund; on release
  places every valid tile in order until gold runs out. Right-click or Esc cancels
  tool. Hotkeys: 1 Wall, 2 Gate,
  3 Barricade, 4 Tower, 5 Spiked Wall, 6 Golem Wall, 7 Pendulum, X Demolish,
  8 Sensor, 9 Launcher, 0 Retractable Wall, L Link, R Repair (or rotate the
  launcher placement/selected launcher clockwise), Space pendulum
  (siege), P pause, F speed cycle.
- Demolish during prep: refund `round(paidCost × hp/maxHp)` (refund rate 1.0).
  Destroyed structures/rubble refund zero. Client buildings cannot be moved.
  Tower-support restrictions still apply.
- Repair (prep only): button "Repair all" + click-repair with the demolish-style
  tool; cost `ceil(cost × 0.5 × missingHp/maxHp)`. Destroyed structures leave
  rubble markers in prep (shows where breaches happened) and can be rebuilt at
  the current placement price.
- No construction during siege.
- Spikes use the shared enemy damage/death path, so all kills pay bounties.
  Each attacker receives a small spark/flash, throttled to once per 0.2 s.
- Any battle damage that brings a golem wall to ≤50% HP (including a lethal hit)
  consumes the wall and spawns one 350-HP golem at its centre. The wall leaves
  no rubble or refund; occupancy opens, cached enemy steps clear and the flow
  field rebuilds immediately through flowRevision. Emergence has visible cracks,
  dust, a short screen shake and procedural sound.
- Golems pursue enemies at 1.6 tiles/s while staying within 3.5 tiles of their
  origin. They never attack structures or walk through blockers. A ready slam
  hits all enemies within radius 1.2 for 35 damage, 1-tile collision-safe knockback
  and 0.8 s stun (including bosses), with 1.2 s between slams. Kills pay bounties.
  Enemies chase directly reachable golems within 2.5 tiles and use their existing
  unit DPS against them. Explosions damage golems as exposed units.
  Golems crumble at 0 HP or after 30 s and clear on Continue/start/retry;
  unawakened walls and their damage persist normally. The pendulum is unchanged.
  This one-shot golem is the canyon rule; Frontier golem walls are reusable
  (see "Reusable golem walls" in §13).
- Hover/selection shows tower range circle; selecting the pendulum tool shows
  all 3 sites with their full sweep zones; a placed pendulum always shows its
  zone faintly during siege.

### Mechanical triggers

- CONFIG structure blocking flags separate occupancy from collision. Sensors
  have `blocks:false`, are never targeted or damaged, and contribute no breach
  cost, trade-road obstruction or settlement enclosure. They still occupy their
  construction tile. Nonblocking mechanisms do not consume explosion structure slots.
- Sensors detect living enemies, including bosses, within 1.5 tiles of the
  sensor tile centre. A detected presence latches a delay of 0/0.5/1/2 seconds,
  then activates each linked living device through the type registry's
  `activate(state,device)`. A latched delay finishes even if the enemy leaves.
  Firing starts a six-second cooldown; a standing enemy can trigger once per
  cooldown window. Inhabitants and golems never trigger sensors.
- The Link tool selects a sensor, then toggles launcher/retractable links (max
  three). Empty ground or Esc clears selection. The sensor panel lists linked
  devices, cycles delay and shows readiness. Links and configuration survive
  retries and sieges; demolished/replaced IDs are removed, with no inherited
  wiring on replacement. Destroyed targets are ignored when firing.
- Launcher facing N/E/S/W is chosen before placement with R, or changed using
  its prep configuration panel. Its preview shows the clipped firing lane.
  Activation fires three piercing bolts 0.25 seconds apart; cooldown is five
  seconds from activation, with busy activations ignored. Each bolt travels at
  24 tiles/s, for at most 12 tiles from the launcher centre, damaging each enemy
  once for 30 when within 0.45 tiles of the lane centre. Cliffs and blocking
  structures stop bolts at their near face. Shared enemy damage pays bounties.
  Unlinked launchers never fire automatically. Bolts and muzzle flashes are visible.
- Retractable walls start every siege lowered, preserving any prior damage.
  Activation rises over 0.4 seconds, blocks only when fully raised, holds eight
  seconds, lowers over 0.4 seconds, then cools down for six seconds. Raised
  walls can be attacked and destroyed into rubble; lowered walls take no damage.
  Pending/busy activations are ignored. An occupied rise waits: any living
  enemy, inhabitant or active golem within 0.6 tiles of the centre prevents it.
  The whole footprint is also checked to avoid trapping a unit at a tile corner.
  Occupancy is rechecked throughout the rise, restarting the animation if needed;
  1.5 seconds of accumulated occupied waiting skips the activation and starts
  cooldown. No units are moved or crushed. Mechanisms update after unit movement;
  each completed raise/start of lowering rebuilds flow and clears enemy walk targets.
  Continue and retry restore lowered mechanisms; links persist.
- In prep, faint sensor circles and outlined warm-iron dashed chains with end rivets
  explain connections. Selected sensor links are brighter; links remain hidden in
  battle except for a brief bright traveling pulse on firing. Procedural audio accompanies
  activation and machinery. Unlinked devices and empty sensors produce advisory
  warnings under Start Siege; only the trade road disables Start.

## 4. Enemies (`src/sim/enemies.js`, `src/sim/pathing.js`)

| Type | HP | Speed (tiles/s) | Struct DPS | Unit DPS | Special |
|---|---:|---:|---:|---:|---|
| Foot soldier | 40 | 1.6 | 8 | 10 | pillages houses/farms within 1.5 tiles of its route |
| Chiseler | 50 | 1.3 | 24 | 4 | visible chisel, chipping animation + chip particles |
| Powder carrier | 18 | 1.5 | 6 | 6 | explodes on death |
| Giant boss | 1200 / 1700 / 2000 | 0.55 | — | 40 | 1.4 s visible windup, slam 260 to structures in 1.6-tile radius |

**Pathing — breach-cost flow field.** One Dijkstra flow field toward the keep
over 4-/8-connected tiles (no corner cutting past cliffs). Tile cost: floor 1,
cliff ∞, structure `1 + hp × BREACH_COST_PER_HP` (config, start 0.08).
Every enemy follows the field; if its next tile holds a blocking structure it stops and
attacks that structure until it is destroyed. So enemies always walk toward the
**cheapest breach on the direct route** — understandable, never stuck, not
omniscient (they do not detour around the map to find an open gate if a weak
wall is in front of them; cost does the choosing). Recompute the field only
when a structure is destroyed, a mechanism changes blocking state, or at siege start. Units separate softly from
each other (cheap local repulsion) so groups read as crowds, not one dot.

Boss: 3×3-tile visual footprint, follows the flow field as a point, attacks the
structure on its next tile with the windup slam (also damages anything in the
slam radius, including enemies). Huge, readable silhouette with club; HP bar
in HUD when present. Boss is slowed, not stunned, by the pendulum (50% for 2 s).

Enemy targeting inside the castle: within 2.5 tiles of an inhabitant outside the
keep → chase and attack it; otherwise follow field; reaching the keep → attack
the keep. First enemy to touch the keep logs a `keepReached` event **once**.

## 5. Explosions (`src/sim/explosions.js`)

- Powder carrier death enqueues a detonation (`detonated` flag on the carrier
  set immediately — never twice). Detonation fires after `CHAIN_DELAY` 0.12 s.
- Radius 2.5 tiles. Damage falls off linearly to 50% at the edge: units 60,
  boss 140, structures 70. **Cap: one explosion damages at most 6 structure
  tiles** (nearest first) so one blast cannot level a castle.
- Other powder carriers killed by a blast enqueue their own detonations →
  visible staggered chain reaction.
- Events: big flash, shockwave ring at true radius, debris, scorch decal that
  fades, small screen shake.

## 6. Titan's Pendulum (`src/sim/pendulum.js`) — the centerpiece

- One per campaign, bought on one of 3 sites (cost 400). Can be demolished in
  prep for the normal full refund and moved.
- Top-down reading: a massive gantry tower on the cliff at the pivot, a long
  chained arm, and an enormous spiked stone/iron hammer head (≈2.2-tile radius)
  that sweeps an arc across the canyon floor. A winding drum with a ratchet
  visibly turns while resetting.
- State machine: `ready` (hammer raised at start angle, locked) → `released`
  (swing over **1.1 s** with ease-in acceleration, peak speed mid-arc) →
  `resetting` (hammer drifts back and drum rewinds; **20 s**) → `ready`.
  Trigger via HUD button or Space; ignored when not ready.
- Hits: each sim tick during `released`, test entities against the hammer head
  circle. Each entity id can be hit **at most once per swing** (`swingId` +
  hit-id list). Units: 160 dmg + knockback 2 tiles along swing tangent + 1.2 s
  stun. Boss: 450 dmg + slow (never one-shots any boss tier). Powder carriers
  killed this way detonate (chains). **Friendly structures in the sweep take
  120 damage** (so poor placement costs you) — preview zone warns in orange
  where player structures overlap the sweep.
- Feedback: anticipatory creak, whoosh, heavy impact thud, screen shake scaled
  to hits, dust burst along the arc, debris, motion-blur trail on the hammer,
  hit-stop of ~60 ms on big impacts (render-only, never sim).
- It must never block the canyon (it occupies cliff only).

## 7. Inhabitants (`src/sim/inhabitants.js`)

- Each inhabitant has a home (house or keep). Idle: wander within 2 tiles of home.
- When any enemy is within 7 tiles, or any enemy enters the castle zone, flee to
  the keep (speed 2.2) and become sheltered (invisible, safe). Inhabitants are
  only killable while outside. HP 30.
- Distinct look (round bodies, cloth colours, little heads) vs enemies (dark red /
  rust tones, angular, weapons).
- Siege-only; between sieges they show at their homes.
- A brief red "attacked here" marker persists into the results/prep view at
  places inhabitants were attacked; rubble shows breached structures.

## 8. Siege flow (`src/sim/siege.js`, `src/data/sieges.js`)

- Scripted, deterministic schedules: array of `{ t, type, count, spacing, lane }`
  groups. Same build + same schedule → identical outcome (tested).
- Target length ≈ 3–4 min at 1×. Buildup → escalating groups → boss at ~70–80%
  of the timeline with an on-screen "THE BRUTE APPROACHES" banner and horn.
  No empty stretches > 12 s (fast-forward exists anyway).
  - S1 "The First Assault": 46 enemies, few powder carriers, boss 1200.
  - S2 "The Growing Threat": ~75, more chiselers + clustered powder groups, boss 1700.
  - S3 "The Great Siege": ~120, dense waves, powder carriers mixed into chiseler
    packs, two-pronged timing (big group arrives while previous is at walls), boss 2000.
- End: **victory** when schedule exhausted and all enemies (incl. boss) dead;
  **defeat** when the keep is destroyed or every inhabitant is dead.
- Breaches matter through rewards; a breach alone is not defeat.
- Every preparation opens a dismissible "SIEGE N — SCOUT REPORT" card, after
  the growth report on Sieges 2–3 and before building. A small prep-footer
  "Scout report" button reopens it. Three or four short bullets live in
  `src/data/sieges.js`: actual force counts and changes from the previous siege,
  wall-attacking chiselers, powder clusters and the expected giant brute.
  Reports never reveal exact spawn times. The public API can still prepare
  headless builds while presentation reports are open.

## 9. Campaign, economy, rewards (`src/sim/campaign.js`)

- Start 1000 gold, population 6, keep gives housing 6 and food 6.
- Siege 1 starts keep-only with six inhabitants. After victories in Sieges 1
  and 2, Continue rebuilds destroyed civilian buildings at their positions for
  free, then adds performance-based growth. Population becomes 6 + 4 per house,
  with inhabitants replenished and re-homed. There is no growth after Siege 3.
- **Start Siege requires only an open trade road.** `api.readiness()` exposes
  a fresh `{ id:'tradeRoad', ok, message }` observation shared by Start and UI.
  Blocked message: "Castle entrance blocked. Install a gate to create a route
  to the keep." Housing and food are informative and never block readiness.
- Snapshot taken at Start Siege (full prep state incl. gold, structures, HP,
  pendulum, RNG seed). **Retry Siege** restores it exactly; rewards are only
  applied on leaving the results screen of a *victory* via "Continue", and the
  campaign records siege index so rewards can't be applied twice. Restart
  Campaign returns to the initial state.
- Kill bounties pay immediately at the single enemy death point, regardless of
  cause: foot 2 G, chiseler 3 G, powder 5 G, boss 100 G. Each enemy pays once;
  siege stats track gold and per-type kills. Renderer events produce floating
  gold labels, grouped within 0.35 presentation seconds and two tiles, including
  batched kills delivered in one frame. Larger sums use a slightly larger font;
  remaining text overlaps are offset vertically. Battle treasury is live.
- Rewards (victory only): completion 188 / 238 / 50; all inhabitants alive +100;
  no enemy reached the keep +75; structural damage < 15% of total structure HP +50; spent < 70% of
  pre-siege gold +50.
- Penalties: −40 per inhabitant killed; −50 once if `keepReached`; −1 per 10 keep
  HP lost; −15 per house/farm destroyed.
- Payout floor: net payout never below 100. Bounties are already in the treasury
  and are an informational results row, never paid a second time. No boss bonus.
- Defeat: results show the same breakdown, payout 0, buttons Retry Siege /
  Restart Campaign. After S3 victory: campaign-complete screen with total
  bounties and the final contract rating (the final siege's rating and tier).
- Results screen lists: result, enemies defeated, boss defeated, inhabitants
  saved/lost, enemies that reached the keep, buildings destroyed, each bonus and
  penalty as a line item, readable kill-bounty gold and per-type counts, net gold,
  treasury after. "Inspect castle" hides the
  panel to view the battlefield (rubble + attack markers) before Continue.
- All economy and reward numbers in `src/config.js`.

Performance and settlement growth:
- Rating (0–100): surviving inhabitant fraction ×40, remaining keep HP fraction
  ×30, intact civilian-building fraction ×20 (full credit if none existed),
  and +10 if no enemy reached the keep. Tiers use the unrounded rating:
  standard <80 adds 1 house/1 farm; strong 80–94 adds 2/2; exceptional ≥95 adds 3/2.
  Results and campaign completion show the rating and tier.
- Deterministic 2×2 sites use floor/castle tiles ≥7 columns from the spawn
  edge, avoid every structure, mount site and a built pendulum's strike band,
  leave one tile from military structures, and preserve the trade road
  after every placement. No player military structures are changed.
- Growth evaluates breached military footprints as standing, preserving the
  intended repaired perimeter, clearance and trade road.
- Flood fill from spawns treats military structures (including gates)
  as blockers and civilians as traversable: unreached floor is inside walls.
  Houses cluster near habitation using BFS distance from the keep; farms occupy
  the next outward ring, preferring open neighbours. Ties use (y,x). Exceptional
  growth puts at least one new building at the best outside site when available.
  Add a farm if food would fall short; place what fits and report shortages.
- Continue shows a state-backed growth report with tier, settlers, added houses
  and farms, outside-wall warning and shortages, ending "Your next assignment:
  Protect the growing settlement." Dismissal reveals the scout report. New buildings pulse
  until the first successful build or eight seconds of visible prep.
- Presentation pauses the prep highlight clock while scout intel covers the map.
- The next siege's Start snapshot includes growth, so retry restores exact
  treasury and settlement without duplicating bounties, buildings or inhabitants.
  Restart returns to the keep-only settlement.

## 10. HUD

- Prep palette categories: Fortifications (Wall, Gate, Barricade, Archer tower),
  Wall Upgrades (Spiked Wall, Golem Wall), Mechanisms (Proximity Sensor, Launcher,
  Retractable Wall, Link), Special Weapon (Titan's Pendulum),
  Editing (Demolish, Repair). Compact rows reserve space for a simple information
  panel: chosen tool cost, HP and description, or an existing structure's type,
  HP and refund while hovering/selecting it with Demolish/Repair. Only one
  accordion category is open at a time, keeping configuration visible at 1366×768.
  A mechanism can also be selected with Link or after cancelling the build tool.
- Prep (top bar + left build palette): gold, population, housing x/y, food x/y
  (red when short), selected tool + cost, hovered placement reason when invalid,
  Repair all (cost shown), Start Siege (disabled until ready), siege number/name.
- An always-visible advisory directly under Start Siege shows "Cannot start
  siege:" and the unmet road requirement in a warning colour, or a checkmarked
  "Castle entrance accessible" line
  followed by "Ready for battle!". It updates after every build, demolition and
  replacement, and fits without scrolling at 1366×768 and 1440×860. Housing and
  food indicators remain in the HUD. When blocked, the advisory also explains
  replacing a wall with a gate.
- During prep with a blocked trade road, wall/spiked/golem/barricade tiles orthogonally
  bordering the spawn-reachable region receive a subtle pulsing red outline.
  No other path visualisation is shown. The sim supplies these hint tiles via
  `api.blockedRoadTiles()`; the UI does not implement readiness checks.
- Wall-family swap previews read "Replace X -> Y | Cost: N G" or
  "Replace X -> Y | Refund: N G" (or `Cost` for a positive net), green
  when affordable and red otherwise. Houses and farms are absent from the palette.
- Battle: siege name + progress bar (schedule time), inhabitants remaining,
  keep HP bar, boss HP bar (when present), pendulum status widget (READY pulsing /
  recharge ring with seconds) with key hint, pause + 1×/2×/4× buttons.
- Compact, dark translucent panels, a clear readable sans-serif; nothing covers
  the canyon floor more than necessary.

## 11. Audio

Procedural WebAudio only (no files): arrow twang, chisel tick, explosion boom,
pendulum creak/whoosh/thud, sensor signal, launcher discharge, retractable
gears, boss horn, victory/defeat stingers. Master mute
toggle (M). Audio must start only after a user gesture and never throw.

## 12. Tests (`node --test test/`)

At minimum: placement validity (terrain, overlap, tower-adjacency rule,
sealed construction allowed but Start Siege requires a gate-accessible trade
road), line placement stops at gold, paid-cost/HP-scaled full refund and
repair math, flow field never routes through cliffs and prefers weaker walls,
enemies breach a wall and continue, explosion single-detonation + chain + 6-tile
structure cap, pendulum hit-once-per-swing + cooldown + boss survives one hit,
client building protection, automatic growth/rating, bounties paid once and
retry rollback, seeded construction/refund conservation,
atomic wall/gate replacement in either direction (net affordability, no mutation
on failure, support and flow updates), line replacement, readiness list + Start
Siege gating,
spiked-wall melee damage/bounties, generalized wall-family exchanges and hints,
golem threshold/single awakening/opened-tile flow, leashed movement, slam
damage/knockback/stun/bounties, enemy targeting, expiry and snapshot rollback,
sensor radius/delay/cooldown and immunity, dispatcher extension, link limits and
cleanup, directional launcher cadence/piercing/obstruction/range/bounties, exact
mechanism retry and inter-siege configuration persistence, retractable occupancy
fail-safe/animation/flow changes/attackability/cooldown and replacement support,
reward/penalty math incl. `keepReached`
counted once and payout floor, snapshot retry restores exact state and does not
duplicate rewards, determinism (two runs of S1 with same build → identical
event-log hash), headless full S1 run with a reasonable reference build ends in
victory and with no build ends in defeat.

## 13. The Frontier Commission — stage-specific rules (Milestones A–G)

The title offers **Canyon Keep Campaign** and **The Frontier Commission**.
Sections 2–12 continue to specify the canyon campaign, including its original
three sieges, growth, treasury, rewards and loss conditions. `createGame()` and
numeric-seed calls still create that campaign. `createGame({stage:'frontier',
seed})` or `api.startFrontier()` selects the independent handcrafted contract.
Results and completion screens can return to the title.

Shared systems are grid occupancy, breach-cost pathing, military construction,
Class A defenses, mechanisms, combat, pause/speed controls and kill bounties.
`src/data/stages.js` supplies each stage's map, settlement, siege schedule,
reward model, tools and feature flags. Frontier implementation/data live under
`src/sim/frontier/` and `src/data/frontier/`. Stage-aware terrain queries retain
the canyon map as their default. Frontier has no growth or pendulum mount.
Its makeshift Class B tools can also be built during a siege under the rules below.

Frontier is a 64×36 plain with an east approach, river crossings, rocks, roads,
a keep, clustered town, outskirts farms and a separated hamlet. Owned buildings
are pre-existing and protected from placement, replacement, demolition and repair,
including destroyed footprints. Each has a stable ID, type, owner, HP, value,
district, importance, objective flag, offered reward and promise state. One
building starts damaged. The handcrafted settlement has 24 civilian buildings
plus its keep: houses, market shops, two warehouses, a workshop, two outskirts
farm groups, a remote hamlet with its own fields, and a low-value barn.
Roads branch and the impassable river bends around a broad central ford.

A dismissible/reopenable mayor briefing states the construction budget, threats,
mandatory keep objective, assessed property at risk, fee, bonuses and damage
rule. Data-backed scouts give approximate forces, directions and district risks
without arrival times. Building requests offer Promise, Decline, Ask more
(Communication gate, deterministic +50% reward), or Defend it yourselves.
Communication is chosen at engineer creation; at least one request requires 3. The journal records
choices, locations, rewards and survival conditions. Workshop funds are a
conditional immediate owner advance recorded separately from construction money;
final settlement reconciles it with the survival condition. Earnings do not
carry into later construction budgets. Declines have no penalty; broken promises lose their reward and one
contract-local reputation point. Self-defense choices deploy at Start Siege.

Frontier foot raiders select a nearby valuable property through the stage's
targeting rule, lock onto it until destroyed, then resume toward the keep.
Chiselers/powder retain breach behavior; the brute advances toward the keep.
Property pursuit uses a target-specific breach field. Canyon enemy decisions
retain their original rule. Frontier ends in victory after all arrivals die and
pending explosions finish, or failure when the mandatory keep falls; optional
property or civilian losses alone never end the contract.

Construction gold is the client's budget; unused client funds are never earnings.
Confirmed enemy deaths immediately add spendable bounties to the Frontier battle
treasury, emit the existing floating `bounty` event and update siege stats once
per enemy ID, regardless of kill source. The separate battle ledger retains
`constructionFunds` (client balance), `clientEmergencySpent`, `bountyEarned`,
`bountySpent`, `constructionSpending` and `repairSpending`. Emergency spending
uses remaining client funds first, limited to 120 G client spending per siege,
then unspent bounty without a bounty spending cap. The HUD shows the combined
treasury, client allowance used and unspent bounty. Client funds above the
remaining allowance stay visible but cannot fund additional emergency work.
At acceptance each property
records `assessed = value × hpStart/maxHp`. Its single liability entry is
`assessed × (hpStart − hpEnd)/hpStart`, capped at full assessed value on
destruction. Each assessment, damage line and payment line rounds deterministically
to whole gold before totals are summed; percentages use one decimal. Pre-existing
damage is excluded. Mayor deductions itemize liability
times `damageLiability` and civilian penalties, capped at the base fee; mayor
payment is nonnegative. Failure pays no base fee or mayor bonuses, but surviving
promised property owners still pay and unspent bounties remain.

Unpromised civilian properties above the assessed-value threshold which take no
siege damage yield deterministic, capped thank-you payments. Results itemize
mayor fees/bonuses/deductions, owner rewards and gross bounties separately, assessed
value before/preserved, building/district damage, casualties, promises and final
earnings. Rating uses preservation, casualties, objectives and promises, with
reasons: Exceptional Engineering, Strong Defense, Acceptable Defense, Costly
Victory or Contract Failed; kills do not influence it. Results finalize once
and expose a paid flag. Results also show battlefield construction spending,
emergency repair spending, client spending, bounty spent and unspent bounty.
Final earnings add only `bountyEarned - bountySpent` to the otherwise unchanged
mayor/owner/thank-you formula; finalization never credits the battle treasury
again. Retry restores the exact pre-siege snapshot, including budget, all ledger
fields, death IDs, requests and owner ledger; restart clears attempt earnings.
Inspection retains damaged/destroyed property.

Professional guards hold their assigned post, engage nearby reachable enemies
within a leash and return. Weaker district militia retreat to the keep below
30% HP. Civilians idle near homes in prep and evacuate at siege start.
All use deterministic orthogonal paths: terrain, buildings, walls and barricades
block; gates pass friendlies. A failed route produces an explicit holding or
sheltering-in-place state until the map changes. Enemies can kill NPCs and
civilian deaths feed the casualty deduction. Defender kills pay normal bounties.

Generated settlement garrisons use an independent contract-seed stream and a
strength budget (footman 1, archer 1.2, cavalry 2). Size, wealth, archetype,
existing fortifications and raid difficulty contribute to the budget; it is
clamped to 3–8 strength. Every non-empty combination is possible, including
single-type rosters; poor settlements are less likely to field cavalry.
Twin keeps and remote outposts receive independent rosters. The handcrafted
commission and fallback retain four footmen. Legacy `guards` are footmen and
retain their post/leash combat and Communication-based preparation requests.
Briefing lists each roster and role limits. Preparation marks posts,
battlements/stairs, sortie gates and keep beds; battle shows living military
counts and care capacity/pool; results record survivors and losses by type.

Each functioning keep offers two infirmary places, healing 3 HP/s per patient
from its own finite 120-HP siege pool. Footmen, militia, archers and cavalry
must physically return by friendly routes. The most wounded receive care
first; nearby reachable combat prevents treatment. Death cannot be reversed,
golems are ineligible, and destroyed keeps or depleted pools stop care.
Recovery is latched until 85% HP (cavalry 80%), then units resume their role.
Retry restores preparation and resets pools when the siege starts again.

### Reusable golem walls (Frontier)

A Frontier golem wall (240 HP, Structural bonus applies) is released by hand
during battle (the battle panel's **Release** button) or wakes on its own when
battle damage leaves a dormant wall at ≤ 50% HP. One wall never holds two
golems. While its golem is out the wall stays in place as an open breach: it
blocks nothing, takes no damage, cannot be repaired and refuses construction
on its tile; enemy and friendly routes and archer battlements treat it as a
gap. The golem's maximum HP is 160 and it starts at the wall's HP fraction.

Each wall has a preparation mode, kept through retry. **Guard** stays within
1.5 tiles of the breach and returns after 2 idle seconds. **Patrol** ranges 4
tiles and returns after 4 idle seconds. Either returns after 20 active seconds
or at ≤ 30% HP, walking a grid route over open ground (never through walls,
gates or cliffs). It reforms only when no enemy, defender, civilian, golem or
construction site is within 0.6 tiles of the breach; until then it waits and
keeps slamming adjacent enemies. Reforming restores the wall at the golem's HP
fraction (never more), plays a 0.5 s reform, then a 30 s reuse cooldown.
Mechanical Engineering shortens that cooldown by 8/16/24% (levels 2–4) and
speeds the return by 10/15% (levels 3–4). If the golem dies, the wall is
destroyed and its breach stays open for the siege. Slam, knockback, stun,
enemy targeting, explosions and bounties are the canyon golem's rules.

Archer battlements are a separate 4-connected network of intact wall, gate,
spiked, dormant-golem and integrated-tower tiles. Stairs are integrated towers,
gate-flanking walls and walls touching a keep. Archers walk to reachable stairs,
climb, and reposition only along their connected line toward threats. Ground
collision and enemy pathing never use this network. Without reachable stairs
they defend near the keep on foot. Archers have 60 HP, range 5, damage 6 and
a 1.4-s shot interval; visible arrows travel at 18 tiles/s. Cliffs and solid
structures block sight except the shooter's tile. Below 35% HP they descend
through connected stairs and seek care. Explosion splash and brute slams reach
them. A lost node drops its archer to adjacent walkable ground (the destroyed
tile if all neighbors block), costs 12 HP and stuns for 1 s.

Cavalry autonomously wait, sortie through intact gates, engage briefly,
retreat, return through a valid gate, rest/heal and cool down. Their friendly
ground graph passes gates and keeps, never intact walls. They favor isolated
attackers, chiselers/powder carriers and outer farms/roads. They have 130 HP,
speed 3.2, damage 10 every 1.1 s, plus 10 charge damage on the first hit.
Sorties last at most 8 s; 40% HP, crowding or a lost target initiates retreat.
Return replans if a gate is destroyed or blocked; without a gate route home
they shelter outside the nearest gate and fight defensively. Rest lasts 2 s,
followed by 12 s cooldown. Caltrops multiply speed/damage by .55, narrow tiles
(at least two blocked orthogonal neighbors) by .65 and dense groups multiply
damage by .65. All enemy types can harm ground cavalry. No direct commands
are provided for any military unit.

The prep mayor panel requests existing guards for named district/property posts.
Communication 2 allows up to two reassigned guards in total; Communication 3
allows four. Requesting zero returns that post's guards to the keep. Keep guard
counts and positions change; battle has no NPC commands. Owner self-defense
deploys free adjacent timber barricades/palisades or a hired guard according to
the owner's rule, including the stubborn barn owner. It never overwrites player
works, closes the trade route or removes a property's last access. Unsafe pieces
skip deterministically; the journal records deployment and hired guards.

Class A (wall, gate, tower, spiked, golem, launcher, sensor, retractable,
pendulum) remains prep only. Class B (barricade, palisade, caltrops) works in
Frontier prep and battle. Palisades cost 12 G with 100 HP versus the existing
8 G/70 HP barricade. Caltrops cost 10 G, remain walkable, damage an entering
enemy by 4 and slow it to 50% speed for 2 seconds, expiring after ten uses.
All tuning lives in CONFIG; canyon retains its original tools and rules.

Frontier gates have 130 base HP (canyon gates remain 180); ordinary walls remain
200. Structural Engineering applies through `classAMaxHp` to the Frontier base.
Gate cost is unchanged. Intact gates block enemies and are valid breach targets,
pass friendly units, and leave traversable ground when destroyed.
In preparation, a wall-tool line crossing an actual major road tile automatically
uses a gate on that tile. Both generated `map.roads` and the handcrafted trade
road qualify; decorative features and footpaths do not. Auto-gates use a blue
preview and gate marker; line previews show gross purchase cost and net cost
after replacement refunds. A later deliberate single wall placement can replace
an auto-gate provided mandatory friendly access remains. Start Siege's advisory
lists every mandatory keep-to-major-road-exit route and identifies inaccessible
routes. Friendly route validation treats gates as passable and remains separate
from enemy breach-cost pathing.

Frontier enemy flows use configured per-type HP breach weights and gate cost
multipliers: foot soldiers strongly prefer open routes, chiselers accept breaches
and favor weaker gates, powder carriers favor accessible approaches, and bosses
accept convenient breaches/openings. Positive obstacle costs ensure a cheaper
open route beats attacking a wall. Fields are deterministic and cached by target,
enemy type and flow revision; canyon retains its existing weights and behavior.

Emergency construction spends the shared battle treasury at normal price, with
the 120 G cap applying only to client funds. At most three simultaneous sites
and twelve living player Class B structures are allowed; pending sites reserve
slots and surviving preparation Class B works count. Client/NPC-owned defenses
do not consume the player's limit. Each non-blocking site
takes 2 seconds at starter Field 1 (hook: −0.3 seconds per additional Field
level). A finished timer waits while a living enemy/NPC/golem occupies its
footprint. Blocking sites also preserve an enemy route to the keep, counting
reserved blocking sites. Placement refuses living enemies within one tile,
overlap, protected property, and tiles of Class A works destroyed in this siege.
Battle permits no demolition or refunds. Canyon has no battle construction or
emergency repairs.

**Emergency Repair** is a Frontier siege tool with a palette button and `R` key.
Only surviving, damaged, player-owned military Class A works qualify; never
destroyed works, Class B, civilian/client buildings or a keep. Actual positive
enemy damage records `lastEnemyDamageAt`; proximity and friendly fire do not.
Repair is blocked on the hit timestamp ("Cannot repair — Wall is under attack.")
and for three simulation seconds after a hit ("Cannot repair — Wait until 3
seconds after the last hit."). Already-running repairs, exhausted allowance,
ineligible targets and no spendable gold each give specific messages.
Each structure may regain at most 25% of its maximum HP per siege, cumulatively
across interruptions, cancellations and restarts. A repair restores its remaining
allowance, limited by missing HP, over 5 s multiplied by Field L1/L2/L3/L4 factors
1.0/0.85/0.7/0.55. It charges only HP actually restored at 1.5 times the continuous
preparation repair price per HP (`cost * repairRate / maxHp`), using fractional
HP/gold and the shared client-first funding order. It stops if funds run out.
Any enemy damage during repair immediately marks it `interrupted`; restored HP
and payment remain, no refund, and another three damage-free seconds are needed.
Simulation time controls repair progress under pause/speed. A visible cyan progress
ring and repair marker identify running repairs.

The Frontier battle HUD shows mandatory objective HP, estimated value preserved,
living civilians, active promises with current survival status, emergency
client emergency spent/cap and unspent bounty, machine controls, pause and speed. Sites show a progress ring
and waiting state. Disabled Class A entries explain their prep-only restriction.
The centered title has two labelled cards, descriptions and Play buttons, with
construction/HUD/key hints hidden.

### Engineering skills and career

New Frontier careers begin with a one-time engineer creation screen: a trimmed
1–24 character name (default Rowan Stone), six procedural cosmetic portraits
and six colour accents. All four skills begin at 1 with exactly three free
points, and no skill above 3 at creation. Editable presets are Diplomat
C3 S1 F2 M1, Fortress Expert C1 S3 F2 M1, Field Engineer C2 S1 F3 M1 and
Mechanist C1 S2 F1 M3. Review and charter confirmation precede acceptance;
cancelling preserves the previous career. Level 4 requires development points.
Communication gates negotiation and existing guard
reassignment. Structural adds 5% Class A maximum HP per level above 1.
Field subtracts 0.3 seconds from emergency build time per extra level,
with a floor of 1.1 seconds (L1–4: 2.0/1.7/1.4/1.1 seconds).
Field repair multipliers remain 1.0/0.85/0.7/0.55. Mechanical subtracts 8% of base sensor,
launcher, retractable and pendulum cooldowns per extra level. These effects
apply only to Frontier and never bypass placement rules. Prep lists each
level and its current numeric effect; skills enter the sim as copied data.

A fulfilled contract grants one development point, or two for Exceptional
Engineering; failure grants none. Spending on the title/contract screen adds
one level for one point. The UI owns `{identity: {name, portrait, accent}, skills,
points, contractsCompleted, history, reputation}` with optional localStorage
access under try/catch and the existing `canyon-keep.frontier-career.v1` key.
The last 20 contract records contain seed, archetype, rating and finalEarnings.
Reputation averages the last 10 rating scores: Failed 0, Costly 1, Acceptable 2,
Strong 3, Exceptional 4. The title career panel shows identity, reputation and
history; these never fund construction. A failed session enters history once;
a successful retry replaces its failed entry and awards progression once.
Existing v1 skills/points/completion counts are preserved. Any points, completed
contracts, or skills different from the old C2 S1 F1 M1 default mean an
established career requiring identity only. An untouched old default requires
full creation. Explicit New career replaces all progression only after charter
confirmation, invalidates prior award tokens and never adds starting points to
existing progress. A UI contract
session ledger survives siege retries, so the same siege cannot award twice.
Storage failure leaves the full game playable with an in-memory career.

### Seeded procedural commissions

The contract screen offers the handcrafted commission, generated contracts,
replay, a seed input, and Compact Town / Twin Settlements / Town + Outpost
or seed-selected archetype. The seed appears in briefing and the HUD.
Compact Town has a principal settlement and exposed farming outskirts;
Twin Settlements has two comparably valuable communities, both keeps
mandatory, sharing one budget; Town + Outpost has a secure town and remote
hamlet. Enemy breach fields consider every living keep in Frontier.

Generation picks the siege plan first. The primary keep sits within ~6.5
tiles of the map centre (jittered); ring and far districts are pushed outward
along seeded bearings, and the first ring district faces the main front 60% of
the time. Twin Settlements flank the centre on a horizontal, diagonal or
vertical axis (keeps 16–28 tiles apart). Rivers and ridges (vertical or
horizontal, edge to edge) run through open ground beside the settlements;
a pattern that cannot fit becomes open outcrops.

Siege plans (`src/sim/frontier/fronts.js`): fronts from eight compass
directions — single front, main + secondary, main + 1–2 diversions, or a
3–4-direction encirclement. Each enemy joins the front furthest below its
strength target for its wave (foot 1, chiseler 1.5, powder 2, boss 8; the boss
joins that wave's main front). A 35% chance adds a second wave (from t = 46 s)
that swings 70% of later strength onto another or a fresh front. Each wave's
main front carries ≥50%. Entries slide along the front's edge to walkable
tiles ≥8 tiles from every district; the main front has two entries, others one.
Prep shows an inward arrow per front sized and labelled MAJOR (≥50%),
SECONDARY (20–49%) or POSSIBLE RAID (<20%), dashed "2ND WAVE?" for wave-2-only
fronts, with tinted entry tiles. The scout report names every front with banded
strength, the second-wave shift and rounded raider totals; no exact counts or
times. The free report retains this content. Generated commissions offer
**Purchase Advanced Scouting — 50 G**, once in Frontier preparation. It uses
the actual assigned group counts and configured enemy strength weights to
estimate each front's share to the nearest 5%, identifies the primary opening
direction, minor-band diversions, powder carriers/chiselers/the giant brute
only on fronts carrying them, and the second-wave main direction. It never
reveals exact arrival times or changes the siege. The purchase is separate from
construction accounting and non-refundable; the contract flag and spent gold
survive saved state and pre-siege retry without a second charge. Insufficient
funds, repeat purchase and other phases refuse without mutation. The authored
siege and generated fallback lack a front plan, so purchase is disabled with
an explanation and the free report remains available. After purchase, prep
edge markers distinguish the primary front from smaller, subdued secondary
and diversion markers; settlement interiors remain clear.
In battle arrows dim; each front pulses "INCOMING" 5 s before its first
entry (`frontWarning` event, `state.frontWarnings`). The handcrafted contract
keeps its single eastern schedule and label.

Seeds vary terrain, roads, property/population, keep positions, garrison rosters,
siege plans and entries, owner names/requests and special objectives.
Construction budgets come from deterministic settlement geometry, independent
of assessed value and raider counts. A pure enclosure estimator selects core
building footprints within a configured distance of the keep (or central lot
for settlements without a keep), excluding distant outliers, dilates them by
two tiles and counts the exterior ring. It follows the footprint, never its
bounding rectangle. Impassable terrain is a free natural barrier; road ring
tiles require gates, other buildable tiles walls, and existing defensive walls
are already paid. Interior holes need no curtain. Neighboring client lots
constrain clearance to keep the proposed ring buildable. Estimates expose wall,
gate, natural and existing counts, their base-price cost, and ring tiles.

Generated budget = round-to-10(weighted enclosure cost × (1 + equipment
allowance)), with configurable safeguard bounds. Compact Town funds its main
enclosure plus 35% for equipment; remote property has zero weight. Twin
Settlements weights the larger enclosure at 1.0 and smaller at 0.5, plus 25%.
Town + Outpost weights main at 1.0 and outpost at 0.6, plus 25%. These allow
impressive main defenses and partial satellite protection, while both full
curtains plus equipment still require compromise. The handcrafted budget is
configured using the same estimator: main enclosure and equipment are realistic,
enclosing all farms and the hamlet exceeds its treasury. The handcrafted
budget is 1950 G against a 1560 G main curtain and 4200 G combined estimates.
Canyon's budget,
layout and balance remain unchanged.

Every contract stores its budget plan, named principal settlement estimates,
combined enclosure cost and available budget. Frontier preparation shows a
compact **FRONTIER DEFENSE BUDGET** block: current available gold, each principal
enclosure estimate and the combined total for multiple settlements. A caveat
states that only basic walls and gates are covered, excluding towers,
machinery and terrain adjustments. This is advisory: it draws no curtain and
imposes no construction or readiness rule.

Named-building survival and preservation of at least 80% of
farm buildings have explicit mandatory/optional labels, locations and
reward/penalty amounts. Mandatory special failure fails the contract;
optional failure affects the itemized payment and rating.

Validation checks placement/overlaps, edge entries clear of districts, every
front routing to a keep, a ≥50% main front per wave, objective spawn clearance,
enemy reachability of every keep, civilian evacuation, connected district
roads, defensive space, NPC pathability and multiple valuable districts.
Invalid candidates retry using a deterministic `(seed, attempt)` derivation
up to the configured limit, then use the handcrafted map. Attempts, rejection
reasons and fallback state are recorded. Identical seed and archetype produce
deep-equal initial simulation state. Restart regenerates the same contract;
Retry restores the exact pre-siege snapshot including construction and promises.

Headless balance fixtures cover unaffordable equal defense (district curtains
and the full map edge), scout-weighted tower plans that win and beat an
equal-cost even ring on a multi-front seed for every archetype, the keep/property tradeoff of guard reassignment, and a
negotiated outlying promise worth more than its dedicated paid defenses.

## 14. Castle Builder — Your Fortress (2026-11-09)

A third title-screen mode. Canyon and Frontier are unchanged. The player owns
everything: keep, houses, farms, workshops, roads, walls and machinery, and
keeps the same castle through successive sieges.

**Architecture.** Castle state is a Frontier-simulation state (`stageId:
'frontier'`) with a `castle` object; `stageFor` returns `STAGES.castle`. This
reuses garrisons, archers, cavalry, militia, infirmary, golem walls, emergency
Class B construction and the repair damage-free rule. Castle-only behaviour is
behind `state.castle` checks or in `src/sim/castle/` (`castle.js` lifecycle,
placement, economy, persistence; `logistics.js` navigation, porters, supplies,
overlay; `defenses.js` murder holes, oil, rally; `modifiers.js` terrain speed,
heights, damage factors; `targeting.js` raiders and sappers). UI:
`src/ui/castle-interface.js` and `src/render/castle-renderer.js` own a separate
screen (`#castle-app`) with its own canvas and camera. All values live in
`CONFIG.castle` (castle prices override shared structure prices only here).

**Map.** One handcrafted 64×64 map (`src/data/castle/map.js`); no generator.
Glyphs: `.` ground, `h` buildable highland, `T` forest (walkable, slow,
unbuildable), `#` rock, `W` river (impassable), `B` bridge, `F` ford (slow),
`S` entries. A river covers only the east, crossed by a bridge and a ford;
eight entries cover all four sides. Old dirt tracks are pre-laid roads. A
16×16 central zone is marked for the keep.

**Keep and settlement.** The keep (3×3, 2200 HP, takes 55% enemy damage) must
be placed first, inside the zone, and is permanent. It shelters civilians, is
the infirmary, holds a 40-ammo/20-repair reserve, shoots from that reserve
(range 6, 1.5 shots/s) and houses 2 footmen + 2 archers. Buildings occupy real
footprints, refuse overlap, rock/water/forest, roads (clear them first) and the
3-tile entry clearance; farms need flat `.` ground; every building must keep at
least one walkable door tile. Houses (2×2) hold 4 people and pay rent; farms
(2×2) feed 9; barracks (3×2) room 4 footmen + 2 archers; stables (3×2) room 3
cavalry; armory (2×2) makes ammunition (150 cap, 0.9/s in battle, +120 between
sieges); blacksmith (2×2) makes repair materials; depot (2×2) stores both.

**Roads.** Dirt (2 G), paved (5 G) and courtyard (4 G) tiles speed friendly
units ×1.2/×1.4/×1.35 and attackers less (×1.1/×1.15). Roads are optional.
Walls dragged across a road become gates; the road stays under the gate.

**Walls and height.** Heights: ground 0, farm 0, low wall 1, wall/house/oil 2,
high wall/tower/keep 3. An archer's eye is its standing height + 1; a blocking
structure hides a target only if it is at least as tall as that eye. Low walls
(5 G, 90 HP) do not block movement: attackers climb them at 35% speed (+4
breach-flow cost), defenders shoot over them, and they have no battlement.
Standard walls carry archers. High walls (35 G, 420 HP) take 60% enemy damage,
give archers on them +2 range and join the battlement network. Towers joined to
a wall piece gain +1.5 range; highland gives +1. Stairs (8 G) are explicit
battlement access points (as well as towers, gate-flanking walls and walls
touching the keep). A breach never ends the battle; only losing the keep does.

**Porters and logistics.** Porters (1 per 4 civilians, 2–12) are visible NPCs
that carry batches (15 ammo / 10 repair) from the keep, armory, blacksmith or a
depot to consumers: towers (30 ammo), stairs arrow caches (40), murder-hole
gates (12), oil stations (18 = 3 charges), and depots (fed only by producers).
A request opens at the consumer's threshold; every 0.5 s the dispatcher picks
the supplier/porter pair with the lowest travel time. Routes are reverse
Dijkstra fields over a two-layer graph — ground tiles (gates and keep
friendly-passable) and battlement nodes — joined only at real access points;
wall-mounted posts are served from the battlement only. Costs include terrain,
roads, narrow streets, low-wall climbs, and danger: ground an enemy could reach
within 3 steps (walls stop it). Fields are cached per structure revision and
2-second danger bucket. A route crossing more than 3 danger tiles, or none at
all, marks the destination **cut off** with a reason. Narrow tiles slow porters
squeezing past one another. Towers with no ammunition stop firing; archers
draw arrows from towers and stairs caches on their own connected battlement
(or ground stores) and fire at one third of the rate when their quiver is empty.

**Adjacency** (edge-touching or one-tile gap): armory/blacksmith beside a depot
feed it directly at 2/s with no porter; stables beside a supplier give its
porters carts (speed 3.1, ×1.5 loads); barracks beside an armory start archers
with 36 arrows instead of 24; workshop loading is faster beside a depot.

**Overlay.** Selecting a supplier in preparation draws its routes to every
consumer, coloured fast (≤10 s) / slow (≤20 s) / far / unreachable, with ETA
labels, battlement segments, shared narrow bottlenecks and its stocks.

**Attackers.** Foot raiders commit to one settlement building within 6 tiles,
then rejoin the assault (houses are cheap to breach, so street mazes invite
raids). Chiselers are sappers: they commit to the nearest tower, oil station or
launcher within 6 tiles. Brutes slam walls and the keep as elsewhere.

**Special defenses.** Murder holes (70 G) fit a gate flanked by wall pieces on
opposite sides (+60 HP); in battle they deal 45 to enemies within 1.25 tiles of
the gate, cost 3 ammo, 6 s cooldown. Boiling-oil stations (70 G wall pieces)
pour on enemies within 1.7 tiles: 0.9 s visible pour, then 70 damage and 10/s
burn for 3 s with a slow; 6 ammo per charge (3 charges), 8 s cooldown; refused
with no enemy beneath. Rally the Keep: once per siege, available when an enemy
is within 9 tiles of the keep or the keep is below 60%; for 25 s rallied units
ignore retreat thresholds and deal ×1.25, footmen regroup on the keep perimeter;
no healing or revival. Golem walls, launchers, sensors, retractables, spiked
walls, barricades and caltrops remain available.

**Garrison and food.** The roster persists; survivors carry over and empty
beds are filled by Recruit (15/20/35 G per footman/archer/rider). Militia: one
per two houses (max 6). Food supply (keep 6 + 9 per farm) against demand
(population + garrison) gives a supply factor; underfed soldiers start at
60–100% HP and deal 70–100% damage. Footmen hold gates nearest the keep, then
the keep; archers mount walls autonomously; cavalry sortie through gates.

**Sieges and progression.** Three authored sieges (22 / 49 / 77 attackers;
0 / 1 / 2 brutes; 3 / 6 / 8 directions) then generated larger sieges with
rotated fronts. Each new front is announced. Victory pays 400 G + 8 per
surviving civilian + 15 per standing house (bounties are paid live) and one
engineering point (Structural, Field, Mechanical). Damage, ruins, stocks and
layout persist; preparation repairs cost 50% of the paid price pro-rata and
ruins rebuild for 60%. Defeat offers an exact retry of the siege.

**Persistence.** `api.saveCastle()` serializes the preparation state (no
caches/events); `loadCastle(text)` restores it. The UI autosaves to
`localStorage` (`canyonKeep.castle.v1`) between sieges, and the title offers
Continue.

**Camera.** World 1280×1280 px drawn offscreen and blitted through one
transform to a 1280×800 view; hit-testing is its exact inverse. Wheel/pinch
zoom 0.625 (overview, whole map) to 2.5, right/middle/Space-drag or one-finger
pan, WASD/arrows, V toggles overview. Off-screen attackers are counted at the
view edge.

**Tests.** `test/castle*.test.js`: map size/connectivity/exposure, keep rules,
placement/collisions/access, roads and auto-gates, save/load, siege-to-siege
persistence, escalation, open vs maze delivery time, battlement and stair
routes, gates and sealing, replenishment, cut-off and recovery, adjacency
effects, wall height sight/range/damage, low-wall climbing, raids, breaches,
murder holes, oil, rally limits, autonomous garrison and hunger, a full S1
victory, and Canyon/Frontier price isolation.

**Deferred (documented, not implemented):** stonemason, monastery, tavern,
bard's hall, alchemist, poison orchard, sheep farm, menagerie, noble gallery,
mechanical workshop; revolving walls, rolling stones, overpasses, lifts,
special gatehouses, incendiary/poison ammunition, anti-air; the Assault
Colossus; negotiation/bribes, factions, troop equipment, starvation blockades
and later technology eras. Expected hooks: new building types in
`CONFIG.structures` + `CONFIG.castle.categories`, new consumers/resources in
`logistics.js`, new devices in `defenses.js`, and new enemies via `spawnEnemy`.

## 15. Castle Builder — Settlement growth & population (2026-11-22)

Applies to Castle Builder unless the castle is created with `sandbox:true`
(original §14 rules: place the keep, gold only, instant building, no clock).
Module: `src/sim/castle/economy.js`; numbers in `CONFIG.castle.economy`,
`CONFIG.castle.materials`, `CONFIG.castle.buildWork`; rationale in
DESIGN_DECISIONS 2026-11-22.

**Clock.** Preparation runs in days (`daySeconds` sim-seconds each) at
paused/1×/2×/4× (`api.setSettlementSpeed`, keys P/F). The UI calls
`api.stepSettlement(seconds)` each frame except while a report or result card
is open. Each siege has a deadline (`siegeDays`); at 0 days the siege starts
itself. "Face siege now" starts it early. Nothing in the economy runs during a
siege.

**Start.** The keep is pre-built at the valid site nearest the zone centre
(10 beds, all storage). 6 villagers, 7 days of food for villagers + garrison,
45 timber, 0 stone, 1000 G.

**Resources and unlocks.** Gold plus food, timber and stone. Each type costs
gold + materials; previews give the first missing requirement. Forager's Hut
and Woodcutter's Camp need forest, the Stonemason needs rock, within 4 tiles
(yield = nearby tiles / `full`, max 1). Barracks need 12 villagers. Stone
items need stone stock. Houses hold 5. Farms produce only with farmers. The
Watchtower is a `tower` with `variant:'watch'`.

**Construction.** Placing anything except roads, wall-family replacements and
murder holes allocates the costs and creates a project in
`castle.economy.projects` that reserves its footprint. Projects are not
structures. Builders add worker-seconds on site (`buildersPerProject` max).
When done, the original placement path builds the structure without charging
again. A blocked completion marks the project `blocked` with a reason.
Demolishing a site or calling `api.cancelProject(id)` refunds 100%. Lines
create one project per tile, with gates where walls cross roads.

**Workforce.** Villagers walk on the porter ground graph to workplaces (keep
yard slots: 2 forage, 2 wood; each hut, farm and stonemason has 2) and to
projects. They produce only while working on site. `api.setJobPriority(
food|timber|stone|build, off|low|normal|high)` steers the allocator. It runs
every second with two safeguards: enough food workers when under 3 days of
food, and ≥1 builder while any project waits (unless construction is off).
Remaining workers are spread by weight with hysteresis.

**Food.** Every villager and soldier eats 1/day. At 0 food, work runs at 70%.
After a day without food, one villager leaves per day, never below 6. At siege
start the hunger factor is min(1, food / daily consumption).

**Growth.** Immigration into free beds = base × food factor × safety factor ×
happiness factor. Settlers walk in from a road entry and count against
housing on arrival. Births are abstract and slow. Safety (0–100) = structural
(towers, watchtowers, wall pieces) + fading memory (victory +, villagers and
settlement buildings lost −). It changes immigration speed only. Happiness is
food + housing + safety. Status codes: growing, housing, food_low,
food_shortage, unsafe, starving, with messages in `economy.messages`.

**Sieges.** Economy castles use thinned sieges 2+ (`ECONOMY_SIEGE_SCALE` in `src/data/castle/sieges.js`): fewer soldiers, same brutes with scaled HP. The keep holds a 100-arrow reserve.

**Integration.** Siege inhabitants = villagers. Fallen civilians are removed
on Continue. Each recruit costs gold and one villager (≥3 workers stay). Save
version 2; version-1 saves migrate (villagers = old population).
`api.settlementSummary()` is the read-only observation for UI and tests.

**Tests.** `test/castle-settlement.test.js`. Mechanics suites use the sandbox.

## 16. Zombie Siege (2026-11-29)

A fourth title-screen mode. Canyon, Frontier and Castle Builder are unchanged.
The mode is about wall *geometry*. The player builds salients, corridors and
rings, posts riflemen and watches a large horde flow through the open routes.
As corpses pile against the walls, the player falls back to inner lines or
cuts compromised battlements off with scuttle connectors. Source: the user's
"Zombie Siege" plan (its §13 was cut off). This section is that plan as
accepted and amended, and it wins where the two disagree.

**Architecture.** A separate lightweight simulation: `stageId: 'zombie'`, code
in `src/sim/zombie/`, its own state branch `state.zombie`, data in
`src/data/zombie/`. It does **not** run on the Frontier/Castle simulation.
Porters, ammunition, food, settlement, footmen, cavalry, militia, golems and
mechanisms don't exist here, and a horde of several hundred needs its own
cheap update loop. Pure helpers may be imported from `src/sim/castle/`
(heights, line of sight, battlement-graph building) and `src/sim/grid.js`. If
a shared helper needs a new parameter, add it with a default that keeps
existing callers' behaviour exactly the same. UI: `src/ui/zombie-interface.js`
and `src/render/zombie-renderer.js`, a separate screen modelled on Castle
Builder's (own canvas, same zoom/pan/overview camera conventions, reuse
allowed). All values live in `CONFIG.zombie`. AGENTS.md headless rules apply.

**Map.** One handcrafted 64×64 map (`src/data/zombie/map.js`), no generator.
The keep (3×3) is pre-placed near the centre and can't be moved, built over or
demolished. Mostly open buildable ground, with a few small rock outcrops and
forest clumps for texture. None of them forms a natural wall, and there is no
river. At least eight spawn entries spread over all four edges, and room for
three concentric rings.

**Start.** 1500 G for a new campaign (raised from 1000 on 2026-11-29;
existing saves keep their treasury) and 12 riflemen in the keep reserve (§16.19). Rounds are
unlimited. There are no other resources. Every number is configurable.

**Construction (preparation only).**
- **Standard wall:** 10 G a tile. Height 2, ~150 HP, blocks movement and
  sight, carries a battlement.
- **Stairs:** convert a standard wall (15 G total) or high wall (33 G total)
  in place, with one directional entrance and a timed climb (§16.7).
- **High wall / half wall / ditch:** 28 / 4 / 6 G per tile (§16.7).
- **Scuttle connector:** 30 G on open ground, or 20 G to convert an intact
  standard wall; an intact high wall converts to a **high connector** (48 G
  total, 20 G to convert). It behaves exactly like the wall it matches until
  detonated (§16.21).
- **Gate:** 40 G, 120 HP. Placed between two wall-family pieces on one axis
  (or a gate of the same drag stroke), or cut into an intact plain wall for
  40 G minus that wall's HP-scaled refund. Built closed in Automatic mode;
  Automatic, Hold Open and Locked govern its physical passage (§16.13).
  Closed: physically blocks ground for everyone and falls only to the crowd's
  pressure, fire or explosives (§16.17). Its breach cost is far below a wall's,
  so the horde assaults it rather than the walls. Open: ground passes. Destroyed: a passable breach
  with no walkway. Its walkway joins adjacent equal-height battlements whatever its state.
- **High Gate:** Siege 4, 70 G, 200 HP, height 3; joins high battlements and
  uses the same three gate modes (§16.13).
- **Flying bridge:** 20 G per span tile, 100 HP each. A straight span of 1–6
  open ground tiles whose two ends rest on wall-family pieces (not the keep,
  not another bridge). The ground below stays walkable; the deck is at
  the lower anchor's battlement height. Anchors may be equal or differ by
  exactly one level. A mixed-height flying bridge costs another 10 G, paid on
  the span tile next to the high anchor. That anchor has a recessed internal
  stair landing: a two-way 1.2 s deck transition with no ground access. It is
  derived from the live span, disappears with it, and leaves the high anchor's
  type, HP and own stairs unchanged. Units on it fall to the ground (10 damage) if either
  anchor is destroyed or detonated, which drops the whole span as non-blocking
  debris. Anchors can't be demolished while a span rests on them. Demolish,
  refund and rebuild act on the whole span; rebuilding needs both anchors.

Drag lines work as in Castle Builder. Demolishing refunds the price paid ×
the remaining HP fraction. Between sieges, repairs cost 50% of the price
pro-rata, and destroyed or detonated pieces are rebuilt at their price. There
are numeric deck heights, with timed transitions between them (§16.7). Start Siege checks that every active entry still has a
ground route to the keep's base (as Canyon checks its road), so the player
can't seal the keep. Closed gates count as part of that route, being
legitimate attackable entrances; solid walls don't. Zombies can wear through masonry, but slowly (§16.17).

**Layers.** Two layers share every tile: ground and battlement. A piece may
block the ground (wall, stairs, connector, closed gate), carry a deck (every
intact piece, including open gates and bridges), or both. Same-level rule:
any living unit, friendly or zombie, crosses directly adjacent equal-height decks or
adjacent physically open ground, whatever the construction types. Friendly
planning can request an automatic gate, then waits for physical opening (§16.13).
Units change layer only at stairs, corpse ramps against a solid face,
down from solid walls touching the keep (§16.7), and the keep's own
internal stair (§16.1), the one route zombies must earn by breaking a door.
Nothing teleports.
Disconnected or unequal-height deck sections are separate battlement components. Ground and
deck units on one tile never melee or aggro each other; bridge decks do not
block sight lines, gates and walls do.

**Riflemen.** The internal kind remains `archer` for save compatibility.
- HP 40. Range 7 tiles, +2 on a battlement. Shots follow the elevation
  geometry of §16.3: dead ground under walls and the keep, masonry in the way.
- 1 shot/s for 12 damage. Ammunition is unlimited.
- Target priority:
  1. zombies on the rifleman's own battlement component within 3 tiles;
  2. zombies climbing a ramp onto that component;
  3. zombies within 2 tiles of another rifleman;
  4. otherwise the zombie nearest the keep (smallest flow distance).
- A rifleman in melee (a zombie within 0.8 tiles) fires at half rate.
- *Selection:* click a soldier's visible figure or its forgiving 14 CSS-pixel
  picking radius; Shift-click adds or removes. A left-drag on open ground
  draws a selection box that takes every living soldier whose visible body
  centre lies inside it. The count is shown on the map and in the panel.
  Pointer priority, hover and camera controls are specified in §16.14.
- *Preparation:* click one rifleman, then a destination, to post it exactly
  there. With several selected, a click spreads them over the nearest free
  positions on that level; a drag starting on a raised walkway or one of the
  selected riflemen lays them
  evenly along that section, round corners, ends included. A tile another
  rifleman holds is skipped. Every assignment is validated first; if the group
  doesn't fit, nobody moves and the reason says how many fit. Destinations
  must have a route from the keep. Placement is instant: preparation isn't timed.
- *Battle:* select riflemen, then:
  - click a destination (or **Move** [E], then click) — the group spreads
    over free positions around it, keeping its formation where it can;
  - **Fall Back** [B] sends them to their designated fallback (§16.5) or
    another free spot on its section, else to their preparation post, or the nearest
    connected node to it;
  - **To Keep** [K] sends them through the keep's door and stair (or any
    wall joined to the roof), one per roof tile while there is room, then to
    the keep's foot;
  - **Hold Ground / Keep Distance** [H], **Set Fallback** [F] (§16.5) and
    **Rally** [R] (§16.2). Orders keep the selection so the same soldiers
    can receive another command (§16.5).
  Riflemen that can't go stay put and are named with the reason (for example
  "Cut off on a walkway with no stairs", "Keep roof is full"); the rest go.
  The order fails only if nobody can go. Player orders override a rout.
- In battle, riflemen walk two-layer routes, rechecked after topology changes.
- The keep roof (height 3.5) holds up to 6 riflemen. It is always reachable
  through the keep's own door and stair (§16.1); walls touching the keep and
  bridges are optional extra routes. Zombies must reach the roof to hurt the
  riflemen on it.
- *Cancel:* right-click anywhere on the map, or Escape, drops the innermost
  unfinished action: a construction, bridge or deployment drag or a selection
  box; then a pending destination; then the active tool; then the selection.
  It never builds, refunds, moves riflemen, swings gates or lights fuses.
  Right-drag no longer pans: pan with the middle button, Space+drag, or the
  keyboard. The browser context menu is suppressed on the map.

**Zombies.**
- Shamblers have 36 HP (three shots). Base speed is 1.35 tiles/s, varying
  ±10% per zombie. Runners and brutes use the modifiers in §16.10.
- Base melee: 6 damage/s against riflemen, 8 HP/s against walls.
- Movement uses one shared flow field toward the keep base over the two-layer
  graph, ramps included. It is recomputed whenever the structure or ramp
  revision changes.
- Wall and gate tiles are passable in the field at a breach cost in tiles of
  walking (§16.17), so an open corridor beats a gate and a gate beats masonry. A zombie bashes only when
  its next step is a wall.
- Aggro: a zombie diverts to a rifleman only when the rifleman is on the same
  layer and battlement component and within 4 tiles. Elevated riflemen on
  other components are ignored, which is what makes salients work. The one
  exception: a ground zombie on or beside a corpse ramp senses riflemen on
  that ramp's battlement within 7 tiles and climbs after them.
- Anti-idle: a zombie that cannot move on, outside a gate's crush, and has made
  no flow progress for 8 s bashes the cheapest adjacent wall along its field.
  With a way open it goes, however long it has waited.
- A zombie held up by a full tile steps across to a tile just as close to the
  keep holding at least two fewer bodies. Only the approach to the keep's own
  face offers one, so a queue there spreads along it instead of standing in file.
- Crowds use light separation, not physics, updated in O(n) per tick through
  a spatial hash. Target: 600 live zombies at 60 fps on desktop.
- At the keep base, zombies damage the keep (2200 HP; it takes 50% damage).
  On the keep roof they attack the roof riflemen.

**Corpses.**
- A death on a solid wall falls to an adjacent ground tile; under a bridge it
  lands beneath. From there a body rolls up to 2 ground steps (never through a
  wall) to the wall-base tile whose unfinished heap scores best (distance
  minus 2.5 × √fill); a finished ramp overflows to its neighbours. Away from
  walls a body stays put, and a full open-field heap spills onto a neighbour.
- Corpse *mass* (corpse-equivalents, fractional since §16.8) is stored per
  tile in a `Float32Array` and drawn as aggregated heaps, never one entity per
  body. An intact shambler is 1.0 corpse-equivalents (§16.10).
- **Heap height** at a wall base = its own bodies + 0.5 × each orthogonal
  wall-base neighbour's, so a fought-over stretch of wall piles up together.
- Heaps of 4 or more bodies slow ground movement (×0.85).
- A wall-base tile becomes a **ramp** at height 14 (configurable). A ramp adds
  ground↔battlement edges at that solid wall and bumps the ramp revision, so
  the flow field updates. Climbing takes a visible 1.5 s.
- Heaps draw in five stages by height/14: scattered bodies (<20%), small
  mound, growing heap (≥45%), large pile leaning on the wall (≥70%), corpse
  ramp onto the parapet (≥100%). Piles ≥80% get a dashed warning ring;
  climbable ones glow. Selecting a wall or hovering a pile in battle shows
  "Corpse pile: N%", "— climbing imminent" from 80%, or "climbable".
- Corpses last the whole siege and are burned between sieges.

**Battlement combat.** On a battlement, zombies follow the flow field along
it toward stairs, keep-touching walls and the keep roof. A component holding
any zombie is drawn **compromised** (a red tint on the parapet).

**Scuttle connectors.**
- In battle, select a connector and press **Detonate** (or X).
- After a visible 1 s spark fuse, it becomes a **rubble plug**. The plug
  blocks ground movement and can't be breached. It has no battlement and
  can't become a ramp.
- Units on the tile take 30 damage and are pushed to the nearer neighbour.
  Adjacent walls are untouched.
- The flow field updates at once. Zombies cut off on a component with no
  route mill along its parapet.
- The rubble stays until it is rebuilt between sieges.

**Neutralisation.** A zombie with no finite route to the keep or to any
rifleman for 15 continuous seconds is **neutralised**. When every other zombie
is dead, neutralised zombies are cleared and the siege is won, so trapping a
salient full of zombies is a legitimate way to finish.

**Coverage overlay (preparation; toggle C).**
- It uses the firing geometry (`shotCheck`), tile by tile. With one rifleman
  selected it shows that rifleman's coverage, otherwise the whole garrison's.
- Each ground tile is shaded by how many posted riflemen can hit it: 0, 1, 2
  or 3+. Dead ground is hatched: red where nobody covers it (darker under the
  keep), green where another rifleman's supporting fire covers it. Grey marks
  tiles in range but blocked by masonry for everyone.
- Uncovered tiles on predicted zombie routes are tinted warning red.
- Predicted routes are drawn as lines from each announced entry along the
  flow field.
- The overlay is recomputed when something changes, not every frame.

**Sieges and progression.**
- The ten campaign sieges have authored waves, entries and variant mixes
  (§16.10). Preparation shows the announced entry markers.
- Victory pays 300 G plus corpse recovery (§16.8). Kills pay nothing during the
  siege (changed 2026-12-02); they are counted and listed in the results.
- Replacement riflemen cost 60 G each. The roster cap is the original 12 + 2
  per siege survived.
- Walls, damage and the rifleman roster persist between sieges; corpses don't.
- Save/Continue uses `localStorage` (`canyonKeep.zombie.v1`) between sieges.

**Victory / defeat.** Victory: every spawned zombie is dead or neutralised and
the keep still stands. Defeat: the keep's HP reaches 0, or 8 zombies reach the
keep roof and the refuge is overrun. Defeat offers an exact retry from the
pre-siege snapshot, or a return to the title screen.

### 16.1 The keep's door and internal stair (2026-12-01)

The keep is self-sufficient: it has a permanent doorway on its south face
(ground tile `keepDoor` 31,33) and a built-in stair to the roof tile above
it (31,32). The stair is a timed edge (`stairSeconds` 3 s, shown as a faded
figure moving between doorway and stair head); nobody jumps floors in battle.
Nothing can be built in the doorway. No other edge crosses the keep's walls.

- Friendly riflemen always use the stair. Preparation posts to the roof are
  instant, with nothing built.
- Zombies can't use it while the door holds (`doorHp` 260): it is absent
  from the horde's flow field and from hostile routes. Zombies at the keep's
  foot, or within `doorSense` 2 tiles of the doorway, sense the riflemen on
  the roof and make for the door, battering it like a wall (8 HP/s each)
  instead of the keep. A broken door stays open for the siege. The stair
  then joins the flow field, and zombies enter it one at a time, every
  `stairGap` 0.75 s. A breached keep is a choke point its roof can hold for
  a while, not an instant loss. A zombie that reaches the roof by stair or by
  a joined wall is the same zombie; 8 on the roof is still defeat.
- Units on the stair are inside the keep: they can't shoot or be shot, and
  zombies can't reach a rifleman on it while the door holds.
- The door is rehung at full HP between sieges (on Continue). Saves keep its
  HP; a pre-door save gains a full door, and a piece built in the doorway is
  removed with its HP-scaled value refunded.

### 16.2 Morale, rout and retreat (2026-12-01)

Each rifleman has morale 0–100 and a state: **steady**, **shaken** (below 60,
back to steady at 75; fires at 0.7×) or **routing** (below 25 under Keep
Distance, 18 under Hold Ground, §16.5). Fear comes only from nearby, concrete danger, per second:
zombies on the rifleman's own walkway (14 each within 3 tiles, 4 within 6),
zombies climbing onto it (7), heaps of 60%+ of a ramp leaning on it (up to
2.5 each), zombies within 2.5 tiles of a ground rifleman (8), zombies on a
neighbouring walkway (2.5), a crowd beyond 10 within 4 tiles (0.25 each, 30%
of that for an elevated rifleman), and being cornered (3). A rifleman dying within 4 tiles
costs 18 at once. Friends on the same level within 3 tiles damp fear
(15% each, up to 50%), as do Hold Ground (×0.8, §16.5), a deliberate order or withdrawal while walking
it (×0.5), Rally's calm (×0.5 for 4 s) and standing on the keep roof, the
last stronghold (×0.5). Fixed per-rifleman courage (±18%, from its id) scales
fear, so a squad doesn't break at once. Morale recovers at 5/s, or 12/s with
no zombie within 7 tiles, minus the current fear: mild pressure alone never
breaks a rifleman.

A routing rifleman stops shooting and flees by real routes to the cheapest
safe node: no zombie within 7 tiles on its level (same walkway for decks),
roof capacity respected. Routes avoid zombie-occupied tiles completely and
are penalised near them. This can mean another stretch of wall, across a
bridge, down stairs to the ground, or through the keep door to the roof.
The flight is replanned if the refuge turns dangerous. With nowhere safe to
go, the rifleman makes a **last stand** where it is and fires at 0.7×. It
recovers (to shaken) once it has stopped, at least 4 s after breaking, with
morale 55+. Player orders override a rout: the rifleman walks where it is sent.

A routing rifleman with a free, unthreatened, reachable fallback runs there
first. Hold Ground riflemen rout below 18, Keep Distance below 25. **Rally**
[R] (battle) adds 35 morale to each selected rifleman not rallied in the last
20 s. A rallied rifleman with 55+ stops fleeing. Rally doesn't make anyone
immune to fresh fear.

### 16.3 Firing geometry (2026-12-01)

Heights in wall units: ground 0, standard walls/gates 2, high walls/gates 3,
spans at their anchors' height, keep roof 3.5. Half walls top out at 0.55
without a deck; ditch feet are at minus effective depth. A
shooter's eye is 1.1 above its feet; it aims at 0.6 above the target's feet
(a ramp climber rises with its climb). The shooter steps up to the parapet
facing the target, so the arrow starts `parapetReach` 0.3 inside the edge of
the surface it stands on. The arrow flies straight and must clear:
- the shooter's own parapet lip (its surface + 0.6) where it leaves that
  surface. Failing this is **dead ground** ('blind') unless a drop shot is
  available: about 1.2 tiles beyond a wall's face, about 1.8 beyond the keep's;
- the top + 0.6 parapet of every taller surface it crosses (walls, the keep);
  rock and rubble stop it outright. Failing this is 'obstructed'.
The target's own tile is exempt from obstruction, but a shot into a ditch
must clear the near rim. Two riflemen on one walkway (same height)
shoot each other's targets without any parapet test. A bridge deck is a thin
span: shots pass beneath it. Rifles on ordinary walls leave dead
ground at their foot, which a perpendicular salient can cover.

**Drop shots (2026-12-06).** When the direct shot would be blind, a soldier
standing on a keep-roof edge can use a machicolation. A flamethrower can
also drop from a wall or stair deck (§16.12). The first tile the ray enters
off the shooter's own surface must share a side with the shooter's tile:
each corner of the 3×3 roof covers two faces, and the centre has no access.
A climbing soldier cannot drop. The shot runs straight from the opening
at deck height on the outer face to the usual aim height, with the same
obstruction and ditch-rim checks. A clear shot is 'drop' and counts as
covered. A blocked drop is 'obstructed'. Range stays planar, measured
between unit centres, and damage and rate are unchanged.

**Zombie Siege UI.** A single top row shows Keep HP and its bar, siege and
phase, horde remaining (killed in the tooltip), living garrison and cap, and
gold. The phase-action slot holds Start Siege and its readiness reason in
preparation, or Pause/Resume and 1×/2×/4× speed in battle. Debug [I] opens
a drawer over the right panel. Sound is beside it.

The viewport contains a map and independently scrolling side panels.
Preparation adds a left rail for Fortifications, Movement & access,
Defences, Management and Soldiers. Battle hides the rail and widens the
map without moving or zooming the camera. The 1280×800 canvas scales to the
smaller of the map column width or 1.6 times the available map height. Below
1100 CSS pixels, the right panel moves below the map.

The right panel contains the battle alerts, the selection or inspection card
and its contextual controls, the command groups roster, Command [O], and
collapsed Controls.
The idle preparation card shows announced entries and readiness. A single
soldier's card shows HP and morale bars, stance, position, range, supplies
when applicable and current action. A group shows its composition, morale
counts, stance and fallback status. The soldier command grid offers Move,
Fall Back, To Keep and Rally in battle, and Set Fallback and the Hold
Ground / Keep Distance selector in either phase. Contextual controls
include Clear fallback, Detonate and Raise/Lower drawbridge. Gates show
Automatic, Hold Open and Locked (§16.14).

In battle the strip shows up to three alerts, ordered by severity and then
by newest announcement. An active alert keeps its announcement order until
its severity rises. Critical alerts cover low keep HP, the door under attack
or broken, imminent gate breaches and compromised soldier positions. Warnings
cover gate strain or damage, corpse ramps nearing or reaching climbability,
walls destroyed this siege, and soldiers routing or cut off. Waves and
command alarms are informational. Each alert names its location, and
clicking it centres the map and selects the relevant structure, keep or
soldiers when applicable. Overview hides the strain marks and pile pulses.

Inspection cards show a structure's type and compass location, health where
applicable, and its relevant state and actions. Walls show deck height, stair
access, landings and corpse ramp progress. Gates show leaf position and
crowd pressure with its trend. Bridges show anchor and landing status.
Drawbridges have a raise/lower control. Charges show mode, threshold and
nearby zombie count and have a separate Detonate button in battle. Keep
inspection shows HP, door condition, repair in preparation and active threats.

The construction card shows the selected tool's price, available gold,
behaviour and shortcut when applicable. Drag previews show the cost and
count of valid tiles and the count blocked. Pending map actions and placement
or posting refusals appear along the map's lower edge. A first-time hint
follows the pending action when relevant, and disappears when its context
ends. Only soldier-selection and fallback hints can appear in battle.
Hints are remembered locally by the interface, outside the game save.

The roster marks shaken and fleeing riflemen, Hold Ground (▪) and a set
fallback (⚑). On the map,
shaken riflemen tremble under an amber "!"; fleeing ones show a red "!!" and
speed lines; a last stand has a red ring; Hold Ground shows a small square,
and a withdrawing soldier shows a bright backward chevron. Resting Keep
Distance soldiers have no stance mark. A morale
bar sits under the HP pips once nerve has slipped. Shots are drawn at the
zombie actually shot.

**Tests.** `test/zombie*.test.js` covers:
- map rules, keep immovability, placement and refunds;
- stairs, ramp and connector graph edges;
- rifleman LOS, range and height;
- the aggro rule (an elevated rifleman on another component is ignored);
- a salient corridor against a plain ring for the same gold (the salient kills
  more before the keep is touched);
- corpse pile-up and ramp creation;
- zombies climbing and spreading along a connected battlement;
- detonation isolating a component;
- neutralisation victory;
- refusal of a move order with no route;
- persistence, escalation, save and load;
- a 600-zombie performance smoke check (a sim ticks-per-second budget);
- crowds (§16.4): separate bodies at 180/600/900, a pressing but bounded
  crowd at a narrow gate, walking under bridges, 900 zombies in budget;
- standing orders and fallbacks (§16.5) and drawbridges (§16.6);
- Canyon/Frontier/Castle isolation: their suites keep their current pass/fail
  set.

**API (headless implementation; UI contract).** Create with
`createGame({stage:'zombie', seed?})`, or call `game.api.selectStage('zombie')`
(boolean). Read the live `game.state` getter after actions that replace state.
All mode actions below live on `game.api.zombie`. Coordinates for commands are
integer tiles, `layer=0` is ground and `layer=1` is battlement/keep roof;
observed unit coordinates and route points are tile-centre world coordinates.
IDs are numeric. Failed actions return `{ok:false, reason:string}` without
charging or partially applying orders; line construction explicitly permits
partial success as described below. Actions outside this mode return that
failure shape. Observations are for reading; returned overlay, observation
and result objects are defensive copies. No API method touches storage or DOM.

- `price(type)` returns gold cost or `null`; types are `'wall'`, `'stairs'`,
  `'highwall'`, `'highstairs'`, `'halfwall'`, `'ditch'`, `'connector'`,
    `'gate'`, `'highgate'`, `'bridge'`, `'drawbridge'`.
  `preview(type,x,y,options?)` returns `{ok,cost,reason?}`, with `cost`
  a number or `null`. `place(type,x,y,options?)` returns `{ok:true,id,cost}` on success.
  Stair options are `{dir:'n'|'e'|'s'|'w'}` (default north), and the Stairs
  tool chooses high stairs automatically when converting a high wall.
  Construction is preparation-only; terrain/keep/occupied tiles are refused.
  `previewLine(type,x0,y0,x1,y1)` and `placeLine(...)` return
  `{ok,tiles:[{x,y,ok,cost,reason?,id?}],cost,reason?}`. Lines travel horizontally
  then vertically, including both endpoints. Invalid/occupied/unaffordable
  tiles are skipped, valid tiles use the remaining budget in order, `ok`
  means at least one valid tile, and `cost` is their total. Preview never
  changes state. A malformed/out-of-map line returns an empty tile list.
- `demolish(x,y)` returns `{ok:true,refund}`. `repairPrice(x,y)` returns the
  repair/rebuild cost or `null` if there is no player piece; `repair(x,y)`
  returns `{ok:true,cost}`. These act on intact pieces, ruins and rubble plugs
  in preparation. The keep cannot be built, moved, demolished or repaired by
  these piece commands. `repairKeep` repairs it (§16.15). Repairs preserve piece IDs. Preparation edits move a
  defender whose supporting tile disappears/is blocked to the nearest valid
  ground tile; its saved preparation post remains the Fall Back destination.
- `post(id,x,y,layer=0)` returns `{ok:true}` in preparation, instantly posting
  one living rifleman only if reachable from the keep.
  `previewGroup(ids,x0,y0,x1=x0,y1=y0,layer=0)` / `postGroup(...)` return
  `{ok,assignments:[{id,x,y,layer,node}],cells,reason?}`: a click (same
  start and end) spreads the group nearest-first on that level; a drag
  lays it evenly along the same-level path between the two tiles. All or
  nothing; preview changes nothing.
  `move(ids,x,y,layer=0)`, `previewMove(...)`, `fallBack(ids)` and
  `toKeep(ids)` work in battle; `ids` is a nonempty array of distinct living
  rifleman IDs. They return `{ok:true,assignments,refused:[{id,reason}]}`,
  or `{ok:false,reason,refused}` when nobody can go. Move spreads the group
  over distinct free positions around the target. Fall Back uses the saved
  post, or the closest reachable node to it. To Keep prefers free roof tiles
  (capacity includes incoming orders), then the keep's foot. Routes are
  walked and rechecked after topology changes. Orders set `ordered:true`
  until the route ends.
  `hold(ids,on?)` (preparation or battle) returns `{ok:true,hold}`, toggling
  when `on` is omitted. `rally(ids)` (battle) returns
  `{ok:true,rallied,refused}`, or a failure when every rifleman was rallied
  in the last 20 s.
  `recruit(count=1,kind)` is preparation-only and returns `{ok:true,ids,cost,food}`;
  invalid counts, insufficient resources or exceeding the
  surviving-siege roster cap are refused.
- `detonate(id)` returns `{ok:true}` only for an intact, unfused connector in
  battle. Observe the piece's `fuse` countdown for the spark; after the fuse
  it has `rubble:true`, `destroyed:true`, `hp:0` and no traversable surface.
- `readiness()` returns `{ok,blockedEntries:string[],reason?}`; preparation
  requires an open ground route from every announced entry to the keep base.
  `startSiege()` returns `{ok:true}` or the readiness failure, saves the exact
  preparation snapshot, and starts the scheduled groups.
- `coverage(archerId=null)` returns `{counts:Uint8Array(4096),
  classes:Uint8Array(4096),deckCounts:Uint8Array(4096),
  deckClasses:Uint8Array(4096),routes,archerId}` for that rifleman or, with null,
  every living rifleman. `classes` (exported `COVER`): 0 none, 1 one rifleman,
  2 overlapping, 3 wall dead ground, 4 dead ground covered by supporting
  fire, 5 in range but obstructed, 6 keep dead ground.
  `shotAt(id,x,y,layer=0)` returns that rifleman's `'ok'|'drop'|'range'|'blind'|'obstructed'`
  for a ground or deck tile. `deckCounts` / `deckClasses` describe deck targets,
  including lower decks; the overlay draws small outlined coverage bars on
  those tiles. Ground arrays retain their existing meaning. Index arrays by
  `y*64+x`; counts are overlapping living-rifleman ground coverage, saturated
  at the array limit of 255 (display
  `Math.min(3,count)` as 3+), zero on blocked tiles. Routes contain
  `{entryId,points:[{x,y,layer}],uncovered:number[]}` from each announced entry
  along the shared breach-cost flow, with uncovered ground tile indices for
  warning tint. Coverage work is cached by structure/ramp/posting revisions;
  use this overlay in preparation.
  `observations()` returns `{compromisedComponents:number[],
  battlementComponents:Int32Array(4096),deckHeight:Float32Array(4096),
  ditchDepth:Float32Array(4096),corpses:Float32Array(4096),
  ramps:[{ground,wall}],entries,totalZombies,remaining,archerCap,
  door:{ground,roof,hp,maxHp,secure}}` (door nodes are graph node indices).
  `ground`/`wall` are tile indices. A component map value of -1 means no
  battlement; other values identify components for that topology revision.
  Compromised IDs hold a live zombie. `remaining` includes unspawned and live,
  non-neutralised zombies. Entries are `{id,name,edge,x,y}` with integer
  coordinates and edge `'north'|'east'|'south'|'west'`.
- `step(seconds)` advances a rounded number of fixed 1/60-second simulation
  ticks and returns the resulting phase, or `false` for invalid duration.
  It deliberately ignores playback speed for deterministic headless stepping.
  `setSpeed(0|1|2|4)` returns boolean; `pause()` toggles 0/1 and returns true.
  The later frame loop must call ticks only while speed is positive and call
  one/two/four ticks per fixed frame according to speed. No preparation clock
  runs. `game.api.tick()` advances one fixed simulation tick.
- `continue()` returns `{ok:true}` only after victory, collects the pending
  300 G result payout once, increments siege/survival counts, burns corpses,
  removes dead riflemen and returns to preparation. Surviving rifleman HP, keep
  HP, pieces, damage and gold persist. `retry()` returns `{ok:true}` only after
  defeat and restores the exact pre-siege state, including RNG and posts.
  `returnToTitle()` returns true and replaces state with the title state.
- `saveZombie()` returns versioned JSON text during preparation, otherwise
  `null`. `loadZombie(text)` returns `{ok:true}` and atomically replaces state,
  or `{ok:false,reason}` for invalid/unsupported text. They are also exposed
  as `game.api.saveZombie()` / `game.api.loadZombie(text)`. The later UI owns
  `localStorage` key `canyonKeep.zombie.v1` and Save/Continue presentation.
  `results()` returns `null` before a result or a copy of
  `{result:'victory'|'defeat',reason:null|'keep_destroyed'|'refuge_overrun',
  siegeIndex,killed,neutralised,recoveryMass,corpseLost,recoveryGold,
  victoryGold,payout,archersAlive,archersLost,reserveCount,defenceDamage,keepHp,keepDamage,
  duration,treasuryAfter}` (§16.8). `payout` = victoryGold + recoveryGold, both 0
  after a defeat; it is collected once by Continue; `treasuryAfter` includes it.

Observable state: outer fields are `stageId:'zombie'`,
`phase:'prep'|'siege'|'victory'|'defeat'`, `siegeIndex`, `gold`, `time` (siege
seconds), `tick`, `speed`, `rng`, `nextId`, optional `snapshot` and `results`.
`state.zombie` contains `keep:{x,y,w,h,hp,maxHp,door:{hp,maxHp,nextEntry?}}`, `structures`, `archers`, `reserve`,
`zombies`, `corpses`, `entries`, `survived`, `totalZombies`, `spawned`,
`spawnIndex`, `schedule` (timed entry records), `killed`, `corpseLost`,
`archerMass`, `blasts` (`[{id,x,y,radius,t}]`, this siege's detonations),
`keepReached`, `structureRevision`, `rampRevision` and `postingRevision`.
Pieces contain `{id,type,x,y,hp,maxHp,cost,destroyed,rubble,fuse?,dir?}`. Riflemen
contain `{id,x,y,layer,hp,maxHp,post:{x,y,layer},route,cooldown,node?,climb?,
morale,moraleState:'steady'|'shaken'|'routing',fear,hold,lastStand,ordered,
rallyReady,calmUntil,lastTargetId?}`;
zombies contain `{id,x,y,layer,hp,maxHp,speed,neutralised,noRouteSeconds,
idleSeconds,node?,climb?}`. `route` is a node-index array or `null`;
ground node=`y*64+x`, battlement node=`4096+y*64+x`. A moving unit's `node`
is the source until it completes the edge; use `x,y` for drawing. `climb`
is absent/null or `{from,to,remaining,total,stair?,transition?}` (seconds)
during a timed transition. Only the keep's internal stair has `stair:true`.
Other transitions are named `ramp`, `stair`, `keep-join`, `vault`,
`ditch-in`, or `ditch-out`. `surfaceHeight(stateOrGraph,unitOrNode)` in
`graph.js` gives feet height, interpolating these transitions.
Fields prefixed `_` and navigation/coverage caches are implementation details.
There is no `state.castle`, settlement, logistics or resource stock branch.
For generic callers, the existing `game.api` placement/preview/price,
demolish/repair/repairPrice, readiness/canStart, startSiege/setSpeed,
stepSeconds, recruit, retrySiege and continueCampaign names dispatch to the
corresponding zombie methods while this mode is active.

### 16.4 Crowd movement (2026-12-01)

The horde is many separate bodies, not files of stacked figures. All of it
runs on the one shared flow field: no per-zombie pathfinding.
- **Lanes.** Each zombie has its own spot inside every tile, fixed by its id
  (up to 0.33 tile from the centre on the ground, 0.18 on a deck), and walks
  to it. A step ends once the zombie is level with its spot along the step's
  axis, so jostling sideways never stalls it.
- **Straight fronts.** Where several next tiles are equally short, the field
  takes the one nearest the straight line to its goal. Streams arrive as
  broad diagonal fronts instead of L-shaped routes merging onto one line.
- **Steering.** A zombie following the field picks among equally short
  next tiles: the field's choice is favoured (0.9), each body already on or
  stepping onto a tile counts 1 against it, and a small per-zombie, per-tile
  preference breaks ties. Bodies count where they are stepping to, at once,
  so a group deciding in the same tick does not pile onto one "empty" tile.
- **Pressure.** A field-following zombie waits rather than step into a tile
  already holding 8; hunters, climbers and the keep stair are never held. A
  narrow gate or a keep's foot therefore grows a dense, pressing crowd that
  stays outside masonry. There is no general slowdown: a 45% crowd slow made
  a two-tile gap out-kill a salient and was rejected.
- **Separation.** Soft collision on a tile-bucket hash (12 neighbours per
  tile, radius 0.55, strength 7/s, at most 0.05 tile a tick). A unit is
  clamped to its graph tile (to the step's two tiles while crossing, pushed
  only sideways), so separation never carries it through a wall, gate, ramp
  or deck edge. Corpse gathering is by tile and unaffected.
- **Spawning.** A spawn group spills onto the least crowded of the entry
  tile and its two neighbours either side along the map edge that are open
  and lead to the keep. No RNG is used.
- **Ramps.** Zombies within 1 step of a corpse ramp sense its battlement's
  riflemen from 7 tiles. Climbers now arrive singly, so six riflemen directly
  above shoot each one during its 1.5 s climb. 2 steps was tried: ramp
  assaults then overran corridor riflemen and a corridor lost to a plain wall.

### 16.5 Standing orders and fallback positions (2026-12-01)

Every soldier has a persistent stance, set in preparation or battle (the
selection is kept, so a fallback can be set next):
- **Hold Ground**: stays at its post, shoots, never
  withdraws because enemies approach. Fear ×0.8; routs below 18. It still
  breaks under enough pressure. It replaces the old opt-in Hold (×0.6, 12),
  and saved soldiers without a stance load as Hold Ground. Explicit stances
  persist through saves, siege continue, retry and the debug sandbox.
- **Keep Distance** (default for the starting garrison and recruits of every
  kind): fear undamped, routs below 25, but withdraws first.
  Every 0.25 s it counts zombies that could *walk* to it within 5 steps:
  plain steps 1, a corpse ramp its climb (about 2), the keep stair only once
  the door is down. Zombies below an intact wall with no stairs, ramp or
  bridge nearby are no threat. Zombies on its walkway, crossing a bridge to
  it, climbing a ramp beside it or crossing open ground toward a ground
  rifleman are. A flamethrower with fuel checks its own danger within
  `stance.flamerThreatSteps` (2 steps), never starts withdrawing during a
  burst, and uses the usual 5 steps once out of fuel. Withdrawal destinations
  always use the usual 5-step threat test. A threatened rifleman withdraws to,
  in order:
  1. its designated fallback, if free, unthreatened and reachable;
  2. another free, unthreatened spot on the fallback's section, nearest the
     fallback first (a lost fallback's section continues from standing
     positions within two tiles of it);
  3. the nearest safe spot (no zombie within 7 on its level and no threat
     within 5): a wall top or the roof first, open ground only if no
     battlement can be reached;
  4. the keep roof, if there is room;
  5. otherwise it stands and shoots where it is.
  Routes never step onto a zombie and are costed to keep clear of them. No
  teleporting. The weapon is idle while withdrawing and for 0.75 s after
  arriving; another withdrawal waits 1.5 s. A withdrawal whose route is cut
  (a drawbridge raised, a connector blown) or whose goal turns dangerous is
  replanned at once. A routing rifleman, or one under an explicit order, is not
  driven by its stance.
- **Fallback positions.** Select riflemen, **Set Fallback** [F], then click a
  spot or drag along a walkway. A group spreads over free positions on that
  level, laid along the drag, avoiding positions other riflemen are posted to
  or fall back to, within the keep roof's 6 places. Each rifleman needs a route
  from its post (in battle, from where it stands); unreachable ones are named
  and refused. Valid on ground, wall tops, gatehouse walkways, bridges and the
  keep roof (via its door and stair). Saved with the castle. **Fall Back** [B]
  goes to the fallback (or its section), else the post. A breaking rifleman
  runs to a free, safe, reachable fallback before anywhere else. **Clear
  fallback** removes them.
- **Display.** Fallbacks show only for the selected riflemen: a dashed line
  to a flag, green when reachable, amber when cut off, red with a cross when
  the position is gone. The panel summarises "Fallback: 3 set · 1 cut off".
  A preparation change that strands more fallbacks says so.
- **Selection.** Move, Fall Back, To Keep, Rally, Set Fallback and stance
  changes keep the selection. Shift-click adds or removes soldiers, and
  destinations stay marked briefly after movement or fallback placement.
  Preparation posting clears the selection unless Shift is held. There
  are no queued orders. Failed orders keep the selection and explain.
  Right-click and Escape cancel a pending Set Fallback like a pending Move.

API: `stance(ids, 'hold'|'distance'?)` (omitted toggles), `previewFallback`
/ `setFallback(ids, x0, y0, x1?, y1?, layer)` →
`{ok, assignments, refused, cells}`, `clearFallback(ids)`,
`fallbacks(ids?)` → `[{id, x, y, layer, status}]` with status `'available'`,
`'blocked'` or `'lost'`. Riflemen expose `stance`, `fallback`, `withdrawing`
and `withdrawKind` (`fallback|section|refuge|keep|cornered`).

### 16.6 Drawbridges (2026-12-01)

A **drawbridge** is built like a flying bridge (a straight span over open
ground between two wall-family battlements) but costs 45 G a tile (a bridge
20), spans at most 4 tiles (a bridge 6) and has 120 HP a tile. It starts
lowered.
- **Lowered:** exactly a flying bridge. Both factions cross it, units stand
  on it, it joins the two walkways, and the ground beneath stays open.
- **Raising** (3 s): the deck can be left but not entered. It is its own
  walkway and no longer joins the walls. Idle riflemen on it make for the
  nearer end. When it is up, anyone still on it falls to the ground below
  (fall damage 10), and steps onto it are cancelled.
- **Raised:** no deck and no connection; the ground beneath is unaffected.
- **Lowering** (3 s): there is no deck until it is down; then it joins again.
- The flow field, chase paths and rifleman routes update when it changes;
  withdrawals are replanned (§16.5). A drawbridge already moving must finish
  before it can be moved again.
- In preparation it moves instantly, and cannot be raised with riflemen posted
  on it. Between sieges any movement finishes; its state is saved.
- **Damage.** Zombies standing on the lowered deck wear it by 2 HP/s each,
  shared over the span. Below 35% of its HP the winch jams (it cannot move)
  until repaired between sieges. At 0, or when an anchor falls, the span
  falls like a flying bridge with everyone on it. Fallen spans are rebuilt by
  the ordinary Repair.
- A flying bridge is permanent until destroyed; a drawbridge opens and
  closes; a scuttle connector severs a route for good until rebuilt.

API: `placeBridge(x0, y0, x1, y1, 'drawbridge')`, `previewLine` and
`placeLine` with type `'drawbridge'`; `operateDrawbridge(id, raise?)`
→ `{ok, raised, seconds?}` (omitted toggles). Pieces expose `raised` and,
while moving, `motion {to, remaining, total}`. The UI has a Drawbridge
tool; G raises or lowers the selected drawbridge.

### 16.7 Elevations, stairs and obstacles (2026-12-02)

The frozen 2026-12-02 fortification design governs these additions. Node
identity stays `layer*4096+tile`: ground is layer 0, every deck is layer 1.
`graph().deckHeight[tile]` is 2 for standard walls, gates, connectors and
standard stairs; 3 for high walls, high gates and high stairs; 3.5 for the keep roof.
Flying bridges inherit the lower anchor's height; equal anchors or a difference
of exactly one level are allowed. The high anchor joins only its own adjacent
live span through a timed 1.2 s `landing` edge, never through ground. The 10 G
landing surcharge belongs to that end span piece for refund and repair.
Rebuilding requires both anchors to join the stored deck height and any required
landing to have been paid on that end. Drawbridges still require equal anchors.
Adjacent decks link directly only at equal height; battlement components
likewise connect only equal heights. A wall touching the keep joins the roof
through timed 1 s `keep-join` edges. It gives **no way up from the ground**;
units on it can only scramble down to the ground beside it (1 s, one way).
The keep's door and internal stair remain as in §16.1.

**Integrated stairs.** Place an intact standard or high wall first, then
`place('stairs',x,y,{dir})` converts it in its own footprint. Pay the price
difference: 15−10 or 33−28 G, preserving HP fraction and piece ID. The only
stair edge joins its deck to its entrance-side neighbor: walkable ground,
or a deck exactly 1 unit lower. When both exist (a span over ground), the
lower deck is preferred. Other entrances are refused with a reason. Both
factions take 1.2 s and expose a visible climb, including descent.
`setStairDir(id,dir)` rotates for free in preparation, validating the new
entrance; `unstair(x,y)` restores the corresponding plain wall and refunds
the price difference times remaining HP fraction. R rotates the tool's
entrance preview; on a selected stair it chooses the next valid entrance.
Rally uses R only in battle. Stairs draw recessed steps entirely inside the
wall tile, with an entrance arrow. No all-sides stair access remains.

**High walls.** Build directly, drag a line, or upgrade an intact standard
wall for 28−10 G with HP fraction and ID preserved. Maximum HP is 270.
High stairs cost 33 G total and have the same HP. Standard decks cannot
step directly to high decks: use a high stair facing the standard deck.
High-wall corpse ramps need 22 bodies instead of 14. Elevated range stays
+2 at every deck height. Changing the height of a span anchor requires
removing the span first, to preserve its equal anchors.

**Firing geometry.** Feet height comes from the numeric surface, interpolated
through climbs; eye is feet+1.1, aim is target feet+0.6. Shots must clear
their own surface's parapet lip and crossed masonry at top+0.6, including
lower surfaces. Half walls block at 0.55 without a parapet. Thin spans
permit shots beneath them; intersecting their deck/parapet is blocked.
The target tile never blocks, except its ditch rim (height 0) must be
cleared on entry. Same-walkway exemption requires equal height. High
riflemen can hit zombies on captured lower decks when this geometry clears.

**Half walls.** 4 G, 60 HP, no deck, no anchor or ramp. Ground remains
walkable. Adjacent half walls are one obstacle: getting onto it takes a timed
1.75 s vault for either faction (feet rise over the stone), following it or
turning its corners is a walk at 0.8 speed, and stepping off is free. A
crossing is therefore one vault, whatever the route along the stones. Zombies on or vaulting onto
it wear it at 1 HP/s each. At zero it becomes open ground and invalidates
navigation. Readiness treats it as passable.

**Ditches.** 6 G per tile on open buildable ground, excluding keep, door,
entry tiles and other pieces; line dragging is supported. Ditches cannot
be damaged; preparation demolition refunds their full price. Every trench
penalty scales with remaining depth (superseded 2026-12-16, §16.22): entry
delay `ditchInSeconds × depth` of the destination, exit delay
`ditchOutSeconds × depth` of the source, inside speed
`1 − (1 − ditchSpeed) × depth`; a full trench is ordinary ground. Depth is
`1*max(0,1-corpses/10)`. Deaths inside stay there; bodies never roll into
or out of trenches. Only bodies beyond 10 contribute to pile/ramp height.
Path costs use fill bucketed to quarters, with `rampRevision` changing only
when a bucket or ramp threshold changes. Actual drawn feet and fill use
the current corpse count. Shared flow and weighted friendly routes account
for obstacle delays. Construction and fill revisions cache navigation;
no per-tick graph rebuild is introduced.

**Persistence and observation.** This order saved JSON as version 2.
Current saves are version 4 (§16.10). Legacy stairs choose the first orthogonal walkable ground side
in n/e/s/w order with a ground route to the keep, else any walkable side.
With none they revert to a wall and refund 5 G. Other castle pieces, treasury
and riflemen persist. The storage key remains `canyonKeep.zombie.v1` so
existing Continue slots remain discoverable. `observations()` exposes copies
of per-tile `deckHeight` and effective `ditchDepth`; piece `dir`, unit
`climb.transition` and countdowns expose semantic state for read-only harness
inspection.

### 16.8 Explosive charges and corpse recovery (2026-12-02)

Design and values: DESIGN_DECISIONS 2026-12-02 (frozen design, and the
implementation notes after it). All numbers are in `CONFIG.zombie.charge`.

**Explosive charge.** One piece type, `charge` (70 G, ✸ tool, single click),
buried on open buildable ground in preparation: not on another piece, a
ditch, the keep, its door or an entry tile. It doesn't block, carries no
deck, never stops shots, and zombies ignore it. Demolish refunds 70 G in
preparation. It has a mode, `proximity` (default) or `manual`, and a
zombie threshold (integer 5–30, default 30 = `maxThreshold`, §16.21), both changeable in preparation
and in battle while it is armed (panel: Switch mode, − / +). Every tick each
armed charge counts the living, non-neutralised zombies within
`detectRadius` 2.5 tiles (planar, any layer) and shows "N / T zombies
detected". In proximity mode a count at or above the threshold makes it
**triggering**. If the count holds for `confirmSeconds` 0.3 it fires;
dropping below resets it to **armed**. **Manual detonation always works in
battle, in either mode**: Detonate now [X] in the panel, or
`detonateCharge(id)` / `detonate(id)`. A charge goes off once, then it is
**detonated** and removed. Another charge inside the blast fires on the next
tick (also once). Spent charges are gone after Continue; Retry restores
them. Unspent charges stay armed between sieges.

**Blast.** f = 1 − d/2.5 from the charge's tile centre (planar, every layer;
nothing at f ≤ 0). In this order:
1. existing corpse mass on each tile within the radius loses 0.6 × f of
   itself. The loss is counted in `corpseLost` and is never recovered. A
   ramp knocked below its threshold stops being a ramp (`rampRevision`);
2. zombies take 150 × f. A blast kill deposits 0.15 + 0.35 × d/R
   corpse-equivalents (0.15 at the centre, 0.5 at the rim) through the
   ordinary corpse placement. Survivors are shoved outward inside their own
   tile (not while mid-step or climbing);
3. riflemen take 150 × f: friendly fire;
4. pieces take 220 × f × resistance (wall, stairs, gate, connector, half
   wall 1; high wall and high stairs 0.65; high gate 0.8; bridge and drawbridge 1.3). The
   keep, its door and ditches are immune. A piece at 0 goes through the
   ordinary destruction path: units on its deck land on neighbours, spans
   anchored on it fall, a span tile at 0 drops its whole span, and navigation
   is rebuilt at once. Climbs onto a lost deck are cancelled.
Rendering: a flash, an expanding shock ring, dust puffs and 24 closed-form
debris chips over 1.6 s, then a scorch mark for the rest of the siege. The
blast and detection radii are drawn only while a charge is selected,
hovered, or about to be placed.

**Corpse mass.** `state.zombie.corpses` is a `Float32Array(4096)` of
corpse-equivalents. Arrow, melee and fall kills leave the kind's intact mass
(§16.10). Blast kills use the falloff above.
Ramps, pile stages and warnings, the ×0.85 heap slowdown, ditch fill and
morale all read mass. The kill count (`killed`) is separate. A death is
processed exactly once (the first blow that takes hp to 0).

**Corpse recovery economy.** There is no kill bounty in Zombie Siege. On
victory: recoveryMass = all corpse mass on the field − fallen riflemen's
bodies (`archerMass`, buried, never sold) + the intact mass of neutralised
zombies still standing (the garrison finishes them off). recoveryGold =
floor(recoveryMass) × `recoveryGold` (1 G). payout = 300 + recoveryGold,
collected once by Continue. A defeat pays nothing, and Retry restores the
exact pre-siege treasury. No battle action costs or earns gold, so nothing
in battle depended on kill income. The results card shows zombies eliminated
(killed · neutralised), recoverable remains (1 decimal), remains destroyed
by blasts, recovery income, victory reward, total earned, surviving riflemen
and losses, defence damage (HP lost by pieces built before the siege) and
keep damage.

**Saves.** Charges were introduced in version 3. Versions 1–3 still load
into the current version 4 (§16.10).
Charges keep `mode` and `threshold` and load as armed. Preparation saves
hold no corpses. `bountyGold` from older saves is dropped.

**API.** `price('charge')`, `preview/place('charge',x,y)`,
`configureCharge(id,{mode?,threshold?})` → `{ok,mode,threshold}`,
`detonateCharge(id)` → `{ok}`. Charge pieces expose `mode`, `threshold`,
`state` ('armed'|'triggering'|'detonated'), `detected`, `triggerTime`.

### 16.9 Access: stairs, deployment and route previews (2026-12-03)

**From the keep.** "Reachable" means a friendly walk from the keep's door
tile over the friendly navigation graph. Locked gates and raised drawbridges
cut it; closed Automatic gates are usable passages (§16.13).
`keepReach(state)` runs one search per castle and is cached with the graph;
previews, posting and stair status all read it (`src/sim/zombie/access.js`).

**Stair status** (`stairAccess(id)`, also `access` in `preview('stairs')`):
- `connected`: the garrison can walk to the entrance;
- `isolated`: the entrance is sound but cut off from the keep. Allowed (an
  outpost, or an unfinished wall), with a warning;
- `blocked`: nothing to step onto there. New stairs refuse this.

The Stairs tool faces the side with the shortest walk from the keep
(`bestStairDir`) until R turns it by hand. The preview shows the treads, the
entrance tile, the status and the cost: green connected, amber isolated, red
invalid. A selected stair shows its status and entrance tile. In preparation
an isolated stair's arrow is amber, and work that cuts stairs off says so.

**Deployment.** In preparation each rifleman needs its own free position with a
route from the keep. `post` refuses an occupied tile. Pointing at a position
with riflemen selected previews it (`previewPost`,
`previewGroup`): destination tiles, the walk from the keep over ground, stairs
and walkways, the stairs used, and the surface's height. A refusal names the
cause and marks the piece to change: a stair facing away, a locked gate, a
raised drawbridge, a missing standard/high transition, no staircase, a full
roof, an occupied or ruined tile. Existing post-group refusals move nobody;
reserve deployment allows a partial fit (§16.19). Battle Move
shows the route from the first rifleman's position. Shift-click in the roster
adds or removes a rifleman.

**Clicking wall tops.** Soldiers are drawn at their visible deck height. In
preparation's posting flow, a free wall top takes the post even where a
neighbour's figure overlaps it; a taken one selects its soldier (§16.14).

**Half-wall masonry** joins by neighbours (half walls, tall walls, gates,
keep): line, corner, T, cross, end or lone piece. The sixteen shapes are built
once and the neighbours are read from the cached graph, so every change of
structure updates them. A fallen segment is a visible gap.

### 16.10 Campaign progression, variants and leadership (2026-12-03)

The Zombie Siege campaign runs through ten authored encounters. Preparation
shows the attack briefing and its active entrances. The start check and
coverage overlay use those entrances. Each wave specifies its start, entries,
size, and density (group size and the time they take to enter). A siege's
configured mix supplies a seeded distribution of kinds across its spawns.

| Siege | Horde | Featured attack | Construction and garrison unlocks |
|---|---:|---|---|
| 1 | 180 | Original three-entry schedule and shamblers | Wall, gate, stairs, rifleman, stances, basic fallback, corpse recovery |
| 2 | 250 | Corpse piles against a concentrated northern line | Half wall |
| 3 | 330 | Three directions and runners | Ditch |
| 4 | 420 | A heavier second wave from the west | High wall, high stairs |
| 5 | 480 | Brutes arrive with runners and shamblers | |
| 6 | 560 | Dense rushes from the east and south | Charge, scuttle connector |
| 7 | 640 | Heavy waves threaten to overrun a western outer line | Flying bridge, drawbridge |
| 8 | 760 | Two huge, dense waves | |
| 9 | 840 | Four simultaneous assaults | |
| 10 | 900 | Every approach, dense rushes and a heavy follow-up | |

**Unlocks.** `src/data/zombie/progression.js` exposes each key's siege,
name and purpose, and the siege briefing text. `src/sim/zombie/progression.js`
exposes `unlocked(state,key)`, `unlocksAtLevel(level)` (registry keys),
`commandSlots(state)` and `campaignStage(state)` (`'campaign'` or
`'endless'`). Command capacity is 0, 1, 2, 2, 2, 3, 3, 4, 5, 5 and stays
at 5 in Endless. Later command and specialist features have registry entries
for their scheduled unlocks. The build API checks unlocks for previews and
placements (including lines and spans), wall upgrades, stair conversion and
recruitment. Refusal returns `{ok:false, locked:true, reason}` with
`Locked: <Name> requires Keep Level N (…)` (§16.42). Loaded pieces can be used, repaired,
rebuilt, demolished and refunded at any siege. Manual controls keep their
usual behavior, including detonating owned charges or connectors and
operating owned drawbridges.

Each preparation tool category groups locked tools into a “N locked, see
Unlocks” line. Its tooltip lists unlock sieges and purposes. The first
preparation for a siege with new available tools opens a dismissible
briefing in the right panel.
`seeUnlocks()` records the shown siege in `state.zombie.seenUnlocks`, and
the Unlocks button reopens the available briefing.

**Zombie kinds.** Starting values in `CONFIG.zombie.kinds` are below.
Multipliers apply to base movement speed (with the usual ±10% variation)
and direct damage. Structure damage includes the keep and its door.

| Kind | HP | Speed | Wall/gate damage | Rifleman damage | Intact corpse mass |
|---|---:|---:|---:|---:|---:|
| Shambler | 36 | ×1 | ×1 | ×1 | 1.0 |
| Runner | 22 | ×1.6 | ×0.5 | ×1 | 0.8 |
| Brute | 160 | ×0.7 | ×3 | ×2 | 2.0 |

Runners have a distinct narrow silhouette and brutes are larger and
darker. All kinds render in batches. Clean kills add mass through the
existing pile system. Recovery counts each dead zombie's deposited remains
and each still-living neutralised zombie's intact mass once.

**Leadership.** On victory, XP is 100 + round(60 × deployed survivors / deployed
garrison at siege start) + 30 if the keep has at least 75% HP + 15 per distinct completed
order, capped at 45 from orders. An empty starting garrison contributes
zero survival XP. The current per-siege completed order count is zero.
Results show the award and projected rank, including promotion. Continue
applies XP to `state.zombie.leadership = {xp, rank, rewarded}` only when
`siegeIndex > rewarded` and records the rewarded siege. Recruit, Sergeant,
Lieutenant, Captain and Commander begin at 0, 150, 400, 750 and 1200 XP.
Rank reduces fear by four percentage points per rank above Recruit, to a
maximum of 16%. Command slots depend on campaign progress.

**Campaign complete.** The Siege 10 victory card offers **Continue in Endless
Mode**. The castle, surviving roster, leadership and paid-out treasury
carry over. From Siege 11 the HUD and saved continuation say
**Endless — Siege N**. Every registry key is unlocked. Endless rotates
through all ten patterns from a seeded starting point, resizes the waves to
900 total, and changes the mix with at most 30% runners and 8% brutes. HP
increases by 4% per endless siege, up to 40% above base.

**Saves.** Version 4 persists leadership, the last seen unlock briefing and
the encounter seed. Versions 1–3 start with XP of 150 × sieges survived,
`rewarded` equal to sieges survived, and `seenUnlocks` equal to the
current siege minus one. Rank derives from migrated XP. Existing riflemen
get `kind:'archer'`. Existing pieces retain their saved state. Retry restores
the entire pre-siege snapshot, including leadership and the encounter seed.

### 16.11 Command groups, fallback plans, alarms and conditional orders (2026-12-03)

Design: DESIGN_DECISIONS 2026-12-03 (campaign frozen design, and the order 2
notes after it). Values in `CONFIG.zombie.command`. Unlocks come from the
registry (§16.10): every check goes through `unlocked`/`lockedTool`.

**Groups.** Up to 8 named groups of living soldiers (`state.zombie.groups`,
`{id, name, members, fallbacks, orders, priorityKind?}`). A soldier is in at
most one group; joining one leaves the other. Casualties leave their group on
the tick they die. Groups, fallback plans, orders, custom zones and custom
alarms persist between sieges and in saves (still version 4; older saves load
with none). Ungrouped soldiers and individual orders work as before. Groups
can be formed and edited in preparation and battle; at Siege 1 they are
selection shortcuts and fallback plans only (0 order slots).

**Group fallback plans.** Ordered anchors A–D (`{x, y, layer, name}`); one
before Siege 4 (`multiFallback`), up to four after. Letters follow list
position. Activation (Fall Back [B] with exactly the group selected, the
panel's Fall back button, or an order) spreads the living members around the
anchor with the ordinary Set Fallback spreading from where they stand, then
sends them with the ordinary Fall Back: real routes, one soldier per
position, no teleporting. Fall Back goes to the next *eligible* fallback after
the active one; `fallbackTo` starts at its letter. A fallback is ineligible
when lost (nothing to stand on), compromised (zombies on its deck section, or
any ground zombie within 2 tiles), cut off or full; each skip is logged once
per siege, and when none is left the order fails ("No eligible fallback")
without retrying. Activation reassigns members' individual fallbacks for the
battle (so Keep Distance and routs follow the plan); Continue restores the
fallbacks they had before the siege.

**Zones.** Five automatic sectors: North/East/South/West Approach (90° wedges
round the keep centre beyond Chebyshev 6) and Inner (≤ 6). From Siege 3 up to
8 player rectangles. A per-tile bit mask is built once per zone change; every
0.25 s one pass over the zombies (living, not neutralised) fills totals and
per-kind counts, the per-tile zombie lists, mounted battlement components,
compromised sectors (zombies on a deck in that sector) and the pieces lost this
siege (pieces destroyed since the battle began, by any path; half walls,
ditches and spent charges excluded).

**Alarms.** North/East/South/West/Keep from Siege 3; up to 4 named custom
alarms from Siege 9. Raised by an order or the player (battle only). An alarm
sounds once and stays sounding until reset; it cannot sound again within 20 s
of its last sounding. It plays a cue (mute respected) and a feed line, and has
no combat effect.

**Orders.** `{id, cond, action, enabled}`; list position is priority. Slots per
group: 0,1,2,2,2,3,3,4,5,5, endless 5; disabled orders use a slot. New orders
insert by action category (emergency: detonate, raise drawbridge; retreat:
fallbackTo, fallbackNext, toKeep; reposition: moveTo, lower drawbridge;
target: prioritize; routine: soundAlarm, stance), then move freely.

| Condition | Params | Unlock |
|---|---|---|
| zoneEntered | zone, count (>1 needs zoneCounts, S3), kind (targetPriority, S5) | orders (S2) |
| wallMounted | anchor tile (+name): zombies on that tile's battlement section | S2 |
| groupThreatened | any member has a walkable threat (Keep Distance's test) | S2 |
| alarmSounded | alarm | alarms (S3) |
| positionCompromised | zombies on the deck section most members hold, or ≥ 3 ground zombies within 2 tiles of a ground member | fallbackConditions (S4) |
| fallbackLost | letter: lost, compromised or cut off from every member | S4 |
| typeInRange | kind within a member's range (7, +2 on a deck) | targetPriority (S5) |
| pieceLost | zone: a wall-family piece, gate or span lost there this siege | emergencyConditions (S6) |
| fireIn | zone or "our position" (dormant until fire, §16.12) | fire (S8) |
| groupFear | at least half the members shaken or routing | fire (S8) |
| sectorsCompromised | count of sectors with zombies on battlements | S9 |

Actions: stance, moveTo (point; "reinforce"), toKeep, fallbackTo A (S2; other
letters S4), fallbackNext (S4), soundAlarm (S3), prioritize kind (S5; sets
`priorityKind` on the group and its members, which riflemen rank just below
own-walkway and climbing threats), detonate charge/connector (S6),
raise/lowerDrawbridge (S7). Pieces must exist when the order is saved.

**Evaluation** (`src/sim/zombie/orders.js`, in the fixed step after combat,
every 0.25 s): each enabled order's condition is evaluated. A true condition
on an armed order may fire; after firing (or a refusal) it is disarmed until
the condition has been false for 3 s. At most 4 fires per order per siege. At
most one order acts per group per evaluation (the highest true, armed one).
Movement orders wait (stay armed, one feed line) while the group's members
have had a direct player order in the last 8 s, or while a higher-priority
order's movement is still under way; a higher-priority movement interrupts a
lower one. A movement order whose goal is within 2 tiles of where another order
moved the group from in the last 15 s is refused ("would undo order N").
Refusals are logged and don't count as fires. Movement orders complete when
every member they moved has arrived; instant actions on success. An automated
raise waits up to 10 s while any friendly unit is on the span or has it on its
route, raises when they are clear, or is refused ("Raise refused: N defenders
crossing"); it never strands anyone. Manual raising is unchanged.
Completed distinct orders count toward victory XP (§16.10, at most 3).

**UI.** Right-panel group rows show the group's name, soldier count, stance
(or Mixed), active fallback letter and warnings for routing, cut-off or
compromised members. Click to select the members and show their soldier card.
Double-click or press Z to focus the selection. Form a group from the current
selection. Command (O) shows just its header when closed. It contains the
group settings and four tabs: Orders, Fallbacks, Zones and Alarms. Each order
card shows its priority, on/off toggle, separate IF and THEN descriptions,
↑/↓, Edit and ✕. The highest enabled priority is marked Top. The two-step
editor shows the chosen condition's and action's fields, marks locked choices
with their siege, and supports Save and Cancel while paused. Fallbacks (A–D)
show names and status, with reorder, delete and map placement. Zones show live
counts and can be created with two map clicks. Alarms show status, Raise/Reset
in battle and custom alarm controls. Map picks show the pending-action banner
and highlight valid targets for watched walls, destinations, fallback points
and zone corners. A click fills the order draft or places the fallback or
zone. Escape, right-click, closing Command or deselecting the group cancels a
pick. The map shows the group's lettered fallbacks with routes and relevant
zones. The feed shows at most four lines at the top left, merges repeats (×n)
and fades them after six seconds. The panel keeps the group's last ten.

**API.** `groups()`, `createGroup(ids,name)`, `renameGroup`, `addToGroup`,
`removeFromGroup`, `setGroupMembers`, `disbandGroup`, `setGroupPriority(id,
kind|null)`, `addGroupFallback(id,x,y,layer,name?)`, `renameGroupFallback`,
`moveGroupFallback(id,letter,±1)`, `removeGroupFallback`, `groupFallbacks(id)`
→ `[{letter,x,y,layer,name,status,path}]`, `groupFallBack(id)`,
`addOrder(id,{cond,action,enabled})`, `updateOrder`, `setOrderEnabled`,
`moveOrder`, `removeOrder`, `commandSlots()`, `zones()`, `zonesAt(x,y)`,
`addZone(name,x0,y0,x1,y1)`, `renameZone`, `removeZone`, `alarms()`,
`addAlarm`, `removeAlarm`, `raiseAlarm`, `resetAlarm`, `commandLog(id)`,
`commandFeed()`. Battle state lives in `state.zombie.command` and is never
saved.

### 16.12 Specialists and fire (2026-12-03)

Design: DESIGN_DECISIONS 2026-12-03 (campaign frozen design, and the order 3
notes) and 2026-12-06 (downward fire). Values in `CONFIG.zombie.sniper`,
`.flamer` and `.fire`.

**One soldier model.** Riflemen, snipers and flamethrowers are entries in
`state.zombie.archers` when deployed and `state.zombie.reserve` otherwise,
with `kind: 'archer'|'sniper'|'flamer'`. Selection,
groups, stances, fallbacks, morale, routes, roof capacity, death and saves are
shared; only HP, price and weapon differ. `recruit(count, kind)` charges 60 /
120 / 150 G against the one roster cap; snipers unlock at Siege 5
(`sniper`), flamethrowers at Siege 8 (`flamethrower`), and the API refuses
them earlier. All kinds start in Keep Distance (§16.5). Rounds and fuel refill
at the start of every siege and are never saved.

**Sniper.** HP 40. Range 12 (+2 on a deck) through the bow's own geometry
(§16.3): masonry blocks, with drop shots into dead ground from keep edges.
75 damage, one shot per 3 s, 24 rounds per siege. It never fires with a zombie
within melee radius on its level. Target mode per sniper (`setTargetMode(ids,
mode)`, Siege 5): `brute` (default), `runner`, `shambler`, `climbers`, `gate`
(beside a closed gate), `keep` (nearest the keep), `nearest`. A matching
zombie comes first, then the one nearest the keep (or nearest, in that mode).
A group's Prioritize order overrides the mode. Clean kills leave whole bodies.

**Flamethrower.** HP 50. A 50° cone, 3.5 tiles of planar range, no elevation
bonus. It uses the same firing geometry as an arrow and can drop from wall,
stair and keep-roof edges (§16.3). It aims at its usual target,
then fires a 1.5 s burst every 4 s, 10 bursts per siege. Each zombie the cone
reaches during a burst takes 10 and ignites (once per burst). A friendly unit
in the cone takes 10 and 12 morale; with more than one friend in the cone it
holds fire ("holding fire: friends in the flame").

Selected soldiers show their own weapon range (§16.14): riflemen 7 / 9 tiles
on ground / elevated, snipers 12 / 14, flamethrowers 2.5 / 2.5. A selected
flamethrower also shows its real aimed cone only during a burst or its
subsequent cooldown, and only when an aim is defined.

**Burning zombies.** Burning lasts 6 s at 8 HP/s; once out, a zombie cannot
ignite again for 4 s. On ignition, 35% stagger for 1.5 s: they lurch about
inside their own tile without attacking, then rejoin the flow field. Every
0.5 s each burning zombie may (p 0.25, seeded rng) ignite one zombie on its
layer within 0.5 tiles. At most 150 zombies burn at once.

**Wood and stone.** Only gates (standard and high), flying bridges and drawbridges burn. A burning
zombie on or beside one for 1 s sets it alight for 8 s at 6 HP/s; after 4 s it
may (p 0.3, once) light each touching wooden piece; at most 12 pieces burn.
Stone never burns, so fire never crosses it. A piece burned to 0 HP goes
through the ordinary destruction path (spans drop whole, navigation rebuilds).

**Remains.** A dead zombie's corpse mass is multiplied by 1 − 0.5 × min(1,
seconds burned / 6), whatever killed it, so a zombie set alight and then shot
leaves at most half a body more than a blast would. Piles on tiles where
burning zombies stand lose 1.5% a second; the loss is counted
(`state.zombie.fire.burned`, results `corpseBurned`, "Remains burned") and
never recovered. A ramp burned below its threshold stops being a ramp.

**Screams.** On ignition, with 3% chance, one zombie at a time (6 s apart at
least) briefly seems to come back to itself: for 2.5 s it stops attacking and
stumbles, a subtitle shows its cry over it, and a line in the battle feed
quotes it ("A burning zombie cries out: …"). A procedural scream plays (mute
respected). Each defender within 8 tiles loses up to 25 morale (falling off
with distance, Hold Ground damping and leadership applied), at most once per
10 s.

**Fire and morale.** Fear per second, added to §16.2's sum: 0.6 for each
burning zombie within 4 tiles (at most 6), 4 for a burning wooden piece within
3 tiles. A defender killed by friendly fire shocks friends ×1.5. Hold Ground,
Rally and leadership work as before.

**Orders.** `fireIn` (§16.11) is true when a burning zombie or wooden piece is
in its zone, or within 3 tiles of a member for "our position".

**UI.** Recruit buttons per kind, locked ones showing their siege. Roster
glyphs ◎ (sniper) and 🔥 (flamethrower). Selected specialists show rounds or
bursts left and, for snipers, a target-priority dropdown. Snipers wear purple
with a long rifle and leave a brief tracer; flamethrowers wear red with a fuel
tank, and their cone is drawn while they fire. Burning zombies and pieces
carry small batched flames.

### 16.13 Gate modes, friendly passage and High Gates (2026-12-04)

The final 2026-12-04 frozen design in DESIGN_DECISIONS governs gates. These
simulation rules supersede earlier gate opening and friendly-access text.
Both `gate` and `highgate` have a mode (`'auto'`, `'open'` or `'locked'`),
a physical boolean `open`, and battle-only motion
`{to:'open'|'closed', remaining, total}`. New gates are Automatic and closed.

**Three modes.** Automatic lets a living soldier request passage when the
gate is its next route step. Opening takes 0.6 s; until it finishes the
gate remains physically closed and the soldier waits at its current node,
retaining its route. Hold Open opens the passage immediately and keeps it
open for everyone, including zombies. Locked refuses new friendly passage
and closes as soon as the passage is clear. Changing mode is accepted even
when closure is obstructed.

An Automatic gate stays open while any living soldier has its ground
passage within the next four route steps, occupies it or is stepping into
or out of it. After 0.6 s without a friendly user it starts closing; closing
takes 0.8 s. The physical flag remains open until closing finishes. A living
soldier or zombie occupying or stepping into the passage stops and reverses
closing immediately. Zombies never request an opening. Dead or demolished
gates discard motion. Structure revisions and navigation invalidate only
when a mode or physical open flag changes; unused gates do no per-tick
graph work. Preparation operations are instant. Entering preparation and
starting a siege settle motion and set `open = (mode === 'open')`.

**One physical graph, a friendly view.** `graph.adj`, `walk` and `walls`
describe physical reality. Hostile routes, flow, aggro, threat/danger reach,
corpse ramps, sight lines, zombie separation and same-layer components read
that view. Friendly planning derives and caches adjacency containing the
same edges plus ground edges through closed, intact Automatic gates; each
entry costs an additional 0.6 s of walking time. Existing ditch and half-wall
edge rules apply. If no gate needs these extra edges, it reuses `graph.adj`.
Physically open and mid-closing gates use physical edges.

Every soldier route uses the friendly view: preparation deployment and
previews, keep reachability, stair/access reports, Move, To Keep, Fall Back,
conditional commands, withdrawals, rout and refuge searches. Two ground
areas connected through an Automatic gate form one reachable friendly
area. Its ground passage is a route, never a post, spread destination,
stance refuge, morale refuge or fallback. Riflemen, snipers and flamethrowers
all wait for physical opening during actual travel; nothing teleports.
Unrelated gate revisions preserve an in-progress climb/vault or committed
walking step when its target and edge remain valid.

**High Gate.** Unlocked at Siege 4: 70 G, 200 HP, deck height 3, breach cost
40 (standard gate 24), charge resistance 0.8. It burns like a standard gate.
It needs carried non-span decks at height 3 on opposite sides of one axis;
other high gates planned in the same multi-tile stroke qualify. Preview,
single placement and line placement share this validation and explain a
refusal. It replaces open ground or an intact high wall (70 G minus that
wall's HP-scaled refund), and upgrades an intact standard gate for the
70−40 G price difference. Gate upgrades retain id, mode, physical open flag
and HP fraction. An anchored span prevents the height conversion, with the
same reason as a high-wall conversion. Repair, refund, demolition, scuttle,
charges, fire, crowd pressure (§16.17) and destruction follow standard gate rules.
Its deck and corpse-ramp threshold use height 3; it cannot join a standard
battlement directly. High Stairs and flying-bridge landings change level; no other height
transition is introduced.

**API.** `isGate(piece)` in `graph.js` identifies either type.
`setGateMode(id, 'auto'|'open'|'locked')` works in preparation and siege and
returns `{ok:true, mode, open}`; bad ids or modes return `{ok:false, reason}`.
`setGate(id, true)` selects Hold Open, `false` selects Automatic, and an
omitted value toggles Hold Open/Automatic. `gateStatus(id)` is null for a
non-gate, otherwise returns `{id,type,name,mode,open,motion,progress,
obstructed,users,message}`. `name` is `'Gate'` or `'High Gate'`; `motion` is
null, `'opening'` or `'closing'`; progress is 0–1. `obstructed` is null or
`'soldier'`, `'zombie'`, `'both'`, reported only when closure is wanted but
blocked. `users` counts the living soldiers holding the gate open. Messages
are short player-facing explanations, including automatic waiting and
locked/obstructed passage. Access refusals identify a Locked gate and its
fix tile, never blame a closed Automatic gate.

**Saves.** Save version remains 4 and all previously accepted versions
remain accepted. A legacy gate without mode becomes Hold Open if its saved
open flag is true, otherwise Automatic. Validate gate/highgate types, modes
and boolean open flags; corrupt saves remain refused. Gate motion is never
saved. Existing campaign progress and treasury are preserved.

**Alarm locations.** Alarm entries from `commandFeed()` may add
`at:{x,y}` in tile coordinates. Sector, custom and conditional alarms use
the triggering zombie, zone or wall location when known, otherwise the
sector's threatened centre. This observation is deterministic and does not
change alarm timing or combat effects.

### 16.14 Selection, pointer and camera (2026-12-04)

The final 2026-12-04 frozen design in DESIGN_DECISIONS governs this UI.
Simulation, firing geometry, movement and balance remain unchanged.

**Soldiers and picking.** Riflemen, snipers and flamethrowers draw at 1.3×
their previous figure size through one render scale; zombies keep their
size. Feet stay at the same world point on ground, decks and climbs. Bow,
rifle and tank/nozzle silhouettes remain distinct, with dark edging against
stone and crowds. Health, morale, status marks and weapon origins follow
the scaled figure; selection rings sit clear of it. High Gate soldiers
stand at deck height 3.

Each selected living soldier has a range circle centred on its actual
position, using combat's `rangeOf()` in world space; camera zoom only scales
the canvas. Kinds use restrained colour differences, with lower alpha as
selection size grows so overlapping rings leave the field readable. A single
selection retains the existing readable ring. A flamethrower's lightly filled
cone uses `CONFIG.zombie.flamer.coneDegrees`, the same radius and its real
`aim`, only during a burst or its subsequent cooldown; no aim means no cone.

One pointer-intent function returns `pan`, `build`, `destination`, `command`,
`unit`, `structure` or `none`, with its unit/structure and validity where
applicable. Hover, cursor and click read that result. Construction takes
priority, then Repair or Demolish, then pending military commands. With
soldiers or reserves selected, another soldier can be selected; other tiles
are destinations, including every house-roof tile. Battle gate, connector,
drawbridge and charge controls remain clickable. With nothing active, a click
inspects. Failed destinations retain the selection and show their reason.
In preparation a drag starting on a raised walkway or a selected soldier posts
along a line; one starting on ground selects a box. Unit picking measures
from the visible figure's body centre, within 14 CSS pixels after canvas
display scaling, and never less than the figure's own extent. Nearest wins;
equal distances break by id. The forgiving area outside the figure yields
to a gate, drawbridge, connector or charge under the pointer and, when
soldiers are selected in preparation's posting flow, to a free wall top.
While soldiers are selected in preparation the tile decides on wall tops: a
free top is a position even under the neighbour's figure, and a taken top
selects the soldier posted on it.
A soldier on a gate battlement remains selectable by its figure.
Construction, repair, demolition, Move [E], Set Fallback and Command map
picks never target soldiers. Box selection uses visible body centres;
Shift-click, deployment drags, right-click and Escape retain their existing
selection and cancellation rules. A pan drag never selects or builds.

**Hover and cursors.** Pointer movement stores the hover unit and intent;
camera or unit movement refreshes them, and leaving the canvas clears them.
Hover adds a soft pale ring and outline, distinct from the strong selection
ring; both may appear together. After about 350 ms a small tooltip shows
kind, HP, morale and group/post or current order, clear of the figure and
its neighbouring tiles. It hides during drags and destination choices.
Hover never selects or issues an order. A selectable soldier or structure
uses `pointer`; empty selection ground uses `default`. Construction and
destination choices use `crosshair`, or `not-allowed` for an invalid preview.
Space uses `grab`, and middle/Space dragging uses `grabbing`. Tool and key
changes update the cursor without another pointer movement.

**Camera.** Each preparation opens on the keep, nearby garrison and works,
at a working zoom from 1.35 to 1.8; distant pieces and entries never pull it
out farther. Camera positions are clamped to the map. Wheel, WASD, arrows,
+/−, middle/Space dragging and pinch remain available. [V] toggles the
overview; its second press restores the working zoom. Lightweight compass
arrows at the view edges point to announced off-screen entries in preparation
and still-threatened entries in battle. Overlapping arrows merge; they keep
clear of HUD/feed and never intercept clicks.

[Z] centres the selected living soldier, or frames all selected living
soldiers, with zoom clamped from 1.2 to 2. A group too spread out to fit is
centred at 1.2. With no living selection a short hint appears and the camera
stays put. Double-clicking a soldier or group roster entry focuses it while
preserving single-click selection, even across sidebar refreshes. Battle
feed alarms with `at:{x,y}` expose keyboard-accessible focus buttons. Only
these explicit camera controls move the battle camera; alarms never move
it automatically.

**Gate controls and drawing.** A selected Gate or High Gate shows its name,
HP, Open/Closed/Opening/Closing physical state, and a compact Automatic /
Hold Open / Locked segmented control with `aria-pressed` on the current
mode. The live `gateStatus` message and obstruction explain passage and
closure. Controls work in preparation (autosaved) and battle. [G] toggles
Hold Open/Automatic; [Shift+G] locks. There is no separate Open/Close control.
An intact standard gate in preparation offers “Upgrade to High Gate · N G”
through the regular preview/place API, or displays the siege lock/refusal.
High Gate sits next to Gate in the palette, with Siege 4 lock information,
drag-line placement and preview. Its lifted stonework, heavy iron-bound
doors, high crenellations and flanking piers distinguish it at normal zoom.
Both gate types swing their doors with motion progress and display a small
mode mark: Automatic unmarked, Hold Open an open chevron, Locked a lock.

### 16.15 Keep repair (2026-12-04)

Keep damage carries over between sieges and victory repairs none of it. From
Siege 1 the player can buy HP back **in preparation only**, with ordinary gold:
1 G per `CONFIG.zombie.keepRepair.hpPerGold` (5) HP, rounded **up** to whole
gold, so splitting a repair never makes it cheaper. A repair restores at most
the missing HP. It touches nothing else: walls keep their own Repair tool, and
the door is still rehung free after a victory.

- `keepRepair()` quotes `{available,hp,maxHp,missing,full,step,budget}`; each
  offer is `{hp,cost,affordable}`. `step` is a fixed 100 HP
  (`keepRepair.step`); `budget` is what the whole gold in the treasury buys.
- `repairKeep(hp)` restores up to `hp` (omitted: all of it) and returns
  `{ok,cost,restored,hp}`.
- Click the keep, use the Repair tool on it, or press "Keep damaged · repair
  it" in the side panel. The panel shows HP, missing HP, the full price, Repair
  100 HP, Repair fully and, when a full repair is out of reach, "Spend what I
  have". During a battle it shows HP only.

### 16.16 Debug sandbox and navigation diagnostics (2026-12-04)

**Sandbox.** DEBUG in the top bar, [I], or Debug sandbox on the title card
opens a developer panel. Enable Debug Mode copies the castle (as it stood in
preparation) into a new state carrying `zombie.debug`, and sets the campaign
state aside. Exit puts that exact state back, a running battle included; a
sandbox opened from the title returns there.

- `serializeZombie` returns null for any state with `zombie.debug`, so no
  save path can store a sandbox. The loader discards the field. A sandbox
  lasts until exit, Return to title or a page reload.
- `debug.unlockAll` is read in one place, `progression.js`: `unlocked`,
  `commandSlots` (5) and `garrisonCap` (at least Siege 10's, 30). Encounters use
  `siegeIndex` and never see it, so Siege 1 stays Siege 1.
- Unlimited Gold refills the treasury around every api call; the real purse
  comes back when it is switched off.
- Sandbox victories pay no leadership XP. Leadership rank is the campaign's.
- Choosing a siege (1–10, Endless 11–20) keeps the sandbox castle and, in
  battle, returns to preparation first. The seed sets both the encounter seed and
  the generator; Restore seed rewinds to it. Restart from preparation returns
  to the castle that started the battle. Reset test battle clears the field to the
  starting castle with the same siege, seed and switches.
- API: `debugStatus, debugEnter, debugExit, debugSet, debugSiege, debugSeed,
  debugRestart, debugReset`.

**Navigation diagnostics.** Read-only, usable in the sandbox and the campaign,
and drawn only while the panel is open. There is no second pathfinder.
`tickZombie` records its branch on the zombie (`_act`, `_step`, `_via`, `_prey`,
`_hit`), which nothing in the simulation reads. `navigation()` exposes the
horde's own flow field and graph. `inspectZombie(id)` joins the recorded
decision to the flow field, or to the hunters' own `chasePath`.

- Layers, all off by default: Keep routes (red where the next step breaks
  something), Terrain, Breach costs, Stairs & ramps, Crowds & stuck (thresholds in
  `CONFIG.zombie.diagnostics`).
- With no soldiers selected, click a zombie for its action, target, route,
  next step, destination, level, route validity, planned breach and structure HP.
  Its path is drawn yellow towards the keep, pink towards a soldier.
- The path is the plan from where the zombie stands. Between equally short
  steps it may sidestep to a less crowded tile (§16.4) and continue from there.

### 16.17 Masonry, gate pressure and breach routing (2026-12-05)

**Masonry.** Walls, high walls, integrated stairs and scuttle connectors lose
`masonryDps` per zombie working on them: shambler 0.12, runner 0.04, brute
2.5 HP/s. A lone brute needs about a minute for a 150 HP wall and nearly two for
a 270 HP high wall. The keep and its door still take `wallDps`; half-wall wear,
drawbridge wear, fire, charges and fuses are unchanged. Corpse ramps are the
ordinary way past intact stone.

**Gate pressure** (`src/sim/zombie/pressure.js`). No zombie damages a gate alone.
- *Who pushes:* ground zombies following the shared field, on tiles whose field
  leads into the gate, joined to it through occupied tiles, at most 6 tiles deep.
  Bodies that are dead, staggering, climbing, fighting, hunting or cut off by a gap
  do not count. Mass: shambler 1, runner 0.5, brute 3.
- *Stress* follows pressure with a 2.5 s lag and eases over 2 s. It is transient:
  opening the gate or ending the siege drops it.
- *Damage* is permanent HP loss at rate × max(0, min(stress, pressure, 60) − hold)
  per second, so killing pushers takes effect the same tick.

| | hold | rate | 15 | 25 | 40 shamblers |
|---|---:|---:|---:|---:|---:|
| Gate, 120 HP | 10 | 0.7 | ~40 s | ~16 s | ~10 s |
| High Gate, 200 HP | 15 | 0.5 | holds | ~45 s | ~21 s |

- Closed gates side by side are one gatehouse: they share the whole crowd's
  pressure and the weakest pushed leaf takes the damage.
- Locked is no stronger than Automatic. An open gate takes no pressure.
- Feedback: holding, building (half of hold), straining (over hold), critical
  (over hold with little HP left). The leaves bow and judder, hurt ones sag and
  split, a mark stands on the keep's side, and the feed warns once per crisis. The
  gate's panel shows a bar with a notch at what it holds. No countdown.

**Routing.** Breach costs in tiles: gate 24, High Gate 40, wall 150, high wall
270. A gate whose crowd has stayed within its hold, without growing, for 20 s
goes out of favour (+60 tiles) for 40 s, then cannot again for 80 s. One
gatehouse at a time, so two crowds that each fail join up. Only the shared field
is recomputed, at those moments.

**Stalemate.** Once every wave is in and 45 s pass with no death, no keep or door
damage and no structure lost, each pusher does 1 HP/s to its gate and masonry
takes at least 1.2 HP/s from anyone working on it, until something gives. Without
it a few survivors in dead ground could hold up the end of a siege for ever.

### 16.18 Settlement economy, instant construction and civilians (2026-12-16)

The settlement economy follows the 2026-12-08 design decisions. The
2026-12-16 design decisions govern construction, refunds and undo. Balance
values live in `CONFIG.zombie`. This section supersedes earlier Zombie Siege
demolition refund and save version rules.

**Modules.** `src/sim/zombie/economy.js` (resources, housing, storage, harvest,
recruitment costs), `buildings.js` (farm, house, granary placement and damage),
`logistics.js` (walking distances, cached), `construction.js` (refunds,
demolition and history), `civilians.js` (people, assignments, evacuation).
All are pure and deterministic like the rest of `src/sim/`.

#### Resources
- **Salvage** is the currency for construction, repairs and rewards. It uses
  the state field `salvage` and has no storage cap. Refunds follow the investment
  rules below.
- **Food** is held in *stores*: the keep (capacity 60) and each granary
  (capacity 100). Total food = the sum of the stores. Never negative.
- **Civilian housing** = keep 8 + `legacyHousing` + each standing house's
  supported capacity (below). Only living civilians count against it. Military
  capacity is separate and depends on keep level (§16.35); nobody is evicted,
  starved or killed when a capacity is exceeded.
- Fuel stays per-siege flamethrower bursts. No fuel resource, chip or tool yet.
  No water, power, morale upkeep, ammunition industry, food upkeep or starvation.

#### Starting values (new campaign)
1500 salvage, 40 food (in the keep), 12 reserve riflemen and 6 civilians living
in the keep. A seeded New campaign also has one free House and one free 4×4
Farm (§16.23); two civilians work that farm, two work the discovered near
salvage site (§16.29), and the other two are idle until clearance is designated.
The starting disc is cleared of rubble (§16.28).

#### Costs
| Thing | Salvage | Food |
|---|---:|---:|
| Rifleman / Sniper / Flamethrower recruit | 0 / existing price / existing price | 20 / 15 / 15 |
| Take in a civilian | — | 8 |
| Pallet barricade (`halfwall`) / Trench (`ditch`) | 4 / 6 | — |
| Steel wall (`wall`) / Stairs | 10 / 15 | — |
| Concrete wall (`highwall`) / High stairs | 28 / 33 | — |
| Gate / High gate | 40 / 70 | — |
| Flying bridge / Drawbridge (per tile) | 20 / 45 | — |
| Scuttle connector / High connector / Charge | 30 / 48 / 70 | — |
| House (2×2) | 35 | — |
| Farm (4×4) | 40 | — |
| Granary (2×2) | 50 | — |

#### Buildings (on clear '.' tiles, not the keep or its door)
Houses and granaries are 2×2; new farms are 4×4. Each footprint shares a
`building` id and one HP pool: damage to any tile lowers every tile; at 0 the
whole building collapses. Existing 2×2 farms retain their saved footprint.
- **House**: deck height 2 (standard wall). Its roof is a deck and joins equal-
  height battlements exactly as walls do. One tile carries an integrated ladder
  (`dir`, rotatable with R) that works as the existing stair entrance. At most
  2 soldiers posted on one roof. 160 HP, not masonry (takes ordinary
  structure damage), wooden (burns). Breach cost as a wall. On collapse, units
  on the roof take the existing fall damage and land on the nearest standable
  ground tile. Never fired through or entered.
- **Granary**: blocks ground, height 2, *no deck* (nobody stands on it). 200 HP,
  wooden. Holds its own food. Damaged: no loss. Destroyed: its stored food is
  lost (lossOnDestroyed 1.0). Other stores are untouched.
- **Farm**: sixteen walkable ground tiles; no blocking, no deck, no sight line (a
  low obstacle like a ditch, but zombies cross it at full speed). Each tile has
  `crop` 0–1. A living ground zombie on a farm tile removes 0.04 crop/s from
  that tile (brute ×3). Fire: a burning zombie on a farm tile, or a flame cone
  or burning neighbour reaching it, sets the tile burning; a burning tile goes to
  crop 0 and can spread to its farm neighbours through the existing fire caps.
  A farm whose tiles are all at 0 is *destroyed*. Crop damage persists until
  repaired: Repair restores the whole farm for 10 salvage × mean missing crop
  (rounded up), instant and undoable in preparation. This preserves the old
  repair price at the same mean crop for both 2×2 and 4×4 farms.

#### Logistics (`logistics.js`)
Walking distance = steps on the friendly ground graph (the same gate semantics
as soldiers: Automatic and Hold Open pass, Locked does not). Sources and targets
are the keep door's ground tile and every ground tile next to a standing granary.
Results are cached by structure revision and gate modes.
Access tiers: ≤8 steps 1.0, 9–16 0.75, >16 0.5, unreachable 0.
`logisticsPreview(candidate)` compares the live layout with the candidate and
returns `{ok,before,after}` with rows `{building,type,steps,factor,housing}`.
A gate candidate can specify `id` and `mode`.

#### Harvest (once per survived siege, at Continue)
`yield = floor(baseYield 30 × meanCrop × min(1, workers/2) × access)` for every
farm that was complete when the siege started. Mean crop uses all tiles in the
farm's saved footprint. Access uses the farm's route to
its nearest store. Food goes to that store, overflow to other reachable stores
nearest first, the rest is wasted. Results show harvest and waste; preparation
warns "Food storage full — N food will be wasted" from the projected harvest.
Harvest happens inside Continue with the victory payout, guarded by a
`harvested` siege index, so reloading or retrying never pays twice. A defeat
retry restores the snapshot and harvests nothing. Before harvest, Continue
runs the civilian aftermath shift, during which carriers walk to deliver loads,
(§16.29), separately guarded by an `aftermathWorked` siege index.

#### Housing supply
A house's capacity follows its food-access tier to the keep or a granary:
≤8 steps 4, 9–16 steps 4 (shown as "reduced supply"), >16 steps 2,
unreachable 0. Disconnected houses house nobody new. Spending food takes it from granaries
first (nearest to the keep first) and from the keep last.

#### Civilians (`civilians.js`)
`z.civilians = [{id, job:'farm'|'clear'|'salvage'|'idle', site, home}]`.
Farm jobs use a building id in `site`; salvage jobs use a salvage-site id.
In preparation civilians fill standing farms in supply order, then the
clearance crew while designations exist, then discovered salvage sites.
The player can set per-farm, clearance and per-site targets. Existing workers
are retained when valid within that priority order. Each person has one job.
Homes are assigned automatically to the nearest house with room, falling back
to the keep. Home ties use the building ID. Farm workplaces use the northwest
tile. Idle civilians start on their home perimeter. `takeInSurvivor()` adds
one idle civilian for 8 food if housing is available. `workerCounts()`,
`commuteRoutes()` and `evacuationForecast()` are read helpers.
- *Preparation:* civilians physically travel and work as described in §16.31.
- *Siege evacuation:* all civilians walk from their current positions over the
  friendly graph to their shelter (§16.34). A blocked civilian stays in place
  and retries when the navigation graph changes. An unsheltered civilian with a living,
  non-neutralised zombie within 0.6 tiles for 1 s total dies. Zombie AI does not
  change: zombies never target civilians. Sheltered civilians whose house
  collapses come out on the nearest ground tile and walk to the keep. Deaths
  reduce the workforce; they never cause defeat. Results list civilians lost.
  Clearance and salvage workers also evacuate as specified in §16.34.

#### Instant construction
`place`, `placeLine` and `placeBridge` spend salvage and build immediately in
preparation. Buildings and spans build as a unit. Lines keep the existing
straight or L-shaped rule. Tile validation, unlocks, conversions and repair
prices follow the rules for the corresponding piece. Construction, demolition,
repair, undo and redo preserve corpses. Navigation and climb data update after
each change.

#### Investment and refunds
Each piece stores `invest:[{prep,salvage}]`. `prep` is the siege index when
salvage was paid. Conversions append the paid delta. A gate cut into a plain
wall carries forward the wall's investment scaled by its remaining HP fraction
and appends the gate payment. The piece repair record `repair:{prep,hp,salvage}`
accumulates health restored and salvage spent in one preparation.

For an intact piece, value each investment at 100% in the preparation that
paid for it and 75% in later preparations (`CONFIG.zombie.refunds`). Multiply
the sum by `(hp − restored HP this preparation) / maxHp`, then add the salvage
paid for those repairs. A record from an earlier preparation has no effect.
Trenches disregard health. Rubble and destroyed pieces return zero. Add the
refunds for a building or span's pieces before rounding that structure's
refund down. `refundOf(x,y)` returns `{refund,pieces:[ids]}`.

#### Demolition gestures
`previewDemolishMany(tiles)` returns `{ok,pieces,count,refund,excluded,warnings}`.
Pieces contain `{id,x,y,type}`. Exclusions contain `{x,y,reason}`. Repeated
tiles count once, and selecting any tile of a building or span selects that
whole structure. The keep and its door cannot be selected. An anchor is
eligible only if the selection includes every span it supports. In that case,
remove those spans before their anchors.

Warnings cover soldiers standing on the selected pieces, posts losing their
route to the keep, and farms or houses losing food access. Warnings are
informational. `demolishMany(tiles)` applies a gesture in one transaction and
returns `{ok,count,refund,label}` on success. `demolish(x,y)` uses the same
rules for a single tile. Pointer drags interpolate between sampled tiles.

#### Undo and redo
Every successful construction, conversion, demolition or repair gesture,
including keep repair, records one transaction. It stores deep snapshots of
the affected pieces, the salvage delta, changes to keep HP and the positions
of soldiers the gesture displaced. Labels use displayed structure names and
structure counts, such as “Build 12 Steel Walls” or “Demolish 4 Structures”.

`undo()` and `redo()` restore the saved sides of the transaction. They keep
the original piece IDs, HP and investment and repair records, and apply the
exact salvage delta in the appropriate direction. IDs that have been allocated
remain reserved. A displaced soldier moves back only if they are still
deployed at the recorded position and have stayed deployed since the gesture.
Recruitment, reserve transfers, orders, stances, farm assignment
and gate modes are outside construction history. Navigation, gates, homes
and posts recompute after restoration.

The action is refused if an affected piece's construction fingerprint has
changed, a tile to be restored is occupied, or a debit exceeds current
salvage. The fingerprint includes piece identity, type, position, HP, damage
flags, direction, investment and repair records, building and span links,
and crop or food contents. Gate motion and openness are excluded.
`undo()` and `redo()` return `{ok,reason?,label,salvageDelta}`. `history()`
returns `{undo,redo}` where each entry is either `null` or `{label,ok,reason?}`
with the current safety result. Undo and redo are available in preparation only.

History retains up to 100 gestures in the current session. A new transaction
clears redo. Start Siege, Continue, Retry, loading a save and entering,
resetting or restarting the debug sandbox clear history.

#### Recruitment and rewards
Recruiting needs military capacity, salvage where applicable, and food (§16.35).
Unlocks are unchanged. Victory still pays
300 salvage. Corpse recovery pays no salvage; recovered mass, fire losses and
blast losses remain in results, and Continue still clears the corpses.
Recruits enter the keep reserve and do not need an open route from the keep.
Recruit buttons show their salvage and food costs, military capacity and visible
availability reasons; locked military kinds remain visible as disabled rows.
Recruiting a soldier adds it to the current reserve selection.

#### Economy state
Keep food is `z.keep.food`. One northwest granary tile owns its `food` store,
identified by `building`. `z.harvested` records the last harvested siege.
`place(type,x,y,{dir})` uses the northwest footprint origin.
`setStairDir(ladderId,dir)` rotates a house ladder, moving it to the clockwise
exterior corner (N/NW, E/NE, S/SE, W/SW). `replant(x,y)` aliases farm Repair.
Farm workers have `job:'farm', site:buildingId`. `projectedHarvest(state)` returns
`{harvest,waste,stored,farms,stores}` without mutation. Results expose `harvest`
and `waste`, and Continue returns those totals after storing the food.
Salvage result fields are `victorySalvage`, `recoverySalvage` (always 0), `salvagePayout`
and `salvageAfter`. Food stores and civilians use the existing `nextId` sequence
for building/person identifiers.

#### Save v8
V8 saves include compact rubble terrain and its seed (§16.28), together with
the investment ledger and repair records introduced in v7. Ledger amounts
must be finite and non-negative. Preparation indices must be integers from
zero through the saved siege index. History and evacuation-only position,
contact and route fields are session state.

On migration from v1–v6, discard planned projects and refund the recorded cost
of each approved but unfinished unit. Keep finished pieces and give each
piece `invest:[{prep:0,salvage:cost}]`. These investments count
as earlier preparations. Drop projects and labour and set former builders to
idle. A v7 save already includes the migration refund. A v5 save holding a
leftover wall or high wall on a gate tile loads with the gate only.

V1–v4 additionally convert gold to salvage, add 40 food and 6 idle civilians
to the keep, and set `legacyHousing = max(0, oldCap + 6 − 20)` where
`oldCap = 12 + 2 × survived`. Migration retains soldiers, unlocks, leadership
and campaign progress.

#### Debug sandbox
Unlimited food and salvage, add idle civilians, damage or destroy a chosen
farm, house or granary, and test evacuation. Sandbox state is never saved.


#### UI
Preparation shows Salvage, Food, Population, Keep HP and Siege. The Logistics
overlay shows supply and worker routes and store links. Demolition shows the
count, refund and warnings inline, with excluded anchors in amber. Defenses
contains defensive construction; Economy contains Recruit Civilian and economic
construction, employment, harvest and Logistics; Garrison contains military
recruitment and commands. Compact contextual inspectors appear above the tab
content. Clicking the Keep with no active tool or selection opens its inspector
in Economy during preparation; in battle it opens in Garrison. A preparation
toolbar above the scrolling tab content pins Undo, Redo, Repair, Repair All and
Demolish; Repair and Demolish do not switch tabs. Repair also replants farms,
with the action and cost in its hover label. The toolbar is hidden in battle.
Each build or demolition gesture produces one dust puff, floating salvage
amount and short cue. Battle hides the palette and shows rate-limited civilian
evacuation, farm and granary alerts.

### 16.19 Garrison reserve and deployment (2026-12-15)

The starting garrison and recruits enter `state.zombie.reserve`, separate from
the deployed `state.zombie.archers`. Reserve soldiers retain their identity,
health, kind, stance, targeting, morale, XP and other persistent attributes,
but have no battlefield location, post, route, fallback or movement state.
Military capacity counts living soldiers in both arrays; civilian housing counts
only living civilians. Reserves fire only from the keep's firing positions (§16.46); they cannot be targeted or damaged, provide coverage,
occupy roofs, affect battlefield morale or refuge, or prevent keep defeat.
Groups retain reserve members, but field orders and alarms skip them.

During preparation `previewDeploy(ids,x0,y0,x1=x0,y1=y0,layer=0)` and
`deploy` with the same arguments place selected reserve soldiers using the
same accessible ground, wall, tower, roof and bridge rules as posting. A click
uses nearest free positions on the chosen level; a drag spreads positions along
the walkway. Deployment fills as many valid free positions as possible in
selection order and leaves the rest in reserve. Preview makes no mutation.
The result reports deployed and remaining IDs, cells and any invalid positions;
when none fit it fails with a reason. Every selected ID must be in reserve.
Deployment costs no salvage or food. `returnToReserve(ids)` removes
living deployed soldiers from location-dependent assignments and clears their
location state while preserving group membership and persistent attributes.
Both actions are preparation-only and independent of construction history.
Construction replay can displace newly deployed soldiers under the normal
placement rules.

Sieges may start with reserves. Victory XP and results count only soldiers
deployed at siege start and their deployed survivors; results also report
`reserveCount`. Continue preserves surviving posts and reserves, returning any
soldier whose post is no longer valid to reserve. Retry restores both arrays
from the pre-siege snapshot.

Save version 6 introduced both arrays, which v7 retains. Reserve IDs must be
unique across soldiers and civilians and below `nextId`. Reserve soldiers
require valid kind and health and have no location fields. Versions 1–5 migrate
with an empty reserve and retain their saved riflemen deployed in place.

### 16.20 Dismissal, conversion and Repair All (2026-12-16)

(Repair All gained categories, ruins and scuttled connectors on 2026-12-16:
see §16.22, which supersedes the eligibility, result and UI text below.)

**Personnel.** `dismiss(ids)` and `convertToCivilian(ids)` take living soldiers,
deployed or in reserve. They work only in preparation, every ID must be
unique and living, and they return `{ok,ids,count,kinds,civilians}`. Both
remove the soldiers from `archers`/`reserve` and from every command group's
members, and drop their recorded construction-history moves. Groups own
conditional orders and fallback plans, so emptied groups are kept. Neither
refunds salvage or food, and neither enters construction history. Dismissal
frees military capacity. Conversion adds one idle civilian per soldier
(`{id:nextId++,job:'idle',site:null,home}`, homes reassigned), freeing military
capacity and using civilian housing. Converted IDs leave service, so a
repeat call fails.

The three actions, side by side: **Return to Reserve** keeps the soldier but
takes them off the field. **Convert to Civilian** keeps the person but takes
them out of service. **Dismiss** keeps neither. Dismiss and Convert appear on
the deployed selection card and under a reserve selection. Each opens a
confirmation that names the count and kinds; Escape cancels.

**Repair All.** `repairAllQuote()` returns
`{available,count,cost,affordable,partial:{count,cost},pieces,tiles,keep,keepIncluded,structures}`.
Eligible items are the damaged keep and each damaged, standing structure,
counted once per building or span. They follow the single Repair's validation
and prices. Farms are included at the settlement tier. Excluded: charges, undamaged
structures, and any structure with a destroyed or rubble piece (ruins are
rebuilt one at a time).

`repairAll({partial})` runs in preparation as one `repair` transaction labelled
"Repair N Structures". Without `partial` it fails unless every item is
affordable. With `partial` it takes items in priority order:
1. keep;
2. walls, high walls, barricades, trenches, gates, high gates, connectors;
3. stairs, high stairs, bridges, drawbridges;
4. houses, farms, granaries;
5. anything else.

Ties go to the lowest piece ID. It repairs whole structures only, skipping one
that does not fit and continuing. The keep alone can be partly repaired, at
§16.15's rate with whole salvage. Repairs write the same piece `repair` records
as a single Repair, so demolition refunds stay age-based and
repair-then-demolish gains nothing. Investment, corpses, crops, food,
ammunition and soldiers are untouched. Salvage never goes below zero. The
result is `{count,total,cost,complete,repaired}`. Undo and redo restore the
pieces, keep HP and salvage exactly.

UI: the button sits in the pinned preparation toolbar. It reads "Repair All · N
salvage" with the damaged count, "Repair Affordable · N salvage · k of n" when
short, and is disabled when nothing is damaged. Hovering it highlights the
eligible tiles and the keep: green will be repaired, amber is out of reach.
Running it shows dust puffs, a tone and a notice ("24 structures repaired ·
340 salvage spent." / "12 of 24 structures repaired · Insufficient salvage.").

### 16.21 Charge defaults and adaptive scuttle connectors (2026-12-16)

Source: the user's plan of 2026-12-16, accepted with amendments
(DESIGN_DECISIONS 2026-12-16 "adaptive scuttle connectors").

**Explosive charges.** A new charge starts in Proximity mode at
`charge.maxThreshold` (30); there is no separate default value. The 5–30
range, Manual mode and every other charge rule are unchanged. Charges already
built, and charges in saves, keep their stored threshold.

**One Scuttle Connector tool.** Click or drag. Each tile becomes:

| Target | Result | Price |
|---|---|---:|
| Open, buildable ground | Scuttle connector (`connector`) | 30 |
| Intact standard wall | Scuttle connector | 20 (30 − 10) |
| Intact high wall | High connector (`highconnector`) | 20 (48 − 28) |

One stroke may mix all three. Anything else is refused per tile: ruins,
rubble plugs, gates, stairs, spans, half walls, trenches, charges, buildings
and existing connectors. A high connector is never built on open ground, and
`place('highconnector', …)` accepts only an intact high wall. Both types share
the Scuttle Connector unlock (Siege 6).

Conversion is in place, on the same piece (same ID), so no two structures ever
share a tile. It keeps the health percentage, every earlier investment entry
with its preparation, and the same-preparation repair record (scaled to the
new HP). It adds one investment entry for the difference at the current
preparation. Demolition refunds therefore stay age- and condition-based
(§16.18). Soldiers standing on the wall, bridge and drawbridge anchors and
corpse piles are untouched, because the deck height does not change. Undo and
redo restore the piece and salvage exactly.

| Property | Connector | High connector |
|---|---:|---:|
| Max HP | 150 | 270 |
| Deck height | 2 (`wallHeight`) | 3 (`highWallHeight`) |
| Breach cost, ramp threshold, charge resistance | as a wall | as a high wall |

**Preview.** The cursor chip names the result: one tile gives its type,
height, what it converts and its price ("High connector · height 3 · converts
high wall · 20 salvage"). A stroke gives counts and the total ("3 connectors +
3 high · 130 salvage"). Valid ghosts carry the connector's charge band, raised
on high tiles. Invalid tiles show the refusal. Built connectors of both
heights carry the same striped charge band; a high one sits on the high-wall
masonry with a "3" tag.

**Detonation.** Both types use the existing connector rules (§16 "Scuttle
connectors"). Manual Detonate (X), conditional `detonate` orders and the
command validator accept either type. After the fuse the piece is a rubble
plug: no deck at any height, ground blocked, the walkway severed, neighbouring
walls untouched. Occupants take the blast damage and are thrown to the
nearest neighbouring surface, and spans anchored on it fall. The navigation
graph and flow field update at once. Corpse mass is not changed by conversion
or by a connector's detonation (only explosive *charges* strip piles, §16.8).
The plug is permanent until it is rebuilt. The horde gets round it by building
corpse ramps against the intact walls beside it (rampAt / rampAtHigh), so a
scuttle buys time and does not seal the line for good.

Saves: no format change (still v7); `highconnector` is a known piece type.

### 16.22 Progressive trenches, crossing congestion and Repair All categories (2026-12-16)

**Trench movement.** Capacity stays `ditchFillMass` (10) per tile; standard,
runner and brute corpse masses are unchanged. Navigation reads fill in
quarters (`ditchFillBuckets`), so a trench's remaining depth is 1, ¾, ½, ¼ or 0
and its penalties follow the table below. Every value comes from
`ditchInSeconds`, `ditchOutSeconds` and `ditchSpeed`:

| Fill | Entry delay | Exit delay | Speed inside |
|---|---:|---:|---:|
| 0% | 0.60 s | 2.20 s | 60% |
| 25% | 0.45 s | 1.65 s | 70% |
| 50% | 0.30 s | 1.10 s | 80% |
| 75% | 0.15 s | 0.55 s | 90% |
| 100% | 0 | 0 | 100% |

A delay is added to walking the step, never instead of it: a timed trench
edge carries `seconds` (the delay) and `walk` (half a step in each tile at
that tile's trench speed), and a unit's transition lasts the delay plus
`walk` tiles at its own speed. A trench is therefore never quicker than open
ground. (Before this, the 0.6 s entry replaced the walk and was quicker than
walking a tile; empty trenches now hold a little longer than they did.)
Between two trench tiles, the deeper-to-shallower step is a `ditch-out` of the
depth difference and the reverse a `ditch-in`; equal depths are a plain walk.
Ground → deep tile → shallower tile → ground therefore climbs out the full
depth in total. A full trench has no transition at all. A vault out of a
trench still adds the exit delay of the source. Ramps and piles count only
bodies beyond capacity, as before. Zombies and soldiers use the same edges.

**Committed transitions.** A transition under way always finishes, even when
fill or a ramp revises the graph mid-climb. Zombies already kept their climb.
A soldier replanning on a revision now plans from the transition's
destination instead of dropping a half-done climb.

**Crossing congestion.** Investigation (headless `test/zombie-trench-probe.js`,
nine layouts, with and without riflemen): no zombie stalled indefinitely in a
trench, before or after the change; the longest stall beside a trench was
2–4.5 s. Two things made kill zones look stuck. Full trenches kept their
0.6 s entry and 60% speed. Steering only spread zombies over exactly
equal-cost tiles, so as one column filled and got cheaper, the whole horde
funnelled into it (up to 88% of crossings in one column). Long stalls in the
probe were the queue at the keep (`crowdFull`), not the trenches.

Fixes, inside the shared flow-field architecture:
- Where trenches exist, steering follows a congestion copy of the horde field
  (`congestedFlow`), refreshed every `trenchCrowdSeconds` (1 s). Each trench
  tile costs `trenchCrowdCost` (0.6) per body beyond `trenchCrowdCalm` (3).
  Its load is its own crowd plus half of the crowd on non-trench neighbours.
  A jammed crossing sheds followers to the next viable one, and they come
  back once it clears. Without trenches the shared field is used unchanged.
- Steering may take a step up to `steerSlack` (1.5) tiles longer than the
  field's own way, weighed at `steerDetour` (1) body per extra tile against the
  crowd. It must be strictly nearer the keep, so nobody walks back and forth.
- Trench transitions count as ground steps for steering, sidestepping and the
  `crowdFull` hold, so trench tiles do not stack without limit.

Busiest-crossing share in the probe: single line 0.57 → 0.45, parallel lines
0.58 → 0.55, ring 0.62 → 0.41, full trenches 0.38 → 0.29. No re-entries.
Nothing is teleported, walls are not passable, and corpses are not removed.

**Visuals.** The pit shows its depth as a shadowed back wall and a dark floor
that shrink as it fills. Bodies inside are drawn only in the filled depth.
A full trench is a level, filled seam. Bodies beyond capacity heap above it
as an ordinary pile. Inspection shows corpse mass, fill %, bodies heaped above,
depth, and the entry, exit and inside-speed penalties in force (or "Filled
level: crossed like open ground"). Climb animations interpolate the actual
depths.

**Repair All categories.** `repairAllQuote({categories})` and
`repairAll({partial,categories})` take `categories = {damaged, destroyed,
scuttled}`. Each is on unless it is `false`.
- *damaged*: the keep and standing structures below full health;
- *destroyed*: structures with a piece at zero (ruins), rebuilt in place;
- *scuttled*: detonated connectors (rubble), standard or high.

Demolished pieces are no longer in the structure list, so they are never
recreated. Farms and their crops are restored at the settlement tier. Charges,
food, ammunition and soldiers are not restored.

Candidates are ordered by tier (keep; defences; access; housing; other), then
spans after the other structures in their tier, then piece ID. Evaluation
walks them as if each chosen one were already restored, so a bridge sees the
anchors rebuilt before it. The pieces are then put back exactly, and the
chosen ones restored for real. Each item uses the individual Repair's
validation and price: a ruin costs its rebuild price, and a bridge still
needs both anchors standing at its stored height. An item that fails
validation or does not fit the budget is skipped with a reason, and
evaluation continues. Rebuilding keeps the piece's identity: ID, type,
height, `dir`, span and anchors, building, and its `invest` ledger. It
writes the same `repair` record as an individual rebuild, so age-based and
condition-based refunds hold. Restoring clears `fuse`, `destroyed` and
`rubble` and gives full HP. Connector IDs are kept, so conditional detonate
orders work again. `changed()` recalculates navigation, ramps and posts.
Displaced soldiers move to the nearest ground, as with any construction.

Quote: `{available, salvage, count, cost, affordable, partial:{count,cost},
categories:{damaged|destroyed|scuttled:{count,cost,enabled,blocked}},
pieces, tiles (with category), keep, keepIncluded, structures, skipped}`.
Each category's count and price is what it would do alone, and it is shown
even when excluded. The full plan, partial plan and skip list follow the
enabled categories.

Result: `{count, total, cost, complete, label, repaired, byCategory:{damaged,
destroyed,scuttled}, skipped}`. The label is "Repair/Rebuild/Restore N
Structures"; mixed categories say "Repair". One `repair` transaction: undo
restores health, ruin and rubble flags, fuses, records, keep HP and the exact
salvage, and recalculates navigation. Redo replays it when it is still valid.

Corpses are never touched by repair or rebuilding. Note that `continue`
already recovers (clears) all corpses between sieges, which is intentional
and unchanged, so in normal play Repair All runs on an empty field. A wall
rebuilt beside a heap (debug sandbox, or future persistence) is immediately
climbable if the heap reaches its ramp threshold.

UI: in the pinned toolbar, the Repair All button shows the combined price
and structure count ("Repair Affordable · N salvage · k of n" when short).
The collapsed Repair All options hold three toggle chips (Damaged / Ruins /
Scuttled, `aria-pressed`), each with its count and price; all start
on, and the full wording is in the tooltip. A note counts ruins that cannot
be rebuilt yet (anchors down). The notice reports per category ("1 repaired,
2 rebuilt, 1 restored · 63 salvage spent.") and anything waiting for anchors.

Saves: no format change (still v7).

### 16.23 Starting settlement (2026-12-19)

A New campaign starts with one House and one Farm. Both are complete, at full
HP, with crops planted, and free. Starting salvage, food, civilians and
riflemen are unchanged, and nothing is walled in. Two starting civilians
automatically work the Farm when it is placed.

Placement (`placeStartingSettlement`, config `economy.startingSettlement`):

- Distance is the number of empty tiles between the keep's outer edge and the
  building footprint (Chebyshev gap). House 3–6, Farm 6–7. The House is placed
  first, then the Farm.
- A candidate site passes `previewBuilding` (open ground, clear of the keep,
  the door and structures; the House ladder needs clear ground). It keeps at
  least `clearance` (2) empty tiles from the other building. Its one-tile ring
  is open ground ('.', no structure, door or keep, inside the map). Its
  `buildingAccess` reaches a store on foot.
- The distance is drawn uniformly among the distances that have a valid site,
  then a site and a ladder direction at that distance. An empty range widens
  by `expandStep` (2) up to `maxRange` (24). A building with no valid site is
  left out.
- Randomness comes from `settlementSeed ^ 0x5e771e` on its own generator;
  `state.rng` is never advanced. The title screen's New passes a fresh
  32-bit seed. Without one (tests, debug sandbox) the field is bare.
- Starting pieces have `invest: [{prep:0, salvage:0}]`, so demolition refunds
  nothing. Their `cost` is the normal price divided by footprint size, so repairs and rebuilds
  are charged normally. Otherwise they are ordinary buildings.

Saves use v8 (§16.28). Loading never adds a settlement.

### 16.24 Elevated walkways (2026-12-20)

A **walkway** is a one-tile elevated timber deck (`type: 'walkway'`). It is
built like a wall: `place('walkway',x,y)`, or `previewLine`/`placeLine` as a
drag, on open buildable ground (not the keep, door, entry tiles, rock, or
another piece). Price `prices.walkway` 6, HP `pieceHp.walkway` 90, unlocked at
Siege 1 (`unlockSieges.walkway`). Repair, Repair All, refunds, demolition and
undo treat each tile as an ordinary single piece.

- **Layers.** It carries a deck at `wallHeight` (2), does not block the
  ground and is not tall. Ground units walk beneath it with the ground's rubble
  speed modifier (§16.28), and
  ditches and corpse mass under it keep their effects. Shots and sight lines
  pass beneath, as with bridges (§16.7 firing geometry). A death on it lands
  on the ground beneath. No corpse ramp forms against its side; a heap
  beneath it ramps onto its deck instead (§16.26).
- **Joins.** Same-level rule: it joins every adjacent deck of height 2
  (walls, stairs, gates, connectors, house roofs, other walkways). A walkway
  touching the keep joins the roof through timed `keep-join` edges. It gets
  no scramble-down edge. It anchors bridges and drawbridges (§16.27,
  superseding the original "never anchors"). With no connection to a stair,
  it reports "No staircase connects this walkway to accessible ground"; a
  walkway stair (§16.25) is the free-standing way up.
- **Pillars.** `pillar` is true when (x+y) is even, or when at placement no
  orthogonal neighbour is a pillar walkway or a solid deck-carrying piece.
  Pieces loaded without the field derive it the same way. Pillars do not
  block ground. When a walkway tile or a solid deck piece is destroyed,
  every orthogonally adjacent intact non-pillar walkway with no remaining
  support (an intact pillar walkway or solid deck piece beside it) is
  destroyed as well, once.
- **Wear.** Each tick, every living ground zombie on a walkway tile's ground
  wears that tile by `walkwayWear[kind]` HP/s (shambler 0.5, runner 0.25,
  brute 4). This applies only while a living friendly unit stands on that
  tile's deck or on an orthogonally adjacent deck tile of the same component.
  Zombies do not stop, aggro or re-route for this. At 0 HP the tile is
  destroyed: units on it fall to the ground beneath and take `fallDamage`
  (10). Support collapse follows, and navigation is invalidated once.
- **Fire and charges.** Combustible; charge resistance 1.3.
- **Foundations.** `foundationTiles(piece)` gives the ground tiles checked for
  conversion to a steel wall (§16.28). A walkway's own tile must be cleared
  before that conversion; building the walkway itself never clears rubble.
- **Rendering.** A narrow plank deck oriented along its walkway neighbours,
  with posts on pillar tiles and a shadow beneath. Ground units are drawn
  beneath it, deck units on top. It is not drawn like a wall.
- Farm and idle civilians keep ground evacuation routes. Clearance and salvage
  workers use the full friendly graph, including walkways (§16.29).
  Saves use v8 (§16.28, §16.29).

### 16.25 Walkway stairs (2026-12-20)

A **walkway stair** (`type: 'walkwaystairs'`, "Walkway Stair") lets the
garrison climb from the ground onto a walkway with no wall nearby. It is made
only by converting an intact walkway tile with the Stairs tool:
`place('stairs',x,y,{dir})` on a walkway. Like wall stairs it keeps the piece
id and HP fraction. The conversion costs `prices.walkwaystairs −
prices.walkway` (11 − 6 = 5). `place('walkwaystairs',…)` is refused.
`unstair` restores the walkway, re-derives its `pillar`, and refunds that
difference times the HP fraction. No new unlock key: Stairs are available from
Siege 1 and walkways from Siege 1, so walkway stairs come with walkways. The
debug sandbox's All Unlocks has them from Siege 1.

- **Solid timber.** It blocks its own ground tile (in `walls` and `decks`),
  carries a deck at `wallHeight` (2) and is tall (it stops sight lines and
  takes corpse ramps against its faces, like a wall stair). HP
  `pieceHp.walkwaystairs` 90, combustible, charge resistance 1.3, Repair All
  tier 3. It is a solid deck piece, so it always supports adjacent span
  walkways and anchors spans. `foundationTiles` returns its tile.
- **One entrance.** The stair edge uses `stairEntry` with a `timber` flag:
  walkable ground, or a deck exactly one level lower, and never ground covered
  by a deck (another walkway or a span). So a stair at a walkway's end or side
  opens onto open ground, never into the space under the next deck. Both
  factions climb it in `stairClimbSeconds` (1.2 s). `setStairDir`, R,
  `bestStairDir`, `stairAccess` (connected / isolated / blocked), previews and
  amber cut-off arrows behave as for wall stairs.
- **Loss.** When it is destroyed, units on it fall to the ground beneath with
  `fallDamage` (10), as from a walkway, and are never moved elsewhere. The
  tile becomes open ground. Non-pillar walkway neighbours it alone held up
  collapse (§16.24).
- **Rendering.** A timber flight inside the tile: a landing at deck level away
  from the entrance, treads down to the entrance edge, side stringers,
  corner posts and the entrance arrow. Neighbouring walkway planks run to the
  tile edge and meet the landing. The Stairs tool ghost on a walkway draws the
  same flight.
- Saves: no format change. `walkwaystairs` needs a valid `dir`, and may carry
  the walkway's `pillar` flag.

### 16.26 Corpse ramps onto walkways (2026-12-20)

A heap on the open ground beneath an intact walkway reaches its deck. When
`pileHeight` of the walkway's own tile is at least the threshold for its deck
height (`rampAt` 14 at height 2, `rampAtHigh` above), the graph gets a timed
`ramp` edge (`climbSeconds`, both ways) from that ground tile to the deck
above it, and `ramps` lists `{ground: tile, wall: tile}`. No pillar or wall is
needed. Bridges and drawbridges never get one (spans keep §16.6/§16.7).

- Corpses gather, spread, fill trenches, burn, are stripped by blasts and are
  recovered exactly as before. A body that lifts any walkway tile in or beside
  its destination tile over the threshold bumps `rampRevision`, so navigation
  updates at once. Fewer bodies, or the walkway's loss, removes the edge on
  the next rebuild, and a climb onto a lost deck is cancelled (§16.24).
- The ground stays walkable. A ramp does not damage the walkway, and wear
  stays the §16.24 rule. Zombies on the deck then follow the ordinary deck,
  stair, span and keep-join rules.
- Feedback: `pileProgress` of a walkway tile is its own heap over its
  threshold. The renderer pulses the heap beneath a walkway (amber near,
  red climbable), and the alert says "<sector> walkway: corpse ramp (nearly)
  climbable".

### 16.27 Walkway connectors (2026-12-20)

Walkways take part in every elevated connector, through the existing tools.

- **Flying bridges and drawbridges.** An anchor is any intact deck-carrying
  piece that is not itself a span, walkways included (`anchorAt`,
  `collapseUnsupported`). Span limits, equal heights (drawbridge) or a
  one-level difference with a paid landing (bridge), cost and repair rules are
  unchanged. So spans join walkway to walkway, walkway to wall or high wall,
  and walkway to house roof. The keep roof is still never an anchor; walkways
  reach it through keep-join. Losing a walkway anchor drops the span. A walkway
  that collapses because it lost its support drops any span anchored on it in
  the same collapse: `collapseUnsupported` repeats until nothing more falls.
  Demolition keeps protecting a span's anchors.
- **Scuttle connector.** The adaptive tool also converts an intact walkway
  tile into a standard connector, in place, for `prices.connector −
  prices.walkway`. The result is ordinary solid masonry at height 2: its
  `pillar` flag is dropped and detonation leaves the §16.21 rubble plug. High
  connectors still need a high wall.
- **Stairs.** Wall stairs and high stairs facing a walkway work as before. A
  high stair facing a walkway climbs from height 2 to 3 through `stairEntry`'s
  "deck one level lower". Walkway stairs are §16.25.
- Zombies reaching a walkway by a ramp or stair use the same span, gate and
  connector edges as on walls.

### 16.28 Rubble terrain (2026-12-20)

Rubble is persistent, traversable ground terrain, stored separately from
destroyed structures as `z.rubble`: one 0 (cleared) or 1 (rubble) per map tile.
`terrain.js` accepts map dimensions rather than fixing them at 64×64. Cosmetic
variants derive deterministically from terrain seed and tile index and are not
saved. All terrain balance values live under `CONFIG.zombie`.

- **Generation.** A seeded New campaign generates rubble from
  `settlementSeed` with its own salt, without advancing `state.rng`. Rubble
  covers open ground outside a ragged starting disc of radius 12 from the keep
  centre, with deterministic edge noise ±1.5. Every entry has a two-tile clear
  margin; rock, forest, the keep footprint and door remain unchanged and free
  of rubble. Scattered deterministic clear patches cover about 10% of the outer
  area. The starting House and 4×4 Farm are placed in the cleared area. Bare
  `createZombieState()` mechanics layouts remain rubble-free.
- **Movement and routes.** Every ground zombie, soldier and civilian moves at
  `rubbleSpeed` (0.65) times normal speed while on rubble. Deck movement is
  unchanged. A walkway leaves the rubble beneath it intact, so ground units
  beneath it still slow down. Hostile route/keep-reach searches, the horde
  flow field and friendly ground routes charge a ground step onto rubble at
  `1/rubbleSpeed`, preferring cleared ground. Logistics access remains a count
  of steps with its existing 8/16-step tiers. Clearing or toggling rubble
  increments its revision and invalidates navigation and route caches;
  movement reads terrain in O(1), without a new full-map tick scan.
- **Construction.** Shared placement validation refuses wall, high wall,
  gate, high gate, half wall, ditch, connector, high
  connector, house, farm and granary when any footprint tile is rubble:
  `Rubble: clear it first`. Gate upgrades and wall-to-high-wall conversion
  follow the same rule. Standalone roof stairs (§16.32), walkways, walkway stairs, charges, bridges and
  drawbridges may stand over rubble and never clear it. Line previews report
  each blocked tile through the existing per-tile preview result.
- **Walkway to steel wall.** `place('wall',x,y)` converts an intact walkway
  in place for `prices.wall − prices.walkway` (4). It preserves id, HP
  fraction and investment ledger and uses ordinary transaction undo/redo.
  Any rubble in its foundation refuses the conversion with
  `Clear the rubble beneath first`. The resulting solid deck supports
  neighbouring walkways by the existing support rule. Steel Wall line drags
  convert each eligible walkway tile.
- **Save v8.** Saves contain a compact rubble field and terrain seed;
  malformed fields are rejected. V1–v7 saves generate rubble from their saved
  terrain/settlement seed (or the saved encounter seed for older campaigns),
  then clear the starting disc and every tile within
  one tile (Chebyshev) of every existing structure. Existing 2×2 farms keep
  their footprint. V7 bare layouts without a settlement seed remain rubble-free.
  Original v7 campaigns never stored that seed; their zero-investment starter
  buildings identify them for migration using the saved encounter seed.
- **Debug and scope.** Sandbox `toggleRubble`, `clearRubbleRect` and
  `rubbleInfo` change or inspect terrain instantly without paying salvage.
  Clearing helpers credit no salvage; their caller owns any future payout.
  Civilian clearance pays `rubbleSalvage` (2 per tile), as specified in §16.29.
- **Presentation.** Low ruined masonry, brick piles, collapsed corners and
  urban debris use the four deterministic `rubbleVariant(state,tile)` variants
  in a muted ground palette. Terrain and discovered 3×3 salvage landmarks are
  cached offscreen; rubble revision or terrain seed changes rebuild the terrain
  layer. Discovery refreshes cached site art. Units, corpses, ditches and
  construction ghosts remain readable above rubble; cleared tiles return to
  ordinary ground. Farm rows span their complete 4×4 footprint with an edge
  fence/path and per-tile crop damage and fire; legacy 2×2 farms retain their art.
  Refused construction ghosts and the cursor chip show the simulation's rubble
  reason, including each blocked tile of a line. Walkways preview normally over
  rubble. Steel Wall conversion previews show the price difference or
  `Clear the rubble beneath first`. Construction tool hints explain cleared
  foundations and the walkway exception.

### 16.29 Civilian work, rubble clearance and salvage sites (2026-12-20)

**Superseded for siege-time work by §16.34.** Preparation runs as described in
§16.31; the evacuation and aftermath rules in §16.34 replace the siege-time
work, retreat, resumption and carrier handling described below.

`work.js` implements civilian work as pure simulation. Preparation and the
headless aftermath shift advance work; siege evacuation supersedes work. All
work and site tuning lives in `CONFIG.zombie.work` and `CONFIG.zombie.sites`.

The Economy tab offers **Clear Rubble [Q]** and **Cancel Clearance [Shift+Q]**.
A click selects one tile, a drag follows construction's line gesture, and
Shift+drag includes the whole rectangle. Alt/right-drag with the clearance
tool also cancels. Live previews skip clear ground and site footprints and
show a `Clear 23 tiles` count chip. Designated tiles show hatched outlines;
progress bars distinguish active work from queued tiles. The clearance crew
stepper shows current/target workers and designation
count. Each discovered salvage site has a name, reserve, status and target
stepper in Economy and its map-click inspector. Increases respect civilian
availability and site slots, with a refusal reason when unavailable.
Site badges show workers/slots, remaining reserve and work or evacuation status.
Worker figures and commute overlays show travel, tools and carried loads;
deck workers draw above decks. Preparation readiness warns about unstaffed
designations and staffed unreachable sites.

#### Clearance designations
`z.clearance` maps tile indices to progress from 0 to 1. Preparation-only
`previewClearance({mode:'tile'|'line'|'rect',from:{x,y},to:{x,y}})` returns
`{tiles:[tileIndex,...],skipped:n}`. It accepts only rubble outside salvage
sites and stair structures; placing a standalone stair cancels an existing
designation on its tile. Line gestures use construction's horizontal-then-vertical tile rule,
and rectangles include both corners. `designateClearance` adds those tiles
for free, retaining existing progress. `cancelClearance` removes them and
discards their progress. These changes are outside construction undo.
Undesignated rubble never clears automatically.

A clearance worker chooses the nearest reachable, unclaimed designation by
friendly route cost. It works from the tile itself or a cardinal neighbour;
progress only advances after arrival, at `dt / clearSeconds` (6 seconds per
tile). Completion clears the rubble, removes the designation and adds
`rubbleSalvage` (2) to the worker's carried load exactly once. Clear ground
cannot be designated again. With a full load (15), insufficient room for the
next whole-tile payment, or no designations left, the worker delivers before
returning to work.

#### Salvage sites and crews
`z.sites` contains `{id,variant,x,y,w:3,h:3,slots,reserve,discovered,target}`.
The cosmetic variants are `scrapyard`, `depot`, `factory` and `warehouse`.
Sites generate deterministically from the terrain seed without advancing
battle RNG. One near site's nearest tile centre lies 13–16 tiles from the
keep centre; five far sites are spread around the 20–28-tile annulus.
Placement avoids rocks, forest, entries and their clear margins, the keep,
existing structures and other sites. Feature, structure and site separation
includes a one-tile margin. Sites force their footprint to rubble, cannot be
designated or cleared, and allow walkways to cross them. Bare
`createZombieState()` layouts have no sites.

The near site starts discovered, with reserve 400 and target 2. Far sites
start undiscovered, with reserve 800 and target 0. Each has 4 worker slots.
`discoverSite(id)` marks a site discovered; discovery itself leaves its target
unchanged. Fog will call this in a later slice. Salvage workers occupy distinct
reachable ground work spots inside the footprint or on its cardinal perimeter.
They gather one salvage every `gatherSeconds` (1), decrementing reserve into
their load, then carry a full load or an exhausted site's remaining load to
the nearest reachable drop-off. An exhausted site releases its workers to idle.

Farms retain first priority and their existing targets. Then up to
`z.clearCrew` (default 2) work clearance while designations exist; discovered,
nonempty sites fill their targets next, capped at slots, and remaining people
are idle. Valid existing assignments are retained within those priorities.
Reassignment uses the existing assignment events plus designation and target
changes. Preparation-only `setClearCrew(n)` accepts 0 through the living
civilian count; `setSiteTarget(id,n)` accepts 0 through that discovered site's
slots. `workerCounts()` includes clearance and per-site counts.

#### Travel, delivery and danger
Work crews reuse soldiers' `route()` and friendly graph: ground, decks,
walkways, walkway stairs, wall stairs and the keep roof. Routes are cached;
navigation revision or job changes trigger rerouting. Ground movement uses
the rubble speed factor; deck movement stays normal. Drop-offs are an explicit
list of graph nodes, currently the keep door's ground tile and roof nodes,
rather than an assumed radius around the original keep. Delivery immediately
credits `state.salvage` and the siege's delivery tally.

During siege all civilians evacuate (§16.34). Contact uses the existing
`contactRadius`/`contactSeconds` death rule; a dead carrier's load is lost.

#### Aftermath, results, saves and debug
On a victory, Continue runs the work step from survivors' current positions
without zombies for `aftermathSeconds` (120) at `aftermathDt` (1/15 s).
Carriers travel to deliver their loads. Real travel costs output.
`z.aftermathWorked` records the siege index so this shift
cannot repeat after reload or retry. Defeat retry restores the preparation
snapshot, losing the failed siege's work. Corpse recovery still pays zero;
killing zombies still pays zero; the 300 victory reward remains.

Results add `salvageDelivered` and `rubbleCleared` for the siege plus aftermath,
and `aftermathSalvage` and `aftermathCleared` for the shift alone. The results
screen shows Salvage delivered, Rubble cleared (tiles), Victory reward and
Total earned; Remains cleared is information, without a corpse recovery income
row. It explains that the aftermath shift runs on Continue. After Continue
returns its shift totals, the next preparation opens with an aftermath toast
reporting delivered salvage and cleared tiles.

Save format stays v8 with optional additions for `clearance` progress,
`clearCrew`, all site fields, civilian jobs/site ids and `aftermathWorked`.
Saves remain preparation-only and omit carried loads and in-siege positions.
Older saves default to no designations and clearance crew 2. Seeded older
campaigns gain deterministic sites alongside terrain migration; existing v8
terrain is retained when adding missing sites.

Debug `instantClearDesignated()` clears designated rubble immediately and
pays each successful tile's `rubbleSalvage`; `revealSites()` discovers all
sites. `addCivilians(n)` respects only the debug housing limit. `workInfo()`
returns per-worker `{id,job,target,state,load}`, with state `walking`,
`working`, `carrying`, `retreating` or `sheltered`, plus designation progress.
The debug drawer exposes Reveal sites, Instant clear designated, Add salvage
and Add civilians. Its terrain inspector follows the hovered tile and shows
rubble, movement speed factor, designation progress, visibility and fog
sources; its worker list displays `workInfo()`.

### 16.30 Fog of war (2026-12-20)

During siege, civilian fog sources follow mandatory evacuation (§16.34).

Fog is a presentation and discovery model; it does not change movement,
targeting, flow fields, alarms or conditional orders. Each map tile is
unexplored (0), explored but not visible (1), or visible (2). Explored memory
persists in saves; current visibility is derived from sources. Queries include
`visibility(state,x,y)`, `isVisiblePoint(state,x,y)`, `zombieVisible`,
`visibleZombies` and `seenHeapMass` for the renderer and interface. Zombie
zone counts use visible zombies, while simulation sensors use the true state.

Sources stamp Euclidean circles against tile centres without line-of-sight
occlusion: the keep centre has radius 14, each living unsheltered civilian 3,
each deployed ground soldier 8, and each deployed sniper 12. Units standing
on a deck gain radius 3. Reserve soldiers, sheltered civilians, walls and
walkways are not sources. During siege, sources are evaluated every 0.25
seconds of simulation time; preparation changes that move sources and loading
refresh them immediately. The implementation skips restamping when source
tiles and radii are unchanged. A revision changes when visible or explored
tiles change so the renderer can cache its fog layer.
Remembered heap masses still refresh at each evaluation when source stamps do
not change.

Visible tiles become explored, and a salvage site is discovered permanently
when any footprint tile is visible. Discovery retains the site's existing
target. Visible tiles update their remembered corpse mass; outside vision the
last observed mass remains available to the renderer. New campaigns begin with
the keep's circle visible and explored. Saves without fog data also explore
tiles within two tiles of existing structures.
Save v8 stores explored memory as an optional compact string; heap memory is
derived again on load, when preparation has no corpses.

Debug `setFog(on)` controls a display-only fog override; disabling fog makes
visibility queries return visible everywhere without changing explored memory
or permanently discovering sites.
`revealMap()` explores all tiles and discovers all sites, and `fogInfo(x,y)`
reports the tile state and contributing sources. The debug drawer exposes
Fog on/off and Reveal map. The canvas publishes its rendered fog-enabled flag
for functional verification.

**Presentation.** A map-sized offscreen fog canvas stores one alpha per tile
and rebuilds only when the fog revision changes. One smoothed, scaled draw per
frame darkens unexplored terrain and rubble and gives explored ground a muted
veil; visible tiles retain their ordinary appearance. Undiscovered sites stay
absent. Zombies, health bars, flames, impacts, blood, hover/selection marks and
targeting lines to hidden enemies are filtered by visibility. Flying shots
stop drawing when they enter hidden tiles. Hidden heaps use `seenHeapMass`
memory instead of live corpse mass. DOM counts, zone readouts, debug zombie
picking and live enemy edge indicators use `visibleZombies`; announced entry
markers remain briefing information. Fog never changes simulation sensors.

### 16.31 Active preparation, tactical pause, deployment and civilian control (2026-12-20)

Siege-time civilian orders and work are superseded by §16.34.

**Supersedes** the static preparation of §16.29 and the "preparation changes
refresh fog immediately" rule of §16.30.

**Countdown.** Preparation is a running simulation with a visible countdown of
`prep.seconds` (120 s, `src/config.js`). When it reaches zero the siege starts
by itself; Start Siege runs every remaining preparation tick, ignoring pause and
speed, then starts the siege without advancing combat. The work is processed in
frames with input blocked and a finishing indicator; its toast reports tracked
work and soldiers reaching their posts. If no ground route reaches the
keep at zero, the preparation simulation holds (nothing moves, the HUD says
"Waiting · <reason>") until the route is opened, then starts. Undeployed
reserves at an automatic start stay in the keep, as when the player confirms
the reserve dialog. No zombies exist in preparation. Speed 1×/2×/4× applies to
preparation as to battle; speed 0 is not a preparation state. The 120 s
aftermath shift (§16.29) is unchanged.

**What runs.** Each preparation tick (`stepPreparation`) steps gates, soldiers
walking to their posts, civilian work (`stepWork` without threats), re-staffing
when a job ends, fog, and the countdown. Farm yield stays the abstract harvest
at Continue; farmers stand in their fields.

**Tactical pause** (*superseded by §16.33: only `manual`, `menu` and
`dialog` remain*). Preparation holds while any pause reason stands. Reasons
are independent: `manual` (Pause button or P) and automatic ones the interface
reasserts every frame — `menu`, `dialog`, `construction` (any build tool or
Replant), `demolition`, `repair`, `clearance`, `deployment` (reserves
selected), `soldiers` (soldiers selected, Move/Fallback/command picks),
`civilian` (a civilian selected or a civilian order pending), `economy` and
`garrison` (those side tabs open and expanded), and `inspection` (a structure,
site or resource popover selected). The Build tab with no tool, camera
movement and hovering never pause. The HUD shows the countdown and the reason
("Paused" for a manual pause, which outranks automatic labels). Every command
remains available while paused; several placements can be made without
resuming. Paused time is dropped, never caught up: the frame loop gives
preparation one tick per accumulator step and the accumulator is capped as in
battle. Pause reasons are not saved.

**Physical deployment.** In preparation, Post, group posting and deployment
record the destination at once and plan a route through the friendly graph
from the soldier's current node (reserves start at the keep door). Soldiers
walk there only while time runs, replan when construction changes the graph,
and keep walking into the siege. A destination with no route is refused (as
before); a route cut later leaves the soldier waiting until it reopens. A
loaded save keeps each soldier's position and post and replans the walk.
Headless test fixtures may call `setInstantDeployment(state)`, which the game
never sets.

**Fog in running time only.** Fog is evaluated only by running simulation
(preparation unpaused, siege, aftermath). Orders, construction, demolition and
loading never reveal: a load restores explored memory exactly, and tiles that
would only become visible from new positions wait for the next running
evaluation. Discovery stays permanent. Clearance and civilian site orders
require explored tiles and discovered sites.

**Civilians.** Every living civilian has a body in preparation (at its home
shelter, farm or work). Clicking a civilian (after soldiers, so a crowd never
steals a soldier click) selects it and opens a panel: name, health (contact
exposure), occupation, task, status, destination, carried/capacity and
whether it is under a manual order, with a highlight ring and its walking
path. Orders (`orderCivilian`): **Move** to a reachable tile (holds there),
**Clear rubble** at an explored tile (designated if needed; pins the civilian
to the clearance crew and that tile first), **Gather at site** (a discovered
site with reserve and a free slot; pins it to that site), **Return to shelter**
and **Resume auto**. Manual orders persist in saves; automatic staffing works
around pinned civilians. Redirecting never drops or duplicates carried
salvage; a carrier delivers before a new job. During siege orders are refused
and stored orders resume after victory. Unreachable targets mark the civilian blocked and are
reported in the panel.

**Clearance gesture.** Clear Rubble and Cancel Clearance: click one tile, plain
drag a rectangle, Shift+drag a wall-rule line. The live label shows the tile
count, new tiles and their salvage yield (2 per tile). Unexplored, cleared and
site tiles are excluded. Designation never adds workers; work order, 6 s per
tile, carrying and delivery are as in §16.29.

**Rubble-assisted corpse ramps.** A corpse pile on a rubble tile gains
`rubbleRampHeight` (5) effective height, so 9 bodies on rubble ramp a standard
wall or walkway (14 on clear ground) and 17 a high wall (22). It applies to
wall ramps, walkway ramps and salvage-building roofs. Rubble alone never ramps,
is never corpse mass, and does not spread to neighbours (the 0.5 neighbour
spread uses bodies only). Clearing rubble removes the bonus; burning removes
corpses but not rubble. Bridge spans stay immune. Rubble changes beside a pile
bump the ramp revision so navigation rebuilds. Save v9.

**Debug.** Sandbox: `debugPrepTime(seconds)`, `rampInfo(x,y)` (bodies,
rubble bonus, threshold), `debugPile(x,y,mass)`, `roofAccess(siteId)` and
`fogAt(x,y)`; `pauseState`, `civilians` and `civilianInfo` are read-only.

### 16.32 Elevated salvage buildings (2026-12-20)

Every non-scrapyard salvage site is a 3×3 building on its footprint
(`type:'salvagebuilding'`, grouped by `building`, `site` and `variant`):

| Variant | Roof | HP | Repair tile cost |
| --- | --- | --- | --- |
| Scrapyard | open yard, no building | — | — |
| Depot | standard (deck 2) | 420 | 8 |
| Warehouse | standard (deck 2) | 480 | 8 |
| Factory | high (deck 3) | 640 | 12 |
| Office | high (deck 3) | 560 | 12 |

New campaigns draw variants from scrapyard, depot, factory, warehouse and
office (seeded; existing campaigns keep their sites). Buildings block ground
movement; their roofs are decks that join adjacent walls, walkways and decks
of the same height and take stairs, bridges and corpse ramps like walls, so
soldiers and civilians reach them through the ordinary elevated graph and
riflemen fight from them with the usual deck vision and range bonus. Zombies
reach a roof only by a ramp or a compromised connected structure. A building
loses HP like a house: at zero it collapses, its roof deck goes, occupants
drop to the ground and navigation rebuilds. A collapsed building stays a work
site. Buildings are free (their ledger is zero), repairable at their tile cost,
and cannot be demolished. Salvage reserve, slots, work spots (ground tiles
around the footprint) and delivery are unchanged; depletion never removes the
building, so roofs stay useful positions. Undiscovered buildings are not
drawn. Clicking a building selects its site; the site panel shows roof height,
HP and whether the roof is reachable from the keep.

On an empty buildable tile outside a site footprint, Stairs or High Stairs may
be built at full catalog price against a standing salvage roof of matching
height, on rubble or cleared ground. The entrance faces away from the roof and
must be walkable ground. The stair retains any rubble beneath it, joins the roof
through ordinary deck edges, and is otherwise a normal stair. Existing stair
conversions retain their rules and prices; other empty tiles are refused.

Save v9 stores the pieces. Loading a v1–v8 save raises a building on every
non-scrapyard site whose footprint is free of structures and soldiers; a
built-over site stays an open yard. Older saves start preparation with the
full countdown and no manual civilian orders.

### 16.33 Preparation gates and the manual-only preparation pause (2026-12-20)

**Supersedes** the automatic pause reasons of §16.31 and the preparation
gate rule that held automatic gates shut.

**Gates in preparation.** Running preparation uses the battle gate rules
(§16.13): automatic gates open for any friendly unit whose next step is the
passage — soldiers on routes and civilians on work paths (scavengers,
clearance crews, farmers, manual orders) — in either direction. A gate stays
open while a friendly unit stands in the passage or has it within its next
`gateApproachSteps` route steps, then waits `gateHoldSeconds` and closes over
`gateCloseSeconds`, so slow civilians on rubble are never shut out. Locked
gates stay out of the friendly graph; Hold Open stays open. A mode command on
an empty passage in preparation takes effect at once, even while paused; a
Locked or Automatic gate with someone in the passage closes with battle timing
once it clears. Gate state changes keep a civilian's in-progress timed step
when its new route takes the same step. Gate messages name friendly units, not
only soldiers; `obstructed` still reports `'soldier'` for the friendly side.

**Countdown and pause.** The countdown (`prep.seconds`, 120 s) runs
continuously. Building, demolishing, repairing, clearance, selecting or
ordering soldiers and civilians, deployment, inspection and the Economy and
Garrison tabs never pause. The only pause reasons are `manual` (the HUD
Pause/Resume button beside the countdown, or P) and two blocking overlays the
interface reasserts every frame: `menu` (the system menu) and `dialog` (the
start-siege reserve and personnel confirmations). Closing an overlay never
clears a manual pause. While any reason stands, every command remains
available and nothing time-based advances: countdown, movement, farming and
salvage, clearance progress, gate animation and fog. Paused time is dropped.
At zero the siege starts through `startSiege` (route validation and
"Waiting · <reason>" as in §16.31); Start Siege finishes the remaining real
preparation simulation before starting, even while paused.
`setAutoPause`/`setPauseReason` refuse the removed reasons. Saves are
unchanged (pause reasons were never saved).

### 16.34 Mandatory siege evacuation (2026-12-21)

At siege start every living civilian walks from their current position to their
house perimeter or the keep door over the friendly graph, retaining assignments,
orders, clearance progress and carried loads. Automatic gates open for them;
locked gates and damaged routes can block them until navigation changes. They
remain vulnerable until sheltered and stay sheltered throughout the siege.
Civilian orders are refused and no civilian work or delivery occurs in siege.
After victory survivors resume valid assignments and deliver carried loads from
their current positions. `civilianInfo` exposes evacuating, sheltered or blocked.

### 16.35 Military cap and keep upgrades (2026-12-21)

Living soldiers of every kind, deployed or in reserve, count against a military
cap determined solely by keep level. Civilian housing is separate (§16.18).
Existing soldiers above a cap remain; further recruitment is refused until
there is room. The unlock-all sandbox retains its generous military cap.

| Keep level | Requires Siege | Salvage | Military cap | Keep HP multiplier | Door HP multiplier | Visual height | Empty mounts |
|---|---:|---:|---:|---:|---:|---:|---:|
| 1 | 1 | 0 | 12 | 1 | 1 | 1 | 0 |
| 2 | 3 | 350 | 16 | 1.25 | 1.25 | 1 | 0 |
| 3 | 5 | 600 | 20 | 1.5 | 1.5 | 1.5 | 0 |
| 4 | 7 | 900 | 24 | 1.8 | 1.75 | 1.5 | 2 |
| 5 | 9 | 1300 | 30 | 2.2 | 2 | 1.5 | 4 |

Upgrades are built by the Builders crew over simulation time (§16.42). On
completion each increases current keep and door HP by exactly the increase in
their respective maximum HP, preserving damage, and clears the construction
undo/redo history.
Siege advancement alone does not upgrade the keep. Height and emplacements
are visual only: footprint, hit areas, roof capacity, stair, keep joins and
all navigation remain unchanged. Emplacements have no weapons yet.

Save version 10 records the level; older saves migrate to level 1 without
repairing damage. The preparation restart snapshot preserves the purchased level
and salvage. The API exposes `keepUpgradeQuote()` and `upgradeKeep()`.

### 16.36 Condition and productivity (2026-12-21)

A standing house below `condition.houseHalfBelow` (0.5) of maximum HP provides
`floor(supportedHousing / 2)` civilian places. Exactly 50% HP retains full
supported capacity; a destroyed house provides none. Housing totals,
recruitment and automatic home assignment use the same capacity. Existing
civilians are not killed or evicted from the settlement when capacity falls.

Salvage buildings multiply gathering time by
`1 / (condition.gatherFloor + (1 - condition.gatherFloor) * hp / maxHp)`.
With `gatherFloor:0.5`, full HP gives normal speed, half HP gives 75% speed,
and a collapsed building remains a work site at 50% speed. Open scrapyards
and legacy sites without a building retain normal gathering speed. Farms
retain their existing mean-crop yield multiplier. Existing preparation
Repair and Repair All restore damaged buildings and below-full farm crop
through their existing costs and paths. Fractional salvage reserves can be
gathered and carried without reducing reserve below zero.

### 16.37 Human scent and investigation (2026-12-21)

`scent.js` maintains a pure sparse grid of 2-by-2-tile cells. A deterministic
accumulator processes each 0.5 simulation seconds. Every living unsheltered
civilian deposits 1.0 scent/second while working or farming, otherwise 0.3,
at its own cell. Each sheltered civilian deposits 0.5/second at its house's
cell or the keep door's cell. Soldiers deposit none. Each step adds deposits,
clamps cells to 100, multiplies by `0.5^(0.5/150)`, then drops values below
0.5. This ordering is deliberate: a lone worker's 0.5 deposit decays below
the retention floor immediately; isolated walking and shelter deposits also
vanish unless enough scent shares the cell.

Scent runs during active preparation (including Finish Preparation), siege
and the aftermath shift, and freezes while paused. It never reveals fog.
Simulation helpers are `scentAt(state,x,y)`, `assetScent(state,asset)` (the
maximum across footprint cells), and `scentLevel(value)`: null below 10,
Low at 10, Moderate at 30, High at 60 and Very High at 85. UI scent feedback
requires explored tiles and omits the level when it is null.

A living, non-neutralised ground zombie that is not climbing and has no
aggro target may investigate farms, houses, salvage buildings or scrapyards;
the keep is excluded. Evaluations are staggered by zombie ID and occur at
most once per second. Among assets with scent at least 30 within 10 tiles,
choose the greatest scent/distance, measured to the footprint. Skip that
zombie's exhausted assets and assets with six investigators. At most
`floor(0.2 * livingZombies)` may investigate simultaneously. Scented assets
are cached per scent revision, with structure changes invalidating the cache;
there is no per-zombie full-map scan.

Commitment performs one graph search to reachable ground inside or cardinally
adjacent to the footprint through normal zombie navigation. Unreachable
assets become exhausted for that zombie without retries. Investigators walk
the route, dwell for at most eight seconds and spend at most 25 seconds in
total. They do not switch scents while committed. A live target in aggro
range interrupts immediately. On completion or timeout, mark the asset
exhausted, halve its footprint scent and resume the ordinary flow field.
Combat interruptions mark it exhausted without consuming scent.

Investigative damage shares one per-asset budget across every investigator
in a siege, recorded as `zombie.investigation = {siege,spent,log}` and reset
at siege start:

| Asset | Per-siege budget | Damage per investigator per second |
|---|---:|---:|
| Farm | 40% of full footprint crop | 0.02 mean crop |
| House | 25% of maximum HP | 4 HP |
| Factory, office, depot, warehouse | 15% of maximum HP | 6 HP |
| Scrapyard | 10% of starting reserve | 2 reserve |

Investigation cannot lower farm crop below 0.1, building HP below 10% of
maximum HP, or scrapyard reserve below 10% of its original starting reserve,
including across repeated sieges. Farm damage is distributed over pieces
still above the floor; already lower pieces are never repaired. It never
sets destroyed. Ordinary trampling, combat, fire and other destruction paths
keep their existing rules. Generated sites persist their original
`startingReserve`; legacy sites missing it capture current reserve at their
first investigation under these rules. DPS defaults are unchanged.

Save version 11 stores scent cells, the fixed-step remainder and investigation
budgets/log. Civilian preparation positions, routes, work progress and carried
loads also resume, so reloading cannot relocate scent sources to their homes.
Version 10 and older load with empty scent and budgets.
Preparation restart and the siege retry snapshot restore the matching scent
and remainder, preventing extra accumulation through restart or save/load.
Saves remain preparation-only; no mid-siege save format is introduced.
Victory results expose `investigation:[{kind,building,damageFraction}]`
separately from ordinary combat defence damage. The read-only
`investigationStatus()` API exposes each living zombie's commitment,
exhausted assets and next evaluation, plus the siege budget ledger, for the
acceptance harness. Farm, house, salvage building and scrapyard inspectors
show condition, productivity, existing repair quotes, qualitative recent
human activity and any investigative damage this siege in a few short lines.
The victory report lists investigative damage separately from combat losses
and counts facilities needing repair. Passive warnings occur at most once per
kind per siege for a recruit refused at capacity, an explored exposed workplace
with High or Very High scent at siege start, and investigation-damaged farms
or factories in the aftermath. Feedback never reveals unexplored tiles.

### 16.38 Fertile land (2026-12-21)

New campaigns generate three irregular fertile patches from the terrain seed
using a separate deterministic generator. Patch radii are 6–9 tiles and their
centres are 10–22 tiles from the keep edge. Fertility avoids the keep, salvage
site footprints and map entries. Bare test layouts, the debug sandbox and
campaigns loaded from older saves have no fertile land. The compact fertile
grid is saved with the campaign.

A farm whose footprint is at least half fertile receives a 50% yield bonus,
applied after crop, workers and access factors and before flooring. Projection
identifies qualifying farms. Explored fertile ground has a subtle green soil
tint and sparse sprouts, below rubble and the existing visibility veil; it is
never shown on unexplored ground. The farm placement ghost identifies the
bonus only when its qualifying footprint is explored.

### 16.39 Continuous campaign (2026-12-22)

Zombie Siege no longer alternates preparation, siege and aftermath. It runs
one live phase (plus title and defeat), and every activity runs in one tick:
work, farming, salvage, clearance, deliveries, construction, recruitment,
movement, fog and scent. Pause and speed stay.

- **Major hordes.** The first horde comes 300 s into the campaign. After each
  horde is defeated, the countdown restarts at 300 s. It does not run while a
  horde is active. A horde arrives when the countdown ends however completely
  the keep is walled in (§16.43); ground readiness is advisory only. Horde content is
  the authored encounter list by index. A horde is defeated when every
  horde-tagged zombie is dead or neutralised; ambient zombies never block it.
  Defeat applies rewards and unlocks once, pays the harvest, clears corpses,
  rehangs keep doors, re-arms charges, resupplies ammunition and writes the
  checkpoint. The siege number used by keep-level gates is the number of hordes
  defeated plus 1.
- **Ambient threats.** None before 180 s. Wanderers come 1–2 at a time about
  every 40 s, with at most 4 + 2 × hordes defeated alive. Roaming groups come
  every 150–240 s, with 4 + 2 × hordes defeated zombies (at most 20), never
  within 60 s of a horde. They spawn at map-edge tiles outside current vision
  and at least 20 tiles from any structure. From horde index 4, roaming groups
  may include runners.
- **Repairs and upgrades.** Repairs are instant, but they are blocked for a
  structure damaged in the last 5 s or with a zombie within 3 tiles. A keep
  upgrade is blocked if the keep took damage in the last 10 s.
- **Alarm.** The A key or the HUD button sounds the evacuation; civilians head
  to the keep, the only refuge. While it sounds, civilians cannot be ordered.
  The HUD counts sheltered, still evacuating and cut-off civilians. Self-
  preservation: a worker retreats when a visible zombie is within 6 tiles, and
  resumes after 8 s with no zombie within 9 tiles of the workplace.
- **Reports and checkpoints.** The horde report is a non-modal card. The
  checkpoint holds the whole state and is written at campaign start and after
  each horde. Defeat offers only "Restart from checkpoint", and the button
  names the checkpoint. Saves are skipped while a horde is active.
- Save v13. Older saves (always saved in preparation) load live, with the
  horde countdown set to the remaining preparation time.

### 16.40 Worker construction (2026-12-22)

Every new placement, upgrade and conversion becomes a **blueprint**.
Demolition and repairs stay instant. A blueprint is walkable and not solid. It
gives no elevation, firing position or blocking, and it reserves its footprint.

- Salvage is paid at placement. Cancelling refunds cost × (1 − 0.25 × progress).
  Undo of a new plan requires zero progress and returns the full cost.
  Completed structures refund 75% × their health fraction when demolished.
- Every in-place conversion available on a completed piece also works on
  its blueprint, including a pending upgrade. The tool and result unlock
  are the same. The preview gives the resulting type and catalog price
  difference. The plan keeps its ID, priority, builders and original
  replacements. Its cost increases by the difference and its duration
  becomes the result's build time. Progress is the old seconds worked
  divided by the new duration, capped strictly below 1.
- A conversion is one undoable gesture until further work begins. Undo
  restores the previous plan, progress and salvage. Redo reapplies the
  change. Both include any dependent span cancellation.
- Placement checks use planned pieces for gate sides, stair entrances,
  walkway joins and span anchors. Movement, routing, combat, sight, fog
  and collapse use completed pieces only.
- Only bridges and drawbridges depend on other plans. A span lists its
  unfinished non-span anchors in `waitingFor` and stays at zero progress
  until both are complete. A compatible conversion keeps the span. A lost
  or incompatible support cancels it with a full refund and a message.
  Version 13 saves accept the optional dependency list and validate its
  entries against the same save.
- The **Builders** crew (Economy stepper, default 3) works high-priority
  blueprints first, then the oldest. With no blueprints, builders clear rubble.
  Workers per site: min(4, footprint tiles + 1). With n workers the build rate
  is n^0.8. Build times are in `CONFIG.zombie.construction.buildSeconds`.
- Builders retreat from zombies like other workers. Completion waits until
  everyone has left the footprint. An upgrade whose original structure is
  demolished first is void and refunded in full.
- Statuses: Waiting for supports, Waiting for builders, Building (n), Interrupted by danger, Waiting
  for safe access, Waiting for footprint clearance, Complete. On the map a
  blueprint is a dashed footprint with a progress bar: amber when stalled,
  bright when high priority.
- The debug sandbox and test fixtures can place structures instantly.

### 16.41 Urban wasteland (2026-12-22)

New campaigns generate a ruined city (`mapStyle: 'urban'`). Older saves and
`mapStyle: 'classic'` keep the classic rubble field, which is byte-identical.

- Streets run every 12 tiles at a seeded offset and are 4 tiles wide: a
  sidewalk, two lanes and a sidewalk, with junctions and crosswalks. City
  blocks are 80% rubble, except seeded open lots (30% of blocks) that can be
  farmed. Roads carry 7% debris. The keep, entries and salvage sites stay
  clear. Clearing rubble reveals the road beneath.
- Movement stays binary: rubble is slow (65%), and everything else is full
  speed. There is no separate obstructed-street tier.
- **Wrecks** lie along lanes: car (1 tile, 5 scrap), van (1, 6), truck (2, 7),
  bus (3, 8) and container (2, 9) scrap per tile. A wreck tile is a rubble
  tile. Clearing it pays the wreck scrap instead of rubble scrap and removes
  the wreck.
- Decorative props (street lights, hydrants, signs and similar) are render
  only. They come from the seed, have no collision and disappear with their
  rubble. Roads, wrecks and props are drawn into the cached terrain layer.
- The road layer and wrecks are saved in v13 and strictly validated.

### 16.42 Keep-level technology and worker-built keep upgrades (2026-12-23)

Technology follows the **completed** keep level. Keep upgrades need only the
previous level, the scrap, an assigned builder crew and the construction time;
there is **no siege requirement** (resource-based keep, DESIGN_DECISIONS
2026-12-23). A player at Siege 9 with a level-1 keep has level-1 technology;
a player at Siege 1 who builds keep level 3 has level-3 technology. Enemy
progression (horde size, zombie types, composition, countdown) follows the
siege number only and never reads the keep level.

| Keep level | Requires | Scrap | Build time (1 builder) | Military cap | New technology |
|---|---:|---:|---:|---:|---|
| 1 | start | 0 | — | 12 | Walls, gates, stairs, half walls, trenches, walkways (and walkway stairs), houses, farms, granaries, riflemen; every ordinary command |
| 2 | Level 1 | 350 | 30 s | 16 | High walls, high gates, high stairs (and raising walls and gates in place) |
| 3 | Level 2 | 600 | 45 s | 20 | Snipers, explosive charges, scuttle and high scuttle connectors, the Detonate action |
| 4 | Level 3 | 900 | 60 s | 24 | Flying bridges, drawbridges, flamethrowers, Raise/Lower Drawbridge actions, Fire conditions |
| 5 | Level 4 | 1300 | 90 s | 30 | No new technology yet: the largest garrison and strongest keep |

- **Commands** (stances, fallbacks, multiple fallbacks, fallback conditions,
  orders, zones and counts, target priority, alarms and custom alarms,
  emergency and compromised-sector conditions) are available from the start.
  Command slots still follow the siege (0, 1, 2, 2, 2, 3, 3, 4, 5, 5).
- **Enforcement** is in the simulation API (previews, placements, lines,
  spans, conversions, recruitment, orders). The reason names the level and
  the next step: `Locked: High Wall requires Keep Level 2 (upgrade the keep |
  reach Keep Level N−1 first | keep upgrade under construction)`. Existing structures and recruited specialists
  beyond the current level stay usable, repairable and refundable.
- **The upgrade** is a `kind: 'keep'` blueprint over the keep footprint
  (`startKeepUpgrade`). Scrap is paid at once. Builders work from the ground
  around the keep at the ordinary rate (n^0.8 for n workers, up to 4). The keep
  stays fully in use: HP, door, roof, refuge, stairs and navigation are
  unchanged until completion. Work pauses (progress kept) while the alarm
  sounds (`Paused by the alarm`), for `safety.keepUpgradeSeconds` after the
  keep is struck (`Keep under attack`), when zombies are near the site
  (`Interrupted by danger`), when no builder can reach it, and while the game
  is paused. Only one keep project can exist. Cancelling refunds
  cost × (1 − 0.25 × progress) once. On completion the level, caps and HP
  deltas apply and the new technology becomes available immediately.
- The quote refuses, in order: outside the live campaign, maximum level,
  a project already under way, the keep under attack, `Not enough salvage`,
  `No builders assigned (Economy tab)` (builder crew 0). A builder crew
  withdrawn after the start leaves the project `Waiting for builders`.
- The debug sandbox and instant fixtures complete the upgrade at once and
  skip the builder check.
- Notifications: once per siege (at the campaign start and after each horde
  is beaten), if the next upgrade is affordable and not under way, a toast says
  `Keep Level N upgrade affordable · select the keep · unlocks …`; finishing
  the upgrade names the new technology. The keep panel shows the next level's
  scrap, build time, `ready to build` or the salvage still needed, benefits
  and unlocks, and the progress of an upgrade under way. The Build palette shows
  locked tools disabled, with price, `Keep N` and the reason.
- Saves stay v13: the keep blueprint is validated strictly (next level only,
  one at most, footprint inside the keep).

### 16.43 Hordes against a sealed keep (2026-12-23)

A major horde starts when its countdown reaches zero, whether or not any open
ground route or gate reaches the keep. `readiness()` still reports entries
with no open route, as advice ("SEALED · HORDE WILL BREACH" on the entry
marker); it no longer holds the horde or the debug `callHordeNow` hook.
Zombies follow the existing flow field, which crosses intact walls and closed
gates at their breach cost, so they assault the barriers, batter gates, build
corpse ramps and re-route as structures fall. Nothing becomes passable and
nothing is teleported. Spawning never uses a solid tile: if the entry tile is
not walkable, the spawn widens along the edge (±4) and then steps up to three
tiles inward. Neutralisation is unchanged and applies only to zombies with no
movement, attack or breach objective at all.

### 16.44 Buried streets and reclaimed ground (urban v2, 2026-12-23)

New urban campaigns save `urbanVersion: 2`. Older urban saves keep their maps
and payouts exactly; classic maps are unchanged.

- **Cover.** Road tiles outside the starting lobe are rubble with probability
  `roadCover` (0.66) ± `roadCoverVariation` (0.3) from smooth seeded noise
  (5-tile cells), +0.18 beside a ruined block, −0.15 on junctions and
  crossings. About two thirds of street tiles are buried, irregularly.
- **Scrap.** Only `roadScrapShare` (5%) of road rubble pays rubble scrap; the
  rest pays 0. Measured over eight seeds, total map scrap moved from 6 704 to
  6 674 per map (rubble 2 030 → 1 891, wrecks 274 → 383, sites unchanged).
- **Wrecks.** Density 0.06 along lanes; 12% of junctions hold a crashed car or
  van. Condition (burned, overturned, half buried) and colour are render-only.
  Clearing a wreck still pays its wreck scrap instead of rubble scrap.
- **Surfaces** are derived, never saved: `surfaceAt` gives road, sidewalk,
  footprint (former building), lot or ground; `reclaimedDepth` gives the
  starting lobe. Cleared roads show cracked asphalt with broken markings,
  cleared footprints a cracked foundation slab. Inside the lobe the streets
  were dug up: soil and gravel with asphalt remnants near the edge. Farms,
  houses and granaries suppress road markings under them.
- **Props** (render-only, no collision): dead traffic lights at junction
  corners (standing, leaning or fallen), streetlights along sidewalks, barriers,
  benches, signs, hydrants, bins, fences, weeds. Tall poles show over rubble;
  small furniture hides under it. Everything is drawn into the cached terrain
  layer.
- Movement is unchanged: rubble is slow ground for both factions, cleared
  tiles are full speed, decks are unaffected, rubble still adds ramp height.


### 16.45 Direct civilian control (2026-12-23)

Selected civilians take orders from the next click on the map. Every order
goes through `orderCivilian`, so staffing, capacity, danger retreat, the
alarm and saves follow one set of rules.

- **Selection.** Click a civilian to select it; Shift-click adds or removes;
  a drag box with no soldier in it selects the civilians inside. Soldiers
  keep priority: a box with soldiers selects soldiers, and clicking a soldier
  while civilians are selected selects that soldier. Escape or right-click
  closes an open action menu first, then clears the selection.
- **The click** (left button or tap; right-click still only cancels, as
  everywhere in Zombie Siege) means, by what is under it
  (`civilianActions(ids,x,y,layer)`):

  | Target | Order |
  |---|---|
  | Keep | Take shelter; also Deliver salvage when a selected civilian carries some; also Help build when a keep upgrade is under way (several actions open a menu at the pointer) |
  | Unfinished blueprint | Help build (`{kind:'build',blueprint}`) |
  | Discovered site with salvage | Gather (`salvage`) |
  | Standing farm | Work this farm (`{kind:'farm',building}`) |
  | Explored rubble outside a site | Clear (designated if needed) |
  | Open ground, walkway or roof | Move and wait |
  | Anything else | Nothing: `⊘` and the reason (`No route there`, `Civilians cannot stand there`) |

  The hovered tile shows the action's glyph (👣 ⛏ 🔨 🌾 ⌂ 📦, `…` for a
  menu, `⊘` for none) and the status line names it; an issued order flashes
  a ring on its target.
- **Orders.** Move and shelter leave the civilian idle and remember the
  automatic job they interrupted (`order.resume`); Resume auto hands that job
  back. Clear, salvage, farm and build pin the job: automatic staffing works
  around them and counts them toward the workplace's places (farm:
  `workersPerFarm`; site: its slots; blueprint: min(4, tiles + 1), ordered
  builders first). Deliver carries the load to the keep now and keeps the
  order in hand. Wait here is a move to the tile the civilian stands on. A
  build order ends when its blueprint finishes or is cancelled and the
  civilian returns to automatic work; a farm or salvage order ends with its
  workplace. Repeated orders replace, never add: one civilian, one job.
- **Groups** (`orderCivilians`): moves spread over the nearest free tiles
  (Chebyshev rings up to 3), clearing over nearby rubble one tile each (up to
  2), workplaces fill to capacity; the result lists who was refused and why.
- **Safety.** Danger retreat, the resume delay and the alarm override every
  order and keep it; carried loads are kept. No orders while the alarm sounds.
- **Not civilian work: repairs.** Repairs stay the instant salvage purchase
  (Repair tool, Repair All) with their safety rules.
- **Saves** stay v13: `order` may be `farm` (job farm at that building) or
  `build` (job builder, the blueprint exists) and may carry `resume` on move
  and shelter. Finished orders are dropped when saving.

### 16.46 Keep garrison defence (2026-12-24; windows 2026-12-28)

Undeployed soldiers in `state.zombie.reserve` defend the keep from a limited
number of firing positions. This replaces §16.19's "reserves cannot fight":
they still cannot be targeted, damaged, occupy roofs or provide coverage.

- **Capacity** follows the completed keep level only:
  `garrison.positions` = 4 / 6 / 8 / 10 / 12 for levels 1-5. A keep upgrade
  under construction adds nothing; on
  completion positions are recomputed and reserves fill the new ones.
- **Positions** (`firingPositions`) are spread evenly round the keep's
  perimeter's face-tile centres, starting over the door on the south face and
  running clockwise (west, north, east). The 2*(w+h) discrete slots lie
  `garrison.windowOut` (0.02) tiles outside the face, at standing height
  `garrison.windowFloor` (2.4); level 5 uses all 12 on a 3x3 keep. Each
  covers only the half-plane in front of its face. A position is unusable
  when its underlying keep tile no longer has a roof node.
- **Who mans them** (`syncGarrison`, every tick and after every API call):
  living reserves of `garrison.kinds` (archer, sniper; a sniper only with
  rounds). A holder keeps its position; vacancies go to waiting soldiers in
  reserve order, each to the free position farthest round the perimeter from
  the manned ones. Flamethrowers stay in reserve: their cone burns roof
  soldiers and farms. The assignment is saved as `loophole` on the soldier;
  invalid values are reassigned on load.
- **Firing** (`tickGarrison`, after deployed soldiers) uses the soldier's own
  weapon through the same routine as deployed soldiers (`fireWeapon`): range
  (`rangeOf` with the elevated bonus), line of sight via `shotCheck` from the
  window, without a parapet lip test or drop shot; intervening obstacles still
  block sight), `chooseTarget` /
  `sniperTarget` priorities (zombies nearest the keep by the horde's flow
  first), the soldier's cooldown, rounds, morale fire factor and the melee
  rule. One shot per cooldown, damage once, through `damageZombie`, so kills
  and corpses follow the usual rules. Waiting reserves only reload.
- **Deployment** removes the soldier from the reserve and its position at
  once; a reserve takes the position in the same call.
- **Return to keep / Recall Garrison.** `returnToReserve(ids)` and
  `recallGarrison()` order soldiers to walk by the friendly graph to the ground
  tile at the keep door (`returning: true`, post at the door). They stay
  deployed, fight and can be hurt on the way; they join the reserve only on
  arrival (`stepReturning`). A soldier with no route is refused with the
  reason; one whose route is cut later stops where it is (`recallBlocked`)
  and the interface says so. Any new order cancels a return. Headless fixtures
  with instant deployment still return at once.
- **Supply.** Reserve snipers' rounds refill when a horde starts and when it
  is beaten, as deployed soldiers' do.
- **Interface.** Garrison tab: *Keep Garrison: N soldiers*, Active defenders
  a / c, Reserves, Deployed elsewhere (Returning), Keep level, and a Recall
  Garrison button. Reserve roster marks *defending*; returning soldiers show
  ↩. The keep inspector shows positions manned. On the Tactical map a manned
  window shows only a rifle barrel pointing out of its face (the soldier is
  inside), its shots leave from the muzzle, a *KEEP a/c* label sits above the
  *ROOF* label, and empty windows show as dotted rings while the keep or
  Garrison tab is in view. In Commander Mode the soldier stands in the window
  recess, visible from the waist up, and turns toward its target within the
  opening's arc.
- **Garrison flag.** The keep's flag (north-west roof corner) is hoisted
  while `garrisonFlag(state).raised` and struck otherwise, in both views. It
  animates over ~1.6 s, waves while raised, and snaps to the current state on
  load, restart or a perspective switch. Presentation only.
- **Flag read model.** `garrisonFlag(state)` returns `{raised, manned}` from
  usable positions held by eligible living reserves. Waiting reserves and
  deployed soldiers do not count; the flag is presentation only.
- **Saves** stay v13 (`loophole` on reserves; `returning`, `recallBlocked` on
  deployed soldiers). The military cap is unchanged and separate.

### 16.47 Commander Mode: first-person 3D view (2026-12-27)

A second perspective on the same Zombie Siege campaign. Tactical (the 2D map
and sidebar) and Commander (first person, Three.js) share one state, one
simulation clock and one save; only the renderer differs. DESIGN_DECISIONS
2026-12-27 holds the frozen contract and its reasons.

- **Choosing a view.** The title card's "Start in: Tactical / Commander"
  choice is remembered (`canyonKeep.zombie.perspective`, Tactical the first
  time) and applies to New, Continue and the Debug sandbox. In a live
  campaign Tab, the map's "Commander view" overlay button or the HUD's
  "Tactical" button switch views. Switching never ticks, resets or pauses
  the simulation and never changes an existing pause. Without WebGL (or if
  3D fails to load or loses its context) the game stays in Tactical with a
  notice; `?no3d=1` forces that path.
- **The commander** is a camera, not a unit (no health, weapon or targeting).
  It spawns on the keep roof by the door-side parapet, eyes
  `CONFIG.zombie.commander.eyeHeight` above the roof's graph `deckHeight`,
  centred above the door and looking out and slightly down. WASD walks and
  holding Shift multiplies speed by `sprintFactor`. The mouse looks under
  pointer lock (the first click captures, Esc releases, a second Esc opens
  the menu). K returns to the spawn instantly on the roof and with a fade
  elsewhere. Switching views preserves the pose in memory for the current
  campaign. The save excludes it. P and 1/2/4 work as in Tactical.
  Tactical's map keys are off.
  The menu adds mouse sensitivity and a High effects toggle.
- **Movement (2026-12-28).** The pose tracks a ground or deck graph node.
  A cylinder of radius `bodyRadius` slides along blocked faces. The keep
  uses `parapetInset` where there is no deck join. Completed geometry
  determines passage. Blueprints leave ground walkable and supply no deck.
  Open gates pass, closing or closed gates block. Ditches use `surfaceHeight`.
  Equal-height decks and keep joins connect, including salvage roofs and
  lowered drawbridges. Completed stairs and walkway stairs connect at their
  entrance, with height interpolated across the tile. No falls, ramps,
  vaults, climbs or automatic gate requests. If the surface becomes invalid,
  a breadth-first search finds the nearest standable node, preferring the
  same layer and otherwise ground. Relocation takes about 0.3 seconds.
- **Keep access.** Within `hatchRadius` of the roof trapdoor, E descends
  to the outside door tile. Within `doorRadius` of that tile on the ground,
  facing the keep (dot product above 0.3), E ascends. Both end facing
  outward. The camera approaches the entrance, fades to dark and fades
  back in over `transitionSeconds`. Movement and look inputs are locked
  during travel. Walking and transitions use real time even while paused.
- **The world** is built from the current state: terrain, roads and buried
  streets, reclaimed ground, wrecks and street furniture, salvage sites and
  buildings, every structure type at its graph height, construction
  blueprints with progress, damaged and destroyed pieces, ditches, corpse
  heaps and ramps, and the keep at each level. Static geometry rebuilds on
  `structureRevision`, `rampRevision`, `rubbleRevision` or explored-fog
  changes. A seeded ruined skyline surrounds the map as scenery.
- **Units** (civilians, deployed soldiers, keep-garrison defenders, visible
  zombies) are instanced low-poly figures (`models.js`) with feet at
  `surfaceHeight`, interpolated between ticks, animated from real state
  (walking, working, climbing, attacking, firing). Shots, blasts and fire
  come from the sim's own records.
- **Fog of war** is the 2D view's: hidden zombies, undiscovered sites and
  unseen heaps never appear; unexplored ground is darkened and hazed.
- **Orders.** The crosshair picks units, structures and tiles (ground or
  elevated layer). Click selects civilians or soldiers (Shift adds, up to
  eight); a click on a target then issues the same order Tactical would
  (civilian actions with 5-8 for alternatives, soldier moves and posts);
  gates and drawbridges toggle; right click clears. The HUD shows keep,
  resources, population, military, horde timer, top alerts, the target's
  condition or construction progress, and Alarm / Pause / Tactical buttons.
  Building, area designations, groups and conditional orders stay Tactical.
- **Not yet:** spatial audio and commander combat.

## 17. Survival Campaign (2026-12-28)

The primary Zombie Siege mode. The existing campaign stays selectable as
**Classic Siege** and must behave exactly as before (save v13 games load as
Classic). `state.zombie.campaign` is `'survival'` or `'classic'` (absent =
classic). Balance numbers live in `CONFIG.zombie.survival`. The full plan
(user, 2026-12-28) has six milestones; this section specifies the **first
playable slice** — the plan's §19 demonstration — and lists the rest as
roadmap (§17.12). DESIGN_DECISIONS 2026-12-28 "Survival Campaign" records the
assessment and amendments.

### 17.1 Start
- Same 64×64 urban v2 map generator. No keep fortress, no starting House or
  Farm, no civilians, no soldiers. Stock: 40 salvage, 20 food.
- A seeded **refuge** (a small intact building near the map centre) is the
  provisional headquarters anchor: the sim's `zombie.keep` record sits on its
  footprint with `zombie.hq = {archetype:'refuge', candidateId, established:false,
  entrances:[...]}`. It is drawn as a shop, not as the keep fortress.
- The player starts on the refuge roof, alone, holding a crowbar. The default
  view is first-person. Survival needs WebGL; without it the title offers
  Classic Siege instead.
- No horde countdown and no roaming groups until the headquarters is
  established (§17.7). Wanderers are sparse (cap 6, +1 per joined survivor,
  never above Classic's cap) and **roam**: each walks between seeded walkable
  destinations instead of homing on the keep.

### 17.2 The player (authoritative)
- `zombie.player = {x, y, node, layer, yaw, pitch, hp, maxHp, stamina,
  maxStamina, alive, swing, hurt, transition, carry:{salvage, food}, work}`.
  Saved. One per Survival game; Classic has none (its Commander stays the
  render-only observer of §16.47).
- Movement is simulated: the view sends `setPlayerInput({forward, strafe,
  sprint, yaw, pitch})`; each sim tick integrates it with the §16.47 collision
  rules (completed geometry, gates, stairs, decks, salvage roofs), which move
  from `src/render/zombie3d/space.js` into `src/sim/zombie/player.js` (the
  render module reuses them). Walk 1.55 tiles/s, sprint ×1.8 draining 20
  stamina/s (regen 15/s after 1 s). Pause stops the player. Input is cleared
  when the view switches to Tactical: the body stays where it is, exposed.
- Doors: E at a claimable building's door (the refuge, candidates, the HQ)
  climbs to its roof; E at that roof's hatch climbs down. A 1.1 s transition
  during which the player can be hit. **K (return to roof) does not exist in
  Survival.** Building roofs are reachable by zombies only through the graph
  (stairs, ramps), so a roof is safe but not a fortress.
- First-person runs at 1×: entering the first-person view sets speed 1 and
  Tactical restores the chosen speed. Manual pause works in both views.
- Fog: the player is a vision source (8 tiles; 12 on a roof or deck), so
  walking out explores the map.

### 17.3 Melee
- Crowbar: left click swings (0.15 s wind-up, 0.75 s cooldown, 12 stamina).
  The hit resolves at the end of the wind-up against up to two living zombies
  on the player's layer within 1.4 tiles and ±40° of the yaw. 13 damage
  (shambler 36 hp = 3 hits, runner 22 = 2, brute 160 = 13). Below 12 stamina
  the swing does half damage. A hit knocks the zombie back 0.4 tiles (never
  through blocked geometry) and staggers it 0.6 s (no moving, no attacking).
- Zombies notice the player within 7 tiles with line of sight, or 3 tiles
  (5 while sprinting) without; they then chase by graph route and give up
  10 s after losing contact. Within 0.8 tiles a zombie attacks: 0.5 s wind-up,
  8 damage, 1.2 s interval (runner and brute use their unit multipliers).
- Player 100 hp; regenerates 2 hp/s after 6 s without damage. One shambler is
  a fair fight; three at once kill an idle player in about 5 s.
- At 0 hp the player is down: the sim stops the player, the game shows a
  defeat card with **Restart from checkpoint**. Survival checkpoints: campaign
  start, each survivor group joining, HQ established, each horde defeated.

### 17.4 Personal work (E, hold)
Contextual on what the player faces within reach; moving, attacking or taking
damage interrupts. One target descriptor (`playerInteraction()`) drives the
prompt in both views.
- **Search a cache** (3 s): caches sit at typed buildings (§17.5); contents go
  to `carry`. Carry holds 30 units in total.
- **Deliver** (instant): at the refuge or HQ door, carry goes into stock.
- **Clear rubble** (4 s per tile): the faced rubble tile clears exactly as a
  civilian's clearance does; its payout goes into carry (or is lost if full).
- **Build**: next to a blueprint, holding E adds one builder's labour.
- **Repair**: a damaged structure or the HQ repairs at the existing
  salvage-per-hp rate from stock.
- **Secure entrance** (5 s, 10 salvage): see §17.6.
- **Give** (instant): carried food or salvage to a survivor who needs it.

### 17.5 Typed buildings and resources
Urban salvage buildings receive a seeded use: apartment, supermarket,
hardware store, warehouse, office. Each has a sign readable in both views and
caches: supermarket 2×food 15; hardware 2×salvage 25; warehouse 3×salvage 15;
apartment 1×food 8 + 1×salvage 8; office 1×salvage 10. Fertile ground stays the
farming resource. Medicine, fuel and machinery are roadmap.

### 17.6 Headquarters
- At least four seeded candidates (3×3 buildings, the keep's footprint) plus
  the refuge, chosen so archetypes differ and none is far from everything.
  Archetype stats (`CONFIG.zombie.survival.hq`):

  | Archetype | Housing | Storage | Entrances | Window posts | Vision | Other |
  |---|---|---|---|---|---|---|
  | Refuge (corner shop) | 4 | 150 | 1 | 2 | +0 | — |
  | Apartment block | 10 | 200 | 3 | 6 | +2 | — |
  | Warehouse | 5 | 500 | 2 | 2 | −2 | — |
  | Office tower | 6 | 200 | 2 | 4 | +6 | — |
  | Supermarket | 6 | 300 | 4 | 4 | +0 | +60 food when claimed |

  Each candidate also has a seeded condition (50–90 % of keep hp when
  claimed). Storage caps stored salvage + food.
- **Inspect**: looking at a candidate (first-person, key I or the prompt) or
  clicking it in Tactical opens a card: archetype, condition, entrances,
  housing, storage, window posts, vision, nearby resources (caches, fertile
  tiles and salvage sites within 12 tiles) and nearby zombie activity, with a
  one-line strength and weakness. Inspected candidates are remembered.
- **Claim** (at the candidate's door): the keep anchor moves to that
  footprint (`relocateKeep`); the old refuge becomes an ordinary building.
  Door, roof and hatch nodes, garrison windows, civilian shelter, drop-off
  points and horde targets all follow `zombie.keep`, never a constant.
  Classic keeps (30, 30). Before establishment the claim may move again
  (entrance work done is lost); after it, the HQ is permanent.
- **Secure**: every entrance needs securing (player or survivors, 5 s and
  10 salvage each). When all are secure the HQ is **established**: housing,
  storage and window posts take effect, keep level 1 technology and the
  Tactical build palette unlock, the horde clock starts (first horde 360 s
  later), roaming groups begin. Checkpoint "Headquarters established".
- Before establishment the Tactical palette offers no building; survivors can
  still clear, gather and carry.

### 17.7 Hordes in Survival
Same horde machinery as Classic, sizes × 0.25, 0.4, 0.6, 0.8 for hordes 1–4
and × 1 from horde 5; the countdown starts only at establishment. The first
horde is therefore about a dozen zombies: the "small encounter" that tests the
new shelter.

### 17.8 Survivors
- Five seeded groups per map (`zombie.survivors`), in typed buildings, each
  `{id, name, size, x, y, buildingId, situation, need, clue, state, brings}`
  with state hidden → spotted → contacted → following → joined (or dead).
- Clues: **SOS** sheet on a roof, **flashlight** blinking in a window,
  **smoke** from a roof, **radio** (E at the refuge or HQ radio reveals the
  nearest unspotted group's area), and **word of mouth** (a joined group
  reveals one more). A clue within the player's vision spots the group: a
  Tactical marker and a toast with a compass direction.
- Fixed first group: within 8–12 tiles of the refuge, trapped behind 2–4
  rubble tiles at its door, SOS clue. Second: hungry (needs 10 food),
  flashlight, revealed by the first group. The others: injured (follows at half
  speed), trapped or hungry at random, and one **holdout** group of three that
  joins only once an HQ is established.
- Contact (E within 1.5 tiles) shows the need. When it is met, E again: "Come
  with me" — they follow the player by graph route (40 hp each; zombies attack
  them like the player). Within 2 tiles of the refuge or HQ door they **join**:
  they become ordinary civilians (existing civilian system, home = refuge/HQ)
  and their possessions (`brings`) go into stock.
- Population is precious: a Rifleman (or Sniper/Flamer) in Survival is
  recruited by converting an idle civilian, plus the usual salvage cost.
  Nobody appears from nowhere.

### 17.9 Objectives strip
A pure read model `survivalObjectives(state)` derives the current advice from
state (no script): find supplies → find someone (follow the signal) → bring
them home → inspect three possible headquarters → claim one → secure its
entrances → give your survivor a job (Tactical) → plan a wall → survive the
first horde. Shown in the first-person HUD and the Tactical sidebar.

### 17.10 Views
Tactical draws the player (distinct marker with facing), followers, spotted
survivor markers, cache markers once seen, HQ candidates with archetype
icons, and the player's hp when hurt ("You are under attack" alert while in
Tactical). First-person draws hands and a crowbar with idle sway and swing,
hit flashes on zombies, a damage vignette towards the attacker, hp and
stamina bars, the interaction prompt with progress, and the objective strip.

### 17.11 Save
Save v14 adds `campaign`, `player`, `hq`, `survivors`, `caches`, building
uses and candidate data. v13 and older load as Classic unchanged.

### 17.12 Roadmap (not in this slice)
Secure-territory overlay from navigation; demolition (manual, machinery,
controlled) with the rubble → clearance → reclaimed sequence; reinforcing
existing buildings beyond entrances and rooftop links between buildings;
occupations and survivor skills (medic, mechanic, scout); medicine and fuel;
heavy machinery; moving or expanding the HQ after establishment; outposts and
other communities; day/night, binoculars, interiors; a physical Commander in
Classic.

## 18. Survival city: dense urban map, enterable buildings, chosen headquarters (2026-12-29)

Supersedes §17.1 (start), §17.5 (typed buildings), §17.6 (candidates,
footprint, archetype table) and §17.11 (save) **for Survival only**. Classic
Siege keeps its generator, fixed 3×3 keep at (30, 30), resources, progression,
construction, navigation and saves exactly as before. Everything else in §17
(player, melee, personal work, survivors' lifecycle, objectives, hordes)
stays and now runs in the city below. DESIGN_DECISIONS 2026-12-29 records the
assessment of the user's plan. Numbers live in `CONFIG.zombie.survival.city`.

### 18.1 Scale and scope
- The map stays 64×64 tiles. **One tile is 2 m** (eye height 0.82 units, a
  storey `keepHeight / 3`). Distances shown to the player are tiles × 2 in
  metres, rounded to 10 m.
- **Two navigable levels per building:** the ground floor (ground layer) and
  the roof (deck layer, at the building's height). Upper storeys exist on the
  exterior (height, windows) and the stairwell shows their landings blocked by
  debris, with the reason in the prompt ("Upper floors: landing collapsed —
  roof only"). Multi-floor navigation is roadmap (§18.11).
- This pass implements the plan's stages 1–4. Stage 5 (reclamation,
  demolition, rooftop links, courtyards) is roadmap.

### 18.2 City layout (generator `urbanVersion: 3`, Survival only)
- **Streets:** a seeded irregular grid. Arterials are 4 tiles wide (sidewalk,
  two lanes, sidewalk; today's road codes); side streets 3 wide; alleys 1 wide
  (a new road code `alley`). Block pitch varies 10–18 tiles. Every horde entry
  (`ZOMBIE_MAP.entries`) lies on a street. Wrecks, debris drifts, damaged
  traffic lights and street furniture as today.
- **Blocks** split into lots that front a street or alley. A lot holds a
  building, a parking lot, a courtyard/small park (some fertile tiles), a
  school yard (fertile) or a collapsed ruin.
- **Coverage:** standing and collapsed building footprints cover **45–55 %**
  of the map's tiles on every seed (the generator adjusts lot use until it
  lands in range; a headless test sweeps ≥ 20 seeds).
- **Districts:** smooth seeded noise gives intact, mixed and heavily damaged
  districts. Condition shares over the map ≈ intact 40 %, damaged 40 %,
  collapsed 20 %, never uniform.
- **No cleared start:** no reclaimed lobe, no keep reservation. Street rubble
  cover is lower than Classic's and the generator **guarantees a connected
  walkable street network**: from the refuge the player can reach every horde
  entry and an entrance of ≥ 85 % of enterable buildings without clearing
  (deliberately blocked places — the first survivor group, damaged rooms —
  excepted).

### 18.3 Building records
`zombie.city = { version: 3, buildings: [...] }`. Each building:
`{ id, archetype, use, x, y, w, h, facing: 'n'|'e'|'s'|'w', floors, height,
condition: 'intact'|'damaged'|'collapsed', layoutSeed, explored, claimable }`
plus mutable saved state (doors' states, searched containers, cleared
rubble). The **interior layout is a pure function of `(terrainSeed,
building)`**: regenerated on load, never saved, validated.

| Archetype | Footprint (tiles) | Floors | Character |
|---|---|---|---|
| shop (`use` grocery / hardware) | 3×3–4×5 | 1–2 | small; the refuge is one |
| apartment | 5×6–6×8 | 3–5 | lobby, corridor, flats with kitchens, stairwell, roof |
| office | 5×5–6×7 | 4–7 | lobby, open workspace, meeting rooms, stairwell, roof |
| warehouse | 6×8–8×10 | 1 (double height) | open floor, shelving rows, loading doors, small office |
| supermarket | 7×7–8×10 | 1 | aisles, checkouts, storeroom, loading door |
| school | 7×9–9×11 | 2 | corridor, classrooms, office, gym if ≥ 9 wide; fertile yard lot beside it |
| parking | 6×8–8×10 | 2 levels | pillar grid, open sides, vehicle ramp + stairwell to the roof deck |

Collapsed buildings of any archetype have no interior: their footprint is
rubble (existing clearance, payout) with standing shell fragments drawn; their
signs read "Collapsed". They are salvage, not shelter.

### 18.4 Interiors (sim)
- **Footprint tiles of enterable buildings are walkable ground** inside the
  building. Walls are **edges**, not tiles: `zombie.edges` (Uint8Array, one
  per tile, bits N/E/S/W, symmetric) marks exterior walls and partitions;
  window edges are flagged separately (block movement, pass sight).
- **Doors** sit on edges: `{x, y, side, kind: 'entrance'|'loading'|'interior',
  state: 'open'|'jammed'|'blocked'|'barricaded', reason}`. Entrances face a
  street, alley or lot. Jammed doors are forced with the crowbar (E, 3 s).
  Blocked doors carry a visible cause (rubble heap, collapsed ceiling) and
  the prompt names it. **No open-looking doorway is impassable without a
  shown reason.**
- **Rooms** are generated per archetype by template-guided splitting: rooms
  ≥ 2×2, corridors 1 wide, every room reachable from an entrance (unless
  deliberately cut off by damage that is shown), no room outside the
  footprint, one stairwell tile reaching the roof deck where the archetype has
  roof access. A validator rejects and re-seeds bad layouts.
- **Props:** blocking furniture occupies whole tiles and never breaks
  connectivity; decorative props sit against walls. **Containers** (fridges,
  shelves, lockers, pallets, toolboxes) are the searchable caches of §17.4.
- **Damage:** damaged buildings get interior rubble tiles (clearable), some
  blocked/jammed doors, and at most one cut-off region, all visibly explained.
- **Navigation:** the existing graph omits ground edges crossing a wall edge
  (diagonals need both orthogonal sides open). The stairwell joins ground and
  roof deck with a climb edge (1.2 s per storey; parking ramp 3 s). Zombies,
  civilians, survivors and the player use the same graph; zombies never cross
  walls or reach the roof except by the stairwell/ramp.
- **Player collision** respects wall edges and blocking props with the body
  radius (no clipping through corners). Inside, first-person has a ceiling.
- **Sight:** player vision (fog), zombie noticing and garrison line of fire
  are blocked by walls and blocking props, not by windows or open doors.
  Interior tiles become explored only when actually seen. Switching to
  Tactical reveals nothing extra.

### 18.5 Start
- The **refuge** is a seeded intact shop (or small apartment if no shop
  qualifies) that: has an open entrance to a street; has ≥ 2 caches within 15
  tiles of route; reaches streets in ≥ 2 directions; has ≥ 3 claimable
  buildings of different archetypes within 30 tiles of route; and has no
  zombie within 8 tiles at start. Varied by seed, rejected and re-picked if any
  rule fails.
- The player starts **inside the refuge**, ground floor, facing its door. The
  refuge is the provisional anchor (as §17.1) and an ordinary claimable
  building; it never becomes the HQ automatically.
- Zombies: dormant groups of 1–3 seeded inside some buildings (more in
  damaged districts, none inside the refuge), plus the sparse roaming
  wanderers of §17.1 whose destinations include open interiors.
- Survivor groups (§17.8) live **inside rooms** (flats, a locked office, a
  school storeroom, a rooftop shelter); clues show at their window or roof.
  The first group's room is cut off by 2–4 rubble tiles.

### 18.6 Resources by building
Containers by use: grocery/supermarket food shelves; hardware tools and
salvage; warehouse pallets of bulk salvage; apartments kitchen food and
household salvage; offices small salvage; school storeroom food + salvage;
parking vehicles' salvage. Amounts in config; finite; searched containers
stay empty (saved). Fertile ground: school yards, parks, courtyards. Medicine,
fuel, electronics and machinery remain roadmap (the economy has salvage and
food only).

### 18.7 Headquarters
- **Claimable:** every non-collapsed building except those with no
  ground-floor room ≥ 2×2. Several viable candidates of differing archetypes
  exist on every seed (test).
- **Derived stats** (`CONFIG.zombie.survival.city.hq` rates per archetype):
  housing from rooms (apartment 2 per flat, office/school 1 per room,
  warehouse/supermarket/parking a fixed small number, shop 3); storage = rate ×
  interior tiles (warehouse highest, then supermarket); window posts from
  exterior window edges on upper storeys, capped per archetype; vision bonus
  from height; entrances = exterior doors (loading doors count). Ratings
  (Excellent / Good / Fair / Limited / Poor) are thresholds on these numbers.
  No archetype is best at everything (test asserts each has a weakest stat).
- **Inspection card** (any claimable building, first-person I or Tactical
  click): type, condition, floors, entrances (with states), defensibility,
  visibility, housing, storage, expansion (free open lots and yard tiles
  adjacent), facilities (containers left, fertile tiles, stairwell/roof),
  nearest food source and salvage source and nearest building of each
  archetype **by route distance in metres**, and zombies seen nearby.
- **Claim:** at an entrance or inside, only when no living zombie is inside
  the building or on its roof (reason otherwise: "Zombies inside — clear the
  building first"). Claiming moves the anchor: `zombie.keep` becomes
  `{x, y, w, h}` of the building footprint (variable size) with `door` = the
  main entrance and the HQ entrances = the building's exterior doors.
  **Claiming repairs, clears, kills and creates nothing** (the supermarket's
  §17.6 "+60 food" is removed: its food is on its shelves).
- **Secure** each entrance as §17.6 (5 s, 10 salvage; jammed must be forced
  first; blocked entrances count as secured). All secured → established.
- **In Survival v3 the HQ is its building:** the keep's solid roof tiles,
  fortress art and 3×3 assumptions do not apply; the interior stays walkable;
  civilians shelter in its rooms; garrison window posts are its upper-storey
  window edges; zombies attack its (barricaded) entrances, which damage the
  HQ's hp as the keep door does today; HQ hp 0 is defeat. Every system that
  reads `zombie.keep` must honour `w`/`h` and these rules. Classic keeps the
  3×3 fortress keep exactly.

### 18.8 Tactical
- Building footprints drawn with archetype colour/icon, condition hatching
  (collapsed rubble, damaged cracks), roof height shading. Unexplored
  buildings show roofs; **explored ground floors show as a cutaway** (walls,
  doors with state, props, containers, rubble) — the roof is lifted over the
  explored part. A **Ground / Roof** toggle in the inspection card switches a
  building's displayed level.
- Markers as §17.10, plus the current HQ outline, candidate inspection by
  click, blocked/jammed doors, and seen survivors inside rooms. Nothing
  undiscovered is drawn.

### 18.9 3D rendering
- **Exteriors** per archetype from shared modular pieces (wall panels,
  window bays, door frames, roof parapets, loading doors, shop fronts,
  parking slabs and pillars) with shared materials, merged or instanced per
  piece type; floors visible as window rows; damage as missing panels, broken
  windows, scorched bays; collapsed as rubble mounds with shell fragments.
- **Interiors** (partitions, ceiling, floor, props, containers, stairwell)
  are built for buildings within 14 tiles of the player or containing them
  and disposed beyond 20 (hysteresis); distant windows show a cheap dark
  interior. Building and disposing meshes never touches sim state.
- Performance: ≥ 55 fps first-person in the densest district at 1366×768 on
  the dev Mac; no frame > 50 ms from interior streaming.

### 18.10 Save
Survival saves are **v15** (`city`, edges and door states, containers, keep
footprint). v14 Survival saves (the pre-city slice) are not migrated: the
title says "This Survival save predates the city update" and offers a new
Survival game. Classic saves load unchanged.

### 18.11 Roadmap (after a playtest)
Plan stage 5: reinforcing and converting buildings, protected courtyards,
rooftop walkways between buildings, demolition (manual, machinery,
controlled) → rubble → reclaimed ground with warnings; multi-floor navigation
(graph layers per storey); larger Survival maps; medicine/pharmacies,
electronics, garages and fuel.

## 19. Survival city: infestation, clearance, security and building functions (2026-12-29)

Extends §18 (Survival only; Classic unchanged). DESIGN_DECISIONS 2026-12-29
"Survival city II" records the assessment of the user's 16-section plan.
Numbers live in `CONFIG.zombie.survival.city`.

### 19.1 Visibility (no pop-in)
- Building exteriors, ruins, streets and landmarks are drawn for the whole
  city from the first frame, whatever the fog state (§18.9 already builds
  facades once). Fog of war hides only contents: survivors, containers,
  zombies, interior cutaways, room status and detailed building status.
- Survival first-person haze is lighter than Classic's so the far side of
  the 64×64 city is recognisable from a roof; the camera far plane covers
  the city diagonal from any roof. Classic's haze and far plane are unchanged.
- Level of detail: exteriors stay one merged/instanced set (the city is
  ≈ 40–70 buildings); interiors stream per §18.9. A further exterior tier is
  added only if the §18.9 frame budget fails in measurement.

### 19.2 Indoor infestation
- Each enterable building gets a seeded **infestation** at generation:
  `none`, `isolated` (1–2), `infested` (3–5) or `heavy` (6–9; only footprints
  ≥ 36 tiles). The odds rise with district damage and footprint. The refuge
  is `none`. At least one building of each archetype within 30 route tiles of
  the refuge is `none` or `isolated`, so a lone survivor always has an
  achievable first clearance. At least one survivor group's building also
  holds zombies in other rooms (never in the group's cut-off room).
- Indoor zombies are ordinary sim zombies with `home` = building id, placed
  in rooms (never on doors, stairs or cut-off rooms), starting `dormant`.
- **Waking:** a dormant zombie wakes when it sees a human (walls and blocking
  props stop sight) or hears one **inside its own building** (it does not hear
  the street through walls), and on **noise**: a melee hit, a
  forced door, a gunshot or a zombie's death wakes every dormant zombie of
  the same building within `noiseRadius` tiles. Waking spreads at most once
  per noise (no chain reaction).
- **Leash:** an awake indoor zombie with no target returns to its home
  rooms after `leashSeconds` and goes dormant again. Indoor zombies do not
  wander the streets unless chasing.
- **Persistence:** indoor zombies are saved like every zombie. Nothing spawns
  inside a building after generation; streaming interiors in or out never
  creates, removes or resets zombies. Ambient wanderers may walk into
  buildings only through open doorways.

### 19.3 Building status
Per building, saved: `roomsSeen` (one flag per non-cut-off room; a room is
seen when half its tiles have been seen by the player or a soldier),
`hostileSeen` (a living zombie inside was seen since the last clear),
`cleared` (latch), `compromised` (latch), and per exterior door `hp` when
barricaded. The derived status, in order of precedence:

| Status | Rule |
|---|---|
| Compromised | `compromised` set (19.5) and not yet re-cleared |
| Habitable | Secured, no interior rubble and no jammed/blocked interior door on the reachable floor |
| Secured | Cleared and every exterior door barricaded or blocked |
| Cleared | `cleared` latch: all rooms seen while no living zombie was inside |
| Infested | `hostileSeen` |
| Investigating | at least one interior tile explored |
| Unexplored | otherwise |

- `cleared` is set when every room is seen and no living zombie is inside;
  that check is the "reliable means" (the survivor listens), so not every tile
  must be visited. If every room is seen but a zombie remains, the status is
  Infested with the note "Hostile activity detected" (no count, no place).
- A `cleared` building whose doors are open is **not tracked**: a zombie
  walking in unseen changes nothing until it is seen (then Infested and the
  latch drops). The game never reports what the player could not know.
- Feedback lines (inspection card, first-person prompt when inside, Tactical
  tooltip): "Unexplored rooms remain (n)", "Hostile activity detected",
  "Building cleared", "Entrance unsecured (n)", "Jammed door", "Structural
  repairs required" (interior rubble or blocked interior door), "Ready for
  habitation". Never a zombie position or count unless those zombies are
  visible now.

### 19.4 Securing any building
- `secureEntrance` / `orderSecureEntrance` generalise from HQ entrances to
  the exterior doors of any building (same 5 s, 10 salvage; jammed doors must
  be forced first; blocked doors count as secure). G in first-person, and a
  civilian order in Tactical, work at any building.
- A building can only be secured once Cleared (prompt: "Clear the building
  first"); a barricade has `barricadeHp` and can be repaired (E, 2 s, 3
  salvage) when damaged.

### 19.5 Compromise
- A Secured/Habitable building becomes **compromised** when a barricade
  reaches 0 hp (it becomes a broken, open doorway) or when a zombie enters it
  through any opening.
- **Why zombies break in:** a zombie that has noticed a human inside (through
  a window or doorway) and whose route is closed only by barricaded doors
  attacks the nearest barricade (existing attack timing and damage). Hordes
  attack HQ barricades as §18.7 (HQ hp still decides defeat).
- On compromise: the status changes, a warning toast and alert name the
  building, civilians working or living there stop and walk to the HQ
  (or the refuge before an HQ exists), `roomsSeen` and `cleared` reset (the
  building must be re-swept), and the player can repair the broken door.
  Re-clearing then re-securing restores it.

### 19.6 Building functions (rewards)
A **Habitable** building joins the settlement with its archetype's function
(rates in `CONFIG.zombie.survival.city.functions`):

| Archetype | Function |
|---|---|
| apartment, shop, school | housing (as §18.7 HQ housing) |
| warehouse, supermarket | storage (as §18.7 HQ storage) |
| office, parking | lookout: its roof is a permanent fog source, radius `lookoutRadius` + `lookoutPerStorey` per storey above the first |

Roadmap (not in this pass): a warehouse workshop discount, hauling a
supermarket's remaining food by assigned civilians, and farms on school
yards. They need new economy hooks; the three functions above reuse
existing ones.

HQ stats (§18.7) are unchanged; functions add to the settlement. Losing the
status (compromise) suspends the function until it is restored.

### 19.7 Headquarters claim
Claiming (§18.7) now requires the building to be **Cleared** (not merely
"no zombie inside", which leaked hidden zombies): reason "Clear the building
first — unexplored rooms remain" or "… hostile activity detected". The
rest of §18.7 stands. The refuge starts Cleared: the survivor has been living
in it (it holds no zombies).

### 19.8 Delegated clearance
- **Soldiers:** a "Clear building" order makes a soldier (or a selected
  group) walk the building's rooms in a sweep order, fighting with the
  existing combat code; rooms they see count as seen. No automatic outcome.
  Soldiers stop at stairs (ground floor only; the roof is swept by
  climbing).
- **Civilians:** Secure entrance, Repair barricade and Clear rubble work at
  any building; civilians refuse to enter a building that is not Cleared.

### 19.9 Tactical
Buildings show a status badge (§19.3 statuses, colour + icon), cleared rooms
in the explored cutaway, barricade hp, and the HQ/candidate markers of
§18.8. Clicking a building opens its card with the status lines and the
orders of §19.8. Nothing unseen is drawn.

### 19.10 Save
Still **v15** (never shipped before this section): buildings gain
`infestation`, `roomsSeen`, `hostileSeen`, `cleared`, `compromised`; doors
gain `hp`; zombies gain `home`.

### 19.11 City blocks (measured, amended)
- Measured over 20 seeds, the §18 generator already gives every block
  **4 lots** split by a cross-alley, with 3–4 buildings in nearly every
  block. That is about 56 buildings, 45–55 % coverage and all 7 archetypes.
  Pruned lots become parks, courtyards or parking. Neighbours vary in
  archetype, height, condition and setback.
- Street pitch varies 11–16 tiles. The outer streets are pinned by the
  fixed horde entries, and a 64-tile map leaves the middle street only 1–2
  tiles of play. T-junctions, bends and wider pitch variation therefore wait
  for a larger Survival map (§18 kept 64×64). They are on the roadmap
  rather than squeezed in at the cost of lots too small for any archetype.

### 19.12 Roadmap
Demolition (manual, machinery, controlled) with rubble and warnings;
reinforcing beyond barricades; rooftop links; multi-floor interiors;
interior variety passes; delegated civilian exploration.

## 20. Survival reclamation: demolition and the workshop (2026-12-29)

Extends §18–§19 (Survival only; Classic unchanged). DESIGN_DECISIONS
2026-12-29 "Survival city III" records why. This is plan stage 6 of the
user's 16-section city plan; §18 and §19 already cover stages 1–5. Numbers
live in `CONFIG.zombie.survival.city.demolition` and `.functions`.

### 20.1 What can be demolished
Any standing city building (`claimable`), with these refusals. Each one names
its reason in the card and the prompt:
- the established or claimed HQ: "This is your headquarters";
- the refuge: "Your refuge — it stays standing" (it is the provisional
  anchor and the start-of-game landmark; restore requires it);
- a building holding a survivor group that has not joined: "Survivors are
  sheltering here" (only if the group is known; an unknown group refuses
  with the generic "Cannot demolish now" so nothing hidden leaks);
- manual dismantling needs the building **Cleared** or better ("Clear the
  building first"), because workers go inside.
Collapsed buildings are already rubble: no demolition, only clearing.

### 20.2 Methods
**Manual dismantling (always available).** The inspection card's
"Dismantle" order (two-step: the first press shows the warning of §20.4, the
second confirms) marks the building `demolition = {method: 'manual',
progress, required}`, with `required = secondsPerTileStorey × footprint
tiles × floors`. Labour comes from the player (E at any exterior entrance of
a marked building: "Dismantle", lowest E priority) and from civilians given
a Dismantle order in Tactical (same path as Secure entrance). Labour adds
seconds 1:1 per worker. Work pauses, without losing progress, while the
building is not Cleared or better (for example compromised), and the order
can be cancelled from the card, keeping progress. Dismantling is quiet: it
makes no noise beyond ordinary footsteps.

**Controlled demolition (unlocked by a workshop, §20.5).** The card offers
"Place charges" only while a Habitable warehouse exists, and it costs
`chargeSalvage` from settlement stock. The player (E at an exterior entrance,
`plantSeconds`) or a civilian order plants the charges. The building does
not need to be Cleared: the charges go in at the door. A `fuseSeconds`
countdown starts, shown in both views ("Demolition in 8 s"). The fuse
**holds** (alert "Demolition held — people inside") while any human (player,
civilian, soldier, survivor) is inside the footprint or on its roof, and
resumes when they leave. Cancelling before the blast refunds nothing.

**Heavy machinery:** roadmap (the economy has no machines or fuel).

### 20.3 Result (both methods, applied in one tick)
- The record keeps its id and gains `demolished: 'manual'|'controlled'`;
  `condition` becomes `'collapsed'`, `claimable` false, `doors` empty,
  `layout` dropped, `demolition` cleared. Status reads "Demolished".
- **Every footprint tile becomes rubble.** Walls, windows, partitions,
  blocking props, doors and barricades are removed from `edges`, `windows`
  and `props`. The roof deck goes, and the graph is invalidated.
- **Footprint tiles leave `buildingAt`.** The building no longer exists for
  fog, sight, the HQ, statuses, functions or `urban.js` land use. Once a tile's
  rubble is cleared it is an open lot: walkable, buildable, counted as
  expansion space and fertile if the §18.6 rules make it so.
- **Rubble pays more after manual dismantling.** Each demolished rubble tile
  carries a clearing payout of `rubbleSalvage.manual` (careful dismantling) or
  `rubbleSalvage.controlled`, collected through the existing rubble clearing
  (player E, civilian clear-rubble orders). Demolition itself pays nothing
  directly.
- **Contents are lost.** The building's remaining containers are removed from
  `z.caches`, and the warning says so beforehand.
- **Occupants:** every zombie inside the footprint or on its roof dies.
  This applies to both methods; under manual dismantling it can only be one
  that walked in unseen. No message names the count. Humans are never inside
  at the moment of completion: manual completion also holds while a human is
  inside, exactly as the fuse does, and workers stand at the entrances.
- **Connected structures:** any player-built piece on or anchored to the
  footprint or roof is destroyed without refund. The warning lists it first.
  Pieces outside the footprint that only rely on it for support follow the
  existing support-loss rules.
- **Controlled demolition is loud:** it wakes every dormant zombie in
  buildings within `blastWakeRadius` tiles (an exception to §19.2's
  own-building rule) and calls awake zombies within `blastCallRadius` to the
  site, using the existing noise/attraction path. That is its cost against
  the speed.
- A one-shot dust cloud plays in 3D at completion (render only). Tactical
  draws the footprint as rubble. The roof skyline loses the building in the
  same frame: there is no hidden-then-shown state.

### 20.4 Warnings
The first press of Dismantle or Place charges shows, in the card, everything
that will be lost, in this order, listing only known facts: connected
structures, then the function (for example "Loses housing 6" or "Loses
lookout"), then unsearched containers seen ("3 unsearched containers"),
then the line "Rubble will block the footprint until cleared". The second
press confirms. Refusals from §20.1 replace the button with the reason.

### 20.5 Workshop (the §19.12 warehouse function)
A **Habitable warehouse** adds a workshop alongside its storage:
construction salvage costs are multiplied by `functions.workshopCostFactor`
(one workshop counts; more do not stack), and it unlocks controlled
demolition. The card's function line reads "Storage N · Workshop". A
compromised warehouse suspends both, as §19.6.

### 20.6 Save
Still **v15**. New optional fields: `demolished` and `demolition` on
buildings, plus a demolition payout marker per rubble tile. Saves without
them (the live §19 build) load unchanged. On restore, a demolished building
is validated as collapsed, contributes no caches and does not enter
`buildingAt`.

### 20.7 Roadmap
Heavy machinery and fuel; multi-storey interiors (graph layers per storey);
exterior LOD tiers (only if the §18.9 budget fails); a larger Survival map
with T-junctions; supermarket hauling, medical facilities and school
community functions; rooftop links; delegated civilian exploration.

## 21. Survival city IV: walkable storeys, real stairs, fewer and larger buildings (2026-12-29)

Survival only; Classic Siege is unchanged (graph of exactly 2N nodes, saves,
behaviour). Supersedes, for Survival: §18.1 "two navigable levels", the §18.3
footprint/floors table, the §18.4 stairwell and room minimums, and §19.11's
block filling. DESIGN_DECISIONS 2026-12-29 "Survival city IV" records why.
Numbers live in `CONFIG.zombie.survival.city`.

### 21.1 Fog does not darken the city (done)
In Survival the 3D world never darkens ground, scenery or facades by fog
state (`src/render/zombie3d/world.js`). Fog hides only contents (§19.1).
Classic keeps its darkening; the Tactical map keeps its fog.

### 21.2 Fewer, larger buildings
- **26–36 buildings** (standing + collapsed) per map, down from about 56;
  footprint coverage **40–50 %**. A block holds 1–2 buildings: lots merge,
  and the cross-alley exists only where a block keeps 2 lots. Spare land
  becomes yards, parking lots, courtyards and small parks.
- Footprints (tiles, 1 tile = 2 m) and storeys:

| Archetype | Footprint | Storeys |
|---|---|---|
| shop | 4×5–6×7 | 1–2 |
| apartment | 7×9–9×12 | 3–4 |
| office | 7×8–9×11 | 3–4 |
| warehouse | 9×10–11×13 | 1 (double height) |
| supermarket | 9×10–11×13 | 1 |
| school | 9×12–11×14 | 2 |
| parking | 8×10–10×12 | ground + roof deck |

- Where a lot cannot take an archetype's range, the generator picks another
  archetype; it never shrinks one below its range. Ranges may move by ±1 tile
  if a 20-seed measurement needs it; the final numbers go in config and here.
- §18.2 and §18.5 guarantees still hold: connected streets, entrances of
  ≥ 85 % of enterable buildings reachable, refuge rules, every archetype
  present across seeds.

### 21.3 Fewer, larger rooms
- Rooms are **≥ 3×3 tiles** (6×6 m). Exceptions: the stair core (§21.5) and
  at most one small service room (toilet, closet, storeroom) per storey, at
  least 2×2. Corridors stay 1 tile wide.
- Per-storey templates:
  - **Apartment:** ground = lobby + stair core + one flat; upper = landing
    corridor + two flats (living room with kitchen corner, bedroom).
  - **Office:** ground = lobby/reception + stair core + one open room; upper
    = open workspace + one meeting room.
  - **School:** corridor with 2–3 classrooms and an office per storey; gym on
    the ground storey if ≥ 11 tiles wide.
  - **Shop:** sales floor + back room; a second storey is one flat or
    storeroom.
  - **Warehouse, supermarket:** as §18.3, with larger rooms.
- Blocking props about a third fewer per area than §18. The total number of
  containers per building stays as it is, spread over its storeys.

### 21.4 Walkable storeys
- **Every storey is walkable.** The exterior's storey count always equals the
  walkable storeys (at most 4). The intact-building prompt "Upper floors:
  landing collapsed — roof only" is gone. A damaged building may block one
  stair flight with visible rubble (clearable with E like interior rubble);
  the storeys above are cut off until it is cleared.
- **Layouts:** each building has one layout per storey (rooms, interior
  doors, wall and window edges, props, containers, rubble), still a pure
  function of `(terrainSeed, building)`, never saved, validated per storey.
  The ground storey keeps `zombie.edges` and `windows`; upper storeys keep
  their own edge arrays (Survival only).
- **Graph node encoding (frozen):** `node = level × N + tile`. Level 0 =
  ground, level 1 = roof deck (its meaning everywhere is unchanged), levels
  2–4 = storeys 1–3 (storey s ↔ level s + 1). Survival allocates the extra
  levels; Classic stays 2N. `graph.js` exports `levelOf(node)`,
  `storeyOf(node)` (0 for ground, s for upper storeys, null for the deck)
  and `nodeAt(tile, level)`. Every use of `node >= N`, `layer === 1` and
  `n < 2 * N` is audited: an upper-storey node is **indoors**. It is not
  outdoor ground and not the elevated deck (no deck firing lines, no
  elevated vision, no walkway joins).
- **Sight:** floors and ceilings block sight; there is no sight between
  storeys. Upper-storey windows pass sight outward (a player at an upper
  window sees the street; garrison window posts use them), but outside
  agents do not see into upper storeys. Fog stores explored/visible per
  storey for building tiles.
- **Infestation (§19.2):** zombies are seeded on every storey, with counts
  scaled by rooms. A zombie wakes on noise from its own storey or an
  adjacent one via the stair core, and uses the stairs to hunt and return.
- **Status, security, demolition (§19.3–§20):** Cleared needs every room on
  every storey half-seen and empty. Securing stays entrance-based.
  Demolition holds for, and kills, anyone on any storey. Housing counts rooms
  on every storey; window posts come from real upper-storey windows.

### 21.5 Stairs
- Every building with more than one storey, or with roof access through a
  core, has **one stair core**: a 2×2-tile room with a door onto a corridor,
  lobby or landing, at the same (x, y) on every storey, continuing to the
  roof. Schools ≥ 11 tiles long have two, one at each end of the corridor.
- **Switchback:** a half-flight up one half of the core, a mid landing, and a
  half-flight back along the other half. Two half-flights rise one storey
  (`keepHeight / 3`).
- **Walked, not teleported:** no key press between storeys. The graph joins
  the core's tiles across levels with climb edges timed as walking (about
  1.6 s per storey at zombie speed). The player's height follows the flight
  continuously from sim-owned state; the renderer only reads it.
- **Roof:** the top storey's core ends in a roof door onto the deck, walked
  through. Single-storey buildings with roof access (warehouse, supermarket,
  one-storey shop) keep a ladder or hatch with today's timed transition and
  prompt. Parking keeps its vehicle ramp and uses the same 2×2 core.
- Zombies, civilians, soldiers and survivors use the same stairs. Stair-core
  doors are interior doors; there is no new barricading.

### 21.6 Presentation
- Interiors stream per storey: the player's storey and the ones next to it
  (seen up and down the stair core) within the §18.9 radius. Other storeys of
  nearby buildings show the cheap dark window interior.
- Stair cores are modelled (treads, rail, mid landing, roof door) and read
  from both storeys. Each storey has a first-person ceiling, and the camera
  height follows the stairs.
- Tactical: the inspection card's Ground/Roof toggle becomes a storey
  selector (Ground, 1, 2, 3, Roof), with a cutaway per storey. Agents are
  drawn on the storey shown.
- Blocked flights name their cause in the prompt.
- §18.9's budget still holds: ≥ 55 fps first-person in the densest district
  at 1366×768 on the dev Mac, and no streaming frame over 50 ms.

### 21.7 Save
Survival saves are **v16**: per-storey door states, containers, rubble and
fog, and agents' levels. v15 Survival saves are retired with the §18.10
pattern ("This Survival save predates the multi-storey update") and a new
Survival game is offered. Classic saves load unchanged.

### 21.8 Roadmap
Sight between storeys through stair voids; barricading stair doors; more
than 4 storeys; a larger Survival map with T-junctions.
