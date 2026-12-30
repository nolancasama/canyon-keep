# Current State

## Status
**Survival city IV — storeys, stairs, density, fog (2026-12-29, latest).**
SPEC §21; DESIGN_DECISIONS top entry. **Nothing is committed.**
- **Fog:** the 3D city no longer darkens with distance or fog
  (`world.js` recolour). The Tactical map still hides unexplored tiles.
- **Sim (Codex, accepted):**
  - up to 4 walkable storeys;
  - graph level = node / N: 0 ground, 1 roof deck, 2–4 storeys 1–3;
  - stacked 2×2 switchback cores that the player climbs by walking in;
  - flights blocked by rubble;
  - 26–27 buildings, 46–50 % coverage, rooms ≥ 3×3;
  - save v16.
- **Presentation (Claude, after the user stopped Codex):**
  - per-storey interiors and streaming;
  - stair cores with half-landings;
  - slab holes;
  - per-storey facade shells and see-through upper glass;
  - roof stair houses;
  - Tactical storey selector and the unexplored-storey fill;
  - storey-aware unit filtering;
  - the status line names the storey.
- **Tests (Apple A18 Pro, Metal):**
  - `npm run test:zombie` 822/822.
  - Functional e2e 74/74, including new climb and storey-selector tests.
    Both new tests were shown to fail on a mutated build.
  - Survival visual spec 14/14.
  - New shots: stairs, landing, upper-room window, roof door,
    first-floor cutaway.
  - Perf probe: densest district 58.7–60 fps (p95 16.8 ms); stair climb 60
    fps. These are desktop figures, not Chromebook figures.
  - 8 Classic visual specs fail. They fail identically on HEAD 875ff5f, so
    they are pre-existing: zombie-layout ×4, zombie-commander ×2,
    zombie-active-prep, zombie-wasteland.
- **Known limit:** first-person stair views are tight. A storey is about
  2.3 m against a 1.6 m eye height. Not playtested.

**Survival city III — demolition and workshop (2026-12-29).**
Stage 6 of the city plan (SPEC §20, DESIGN_DECISIONS top entry).
- **Sim:** `src/sim/zombie/demolition.js` owns the orders, labour, fuse,
  safety hold and rubble payouts. A Habitable warehouse unlocks charges
  and discounts construction. Save stays v15.
- **UI:** Both views share the inspection card with refusals, loss warnings,
  confirmation, progress and cancellation. E works at exterior doors.
  Tactical can assign civilian workers. Both views show the fuse and hold.
- **Scene:** Entrance tape and charge boxes mark the work. Completion
  removes the facade, roof and streamed interior and raises a brief
  dust cloud. Tactical drops the building label and badge.
- **Ruin shells:** wall stubs of collapsed and demolished buildings now
  stand only on tiles that still hold rubble. They are drawn in the fixed
  batch, which rebuilds on rubble changes, so a cleared tile is open ground
  in 3D as it is in the sim. Before, stubs outlived their rubble.
- **Tests:**
  - `npm run test:zombie` 815/815.
  - Functional e2e 72/72 (Apple A18 Pro, Metal), including 2 new Survival
    tests: manual completion, and the safety hold.
  - Survival visual spec 12/12. The warning card, charges, dust, rubble,
    cleared lot and Tactical before/after shots were reviewed.
- **Delegation:** sim by Codex (Terra), presentation by Codex (Sol), both
  accepted after review. Claude fixed a status-lines locator clash, the
  ruin-shell mismatch and a plural.
- **Not playtested.** Questions:
  - Is manual dismantling too slow? It is 1.5 s per tile-storey for one
    worker.
  - Is the blast's wake radius a fair price for its speed?
  - Do players find the workshop as a reason to clear a warehouse?
- **Still roadmap (SPEC §20.7):** heavy machinery, multi-storey
  interiors, exterior LOD tiers, a larger map with T-junctions, and the
  medical, school and supermarket functions.

**Survival city II — infestation, clearance, security, functions
(2026-12-29).** The user's 16-section plan, assessed and amended (DESIGN_DECISIONS
top entry; SPEC §19). The plan's dense city, no pop-in and enterable interiors
were already done by §18.
- **Sim:** `src/sim/zombie/clearance.js` holds the new logic.
  - Buildings are seeded with indoor infestation tiers (none, isolated,
    infested, heavy). Indoor zombies sleep, wake on noise from inside their
    own building, hunt, and return home.
  - Statuses: unexplored → investigating → infested / cleared → secured →
    habitable, plus compromised. A building counts as cleared once every room
    is half-seen with nothing inside.
  - Any building can be secured (G, cleared first). Zombies wear barricades
    down and break in, which compromises the building and shows a warning.
    Barricades can be mended.
  - The HQ claim needs the building cleared. The refuge starts cleared.
  - Habitable buildings add housing, storage or a lookout.
  - Soldiers clear a building on order. Save stays v15.
- **UI:**
  - Inspection card: status, rooms checked, function, status lines, and
    Clear and Secure orders.
  - First-person status line inside a building.
  - Tactical status badges and worn-barricade bars.
  - Barricade planks show their hp.
  - Lighter Survival haze, and the far plane is now 130.
- **Tests:**
  - `npm run test:zombie` 807/807.
  - Functional e2e 70/70 (Apple A18 Pro, Metal), including 2 new Survival
    tests.
  - Survival visual spec 11/11, with the skyline, badge, barricade and
    status-card shots reviewed.
- **Delegation:** Codex hit its usage limit, so Claude implemented this
  slice directly (user's standing instruction).
- **Not playtested.** Questions:
  - Is clearing room by room fun or tedious?
  - Do the infestation tiers feel right?
  - Is the compromise warning noticeable?
- **City blocks (§19.11):** measured rather than rebuilt. Blocks already
  hold 4 lots with 3–4 buildings over 20 seeds. T-junctions and wider pitch
  variation need a larger map, so they are on the roadmap.

**Survival city — dense enterable city, chosen HQ (2026-12-29).** The
user's 17-section urban plan, assessed and amended (DESIGN_DECISIONS
2026-12-29; SPEC §18). Stages 1–4 done; stage 5 (reclamation, demolition,
rooftop links, courtyards) is roadmap (§18.11).
- **City:** Survival only, generator `urbanVersion 3` (`src/sim/zombie/city.js`,
  `city-layout.js`, `city-edges.js`): 45–55 % building coverage, ~57 buildings
  of 7 archetypes in ranked residential/commercial/industrial districts,
  intact/damaged/collapsed, alleys, parks, yards; no cleared start. Streets: 3
  each way, 16 blocks of 4 lots split by alleys (pitch 11–16; no T-junctions,
  as the map is too small: SPEC §19.11).
- **Interiors:** walls are tile edges (`zombie.edges`/`windows`), doors
  open/jammed (force 3 s)/blocked (reason)/barricaded; two navigable levels
  (ground + roof via stairwell/ramp; upper landings blocked with a reason).
  Sight through windows, not walls; rooms explored only when seen.
- **Start/HQ:** player starts inside a seeded refuge shop. Any standing
  building is claimable once no zombie is inside; the keep record takes the
  building's variable footprint (no fortress art in Survival); inspection
  card with ratings and route distances in metres. Save v15; v14 Survival
  saves are retired with a title message. Classic unchanged.
- **Views:** modular facades per archetype, interiors streamed within 14 tiles
  (released at 20) (`src/render/zombie3d/city-exteriors.js`,
  `city-interiors.js`); Tactical draws undiscovered buildings as grey blocks,
  discovered ones with type, doors and an explored-floor cutaway with a
  Ground/Roof toggle (`src/render/zombie-city-map.js`). C claims and F uses
  stairs when E has another action.
- **Tests:** `npm run test:zombie` 798/798; e2e functional 65 + Survival 10 /
  zombie-ui pass (Apple A18 Pro, Metal); `tests/visual/zombie-survival.spec.js`
  shots reviewed at 1366×768 (facades of all archetypes, damaged, collapsed,
  interior, Tactical, inspection). FPS in the densest street 56–60 (p95
  16.7 ms) on this Mac (not a Chromebook figure); single 117–200 ms hitches
  right after a debug teleport when several interiors stream at once (not
  seen while walking).
- **Delegation:** sim and presentation by Codex (accepted after review);
  Claude tuned land use, fixed harness strafe/regex bugs, inspection wording
  and Tactical's undiscovered blocks. A peer session fixed the Tactical label
  callback.
- **Not playtested.** Questions: is the city readable on foot (getting
  lost?), are 2 levels per building enough, is "zombies inside" a fair claim
  gate, do the archetype trade-offs show in the card, is the regular grid
  too obvious?

**Survival Campaign — first playable slice (2026-12-28, latest).** The
user's 20-section "Survival to Civilization" plan, assessed and amended
(DESIGN_DECISIONS top entry; SPEC §17). This slice is the plan's §19
demonstration; Milestones 4–6 are roadmap (§17.12).
- **Title:** Zombie Siege offers Survival Campaign (primary) and Classic
  Siege. Survival needs WebGL. Classic is unchanged (v13 saves, keep at
  30,30, render-only Commander); Survival saves are v14.
- **Play:** alone on a refuge roof with a crowbar, first-person by default.
  Sim-owned body: WASD/Shift/mouse, door ↔ roof transitions (F ascend), no K
  teleport, 1× in first-person. Crowbar 3 hits per shambler, stagger,
  stamina; zombies notice, chase, attack; death → defeat card → checkpoint.
  E: search caches, deliver, clear rubble, build, repair, contact/give/
  follow survivors, claim; R radio; I inspect; **G secures an entrance**
  (never E: the HQ door is its first entrance). Five survivor groups with
  SOS / Morse flashlight / smoke / radio / word-of-mouth clues; joining makes
  civilians. Refuge + 4 HQ candidates (apartment, warehouse, office,
  supermarket) with an inspection card; claim moves the keep anchor;
  securing all entrances establishes the HQ, unlocks building, starts the
  horde clock (first horde ×0.25). Soldiers are converted civilians.
  Objectives strip in both views; Tactical draws the player, survivors,
  caches, candidates and entrances.
- **Code:** sim `src/sim/zombie/player.js`, `survival.js`; views
  `src/render/zombie3d/survival-world.js`, `survival-art.js` (Claude art),
  `src/ui/zombie-survival-hud.js`, `zombie-survival-view.js`.
- **Tests:** `npm run test:zombie` 786/786; `npm test` 1077/1091: the 13
  known Frontier failures plus the flamethrower timing budget
  (`zombie-specialists.test.js`), which also fails on 8fe5d2b (pre-Survival)
  on this Mac: a machine-dependent budget, not a regression. `npm run e2e`
  65/65 (Apple A18 Pro, Metal) incl. 7 new `zombie-survival.spec.js`;
  `tests/visual/zombie-survival.spec.js` (6 shots) reviewed at 1366×768;
  Classic commander art shots unchanged.
- **Delegation:** sim slice by Codex (accepted); presentation slice by Codex
  stopped on a usage limit near the end and Claude finished it (harness
  count, Morse blink, viewmodel scale, prompt priority, notice wording).
- **Not playtested.** Questions: is the first rescue findable without the
  objectives strip? Is melee fun or just clicking? Does anyone stay at the
  refuge? Are 9 typed buildings enough for a 64×64 city? Placeholder art
  (not yet Claude-authored): cache crates, entrance planks, candidate
  markers. Survivors wait outside their building's door rather than inside.

**Keep, commander and planning update (2026-12-28).** The user's
7-section plan plus mid-task art decisions (DESIGN_DECISIONS 2026-12-28, three
entries; SPEC §16.40 area, §16.46, §16.47).
- **Commander walks the settlement:** E at the roof hatch descends, E at the
  door (facing the keep) ascends, K returns to the roof; Shift sprints.
  Collision on completed geometry only (open gates pass, closed block; stairs,
  walls, walkways, bridges, salvage roofs); relocation when the world changes
  underfoot. Pure movement in `src/render/zombie3d/space.js`.
- **Keep:** a fortified concrete apartment block with a low roof parapet
  (no crenellations, no level-3 screen). The garrison fires from top-storey
  windows (sim stand 2.4, eye 3.5); capacities 4/6/8/10/12 unchanged; unused
  window slots are plated over. Garrison flag on the NW corner, both views.
- **Blueprints:** every conversion of a finished piece also works on its plan
  (catalog difference, labour carried in seconds); gates/stairs/spans can be
  planned on unfinished supports; spans wait for supports and are cancelled
  with a refund if one is lost; undo/redo cover it.
- **Rifleman:** the basic soldier is shown and named Rifleman (internal kind
  `archer`); tracers and muzzle flashes; Tactical windows show rifle barrels.
- **Steel walls** look like junk ramparts (corrugated sheet over debris);
  concrete walls and stairs are cast concrete.
- Tests: `npm run test:zombie` 753/753 (one timing-budget test,
  flamethrower ms/tick, failed once under parallel load and passed on
  rerun); `npm run e2e` 58/58 on hardware Chromium (Apple A18 Pro, Metal);
  screenshots from `tests/visual/zombie-keep-windows.spec.js` and
  `zombie-commander-art.spec.js` reviewed at 1366×768. Blueprint
  no-minting also checked by a 10 000-operation random run (not committed).
- **Not playtested.** Questions: does the window garrison's dead ground
  behind a close ring wall make it too weak (static test: 19 → 0 kills with a
  ring 1-2 tiles out)? Is walking the ground useful or just scenery? Do
  players find E at the hatch? Do conversions on plans feel natural?

