#!/usr/bin/env node
// What the owner marked, for an agent to look at: one screenshot per review mark from the view the
// owner had when marking it, plus a text list.
//
//   node tools/review-shots.mjs --scene scenes/bombtrack-hook-v4/scene.bike.json --review marks.review.json --out review-shots
//
// Writes <out>/mark-<n>.png (the stage with every mark ringed and mark n selected) and <out>/marks.txt
// (number, id, position in model-root space, image, text). `--scene` is what the viewer's `?scene=`
// takes. The viewer itself loads and validates the review (`bike-review/1`, docs/ARCHITECTURE.md),
// through the file input and the `window.__bike` hook the E2E suite uses, in the same headless
// Chromium. Without `--app` it builds this checkout and serves dist/ as the E2E suite does; with
// `--app <url>` it uses a viewer that is already running or published, e.g.
// https://davidpn11.github.io/bike-3d-brew/app/.

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const { values: args } = parseArgs({ options: { scene: { type: 'string' }, review: { type: 'string' }, out: { type: 'string', default: 'review-shots' }, app: { type: 'string' } } });
if (!args.scene || !args.review) {
  console.error('usage: node tools/review-shots.mjs --scene <?scene= value> --review <file.review.json> [--out <dir>] [--app <viewer url>]');
  process.exit(2);
}
const header = JSON.parse(readFileSync(args.review, 'utf8')).scene ?? {};

let server = null;
let app = args.app;
if (!app) {
  const vite = await import('vite');
  const configFile = resolve(fileURLToPath(new URL('..', import.meta.url)), 'apps/web/vite.config.ts');
  await vite.build({ configFile, logLevel: 'warn' });
  server = await vite.preview({ configFile, logLevel: 'warn', preview: { port: 4199 } });
  app = server.resolvedUrls.local[0];
}

const { chromium } = createRequire(import.meta.url)('playwright');
const browser = await chromium.launch({ executablePath: process.env.PW_CHROMIUM_PATH || undefined, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
try {
  // Reduced motion makes the camera jump to each saved view.
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
  const url = new URL(app);
  url.searchParams.set('e2e', '1');
  url.searchParams.set('scene', args.scene);
  await page.goto(url.href);
  await page.waitForFunction(() => window.__bike?.ready === true, null, { timeout: 180_000 });
  const toastText = () => page.locator('.toast').textContent();
  const loaded = await page.evaluate(() => ({ id: window.__bike.store.scene.id, triangles: window.__bike.viewer.modelTriangles }));
  if (!loaded.triangles) throw new Error(`the scene did not load: ${await toastText()}`);

  await page.locator('#topbar input[type=file]').setInputFiles(args.review);
  await page.waitForFunction(() => document.body.dataset.mode === 'review' || document.querySelector('.toast')?.dataset.tone === 'error');
  if (await page.evaluate(() => document.body.dataset.mode !== 'review')) throw new Error(await toastText());
  if (header.id !== loaded.id) console.warn(`The marks were made on scene "${header.id}" and are shown on "${loaded.id}".`);
  else if (header.triangles && header.triangles !== loaded.triangles) console.warn(`The model has ${loaded.triangles} triangles and had ${header.triangles} when it was marked, so it was rebuilt since.`);

  mkdirSync(args.out, { recursive: true });
  await page.addStyleTag({ content: '.toast { display: none !important; }' });
  const marks = await page.evaluate(() => window.__bike.app.marks);
  const lines = [`# ${marks.length} review marks on ${loaded.id} (${loaded.triangles} triangles), made on ${header.id} at ${header.page ?? 'an unknown page'}`, '# n\tid\tposition (model-root space, m)\timage\ttext'];
  for (const [i, mark] of marks.entries()) {
    await page.evaluate((id) => window.__bike.app.focusMark(id), mark.id);
    await page.waitForFunction(() => !window.__bike.viewer.flying && !window.__bike.viewer.rendering);
    const image = `mark-${i + 1}.png`;
    await page.locator('#stage').screenshot({ path: join(args.out, image) });
    lines.push([i + 1, mark.id, `[${mark.position.join(', ')}]`, image, mark.text.replace(/\s+/g, ' ')].join('\t'));
  }
  writeFileSync(join(args.out, 'marks.txt'), `${lines.join('\n')}\n`);
  console.log(`${marks.length} marks: ${resolve(args.out, 'marks.txt')}`);
} finally {
  await browser.close();
  await server?.close();
}
