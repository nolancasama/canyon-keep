import { CONFIG } from '../config.js';
import { survivorNeed } from '../sim/zombie/survival.js';
import { N, levelOf } from '../sim/zombie/graph.js';
import { promptText, needText, useNames, buildingName, demolitionAlert, vignetteDirection, STATUS, statusLine } from './zombie-survival-view.js';

const alternate = { r: 'radio', g: 'secure', c: 'claim' };
const field = id => document.getElementById('zombie-survival-' + id);
const setText = (el, text) => { if (el.textContent !== text) el.textContent = text; };

function inspectionRows(c) {
  const { expansion, facilities, ratings } = c;
  const rated = (value, key) => `${value} · ${ratings[key]}`;
  const statName = key => key === 'windowPosts' ? 'Window posts' : key[0].toUpperCase() + key.slice(1);
  const doors = c.entrances.map((door, i) => [
    `${door.kind === 'loading' ? 'Loading door' : 'Entrance'} ${i + 1}`,
    `${door.side.toUpperCase()} · ${door.state}${door.state === 'blocked' ? ' · ' + door.reason : ''}` +
      (door.state === 'barricaded' && door.hp != null ? ` · ${Math.ceil(door.hp)}/${door.maxHp}` : '')
  ]);
  return [
    ['Condition', c.condition], ['Floors', c.floors], ['Entrances', c.entrances.length], ...doors,
    ['Defensibility', c.defensibility], ['Visibility', `${c.visibility} · +${c.vision} vision`],
    ['Housing', rated(c.housing, 'housing')], ['Storage', rated(c.storage, 'storage')],
    ['Window posts', rated(c.windowPosts, 'windowPosts')],
    ['Expansion', rated(`${expansion.lots} lots · ${expansion.tiles} yard tiles`, 'expansion')],
    ['Containers left', facilities.containers], ['Fertile tiles', facilities.fertile],
    ['Roof access', facilities.ramp == null ? 'Stairwell' : 'Stairwell and ramp'],
    ['Nearby zombies', c.zombies],
    ['Strength', statName(c.strength)], ['Weakness', statName(c.weakness)]
  ];
}

// Route distances round to 10 m, so an adjacent building reads "next door";
// the inspected building's own type has no other example on small maps.
function routeRows({ food, salvage, buildings }, archetype) {
  const distance = source => !source ? 'No route' : source.metres ? `${source.metres} m` : 'next door';
  const resource = source => source ? `${source.kind} · ${source.metres ? source.metres + ' m' : 'here'}` : 'No route';
  return [
    ['Food', resource(food)], ['Salvage', resource(salvage)],
    ...Object.keys(CONFIG.zombie.survival.city.hq).map(key => [useNames[key],
      !buildings[key] && key === archetype ? 'None other' : distance(buildings[key])])
  ];
}

// SPEC §19.3: what the player knows about the building, never more.
function statusRows(status) {
  const fn = status.function;
  return [
    ['Status', STATUS[status.status]?.word ?? status.status],
    ['Rooms checked', `${status.roomsSeen}/${status.roomsTotal}`],
    ...(fn ? [['Function', fn.text.endsWith(' · Workshop') ? fn.text.replace('Storage +', 'Storage ') :
      `${fn.text} · ${fn.active ? 'active' : 'when habitable'}`]] : []),
  ];
}

function addRows(section, rows) {
  for (const [label, value] of rows) {
    const row = document.createElement('div');
    row.className = 'result-row';
    row.append(label, document.createElement('b'));
    row.lastChild.textContent = value;
    section.append(row);
  }
}

