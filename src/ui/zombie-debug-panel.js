import { CONFIG } from '../config.js';
import { COMMAND_SLOTS, SIEGE_UNLOCKS } from '../data/zombie/progression.js';
import { VIEW, unitPosition } from '../render/zombie-renderer.js';

// Developer panel (SPEC §16.16): the debug sandbox's controls and the zombie
// navigation inspector. Everything here, overlays included, is off while the
// panel is closed.
const LAYERS = { routes: ['Keep routes', 'The shared route every zombie follows to the keep. Red: the next step breaks a wall or gate.'],
  terrain: ['Terrain', 'Green: walkable. Amber: breakable. Red: never passable.'],
  costs: ['Breach costs', 'What breaking through adds to a route, in tiles of walking.'],
  access: ['Stairs, landings & ramps', 'Green: usable stairs and bridge landings. Pink: corpse ramps climbable now.'],
  crowds: ['Crowds & stuck', `Tiles holding ${CONFIG.zombie.diagnostics.crowdTile} or more zombies. Red with !: some have made no progress for ${CONFIG.zombie.diagnostics.stuckSeconds} s.`] };
const ECONOMY_LAYERS = { workers: ['Worker commutes', 'Dotted routes between homes and workplaces.'],
  supply: ['Food supply routes', 'Solid farm-to-store and dashed store-to-house routes.'],
  construction: ['Construction access', 'Construction site status and reachability from the keep.'] };
const PIECE = { wall: 'Wall', highwall: 'High Wall', gate: 'Gate', highgate: 'High Gate', stairs: 'Stairs', highstairs: 'High Stairs', connector: 'Scuttle Connector', keep: 'Keep', keepdoor: 'Keep door' };
const KIND = { shambler: 'Shambler', runner: 'Runner', brute: 'Brute' }, SOLDIER = { archer: 'Archer', sniper: 'Sniper', flamer: 'Flamethrower' };
const DOING = {
  move: 'Walking', crowd: 'Waiting: the next tile is full', queue: 'Waiting its turn on the keep stair', stuck: 'Nowhere to go',
  melee: 'Attacking a soldier', keep: 'Attacking the keep', door: 'Battering the keep door', breach: 'Breaking through', push: 'Pushing with the crowd',
  frustrated: 'No progress: attacking the nearest structure', stagger: 'Staggering (on fire)', neutralised: 'Neutralised: cut off, out of the fight',
};
const CLIMB = { stair: 'Climbing stairs', landing: 'Crossing an internal bridge stair', ramp: 'Climbing a corpse ramp', vault: 'Vaulting a half wall', 'ditch-in': 'Dropping into a ditch', 'ditch-out': 'Climbing out of a ditch', 'keep-join': 'Scrambling along the keep' };
const tile = p => `${Math.floor(p.x)}, ${Math.floor(p.y)}`;
const hp = s => `${Math.ceil(s.hp)} / ${s.maxHp} HP`;
const lastSiege = COMMAND_SLOTS.length;

