// Evidence for the keep redesign (DESIGN_DECISIONS 2026-12-28): the low roof
// rim, the garrison in its firing windows at every keep level, the garrison
// flag hoisted and struck, the commander's roof view, and the Tactical keep.
// Screenshots only; review cameras write the renderer pose directly.
import { test } from '@playwright/test';
import { pollPrecondition, precondition, readState } from '../e2e/helpers.js';

test.use({ viewport: { width: 1366, height: 768 } });

const frames = (page, n = 3) => page.evaluate(n => new Promise(r => {
  const step = () => (n-- > 0 ? requestAnimationFrame(step) : r());
  step();
}), n);

test('capture the keep windows, rim and flag at every level', async ({ page }, testInfo) => {
  await page.goto('/');
  await page.waitForFunction(() => window.__game && window.__zombieUi);
  const ok = await page.evaluate(() => {
    const game = window.__game;
    if (!game.api.selectStage('zombie', { settlementSeed: 20261228 })) return false;
    const z = game.state.zombie;
    z.fog.explored.fill(1); z.fog.revision++;
    if (z.fog.visible) z.fog.visible.fill(1);
    game.api.zombie.setPauseReason('manual', true);
    return true;
  });
  precondition(ok, 'a campaign started').toBe(true);
  await page.locator('#zombie-commander-switch').click();
  await pollPrecondition(() => readState(page, () => window.__commander.ready && window.__commander.stats().geometries > 0),
    'the 3D world has rendered').toBe(true);
  const shot = async name => {
    await frames(page, 4);
    precondition(await readState(page, () => window.__frameErrors), 'frames rendered without errors').toEqual([]);
    await page.screenshot({ path: testInfo.outputPath(`keep-${name}-1366x768.png`) });
  };
  const pose = view => page.evaluate(view => {
    const { keep } = window.__game.state.zombie;
    window.__zombieUi.perspective.renderer.pose = { ...view, x: keep.x + view.x, y: keep.y + view.y };
  }, view);
  const level = n => page.evaluate(async n => {
    const { syncGarrison } = await import('/src/sim/zombie/garrison.js');
    const { state } = window.__game, z = state.zombie;
    z.keep.level = n; z.structureRevision++;
    syncGarrison(state);
    return { level: n, manned: z.reserve.filter(a => a.hp > 0 && a.loophole !== undefined).length, reserve: z.reserve.length };
  }, n);
  for (let n = 1; n <= 5; n++) {
    console.log('[keep]', JSON.stringify(await level(n)));
    // South-west, a little above ground, looking at two faces.
    await pose({ x: -3.2, y: 6.6, h: .6, yaw: .55, pitch: .28 });
    await shot(`level${n}-outside`);
  }
  // Close on the south face windows with the garrison in them (level 5).
  await pose({ x: 1.5, y: 5.2, h: 1.4, yaw: 0, pitch: .3 });
  await shot('level5-windows-close');
  // The commander's own view from the roof spawn, and looking straight down
  // over the rim at the ground below the keep.
  await page.evaluate(async () => {
    const { commanderSpawn } = await import('/src/render/zombie3d/space.js');
    window.__zombieUi.perspective.renderer.pose = commanderSpawn(window.__game.state);
  });
  await shot('roof-spawn');
  await page.evaluate(() => { const r = window.__zombieUi.perspective.renderer; r.pose = { ...r.pose, pitch: -1.2 }; });
  await shot('roof-look-down');
  // Flag: raised (manned), then the garrison deployed out so it strikes.
  await pose({ x: -2.5, y: -2.5, h: 4.3, yaw: 2.35, pitch: -.05 });
  await shot('flag-raised');
  await page.evaluate(async () => {
    const { syncGarrison } = await import('/src/sim/zombie/garrison.js');
    const { state } = window.__game, z = state.zombie;
    for (const a of z.reserve) a.hp = 0;
    syncGarrison(state);
  });
  await page.waitForTimeout(2200); // timed-mechanic: the flag strikes over ~1.6 s
  await shot('flag-lowered');
  // Tactical keep, flag lowered then raised again.
  await page.locator('#zombie-tactical-switch').click();
  await page.evaluate(() => { const ui = window.__zombieUi; ui.camera.zoom = 2.6; ui.centerOn({ x: 31, y: 31 }); ui.update(0); ui.refresh(); });
  await frames(page, 4);
  await page.screenshot({ path: testInfo.outputPath('keep-tactical-flag-lowered-1366x768.png') });
  await page.evaluate(async () => {
    const { syncGarrison } = await import('/src/sim/zombie/garrison.js');
    const { state } = window.__game, z = state.zombie;
    for (const a of z.reserve) a.hp = a.maxHp ?? 30;
    syncGarrison(state);
  });
  await page.waitForTimeout(2200); // timed-mechanic: the flag hoists over ~1.6 s
  await page.screenshot({ path: testInfo.outputPath('keep-tactical-flag-raised-1366x768.png') });
  // Steel walls (junk ramparts), a gate, a stair and a concrete wall in Tactical.
  const refused = await page.evaluate(async () => {
    const game = window.__game, api = game.api.zombie, state = game.state, z = state.zombie, k = z.keep;
    const { setInstantConstruction } = await import('/src/sim/zombie/zombie.js');
    const { clearRubbleTile } = await import('/src/sim/zombie/terrain.js');
    setInstantConstruction(state);
    state.salvage = z.salvage = 99999;
    for (let y = k.y - 4; y <= k.y + k.h + 4; y++) for (let x = k.x - 4; x <= k.x + k.w + 4; x++) clearRubbleTile(state, x, y);
    z.rubbleRevision++;
    const by = k.y + k.h + 2, out = [];
    for (let x = k.x - 3; x <= k.x + k.w + 2; x++) if (!api.place(x === k.x + 1 ? 'gate' : 'wall', x, by).ok) out.push(x);
    for (let y = k.y - 2; y < by; y++) { api.place('highwall', k.x - 3, y); api.place('wall', k.x + k.w + 2, y); }
    api.place('stairs', k.x - 2, by, { dir: 'n' });
    const ui = window.__zombieUi; ui.camera.zoom = 2.2; ui.centerOn({ x: k.x + 1.5, y: k.y + 2 }); ui.update(0); ui.refresh();
    return out;
  });
  console.log('[keep] refused wall tiles', JSON.stringify(refused));
  await frames(page, 4);
  await page.screenshot({ path: testInfo.outputPath('keep-tactical-walls-1366x768.png') });
});
