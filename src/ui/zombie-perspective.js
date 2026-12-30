import { describeTarget, overview } from './commander-hud.js';
import { isGate } from '../sim/zombie/graph.js';
import { commanderPrompt, commanderFade } from '../render/zombie3d/space.js';
import { SurvivalHud } from './zombie-survival-hud.js';
import { CONFIG } from '../config.js';

const startKey = 'canyonKeep.zombie.perspective';
const sensitivityKey = 'canyonKeep.commander.sensitivity';
const effectsKey = 'canyonKeep.commander.highEffects';
const crosshair = { x: 0, y: 0 };

function read(key) {
  try { return localStorage.getItem(key); } catch { return null; }
}

function write(key, value) {
  try { localStorage.setItem(key, value); } catch { /* Storage may be disabled. */ }
}

function webGLAvailable() {
  try {
    const gl = document.createElement('canvas').getContext('webgl2');
    gl?.getExtension('WEBGL_lose_context')?.loseContext();
    return !!gl;
  } catch { return false; }
}

const formField = el => el?.isContentEditable || /^(INPUT|SELECT|TEXTAREA)$/.test(el?.tagName);

export class ZombiePerspective {
  constructor(ui) {
    this.ui = ui;
    this.layer = document.getElementById('zombie-commander');
    this.canvas = this.layer.querySelector('canvas');
    this.button = document.getElementById('zombie-commander-switch');
    this.pause = this.layer.querySelector('#zombie-commander-pause');
    this.loading = this.layer.querySelector('.commander-loading');
    this.hint = this.layer.querySelector('.commander-hint');
    this.prompt = this.layer.querySelector('.commander-prompt');
    this.fade = this.layer.querySelector('.commander-fade');
    this.alarm = this.layer.querySelector('#zombie-commander-alarm');
    this.classicButton = this.button.innerHTML;
    this.classicTitle = this.button.title;
    this.classicLabel = this.canvas.getAttribute('aria-label');
    this.fields = Object.fromEntries([...this.layer.querySelectorAll('[data-keep],[data-stock],[data-horde],[data-population],[data-military],[data-alerts],[data-selection],[data-target],[data-command],[data-feedback]')]
      .map(el => [Object.keys(el.dataset)[0], el]));
    this.selected = new Set();
    this.clearSelection();
    this.effects = ui.el.menu.querySelector('.commander-effects input');
    this.autoEffects = read(effectsKey) == null;
    this.effects.checked = read(effectsKey) === 'true';
    this.fastFrames = 0;
    this.sensitivity = ui.el.menu.querySelector('input[type="range"]');
    this.sensitivity.value = read(sensitivityKey) || '1';
    this.preference = read(startKey);
    this.perspective = 'tactical';
    this.reason = webGLAvailable() ? '' : 'WebGL 2 is unavailable on this device.';
    this.button.disabled = !!this.reason;
    this.button.title = this.reason;
    this.keys = new Set();
    this.listeners = 0;
    this.renderers = 0;
    this.listen(this.button, 'click', () => this.toggle());
    this.listen(this.layer.querySelector('#zombie-tactical-switch'), 'click', () => this.toggle());
    this.listen(this.pause, 'click', () => {
      if (this.canSwitch()) this.ui.action('pause');
    });
    this.listen(this.alarm, 'click', () => {
      if (this.canSwitch()) this.ui.action('alarm');
    });
    this.listen(this.effects, 'change', () => {
      this.autoEffects = false;
      write(effectsKey, String(this.effects.checked));
    });
    this.listen(this.sensitivity, 'input', () => write(sensitivityKey, this.sensitivity.value));
    this.listen(this.canvas, 'click', e => {
      if (!this.ready || !this.canSwitch()) return;
      if (this.locked && this.player) this.ui.api.swingPlayer();
      else if (this.locked) this.click(this.renderer.target, e.shiftKey);
      else this.canvas.requestPointerLock?.()?.catch(() => {});
    });
    this.listen(this.canvas, 'contextmenu', e => {
      e.preventDefault();
      if (this.canSwitch()) this.clearSelection();
    });
    this.listen(document, 'pointerlockchange', () => {
      if (this.locked && (!this.commander || !this.canSwitch())) this.release();
      this.hint.hidden = this.locked;
      this.pointer = null;
    });
    this.listen(document, 'mousemove', e => {
      if (this.locked && this.commander && this.canSwitch()) {
        if (this.player) this.look(e.movementX, e.movementY);
        else this.renderer?.look(e.movementX, e.movementY, this.sensitivity.valueAsNumber);
      } else if (this.commander && e.target === this.canvas) {
        this.pointer = { x: 2 * e.offsetX / this.canvas.clientWidth - 1, y: 1 - 2 * e.offsetY / this.canvas.clientHeight };
      } else {
        this.pointer = null;
      }
    });
    this.listen(window, 'blur', () => this.release());
    this.listen(document, 'visibilitychange', () => this.release());
    this.listen(this.canvas, 'webglcontextlost', () => this.fail('WebGL context lost.'));
    this.survivalHud = new SurvivalHud(this);

    const controller = this;
    const current = () => controller.commander ? controller.renderer?.world : ui.survivalMap;
    this.survivalHarness = Object.freeze({
      get view() { return controller.player ? controller.state.zombie.view : null; },
      get ready() { return !!controller.player && (controller.commander ? controller.ready : !!ui.survivalMap); },
      get player() { return structuredClone(controller.player); },
      get camera() { return controller.commander && controller.player ? structuredClone(controller.renderer?.pose ?? null) : null; },
      get viewmodelVisible() { return !!(controller.commander && controller.renderer?.viewmodel?.group.visible); },
      get swingPhase() { return controller.commander ? controller.renderer?.swingPhase ?? null : null; },
      get prompt() { return controller.survivalHud.prompt; },
      get objectives() { return controller.survivalHud.objectives; },
      get counts() { return structuredClone(current()?.counts ?? {}); },
      get roofs() { return [...controller.survivalHud.roofs]; },
      get storeys() { return Object.fromEntries(controller.survivalHud.storeys); },
      get marker() { return controller.commander ? null : structuredClone(ui.survivalMap?.player ?? null); },
      get fortressDrawn() { return controller.commander ? !!controller.renderer?.world && !controller.renderer.world.survival : !!ui.survivalMap?.fortress; },
      get inspecting() { return controller.inspecting; }
    });
    this.harness = Object.freeze({
      get perspective() { return controller.perspective; },
      get ready() { return controller.ready; },
      get failed() { return !!controller.reason; },
      get reason() { return controller.reason; },
      pose: () => this.renderer?.pose ? { ...this.renderer.pose } : null,
      unitPosition: id => {
        const p = this.renderer?.entities?.tracks.get(id)?.position;
        return p ? { x: p.x, y: p.y, z: p.z } : null;
      },
      zombieIds: () => [...(this.renderer?.entities?.tracks.values() ?? [])].filter(t => t.type === 'zombie').map(t => t.unit.id),
      worldRevision: () => this.renderer?.world?.revision ?? null,
      selection: () => ({ kind: this.selectionKind, ids: [...this.selected] }),
      target: () => {
        const hit = this.renderer?.target;
        return hit ? { kind: hit.kind, id: hit.id, x: hit.x, y: hit.y, layer: hit.layer } : null;
      },
      clickUnit: (id, shift = false) => this.click(this.renderer?.unitHit(id), shift),
      clickTile: (x, y, layer = 0) => this.click(this.renderer?.tileHit(x, y, layer)),
      stats: () => ({
        geometries: 0, textures: 0, programs: 0, drawCalls: 0, frameMs: 0, ...this.renderer?.stats(),
        listeners: this.listeners, renderers: this.renderers
      })
    });
  }