export class SurvivalHud {
  constructor(view) {
    this.view = view;
    this.ui = view.ui;
    this.sidebar = field('status');
    this.objective = field('objectives');
    this.vitals = field('vitals');
    this.tacticalPrompt = field('prompt');
    this.alert = field('alert');
    this.vignette = view.layer.querySelector('.survival-vignette');
    this.interaction = view.layer.querySelector('.survival-interaction');
    this.progress = this.interaction.querySelector('progress');
    this.options = this.interaction.querySelector('[data-options]');
    this.need = this.interaction.querySelector('[data-need]');
    this.hint = view.layer.querySelector('.survival-hint');
    this.hud = view.layer.querySelector('.survival-hud');
    this.demolitionNotice = document.createElement('span');
    this.demolitionNotice.dataset.demolitionAlert = '';
    this.demolitionNotice.setAttribute('role', 'status');
    this.demolitionNotice.style.color = 'var(--red)';
    this.hud.append(this.demolitionNotice);
    this.fields = Object.fromEntries([...this.hud.querySelectorAll('[data-objective],[data-hp],[data-stamina],[data-carry],[data-followers],[data-clock]')]
      .map(el => [Object.keys(el.dataset)[0], el]));
    this.card = document.getElementById('zombie-inspection');
    // SPEC §21.6: the cutaway shows the roof (`roofs`) or a chosen storey
    // (`storeys`, id → storey index); with no choice, the player's storey.
    this.roofs = new Set();
    this.storeys = new Map();
    const levels = document.createElement('div');
    levels.className = 'survival-levels';
    levels.setAttribute('role', 'group');
    levels.setAttribute('aria-label', 'Tactical map level');
    view.listen(levels, 'click', event => {
      const button = event.target.closest('[data-level]');
      if (button) this.setLevel(button.dataset.level);
    });
    this.levels = levels;
    this.card.querySelector('h2').after(levels);
    view.listen(this.card.querySelector('#zombie-inspection-close'), 'click', () => this.card.close());
    view.listen(this.card, 'close', () => this.ui.syncPause());
    this.inspectButton = this.interaction.querySelector('button');
    view.listen(this.inspectButton, 'click', () => this.inspectTarget());
    this.reset();
  }

  get inspecting() { return this.card.open ? Number(this.card.dataset.id) : null; }

  reset() {
    this.card.close();
    this.roofs.clear();
    this.storeys.clear();
    this.sidebar.hidden = true;
    this.interaction.hidden = true;
    this.notice = null;
    this.prompt = this.objectives = '';
  }

  lookingAt() {
    const { state, player } = this.view;
    if (!player.alive || player.transition) return null;
    if (!player.layer) return this.ui.api.playerInteraction('inspect');
    // The simulation only offers ground interactions. On the roof the
    // building underfoot is still a valid subject for inspection.
    const z = state.zombie;
    const id = z.buildingAt[player.node % z.buildingAt.length];
    return z.candidates.find(c => c.id === id);
  }

  inspectTarget() {
    const target = this.lookingAt();
    if (target) this.inspectCandidate(target.id);
  }

  // Ground, one button per upper storey and Roof (data-level ground/1/2/3/roof).
  levelButtons(floors) {
    const names = ['ground', ...Array.from({ length: floors - 1 }, (_, i) => String(i + 1)), 'roof'];
    this.levels.replaceChildren(...names.map(level => {
      const button = document.createElement('button');
      button.type = 'button';
      button.dataset.level = level;
      button.textContent = level === 'ground' ? 'Ground' : level === 'roof' ? 'Roof' : level;
      return button;
    }));
  }

  // The level the card opens on: a choice made before, else the player's own.
  currentLevel(id) {
    if (this.roofs.has(id)) return 'roof';
    const z = this.view.state.zombie, chosen = this.storeys.get(id);
    const storey = chosen ?? (z.buildingAt[z.player.node % N] === id && levelOf(z.player.node) > 1 ? levelOf(z.player.node) - 1 : 0);
    return storey ? String(storey) : 'ground';
  }

  setLevel(level) {
    const id = this.inspecting;
    if (id == null) return;
    if (level === 'roof') this.roofs.add(id);
    else {
      this.roofs.delete(id);
      this.storeys.set(id, level === 'ground' ? 0 : Number(level));
    }
    this.markLevel(level);
  }

