// Generate disposable capture and video inputs for the Mac rebuild smoke test.
// Pass --recording [outDir] for a LiDAR recording bundle.
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { bikeToUsdz, createFixtureBike, lookAtTransform, MODEL_ORIGIN, zipBundle } from './make-capture-bundle.mjs';
import { recordingCamera, renderPhotos } from './render-photos.mjs';

const args = process.argv.slice(2);
const recordingOnly = args[0] === '--recording';
const out = resolve(args[recordingOnly ? 1 : 0] ?? 'tools/fixtures/out/rebuild');

async function writeRecording() {
  mkdirSync(out, { recursive: true });
  const count = 96;
  const samples = Array.from({ length: count }, (_, i) => {
    // Two overlapping horseshoe passes, reversing around the front at a higher elevation.
    const progress = i / (count - 1);
    const sweep = 1 - Math.abs(2 * progress - 1);
    const angle = (-150 + 300 * sweep) * Math.PI / 180;
    const eye = [1.55 * Math.cos(angle), 0.72 + 0.80 * progress, 1.55 * Math.sin(angle)].map((v, j) => v + MODEL_ORIGIN[j]);
    const target = [0, 0.56, 0].map((v, j) => v + MODEL_ORIGIN[j]);
    return {
      sample: i, file: `frame_${String(i + 1).padStart(5, '0')}.jpg`, transform: lookAtTransform(eye, target),
      camera: recordingCamera, time: i / 4, tracking: 'normal',
    };
  });
  const frames = await renderPhotos(samples, { executablePath: process.env.PW_CHROMIUM_PATH, textured: true, depth: true });
  const files = {
    'manifest.json': {
      schema: 'bike-capture/1', name: 'Synthetic horseshoe bike', createdAt: '2026-01-02T03:04:05Z',
      device: 'Synthetic iPhone', systemVersion: 'Synthetic', app: '0.1.0-alpha.0', mode: 'recording',
      model: null, poses: 'poses.json', images: 'images/', depth: 'depth/', imageCount: frames.length,
      checklist: [{ id: 'orbit', label: 'Capture horseshoe passes', done: true }],
    },
    'poses.json': { schema: 'bike-poses/1', samples },
  };
  for (const [i, { file, data, depth, confidence, width, height }] of frames.entries()) {
    if (!confidence.some((value) => value === 2)) throw new Error(`no rendered depth for ${file}`);
    const stem = file.slice(0, -4);
    samples[i].depth = { file: `depth/${stem}.depth`, confidence: `depth/${stem}.conf`, width, height };
    files[`images/${file}`] = data;
    files[`depth/${stem}.depth`] = depth;
    files[`depth/${stem}.conf`] = confidence;
  }
  const path = join(out, 'recording.bikecapture.zip');
  writeFileSync(path, zipBundle(files));
  console.log(`wrote ${frames.length} depth-equipped views to ${path}`);
}

if (recordingOnly) await writeRecording();
else await writeLegacyInputs();

async function writeLegacyInputs() {
  const frames = join(out, 'frames');
  mkdirSync(frames, { recursive: true });
  const samples = Array.from({ length: 144 }, (_, sample) => {
    const angle = sample / 48 * 2 * Math.PI;
    const height = 0.72 + sample / 144 * 0.95;
    const eye = [1.42 * Math.cos(angle), height, 1.42 * Math.sin(angle)].map((v, i) => v + MODEL_ORIGIN[i]);
    const target = [0, 0.56, 0].map((v, i) => v + MODEL_ORIGIN[i]);
    return { sample, file: `IMG_${String(sample).padStart(4, '0')}.jpg`, transform: lookAtTransform(eye, target) };
  });
  const photos = await renderPhotos(samples, { executablePath: process.env.PW_CHROMIUM_PATH, textured: true });
  const files = {
    'manifest.json': {
      schema: 'bike-capture/1', name: 'Synthetic orbit bike', device: 'Synthetic iPhone', mode: 'object',
      model: 'model.usdz', poses: 'poses.json', images: 'images/', photos: 'photos/', imageCount: photos.length,
      checklist: [{ id: 'orbit', label: 'Capture three passes', done: true }],
    },
    'model.usdz': bikeToUsdz(createFixtureBike(MODEL_ORIGIN)),
    'poses.json': { schema: 'bike-poses/1', samples },
  };
  for (const [index, { file, data }] of photos.entries()) {
    const jpg = join(frames, file);
    writeFileSync(jpg, data);
    files[`photos/${file}`] = data;
    if (index % 24 !== 0) {
      files[`images/${file}`] = data;
      continue;
    }
    const heic = file.replace(/\.jpg$/, '.HEIC');
    const heicPath = join(frames, heic);
    execFileSync('sips', ['-s', 'format', 'heic', jpg, '--out', heicPath]);
    files[`images/${heic}`] = readFileSync(heicPath);
    samples[index].file = heic;
  }
  writeFileSync(join(out, 'iphone.bikecapture.zip'), zipBundle(files));
  execFileSync('ffmpeg', ['-nostdin', '-y', '-v', 'error', '-framerate', '8', '-i', join(frames, 'IMG_%04d.jpg'),
    '-c:v', 'libx264', '-crf', '15', '-pix_fmt', 'yuv420p', join(out, 'orbit.mp4')], { stdio: 'inherit' });
  console.log(`wrote ${photos.length} views, a capture bundle and an orbit video to ${out}`);
}
