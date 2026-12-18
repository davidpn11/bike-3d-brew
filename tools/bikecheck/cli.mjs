#!/usr/bin/env node
// The bike check: looks at a finished web model and reports what cannot be right on a bike. docs/PIPELINE.md#the-bike-check
//
//   bun run bikecheck -- <model.glb> --out <dir>
//
// Reads the GLB only (Meshopt, Draco and KTX2 too): no photos, no poses, no crop.json. Writes into <dir>:
//   report.json     every number, and the findings with their place and box in model-root space
//   report.md       the same in short
//   views-1.jpg …   the standard views as contact sheets (whole bike, rear details, front details)
//   closeups/<id>.jpg   each finding from the drive side and from the other side, its box in red

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { boxOf } from './checks.mjs';
import { loadGlb } from './load.mjs';
import { renderSheets } from './render.mjs';
import { bikeCheck, markdown } from './report.mjs';
import { closeUp, standardViews } from './views.mjs';

const TILE = [672, 480];

function readHints(path) {
  if (!path) return [];
  const hints = JSON.parse(readFileSync(path, 'utf8'));
  const isPoint = (p) => Array.isArray(p) && p.length === 3 && p.every(Number.isFinite);
  if (!Array.isArray(hints) || !hints.length || hints.length > 30 || !hints.every((h) =>
    h && typeof h.part === 'string' && h.part.length > 0 && /^[\w -]{1,60}$/.test(h.part) &&
    Number.isFinite(h.radius) && h.radius > 0 && h.radius <= 0.1 &&
    Array.isArray(h.points) && h.points.length >= 2 && h.points.length <= 12 && h.points.every(isPoint) &&
    h.points.slice(1).every((p, i) => {
      const length = Math.hypot(...p.map((v, k) => v - h.points[i][k]));
      return length >= 0.02 && length <= 2;
    })
  )) throw new Error('Invalid tube hints. See docs/PIPELINE.md#the-bike-check.');
  return hints;
}

async function main(argv) {
  const { values, positionals } = parseArgs({ args: argv, allowPositionals: true, options: { out: { type: 'string' }, hints: { type: 'string' } } });
  if (positionals.length !== 1 || !values.out) {
    console.error('usage: bun run bikecheck -- <model.glb> --out <dir> [--hints <tubes.json>]');
    process.exit(2);
  }
  const glb = resolve(positionals[0]);
  const out = resolve(values.out);
  const hints = readHints(values.hints);
  const mesh = await loadGlb(new Uint8Array(readFileSync(glb)));
  const shown = mesh.shown.reduce((n, s) => n + s, 0);
  const bounds = boxOf(mesh.P, Array.from({ length: mesh.P.length / 3 }, (_, i) => i));
  const report = {
    schema: 'bike-check/1',
    model: { file: basename(glb), triangles: mesh.shown.length, hidden: mesh.shown.length - shown, textured: mesh.textured, bounds },
    ...bikeCheck(mesh, hints),
  };
  mkdirSync(join(out, 'closeups'), { recursive: true });

  const sheets = [];
  {
    const names = ['whole bike', 'rear details', 'front details'];
    standardViews(report.wheels, bounds, hints).forEach((tiles, i) => sheets.push({ file: `views-${i + 1}.jpg`, title: names[i], columns: 2, tile: TILE, tiles }));
  }
  for (const finding of report.findings) {
    finding.closeUp = `closeups/${finding.id}.jpg`;
    sheets.push({ file: finding.closeUp, columns: 2, tile: TILE, tiles: closeUp(finding) });
  }
  try {
    await renderSheets(glb, sheets, out);
    report.views = sheets.filter((s) => s.title).map((s) => ({ file: s.file, title: s.title, views: s.tiles.map((t) => t.label) }));
  } catch (err) {
    // The numbers stand without the pictures (no Chromium in this environment, say); the report says they are missing.
    console.error(`No images: ${err instanceof Error ? err.message : err}`);
    report.views = null;
    for (const finding of report.findings) delete finding.closeUp;
  }
  writeFileSync(join(out, 'report.json'), `${JSON.stringify(report, null, 1)}\n`);
  writeFileSync(join(out, 'report.md'), markdown(report));
  console.log(`${basename(glb)}: ${report.findings.length} findings → ${join(out, 'report.md')}`);
}

await main(process.argv.slice(2));