**Commander Mode (2026-12-27).** A first-person 3D view (Three.js
r188, vendored in `vendor/three/`, lazy-loaded) of the same Zombie Siege
campaign; Tab / the map's "Commander view" overlay / the HUD switch views
without touching the clock or pause. Commander walks the keep roof, picks
units and structures with a crosshair, issues the Tactical orders, and has
its own HUD. SPEC §16.47; DESIGN_DECISIONS 2026-12-27 (frozen contract, art
direction). Code: `src/ui/zombie-perspective.js`, `src/ui/commander-hud.js`,
`src/render/zombie3d/` (world/fortress/scenery/skyline/materials/atmosphere/
models are Claude's art; entities/motion/effects/picking/commander are
Codex's). Default view is Tactical (user's plan said Commander; amended).
Tests: `test/zombie-commander.test.js`; `tests/e2e/zombie-commander.spec.js`
(switching, pause, pose, leaks, fallback, orders, 900-zombie sample);
`tests/visual/zombie-commander.spec.js` and `zombie-commander-art.spec.js`
(review cameras, legacy map, level-5 keep, horde, figure line-up). `npm run
test:zombie` green; `npm run e2e` 57/57 (Apple A18 Pro, Metal); 900 zombies
60 fps on this Mac (not a Chromebook figure). **Not playtested.** Questions:
is roof-only movement enough to feel present? Is the crosshair order flow
discoverable? Does the haze hide too much of the far settlement?

**Keep garrison defence (2026-12-24, latest).** Undeployed archers and
snipers fire from the keep's firing positions: 4/6/8/10/12 by completed keep
level (`CONFIG.zombie.garrison`; level 5's 12 is provisional). Positions sit
on the parapet round all four faces, each covering only its own face's
half-plane. Each one is a real reserve soldier using the deployed soldiers'
firing code (`fireWeapon`), with its own cooldown and rounds. Flamers stay in
reserve. Return to keep / Recall Garrison now **walk** to the keep door; a
soldier joins the reserve only on arrival (instant only in headless
fixtures). Garrison tab: Keep Garrison block + Recall Garrison; map: defender
figures, their arrows, a KEEP a/c label. New `src/sim/zombie/garrison.js`;
SPEC §16.46; DESIGN_DECISIONS 2026-12-24. Tests: new
`test/zombie-keep-garrison.test.js` (12; mutation-checked: 5 fail with
capacity/arc broken); `npm run test:zombie` 729/729; `npm test` 13 known
Frontier failures only; `npm run e2e` 46/46 (Apple A18 Pro); screenshots
`tests/visual/zombie-keep-garrison.spec.js` reviewed. **Not playtested.**
Questions: does a 4-position keep make early hordes too easy (an undeployed
garrison now kills)? Is "Return to keep" walking clear to players? The
coverage overlay ignores keep positions (known limit).

**Direct civilian control (2026-12-23, latest).** Click a civilian, then click
the map: ground moves, rubble clears, a site gathers, a farm farms, a
blueprint builds, the keep shelters (menu with Deliver / Help build when
relevant). Shift-click and box select groups; group orders spread and respect
capacity. Repairs stay the instant purchase (deferred). Left click orders,
right click cancels (plan's right-click amended). New:
`src/sim/zombie/civilian-commands.js`; order kinds farm/build/deliver and
`order.resume` in `work.js`; staffing counts ordered farmers/builders
(`civilians.js`). SPEC §16.45. Tests: `test/zombie-civilian-control.test.js`
(11), a UI controller test, `tests/e2e/zombie-civilian-control.spec.js`
(real mouse), screenshots `tests/visual/zombie-civilian-control.spec.js`
reviewed. Not playtested.

**Resource-based keep progression (2026-12-23, later).** Keep upgrades no
longer need a siege: previous level + scrap + builder crew > 0 + build time
(DESIGN_DECISIONS same date; SPEC §16.42 revised). Toast "Keep Level N upgrade
affordable" once per siege when affordable. Enemy progression proven
independent of keep level. Tests: `npm run test:zombie` 705/705; `npm test`
13 known Frontier failures only; `npm run e2e` 45/45 (Apple A18 Pro).
**Open balance question:** 1 500 starting salvage buys keep Levels 2+3 at
once, so snipers and charges can be fielded in horde 1. Not rebalanced (user
asked not to). The siege-based wording in the entry below is superseded.

**Keep-based technology, worker-built keep upgrades, sealed-keep hordes,
buried streets (2026-12-23).** The user's 26-section plan, accepted with
amendments (DESIGN_DECISIONS 2026-12-23; SPEC §16.42-16.44). Save stays v13.
Implemented by Claude directly (user: "do yourself").
- **Hordes** now arrive when the countdown ends however sealed the keep is
  (cause: `stepHorde` held at 0 on `groundReadiness`). Readiness is advisory
  ("SEALED · HORDE WILL BREACH"). Spawns avoid non-walkable entry tiles.
- **Technology by completed keep level**: L1 basics + all commands; L2 high
  walls/gates/stairs; L3 snipers, charges, connectors; L4 bridges,
  drawbridges, flamethrowers, fire conditions; L5 capacity only. Sieges only
  make the next upgrade available. Locked tools stay in the palette with
  `Keep N` and the reason. Command slots still follow sieges.
- **Keep upgrades** are a `kind:'keep'` blueprint (30/45/60/90 s for one
  builder), paused by the alarm, keep damage or nearby zombies; cancel refunds
  the usual share; scaffolding and a progress bar on the map; keep panel shows
  progress, ETA and cancel. Fixtures/sandbox upgrade instantly.
- **Urban v2** (`urbanVersion: 2`, new campaigns): about two thirds of street
  tiles buried irregularly; only 5% of road rubble pays scrap (map total
  6 704 → 6 674); junction crash wrecks; derived surfaces (`surfaceAt`,
  `reclaimedDepth`); reclaimed soil/gravel settlement; foundations, traffic
  lights, streetlights, barriers, weeds; burned/overturned/buried wrecks.
- Tests: `npm run test:zombie` 703/703 (new `zombie-sealed-horde`,
  `zombie-keep-construction`, urban v2 cases); `npm test` 13 failures, all the
  known Frontier ones; `npm run e2e` 45/45 on hardware Chromium (Apple A18 Pro;
  the old "tabs retain selection" failure did not recur). Screenshots from
  `tests/visual/zombie-keep-wasteland.spec.js` reviewed at 1366×768. Terrain
  cache rebuild 10 ms (was 5.8 ms on the same map); it rebuilds only on
  rubble, fog or building changes.
- **Not playtested.** Questions: is level-1 technology enough to survive to
  Siege 3? Do players find the keep upgrade (toast says "select the keep")?
  Are 350 scrap + builder time competitive with walls? Do buried streets make
  horde routes less readable?

**Continuous campaign, worker construction, urban wasteland (2026-12-22).**
The user's continuous-gameplay plan, accepted with amendments (DESIGN_DECISIONS
2026-12-21/22; SPEC §16.39-16.41). Save v13. **Entries below that mention
preparation, sieges, Start Siege, fast-forward or aftermath describe the old
phase model. That model is gone in Zombie Siege, though some internal names
remain as aliases.**
- **Live phase only:** horde countdown (300 s, restarts after each defeat),
  ambient wanderers and roaming groups, alarm (A key) with self-preservation,
  non-modal horde report, checkpoint restart, saves skipped mid-horde.
- **Blueprints** (`src/sim/zombie/blueprints.js`): placements, upgrades and
  conversions are built by the Builders crew (default 3). Cancel refund
  cost×(1−0.25×progress); completed structures refund 75% × health. Fixtures
  use instant construction (`setInstantConstruction`, `zombieGame({instant})`).
- **Urban maps** (`src/sim/zombie/urban.js`) for new campaigns: street grid,
  open lots, wrecks that pay scrap, render-only props. `mapStyle: 'classic'`
  keeps the old byte-identical generator.
- Tests: `npm run test:zombie` 688/688; `npm test` 680/693 (13 known
  Frontier failures); `npm run e2e` 44/45. **"tabs retain selection and exit
  build tools" fails 3 of 3 runs**, also on the stage D commit. It passed
  earlier, so it may be flaky or environmental. Open.
- **Not playtested.** Balance is untested: horde interval, ambient density,
  build times, builder crew size and wreck scrap. The urban map was checked
  only from screenshots.

**Military progression, scent and fertile land (2026-12-21).** The user's
18-section plan, accepted with amendments (DESIGN_DECISIONS same date; SPEC
§16.35-16.38). Save v12.
- **Keep levels 1-5** (Siege 1/3/5/7/9; 350/600/900/1300 salvage, prep only):
  military cap 12/16/20/24/30 for all soldier kinds; HP/door multipliers
  (current HP rises by the delta, never a repair); taller keep and weapon
  mounts are visual only. Soldiers no longer use housing (keep civilian
  housing 8). Archers cost 20 food, no salvage.
- **Scent** (`src/sim/zombie/scent.js`): 2×2-tile sparse grid from civilian
  activity, half-life 150 s, prune 0.05, runs in prep/siege/aftermath only.
- **Investigation** (combat.js): ≤20% of zombies, ≤6 per asset, 8 s dwell /
  25 s cap, exhausted per zombie, halves scent; per-siege shared damage
  budgets (farm 40%, house 25%, buildings 15%, scrapyard 10%), floor 10%.
- **Condition:** damaged houses give half housing; salvage buildings gather
  slower. **Fertile land** +50% farm yield, shown on explored tiles.
- Results card "Scavenged by the horde"; inspectors show condition, scent
  level, investigation damage; once-per-siege warnings.
- Tests: `npm run test:zombie` 657/657 (plus controller prune fix); `npm test`
  680/693 (13 known Frontier failures); `npm run e2e` 45/45 on GTX 1080.
  **Pushed before a visual review at the user's request:** keep level art,
  fertile tint and new inspector lines have not been screenshot-checked. No
  UI read-model tests for the new inspector/report lines. Not playtested.
- Playtest questions: is 12/12 at the start too tight? Do keep upgrade costs
  compete sensibly with walls? Does investigation damage feel fair, and do
  players notice it? Are fertile patches (radius 6-9) too generous?

**Preparation fast-forward, roof stairs on rubble, siege evacuation
(2026-12-21).** The user's three-part plan, accepted with amendments
(DESIGN_DECISIONS same date; SPEC updated).
- **Start Siege fast-forwards** the remaining preparation through the real
  `stepPreparation` tick (`api.zombie.finishPreparation({maxTicks,
  continuation})`), ignoring pause, then starts the siege through the normal
  path. The UI runs it in ~10 ms chunks per frame with a "Finishing
  preparation…" indicator and input blocked, then a summary toast. Readiness
  is checked first; a non-saved `prepFinish` guard stops re-entry and the
  natural tick. Full 120 s ≈ 209 ms headless. Equivalence with the natural
  countdown is a whole-state `deepEqual` test.
- **Mandatory evacuation:** `startSiegeEvacuation` (work.js) replaces
  `startEvacuation` + siege-time crews. Every living civilian walks to its
  shelter (own house or keep) through the friendly graph; status
  evacuating/sheltered/blocked; blocked replans only on graph revision;
  civilian orders refused in the siege; loads stay carried (no credit at
  siege start or Continue); job/site/order kept and resumed in the aftermath
  shift (invalid ones fall back to idle/auto). Farm harvest is still the
  per-siege lump at Continue.
- **Roof stairs:** Stairs/High Stairs on an empty tile (rubble or cleared)
  whose opposite side is a matching-height salvage roof (standard ↔
  depot/warehouse, high ↔ factory/office), full catalog price, rubble kept,
  clearance skips the tile. Wall/walkway conversions unchanged; walls, gates
  etc. still need cleared ground.
- Tests: `test/zombie-siege-evacuation.test.js` (new), fast-forward tests in
  `test/zombie-active-prep.test.js`, roof stairs in the same file and
  `test/zombie-rubble.test.js`. `npm run test:zombie` 621/621;
  `npm run e2e` 45/45 on hardware Chromium. Not human-playtested.

**Preparation gates and manual-only preparation pause (2026-12-20).** The
user's two-part plan, accepted with amendments (DESIGN_DECISIONS same date;
SPEC §16.33). Automatic gates now run in preparation, so civilians and
walking soldiers cross them both ways (the old prep rule in `tickGates` held
them shut and stranded scavengers). A gate mode command on an empty passage
in preparation still closes instantly. A civilian's in-progress timed step
survives graph revisions. Preparation pauses only for the manual
Pause/Resume [P] beside the countdown, the system menu and modal
confirmations; tools, orders, selections and tabs never pause. New
`test/zombie-prep-gates.test.js` (10; 8 of 9 original cases fail on the old
code). `npm run test:zombie` 607/607; `npm test`
679/692 (13 known Frontier failures); `npm run e2e` 45/45 on hardware
Chromium (GTX 1080, D3D11). The 1366×768 paused-HUD capture was reviewed.
Known, pre-existing (fails identically on the previous HEAD):
`tests/visual/zombie-wasteland.spec.js` fog-approach fixture expects an
explored-but-not-visible tile that physical deployment no longer produces.
Not human-playtested.

**Active preparation, civilian control and elevated salvage buildings
(2026-12-20).** The user's 15-section plan, accepted with amendments
(DESIGN_DECISIONS same date; SPEC §16.31–16.32). Save v9.
- **Preparation runs** on a 120 s HUD countdown (Pause [P], 1×/2×/4×, Start
  Siege early); the siege starts by itself at zero, or holds while no route
  reaches the keep. Civilians work, soldiers walk to posts, fog grows.
- **Pause** (`pauseState`, `setAutoPause`): since §16.33 only the manual
  pause, the system menu and modal dialogs hold the clock. Paused time is
  dropped.
- **Deployment walks** through the friendly graph; posts are recorded at once.
  Headless fixtures use `setInstantDeployment` (never set by the game).
- **Fog** only in running time; orders, construction and loads never reveal.
- **Civilians** are clickable (after soldiers): panel + Move / Clear rubble /
  Gather at site / Return to shelter / Resume auto; orders and carried loads
  persist in saves.
- **Clearance:** drag = rectangle, Shift+drag = line; label shows yield.
- **Rubble under a corpse pile adds 5 bodies** of ramp height (9/14 standard,
  17/22 high).
- **Salvage buildings:** depot/warehouse (standard roof), factory/office (high
  roof) are 3×3 solid blocks with walkable roofs; scrapyards stay open.
  Free, repairable, not demolishable; collapse drops occupants.
