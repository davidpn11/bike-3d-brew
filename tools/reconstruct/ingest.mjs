import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { createHash } from 'node:crypto';
import { copyFileSync, mkdirSync, mkdtempSync, openAsBlob, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

const PHOTO = /\.(heic|heif|jpe?g)$/i;
const MIN_FRAMES = 80;
const MAX_RECORDING_IMAGE_DIMENSION = 8192;

export function clampTarget(target = 150) {
  if (!Number.isFinite(target)) throw new Error('--target must be a finite number');
  return Math.max(MIN_FRAMES, Math.min(250, Math.round(target)));
}

/** Variance of the 4-neighbor Laplacian, excluding the one-pixel border. */
export function laplacianVariance(gray, width, height) {
  const count = (width - 2) * (height - 2);
  if (width < 3 || height < 3) return 0;
  let sum = 0;
  let squares = 0;
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const i = y * width + x;
      const laplacian = gray[i - 1] + gray[i + 1] + gray[i - width] + gray[i + width] - 4 * gray[i];
      sum += laplacian;
      squares += laplacian * laplacian;
    }
  }
  return squares / count - (sum / count) ** 2;
}

/** An area-averaged 16 × 16 thumbnail for comparing successive views. */
export function thumbnail(gray, width, height) {
  const result = new Uint8Array(16 * 16);
  for (let y = 0; y < 16; y++) {
    const top = Math.floor(y * height / 16);
    const bottom = Math.max(top + 1, Math.floor((y + 1) * height / 16));
    for (let x = 0; x < 16; x++) {
      const left = Math.floor(x * width / 16);
      const right = Math.max(left + 1, Math.floor((x + 1) * width / 16));
      let sum = 0;
      for (let row = top; row < bottom; row++) {
        for (let col = left; col < right; col++) sum += gray[row * width + col];
      }
      result[y * 16 + x] = Math.round(sum / ((bottom - top) * (right - left)));
    }
  }
  return result;
}

/** Mean absolute brightness difference, on thumbnails with the same dimensions. */
export function meanDifference(a, b) {
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += Math.abs(a[i] - b[i]);
  return sum / a.length;
}

/** Candidates are in time order at a constant sample rate. Pick at most one per window. */
export function selectFrames(candidates, { target, minSharpness = 20, minDifference = 3 } = {}) {
  const windows = Math.min(clampTarget(target), candidates.length);
  const kept = [];
  const dropped = { blurry: 0, nearDuplicate: 0, timeWindow: 0 };
  const sharpness = { min: Infinity, max: -Infinity, mean: 0 };
  for (let window = 0; window < windows; window++) {
    const start = Math.floor(window * candidates.length / windows);
    const end = Math.floor((window + 1) * candidates.length / windows);
    let best;
    for (let i = start; i < end; i++) {
      const frame = candidates[i];
      sharpness.min = Math.min(sharpness.min, frame.sharpness);
      sharpness.max = Math.max(sharpness.max, frame.sharpness);
      sharpness.mean += frame.sharpness;
      if (frame.sharpness < minSharpness) dropped.blurry++;
      else if (kept.length && meanDifference(kept.at(-1).thumbnail, frame.thumbnail) < minDifference) dropped.nearDuplicate++;
      else {
        if (best) dropped.timeWindow++;
        if (!best || frame.sharpness > best.sharpness) best = frame;
      }
    }
    if (best) kept.push(best);
  }
  sharpness.mean /= candidates.length;
  return { kept, dropped, sharpness: candidates.length ? sharpness : null };
}

