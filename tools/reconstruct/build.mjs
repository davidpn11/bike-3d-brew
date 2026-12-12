import { spawnSync } from 'node:child_process';
import {
  closeSync, existsSync, linkSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync,
} from 'node:fs';
import { register } from 'node:module';
import { basename, dirname, extname, join, resolve } from 'node:path';
import { obbArgument, recordingBikeBox } from './box.mjs';
import { angularCoverage, clampTarget, ingest } from './ingest.mjs';
import { inspectUsdz } from './inspect-usdz.mjs';
import { macReconstructor } from './mac.mjs';
import { packageCapture, readImageDir } from './package.mjs';

const readJson = (path) => JSON.parse(readFileSync(path, 'utf8'));
const writeJson = (path, value) => writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`);
const stem = (name) => basename(name, extname(name));

export function mapMacPoses(poses, browserNames) {
  return {
    ...poses,
    samples: poses.samples.flatMap((sample) => {
      const file = typeof sample.file === 'string' && browserNames.get(sample.file.toLowerCase());
      // RealityKit's sample IDs are not camera file numbers. An unknown file is safer to omit.
      return file ? [{ ...sample, file }] : [];
    }),
  };
}

export function buildVerdict(model, warnings, error) {
  if (error) return `failed: ${error}`;
  if (!model?.vertices || !Number.isInteger(model.triangles) || model.triangles <= 0) return 'failed: USDZ has no valid mesh triangles';
  const [x, y, z] = model.sizeMeters;
  if (![x, y, z].every((n) => Number.isFinite(n) && n >= 0) || Math.max(x, y, z) === 0) return 'failed: USDZ has invalid bounds';
  const notes = [...warnings];
  if (!model.textures) notes.push('no packed texture bound to the mesh');
  if ([Math.max(x, z), y].some((n) => n < 0.5 || n > 3)) notes.push('bike length or height is outside 0.5–3 m');
  return notes.length ? `usable with warnings: ${notes.join('; ')}` : 'ready';
}

const DETAILS = ['custom', 'full', 'raw', 'medium', 'reduced', 'preview'];
// Recordings default to `custom`: `full` spreads 250k triangles over the whole yard (the Bombtrack Hook got ~80k,
// 6.5 mm edges, and looked melted); with the bike box all of them land on the bike, with 8K diffuse, normal and AO
// maps. RealityKit made exactly 250k when asked for 1.5M (macOS 26.7), so that is the default budget.
const CUSTOM = { 'max-polygons': '250000', 'texture-size': '8192', 'texture-maps': 'diffuse,normal,ao' };

/** The detail settings and their bike-reconstruct flags; recordings default to `custom`, other inputs to `full`. */
export function reconstructionSettings(options, recording) {
  const detail = options.detail ?? (recording ? 'custom' : 'full');
  if (!DETAILS.includes(detail)) throw new Error(`unknown detail '${detail}'`);
  for (const flag of Object.keys(CUSTOM)) {
    if (options[flag] !== undefined && detail !== 'custom') throw new Error(`--${flag} requires --detail custom`);
  }
  const custom = detail === 'custom' ? Object.fromEntries(Object.entries(CUSTOM).map(([flag, value]) => [flag, options[flag] ?? value])) : null;
  if (custom && !(/^\d+$/.test(custom['max-polygons']) && +custom['max-polygons'] >= 1000 && +custom['max-polygons'] <= 5e7)) {
    throw new Error('--max-polygons must be an integer from 1000 to 50000000');
  }
  if (custom && !['1024', '2048', '4096', '8192'].includes(custom['texture-size'])) throw new Error('--texture-size must be 1024, 2048, 4096 or 8192');
  for (const flag of ['depth-confidence', 'obb', 'no-auto-box']) {
    if (options[flag] !== undefined && !recording) throw new Error(`--${flag} requires an iOS recording bundle`);
  }
  if (options.obb !== undefined && options['no-auto-box']) throw new Error('give --obb or --no-auto-box, not both');
  if (options.obb !== undefined) {
    const values = options.obb.split(',').map(Number);
    if (values.length !== 7 || !values.every(Number.isFinite) || !values.slice(3, 6).every((n) => n > 0)) {
      throw new Error('--obb needs cx,cy,cz,length,height,width,yawDegrees');
    }
  }
  const depthConfidence = recording ? options['depth-confidence'] ?? 'high' : null;
  if (recording && !['high', 'medium', 'off'].includes(depthConfidence)) throw new Error(`unknown depth confidence '${depthConfidence}'`);
  return {
    detail, custom, depthConfidence,
    args: ['--detail', detail, ...Object.entries(custom ?? {}).flatMap(([flag, value]) => [`--${flag}`, value]),
      ...(recording ? ['--depth-confidence', depthConfidence] : [])],
  };
}

async function ingestOrResume(inputs, work, target, minSharpness) {
  const path = join(work, 'ingest.json');
  if (!existsSync(path)) return ingest(inputs, { out: work, target, minSharpness, copyBrowserPhotos: true });
  const report = readJson(path);
  if (!report.copiedBrowserPhotos || report.target !== target || report.minSharpness !== minSharpness ||
      JSON.stringify(report.inputs.map(({ input }) => input)) !== JSON.stringify(inputs.map((input) => resolve(input)))) {
    throw new Error('--work contains different inputs or ingest settings. Choose an empty work directory.');
  }
  console.error(`Resuming from staged photos in ${work}`);
  return report;
}

function photosForBrowser(inputs, work, attempt, executable) {
  const photos = [];
  const names = new Set();
  const browserNames = new Map();
  const jobs = [];
  const outputDir = join(attempt, 'photos');
  // A resumed attempt may hold photos from the run that failed after reconstruction.
  rmSync(outputDir, { recursive: true, force: true });
  mkdirSync(outputDir);

  const reserve = (desired) => {
    let name = desired;
    for (let i = 2; names.has(name.toLowerCase()); i++) name = `${i}_${desired}`;
    names.add(name.toLowerCase());
    return name;
  };

  for (const input of inputs) {
    const original = input.metadata?.photos ? readImageDir(join(work, input.metadata.photos)) : [];
    const byStem = new Map(original.map(({ name, data }) => {
      const output = reserve(name);
      photos.push({ name: output, data });
      return [stem(name).toLowerCase(), output];
    }));
    for (const frame of input.frames) {
      const copy = frame.source && byStem.get(stem(frame.source).toLowerCase());
      if (copy) {
        browserNames.set(frame.file.toLowerCase(), copy);
      } else {
        const name = reserve(`${stem(frame.file)}.jpg`);
        jobs.push({ input: join(work, 'images', frame.file), output: join(outputDir, name), name });
      }
    }
  }

  if (jobs.length) {
    const list = join(attempt, 'browser-jobs.json');
    writeJson(list, jobs);
    const run = spawnSync(executable, ['--write-browser-photos', list], { stdio: 'inherit' });
    if (run.error) throw run.error;
    if (run.status !== 0) throw new Error(`could not generate browser JPEGs (${run.signal ?? run.status})`);
    for (const { input, output, name } of jobs) {
      if (!existsSync(output)) continue;
      photos.push({ name, data: readFileSync(output) });
      browserNames.set(basename(input).toLowerCase(), name);
    }
  }
  return { photos, browserNames, failedPhotos: jobs.filter(({ output }) => !existsSync(output)).length };
}

function readRun(attempt, report) {
  const events = readFileSync(join(attempt, 'reconstruct.jsonl'), 'utf8').trim().split('\n').filter(Boolean).map(JSON.parse);
  report.reconstruction = events.findLast(({ event }) => event === 'summary') ?? null;
  report.sampleEvents = events.filter(({ event }) => event === 'skippedSample' || event === 'invalidSample');
  for (const { event, message } of events) {
    if (event === 'automaticDownsampling' || event === 'stitchingIncomplete') report.warnings.push(message);
  }
}

function reconstruct(executable, args, attempt, report) {
  const logPath = join(attempt, 'reconstruct.log');
  const stdout = openSync(join(attempt, 'reconstruct.jsonl'), 'wx');
  const stderr = openSync(logPath, 'wx');
  let run;
  try {
    run = spawnSync(executable, args, { stdio: ['ignore', stdout, stderr] });
  } finally {
    closeSync(stdout);
    closeSync(stderr);
  }
  readRun(attempt, report);
  if (run.error) throw run.error;
  if (run.status !== 0 || !report.reconstruction?.ok) {
    throw new Error(report.reconstruction?.error ?? `Object Capture exited with ${run.signal ?? run.status}. See ${logPath}`);
  }
}

/** An earlier attempt in `work` that finished RealityKit with the same settings, or undefined. */
function finishedAttempt(work, settings) {
  return readdirSync(work).filter((name) => name.startsWith('run-')).map((name) => join(work, name)).find((attempt) => {
    try {
      return readFileSync(join(attempt, 'settings.json'), 'utf8') === settings && existsSync(join(attempt, 'model.usdz')) &&
        existsSync(join(attempt, 'poses.json'));
    } catch {
      return false;
    }
  });
}

export async function buildCapture(inputs, options) {
  const start = performance.now();
  if (!options.out || !/\.bikecapture\.zip$/i.test(options.out)) throw new Error('give -o <out.bikecapture.zip>');
  const out = resolve(options.out);
  const reportPath = `${out}.report.json`;
  if (existsSync(out)) throw new Error(`output already exists: ${out}`);
  const sensitivity = options.sensitivity ?? 'normal';
  const masking = !options['no-masking'];
  const autoWork = options.work === undefined;
  const report = { out, backend: 'object-capture-mac', sensitivity, masking, viewerValidated: false, warnings: [] };
  mkdirSync(dirname(out), { recursive: true });
  const staging = mkdtempSync(join(dirname(out), '.bike-build-output-'));
  let work;
  let published = false;
  try {
    if (!['normal', 'high'].includes(sensitivity)) throw new Error(`unknown sensitivity '${sensitivity}'`);
    if (options.resume && (autoWork || !existsSync(join(resolve(options.work), 'ingest.json')))) {
      throw new Error('--resume needs --work <dir> from an earlier run');
    }
    // Check the flags that need no ingest first: a typo should not cost a recording's ingest.
    reconstructionSettings(options, true);
    const target = clampTarget(options.target === undefined ? undefined : options.target.trim() ? Number(options.target) : NaN);
    report.work = work = autoWork ? mkdtempSync(join(dirname(out), '.bike-build-')) : resolve(options.work);
    console.error(`Work directory: ${work}`);

    const minSharpness = options['min-sharpness'] === undefined ? 20 : Number(options['min-sharpness'].trim() || NaN);
    report.ingest = await ingestOrResume(inputs, work, target, minSharpness);
    for (const input of report.ingest.inputs) report.warnings.push(...input.warnings);
    const recording = report.ingest.inputs.find((input) => input.kind === 'recording');
    if (options['no-depth'] && !recording) throw new Error('--no-depth requires a recording bundle');
    const settings = reconstructionSettings(options, Boolean(recording));
    Object.assign(report, { detail: settings.detail, custom: settings.custom, depthConfidence: settings.depthConfidence });
    if (recording) {
      const { kept, candidates, dropped } = recording;
      console.error(`Recording: kept ${kept}/${candidates} frames (${dropped.blurry} blurry, ${dropped.limited} tracking limited)`);
      if (options.obb) report.box = { source: '--obb', obb: options.obb };
      else if (!options['no-auto-box']) {
        const box = recordingBikeBox(work, recording.metadata.poses);
        if (box) report.box = { source: 'auto', obb: obbArgument(box), ...box };
        else report.warnings.push('could not find the bike in the recording depth; rebuilt without a bike box');
      }
      if (report.box) console.error(`Bike box (recording frame): --obb=${report.box.obb}`);
    }
    const manifestInput = recording ?? report.ingest.inputs.find((input) => input.kind === 'bundle');
    const original = manifestInput && readJson(join(work, manifestInput.metadata.manifest));
    report.source = report.ingest.inputs.every((input) => input.kind === 'video') ? 'video' : 'photos';
    const executable = macReconstructor();
    // RealityKit only checkpoints folder inputs; a recording's sample sequence leaves the directory empty. One
    // checkpoint per work directory: RealityKit keys its entries by input and settings.
    const args = [...settings.args, '--ordering', report.ingest.ordering, '--sensitivity', sensitivity, ...(masking ? [] : ['--no-masking']),
      ...(recording ? ['--recording', ...(options['no-depth'] ? ['--no-depth'] : [])] : ['--checkpoint', join(work, 'checkpoint')]),
      ...(report.box ? ['--obb', report.box.obb] : [])];
    const key = `${JSON.stringify(args)}\n`;
    let attempt = options.resume && finishedAttempt(work, key);
    if (attempt) {
      console.error(`Resuming: reusing the model RealityKit finished in ${attempt}`);
      readRun(attempt, report);
      if (!report.reconstruction?.ok) throw new Error(`the run in ${attempt} did not finish`);
    } else {
      if (options.resume) console.error('Resuming: no finished model with these settings, so reconstructing again');
      attempt = mkdtempSync(join(work, 'run-'));
      writeFileSync(join(attempt, 'settings.json'), key);
      const detailText = settings.custom ? `custom detail (${settings.custom['max-polygons']} polygons, ${settings.custom['texture-size']} px textures)` : `${settings.detail} detail`;
      console.error(`Reconstructing at ${detailText}. Progress: ${join(attempt, 'reconstruct.log')}`);
      reconstruct(executable, [recording ? work : join(work, 'images'), '-o', join(attempt, 'model.usdz'), ...args,
        '--poses-out', join(attempt, 'poses.json'), '--json'], attempt, report);
    }
    const model = join(attempt, 'model.usdz');
    const posePath = join(attempt, 'poses.json');
    const { images: imageCount, used, skipped, depth, box } = report.reconstruction;
    if (used < imageCount || skipped) report.warnings.push(`Object Capture used ${used}/${imageCount} photos (${skipped} explicitly skipped or invalid)`);
    if (depth?.enabled && !depth.framesSupplied) report.warnings.push('no valid recording depth was supplied to RealityKit');
    if (report.box) Object.assign(report.box, { session: box?.session, alignment: box?.alignment });
    // The box maps ARKit's metric frame into RealityKit's; a scale off 1 means the model is not metric.
    if (box && Math.abs(box.alignment.scale - 1) > 0.02) {
      report.warnings.push(`RealityKit's scale differs from ARKit's by ${((box.alignment.scale - 1) * 100).toFixed(1)}%`);
    }

    register('./viewer-imports.mjs', import.meta.url);
    const { readCaptureBundle, parsePoses } = await import('../../apps/web/src/scene/capture.ts');
    const { imageForSample, rankPhotos } = await import('../../apps/web/src/scene/photos.ts');
    const returnedPoses = readJson(posePath);
    if (recording) {
      const cameras = new Map(readJson(join(work, recording.metadata.poses)).samples.map(({ file, camera }) => [file, camera]));
      for (const sample of returnedPoses.samples) sample.camera = cameras.get(sample.file);
    }
    const macPoses = parsePoses(returnedPoses);
    report.azimuthCoverage = angularCoverage(macPoses);
    if (!report.azimuthCoverage) report.warnings.push('could not estimate Mac pose azimuth coverage');
    else if (report.azimuthCoverage.largestGapDegrees > 90) report.warnings.push(`largest Mac pose azimuth gap is ${report.azimuthCoverage.largestGapDegrees}°`);

    const data = readFileSync(model);
    report.model = await inspectUsdz(data, { orientation: report.box?.session?.orientation });
    // With a box, RealityKit crops to it, so every triangle is on the bike.
    report.model.trianglesOnObject = report.box?.session ? report.model.triangles : null;
    const { photos, browserNames, failedPhotos } = photosForBrowser(report.ingest.inputs, work, attempt, executable);
    if (failedPhotos) report.warnings.push(`could not create ${failedPhotos} browser JPEGs`);
    const poses = mapMacPoses(macPoses, browserNames);
    if (poses.samples.length < macPoses.samples.length) {
      report.warnings.push(`${macPoses.samples.length - poses.samples.length} Mac poses did not match a JPEG`);
    }
    const images = report.ingest.inputs.flatMap(({ frames }) => frames.map(({ file }) =>
      ({ name: file, data: readFileSync(join(work, 'images', file)) })));
    const zip = packageCapture({
      name: options.name ?? original?.name ?? basename(out).replace(/\.bikecapture\.zip$/i, ''),
      source: report.source, backend: report.backend, detail: settings.detail, original,
      model: { name: 'model.usdz', data }, poses, images, photos,
    });
    const bundle = await readCaptureBundle(zip);
    if (bundle.warnings.length || !bundle.poses || bundle.poses.samples.length !== poses.samples.length ||
        !bundle.poses.samples.every((sample) => imageForSample(sample, bundle.images))) {
      throw new Error(`viewer could not read the rebuilt poses and photos${bundle.warnings.length ? `: ${bundle.warnings.join(', ')}` : ''}`);
    }
    report.viewerValidated = true;
    const { min, max } = report.model.bounds;
    const center = min.map((n, i) => (n + max[i]) / 2);
    const views = rankPhotos(bundle.poses.samples, bundle.images, { point: center }, { toModel: report.model.sourceTransform });
    report.closeUps = { photos: photos.length, mappedPoses: poses.samples.length, viewsOfModelCenter: views.length };
    if (!views.length) report.warnings.push('no close-up pose sees the center of the rebuilt model');
    report.verdict = buildVerdict(report.model, report.warnings);
    if (report.verdict.startsWith('failed:')) throw new Error(report.verdict.slice('failed: '.length));

    const stagedZip = join(staging, 'bundle.zip');
    writeFileSync(stagedZip, zip);
    linkSync(stagedZip, out);
    published = true;
    report.bytes = zip.length;
  } catch (error) {
    report.error = error.message;
    report.verdict = buildVerdict(report.model, report.warnings, report.error);
    process.exitCode = 1;
  } finally {
    report.seconds = (performance.now() - start) / 1000;
    const stagedReport = join(staging, 'report.json');
    try {
      if (published || !existsSync(out)) {
        writeJson(stagedReport, report);
        renameSync(stagedReport, reportPath);
      }
    } finally {
      rmSync(staging, { recursive: true, force: true });
    }
    if (published && autoWork && !options['keep-work']) rmSync(work, { recursive: true });
    if (published) {
      const { triangles, vertices, sizeMeters, orientedSizeMeters, medianEdgeMeters, textures } = report.model;
      const { used, images, skipped, depth } = report.reconstruction;
      const size = (orientedSizeMeters ?? sizeMeters).map((n) => n.toFixed(2)).join(' × ');
      console.error(`${triangles.toLocaleString()} triangles${report.box?.session ? ' (bike box)' : ''}, ${vertices.toLocaleString()} vertices · ` +
        `${size} m${orientedSizeMeters ? ' (length × height × width)' : ''} · median edge ${(medianEdgeMeters * 1000).toFixed(1)} mm · ${textures} packed textures`);
      if (report.box?.alignment) console.error(`ARKit → RealityKit scale ${report.box.alignment.scale.toFixed(4)} over ${report.box.alignment.frames} cameras`);
      console.error(`Used ${used}/${images} photos (${skipped} explicitly skipped or invalid) · ${report.closeUps.mappedPoses} posed JPEGs`);
      if (depth) console.error(`Supplied depth for ${depth.framesSupplied}/${images} frames (${depth.posedFramesWithDepth} with Mac poses)`);
    }
    console.error(report.verdict);
    console.error(`Report: ${reportPath}`);
  }
}