- Tests: `test/zombie-active-prep.test.js` (16). Main loop: `src/main.js`
  calls `api.zombie.prepTick(SIM_DT)` per accumulator step in preparation.

**Zombie Siege wasteland reclamation and economy overhaul (2026-12-20).**
The user's 12-section plan, accepted with amendments (DESIGN_DECISIONS
2026-12-20 "Wasteland reclamation and economy overhaul"; SPEC §16.28–16.30).
- **Rubble** covers the map beyond a ragged cleared disc about 12 tiles from
  the keep (new campaigns only; bare test layouts stay clear). It slows every
  ground unit (×0.65) and weights the horde's routes, so cleared ground draws
  zombies.
- **On rubble:** walls, gates, stairs, connectors, trenches, barricades and
  buildings are refused. Walkways, walkway stairs, charges and spans are
  allowed. The Steel Wall tool converts a walkway once its tile is cleared.
- **Farms** are 4×4 with unchanged yield and workers. Walkways unlock at
  Siege 1.
- **Economy:** killing zombies pays nothing (corpse clearance only).
  Salvage comes from the 300 victory reward, rubble clearance (2 per tile) and
  six salvage sites. The near site starts discovered and staffed.
- **Civilian work.** Crews work only in sim time: during the siege, walking
  the friendly graph including walkways and retreating when threatened, and
  in a 120 s aftermath shift run headlessly at Continue. The player designates
  tiles (Clear Rubble: click, drag, Shift+drag rectangle) and sets crew/site
  targets in Economy.
- **Fog of war** has three states. The keep sees 14 tiles, civilians 3,
  soldiers 8, snipers 12, +3 on decks. It never changes the simulation;
  hidden zombies, heaps and alerts are not shown, and zone counts use visible
  zombies.
- **Save** v8 (rubble, sites, designations, explored fog), with migration
  that keeps old layouts legal.

Implemented in routed slices: Codex did terrain, work and fog. Codex ran out
of usage during the interface slice, and Claude finished it (fog/alert leak
rules, line-drag chip, aftermath toast, rubble and fog art) and did the
balance pass (shift 60→120 s, load 15, 1 s/salvage). The hardware target is
desktop (user, 2026-12-20), not Chromebook.

Verification: `npm run test:zombie` 581/581. `npm test` 679/692; the 13
failures are the known pre-existing Frontier ones. `npm run e2e` 43/43;
the wasteland visual captures pass, and the 1366×768 renders were reviewed
by Claude (rubble vs cleared ground, sites, designations with progress, fog
states, 4×4 farm). 900-zombie probe: 119 FPS, worst frame 36 ms, 758 live,
fog and rubble on (hardware Chromium, GTX 1080, D3D11). Not human-playtested.

**Zombie Siege walkway stairs, walkway corpse ramps, walkway connectors
(2026-12-20).** Three user plans, reviewed and amended (DESIGN_DECISIONS
2026-12-20 "Walkway stairs, corpse ramps onto walkways, walkway connectors";
SPEC §16.25–16.27). The Stairs tool converts a walkway tile into a solid timber
`walkwaystairs` (5 salvage premium, 90 HP, one entrance onto uncovered
ground, unstair reverts). A heap of 14 on a walkway's own ground tile ramps
zombies onto its deck (`ramp` edge, `rampRevision` bump, red pulse and
"walkway: corpse ramp climbable" alert). Walkways now anchor bridges and
drawbridges, and the connector tool converts walkway tiles.
`collapseUnsupported` settles repeatedly, so a span falls with its walkway.
The shared `isStairPiece`/`isWalkwayStair` predicates live in graph.js, and
`stairEntry` takes a `timber` flag. New tests: `zombie-walkway-stairs` (9),
`zombie-walkway-ramps` (6), `zombie-walkway-connectors` (7). Stair edge, ramp
revision and collapse cascade were mutation-checked. The old "walkway never
anchors a bridge" test was replaced by its opposite, a decision the user
reversed. Implemented by Claude directly (Codex in a usage-limit window).
`npm run test:zombie` 518/518. `npm test` 676/689: the 13 failures are all Frontier/castle tests and fail identically on the unchanged HEAD (checked in a clean worktree, 42/55 in those files). `npm run e2e` 40/40, `npm run e2e:visual` 7/7.
Hardware-Chromium screenshots at 1366×768 (GTX 1080, D3D11) were reviewed:
network joins, the stair ghost, zombies climbing a heap onto a walkway. Not
human-playtested. Known, pre-existing: with the Stairs tool, two chips
overlap beside the cursor.

**Zombie Siege elevated walkways (2026-12-20).** The user's 11-section
walkway plan, accepted with amendments (DESIGN_DECISIONS 2026-12-20; rules
SPEC §16.24). New `walkway` piece: Siege 3, 6 salvage/tile (60% of a wall),
90 HP, line-dragged on open ground. It is a thin deck at height 2 (ground stays
walkable, sight and arrows pass beneath; heaps beneath ramp onto it since §16.26). It joins any
height-2 deck, and the keep roof through keep-join. Access is from wall stairs, walkway stairs
or the keep roof. Pillars stand on every other tile (`pillar`, derived for
old pieces). A span tile falls when the pillars or wall it rests on are lost.
Ground zombies wear only manned tiles (`walkwayWear`) and never stop for it.
Falls drop soldiers with 10 damage. Walkways burn (bridge anchors since §16.27).
`foundationTiles()` prepares for rubble. Resource sites, roads and elevated
civilian logistics are deferred (they do not exist yet). Implemented by Claude
directly: the router found no other worker ready. New
`test/zombie-walkway.test.js` (10, wear and collapse mutation-checked).
`npm run test:zombie` 496/496. `npm run e2e` 40/40 and `npm run e2e:visual`
7/7 on hardware Chromium (GTX 1080, D3D11). The 1366×768 walkway battle
screenshot was reviewed. Not human-playtested.

**Zombie Siege economy, construction and deployment overhaul (2026-12-19).**
DESIGN_DECISIONS 2026-12-19 "Economy, construction and deployment overhaul";
SPEC §16.18–16.20, §16.23. Idle civilians staff farms automatically
(`autoAssignWorkers`, prep only, event-driven); per-farm worker targets
(`zombie.farmTargets`, saved) are the manual override, set in the farm
inspector. Repair replaces Replant (farm = one building, old replant price,
undoable, closes the restore-then-demolish refund exploit); Repair All
includes farms. Sidebar tabs are Defenses · Economy · Garrison under a pinned
preparation toolbar (Undo · Redo · Repair · Repair All · Demolish; options
collapsed; "Repair Affordable" when short). Recruit buttons show salvage,
food, housing and refusal reasons (`api.recruitQuote`); "Recruit Civilian"
lives in Economy. Clicking the Keep in preparation opens Economy. With
soldiers selected every tile is a destination, so house-roof posting works;
the Soldier Post button is gone (drag from a walkway or selected soldier posts
a line, drag from ground box-selects). Implemented by Codex in two routed
slices, reviewed and finished by Claude. `npm run test:zombie` 486/486;
`npm run e2e` 39/39 and `npm run e2e:visual` 6/6 on hardware Chromium (GTX
1080, D3D11); 1366×768 and 1920×1080 sidebar screenshots reviewed. Not
human-playtested.

**Zombie Siege starting settlement (2026-12-19).** DESIGN_DECISIONS
2026-12-19 "Starting settlement"; SPEC §16.23. New from the title screen
starts with one free, complete House (3–6 tiles from the keep's edge) and
Farm (5–9), placed from a fresh `settlementSeed` on its own generator. The
siege seed, encounters, resources and units are unchanged. Starting pieces
refund nothing; repairs are priced normally. Fixtures, debug sandbox and
saves stay bare. Enclosing the settlement costs 490–950 of the 1500 salvage
(median 650). New `test/zombie-starting-settlement.test.js` (9 tests,
mutation-checked), plus one e2e spec. `npm run test:zombie` 479/479.
Not human-playtested.

**Zombie Siege build-first sidebar (2026-12-19).** DESIGN_DECISIONS
2026-12-19. Announced entries, the empty economy box on Build, Unlocks and
Overview are gone. The build palette fills the sidebar height, from 634px at
1366×768 up to 946px at 1920×1080, and is the only scroller. New tools are
announced once per siege by a passive 8-second map toast. The siege
announcement is the preparation status line. `npm run test:zombie` 470/470.
`npm run e2e` 36/36 on hardware Chromium (GTX 1080). Screenshots reviewed at
1366×768, 1280×720 and 1920×1080. Not human-playtested.

**Zombie Siege collapsible sidebar, Esc menu, Keep-climbing diagnostics
(2026-12-18).** DESIGN_DECISIONS 2026-12-18. Clicking the active Build /
Economy / Garrison tab collapses the sidebar to a 52 px rail. The battlefield
then widens: its logical width follows the theater aspect, 1.6–2.4, with
height fixed at 800. Selecting something re-expands the sidebar, and alerts
float over the map while it is collapsed. A topbar "Menu [Esc]" button
replaces ⚙/♫. The menu holds Resume, Sound, Debug drawer, Return to title and
Controls. Esc cancels the innermost unfinished action first (unchanged chain;
`cancel()` now returns whether it cancelled anything) and opens the menu only
when idle. Right-click never opens it. Opening the menu in a siege pauses the
battle, and Resume restores the previous 1×/2×/4× speed. Keep climbing: new
`test/zombie-climb-{tracker,probe}.js` plus `zombie-climb.test.js` (15 tests)
over scenarios A–I. No climbing bug was reproduced, and no sim code changed.
`npm run test:zombie` 470/470. `npm test` 673/686, the same 13 Frontier
failures. `npm run e2e` 36/36 on hardware Chromium (GTX 1080, D3D11). The
1366×768 screenshots (expanded, collapsed, menu, siege) were reviewed. Not
human-playtested.

**Zombie Siege progressive trenches, crossing congestion and Repair All
categories (2026-12-16).** The user's 10-section plan, accepted with
amendments (DESIGN_DECISIONS 2026-12-16 "Progressive trenches…"; rules SPEC
§16.22). Trench entry, exit and inside speed now scale with fill quarters
(0.6/2.2 s and 60% empty → nothing when full). A delay is added to the walk,
so empty trenches hold about 2 s longer than before. Steps between trench
tiles climb or drop their depth difference. Soldiers finish a transition under
way when fill revises navigation. No indefinite trench stall was reproduced
(headless probe `node test/zombie-trench-probe.js [layout]`, nine layouts).
The real faults were full trenches keeping their penalties and the horde
funnelling into one column. Fix: a trench-only congestion field, refreshed
every second, plus a slack in steering. Busiest crossing fell from 0.57 to
0.45 on a single line. Trench art shows depth shrinking; bodies above
capacity heap on top; inspection shows mass, fill and penalties. Repair All
has three toggle chips (Damaged / Ruins / Scuttled, all on): it rebuilds
ruins and restores scuttled connectors at individual prices, bridges after
their anchors, as one undoable transaction that reports skips. Implemented by
Claude directly (the user said no router). `npm run test:zombie` 454/454.
`npm test` ran every non-zombie file: 673/686, the same 13 Frontier
failures. It skipped ten zombie files on Node 24, which pass in test:zombie.
`npm run e2e` 35/35 on hardware Chromium (GTX 1080, D3D11). Trench stages
and the Repair All chips were checked from 1366×768 screenshots. Not
human-playtested.

**Zombie Siege charge default and adaptive scuttle connectors
(2026-12-16).** The user's 9-section plan, accepted with amendments
(DESIGN_DECISIONS 2026-12-16 "adaptive scuttle connectors"; rules SPEC
§16.21). New charges start at threshold 30 (`charge.maxThreshold`; there is no
`defaultThreshold` any more). Saved charges keep their value. The one Scuttle
Connector tool builds on open ground (30), converts a standard wall (20), or
turns a high wall into the new `highconnector` type (48 total, 270 HP, height
3, high-wall breach, ramp and resistance). Conversion is in place on the same
piece, with health % and investment age kept. Mixed drags, a cursor chip with
type/height/price, charge-band ghosts and a raised high-connector sprite are
in. Detonation, conditional orders and saves cover both types (no save format
change). Rubble rules are unchanged (the plug is permanent; zombies ramp
neighbouring walls). Implemented by Claude directly (the user said no Codex).
New `test/zombie-scuttle.test.js` (11) and one e2e spec. `npm test` 731/744
(the same 13 Frontier failures). `npm run e2e` 33/33 on hardware Chromium
(Apple A18 Pro). 1366×768 screenshots checked. Not human-playtested.

**Zombie Siege dismissal, conversion and Repair All (2026-12-16).** The
user's 8-section plan, accepted with amendments (DESIGN_DECISIONS 2026-12-16
"dismissal…"; rules SPEC §16.20). Garrison: Dismiss soldiers and Convert to
civilian, beside Return to reserve, for deployed and reserve selections. Both
ask for confirmation, are preparation only, give no refund and stay out of
undo. Conversion is population-neutral (soldiers and civilians share
housing) and makes idle civilians with fresh IDs. Build: Repair All under the
Repair tool shows the total price. It becomes "Repair What I Can" when short
(keep → defences → access → housing; whole structures, the keep may be
partial). Hovering highlights tiles green (covered) or amber (out of reach).
It is one undoable transaction, writes the normal repair records (so
age-based refunds hold) and skips ruins, farms and charges. Sim:
`api.dismiss`, `api.convertToCivilian`, `api.repairAllQuote`,
`api.repairAll({partial})`; no save change. Implemented by Claude directly
(Codex unavailable). `npm test` 720/733 (same 13 Frontier failures) before
the final UI fix. After it: `npm run test:zombie` 428/428 and `npm run e2e`
32/32 on hardware Chromium (Apple A18 Pro). 1366×768 screenshots checked.
Not human-playtested.