function run(command, args, options) {
  const result = spawnSync(command, args, { encoding: 'utf8', ...options });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${command}: ${String(result.stderr).trim() || result.signal || result.status}`);
  return result.stdout;
}

function probeVideo(file) {
  const probe = JSON.parse(run('ffprobe', ['-v', 'error', '-select_streams', 'V:0', '-show_streams', '-show_format', '-of', 'json', file]));
  const stream = probe.streams[0];
  if (!stream?.width || !stream?.height) throw new Error('no video stream');
  const [numerator, denominator] = (stream.avg_frame_rate ?? stream.r_frame_rate ?? '').split('/').map(Number);
  const fps = numerator / denominator;
  const duration = Number(stream.duration) || Number(probe.format.duration);
  const rotation = Number(stream.side_data_list?.find((data) => data.rotation !== undefined)?.rotation ?? stream.tags?.rotate ?? 0);
  return {
    duration: Number.isFinite(duration) ? duration : null, fps: Number.isFinite(fps) && fps > 0 ? fps : null,
    rotation, width: stream.width, height: stream.height,
  };
}

async function scanVideo(inputArgs, filter, width, height, rate) {
  const child = spawn('ffmpeg', [...inputArgs, '-vf', filter, '-pix_fmt', 'gray', '-threads:v', '1', '-f', 'rawvideo', 'pipe:1'],
    { stdio: ['ignore', 'pipe', 'inherit'] });
  const closed = once(child, 'close');
  const frame = Buffer.alloc(width * height);
  const candidates = [];
  let filled = 0;
  await Promise.all([
    closed.then(([code]) => {
      if (code !== 0) throw new Error('ffmpeg candidate decoding failed');
    }),
    (async () => {
      for await (const chunk of child.stdout) {
        for (let offset = 0; offset < chunk.length;) {
          const copied = chunk.copy(frame, filled, offset, offset + frame.length - filled);
          offset += copied;
          filled += copied;
          if (filled !== frame.length) continue;
          const index = candidates.length;
          candidates.push({ index, time: index / rate, sharpness: laplacianVariance(frame, width, height), thumbnail: thumbnail(frame, width, height) });
          filled = 0;
        }
      }
    })(),
  ]);
  if (filled || !candidates.length) throw new Error('ffmpeg returned incomplete or empty candidate frames');
  return candidates;
}

async function ingestVideo(input, dir, startNumber, options) {
  const video = probeVideo(input);
  const sideways = Math.abs(video.rotation % 180) === 90;
  const [uprightWidth, uprightHeight] = sideways ? [video.height, video.width] : [video.width, video.height];
  const scale = 320 / Math.max(uprightWidth, uprightHeight);
  const width = Math.max(3, Math.round(uprightWidth * scale));
  const height = Math.max(3, Math.round(uprightHeight * scale));
  const rate = Math.min(8, video.fps ?? 8);
  const fps = `fps=${rate}:start_time=0`;
  const args = ['-nostdin', '-v', 'error', '-xerror', '-i', input, '-map', '0:V:0', '-an', '-sn', '-dn'];
  const candidates = await scanVideo(args, `${fps},scale=${width}:${height}:flags=area,format=gray`, width, height, rate);
  const { kept, dropped, sharpness } = selectFrames(candidates, options);
  if (kept.length) {
    // The same fps grid picks the same decoded frames in both passes, including variable-rate video.
    const select = kept.map(({ index }) => `eq(n\\,${index})`).join('+');
    run('ffmpeg', [...args, '-vf', `${fps},select=${select}`, '-fps_mode', 'passthrough', '-q:v', '2',
      '-start_number', String(startNumber), 'frame_%05d.jpg'], { cwd: dir });
  }
  return {
    kind: 'video', video, candidates: candidates.length, kept: kept.length, dropped, sharpness,
    frames: kept.map(({ time, sharpness }, i) => ({
      time, sharpness, file: `frame_${String(startNumber + i).padStart(5, '0')}.jpg`,
    })),
    warnings: kept.length < MIN_FRAMES
      ? [`Only ${kept.length} sharp, distinct frames kept. Walk slower or record longer. If the video is sharp, try a lower --min-sharpness.`]
      : [],
  };
}

const fileOrder = (a, b) => a.localeCompare(b, 'en', { numeric: true });

function photoWriter(dir) {
  const used = new Set(readdirSync(dir).map((name) => name.toLowerCase()));
  return (name, write) => {
    let file = name;
    for (let suffix = 2; used.has(file.toLowerCase()); suffix++) file = `${suffix}_${name}`;
    write(join(dir, file));
    used.add(file.toLowerCase());
    return { source: name, file };
  };
}

function photoReport(kind, frames, duplicates = 0) {
  return {
    kind, candidates: frames.length + duplicates, kept: frames.length,
    dropped: { blurry: 0, nearDuplicate: duplicates, timeWindow: 0 }, sharpness: null, frames,
    warnings: frames.length < MIN_FRAMES ? [`Only ${frames.length} photos kept. Capture more overlapping views if possible.`] : [],
  };
}

function ingestFolder(input, writePhoto, hashes) {
  const names = readdirSync(input, { withFileTypes: true })
    .filter((entry) => entry.isFile() && PHOTO.test(entry.name)).map((entry) => entry.name).sort(fileOrder);
  const frames = [];
  let duplicates = 0;
  for (const name of names) {
    const path = join(input, name);
    if (hashes) {
      const hash = createHash('sha256').update(readFileSync(path)).digest('hex');
      if (hashes.has(hash)) {
        duplicates++;
        continue;
      }
      hashes.add(hash);
    }
    frames.push(writePhoto(name, (out) => copyFileSync(path, out)));
  }
  return photoReport('photos', frames, duplicates);
}

/** Approximate azimuth span in a Y-up model, using the camera directions rather than a fitted orbit center. */
export function angularCoverage(poses) {
  if (poses?.schema !== 'bike-poses/1' || !Array.isArray(poses.samples)) return null;
  const angles = [];
  for (const sample of poses.samples) {
    const m = sample?.transform;
    if (!Array.isArray(m) || m.length !== 16 || !m.every(Number.isFinite) || Math.hypot(m[8], m[10]) < 1e-6) continue;
    angles.push(Math.atan2(-m[8], -m[10]) * 180 / Math.PI);
  }
  if (!angles.length) return null;
  angles.sort((a, b) => a - b);
  let gap = 360 + angles[0] - angles.at(-1);
  for (let i = 1; i < angles.length; i++) gap = Math.max(gap, angles[i] - angles[i - 1]);
  return { azimuthDegrees: Math.round(360 - gap), largestGapDegrees: Math.round(gap), samples: angles.length };
}

const safeComponent = (part) => part && part !== '.' && part !== '..' && !/[\\:\x00-\x1f]/.test(part);
const safePath = (path) => typeof path === 'string' && path.split('/').every(safeComponent);

async function ingestRecording(manifest, manifestBytes, root, images, read, stage, minSharpness) {
  const depth = manifest.depth ?? 'depth/';
  if (!['depth', 'depth/'].includes(depth)) throw new Error('invalid recording manifest');
  const poses = JSON.parse(Buffer.from(await read(root + (manifest.poses ?? 'poses.json'), 16 << 20)).toString('utf8'));
  if (poses?.schema !== 'bike-poses/1' || !Array.isArray(poses.samples)) throw new Error('invalid recording poses');
  mkdirSync(join(stage, 'depth'));
  const frames = [];
  const kept = [];
  const names = new Set();
  const dropped = { blurry: 0, limited: 0, nearDuplicate: 0, timeWindow: 0 };
  const sharpness = { min: Infinity, max: 0, mean: 0 };
  let scored = 0;
  for (const sample of poses.samples) {
    const { file, transform, camera, time, tracking } = sample ?? {};
    if (typeof file !== 'string' || !/^frame_\d{5}\.jpg$/.test(file) || names.has(file) ||
        !Array.isArray(transform) || transform.length !== 16 || !transform.every(Number.isFinite) ||
        !camera || ![camera.width, camera.height].every((n) => Number.isInteger(n) && n > 0 && n <= MAX_RECORDING_IMAGE_DIMENSION) ||
        ![camera.fx, camera.fy].every((n) => Number.isFinite(n) && n > 0) ||
        ![camera.cx, camera.cy, time].every(Number.isFinite) ||
        !['normal', 'limited'].includes(tracking)) throw new Error(`invalid recording sample: ${file}`);
    names.add(file);
    if (tracking === 'limited') {
      dropped.limited++;
      continue;
    }
    const image = await read(`${root}${images}/${file}`, 64 << 20);
    const scale = Math.min(1, 320 / Math.max(camera.width, camera.height));
    const width = Math.max(3, Math.round(camera.width * scale));
    const height = Math.max(3, Math.round(camera.height * scale));
    const gray = run('ffmpeg', ['-nostdin', '-v', 'error', '-xerror', '-f', 'mjpeg',
      '-max_pixels', String(MAX_RECORDING_IMAGE_DIMENSION ** 2), '-i', 'pipe:0', '-frames:v', '1',
      '-vf', `scale=${width}:${height}:flags=area`, '-pix_fmt', 'gray', '-threads:v', '1', '-f', 'rawvideo', 'pipe:1'],
      { input: image, encoding: null });
    if (gray.length !== width * height) throw new Error(`could not score recording frame: ${file}`);
    const score = laplacianVariance(gray, width, height);
    scored++;
    sharpness.min = Math.min(sharpness.min, score);
    sharpness.max = Math.max(sharpness.max, score);
    sharpness.mean += score;
    if (score < minSharpness) {
      dropped.blurry++;
      continue;
    }
    const stem = file.slice(0, -4);
    const { width: dw, height: dh } = sample.depth ?? {};
    if (![dw, dh].every((n) => Number.isInteger(n) && n > 0 && n <= 2048)) throw new Error(`invalid depth dimensions: ${file}`);
    for (const [key, ext, size] of [['file', 'depth', 4], ['confidence', 'conf', 1]]) {
      const name = `${stem}.${ext}`;
      const path = `depth/${name}`;
      if (sample.depth[key] !== name && sample.depth[key] !== path) throw new Error(`invalid depth path: ${file}`);
      const bytes = await read(root + path, dw * dh * size + 64 * 1024);
      if (bytes.length !== dw * dh * size) throw new Error(`invalid depth byte count: ${path}`);
      writeFileSync(join(stage, path), bytes);
    }
    writeFileSync(join(stage, 'images', file), image);
    kept.push(sample);
    frames.push({ file, source: file, time, sharpness: score });
  }
  sharpness.mean /= scored;
  const metadata = { manifest: 'manifest.json', poses: 'poses.json' };
  writeFileSync(join(stage, metadata.manifest), manifestBytes);
  const selected = { ...poses, samples: kept };
  writeFileSync(join(stage, metadata.poses), `${JSON.stringify(selected, null, 2)}
`);
  return {
    ...photoReport('recording', frames), metadata, candidates: poses.samples.length, dropped,
    sharpness: scored ? sharpness : null, angularCoverage: angularCoverage(selected), depthFrames: kept.length,
  };
}

async function ingestBundle(input, writePhoto, stage, metadataDir, copyBrowserPhotos, minSharpness, multipleInputs) {
  const { readZipEntry, readZipIndex } = await import('../../apps/web/src/scene/zipIndex.ts');
  const blob = await openAsBlob(input);
  const entries = await readZipIndex(blob);
  const manifests = [...entries.keys()].filter((path) =>
    /(^|\/)manifest\.json$/.test(path) && safePath(path) && !path.startsWith('__MACOSX/'));
  if (manifests.length !== 1) throw new Error('expected one manifest.json in capture bundle');
  const [manifestPath] = manifests;
  const root = manifestPath.slice(0, -'manifest.json'.length);
  const read = (path, limit) => {
    const entry = entries.get(path);
    if (!entry || entry.compressedSize > limit) throw new Error(`missing or oversized bundle entry: ${path}`);
    return readZipEntry(blob, entry, limit);
  };
  const manifestBytes = await read(manifestPath, 16 << 20);
  const manifest = JSON.parse(Buffer.from(manifestBytes).toString('utf8'));
  if (manifest?.schema !== 'bike-capture/1') throw new Error('expected bike-capture/1 manifest');
  const images = typeof manifest.images === 'string' ? manifest.images.replace(/\/$/, '') : 'images';
  if (!safePath(images) || (manifest.poses != null && !safePath(manifest.poses))) throw new Error('invalid paths in capture manifest');
  if (manifest.mode === 'recording' && manifest.model === null) {
    if (multipleInputs) throw new Error('a recording bundle must be the only input');
    return ingestRecording(manifest, manifestBytes, root, images, read, stage, minSharpness);
  }
  const prefix = `${root}${images}/`;
  const names = [...entries.keys()].filter((path) => path.startsWith(prefix)).map((path) => path.slice(prefix.length))
    .filter((name) => PHOTO.test(name) && !name.includes('/') && safeComponent(name)).sort(fileOrder);
  const frames = [];
  for (const name of names) {
    const bytes = await read(prefix + name, 64 << 20);
    frames.push(writePhoto(name, (out) => writeFileSync(out, bytes)));
  }
  mkdirSync(join(stage, metadataDir), { recursive: true });
  const metadata = { manifest: join(metadataDir, 'manifest.json'), poses: null };
  writeFileSync(join(stage, metadata.manifest), manifestBytes);
  const report = { ...photoReport('bundle', frames), metadata, angularCoverage: null };
  const posePath = root + (manifest.poses ?? 'poses.json');
  if (entries.has(posePath)) {
    const poseBytes = await read(posePath, 16 << 20);
    metadata.poses = join(metadataDir, 'poses.json');
    writeFileSync(join(stage, metadata.poses), poseBytes);
    try {
      report.angularCoverage = angularCoverage(JSON.parse(Buffer.from(poseBytes).toString('utf8')));
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error;
    }
    if (!report.angularCoverage) report.warnings.push('Could not estimate angular coverage from poses.json.');
  } else if (manifest.poses) {
    report.warnings.push('The capture manifest names a missing poses file.');
  }
  if (copyBrowserPhotos && typeof manifest.photos === 'string') {
    const folder = manifest.photos.replace(/\/$/, '');
    if (!safePath(folder)) throw new Error('invalid photos path in capture manifest');
    const photoPrefix = `${root}${folder}/`;
    metadata.photos = join(metadataDir, 'browser');
    mkdirSync(join(stage, metadata.photos));
    for (const path of entries.keys()) {
      if (!path.startsWith(photoPrefix)) continue;
      const name = path.slice(photoPrefix.length);
      if (!/\.jpe?g$/i.test(name) || name.includes('/') || !safeComponent(name)) continue;
      writeFileSync(join(stage, metadata.photos, name), await read(path, 64 << 20), { flag: 'wx' });
    }
  }
  return report;
}

export async function ingest(inputs, { out, target, minSharpness = 20, keepPhotos = false, copyBrowserPhotos = false }) {
  if (!inputs.length) throw new Error('give at least one video, photo folder or .bikecapture.zip');
  target = clampTarget(target);
  if (!Number.isFinite(minSharpness) || minSharpness < 0) throw new Error('--min-sharpness must be a finite nonnegative number');
  const files = inputs.map((input) => {
    const path = resolve(input);
    const stat = statSync(path);
    if (stat.isDirectory()) return { path, kind: 'photos' };
    if (stat.isFile() && /\.bikecapture\.zip$/i.test(path)) return { path, kind: 'bundle' };
    if (stat.isFile() && /\.(mov|mp4)$/i.test(path)) return { path, kind: 'video' };
    throw new Error(`unsupported input: ${input}`);
  });
  const destination = resolve(out);
  mkdirSync(dirname(destination), { recursive: true });
  const stage = mkdtempSync(join(dirname(destination), '.ingest-'));
  try {
    const images = join(stage, 'images');
    mkdirSync(images);
    const reports = [];
    let startNumber = 1;
    // Reserve the sequential video names before copying photos whose original names may collide.
    for (const [index, { path, kind }] of files.entries()) {
      if (kind !== 'video') continue;
      const result = await ingestVideo(path, images, startNumber, { target, minSharpness });
      startNumber += result.kept;
      reports[index] = { input: path, ...result };
    }
    const writePhoto = photoWriter(images);
    const hashes = keepPhotos ? null : new Set();
    const bundles = files.filter(({ kind }) => kind === 'bundle').length;
    for (const [index, { path, kind }] of files.entries()) {
      if (kind === 'video') continue;
      const result = kind === 'bundle'
        ? await ingestBundle(path, writePhoto, stage, bundles === 1 ? '.' : `inputs/${index + 1}`, copyBrowserPhotos, minSharpness, files.length > 1)
        : ingestFolder(path, writePhoto, hashes);
      reports[index] = { input: path, ...result };
    }
    const ordering = reports.every(({ kind }) => kind === 'video' || kind === 'recording') ? 'sequential' : 'unordered';
    const report = { ordering, target, minSharpness, ...(copyBrowserPhotos && { copiedBrowserPhotos: true }), inputs: reports };
    writeFileSync(join(stage, 'ingest.json'), `${JSON.stringify(report, null, 2)}\n`);
    // A rename publishes the whole run together and refuses to replace a nonempty destination.
    renameSync(stage, destination);
    return report;
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }
}
