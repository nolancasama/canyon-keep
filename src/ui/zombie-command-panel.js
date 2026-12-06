import { CONFIG } from '../config.js';
import { UNLOCKS } from '../data/zombie/progression.js';
import { ACTIONS, CONDITIONS, LETTERS } from '../sim/zombie/command.js';
import { lockedTool, unlocked } from '../sim/zombie/progression.js';

// Command groups, fallback plans, zones, alarms and conditional orders
// (SPEC §16.11): the roster above the sidebar, the collapsible Command panel
// (O) and the battle feed over the map. Everything goes through the api.
const esc = value => String(value).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const html = (element, value) => { if (element && element._html !== value) { element._html = value; element.innerHTML = value; } };
const KINDS = Object.keys(CONFIG.zombie.kinds);
const PLURAL = { shambler: 'shamblers', runner: 'runners', brute: 'brutes' };
const SECTORS = { north: 'North Approach', east: 'East Approach', south: 'South Approach', west: 'West Approach', inner: 'Inner' };
const CONDITION_DEFAULTS = {
  zoneEntered: { zone: 'south', count: 1 }, wallMounted: {}, groupThreatened: {}, alarmSounded: { alarm: 'south' },
  positionCompromised: {}, fallbackLost: { letter: 'A' }, typeInRange: { kind: 'brute' }, pieceLost: { zone: 'south' },
  fireIn: { zone: 'position' }, groupFear: {}, sectorsCompromised: { count: 2 },
};
const ACTION_DEFAULTS = {
  stance: { stance: 'distance' }, soundAlarm: { alarm: 'south' }, moveTo: {}, fallbackTo: { letter: 'A' }, fallbackNext: {},
  toKeep: {}, prioritize: { kind: 'brute' }, detonate: {}, raiseDrawbridge: {}, lowerDrawbridge: {},
};

export class CommandPanel {
  constructor(ui) {
    this.ui = ui; this.open = false; this.groupId = null; this.tab = 'orders'; this.draft = null; this.pick = null; this.seen = {}; this.eventsOf = {};
    this.el = Object.fromEntries(['groups', 'command', 'command-tabs', 'command-body', 'command-editor', 'command-notice', 'command-status', 'command-feed']
      .map(id => [id.replace('command-', ''), document.getElementById(`zombie-${id}`)]));
    for (const root of [this.el.groups, this.el.command]) {
      root?.addEventListener('click', e => {
        const b = e.target.closest('[data-cmd]'); if (!b || b.disabled) return;
        e.stopPropagation();
        // Track the logical entry: the roster may replace its buttons between
        // clicks while the live sidebar refreshes.
        const groupClick = b.dataset.cmd === 'selectGroup' && e.detail !== 0;
        const now = performance.now(), previous = this.groupClick;
        this.groupClick = groupClick ? { id: b.dataset.value, time: now } : null;
        this.act(b.dataset.cmd, b.dataset.value);
        if (groupClick && previous?.id === b.dataset.value && now - previous.time <= 400) {
          this.groupClick = null;
          const group = this.api.groups().find(g => g.id === Number(b.dataset.value));
          if (group) this.ui.focusUnits(group.members);
        }
      });
      root?.addEventListener('change', e => { const f = e.target.closest('[data-field]'); if (f) this.field(f.dataset.field, f.type === 'checkbox' ? f.checked : f.value); });
    }
    this.el.feed?.addEventListener('click', e => {
      const b = e.target.closest('[data-alarm-focus]'); if (!b) return;
      const [x, y] = b.dataset.alarmFocus.split(',').map(Number);
      if (Number.isFinite(x) && Number.isFinite(y)) this.ui.centerOn({ x, y });
    });
  }
  get api() { return this.ui.api; }
  get state() { return this.ui.state; }
  group() { return this.groupId == null ? null : this.api.groups().find(g => g.id === this.groupId) ?? null; }
  notice(text) { this.message = text; this.messageUntil = performance.now() + 4000; }
  result(r, success) { if (!r) return; if (r.ok) { if (success) this.notice(success); if (this.state.phase === 'prep') this.ui.save?.(); } else this.notice(r.reason); this.render(true); }
  toggle(force) { this.open = force ?? !this.open; if (!this.open) { this.pick = null; this.draft = null; } this.render(); }