**Zombie Siege instant construction, undo/redo and drag demolition
(2026-12-16).** The user's 10-section plan, accepted with amendments
(DESIGN_DECISIONS 2026-12-16; rules SPEC §16.18). Blueprints, approval, the
labour queue and builder jobs are removed; old saves migrate to v7, refunding
unfinished paid work once. Preparation building is instant (click, or drag a
line) with valid/invalid/unaffordable previews and a cost label. Demolish is a
freehand drag with a red highlight, count/refund label and inline warnings.
Undo/Redo (pinned in the Build tab; Ctrl/Cmd+Z, Ctrl/Cmd+Y,
Ctrl/Cmd+Shift+Z) work on whole gestures through snapshot transactions with a
safety check. History is cleared at Start Siege, Continue, Retry and load.
Refunds come from a per-piece investment ledger: 100% this preparation, 75%
earlier (`CONFIG.zombie.refunds`), × health. Repairs made this preparation
refund at cost, which closes a repair-then-demolish gain. Corpses are untouched.
Implemented by Codex (sim slice, then UI slice and one correction round).
Claude pinned Undo/Redo and fixed the demolish text. After merging with garrison reserve (save v6 → construction v7): `npm test` 708/721 (the
same 13 Frontier failures); `npm run e2e` 30/30 on hardware Chromium (Apple A18
Pro); build/demolish/undo checked from 1366×768 screenshots. Not
human-playtested.

**Zombie Siege reserve and deployment (2026-12-15).** Starting soldiers and recruits remain in reserve until deployed during preparation. The Garrison roster supports selection, map placement, return to reserve, and a warning before starting with soldiers undeployed; reserves remain noncombatants during battle. Drag previews draw translucent copies of the soldiers who will stand on each position, with a "Deploy N" / "Room for N of M" chip. Sim: `state.zombie.reserve` (separate from `archers`), `api.previewDeploy/deploy/returnToReserve`, save v6 (v1–v5 keep their garrison deployed). Survival XP counts deployed soldiers only; posts invalidated by a siege send the soldier to reserve at Continue. Implemented by Codex (sim, then UI); Claude fixed an e2e fixture and replaced the placeholder preview glyph with the real soldier sprite. `npm run test:zombie` 397/397; `npm run e2e` 28/28 on hardware Chromium (GTX 1080, D3D11); screenshots checked at 1366×768. Not human-playtested.

**Zombie Siege gate render crash fixed (2026-12-09).** `TypeError: Cannot
destructure property 'hold' of 'ruleOf(...)'` in every battle frame. Cause:
a gate or High Gate finished by construction left the wall it replaced on
the same tile, and `strainMarks()` passed that wall to `pressureStatus()`.
Fixed at the source (construction removes replaced pieces), in the renderer
(strain marks iterate only intact, closed gates) and in saves (v5 saves with
the leftover wall load, gate only). This is very likely the "Start Siege
freeze" below: under the old loop the first siege frame threw and everything
stopped. Tests: `test/zombie-gate-overlap.test.js`, plus the e2e "constructed
gate" battle test. Both were checked to fail on the old code.

**Zombie Siege sidebar tabs and frame-loop hardening (2026-12-09).** One
sidebar with Build / Economy / Garrison tabs in both phases (DESIGN_DECISIONS
2026-12-09). Map clicks switch tabs by context. Build tools can't stay active
outside Build; Post is Garrison-only. The selection survives tab switches and
Start Siege, which opens Garrison. Recruitment is in Garrison. The reported
Start Siege freeze was not reproduced; the frame loop now survives exceptions
and shows them (`#frame-error`, `window.__frameErrors`); every e2e test
asserts none occurred. `npm run test:zombie` 385/385; `npm run e2e` 24/24 on
hardware Chromium (Apple A18 Pro). Not human-playtested. If the freeze recurs,
the banner text is the evidence to collect.

**Zombie Siege settlement economy, blueprints and civilians (2026-12-08).**
The user's 43-section plan, accepted with amendments (DESIGN_DECISIONS
2026-12-08; rules SPEC §16.18). Gold is now salvage (same numbers). There are food
stores (keep 60, granary 100) and shared housing (keep 20 + houses 4 each, by food
access) in place of capGrowth. 2×2 farms track per-tile crop, trampling and fire.
Houses have walkable roofs (2 posts), a ladder and collapse with fall damage.
Granaries lose only their own food. Harvest happens once per survived siege at
Continue and is guarded against reload or retry. Civilians take jobs by number,
evacuate at Start Siege and die to zombie contact (zombie AI unchanged).
Preparation placement creates free blueprints; Approve charges salvage. Labour
(garrison 64 + 6 per builder) is spent immediately in priority/queue order, and
unfinished work carries over. HUD has Salvage/Food/Population/Work chips. There
are Build/Economy/Garrison sidebar tabs in both phases, building inspectors, Logistics and
Construction overlays, and debug economy tools. Save v5 migrates v1–v4 and
grants `legacyHousing`. New modules: `src/sim/zombie/{economy,buildings,
logistics,construction,civilians}.js`, `src/ui/zombie-economy-panel.js`.
Implemented by Codex in orders A, B (plus two performance passes) and C. Claude
reviewed the work, made small UI text fixes and raised garrison labour 40 → 64
after a siege-1 probe. `npm run test:zombie` 384/384; `npm run e2e` 19/19 on
hardware Chromium (GTX 1080). A real-mouse loop was checked. Not human-playtested;
no Chromebook figure.

**Zombie Siege UI/UX redesign (2026-12-06).** The user's 19-section plan,
accepted with amendments (DESIGN_DECISIONS 2026-12-06, redesign entry and
slice notes). Compact HUD with a phase-action slot (Start Siege + readiness,
or Pause and speed). The Build palette exists only in preparation. Battle
map 77% of the width at 1366x768 (was 62%). There is a context panel: alerts
(src/ui/zombie-alerts.js), a soldier card with a command grid and two-state
stance, inspection and tool cards, group rows, IF/THEN order cards with map
picks, and Controls. The selection is kept after orders. A pending-action banner,
first-time hints (localStorage `zombie-hints`) and a Debug drawer. UI only; no
simulation change. Playwright suite: `npm run e2e` (14 tests, port 5180, machine
lock) and `npm run e2e:visual`. Canyon Keep is not yet in the testing port
registry (TESTING_WORKFLOW section 11); add 5180 there on NolanPC. Not
human-playtested; no Chromebook figure.

**Zombie Siege fortress balance (2026-12-05).** The user's plan, accepted with
amendments (DESIGN_DECISIONS 2026-12-05). Rules: SPEC §16.5, §16.7, §16.17.
- Range rings use combat's `rangeOf()`; flamethrowers show their cone while firing.
  New soldiers are Keep Distance; a fuelled flamethrower waits until 2 steps.
- Flat flying bridges join walls one level apart (+10 G) through a landing cut into
  the higher anchor. It is derived from the live span, never from ground.
- Masonry takes very little from ordinary zombies. Gates fall only to a crowd's
  pressure (or fire and charges): `src/sim/zombie/pressure.js`. A stalemate rule
  lets the last few survivors end a siege.
- Queued zombies now spread along the keep's face. They used to jam in front of an
  open gate, which wall-bashing hid.
- `npm run test:zombie`: 310 pass. Non-zombie: the same 13 Frontier failures. Test
  files run 4 at a time; at 8 the wall-clock budget tests starve each other.
- Browser-verified with real mouse input on hardware Chromium (GTX 1080) at 1366×768
  and 1920×1080: bridge drawing, both factions on the landing, rings, every gate
  stage. 800 zombies at a gate: 50 fps, same as the previous build. No Chromebook figure.
- Not human-playtested. Watch in play: corpse ramps are now the main way in, so is
  a tight ring at the keep too weak and ramp clearing too limited? Do gates hold long
  enough to matter in sieges 1–3?

**Zombie Siege debug sandbox, navigation diagnostics and keep repair
(2026-12-04).** DEBUG / [I] (or Debug sandbox on the title card) opens a
developer panel: any siege with everything unlocked on a copy of the castle,
never saved; seed, restart and reset controls; and overlays plus a click-a-zombie
inspector that read the simulation's own flow field and decisions. Keep HP can be
bought back in preparation (1 G per 5 HP). New: `src/sim/zombie/debug.js`,
`src/sim/zombie/diagnostics.js`, `src/render/zombie-navigation.js`,
`src/ui/zombie-debug-panel.js`, `test/zombie-debug.test.js`. Rules: SPEC
§16.15–16.16. `npm run test:zombie`: 278 pass. Canyon and Castle pass; the same
13 Frontier failures remain. Fifty seconds of Siege 9 (840 zombies) are
bit-identical to the previous build. Browser-verified with real mouse input on
hardware Chromium (GTX 1080) at 1366×768: about 30 fps with 793 zombies inside a
breached ring, panel open or closed. `test/index.js` now lists every zombie file;
seven were missing from `npm test`. Not human-playtested. Watch in play: whether
1 G per 5 HP makes the keep too cheap to lose.

**Zombie Siege automatic gates, selection and camera (2026-12-04).** Gates
and Siege 4 High Gates use Automatic, Hold Open and Locked modes with friendly
route requests, physical opening/closing and obstruction reporting; saves
preserve modes and gate upgrades. The UI adds live gate controls and High
Gate placement/drawing, larger outlined soldiers, shared pointer intent with
forgiving selection and hover feedback, context cursors, a working preparation
camera, off-screen entry arrows, selection/roster focus and clickable alarm
locations. Rules: SPEC §16.13–16.14. Browser-verified with real mouse input on
hardware Chromium (GTX 1080) at 1366×768, 1920×1080 and 1024×640; 100 fps with
700 live zombies, the same as before. Not human-playtested. Watch in play:
whether a horde diverting to a briefly open gate feels fair, and whether High
Gates are worth 70 G.
**Zombie Siege machicolations and downward fire (2026-12-06).** The keep has
machicolations on all four faces. Soldiers on its 8 edge tiles (not the centre)
shoot or spray into the dead ground at its foot through a 'drop' shot: it starts
at the opening and is still blocked by other masonry. Flamethrowers also drop from
standard and high walls, and their range is 3.5 planar tiles (was 2.5). Fire and
corpse rules are unchanged; regression tests were added. Rules: SPEC §16.3 (drop
shots), §16.12; design and verification: DESIGN_DECISIONS 2026-12-06. The sim was
done by Codex, the renderer by Claude. In battle the keep's name box is hidden
(the HUD has its HP). Not human-playtested: check whether keep-edge drop fire makes
the door assault too easy, and whether 3.5-tile flamers now dominate wall bases.

**Zombie Siege campaign progression (2026-12-03).** Ten authored encounters
introduce runners, brutes and fortification unlocks. The Zombie Siege UI
shows locked tools and preparation briefings. Victory Continue pays leadership
XP, and Siege 10 leads into seeded Endless Mode. Save v4 migrates existing
campaigns and preserves their fortifications. Rules: SPEC §16.10.

**Zombie Siege command groups and conditional orders (2026-12-03).** Named
groups, A–D fallback plans, zones, sector/custom alarms and IF → THEN orders
with a deterministic evaluator (`src/sim/zombie/command.js`, `orders.js`,
`zones.js`), the Command panel (O, `src/ui/zombie-command-panel.js`) and a
battle feed. Rules: SPEC §16.11. Order 2 was implemented by Claude after Codex
hit its usage limit.

**Zombie Siege snipers, flamethrowers and fire (2026-12-03).** Specialists
share the archer model (`kind`); snipers (Siege 5) and flamethrowers (Siege 8)
with rounds/fuel per siege, burning zombies with contact spread (capped),
wooden pieces that burn, burned remains, rare screams with subtitles, and fire
fear. Rules: SPEC §16.12. `src/sim/zombie/fire.js`. Whole-campaign test
Siege 1→10→Endless. Browser: 60 fps at 900 zombies with fire on this Mac.
Not human-playtested.

**Zombie Siege access fixes (2026-12-03).** Half walls join visually and are one
vault per connected line. Stairs face the keep by default and report connected /
isolated / blocked. Archer deployment previews the route from the keep or names
the missing link; free wall tops take clicks beside posted archers; one archer
per position. Keep-touching walls can no longer be climbed from the ground.
New module `src/sim/zombie/access.js`. Rules: SPEC §16.9; causes and
verification: DESIGN_DECISIONS 2026-12-03. `npm test`: 454 tests, 441 pass, the
same 13 Frontier failures. Not human-playtested.

**Zombie Siege fortifications, explosives and corpse economy (2026-12-02).**
The user's 8-phase plan, accepted with amendments (DESIGN_DECISIONS
2026-12-02: frozen design, order A details, order B decisions and
verification). Rules: SPEC §16.7 (elevations, stairs, obstacles) and §16.8
(charges, corpse recovery).
- Numeric deck heights: standard 2, high 3, keep roof 3.5. Equal heights
  join; anything else needs a timed stair. Integrated directional stairs
  convert a wall in place (R rotates), including high↔standard
  transitions; v1 saves migrate their stairs.
- High walls (28 G, 270 HP, ramp at 22), half walls (vault 1.75 s, worn by
  zombies), ditches (filled by corpse mass). Line of sight, coverage and
  pathing are height-aware.
- Explosive charge (70 G): proximity (5–30, confirmed over 0.3 s) or manual
  mode. Manual detonation always works. Falloff damage to zombies, archers
  and pieces through the normal destruction path. Blasts scatter corpse
  piles.
- Corpses are fractional mass (Float32). No kill gold: victory pays 300 G +
  floor(recoverable mass). The new results card separates kills from
  remains.
- Order A was implemented by Codex (stopped at its usage limit) and
  finished by Claude. Order B was implemented by Claude directly at the
  user's request.
- `npm test`: 429 tests, 416 pass. The 13 failures are the same known
  Frontier set. Browser-verified on hardware Chromium (GTX 1080): see
  DESIGN_DECISIONS 2026-12-02 order B. Not human-playtested.

