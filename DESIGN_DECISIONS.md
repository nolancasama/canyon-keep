# Design Decisions

## 2026-12-29 — Survival city IV: storeys, stairs, density, fog (SPEC §21)

The user found the city cramped and busy, that only the ground floor can be
explored, and that "things light up when I get closer". They asked for every
floor, logical stairs, and fewer rooms or larger buildings.
**Decided:**
- **Fog no longer darkens the 3D city.** The cause was the Classic darkening
  (unseen ×0.24, explored ×0.72) still applied to every instance, with
  facades keyed to one corner tile, against §19.1. Survival now keeps true
  colours. Rejected: a softer darkening, because the Tactical map already
  shows what is undiscovered.
- **Every storey is walkable, capped at 4.** This supersedes the 2026-12-29
  "two navigable levels" amendment. Offices (4–7) and apartments (3–5) drop
  to 3–4 storeys, so the exterior never promises floors that cannot be
  entered. The user did not answer the cap question; 4 is the default chosen.
  Rejected: decorative upper floors, and 7-storey offices of repeated empty
  floors.
- **Extra graph levels, Survival only (`node = level × N + tile`, levels
  2–4 = storeys 1–3).** `n % N` still gives the tile, and level 1 keeps
  meaning the roof deck everywhere, so Classic is untouched. Rejected: an
  N-layer generalisation of the shared graph (risks Classic), and
  per-building local graphs (indoor-outdoor chases would cross two path
  systems).
- **Stairs are a stacked 2×2 switchback core, walked rather than
  teleported.** The same position on every storey makes the building
  legible, and the core is a natural choke point. One-storey roofs keep the
  ladder.
- **Fewer, larger buildings and rooms:** 26–36 buildings, coverage 40–50 %,
  rooms ≥ 3×3 tiles, a third fewer props. Storeys take the rooms that
  crowded the ground floor. The map stays 64×64 (unanswered question;
  default kept). Rejected: a larger map now (`ZOMBIE_SIZE` is global and
  affects Classic and performance).

### Decided during implementation

- An agent's `layer` is the graph level. Survival stores movement masks,
  rubble and fog in contiguous map-sized slices indexed by node. The deck
  keeps its separate visibility mask. Classic keeps its original allocation.
- Storey layouts and stair geometry regenerate from the seed. The ground
  layout remains available as `layout`. A flat list of doors holds mutable
  state, with the corresponding records shared by each storey's layout.
- A flight connects the foot of one run to the opposite landing one level
  higher. The two runs and the turn take equal time, with height constant
  through the turn. Walking toward the turn starts a flight. A pile on the
  first tread blocks ascent while keeping the lower landing accessible.
  Only buildings with one core can have this obstruction.
- Parking has one walkable interior and a deck one storey up, with both
  the vehicle ramp and the switchback. A stair core is circulation space
  and does not earn housing or count as a room to clear. The furniture
  budget includes searchable containers. Larger rooms use corners first,
  while shelves and pillars use a wider grid.
- The first trapped group stays on the ground to teach rubble clearing.
  Other groups can occupy upper rooms. Infested and heavy buildings add
  one occupant per two upstairs rooms and distribute occupants over
  eligible storeys first. Isolated buildings retain the early-clearance cap.
- The four central blocks and the school block stay merged. Splitting
  ten or eleven of the other blocks leaves enough space for all seven
  archetypes within the frozen footprint ranges. Seeds 0–19 measured
  26–27 buildings and 46.19–49.78% coverage. No footprint changes were needed.

### Decided during presentation (Claude; the user stopped the Codex run)

- **Stairwell tiles are not walkable.** The half-landing row of a core is a
  stairwell on every level. The roof is open over the up column and the
  well, so the climb reads as a hole in each slab, not a floor tile.
- **Per-storey streaming.** Interiors are built and keyed per storey. The
  building the player is in streams their storey ±1. Other buildings
  stream storeys 0–1. Rejected: streaming whole buildings, which multiplies
  draw cost by four on towers for floors nobody can see.
- **Facades:** each storey has its own dark shell, hidden while that storey
  is streamed. Upper-storey glass is see-through, so a lit upper room and
  a survivor's flashlight read from the street. A stair house with a
  doorway marks each roof door.
- **Tactical:** the inspection card offers Ground / 1st / 2nd / 3rd / Roof
  for the building's real storey count. With no choice made, the map shows
  the player's own storey inside their building and the ground elsewhere.
  Units on other storeys are hidden. Units on the roof deck always show.
  The player marker dims when it is not on the shown storey. An unexplored
  storey draws dark and hatched, not as its roof, so choosing "1st floor"
  never looks like choosing "Roof".