  // ---- map picks -------------------------------------------------------
  get picking() { return !!this.pick; }
  pickText() {
    const p = this.pick; if (!p) return '';
    return p.kind === 'fallback' ? 'Click a wall top, bridge, the keep roof or open ground for the next fallback · right-click cancels'
      : p.kind === 'zone' ? (p.corner ? 'Click the opposite corner of the zone' : 'Click one corner of the new zone') + ' · right-click cancels'
      : p.kind === 'anchor' ? 'Click a section of wall the order should watch · right-click cancels'
      : 'Click the destination · right-click cancels';
  }
  pickAt(tile, layer) {
    const p = this.pick, g = this.group(); if (!p) return false;
    if (p.kind === 'fallback' && g) {
      const r = this.api.addGroupFallback(g.id, tile.x, tile.y, layer);
      this.pick = null; this.result(r, r.ok ? `Fallback ${r.letter} set` : null);
    } else if (p.kind === 'zone') {
      if (!p.corner) { p.corner = tile; this.ui.notify(this.pickText()); return true; }
      const n = this.api.zones().filter(z => typeof z.id === 'number').length + 1;
      const r = this.api.addZone(`Zone ${n}`, p.corner.x, p.corner.y, tile.x, tile.y);
      this.pick = null; this.result(r, r.ok ? `Zone ${n} added` : null);
    } else if (p.kind === 'anchor' && this.draft) {
      if (!layer) { this.ui.notify('Choose a wall section (a battlement), not open ground'); return true; }
      Object.assign(this.draft.cond, { x: tile.x, y: tile.y }); this.draft.cond.name ??= `Wall ${tile.x},${tile.y}`; this.pick = null; this.render();
    } else if (p.kind === 'point' && this.draft) {
      Object.assign(this.draft.action, { x: tile.x, y: tile.y, layer }); this.pick = null; this.render();
    } else this.pick = null;
    return true;
  }
  cancelPick() { if (!this.pick) return false; this.pick = null; this.render(); return true; }