  listen(target, type, handler) {
    target.addEventListener(type, handler);
    this.listeners++;
  }

  get commander() { return this.perspective === 'commander'; }
  get player() { return this.state?.zombie.player ?? null; }
  get inspecting() { return this.survivalHud.inspecting; }
  get survivalAvailable() { return !this.reason && !window.__forceNo3D && new URLSearchParams(location.search).get('no3d') !== '1'; }
  get locked() { return document.pointerLockElement === this.canvas; }
  get ready() { return !!this.renderer?.pose && !this.reason; }
  get startView() { return !this.reason && this.preference === 'commander' ? 'commander' : 'tactical'; }

  remember(value) {
    this.preference = value;
    write(startKey, value);
  }

  canSwitch() {
    const ui = this.ui;
    return ui.active() && this.inspecting == null && ui.state.phase === 'live' && !ui.menuOpen && ui.el.menu.hidden &&
      ui.el.modal.hidden && !ui.personnelModal && !ui.startReserveModal && !ui.preparationFinish;
  }

  release() {
    this.keys.clear();
    this.pendingLook = null;
    if (this.player && this.state === this.ui.state && this.commander) this.ui.api.setPlayerInput({});
    if (this.locked) document.exitPointerLock();
  }

  toggle() {
    if (!this.canSwitch() || this.reason) return false;
    this.show(!this.commander);
    return true;
  }