  markLevel(level) {
    for (const button of this.card.querySelectorAll('[data-level]'))
      button.setAttribute('aria-pressed', String(button.dataset.level === level));
  }

  inspectCandidate(id) {
    if (!this.view.canSwitch() || this.view.state.zombie.city.buildings[id - 1]?.demolished) return;
    const c = this.ui.api.inspectCandidate(id);
    if (!c.ok) return;
    this.view.release();
    this.card.dataset.id = id;
    this.card.querySelector('h2').textContent = buildingName(c);
    const stats = this.card.querySelector('.survival-stats');
    stats.classList.add('result-breakdown');
    const building = document.createElement('section');
    const routes = document.createElement('section');
    const heading = document.createElement('h3');
    heading.textContent = 'Nearest by route';
    routes.append(heading);
    const status = this.ui.api.buildingStatus(id);
    const summary = document.createElement('section');
    summary.className = 'survival-building-status';
    summary.dataset.status = status.status;
    summary.style.setProperty('--status', STATUS[status.status]?.color ?? '#999');
    addRows(summary, statusRows(status));
    const list = document.createElement('ul');
    list.className = 'survival-status-lines';
    for (const line of status.lines) list.append(Object.assign(document.createElement('li'), { textContent: line }));
    summary.append(list, this.orders(id, status), this.demolitionSection(id));
    addRows(building, inspectionRows(c));
    addRows(routes, routeRows(c.nearest, c.archetype));
    stats.replaceChildren(summary, building, routes);
    this.levelButtons(this.view.state.zombie.city.buildings[id - 1].floors);
    this.card.showModal();
    this.markLevel(this.currentLevel(id));
    this.card.scrollTop = 0;
    this.ui.syncPause();
  }

  demolitionSection(id) {
    const api = this.ui.api;
    const section = document.createElement('div');
    const heading = document.createElement('h3');
    const actions = document.createElement('div');
    actions.className = 'survival-orders';
    const warnings = document.createElement('ul');
    warnings.className = 'survival-demolition-warnings';
    warnings.style.color = 'var(--red)';
    section.append(heading, warnings, actions);
    const button = (method, label, click) => {
      const el = document.createElement('button');
      el.type = 'button';
      el.dataset.demolition = method;
      el.textContent = label;
      el.addEventListener('click', click);
      actions.append(el);
      return el;
    };
    const render = () => {
      const status = api.demolitionStatus(id);
      const d = status.active;
      heading.textContent = 'Demolition';
      actions.replaceChildren();
      warnings.replaceChildren();
      if (d) {
        const manual = d.method === 'manual';
        const alert = demolitionAlert(d);
        const label = manual ? 'Dismantling' : d.planted ? 'Charges planted' : 'Placing charges';
        actions.append(alert ? `${label} · ${alert}` : label);
        if (!d.planted) {
          const meter = document.createElement('progress');
          meter.max = d.required;
          meter.value = d.progress;
          meter.setAttribute('aria-label', label);
          actions.append(meter);
        }
        button('cancel', 'Cancel', () => {
          api.cancelDemolition(id);
          render();
        });
        return;
      }
      let confirming = null;
      const labels = { manual: 'Dismantle', controlled: `Place charges · ${status.controlled.cost} salvage` };
      for (const [method, label] of Object.entries(labels)) {
        if (!status[method].ok) {
          const refusal = document.createElement('span');
          refusal.textContent = `${label} — ${status[method].reason}`;
          actions.append(refusal);
          continue;
        }
        const el = button(method, label, () => {
          if (confirming === method) {
            const result = api.orderDemolition(id, method);
            render();
            if (!result.ok) warnings.append(result.reason);
            return;
          }
          confirming = method;
          for (const other of actions.querySelectorAll('button'))
            other.textContent = labels[other.dataset.demolition];
          el.textContent = 'Confirm';
          heading.textContent = `Demolition · ${label}`;
          warnings.replaceChildren(...status.warnings.map(textContent =>
            Object.assign(document.createElement('li'), { textContent })));
        });
      }
    };
    render();
    return section;
  }