  // ---- actions ---------------------------------------------------------
  act(cmd, value) {
    const api = this.api, g = this.group(), ui = this.ui, sel = [...ui.selectedIds];
    switch (cmd) {
      case 'toggle': this.toggle(); return;
      case 'selectGroup': {
        const id = Number(value), group = api.groups().find(x => x.id === id);
        if (!group) return;
        this.groupId = id; this.draft = null; this.pick = null;
        ui.selectedIds = new Set(group.members); ui.selectedStructureId = null;
        if (this.state.phase === 'prep') ui.tool = 'post';
        ui.refresh(); this.render(); return;
      }
      case 'newGroup': {
        const n = api.groups().length + 1, r = api.createGroup(sel, `Group ${n}`);
        if (r.ok) {
          this.groupId = r.id; this.open = true; this.tab = 'orders';
          ui.showHint('group', () => this.open && this.groupId === r.id, 3200);
        }
        this.result(r, r.ok ? `Group ${n} formed · rename it in the Command panel` : null); return;
      }
      case 'setMembers': this.result(g && api.setGroupMembers(g.id, sel), 'Members updated'); return;
      case 'disband': if (g) { this.result(api.disbandGroup(g.id), `${g.name} disbanded`); this.groupId = null; } return;
      case 'tab': this.tab = value; this.draft = null; this.pick = null; this.render(); return;
      case 'addFallback': this.pick = { kind: 'fallback' }; ui.showHint('fallback', () => this.pick?.kind === 'fallback'); ui.notify(this.pickText()); this.render(); return;
      case 'fbUp': case 'fbDown': this.result(g && api.moveGroupFallback(g.id, value, cmd === 'fbUp' ? -1 : 1)); return;
      case 'fbRemove': this.result(g && api.removeGroupFallback(g.id, value)); return;
      case 'groupFallBack': this.result(g && api.groupFallBack(g.id), 'Falling back'); return;
      case 'addZone': this.pick = { kind: 'zone' }; ui.notify(this.pickText()); this.render(); return;
      case 'zoneRemove': this.result(api.removeZone(Number(value))); return;
      case 'raiseAlarm': this.result(api.raiseAlarm(this.alarmId(value)), 'Alarm raised'); return;
      case 'resetAlarm': this.result(api.resetAlarm(this.alarmId(value)), 'Alarm reset'); return;
      case 'addAlarm': {
        const input = this.el.command.querySelector('[data-alarm-name]');
        this.result(api.addAlarm(input?.value || `Alarm ${(this.state.zombie.alarms?.length ?? 0) + 1}`), 'Alarm added'); return;
      }
      case 'alarmRemove': this.result(api.removeAlarm(Number(value))); return;
      case 'newOrder': this.draft = { id: null, cond: { type: 'zoneEntered', ...CONDITION_DEFAULTS.zoneEntered }, action: { type: 'stance', ...ACTION_DEFAULTS.stance }, enabled: true }; ui.showHint('orders', () => !!this.draft); this.render(); this.focusEditor(); return;
      case 'editOrder': { const o = g?.orders.find(x => x.id === Number(value)); if (o) { this.draft = structuredClone(o); ui.showHint('orders', () => !!this.draft); this.render(); this.focusEditor(); } return; }
      case 'orderUp': case 'orderDown': this.result(g && api.moveOrder(g.id, Number(value), cmd === 'orderUp' ? -1 : 1)); return;
      case 'orderRemove': this.result(g && api.removeOrder(g.id, Number(value))); return;
      case 'orderToggle': { const o = g?.orders.find(x => x.id === Number(value)); if (o) this.result(api.setOrderEnabled(g.id, o.id, !o.enabled)); return; }
      case 'pickAnchor': this.pick = { kind: 'anchor' }; ui.notify(this.pickText()); this.render(); return;
      case 'pickPoint': this.pick = { kind: 'point' }; ui.notify(this.pickText()); this.render(); return;
      case 'saveOrder': {
        if (!g || !this.draft) return;
        const spec = { cond: this.draft.cond, action: this.draft.action, enabled: this.draft.enabled };
        const r = this.draft.id == null ? api.addOrder(g.id, spec) : api.updateOrder(g.id, this.draft.id, spec);
        if (r.ok) this.draft = null;
        this.result(r, r.ok ? 'Order saved' : null); return;
      }
      case 'cancelOrder': this.draft = null; this.pick = null; this.render(); return;
    }
  }
  alarmId(value) { return /^\d+$/.test(value) ? Number(value) : value; }
  focusEditor() { this.el.editor?.querySelector('select,input')?.focus(); }
  field(name, value) {
    const g = this.group(), api = this.api;
    if (name === 'groupName') { if (g) this.result(api.renameGroup(g.id, value)); return; }
    if (name === 'priority') { if (g) this.result(api.setGroupPriority(g.id, value || null)); return; }
    if (name.startsWith('fbName:')) { if (g) this.result(api.renameGroupFallback(g.id, name.slice(7), value)); return; }
    if (name.startsWith('zoneName:')) { this.result(api.renameZone(Number(name.slice(9)), value)); return; }
    const d = this.draft; if (!d) return;
    if (name === 'condType') d.cond = { type: value, ...structuredClone(CONDITION_DEFAULTS[value] ?? {}) };
    else if (name === 'actionType') { d.action = { type: value, ...structuredClone(ACTION_DEFAULTS[value] ?? {}) }; this.fillPiece(d.action); }
    else if (name === 'enabled') d.enabled = value;
    else {
      const [part, key] = name.split('.'), target = part === 'cond' ? d.cond : d.action;
      if (key === 'count' || key === 'piece') target[key] = Number(value);
      else if (key === 'zone' || key === 'alarm') target[key] = this.alarmId(value);
      else if (key === 'kind' && value === '') delete target.kind;
      else target[key] = value;
    }
    this.render(true);
  }
  fillPiece(action) {
    const want = action.type === 'detonate' ? ['charge', 'connector'] : ['drawbridge'];
    if (!['detonate', 'raiseDrawbridge', 'lowerDrawbridge'].includes(action.type)) return;
    const piece = this.pieces(want)[0]; if (piece) action.piece = piece.id;
  }
  pieces(types) {
    const seen = new Set();
    return this.state.zombie.structures.filter(s => types.includes(s.type) && !s.destroyed && !(s.type === 'drawbridge' && (seen.has(s.span) || !seen.add(s.span))));
  }

