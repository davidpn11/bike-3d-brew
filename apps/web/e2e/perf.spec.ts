import { join } from 'node:path';
import { expect, test } from './test';
import { writeCompressedGlbs } from '../../../tools/fixtures/make-compressed-glb.mjs';
import { FIXTURE_DIR, collectErrors, dropFile, fixture, openApp, toast } from './helpers';

// Rendering/loading performance behavior (docs/PERFORMANCE.md): render on demand, lazy decoders.

const COMPRESSED = join(FIXTURE_DIR, 'compressed');

test.beforeAll(async () => {
  await writeCompressedGlbs(fixture('bike.glb'), COMPRESSED);
});

/** Renders the viewer draws during `ms` of wall time (measured in the page). */
async function rendersDuring(page: import('@playwright/test').Page, ms: number): Promise<number> {
  return page.evaluate(async (ms) => {
    const { viewer } = window.__bike!;
    const start = viewer.renderCount;
    await new Promise((r) => setTimeout(r, ms));
    return viewer.renderCount - start;
  }, ms);
}

const settled = (page: import('@playwright/test').Page) => page.waitForFunction(() => window.__bike?.viewer.rendering === false);

test('an idle stage draws nothing; orbiting draws and stops again', async ({ page }) => {
  const errors = collectErrors(page);
  await openApp(page);
  await settled(page);
  expect(await rendersDuring(page, 1000)).toBe(0);

  const pin = page.locator('.pin-layer .pin:not(.offscreen)').first();
  const before = await pin.evaluate((el) => el.style.translate);
  const touch = await page.evaluate(() => matchMedia('(pointer: coarse)').matches);
  const start = await page.evaluate(() => window.__bike!.viewer.renderCount);
  // A short horizontal drag that starts on bare canvas (not on a pin or a toolbar).
  const { x, y } = await page.evaluate(() => {
    const canvas = window.__bike!.viewer.renderer.domElement;
    const r = canvas.getBoundingClientRect();
    for (let ring = 0; ring < 80; ring++) {
      for (let i = 0; i < Math.max(1, ring * 8); i++) {
        const a = (i / Math.max(1, ring * 8)) * Math.PI * 2;
        const x = Math.round(r.left + r.width / 2 + Math.cos(a) * ring * 4);
        const y = Math.round(r.top + r.height / 2 + Math.sin(a) * ring * 4);
        if (x > r.left + 8 && x < r.right - 120 && document.elementFromPoint(x, y) === canvas) return { x, y };
      }
    }
    return null!;
  });
  if (touch) {
    const cdp = await page.context().newCDPSession(page);
    const touchAt = (type: 'touchStart' | 'touchMove' | 'touchEnd', dx: number) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x: x + dx, y }] });
    await touchAt('touchStart', 0);
    for (let i = 1; i <= 8; i++) await touchAt('touchMove', i * 12);
    await touchAt('touchEnd', 96);
  } else {
    await page.mouse.move(x, y);
    await page.mouse.down();
    for (let i = 1; i <= 8; i++) await page.mouse.move(x + i * 12, y);
    await page.mouse.up();
  }
  await expect.poll(() => page.evaluate(() => window.__bike!.viewer.renderCount)).toBeGreaterThan(start);
  await settled(page);
  expect(await pin.evaluate((el) => el.style.translate)).not.toBe(before);
  expect(await rendersDuring(page, 500)).toBe(0);
  expect(errors).toEqual([]);
});

// Root cause of a CI flake: the stored-captures list resolves after IndexedDB opens (slow on CI), possibly after the stage went idle.
test('refreshing the stored-captures list does not redraw an idle stage', async ({ page }) => {
  await openApp(page);
  await settled(page);
  const renders = await page.evaluate(async () => {
    const { app, viewer } = window.__bike!;
    const start = viewer.renderCount;
    await (app as unknown as { refreshStored(): Promise<void> }).refreshStored();
    await new Promise((r) => setTimeout(r, 200));
    return viewer.renderCount - start;
  });
  expect(renders).toBe(0);
});

test('a canvas snapshot still has the bike on it (no preserved drawing buffer needed)', async ({ page }) => {
  await openApp(page);
  await settled(page);
  const opaque = await page.evaluate(async () => {
    const url = window.__bike!.viewer.screenshot();
    const img = new Image();
    img.src = url;
    await img.decode();
    const c = new OffscreenCanvas(img.width, img.height);
    const ctx = c.getContext('2d')!;
    ctx.drawImage(img, 0, 0);
    const { data } = ctx.getImageData(0, 0, img.width, img.height);
    let n = 0;
    for (let i = 3; i < data.length; i += 4) if (data[i] > 0) n++;
    return n / (data.length / 4);
  });
  expect(opaque).toBeGreaterThan(0.02);
});