**Zombie Siege: horde crowding, standing orders, fallbacks and drawbridges
(2026-12-01), implemented directly by Claude (user: "no router").**
Rules: SPEC §16.4–16.6. Decisions and measurements: DESIGN_DECISIONS
2026-12-01 (horde crowding …).
- Crowds: lanes inside tiles, straight-front flow field, crowding-aware
  steering, waiting at full tiles, soft separation on a tile hash. 900
  zombies on 8 entries: 816/816 distinguishable figures (was 11), about
  0.15 ms/tick.
- Stances: Hold Ground (default; the old Hold folds in) and Keep Distance,
  which withdraws only from zombies with a walking route to it. Fallback
  positions per archer or group (click or drag), shown for the selection
  with status. Used by Keep Distance, Fall Back and routs. New module
  `src/sim/zombie/stance.js`.
- Drawbridges: 45 G/tile, at most 4 tiles, raise/lower in 3 s, exit-only
  while rising, units left on it fall, deck wear, a jammed winch below 35%.
- UI: stance buttons (H), Set Fallback (F) / Clear, Fall Back (B), Drawbridge
  tool, Raise/Lower (G). Successful orders clear the selection unless Shift
  is held.

See Verification for tests and the browser check. Balance shifted (see Known
Issues): crowds no longer hit the keep all at once.

**Zombie Siege archer update (2026-12-01), implemented directly by Claude
(user said "no router").** It covers two user plans. The keep has its own
door and a timed internal stair (zombies must batter the door first, then
climb one at a time). Elevation-aware dead ground under walls and the keep,
with supporting fire from salients. Morale (steady/shaken/routing), panic
retreat by real routes including into the keep, last stands, Hold and Rally.
Group deployment (click-spread or drag along a wall). Box and Shift
selection. Battle group Move/Fall Back/To Keep, which spread the group out
and name the archers that can't go. Right-click/Escape cancel (right-drag no
longer pans). Coverage overlay classes (dead ground, supported, blocked),
per selected archer. Rules: SPEC §16, §16.1–16.3; decisions and
measurements: DESIGN_DECISIONS 2026-12-01. See Verification for tests and
the browser check.

**Still open from that plan: the 13 Frontier failures** (CI run
46273850680, unchanged by this work). Their causes are in Known Issues.

**Zombie Siege gates, flying bridges, corpse heaps and balance (2026-11-29).**
Gates (open/close in prep and battle, preferred breach, closed gates satisfy
Start Siege), flying bridges (anchored spans over open ground, collapse when
an anchor falls), a ground/deck layer split shared by archers and zombies,
area-aggregated corpse heaps in five visible stages with ramp climbing and
pile warnings, and revised balance (1500 G, 180 × 36 HP zombies at 1.35).
SPEC §16 updated; decisions and measurements in DESIGN_DECISIONS 2026-11-29.
`npm test`: 349 tests, 336 pass, the same 13 known Frontier failures.
Browser-verified on hardware Chromium (Apple GPU): siege 1 with a corridor,
gates and bridge — heaps grow, ramps form, zombies climb. Not human-playtested;
probe crossfire with `node test/zombie-probe.js [count] [seconds]`.

**Zombie Siege playable UI and renderer (2026-11-29).** Fourth title mode
with validated New/Continue and preparation autosave; separate canvas,
zoom/pan/overview, drag construction/refunds/repairs, recruitment and posts,
cached coverage/routes/readiness, battle archer selection/orders, scuttling,
pause/speed, HUD and results. Rendering includes batched horde figures,
climbers, corpse ramps, compromised parapets, visible wall defenders and keep
roof occupancy. Built against the frozen SPEC §16 API, without simulation or
observation changes. Existing modes retain their own pipelines. Headless
verification passes; browser visuals and desktop GPU FPS remain unverified.

Castle Builder settlement growth remains as implemented on 2026-11-22
(SPEC §15, save v2; `sandbox:true` retains §14 mechanics). Human playtesting
and browser settlement review remain pending.

**Castle Builder — Your Fortress (2026-11-09): new third title-screen mode,
milestones 1–4 implemented, milestone 5 balance probed headlessly.** One
handcrafted 64×64 map; the player places a permanent keep in a central zone and
builds houses, farms, barracks, stables, armory, blacksmith, depots, roads
(dirt/paved/courtyard), low/standard/high walls, stairs, gates, murder holes,
boiling-oil stations and the existing machinery. Visible porters carry
ammunition/repair batches on a two-layer ground + battlement graph with
danger-aware cached routes, cut-off reports, congestion and adjacency
synergies; a prep supply-route overlay shows ETAs and bottlenecks. Towers run
dry without supply; archers' quivers draw from battlement caches. Heights drive
line of sight and range. Rally the Keep, oil and murder holes are the battle
actions (plus golems, engineer repairs, makeshift construction, priorities).
Three escalating sieges, then generated larger ones; the same castle, damage,
ruins, survivors, stocks and skill points persist; localStorage save/continue.
Separate screen with zoom/pan/pinch/overview camera. Rules: SPEC §14;
decisions and balance table: DESIGN_DECISIONS 2026-11-09. Canyon and Frontier
behaviour unchanged (castle-only branches behind `state.castle`). Not
human-playtested.

**Fortress Engineer & Garrison update (2026-10-25), Phases A–E committed.**
All Frontier-only; canyon campaign behaviour and balance unchanged.
- A: kill bounties are spendable immediately (client funds first, up to the
  120 G emergency allowance, then uncapped bounty), source-separated ledger,
  final pay counts only unspent bounty; gates 130 HP; wall lines auto-insert
  gates on major roads; emergency repair (25%/siege, 3 s damage-free, pay per
  HP at 1.5×, interrupted by hits); per-type breach weights.
- B: engineer creation (name, 6 portraits, accents, presets, 3 points ≤ 3),
  legacy career migration, history and reputation.
- C/D: seeded garrisons (footmen/archers/cavalry, any subset) with briefing
  rosters; keep infirmaries (2 patients, 3 HP/s, 120 HP pool); wall archers on
  a battlement network; cavalry gate sorties with retreat and stranding.
- E: reusable golem walls — manual/auto release, Guard/Patrol, proportional HP,
  BFS return, occupancy-safe reform, 30 s Mechanical-scaled cooldown.
Details and values: DESIGN_DECISIONS.md 2026-10-25 entries; rules in SPEC §13.
Browser smoke at 1366×768 covered creation, briefing roster, golem prep panel,
golem release/reform and a twin battle HUD; no human playtest yet.

Earlier: Frontier geometry budgets and optional 50 G advanced scouting are implemented.
Principal enclosure estimates now fund generated contracts; the handcrafted
treasury is 1950 G (main curtain 1560 G, combined estimates 4200 G). Preparation
shows an advisory budget block. Purchased scouting reports real front strength,
dangerous types and wave directions, persists through retry, and emphasizes
the primary threat at the map edge. Authored sieges without front plans explain
why advanced scouting is unavailable. Canyon and wall-to-tower replacement
remain unchanged. See the latest verification below; older budgets/tables are
historical measurements.

The Frontier Commission slices 1–3 (Milestones A–G) are implemented; generated
contracts now use central castles and multi-directional, unequal sieges with
banded scout intel and edge warnings (see Verification). Accepted
slices 1–2 (22a87bd, c8de882) are extended with four visible engineering skills,
slow UI-owned career progression, seeded contracts for Compact Town, Twin
Settlements and Town + Outpost, deterministic validation/reseeding/fallback,
seed/replay controls, twin-keep results and final balance fixtures. The
handcrafted commission, requests, NPCs, journal, emergency construction and
exact siege retry remain available. Canyon behavior and balance are unchanged.
Slice 3 is implemented and headless-verified; controller acceptance and final
aesthetic judgment have not been performed.

Fortress Engineer milestones 1–4 implemented: bounties, settlement growth,
spiked/golem walls, trigger mechanisms, scout intel, impact feedback and balance fixtures,
on the playable three-siege prototype. Headless validation passes.

## Run
Run `npm start`, then open http://localhost:5180 (or use `start.bat`).
Run headless simulation tests with `npm test`. No dependencies or build step.
For Zombie Siege, use `npm run test:zombie` (simulation and focused UI checks).

## Prototype
- Whole-map Canvas2D castle engineering on the controller canyon, with unchanged
  cliffs, pendulum sites and keep; former rocky ledges are buildable floor.
  Trade roads, gates, integrated towers, repairs, rubble and attack markers remain.
- The player is a hired fortress engineer spending gold on military works.
  Three scripted sieges start with a keep-only settlement of six inhabitants.
  Start Siege requires only the trade road. Preparation construction may
  seal the canyon; the road is checked at Start Siege instead of placement.
  Six inhabitants live at the keep and four per client-owned house thereafter; civilians
  idle at their homes and flee to shelter. Foot soldiers pillage nearby farms
  and houses until destroyed; destroyed buildings cease supplying capacity.
- Continue after victories 1 and 2 rebuilds destroyed civilian buildings for free
  and adds deterministic settlement growth. Ratings weigh surviving inhabitants
  (40), remaining keep HP (30), intact civilian buildings (20), and no enemy at
  the keep (10). Standard/strong/exceptional tiers add 1/1, 2/2 or 3/2 houses/farms;
  food shortages add extra farms. Sites preserve road access and military works,
  avoid pendulum strike bands, and exceptional growth includes an outside-wall
  building when possible. Limited space is reported. Population is 6 + 4 per house.
  A growth overlay announces settlers/buildings; new buildings pulse for eight
  visible prep seconds or until the first successful construction action.
- Deterministic 60 Hz breach-cost pathing, archers, chiselers, powder chains,
  boss windups/slams, inhabitant attacks and victory/defeat.
- Itemized victory/defeat results, every reward and penalty, minimum payout,
  treasury after payout, inspection, Continue, exact pre-siege retry and restart.
  Each enemy pays a bounty once immediately: foot 2, chiseler 3, powder 5,
  boss 100 G, with nearby kills grouped within 0.35 render seconds/two tiles,
  including batched multi-second steps. Measured labels stack vertically and
  larger sums have a slightly larger font. Results
  show bounties as already earned with readable per-type counts, plus rating/tier. Completion is 188/238/50 G,
  payout floor 100 G, with no separate boss bonus. Continue applies only payout
  and preserves military damage; after the third Continue, campaign completion
  displays total bounties and the final contract rating, without further growth.
- Each prep opens a data-backed four-bullet scout report, after settlement growth
  on S2/S3. Intel describes actual enemy counts, escalating chiselers, clustered
  powder and the giant brute without exact spawn times. Dismiss to build; the
  prep footer reopens it. Esc/Enter dismisses the visible report. Growth's visual
  highlight clock pauses while scout intel covers the map.
- Titan's Pendulum manual release, friendly damage, cooldown, ready pulse and
  recharge ring. Enlarged timber/iron A-frame, anchors, rotating ratchet drum,
  double chains, spiked hammer and stronger swing smear. Hit-driven dust/debris,
  capped shared shake and stronger flashes for pendulum-triggered powder chains
  observe existing events without changing damage or collision.
- Cached organic cliff contours and fractured angular rock plates/cracks with
  brighter lips and deep shading. Clear amber strike bands follow the same
  visual contour; orange intersections warn of friendly structure damage.
- Battle HUD, pause, 1×/2×/4× playback, procedural audio and mute.
- Preparation demolition returns the amount actually paid, scaled by remaining
  HP (100% intact, zero for destroyed/free structures). Repair prices retain
  their original base-cost calculation. Walls, gates, spiked/golem walls, launchers and retractable walls
  atomically replace one another for new price minus the old HP-scaled refund;
  only a positive net cost is required. Launchers support canyon towers;
  retractables do not, and exchanges that would strand towers are refused.
  Wall/gate/spiked/golem and barricade tools retain drag-line construction.
- Spiked walls (35 G / 170 HP) deal 12 DPS to every melee attacker with throttled
  hit sparks. Golem walls (90 G / 240 HP) awaken once at ≤50% HP during battle,
  opening their tile and rebuilding flow immediately without rubble or refund.
  The 350-HP defender slams for 35 damage in radius 1.2 every 1.2 s, with 1-tile
  knockback and 0.8 s stun. It stays within 3.5 tiles of its origin and crumbles
  after 30 s or at 0 HP. Enemies can attack it; kills pay ordinary bounties.
  Dormant walls persist with damage, while temporary golems clear between sieges.
  Emergence has cracks, dust, screen shake and procedural audio.
- Proximity sensors (15 G) are invulnerable, walkable tile devices. They detect
  living enemies/bosses within radius 1.5, wait a configured 0/0.5/1/2 seconds,
  then dispatch to up to three linked living devices, with six-second cooldowns.
  Links and configuration survive retries and sieges; demolition/replacement
  removes old IDs. Sensors never affect targeting, road access or enclosure.
- Launchers (70 G / 200 HP) face N/E/S/W and fire only through linked triggers:
  three piercing bolts 0.25 seconds apart, 30 damage each within 0.45 tiles of
  the lane centre, range 12, speed 24 tiles/s, five-second activation cooldown.
  Cliffs and blockers stop bolts; kills pay bounties. Placement/panel rotation,
  clipped lane arrows, visible bolts, muzzle flashes and procedural sound are present.
- Retractable walls (45 G / 200 HP) start lowered every siege, rise in 0.4 seconds,
  hold raised for eight, lower in 0.4, then cool down for six. Only raised walls
  block or take damage. Occupancy prevents rising: enemies, inhabitants or active
  golems within 0.6 tiles (and any occupant in the footprint) wait; 1.5 occupied
  seconds skips activation. Checks continue throughout the rise. Blocking changes
  rebuild flow and clear cached enemy steps; destruction leaves ordinary rubble.
  Continue and retry lower the wall while preserving appropriate snapshot damage.
- The five-category palette groups Fortifications, Wall Upgrades, Mechanisms,
  Special Weapon and Editing, with one accordion category open to reserve height
  at 1366×768. Mechanisms includes Sensor, Launcher, Retractable Wall and Link.
  Keys 8/9/0/L select them; contextual R rotates launchers or selects Repair.
  Link selects sensors/toggles devices; the sensor panel lists links, delay and
  readiness. Prep links draw above structures as outlined 2px iron chains at 67%
  opacity, with endpoint rivets and selected-sensor emphasis. Battle hides links
  except for a brief bright traveling pulse when the sensor fires.