  show(commander) {
    this.release();
    if (this.player && this.state === this.ui.state && this.state.phase === 'live') {
      this.ui.api.setPlayerView(commander ? 'first-person' : 'tactical');
      this.ui.survivalMap = null;
      if (!commander) this.renderer?.clear();
    }
    this.pointer = null;
    this.clearSelection();
    this.perspective = commander ? 'commander' : 'tactical';
    this.layer.hidden = !commander;
    document.body.classList.toggle('commander-mode', commander);
    if (commander) {
      this.loading.hidden = this.ready;
      this.canvas.focus({ preventScroll: true });
      if (!this.loadingModule) this.loadingModule = this.load();
    } else if (this.ui.active() && this.canSwitch()) {
      this.ui.canvas.focus({ preventScroll: true });
    }
  }

  async load() {
    try {
      if (window.__forceNo3D || new URLSearchParams(location.search).get('no3d') === '1') {
        throw new Error('WebGL is unavailable.');
      }
      const { CommanderRenderer } = await import('../render/zombie3d/commander.js');
      if (this.reason) return;
      this.renderer = new CommanderRenderer(this.canvas);
      this.renderers++;
    } catch (error) {
      this.fail(error.message);
    }
  }

  fail(reason) {
    if (this.reason) return;
    this.reason = reason || '3D initialisation failed.';
    this.button.disabled = true;
    this.button.title = this.reason;
    this.show(false);
    this.renderer?.clear();
    if (this.ui.active()) this.ui.notify('Commander view unavailable · ' + this.reason, true, 6000);
  }

  // Called after the existing menu and confirmation handlers. Returning true
  // consumes the tactical key map, independently of native browser defaults.
  keydown(e) {
    if (this.inspecting != null) return true;
    if (e.key === 'Tab' && !e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey && !e.repeat &&
        !formField(e.target) && !formField(document.activeElement) && this.toggle()) {
      e.preventDefault();
      return true;
    }
    if (!this.commander) return false;
    if (e.key === 'Escape' && !this.locked) {
      e.preventDefault();
      if (this.ui.api.results()) this.ui.action('continue');
      else this.ui.openMenu();
    }
    if (!this.canSwitch() || e.ctrlKey || e.altKey || e.metaKey || formField(e.target)) return true;
    const key = e.key.toLowerCase();
    if (this.player) {
      if (['w', 'a', 's', 'd', 'shift'].includes(key)) {
        this.keys.add(key);
        this.sendMovement();
      }
      if (!e.repeat && key === 'p') this.ui.action('pause');
      if (!e.repeat && key === 'i') this.survivalHud.inspectTarget();
      if (!e.repeat && ['e', 'r', 'f', 'g', 'c'].includes(key)) this.survivalHud.interact(key);
      return true;
    }
    if (['w', 'a', 's', 'd', 'shift'].includes(key)) this.keys.add(key);
    if (!e.repeat && (key === 'e' || key === 'k')) this.renderer?.access(key === 'k');
    if (!e.repeat && key === 'p') this.ui.action('pause');
    if (['1', '2', '4'].includes(key)) this.ui.action('speed', key);
    if (!e.repeat && ['5', '6', '7', '8'].includes(key)) {
      const hit = this.renderer?.target;
      const index = Number(key) - 5;
      if (this.actions(hit)?.actions[index]) this.click(hit, false, index);
    }
    return true;
  }