export class DebugPanel {
  constructor(ui) {
    this.ui = ui; this.open = false; this.layers = new Set(); this.economyLayers = new Set(); this.instantBuild = false; this.zombieId = null; this.data = null; this.zombie = null;
    this.el = Object.fromEntries(['controls', 'zombie'].map(id => [id, document.getElementById(`zombie-debug-${id}`)]));
    this.root = document.getElementById('zombie-debug');
    this.root.addEventListener('click', e => { const b = e.target.closest('[data-debug]'); if (b && !b.disabled && b.tagName === 'BUTTON') this.action(b.dataset.debug, b.dataset.value); });
    this.root.addEventListener('change', e => { if (e.target.dataset?.debug === 'siege') this.action('siege', e.target.value); });
    this.root.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.dataset?.debug === 'seed') this.action('setSeed'); });
  }
  get api() { return this.ui.api; }
  toggle(open = !this.open) { this.open = open; if (!open) this.zombieId = null; this.refreshData(); }
  // What the renderer draws, refreshed with the battle observation.
  view() { return { layers: this.layers, data: this.data, zombie: this.zombie }; }
  economyView() { return Object.fromEntries(Object.keys(ECONOMY_LAYERS).map(key => [key, this.open && this.economyLayers.has(key)])); }
  refreshData() {
    if (!this.open) { this.data = this.zombie = null; return; }
    this.data = this.layers.size ? this.api.navigation() : null;
    this.zombie = this.zombieId != null ? this.api.inspectZombie(this.zombieId) : null;
  }
  /** The living zombie under a canvas point while the panel is open. */
  zombieAt(p) {
    if (!this.open || this.ui.state.phase !== 'siege') return null;
    const c = this.ui.camera, rect = this.ui.canvas.getBoundingClientRect(), scale = rect.width / VIEW.width;
    let best = null, distance = 14;
    for (const unit of this.ui.state.zombie.zombies) {
      if (unit.hp <= 0) continue;
      const at = unitPosition(this.ui.state, unit), d = Math.hypot((at.x - c.x) * c.zoom - p.x, (at.y - 2 - c.y) * c.zoom - p.y) * scale;
      if (d < distance) { best = unit; distance = d; }
    }
    return best;
  }
  inspect(id) { this.zombieId = id; this.refreshData(); }
  action(action, value) {
    const api = this.api, ui = this.ui, status = api.debugStatus();
    let result = null, message = null;
    switch (action) {
      case 'enter': ui.save(); result = api.debugEnter(); this.instantBuild = false; message = 'Debug sandbox: nothing here is saved'; break;
      case 'exit': result = api.debugExit(); this.instantBuild = false; message = 'Back to your campaign'; break;
      case 'unlockAll': case 'unlimitedSalvage': case 'unlimitedFood': case 'ignoreLabour': result = api.debugSet(action, !status[action]); break;
      case 'instantBuild': if (status.active) this.instantBuild = !this.instantBuild; break;
      case 'completeConstruction': result = api.debugCompleteConstruction(); message = 'Approved construction completed'; break;
      case 'addCivilians': {
        const count = Number(this.root.querySelector('[data-debug="civilianCount"]')?.value ?? 1);
        const job = this.root.querySelector('[data-debug="civilianJob"]')?.value ?? 'idle';
        result = api.debugAddCivilians(count, job); message = `${count} civilians added`; break;
      }
      case 'damageBuilding': result = api.debugDamageBuilding(ui.selectedStructure()?.id, Number(this.root.querySelector('[data-debug="buildingDamage"]')?.value ?? 50)); break;
      case 'destroyBuilding': result = api.debugDestroyBuilding(ui.selectedStructure()?.id); break;
      case 'evacuate': result = api.debugEvacuate(); message = result.ok ? `Evacuation test: ${result.blocked} of ${result.total} cannot reach shelter` : null; break;
      case 'siege': result = api.debugSiege(Number(value)); message = `Testing Siege ${value}`; break;
      case 'setSeed': { const text = this.root.querySelector('[data-debug="seed"]')?.value.trim() ?? ''; result = api.debugSeed(/^\d+$/.test(text) ? Number(text) : NaN); message = `Seed ${text}`; break; }
      case 'restoreSeed': result = api.debugSeed(); message = 'Seed restored: the next battle starts from it'; break;
      case 'restart': result = api.debugRestart(); message = 'Back to preparation'; break;
      case 'reset': result = api.debugReset(); message = 'Fresh field'; break;
      case 'layer': if (!this.layers.delete(value)) this.layers.add(value); break;
      case 'economyLayer': if (!this.economyLayers.delete(value)) this.economyLayers.add(value); break;
      case 'clear': this.zombieId = null; break;
    }
    // A swapped state is picked up (and the old selection dropped) first.
    if (ui.active()) { ui.update(0); if (result) ui.handleResult(result, message); }
    if (ui.active()) { this.refreshData(); this.render(true); ui.refresh(); }
  }
  set(element, value) {
    if (element._html === value) return;
    const focused = element.contains?.(document.activeElement) ? document.activeElement.dataset : null;
    const key = focused?.debug && `[data-debug="${focused.debug}"]${focused.value ? `[data-value="${focused.value}"]` : ''}`;
    element._html = value; element.innerHTML = value;
    if (key) element.querySelector(key)?.focus();
  }
  render(committed = false) {
    this.root.hidden = !this.open;
    if (!this.open || !committed && this.root.contains?.(document.activeElement)) return;
    const s = this.ui.state, status = this.api.debugStatus(), button = (action, label, extra = '') => `<button data-debug="${action}" ${extra}>${label}</button>`;
    const toggle = (action, label) => button(action, `${label}: ${status[action] ? 'On' : 'Off'}`, `aria-pressed="${status[action]}"`);
    const sieges = Array.from({ length: Math.max(lastSiege * 2, s.siegeIndex) }, (_, i) => i + 1)
      .map(i => `<option value="${i}" ${i === s.siegeIndex ? 'selected' : ''}>${i > lastSiege ? `Endless · Siege ${i}` : SIEGE_UNLOCKS[i].title}</option>`).join('');
    const building = this.ui.selectedStructure(), selectedBuilding = ['farm', 'house', 'granary'].includes(building?.type) && building.hp > 0 && !building.destroyed;
    this.set(this.el.controls, (status.active
      ? `<p class="debug-note">Sandbox: your campaign is set aside and nothing here is saved.</p>${button('exit', 'Exit Debug Mode', 'class="debug-exit"')}
        <div class="debug-pair">${toggle('unlockAll', 'All Unlocks')}${toggle('unlimitedSalvage', 'Unlimited Salvage')}</div>
        <div class="debug-pair">${toggle('unlimitedFood', 'Unlimited Food')}${toggle('ignoreLabour', 'Ignore Labour')}</div>
        <div class="debug-pair">${button('instantBuild', `Instant Build: ${this.instantBuild ? 'On' : 'Off'}`, `aria-pressed="${this.instantBuild}" title="Place real structures immediately instead of free blueprints in this sandbox"`)}${button('completeConstruction', 'Complete approved construction', s.phase === 'prep' ? '' : 'disabled')}</div>
        <h3>Settlement economy</h3>
        <label>Add civilians<input data-debug="civilianCount" type="number" min="1" max="${CONFIG.zombie.economy.debugHousing}" value="1"></label>
        <label>Assignment<select data-debug="civilianJob"><option value="idle">Idle</option><option value="construction">Construction</option></select></label>
        <div class="debug-pair">${button('addCivilians', 'Add civilians', s.phase === 'prep' ? '' : 'disabled')}${button('evacuate', 'Test evacuation', ['prep', 'siege'].includes(s.phase) ? '' : 'disabled')}</div>
        <p class="debug-note">${selectedBuilding ? `Selected ${building.type} · ${hp(building)}` : 'Select a standing farm, house or granary to damage it.'}</p>
        <label>Building damage<input data-debug="buildingDamage" type="number" min="1" value="50"></label>
        <div class="debug-pair">${button('damageBuilding', 'Damage selected building', selectedBuilding ? '' : 'disabled')}${button('destroyBuilding', 'Destroy selected building', selectedBuilding ? '' : 'disabled')}</div>
        <label>Siege<select data-debug="siege">${sieges}</select></label>
        <label>Seed<input data-debug="seed" inputmode="numeric" maxlength="10" value="${status.seed}"></label>
        <div class="debug-pair">${button('setSeed', 'Set seed')}${button('restoreSeed', 'Restore seed', 'title="Rewind the random generator to this seed"')}</div>
        <div class="debug-pair">${button('restart', 'Restart from preparation', `title="Your castle as it stood when this battle began" ${s.phase === 'prep' ? 'disabled' : ''}`)}${button('reset', 'Reset test battle', 'title="Clear the field: starting castle and garrison, same siege and seed"')}</div>`
      : `<p>Test any siege with everything unlocked, on a copy of this castle. Your campaign is not affected.</p>${button('enter', 'Enable Debug Mode', 'class="debug-exit"')}`)
      + `<h3>Economy routes</h3><div class="debug-layers">${Object.entries(ECONOMY_LAYERS).map(([id, [name, hint]]) => button('economyLayer', name, `data-value="${id}" aria-pressed="${this.economyLayers.has(id)}" title="${hint}"`)).join('')}</div>`
      + `<h3>Zombie navigation</h3><div class="debug-layers">${Object.entries(LAYERS).map(([id, [name, hint]]) => button('layer', name, `data-value="${id}" aria-pressed="${this.layers.has(id)}" title="${hint}"`)).join('')}</div>`);
    this.set(this.el.zombie, this.zombieInfo());
  }
  zombieInfo() {
    const i = this.zombie;
    if (!i) return `<p class="zombie-hint">${this.zombieId != null ? `Zombie ${this.zombieId} is dead.` : this.ui.state.phase === 'siege' ? 'Click a zombie to see its decision. Deselect soldiers first; pausing helps.' : 'Start the siege, then click a zombie to see its decision.'}</p>`;
    const row = (label, value, bad) => `<div class="debug-row${bad ? ' bad' : ''}"><dt>${label}</dt><dd>${value}</dd></div>`;
    const prey = i.prey && `${SOLDIER[i.prey.kind] ?? 'Archer'} ${i.prey.id}`, building = i.attacking ?? i.breach;
    const target = i.decision === 'melee' || i.chasing ? prey : i.decision === 'keep' || i.via === 'keep' ? 'The keep' : 'None';
    const order = i.decision === 'keep' ? 'Arrived at the keep' : i.chasing ? `Chasing ${prey}` : i.via === 'keep' ? `Keep route${prey ? ` · senses ${prey}, no path to them` : ''}` : i.via === 'mill' ? 'Pacing a cut-off walkway' : 'None yet';
    return `<h3>${KIND[i.kind] ?? i.kind} ${i.id} <button class="quiet" data-debug="clear" aria-label="Stop inspecting this zombie">×</button></h3><dl>
      ${row('Doing', i.climbing ? CLIMB[i.climbing] ?? 'Climbing' : DOING[i.decision] ?? 'Not decided yet', i.stuck || i.neutralised)}
      ${row('Target', target)}
      ${row('Following', i.decision === 'melee' ? `Attacking ${prey}` : order)}
      ${row('Level', i.layer ? `Upper, height ${i.height}` : 'Ground')}
      ${row('Position', tile(i))}
      ${row('Next step', i.next ? `${tile(i.next)}${i.next.layer ? ' upper' : ''}` : 'None')}
      ${row('Destination', i.goal ? `${tile(i.goal)}${i.goal.layer ? ' upper' : ''}` : 'Here')}
      ${row('Route valid', i.routeValid ? i.keepRoute ? `Yes · keep costs ${i.keepDistance.toFixed(1)}` : 'To soldiers only' : `No · neutralised in ${Math.max(0, i.neutralSeconds - i.noRouteSeconds).toFixed(0)} s`, !i.routeValid)}
      ${row('Attacking', i.attacking ? PIECE[i.attacking.type] ?? i.attacking.type : 'No structure')}
      ${building ? row(i.attacking ? 'Structure' : 'Will breach', `${PIECE[building.type] ?? building.type} · ${hp(building)}${building.breachCost ? ` · cost +${building.breachCost}` : ''}`) : row('Will breach', 'Nothing on this route')}
      ${row('No progress', `${i.idleSeconds.toFixed(0)} s${i.stuck ? ' · stuck' : ''}`, i.stuck)}
      ${row('Health', hp(i))}</dl>`;
  }
}
