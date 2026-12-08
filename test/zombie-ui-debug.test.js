import test from 'node:test';
import assert from 'node:assert/strict';
import { DebugPanel } from '../src/ui/zombie-debug-panel.js';
import { zombieGame } from './zombie-helpers.js';

function fixture(t) {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'document'), elements = new Map(), inputs = new Map();
  const element = () => ({ hidden: false, innerHTML: '', addEventListener() {}, contains: () => false, querySelector: key => inputs.get(key) ?? null });
  Object.defineProperty(globalThis, 'document', { configurable: true, value: { activeElement: null, getElementById(id) { if (!elements.has(id)) elements.set(id, element()); return elements.get(id); } } });
  t.after(() => { if (original) Object.defineProperty(globalThis, 'document', original); else delete globalThis.document; });
  const g = zombieGame(), results = [];
  let selection = null;
  const ui = { api: g.api, get state() { return g.state; }, active: () => true, save() {}, update() {}, refresh() {}, handleResult: result => results.push(result), selectedStructure: () => selection };
  return { g, panel: new DebugPanel(ui), inputs, results, select(piece) { selection = piece; } };
}

test('zombie debug UI: economy tools operate only on the sandbox and restore the campaign', t => {
  const { g, panel, inputs, results, select } = fixture(t), campaign = g.state;
  const saved = g.api.saveZombie();
  panel.toggle(true); panel.action('instantBuild');
  assert.equal(panel.instantBuild, false);
  panel.action('enter'); panel.action('instantBuild');
  assert.equal(panel.instantBuild, true);
  assert.notEqual(g.state, campaign);
  panel.action('unlimitedFood');
  assert.equal(g.api.debugStatus().unlimitedFood, false);
  panel.action('ignoreLabour');
  assert.equal(g.api.debugStatus().ignoreLabour, true);
  inputs.set('[data-debug="civilianCount"]', { value: '2' });
  inputs.set('[data-debug="civilianJob"]', { value: 'construction' });
  panel.action('addCivilians');
  assert.equal(g.z.civilians.length, 8);
  const project = g.api.plan('granary', 20, 20);
  assert.equal(project.ok, true);
  assert.equal(g.api.approveProject(project.id).ok, true);
  panel.action('completeConstruction');
  const granary = g.z.structures.find(s => s.type === 'granary');
  assert.ok(granary);
  select(granary);
  panel.action('damageBuilding');
  assert.equal(results.at(-1).ok, true);
  panel.action('destroyBuilding');
  assert.equal(granary.destroyed, true);
  panel.action('evacuate');
  assert.equal(results.at(-1).ok, true);
  panel.action('exit');
  assert.equal(panel.instantBuild, false);
  assert.equal(g.state, campaign);
  assert.equal(g.api.saveZombie(), saved);
});

test('zombie debug UI: route toggles are read-only and only visible with the drawer open', t => {
  const { g, panel } = fixture(t), saved = g.api.saveZombie();
  panel.toggle(true);
  for (const layer of ['workers', 'supply', 'construction']) panel.action('economyLayer', layer);
  assert.deepEqual(panel.economyView(), { workers: true, supply: true, construction: true });
  assert.match(panel.el.controls.innerHTML, /Worker commutes/);
  assert.match(panel.el.controls.innerHTML, /Food supply routes/);
  assert.match(panel.el.controls.innerHTML, /Construction access/);
  panel.toggle(false);
  assert.deepEqual(panel.economyView(), { workers: false, supply: false, construction: false });
  assert.equal(g.api.saveZombie(), saved);
});
