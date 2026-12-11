import { spawnSync } from 'node:child_process';
import {
  closeSync, existsSync, linkSync, mkdirSync, mkdtempSync, openSync, readFileSync, renameSync, rmSync, writeFileSync,
} from 'node:fs';
import { register } from 'node:module';
import { basename, dirname, extname, join, resolve } from 'node:path';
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

function reconstruct(executable, args, attempt, report) {
  const eventsPath = join(attempt, 'reconstruct.jsonl');
  const logPath = join(attempt, 'reconstruct.log');
  const stdout = openSync(eventsPath, 'wx');
  const stderr = openSync(logPath, 'wx');
  let run;
  try {
    run = spawnSync(executable, args, { stdio: ['ignore', stdout, stderr] });
  } finally {
    closeSync(stdout);
    closeSync(stderr);
  }
  const events = readFileSync(eventsPath, 'utf8').trim().split('\n').filter(Boolean).map(JSON.parse);
  report.reconstruction = events.findLast(({ event }) => event === 'summary') ?? null;
  report.sampleEvents = events.filter(({ event }) => event === 'skippedSample' || event === 'invalidSample');
  for (const { event, message } of events) {
    if (event === 'automaticDownsampling' || event === 'stitchingIncomplete') report.warnings.push(message);
  }
  if (run.error) throw run.error;
  if (run.status !== 0 || !report.reconstruction?.ok) {
    throw new Error(report.reconstruction?.error ?? `Object Capture exited with ${run.signal ?? run.status}. See ${logPath}`);
  }
  const { images, used, skipped } = report.reconstruction;
  if (used < images || skipped) report.warnings.push(`Object Capture used ${used}/${images} photos (${skipped} explicitly skipped or invalid)`);
}

export async function buildCapture(inputs, options) {
  const start = performance.now();
  if (!options.out || !/\.bikecapture\.zip$/i.test(options.out)) throw new Error('give -o <out.bikecapture.zip>');
  const out = resolve(options.out);
  const reportPath = `${out}.report.json`;
  if (existsSync(out)) throw new Error(`output already exists: ${out}`);
  const detail = options.detail ?? 'full';
  const sensitivity = options.sensitivity ?? 'normal';
  const masking = !options['no-masking'];
  const autoWork = options.work === undefined;
  const report = { out, backend: 'object-capture-mac', detail, sensitivity, masking, viewerValidated: false, warnings: [] };
  mkdirSync(dirname(out), { recursive: true });
  const staging = mkdtempSync(join(dirname(out), '.bike-build-output-'));
  let work;
  let published = false;
  try {
    if (!['full', 'raw', 'medium', 'reduced', 'preview'].includes(detail)) throw new Error(`unknown detail '${detail}'`);
    if (!['normal', 'high'].includes(sensitivity)) throw new Error(`unknown sensitivity '${sensitivity}'`);
    const target = clampTarget(options.target === undefined ? undefined : options.target.trim() ? Number(options.target) : NaN);
    report.work = work = autoWork ? mkdtempSync(join(dirname(out), '.bike-build-')) : resolve(options.work);
    console.error(`Work directory: ${work}`);

    const minSharpness = options['min-sharpness'] === undefined ? 20 : Number(options['min-sharpness'].trim() || NaN);
    report.ingest = await ingestOrResume(inputs, work, target, minSharpness);
    for (const input of report.ingest.inputs) report.warnings.push(...input.warnings);
    const recording = report.ingest.inputs.find((input) => input.kind === 'recording');
    if (options['no-depth'] && !recording) throw new Error('--no-depth requires a recording bundle');
    if (recording) {
      const { kept, candidates, dropped } = recording;
      console.error(`Recording: kept ${kept}/${candidates} frames (${dropped.blurry} blurry, ${dropped.limited} tracking limited)`);
    }
    const manifestInput = recording ?? report.ingest.inputs.find((input) => input.kind === 'bundle');
    const original = manifestInput && readJson(join(work, manifestInput.metadata.manifest));
    report.source = report.ingest.inputs.every((input) => input.kind === 'video') ? 'video' : 'photos';
    const executable = macReconstructor();
    const attempt = mkdtempSync(join(work, 'run-'));
    const checkpoint = join(work, `checkpoint-${detail}-${sensitivity}-${masking ? 'masked' : 'unmasked'}${options['no-depth'] ? '-no-depth' : ''}`);
    const model = join(attempt, 'model.usdz');
    const posePath = join(attempt, 'poses.json');
    console.error(`Reconstructing at ${detail} detail. Progress: ${join(attempt, 'reconstruct.log')}`);
    reconstruct(executable, [recording ? work : join(work, 'images'), ...(recording ? ['--recording'] : []),
      ...(options['no-depth'] ? ['--no-depth'] : []), '-o', model, '--detail', detail, '--ordering', report.ingest.ordering,
      '--sensitivity', sensitivity, ...(masking ? [] : ['--no-masking']), '--poses-out', posePath, '--checkpoint', checkpoint, '--json'], attempt, report);

    const depth = report.reconstruction.depth;
    if (depth?.enabled && !depth.framesSupplied) report.warnings.push('no valid recording depth was supplied to RealityKit');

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
    report.model = await inspectUsdz(data);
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
      source: report.source, backend: report.backend, detail, original,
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
      const { triangles, vertices, sizeMeters, textures } = report.model;
      const { used, images, skipped, depth } = report.reconstruction;
      console.error(`${triangles.toLocaleString()} triangles, ${vertices.toLocaleString()} vertices · ${sizeMeters.map((n) => n.toFixed(2)).join(' × ')} m · ${textures} packed textures`);
      console.error(`Used ${used}/${images} photos (${skipped} explicitly skipped or invalid) · ${report.closeUps.mappedPoses} posed JPEGs`);
      if (depth) console.error(`Supplied depth for ${depth.framesSupplied}/${images} frames (${depth.posedFramesWithDepth} with Mac poses)`);
    }
    console.error(report.verdict);
    console.error(`Report: ${reportPath}`);
  }
}
