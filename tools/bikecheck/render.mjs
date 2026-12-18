// The bike check's eyes: renders a GLB in the real viewer (apps/web, through its test hook) from given cameras and writes
// contact sheets as JPEGs. One headless Chromium and one Vite dev server per call; nothing is copied into the app.

import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const SCENE = 'scenes/bikecheck'; // served from memory below; no such folder exists

/**
 * @param {string} glbPath
 * @param {{ file: string, columns: number, tile: [number, number], tiles: Tile[] }[]} sheets
 * @param {string} outDir
 * @typedef {{ label: string, position: number[], target: number[], up?: number[], box?: { min: number[], max: number[] } }} Tile
 *   camera and box in model-root space; the box is outlined in red
 */
export async function renderSheets(glbPath, sheets, outDir) {
  const [{ createServer }, { chromium }] = await Promise.all([import('vite'), import('@playwright/test')]);
  const server = await createServer({ configFile: join(ROOT, 'apps/web/vite.config.ts'), logLevel: 'error', server: { port: 5193, strictPort: false, host: '127.0.0.1', open: false } });
  await server.listen();
  // SwiftShader draws on the CPU, so this runs on a Mac, in CI and in an agent container alike (as the E2E suite does).
  let browser;
  try {
    browser = await chromium.launch({ executablePath: process.env.PW_CHROMIUM_PATH || undefined, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
    const page = await browser.newPage({ viewport: { width: 1024, height: 768 }, deviceScaleFactor: 1 });
    const scene = { schema: 'bike-scene/1', id: 'bikecheck', name: 'Bike check', model: { url: 'model.glb', format: 'glb', rotation: [0, 0, 0] }, background: 'studio', hotspots: [], annotations: [] };
    await page.route(`**/${SCENE}/scene.bike.json`, (route) => route.fulfill({ json: scene }));
    await page.route(`**/${SCENE}/model.glb`, (route) => route.fulfill({ body: readFileSync(glbPath), contentType: 'model/gltf-binary' }));
    await page.goto(`${server.resolvedUrls.local[0]}?e2e&fresh&scene=${SCENE}/scene.bike.json`);
    await page.waitForFunction(() => window.__bike?.ready === true && window.__bike.viewer.modelRoot.children.length > 0 && window.__bike.viewer.flying === false, null, { timeout: 300_000 });
    for (const sheet of sheets) {
      const url = await page.evaluate(drawSheet, sheet);
      writeFileSync(join(outDir, sheet.file), Buffer.from(url.split(',')[1], 'base64'));
    }
  } finally {
    await browser?.close();
    await server.close();
  }
}

/** Runs in the page: one sheet as a JPEG data URL. */
function drawSheet({ columns, tile: [w, h], tiles }) {
  const v = window.__bike.viewer;
  // Stop the viewer's own loop and controls from moving the camera between a render and its copy.
  v.scheduler.request = () => {};
  v.renderer.setAnimationLoop(null);
  v.controls.enabled = false;
  v.ground.visible = false; // its shadow hides a tyre seen from below
  v.renderer.setPixelRatio(1);
  v.renderer.setSize(w, h, false);
  const sheet = Object.assign(document.createElement('canvas'), { width: columns * w, height: Math.ceil(tiles.length / columns) * h });
  const ctx = sheet.getContext('2d');
  ctx.fillStyle = '#e9ebee';
  ctx.fillRect(0, 0, sheet.width, sheet.height);
  tiles.forEach((tile, i) => {
    const x = (i % columns) * w;
    const y = Math.floor(i / columns) * h;
    const cam = v.camera;
    cam.aspect = w / h;
    cam.up.set(...(tile.up ?? [0, 1, 0]));
    cam.position.copy(v.toWorld(tile.position));
    cam.lookAt(v.toWorld(tile.target));
    cam.updateProjectionMatrix();
    cam.updateMatrixWorld();
    v.renderer.shadowMap.needsUpdate = true;
    v.renderer.render(v.scene, cam);
    ctx.drawImage(v.renderer.domElement, x, y, w, h);
    if (tile.box) {
      // The box's eight corners on screen, and a rectangle around them.
      const px = [];
      for (let c = 0; c < 8; c++) {
        const p = v.toWorld([c & 1 ? tile.box.max[0] : tile.box.min[0], c & 2 ? tile.box.max[1] : tile.box.min[1], c & 4 ? tile.box.max[2] : tile.box.min[2]]).project(cam);
        px.push([x + ((p.x + 1) / 2) * w, y + ((1 - p.y) / 2) * h]);
      }
      const [x0, y0, x1, y1] = [Math.min(...px.map((p) => p[0])), Math.min(...px.map((p) => p[1])), Math.max(...px.map((p) => p[0])), Math.max(...px.map((p) => p[1]))];
      ctx.strokeStyle = '#e8402a';
      ctx.lineWidth = 2;
      ctx.strokeRect(Math.max(x0 - 4, x + 1), Math.max(y0 - 4, y + 1), Math.min(x1 + 4, x + w - 1) - Math.max(x0 - 4, x + 1), Math.min(y1 + 4, y + h - 1) - Math.max(y0 - 4, y + 1));
    }
    ctx.font = '600 15px system-ui, sans-serif';
    ctx.fillStyle = 'rgba(255, 255, 255, 0.85)';
    ctx.fillRect(x, y, ctx.measureText(tile.label).width + 16, 24);
    ctx.fillStyle = '#111';
    ctx.fillText(tile.label, x + 8, y + 17);
  });
  return sheet.toDataURL('image/jpeg', 0.88);
}
