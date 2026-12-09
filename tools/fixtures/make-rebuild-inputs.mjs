// Generate private, disposable inputs for the Mac rebuild smoke test.
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { bikeToUsdz, createFixtureBike, lookAtTransform, MODEL_ORIGIN, zipBundle } from './make-capture-bundle.mjs';
import { renderPhotos } from './render-photos.mjs';

const out = resolve(process.argv[2] ?? 'tools/fixtures/out/rebuild');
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
