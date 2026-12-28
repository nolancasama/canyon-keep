import { test } from '@playwright/test';
import { pollPrecondition, precondition, readState } from '../e2e/helpers.js';

// Art review evidence for Commander Mode: a fortress on an urban campaign
// seen from fixed review cameras outside the keep. The review camera writes
// the renderer's pose directly (the commander itself can only walk the roof);
// it is evidence for human/controller review, not a gameplay path.
test.use({ viewport: { width: 1366, height: 768 } });

const views = {
  'gate-approach': { x: 32.5, y: 41.5, h: 0, yaw: 0, pitch: .12 },
  'aerial': { x: 40.5, y: 42.5, h: 5, yaw: -.75, pitch: -.42 },
  'ruined-street': { x: 13.5, y: 18.5, h: .3, yaw: 2.2, pitch: -.02 },
  'wall-walk': { x: 29.5, y: 36.5, h: 2, yaw: .2, pitch: -.05 },
};

test('capture the fortress from outside review cameras', async ({ page }, testInfo) => {
  await page.goto('/');
  await page.waitForFunction(() => window.__game && window.__zombieUi);
  const placed = await page.evaluate(async () => {
    const game = window.__game, api = game.api.zombie;
    if (!game.api.selectStage('zombie', { settlementSeed: 20261223 })) return 'no campaign';
    const state = game.state, z = state.zombie;
    const { setInstantConstruction } = await import('/src/sim/zombie/zombie.js');
    setInstantConstruction(state);
    z.salvage = state.salvage = 99999;
    const { keep } = z;
    // Clear the ground the fixture builds on, as civilians would.
    const { clearRubbleTile } = await import('/src/sim/zombie/terrain.js');
    for (let y = keep.y - 6; y <= keep.y + keep.h + 6; y++) for (let x = keep.x - 6; x <= keep.x + keep.w + 6; x++) clearRubbleTile(state, x, y);
    z.rubbleRevision++;
    const by = keep.y + keep.h + 2, results = [];
    const place = (type, x, y) => results.push([type, x, y, api.place(type, x, y).ok]);
    for (let x = keep.x - 3; x <= keep.x + keep.w + 2; x++) place(x === keep.x + 1 ? 'gate' : 'wall', x, by);
    for (let y = keep.y - 2; y < by; y++) { place('highwall', keep.x - 3, y); place('wall', keep.x + keep.w + 2, y); }
    place('stairs', keep.x - 2, by);
    place('walkway', keep.x + keep.w + 1, keep.y);
    for (let x = keep.x - 1; x <= keep.x + 3; x++) place('ditch', x, by + 2);
    place('house', keep.x + keep.w + 4, keep.y + 1);
    place('farm', keep.x - 6, keep.y + 2);
    const damaged = z.structures.find(s => s.type === 'wall' && s.y === by && s.x === keep.x + keep.w + 1);
    if (damaged) damaged.hp *= .4;
    z.structureRevision++;
    game.api.zombie.setPauseReason('manual', true);
    return results.filter(r => !r[3]).map(r => r.slice(0, 3).join(':'));
  });
  precondition(Array.isArray(placed), 'the urban fortress fixture was built').toBe(true);
  console.log('[art] refused placements:', placed.join(' ') || 'none');
  await page.locator('#zombie-commander-switch').click();
  await pollPrecondition(() => readState(page, () => window.__commander.ready && window.__commander.stats().geometries > 0),
    'the 3D world has rendered').toBe(true);
  for (const [name, view] of Object.entries(views)) {
    await page.evaluate(view => {
      const { keep } = window.__game.state.zombie;
      const r = window.__zombieUi.perspective.renderer;
      r.pose = { ...view, x: keep.x + view.x - 31, y: keep.y + view.y - 31 };
    }, view);
    await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
    precondition(await readState(page, () => window.__frameErrors), 'frames rendered without errors').toEqual([]);
    const info = await readState(page, () => { const i = window.__zombieUi.perspective.renderer.renderer.info.render; return { calls: i.calls, triangles: i.triangles }; });
    console.log(`[art] ${name}: ${info.calls} draw calls, ${info.triangles} triangles`);
    await page.screenshot({ path: testInfo.outputPath(`commander-art-${name}-1366x768.png`) });
  }
  // A horde against the south wall, revealed, with the garrison on it.
  const horde = await page.evaluate(async () => {
    const { state } = window.__game, z = state.zombie, k = z.keep;
    const { spawnZombie } = await import('/src/sim/zombie/combat.js');
    const { revealMap } = await import('/src/sim/zombie/fog.js');
    revealMap(state);
    const by = k.y + k.h + 2;
    let n = 0;
    for (let i = 0; i < 70; i++) {
      const x = k.x - 3 + (i * 7.3) % (k.w + 6), y = by + 1.3 + (i * 3.7) % 5;
      if (spawnZombie(state, { x, y, exact: true })) n++;
    }
    window.__zombieUi.perspective.renderer.pose = { x: k.x + 1.5, y: by + 9, h: 2.2, yaw: 0, pitch: -.32 };
    return { n, visible: window.__commander.visibleZombieIds?.().length ?? null };
  });
  console.log('[art] horde', JSON.stringify(horde));
  for (let i = 0; i < 4; i++) await page.evaluate(() => new Promise(r => requestAnimationFrame(r)));
  await page.screenshot({ path: testInfo.outputPath('commander-art-horde-1366x768.png') });
  // The fully upgraded keep (level 5) from the aerial camera.
  await page.evaluate(view => {
    const z = window.__game.state.zombie;
    z.keep.level = 5; z.structureRevision++;
    window.__zombieUi.perspective.renderer.pose = { ...view, x: z.keep.x + view.x - 31, y: z.keep.y + view.y - 31 };
  }, views.aerial);
  await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
  await page.screenshot({ path: testInfo.outputPath('commander-art-keep-level5-1366x768.png') });
  // Figure line-up through the models.js hierarchy contract, in front of the
  // review camera: each kind at rest, then a working/aiming/lunging pose.
  const built = await page.evaluate(async () => {
    const THREE = await import('/vendor/three/three.module.js');
    const M = await import('/src/render/zombie3d/models.js');
    const r = window.__zombieUi.perspective.renderer, { keep } = window.__game.state.zombie;
    const lineup = new THREE.Group(), material = M.figureMaterial();
    const make = (kind, id, pose, tool) => {
      const nodes = {}, palette = M.figurePalette(kind, id), root = new THREE.Group();
      for (const part of M.figureParts(kind)) {
        const node = new THREE.Group();
        node.position.copy(part.pivot);
        const rot = { ...(M.REST_POSE[kind][part.name] ?? {}), ...(pose[part.name] ?? {}) };
        node.rotation.set(rot.x ?? 0, rot.y ?? 0, rot.z ?? 0);
        const mesh = new THREE.Mesh(part.geometry, material.clone());
        if (part.tint) mesh.material.color.setHex(palette[part.name]);
        node.add(mesh);
        nodes[part.name] = node;
        (part.parent ? nodes[part.parent] : root).add(node);
      }
      if (tool) {
        const t = new THREE.Group(); t.position.copy(M.PROP_GRIP);
        t.add(new THREE.Mesh(M.propGeometry(tool), material)); nodes.armR.add(t);
      }
      return root;
    };
    const cast = [
      ['civilian', 1, {}], ['civilian', 2, { armR: { x: -.9 }, armL: { x: -.7 }, torso: { x: .25 } }, 'shovel'],
      ['archer', 3, {}], ['archer', 4, { armR: { x: -1.45 }, armL: { x: -1.5, z: .2 } }],
      ['sniper', 5, { armR: { x: -1.45 }, armL: { x: -1.3 } }], ['flamer', 6, {}],
      ['zombie', 7, {}], ['zombie', 8, { legL: { x: .5 }, legR: { x: -.4 } }], ['zombie', 9, { armL: { x: -2.3 }, armR: { x: -2.1 } }],
    ];
    cast.forEach(([kind, id, pose, tool], i) => {
      const f = make(kind, id, pose, tool);
      f.position.set(keep.x + 1.5 + (i - 4) * .42, 0, keep.y + 10.2);
      f.rotation.y = i % 2 ? .45 : -.3;
      lineup.add(f);
    });
    r.scene.add(lineup);
    r.pose = { x: keep.x + 1.5, y: keep.y + 12.4, h: 0, yaw: 0, pitch: -.2 };
    return true;
  });
  precondition(built, 'the figure line-up was built').toBe(true);
  await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
  await page.screenshot({ path: testInfo.outputPath('commander-art-figures-1366x768.png') });
});

