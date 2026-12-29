import { CONFIG } from '../config.js';
import { survivorNeed } from '../sim/zombie/survival.js';
import { promptText, needText, useNames, vignetteDirection } from './zombie-survival-view.js';

const alternate = { r: 'radio', f: 'ascend', g: 'secure' };
const field = id => document.getElementById('zombie-survival-' + id);
const setText = (el, text) => { if (el.textContent !== text) el.textContent = text; };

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
    this.fields = Object.fromEntries([...this.hud.querySelectorAll('[data-objective],[data-hp],[data-stamina],[data-carry],[data-followers],[data-clock]')]
      .map(el => [Object.keys(el.dataset)[0], el]));
    this.card = document.getElementById('zombie-inspection');
    view.listen(this.card.querySelector('button'), 'click', () => this.card.close());
    view.listen(this.card, 'close', () => this.ui.syncPause());
    this.inspectButton = this.interaction.querySelector('button');
    view.listen(this.inspectButton, 'click', () => this.inspectTarget());
    this.reset();
  }

  get inspecting() { return this.card.open ? Number(this.card.dataset.id) : null; }

  reset() {
    this.card.close();
    this.sidebar.hidden = true;
    this.interaction.hidden = true;
    this.notice = null;
    this.prompt = this.objectives = '';
  }

  lookingAt() {
    const { state, renderer } = this.view;
    const hit = renderer?.target;
    const z = state.zombie;
    const candidate = z.candidates.find(c => hit && hit.x >= c.x && hit.x < c.x + c.w &&
      hit.y >= c.y && hit.y < c.y + c.h);
    return candidate ?? this.ui.api.playerInteraction('inspect');
  }

  inspectTarget() {
    const target = this.lookingAt();
    if (target) this.inspectCandidate(target.id);
  }

  inspectCandidate(id) {
    if (!this.view.canSwitch()) return;
    const c = this.ui.api.inspectCandidate(id);
    if (!c.ok) return;
    this.view.release();
    this.card.dataset.id = id;
    this.card.querySelector('h2').textContent = useNames[c.archetype];
    const rows = [
      ['Condition', Math.round(c.condition * 100) + '%'], ['Entrances', c.entrances],
      ['Housing', c.housing], ['Storage', c.storage], ['Window posts', c.windowPosts],
      ['Vision', (c.vision > 0 ? '+' : '') + c.vision],
      ['Nearby caches', c.resources.caches], ['Fertile tiles', c.resources.fertile],
      ['Salvage sites', c.resources.sites], ['Nearby zombies', c.zombies]
    ];
    const stats = this.card.querySelector('.survival-stats');
    stats.replaceChildren();
    for (const [label, value] of rows) {
      const row = document.createElement('div');
      row.className = 'result-row';
      row.append(label, document.createElement('b'));
      row.lastChild.textContent = value;
      stats.append(row);
    }
    for (const text of [c.strength, c.weakness]) {
      const line = document.createElement('p');
      line.textContent = text;
      stats.append(line);
    }
    this.card.showModal();
    this.ui.syncPause();
  }

  interact(key) {
    const action = alternate[key];
    const target = this.ui.api.playerInteraction(action);
    if (!target) return;
    if (target.type === 'inspect') this.inspectCandidate(target.id);
    else this.ui.api.usePlayer(action ?? true);
  }

  update() {
    const { state, player: p } = this.view;
    const z = state.zombie;
    this.sidebar.hidden = this.view.commander || !p.alive;
    this.target = this.ui.api.playerInteraction();
    this.prompt = promptText(this.target);
    this.objectives = this.ui.api.survivalObjectives().join(' · ');
    this.carry = `Carrying ${p.carry.salvage} salvage · ${p.carry.food} food`;
    this.hurt = Math.max(0, 1 - (state.time - (p.hurt?.time ?? -Infinity)) / .6);
    if (z.survivalNotice && z.survivalNotice !== this.notice) {
      this.notice = z.survivalNotice;
      this.ui.notify(this.notice.text, false, 6000);
    }
    if (!this.sidebar.hidden) {
      setText(this.objective, this.objectives);
      setText(this.vitals, `HP ${Math.ceil(p.hp)}/${p.maxHp} · ${this.carry}`);
      setText(this.tacticalPrompt, this.prompt);
      setText(this.alert, this.hurt ? 'You are under attack' : '');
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
    view.fade.style.opacity = p.transition && p.transition.kind !== 'relocate'
      ? 1 - Math.abs(2 * p.transition.elapsed / CONFIG.zombie.survival.player.transitionSeconds - 1) : 0;
    this.vignette.style.opacity = this.hurt;
    if (this.hurt) this.vignette.style.setProperty('--bearing', vignetteDirection(p, p.hurt) + 'rad');
    const inspect = this.lookingAt();
    this.inspectButton.hidden = !inspect;
    const options = [];
    if (this.ui.api.playerInteraction('radio')) options.push('R — Radio');
    if (target?.type !== 'ascend' && this.ui.api.playerInteraction('ascend')) options.push('F — Ascend');
    const secure = this.ui.api.playerInteraction('secure');
    if (secure && target?.type !== 'secure') options.push(`Hold G — Secure · ${secure.cost} salvage`);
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
