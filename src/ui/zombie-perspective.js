const startKey = 'canyonKeep.zombie.perspective';
const sensitivityKey = 'canyonKeep.commander.sensitivity';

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
    this.keep = this.layer.querySelector('[data-keep]');
    this.stock = this.layer.querySelector('[data-stock]');
    this.horde = this.layer.querySelector('[data-horde]');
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
    this.listen(this.sensitivity, 'input', () => write(sensitivityKey, this.sensitivity.value));
    this.listen(this.canvas, 'click', () => {
      if (!this.ready || !this.canSwitch() || this.locked) return;
      this.canvas.requestPointerLock?.()?.catch(() => {});
    });
    this.listen(document, 'pointerlockchange', () => {
      if (this.locked && (!this.commander || !this.canSwitch())) this.release();
      this.hint.hidden = this.locked;
    });
    this.listen(document, 'mousemove', e => {
      if (this.locked && this.commander && this.canSwitch()) {
        this.renderer?.look(e.movementX, e.movementY, this.sensitivity.valueAsNumber);
      }
    });
    this.listen(window, 'blur', () => this.release());
    this.listen(document, 'visibilitychange', () => this.release());
    this.listen(this.canvas, 'webglcontextlost', () => this.fail('WebGL context lost.'));

    const controller = this;
    this.harness = Object.freeze({
      get perspective() { return controller.perspective; },
      get ready() { return controller.ready; },
      get failed() { return !!controller.reason; },
      get reason() { return controller.reason; },
      pose: () => this.renderer?.pose ? { ...this.renderer.pose } : null,
      stats: () => ({
        geometries: 0, textures: 0, programs: 0, ...this.renderer?.stats(),
        listeners: this.listeners, renderers: this.renderers
      })
    });
  }

  listen(target, type, handler) {
    target.addEventListener(type, handler);
    this.listeners++;
  }

  get commander() { return this.perspective === 'commander'; }
  get locked() { return document.pointerLockElement === this.canvas; }
  get ready() { return !!this.renderer?.pose && !this.reason; }
  get startView() { return !this.reason && this.preference === 'commander' ? 'commander' : 'tactical'; }

  remember(value) {
    this.preference = value;
    write(startKey, value);
  }

  canSwitch() {
    const ui = this.ui;
    return ui.active() && ui.state.phase === 'live' && !ui.menuOpen && ui.el.menu.hidden &&
      ui.el.modal.hidden && !ui.personnelModal && !ui.startReserveModal && !ui.preparationFinish;
  }

  release() {
    this.keys.clear();
    if (this.locked) document.exitPointerLock();
  }

  toggle() {
    if (!this.canSwitch() || this.reason) return false;
    this.show(!this.commander);
    return true;
  }

  show(commander) {
    this.release();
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
    if (['w', 'a', 's', 'd'].includes(key)) this.keys.add(key);
    if (key === 'k') this.renderer?.reset();
    if (!e.repeat && key === 'p') this.ui.action('pause');
    if (['1', '2', '4'].includes(key)) this.ui.action('speed', key);
    return true;
  }

  keyup(e) {
    this.keys.delete(e.key.toLowerCase());
  }

  leaveCampaign() {
    if (!this.state) return;
    if (this.commander) this.show(false);
    this.renderer?.clear();
    this.state = null;
  }

  draw(state, elapsed) {
    if (state !== this.state) {
      this.leaveCampaign();
      this.state = state;
      if (state.phase === 'live' && this.startView === 'commander') this.show(true);
      if (this.reason && !this.renderer) this.ui.notify('Commander view unavailable · ' + this.reason, true, 6000);
    }
    this.button.hidden = state.phase !== 'live';
    if (state.phase !== 'live' && this.commander) this.show(false);
    if (!this.commander) return false;
    this.updateHud(state);
    if (this.renderer) {
      try {
        this.renderer.walk(this.keys, elapsed);
        this.renderer.draw(state, elapsed);
        this.loading.hidden = true;
      } catch (error) {
        this.fail(error.message);
      }
    }
    return this.commander;
  }

  updateHud(state) {
    const { keep, debug } = state.zombie;
    const pause = this.ui.api.pauseState();
    const horde = this.ui.api.hordeStatus();
    const seconds = Math.max(0, Math.ceil(horde.countdown));
    const clock = Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
    const labels = [
      [this.keep, `Keep L${keep.level} · ${Math.ceil(keep.hp)}/${keep.maxHp} HP`],
      [this.stock, `Salvage ${debug?.unlimitedSalvage ? '∞' : Math.floor(state.salvage)} · Food ${this.ui.economy.food}`],
      [this.horde, horde.active ? 'Horde active' : 'Horde in ' + clock],
      [this.pause, pause.manual ? 'Resume [P]' : 'Pause [P]']
    ];
    for (const [element, text] of labels) {
      if (element.textContent !== text) element.textContent = text;
    }
    this.pause.setAttribute('aria-pressed', String(pause.manual));
  }
}