  keyup(e) {
    const key = e.key.toLowerCase();
    if (this.keys.delete(key) && this.player) this.sendMovement();
    if (this.player && this.commander && ['e', 'g'].includes(key)) this.ui.api.usePlayer(false);
  }

  sendMovement() {
    const { keys } = this;
    this.ui.api.setPlayerInput({
      forward: Number(keys.has('w')) - Number(keys.has('s')),
      strafe: Number(keys.has('d')) - Number(keys.has('a')),
      sprint: keys.has('shift'), ...this.pendingLook
    });
  }

  look(dx, dy) {
    if (this.player.transition || this.ui.api.pauseState().paused) return;
    const rate = CONFIG.zombie.commander.lookSensitivity * this.sensitivity.valueAsNumber;
    const limit = 85 * Math.PI / 180;
    const { yaw, pitch } = this.pendingLook ?? this.player;
    this.pendingLook = { yaw: yaw + dx * rate, pitch: Math.max(-limit, Math.min(limit, pitch - dy * rate)) };
    this.lookTick = this.state.tick;
    this.sendMovement();
  }

  inspectCandidate(id) {
    this.survivalHud.inspectCandidate(id);
  }

  leaveCampaign() {
    if (!this.state) return;
    if (this.player) {
      this.survivalHud.reset();
      this.ui.survivalMap = null;
      this.button.innerHTML = this.classicButton;
      this.button.title = this.reason || this.classicTitle;
      this.canvas.setAttribute('aria-label', this.classicLabel);
      this.layer.classList.remove('survival');
    }
    if (this.commander) this.show(false);
    this.renderer?.clear();
    this.state = null;
  }

  draw(state, elapsed, fraction = 1) {
    if (state !== this.state) {
      this.leaveCampaign();
      this.state = state;
      if (this.player) {
        this.layer.classList.add('survival');
        this.button.innerHTML = 'First person <kbd>Tab</kbd>';
        this.button.title = this.reason || 'Return to your player';
        this.canvas.setAttribute('aria-label', 'Survival. WASD walk, Shift sprint, click swing, E interact, I inspect.');
        this.release();
      }
      const startFirst = this.player ? state.zombie.view !== 'tactical' && this.survivalAvailable : this.startView === 'commander';
      if (state.phase === 'live' && startFirst) this.show(true);
      else if (this.player && state.phase === 'live') this.ui.api.setPlayerView('tactical');
      if (this.reason && !this.renderer) this.ui.notify('Commander view unavailable · ' + this.reason, true, 6000);
    }
    this.button.hidden = state.phase !== 'live';
    if (state.phase !== 'live' && this.commander) this.show(false);
    if (this.player) {
      if (this.lookTick !== state.tick) this.pendingLook = null;
      this.survivalHud.update();
    }
    if (!this.commander) return false;
    if (this.renderer) {
      try {
        const start = performance.now();
        const paused = this.ui.api.pauseState().paused;
        this.renderer.setHighEffects(this.effects.checked);
        if (!this.player) this.renderer.walk(this.keys, elapsed);
        this.renderer.draw(state, elapsed, paused ? 1 : fraction, this.selected, this.player || this.locked ? crosshair : this.pointer);
        for (const id of this.selected) {
          const track = this.renderer.entities.tracks.get(id);
          if (!track || track.unit !== track.source) this.selected.delete(id);
        }
        if (!this.selected.size) this.selectionKind = null;
        if (this.player) this.survivalHud.updateFirstPerson(paused);
        else this.updateHud();
        if (!paused) this.adjustEffects(elapsed, performance.now() - start);
        this.loading.hidden = true;
      } catch (error) {
        this.fail(error.message);
      }
    }
    return this.commander;
  }

  adjustEffects(elapsed, drawMs) {
    if (!this.autoEffects) return;
    // Give the first render and shader compilation time to settle before
    // enabling expensive effects. A sustained slowdown ends the trial.
    if (!this.effects.checked) {
      this.fastFrames = elapsed < .0175 && drawMs < 10 ? this.fastFrames + 1 : 0;
      if (this.fastFrames >= 90) this.effects.checked = true;
    } else {
      this.slowFrames = elapsed > .019 ? (this.slowFrames ?? 0) + 1 : 0;
      if (this.slowFrames >= 10) {
        this.effects.checked = false;
        this.autoEffects = false;
      }
    }
  }