- The Start Siege advisory shows road readiness. Blocked-road hints pulse on
  bordering blocking wall-family pieces/barricades; previews show family net replacement prices.
  Empty sensors and unlinked devices add advisory warnings without disabling Start.
  Houses/farms are absent from the palette. Player placement, demolition,
  replacement and repair cannot change houses, farms or the keep, including
  destroyed civilian sites. Repair all affects military structures only.

## Debug / Harness Surface
New Frontier observations are plain read-only data on the existing live
`window.__game.state`: `skills` (communication/structural/field/mechanical),
`contract.seed`, `archetype`, `generated`, `generation` (attempts, fallback,
rejected reason arrays), `mandatoryObjectives`, `specialObjectives` (location,
mandatory flag, reward/penalty), `frontierMap` and `frontierSiege` for generated
contracts. Results add `keepStatuses`, `specialObjectives[].met` and
`specialPenalty`. Skill helpers in `src/sim/frontier/skills.js` expose numeric
effects; built Class A structures expose the resulting `hp` / `maxHp`, sites
their duration, and devices their actual cooldown/reset timers.

The UI's `window.__frontierCareer` returns an immutable snapshot of `skills`,
`points`, `contractsCompleted`, `contractSession` and `developmentAward`.
`api.frontierSession()` identifies fresh played commissions outside sim
snapshots; it is stable on Retry and advances on fresh starts/restarts.
`createGame({stage:'frontier',generated:true,seed,archetype,skills})`,
`api.startFrontier(options)` and `api.selectStage('frontier',options)` accept
plain contract data. Archetype IDs are `compact`, `twin`, `outpost`, `random`.
Seeds accept uint32 numbers or deterministic text hashes; the displayed
normalized number also reproduces the initial RNG/actor state. Generation's
data-only test hooks `rejectAttempts` and `forceFailure` are accepted by
`generateFrontierContract(seed,archetype,hooks)`; they never bypass validation.

Frontier observations use this same read-only presentation surface:
`state.stageId === 'frontier'`, `contract` (acceptance assessment, requests,
briefing, paid flag, earnings, owner advances, local reputation), `structures`
(owner/value/importance/objectives/promise), `journal`, `skills.communication`,
`guards`, `militia`, `inhabitants` and itemized `results`.
NPC semantic states are read-only observations on `window.__game.state`:
`status` (holding/engaging/returning/retreating/sheltering/sheltered/dead;
civilians idle/evacuating/sheltering/sheltered/dead), `postId`, `postX/postY`,
`targetId`, `hp`, `retreating`, `sheltered`, and bounded path state/revision.
`constructionSites` exposes `type`, footprint, `elapsed`, `duration` and
`status` (building/waiting/waiting_route), removed on completion.
`emergency` exposes `spent` and `cap`; `destroyedClassATiles` records prohibited
same-siege footprints. Caltrops expose `usesRemaining`/`hitIds` and enemies
`caltropSlowRemaining`. Properties/journal expose self-defense deployment,
structure IDs and hired guard IDs. No NPC commands are available in battle.
Raiders expose `propertyTargetId` and `propertyRaidComplete`; property flow
fields are cached by target and flow revision. The UI title uses phase `title`;
the default headless factory still starts in canyon `prep`.

Actions: `selectStage('canyon'|'frontier')`, `startFrontier()`, `returnToTitle()`,
`openBriefing()` / `dismissBriefing()`, `openJournal()` / `closeJournal()`, and
`respondToRequest(buildingId, 'promise'|'decline'|'askMore'|'selfDefend')`.
`guardPosts()` lists named posts; `requestGuards(postId,count)` requests the
desired total there, gated across all reassigned existing guards. Zero returns
that post's guards to the keep. `placeEmergency(type,x,y)` and `place()` in a
Frontier siege create Class B sites; `preview()` provides the same restrictions.
Stage selection returns a boolean; request responses return `{ok, reason?}`.
`createGame({stage:'frontier', seed})` constructs the same deterministic stage.
`retrySiege()` restores the entire pre-siege contract snapshot, including
requests, construction money and conditional workshop advance. `gold` is only
the client's construction budget in Frontier; bounty gold stays in siege stats
and final earnings. Finalization sets `contract.paid` / `results.paid` once,
and never adds payouts to construction gold. Inspecting results leaves the
battlefield and each property's final HP available.

`window.__game.state` is a live getter; UI/render code observes it without
mutation. `api.phase()` retains its phase-string interface. Campaign observations:
- `state.phase`: `prep`, `siege`, `victory`, `defeat`, `complete`.
- `state.siegeIndex`, `population`, `prepGold`, `gold`.
- `state.scoutReport`: null when dismissed; otherwise `{siegeIndex, bullets}`.
  `api.openScoutReport()` / `dismissScoutReport()` are prep-only presentation
  actions. Growth takes visual precedence when both reports are pending; phase
  remains `prep`, and the headless build API remains available. API retry restores
  the snapshot exactly; the UI retry action reopens scout intel explicitly.
- `state.results`: per-siege counts, bonuses, penalties, raw payout, payout,
  `floorApplied`, keep damage, treasury after payout, `bountyGold`, `bountyCounts`,
  `rating`, `tier`. Campaign bounty totals are summed from immutable result history.
- `state.stats.bountyGold`, `bountyCounts` (foot/chiseler/powder/boss); `bounty`
  events expose `entityId`, `enemyType`, `x`, `y`, `amount` and sim timestamp `t`.
- Growth's semantic state is observable through `state.growthReport` (null when
  dismissed; otherwise tier, settlers, houses, farms, outside count, repaired,
  shortage counts, rebuildShortage and buildingIds), `state.growthHighlight`
  (`ids`, `until`, or null), and `state.prepTime`. `state.phase` stays `prep`
  during the report. The UI blocks prep input until dismissal; the public API
  remains usable for headless preparation and snapshots.
- `state.campaign`: `rewardedSieges`, immutable result copies in `history`,
  aggregate `totals`, and `complete`.
- `state.pendulum.status`, `elapsed`, `resetRemaining`, `angle`, `drumAngle`,
  `swingId`, `hitIds`; enemy attack phase, target, windup, stun and slow;
  `keepReached`, `stats.keepReachedEnemies`, schedules, events and flow revision.
- `state.golems`: temporary units with `wallId`, `status` (`active`/`crumbled`),
  `hp`, `maxHp`, `x`, `y`, `originX`, `originY`, `remaining`, `attackCooldown`.
  The consumed wall is absent from `state.structures`; `flow.revision` equals
  `flowRevision` immediately on awakening. Events `golemAwaken`, `golemSlam`,
  `golemCrumble` and throttled `spikeHit` carry positions and entity IDs. These
  observations use the existing read-only presentation/harness state surface.
- Mechanisms use the same live read-only observation surface, `window.__game.state`:
  sensor structures expose `links`, `delay`, `pending` (null or remaining seconds),
  `cooldown`, `flashRemaining`; launchers expose `facing`, `cooldown`,
  `volleyRemaining`, `volleyTimer`, `muzzleRemaining`. Retractables expose `status`
  (`lowered`, `waiting`, `rising`, `raised`, `lowering`, `cooldown`), `elapsed`,
  `waitElapsed`, `cooldown`, `hp`, `destroyed`. `state.bolts` exposes positions,
  direction, origin, traveled distance, `sourceId` and per-bolt `hitIds`.
  `sensorFire`, `launcherFire`, `wallRaise`, `wallLower`, `wallSkip` events have
  timestamps and structure IDs. Existing `flowRevision`/`flow.revision` show
  synchronous raise/lower path updates. These are observations, not harness mutations.

Actions include `place`, `placeLine`, `demolish`, `repair`, `repairAll`,
`startSiege`, `triggerPendulum`, `setSpeed`, `stepSeconds`, `tick`,
`continueCampaign`, `dismissGrowthReport`, `advancePrep(dt)`, `retrySiege`,
`restartCampaign`, previews and capacity checks. `advancePrep` advances highlight
time only in preparation after the report is dismissed.
`place(type, x, y, {facing}?)` atomically exchanges any differing living
wall/gate/spiked/golem/launcher/retractable pieces; `placeLine` exchanges line-enabled
family tools. Prep APIs `toggleLink(sensorId,deviceId)`, `cycleSensorDelay(id)`
and `rotateLauncher(id)` configure mechanisms. `mechanismWarnings()` returns
advisory message strings; readiness remains road-only. Previews expose `replacement`, `replacedType`,
`refund` and net `cost`; matching line tiles are free skips. `readiness()` returns
the shared tradeRoad-only requirement list with `ok` and `message` for
each; `canStart()` and `startSiege()` use that same list. `price(type)` returns
the next placement price, and `blockedRoadTiles()` exposes map hint tiles.
Structures expose actual `paidCost` separately from base `cost` for refunds.
These observations preserve the read-only harness surface; campaign phases and
retry/restart semantics are unchanged.
`stepSeconds` advances simulation independent of playback speed. Retry restores
the exact full preparation snapshot, including treasury, grown settlement,
inhabitants, RNG and pending campaign history. Growth is performed on Continue,
and the next Start snapshots that grown preparation; retries cannot duplicate it.
The third victory's payout is applied by Continue before `complete` is entered.

## Verification

2026-12-01 crowding / stances / fallbacks / drawbridges: `npm run test:zombie`
**86 passed, 0 failed** (21 new: `zombie-crowd`, `zombie-orders`,
`zombie-drawbridge`, plus one UI test). Each new suite was mutation-checked
(separation off, queuing off, ramps ignored, a distance-only threat, a
raised span dropping nobody, a rising span that can be entered) and failed as
expected. Full `npm test` (zombie files now in `test/index.js`): **391 tests,
378 pass, 13 fail**, exactly the 13 known Frontier failures by name; Canyon
and Castle pass. Browser (scratch Playwright under the shared test lock):
hardware Chromium, `ANGLE Metal, Apple A18 Pro`, 1366×768. Screenshots of
prep fallbacks, the Set Fallback drag preview, a siege-3 horde on open
ground and close up, a drawbridge mid-raise and raised, and a later battle.
60 fps (vsync cap) with about 230 live zombies; that is a Mac figure, not a
Chromebook one. Only console error: the favicon 404. Not human-playtested.

2026-12-01 Zombie Siege archer update: `npm run test:zombie` **64 passed,
0 failed** (18 new in `test/zombie-archers.test.js`, 2 new UI controller
tests; existing fixtures updated only where a rule deliberately changed:
dead ground, morale, the stair edge, the door drawing keep-foot zombies).
Three deliberate source mutations (door never secure, no parapet lip, refuge
through zombies) each failed their tests; restored sources pass. Full
`npm test` before adding the zombie files to `test/index.js`: **337 tests,
324 pass, 13 fail**, the same 13 Frontier tests by name. Browser:
hardware Chromium (GTX 1080 via ANGLE D3D11), 1366×768. Screenshots of the
coverage classes, per-archer coverage, box selection, deployment drag
preview, right-click cancel, battle move preview, door damaged/broken, stair
transit and morale markers. No console errors except a 404 (favicon).
Not human-playtested. No FPS measurement.

2026-11-29 Zombie Siege UI: `npm run test:zombie` **30 passed, 0 failed**
(2.19 s reported test duration), including six new controller/storage/render
checks. These verify isolated save validation and storage failure, inverse
camera picking at CSS scale after zoom/pan/overview, drag previews/refunds and
autosave, revision-cached coverage, elevated posts, shift selection, refused
atomic orders, connector detonation and pause/speed. The 600-figure drawing
check confirms batching and read-only observations with a Canvas stub;
the existing 600-zombie simulation benchmark also passes. Neither is a
desktop rendering FPS measurement. No browser run: the project has no
declared npm browser test script. No WebGL renderer string or screenshot
folder was produced. No full suite, build, snapshots or visual baselines run.
2026-11-29 Zombie Siege: `npm run test:zombie` **24/24 pass**. Two deliberate
source mutations (ignore battlement components for aggro; make rubble ground
walkable) caused exactly their matching tests to fail; restored sources pass
23/23; a subsequent scuttle crossing regression brings the final suite to
24/24. The 600-live-zombie smoke test advances 3600 fixed ticks in about
**1.7 seconds** on this desktop (budget 20 seconds). Equal-gold salient/ring
comparison passes. Baseline `npm test`: **305 tests, 292 pass, 13 fail**;
final `npm test`: **329 tests, 316 pass, the same 13 fail by name** (zero new
failures). Exact before/after failure names and mutation evidence are saved
in `test/zombie-verification.json`. No browser/visual tests or build (the
project has no build script) were run.

Earlier Castle Builder siege-1 probe (headless, public API, scripted rally):

| Opening | At siege (day 8) | S1 result |
| --- | --- | --- |
| Do nothing | 9 people, 0 food | win, keep 1680/2200 |
| Forager + woodcutter + 3 watchtowers + house | 10 people, 38 food | win, 2200/2200 |
| + 2nd woodcutter, aimed for a 48-tile palisade ring | ring never affordable (96 timber) | win, 2095/2200 |
| + stonemason, aimed for stone towers | 34 stone; towers/ring unaffordable in time | win, 2095/2200 |

The keep alone could always hold S1 (sandbox keep-only: 1801/2200). Doing
nothing through the economy wins S1, then loses S2 with 6 villagers and no
food. Immigration stays slow in these plans because food sits at 2–5 days of
reserves. No tuning yet.

2026-11-09 Castle Builder: `npm test` **287 tests, 274 pass, 13 fail**. The 13
failures are identical by name to a clean run of the previous commit (ee74868:
265 tests, 252 pass, 13 fail) — all pre-existing Frontier balance/generator/
gate/construction tests, not caused by this change. All 22 new
`test/castle*.test.js` tests pass; two were confirmed to fail when stairs
access and murder-hole targeting were deliberately broken. Browser (headless
Chromium, real mouse input): keep/building/wall placement lands on the
intended tile at zoom 1.25, 0.82 after a right-drag pan, 1.65 with a drag line
and in overview 0.625; save → title → Continue restores the castle; no console
errors; layouts checked at 1440×900, 1366×768 and 390×844.