  // ---- descriptions ----------------------------------------------------
  zoneName(id) { return id === 'position' ? 'our position' : SECTORS[id] ?? this.api.zones().find(z => z.id === id)?.name ?? 'a zone'; }
  alarmName(id) { return this.api.alarms().find(a => a.id === id)?.name ?? 'an alarm'; }
  condText(c) {
    switch (c.type) {
      case 'zoneEntered': return `${c.count > 1 ? `${c.count} ` : ''}${c.kind ? PLURAL[c.kind] : 'zombies'} enter ${this.zoneName(c.zone)}`;
      case 'wallMounted': return `zombies mount ${c.name ?? (c.x != null ? `the wall at ${c.x},${c.y}` : 'a wall section')}`;
      case 'groupThreatened': return 'our position is threatened';
      case 'alarmSounded': return `${this.alarmName(c.alarm)} sounds`;
      case 'positionCompromised': return 'our position is compromised';
      case 'fallbackLost': return `Fallback ${c.letter} is lost or cut off`;
      case 'typeInRange': return `${PLURAL[c.kind]} come in range`;
      case 'pieceLost': return `defences fall in ${this.zoneName(c.zone)}`;
      case 'fireIn': return `fire in ${this.zoneName(c.zone)}`;
      case 'groupFear': return 'half the group is shaken';
      case 'sectorsCompromised': return `${c.count}+ sectors are compromised`;
      default: return c.type;
    }
  }
  actionText(a, g) {
    switch (a.type) {
      case 'soundAlarm': return `sound ${this.alarmName(a.alarm)}`;
      case 'moveTo': return a.x != null ? `move to ${a.x},${a.y}${a.layer ? ' (walkway)' : ''}` : 'move to …';
      case 'fallbackTo': { const fb = g?.fallbacks[LETTERS.indexOf(a.letter)]; return `retreat to Fallback ${a.letter}${fb ? ` — ${fb.name}` : ''}`; }
      case 'fallbackNext': return 'retreat to the next fallback';
      case 'toKeep': return 'retreat to the keep';
      case 'stance': return a.stance === 'distance' ? 'Keep Distance' : 'Hold Ground';
      case 'prioritize': return `target ${PLURAL[a.kind]} first`;
      case 'detonate': return `detonate ${this.pieceName(a.piece)}`;
      case 'raiseDrawbridge': return `raise ${this.pieceName(a.piece)}`;
      case 'lowerDrawbridge': return `lower ${this.pieceName(a.piece)}`;
      default: return a.type;
    }
  }
  pieceName(id) {
    const s = this.state.zombie.structures.find(p => p.id === id);
    return s ? `${s.type === 'charge' ? 'charge' : s.type === 'connector' ? 'connector' : 'drawbridge'} at ${s.x},${s.y}` : 'a piece';
  }

