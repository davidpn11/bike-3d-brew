#!/usr/bin/env node
// tools/reconstruct: photos / video → bike-capture/1. See docs/RECONSTRUCTION.md.

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { basename, dirname, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { readColmapDir } from './colmap.mjs';
import { ingest } from './ingest.mjs';
import { macReconstructor } from './mac.mjs';
import { packageCapture, readImageDir } from './package.mjs';

const HELP = `Usage: node tools/reconstruct/cli.mjs <command> [options]

Commands:
  build    capture or recording bundle, photo folders or video → validated *.bikecapture.zip (macOS 14+)
           build <inputs...> -o <out.bikecapture.zip>
           --detail custom|full|raw|medium|reduced|preview
                               (default: custom for iOS recordings, full otherwise)
           --max-polygons <n>  custom: polygon budget (default: 250000, the most RealityKit makes)
           --texture-size <px> custom: 1024|2048|4096|8192 (default: 8192)
           --texture-maps <m>  custom: diffuse,normal,ao,roughness,displacement or all
                               (default: diffuse,normal,ao)
           --depth-confidence high|medium|off  recording depth to keep (default: high)
           --obb=<box>         recording: cx,cy,cz,length,height,width,yawDegrees in the ARKit
                               frame instead of the automatic bike box (see the report)
           --no-auto-box       recording: rebuild the whole scene, no bike box
           --work <dir>        keep or resume a named work directory
           --resume            with --work: reuse its staged frames and a model RealityKit
                               already finished with the same settings
           --keep-work         retain the automatic work directory after success
           --name <bike>       override the capture name
           --sensitivity normal|high  (default: normal)
           --no-masking        disable object masking
           --no-depth          compare a recording rebuild without LiDAR depth
           --min-sharpness <x> minimum video or recording Laplacian variance (default: 20)
           --target <n>        frames per video (default: 150, clamped to 80–250)

  ingest   videos (.mov/.mp4), HEIC/JPEG folders or *.bikecapture.zip → images/ and ingest.json
           ingest <inputs...> -o <dir>
           --target <n>        frames per video (default: 150, clamped to 80–250)
           --min-sharpness <x> minimum video or recording Laplacian variance (default: 20)
           --keep-photos       retain exact duplicates in loose photo folders

  reconstruct  photos or recording → USDZ with Apple Object Capture (macOS 14+)
           --images <dir>             HEIC or JPEG input folder
           --recording                --images names a staged recording folder instead
           --no-depth                 omit LiDAR depth in recording mode
           --depth-confidence high|medium|off  recording depth to keep (default: high)
           --obb=<box>                recording: crop to cx,cy,cz,length,height,width,yawDegrees
           -o, --out <file>            model.usdz to write
           --backend object-capture   optional, the default backend
           --detail preview|reduced|medium|full|raw|custom  (default: full)
           --max-polygons, --texture-size, --texture-maps   custom detail, as for build
           --ordering unordered|sequential          (default: unordered)
           --sensitivity normal|high                (default: normal)
           --no-masking               disable object masking
           --poses-out <poses.json>   export bike-poses/1 camera poses
           --checkpoint <dir>         save or reuse checkpoints
           --json                     emit JSON Lines on stdout

  poses    COLMAP model → bike-poses/1
           --colmap <dir>    folder with cameras.txt/images.txt or cameras.bin/images.bin
                             (TXT is preferred when both are present; points3D is optional)
           -o, --out <file>  poses.json to write (default: stdout)

  package  reconstruction result → *.bikecapture.zip (bike-capture/1)
           --model <file>    model.glb (or .usdz / .ply)
           --images <dir>    JPEG frames the poses refer to
           --colmap <dir>    poses from a COLMAP model, or
           --poses <file>    an existing bike-poses/1 poses.json (omit both: no poses)
           --source <s>      photos | video
           --backend <b>     e.g. colmap, object-capture
           --name <name>     bike name (default: the model's folder name)
           -o, --out <file>  zip to write (default: <name>.bikecapture.zip)

  -h, --help               this help
`;

const captureOptions = {
  detail: { type: 'string' },
  'max-polygons': { type: 'string' },
  'texture-size': { type: 'string' },
  'texture-maps': { type: 'string' },
  'depth-confidence': { type: 'string' },
  obb: { type: 'string' },
  ordering: { type: 'string' },
  sensitivity: { type: 'string' },
  'no-masking': { type: 'boolean' },
  'no-depth': { type: 'boolean' },
  recording: { type: 'boolean' },
  'poses-out': { type: 'string' },
  checkpoint: { type: 'string' },
  json: { type: 'boolean' },
};

const options = {
  colmap: { type: 'string' },
  out: { type: 'string', short: 'o' },
  target: { type: 'string' },
  'min-sharpness': { type: 'string' },
  'keep-photos': { type: 'boolean' },
  model: { type: 'string' },
  images: { type: 'string' },
  poses: { type: 'string' },
  source: { type: 'string' },
  backend: { type: 'string' },
  name: { type: 'string' },
  work: { type: 'string' },
  'keep-work': { type: 'boolean' },
  'no-auto-box': { type: 'boolean' },
  resume: { type: 'boolean' },
  help: { type: 'boolean', short: 'h' },
  ...captureOptions,
};

function need(values, ...keys) {
  const missing = keys.filter((k) => !values[k]);
  if (missing.length) throw new Error(`missing ${missing.map((k) => `--${k}`).join(', ')} (see --help)`);
}

async function main(argv) {
  const { values, positionals } = parseArgs({ args: argv, options, allowPositionals: true });
  const [command, ...inputs] = positionals;
  if (values.help || !command) return void process.stdout.write(HELP);

  if (command === 'build') {
    const { buildCapture } = await import('./build.mjs');
    await buildCapture(inputs, values);
    return;
  }

  if (command === 'ingest') {
    need(values, 'out');
    const numberOption = (key) => values[key] === undefined ? undefined : values[key].trim() ? Number(values[key]) : NaN;
    const report = await ingest(inputs, {
      out: values.out,
      target: numberOption('target'),
      minSharpness: numberOption('min-sharpness'),
      keepPhotos: values['keep-photos'],
    });
    for (const input of report.inputs) {
      const drops = input.kind === 'recording' ? ` (${input.dropped.blurry} blurry, ${input.dropped.limited} tracking limited)` : '';
      console.error(`${input.input}: kept ${input.kept}/${input.candidates} frames${drops}`);
      for (const warning of input.warnings) console.error(`warning: ${warning}`);
    }
    console.error(`wrote ${values.out} (Mac backend: --ordering ${report.ordering})`);
    return;
  }

  if (command === 'reconstruct') {
    if (values.backend !== undefined && values.backend !== 'object-capture') {
      throw new Error('reconstruct supports --backend object-capture');
    }
    if (process.platform !== 'darwin') throw new Error('Apple Object Capture requires macOS 14 or later');
    need(values, 'images', 'out');
    if (positionals.length > 1) throw new Error('unexpected positional arguments (see --help)');
    const executable = macReconstructor();

    const args = [values.images, '-o', values.out];
    for (const flag of Object.keys(captureOptions)) {
      const value = values[flag];
      if (value === undefined) continue;
      args.push(`--${flag}`);
      if (typeof value === 'string') args.push(value);
    }
    const run = spawnSync(executable, args, { stdio: 'inherit' });
    if (run.error) throw new Error(`could not run bike-reconstruct: ${run.error.message}`);
    if (run.signal) throw new Error(`bike-reconstruct stopped with ${run.signal}`);
    process.exitCode = run.status ?? 1;
    return;
  }

  if (command === 'poses') {
    need(values, 'colmap');
    const { poses, points, pointsWarning } = readColmapDir(values.colmap, { includePoints: Boolean(values.out) });
    if (pointsWarning) console.error(`warning: ${pointsWarning}`);
    const json = JSON.stringify(poses, null, 2);
    if (!values.out) return void process.stdout.write(`${json}\n`);
    writeFileSync(values.out, json);
    console.error(`wrote ${values.out}: ${poses.samples.length} poses (${points.length} sparse points)`);
    return;
  }

  if (command === 'package') {
    need(values, 'model', 'images', 'source', 'backend');
    if (values.colmap && values.poses) throw new Error('give --colmap or --poses, not both');
    const poses = values.colmap ? readColmapDir(values.colmap).poses : values.poses ? JSON.parse(readFileSync(values.poses, 'utf8')) : null;
    const model = resolve(values.model);
    const name = values.name ?? basename(dirname(model));
    const zip = packageCapture({
      name,
      source: values.source,
      backend: values.backend,
      model: { name: basename(model), data: readFileSync(model) },
      poses,
      images: readImageDir(values.images),
    });
    const out = values.out ?? `${name.replace(/[^\w.-]+/g, '-')}.bikecapture.zip`;
    mkdirSync(dirname(resolve(out)), { recursive: true });
    writeFileSync(out, zip);
    console.error(`wrote ${out} (${(zip.length / 2 ** 20).toFixed(1)} MB, ${poses?.samples.length ?? 0} poses)`);
    return;
  }

  throw new Error(`unknown command "${command}" (see --help)`);
}

try {
  await main(process.argv.slice(2));
} catch (err) {
  console.error(`reconstruct: ${err.message}`);
  process.exit(1);
}