2026-10-24 geometry budgets / advanced scouting: `npm test` **194 passed,
0 failed**, 202.1 seconds, including the unchanged Canyon campaign and existing
wall-to-tower replacement tests. `node --check src/ui/interface.js` and
`node --check src/render/renderer.js` also passed. No build script exists.

The new suites cover enclosure classification/closure, footprint shape versus
an equally padded rectangle, excluded/scattered outliers, geometry-dependent
archetype formulas and repeatability, occupied-lot avoidance, authored and
fallback estimates, Canyon's unchanged 1000 G, actual weighted front counts,
types/directions/diversions/waves, mutation-free purchase failures, exact 50 G
purchase, unchanged free intel/plan/groups, construction refund separation,
JSON persistence and retry without another charge or refund.

Balance sweep: seeds **1–8 per archetype**, starter skills, **96 complete
contracts**, public previews/purchases/placements/start actions only. Every
full main ring was affordable, buildable and trade-road accessible. Cells
show **wins / 8 · mean assessed value preserved** (including defeats).

| Strategy | Compact Town | Twin Settlements | Town + Outpost |
| --- | ---: | ---: | ---: |
| Main basic enclosure only | 0/8 · 60.3% | 0/8 · 65.1% | 0/8 · 64.1% |
| Scouted fronts: selective walls + towers | 8/8 · 84.9% | 3/8 · 75.3% | 7/8 · 92.3% |
| Reinforced main: full enclosure + towers | 7/8 · 72.8% | 2/8 · 71.6% | 6/8 · 91.8% |
| Distributed walls + towers | 8/8 · 90.3% | 4/8 · 80.4% | 6/8 · 93.7% |

The scouted strategy buys the real 50 G report, spends one quarter of remaining
gold on main-front walls, then adds towers. Reinforced main leaves satellites
exposed; distributed allocates walls/towers across principal settlements
(one principal in Compact Town). All defenses use the real client treasury;
there are no gold injections or schedule edits. Basic enclosure alone is not
an effective killing defense. Twin keeps and outlying objectives remain
difficult; budgets do not make every approach trivially successful. Enemy
counts/composition/HP were **not tuned**.

Legacy seed-1 equal-cost comparisons still pass at their original six/seven
towers via a test-helper limit, preserving their original tactical assertion.
The map-edge check now requires its cost to exceed the treasury, replacing
the obsolete three-budget multiplier. No other old-budget fixtures needed
changes. Handcrafted treasury is 1950 G versus main 1560 G and combined
4200 G estimates; original authored defense fixtures retain their behavior.
The specified dilation is tighter than an equally padded rectangular curtain
on the connected irregular fixture; disconnected farming lobes and road gate
crossings can exceed older unpadded rectangular estimates.

Controller screenshots at 1366×768 (handcrafted and twin seed 274140) checked
the budget block, scout dialog before/after purchase (50 G deducted) and the
PRIMARY edge marker; no console errors. The scout card now hides the purchase
button once bought and omits it where unavailable (handcrafted), keeping
Begin building visible. Human playtest of the new budgets is still pending.
Historical verification below retains its original budgets.

After central castles and multi-directional sieges `npm test`: **174 passed,
0 failed** (110 unchanged Canyon tests, 64 Frontier tests). New
`test/frontier-fronts.test.js` sweeps 30 seeds per archetype: keep ≤7 tiles
from centre (twin keeps ≥14 apart, flanking the centre), all eight directions
and ≥3 plan types per archetype, edge entries ≥8 tiles from districts, every
enemy entering through its front, unequal per-wave shares with a ≥50% main
front; scout reports name every front with no exact figures; the edge warning
fires 5 s before a front's first entry; the handcrafted contract has no fronts.
Controller screenshots at 1366×768 checked prep arrows/labels for all three
archetypes and the battle INCOMING pulse.

| Seed 1 plan (equal cost) | Budget | Spend | District curtains | Map-edge wall | Result | Preserved | Keep HP |
| --- | ---: | ---: | ---: | ---: | --- | ---: | --- |
| Compact, scout-weighted | 827 G | 720 G | 3160 G | 3760 G | Victory | 100% | 2000 |
| Compact, even ring | 827 G | 720 G | | | Victory | 95.3% | 1740 |
| Twin, scout-weighted | 903 G | 840 G | 3200 G | 3760 G | Victory | 81.7% | 1740 / 2000 |
| Twin, even ring | 903 G | 840 G | | | Victory | 68.5% | 440 / 2000 |
| Outpost, scout-weighted | 813 G | 720 G | 3120 G | 3760 G | Victory | 91.5% | 2000 |
| Outpost, even ring | 813 G | 720 G | | | Victory | 86.7% | 1220 |

A 12-seed sweep per archetype: all-in on the main front often lost (diversions
and second waves reach the keep); scout-weighted won 30/36, even rings 28/36,
each beating the other on different seeds — intel helps, no naive plan dominates.

Earlier (generator-variety correction): **170 passed**. The variety test (30 seeds per
archetype: ≥3 terrain patterns, ≥8 keep positions, ≥6 budgets, varied districts,
rivers one four-connected edge-to-edge channel with 1–3 crossings and no porous
gaps) was confirmed to fail against the slice-3 generator before passing.
Generated budgets now span roughly 780–950 G. Slice-3 notes follow. The 22 slice-3 tests cover numerical skills and Canyon
exclusion, career awards/spending/reset/storage failures/retry idempotence,
generator reproducibility and string/numeric seed replay, 30 seeds for each
archetype, clustering/overlaps/spawns/roads/evacuation/objectives, deterministic
rejection/fallback, twin mandatory failure, and balance. All 90 swept maps
generate without fallback. UI and renderer `node --check` checks pass; no
dependencies/build step were added. No browser suite, controller acceptance,
screenshots or aesthetic review were run.

Final deterministic balance measurements (starter skills, except Communication
3 for the negotiated hamlet fixture):

| Contract / plan | Budget | Spend | Equal district curtains | Result | Value preserved | Keep HP |
| --- | ---: | ---: | ---: | --- | ---: | --- |
| Handcrafted / hamlet promise | 800 G | 620 G | 3400 G | Victory | 89.3% | 2000 |
| Compact Town / seed 2 | 720 G | 720 G | 3440 G | Victory | 82.6% | 2000 |
| Twin Settlements / seed 3 | 720 G | 720 G | 3440 G | Victory | 73.3% | 2000 / 1220 |
| Town + Outpost / seed 1 | 720 G | 720 G | 3680 G | Victory | 73.8% | 2000 |

Historical table, measured before the variety correction and before central
castles (generated rows no longer reproduce; see the seed-1 table above).

Generated fixtures choose the first seed with an optional special objective
from initial briefing data, then use public previews/placements to concentrate
towers ahead of keeps. The twin plan allocates two northern and four southern
towers; traces showed the evenly split plan lost the southern keep with its
brute at 69 HP, while the north had no keep damage. Equal curtains mean separate
rectangular wall/gate perimeters, not optimal terrain-assisted construction.

The controlled guard fixture compares identical simultaneous local contacts
on the handcrafted map: two foot raiders at the hill farm and four chiselers
near the keep. It uses real combat/NPCs for 12 simulated seconds with the
normal arrival schedule replaced solely to isolate reassignment. Four keep
guards yield farm liability **180 G**, keep **2000 HP**, **0** arrivals at the
keep; assigning those same guards to the hill farm yields **0 G**, **1646 HP**,
**4** arrivals. Full-schedule traces showed isolated farm guards were overwhelmed
before later raids, masking this specific tradeoff. The hamlet promise pays
**150 G** after Communication 3 negotiation, exceeding the dedicated wall and
tower's **140 G** cost; the full contract wins with the meeting house standing.
No existing balance values were tuned.

Earlier verification is retained below as history; its old map measurements
are not the final slice-3 balance table.

Frontier slice 2 integrated `npm test`: **147 passed, 0 failed**, including all
110 unchanged canyon tests and 37 Frontier tests. `node --check
src/ui/interface.js` and `node --check src/render/renderer.js` pass; no build
step exists. No browser suite, controller acceptance or screenshots were run.

New coverage verifies post defense/return and bounties, Communication reassignment,
bounded wall/gate evacuation, militia retreat, NPC deaths/slam safety, owner
defense placement/hired guards/access/journal, integer money totals, Class A
battle refusal, Class B cost/timing/occupancy, enemy clearance and destroyed-A
footprints, emergency cap/three-site limit, route reservations, no battle editing
or bounty-funded construction, and caltrops damage/slow/exhaustion. A focused
deterministic farm-defense contract completes through normal combat and results:
emergency caltrops reduce assessed orchard loss from **25 G to 2 G**, using the
same paid defense and raid in both runs. The original authored full-contract
distributed/town/empty fixtures still satisfy their victory/loss assertions at
the unchanged 800 G budget.

The first run passed 146/147 with `HARNESS_PRECONDITION_FAILED` in the emergency
benefit scenario: its raider targeted the orchard and never crossed the site.
Position/target/damage traces corrected the fixture's tower coverage and hazard
location; the subsequent integrated run passes. No product assertion was relaxed.

Historical slice-1 verification follows; its old preservation percentages refer
to the smaller settlement and are not measurements of the enriched map.

Frontier slice 1 integrated `npm test`: **129 passed, 0 failed**, including all
110 existing canyon tests with unchanged assertions and 19 new Frontier tests.
The test entry point imports the new suite for Node versions that resolve
`node --test test/` through `test/index.js`. JavaScript syntax checks pass for
`src/main.js`, `src/ui/interface.js`, `src/render/renderer.js` and
`src/render/terrain.js`; no build step exists.

Deterministic Frontier fixtures spend only public construction actions. The
760 G distributed build wins with 93.22% assessed value preserved and the keep
undamaged, fulfilling the merchant promise. The 740 G town-focused build wins
with 84.34% preserved and no keep damage, while losing the eastern farm,
orchard and hamlet cottages and breaking its farmer promise. An empty build
fails the contract. Separate complete rectangular district curtains cost
2480 G versus the 800 G budget; the estimate explicitly does not claim to be
the cheapest possible terrain-assisted defense. Pure damage fixtures cover
pre-existing workshop damage (108/180 HP; assessed 180 G of its 300 G value),
partial/destruction charges, casualties, failure payouts, owner choices,
Communication gates, thank-you caps, idempotence and exact retries.

The first combined run found two fixture assumptions: distributed towers lost
rear brute coverage, and the town build protected the elder's hall while losing
other outlying property. Traced positions and damage events informed the final
forward/rear tower plan and exposed-farm promise; the assertions still require
a real high-preservation victory and a real broken-promise victory.
No controller acceptance, browser suites or screenshots were run/produced.

Final milestone 4 `npm test`: **110 passed, 0 failed**. Earlier development
runs exposed retry snapshot expectations and effects tests while those changes
were in progress; the integrated final run has no remaining failures.
`node --check src/ui/interface.js` and `node --check src/render/renderer.js`
also pass. No dependencies or build step.

New coverage includes render-time merge windows across frames and multi-second
batches, measured bounty-label separation and font scaling, capped shared
shake/particles, stronger pendulum powder-chain flashes, scout report lifecycle,
mechanical S1 viability and repair-only campaign growth/readiness/overlap checks.
Existing deterministic mechanics, growth, bounties and campaign coverage remains.

| S1 build | Cost | Outcome | Keep HP lost | Bounties |
|---|---:|---|---:|---:|
| Reference | 1000 G | Victory | 1300 | 212 G |
| Mechanical trap | 750 G | Victory | 0 | 212 G |

The mechanical fixture uses three towers, spiked walls, a golem wall and a
sensor-controlled launcher; spike-hit, golem-awaken and sensor-fire events all
occur. No combat/economy tuning was needed. The repair-only initial campaign
layout wins S1 (zero keep damage, 212 G bounty), grows into a playable S2 with
the restored road open and no overlaps, then loses S2 (2000 keep damage, 212 G
bounty). It does not earn another growth transition; no defensive extension
or injected gold is used. Shortages are explicitly checked against tier plans.

The affordable expanding campaign reference still wins all three sieges
deterministically without a pendulum; unchanged Siege 1 defenses still lose
Siege 3 with growth. Reference campaign bounties are 212/312/450 G, keep damage
0/0/1820 HP, payouts 363/418/100 G, entering-prep treasuries S2 615 G / S3 965 G,
and durations 219.4/250.9/274.7 seconds. Final keep HP is 180/2000.

No browser suites, controller acceptance checks or screenshots were run/produced.
UI layout at 1366×768 and final aesthetics remain for controller/Claude review.

## Known Issues / Next Steps
- **Survival next:**
  1. Playtest the city and clearance (questions under Status).
  2. Then:
     - §19.12 roadmap (workshop discount, supermarket hauling, school-yard
       farms);
     - plan stage 5 (reclamation, demolition, rooftop links);
     - spread interior streaming after teleports/loads;
     - multi-floor navigation;
     - Milestone 5 occupations/skills, and 6 machinery and outposts.
- **Commander Mode next:** spatial audio; atmosphere options; fog of war is
  not revealed by the commander walking out (by design so far: ask). Known
  limits: the pose is not saved; walking does not collide with units or
  rooftop props (flagpole, vents); review
  cameras in the art spec write the renderer pose directly (evidence only);
  near the camera the world-space masonry joints can line up across
  different surfaces; ground views looking north are backlit by design.
- **2026-12-23 keep technology / buried streets need a playtest** (questions
  above). Known limits: stairs → high stairs and connector → high connector
  in place are not offered (also not on blueprints) (raise the wall first; DESIGN_DECISIONS
  2026-12-23). Old saves past Siege 3 with a level-1 keep lose access to
  advanced building until they upgrade (by design). Industrial production
  chains for advanced weapons are deferred (plan §21).