  // ---- rendering -------------------------------------------------------
  // `force` redraws after a committed change even while a field has focus,
  // then puts the focus back on the same field.
  render(force = false, passive = false) {
    const ui = this.ui, s = this.state, z = s.zombie;
    if (!z) return;
    if (this.pick || ui.intent.kind === 'command') ui.preview();
    ui.refreshPointer();
    if (!passive) ui.renderPending(!['prep', 'siege'].includes(s.phase));
    const groups = this.api.groups();
    if (this.groupId != null && !groups.some(g => g.id === this.groupId)) { this.groupId = null; this.draft = null; }
    const g = this.group(), sel = ui.selectedIds.size, battle = s.phase === 'siege';
    const live = id => z.archers.filter(a => a.hp > 0 && (id == null || a.id === id));
    const chips = groups.map(x => `<button data-cmd="selectGroup" data-value="${x.id}" aria-pressed="${x.id === this.groupId}" title="Select ${esc(x.name)} · double-click to focus [Z]">${esc(x.name)} · ${x.members.length}</button>`).join('');
    if (!passive || !this.el.groups.contains?.(document.activeElement)) {
      html(this.el.groups, `<h2>COMMAND GROUPS</h2><div class="zombie-command-tools">${chips || '<span class="zombie-hint">Select soldiers, then form a group.</span>'}</div><div class="zombie-command-tools"><button data-cmd="newGroup" ${!sel ? 'disabled' : ''} title="Form a named group from the selected soldiers">New group from selection</button><button data-cmd="toggle" aria-pressed="${this.open}" aria-controls="zombie-command">Command [O]</button></div>`);
    }
    this.el.command.hidden = !this.open;
    this.renderFeed();
    if (!this.open) { ui.commandOverlay = null; return; }
    // Don't rebuild a field the player is typing in.
    const focused = this.el.command.contains(document.activeElement) && /INPUT|SELECT/.test(document.activeElement.tagName) ? document.activeElement : null;
    const editing = focused && !force || passive && this.el.command.contains(document.activeElement);
    const refocus = force && focused?.dataset.field;
    const tabs = [['orders', 'Orders'], ['fallbacks', 'Fallbacks'], ['zones', 'Zones', 'zoneCounts'], ['alarms', 'Alarms', 'alarms']];
    if (!editing) {
      html(this.el.tabs, tabs.map(([id, label, key]) => `<button data-cmd="tab" data-value="${id}" aria-pressed="${this.tab === id}" ${key && !unlocked(s, key) ? `disabled title="${esc(lockedTool(s, key).reason)}"` : ''}>${label}</button>`).join(''));
      html(this.el.body, g ? this.groupBody(g, live) : '<p class="zombie-hint">Choose a group above, or select soldiers and form one. Groups keep their fallbacks and orders between sieges.</p>');
      html(this.el.editor, g && this.draft ? this.editor(g) : '');
      if (refocus && !this.el.command.contains(document.activeElement)) this.el.command.querySelector(`[data-field="${refocus}"]`)?.focus();
    }
    const now = performance.now();
    this.el.notice.textContent = this.pick ? this.pickText() : now < (this.messageUntil ?? 0) ? this.message : '';
    if (!editing) html(this.el.status, g && battle ? this.recent(g) : '');
    ui.commandOverlay = {
      fallbacks: g ? this.api.groupFallbacks(g.id) : [],
      zones: this.tab === 'zones' || this.draft?.cond.type === 'zoneEntered' || this.pick?.kind === 'zone' ? this.api.zones().filter(x => typeof x.id === 'number') : [],
      corner: this.pick?.kind === 'zone' ? this.pick.corner ?? null : null,
      anchor: this.draft?.cond.type === 'wallMounted' && this.draft.cond.x != null ? this.draft.cond : null,
      point: this.draft?.action.type === 'moveTo' && this.draft.action.x != null ? this.draft.action : null,
    };
  }
  groupBody(g, live) {
    const s = this.state, slots = this.api.commandSlots(), rank = s.zombie.leadership?.rank ?? 'Recruit', members = live().filter(a => g.members.includes(a.id));
    const distance = members.filter(a => a.stance === 'distance').length;
    const stance = !members.length ? 'no living members' : distance === 0 ? 'Hold Ground' : distance === members.length ? 'Keep Distance' : `${members.length - distance} Hold · ${distance} Keep Distance`;
    const head = `<label class="zombie-command-row"><span>Name</span><input data-field="groupName" value="${esc(g.name)}" maxlength="48" aria-label="Group name"></label>
      <p>${esc(rank)} · Commands ${g.orders.length}/${slots} · ${members.length} member${members.length === 1 ? '' : 's'} · ${esc(stance)}</p>
      ${unlocked(s, 'targetPriority') ? `<label class="zombie-command-row"><span>Target first</span><select data-field="priority" aria-label="Target priority"><option value="">Normal</option>${KINDS.map(k => `<option value="${k}" ${g.priorityKind === k ? 'selected' : ''}>${PLURAL[k]}</option>`).join('')}</select></label>` : ''}
      <div class="zombie-command-tools"><button data-cmd="setMembers" ${!this.ui.selectedIds.size ? 'disabled' : ''} title="Replace the members with the current selection">Members = selection</button>${s.phase === 'siege' ? `<button data-cmd="groupFallBack" ${!g.fallbacks.length ? 'disabled' : ''}>Fall back [B]</button>` : ''}<button data-cmd="disband">Disband</button></div>`;
    return head + (this.tab === 'fallbacks' ? this.fallbackTab(g) : this.tab === 'zones' ? this.zoneTab() : this.tab === 'alarms' ? this.alarmTab() : this.orderTab(g, slots));
  }
  orderTab(g, slots) {
    const locked = lockedTool(this.state, 'orders');
    if (locked) return `<h3>Conditional orders</h3><p class="zombie-hint">🔒 ${esc(locked.reason)}. Until then, command by hand: Hold Ground, Keep Distance, Fall Back and Rally always work.</p>`;
    const rows = g.orders.map((o, i) => `<li class="${o.enabled ? '' : 'inactive'}"><div><strong>${i + 1}.</strong> IF ${esc(this.condText(o.cond))} → ${esc(this.actionText(o.action, g))}${o.enabled ? '' : ' (off)'}</div>
      <div class="zombie-command-tools"><button data-cmd="orderToggle" data-value="${o.id}" aria-pressed="${o.enabled}">${o.enabled ? 'On' : 'Off'}</button><button data-cmd="orderUp" data-value="${o.id}" ${i === 0 ? 'disabled' : ''} aria-label="Raise priority">↑</button><button data-cmd="orderDown" data-value="${o.id}" ${i === g.orders.length - 1 ? 'disabled' : ''} aria-label="Lower priority">↓</button><button data-cmd="editOrder" data-value="${o.id}">Edit</button><button data-cmd="orderRemove" data-value="${o.id}" aria-label="Delete order">✕</button></div></li>`).join('');
    return `<h3>Conditional orders · ${g.orders.length}/${slots}</h3><ol class="zombie-command-list">${rows || '<li class="inactive">No orders. The group acts only on your commands.</li>'}</ol>
      <div class="zombie-command-tools"><button data-cmd="newOrder" ${g.orders.length >= slots || this.draft ? 'disabled' : ''}>Add order</button></div><p class="zombie-hint">Higher orders win when several fire together. Each order fires once, then waits until its condition clears.</p>`;
  }
  editor(g) {
    const s = this.state, d = this.draft, opt = (value, label, key, current) => {
      const lock = key && lockedTool(s, key);
      return `<option value="${value}" ${value === current ? 'selected' : ''} ${lock ? 'disabled' : ''}>${esc(label)}${lock ? ` (Siege ${UNLOCKS[key].siege})` : ''}</option>`;
    };
    const zones = (field, value, position = false) => `<label>Zone<select data-field="${field}">${position ? opt('position', 'Our position', null, value) : ''}${Object.entries(SECTORS).map(([id, n]) => opt(id, n, null, value)).join('')}${this.api.zones().filter(z => typeof z.id === 'number').map(z => opt(String(z.id), z.name, null, String(value))).join('')}</select></label>`;
    const alarms = (field, value) => `<label>Alarm<select data-field="${field}">${this.api.alarms().map(a => opt(String(a.id), a.name, null, String(value))).join('')}</select></label>`;
    const kinds = (field, value, any = false) => `<label>Zombie type<select data-field="${field}">${any ? opt('', 'Any', null, value ?? '') : ''}${KINDS.map(k => opt(k, PLURAL[k], null, value)).join('')}</select></label>`;
    const letters = (field, value) => `<label>Fallback<select data-field="${field}">${LETTERS.map((l, i) => opt(l, `${l}${g.fallbacks[i] ? ` — ${g.fallbacks[i].name}` : ' (not set)'}`, l === 'A' ? null : 'multiFallback', value)).join('')}</select></label>`;
    const c = d.cond, a = d.action;
    let condFields = '';
    if (c.type === 'zoneEntered') condFields = zones('cond.zone', c.zone) + `<label>At least<input type="number" min="1" max="900" data-field="cond.count" value="${c.count}" ${unlocked(s, 'zoneCounts') ? '' : 'disabled title="Counts above 1 unlock at Siege 3"'}></label>` + (unlocked(s, 'targetPriority') ? kinds('cond.kind', c.kind, true) : '');
    else if (c.type === 'wallMounted') condFields = `<p>${c.x != null ? `Watching ${esc(c.name)}` : 'No wall chosen yet.'}</p><button data-cmd="pickAnchor" aria-pressed="${this.pick?.kind === 'anchor'}">Pick wall on map</button>`;
    else if (c.type === 'alarmSounded') condFields = alarms('cond.alarm', c.alarm);
    else if (c.type === 'fallbackLost') condFields = letters('cond.letter', c.letter);
    else if (c.type === 'typeInRange') condFields = kinds('cond.kind', c.kind);
    else if (c.type === 'pieceLost') condFields = zones('cond.zone', c.zone);
    else if (c.type === 'fireIn') condFields = zones('cond.zone', c.zone, true);
    else if (c.type === 'sectorsCompromised') condFields = `<label>At least<input type="number" min="1" max="5" data-field="cond.count" value="${c.count}"></label>`;
    let actFields = '';
    if (a.type === 'soundAlarm') actFields = alarms('action.alarm', a.alarm);
    else if (a.type === 'moveTo') actFields = `<p>${a.x != null ? `To ${a.x},${a.y}${a.layer ? ' on the walkway' : ''}` : 'No destination yet.'}</p><button data-cmd="pickPoint" aria-pressed="${this.pick?.kind === 'point'}">Pick destination on map</button>`;
    else if (a.type === 'fallbackTo') actFields = letters('action.letter', a.letter);
    else if (a.type === 'stance') actFields = `<label>Stance<select data-field="action.stance">${opt('hold', 'Hold Ground', null, a.stance)}${opt('distance', 'Keep Distance', null, a.stance)}</select></label>`;
    else if (a.type === 'prioritize') actFields = kinds('action.kind', a.kind);
    else if (['detonate', 'raiseDrawbridge', 'lowerDrawbridge'].includes(a.type)) {
      const list = this.pieces(a.type === 'detonate' ? ['charge', 'connector'] : ['drawbridge']);
      actFields = list.length ? `<label>Piece<select data-field="action.piece">${list.map(p => opt(String(p.id), this.pieceName(p.id), null, String(a.piece))).join('')}</select></label>` : '<p class="pile-warning">Build one first.</p>';
    }
    return `<h3>${d.id == null ? 'New order' : 'Edit order'}</h3>
      <label>IF<select data-field="condType">${Object.entries(CONDITIONS).map(([t, def]) => opt(t, def.label, def.key, c.type)).join('')}</select></label>${condFields}
      <label>THEN<select data-field="actionType">${Object.entries(ACTIONS).map(([t, def]) => opt(t, def.label, def.key, a.type)).join('')}</select></label>${actFields}
      <p class="zombie-hint">IF ${esc(this.condText(c))} → ${esc(this.actionText(a, g))}</p>
      <div class="zombie-command-tools"><button data-cmd="saveOrder">Save order</button><button data-cmd="cancelOrder">Cancel</button></div>`;
  }
  fallbackTab(g) {
    const s = this.state, limit = unlocked(s, 'multiFallback') ? CONFIG.zombie.command.maxFallbacks : 1, list = this.api.groupFallbacks(g.id);
    const label = { available: 'reachable', blocked: 'cut off', lost: 'position lost' };
    const rows = list.map((f, i) => `<li class="${f.status === 'available' ? '' : f.status}"><div class="zombie-command-row"><strong>${f.letter}</strong><input data-field="fbName:${f.letter}" value="${esc(f.name)}" maxlength="48" aria-label="Fallback ${f.letter} name"><span>${label[f.status]}</span></div>
      <div class="zombie-command-tools"><button data-cmd="fbUp" data-value="${f.letter}" ${i === 0 ? 'disabled' : ''} aria-label="Earlier">↑</button><button data-cmd="fbDown" data-value="${f.letter}" ${i === list.length - 1 ? 'disabled' : ''} aria-label="Later">↓</button><button data-cmd="fbRemove" data-value="${f.letter}" aria-label="Delete fallback ${f.letter}">✕</button></div></li>`).join('');
    const lock = list.length >= 1 && limit === 1 ? lockedTool(s, 'multiFallback') : null;
    return `<h3>Fallback plan · ${list.length}/${limit}</h3><ol class="zombie-command-list">${rows || '<li class="inactive">No fallbacks. Fall Back uses each soldier’s own fallback or post.</li>'}</ol>
      <div class="zombie-command-tools"><button data-cmd="addFallback" aria-pressed="${this.pick?.kind === 'fallback'}" ${list.length >= limit ? 'disabled' : ''}>Add fallback (click map)</button></div>
      ${lock ? `<p class="zombie-hint">🔒 More fallbacks: ${esc(lock.reason.replace('Locked: ', ''))}.</p>` : ''}<p class="zombie-hint">Fall Back [B] on this group goes to the next fallback that is still standing, reachable and not overrun.</p>`;
  }
  zoneTab() {
    const zones = this.api.zones();
    const rows = zones.map(z => typeof z.id === 'number'
      ? `<li><div class="zombie-command-row"><input data-field="zoneName:${z.id}" value="${esc(z.name)}" maxlength="48" aria-label="Zone name"><span>${z.count}</span><button data-cmd="zoneRemove" data-value="${z.id}" aria-label="Delete zone">✕</button></div></li>`
      : `<li class="inactive"><div class="zombie-command-row"><span>${esc(z.name)}</span><span>${z.count}</span></div></li>`).join('');
    return `<h3>Zones · zombies inside</h3><ul class="zombie-command-list">${rows}</ul><div class="zombie-command-tools"><button data-cmd="addZone" aria-pressed="${this.pick?.kind === 'zone'}" ${zones.filter(z => typeof z.id === 'number').length >= CONFIG.zombie.command.maxZones ? 'disabled' : ''}>Add zone (two clicks)</button></div>`;
  }
  alarmTab() {
    const s = this.state, battle = s.phase === 'siege', custom = unlocked(s, 'customAlarms');
    const rows = this.api.alarms().map(a => `<li class="${a.active ? 'blocked' : ''}"><div class="zombie-command-row"><span>${esc(a.name)}${a.active ? ` · sounding (${esc(a.by)})` : ''}</span><span class="zombie-command-tools">${battle ? (a.active ? `<button data-cmd="resetAlarm" data-value="${a.id}">Reset</button>` : `<button data-cmd="raiseAlarm" data-value="${a.id}">Raise</button>`) : ''}${a.custom ? `<button data-cmd="alarmRemove" data-value="${a.id}" aria-label="Delete alarm">✕</button>` : ''}</span></div></li>`).join('');
    return `<h3>Alarms</h3><ul class="zombie-command-list">${rows}</ul>${custom ? `<div class="zombie-command-row"><input data-alarm-name maxlength="48" placeholder="New alarm name" aria-label="New alarm name"><button data-cmd="addAlarm">Add</button></div>` : `<p class="zombie-hint">🔒 ${esc(lockedTool(s, 'customAlarms').reason)}</p>`}<p class="zombie-hint">An alarm sounds once; reset it to let it sound again. It only coordinates groups.</p>`;
  }
  recent(g) {
    const log = this.api.commandLog(g.id);
    return log.length ? `<h3>Recent</h3><ul class="zombie-command-list">${log.slice(-6).reverse().map(e => `<li class="${e.kind === 'blocked' ? 'blocked' : ''}">${Math.floor(e.time / 60)}:${String(Math.floor(e.time % 60)).padStart(2, '0')} ${esc(e.text)}</li>`).join('')}</ul>` : '';
  }
  renderFeed() {
    const s = this.state, battle = s.phase === 'siege', feedSeconds = CONFIG.zombie.command.feedSeconds;
    // Screams join the feed so they read without sound (SPEC §16.12).
    const screams = battle ? (s.zombie.fire?.events ?? []).filter(e => s.time - e.time < feedSeconds).map(e => ({ kind: 'alarm', time: e.time, text: `A burning zombie cries out: “${e.line}”`, count: 1 })) : [];
    const feed = battle ? [...this.api.commandFeed(), ...screams].sort((a, b) => a.time - b.time).slice(-CONFIG.zombie.command.feedLines) : [];
    if (!this.el.feed.contains?.(document.activeElement)) html(this.el.feed, feed.map(e => {
      const text = `${esc(e.text)}${e.count > 1 ? ` ×${e.count}` : ''}`;
      const at = e.kind === 'alarm' && Number.isFinite(e.at?.x) && Number.isFinite(e.at?.y) ? e.at : null;
      return `<p class="${e.kind}" data-time="${e.time}">${at ? `<button data-alarm-focus="${at.x},${at.y}" title="Focus alarm location" aria-label="Focus alarm: ${esc(e.text)}">${text}</button>` : text}</p>`;
    }).join(''));
    this.el.feed.hidden = !feed.length;
    // Alarm and scream cues, played once each; mute is respected by the audio module.
    for (const [key, list] of [['command', s.zombie.command?.events], ['fire', s.zombie.fire?.events]]) {
      if (list !== this.eventsOf?.[key]) { (this.eventsOf ??= {})[key] = list; (this.seen ??= {})[key] = 0; }
      for (; list && this.seen[key] < list.length; this.seen[key]++) this.ui.audio?.event(list[this.seen[key]]);
    }
  }
}