  clearSelection() {
    this.selected.clear();
    this.selectionKind = null;
  }

  actions(hit) {
    if (this.selectionKind !== 'civilian' || hit?.x == null || isGate(hit.piece) || hit.piece?.type === 'drawbridge') return null;
    return this.ui.civilianActionsAt(hit, hit.layer, [...this.selected]);
  }

  click(hit, shift = false, index = 0) {
    if (!hit || !this.commander || !this.ready || !this.canSwitch() || this.state !== this.ui.state) return false;
    const { kind, id, piece } = hit;
    if (kind === 'civilian' || kind === 'soldier') {
      if (hit.garrison) {
        this.ui.notify('Deploy this defender from the keep in Tactical');
        return true;
      }
      if (!shift || this.selectionKind !== kind) this.clearSelection();
      if (this.selected.has(id)) this.selected.delete(id);
      else if (this.selected.size < 8) this.selected.add(id);
      else this.ui.notify('Select up to 8 units');
      this.selectionKind = this.selected.size ? kind : null;
    } else if (isGate(piece) || piece?.type === 'drawbridge') {
      this.ui.action(isGate(piece) ? 'gate' : 'drawbridge', undefined, false, piece);
    } else if (hit.x != null && this.selectionKind === 'soldier') {
      this.ui.orderSoldiers([...this.selected], hit, hit.layer);
    } else if (hit.x != null && this.selectionKind === 'civilian') {
      const { actions, reason } = this.actions(hit);
      const action = actions[index];
      if (action) this.ui.runCivilianOrder(action.order, hit, action, [...this.selected]);
      else this.ui.notify(reason ?? 'Civilians cannot do anything there');
    }
    return true;
  }

  commandLabel(hit) {
    if (!hit || hit.kind === 'zombie') return '';
    if (hit.unit) return hit.garrison ? '' : 'Click: Select · Shift-click: Group';
    if (isGate(hit.piece)) return hit.piece.mode === 'open' ? 'Click: Automatic gate' : 'Click: Hold gate open';
    if (hit.piece?.type === 'drawbridge') return 'Click: ' + (hit.piece.raised ? 'Lower' : 'Raise') + ' drawbridge';
    if (this.selectionKind === 'soldier') return 'Click: Post here';
    const options = this.actions(hit);
    if (!options) return '';
    if (!options.actions.length) return options.reason;
    const labels = options.actions.map((a, i) => `[${i + 5}] ${a.label}`);
    return 'Click: ' + options.actions[0].label + (labels.length > 1 ? '\n' + labels.join('\n') : '');
  }

  updateHud() {
    const hit = this.renderer.target;
    const prompt = commanderPrompt(this.state, this.renderer.pose);
    if (this.prompt.textContent !== prompt) this.prompt.textContent = prompt;
    this.prompt.hidden = !prompt;
    this.fade.style.opacity = commanderFade(this.renderer.pose);
    const { ui } = this;
    const pause = ui.api.pauseState();
    const alarm = !!ui.state.zombie.alarm?.active;
    const labels = {
      ...overview(ui),
      selection: this.selected.size ? `Selected · ${this.selectionKind} ${[...this.selected].map(id => '#' + id).join(', ')}` : '',
      target: describeTarget(ui, hit),
      command: this.commandLabel(hit),
      feedback: performance.now() < ui.messageUntil ? ui.message : ''
    };
    for (const [key, text] of Object.entries(labels)) {
      if (this.fields[key].textContent !== text) this.fields[key].textContent = text;
    }
    const pauseText = pause.manual ? 'Resume [P]' : 'Pause [P]';
    if (this.pause.textContent !== pauseText) this.pause.textContent = pauseText;
    const alarmText = alarm ? 'All clear' : 'Alarm';
    if (this.alarm.textContent !== alarmText) this.alarm.textContent = alarmText;
    this.pause.setAttribute('aria-pressed', String(pause.manual));
    this.alarm.setAttribute('aria-pressed', String(alarm));
  }
}