- **Continuous campaign (2026-12-22) needs a playtest first.** Is a 300 s
  horde interval right with live income? Is ambient pressure readable, or just
  attrition? Do players find the Builders crew and blueprint priority, and are
  build times too slow early on? Does the urban map's road grid make
  horde routes obvious? Do wrecks pay too much? Fix or explain the e2e test
  "tabs retain selection" (fails at zombie-ui.spec.js:265, Garrison tab
  aria-pressed). Older notes below that assume preparation or siege phases
  are stale wherever they conflict.
- **2026-12-21 changes need a playtest.** Evacuation removes all siege-time
  income (intentional; no compensation added): is the economy still viable
  from Siege 2 on? Do players notice the Start Siege fast-forward summary?
  Are roof stairs too strong as cheap forward positions over rubble? Test
  gaps: no explicit fast-forward cases for a locked gate or a soldier still
  walking at expiry (covered only through the whole-state equivalence test).
- **Active preparation (2026-12-20) needs a playtest.** Does auto-pausing feel
  right, or does preparation rarely run because the Economy/Garrison tabs
  pause it (collapse the panel or return to Build to resume)? Is 120 s enough
  with walking soldiers? How much extra income does unpaused preparation
  give, and does it trivialise early sieges? Are salvage-building roofs too
  strong as free forward positions? Are civilians easy to click in crowds?
  Known limits: farm yield ignores farmers on manual orders; civilians respawn
  at home after a load; a walking soldier replans from its saved spot.
- **Wasteland overhaul (2026-12-20) needs a playtest.** Is income enough
  without corpse recovery? Headless: about 300 victory + 90–120 from the
  aftermath + siege-time work per siege with default crews, against 500–1200
  before. Do players find Clear Rubble and the crew/site steppers in Economy?
  Does rubble's horde-route weighting make cleared roads feel like a trap
  rather than a puzzle? Is the 14-tile keep vision too tight, now that waves
  appear late? Do the explored/unexplored veils read distinctly? Are workers
  dying at siege start on maps where an entry is near the starting site?
  Known limits: only scripted defences were balance-probed (an undefended
  keep loses Siege 1 on most seeds, as before); sites never regenerate;
  unexplored sites can only be found by sending people out; no roads.
- **Walkways (2026-12-20) need a playtest.** Is 6 salvage too cheap, so that
  walkway grids replace walls on the flanks? Does wear (0.5 HP/s per shambler
  under a manned tile, 90 HP) bring down a manned walkway over the main
  approach fast enough to matter, but not instantly? Are zombies beneath the
  deck readable (only their legs show below the planks, as under bridges)?
  Rubble, salvage sites and civilian walkway routing now exist
  (wasteland overhaul, above). Roads remain deferred.
- **Overhaul (2026-12-19) needs a playtest.** Does automatic staffing ever put
  workers where the player did not want them (the fix is a farm target)? Is
  "drag from a walkway posts, drag from ground box-selects" discoverable now
  that there is no Soldier Post button? Does the two-row toolbar take too much
  height at 1280×720? The narrow (≤760 px) phone layout was not re-checked
  after the sidebar became one scroller.
- **Build-first sidebar (2026-12-19) needs a playtest.** Is 8 s long enough to
  read a siege's unlock toast, and is losing the briefing's "why" line felt? Do
  players miss the Overview/zoom buttons (V and +/− remain)?
- **Sidebar rail / Esc menu (2026-12-18) need a playtest.** Does auto-expand
  on selection fight players who collapsed on purpose? Are the rail labels
  (Build / Econ / Guard) clear? The wider collapsed view shows more map at the
  same zoom. Check that 2.4:1 on ultrawide screens does not feel stretched.
  If the user sees zombies "looping" on the Keep again, run
  `node test/zombie-climb-probe.js all` against that layout first. Tests show
  the apparent loop is a stream of different zombies on one stair.
- **Trenches / Repair All categories (2026-12-16) need a playtest.** Do empty
  trenches now hold too long (about 2 s more per crossing than before)? Does
  the horde visibly spread to other crossings? Can players read the four fill
  stages at normal zoom? Corpses are still cleared at Continue (corpse
  recovery), so a battlefield's "history" does not carry between sieges. Ask
  the user whether it should; that is an economy change, not a repair one.
- **Scuttle connectors / charge default (2026-12-16) need a playtest.** Does
  threshold 30 make proximity charges fire too rarely in sieges 6–7 (fewer
  dense clumps)? Is a 20-salvage conversion cheap enough that players scatter
  connectors through every wall? Is the "3" tag on high connectors legible at
  normal zoom?
- **Dismissal / Repair All (2026-12-16) need a playtest.** Is the repair
  priority right when salvage is short (a badly damaged keep can take the
  whole budget)? Do players read the difference between Return to reserve,
  Convert and Dismiss? Emptied command groups are kept, not auto-disbanded.
- **Instant construction (2026-12-16) needs a human playtest.** Labour is gone,
  so siege 1 is back to 1500 salvage of instant building. Headless: a gated
  radius-5 ring won 4/5 seeds and left 1060 salvage unspent. Siege 1 is likely
  easy again, and salvage may pile up. Watch sieges 1–3 before touching combat
  (the plan forbids compensating automatically). Are the 75% earlier-preparation
  refund and the drag-demolish warnings felt? Known rounding: a repair followed
  by demolition can return under 1 salvage more than demolishing alone (once
  per damaged piece, not repeatable).
- Settlement economy (2026-12-08) open questions: are farm yield 30 and the
  8/16-step access tiers felt? Are civilians (small figures) legible?
- Economy limits: zombies damage houses and granaries only when those lie on
  their breach route (no targeting change); repairs and replanting are instant;
  there is no fuel resource; the farm commute is shown but does
  not scale yield.
- **Zombie Siege campaign (2026-12-03) needs a human playtest.** Open
  questions: are the 10 authored encounters fair for a castle built only with
  the tools unlocked so far (no headless balance sweep was run across sieges
  1–10; the campaign test forces each victory)? Are snipers (24 rounds, 75
  damage) and flamethrowers (10 bursts, narrow 50° cone) worth their price
  without dominating archers? Is the 3% scream rate unsettling rather than
  routine? Do players find the Command panel (O) and understand order priority?
- Zombie Siege UI limits: the sniper target dropdown sits in the selection
  panel, which redraws as rounds change in battle, so it can lose keyboard
  focus mid-choice; fallback letters are positions, so reordering changes
  which anchor an order's "B" means; no Chromebook FPS figure yet (60 fps at
  900 zombies with fire on the Apple A18 Pro Mac).
- **Zombie Siege (2026-12-02):** playtest the new economy (recovery vs. the
  old bounty, charge price 70 G) and the high-wall / ditch values. Zombies
  route around partial lines, so half walls and ditches matter most across
  the main approaches. Charges can't share a tile with a ditch (decision
  recorded).
- **Next: the 13 Frontier failures. Root cause found by bisect (2026-12-01):**
  Frontier test files pass at 427e4b3 and break at fcc336c. That starts the
  2026-10-25 series of 20 small commits ("Expand Frontier world…", "Support
  square Frontier…", "Fix square Frontier tile generation…", "Require
  significant attacks on 2-4 sides…", fcc336c..ee74868), which made the
  Frontier map 64×64 (was 64×36) and added the CI workflow. Not 15403fe.
  The handcrafted map was redrawn non-uniformly: town, keep and town lanes
  +14 rows; hamlet lanes +7..+9; farm lanes +16..+20; districts re-sized
  (hamlet y4→14 h10→14, farms y23→41 h10→15); rocks moved. Meanwhile
  `frontierSettlement()` shifts every authored property a flat +14, so
  outlying properties no longer match their districts and roads. Test
  fixtures (`test/fixtures/frontier-reference.js` and the hard-coded
  coordinates in frontier.test.js, frontier-balance.test.js and
  frontier-construction.test.js) were never shifted. Their towers land off
  their walls, giving "Canyon towers must adjoin a supporting wall". Generator
  and fronts tests also fail: a 'K' where '#' is expected (twin seed 23), keep
  not central (compact/0), an invalid contract no longer rejected. Some files
  still import the canyon HEIGHT (36): build.js, construction.js,
  settlement.js. Fix: first decide the intended handcrafted 64×64 layout and
  reconcile properties/districts/roads with it; then move the fixtures onto
  it and fix the generator's height assumptions. Don't weaken the tests.
  This is multi-file and needs a design decision about the map.
- Zombie Siege balance after the crowd update (needs a playtest). Crowds no
  longer hit the keep all at once, so every defence lasts longer, and siege 1
  is likely easier. Gated rings and gaps are now real chokepoints. Single
  climbers rarely survive point-blank archers (ramp sense kept at 1; at 2,
  corridor archers were overrun). Consider more zombies or HP if sieges feel
  soft. The worst case (900 through one entry) still queues and overlaps at
  the spawn; real sieges spread over 3–8 entries.
- Zombie Siege playtest questions: is Keep Distance legible (chevron, flags,
  "withdrawing")? Is 5 walking steps the right threat range? Does
  clear-on-order with Shift feel right? Is the 3 s drawbridge time and the
  35% jam fair? Also the older ones: dead-ground legibility, door choke,
  rout frequency.
- No real Chromebook FPS figure (the browser check ran on this Mac). There is
  still no project npm browser script; screenshots came from a scratch
  Playwright script run under the shared test lock.
- Settlement growth next steps: (1) Human playtest of S2/S3. Economy sieges
  are now thinned (DESIGN_DECISIONS, balance-pass entry). Headless: every
  opening wins S1; a stone ring + 6 towers holds S2 at keep 55 HP; weaker
  plans lose S2; no scripted plan wins S3. Regression: castle, campaign,
  siege, frontier and frontier-fronts suites pass, except 3 of the 13
  Frontier failures that already existed.
  (2) Browser check at 1366×768: settlement panel height, villager
  and construction-stage legibility.
- Settlement limits: no material refund on demolition; wall-family upgrades,
  ruin rebuilds and repairs stay instant and gold-only; armory/blacksmith are
  not staffed; no project re-ordering; residential zones and demography are
  deferred (SPEC §15).
- Castle Builder playtest questions: is 2000 G a good opening (keep + ring +
  4 towers + workshops leaves ~400 G)? Is S3 fair — scripted plans win or lose
  it depending on ammunition logistics and where brutes land? Are porters and
  the route overlay legible enough to explain why a tower stopped firing? Is
  the street-maze vs open-courtyard difference felt (measured: longer
  deliveries and raids on houses)? Does Rally feel dramatic or automatic (it
  becomes available in most sieges)? Mobile pinch/pan was implemented but only
  layout-checked at 390 px, not touch-played.
- Castle Builder known limits: one save slot; saving is between sieges only;
  defeat offers an exact retry rather than continuing from ruins; footmen posts
  are chosen automatically (no player control by design); siege 4+ is a scaled
  rotation of siege 3; the plan's §12 expansion roster is deferred and listed
  in SPEC §14. Pre-existing Frontier test failures (see Verification) remain.
- Latest `npm test`: see Verification (13 pre-existing Frontier failures). Older note: 265/265 (~5 min; was 194 tests / 3.4 min before the
  garrison update — the 96-contract budget sweep dominates).
- Garrison update playtest questions: are archer battlements discoverable
  (they need towers, gate-flanking walls or walls touching the keep)? Do
  cavalry sorties read clearly, and is a cavalry-only town fun? Is 120 G of
  client emergency allowance plus bounty enough to make emergency
  construction/repair matter? Is Guard golem reach (1.5 tiles) too short to
  matter outside wall assaults?
- Known limits: golems cannot pass gates on their way home (gates block them
  like enemies); the handcrafted contract keeps a fixed 4-footman garrison;
  creation screen and golem UI were screenshot-checked but not human-played.
- No Codex/delegated work is in flight.
  Current budget/scouting UI has no captured visual evidence; 1366×768 layout,
  markers, human playtesting and Claude's aesthetic review remain pending.
  Controller behavioral
  acceptance, human playtesting and final visual review remain incomplete.
- Generated sieges now attack from any of eight directions with unequal
  fronts and optional second waves; latest budget balance is a 96-contract
  headless sweep across eight seeds per archetype and four public-action plans.
- The generator intentionally uses four authored geographic patterns, not
  unrestricted terrain synthesis. Maps author no pendulum sites. Careers
  persist only skill levels, development points and completed-contract count;
  earnings and reputation stay contract-local. A storage-denied browser loses
  its in-memory career when the page closes.
- Frontier workshop payment is an immediate conditional advance in owner
  earnings, reconciled at results; a broken promise pays zero in the final
  ledger. No owner payment or bounty can fund construction.
- Controller screenshot review at 1366×768 (title, briefing, request dialog,
  prep, battle with emergency site, results, all three archetypes) is done;
  remaining visual judgment is for human playtest. Original note: Frontier visual layout and final aesthetic judgment remain for the
  controller/Claude. No screenshots or browser acceptance were produced here.
- Not yet play-tested by a human; balance comes from headless reference runs.
  Frontier playtest questions: are skill effects and slow point awards clear?
  Are mandatory special objectives distinguishable from optional owner promises?
  Do Twin Settlements feel similarly valuable, and does protecting both keeps
  leave a satisfying choice over farming losses? Are seeds, replay and fallback
  understandable? Does reassignment feel worthwhile before isolated guards are
  overwhelmed? Do briefing, career, prep skills and both keep results fit and
  remain readable at 1366×768? Canyon questions: is S3 too hard without the pendulum, is the
  pendulum worth 400 gold, do players discover forward walls at bends? Do scout
  reports help players choose spikes, golems and trigger lanes, and does the very
  successful mechanical fixture leave enough room for other viable approaches?
- Controller review remains for 1366×768 scout/results readability, chain visibility,
  simultaneous bounty-label legibility, pendulum impact weight and shake intensity.
- Audio is procedural and untested by ear.