- The first-person status line names the storey ("Office tower · 1st
  floor: …"). A blocked flight's prompt gives its reason.
- **Known limit:** a storey is about 2.3 m against a 1.6 m eye height, so
  first-person stair views are tight. Raising storey height changes every
  facade and the skyline, so it is left for a separate decision.

## 2026-12-29 — Survival city III: reclamation (SPEC §20)

The user re-sent the 16-section city plan ("analyze, implement, push to
live"). **Checked against the code (9c4483a):** stages 1–5 are already in
§18–§19. Buildings are no longer solid blocks, facades are built for the whole
city regardless of fog, and the dense v3 generator has no cleared start.
The remainder is stage 6 (reclamation), so this pass is §20.
**Accepted:** demolition of city buildings into rubble, with warnings,
occupant, navigation and collision effects, as plan §14 asks. Also a
warehouse workshop, the first deferred §9 reward.
**Amendments:**
- **Two methods, not three.** Manual dismantling and controlled demolition
  now. Heavy machinery waits, because the economy has no machines or fuel to
  run them, and a third method that differs only in speed adds nothing.
- **Controlled demolition is unlocked by a Habitable warehouse (workshop).**
  This ties demolition to clearing: the player has a reason to reclaim a
  warehouse first. The blast wakes nearby buildings, so speed has a real
  cost. Rejected: gating it only on salvage, which makes the warehouse
  irrelevant.
- **Demolition pays through rubble, not directly.** The plan wants rubble
  rather than instant empty ground, and clearing rubble already pays
  salvage. Manual dismantling leaves richer rubble ("careful salvage").
- **The fuse and manual completion hold while a human is inside.** Rejected:
  killing people inside, and a confirmation dialog at the blast moment
  (the player may be elsewhere).
- **The refuge and the HQ cannot be demolished.** Restore and the anchor
  rely on both. Demolishing the HQ would be a defeat by the player's own
  hand.
- **Still deferred, with reasons kept:** multi-storey navigation (graph
  generalisation; the plan accepts fewer working floors), exterior LOD tiers
  (measured 56–60 fps; tiers would add the transitions the plan forbids),
  T-junctions (they need a larger map), plus the medical, school and
  supermarket-hauling functions (each needs a new economy hook).

**Decided during implementation:**
- Demolition completion uses the existing Survival notice channel for its
  one-shot event; the event carries the footprint and method, never hidden
  occupant information.
- Civilian demolition workers use the existing move-and-hold order at an
  exterior entrance, so they remain outside the completion footprint.
- The inspection card keeps the loss list beside the order and changes the
  chosen button to Confirm. The active order uses the card's progress meter
  and offers cancellation there.
- Crossed orange tape marks the main entrance. Two boxes beside the door
  show planted charges. The facade batch follows the standing buildings,
  so a later notice can overwrite the completion event without leaving a
  roof behind. The event starts a 1.6-second cloud of expanding dust puffs.
- Tactical replaces the status badge with an amber progress strip and
  switches its text to the countdown or hold alert. After demolition the
  terrain layer alone draws the rubble and any ground cleared since.
- **Ruin shells follow their rubble** (Claude's review). Wall stubs of
  collapsed and demolished buildings used to be static facade art, so they
  stood on cleared tiles that the sim treats as open, walkable lots. That
  was a visual wall with no collision. They are now drawn per rubble tile in
  the fixed batch, which already rebuilds on `rubbleRevision`. Rejected:
  rebuilding the whole facade batch on every rubble change (hitches), and
  giving stubs collision (it would make "cleared" not mean open).

## 2026-12-29 — Survival city II: plan assessment (SPEC §19)

The user's 16-section plan "Dense City, Enterable Interiors, Building
Clearance and Rendering Improvements", reviewed by Claude while the §18 city
work was in review. **Findings checked against the code:** solid-block
buildings and the cleared start were already replaced by the §18 city
(commit 03c7267); building pop-in (exteriors hidden until a salvage site was
discovered) is removed by the §18 presentation slice, which builds every
facade once regardless of fog. Sections 2, 5, 6, 10 and 11 are therefore
already §18; this entry covers what is new.
**Accepted:** persistent indoor zombies with varied infestation; building
statuses Unexplored → Habitable plus Compromised; clearance that does not
need every tile visited; securing any building; breaches by real zombies
through real openings; functions as the reward for reclaiming; soldiers
clearing buildings through the ordinary combat simulation; lighter haze.
**Amendments:**
- **Claim needs Cleared, not "no zombie inside".** The §18 rule refused a
  claim with "Zombies inside", which told the player about zombies they had
  not seen. Statuses never report anything the player could not know; a
  cleared building with open doors is not tracked.
- **"Cleared" = every room half-seen while nothing is inside.** The plan
  asks not to force visiting every room's corners; rooms are the unit the
  player understands. Rejected: tile-percentage thresholds (invisible to the
  player) and auto-clear on zombie count (leaks).
- **No exterior LOD tiers yet.** 40–70 buildings render as one instanced
  set; tiers would add the very transitions the plan wants to avoid. Added
  only if the §18.9 frame budget fails in measurement.
- **No "previously compromised" buildings at generation.** Compromise comes
  from play; a seeded one would be indistinguishable from "infested".
- **Waking spreads once per noise, no chains,** and indoor zombies leash
  home, so buildings stay infested until cleared instead of emptying into
  the streets at the first sound.
- **Demolition stays roadmap,** with multi-floor interiors and rooftop
  links: the plan orders it last, and nothing in Survival is yet worth
  demolishing until a settlement has spread.
- **Functions are small and reuse existing economy hooks** (housing,
  storage, a gather site, a fog source, farm-eligible yards) rather than
  new resources; the economy stays salvage + food.

**Decided during implementation (Claude; Codex was at its usage limit):**
- **The refuge starts Cleared.** The player begins inside it with nothing
  to clear, so starting it Unexplored would only have added busywork and a
  misleading objective. Securing it still needs G on each entrance.
- **A sleeping zombie hears only people inside its own building.** Street
  noise waking every building on the block emptied interiors into the
  streets and broke the "buildings stay infested" goal above. Once a zombie
  is awake it hunts normally and leashes home after 20 s idle.
- **The first set of functions is housing, storage and lookout.**
  Apartment/shop/school add housing, warehouse/supermarket add storage, and
  office/parking add a fog lookout, all only while Habitable. The workshop
  discount, supermarket hauling and school-yard farms moved to the §19.12
  roadmap: each needs a new economy hook. Rejected: shipping them as card
  labels that do nothing.
- **§19.11 city blocks: amended after measuring, not rebuilt.** Over 20
  seeds every block already holds 4 lots with 3–4 buildings (about 56
  buildings, 45–55 % coverage), so the "2–6 lots per block" goal was
  already met. The rest (T-junctions, pitch 10–18) does not fit a 64-tile
  map whose outer streets are pinned by the horde entries: the middle
  street has 1–2 tiles of play. Rejected: a generator rewrite that would
  change every seed for a barely visible jog. Revisit with a larger map.
- **Zombies breaking a barricade skip the established HQ.** The HQ already
  has its own breach and hp model; a second barricade-wear path would have
  double-counted the same attack.

## 2026-12-29 — Survival city: plan assessment (SPEC §18)

The user's 17-section plan "Survival Mode urban environment, enterable
buildings and headquarters redesign", reviewed by Claude.
**Accepted:** a dense, believable city with ~50 % building coverage for
Survival only; no cleared start; a seeded refuge that never becomes the HQ
automatically; six archetypes that differ in play, not just looks; modular,
seeded, enterable interiors that match their exteriors; damage with visible
causes; free choice of HQ with an inspection card that uses real route
distances; resources by building type; Classic untouched.
**Amendments:**
- **Stages 1–4 now, stage 5 later.** Reclamation, demolition, rooftop links
  and courtyards wait for a playtest. Why: the previous Survival slice
  (2026-12-28) is not yet playtested, and every stage-5 feature depends on the
  city, interiors and variable HQ that stages 1–4 create.
- **Two navigable levels per building: ground floor and roof.** Why: the
  navigation graph is ground + one deck layer per tile, used by every system;
  generalising it to N storeys is its own project. The plan allows "a smaller
  number of genuinely functional floors". Upper storeys are exterior only, and
  the stairwell shows their landings blocked, with the reason given.
  Rejected: decorative upper floors the sim cannot understand.
- **Walls are tile edges, not tiles.** At 2 m per tile, wall tiles would eat
  half of every building. Edges let 2×2 rooms and 1-tile corridors exist
  inside 5–10-tile footprints, and the graph only has to drop edges.
- **The map stays 64×64 (≈128 m).** Rejected for now: a larger Survival map
  (the graph size is a global constant). The plan's example distances
  (80–230 m) are illustrative; ours are smaller.
- **The HQ is its building.** The previous slice kept a 3×3 keep anchor
  (2026-12-28, rejecting variable footprints). The plan now requires variable
  footprints, and an enterable HQ cannot be the solid keep block, so in
  Survival v3 the keep record takes the building's footprint, entrances and
  windows; Classic keeps its 3×3 fortress keep. This supersedes the 2026-12-28
  "keep stays 3×3" amendment for Survival only.
- **No magic on claim.** The supermarket's +60 food on claim is removed: its
  food is on its shelves. Claiming needs the building free of zombies.
- **Economy stays salvage + food.** Pharmacies, electronics, garages and
  machinery are roadmap. Hardware and grocery shops cover tools and food now.
- **v14 Survival saves are retired, not migrated.** That slice is one day old
  and unplaytested; migrating it into a different map is not worth a second
  code path. Classic saves are unaffected.
- **Jammed doors are forced with the crowbar (3 s).** A small mechanic that
  gives "inaccessible" a believable, interactive cause.
- **Land use by ranked districts (review of the generator).** Codex's
  generator picked uniformly among archetypes that fit a lot; offices fit the
  smallest lots, so 60 % of every city was offices. Lots are now ranked by
  smooth seeded noise: the lowest 20 % form an industrial district
  (warehouses, parking), the highest 30 % a commercial one (offices,
  supermarkets), the rest residential (mostly apartments). Measured over 12
  seeds: apartments 39 %, offices 31 %, shops 15 %, warehouses 9 %, plus a
  school, supermarket and parking structure. Rank, not thresholds: on a
  64-tile map the noise can sit near 0.5 everywhere and leave a seed with one
  district. Warehouses may now be 5×6 (a small depot) so industrial lots fit.
  Known limit: the street grid is regular (three streets each way, four
  lots per block, alleys between). See the Survival city II entry for why it
  stays.

### City presentation (§18.8–18.10)

**Undiscovered buildings show as plain grey blocks in Tactical** (Claude's
review). The first cut drew nothing for them, so unexplored blocks read as
empty lots full of trees and debris and the dense city vanished from the map.
Footprints are what any survivor's city map would show; type, condition,
doors, labels and interiors still wait for discovery, and collapsed lots look
the same as standing ones until seen. Rejected: drawing typed roofs for
everything (gives away which block is the supermarket).

The Tactical map uses explored ground tiles for the cutaway. A known entrance
or a visible roof can identify a building before the player sees its rooms.
The Ground / Roof choice belongs to the current view session. Switching levels
never changes exploration or the save. When E has another action, C claims
from inside and F uses the stairs.

Facades share static batches across fog and construction updates. Interior
streaming measures the shortest horizontal distance to the footprint, so a
player at the edge of a large building gets the same 14-tile load and 20-tile
release thresholds as a player near a small shop.

## 2026-12-28 — Survival Campaign: plan assessment and first slice (SPEC §17)

The user's 20-section "Survival to Civilization" plan, reviewed by Claude.
**Accepted:** the fantasy, the loop, Classic Siege kept selectable, survivors
who physically exist, a chosen headquarters, a player that lives in the
authoritative sim, the five-phase progression, the scope limits.
**Amendments:**
- **Build the plan's §19 demonstration first, not six milestones at once.**
  This slice covers Milestones 1–3 and the parts of 4–5 the demonstration
  needs (entrance securing, soldiers drawn from civilians, small first horde).
  Secure territory, demolition, occupations, skills, machinery and outposts are
  roadmap (§17.12) until the slice is playtested. Why: the plan itself asks to
  prove the transition is fun before expanding, and every later milestone
  depends on the dynamic HQ and the physical player.
- **The keep record becomes the HQ anchor instead of a second system.**
  `zombie.keep` keeps its 3×3 footprint and every system that reads it, and
  only its position becomes state-driven (`relocateKeep`). Candidates are 3×3
  buildings; archetypes differ by stats, not footprint. Rejected: variable
  footprints (garrison windows, roof, door and graph code all assume 3×3; it
  would multiply risk for little early gain) and a parallel HQ model (the plan
  forbids duplicating the simulation).
- **The refuge is the provisional anchor and a weak candidate.** The player
  can stay but is nudged out by its 4 housing and single window pair.
- **The physical player exists in Survival only.** Classic keeps the
  render-only Commander observer. Rejected: retrofitting vulnerability into
  Classic, which would change a balanced, tested mode for no requested gain.
- **First-person runs at 1×;** Tactical keeps speed control. Rejected:
  letting speed scale walking and swinging (unplayable at 4×).
- **Entrances are the first fortification of existing architecture.**
  Securing every entrance establishes the HQ; wall building and the horde
  clock come after. That makes the first defensive work protect someone.
- **Skills are deferred.** A label that did nothing would mislead; the
  population trade-off comes from soldiers being converted civilians.
- **Medicine and fuel are deferred;** salvage and food only. Fewer resource
  types was an explicit plan constraint.
- **Objectives are derived from state, not scripted,** so the guided start
  never blocks an emergent order of events.
- Already done before this plan: blueprints convert to gates and stairs
  before completion (2026-12-28 fortress planning).
- **G secures an entrance; E never does** (decided while finishing the
  views). An HQ's first entrance is its door, so with securing on E the
  player could not climb onto the refuge roof once they had 10 salvage, and
  would commit salvage by accident. E's priority at a shared tile is
  survivors → deliver → search → claim → work → inspect → radio → doors.
  Rejected: tap-versus-hold on one key (invisible, and the sim samples
  ticks, not key timing).
- **The flashlight clue blinks Morse SOS** rather than pulsing, so it reads
  as a person signalling, not a broken lamp.
- **Spotting notices are sentences** ("A flashlight signalling to the
  east") shown for 6 s, not "flashlight · E".
- **Survival simulation decisions.** The urban generator reserves nine
  elevated sites. Five house separate survivor groups and four offer the
  non-refuge HQ choices. The anchor holds the original site and its pieces
  together so a second claim restores the old building. Provisional housing
  and storage use the refuge limits until all entrances are secure.
- **Interaction and labour.** The sim queues input for the next running tick.
  The same interaction descriptor supports a default action and an explicit
  choice at shared doors. Personal building counts as one worker in the civilian
  labour calculation. Survivors secure entrances through move orders. An
  injured group needs five salvage and walks at half speed. HQ repair spends
  one salvage per second at the existing HP rate.
- **Threats and saves.** Wanderers start after 15 seconds and use the lower
  of the Classic cap and the Survival allowance. Hunters share a reverse
  search for each target tile. Survival uses v14 with the player, groups,
  sites, caches, HQ and ambient pursuit state. Classic keeps its v13 format.

## 2026-12-28 — Zombie Siege fortress planning

- The same tools convert completed pieces and their blueprints, including
  pending upgrades. A conversion rewrites the plan in place at the catalog
  price difference. It preserves the builder assignment, priority and work
  in seconds. Progress becomes `min(progressCap, oldProgress × oldSeconds /
  newSeconds)` with a cap strictly below completion.
- Placement checks see planned geometry. Movement, combat and structural
  support use completed geometry. Only bridges and drawbridges wait for
  unfinished anchors. A support change rechecks the span's height and
  landing. Losing a required support cancels the span, refunds its unworked
  cost and alerts the player. Undo and redo include the cascade.
- We rejected holding orphaned spans indefinitely. That would reserve tiles
  and tie up salvage with no guarantee that a replacement would fit.

## 2026-12-28 — Keep, commander and garrison plan: review and art (Claude)

The user's 7-section plan (commander movement, roof redesign, window
garrison, flag, blueprint conversions, consistency, tests) was accepted with
these amendments:
- Blueprints stay walkable and inert for every unit, the commander included;
  "no movement through unfinished structures" means an unfinished deck gives
  nothing to stand on. Only spans wait for supports (entry above).
- Descend/ascend is a camera move into the hatch with a fade, not a modelled
  interior stair. Shift sprint added for the larger walkable area.
- Window shooters' heights match the art (sim stand 2.4, eye 3.5, against
  4.6 on the roof). No compensating fudge: the window garrison has dead
  ground behind a close ring wall (measured entry "Keep garrison firing
  windows"; a standard ring 1-2 tiles out blocks shots at targets ~4-6 tiles
  beyond it). Rejected: a higher sim eye than the drawn window. This is the
  main balance question for the playtest.
- The sim's parapet lip for manual roof shooters is unchanged though the roof
  now has a low rim (visual only), so roof balance is untouched.

Mid-task user decisions (2026-12-28):
- **Tactical garrison:** no figures in the windows, only rifle barrels.
- **Rifleman:** the basic soldier is a Rifleman (wording and art: carbine,
  bandolier, tracer and muzzle flash instead of bow and arrows); the internal
  kind stays `archer`; the Sniper class is untouched.
- **Keep art:** a fortified three-storey concrete apartment block: slab bands,
  ground-floor windows welded shut, boarded middle storey, balconies armoured
  with corrugated sheet, firing windows on top, flat concrete roof with a low
  parapet, a steel door behind sandbags. Levels add corrugated cladding (2),
  steel shutters and razor wire on the parapet (3), riveted plating and corner
  gun mounts (4), junk bastions of concrete, sandbags and sheet (5). Nothing
  tall stands on the roof except the flagpole and the low gun mounts.
- **Steel walls:** improvised ramparts: a packed debris core, corrugated sheet
  cladding on posts, a steel-plate walk and a ragged breastwork of sheet
  offcuts (the crenellation equivalent), varied per tile. Concrete (high)
  walls and stairs are cast concrete. Wasteland-salvage look in general; no
  film-specific designs.
- Flag: the existing banner moved to the north-west corner (0.12 from both
  faces) and became the garrison flag. Rejected: a second flag.
- Review cameras that write a pose without a graph node are left untouched by
  commander movement (they used to throw and drop the view to Tactical).

## 2026-10-25 — Frontier Commission Phase B implementation notes

- Creation runs before the first Frontier contract, with identity-only migration
  for established v1 careers. New career is a draft until charter confirmation;
  cancel preserves the old record. Confirmation replaces progression and clears
  old session tokens. The storage key and legacy starter fallback remain unchanged.
- Six CSS portraits and six accents are cosmetic. Names trim to 24 characters
  and default to Rowan Stone. Presets remain editable; exact allocation is also
  validated in the career controller. Layout uses two columns with a bounded
  scrolling fallback for short windows. Final aesthetics remain Claude's review.
- Rating score mapping is Failed 0, Costly 1, Acceptable 2, Strong 3,
  Exceptional 4. History includes failures without progression awards. A successful
  retry replaces that session's failed entry; awarded sessions cannot change
  history or grant more points. History retains 20 entries; reputation averages
  the last 10. Historical v1 completions cannot reconstruct missing history.
- Skill descriptions read CONFIG and skillEffects. Field's existing 0.3-second
  reduction now has the explicit 1.1-second floor. Repair multipliers, economy
  and gates are unchanged. Frozen golem cooldown/return bonuses are shown as
  planned and deferred; only the return-bonus presentation data was added,
  with no golem behavior or other later-phase implementation.
- Final `npm test`: 227 passed, 0 failed, including creation flow, legacy
  migration, allocation, persistence, reset, retry history and reputation checks.
  No browser suite, screenshots or final aesthetic review were performed.

## 2026-10-24 — Geometry budgets and purchased advanced scouting

- Replace generated value/raider-based 600–950 G budgets with estimated basic
  enclosure costs. Dilate core building footprints by two Manhattan tiles,
  count their cardinal exterior ring, omit interior holes and remote outliers
  beyond 14 tiles of the keep/central lot. This matches the simulation's
  cardinal movement and follows irregular lots rather than pricing a bounding
  rectangle. Clip clearance near other civilian lots so a proposed curtain
  can be built. Natural barriers cost zero; roads use gates; existing walls
  are already built. No map rejection or siege generation changes are needed.
- Configured weights: Compact main 1.0, remote property 0, equipment +35%;
  Twin larger 1.0 + smaller 0.5, equipment +25%; Outpost main 1.0 + outpost 0.6,
  equipment +25%. Round to 10 G, with 1000–6000 G safeguards. The intent is a
  credible main enclosure and military equipment, with satellite protection
  requiring choices. Handcrafted treasury uses its main-town estimate plus
  equipment: 1950 G available versus 1560 G main-town and 4200 G combined
  estimates. Its map, siege and owner systems remain unchanged. Canyon's
  original 1000 G starting treasury and all combat values remain unchanged.
- Estimates are advisory and stored on the contract. Prep lists remaining
  gold, named basic enclosure costs and their combined total, with explicit
  exclusions for towers, machinery and terrain adjustments. No ring is drawn,
  built or enforced. Padding and multiple road crossings can cost more than
  older unpadded rectangular comparison fixtures, especially for disconnected
  farming lobes; estimates do not claim globally cheapest construction.
- Advanced scouting costs 50 G once per generated contract in prep. Report
  actual assigned groups with the same strength weights as generation, rounded
  to 5%; name genuine dangerous types, minor diversions, primary direction
  and second-wave direction without spawn times. Retain the entire free report.
  Paid prep markers remain at the edge, emphasizing the primary front and
  subduing secondary/diversion fronts. The handcrafted siege/fallback has no
  front plan; disable purchase with a clear explanation instead of inventing
  equivalent intelligence.
- Scouting is a non-refundable service, separate from structure paid costs,
  demolition and repair. Store its flag on the contract; normal JSON saves and
  the existing full pre-siege snapshot preserve both intel and spent money.
  Retry charges nothing and refunds nothing. Purchases never edit enemy groups,
  front plans, schedules, strengths or spawn timing.
- Rejected: fixed budget ranges as the funding model, bounding-box perimeters,
  fabricated intel, exact spawn-time disclosure and construction-enforced
  enclosure recommendations.
- Legacy seed-1 tactical comparisons retain their original six/seven tower
  spend through an explicit test-helper limit, keeping their equal-cost intel
  assertions meaningful at the larger treasury. Replace the old map-edge
  `> 3 × budget` check (an artifact of the old range) with `> budget`.
  New full-budget sweep strategies cover the larger treasury separately.

## 2026-10-24 — Ordinary wall-to-tower replacement

- The Tower tool replaces only living player-owned ordinary walls during
  preparation in Canyon and Frontier. Reuse atomic wall-family replacement
  so the defensive line never opens and occupancy/path revisions update together.
- Affordability uses tower price minus the wall's health-scaled refund; charge
  that net once and record the tower's full purchase price for later demolition.
- A replacement outside `C` needs an orthogonal supporting neighbour, excluding
  the replaced wall. Refuse replacement if removing the wall would leave another
  existing tower unsupported.
- Rejected: replacing gates or special walls, and requiring the full tower price
  up front. Ordinary-wall-only replacement keeps the action predictable; net
  affordability follows existing preparation exchanges without extra treasury.

## 2026-10-19 — Slice 1 controller corrections

- Replaced the previous canyon with the controller-authored `.ai/new-map.txt`.
  That source contains 35 terrain rows and a numeric ruler, rather than 36
  terrain rows. Omitted the ruler and supplied the missing initial cliff row:
  all authored terrain rows stay intact and the keep is at (56,16), with
  mount tiles at (18,6), (22,29), (40,31), matching the controller coordinates.
- Pendulums use tile-centred `pivotX`/`pivotY`, arm length, `centerAngle` and
  `halfSweep` in screen-space radians. The short sweeps cross the canyon;
  the cliff-top gantry and chain intentionally extend over rock. Ready locks
  at the lower angle, release eases toward the upper angle, and reset returns
  over 20 seconds. Only the radius-2.2 head damages entities, once per swing.
  Enemy collision covers the continuous head arc between fixed ticks to avoid
  missing centres near its edge. Strike overlays show the annular head band
  clipped to non-cliff tiles, a dashed head path, and orange structure overlap.
- Terrain remains a single cached offscreen canvas. Smoothed, irregular rock
  contours replace the tile staircase visually; layered cliff faces, bright
  lips and soft floor shadows communicate depth. Broad sand variation, rock
  clusters and a greener basin with a faint dashed border preserve terrain
  readability. Simulation terrain and construction tiles remain exact.
- Regular enemies and inhabitants have larger outlined silhouettes; the boss
  retains its existing scale. HUD, results and the public API are preserved.
- The new-map reference candidate spends 1000 gold on a gated curtain at
  column 48, a five-wall return at column 54 and four staggered basin towers.
  It is not yet a winning reference: validation leaves the boss at 132 HP
  when the keep falls, with two walls lost and all four towers surviving.
  Two layout repairs were attempted using traced breach/slam events; work
  stopped at the requested repair limit. Siege schedules and frozen balance
  values remain unchanged. This correction supersedes the historical map and
  reference-defense descriptions below; controller acceptance remains pending.

This file records meaningful product, UX, visual, architectural, or behavioral decisions for this project.

For each significant decision, record:

- Date
- What was decided or changed
- Why
- Previous approach, if relevant
- Rejected alternatives, if useful

Only record decisions that may be useful to understand later.

Do NOT record:
- trivial UI adjustments
- routine bug fixes
- formatting changes
- mechanical refactors with no design consequence
- every individual code modification

Git is the source of truth for detailed code-change history.

A useful rule:

> If a future developer or AI could reasonably ask, "Why is it designed this way?", record the answer here.

---

## 2026-10-19 — Prototype design frozen from the user's brief

The user's "CASTLE DEFENSE" brief was reviewed by the design lead and frozen,
with amendments, as `SPEC.md` (the authoritative spec). Key decisions:

- **Tile grid, whole map on one screen (64×36, no camera scrolling).** Why: one
  grid serves placement, drag-walls and pathing; seeing the whole canyon at once
  is what lets the player read terrain advantages. Rejected: scrolling camera
  (extra controls for no strategic gain on one handcrafted map).
- **Trade-road rule.** The keep must always connect to the canyon mouth through
  floor or gates; enemies treat gates as solid. Why: gives gates a real purpose
  and stops "one solid wall at the choke" being an automatic win, since every
  sealed line contains a weaker, pricier gate. Rejected: gates that open for
  friendly units (no friendly units exist).
- **Breach-cost flow field.** Enemies follow a single Dijkstra field toward the
  keep where structures cost proportional to HP; they attack whatever blocks the
  next tile. Why: simple, readable ("they hit the weakest point on the way"),
  never stuck, not omniscient. Rejected: per-unit A* with perfect wall
  awareness; pure straight-line marching.
- **Tower rule:** anywhere in the castle zone, or on canyon floor only when
  orthogonally adjacent to a wall/gate. Why: towers stay part of the castle.
- **Defeat = keep destroyed or all inhabitants dead.** Breaches only cost gold.
- **Population follows a fixed table (6/10/14);** losses cost gold, not people,
  so retries and schedules stay deterministic.
- **Pendulum damages friendly structures in its sweep** and never one-shots the
  boss; hit-once-per-swing per entity.
- **Explosions chain with a 0.12 s stagger and hit at most 6 structure tiles.**
- **Zero-dependency stack:** ES modules, `node serve.js`, `node --test`. Sim is
  pure/headless and deterministic (seeded RNG, fixed 60 Hz).

## 2026-10-19 — Slice 1 implementation

- **Map geometry:** the western entrance occupies rows 6–11; the canyon bends
  south through a ledged three-tile throat at columns 25–27, bends again, then
  opens into the 20×18 basin at columns 43–62 / rows 10–27. The keep starts at
  (58,17). Three cliff mounts at (18,10), (35,17), and (40,15) sweep across
  distinct canyon stretches. Their arm lengths are 7, 7, and 9 tiles.
- **Siege 1 schedule:** 45 regular enemies plus one boss; the boss arrives at
  101 seconds (78% of the 130-second arrival schedule). No arrival gap exceeds
  nine seconds. Travel through the winding canyon supplies the remaining
  battle time. Combat, economy, and cooldown values retain the frozen numbers;
  the boss repeats its 1.4-second windup without an additional attack delay.
- **Reference defense:** `test/fixtures/reference-build.js` exports a 980-gold
  castle with four towers, a gate in a basin curtain wall, and a short forward
  wall. It wins Siege 1 with a breach; an empty castle loses. This reference
  does not require automated pendulum activation and is reusable by a browser
  harness through the public placement API.
- **Slice boundary and retry:** only Siege 1 is reachable in the UI. Schedules
  for Sieges 2–3 exist in the frozen data module, but rewards, progression and
  population growth remain slice 2. Retry restores the entire preparation
  snapshot exactly, returning to preparation so the player can redesign and
  press Start Siege again. The debug state getter follows state replacements.
- **Event observation:** rendering observes append-only events with a local
  cursor instead of removing them from simulation state. This preserves the
  read-only presentation contract and a deterministic event history. Actor IDs
  are separate from monotonic event IDs. Particles are pooled and transient
  rings/scorches are capped; terrain is cached once. Hit-stop pauses drawing
  only, leaving fixed simulation ticks unchanged.
- **Test entry point:** `test/index.js` imports the suites because Node 24 on
  this Windows environment resolves `node --test test/` as a directory module.
  This keeps the exact frozen npm script working without dependencies.

## 2026-10-19 — Controller review of slice 1: map, pendulum aim, balance

- **Map re-authored by the design lead** (generator + coverage check, not
  hand-placed by a worker): a 5-wide western entrance, S-curve descent through a
  3–4-wide throat whose three narrowest rows each contain a ledge (so the choke
  can't be sealed; the nearest sealable rows are 5 wide), a long southern bend,
  then a rising mouth into an oval basin. Why: the first map was short, wide and
  half dead cliff, and its "choke" made walls trivial.
- **Pendulum pivots sit on cliff at the outside of bends looking down a
  straight; a ±~30° arc carries the head across the canyon.** Site 2 was re-aimed
  from 245° to 280° (±28°) because at 245° the head spent most of its swing
  inside rock. Every site's swept band provably separates spawn from the basin.
  Rejected: a side-cliff pivot with a ~160° arc (head travelled through rock and
  missed enemies in front of the gantry).
- **Balance:** boss HP 1500/2300/3200 → 1200/1900/2700; keep HP 1500 → 2000.
  Why: the ~1000-gold no-pendulum reference build lost Siege 1 by 132 boss HP,
  which made the pendulum mandatory in the introductory siege. Now the reference
  wins while losing a wall, and the pendulum is an edge rather than a requirement.

## 2026-10-19 — Slice 2 campaign, siege pressure and visual polish

- **Campaign transition:** results are calculated when the API observes a siege
  ending, and money is credited only by `continueCampaign()`. Recorded siege
  indices prevent repeated payouts. Continue retains damaged structures,
  rubble and attacked-inhabitant markers, then replenishes inhabitants to the
  fixed 6/10/14 population table. A third Continue credits the final reward and
  enters `complete`. Retry restores the entire pre-siege state; Continue drops
  the old snapshot so a later retry cannot roll back a paid reward.
- **Reward interpretation:** structural damage is new damage during this siege
  divided by the starting living structures' total maximum HP (including keep).
  Existing unrepaired damage is not charged again. Economical construction uses
  net gold spent since the beginning of this preparation, including repairs and
  demolition refunds, compared with its opening treasury. Keep HP penalties use
  whole ten-HP increments. Defeat displays zero bonuses, incurred penalties and
  zero payout; the victory floor is shown explicitly only when it raises payout.
  Enemy arrivals at the keep are counted per distinct enemy; their event and
  monetary penalty remain once per siege.
- **Civilian homes:** stable structure-order slots allocate six inhabitants to
  keep and four to each surviving house. House placement/demolition updates idle
  home assignments during preparation. Pillaging foot soldiers retain a local
  house/farm target until it falls, then resume the breach route.
- **Schedule tuning:** S2 has 75 arrivals (34 foot, 28 chiselers, 12 powder,
  one 1900-HP boss); S3 has 120 (47 foot, 52 chiselers, 20 powder, one 2700-HP
  boss). Alternating lanes and overlapping chisel/powder packs pressure the
  previous pack's breach. Bosses spawn at 108/114 seconds, 75% of the 144/152
  second arrival timelines; all arrival gaps are at most 12 seconds. S1 schedule,
  combat HP/damage, reward amounts, map and pendulum geometry are unchanged.
  **No SPEC.md numbers were changed by slice 2.** Existing controller HP edits
  remain in the working tree.
- **Reference plan and limit:** the accepted 1000-gold S1 reference is preserved
  and wins S1; its unchanged defenses lose S3. A separate 960-gold campaign
  initial build shortens the curtain to x43/y15–24, enabling six initial towers.
  It wins S1 and S2 without a pendulum. Its S3 inner-return/tower additions exceed
  earned funds, leaving the full-campaign reference test at an affordability
  precondition failure. Two repair attempts were used; further fixture or reward
  tuning was stopped under the task's explicit limit. Whole-campaign victory,
  duration targets and deterministic replay still need verification.
- **Terrain approach:** three weighted smoothing passes and quadratic contours
  replace isolated tile-corner rounding. Jittered angular plates, fractured
  facets, broad value variation and branching cracks replace sinusoidal grain.
  Bright rim strokes and soft shadows retain depth; the offscreen cache and
  exact gameplay tiles remain unchanged. Strike clipping shares the organic
  visual cliff contour so the overlay does not reintroduce a staircase.
- **Machinery approach:** the cliff gantry grows to several tiles with a timber
  A-frame, iron bands, stone anchors, toothed rotating winding drum and paired
  heavy chains. A larger release smear reinforces the existing spiked head.
  Prep tool/gantry hover shows a 25% amber rounded strike tube and dashed head
  path; faint siege coverage persists. Orange friendly-fire intersections draw
  above roofs/walls to remain visible. The collision sweep/site data is unchanged.
  These visual changes have not been captured or aesthetically accepted.

## 2026-10-19 — Controller review of slice 2: campaign balance and results layout

- **Boss HP 1200/1700/2000 (was 1200/1900/2700); Siege 2 completion reward 450
  (was 350).** Why: with the old values the affordable no-pendulum campaign
  reference could not afford its Siege 3 additions and lost S3 with the boss at
  1092/2700. Probing showed 2300 still loses by 272 HP; 2000 wins with the keep
  at 180/2000 — a close finish, so the pendulum and better layouts are the
  margin, not a requirement. The unchanged Siege 1 castle still loses Siege 3.
- **Start-gating message lists every shortage** ("Need 1 more house · Need 4
  more food capacity") instead of only the first.
- **Results screen uses a two-column breakdown** so all line items and the
  Continue button fit a ~860px-tall window without inner scrolling.

## 2026-10-19 — Preparation sandbox rules (user brief, amended)

Accepted from the user's "Preparation Phase Improvements" brief: 100% refund of
intact structures in prep (scaled by remaining HP; destroyed = 0), trade-road
check moved from placement to Start Siege, Gate tool replaces a Wall atomically
for the net cost, and a always-visible requirements advisory under Start Siege.

Amendment by the design lead:
- **Houses/farms are free only while needed.** A house is free while intact
  housing (keep + houses) < population; a farm is free while intact food <
  population. Surplus ones cost the old price (80/70). Each structure stores
  what was actually paid; demolish refunds that (free → 0). Why: unconditionally
  free 2×2 blocking buildings would be free walls (sealing the canyon for 0 gold).
  This keeps the brief's intent — mandatory civilian infrastructure never costs
  gold — without the exploit. Rejected: free and non-blocking (changes battle
  pathing, which the brief forbids); a hard count cap (opaque to players).
- **Blocked-road hint:** when the road is blocked, wall/barricade tiles bordering
  the region reachable from the entrance get a red highlight in prep. One flood
  fill, no new path visualisation.
- Refund-exploit check: demolish+rebuild of a damaged piece costs cost×(1−f)
  while repair costs 0.5×cost×(1−f), so full refunds can't launder repairs.

## 2026-10-19 — Preparation sandbox implementation contract

- **Actual payment is separate from base price.** Structures store `paidCost`
  for refunds while retaining base `cost` for unchanged repair pricing. The
  placement-time house/farm price depends on current intact capacity, so a free
  building never gains refund value when population or other buildings change.
- **Gate replacement uses the existing placement action.** Calling
  `place('gate', x, y)` on a living wall performs one atomic replacement; there
  is no demolition step that could strand a canyon tower or require the full
  gate price up front. The new gate records the full gate purchase price and
  the removed wall contributes its recoverable value to the exchange. This
  conserves gold plus recoverable construction value for intact structures.
- **Readiness and map hints belong to the simulation.** `readiness()` exposes
  all housing, food and tradeRoad requirements; both Start Siege actions and
  the advisory consume that shared result. `price(type)` supplies dynamic next
  prices, and `blockedRoadTiles()` supplies only wall/barricade boundary tiles
  for the amended map hint. Presentation does not duplicate path checks or
  capacity-to-shortage calculations. This gives the harness semantic read-only
  observations without altering campaign phases or battle pathing.

## 2026-10-19 — Ledges removed; walls and gates interchangeable in prep (user brief)

- **Rocky ledges (`,`) become plain buildable floor.** The ledges existed to stop
  the throat being trivially sealed. Since the trade road is now enforced at
  Start Siege, a sealed choke still needs a gate, which enemies target as its
  weakest point, so the choke is a strong option rather than an automatic win.
  Side effect accepted: those tiles lose their 1.5 movement cost (now 1).
- **Wall ↔ Gate swaps** in prep, single click or drag, atomic: new cost minus
  the old piece's HP-scaled refund (Gate→Wall on an intact gate returns 40 G).
  Swapping a damaged gate equals demolish + build, which is already allowed, so
  no repair exploit. Gate-tool drags over walls also swap (symmetry).

## 2026-10-19 — Houses and farms: always free, only buildable when needed (user decision)

Replaces "free while needed, surplus priced 80/70". The user found surplus
pricing confusing (in Siege 1 the keep covers 6 people, so every house cost
gold). Now houses/farms always cost 0 and the tool is locked (greyed, "NOT
NEEDED") unless housing/food is short of the population. Still prevents free
2×2 blockers being spammed as walls, since you can only build as many as the
population requires. Moving one is free: demolish (refund 0) re-opens the need.
Rejected: always free anywhere (free walls), always free but basin-only.

## 2026-10-23 — Fortress Engineer update (user brief, controller-frozen design)

The player is a hired defense engineer. Gold is the military budget only;
the settlement (houses, farms, inhabitants) belongs to the client and grows by
itself. This supersedes the "houses/farms free while needed" entries above
(those rules existed because the player built civilian buildings; they no
longer do). Already shipped before this brief and kept as-is: full prep
refunds scaled by HP, sealed walls, road check at Start Siege, ledge removal,
wall↔gate swaps, the Start Siege advisory.

Controller modifications to the brief, with reasons:

- **Kill bounties replace the results-screen boss bonus** (foot 2, chiseler 3,
  powder 5, boss 100). Paying both would double the boss reward. Completion
  bonuses and the payout floor are lowered so that the reference campaign's
  treasury entering S2 and S3 stays within ±10% of the pre-bounty values —
  bounties shift income toward good defense without inflating budgets.
- **Siege 1 settlement stays keep-only (6 inhabitants).** The compact start is
  the brief's own example and preserves tested S1 balance.
- **Performance rating 0–100**, all from the siege: inhabitants surviving 40,
  keep HP remaining 30, civilian buildings intact 20, no enemy reached the keep
  10. Tiers: <80 standard (1 house, 1 farm), 80–94 strong (2, 2), ≥95
  exceptional (3, 2). Unspent gold is not a factor.
- **Population = keep 6 + 4 per house.** On Continue the authority first
  rebuilds destroyed houses/farms for free (lost inhabitants are replaced by
  new settlers), then adds growth buildings. An extra farm is added if food
  would fall short; capacity therefore never needs player action, and the
  housing/food readiness checks are removed. The road is the only blocking
  readiness requirement.
- **Inside/outside is computed, not read from the 'C' marker:** flood fill from
  the spawns over walkable tiles; every living military blocker (wall family,
  gate, tower, barricade) stops the fill; civilian buildings do not. Unreached
  tiles are inside. With no walls, everything is outside.
- **Growth planner is deterministic, no RNG.** 2×2 sites on floor/castle tiles,
  ≥7 columns from the spawn edge, never overlapping any structure, pendulum
  site or a built pendulum's strike band, one tile of clearance from military
  structures, and each placement must keep the trade road open. Houses take
  the site nearest (BFS from the keep) to existing habitation; farms take the
  nearest site at least one ring further out with the most open neighbours.
  Ties break by (y, x). On an exceptional rating at least one new building
  goes to the best outside site if one exists. Too little space → place what
  fits and report the shortage; never overlap or demolish.
- **Civilian buildings are untouchable by player tools** (no place over,
  demolish, replace). Player House/Farm tools are removed.
- **Wall family:** wall, gate, spiked wall, golem wall, launcher, retractable
  wall replace one another atomically in prep for new price minus the old
  piece's HP-scaled refund (the existing gate-swap code path, generalized).
  Wall, gate, spiked, golem and launcher support canyon towers; retractable
  does not (it is usually open).
- **Spiked wall** 35 G, 170 HP; every enemy attacking it in melee takes 12 dps.
- **Golem wall** 90 G, 240 HP. At ≤50% HP it opens (tile becomes open floor,
  flow field rebuilt) and a golem emerges: 350 HP, 35 damage area slam
  (radius 1.2) every 1.2 s with 1-tile knockback and 0.8 s stun, leashed to 3.5
  tiles of its wall, crumbles after 30 s or at 0 HP. Enemies can attack it.
  No refund once awakened. It is an emergency defender, never an army.
- **Proximity sensor** 15 G, 1×1, non-blocking, never targeted, radius 1.5
  tiles, configurable delay 0 / 0.5 / 1 / 2 s, 6 s cooldown, links up to 3
  devices. Devices are activated through one mechanism dispatcher
  (`activate(state, device)` by type) so new triggers/devices plug in.
- **Launcher** 70 G, 200 HP, wall-family, facing N/E/S/W set at placement
  (rotate key / panel). It fires only when a linked trigger activates it:
  volley of 3 piercing bolts 0.25 s apart, 30 damage per enemy, range 12 tiles,
  stopped by cliffs and blocking structures; 5 s cooldown. Rejected:
  auto-firing when an enemy is in the lane — it would make sensors pointless.
  Unlinked mechanisms produce a non-blocking advisory warning.
- **Retractable wall** 45 G, 200 HP while raised; starts lowered (walkable,
  ignored by road check and pathing). On activation: rises over 0.4 s, holds 8
  s, lowers over 0.4 s, 6 s cooldown. If any unit is within 0.6 tiles of the
  tile centre it waits; still blocked after 1.5 s → that activation is
  skipped. Raise/lower rebuilds the flow field. Since it always lowers again,
  no permanent deadlock.
- **Sequencing:** milestones commit separately after tests and controller
  review: (1) bounties + settlement growth, (2) spiked/golem walls + palette,
  (3) sensor/launcher/linking, then retractable walls, (4) scout reports,
  pendulum polish, balance, docs.

## 2026-10-23 — Fortress Engineer milestone 1 implementation decisions

- Completion rewards are 188/238/50 G and the payout floor is 100 G. Each
  completion reduction offsets that siege's regular-enemy bounties; the boss's
  100 G moves from results to battle. The measured reference prep treasuries
  remain S2 615 → 615 G and S3 1010 → 1010 G (0% change). Reference payouts
  become 363/463/275 G plus 212/312/450 G earned in battle. Defensive fixture
  positions are unchanged; only its obsolete house/farm placement actions go away.
- Growth distance ranking uses terrain BFS independent of structures, allowing
  outside sites to be ranked across a closed wall/gate ring. Houses minimize
  distance to existing keep/house footprints; farms choose the nearest keep-BFS
  ring beyond habitation, then most open neighbours. Final ties use (y,x).
  Exceptional growth reserves an outside house first so later placements cannot
  consume the only outside site. Existing rubble footprints remain reserved;
  rebuilding them later cannot conflict with automatic growth.
- Client ownership includes damaged/destroyed civilian footprints and keep
  repairs; Repair all therefore only changes military structures. Destroyed
  civilian buildings are restored on Continue before new growth. If an externally
  constructed state obstructs rebuilding, the report records that shortage
  rather than modifying military structures or overlapping buildings.
- The growth overlay is represented by `state.growthReport` during `prep`.
  Dismissal clears the report; the eight-second highlight timer advances only
  during visible preparation via `advancePrep(dt)`. API preparation remains
  callable for headless fixtures. Start snapshots the grown prep exactly;
  retries restore that snapshot without invoking growth or replaying gold labels.

## 2026-10-23 — Growth judges the player's intended perimeter (controller review)

Inside/outside classification, military clearance and the planner's road check
treat breached (destroyed, not demolished) military pieces as still standing.
Why: growth runs right after battle, before the player repairs; with live-only
blockers one breach made the whole keep "outside", and a house could be placed
in a gap that blocks the road once the wall is rebuilt (seen in review: the
reference campaign could not start Siege 2). Gates stay road-passable.

## 2026-10-23 — Fortress Engineer milestone 2 implementation decisions

- Wall-family membership, canyon-tower support, military classification and line
  eligibility live in CONFIG structure flags. Current members are wall, gate,
  spiked and golem. The replacement path also refuses a future non-supporting
  family member when it would strand a canyon tower. No later devices are added.
- Awakening runs at the shared structure damage point during battle, including
  hits that cross both the half-HP threshold and zero. The consumed wall is removed
  rather than becoming destroyed rubble; stale enemy walk targets clear and the
  flow field rebuilds synchronously. Iterating damage snapshots prevents removal
  from skipping neighboring structures during an area hit. Awakening is not a
  demolition/refund or a structureDestroyed event; existing results still count
  the consumed wall's missing HP in structural damage.
- Golems start with a ready slam, pursue at 1.6 tiles/s, and enemies target them
  within the existing civilian chase distance of 2.5 tiles. These additional
  values live in CONFIG. Enemy golem pursuit requires an unobstructed segment;
  otherwise enemies keep their breach route instead of stalling against a wall.
  Existing enemy unit DPS and explosion unit damage apply to golems. Pendulum
  mechanics stay unchanged. All enemy types receive the frozen slam knockback
  and stun; golems never attack structures.
- Golems retain an observable active/crumbled record until the next siege/prep
  transition; HP, origin, remaining lifetime and slam cooldown remain readable
  through the existing live debug state. Continue clears even final-siege golems;
  retry restores the exact dormant-wall preparation snapshot.
- The palette uses compact categorized rows with keys 5/6 for the upgrades and
  R for Repair. Spike sparks are throttled per attacker to 0.2 seconds, separate
  from continuous 12-DPS damage, so crowds receive feedback without text spam.

## 2026-10-23 — Fortress Engineer milestone 3 implementation decisions

- Occupancy is distinct from blocking. CONFIG `blocks:false` makes sensors
  walkable and invulnerable; shared blocking queries serve enemy movement,
  targeting, path cost, road access, golem collision and settlement enclosure.
  Retractable walls use a CONFIG `retracts` flag and block only while raised.
  Nonblocking works do not consume the explosion's six damageable structure slots.
- Device activation/timers dispatch through the type registry in mechanisms.js.
  Sensor delays latch on detection, finish even if that enemy leaves, then start
  the six-second cooldown when fired. Dead linked devices are ignored; links to
  demolished/replaced IDs are removed, and replacements never inherit wiring.
  CONFIG device flags also define link eligibility and unlinked-device advisories.
- Launcher cooldown begins with the first bolt. Bolts travel at 24 tiles/s;
  swept axial segments and per-bolt hit IDs enforce once-only piercing damage.
  Obstructions clip at their near face, rechecked ahead of each moving bolt so
  raised walls stop approaching bolts without removing bolts already past them.
  These supporting speed/feedback values are centralized in CONFIG; frozen
  costs, HP, damage, range, cadence and cooldowns are unchanged.
- Mechanisms update after units move. Retractable occupancy is checked throughout
  rising, not just on activation; an interruption restarts the rise animation.
  The full footprint is checked as well as the frozen 0.6 radius to avoid trapping
  units near tile corners. After 1.5 seconds of accumulated occupied waiting, the
  activation is skipped with the usual six-second cooldown. Only fully raised
  walls block/take damage; lowering opens immediately and animates for 0.4 seconds.
  Each blocking transition synchronously rebuilds flow and clears enemy steps.
  Continue resets timers/lowered state while retaining links, facing, delay and HP;
  retry restores the exact lowered preparation snapshot.
- Five palette categories use a one-open-category accordion to leave room for
  configuration at 1366×768. Keys 8/9/0/L select Sensor/Launcher/Retractable/Link;
  R rotates launcher placement or selection and otherwise keeps Repair. Selecting
  a mechanism via Link or after cancelling construction shows its configuration.
  Advisory warnings are separate from the unchanged road-only Start requirement.
- Semantic sensor, volley, bolt and retractable state is exposed through the
  existing live debug state getter and events, documented in CURRENT_STATE.md.
  This supplies read-only controller observations without an acceptance-only API.

## 2026-10-23 — Fortress Engineer milestone 4: intel, feedback and balance

- Each siege owns four scout bullets in the data layer, describing actual force
  counts, changes from the preceding siege, wall pressure, powder clusters and
  its giant brute without revealing spawn times. Preparation shows growth first,
  then scout intel, then construction. The footer can reopen intel. Read-only
  `state.scoutReport` exposes the pending report; dismissal/reopening use API
  actions. Headless construction remains available. API retry retains its exact
  snapshot; the UI retry action explicitly reopens intel for the new preparation.
- Pendulum hits drive capped dust/debris and hit-scaled shake through one maximum
  shake envelope shared with explosions and golems. Powder blasts descended from
  pendulum kills receive stronger flashes. All additions observe existing events;
  collision, timing, damage and mechanism rules are unchanged.
- Prep wiring uses outlined iron chains with endpoint rivets and selected-link
  emphasis. Battle wiring appears only for a brief firing pulse. Bounty labels
  merge by presentation time (0.35 seconds, two tiles), rather than simulation
  timestamps, so one batched multi-second step produces coherent gold feedback.
  Measured text bounds resolve remaining collisions vertically; pools stay capped.
- The 750 G mechanical S1 fixture uses three towers versus the reference's four,
  plus spiked/golem walls and
  a linked launcher. It wins with zero keep damage versus the 1000 G reference's
  1300 damage; both earn 212 G bounty. All three new damage defenses engage.
  These are layout examples rather than proof of optimal balance; no combat or
  economy CONFIG tuning is justified. Only the visual merge window changes.
- Results separate already-earned bounty gold and readable per-type counts.
  Campaign completion totals bounty income from result history and labels the
  final siege rating as the final contract rating; no new scoring rule is added.

## 2026-10-24 — The Frontier Commission stage (user brief, controller-frozen design)

A second, independently selectable stage. The player is a hired engineer
defending an *existing* settlement under a contract. The canyon campaign is
untouched: its 110 existing tests must pass without edits to their assertions.

Architecture
- **Stage configs, not global rules.** A stage object supplies map, settlement,
  siege schedule, rewards model, allowed tools and flags (`battleConstruction`,
  `contractPayment`, `npcDefenders`, `growth`). The canyon stage config
  reproduces current behaviour exactly; Frontier rules live in new modules
  (`src/sim/frontier/*`, `src/data/frontier/*`) and are reached only through the
  Frontier stage. Shared grid/pathing/structures/enemies/mechanisms are reused.
- **Title screen** with "Canyon Keep Campaign" and "The Frontier Commission".
  The canyon campaign starts exactly as before (`createGame()` default stays the
  canyon so existing tests and harness keep working).
- Same 64×36 grid; Frontier maps are open plains with authored terrain features
  (river/ravine/rock outcrops as impassable `#`, fords/bridges), not the canyon.

Contract economy (controller modifications to the brief, with reasons)
- **The construction budget is the client's money, not earnings.** Unspent
  budget is not paid to the player (otherwise "build nothing, pocket the budget"
  dominates). It *is* the only source of battle-time makeshift construction —
  holding gold in reserve is the trade-off.
- **Assessed value** is recorded at contract acceptance: `value × hp/maxHp`.
  Liability per building = `assessed × (hpStart − hpEnd)/hpStart`; destroyed ⇒
  the full assessed value (one charge, never partial + destroyed). Pre-existing
  damage is never charged. Mayor deduction = liability × `damageLiability`
  (config, ~0.5) + per-civilian casualty penalty, capped at the base fee:
  payment is clamped to ≥ 0, no debt.
- **Mandatory objective fails ⇒ contract failed:** no base fee, no mayor
  bonuses. Owner rewards for promised buildings that survived are still paid by
  their owners (independent parties); kill bounties stay earned.
- Earnings are listed in three separate groups: mayor payment (itemized),
  owner rewards (promised + thank-you), kill bounties. Results are computed once
  and flagged paid; retry restores the pre-siege snapshot and cannot duplicate.
- **Unpromised thank-you payments:** deterministic — each unpromised civilian
  building with assessed value ≥ a threshold that took no siege damage pays
  `thankYouRate` of its value; total capped (config).
- **Rating** from value-preserved %, casualties, mandatory/special objectives and
  promises kept: Exceptional Engineering / Strong Defense / Acceptable Defense /
  Costly Victory / Contract Failed, each with stated reasons. Kills don't count.

Promises & negotiation
- Requests appear as markers on owners' buildings; a panel shows owner, building,
  condition, value and *why* it matters (one line per building type). Options:
  Promise / Decline / Ask more (requires Communication ≥ stated level, +50%
  reward, deterministic) / "Defend it yourselves" (owner self-defends with NPC
  barricades or a hired guard per that owner's rule; no reward, no promise).
- Broken promise: reward lost, reputation −1 (contract-local, shown in rating
  reasons). Declining costs nothing. Contract journal lists all of it.
- Workshop "funds for your next commission" becomes an immediate payment: there
  is no cross-contract economy in this pass.

NPCs
- Simple state machines only. Guards hold a post (keep by default), engage
  enemies within a radius, return to post; militia likewise for a district, are
  weaker, and retreat below 30% HP. Civilians evacuate along walkable paths to the
  keep at siege start; walls block them, gates pass friendlies.
- **Reassignment moves existing guards** (the keep's count visibly drops). It is
  a mayor request gated by Communication with a stated rule (e.g. "Comm 2: up to
  2 guards", "Comm 3: up to 4"). No battle micromanagement.
- NPC self-defense structures are placed at Start Siege on free tiles adjacent
  to their building, never over player structures, never sealing the trade
  route or a building's last access; skipped deterministically otherwise. They
  never cost the player's budget.

Two construction classes
- Class A (wall, gate, towers, spiked, golem, launcher, sensor, retractable,
  pendulum): preparation only. Class B (barricade, palisade, caltrops):
  prep or battle. Frontier only; the canyon gets no battle construction.
- Battle build: costs budget gold (×1.0), hard cap per siege (`emergencyCap`
  gold) and a max of 3 sites under construction at once; build time 2.0 s base
  minus Field Engineering. The site is non-blocking while building; it completes
  only when no enemy/NPC occupies it (waits, like retractable walls). Cannot
  place within 1 tile of an enemy, on rubble of a destroyed Class A piece in the
  same siege, or where it would seal every enemy route to the keep. No battle
  demolition or refunds. Kill bounties never refill the budget.

Skills (Milestone E)
- Four skills, starter values Communication 2, Structural 1, Field 1,
  Mechanical 1, max 4. Each level has one visible effect (Structural +5% Class A
  HP per level above 1; Field −0.3 s build time per level above 1; Mechanical
  −8% device cooldown per level above 1; Communication gates options). Effects
  apply only in Frontier. A completed contract grants 1 development point
  (2 for Exceptional); the career record is kept by the UI in localStorage
  (try/catch, optional) and passed into the sim as plain data.

Procedural contracts (Milestone F)
- Seeded and template-guided: authored terrain patterns × procedural building
  clusters for three archetypes (Compact Town, Twin Settlements, Town + Outpost).
  Validation as listed in the brief; deterministic reject-and-reseed up to N
  tries, then the handcrafted fallback. Seed shown; "Generate New Contract",
  "Replay Contract", "Enter Seed" added only after generator tests pass.
  Twin Settlements: both keeps mandatory and the budget is shared.

Deferred / rejected for this pass
- Cross-contract economy and persistent reputation; elaborate social sim.
- Titan's Pendulum only appears on Frontier maps that author a pendulum site.

## 2026-10-24 — Frontier Commission slice 1 implementation decisions

- Stage descriptors supply terrain, settlement selection, siege data, payment
  model, tool list, targeting and feature flags. An absent stage ID resolves to
  the canyon descriptor, preserving default factory state and numeric seeds.
  Frontier selection constructs a fresh independent contract; the UI alone
  opens the title at boot. Stage-aware grid queries retain their original
  two-argument canyon behavior.
- Owned properties remain in the shared structure list, so all existing damage,
  explosions and occupancy systems apply. Owner metadata extends the existing
  civilian tool-protection rule to shops, warehouses and the workshop, including
  destroyed footprints. Property-specific flow fields reuse the shared breach
  algorithm and revision invalidation; each raider commits to at most one
  property before returning to the keep route. The Frontier brute ignores
  civilian/golem distractions and advances along the keep breach field.
- Acceptance assessments are independent of the Start Siege retry snapshot.
  Each property contributes one current loss against its acceptance HP. Cash
  values round to cents after calculation; pre-existing damage is excluded.
  Finalization records paid results once and never puts earnings into client
  construction gold. Failure still honors surviving independent owner promises.
- The workshop's immediate payment is a conditional owner advance, shown in
  the contract earnings ledger at acceptance and reconciled in final owner
  rewards. Breaking its promise yields zero final reward, without debt or a
  negative construction budget. This preserves both the immediate-payment
  request and the frozen broken-promise rule within a single contract.
- Slice 1 records self-defense intent and renders already-posted static keep
  guards. NPC AI, guard reassignment, emergency construction, skill advancement
  and procedural generation are deliberately deferred to their named slices.

## 2026-10-24 — Frontier Commission slice 2 implementation decisions

- Frontier stage flags enable autonomous NPCs and emergency construction through
  stage-only lifecycle hooks. Canyon retains its inhabitants, combat/economy,
  schedules and tool permissions; its 110 test assertions remain unchanged.
- Guards, district militia, civilians and enemies pursuing NPCs use bounded,
  orthogonal friendly/enemy path searches. Gates and the keep pass friendlies;
  failed routes are cached against goal/position/structure revision and produce
  explicit shelter/hold states rather than endless blocked movement. Militia
  retreat is latched below 30% HP. Frontier explosions and brute slams can kill
  exposed defenders/civilians; shelter protects evacuated civilians.
- Guard requests specify the desired total at a named post. Limits apply across
  all guards moved from the keep (Comm 2: two; Comm 3+: four), and requesting
  zero recalls that post. These are the same four professional guards, with
  changed positions/counts; owner-hired guards are separate and cannot be
  reassigned. There are no battle orders.
- Owner defenses deploy after the exact retry snapshot, before evacuation.
  Stable perimeter order picks free adjacent cells, preserves trade access and
  every property's last access, and skips unsafe pieces. They cost zero and
  carry `npcOwned`/owner-building metadata. Merchant self-defense hires a guard;
  the authored stubborn barn owner deploys palisades. Journal entries record
  deployed/skipped state and concrete piece/guard IDs.
- Class B battle placement reserves budget and cap gold immediately. Sites
  remain outside structure occupancy until their timer and live-unit clearance
  permit completion. Route checks count all reserved blocking footprints to
  prevent simultaneous sites closing the final enemy route; completion rechecks
  route safety after intervening changes. Destroyed Class A footprints,
  including awakened golem walls, remain prohibited for that siege. Timers,
  waiting states, spent/cap gold and destroyed footprints are exposed as plain
  semantic state. Starter Field 1 has no reduction; the frozen Field reduction
  hook is present without progression UI.
- Palisades are 12 G/100 HP (barricades stay 8 G/70 HP). Walkable caltrops cost
  10 G, hit each entering enemy once for 4 damage and a two-second 50% slow,
  then expire after ten uses. Emergency supply spending is capped at 120 G per
  siege, with three sites and a two-second base timer. All tuning is in CONFIG.
- Whole-gold accounting supersedes slice 1's cents. Assessments and each
  building liability round first; district/contract totals sum those integers.
  Payment line items also round before summation. Preservation percentages keep
  one decimal, and displayed monetary lines reconcile exactly with totals.
- The handcrafted settlement now has 24 civilian buildings plus the keep:
  eleven houses, four shops, two warehouses, workshop, five farms and barn.
  Bending river banks and branched roads retain the central ford. Distinct type
  sprites make protection choices readable. The existing 800 G budget and
  public-action defense fixtures still demonstrate distributed protection,
  exposed-district losses and empty-defense defeat, so no canyon or Frontier
  siege balance was changed in this slice.
- The title uses a full-width centered pair of cards and hides game HUD/build
  controls. Frontier battle presentation adds live objective/property/civilian/
  promise/supply observations and visible site progress/waits. Controller/Claude
  owns visual judgment; no browser acceptance or screenshot run was performed.

## 2026-10-24 — Frontier Commission slice 3 implementation decisions

- Frontier receives a normalized copy of four skill levels at contract start.
  Structural changes only player Class A maximum HP; client property and
  Class B retain their authored HP. Mechanical scales device cooldowns at
  activation/reset, leaving volley, rise/hold and swing durations unchanged.
  Field uses the frozen reduction and 0.8-second floor. Placement still uses
  the same footprint, terrain, support, route and affordability checks.
- The UI owns a small career record and optional guarded localStorage access.
  Awarded contract-session tokens live outside simulation and retry snapshots;
  a paid victory awards once, failure never awards, and a later successful
  retry of a failed contract can award. Fresh replay/restart is a new played
  commission. Spending and reset happen on the title before acceptance;
  neither earnings nor reputation carry into construction budgets.
- Generated commissions combine three authored terrain patterns with seeded
  irregular lots and a connected road tree. Compact Town, Twin Settlements
  and Town + Outpost each have three valuable districts. Acceptance value
  scales the shared budget within Frontier-only CONFIG limits. Entries vary
  across east and north/south edges; scouts count the actual generated schedule.
  Owner requests draw from a data pool with seeded owner names.
- Validation rejects unsafe objectives, blocked access, overlapping lots,
  disconnected roads, unreachable keeps, insufficient defensive space and
  missing district choices. Attempts use deterministic seed mixing, capped at
  eight, then clone the handcrafted fallback. Test hooks can force rejection
  but cannot bypass validation. Contract metadata records attempts, reasons
  and fallback. String seeds normalize to the displayed uint32 before both
  map generation and simulation RNG initialization, so displayed-seed replay
  also reproduces actor/RNG state.
- Both Twin Settlements keeps are mandatory. Frontier breach fields use all
  living keeps; civilians route toward their nearest keep and emergency blocking
  construction preserves routes to every keep. The Canyon single-keep path
  and loss rules remain unchanged.
- Special objectives protect a named warehouse/store/infirmary, or require
  at least 80% of the farming district's original properties to remain
  standing (building count, including barns). Each states location,
  mandatory/optional status, reward and penalty. Mandatory failure ends the
  commission; optional loss reduces the nonnegative mayor fee and prevents
  Exceptional Engineering. Special penalties are separate result line items.
- Balance fixtures select a keep-focused scenario from its initial optional
  objective briefing, before combat; sacrificing a mandatory outlying
  objective is intentionally not a valid keep-only plan. Full rectangular
  district curtains provide a transparent equal-defense estimate, not a
  claim about minimum-cost terrain-assisted protection. No existing Canyon
  or handcrafted Frontier combat, reward or construction prices were tuned.
- Final `npm test`: 169 passed, 0 failed, including the original 110 Canyon
  assertions. Generator checks sweep 30 seeds per archetype without fallback.
  Keep-focused generated victories use Compact seed 2 (82.6% preserved),
  Twin seed 3 (73.3%; keeps 2000/1220 HP), and Outpost seed 1 (73.8%).
  The controlled reassignment fixture isolates simultaneous farm/keep contacts:
  farm liability 180→0 G trades keep HP 2000→1646. A negotiated hamlet promise
  pays 150 G against 140 G dedicated defenses in a full-contract victory.
  Early fixture failures were traced: isolated guards died before later
  full-schedule raids; even tower allocation left the southern twin keep
  facing a 69-HP brute. Fixtures now isolate the guard mechanism and weight
  southern tower coverage. Product balance was not changed to fit the tests.
  No controller acceptance, browser suite or visual evidence was produced.

## 2026-10-24 — Generated contracts: real variety (controller review)

Review of slice-3 seeds found the "river" was a porous column of water blocks,
the town district was the same rectangle on every seed, and budgets were
clamped to the minimum. Changed: four terrain patterns (river-fords,
river-bend, ridge-passes, open-outcrops); rivers are a continuous seeded walk,
2–3 tiles wide, with 1–3 two-row bridge/ford crossings rendered as planks or
stepping stones (the handcrafted ford now renders the same way; its data is
unchanged); district position/size jitter per seed with overlays drawn from the
actual clusters; budget = base + assessed×rate + raiders×perRaider, clamped
600–950. In-game skills collapse to one hover line so the five-category palette
still fits 1366×768; the full skills panel stays on the title screen.
Rejected: arbitrary noise terrain (the brief asks for authored patterns first).

## 2026-10-24 — Central castles and multi-directional sieges (user brief, controller-frozen)

Applies to generated Frontier contracts. The canyon stage is untouched. The
handcrafted Frontier contract keeps its layout and east-only schedule as the
"single major front" reference (its fixtures stay valid).

- **Layout follows the threat.** Generation picks the siege plan (fronts) and
  places settlements relative to the map centre: the primary keep within
  ~6 tiles of centre (jittered, never exactly centred), neighbourhoods around it
  asymmetrically, farms/outskirts outward, satellite hamlets toward some edge.
  Twin Settlements: two keeps on opposite or diagonal sides of centre, ~16–26
  tiles apart, no single central keep. Terrain patterns must not cut through
  the town (rivers/ridges offset from the centre or crossing it with bridges).
- **Fronts:** 8 compass directions (N, NE, E, SE, S, SW, W, NW); entry regions
  on the matching edge/corner. Plans: single front; main + secondary; main +
  diversion(s); 3–4-direction encirclement. Never mandatory four-way. Weights
  are unequal by default (e.g. 70/20/10); enemy totals stay as budgeted, each
  group is assigned to one front; bosses travel with the main front.
- **Waves:** a contract siege may have two waves; wave 2 may shift the main
  front ("staggered fronts" and "principal direction changes" are expressed
  inside one siege, since Frontier contracts are single-siege). Multi-siege
  contracts are deferred.
- **Intel is honest but approximate.** Edge arrows sized by band (Major ≥50%,
  Secondary 20–49%, Minor <20%) — no exact counts or times. Every front that
  will attack is shown. Minor fronts may be labelled "possible raiding party"
  (uncertain) but never omitted. Wave-2 shifts are reported as "a second wave
  may come from X". In battle, an edge warning appears ~5 s before any group
  enters from a front that has not yet attacked.
- **Validation adds:** every spawn on the map edge and ≥ 8 tiles from any
  district; every front has a walkable route to a keep; roads lead from
  most fronts toward the town; no front unreachable-by-terrain; the main front
  carries ≥ 50% of strength; seed-determinism includes the siege plan.
- **Anti-ring rule (balance fixture):** the cost of walling the map's full
  inner perimeter, or a closed ring around every district, exceeds the budget
  by a wide margin, and a front-weighted plan preserves more value than an
  evenly spread plan of the same cost on at least one seed per archetype.

## 2026-10-24 — Multi-directional sieges: implementation decisions

- "Main front ≥ 50%" is enforced **per wave**: a shifted second wave can make
  two fronts nearly equal overall (e.g. 55/45) while each wave stays clearly
  unequal. Requiring it overall would have made wave shifts almost impossible.
- Scout intel gives a total rounded to 5 ("roughly 20 raiders") and banded
  per-front strength; chiseler/powder numbers become "a few / several / many".
  The old exact-count bullet and its test were replaced.
- Balance finding: putting every tower on the main front often loses because
  diversions and second waves reach the keep; an even ring around the keep
  usually wins but leaks value; a plan weighted by the scout bands won 30/36
  sweep runs vs 28/36 for even rings, each better on different seeds. The
  fixture asserts the weighted plan beats an equal-cost even ring on seed 1
  (multi-front in all archetypes) rather than claiming it always does.
- Rivers/ridges are kept out of districts entirely (no bridged towns) so the
  existing continuity/crossing rules hold; they now run horizontally or
  vertically. Centre jitter is ±3×±2 tiles plus ±2×±1 keep jitter (≤6.5 tiles).
- Same seed across archetypes shares the first RNG draws, so plans/terrain can
  look alike between archetypes on one seed; accepted (seeds still differ).

## 2026-10-25 — Fortress Engineer & Garrison update: frozen design (controller)

Scope and preservation
- **Frontier-only changes.** Gate HP 130, reusable golems, emergency repairs,
  spendable bounties, garrisons, infirmary, archers and cavalry apply only to
  `stageId==='frontier'`. The canyon campaign keeps gate 180 HP, its one-shot
  golem and its existing bounty flow, because preserving the authored
  three-siege balance outranks a global stat change. Rejected: global gate/golem
  changes (would silently rebalance the reference campaign fixtures).
- The handcrafted Frontier contract keeps its 4 footmen (its fixtures depend on
  them); generated contracts get seeded garrisons.

Economy
- **Funding order in battle:** emergency spending (Class B sites and repairs)
  draws client funds first, up to the existing 120 G client emergency allowance,
  then earned bounty gold, which has no cap. The HUD shows one combined
  treasury; the ledger keeps `clientEmergencySpent`, `bountyEarned`,
  `bountySpent` separately. Spam stays limited by build time, 3 simultaneous
  sites, a cap of 12 living makeshift (Class B) structures, placement rules,
  and no rebuilding destroyed Class A.
- **Final pay:** engineer earnings include only *unspent* bounty
  (`bountyEarned - bountySpent`); results list gross bounty, battlefield
  spending and unspent bounty. Unspent client funds stay the client's.
- Retry restores the pre-siege snapshot including the ledger; death bounties
  are keyed by enemy id so repeated death processing pays once.

Repairs
- **Pay-as-you-go:** emergency repair is charged per HP actually restored, at
  1.5× the preparation repair price per HP. An interrupted or unaffordable
  repair stops; HP already restored is kept and was already paid; nothing is
  reserved or refunded. Rejected: up-front reservation (refund edge cases).
- Allowance 25% of max HP per structure per siege, cumulative; one repair
  restores the remaining allowance over 5 s × Field multiplier
  (L1 1.0, L2 0.85, L3 0.7, L4 0.55). Blocked within 3 sim-seconds of the last
  enemy damage event; damage during repair interrupts it.

Engineer creation
- All skills start at 1 + 3 free points, each ≤ 3 at creation; 4 via career.
  Presets: Diplomat C3 S1 F2 M1; Fortress Expert C1 S3 F2 M1;
  Field Engineer C2 S1 F3 M1; Mechanist C1 S2 F1 M3.
- **Legacy careers** (existing v1 record with any progression) keep their
  skills/points untouched and are only asked for a name and portrait. An
  untouched default record counts as no career. Starting a new career discards
  the old progression, so re-creating never yields free points.
- Reputation = average rating score of the last 10 contracts; history keeps
  the last 20 (seed, archetype, rating, earnings).

Garrisons
- Strength budget: footman 1, archer 1.2, cavalry 2. Any non-empty subset of
  types is valid; seeded from size, wealth, archetype and difficulty; cavalry
  weighted down in poor settlements but never forbidden.
- **Archer wall network:** nodes are intact wall/gate/spiked/dormant-golem
  tiles and integrated towers, 4-connected. Access points are towers, the two
  wall tiles flanking a gate (gatehouse stairs) and walls touching the keep.
  Archers never occupy ground collision; if their tile is destroyed they drop
  to an adjacent walkable tile, take fall damage and are briefly stunned.
  Without reachable battlements they fight from the ground near the keep.
- **Cavalry** sortie through intact friendly gates only, using the friendly
  route graph (gates passable, walls not); slower in caltrops and narrow
  tiles; with no route home they shelter outside the nearest gate and fight
  defensively.
- Infirmary per keep: 2 patients, 3 HP/s each, 120 HP pool per siege;
  conventional units only, never while fighting, stops if the keep falls.

Golems (Frontier)
- Dormant 240 HP, active 160 HP max, HP fraction preserved across forms.
  Guard leash 1.5 tiles, Patrol 4 tiles; 20 s active, 30 s cooldown.
  Mechanical: cooldown −8/16/24% (L2–4), return speed +10/15% (L3–4).
  Manual release or auto-awaken at ≤ 50%. If the breach is occupied the golem
  waits nearby and keeps fighting until it can reform (no timeout death); a
  dead golem leaves the breach open for the siege.

## 2026-10-25 — Frontier Commission Phase A implementation notes

- Implements only the frozen economy, emergency repair, gate and breach-routing
  rules. Later garrison, character, infirmary and golem work remains deferred.
- The true preparation state is cloned before battle initialization. Battle
  initialization takes remaining prep gold as the client balance and clears
  attempt-local ledger/death IDs/repair state. Retry restores every original
  field, and starting again creates the same baseline without farmable earnings.
- `emergency.constructionFunds` is remaining client money in battle; `spent`
  remains a compatibility total of construction plus repairs. Dedicated source
  and purpose fields are authoritative. Payment uses fractional HP/gold; existing
  whole-gold final-payment rounding is unchanged. Results explicitly distinguish
  spending from bounty amounts so only unspent bounty contributes to earnings.
- Makeshift capacity includes surviving player prep works and reserved sites;
  client/NPC self-defense pieces are excluded from the player's twelve slots.
- A repair limited by missing HP restores that amount over the full configured
  Field-adjusted duration. Starting requires positive spendable funds, permitting
  partial repairs; cancellation is a headless API action and retains cumulative
  allowance. Enemy melee/slams and powder blasts carry an explicit enemy damage
  source; pendulum friendly fire does not reset the damage-free timer.
- Major-road exits are actual road tiles on the boundary or adjacent to a spawn
  (the handcrafted road ends just before its eastern spawn). Each living keep
  requires friendly access to every such exit. The advisory names failed pairs.
  Auto-gates belong to wall-line placement; a deliberate single wall replacement
  preserves all mandatory routes. Footpath/decorative metadata is ignored.
- Frontier breach costs are per-type HP weights with a gate multiplier, cached
  by enemy type/target/revision. Canyon keeps the original shared field/costs.

## 2026-10-25 — Frontier Commission Phases C/D implementation notes

- Frozen garrison/infirmary/archer/cavalry decisions implemented only for
  Frontier. The existing character-creation work is preserved; this file had
  Phase A notes and the frozen design but no separately labelled Phase B notes.
  DESIGN.md is absent; SPEC.md remains authoritative. CURRENT_STATE.md was
  read and left untouched. No golem redesign is included.
- Generated garrisons use a separate seed stream per settlement so adding
  rosters does not consume terrain/siege/request RNG. Independent twin keeps
  and the remote outpost get rosters; outpost patients use the main keep.
  Handcrafted/fallback retain four footmen. `guards` keeps its compatibility
  name and AI, with `role: 'footman'`. Home posts/keep IDs distinguish twin
  returns; Communication requests still move existing footmen only.
- Final roster costs: footmen 1, archers 1.2, cavalry 2. Budget is the floored
  3–8 clamp of (2 + .35 × property count + .002 × property face value × wealth
  + .5 × existing military pieces + .03 × raid strength) × archetype factor
  (Compact 1, Twin .85, Outpost .9). Wealth is seeded in [.65,1.35]. Type
  weights are 1/1/.65; below .9 wealth cavalry weight and inclusion chance
  multiply by .25. Independent type inclusion chance is .5, with a weighted
  non-empty fallback. Purchases never exceed strength budget.
- Every living keep starts each siege with two beds, 3 HP/s per patient,
  120 HP total. Most wounded by HP fraction get priority (stable ID ties).
  Conventional units travel normally; archers descend their connected line,
  cavalry first finish their gate return. Treatment pauses for reachable
  enemies within 1 tile. Recovery hysteresis: footmen/militia 30% trigger,
  archers 35%, cavalry 40%; release at 85% (cavalry 80%). Unreachable/depleted
  care retries at 1 s. No resurrecting, golem care or destroyed-keep care.
  Old militia coverage now checks return to post after recovery instead of
  permanent shelter, preserving the retreat and enemy-death assertions.
- Wall topology is read-only, orthogonal and independent of collision/flows.
  Integrated towers require an adjacent eligible wall node. Archers climb and
  descend at walking speed, never jump components; blocked stairs leave an
  explicit stranded-wall state. Lost nodes land on adjacent safe ground,
  falling back to the destroyed tile if surrounded. Final archer values:
  HP 60, speed 1.8, range 5, damage 6, interval 1.4 s, projectile speed 18,
  fall damage 12, stun 1 s, threat/access scan interval .5 s. Tower stats stay
  range 6.5 / damage 12 / 1 shot per second.
- Final cavalry values: HP 130, speed 3.2, damage 10, interval 1.1 s,
  first-hit bonus 10, sortie limit 8 s, rest 2 s, cooldown 12 s. Target radius
  18, group radius 2.5, maximum target group 3; three nearby foes trigger
  retreat. Caltrops speed/damage .55, narrow speed/damage .65 (two blocked
  neighbors), dense damage .65. Decisions every .75 s; farm/road priority
  radius 5, specialist score +3, road/farm score +2. Return routes require
  an intact gate even when a destroyed gate leaves open ground; otherwise
  riders shelter outside a gate and defend until a valid route exists.
- Ground archers/riders join enemy targeting, blast/slam damage and build/
  retractable occupancy checks. Mounted archers avoid only ground targeting
  and occupancy. Shared arrows keep ordinary tower behavior and allow a
  per-projectile speed. UI adds concise rosters, map symbols, live counts/
  pool and per-type survivors/losses without selection or battle orders.

## 2026-10-25 — Phase C/D completion notes (controller)

- Codex stopped at its usage limit before the final test run; the controller
  completed the phase. Infirmary patients inside a keep are `sheltered` (like
  evacuees) so raiders outside stop pathing to them.
- Combat-contact and enemy-chase checks use a bounded reachability search
  (`reachableWithin`, ≤ 3× chase radius) before any full route. Unbounded
  searches toward unreachable defenders made one generated siege take 138 s.
  Rejected: caching failed routes per enemy (enemies move every tick).
- A brute already in its slam windup completes the slam rather than switching
  to a nearby defender; the slam is its area threat to archers and cavalry.

## 2026-10-25 — Phase E: reusable Frontier golem walls (controller)

- Implemented by the controller after Codex reached its usage limit.
- **The wall stays in `state.structures` while its golem is out**, flagged
  `awakened`; `blocksStructure` treats it as open. Pathing, emergency repair,
  archer battlements and damage all see a gap, while the occupied tile still
  refuses construction. Rejected: splicing the wall out and re-inserting it on
  reform (canyon's approach), which loses mode, ids and links on retry and
  would let construction claim the breach.
- The golem keeps `status:'active'` for its whole sortie (fighting, returning,
  waiting) so existing enemy targeting, explosions and occupancy checks apply
  unchanged; a separate `phase` drives the return.
- Returning uses a grid BFS over open, non-blocking tiles; the chase step is
  unchanged. With no route the golem stays and fights, retrying every 0.5 s.
- Obstructed breaches have no timeout: the golem waits and keeps slamming
  (frozen decision). Reform needs ≥ 1 HP on the wall.
- Auto-awakening is blocked while reforming/cooling; damage then hits the
  wall normally and can destroy it. A lethal hit on a dormant wall destroys it
  rather than releasing a 0-HP golem.
- Battle UI lists golem walls with state, HP, timer and a Release button;
  battle clicks on the map stay reserved for emergency tools.
- Battle HUD shows **spendable** gold (client emergency allowance left plus
  unspent bounty), not the client's whole remaining budget, which overstated
  what could be spent by thousands.
- Balance probe (seed 1, weighted towers + two golem walls, release at
  3 tiles): compact/outpost victories with 1 release, 1 reform and golem slams
  each; twin saw no contact at those walls. All three were victories.

## 2026-11-09 — Castle Builder — Your Fortress (new third mode)

Source: the user's "Castle Builder: a living fortress" plan, reviewed by
Claude (asked to accept, reject, modify or add at its discretion; implemented
directly by Claude at the user's request, without the worker router). Rules
are in SPEC §14.

- **Run on the Frontier simulation, not a fourth engine.** Castle state is
  `stageId:'frontier'` plus a `castle` object; `stageFor` returns
  `STAGES.castle`. Garrisons, archers, cavalry, militia, infirmary, reusable
  golem walls, Class B battle construction and the damage-free repair rule
  come for free. Rejected: a new `stageId` (≈90 `stageId==='frontier'` checks
  would each need a third branch) and a rewrite.
- **Separate screen, renderer and camera.** `#castle-app` with its own canvas,
  `CastleInterface` and `CastleRenderer extends Renderer`. The classic UI only
  gained guards and a title card. Rejected: threading zoom/pan through the
  1280-px fixed classic renderer and its 300-line interface.
- **Camera:** the world draws offscreen at 20 px/tile and blits through one
  transform; hit-testing is the exact inverse. Overview = 0.625 (whole map),
  default 1.0, 1.25 after placing the keep; nothing is ever shrunk to fit.
- **Castle-only prices** (`CONFIG.castle.prices`) override shared structures so
  walls are cheap enough to build a real castle without touching Canyon or
  Frontier balance.
- **Logistics is real but bounded.** Three resources only (ammunition, repair
  materials, food as a rate). Porters follow cached reverse-Dijkstra fields on
  a two-layer ground/battlement graph instead of re-planning per tick; fields
  refresh with structure revisions and 2-s danger buckets. Rejected: per-porter
  A* every tick, and individual-arrow hauling.
- **Danger is reachability, not radius.** First version used a 3-tile radius,
  which marked porters behind an intact wall "in danger" from attackers outside
  and could never cut off short routes; now danger spreads 3 steps through
  ground enemies can actually walk, and >3 danger tiles = cut off.
- **Wall-mounted posts are supplied from the battlement only**, so porters
  never walk outside the curtain to hand up oil; repairs may work from either
  side.
- **Heights are a line-of-sight rule, not HP:** eye = standing height + 1, a
  blocker hides only if as tall as the eye. Low walls are climbable
  (non-blocking, 35% speed) rather than another HP tier.
- **Murder holes are a gate upgrade, oil a wall piece.** Both need targets
  beneath them before they fire (no wasted charges); both are fed by porters.
- **Keep last stand added:** the keep shoots from its reserve and takes 55%
  enemy damage. Without it a brute that slipped through killed the keep in
  ~12 s regardless of layout.
- **Anti-maze rule:** houses are cheap to breach (120 HP), foot raiders commit
  to nearby settlement buildings, and chiselers sap exposed towers/oil/
  launchers; every building must keep one door tile. Clever mazes stay
  possible but not invulnerable. Rejected: forbidding dense layouts.
- **Sappers and wall towers** were added after the balance probe showed
  towers-only castles beating every walled castle: towers joined to a wall
  get +1.5 range, and chiselers go for exposed towers.
- **Defeat = exact retry** of the siege (same as other modes) rather than a
  ruined-castle continuation; the save is taken between sieges.
- **Deferred:** the plan's §12 roster (extra buildings, advanced walls and
  machinery, Assault Colossus, negotiation, factions, eras), plus a dedicated
  Porter Station building (stables adjacency covers the cart bonus).

Balance probe (headless, scripted active play — rally/oil/holes when ready —
start 2000 G, between-siege repairs and recruits):

| Layout | S1 | S2 | S3 |
| --- | --- | --- | --- |
| Open courtyard ring + 4 wall towers | win, keep 2200 | win, 2200 | win, 2200 |
| Street maze (houses) + same ring | win, 2200 | win, 2200 | win, 1628 |
| Towers only, no walls | win, 2200 | win, 2200 | win, 1628 |
| Low outer ring + inner ring | win, 2200 | win, 1056 | loss |
| Deliberate "strong" plan, maze variant | win | win | loss (keep fell at 68/77) |

S3 losses traced to towers running dry and the second brute arriving
unopposed — logistics decide the late game, as intended. Not human-playtested.

## 2026-11-22 — Castle Builder: gradual settlement growth & population

Plan source: user-supplied "Gradual Settlement Growth & Population System"
brief, reviewed and modified by Claude; rules in SPEC §15.
Castle Builder only; Canyon and Frontier untouched.

- **Preparation is a running settlement clock** (1 day = 30 sim-seconds at 1×;
  pause/1×/2×/4×). Each siege arrives on a deadline in days (S1 8, S2 6, S3 6,
  later 5), or earlier if the player faces it. *Why:* gathering, construction
  and immigration need time to pass; without a deadline waiting has no cost.
  Rejected: untimed prep with manual "end day" (micromanagement).
- **Keep pre-built** near the zone centre: 10 beds, 6 villagers, ~7 days of
  food for villagers + garrison, 45 timber, 1000 G. Keep placement is gone from
  the economy palette. Rejected: keeping keep placement (the brief wants a
  functioning Keep from minute one).
- **Gold stays; food, timber and stone are added** as material costs per type
  (`CONFIG.castle.materials`). Stone buildings unlock by stock only (build a
  Stonemason near rock); Barracks need 12 villagers. Rejected: replacing gold
  (repairs, recruits, income and every military price already use it) and a
  tech tree (the brief prefers practical requirements).
- **Reuse over new types:** House (now 5 beds), Farm (2 farmers, no static
  food), Palisade = "Wooden palisade", Armory = the brief's "Workshop". New:
  Forager's Hut, Woodcutter's Camp, Stonemason (need forest/rock within 4
  tiles; yield scales with nearby tiles) and the Watchtower — a `tower` with
  `variant:'watch'` (30 G + 20 timber, 140 HP, −1.5 range, 18 ammo, height 2)
  so every existing tower behaviour applies without duplicated checks.
- **Construction projects:** placement allocates gold + materials at once
  and lays out a project (not a structure: it does not block, shoot or get
  attacked); builders walk there and add worker-seconds; on completion the
  original placement path creates the structure with no second charge.
  Drawn as staked outline → timber frame → rising walls. Cancel/demolish a
  site refunds 100%. Instant by design: roads, wall-family replacements,
  murder-hole installs, ruin rebuilds/repairs, battle emergency construction.
  Projects pause during sieges.
- **Workforce:** villagers are visible sim entities on the porter ground graph.
  Players set Food/Timber/Stone/Construction priority (off/low/normal/high);
  a deterministic allocator applies safeguards first (food workers when under
  3 days of food, ≥1 builder whenever a project waits unless Construction is
  off), then spreads the rest by weight with hysteresis. The keep's 2 forage +
  2 wood slots always exist, so the economy cannot deadlock.
- **Recruiting a soldier consumes a villager** (and gold), keeping ≥3 workers.
  The keep's household guard is free. *Why:* the brief lists "military duties"
  as a workforce assignment; this makes it a real trade-off.
- **Growth:** immigration (primary) = base 1.2/day × food factor (≥5 days 1,
  2–5 days 0.5, <2 days 0) × safety (0.5–1.5) × happiness (0.75–1.25), only
  into free beds; settlers visibly walk in from a road entry. Births are
  abstract and slow. Famine: after 1 day without food one villager leaves per
  day, never below 6. Safety = structural (towers, watchtowers, wall pieces)
  + fading event memory (+20 victory, −4 per villager lost, −3 per settlement
  building lost); it only modifies immigration speed. Happiness is a simple
  sum of food, housing and safety. Homeless after lost houses halt growth but
  nobody is removed.
- **Sandbox option** (`createGame({stage:'castle', sandbox:true})`) keeps the
  original rules (place keep, gold only, instant). The existing castle
  mechanics tests use it; no title-screen entry. Save version 2; version-1
  saves migrate into the economy keeping layout, gold and garrison.
- **Deferred:** residential zones / autonomous house building (projects and
  the allocator are the extension points), demography, armory/blacksmith
  staffing, project re-ordering, demolition material refunds.

## 2026-11-22 — Settlement economy balance pass (headless probes)

- **Keep arrow reserve 100 in economy mode** (sandbox keeps 40). *Why:* a
  pre-existing Castle Builder behaviour. With any house or farm near the keep,
  siege-1 raiders stop to loot it and then reach the keep in one clump. The 40
  arrows run out by about t=60, archers sheltering at the keep cannot see past
  it, and the two footmen are overwhelmed, so the keep fell (sandbox
  reproduces this). A bare keep happens to face raiders one at a time and
  survives. The old 2000 G start hid this because players always built towers.
  With 100 arrows every probed opening wins S1 (keep ≥ 2041/2200). Rejected:
  changing combat/LOS rules (the brief asks to preserve combat).
- **Faster materials:** keep wood 1.5, forager 4.5, farm 6, woodcutter 8,
  stonemason 5 per worker-day; palisade 1 timber; immigration 1.6/day; start
  gold 1600; S2/S3 deadlines 12 days (later sieges 10). *Why:* at the first
  values, scripted plans stalled with timber/stone/gold short and builders
  scarce; rings and stone towers were never reached before S2.
- **S2 still lost by every scripted plan** (49 attackers + a brute), even with
  6 towers + a stone ring. The original sandbox reference castle (1600 G:
  full stone ring, 4 towers, barracks + recruits) also only just holds S2
  (keep 55 HP). The scripted plans are crude, so S2 fairness is unresolved.
- **Economy sieges thinned (user decision, 2026-11-22):** in economy mode,
  sieges 2/3/later keep their brutes but scale soldier counts and brute HP by
  0.70/0.72/0.75 (S2 ≈ 35 soldiers + a 910-HP brute; S3 ≈ 55 + two 1152-HP
  brutes). Sandbox sieges are unchanged. *Why:* traces showed the S2 brute
  reaching the keep with ~750 HP and smashing it from 2200 to 0 in ~20 s,
  whatever else was built; thinning soldiers alone did not change S2. After
  scaling, a wall-first plan (stone ring + 6 towers) holds S2 with the keep at
  55 HP (the same margin the original reference castle had) and loses S3;
  weaker plans lose S2. Rejected: buffing watchtowers/palisades
  (more combat surface touched) and leaving S2 unchanged.

## 2026-11-29 — Zombie Siege mode (design freeze; SPEC §16)

- **Playable UI:** a fourth title card validates Continue through `loadZombie`
  on an isolated game, cached by the saved text. The UI owns the single
  `canyonKeep.zombie.v1` slot and autosaves preparation, including after
  Continue/retry and construction/posting changes. Storage failure stays
  visible to the player and never changes simulation state.
- **Independent screen and camera:** a dedicated canvas uses the Castle
  Builder world-pixel camera, 1280×800 view, 20-pixel tiles and its exact
  inverse for pointing. Whole-map overview, anchored wheel/pinch zoom and
  mouse/keyboard panning share those conventions. Existing mode rendering
  and controls retain their separate branches.
- **Tactical readability:** coverage uses a sequential teal-to-pale-mint 1/2/3+
  scale, red uncovered routes and outlined predicted paths. Pale battlements,
  stepped stairs and banded connector joints distinguish the three pieces;
  compromised parapets turn red. Corpses aggregate into dark growing mounds,
  ramp slopes are marked, and climbing units interpolate their elevation.
  Archers have selection rings, HP pips, movement routes and range rings.
- **Rendering budget and contract:** terrain and coverage are painted to
  cached canvases; zombie figures use batched paths without per-zombie
  render objects. Observation refreshes are throttled during battle; coverage
  refreshes only when preparation revisions change. Cosmetic shot streaks
  infer a shot from the documented archer cooldown; no projectile or target
  observation was added. All actions use `api.zombie`, with no simulation
  changes or API extensions.

- **Fourth mode, not third.** The source plan listed three modes and didn't
  know about Castle Builder. All existing modes stay unchanged.
- **Own lightweight simulation (`stageId 'zombie'`), not a Castle Builder
  variant.** *Why:* Castle runs on the Frontier simulation with porters, ammo,
  food, footmen and settlement. Disabling all of that safely would touch many
  castle branches, and its per-enemy pipeline was not built for 600+ units.
  Pure castle helpers (heights, LOS, battlement graph) are reused by import.
  Rejected: a `castle.variant` flag.
- **A detonated scuttle connector leaves a rubble plug that blocks the ground.**
  *Why:* the point is containment. If detonation opened a ground breach, the
  player would be punished for using it as intended. Rejected: an open gap.
- **Flow field with a breach cost; aggro only within the same layer and
  battlement component.** *Why:* an elevated archer on another wall must not
  draw the horde, or salients stop working (plan §7). Anti-idle bashing after
  8 s keeps hordes from sitting outside the walls.
- **Corpses within 1 tile of a wall slide to its base; 14 units make a ramp.**
  *Why:* the plan wants piles to be dangerous at wall bases. Otherwise kills in
  open corridors would rarely form ramps. Corpses are burned between sieges so
  the persistent map doesn't fill up with permanent ramps.
- **Neutralisation victory.** A zombie trapped with no route for 15 s counts as
  neutralised, so sealing a salient can end a siege (plan §13's "otherwise
  neutralized").
- **Defeat (plan §13 was cut off):** keep HP reaches 0, or 8 zombies reach the
  keep roof. Defeat gives an exact retry, as in Castle Builder.
- **Walls can't seal the keep:** Start Siege checks for a ground route from
  every entry to the keep. *Why:* a fully sealed ring makes every route a
  breach, which turns the game into a wall-thickness contest. The plan
  explicitly wants to avoid that.
- **Additions not in the plan:** predicted-route lines on the coverage
  overlay, announced entry markers each siege, an archer cap of 12 + 2 per
  survived siege, and replacement archers at 60 G.
- **Headless contract:** all mode commands and defensive observation copies
  live on `api.zombie`; the complete UI contract is the API paragraph at the
  end of SPEC §16. JSON helpers do not touch localStorage; the later UI owns
  `canyonKeep.zombie.v1`. Fixed-duration `step(seconds)` ignores playback speed,
  matching the existing headless API convention. The frame loop owns playback.
- **Physical graph details:** the keep footprint is ground-blocking; its
  perimeter is the flow goal, and only touching walls connect to its roof.
  Ground attacks use wall DPS × keep resistance (4 HP/s per zombie). Refuge
  overrun means eight live roof occupants at once. All unit casualties add
  corpses; zombie kills alone earn gold. A lost supporting piece drops a unit
  onto the nearest legal neighbour without extra fall damage. Preparation
  edits relocate unsupported archers to the nearest open ground tile.
- **Groups and bounded separation:** authored entries rotate by one position
  each siege. Groups of ten occupy 40% of each group interval over roughly
  60 seconds. Spatial-hash buckets sample at most eight neighbours per tile,
  keeping dense crowds linear rather than running all-pairs physics. All
  tuning lives in `CONFIG.zombie`; geometric epsilon/array limits are not
  balance values.
- **Persistence and payout:** Continue collects the 300 G result payout once;
  live kill bounties are already spendable. Keep/archer HP and piece damage
  persist, corpses burn, and unfinished connector fuses are cancelled between
  sieges. A rubble/ruin rebuild costs its full paid price. The free permanent
  keep has no piece-repair price. Invalid loads leave the current game intact.
- **Equal-gold geometry fixture:** both plans spend 410 G on 40 pieces,
  including two stairs, with twelve posted archers and the same seeded
  180-zombie compact opening wave. A dense test wave avoids both layouts
  receiving the same perfect score against a thin trickle; no combat balance
  values were changed for this comparison. It demonstrates geometry, rather
  than serving as a complete default-siege balance acceptance test.

## 2026-11-29 — Zombie Siege readability pass

- **Zombies are pale with a dark outline, at 1.4× scale.** The original olive
  bodies matched the grass and were nearly invisible at 1× on the scaled-down
  canvas. Head outlines and round line joins were dropped because they cost
  ~45 fps at ~490 live zombies (GTX 1080); body outline only holds ≥108 fps.
- **Each siege opens framed on the keep plus its announced entries**, at 1×
  when they fit, zooming out only as far as needed. Rejected: opening on the
  full-map overview (0.625×), which shrinks zombies further.
- **Keep HP / roof labels draw after archers and arrows**, so roof defenders
  never cover the keep's status.

## 2026-11-29 — Zombie Siege: gates, flying bridges, corpse heaps, balance

Source: the user's "Gates, Elevated Bridges, Corpse Piles and Battle Balance"
plan, accepted with the amendments below. Rules: SPEC §16.

- **Two physical layers per tile, split by role.** The graph keeps `walls`
  (ground blockers: bashable, breach edges) separate from `decks` (any intact
  piece with a walkable top). An open gate and a bridge are deck-only; a
  closed gate is both. Movement is purely physical, so archers and zombies
  share every route. Rejected: archer-only bridges (would undo containment).
- **Gates are the horde's preferred breach** (breach cost 8 vs 25, 120 HP),
  so zombies assault a closed gate instead of stalling. Start Siege accepts a
  closed gate as a legitimate entrance but still refuses a solid ring.
  Gates can be cut into an existing wall for the price difference. Rejected:
  a destroyed gate keeping its walkway (simpler and consistent: a destroyed
  gate is an open breach with no deck); bridges ending on the keep roof
  (different height).
- **Bridges depend on both anchors.** Losing one drops the whole span (10 fall
  damage, non-blocking debris), which ties bridges into scuttle connectors.
  Bridges are never bashed; HP matters for repair/refund only (limitation).
- **Corpse heaps aggregate over an area.** Height = own + ½ × neighbouring
  base tiles; bodies roll ≤2 steps to the best unfinished heap (√fill
  attraction 2.5). Measured: a five-tile stretch ramps at ~33 bodies, ~7 per
  tile. Rejected: lowering `rampAt` (piles would still smear thinly).
- **Ramps attract climbers.** A ground zombie on/beside a ramp hunts archers
  on that battlement within 7 tiles. Without this, ramps formed but nobody
  climbed (flow never prefers a ramp when an open route exists). Ground zombies
  never melee elevated archers.
- **Balance (initial targets adopted as-is):** 1500 G, 180 zombies, speed
  1.35, HP 36 (three arrows), 45 s spawn, groups of 16. Measured (seed 11,
  real siege-1 schedule, three entries): twelve archers with no walls lose at
  71 s; a 530 G ring with two bridges wins with 180 kills, no keep damage,
  4–6 ramps and a few climbers. Browser run of a corridor/gate/bridge castle:
  victory at 77 s, keep 1729/2200, seven ramps, climbers on the corridor tip.
- **Crossfire comparison** (`node test/zombie-probe.js 279 150`, one northern
  entry, real schedule, twelve archers): straight wall 250 G — 97 kills before
  keep damage, 3193 zombie-seconds under fire; corridor+bridge 610 G — 118 and
  4642; salient 265 G — 112 and 1271 but overrun via its corpse ramps (32
  climbers) despite a scripted retreat and scuttle. At 180 zombies all three
  win; the corridor keeps the horde under fire 2.3× longer. Concentrated
  killing builds dangerous ramps; that tradeoff is intentional.

## 2026-12-01 — Zombie Siege: archer deployment, keep door, blind spots, morale, group commands (SPEC §16.1–16.3)

Source: two user plans ("Archer Deployment, Morale, Blind Spots and Keep
Access" and "Group Archer Commands and Right-Click Cancellation"), accepted
with the amendments below.

- **The keep has its own door and internal stair.** It is one timed graph edge
  (doorway tile 31,33 to roof tile 31,32, 3 s), not an interior. Friendly
  units always use it. It is left out of the horde's flow field and of hostile
  routes until the door (260 HP) is battered down. Rejected: a rendered
  interior, as out of scope.
- **Zombies at the keep's foot go for the door when the roof is manned.**
  Without this, a north/east horde never found the south door and simply
  wore the keep down. Those zombies batter the door, not the keep. The
  broken door then feeds them up the stair one at a time (`stairGap` 0.75 s),
  so a breach is a choke point, not instant defeat. Measured keep-only
  defence (six roof archers, siege 1, seeds 5/6): door breached at 45 s, roof
  overrun at 82–83 s, 70–76 kills. Before the morale fixes below, the roof
  fell 13 s after the breach. The baseline commit (no door) lost the keep's
  HP at ~60 s.
- **The door is rehung for free between sieges.** It is a fixed part of the
  keep, not a player piece. Rejected: paid door repair (an extra rule with no
  real choice).
- **Firing geometry replaces the eye-height rule.** The arrow flies straight
  from the eye (feet + 1.1) to the body (feet + 0.6). It must clear the
  shooter's parapet lip (+0.6) where it leaves its own surface, stepping to
  within 0.3 of the edge, and the top + parapet of every taller surface it
  crosses. Dead ground is ~1.2 tiles beyond a wall face and ~1.8 beyond the
  keep's. A consequence (accepted): a wall no longer shoots ground just behind
  another same-height wall two tiles ahead. Rejected: fixed immunity radii.
- **Morale: recovery minus fear.** First version: morale fell whenever any
  fear existed. Measured, it broke every corridor archer on a secure wall in
  ~25 s, from crowd and heap fear alone (corridor kills before keep damage
  fell 118 → 95). Final: morale recovers at 5/s (12/s when safe) minus fear.
  A crowd below an elevated archer counts 30%, and heaps only from 60% of a
  ramp. Same probe after the change: corridor 118, straight wall 91 (97
  before), salient 77. Straight-wall archers whose deck is overrun now rout
  and survive (12 alive vs 6). Archers on the keep roof take half fear (the
  last stronghold).
- **Never flee through a zombie.** Refuge search skips zombie-held tiles. With
  no route left, a cornered archer makes a last stand (fires at 0.7×). Before
  this, roof archers ran down the breached stair into the horde.
- **Battle group orders are per-archer, not atomic.** Reachable archers go;
  the others are named with the reason. This replaces SPEC's earlier "orders
  are atomic" (the second plan asked for named refusals). Preparation group
  deployment stays all-or-nothing, as the first plan asked.
- **Player orders override a rout.** A routing archer sent somewhere walks
  there instead of fleeing on its own ("manual retreat takes priority").
- **Right-click is cancel only; right-drag no longer pans.** Cancel drops the
  innermost unfinished action (drag/box → pending destination → tool →
  selection) and never has side effects; Escape matches. Pan is middle-drag,
  Space+drag or the keyboard. Left-drag on open ground is now a selection box.
- **Archer post tool drag may start on a selected archer.** Wall sections are
  usually manned, so a drag starting on one of the chosen archers deploys the
  line instead of starting a selection box (found in the browser check).
- **Test entry point gap fixed.** `npm test` resolves to `test/index.js`,
  which never imported `zombie-structures.test.js` (since 2026-11-29). It and
  the new `zombie-archers.test.js` are now included.

## 2026-12-01 — Zombie Siege: horde crowding, standing orders, fallbacks, drawbridges (SPEC §16.4–16.6)

Source: user plan "Horde Crowding, Archer Standing Orders, Planned Retreats
and Retractable Bridges", accepted with the modifications below and
implemented directly by Claude (user: "no router").

- **Crowd root cause was not the separation numbers.** `travel()` walked
  every zombie to the tile centre, and the field gave every zombie on a tile
  the same next tile: single file, stacked figures. Measured before: 816
  live zombies (900, one entry) were 11 distinguishable figures on 30 tiles.
  Fixed with per-zombie lanes, crowding-aware steering on the shared field,
  waiting at full tiles (8) and soft separation on a tile hash. After: 900
  zombies on 8 entries give 816/816 figures; worst case (900 through one
  entry) 623/816, still queued at the spawn. Sim cost 0.12–0.15 ms/tick for
  900 (was 0.13). Rejected: simply raising the separation radius (no effect
  on centre-seeking), and a rigid-body solver.
- **Arrival on the step's axis.** Lane targets plus separation once froze
  zombies mid-step forever (separation outpushed travel sideways). Arrival
  is now judged along the step's axis; sideways gaps close later.
- **Straight fronts in the field.** The browser check still showed long single
  files: equal-distance ties taken in heap order made L-shaped routes that
  merged whole streams onto one line. The field now breaks ties toward the
  straight line to the goal. Rejected: sidesteps one step longer for
  crowded files. They thinned the whole horde (474 → 612 tiles for 816) and
  flipped the corridor comparison.
- **No crowd slowdown.** A 45% slowdown behind crowded tiles made a two-tile
  gap so strong that a gated ring killed the whole 180-zombie blob (old:
  ring 40, salient 68 kills before keep damage). Waiting at full tiles only:
  ring 73–87, salient 84–86, so the salient still wins. Physical crowding
  makes every defence last longer: the old stacked horde hit the keep all at
  once (all plans fell in 26–29 s). Needs playtesting; siege 1 is likely
  easier.
- **Ramp sense stays 1 step.** With spread crowds, climbers come singly and
  six archers above shoot each mid-climb. 2 steps restored mass assaults but
  the corridor's archers were overrun (2/12 alive; corridor 112 kills vs
  straight 131, even with Keep Distance). The ramp battle test now asserts
  that the assault starts (zombies climb onto that wall); a landed climb is
  covered by the mechanic test.
- **Crossfire claim measured on total kills.** The straight wall's two-tile
  gap is now a real chokepoint whose queue stands in its line of fire, so
  kills before first keep damage converged (112 vs 117). Over the same 150 s
  the corridor kills about twice as many (254 vs 130); the test requires 1.3×.
- **Hold folded into Hold Ground, now the default.** The old opt-in Hold was
  ×0.6 fear and rout at 12. Making that the default would have made every
  archer much braver, so Hold Ground is ×0.8 / 18 and Keep Distance ×1 / 25
  (the old baseline). Old saves load as Hold Ground.
- **Threat means a walking route, not distance.** Keep Distance counts
  zombies within 5 hostile walking steps (ramps cost their climb; a secure
  door shuts the stair). Rejected: a radius check (mutation-tested: it fails
  the "harmless zombies below an intact wall" requirement).
- **Withdrawals keep clear of the horde and prefer battlements.** First
  version: morale's refuge (only the first safe node) and a route that only
  avoided zombie tiles. It filed archers past the crowd's feet to the keep,
  or onto open plain far from any wall (seen in the browser check). Now one
  penalised search with explicit acceptance: wall tops/roof first. A fallback
  section is tried nearest the fallback first, because a walkway can run on
  across a bridge back toward the danger.
- **Fall Back means the fallback** when one is set, else the post.
- **Orders clear the selection; Shift keeps it.** No queued orders.
  Keys: H stance toggle, F Set Fallback, B Fall Back (F no longer aliases it),
  G gate or drawbridge.
- **Drawbridge damage by deck wear.** Zombies never bash spans, so wear comes
  from zombies standing on the lowered deck (2 HP/s each), with a jammed
  winch below 35% and a fall at 0 or when an anchor falls. Prep operation is
  instant; no reversal mid-motion. Rising spans are exit-only by one-way
  edges and their own walkway component.
- **Verification.** `npm run test:zombie` 86/86, including 21 new tests
  (crowd, orders, drawbridge), each mutation-checked. Browser: hardware
  Chromium (ANGLE Metal, Apple A18 Pro) at 1366×768. Siege-3 horde at
  60 fps (vsync cap) with ~230 live zombies. The only console error is the
  favicon 404. Not human-playtested; no Chromebook available.

## 2026-12-02 — Zombie Siege fortifications, explosives and corpse economy: frozen design

Source: the user's "Major Fortifications, Explosives and Corpse Economy" plan
(8 phases). Claude accepted it with the amendments below; this entry wins
where the two disagree. Zombie Siege only: Canyon, Frontier and Castle
Builder behaviour and balance must not change.

**Elevation model.** Every deck tile has a numeric height taken from its
piece, in wall units (1 unit ≈ 2 m): half wall 0.55 (no deck), standard
wall/gate/stairs/connector 2, high wall 3, keep roof 3.5 (raised from 3 so
the keep stays the tallest surface; keep dead ground grows slightly, which
is accepted). Spans (flying bridge, drawbridge) take their anchors' height
and need both anchors at the same height, otherwise placement is refused.
The graph keeps one ground node and one deck node per tile
(node = layer*4096 + tile); the deck node's height lives in a per-tile
`deckHeight` array. Adjacent decks join only at equal height. Different
heights join only through a timed stair edge. Rejected: one graph layer per
height (many empty layers, and every existing `layer` check would break).
- Walls touching the keep still join its roof, now by a timed edge
  (`keepJoinSeconds` 1 s, the keep's own internal access), and still give
  ground access as before. Existing castles keep their keep routes.

**Integrated stairs.** A staircase is a conversion of an existing intact
standard or high wall in its own tile. No protruding piece, and no new tile.
It has one entrance direction (n/e/s/w, R rotates in placement, shown in the
preview). The stair edge joins the stair's deck to the tile on the entrance
side, which must be walkable ground (ground↔deck) or an adjacent deck exactly
one level lower (high stair ↔ standard deck, the standard↔high transition).
Anything else is refused with a reason. There is no separate transition
piece. The edge is timed (`stairClimbSeconds` 1.2 s per stair; zombies and
archers both take it, visible as a climb). Only the entrance tile has the
edge, so an inward-facing stair can't be used by zombies outside. Zombies
holding the battlement can still descend it. Cost = stair price − the wall's
price (standard 15 − 10, high stair 33 − 28), and the HP fraction is kept.
Converting back to a plain wall in preparation refunds that difference ×
the HP fraction. The keep's internal stair (§16.1) is unchanged.
Migration: an old `stairs` piece gets a direction, the first of the
orthogonal walkable ground tiles that has a ground route to the keep (else
any walkable side, else it reverts to a wall, refunding 5 G). Its direction
can be changed in preparation for free.

**High walls.** 28 G, 270 HP, deck 3, `rampAt` 22 corpse-equivalents
(standard 14). Built directly, or upgraded from an intact standard wall for
the price difference with the HP fraction kept. High stairs 33 G. Archers
post on them. Same +2 elevated range as other decks; the extra height comes
through the geometry, not a range bonus.

**Line of sight.** §16.3's shotCheck is extended to numeric heights. Eye =
surface + 1.1, target = feet + 0.6, the parapet lip of the shooter's own
surface, and every taller surface crossed must be cleared at top + 0.6. Half
walls block at their top (0.55) with no parapet. A ditch target's feet are
at −(effective depth), and the arrow must clear the ditch rim (ground level
0, no parapet) where it enters the ditch. Lower decks on the line are
crossed like any other surface. The target's own tile never blocks. Same
walkway rule only for equal heights. The coverage overlay and `shotAt`
cover zombies on lower decks: `shotAt(id, x, y, layer)`.

**Half walls.** 4 G, 60 HP, height 0.55, no deck, no bridge anchor, no
corpse ramp. The tile stays a ground node. Entering it is a timed vault
edge (`vaultSeconds` 1.75 s, archers too). Zombies scrambling over it wear
it (1 HP/s each, like drawbridge wear). At 0 it is destroyed and becomes
open ground. It is not a breach target and does not count against readiness.

**Ditches.** 6 G a tile, open buildable ground only (no piece, no keep, no
door, no entry tile). Depth 1 unit (≈2 m). Entering costs `ditchInSeconds`
0.6 s, ditch-to-ditch movement runs at ×0.6 speed, and climbing out costs
`ditchOutSeconds` 2.2 s × the depth fraction. Effective depth = depth ×
max(0, 1 − mass / `ditchFillMass` 10). Corpse mass on a ditch tile fills it
first. Only mass beyond `ditchFillMass` counts toward a pile or ramp height.
Deaths inside a ditch stay in that ditch. Bodies don't roll into or out of
ditches. Removing a ditch in preparation refunds its full price (it can't be
damaged). The flow field and archer routes use these timed costs, so zombies
weigh ditch/vault delays against longer clear routes. Flow costs only
change when ramp/fill revisions change (fill state is bucketed to quarters),
never every tick.

**Explosive charge.** One piece type, `charge`, 70 G, placed on walkable
ground (ditches allowed) in preparation only. It doesn't block or carry a
deck, and zombies ignore it. Blast radius 2.5 tiles, detection radius 2.5.
Modes: `proximity` (threshold 5–30, default 12) or `manual`, editable in
preparation and while armed in battle. Manual detonation always works,
including in proximity mode. Proximity fires when the count of living,
non-neutralised zombies within detection (any layer, planar distance) stays
≥ threshold for 0.3 s continuously. States: armed → triggering (that 0.3 s)
→ detonated. Detonation happens once. A charge within another charge's blast
detonates on the next tick (sympathetic, once). Falloff f = 1 − d/R (planar
distance, any layer):
- units (zombies and archers, friendly fire on): 150 × f;
- structures: 220 × f × resistance (wall/stairs/gate/connector/half wall 1,
  high wall 0.65, bridge/drawbridge 1.3). The keep and keep door are immune.
  A piece reaching 0 goes through the existing destruction path (spans fall,
  anchors drop bridges, navigation revisions bump);
- existing corpse mass on each tile within R loses 0.6 × f of its mass.
  The lost mass is gone (not recoverable) and is counted in `corpseLost`.
Presentation: flash, expanding ring, a capped dust/debris burst, a short
knockback on surviving zombies, and the blast radius shown only while the
charge is selected or hovered.

**Corpse mass.** `corpses` becomes a Float32Array of corpse-equivalents. An
arrow or melee kill leaves 1.0. A blast kill leaves
0.15 + 0.35 × (d/R), so 0.15 at the centre and 0.5 at the edge. Ramps,
pile stages, slowdown, ditch fill and morale use mass. The kill count is
separate. Each zombie's death is processed once (guarded by a per-zombie
flag). The save stores the exact float values. Rounding happens only for
display and payout.

**Economy.** No gold on kills (`killGold` removed from Zombie Siege; other
modes untouched). Recovery income = floor(total corpse mass on the map at
victory + 1.0 for each neutralised zombie cleared at victory). It is paid
with the 300 G victory reward through the existing pending payout, collected
once by Continue. Defeat, and Retry from the snapshot, pay nothing. Results
show zombies eliminated, recoverable corpse-equivalents (1 decimal), corpse
mass lost to blasts, recovery income, victory reward, total, surviving
archers, and defence and keep damage. A battle-time gold audit is part of
the work: no battle action may depend on kill income.

**Prices and values (`CONFIG.zombie`, all tunable):** highWall 28/270 HP,
highStairs 33, halfWall 4/60 HP, ditch 6, charge 70, rampAt standard 14 /
high 22, vaultSeconds 1.75, stairClimbSeconds 1.2, keepJoinSeconds 1.

**Split.** Two sequential worker orders: A = elevation, stairs, high/half
walls and ditches (sim, UI, render, tests); B = charges, corpse mass and
economy. Browser verification and final acceptance are Claude's.

## 2026-12-02 — Order A implementation details

The frozen fortification rules above are unchanged. A high stair whose
entrance neighbor has both ground and a deck exactly one unit lower uses
the lower deck, making a stair-to-span transition useful without adding
another selector. Changing a span anchor's height is refused while its span
exists; remove the span first so no standing deck silently changes height.
Existing keep-touching ground access now also takes the 1 s keep-join time,
so every height change is a visible transition.

Only the keep's internal stair retains `climb.stair`; door security and
sheltering already use that marker. Other timed crossings expose a named
`climb.transition`. Ditch path costs use quarter fill buckets while drawing
and firing use exact current depth. Saves advance to version 2 but keep the
existing localStorage key, allowing Continue to discover and migrate v1
castles. Deck coverage is exposed in parallel arrays and drawn as small
outlined bars, preserving existing ground counts and classes.

## 2026-12-02 — Order B (charges, corpse mass, economy): decisions and verification

Order A ran on Codex, which stopped at its usage limit with the work
nearly complete. Claude finished it (two test fixes). Order B was then
implemented by Claude directly, at the user's instruction ("if codex runs
out complete by yourself").
- **Charges can't go in ditches** (an amendment to the frozen design). A
  tile holds one piece, and stacking a charge on a ditch would have needed
  a second piece layer everywhere `at(x,y)` is used. Rejected for this
  update; charges go on open ground beside trenches instead.
- **Fallen archers are buried, not sold.** Their bodies still pile up
  physically (unchanged ramp behaviour), but `archerMass` is subtracted from
  the recovery. Rejected: archers leaving no body, which would quietly
  change existing ramp balance.
- **Strip piles before damaging units.** A blast scatters the remains
  already there first, then deposits its own kills' smaller remains, so
  fresh fragments aren't stripped twice. Lost mass is accumulated in
  `corpseLost` and checked by a conservation test (before = after + lost).
- **A spent charge is removed** from the structures. Its blast is recorded
  in `zombie.blasts` (pure state) for the renderer's flash, ring, debris
  and scorch. Debris is a closed-form function of age and id: no particle
  state and nothing per frame in the sim.
- **Knockback is visual-scale only.** It is clamped to the unit's own tile
  and skipped mid-step or mid-climb, so a shove never moves a unit through
  masonry or across a graph edge.
- **Recovery rounding:** floor of the total (with a 1e-6 guard against
  Float32 drift), once per victory. Defeat and Retry pay nothing.
- **No battle gold flow existed besides the bounty** (audit: build, repair,
  recruit and refunds are all preparation-only). Removing kill gold broke no
  battle command.
- **UI:** the charge's controls live in its info panel (mode, − threshold
  +, Detonate now). A second Detonate button in the bottom bar wrapped the
  bar at 1366×768 in the browser check and was removed. The connector's
  bottom-bar Detonate is unchanged.
- **Test registration:** `test/index.js` lists the test files that
  `npm test` (and CI) runs. The five new zombie test files are now in it.
  Before that, `npm test` silently skipped them.

Verification (2026-12-02): `npm test`: 429 tests, 416 pass. The 13
failures are exactly the known pre-existing Frontier set (list unchanged
from before this work). `npm run test:zombie`: all pass, including 900
zombies in 3600 ticks within budget. New tests were mutation-checked (8
mutations: confirmation interval, kill gold, pile strip, chain timing, blast
corpse mass, archer burial, Detonate routing, ditch immunity; all caught).
Browser: hardware Chromium, ANGLE GTX 1080 D3D11, 1366×768. A layered
castle (half walls, ditch, standard outer wall with an inward stair, high
inner curtain with a standard↔high stair and a ground stair, two charges)
built with no refusals and passed readiness. Siege 1 was won: 180 killed,
180.0 corpse-equivalents, 480 G (300 + 180). A manual blast near the outer
wall visibly damaged it and wounded an archer (friendly fire). Siege 5
(900 zombies) at speed 1: 100 fps with 836 live zombies. That is a desktop
GPU figure, not a Chromebook one. The only console error is the known
favicon 404. Not human-playtested. Balance of recovery versus the old
bounty is roughly neutral for arrow-only play (1 G per intact corpse either
way, now paid at the end) and lower when charges are used, by design.

## 2026-12-03 — Zombie Siege: half-wall joins, stair access and archer deployment (SPEC §16.9)

The user's plan of fixes, accepted with the amendments marked *(amended)*.

Root causes found:
- **Clicks selected instead of posting.** A wall archer is drawn half a tile
  north of its tile, within the selection radius of the next wall top's
  centre. Going north along a vertical wall, each click reselected the
  previous archer. Below 1x zoom horizontal walls were affected too.
- **Stairs always defaulted to north.** On a wall north of the keep, or in a
  closed ring, the entrance opened onto ground the garrison can't reach.
- **Closed gates** cut the garrison's route and nothing said so.
- The graph's own stair, height and cache rules were sound.

Decisions:
- **Free wall tops win clicks** while archers are selected, unless the press is
  within 5 map pixels of a figure. Rejected: a smaller radius everywhere, which
  makes archers hard to select when zoomed out.
- **The stair tool faces the keep by walking distance until R is pressed**
  *(amended: the plan only asked for a display of the direction)*.
- **Isolated stairs warn, never refuse.** Outposts are legitimate.
- **Closed gates still block deployment.** Preparation placement is instant but
  must match a walk that works in battle. The refusal names the gate.
  Rejected: treating gates as open in preparation.
- **One archer per position**, now for single posts too. Saves that already
  stack archers still load.
- **Keep-touching walls are no way up from the ground**, but the 1 s climb down
  stays *(amended)*. Removing both directions would strand zombies that come
  over a corpse ramp, because their only way on was down beside the keep.
- **A connected half wall is one vault**, then a walk at 0.8 speed. Two rows
  side by side therefore cost one vault, not two: thickness buys nothing. At
  full speed the horde's field sometimes walked a tile along the stones.
- **Refusals suggest only fixes that work.** "Rotate the stair" is offered only
  if the stair's walkway reaches the target without its present entrance.
- **One search from the keep door per castle**, cached with the graph.
  Rejected: a route search per hover.

Tests changed because a rule changed: fixtures that stacked archers on one tile
now spread them (`postRoof`, the salient/ring comparison); the keep-touching
wall test now asserts descent only.

Verification: `npm run test:zombie` 149 pass, 0 fail (25 new: `zombie-access`
and two UI tests; seven source mutations each failed them). Full `npm test`:
454 tests, 441 pass, 13 fail. The 13 match an unmodified copy of f227910 by
name (the known Frontier set). After that run only captions, toasts and stale
hover text changed; the zombie suite and browser check were repeated.
Browser: hardware Chromium (GTX 1080, ANGLE D3D11), 1366×768, 20/20 checks with
real mouse input, including eight archers posted up a vertical wall at zoom 2, 1
and 0.7. Screenshots reviewed. Only console error: the favicon 404. No FPS
measurement. Not human-playtested.

## 2026-12-03 — Zombie Siege campaign: progression, leadership, orders, snipers, flamethrowers (frozen design)

Source: the user's "10-Siege Progression, Leadership, Conditional Orders,
Snipers and Flamethrowers" plan (Parts 1–17). Claude accepted it with the
amendments below, and this entry wins where the two disagree. All numbers are
starting values in `CONFIG.zombie` (tunable after balance runs). Zombie Siege
only: Canyon, Frontier and Castle Builder behaviour must not change.

**Corrections to the plan's premises.** High walls/stairs, half walls,
ditches, explosive charges (proximity/manual), scuttle connectors, flying
bridges, drawbridges, gates, integrated stairs, per-archer fallbacks, stances,
morale and the corpse-recovery economy already exist (SPEC §16–16.9). They
are **gated, not rebuilt**. New: the unlock registry, zombie variants,
leadership, command groups, group fallback plans, conditional orders, zones
and alarms, snipers, flamethrowers, fire, campaign end and endless mode. The
horde formula (180 × 1.55^(n−1)) hits the 900 cap at siege 5, so it is
replaced by an authored encounter table.

### Unlock registry (single source of truth)
`src/data/zombie/progression.js` (pure data) maps every key to its unlock
siege. `src/sim/zombie/progression.js` exposes `unlocked(state,key)`,
`commandSlots(state)`, `unlocksAt(siege)` and `campaignStage(state)`. Every
UI check *and* every api mutation (place, upgrade, recruit, order/zone/alarm
edits) uses it. Locked → `{ok:false, reason:'Locked: <Name> unlocks at Siege N',
locked:true}`. Siege ≥ 11 (endless) unlocks everything.

| Siege | Keys |
|---|---|
| 1 | wall, gate, stairs (standard), archer, stances, basic fallback (one per archer or per group), corpse recovery |
| 2 | halfwall, orders (1 slot) |
| 3 | ditch, alarms (5 sector alarms + manual raise), zone counts, 2 slots |
| 4 | highwall, highstairs (and wall→high upgrade), multiFallback (up to 4 per group, A–D) |
| 5 | sniper, targetPriority |
| 6 | charge, connector, detonate action, 3 slots |
| 7 | bridge, drawbridge, drawbridge actions |
| 8 | flamethrower, fire conditions, 4 slots |
| 9 | 5 slots, sectorsCompromised, custom alarms (up to 4) |
| 10 | nothing new |

Capacity per group: 0,1,2,2,2,3,3,4,5,5; endless 5. Manual controls are
never locked (select, move, Hold/Keep Distance, basic Set Fallback, Fall
Back, To Keep, Rally, cancel, gates, stair rotation, manual detonation of an
owned charge, raise/lower of an owned drawbridge).

**Grandfathering.** Pieces in a loaded save stay, whatever their unlock: they
operate, repair, rebuild (destroyed → rebuilt at price) and demolish as
before. New placement and upgrades into a locked type are refused. Old
connectors at siege < 6 still detonate manually.

**Locked tools in the UI** stay visible, dimmed with a lock and "Unlocks at
Siege N" plus a one-line purpose, visually distinct from unaffordable
(gold-coloured price in red). Clicking one shows the reason, never selects
it.

### Encounter table and zombie variants
Three kinds only: **shambler** (today's zombie), **runner** (HP 22, speed
×1.6, wall dps ×0.5, mass 0.8), **brute** (HP 160, speed ×0.7, wall/gate
dps ×3, unit dps ×2, mass 2.0, drawn larger). Runners first appear at siege
3, brutes at siege 5 (two foreshadowing brutes at siege 4 are allowed only
if announced). `src/data/zombie/sieges.js` authors siege 1–10: count,
entries (which of the 8), waves (time, entries, size, spawn density), kind
mix, and the announcement text (truthful bands: "3 fronts, a late second
wave, runners", never exact counts per entry). Counts: 180, 250, 330, 420,
480, 560, 640, 760, 840, 900. Siege 1 is today's siege 1. Featured problems
follow the plan's Part 12. Endless (11+): 900 cap, a seeded rotation of the
10 patterns with a shifting mix (runners ≤ 30%, brutes ≤ 8%) and zombie HP
+4% per endless siege, capped at +40%.

### Leadership
`state.zombie.leadership = {xp, rank, rewarded}`. XP is paid by Continue
after a victory, only if `siegeIndex > rewarded` (so Retry or reload can't
repeat it): 100 victory + round(60 × survivors ÷ garrison at siege start) +
30 if the keep ends ≥ 75% HP + 15 per distinct order whose action completed
(max 45). No kill XP. Ranks: Recruit 0, Sergeant 150, Lieutenant 400,
Captain 750, Commander 1200. Rank never gates capacity (the schedule does);
its only effect is modest: fear ×(1 − 0.04 × rank index), max −16%, and fire
fear the same. Migration: xp = 150 × survived, rewarded = survived.

### Command groups
`state.zombie.groups`: up to 8, each `{id, name, members[], fallbacks[],
orders[], priorityKind?}`. A living unit is in at most one group; joining a
new group leaves the old. Create from selection, rename, add/remove members,
disband; dead members drop out automatically. Ungrouped units work exactly as
today. Groups, fallback plans and orders persist between sieges; per-siege
trigger state does not.

### Group fallback plans
A group fallback is a named anchor `{label:'A'..'D', name, x, y, layer}`.
On activation the group is spread around it with the existing
`setFallback` spreading from current positions and sent with the existing
Fall Back path (real routes, no teleport). Fall Back [B] on a group goes to
the next **eligible** fallback after the active one (lost, unreachable or
full ones are skipped, reported once each); an order can target any letter
directly. The individual `archer.fallback` stays as the basic fallback and is
what old saves keep (no conversion needed; group plans start empty). Editor:
in the Command panel, "Add fallback" then click the map; letters on the map
only while the group is selected; route preview from the group's centre;
red/amber marks for lost/cut off.

### Zones and alarms
Zones: 5 automatic sectors — North/East/South/West approach (90° wedges
around the keep centre, beyond Chebyshev 6) and Inner (Chebyshev ≤ 6) — plus
up to 8 player rectangles (named "killing zones"). A per-tile zone mask is
built once per castle; zone counts (total and per kind) are rebuilt every
0.25 s in one pass over the zombies. No per-order scans.
Alarms: North, East, South, West, Keep (siege 3), plus up to 4 named custom
alarms (siege 9). Raised by an order, by the player (panel button), never
automatically. An alarm sounds once, then cannot sound again for 20 s;
"reset" clears it so it can sound again. Sound cue + banner, mute respected.
No combat bonus.

### Conditional orders
Order `{id, cond, action, enabled}`; list position is its priority, new orders
are inserted by category (emergency > retreat > reposition > target >
routine) and the player reorders freely. Slots = `commandSlots`; disabled
orders still use a slot. The plan's condition list is consolidated into 11
reusable types (each with its unlock):

| Condition | Params | Siege |
|---|---|---|
| zoneEntered | zone, count (≥1; >1 from 3), kind filter (from 5) | 2 |
| wallMounted | anchor tile → its battlement section | 2 |
| groupThreatened | — (Keep Distance's walkable-threat test, any member) | 2 |
| alarmSounded | alarm | 3 |
| positionCompromised | — (zombies on the deck section most members stand on, or ≥3 within 2 tiles of ground members) | 4 |
| fallbackLost | letter; reason lost/unreachable/compromised (covers "route cut off") | 4 |
| typeInRange | kind; any member's weapon range | 5 |
| pieceLost | zone; wall/gate/connector/span destroyed or detonated there | 6 |
| fireIn | zone or "our position" | 8 |
| groupFear | ≥ half of members shaken or routing | 8 |
| sectorsCompromised | count of sectors with zombies on battlements | 9 |

"Large group in a killing zone" = zoneEntered with a count on a custom zone.
"Fallback fails, try another" is built into fallback eligibility. "Reserve
needed at a location" = alarm + Move.

Actions: soundAlarm (3), moveTo point (2; this is also "reinforce"),
fallbackTo letter (2; letter A only before 4), fallbackNext (4), toKeep (2),
stance hold/distance (2), prioritize kind (5), detonate charge (6),
raiseDrawbridge / lowerDrawbridge (7). Only actions valid for the group's
members and current unlocks are offered.

Engine (`src/sim/zombie/orders.js`), evaluated every 0.25 s in the fixed
step, never by browser timers:
- Edge-triggered: fires on false→true; re-arms after the condition has been
  false for 3 s. At most 4 fires per order per siege.
- One action per group per evaluation: the highest-priority newly true
  order wins; the others wait for the next evaluation if still true.
- A movement started by an order may be interrupted only by a higher-priority
  order. A direct player order to any member suspends that group's movement
  orders for 8 s (shown).
- Anti-oscillation: a movement order that would send the group back toward
  a position it left under another order in the last 15 s is refused and
  logged ("would undo order 2").
- Actions go through the existing api paths (move, fallBack, stance,
  configureCharge/detonate, drawbridge). Refused actions are logged with the
  reason and don't consume the fire.
- Log entry: "South Wall Archers: Order 2 — zombies mounted Outer Wall →
  retreating to Fallback B". Battle feed shows at most 4 lines, merges
  repeats, fades after 6 s; the group panel keeps the last 10.

**Automated drawbridge safety.** An automated raise waits (up to 10 s) while
any friendly unit stands on the span or has it on its current route; then it
fails with "Raise refused: 2 defenders crossing". It never strands anyone.
Manual raise keeps today's rules.

### Sniper (siege 5)
120 G, HP 40, range 12 (+2 elevated, same geometry and line of sight as
archers), 75 damage, one shot per 3 s, 24 rounds per siege (refilled free in
preparation), cannot fire with a zombie within melee radius. Clean kills
leave full mass. Target priority per unit or group: brutes (default),
runners, climbers, gate attackers, nearest the keep, nearest. Prioritize
also works for archers (siege 5). Units share one model: `kind:
'archer'|'sniper'|'flamer'`; specialists count toward the roster cap.

### Flamethrower and fire (siege 8)
150 G, HP 50, cone of 2.5 tiles, 50° wide, needs line of sight per target.
A 1.5 s burst every 4 s, 10 bursts per siege. Each zombie in the cone takes
10 and ignites: burning lasts 6 s at 8 HP/s. Friendly units in the cone
take 10 and fear. It won't fire if more than one friend is in the cone.
- Burning zombies: on ignition, 35% stagger/run erratically for 1.5 s,
  then resume the flow field. Every 0.5 s each burning zombie may ignite one
  neighbour within 0.5 tiles (p 0.25, seeded rng). At most 150 burning at
  once. Can't be re-ignited for 4 s after going out.
- Structures: only wood burns: gates, flying bridges, drawbridges. Stone
  (walls, stairs, connectors, half walls) never burns, and fire never
  crosses it. A burning zombie on or beside a wooden piece for 1 s ignites
  it: 8 s at 6 HP/s, 30% chance to spread to an adjacent wooden piece, at
  most 12 burning pieces.
- Corpses: a zombie's death mass is × (1 − 0.5 × min(1, burnSeconds/6)),
  whatever killed it. Piles on tiles with burning zombies lose 1.5%/s, counted
  in `corpseBurned` (recovery and ramps both read the result; a ramp losing
  height drops through `rampRevision`). Results show remains burned.
- **Consciousness events:** 3% per ignition, one at a time, global cooldown
  6 s. The zombie stops attacking for 2.5 s and stumbles. Subtitle beside it
  ("I'm burning! Help me!", from a pool of 4), procedural scream through
  `audio.js` with mute respected. No recorded voice or TTS assets.
- Morale (extends §16.2): burning zombies within 4 tiles 0.6 fear/s each
  (cap 6); a scream gives +25 fear × distance falloff over 8 tiles, once per
  archer per 10 s; a burning friendly piece within 3 tiles gives 4 fear/s; a
  friend dying to fire gives deathShock × 1.5. Hold Ground damping and
  Rally apply as today, and leadership trims fear by up to 16%.

### Campaign end and endless
Siege 10 victory: a "Campaign complete" results card with Continue in
Endless Mode. Endless keeps the castle, roster, groups, leadership and
treasury; the HUD says "Endless — Siege N".

### Saves
Version 4. v1–v3 still load: units default `kind:'archer'`; groups, zones,
custom alarms and orders start empty; leadership migrates as above;
`seenUnlocks` = siege − 1 (the current siege's unlock panel shows once).
Ammo, fuel, fire and trigger state are battle-only (preparation saves hold
none). Retry restores the pre-siege snapshot, including leadership.

### Rejected or changed from the plan
- XP raising capacity early: rejected; capacity is the schedule (the plan
  guarantees it anyway), and rank is a small morale effect.
- 20+ bespoke conditions: consolidated into the 11 types above.
- "Reinforce sector" as a separate action: it is Move to a point.
- A spoken voice line: a procedural scream + subtitle (no audio assets).
- Endless numbers growing without limit: capped at 900 with mix/HP changes.
- Multiple fallbacks before siege 4: a group gets one (A); individuals keep
  their single basic fallback.

### Order 1 implementation notes

- The live unlock briefing lists tools available in this order. Registry
  entries for later orders already carry their frozen unlock sieges and
  descriptions. Stairs remain one palette tool with a separate lock label
  for high-wall conversion. Building or converting checks the resulting type.
- Siege 4 uses shamblers and runners. Brutes first appear in Siege 5.
  Later wave sizes, timing and mix shares are authored starting values in
  `CONFIG.zombie`. Siege 1 keeps its original entries and spawn timing.
- Endless keeps a seed for the pattern rotation and rescales each pattern's
  wave sizes proportionally to 900. Existing campaign saves take that seed
  from their saved RNG. Variant placement in the schedule uses a local RNG
  so it leaves combat's RNG sequence intact.
- Neutralised runners and brutes recover at their intact mass. Blast kills
  retain the existing falloff-based mass deposit. Rank scales steady fear
  and the immediate shock from a nearby archer death.
- Version 4 preserves the existing save slot and fortification behavior.
  The results rank previews the promotion that Continue will apply.

### Order 2 implementation notes (groups, fallback plans, zones, alarms, orders)

Codex stopped at its usage limit with only the zones module, a test file and
UI hooks written; Claude implemented the rest directly with the user's
approval (2026-12-03). Deviations from the frozen design:
- **Two registry keys added** so locks name the right thing: `fallbackConditions`
  (Siege 4: positionCompromised, fallbackLost) and `emergencyConditions` (Siege
  6: pieceLost). The schedule is unchanged.
- **groupFear works now** (morale already exists); only `fireIn` waits for fire.
- **Piece losses are found by comparing piece states each evaluation**, not by
  hooking the five destruction paths in combat.js. Rejected: per-path hooks
  (easy to miss one).
- **Group fallback activation reassigns members' individual fallbacks for the
  battle**, so Keep Distance and routs don't run back to a fallback already
  given up; Continue restores the pre-siege fallbacks. Rejected: leaving them
  stale.
- **Refused orders disarm until their condition resets**; waits (manual
  suspension, a higher order still moving) stay armed. Both log once.
- **Fallback letters are positions**, so reordering the plan changes which
  anchor "B" means; orders show the current name.
- Save stays version 4 (groups, zones and alarms default to empty).

Verification: `npm run test:zombie` 186/186. New `test/zombie-command.test.js`
(Codex's, one fixture corrected: it set `neutralised` by hand, which combat
recomputes each tick) and `test/zombie-command-engine.test.js` (12 tests).
Mutations — no re-arm, no manual suspension, no drawbridge safety — fail 7, 1
and 1 tests. Browser (hardware Chromium, Apple A18 Pro / ANGLE Metal,
1366×768, real mouse and keyboard): 14/14 checks — locked tools at Siege 1,
the Siege 6 unlock panel, forming and renaming a group, two fallbacks by map
click, two orders by dropdown and map pick, both firing in battle with feed
lines, the group walking down its stair to Fallback A, alarm status, O toggling
the panel, no console errors. The editor did not redraw after a dropdown change
(the typing guard also blocked committed changes); fixed and re-verified.

### Order 3 implementation notes (snipers, flamethrowers, fire)

Implemented by Claude directly (Codex at its usage limit; user approved).
Deviations and choices:
- **Specialists are kinds of archer**, not a parallel unit list: one model,
  separate weapon code (`sniperTarget`, `fireFlamer` in combat.js, `fire.js`).
- **The flamethrower gets no elevation bonus** (frozen design said range 2.5);
  it fights at the foot of its own position, so a flamer on a wall mostly
  meets its own dead ground. Rejected: +2 like bows (a 4.5-tile flame).
- **Sniper target modes are per unit** and a group's Prioritize overrides
  them; archers use only the group's kind priority.
- **Burning piles drop a ramp only when the pile really falls below the
  threshold**, so fire doesn't rebuild navigation every half second.
- **No spoken line**: a procedural scream plus subtitle and feed line, as frozen.
- Fire state (`state.zombie.fire`) is battle-only; preparation saves drop it.

Verification: `npm run test:zombie` 202/202 (new `zombie-specialists` 15 tests,
`zombie-campaign` 1: Siege 1→10→Endless on one castle with a group, payouts
checked exactly once, save/load each siege). Mutations: no burning cap on
ignition, no burn mass loss, flame through masonry each fail a test (the first
round caught only one of three; two direct tests were added). Performance:
900 zombies with four flamethrowers at the 150-zombie burning cap stays
within 1.5× the no-fire tick. Browser (hardware Chromium, Apple A18 Pro /
ANGLE Metal, 1366×768): 10/10 — locked specialist buttons at Siege 1,
recruiting by button at Siege 8, sniper rounds and mode dropdown, flamethrowers
burning a crowd, a scream in the feed, no console errors; 60 fps (the vsync
cap) at 180, 600 and 900 live zombies with fire active. A Mac figure, not a
Chromebook one. Not human-playtested; specialist and fire balance are untested
in real play.

## 2026-12-04 — Zombie Siege: automatic gates, high gates, unit selection and camera (frozen design)

The user's 18-section plan, accepted with the amendments marked **(changed)**.

**Gate model.** Every gate has `mode` (`'auto'` default, `'open'` Hold Open,
`'locked'`), a physical `open` flag and, in battle, `motion`
(`{to:'open'|'closed',remaining,total}`). Physical state alone decides what
zombies, sight lines and battlements see. A gate counts as open only when its
opening finishes, and still counts as open until its closing finishes.
- Opening 0.6 s, closing 0.8 s, after 0.6 s with no friendly user. Instant in
  preparation, where an Automatic gate simply stays closed.
- A soldier whose next route step is the closed passage requests it and waits
  beside it. A soldier within four route steps of it, in it or stepping
  through keeps it open, so a group uses one opening.
- A unit of either faction in, or stepping into, the passage stops and reverses
  closing. Nothing is crushed, trapped or teleported.
- Zombies never cause an opening. An open automatic gate is open to them.
- Automatic gateways are passages, not posts: no spread, stance, morale or
  fallback search may leave a soldier standing in one.

**Two views of one graph.** `graph.adj` stays physical (zombies, flow field,
sight, aggro, danger). Friendly planning uses the same nodes plus the ground
edges through closed, intact automatic gates, with the opening time as cost.
The friendly view is derived from and cached with the physical graph.
Rejected: a gate that is open for friends only (an invisible passage).
- Gates now change the structure revision often in battle. Re-planning after a
  revision must not restart a stair climb or vault whose edge still exists.

**(changed) No separate Open/Close button.** The three modes are the manual
controls: Hold Open opens now, Locked shuts as soon as the passage is clear.
A fourth "override" state would contradict the mode being displayed.
[G] toggles Hold Open ↔ Automatic; [Shift+G] locks.

**(changed) Old saves.** A saved closed gate becomes Automatic. A saved open
gate becomes Hold Open, because "default to Automatic" and "preserve physical
state" conflict: an Automatic gate left open would shut itself.

**High Gate (Siege 4).** 70 G, 200 HP (1.67× a gate), deck height 3, breach
cost 14 (gate 8, wall 25), burns like a gate. Needs high battlements (deck
height 3) on both sides along one axis, or other high gates of the same stroke.
It replaces open ground, an intact high wall or an intact standard gate. A gate
upgrade keeps its id, mode and HP fraction and charges the price difference; a
span anchored to the gate blocks it. Standard gates do not change.

**No new height transitions.** The equal-height rule already keeps a high gate
off standard battlements; only High Stairs change level.

**Units.** Soldier figures are 1.3× (render only; zombies unchanged).
**One pointer intent.** A single function decides what the pointer would do;
cursor, highlight and click all read it. Click radius 14 *screen* (CSS) pixels,
nearest visible figure wins with a stable tie-break. The forgiving ring beyond
the figure yields to an interactive structure under the pointer, and to a free
wall top when soldiers are already selected. Construction, Move, Set Fallback
and Command picks never target soldiers.

**Camera.** Preparation opens on the keep and its nearby garrison and works at
a working zoom, never zoomed out to the entries. Edge arrows point to announced
entries off screen. [Z] frames the selection, double-click on a roster entry
focuses it, and clicking an alarm in the battle feed goes to its location. The
camera never jumps by itself in battle.

### Order A implementation notes (simulation)

- Save version stays 4; gate modes migrate without changing campaign progress,
  and motion/hold timers are omitted from preparation saves.
- Siege-start gate settlement uses the existing instantaneous preparation
  displacement rule if a soldier was posted in a Hold Open passage and its
  mode was then changed while obstructed. It moves to the nearest valid ground
  post before battle, so settling never leaves a soldier inside a closed gate.
- Zombie hunters plan on the physical graph with their old costs, so chasing
  and bashing the keep door are unchanged.
- Group spreads and fallback sections stay on the chosen side of an automatic
  gate. Reaching the far side is a route, not a place to overflow into.

### Order B review notes (interface)

- The 1.3× figures cover the centre of the next wall top on north–south walls.
  While soldiers are selected in preparation, the tile under the pointer
  decides (free top: post; taken top: select its soldier). Rejected: letting the
  figure win, which forced players to click the bare edge of the stone.
- The pointer is re-read every frame, so destination validity is cached per
  tile, selection and castle. Planning a whole garrison each frame caused
  110 ms spikes.
- High Gates carry twin turrets above the battlement. Colour and 4 px of lift
  alone did not separate them from a standard gate at normal zoom.

## 2026-12-04 — Debug sandbox, navigation diagnostics and keep repair

User's plan, accepted with these changes:

- **Sandbox as a separate state, not a mode flag on the campaign.** The
  campaign state object is parked and put back on exit; the save function refuses
  a sandbox. Rejected: a cloned save slot (more storage paths to get wrong) and
  raising `siegeIndex` (changes the wave; the plan ruled it out too).
- **All Unlocks also raises the garrison cap to Siege 10's 30.** Not in the
  plan, but Siege 1's 12 starting archers fill its cap of 12, so no sniper or
  flamethrower could be recruited.
- **Leadership rank is not maxed.** Command slots and orders are unlocked, but
  rank reduces fear, which would change the difficulty of the siege under test.
- **Unlimited Gold refills the purse** around each api call, rather than adding
  an exception to every price check.
- **Two separate resets.** "Restart from preparation" keeps the castle you built;
  "Reset test battle" clears the field.
- **Diagnostics record decisions where they are made** (`tickZombie`) and read
  the live flow field and chase paths. Rejected: recomputing a decision for
  display, which could disagree with the simulation. A test runs the same battle
  with and without diagnostics and requires identical results.
- **Diagnostics also work in the campaign** (read-only), so a strange zombie can
  be inspected where it happens. They draw only while the panel is open.
- **Keep repair: 1 G per 5 HP, rounded up** to whole gold. The keep is restored
  only on request; the free door rehang is unchanged.
- Zombie behaviour is unchanged. Crowd-pressure gate damage and wall durability
  stay separate proposals.

## 2026-12-05 — Fortress balance: ranges, stance default, bridge landings, masonry, gate pressure (frozen design)

The user's plan, accepted with the amendments marked **(amended)**. Not in scope:
ground access from landings, corpses on battlements, sloping bridges,
mixed-height drawbridges, new zombie types or stages.

**A. Ranges and stance**
- Range circles come from combat's `rangeOf()`; the renderer holds no formula.
  A flamethrower also shows its cone, along its real `aim`, only while it is
  firing or reloading from a burst. No aim, no cone.
- New soldiers (starting garrison and recruits, every kind) are Keep Distance.
  A saved soldier without a stance still loads as Hold Ground.
- **(amended)** A flamethrower with fuel uses its own shorter threat distance
  (`stance.flamerThreatSteps`): the general 5 steps is twice its 2.5-tile range,
  so it would always leave before firing. It never abandons a burst. Out of fuel
  it behaves like everyone else. Destinations are still judged at 5 steps.

**B. Mixed-height flying bridges**
- The span is flat at the lower anchor's height. The landing is *derived*, not
  stored as a structure: while a live span piece touches its own anchor and that
  anchor's deck is exactly one level higher, the graph has one timed two-way
  edge (`transition: 'landing'`, `bridgeLandingSeconds`) between the two decks.
  Rejected: a separate stair piece, which could outlive its bridge. With a
  derived edge, losing the bridge or the anchor cannot leave a phantom stair.
- The landing never touches ground and leaves the high wall's type, HP, deck and
  own stairs alone. Only the span's own anchors get one, never a wall it passes.
- The surcharge (`bridgeLandingCost`) is part of the cost of the span piece at
  the high anchor, so refund and repair need no special case and cannot charge
  twice.

**C. Masonry**
- Structure damage is by material. Walls, high walls, integrated stairs and
  connectors are masonry with per-kind rates (`masonryDps`): shambler 0.12,
  runner 0.04, brute 2.5 HP/s. A 150 HP wall costs a lone brute a minute, a 270 HP
  high wall nearly two. Half-wall wear, the keep and the keep's own door are
  unchanged: the last line must still fall.

**D. Gate pressure**
- Nobody bashes a gate. Pressure is the summed mass (`pressureMass`: shambler 1,
  runner 0.5, brute 3) of the zombies pushing on it: on ground tiles whose flow
  field leads into the gate, connected to it through occupied tiles, within
  `pressureDepth`, and actually pushing (not staggering, climbing, fighting,
  chasing elsewhere). Not a radius count.
- Temporary stress follows pressure with a short lag and subsides when the crowd
  thins. Permanent damage is the gate's HP, lost at
  `rate × max(0, min(stress, pressure) − hold)`, with pressure capped. Linear
  from zero at `hold`, so one more zombie never jumps the result, and killing
  pushers takes effect at once. Standard: hold 10, rate 0.7. High: hold 15,
  rate 0.5 (tuned from 0.6 and 0.45 to the plan's times).
- **(amended)** Gate tiles side by side are one gatehouse: they share the whole
  crowd's pressure and the weakest pushed leaf takes the damage. Per-tile
  pressure would make a three-wide gate three times stronger than a narrow one.
- Fire, charges and open gates are unchanged. Locked is not stronger.
- **(amended)** Stalemate rule. "Small crowds never breach" would let a few
  survivors in dead ground stop a siege from ever ending. Once the last wave is
  in and `stalemate.seconds` pass with no death on either side, no keep or door
  damage and no structure lost, the remaining zombies tear at what blocks them:
  gates take `stalemate.gateDps` each and masonry at least `stalemate.masonryDps`. Any of
  those events resets the clock.

**E. Routing**
- Breach costs are walking-equivalents of the time a breach takes: walls far
  above gates, high walls above walls, gates above any ordinary detour.
- A gate whose crowd has been too small for `gatePatience` seconds goes out of
  favour (extra cost for `gateAvoidSeconds`). At most one gate is out of favour
  at a time, so two crowds that each fail merge at one gate instead of swapping.
  The cost changes the shared field only at those moments, never per frame.

**F. Found while implementing**
- Strong walls exposed an old jam. Once eight zombies filled the one keep-base tile
  a single-file route ends on, everyone behind them stopped for good: 88 of 160
  stood before an *open* gate. They used to get out by punching through the walls
  beside them. Held-up zombies may now step across to an equally close, emptier
  tile, so they spread along the keep's face.
- Anti-idle bashing used to outrank walking: a zombie idle for 8 s kept hitting a
  wall after a way opened next to it. It now applies only to zombies that cannot move.
- Same scripted tight ring, before and after, sieges 1-10: walls and gates now
  survive and the horde climbs corpse ramps instead. A passive ring around the keep
  still loses; the salient layout now clears the 180-zombie probe it used to stall on.
- Slice B was written by Codex, which then reached its usage limit; C was written
  by Claude at the user's request.
## 2026-12-06 — Machicolations, downward fire, flamethrower 3.5 tiles

The user's plan ("Machicolations and Flamethrower Improvements"), accepted with
amendments. Stones, battlement corpses, corpse-ramp climbing onto the keep
roof, mixed-height bridge entrances, new flamer upgrades and keep tiers stay
deferred.

- **One rule for every downward attack: the drop shot.** `shotCheck` keeps
  its classes and gains `'drop'`. When the normal shot would be `'blind'`
  (dead ground under the unit's own parapet) and the unit is *drop-eligible*,
  the shot is re-tested from the opening: the point where the ray leaves the
  unit's own surface (the outer face, `cells[k].t0 * D`), at the deck height
  `standing`, to the target's aim height. The same obstruction walk applies
  from there (other masonry, rock, half walls, the target's ditch rim). Pass →
  `'drop'`, fail → `'obstructed'`. The keep's parapet is ignored only because
  the opening is beyond it; nothing else is.
  Rejected: a separate downward-geometry system, or exempting the parapet
  for all shots (would shoot through masonry).
- **Edge access.** Drop-eligible only when the first cell the ray enters off
  the unit's own surface is 4-adjacent to the unit's tile, i.e. the unit
  stands on the edge tile facing the target. The keep's 3×3 roof: the 8
  perimeter tiles qualify (corners cover two faces), the centre never does,
  and no shot crosses the roof interior.
- **Who.** Machicolations are part of the keep, so every soldier on a
  keep-roof edge tile uses them (archer, sniper, flamer) at normal damage and
  rate. On ordinary walls (standard 2, high 3, stairs) only flamethrowers
  drop: the nozzle reaches over the parapet. Archers on walls keep their dead
  ground; supporting fire from salients remains the answer there.
  This reverses the 2026-12-03 note that a wall flamer "mostly meets its own
  dead ground". Snipers on the keep: an amendment (the plan said archers);
  the openings are the structure's, not the bow's.
- **Range model: planar.** All weapon ranges are horizontal distance between
  unit centres, as before. Flamethrower `CONFIG.zombie.flamer.range` 2.5 → 3.5,
  the one value used by targeting, the cone (`inCone`), the renderer and UI.
  Height does not shorten or lengthen reach; a high-wall or keep-foot zombie
  is 0.5–1.5 tiles away horizontally, well inside 3.5. Cone stays 50°.
- **Coverage overlay** counts `'drop'` as covered, so the keep foot under an
  edge archer is no longer KEEP_BLIND for it.
- **`orders.js` "in range"** used its own bow-only `rangeOf`; it now uses
  combat's kind-aware `rangeOf` (one authority).
- **Fire and corpses unchanged** (mass loss ≤ 50%, pile burn, ramps falling
  below threshold); this update adds regression tests only.
- **Visuals.** The keep gets a corbelled machicolation band projecting past
  its walls with dark slots, distinct from the crenels. Drop arrows, tracers
  and flame cones start at the opening, not the soldier's eye, so they visibly
  descend from the wall face.

### Implementation notes

- Flamers use the navigation graph's tall decks for wall access, including
  gate and connector tops. Bridge and drawbridge spans do not qualify.
- A flame burst records the opening for its initial target. Each unit in
  the cone still gets its own line-of-fire check.

### Renderer notes and verification (controller)

- **Flame cone geometry on screen.** The cone runs from the nozzle, or from
  `burstFrom` (the opening), to the ground point at full planar range along
  the aim. On screen an elevated burst therefore tilts down onto the crowd it
  reaches instead of lying flat at deck height. Its angle and length are
  computed in screen space; the sim cone stays planar.
- **Arrows and sniper tracers** start at `dropOrigin` for a drop shot.
- **Selected range ring** now uses combat's kind-aware `rangeOf`. It drew the
  bow's 7/9 for every kind, so flamers showed 9 and snipers 9 instead of 14.
  This is a display fix; no weapon range changed except the flamer's.
- **Keep labels in battle.** The "KEEP hp" box sat over the north face and
  hid the machicolation fight there. In battle it is dropped (the HUD shows
  keep HP) and only the thin HP bar stays. The ROOF chip is drawn at 55%
  opacity. Preparation is unchanged. Rejected: moving the box elsewhere; every
  side of the keep is a fighting face now.
- Verification: `npm run test:zombie` 213/213 (Codex; 11 new tests). Browser,
  hardware Chromium (Apple A18 Pro, ANGLE Metal) at 1366×768, scratch script
  under the test lock, Siege 8 scene. Flamers on a standard wall, a high wall
  and the keep's north edge each burst from their opening (h 2 / 3 / 3.5) and
  ignite the zombie at the base. Keep-edge archers fire at the foot. All four
  machicolation faces are visible at zoom 100% and 250%. No console errors
  apart from one pre-existing 404. With about 690 live zombies packed around
  the keep the page holds 60 fps (vsync cap). That is a Mac figure, not a
  Chromebook one. Not human-playtested.

## 2026-12-06 — Zombie Siege UI/UX redesign (frozen design)

The user's 19-section redesign plan, accepted with amendments **(changed)**.
Principle: the battlefield is the game; the interface supports it. UI only:
no simulation, balance, save-format or unlock change. Baseline at 1366×768:
the canvas is 851×532 (62% of the width) in both phases, the locked
construction palette stays in battle, the command bar wraps onto two rows and
the shortcut text runs below the fold. Before screenshots were taken at
1366×768, 1280×720, 1440×900 and 1920×1080. There was no earlier mockup in
this session; the layout follows the plan's text.

**Layout.**
- **(changed) The canvas keeps its fixed 1280×800 internal resolution
  (`VIEW`), scaled by CSS.** Its displayed size is
  min(column width, available height × 1.6). Pointer mapping already scales
  from the canvas rect, so camera, hit tests and tests stay valid. Rejected: a
  dynamically sized VIEW (touches every camera path, renderer caches and
  tests, for little gain).
- The whole Zombie Siege screen fits the viewport (100dvh) with no page
  scroll at 1280×720 and up. The side panels scroll inside themselves.
- **Top HUD**, one row of about 52 px: brand mark (small), Keep (number +
  bar, flashes red briefly on loss), Siege N · phase, Horde (remaining;
  killed in the tooltip), Garrison alive/cap, Gold (prominent in
  preparation, muted in battle), then a fixed **phase-action slot**:
  preparation shows **Start Siege N** with the readiness reason beside it;
  battle shows Pause/Resume and 1×/2×/4× (current one highlighted). Debug and
  Sound are small icon buttons at the far right.
- **Preparation:** left tool rail (about 150 px; categories Fortifications /
  Movement & access / Defences / Management / Soldiers, icon + short label +
  price; locked tools collapsed into one "Locked · see Unlocks" line per
  category, not full rows) | battlefield | right context panel (about 290 px).
- **Battle:** the tool rail is removed; battlefield | right context panel.
  Target: battlefield at least 72% of the width at 1366×768. The camera's
  world position and zoom are kept across the layout change. The canvas
  coordinate system does not change, so nothing jumps.
- Under 1100 px wide the right panel moves below the map. The existing
  ≤760 px mobile rules are kept.

**Right context panel** (top to bottom): Alerts strip (battle; at most 3) ·
Selection / inspection card · Command groups roster (compact) · Command
editor (O, collapsible) · Controls (collapsed `<details>`). The old "Announced
entries" and readiness sections move into the preparation inspection card's
idle state.

**Selection and commands.**
- One soldier: kind icon + "#id", HP bar, morale bar + word, stance, position
  (Keep roof / Battlement h / Ground), weapon range (`rangeOf`), rounds or
  fuel, current action (holding / moving / withdrawing / fleeing / last
  stand). Several: count, composition by kind, steady/shaken/fleeing counts,
  stance (or "Mixed"), fallback status.
- Primary command grid of large buttons (≥40 px) with shortcut labels: Move
  [E] and Fall Back [B] first and largest, then To Keep [K], Rally [R], Set
  Fallback [F], and a two-state segmented Hold Ground | Keep Distance [H].
  An action that cannot apply is disabled with a one-line reason under the
  grid. Contextual rows only when relevant: sniper target mode, flamer fuel and
  friendly-fire block, fallback details, group membership.
- **(changed, the plan's recommendation) The selection is kept after Move, Fall
  Back, To Keep, Rally, Set Fallback and stance changes.** Shift-click still
  adds/removes. Shift no longer matters when issuing an order. Update the test
  and the help text that said otherwise.
- **Pending-action banner:** whenever the next map click has a special
  meaning (Move, Set Fallback, a construction tool, an order-editor pick), a
  single line over the bottom of the map says so, e.g. "Move · click a
  destination · Esc cancels". Right-click / Escape always cancels. Closing a
  panel cancels its pick.

**Alerts.** New pure module `src/ui/zombie-alerts.js` derives alerts each
UI tick from existing state and observations only. Critical: keep HP below
35%, keep door broken or under attack, gate critical (pressure), soldiers on a
compromised position. Warning: gate under heavy strain, a corpse ramp near or at
climbable, a wall section destroyed, a group or soldier routing or cut off.
Information: a wave arriving, an alarm raised. Each has a stable key, text with
a location ("Gate (South): heavy strain"), severity, icon and focus target.
A key is shown once while unchanged and re-announced only when its severity
rises. Clicking focuses the camera and selects/inspects the target. No
flashing: critical items get a red edge and icon. On the map, only the
existing strain marks and pile pulses are used; they are hidden below
overview zoom.

**Inspection card.** Walls, high walls, gates (HP, open/closed, mode
Automatic / Hold Open / Locked, pressure word + bar + trend, breach danger), bridges
and drawbridges (state, landing, raise/lower), charges (mode, threshold,
nearby count, Detonate as a red "danger" button set apart), the keep (HP, door,
repair in preparation, threats). Reuse the existing `structureInfo`,
`pressureLine` and `keepInfo` content and restyle it.

**Construction.** Selecting a tool shows its card in the right panel: name,
price, gold, behaviour line, shortcut. Drag previews show the total cost
beside the pointer and mark invalid cells red; a failed placement shows its
reason in the pending-action banner. **(changed) No construction undo** in
this pass.

**Command groups / orders.** Roster as compact rows (name, count, stance or
Mixed, active fallback letter, warning icon). Click selects the members;
double-click or Z focuses. Order rows are IF/THEN cards (on/off, priority
number, ↑/↓, Edit, ✕), with the top enabled rule marked. Map picks use the
pending-action banner and highlight valid targets. Semantics unchanged.

**Help and onboarding.** The permanent shortcut paragraph and the bottom
key strip are removed. Shortcuts appear on buttons and in tooltips. A
collapsed "Controls" section lists them all. First-time hints (selecting a
soldier, placing a wall, stairs, a fallback, a group, an order, starting a
siege) appear once in the banner line and are remembered in localStorage
(`zombie-hints`, try/catch, UI-only, never in the save). No modals in battle.

**Debug.** The Developer panel becomes a drawer over the right panel, opened
by the Debug button or I, hidden when closed, with a distinct striped border.
Contents unchanged.

**Typography and accessibility.** HUD numbers 20 px, panel headings 14 px,
buttons 13 px, body 13 px, secondary text at least 12 px. Colour plus
icon/text, never colour alone. `:focus-visible` outlines. Touch targets
≥40 px in panels. `prefers-reduced-motion` disables UI transitions and the
keep-HP flash. Gameplay effects are unchanged. No blur or heavy shadows. Panel
DOM is rebuilt only when its content key changes (the existing `html()` diff),
and the order editor is never rebuilt while a field in it has focus.

**Verification.** Headless node tests for the new logic (alerts, selection
retention, pending banner text, hint memory). A project Playwright suite
(`tests/e2e`, hardware Chromium, through the machine test lock, not part of
`npm test`) with real clicks, keys and touch at 1366×768 first, then
1280×720, 1440×900 and 1920×1080, plus reduced-motion. Before/after
screenshots.

### Slice 1 notes

- Preparation posting retains its existing Shift behavior. The selection
  retention change applies to Move, Fall Back, To Keep, Rally, Set Fallback
  and stance.
- Unlocks, the garrison roster, coverage and existing structure actions sit
  with the inspection controls in the right panel. The map retains a small
  status line for placement feedback, elapsed battle time and zoom. The
  pending-action banner describes the tool or order and how to cancel it.

### Slice 2 notes

- Alerts keep their announcement order even when displaced from the visible
  three. A new or escalated alert gets a brief static New marker. The door
  attack alert follows active bashing and the broken-door alert lasts until
  the siege ends. The siege-start snapshot distinguishes newly destroyed
  wall sections from earlier ruins.
- Wave alerts last four simulation seconds and focus the wave's first entry.
  Cut-off soldiers have no friendly path from the keep door. Group threat
  alerts select the affected members.
- The siege-start hint appears when the ready Start Siege button is focused
  or pointed at in preparation so it can teach alerts before battle. The
  fallback hint appears while choosing a destination. Stairs and group
  creation hints briefly follow successful actions.
- Span previews count valid bridge cells and include the internal landing in
  the quoted cost when applicable. Failed placements, partial drags and
  posting refusals put the reported reason in the map banner.

### Slice 3 notes

- Group rows show the living member count, stance, active fallback and
  member warnings. A row highlights when its members match the selection.
  The Command header stays visible when collapsed.
- Order cards label the first enabled rule Top. The editor keeps its
  condition and action selectors in place while updating the fields for
  the chosen type. Picks fill the draft and Save applies it.
- Wall picks outline battlement targets, point picks mark standing surfaces,
  and zone picks show the tile grid and the proposed rectangle. A pick
  completes on click release so panning and pinching leave it pending.
- The preparation map and its status line begin at the top of the workspace.

### Redesign verification (controller)

- Slices 1-3 were implemented by Codex and reviewed by Claude in the browser.
  The Playwright suite was started by Codex, which stopped at its usage
  limit; Claude wrote `tests/e2e/zombie-ui.spec.js` (the user: "do yourself if
  codex runs out").
- Canvas width share, before → after (prep / battle): 1280×720 60/60% →
  63/75%; 1366×768 62/62% → 65/77%; 1440×900 67/67% → 67/78%;
  1920×1080 69/69% → 75/81%. No page scroll at any of the four.
- `npm run e2e` 14/14 on hardware Chromium (Apple A18 Pro, ANGLE Metal):
  preparation building with the cost status and refusal banner, Start Siege,
  rail hidden and camera kept in battle, roster/Shift/box selection,
  Move keeps the selection, Escape and right-click cancel, H stance, groups,
  an IF/THEN order with a real wall pick, pick cancel by Escape and by closing
  the panel, editing while paused, the critical keep alert, gate modes, the
  Debug drawer, a touch tap and a real two-finger pinch (CDP touch), reduced
  motion, and pointer alignment at the four viewports. Harness proof: with
  selection retention deliberately broken, exactly the selection test failed,
  and it passed again after the revert.
- The first run's 6 failures were all harness mistakes (selectors matching
  other modes' palettes, the banner element, case, a gate fixture, a synthetic
  pinch the browser could not capture). None were app defects.
- Still open: a real Chromebook FPS figure and touch session; human
  playtesting of discoverability (hints, alert usefulness).

## 2026-12-09 — Zombie Siege sidebar tabs

Build, Economy and Garrison share one sidebar in preparation and battle.
Soldier selections switch to Garrison; civilian buildings switch to Economy;
structures and projects switch to Build in preparation and to Garrison in battle
for tactical inspection. Context switches do not interrupt an active build
gesture or move the camera. Leaving Build cancels the active tool and its
preview, preserving planned and approved blueprints and soldier selection.
Soldiers remain visible and selected outlines remain visible on every tab;
garrison overlays are scoped to Garrison unless Coverage is enabled. Hiding
soldiers per tab and a separate battle-only sidebar layout were rejected.

Post (placing soldiers in preparation) is the Garrison's one tool: a roster
pick or a recruit in preparation arms it, and leaving Garrison drops it. Every
other tool exists only while Build shows (`toolAllowed` in zombie-interface.js,
re-checked every frame). Recruitment moved from the palette to Garrison.

Start Siege freeze report (same day): not reproduced in 17 browser scenarios
(tool active at Start, mid-drag Enter, selected buildings, inspected blueprint,
open popover, overlays, legacy v4 save, sandbox, continued siege, siege 6),
36 headless full sieges (1–9), the live Pages build, or under 6× CPU throttle
(51 fps). The real hazard found: `main.js` scheduled the next frame only at
the end of `frame()`, so any thrown UI or render error stopped the game for
good with no message. The loop now always reschedules. Each distinct error is
logged once and shown in a dismissible banner (`window.__frameErrors`). A
simulation error pauses the battle rather than re-running a half-applied tick.
Rejected: swallowing errors silently. The economy panel no longer recomputes
preparation forecasts in battle (civilian positions are out of its key).

## 2026-12-08 — Settlement economy, blueprint construction and civilians (frozen design)

Order C UI decisions originally placed Blueprints, Construction and Economy
views in the context panel; the 2026-12-09 sidebar decision supersedes that layout.
This keeps the battlefield at its existing battle width (77% at 1366×768)
throughout preparation, with the same internal canvas and camera mapping.
Switching views retains selection and camera. Resource chips open native
keyboard-operable detail panels. Construction status uses words, progress and
patterned ghosts in addition to colour; unfinished work remains a faint ghost
in battle. Expensive forecasts and commute read models refresh only when their
economic inputs change; placement quotes are cached by tile, tool and layout.
All campaign construction, including gate upgrades, uses the planning API;
instant placement is confined to the sandbox's explicit Instant Build toggle.

The user's 43-section plan ("Settlement Economy, Blueprint Construction & UI
Expansion"), accepted with amendments. Rules: SPEC §16.18. Implemented in
stages: economy and buildings, then civilians and blueprints, then UI.

Order A implementation details: supply distance is the minimum ground-step
distance to any farm tile or solid building perimeter tile; the keep wins
equal store-distance ties, then granaries use building-id order. A building
takes the largest tile hit from one blast once, preserving its shared HP pool.
House ladders rotate among exterior corners, so every entrance direction stays
outside the footprint. Shared building prices are divided equally among the
four pieces for existing HP-scaled repairs/refunds. Farm HP is a shared binary
standing/destroyed pool; crop condition alone governs trampling and fire loss.
These details do not add labour, blueprint or civilian movement behavior.

Order B implementation details: settlement buildings complete as one atomic
construction unit for the whole 2x2 footprint, preserving Order A's shared HP,
food owner and ladder invariants. Ordinary lines and spans complete by tile in
drag order. The explicit `plan*` campaign API coexists with instant `build*`
aliases and legacy `place*` calls until the Order C UI switches callers.
Placement validation and completion run through the existing instant path on
an isolated layout; unfinished units never enter physical structures. Approved
tiles retain their individual paid salvage shares for cancellation. Conversions
retain the earlier structure investment for demolition refunds. Approved
conversion tiles wait if later demolition or rebuilding changes their placement
price; cancellation returns the original unbuilt paid share. Labour tracks
total and spent separately, so moving workers away and back cannot mint work;
spent may exceed a reduced total. Approve All charges in queue order before
spending work by priority. Buildings use perimeter construction access, and
solid tile sites can be worked from adjacent reachable ground.
Civilian assignments retain existing workers then prefer idle people and lower
ids. Home distance ties use building id. Farms spawn workers on the northwest
tile; idle civilians begin at their home's perimeter. Ground routes are cached
outside save state; contact exposure accumulates across interrupted contact.
If a gate blocks an evacuation route mid-siege, the civilian stops and warns
once without a per-frame route search. A collapsed shelter alone requests a
new evacuation route. Order A v5 saves without projects/labour get defaults;
loading existing labour never schedules construction or harvest again.

Construction readiness uses instant placement previews; completion still uses the isolated instant placement path.
Quiet projection clones append queued layouts incrementally, ground access avoids navigation edges, and completed batches refresh posts, gates and homes once.

Accepted as written: salvage replaces gold (same numbers, save migration);
food in identifiable stores; shared housing for soldiers and civilians;
houses with walkable roofs and an integrated ladder; farms with per-tile crop
condition, trampling and fire; granaries whose destruction loses only their own
food; walking-route access tiers (8/16 steps); gate semantics reused for
civilian routes; harvest once per survived siege, guarded against replay;
blueprints that cost nothing until approved; a labour budget from builders; a
prioritised queue; staged implementation; debug tools; no upkeep or starvation.

Amendments **(changed)**:
- **No salvage storage cap.** Nothing in this milestone could raise it, and
  existing saves hold well over any sensible cap. Rejected: a keep salvage cap
  (a hard ceiling with no counterplay).
- **Labour is spent immediately** (on approval, reprioritising and at the start
  of each preparation), not resolved at Start Siege. Soldiers must be posted on
  walls before the siege; end-of-prep resolution would make that impossible for
  anything built this preparation. Priority therefore governs leftover work
  and the next preparation's budget. Rejected: resolve-at-start (breaks
  posting) and real-time build timers (waiting with no decisions).
- **Garrison labour baseline (64 work per preparation; was 40 at freeze, see below)** on top of builders.
  The plan asks for anti-softlock floors; without one a campaign whose
  civilians all die can never build again, and siege 1 (tuned for 1500 G of
  instant walls) needs a ring in prep 1. Soldiers stay soldiers: the baseline
  is flat, not per soldier.
- **No Salvage job and no Fuel resource exposed.** There are no salvage sites
  or fuel sources yet; the plan forbids exposing unimplemented tools. The
  resource model is an object so both can be added later.
- **Repairs, demolition, keep repair and replant stay instant**, salvage only.
  Putting repairs through the labour queue would make battle damage compound
  into unbuildable new work and changes the keep-repair rule just accepted.
- **Two logistics overlays, not four**: Logistics (supply, worker routes and
  store links in distinct line styles) and Construction. Four separate
  toggles crowd a panel built for 1366×768. Defense overlays unchanged.
- **Farm access uses the delivery route only** (farm → nearest store); the
  home → farm commute is shown but does not scale yield. One distance per
  farm keeps the formula explainable.
- **legacyHousing for old saves** keeps their old garrison cap reachable, so no
  campaign loses recruit headroom when capGrowth goes away.
- **Civilians are drawn, not simulated, in preparation**: worker walking is a
  render-only animation over cached routes (≤40 figures). Civilians become sim
  agents only for evacuation during a siege. Zombie AI is not changed: zombies
  never target civilians; contact kills unsheltered ones.
- **Houses and granaries share one HP pool across their four tiles** and
  collapse together. Rejected: per-tile HP (a house with one tile left would
  need rules for partial housing and partial roofs).
- **Display names only** for the material tiers (pallet barricade, trench,
  steel wall, concrete wall); internal types stay so pathing, saves and tests
  are untouched.
- Known balance risk, for playtest: the labour budget is the new bottleneck,
  so siege 1–3 defences will be smaller than before; tune
  `construction.garrisonLabour` and builder work rather than combat.
- **Controller acceptance (2026-12-08).** Garrison labour raised 40 → 64
  (prep 1: 100 work). Headless probe (`.ai/probe-s1.mjs`, naive posting of all
  12 archers on the ring, seeds 1–5): with 76 work a gated radius-4 ring plus two
  stairs (exactly the budget) won 2/5 and a radius-3 ring 2/3; with 100 work a
  radius-5 ring won 4/5. No walls loses siege 1 in ~80 s (roof overrun). Siege 1
  stays far tighter than the old 1500 G instant build — intended, for playtest.
  A real-mouse browser loop (draw → blueprint, Approve all, farm and house built,
  civilians walking, siege, results with harvest/civilians lines) passed on
  hardware Chromium (GTX 1080). Small UI fixes by Claude: buildings are named
  Farm 1 / Granary 2 rather than by internal id, "1 tile" singular, the map
  toast clears at Start Siege.

## 2026-12-09 — Gate render crash: a constructed gate left its wall behind

- **Root cause.** `spendLabour` runs a finished tile's placement on a cloned
  state and copies back new pieces. A gate cut into a wall is a *replacing*
  placement: the clone removes the wall and adds a gate with a new id. The live
  state got the gate and kept the wall, so two pieces shared one tile. In battle
  `strainMarks()` tested the tile map (which held the gate) and passed the wall
  to `pressureStatus()`, which threw every frame. Saves holding both pieces
  were rejected on load ("Invalid saved structure").
- **Decision.** Fix it at the source: construction removes every piece the
  clone removed. As a defence, strain marks iterate only intact, closed gates
  and group gatehouses among those gates. `pressureStatus()` stays strict, so
  callers must pass a gate.
- **Save repair.** A v5 save with a wall or high wall on a gate's tile loads
  with the gate only (the gate is the paid, intended piece). Any other shared
  tile is still rejected. Rejected: a general de-duplication on load, which
  would hide new bugs of this kind.

## 2026-12-15 — Zombie Siege garrison reserve and deployment

- Start Siege uses an in-page confirmation when living soldiers remain in reserve; continuing deployment selects all reserves. Reserve and deployed selections are mutually exclusive, and recruiting selects the new reserve soldier for deployment.

- Store reserve soldiers in a separate `zombie.reserve` array. Rejected a flag
  on `zombie.archers`: every combat loop would need auditing to exclude them.
- Deployment fills valid free positions partially, in selection order, leaving
  any soldiers who do not fit in reserve.
- Survival XP counts deployed soldiers only, so holding soldiers in reserve
  does not inflate the award.
- A surviving soldier whose post becomes invalid returns to reserve rather
  than being repositioned after a siege.
- Save version 6 stores the reserve; migration keeps legacy garrisons
  deployed exactly as saved.

## 2026-12-16 — Zombie Siege instant construction, undo/redo, drag demolition (frozen design)

The user's 10-section plan, accepted with the amendments below. It reverses the
2026-12-08 blueprint/labour decision. Labour turned out to make construction a
queue to manage rather than a design activity. Salvage is again the only limit
on construction.

**Accepted as written:** remove blueprints, approval, the queue, priorities,
labour and builder jobs. Preparation construction is instant (click, or drag
for lines). Construction is preparation-only. Undo/Redo apply to whole gestures.
Drag demolition. Refunds depend on age and health. Corpses are preserved. Old
saves are migrated. No combat compensation for the balance change.

**Amendments and additions (controller):**
- **Undo is snapshot-based, not inverse operations.** A transaction records
  deep clones of every affected structure before and after, the exact salvage
  delta, the keep HP before and after (keep repair), and the soldiers it moved
  (id, position before, position after). Undo restores the "before" pieces with
  their original ids. Redo restores the "after" pieces. Neither one calls the
  placement API again, so prices, ages and ids cannot drift. `nextId` is never
  rewound, so ids are never reused.
- **Undo safety check.** Before undo or redo, the current construction
  fingerprint of every affected piece must equal the recorded one. The
  fingerprint covers id, type, position, hp, maxHp, destroyed, rubble, dir,
  investment ledger, building, anchors and crop/food fields. It excludes gate
  motion and open state. Every tile to be re-occupied must be free, and salvage
  must cover any debit. Otherwise the action is refused with a plain reason,
  for example "Needs 40 salvage, you have 12" or "Steel Wall at 12,8 has
  changed since". Nothing is changed when an action is refused.
- **Soldiers.** Undo/redo moves a soldier back only if they are still exactly
  where the transaction left them. Otherwise they stay put (existing
  `supportPreparationPosts` displacement still applies). Recruitment, orders,
  stances, worker assignment, replanting and gate modes are never part of
  a transaction and retain their current values. Construction records and
  checks only deployed soldiers. Returning a soldier to reserve clears their
  recorded construction moves from both history stacks. Civilian homes, food access and
  navigation are derived, so they are recomputed (`changed(state)`).
- **Transactions cover:** single/line/bridge/building placement, conversions
  (high wall, stairs, gates), demolition gestures, structure repair and keep
  repair. History is session-only (not saved), capped at 100. It is cleared on
  Start Siege, Continue, Retry, load and debug sandbox reset. Any new
  transaction clears redo.
- **Investment ledger.** Each piece has `invest: [{prep, salvage}]`, where
  `prep` is the `siegeIndex` of the preparation that paid. Conversions append
  their paid delta at the current preparation. A gate cut into a damaged wall
  inherits the wall's ledger scaled by the wall's health, plus its own payment.
  Multipliers are in `CONFIG.zombie.refunds` (`current: 1`, `earlier: 0.75`).
- **Repair exploit closed (added).** With `repairRate` 0.5, the plan's formula
  lets you repair an old damaged wall and then demolish it for a profit. So
  each piece records `repair: {prep, hp, salvage}` for the current
  preparation. Refund = floor(Σ invest × age × (hp − repairedHp) / maxHp +
  repair salvage paid this preparation). Health restored this preparation is
  refunded exactly at what it cost. The repair record expires at the next
  preparation, and that health then counts at the original investment's age.
  Ditches keep their health-independent refund. Rubble and destroyed pieces
  refund 0. Multi-piece structures (buildings, spans) refund the floor of
  their summed pieces.
- **Demolition warnings are inline, never dialogs.** The demolition cursor
  label lists soldiers on affected pieces, posted soldiers whose route to the
  keep would break, and farms/houses that would lose access. Releasing the
  mouse still demolishes. Undo is the safety net.
- **Spans in a drag.** If the drag includes a span and its anchor, both go
  (span first). If it includes an anchor without its span, the anchor is
  excluded and drawn amber with the reason. Buildings and spans are selected
  whole. The keep and the keep door are never selectable.
- **Demolition path** covers every tile the pointer crosses, interpolated
  between pointer samples so fast drags skip nothing. A piece is counted and
  refunded once however often it is crossed.
- **Build drags keep the existing straight/L line rule** (`previewLine`/`placeLine`).
- **Legacy saves to v7.** Unapproved blueprints are dropped. Approved
  unfinished tiles refund their recorded `cost` (existing `cancel` arithmetic).
  Finished tiles stay. Every existing piece gets `invest: [{prep:0, salvage:
  cost}]`, which counts as earlier. `projects`, `labour` and builder jobs are
  removed. Builders become idle. V7 validates the ledger and keeps the
  saved salvage balance.
- **Removed UI:** blueprint panel, Approve controls, Construction overlay,
  Work HUD chip, Construction job stepper, debug "ignore labour", and blueprint
  hints and tutorials. The Logistics overlay stays.
- **Polish is bounded:** a short dust puff and a floating ±salvage number per
  gesture (not per tile), and the existing procedural audio with a short
  build or demolish cue. Wall joins already render; no new art.
- **Balance.** Siege 1 returns to 1500 salvage of instant construction, as
  before 2026-12-08. No combat change. Report a headless probe; do not tune.

**Implementation notes (simulation slice).**
- Instant placement and repair use the preparation APIs. One history entry
  covers the entire gesture, including line placement, a whole span or
  building, or a mixed demolition selection. History belongs to the active
  simulation session and is absent from saved state.
- Demolition uses the same selection and refund rules for preview and
  execution. Each structure's refund is rounded after summing its pieces.
  A mixed selection can include spans and their anchors in one transaction.
  Demolition previews compare access against the live layout.
- A conversion scales any recorded restored HP in proportion to the new maximum
  HP. Cutting a gate carries the record forward so repaired HP retains its refund
  treatment. Removing stairs debits the refunded premium from the ledger. Undo
  and redo preserve gate modes even when replay temporarily removes a gate.
- The v7 construction migration runs for v1–v6, refunds approved unfinished
  work, leaves completed pieces standing, and sets former builders to idle.
  Legacy construction cost seeds the ledgers at preparation zero. V1–v5 also
  get an empty reserve, and v6 keeps both rosters. The v5 repair for walls
  left beneath gates still runs before validating tile occupancy.
- The UI gesture, warning display and feedback are part of the follow-up UI
  slice. The simulation accepts the tiles crossed by the gesture, deduplicates
  them and exposes the warning and history data.
- Siege 1 headless probe, seeds 1–5. A radius-5 steel-wall ring with one north
  gate and two inward-facing stairs cost 440 salvage, leaving 1,060. The twelve
  starting archers were posted evenly around the ring. Seeds 1, 2, 4 and 5
  won and entered the next preparation with 1,540 salvage. Seed 3 lost.

**Implementation notes (UI slice).**
- Construction commits on pointer release; demolition accumulates interpolated
  freehand tiles and uses the same simulation quote for highlighting and warnings.
  Cancelling a gesture leaves the castle and salvage untouched.
- History controls expose the simulation's safety reason, while each successful
  build or demolition gesture produces one bounded, transient visual and audio cue.

### Controller verification (2026-12-16)
- Sim slice accepted after reviewing the transaction, fingerprint and
  migration code. The UI slice needed one correction: right-click during a drag
  did not cancel (the release still demolished), and gate hover had lost its
  logistics before/after text. Both were caught by `npm run e2e`.
- Claude's direct changes: Undo/Redo are sticky at the top of the Build palette,
  because they scrolled out of view when a Management tool was active. The
  Demolish card and status text now describe drag selection and age-based
  refunds.
- Evidence: `npm test` 692/705 (the same 13 Frontier failures);
  `npm run e2e` 26/26 on hardware Chromium (Apple A18 Pro). 1366×768
  screenshots show the build drag (valid green, unaffordable amber ✕, cost
  label), the demolition drag (16 red pieces across a turn,
  "16 pieces · +160 salvage"), the refund marker with dust, and the pinned
  Undo label "Undo: Build 11 Steel Walls".
- Balance (report only): the headless siege-1 gated radius-5 ring won 4/5 seeds
  with 1060 salvage left. Expect siege 1 to be easier than under labour; no
  compensation was applied, per the plan.
- **Merge with garrison reserve (same day).** The other session's garrison
  reserve also claimed save v6, so construction became v7 (v1–v6 migrate
  once; a v7 save carrying projects or labour is rejected). Returning a soldier
  to the reserve removes them from recorded undo moves. The gate-crash e2e
  regression test was ported to instant construction. Codex resolved the
  conflicts and stopped at its usage limit during the final suite. Claude
  finished validation: `npm test` 708/721 (the same 13 Frontier failures),
  `npm run e2e` 30/30 on hardware Chromium (Apple A18 Pro).

## 2026-12-16 — Zombie Siege dismissal, conversion to civilians and Repair All

The user's 8-section plan, accepted with amendments. Claude implemented it
directly because the user said Codex was unavailable. Rules: SPEC §16.20.

**Accepted.** Dismiss and Convert to Civilian, from deployed and reserve
selections, are preparation only and need confirmation. They give no refund
and are not added to construction history. Repair All is one undoable
transaction with a priority order for partial repairs. It never charges for
undamaged structures and never rebuilds ruins. It preserves construction age,
corpses and positions. Saves need no version change.

**Amendments and why.**
- *Conversion frees no military capacity.* Since 2026-12-08, soldiers and
  civilians share one housing pool, so the plan's premise does not apply.
  Conversion keeps population and housing unchanged. Its value is turning
  surplus soldiers into farm workers. Rejected: adding a separate military
  cap only to make conversion meaningful.
- *Converted civilians get fresh IDs* from `nextId`, not the soldier's ID, so
  a stale reference can never point at the new civilian.
- *Reference cleanup is group membership plus construction history.*
  Conditional orders and group fallback plans belong to groups, not soldiers;
  a soldier's own fallback leaves with them. Emptied groups are kept, as they
  are after battle casualties.
- *Repair All leaves out farms* (crop loss is Replant's job; farms have no
  structural HP), *charges*, and *any structure with a destroyed or rubble
  piece*. Rebuilding stays a deliberate single Repair.
- *Partial repair.* The order is: keep, walls/gates/barricades/trenches/connectors, stairs and spans, houses and granaries, then anything else; ties go by lowest piece ID. Whole
  structures only, skipping any that do not fit, so a cheaper structure later
  in the order still gets repaired. The keep alone can be partly repaired,
  because its HP is already sold per salvage (§16.15).
- *No confirmation dialog for Repair All.* Undo already reverses it, so a click
  executes. When salvage is short, the button itself becomes "Repair What I
  Can" and shows what it covers. Dismiss and Convert are permanent and do ask.
- *Hover highlight.* Green marks what will be repaired; amber marks damaged
  structures the treasury does not reach.

## 2026-12-16 — Explosive charge default and adaptive scuttle connectors

**What.** The user's 9-section plan, accepted with amendments (rules SPEC
§16.21). New charges default to `maxThreshold` (30), taken from the maximum
with no separate default value. The one Scuttle Connector tool builds on open
ground (30), converts an intact standard wall (20) or turns an intact high
wall into a new `highconnector` type (48 total, 20 to convert). Conversion
happens in place on the same piece through the existing conversion path, the
one used for wall→high wall and wall→stairs. Health %, investment age and
same-preparation repair records carry over.

**Amendments and why.**
- *A new piece type, not a `high` flag.* Height, breach cost, ramp threshold,
  charge resistance, prices and HP all key on type already; `highconnector`
  slots into those tables (`isHighMasonry`, `isConnector` in graph.js).
  Rejected: a flag on `connector`, which would add a second check to every
  one of those places.
- *Rubble rules unchanged.* The plan asked that zombies "overcome rubble
  through existing mechanics", but the existing plug is permanent, cannot be
  breached and cannot ramp. The horde already gets round a scuttled joint by
  heaping corpse ramps against the intact walls beside it. That keeps the
  advantage temporary without changing zombie navigation, which the plan put
  out of scope. Rejected: making rubble climbable.
- *Occupants are thrown to the nearest surface* (the existing rule). On a
  wall run this is usually the adjacent battlement, not the ground. The plan's
  "existing fall and damage mechanics" were kept as they are.
- *No confirmation step.* Construction is instant and undoable (2026-12-16),
  so "before confirming" means the cursor chip shows price and result before
  the click.
- *Conversion price is the catalog difference* (as the plan said, and as
  wall→high wall and stairs already do), not the gate rule of price minus
  HP-scaled value. A damaged wall keeps its damage percentage instead.
- *No high connector on open ground*: the plan only made standard ones
  buildable there. Build a high wall first, then convert it.

## 2026-12-16 — Progressive trenches, crossing congestion and Repair All categories

The user's 10-section plan, accepted with amendments (rules SPEC §16.22).
Implemented by Claude directly (the user said no router).

**Decided.**
- *Trench penalties scale with remaining depth, read in fill quarters.* The
  quarter buckets already drove path costs and match the plan's 0/25/50/75/100%
  table exactly. Navigation therefore rebuilds only when a quarter changes.
  Rejected: continuous fill in path costs, which would rebuild the graph on
  every death.
- *A delay is added to the walk, not instead of it.* The old timed entry
  (0.6 s) replaced walking the tile (0.74 s), so entering a trench was faster
  than open ground. Scaling that model by depth would have made a ¾-full
  trench faster to cross than the plain. Empty trenches now hold about 2 s
  longer per crossing than before; that is the plan's table taken literally.
  Rejected: `max(walk, delay)`, which erases the penalty at low fill.
- *Depth differences between trench tiles are climbed or dropped.* This is how
  "movement between trench tiles accounts for their fill levels" works: deep →
  shallow is a partial ditch-out, the reverse a partial ditch-in, and the total
  climb out of any route equals the deepest depth.
- *Diagnosis before fixing congestion.* The probe (`test/zombie-trench-probe.js`)
  found no indefinite trench stall on the old code. What looked stuck was full
  trenches keeping their penalties, plus the horde funnelling into the one
  cheapest column, because steering only spread over exactly equal costs.
- *Congestion fix: a trench-only congestion field.* Crowded trench tiles get an
  extra cost in a copy of the shared field, refreshed once a second. Steering
  also allows a slightly longer step, but only one strictly nearer the keep.
  Without trenches nothing changes, which keeps open-ground crowd behaviour
  and its tests. Rejected: purely local lateral sidesteps (they need backward
  steps and oscillate), and a global crowd-cost field (it changes every
  approach, not just trench crossings).
- *Soldiers finish a transition under way.* Replanning on a fill revision used
  to drop a half-done climb when the new route left by another edge. Zombies
  already kept theirs.
- *Repair All: three categories as inline toggle chips, all on by default.* The
  plan asked for categories "before confirming". Construction is instant and
  undoable (2026-12-16), so the chips sit under the button and the button runs
  the chosen set. Rejected: a confirmation modal.
- *Rebuild and restore reuse individual Repair.* Same validation, same price,
  same `repair` record. Identity, orientation, height, span and anchors live on
  the piece, so restoring flags is enough: nothing is recreated and nothing can
  be duplicated. Evaluation treats chosen items as already standing, so a
  bridge sees anchors rebuilt earlier in the same pass. Spans sort after
  anchors in their tier.
- *Per-category prices are "this category alone".* That is the number the
  player weighs when deciding to exclude a category. The combined total comes
  from the joint plan, so a bridge that needs a scuttled anchor only counts
  when Scuttled is on.

**Noted, not changed.**
- `continue` recovers (clears) every corpse between sieges, so in normal play
  Repair All never meets a corpse. The plan's corpse-preservation rules hold
  (repair never touches `corpses`) and are tested, but they bite only in the
  debug sandbox. Making corpses persist between sieges would change the
  corpse-recovery economy; the plan said to keep intentional corpse removal.
  This needs a decision from the user if the "physical history" principle
  should span sieges.
- On this PC (Node 24), `npm test` (a directory argument) skipped ten zombie
  test files that pass under `npm run test:zombie`. The cause has not been
  investigated.

## 2026-12-18 — Collapsible sidebar, Esc menu, Keep-climbing diagnostics

The user's two-part plan (UI declutter + Keep-climbing tests), accepted with
amendments.

- *"Collapsible panels" means one collapsible sidebar.* Build, Economy and
  Garrison were already three tabs of a single 290 px sidebar, so only one was
  ever open. Clicking the active tab collapses the sidebar to a slim tab rail
  and gives the column to the battlefield. Clicking any tab expands it.
  Rejected: three independent floating panels. They would be more clutter,
  which is the opposite of the plan's goal.
- *Deliberate selection re-expands the sidebar.* The selection info and
  contextual commands live there. Selecting a unit or structure, recruiting,
  focusing an alert or picking a tool therefore expands it on the right tab, so
  no common action costs an extra click. Rejected: a separate compact
  selection card for the collapsed state, which would duplicate UI.
- *Alerts stay visible while the sidebar is collapsed.* They float over the
  top-right of the battlefield.
- *Esc menu with a visible Menu button.* Sound, Controls (the help list),
  Debug and Return to Title move into a modal Esc menu. One "Menu [Esc]"
  button in the topbar replaces the ⚙ and ♫ buttons, so mouse players can
  reach the menu too. Start Siege, Pause, the speeds and all building and
  command controls stay in the HUD. The I hotkey still toggles Debug.
- *Esc opens the menu only when nothing is left to cancel.* The existing
  cancellation chain is kept and now reports whether it cancelled something.
  Right-click shares the chain but never opens the menu.
- *Opening the menu in a siege pauses it and remembers the speed.* Resume
  restores exactly that speed (1×, 2× or 4×). A siege that was already paused
  stays paused. Outside a siege the menu changes no state.
- *Keep-climbing: observe first, change nothing without a reproduction.*
  Instrumentation is test-only (a tracker that reads `unit.climb` after each
  step) and adds no production hooks. Climbing AI changes only if a test
  reproduces a real failure. See the verification note below.
- *The battlefield adopts the theater's aspect (added in review).* The canvas
  had a fixed 1280×800 logical view, and CSS kept that aspect. On a
  height-limited screen (1366×768) a collapsed sidebar only letterboxed the
  map, so it gained nothing. The logical height stays 800. The width follows
  the available area, clamped between 1.6 (the old shape, so the expanded
  layout is unchanged) and 2.4. The camera keeps its centre. Rejected: scaling
  the 1280×800 picture up, which would only zoom it and show no more of the
  field.

### Verification (2026-12-18)
- *Keep climbing: no bug reproduced; climbing AI unchanged.* Probe:
  `node test/zombie-climb-probe.js [A…H|I|all]`. Scenarios A–I (10, 50 and 200
  zombies, congestion, gate ring, trench ring, wall with a filled trench,
  mid-climb orders and gate opening, timesteps) all show 0 restarts, 0
  aborts, 0 same-zombie repeats, 0 roof descents and re-climbs, 0 stuck or
  stale climbs. The apparent loop is many different zombies on one climb
  point: up to 48 distinct zombies used the same Keep stair edge in the
  congestion scenario. Game speed cannot affect climb timers. 2× and 4× run
  2 or 4 fixed `SIM_DT` ticks per frame (src/main.js), so the timestep never
  changes.
- *The tracker was proven both ways.* It fails scenario A when combat.js is
  mutated to restart 1% of climbs, and passes on the real code.
- *Limits.* G did not reproduce the earlier synthetic roof descents. H
  exercises one archer move and one gate opening, not every event. Fixtures
  make archers immortal and silent so climbs can be watched, and they continue
  past a roof-overrun defeat.

## 2026-12-19 — Build-first sidebar: four sections removed, palette fills the column

The user's sidebar-cleanup plan, accepted with amendments.

- *Removed: Announced entries, the empty box, Unlocks, Overview.* The empty box
  was the economy panel, which rendered an empty view on the Build tab. It now
  shows only on Economy. "Overview" lived in the contextual-actions box beside
  stair rotation, Coverage [C] and Detonate [X]. Only the Unlocks button and the
  Overview/zoom group were removed; the box hides itself when it has no
  commands. V, +/−, the wheel and pinch still zoom and frame the map.
- *Where the information went, all through existing channels.* Entry sides and
  blocked entries are drawn on the map. Open-route readiness sits beside Start
  Siege. The siege announcement ("Expect runners…") is the preparation
  default of the status line under the map. A siege's new tools are announced
  once as an 8-second map toast ("Siege 3 — Divided Forces · New: …"), and
  `seeUnlocks` still records that it was shown. Locked tools read "N more in
  later sieges"; the tooltip keeps names, sieges and purposes. Lost: the
  unlock briefing's "why" paragraph, and the "Keep damaged · repair it" link.
  The Keep is still clickable on the map, and Repair and Repair All cover it.
- *The briefing toast is passive.* It never takes the status line. That line
  carries live build previews such as "5 valid tiles · 50 salvage", and an
  8-second briefing there hid them during the first drags.
- *The palette fills the Build tab (≥1100px wide).* The sidebar becomes a flex
  column and the palette is its only scroller (it was capped at 260px inside a
  scrolling sidebar). A selection's inspection sits beneath it at natural
  height, and the palette keeps at least 160px. Below 1100px the sidebar wraps
  under the map and keeps its stacked flow. Rejected: keeping the 45% cap on
  inspection, because it cut off Repair/Demolish on a selected wall.

## 2026-12-19 — Starting settlement: one free House and Farm, placed from a seed

The user's plan (sent twice; the second revision's ranges and balance check
win), accepted with amendments. Rules: SPEC §16.23.

- *What a New game gets.* One complete House and one complete Farm beside the
  keep, at full HP, with crops planted. Salvage, food, civilians and archers
  are unchanged. Nothing is walled in.
- *A separate settlement seed.* Every Zombie Siege campaign used the fixed
  `CONFIG.seed`, so "use the map seed" alone would have given every game the
  same layout. The title screen's New now draws a fresh `settlementSeed`. The
  siege seed stays fixed, and placement uses its own salted generator, so
  encounters and battle randomness are exactly what they were. The same
  settlement seed always gives the same layout. Rejected: randomising the
  game seed, which would also change every siege's entries.
- *Opt-in at creation.* `createZombieState(seed, {settlementSeed})` places the
  settlement only when given a seed. Test fixtures, the e2e harness, the debug
  sandbox and loaded saves keep the bare field, so the 470 existing mechanics
  tests stay untouched and no save can gain buildings. Rejected: on by
  default, which broke 39 fixtures that build next to the keep.
- *Ranges: House 3–6, Farm 5–9 empty tiles from the keep's outer edge.* They
  are in config (`economy.startingSettlement`). The distance is drawn evenly
  first, then a site at that distance; outer rings hold about 1.5× the sites,
  and drawing sites directly would favour the outer edge. The buildings keep
  2 clear tiles between them. Every candidate also needs a one-tile ring of
  open ground, which keeps it off rocks, forests, entries, the door and the
  edge, and leaves room for a wall. The ordinary placement rules apply, and
  both buildings must be reachable on foot (`buildingAccess`). An empty range
  widens by 2 up to 24. A building that still has no site is left out.
- *Balance check.* A rectangular wall ring with one tile of clearance around
  the keep, House and Farm, plus a gate, costs 490–950 salvage (median 650)
  out of 1500. That leaves 550–1010 for other defences. Walling the keep alone
  costs 270–430. The first plan's 4–8/6–12 ranges reached 1090 (410 left).
  The revised ranges were kept as given, with no economy changes.
- *No free refund.* Starting pieces carry `invest: [{prep:0, salvage:0}]`, so
  demolition refunds nothing. Their `cost` is the normal quarter price, so
  repairs and rebuilding cost what they would for a bought building.
- *Workers stay the player's choice.* All civilians start idle. The Farm
  yields once the player staffs it in Economy, like any farm.
- *Opening camera.* Settlement buildings are framed from up to 24 tiles
  away, instead of 10, so a Farm 9 tiles out is visible on the first screen.

## 2026-12-19 — Economy, construction and deployment overhaul (Zombie Siege)

The user's 13-section plan, accepted with amendments (frozen design kept in
`.ai/overhaul-design.md` during the work; rules in SPEC §16.18–16.20, §16.23).
Goal: the game handles routine administration; the player keeps the decisions
about what to build, protect and where soldiers fight.

- *Automatic farm staffing (reverses "Workers stay the player's choice",
  2026-12-19 Starting settlement, at the user's request).* In preparation,
  every change that reaches `assignHomes` first runs `autoAssignWorkers`:
  workers of farms that are not standing go idle, a farm above its target
  sheds its highest-id extras, then idle civilians (by id) fill standing farms
  in supply order (best access factor, then shortest walk, then building id).
  A worker is never moved between two standing farms. Event-driven, never per
  frame; no new civilians, no yield change. Rejected: rebalancing all workers
  every time (it steals workers and makes manual choices pointless).
- *Manual overrides as per-farm targets.* `zombie.farmTargets` maps a farm to
  0–1 workers; a missing key means automatic (full). The farm inspector's −/+
  sets it; raising it back to 2 deletes it. Targets survive destruction and
  restoration and are removed with the farm. Saves carry the field; older
  saves load with `{}`, so their empty places fill. Rejected: inferring
  overrides from understaffed farms in old saves (old players never had
  automatic staffing, so a gap there meant "never got round to it").
- *Repair is the one restoration tool; Replant is gone.* A farm is one
  building priced with the old replant rule (`replantCost` × missing crop);
  a healthy farm is refused. It goes through construction history (undo/redo)
  and writes a repair record. That closes a real exploit: replanting a
  destroyed farm (10) and demolishing it used to refund up to 30–40.
  `api.replant` remains as an alias. The hover names the action ("Replant
  Farm · 6 salvage", "Rebuild Gate", "Restore Scuttle Connector") from
  `api.repairQuote`. Repair All includes farms at the settlement tier.
- *Tabs: Defenses · Economy · Garrison.* Economy holds Recruit Civilian (was
  "Take in survivor"), House/Farm/Granary and compact employment and food
  lines; per-farm steppers moved to the farm inspector. The Keep opens Economy
  in preparation (Garrison in battle). Contextual inspectors sit above the
  tab's list, capped at 180 px. The tab content is one scroller and the
  palette inside it takes its natural height, so the build-first "palette
  fills the column" layout is kept.
- *Pinned management toolbar.* Undo · Redo on one row; Repair · Repair All ·
  Demolish on the next, Demolish set apart in danger colours. Present on all
  tabs in preparation, hidden in battle. Repair and Demolish no longer change
  tab. Undo/Redo keep their visible step label (979a14b); long labels
  ellipsize. Repair All's short state reads "Repair Affordable" (never a silent
  partial repair); its category chips live in a collapsed "Repair All
  options", whose open state belongs to the interface so re-renders cannot
  close it.
- *Click hierarchy.* Construction tool → Repair/Demolish → pending command
  pick → selected soldiers or reserves → inspection. With soldiers selected,
  every tile, including all four tiles of a house roof, is a destination;
  only another soldier is selectable. This fixes posting on house roofs (the
  click used to open the house inspector and drop the selection). Kept: in
  battle, gates, connectors, drawbridges and charges stay clickable controls
  even with soldiers selected. A failed order keeps the selection.
- *No Soldier Post tool.* Posting is what a click does while soldiers are
  selected in preparation. A drag that starts on a raised walkway (wall top,
  keep roof, house roof, bridge deck) or on a selected soldier posts along the
  line; a drag from the ground is a box selection. Rejected: any drag posting
  (it would remove box-selection while soldiers are selected).
- *Recruitment.* Every recruit button shows salvage (omitted when 0), food and
  "1 housing" on a second line from `api.recruitQuote`, and the reason when
  disabled (Not enough salvage / food, Housing full, Unlocks at Siege N).
  Locked kinds are shown disabled instead of hidden. A new soldier joins the
  current reserve selection, so repeated recruiting forms one group to deploy.
- *Implementation.* Simulation and interface slices by Codex via the router;
  Claude reviewed, added recruit-refusal tests, and fixed the toolbar's
  stale-under-focus rendering, the Repair All options closing on re-render,
  the palette height regression and the toolbar/recruit layout.

## 2026-12-20 — Elevated walkways (Zombie Siege)

The user's 11-section "Elevated Walkways and Resource Access" plan, accepted
with amendments. Rules: SPEC §16.24. Principle kept: walls stop the flood,
walkways let the settlement function above it.

- *A new piece, not a longer bridge.* `walkway`: one tile, one piece, line
  dragged like a wall on open buildable ground, 6 salvage (60% of a wall),
  90 HP, deck height 2, unlocked at Siege 3. It reuses the graph's existing
  thin-deck behaviour (bridges): no ground block, not tall, arrows and sight
  pass beneath, deaths on it fall beneath, no corpse ramps against it.
  Rejected: stretching the Flying Bridge tool. Bridges need two anchors, a
  6-tile limit and whole-span collapse. Unanchored trestles would have
  changed every one of those rules and broken bridge saves.
- *Access comes from what it touches.* Same-level rule: a walkway joins any
  adjacent height-2 deck (wall, stairs, gate, connector, house roof). It
  joins the keep roof through the timed keep-join edge, like a wall, but has
  no scramble-down: it has no solid face. There are no walkway stairs. Players
  reach a walkway from a wall stair. Walkways never anchor bridges.
- *Pillars every other tile.* A tile is a pillar when (x+y) is even, or when
  at placement it has no orthogonal support (a pillar walkway or a solid
  deck-carrying piece). The flag is stored (`pillar`) and derived for pieces
  without it. Pillars do not block the ground: no tile under a walkway is a
  barrier, so the flow field and crowd sim are untouched. When a pillar or a
  supporting wall is lost, each adjacent non-pillar tile left with no support
  collapses too (one step, no cascade).
- *How the flood fights it.* Ground zombies do not stop, re-route or target
  walkways. Each living zombie on the ground beneath a walkway tile wears it
  (`walkwayWear`: shambler 0.5, runner 0.25, brute 4 HP/s), but only while a
  living soldier stands on that tile or an orthogonally adjacent tile of the
  same deck. An empty walkway over the horde is safe; a manned one over the
  main approach comes down. That is the "less protection than a wall"
  trade-off: masonry loses 0.12 HP/s per shambler. Collapse drops units 10 HP
  onto the ground, the same as a bridge. Walkways burn (timber) and take
  bridge charge resistance (1.3). Stairs and wall ramps remain the zombies'
  way up, so access points are where a walkway network must be held.
- *Rubble.* No rubble system exists. `foundationTiles(piece)` returns a
  walkway's tile only when it is a pillar, and a solid piece's whole
  footprint. Construction does not use it yet. No placeholder economy.
- *Deferred (not in the game).* Resource sites (gas stations, depots,
  warehouses), roads, and danger-aware civilian logistics. Civilians stay on
  ground routes. Their access tiers are by distance, not danger, so an
  elevated route would change nothing until those systems exist.
- *Saves.* No format change (v7). `pillar` is optional, old saves load
  unchanged.

## 2026-12-20 — Walkway stairs, corpse ramps onto walkways, walkway connectors (Zombie Siege)

The user gave three plans in one session: walkway stairs and elevated network
connections, corpse-ramp access to walkways, and walkway compatibility with
every connector. Claude reviewed them, accepted most, and amended or rejected
the parts below. Rules: SPEC §16.25–16.27. Implemented by Claude directly; the
router found no other worker ready (Codex in a usage-limit window).

**Walkway stairs (accepted, modified).**
- *Conversion, not a new piece on open ground.* The Stairs tool converts an
  intact walkway tile into a solid timber walkway stair, the same way it
  converts walls. One placement rule set, one tool, and the existing
  rotate/unstair/preview/access code applies unchanged. *Rejected:* a
  free-standing stair placed on open ground beside a walkway. It needs a second
  set of placement rules, and extending the walkway one tile and converting
  that tile does the same job.
- *Solid in its own tile.* A stair is a footprint you cannot walk under, so it
  blocks its tile, stops sight lines and supports neighbouring spans like a
  wall stair. Ground obstruction stays limited to that one tile.
- *Opens onto uncovered ground only.* A timber stair facing along its walkway
  would start under the next deck. `stairEntry` refuses ground covered by a
  deck for walkway stairs only, so wall stairs keep their old behaviour.
- *No new unlock.* Stairs are Siege 1 and walkways Siege 3, so walkway stairs
  arrive with walkways; the sandbox's All Unlocks covers Siege 1.
- *Already worked, now tested, no new code:* walkway↔wall and walkway↔house
  roof at one level, walkway↔keep roof by keep-join, wall→high wall and
  walkway→high wall by a high stair facing the lower deck.
- *Rejected:* walkway to a higher walkway (walkways exist only at height 2),
  and elevated civilian routing (civilians keep ground routes; elevated
  logistics stay deferred, per the 2026-12-20 walkway entry).

**Corpse ramps onto walkways (accepted).** The heap on a walkway's own ground
tile ramps onto its deck at the wall threshold for that height (14). That is
the walkway's second, independent threat next to support wear: an empty
walkway over the main approach is no longer permanently safe once bodies pile
under it. No new timer, damage modifier or corpse rule. Deaths already land
beneath walkways and open-ground heaps already cap near the threshold before
spilling, so ramps form only where fighting is heavy. Spans (bridges,
drawbridges) still never ramp. *Rejected:* letting heaps beside a walkway
ramp onto it. Only the heap beneath it does, the analogue of a heap against a
wall face, which keeps one heap tile per deck tile.

**Walkway connectors (accepted, scoped).** *Superseded:* the 2026-12-20
"walkways never anchor bridges" rule. Any intact non-span deck is now an
anchor. Spans keep every existing limit, and collapse now settles repeatedly
so a span on a walkway falls with it. The scuttle-connector tool converts a
walkway tile into an ordinary standard connector: its detonation seals the
ground with rubble, as every connector does. *Rejected:* a timber
"walkway connector" variant that leaves the ground open (a new piece type for
little gain), and the keep roof as a span anchor (the keep is not a
structure, and walkways already reach the roof by keep-join).

**Known pre-existing issue, not changed:** with the Stairs tool, the access
chip and the build-cost chip draw on top of each other beside the cursor. It
happens for wall stairs too.

## 2026-12-20 — Wasteland reclamation and economy overhaul (Zombie Siege, frozen design)

The user's 12-section plan ("Canyon Keep — Wasteland Reclamation and Economy
Overhaul"), accepted with the amendments below. Rules go to SPEC §16.28–16.31.
Implemented in routed slices: terrain, then civilian work and salvage sites,
then fog, then interface, then balance.

**Accepted as written:** rubble as persistent, traversable terrain that slows
both factions; a generous cleared starting area; the construction table (walls,
high walls, gates, farms, houses and granaries need cleared ground; walkways
and their pillars stand on rubble; spans cross it); designated clearance by
tile, line and rectangle; no automatic clearance; finite salvage per rubble
tile; dedicated salvage sites; no zombie salvage; farms 4×4 with unchanged
yield and worker capacity; walkways from Siege 1; three-state fog of war
that never changes the simulation; debug tools; no new resource types.

### Amendment 1: civilian work happens in sim time, during the siege and in an aftermath shift
Preparation is paused and construction is instant. The 2026-12-16 decision
removed labour from preparation on purpose: it made building a queue to manage.
So clearance and salvage work never tick during preparation. In preparation the
player only *designates* work and sets crew sizes.
- **During the siege**, clearance and salvage workers go to their jobs instead
  of sheltering. They walk the friendly graph (ground and decks, so walkways
  and walkway stairs carry them over rubble and the horde). They work, and
  retreat home along the existing evacuation path when threatened. Sheltered
  workers come back out when their job has been safe for `resumeSeconds`.
  This is where "workers retreat when threatened", "dangerous sites stop" and
  "walkways carry civilians" take effect.
- **The aftermath shift.** After a victory, before harvest, Continue runs the
  same work step headlessly for `aftermathSeconds` with no zombies. Workers
  walk their real routes, so distance costs output. It is deterministic,
  reuses one code path, and makes the reward reliable rather than luck of the
  spawn timing. Results report what the siege and the shift produced. A
  defeat retry restores the snapshot, so the siege's work is lost with it.
- *Rejected:* a ticking preparation clock (reverses the instant-construction
  decision and changes the game's pace); instant clearance in preparation
  (the plan asks for labour, travel and danger).

### Amendment 2: rubble changes zombie routing cost
Rubble is a speed factor (`rubbleSpeed`, ~0.65) for every ground unit. The
same factor weights the hostile route field (step cost 1/`rubbleSpeed`). The
horde therefore *prefers* cleared ground: a road the player clears to a
salvage site is also a road for zombies. That trade-off is the point of
"preserve rubble to slow zombies". Fog never touches any of this.

### Amendment 3: scope details the plan left open
- **Other pieces on rubble.** Blocked: pallet barricade (`halfwall`), trench
  (`ditch`), wall stairs, high stairs, connectors, and every gate. Allowed:
  walkway, walkway stairs (part of the walkway system, timber on posts),
  charges, and span tiles (bridges and drawbridges, which already only need
  anchors).
- **Walkway → steel wall.** The Steel Wall tool on a walkway tile converts it
  in place, priced like other conversions (difference in price). It is
  refused with "Clear the rubble beneath first" while any tile from
  `foundationTiles` (the walkway's own tile) is rubble. A walkway converted
  this way keeps its id and investment ledger as other conversions do.
- **Salvage sites** occupy 3×3 tiles, look like scrapyards, depots, ruined
  factories or warehouses (variant is cosmetic), count as rubble for movement
  and construction, and can never be cleared. Walkways may cross them. Each
  has `slots` workers (4) and a finite but large `reserve`. The near site
  holds less than the far ones, so expansion pays. Workers gather on the
  site, carry a `load`, and deliver it to a drop-off point. A site is
  *unsafe* while a ground zombie is within `dangerRadius` of it, and
  *unreachable* with no friendly route from home. Both statuses stop work.
- **Drop-off points** are a list (today only the keep: its door ground tile or
  its roof). That keeps future separate settlements possible. Carried salvage
  is lost if its carrier dies. Whatever living carriers still hold at
  Continue is delivered.
- **Rubble salvage** (`rubbleSalvage`, 2 per tile) is earned once, when the
  tile's clearance completes. It is carried like site salvage.
- **Crews.** Farms keep priority and their existing per-farm targets. Then a
  single clearance crew target (`z.clearCrew`, default 2) works designated
  tiles nearest first. Then per-site worker targets (`site.target`). The
  starting site defaults to 2, newly discovered sites to 0. Idle beyond that.
  Six starting civilians fill farm 2, crew 2 and site 2.
- **Corpse recovery** still clears corpses at Continue but pays nothing. The
  victory reward (300) stays: surviving a siege is not killing zombies, and
  without it the economy collapses before sites are established. Balance
  stage tunes it.
- **Starting area** is a ragged disc about 12 tiles from the keep centre
  (deterministic edge noise), plus a 2-tile clear margin at every entry.
  Rubble covers the rest, apart from rocks, forest and scattered deterministic
  clear patches (~10%). Rubble is generated only when a terrain seed is given
  (new campaigns, same rule as the starting settlement). The bare
  `createZombieState()` used by mechanics tests stays rubble-free.
- **Old saves** (v7 and earlier) gain rubble generated from their seed. The
  starting disc and every tile within one of an existing structure are cleared,
  so nothing already built becomes illegal. Existing 2×2 farms stay valid with
  their footprint. New farms are 4×4.
- **Farms.** 4×4, 16 crop tiles, price 40, yield formula unchanged (mean crop),
  2 workers. The starting farm range moves outward to fit.
- **Fog.** Grid states 0 unexplored, 1 explored, 2 visible. Explored is saved.
  Visible is derived and recomputed every 0.25 s by stamping source circles
  (keep 14, civilian 3, ground soldier 8, sniper 12, +3 on any deck), with no
  per-frame full-map pass. Unexplored tiles show terrain and rubble darkened,
  with no sites. Explored-not-visible tiles are muted. Zombies, their health
  bars, selection, burning and impact effects, and corpse heaps outside
  visible tiles are not drawn. Heaps keep their last-seen size. Zone zombie counts
  show visible zombies only. Alarms and conditional orders still fire on
  the true simulation: they are sensors the player built, and fog must not
  change the simulation. The feed names the alarm, not a position. Watchtowers
  do not exist, so they are not added. No camera restriction.
- **Rendering performance.** Rubble and terrain go into a cached layer that
  is rebuilt only when rubble changes. Fog is a map-sized (64×64) offscreen
  canvas drawn scaled with smoothing (soft edges, one draw call).
- *Rejected / deferred:* roads, site variants with different rules, a salvage
  depot building, farm hazards, map expansion and second settlements (the
  data model allows them), and watchtowers.

### Slice A implementation notes

- Starting-disc noise combines a seeded angular lobe with tile jitter, retaining
  the 12-tile radius and ±1.5 bound while leaving contiguous farm sites.
- Original v7 campaigns did not persist the settlement seed. Their free starting
  buildings identify them for migration using the saved encounter seed; bare
  layouts without a settlement seed remain rubble-free.
- The 4×4 starting farm uses a 6–7-tile keep gap; its per-tile investment and
  repair accounting divide the unchanged whole-farm price by its footprint.
  Legacy 2×2 farm footprints remain intact.
- Debug rectangle clearance accepts either corner order and clips to the map.
  Terrain mutations themselves never credit salvage. The previously absent
  sandbox add-salvage helper also preserves the finite purse while unlimited
  salvage is enabled.

### Slice B implementation notes

- `work.js` owns designations, crew targets, cached work routes, physical work,
  delivery and the shared siege/aftermath step. Preparation never advances it.
- Designation previews return numeric tile indices. Lines follow the existing
  horizontal-then-vertical construction rule; workers clear from the target or
  a cardinal neighbour. Site workers reserve distinct ground spots inside the
  footprint or on its cardinal perimeter.
- Sites use numeric ids in a separate local namespace from building and unit
  ids. Seeded annulus placement includes a one-tile feature, structure and
  site margin; site footprints stay rubble even after reserves run out.
- Drop-offs are an explicit graph-node list, defaulting to the keep's ground
  door and roof nodes. Work travel reuses the friendly graph and `route()`;
  it does not assume workers are near the original keep.
- Continue delivers surviving siege loads, runs the shift from home, delivers
  final living loads, then harvests. `aftermathWorked` is a siege-index guard
  separate from `harvested`. Result totals include both phases and identify the
  aftermath contribution separately.
- Save format remains v8 with validated optional work fields. Missing fields
  default to empty designations, clearance crew 2 and deterministic sites for
  seeded campaigns; adding sites to a v8 save preserves its existing terrain.
  Civilian job/site ids persist; transient work positions and loads do not.
- Loading retains saved work allocations, including legacy idle jobs; crew
  targets fill vacancies at the next normal assignment event. Rubble mutations
  refresh only incoming ground-edge weights on the existing friendly/hostile
  graph topology, with a new graph revision and invalidated search caches.
  This keeps a 60-second, 12-worker, 100-designation shift below 100 ms.
- This slice implements simulation and debug APIs only. Fog discovery and the
  player-facing interface remain later slices of the frozen plan.

### Slice C implementation notes

- Fog is a read model, separate from the true simulation used by movement,
  combat, alarms and conditional orders. Visibility stamps source circles at
  tile centres without occlusion; source tile and radius changes determine when
  a scheduled evaluation must restamp. Preparation source changes and loading
  refresh immediately.
- Explored tiles and discovered sites persist; current visibility is derived.
  Save v8 adds an optional compact explored string. Heap memory is refreshed
  on each evaluation even when source stamps are unchanged, and is derived
  again on load when preparation has no corpses.
  Legacy saves without fog explore the keep circle and a two-tile margin
  around existing structures. Visible corpse mass is remembered when vision
  leaves a tile. The fog-off debug override does not alter explored memory or
  persist discovery; explicit map reveal does both.
- This slice supplies simulation, query and debug support and visible-only
  zombie counts; fog rendering remains for the interface slice.

### Slice D implementation notes

- Presentation consumes the existing terrain, work and fog APIs without changing
  simulation rules. Rubble uses four low, muted variants in a cached terrain
  layer; discovered salvage landmarks refresh that cache. A separate map-sized
  fog canvas rebuilds on fog revision and draws once per frame with smoothing.
- Economy adds Clear Rubble [Q] and Cancel Clearance [Shift+Q]. Click, line
  drag and Shift rectangle gestures use `previewClearance`; Alt/right-drag
  cancels clearance. Hatched designations include per-tile progress, and crew
  and discovered-site controls reuse existing inspector and stepper patterns.
- Construction previews retain the simulation's refusal text and tile validity,
  including rubble foundations and walkway-to-steel-wall conversion pricing.
  Farm art scales to the actual footprint, including saved 2×2 farms.
- Civilian work figures show travel, tools, loads and retreat on ground and
  decks. Site badges report workers, reserve and work status. Readiness warns
  about zero clearance crews and unreachable staffed sites; worker retreat and
  resumption feedback is rate-limited.
- Results report delivered salvage, cleared rubble, victory reward and total
  earnings; remains clearance carries no income row. They explain the shift
  runs on Continue, with returned aftermath totals shown in the next preparation.
- Enemy art, effects, picking, targeting lines, live counts and indicators use
  visibility queries; hidden heaps use remembered mass. Announced entries stay
  visible as briefing information. Debug exposes fog/reveal controls, instant
  designated clearance, salvage/civilian additions, hovered terrain and workers.
- Functional coverage adds clearance gestures, crew targets, rubble refusal,
  rendered fog toggle and hidden-enemy DOM checks. A dedicated visual spec
  captures settlement/site art, active designations, fog boundaries and a 4×4
  farm at 1366×768. Browser captures and performance measurements are separate
  acceptance work; this order validates with `npm run test:zombie` only.

### Interface completion and balance (controller, 2026-12-20)
Codex ran out of usage partway through the interface slice. Claude finished it:
- **Entry arrows stay briefing information.** An entry keeps its arrow while
  spawns remain or its zombies live, visible or not. It names an announced
  entry, not a position, so fog does not hide it (the partial work had hidden
  arrows for unseen zombies, which also hid future spawns).
- **Alerts.** Ramp and horde alerts use visible zombies and visible tiles only
  (a heap growing out of sight is enemy activity). Alert unit tests run with
  full vision. A new test proves a hidden heap stays silent.
- **Line drags keep their price chip.** A partly blocked drag shows its cost and
  appends the rubble reason. Only a drag with no buildable tile shows the
  reason alone.
- **The aftermath report** joins the siege unlock toast, and is omitted when
  the shift produced nothing.
- **Art.** Rubble is a dusty broken-ground base with tone variation, a shadowed
  lip against cleared ground, and debris on two thirds of tiles. Bare tiles
  break up the tiling, and debris colours sit above the base. Fog: explored
  areas are a dark cool veil (alpha 120) and unexplored a deeper one (172), so
  remembered ground reads dimmer than live vision. Terrain stays legible
  beneath both.
- The Siege 1 unlock "Corpse Recovery" is now "Corpse Clearance" (no income).

**Balance (headless probe, seeds 1/7/42/99/1234).** At 60 s, load 10 and
1.5 s per salvage, an aftermath shift paid only 40–57 salvage, 20 of it from
rubble. Two near-site workers managed about one trip each, because the
14-tile walk through rubble takes ~17 s each way. Changed to a 120 s shift,
load 15, 1 s per salvage: 88–122 per shift with the default crews (farm 2,
site 2, clearance 2), a 4×4 clearance block done in one shift. Siege-time
work adds more (seed 1 Siege 1: +452 net with the 300 victory reward, no
civilians lost). The near site (400) lasts about 4–6 sieges at 2–4 workers,
which pushes expansion. No softlock: the victory reward always pays and a
defeat is retried. The headless shift steps at 1/15 s (identical yields to
1/60 s); the 12-worker, 100-tile worst case runs in ~76 ms.

**Hardware target (user, 2026-12-20).** Canyon Keep targets higher-end desktop
machines, not Chromebooks. 1366×768 remains a layout and readability check
only; no Chromebook performance budget applies to this game.

## 2026-12-20 — Active preparation, civilian control, exploration and elevated salvage buildings

The user's 15-section plan, accepted with the amendments below and
implemented by Claude directly at the user's request. Spec: SPEC §16.31–16.32.

**Accepted as written.** A 120 s running preparation that starts the siege at
zero (early start kept); automatic tactical pausing with independent reasons
and a manual pause that outranks them; physical deployment along the friendly
graph; fog that grows only in running simulation; selectable civilians with
manual orders; rectangle clearance; rubble worth 5 bodies under corpse ramps
(9/14 standard, 17/22 high); elevated salvage buildings; save v9 with
migration; the debug tools; no economy compensation.

**Amendments and choices.**
- **What pauses.** Any build/demolish/repair/clearance tool, any soldier,
  reserve, civilian, structure or site selection, pending orders, the menu,
  confirmation dialogs, and the Economy and Garrison tabs while expanded. The
  Build tab with no tool does not pause, so a player can watch the settlement
  run. Rejected: pausing on hover or on any side panel (preparation would
  almost never run).
- **Blocked route at zero.** The countdown holds the whole simulation and says
  why, instead of starting a siege the player cannot win or silently ignoring
  the timer.
- **Speed in preparation** is 1×/2×/4× like battle; speed 0 is not used, so
  Pause has one meaning (the manual reason).
- **Loads never reveal fog.** A loaded save restores explored memory exactly
  and waits for the next running evaluation. Rejected: recomputing on load,
  which let an order plus save/load reveal ground.
- **Salvage buildings are free, repairable, not demolishable.** They are the
  site, not player property: no ledger, a refund would mint salvage, and
  demolition would erase a work site. Repair uses their tile cost. A
  collapsed building stays a work site and depletion never removes it.
- **Office joins the variant pool** (scrapyard, depot, factory, warehouse,
  office). Existing campaigns keep their sites; new campaigns roll new ones.
- **Manual civilian orders pin the job.** Clear and Gather set the civilian's
  job and pin it; Move and Shelter leave the job idle and pinned; automatic
  staffing works around pinned civilians; Resume auto releases them.
  Rejected: a separate order layer over the job, which made crew counts lie.
- **Carried loads persist** as `carry` in saves; redirecting delivers first.
- **Civilians keep a visible body in preparation**, standing in their field or
  outside their shelter when idle, so they can be selected; the old
  presentation-only commute remains only before the first tick.
- **Clearance gesture.** Plain drag is now a rectangle and Shift+drag a line
  (was the reverse); rectangles are the common case for clearing ground.
- **Test fixtures** use `setInstantDeployment` to keep 500+ mechanics tests on
  instant posts; physical deployment has its own tests. The game never sets
  it.

**Balance implications (not compensated, per the plan).** Preparation is
now up to 120 s more civilian work per siege, while time runs: clearance and
site salvage during preparation add income on top of the siege and
aftermath. Players who pause a lot earn the same as before; players who let
time run earn more. Rubble-assisted ramps make fighting next to uncleared
ground riskier (9 bodies instead of 14). Salvage-building roofs are free
elevated positions near sites, which strengthens forward defence.
Headless probe (seeds 1/7/42/99/1234, default crews, never paused): a full
preparation adds 60–90 salvage from the near site, about 20–30% on top of
the 300 victory reward; clearance adds 2 per tile designated.

**Known limitations.** Farm yield ignores time a farmer spends on manual
orders (harvest stays abstract). A v8 save whose site footprint was built
over keeps an open yard there. Civilians respawn at home after a load (their
order, job and carried load persist). Clear orders in battle need an existing
designation. Soldiers who were walking when saved replan from where they
stood.

## 2026-12-20 — Preparation gates and the manual-only preparation pause

User plan (gate fix + simplified countdown), accepted with amendments.
SPEC §16.33.

- **Bug:** `tickGates` still had the pre-active-preparation rule that held
  automatic gates shut and cancelled opening animations every preparation
  tick, so a civilian (or walking soldier) asking a gate to open waited
  forever. Preparation now uses battle gate timing. Already in place and kept:
  civilians and soldiers both request openings, the approach window keeps the
  gate open for slow walkers, Locked gates are excluded from friendly routing.
- **Amendment — instant mode commands in preparation.** Choosing Locked or
  Automatic on an empty open gate during preparation still closes it at once
  (not over 0.8 s). It is a planning command; with the animation, a paused
  player would see a half-closed gate and access readouts saying "connected".
- **Addition — timed steps survive revisions.** Every gate toggle bumps the
  structure revision and every civilian replans; a civilian on a stair/ditch
  step used to restart it, which heavy gate traffic could repeat
  indefinitely. The step's progress is kept when the new route takes it.
- **Pause:** context-sensitive pausing (construction, orders, selection,
  side tabs, inspection) removed; the countdown runs unless the player
  presses Pause/Resume (already beside the countdown, key P).
- **Amendment — blocking overlays still hold the clock.** The system menu
  (Esc: settings, save, quit) and modal confirmations (reserve dialog at Start
  Siege, dismiss/convert) still pause. They are not gameplay panels: the
  player cannot act while they are open, and battle already pauses for the
  menu. Rejected: letting the countdown run behind a modal, which can start
  the siege under the Start Siege dialog. Closing either never resumes a
  manual pause.
- Rejected: a separate gate-traffic reservation system; the existing
  approach-window counting already handles both directions and queues.

## 2026-12-21 — Finish preparation before Start Siege

Start Siege runs the remaining real preparation ticks in frame-sized chunks,
ignoring pause and speed, then uses the normal countdown's siege start. This
preserves movement, work, gates and carried loads exactly as elapsed preparation
would, while keeping the interface responsive and reporting existing work totals.
Rejected: an estimated reward formula, which would bypass routes, obstacles,
capacity and other simulation state.

## 2026-12-21 — Mandatory civilian siege evacuation

Every civilian seeks shelter for the whole siege and resumes work after victory.
Siege is a defensive phase. Keeping crews working with danger retreats and
compensating economy changes were rejected. The expected income drop is
intentional and should be judged by playtest.

## 2026-12-21 — Standalone stairs to salvage roofs

Allow full-price standard and high stairs on rubble or cleared ground directly
against matching salvage roofs, with a walkable ground entrance opposite the
roof. Roofs deep in rubble previously required clearance or walkway chains;
high roofs had no standalone approach. Rubble remains beneath the stair and
clearance cannot remove it. Rejected simply deleting stair names from the
rubble restriction list: stairs were conversions, so that alone adds no new
placement. A general rubble exemption would also loosen unrelated foundations.

## 2026-12-21 — Military progression, keep upgrades, condition, human scent and fertile land

User's 18-section plan ("Military Progression, Economic Expansion and Zombie
Scent System"), reviewed by Claude and accepted with the amendments below.
All numbers are configurable defaults in `src/config.js`
(`CONFIG.zombie.keepLevels`, `.scent`, `.investigation`, `.fertile`,
`.condition`). Not yet playtested.

**Agreed rules, as amended**

- **Eras are siege bands, not a new system.** The game has no eras; Siege N
  is the progression clock. Keep level L unlocks at Siege 1/3/5/7/9 (era =
  ceil(siege/2), capped at 5; endless stays at level 5). The UI says
  "Requires Siege 5", never "Era 3". Rejected: a parallel era counter.
- **Military cap:** 12/16/20/24/30 by keep level (not by siege). Every living
  soldier (archers, snipers, flamers, deployed or in reserve) counts. Older
  saves above the cap keep their soldiers; recruitment is refused until under.
- **Housing split.** Soldiers no longer use housing. Civilian housing =
  `keepCivilianHousing` 8 (was a shared 20 with 12 archers inside) + houses +
  legacy housing. Same free headroom at the start (6 of 12 vs 6 of 24−18).
- **Recruitment costs.** Archers cost food only (salvage 60 → 0; food
  10 → 20). Snipers and flamers keep their salvage price as equipment plus
  food. This makes food the military resource and salvage the construction
  resource, as the plan asks. The cap stops abundant food buying an army.
- **Keep upgrades** cost 350 / 600 / 900 / 1300 salvage for L2–L5, in
  preparation only. Structural and door max HP multiply by the plan's table;
  on upgrade current HP rises by the same amount as max HP, so damage stays
  damage (an upgrade never repairs). Footprint, door, roof stair, keep-join
  and roof capacity (6) are unchanged.
- **Keep height is visual only.** L3+ draws a taller keep; the functional
  `keepHeight` (3.5) and every climb, ramp and keep-join rule are unchanged.
  Rejected for now: a real height change, which would alter corpse-ramp
  thresholds to the roof and walkway keep-joins. Documented limitation.
- **Weapon mounts** (L4: 2, L5: 4) are recorded and drawn as empty
  emplacements. Nothing can be mounted yet (no third resource; deferred).
- **Posting capacity is already implemented** and kept: one soldier per
  wall/walkway/stair/salvage-roof tile, keep roof 6, house roof 2. There are
  no towers in Zombie Siege. Movement is never blocked by posts. Only a
  regression test is added.
- **Condition and productivity.** Farms: existing crop (0–1) scales yield.
  Houses: below 50% HP a house gives half housing (rounded down). Salvage
  buildings: gather time scales by 1 / (0.5 + 0.5 × hp/maxHp). Scrapyards
  (no building) lose reserve instead. Existing repair prices restore them.
- **Human scent.** A sparse grid of 2×2-tile cells. Each living civilian
  adds scent where it is, more while working than walking; sheltered
  civilians add to their shelter (keep or house). Soldiers add none (they
  are already combat targets). Cap 100 per cell, exponential decay
  (half-life 150 s of simulation time). Runs in preparation (so the
  fast-forward includes it), the siege and the headless aftermath; frozen
  while paused. Saved, and part of the restart snapshot. Never revealed on
  unexplored tiles.
- **Investigation.** Ground zombies with no live target may divert to the
  strongest scented asset within 10 tiles (farm, house, salvage building or
  scrapyard; never the keep). At most 20% of living zombies investigate at
  once and at most 6 per asset. The destination must be reachable through
  the normal zombie graph (walls and gates respected; no teleporting). A
  zombie spends at most 8 s at the asset and 25 s in total, then marks that
  asset exhausted for itself for the rest of the siege. Each finished
  investigation halves the asset's scent, so a horde cannot camp on a cheap
  farm. Live humans in aggro range always win. Evaluation is staggered (each
  zombie at most once per second) against a cached list of scented assets.
- **Investigative damage** draws from a per-asset, per-siege budget shared by
  every zombie: farm 40% crop, house 25% HP, factory/office/depot/warehouse
  15% HP, scrapyard 10% of its starting reserve. It never takes an asset
  below 10% condition, across any number of sieges, so it can disable but
  never destroy. Ordinary combat damage (breach routes, fire, charges) is
  unchanged and can still destroy.
- **Amendment — occupied houses** are investigated like any other asset
  (budget-capped), not attacked as "living humans". Sheltered civilians are
  hidden; turning every occupied house into a full combat target would gut
  the economy every siege.
- **Fertile land.** Deterministic fertile patches from the map seed, mostly
  beyond the starting clearing. A farm with at least half its tiles on
  fertile ground yields +50%. Shown only on explored tiles.
- **Deferred:** depleted-site reuse (scrap processing, storage), fuel or any
  third resource, keep weaponry, recurring food upkeep, keep height in
  navigation, roads.
- **Report and feedback:** the victory report lists investigative damage per
  asset separately from combat losses; asset inspectors show condition,
  productivity, repair cost and a qualitative scent (Low / Moderate / High /
  Very High); at most one passive warning per kind per siege.

## 2026-12-21 - Condition and scent implementation, Stage B/C

Implemented condition productivity and budget-capped scent investigation;
report UI, scent feedback/warnings and fertile land remain deferred. All
investigation DPS defaults are retained: multiple investigators can reach the
shared budgets during a normal siege, so no DPS tuning was necessary.

Scrapyard `startingReserve` is the original generated reserve, persisted as
the reference for both per-siege budgets and the permanent 10% investigative
floor. A legacy site without that field captures its current reserve at its
first investigation under the new rules. Gathering preserves fractional reserves and
loads so investigation cannot cause a negative reserve on the final pickup.

Scent strictly follows gain, clamp, decay, then drop-below-0.5 ordering. At
the 0.5-second step, a lone worker's deposit decays below 0.5 immediately;
isolated walking and shelter deposits also disappear. This implements the
specified retention rule without silently changing gains or decay. The
fixed-step remainder, grid and budget ledger persist in v11 preparation
saves and matching restart/retry snapshots; older saves begin empty.

## 2026-12-21 - Fertile land and investigation feedback, Stage D

Fertility uses a separately hashed terrain-seed stream and a packed tile grid;
version 12 saves preserve it, while older campaigns and debug sandboxes have
none. Farms qualify by footprint share, and the bonus is applied before yield
rounding. Feedback uses explored terrain and the existing investigation ledger;
passive warnings are limited by siege and kind.

## 2026-12-21 — Continuous gameplay, worker construction, alarm, urban wasteland; ramp oscillation fix

The user's two plans ("Continuous Gameplay, Civilian Construction and Wasteland
Redesign", 24 sections; "Fix Zombie Corpse Ramp Navigation Oscillation", 12
sections), reviewed by Claude and **accepted with the amendments below**. This
deliberately reverses three earlier decisions: preparation/siege/aftermath
phases (2026-12-03 onward), instant construction (2026-12-16) and mandatory
siege evacuation (2026-12-21). All numbers are configurable defaults in
`src/config.js`. Implementation order: R (ramp), A (entrapment), B (continuous
simulation), C (alarm), D (worker construction), E (urban wasteland), F
(integration, UI, docs). Each stage lands with its own tests before the next.

### R — Ramp oscillation (diagnose first)
- Reproduce before fixing; the 2026-12-18 note says an apparent "loop" was once
  a stream of different zombies. Report which it is, and whether rubble mattered.
- If confirmed: a zombie that climbs a ramp *in pursuit* keeps its target
  (pursuit memory) after reaching the top, with acquire < retain hysteresis
  (retain range = acquire range + 3 tiles, abandon on death, unreachability,
  route destroyed, distance > retain, or a much closer target).
- Ramp reversal hysteresis: after completing a ramp transition a zombie may not
  take the reverse edge of the same ramp for `rampReverseCooldown` (default 6 s)
  unless its route has no alternative (stranded) — never permanent one-way.
  N (default 3) same-ramp reversals within 30 s force a fresh target/route
  evaluation. An active climb whose edge is still valid is never restarted by a
  graph revision; an invalidated one resolves to the nearest valid node.
- Ramp thresholds (14/22), rubble +5 contribution, spreading, burning and
  rubble penalties are unchanged. Pursuit memory is runtime-only (not saved).

### R implementation notes

- **Confirmed cause:** ground ramp sensing acquired a soldier within 7 tiles
  (`aggroRange` 4 + `rampAggroBonus` 3), then elevated acquisition dropped that
  same soldier outside 4 tiles. The keep field sent the zombie down the ramp,
  where it reacquired the soldier. This was one zombie cycling, not a stream.
  The headless wall/connected-walkway probe, at standard and high height on
  cleared ground and rubble, recorded 15 up / 15 down transitions and 29
  same-ramp reversals per zombie in 45 seconds (standard id 29; high id 30).
  A stair toward the keep could mask the symptom by carrying the forgetful
  zombie back into acquisition range; the regression places it away from the
  keep so the shortest keep route exposes the reversal.
- **Rubble's role:** it supplies the existing +5 effective heap height, so the
  fixtures need 9/17 bodies on rubble versus 14/22 when cleared. The same
  targeting failure occurs in both. Heap spreading/burning, terrain speed,
  wall/stair/keep access and all existing balance numbers remain unchanged.
- **Pursuit:** a ramp hunter remembers its soldier and the range at acquisition,
  retaining it for 3 more tiles. Death, shelter/unreachability, a destroyed
  route, excessive distance or a reachable target at less than half the current
  distance releases the commitment. The half-distance switch and retain bonus
  are in CONFIG. Replacement targets acquired during a climb also retain their
  proper acquisition range. Valid active edges keep their original timer;
  invalid edges resolve to the nearest surviving endpoint by climb progress,
  or legal ground directly under a vanished deck, preserving existing fall
  damage and avoiding disconnected neighbouring decks or solid wall interiors.
- **Reversal safeguards:** CONFIG supplies the 6-second same-ramp reverse-edge
  cooldown and the 3-reversals/30-second reevaluation rule. A cooldown chooses
  a real alternative prey/keep route with that edge excluded, keeps the detour
  across steps, and immediately permits the reverse edge when no route exists
  without it. It never makes ramps one-way. Three reversals force a fresh
  target/route decision. Chase paths reuse the existing cache; alternative
  keep fields are shared per base-flow identity and directed edge, respecting
  terrain and breach-weight invalidation rather than searching per zombie
  every tick.
- **Evidence and persistence:** the four regression fixtures now reach and
  melee their soldier with zero same-ramp reversals. Pursuit still succeeds
  with the cooldown disabled, independently proving the targeting fix.
  Focused checks cover climb revisions/removal, target abandonment/replacement,
  alternate/only-route descents, actual loop detection and save round-trips.
  Pursuit, reversal history and detour state are non-enumerable runtime data;
  the save format/version is unchanged. Existing navigation diagnostics expose
  current/previous prey, abandon reason, climb, recent transitions and loop
  count without production logging or UI changes.

### A — Entrapment
- Placement (and, after stage D, blueprint completion) checks unit occupancy of
  the footprint. Ground civilians/soldiers on it step to the nearest reachable
  free adjacent ground tile by walking; while none is reachable, the structure
  does not become solid (stage A: placement is refused with a message, since
  construction is still instant). Elevated soldiers on a structure being
  upgraded keep their elevated position. Navigation is recomputed for units
  whose paths crossed the new solid tiles. A civilian whose home is unreachable
  is "Cut off" (status + once-per-cause warning), distinct from being inside
  solid geometry, which must become impossible. Load-time repair: a unit found
  inside solid geometry in a save is moved to the nearest reachable ground tile.

### A implementation notes

Construction previously checked structure overlap but not living occupants;
the post-construction soldier fallback selected ground by straight-line distance,
and civilians had no equivalent protection. Placement and construction history
now preflight affected footprints, refusing zombies or people without a free,
directly reachable adjacent ground tile before charging. Eligible people step
aside immediately; elevated defenders retain supported positions. Navigation
revisions invalidate existing routes. Legacy saves repair occupants within a
solid footprint through an exit of that same footprint. When the footprint has
no exit (e.g. a wall line built over someone, the reported bug), the occupant is
placed on the nearest open ground tile instead (controller amendment: a save must
never become unloadable because of this bug). Shoved ground soldiers' posts move
with them. Shelter failures report
cut-off status and a warning per cause.

### B — Continuous simulation
- Zombie mode has one running phase, `'live'` (plus title and defeat). The
  preparation, siege and victory/aftermath phases are removed for this mode, so
  a leftover `prep`/`siege` check fails visibly in review. Castle Builder and
  Frontier modes keep their own phases and must not change.
- Every activity in plan §3 runs in the one tick: work, farming, salvage,
  clearance, deliveries, construction, recruitment (food + military cap),
  movement, fog, scent. Pause and speed controls stay.
- **Major hordes:** `hordes.first` = 300 s (grace), then the countdown restarts
  `hordes.interval` = 300 s after each horde is defeated; it does not run while
  a horde is active. Horde content = the existing authored encounters by index.
  A horde is defeated when every horde-tagged zombie is dead or neutralised;
  ambient zombies never block it. Defeat applies the existing progression
  rewards and unlocks exactly once, then writes the checkpoint. Siege number
  for keep-level gates = horde number defeated + 1 (unchanged meaning).
- **Ambient threats:** none before 180 s. Wanderers: 1–2 every ~40 s, alive
  cap 4 + 2×hordesDefeated. Roaming groups: every 150–240 s, size
  4 + 2×hordesDefeated (cap 20), never within 60 s before a horde. Spawn only at
  map-edge tiles outside current soldier/civilian vision and ≥ 20 tiles from any
  structure, using the seeded RNG. Ambient zombies follow scent/investigation
  and normal steering; they use the plain shambler type unless the horde index
  is ≥ 4, which allows runners in roaming groups.
- Keep upgrades: allowed when the era requirement is met and the keep took no
  damage in the last 10 s. Repairs stay instant at existing costs, blocked for a
  structure damaged in the last 5 s or with a zombie within 3 tiles.
- Siege results become a non-modal horde report; the economy never pauses.
- **Checkpoint** replaces the restart-from-preparation snapshot: written at
  campaign start and after each horde's rewards; holds the whole state incl.
  RNG, ambient timers, scent, fog, blueprints, alarm. Restart button text names
  it ("Restart from Horde 3 cleared"). Defeat offers that restart.
- Removed: Start Siege, preparation fast-forward, prep countdown, aftermath
  shift, auto evacuation at siege start.

### C — Alarm and self-preservation
- As plan §5–6. The keep is the only refuge (house shelters stay as they are
  now if already implemented; no new shelter building). Alarm sounds once per
  toggle. HUD: alarm state, sheltered / still evacuating / cut off counts.
- Self-preservation hysteresis: retreat when a zombie is within 6 tiles and
  visible; resume only after 8 s with no zombie within 9 tiles of the
  workplace. Carried loads stay carried (no automatic delivery).

### D — Worker construction
- Every new placement, upgrade and conversion becomes a **blueprint**; demolition
  stays instant; repairs stay instant (above). Blueprints are walkable, not
  solid, give no elevation, firing or blocking, and reserve their footprint.
- Cost is deducted at placement. Cancelling refunds cost × (1 − 0.25 × progress),
  which meets the 75% demolition refund at completion. Undo applies only to a
  blueprint with zero progress (full refund). Completed structures demolish at
  75%. The old "100% same preparation" rule disappears with preparation.
- Labour: a **Builders** crew stepper (default 3) in Economy, like Clear Crew.
  Builders work high-priority blueprints first, then oldest first; with no
  blueprints they do their fallback job (rubble clearance). Workers per site =
  min(4, footprint tiles + 1); rate with n workers = n^0.8. Times from plan §7
  (barricade 2, walkway 3, wall 5, high wall 10, gate 12, high gate 18, house 15,
  farm 20 s); others get defaults chosen by the implementer and listed in config.
- A builder within 6 tiles of a zombie retreats (stage C rule). Construction
  emits scent. Completion waits for footprint clearance (stage A rule).
- Statuses: Waiting for builders / Building (n) / Interrupted by danger /
  Waiting for safe access / Waiting for footprint clearance / Complete.

### E — Urban wasteland (new maps only)
- Generation order as plan §9. A per-tile road layer (asphalt, sidewalk,
  intersection, crossing, marking orientation) is saved; rubble sits on top and
  clearing reveals the road surface beneath. Existing saves keep their map and
  get no road layer.
- **Rejected:** a separate 65–85% "obstructed street" speed tier. Movement stays
  binary: rubble 65% (existing), everything else 100%.
- **Wrecks** (cars, buses, vans, trucks, containers) are rubble tiles with a
  wreck attribute. Clearing a wreck tile yields its wreck scrap *instead of*
  the ordinary rubble scrap, never both; it is finite and the wreck disappears.
- Decorative props (signs, lights, hydrants, benches, bins, dead trees, fences)
  are render-only, derived deterministically from seed, tile and road layer,
  have no collision, and vanish with their tile's rubble where they sit on one.
  Static terrain is drawn into cached offscreen chunks, not per frame.

### F — Integration
- Save v13 with migration: v12 preparation → live with the horde countdown set
  to the remaining preparation; v12 siege → live with that horde active;
  v12 victory → live with rewards applied and countdown = interval.
- Docs: SPEC §16.39+ and CURRENT_STATE rewritten for the continuous model.

### Rejected or deferred
- New shelter buildings, recurring food upkeep, a third resource, road speed
  bonuses and walled-district productivity bonuses (plan already excludes them).

### B and C implementation notes (2026-12-21)
- The live tick is `stepZombie`: horde countdown, ambient spawns, combat, work,
  scent, fog and orders all run every tick. `prepTick`, `startSiege`,
  `continue` and `retry` remain only as aliases of `tick`, `callHordeNow`,
  `dismissReport` and `restartFromCheckpoint`.
- The countdown holds at 0 (not negative) while ground readiness blocks a
  horde; the HUD shows "Held" with the reason.
- **Saves are skipped while a horde is active.** A reload resumes from the last
  calm save. Saving mid-horde would need schedule, fire and blast state, which
  is not worth the save size. Rejected: serializing the full battle.
- At horde start and horde defeat: charges re-arm, ammunition resupplies and
  undo history clears. At defeat the harvest is paid, corpses are cleared, keep
  doors rehang, civilians reset to work, the investigation resets and the
  checkpoint is written. Corpses from ambient fights persist between hordes
  (saved sparsely).
- Soldiers' battle orders update their post, so there is no separate
  preparation walk. Posting sets a route that the ordinary soldier tick walks.
- The horde report is a non-modal corner card. Esc or "Close report" dismisses
  it. The defeat card stays modal and offers only "Restart from checkpoint".
- The layout no longer changes during a horde: the canvas stays at the top of
  the theater in every state, so the map does not jump when a horde arrives.
- Alarm: `soundEvacuation` / `allClear`, A key and HUD button, with a siren and
  all-clear chime. While it sounds, civilians cannot be ordered.

### D implementation notes (2026-12-22)
- `src/sim/zombie/blueprints.js`. A placement, upgrade or conversion runs the
  ordinary placement code against a draft state that has copied structures and
  clearance. The added or changed pieces become blueprints, one per structure
  (building, span or single piece), with the salvage paid at once. On
  completion, the pieces join the world (an in-place upgrade keeps its object
  identity and its current damage fraction). Completion waits until stage A
  occupancy lets everyone step aside. If the structure being upgraded is
  demolished first, the blueprint is void and is refunded in full.
- API: `blueprints()`, `setBlueprintPriority(id, high)`, `cancelBlueprint(id)`,
  `setBuilderCrew(n)`, `completeBlueprints()` (sandbox and fixtures).
- Build times: `CONFIG.zombie.construction.buildSeconds`. The plan §7 values
  plus granary 18, stairs 7, high stairs 12, walkway stair 5, connector 10,
  high connector 15, bridge 12, drawbridge 18, charge 5, trench 6, and a
  default of 5. Cancel penalty 0.25.
- Save stays v13. `blueprints` and `builderCrew` are optional and strictly
  validated, and older saves load with no blueprints and the default crew.
- Undo: only blueprint transactions with zero progress can be undone. Repairs
  and demolition keep ordinary before/after undo. The plan did not ask for
  them to change, so Codex's removal of that undo was reverted.
- Instant paths: the debug sandbox, `setInstantDeployment` fixtures and the
  new non-saved `setInstantConstruction` (Playwright helper) place structures
  at once, with ordinary undo. Headless fixtures default to a builder crew of
  0 (`zombieGame({ builders })`) so job-count tests keep their meaning.
- Refunds: every completed structure refunds 75% × its health fraction,
  repairs included. The same-preparation 100% rate and the repair refund are
  gone.
- UI (D2): a Builders row in Economy (crew stepper; one compact row per
  blueprint with status, progress, ETA, Priority and Cancel showing the
  refund). On the map, each blueprint is a dashed footprint (amber when
  stalled, bright when high priority) with a progress bar.

### E implementation notes (2026-12-22)
- `src/sim/zombie/urban.js`. New campaigns (any `settlementSeed`) default to
  `mapStyle: 'urban'`; `createZombieState(..., { mapStyle: 'classic' })` keeps
  the old generator, which is unchanged and byte-identical per seed
  (fingerprints in test/zombie-urban.test.js).
- Street grid: every `urban.streetSpacing` (12) tiles at a seeded offset,
  4 wide: sidewalk, two asphalt lanes, sidewalk. Junctions, plus crosswalks
  where a street meets the other street's sidewalk line. Road codes are
  0 none, 1 sidewalk, 2 east-west lane, 3 north-south lane, 4 junction,
  5/6 crosswalks.
- Rubble: blocks are 80% rubble except seeded open lots (30% of blocks, which
  become farmable ground). Roads carry 7% debris. The keep lobe, door, entry
  margins and map features stay clear, using the same rules as the classic map.
  Salvage sites take their tiles off the street.
- Wrecks lie along straight lanes: car (1 tile, 5 scrap), van (1, 6),
  truck (2, 7), bus (3, 8), container (2, 9). Each tile is a rubble tile
  whose wreck byte packs kind, direction and part. Clearing a tile pays its
  wreck scrap instead of rubble scrap (in labour, the preview yield and debug
  instant clear) and removes the wreck. Movement is unchanged.
- Saves stay v13. `mapStyle`, `roads` (one hex digit per tile) and `wrecks`
  (a sparse list) are strictly validated. A wreck must sit on rubble. Saves
  from before v13 never carry them, and classic saves get none.
- Rendering: roads, wrecks and props are drawn into the existing whole-map
  terrain cache, which is rebuilt only when the rubble revision or the fog
  changes. Per-frame cost is unchanged. Props (street lights, hydrants,
  signs, benches, bins on sidewalks; dead trees and fences on lots) come
  from tile and seed only, and never draw on rubble. Per-chunk caching was
  not needed at 64×64 and is deferred.

## 2026-12-23 — Keep-based technology, worker-built keep upgrades, sealed-keep hordes, buried streets

The user's 26-section plan, accepted with amendments. Implemented by Claude
directly (the user said "do yourself"). Rules: SPEC §16.42–16.44.

### Accepted
- **Hordes against a sealed keep (stage A).** Confirmed cause: `stepHorde()`
  called `groundReadiness()` when the countdown hit 0 and returned early if
  any entry lacked an open ground or gate route. Solid walls counted as
  impassable there, so a walled-in keep held the horde at 0 indefinitely
  while the rest of the simulation ran on. `callHordeNow` refused the same
  way. Fix: the hold is removed. The flow field already crosses walls and
  closed gates at their breach cost, so no navigation change was needed.
  Readiness stays as advice (entry marker "SEALED · HORDE WILL BREACH").
  Spawns now avoid non-walkable entry tiles (widen, then step inward).
  Rejected: a separate "breach target" search; the breach-cost field already
  picks reachable barriers and re-routes as they fall.
- **Technology by keep level (stage B).** The plan's table, with three
  placements decided here: walkway stairs follow walkways (level 1); Fire
  conditions follow flamethrowers (level 4); the Detonate action follows
  charges (level 3). Every ordinary command is level 1. Command slots still
  follow the siege, as the plan asked ("preserve command-slot balancing").
- **Worker-built keep upgrades (stage C)** reuse the blueprint system as a
  `kind: 'keep'` blueprint: same builders, rate, statuses, cancel refund and
  save path. The upgrade starts at priority so it is not starved by wall
  blueprints. The alarm and keep damage pause it. Rejected: a separate
  construction subsystem for the keep.
- **Buried streets (stage D/E)** as `urbanVersion: 2`, new campaigns only.
  Road scrap is kept neutral by paying rubble scrap on only 5% of road rubble.
  Rejected: fractional scrap per tile (loads and payouts are whole numbers).

### Amended or deferred
- **In-place upgrades.** Wall → high wall and gate → high gate already existed
  as blueprint upgrades and are now gated by keep level 2. Standard stairs →
  high stairs and standard connector → high connector are **not** added: the
  piece would stand at height 3 inside a height-2 wall line, and the deck,
  stair-entrance and ramp rules assume a stair or connector matches its wall.
  The supported path is to raise the wall to a high wall, then convert it.
- **Visual height** of the keep stays decorative; functional elevation,
  roof, stair and navigation are unchanged, so no connection revalidation
  was needed. Level 4 adds steel plating and level 5 corner bastions (art only).
- **Surfaces** are derived from the seed, not saved per tile; the plan's
  "original surface type" is `surfaceAt()`. No reclamation mechanic was added
  (plan §17 allowed deferring it).
- **Future industrial progression (§21)**, district simulation, new weapons
  for level 5 and a fuel economy are deferred, as the plan asked.

### Save compatibility
- Saves stay v13. Existing keep levels, soldiers (including specialists above
  the new tier) and structures load unchanged; new rules apply to future
  construction and recruitment. A save at Siege 8 with a level-1 keep loses
  access to high walls and specialists until it upgrades, by design.
- Older urban saves keep their rubble and payouts (no `urbanVersion`) and get
  the new rendering (reclaimed lobe, foundations, props), which changes no
  gameplay state.

## 2026-12-23 — Resource-based keep progression (supersedes the siege gate)

The user's follow-up plan, accepted. Implemented by Claude directly. Rules:
SPEC §16.42 (revised).

- **Keep upgrades need no siege.** The previous level, the scrap, an assigned
  builder crew and the build time are enough. `keepLevels[n].siege` and
  `UNLOCKS[key].siege` are removed. Why: technology should be earned through
  the economy, letting players get ahead of or fall behind the horde.
  Rejected: keeping a softer siege floor (for example "Siege 2 for Level 3"),
  which the user's plan ruled out.
- **Builders are a requirement** (`No builders assigned (Economy tab)` when
  the builder crew is 0), as the plan lists them. Withdrawing builders after
  the start leaves the project waiting, as any blueprint does. The debug
  sandbox and instant fixtures skip the check.
- **Enemy progression** already read only `siegeIndex`; a test now proves
  that horde timing, size and schedule are identical with and without a keep
  upgrade.
- **Notification**: the siege "upgrade available" toast became a once-per-
  siege "upgrade affordable" reminder (campaign start and each beaten horde),
  shown only when the next level is affordable and not under way. Why: the
  earlier playtest question was whether players find the keep upgrade at all.
- **Siege descriptions** (`SIEGE_UNLOCKS[].why`, not shown to players today)
  rewritten to describe threats only, with no technology claims.
- **Test fixtures** keep their siege-N keep levels (2 by Siege 3, 3 by 5, 4 by
  7, 5 by 9) as an explicit fixture convention (`fixtureKeepLevel`), not a
  game rule.
- **Balance not changed**, as asked. Open question: starting salvage is 1 500,
  so a player can buy Levels 2 and 3 (950) at once and field snipers and
  charges in horde 1. Watch this in playtesting; the levers are starting
  salvage or upgrade costs.
- Saves stay v13; no saved field changed meaning (`seenUnlocks` still holds
  the last siege seen).

## 2026-12-23 — Direct civilian control

The user's 19-section plan, accepted with amendments. Implemented by Claude
directly. Rules: SPEC §16.45.

### Accepted
- Click to select, the next click orders by what is under it; Shift-click
  and box selection; group orders that spread over nearby tiles and stop at
  workplace capacity with a list of refusals; Wait here, To shelter, Deliver,
  Resume auto; a small menu only where a click has several sensible actions
  (the keep: shelter, deliver, help build the upgrade); hover glyph and order
  ring; saves.
- **Reuse, not a second system.** The existing manual orders (move, clear,
  salvage, shelter, auto), pinned jobs, danger retreat with its resume delay,
  alarm evacuation, carried loads (`carry`) and save path were already there
  (2026-12-20). New order kinds farm, build and deliver go through the same
  `orderCivilian`; automatic staffing now counts ordered farmers and builders
  toward each workplace's places.
- **Temporary orders remember the job** they interrupted (`order.resume`), so
  Resume auto gives a moved farmer back its farm instead of whatever staffing
  picks. Rejected: keeping the job while moving, which made crew counts lie
  (the reason pinned jobs were chosen on 2026-12-20).

### Amended
- **Controls: left click orders, right click cancels.** The plan suggested
  right-click to order. Zombie Siege uses right-click only to cancel, for
  soldiers and every tool, and soldiers are ordered with the left button; the
  plan allowed resolving the conflict consistently. Left click also matches
  touch (tap to select, tap to order). Clicking a structure while civilians
  are selected is an order, not an inspection: clear the selection first.
- **Repairs are not civilian work.** They are an instant salvage purchase with
  safety rules (recently damaged, zombies near). Making them labour would be a
  second repair mechanic and a balance change, both excluded by the plan.
  Deferred: decide whether repairs should become builder work.
- **Delivery** is to the keep only (the one salvage drop-off); food is not
  carried, so the granary offers nothing.
- **The old pick buttons** (Move here…, Clear rubble…, Gather at site…) left
  the panel: the map click does the same. Their code path remains.
- **Bug fixed on the way:** ordering a farmer to shelter left its job `farm`,
  which the save validator rejects (`shelter` needs `idle`). Shelter now
  always idles the job and remembers it.

### Known limitations
- Group moves try up to six nearby tiles per civilian; a crowd sent into a
  narrow pocket may report "No free place nearby" for some.
- The move preview checks a route for the selection, cached per tile for a
  second; a route that opens or closes within that second shows late.

## 2026-12-24 — Keep garrison defence (automatic fire from the keep)

The user's 16-section plan, accepted with amendments; implemented by Claude
directly (user: "do yourself no codex"). SPEC §16.46.

### Accepted
- Reserve soldiers fire from a limited number of keep firing positions:
  4/6/8/10 for keep levels 1-4, configurable (`CONFIG.zombie.garrison`). Level
  5 was kept (the game has five levels) with a provisional 12.
- One real soldier per position, with that soldier's own weapon, cooldown and
  rounds, through the deployed soldiers' firing code (extracted as
  `fireWeapon`). No damage or accuracy penalty; balance comes from capacity,
  range, line of sight and arcs.
- Capacity follows the completed keep level; a project under way adds none.

### Amended
- **Positions fire only over their own face** (a 180° arc). On a 3×3 keep,
  `shotCheck` alone lets any roof position shoot across the roof in every
  direction, so position would not matter. Rejected: full-circle positions.
- **Flamethrowers do not man positions.** Their cone hurts roof soldiers and
  ignites farms, and a flame needs an open deck. Kinds are configurable.
- **Return to reserve now walks** (renamed *Return to keep* in the panel).
  The old instant return would let a soldier on a far wall jump straight into
  a keep position, defeating the plan's "no teleport" rule. Headless fixtures
  with instant deployment keep the instant return.
- **Garrison defenders cannot be targeted or hurt.** They are inside the
  masonry; the keep and its door stay the vulnerable points. Rejected: letting
  zombies on the roof attack them (no new melee model inside the keep).
- **Positions are on the parapet, not separate roof tiles**, so they do not
  compete with the six manual roof places; a soldier posted on the roof still
  stands and fights there as before.

### Known limitations
- The coverage overlay does not include keep positions.
- Mid-horde garrison fire changes horde balance (an undeployed garrison now
  kills); not playtested, no rebalancing done (plan: do not change zombie
  progression).

## 2026-12-27 — Commander Mode: a first-person 3D perspective on the same campaign

The user's plan asked for a 3D first-person "Commander" view of the Zombie
Siege campaign, switchable with the 2D Tactical view. Accepted with these
frozen decisions (Claude, as design lead):

- **One game, two views.** `src/sim/` is untouched by the feature and stays the
  only gameplay state. The main loop in `src/main.js` is unchanged except for
  which renderer draws: Tactical draws `ZombieRenderer`, Commander draws the 3D
  renderer; never both. `ZombieInterface.update` keeps running in both views
  (autosave, horde notices, alerts, modals). Switching never ticks, resets or
  pauses the simulation and never adds a pause reason.
- **Default view is Tactical, not Commander** (amends the plan). The title card
  gets a remembered "Start in: Tactical / Commander" choice
  (`localStorage canyonKeep.zombie.perspective`), Tactical the first time.
  Why: building, staffing and orders live in Tactical, and a new campaign
  starts with building; the plan's own design goal is "design in 2D, then
  step inside". Commander is offered once WebGL is available.
- **Coordinates.** Three.js x = sim x, z = sim y (tiles; a tile centre is
  x+0.5), y = height in the sim's own height units (`surfaceHeight`,
  `pieceHeight`, `deckHeight`, `CONFIG.zombie.keepHeight`; 1 unit = one tile
  width). Unit feet are `surfaceHeight(graph, unit)`, which already
  interpolates timed climbs, vaults and ditch depth. Pure (no Three.js, no
  DOM) helpers live in `src/render/zombie3d/space.js` so Node tests cover them.
- **Commander.** A camera, not a unit: no health, weapon or targeting. Spawns
  on the keep roof (`keepRoofNodes` + the graph's `deckHeight`) at
  `CONFIG.zombie.commander.eyeHeight` above the roof, facing out over the keep
  door. Walking is clamped to the roof tiles inset from the parapet. Its pose
  is presentation state kept in memory per campaign (not in the save), so save
  data and its compatibility are unchanged; Tab back restores it; K returns to
  the roof spawn. Ground, stairs and walls are not walkable yet (plan stage 5,
  deferred until roof collision is proven).
- **Controls.** Tab toggles the view whenever the campaign is live, no
  menu/modal is open and focus is not in a form field (Shift+Tab keeps native
  focus traversal). Commander: WASD walk, mouse look under pointer lock (click
  the view to capture; the first click only captures), left click
  select/order, right click clears the selection, K roof, P pause and 1/2/4
  speed as in Tactical. Esc while captured is the browser's release; Esc
  uncaptured opens the existing Zombie menu. Tactical's own key map is
  inactive in Commander (WASD would otherwise pan the hidden map). The menu
  gains a mouse sensitivity slider (`canyonKeep.commander.sensitivity`).
- **Layering.** Commander is a full-window layer (`#zombie-commander`: WebGL
  canvas + HUD) above the Tactical app, with `body.commander-mode`. The
  existing `#zombie-menu` and `#zombie-modal` are raised above it in that mode
  rather than duplicated; pointer lock is released whenever one opens, on
  switching, on blur and on returning to the title.
- **Loading and failure.** Three.js r188 is vendored unmodified in
  `vendor/three/` (no build step; GitHub Pages serves the repo) and the 3D
  modules load by dynamic `import()` on first use only. Any failure (no WebGL,
  import or context error, context loss) leaves the player in Tactical with a
  notice and disables the Commander choice; the game is never blocked.
  One renderer instance per page; GPU resources are kept while switching and
  disposed when the campaign state object changes (title, load, new game).
- **Fidelity and fog.** The 3D view shows exactly the gameplay information the
  2D renderer shows for the same state (`fog.js`: `zombieVisible`,
  `siteDiscovered`, `seenHeapMass`); scenery (terrain, roads, ruins) is
  always drawn but unexplored ground is darkened and veiled by distance fog.
  Static geometry rebuilds only when `structureRevision`, `rampRevision`,
  `rubbleRevision` or explored fog change; units are instanced and
  interpolated between ticks; activity poses come from real unit state.
- **Orders** go only through the same `game.api.zombie` calls Tactical uses
  (civilian actions/orders, soldier move, gates, drawbridges, alarm, pause).
  Area designations, building, groups and conditional orders stay Tactical.
- Rejected: a second campaign or a separate sim loop; a decorative
  pre-generated 3D world; storing the camera pose in the save; making
  Commander the default before it has been playtested.

### Commander live view and orders

Commander keeps a selection of up to eight deployed soldiers or civilians.
The first click captures the pointer. With capture active, the crosshair
chooses the target. The mouse previews targets when released. Keys 5–8
issue the corresponding civilian action when there is a choice. The first
action is the click default. Gates and drawbridges take priority over tile
orders. Parapet defenders are inspectable and remain in the reserve.

The renderer samples visible units by id and uses the fixed-step remainder
to interpolate their feet. A pause displays the exact simulation position.
Shots use the weapon's recorded target and timing, with a short visual
flight for arrows. The shared Tactical handlers issue orders and report
refusals. High effects enables smoke and shadows after sustained fast
frames unless the player has set a preference in the menu.

### Keep garrison firing windows (2026-12-28)

- Reserve garrison positions occupy discrete face-tile windows, starting over
  the south door and proceeding clockwise, distributed around the perimeter.
  Their standing height is 2.4; they fire outward from the window, without a
  parapet lip or machicolation drop shot. Existing roof nodes still determine
  position availability, and manually deployed roof soldiers retain their rules.
- `garrisonFlag` is a presentation-only read model derived from living,
  eligible reserves actually occupying usable positions; it is not stored.
- A fixed-seed headless comparison (`test/garrison-balance-comparison.js`)
  used a level 2 keep, six reserve archers, 32 stationary zombies on a radius
  seven ring, and ten seconds of fire. The same fixture was run against the
  old rooftop implementation (eye 4.6) and the window implementation (eye 3.5).
  Blocked means initially in-range, forward-facing shooter/target pairs whose
  line of sight returned obstructed or blind; kills are after ten seconds.

  | Layout | Old blocked / candidates | Window blocked / candidates | Old kills | Window kills |
  | --- | ---: | ---: | ---: | ---: |
  | Open ground | 0 / 78 | 0 / 78 | 20 | 20 |
  | Standard wall ring, radius 2–3 | 28 / 78 | 78 / 78 | 19 | 0 |
  | High wall adjacent to west face | 4 / 78 | 10 / 78 | 19 | 19 |

  These are controlled static-target measurements, not a prediction of a
  moving siege. No balance values were changed to offset the lower firing eye.
- Rejected: adding a new navigation floor inside the keep for the windows.

### Commander art direction and presentation (Claude, 2026-12-27)

- **Look:** stylized low-poly, late-afternoon overcast. One shared
  world-space (triplanar) detail texture per surface kind
  (`materials.js`: masonry, roof flagstones, timber, metal, asphalt, soil,
  rubble, concrete, window facade), multiplied by each piece's colour, so the
  instanced unit boxes get stone courses and planks at true scale without UV
  stretching. Haze (`FogExp2`) matches the sky's horizon colour; a ring of
  seeded ruined towers beyond the map (`skyline.js`) is pure scenery, never
  fog-of-war dimmed. Sun from the north-west so the opening view (south, out
  of the keep door) is lit, not backlit. Rejected: Codex's first pass of flat
  untextured boxes under grey light; image assets (none in the repo, no build).
- **Human scale:** a person is ~0.9 height units, eyes at 0.82. Parapets are
  chest high (0.42) with merlons to the shoulder (+0.3). The commander spawns
  0.6 back from the door-side parapet, looking out through a crenel, rather
  than mid-roof (where the parapet hides the whole settlement).
- **Keep levels** follow the tactical drawing: 2 iron bands, 3 raised north
  screen and string course, 4 riveted steel plating and north corner mounts,
  5 squat corner bastions and four mounts. Mounts sit on the parapet corners,
  outside the walkable roof. Damage shows as cracks, spalled stone and fallen
  blocks on every exposed face.
- **Commander switch** is an overlay in the map's bottom-right corner, not a
  top-bar button. Why: at 1280 px the top bar had no room; the extra button
  made "Sound alarm" and "Pause" wrap, and the bar's height then changed with
  the horde counter, resizing the map under the camera (two intermittent
  tactical e2e failures; 0 in 4 full runs since the move).
- **Draw calls:** static world chunks are 16×16 tiles (was 8×8): ~750 → ~300
  calls with shadows on, at the cost of coarser culling.
- **Ownership:** architecture, figures, materials and atmosphere are
  Claude-authored (user instruction); Codex built the perspective system,
  instancing, animation drivers, effects, picking, orders and the HUD against
  `models.js`'s frozen hierarchy contract.

### 2026-12-28 — Commander movement and keep access (§16.47)

The commander stands on a graph node. Completed geometry controls collision,
so a blueprint leaves the ground open until construction finishes. Physical
gate and drawbridge states govern passage. The body radius keeps the camera
clear of blocked faces and the roof retains its parapet inset at unjoined
edges. We rejected free roaming without graph edges because it would let the
camera cross walls and drop off decks.

E at the hatch or outside door uses a short camera transition with a fade.
This connects the two landings without modelling an interior stair. K uses
the same fade to return from outside the roof. Shift sprints. These controls
run on real time, including during manual pause.

When construction, closure or demolition invalidates the current node, a
breadth-first search starts from its former connections and prefers the
nearest standable node on the same layer, then ground. The camera moves to
that surface over about 0.3 seconds.

### 2026-12-28 — Rifleman name

Zombie Siege's basic soldier is called Rifleman. Its internal kind remains `archer` for save compatibility. Rejected: merging the unit into Sniper.