  // Delegation from the card (SPEC §19.8): soldiers sweep, a civilian
  // barricades the next open entrance. Both go through the ordinary orders.
  orders(id, status) {
    const z = this.view.state.zombie, api = this.ui.api;
    const box = document.createElement('div');
    box.className = 'survival-orders';
    const soldiers = z.archers.filter(a => a.hp > 0).map(a => a.id);
    const civilian = z.civilians.find(c => c.alive !== false && c.job === 'idle' && !c.sheltered);
    const entrance = status.entrances.find(e => !e.secured && e.state === 'open');
    const add = (label, enabled, title, run) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = label;
      button.disabled = !enabled;
      if (title) button.title = title;
      this.view.listen(button, 'click', () => {
        const result = run();
        this.ui.notify(result?.ok ? `${label}: ordered` : result?.reason ?? 'Not possible', !result?.ok, 3000);
        if (result?.ok) this.card.close();
      });
      box.append(button);
    };
    if (!['cleared', 'secured', 'habitable', 'collapsed'].includes(status.status))
      add(`Clear with soldiers (${soldiers.length})`, soldiers.length > 0, soldiers.length ? '' : 'No deployed soldiers',
        () => api.orderClearBuilding(soldiers, id));
    if (entrance) add('Secure an entrance (civilian)', !!civilian && status.status === 'cleared',
      !civilian ? 'No idle civilian' : status.status !== 'cleared' ? 'Clear the building first' : '',
      () => api.orderSecureBuildingEntrance(civilian.id, id, entrance.index));
    return box;
  }

  // Inspection and claiming have their own controls. At a marked door,
  // reserve E for work when one of those actions would mask it.
  eTarget() {
    const api = this.ui.api;
    const target = api.playerInteraction();
    if (!['inspect', 'claim'].includes(target?.type)) return target;
    const b = this.view.state.zombie.city.buildings[target.id - 1];
    if (!b?.demolition || b.demolition.planted) return target;
    const work = api.playerInteraction(b.demolition.method === 'manual' ? 'dismantle' : 'charges');
    return work ?? target;
  }

  interact(key) {
    const action = key === 'f' ? this.stairsAction : alternate[key];
    const target = action ? this.ui.api.playerInteraction(action) : this.eTarget();
    if (!target || target.type === 'blocked' || target.type === 'claim' && target.reason) return;
    if (target.type === 'inspect') this.inspectCandidate(target.id);
    else this.ui.api.usePlayer(action ?? (['dismantle', 'charges'].includes(target.type) ? target.type : true));
  }

  get stairsAction() { return this.view.player.layer ? 'descend' : 'ascend'; }

  update() {
    const { state, player: p } = this.view;
    const z = state.zombie;
    this.sidebar.hidden = this.view.commander || !p.alive;
    this.target = this.eTarget();
    if (this.target?.type === 'dismantle')
      this.target.name = buildingName(z.city.buildings[this.target.id - 1]);
    this.prompt = promptText(this.target);
    const alerts = [];
    for (const b of z.city.buildings) {
      if (!b.demolition) continue;
      const alert = demolitionAlert(b.demolition);
      if (alert) alerts.push(`${buildingName(b)} · ${alert}`);
    }
    setText(this.demolitionNotice, alerts.join(' · '));
    this.objectives = this.ui.api.survivalObjectives().join(' · ');
    this.carry = `Carrying ${p.carry.salvage} salvage · ${p.carry.food} food`;
    this.hurt = Math.max(0, 1 - (state.time - (p.hurt?.time ?? -Infinity)) / .6);
    if (z.survivalNotice && z.survivalNotice !== this.notice) {
      this.notice = z.survivalNotice;
      if (this.notice.text) this.ui.notify(this.notice.text, false, 6000);
    }
    if (!this.sidebar.hidden) {
      setText(this.objective, this.objectives);
      setText(this.vitals, `HP ${Math.ceil(p.hp)}/${p.maxHp} · ${this.carry}`);
      setText(this.tacticalPrompt, this.prompt);
      if (this.hurt) alerts.unshift('You are under attack');
      setText(this.alert, alerts.join(' · '));
    }
  }

  updateFirstPerson(paused) {
    const { view, fields } = this;
    const { player: p, state } = view;
    const z = state.zombie;
    const target = this.target;
    const { manual } = this.ui.api.pauseState();
    setText(view.pause, manual ? 'Resume [P]' : 'Pause [P]');
    view.pause.setAttribute('aria-pressed', String(manual));
    this.hint.hidden = view.locked;
    setText(fields.objective, this.objectives);
    setText(fields.carry, this.carry);
    const followers = z.survivors.filter(g => g.state === 'following').reduce((sum, g) => sum + g.size, 0);
    setText(fields.followers, followers ? `Following · ${followers}` : '');
    const horde = z.horde;
    setText(fields.clock, paused ? 'Paused' : horde.active ? `Horde ${state.siegeIndex} attacking` :
      z.hq.established ? `Next horde in ${Math.ceil(horde.countdown)} s` : '');
    for (const [key, maximum] of [['hp', p.maxHp], ['stamina', p.maxStamina]]) {
      setText(fields[key], String(Math.ceil(p[key])));
      const meter = fields[key].nextElementSibling;
      meter.max = maximum;
      meter.value = p[key];
    }
    const transition = p.transition;
    const duration = transition?.duration ?? CONFIG.zombie.survival.player.transitionSeconds;
    view.fade.style.opacity = transition && transition.kind !== 'relocate'
      ? 1 - Math.abs(2 * transition.elapsed / duration - 1) : 0;
    this.vignette.style.opacity = this.hurt;
    if (this.hurt) this.vignette.style.setProperty('--bearing', vignetteDirection(p, p.hurt) + 'rad');
    const inspect = this.lookingAt();
    this.inspectButton.hidden = !inspect;
    const options = [];
    const here = z.buildingAt[p.node % z.buildingAt.length];
    if (here) options.push(statusLine(this.ui.api.buildingStatus(here), levelOf(p.node) > 1 ? levelOf(p.node) - 1 : 0));
    if (this.ui.api.playerInteraction('radio')) options.push('R — Radio');
    const stairs = target?.type === this.stairsAction ? target : this.ui.api.playerInteraction(this.stairsAction);
    if (stairs && target?.type !== stairs.type) options.push(p.layer ? 'F — Descend' : 'F — Ascend to roof');
    if (stairs?.reason) options.push(stairs.reason);
    if (!p.layer && !z.hq.established && target?.type !== 'claim') {
      const claim = this.ui.api.playerInteraction('claim');
      if (claim) options.push(claim.reason ?? 'C — Claim headquarters');
    }
    const secure = this.ui.api.playerInteraction('secure');
    if (secure && target?.type !== 'secure') options.push(secure.reason ? `G — ${secure.reason}` : `Hold G — Secure · ${secure.cost} salvage`);
    const group = z.survivors.find(g => g.state === 'contacted' && g.layer === p.layer &&
      Math.hypot(g.x - p.x, g.y - p.y) <= CONFIG.zombie.survival.contactRange);
    setText(this.need, group ? `${group.name} · ${needText(survivorNeed(state, group))}` : '');
    setText(this.options, options.join(' · '));
    this.progress.hidden = !target?.duration;
    if (target?.duration) this.progress.value = target.progress / target.duration;
    this.interaction.hidden = !inspect && !options.length && !group && !target?.duration;
    setText(view.prompt, this.prompt);
    view.prompt.hidden = !this.prompt;
    setText(view.fields.feedback, performance.now() < this.ui.messageUntil ? this.ui.message : '');
  }
}