// Older saves without the urban map (no roads) must still render coherently.
test('capture a legacy-map fortress (pre-urban terrain) from review cameras', async ({ page }, testInfo) => {
  const { startZombie } = await import('../e2e/helpers.js');
  await startZombie(page, {
    siegeIndex: 3,
    pieces: [
      ...[28, 29, 30, 31, 32, 33, 34].map(x => ['wall', x, 35]),
      ['gate', 31, 35], ['stairs', 29, 35], ['highwall', 28, 34], ['highwall', 28, 33],
      ['walkway', 34, 33], ['walkway', 34, 34], ['ditch', 32, 36], ['ditch', 33, 36],
      ['farm', 27, 37], ['house', 35, 37],
    ],
  });
  await page.locator('#zombie-commander-switch').click();
  await pollPrecondition(() => readState(page, () => window.__commander.ready && window.__commander.stats().geometries > 0),
    'the 3D world has rendered').toBe(true);
  const keep = await readState(page, () => ({ ...window.__game.state.zombie.keep }));
  console.log('[art] legacy keep', JSON.stringify({ x: keep.x, y: keep.y, w: keep.w, h: keep.h, level: keep.level }));
  for (const [name, view] of Object.entries({ aerial: views.aerial, 'gate-approach': views['gate-approach'], roof: null })) {
    await page.evaluate(async view => {
      const { commanderSpawn } = await import('/src/render/zombie3d/space.js');
      const r = window.__zombieUi.perspective.renderer;
      r.pose = view ? { ...view, x: view.x, y: view.y } : { ...r.pose, pitch: -.15 };
      if (!view) r.pose = commanderSpawn(window.__game.state);
    }, view);
    await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
    precondition(await readState(page, () => window.__frameErrors), 'frames rendered without errors').toEqual([]);
    await page.screenshot({ path: testInfo.outputPath(`commander-art-legacy-${name}-1366x768.png`) });
  }
});