for (const [file, extension] of [
  ['bike-meshopt.glb', 'EXT_meshopt_compression'],
  ['bike-draco.glb', 'KHR_draco_mesh_compression'],
  ['bike-ktx2.glb', 'KHR_texture_basisu'],
] as const) {
  test(`opens a ${extension} GLB with a lazily loaded, self-hosted decoder`, async ({ page, baseURL }) => {
    const errors = collectErrors(page);
    const foreign: string[] = [];
    page.on('request', (r) => {
      const url = r.url();
      if (!url.startsWith(baseURL!) && !/^(data|blob):/.test(url)) foreign.push(url);
    });
    await openApp(page);
    const demoTriangles = await page.evaluate(() => window.__bike!.viewer.modelTriangles);
    await dropFile(page, join(COMPRESSED, file));
    await expect(page.locator('#topbar .brand strong')).toHaveText(file.replace('.glb', ''));
    await page.waitForFunction((n) => window.__bike!.viewer.modelTriangles !== n, demoTriangles);
    await expect(toast(page)).toBeHidden();
    const model = await page.evaluate(() => {
      const { viewer } = window.__bike!;
      let ktx2 = 0;
      viewer.modelRoot.traverse((o) => {
        const map = ((o as import('three').Mesh).material as import('three').MeshStandardMaterial | undefined)?.map;
        if (map?.userData.mimeType === 'image/ktx2') ktx2++;
      });
      return { triangles: viewer.modelTriangles, part: !!viewer.modelRoot.getObjectByName('front-wheel'), ktx2 };
    });
    expect(model.triangles).toBeGreaterThan(4000);
    expect(model.part).toBe(true);
    if (extension === 'KHR_texture_basisu') expect(model.ktx2).toBeGreaterThan(0);
    expect(foreign).toEqual([]);
    expect(errors).toEqual([]);
  });
}

// The published bikes from tools/reconstruct/web-model.mjs: real Basis (ETC1S color and AO, UASTC normals) through
// the built site's transcoder, with the baked normal and occlusion maps on the material. v1.1 onwards also carry the added spokes;
// v2.4 onwards cut holes with the colour's alpha (alphaMode MASK).
for (const [dir, name, spokes, cutout] of [
  ['bombtrack-hook', 'Bombtrack Hook v1 (alpha.1)', false, false],
  ['bombtrack-hook-v1-1', 'Bombtrack Hook v1.1 (alpha.1 rebuilt)', true, false],
  ['bombtrack-hook-v2', 'Bombtrack Hook v2 (alpha.2)', true, false],
  ['bombtrack-hook-v2-1', 'Bombtrack Hook v2.1 (alpha.2 4K texture)', true, false],
  ['bombtrack-hook-v2-2', 'Bombtrack Hook v2.2 (alpha.2 + AI)', true, false],
  ['bombtrack-hook-v2-3', 'Bombtrack Hook v2.3 (photo-matched)', true, false],
  ['bombtrack-hook-v2-4', 'Bombtrack Hook v2.4 (cut-out photos)', true, true],
  ['bombtrack-hook-v2-5', 'Bombtrack Hook v2.5 (re-aligned photos)', true, true],
  ['bombtrack-hook-v3', 'Bombtrack Hook v3 (alpha.5 test recording)', true, true],
  ['bombtrack-hook-v3-1', 'Bombtrack Hook v3.1 (alpha.5 test 8K texture)', true, true],
  ['bombtrack-hook-v4', 'Bombtrack Hook v4 (alpha.7 recording)', true, true],
  ['bombtrack-hook-v4-1', 'Bombtrack Hook v4.1 (alpha.7 recording, repaired)', true, true],
] as const) {
  test(`the published ${name} renders with its compressed color, normal and AO maps`, async ({ page }) => {
    const errors = collectErrors(page);
    await openApp(page, `scene=scenes/${dir}/scene.bike.json`);
    await expect(page.locator('#topbar .brand strong')).toHaveText(name);
    await page.waitForFunction(() => window.__bike!.viewer.modelTriangles > 100_000, null, { timeout: 60_000 });
    const [maps, hasSpokes, alphaTest] = await page.evaluate(() => {
      const found: Record<string, { compressed: boolean; uv: number }> = {};
      let spokeNode = false;
      let cut = 0;
      window.__bike!.viewer.modelRoot.traverse((o) => {
        // three.js sanitizes node names ("spokes (added)" → "spokes_(added)").
        if (o.name.startsWith('spokes')) spokeNode = true;
        const material = (o as import('three').Mesh).material as import('three').MeshStandardMaterial | undefined;
        cut = Math.max(cut, material?.alphaTest ?? 0);
        for (const key of ['map', 'normalMap', 'aoMap'] as const) {
          const texture = material?.[key];
          if (texture) found[key] = { compressed: !!(texture as import('three').CompressedTexture).isCompressedTexture, uv: texture.channel };
        }
      });
      return [found, spokeNode, cut] as const;
    });
    expect(maps).toEqual({ map: { compressed: true, uv: 0 }, normalMap: { compressed: true, uv: 0 }, aoMap: { compressed: true, uv: 0 } });
    expect(hasSpokes).toBe(spokes);
    expect(alphaTest).toBe(cutout ? 0.5 : 0);
    expect(errors).toEqual([]);
  });
}
