import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { zipSync } from 'fflate';
import { expect, test } from 'vitest';
import { IDENTITY } from '../src/scene/photos';
import { angularCoverage, clampTarget, ingest, laplacianVariance, meanDifference, selectFrames, thumbnail } from '../../../tools/reconstruct/ingest.mjs';

const pixels = (length: number, value: number) => new Uint8Array(length).fill(value);
const candidate = (index: number, value: number, sharpness = 100) => ({
  index, time: index / 8, sharpness, thumbnail: pixels(256, value),
});

test('scores a sharp edge above its blurred version and a flat field', () => {
  const image = (row: number[]) => Uint8Array.from(Array.from({ length: 5 }, () => row).flat());
  const sharp = image([0, 0, 255, 255, 255]);
  const blurred = image([0, 64, 128, 192, 255]);
  expect(laplacianVariance(sharp, 5, 5)).toBeGreaterThan(laplacianVariance(blurred, 5, 5));
  expect(laplacianVariance(pixels(25, 128), 5, 5)).toBe(0);
  expect(thumbnail(pixels(64, 40), 8, 8)).toEqual(pixels(256, 40));
  expect(meanDifference(thumbnail(sharp, 5, 5), thumbnail(blurred, 5, 5))).toBeGreaterThan(0);
});

test('skips blurry and nearly identical frames relative to the last kept frame', () => {
  const candidates = [candidate(0, 10), candidate(1, 12), candidate(2, 20, 0), candidate(3, 40), candidate(4, 10)];
  const result = selectFrames(candidates);
  expect(result.kept.map((frame) => frame.index)).toEqual([0, 3, 4]);
  expect(result.dropped).toEqual({ blurry: 1, nearDuplicate: 1, timeWindow: 0 });
  expect(result.sharpness).toEqual({ min: 0, max: 100, mean: 80 });
  expect(selectFrames([]).sharpness).toBeNull();
});

test('takes the sharpest distinct frame in each window over the full video', () => {
  const candidates = Array.from({ length: 320 }, (_, i) => candidate(i, 40 * (Math.floor(i / 4) % 2), 30 + (i % 4)));
  const result = selectFrames(candidates, { target: 80 });
  expect(result.kept.map(({ index }) => index)).toEqual(Array.from({ length: 80 }, (_, i) => i * 4 + 3));
  expect(result.dropped.timeWindow).toBe(240);
});

test('clamps the requested frame count to 80–250', () => {
  expect(clampTarget()).toBe(150);
  expect(clampTarget(1)).toBe(80);
  expect(clampTarget(999)).toBe(250);
  expect(clampTarget(99.8)).toBe(100);
  expect(() => clampTarget(NaN)).toThrow('--target');
});

test('estimates azimuth through the wraparound and ignores invalid transforms', () => {
  const sample = (deg: number) => {
    const a = deg * Math.PI / 180;
    const transform = Array<number>(16).fill(0);
    transform[8] = -Math.sin(a);
    transform[10] = -Math.cos(a);
    return { transform };
  };
  expect(angularCoverage({ schema: 'bike-poses/1', samples: [sample(170), sample(-170), { transform: [] }] }))
    .toEqual({ azimuthDegrees: 20, largestGapDegrees: 340, samples: 2 });
});

test('keeps bundle originals and metadata while deduping loose photos and resolving filename collisions', async () => {
  const root = mkdtempSync(join(tmpdir(), 'reconstruct-ingest-'));
  try {
    const bundle = join(root, 'capture.bikecapture.zip');
    const photos = join(root, 'photos');
    const out = join(root, 'out');
    mkdirSync(photos);
    const original = Uint8Array.of(2, 4, 6, 8);
    const manifest = Buffer.from('{"schema":"bike-capture/1","images":"images/","poses":"poses.json"}\n');
    const poses = Buffer.from('{"schema":"bike-poses/1","samples":[]}\n');
    writeFileSync(bundle, zipSync({
      'Capture/manifest.json': manifest,
      'Capture/poses.json': poses,
      'Capture/images/IMG_1.HEIC': original,
      'Capture/photos/IMG_1.jpg': Uint8Array.of(1),
      'Capture/images/../escape.jpg': Uint8Array.of(2),
    }));
    writeFileSync(join(photos, 'IMG_1.heic'), original);
    writeFileSync(join(photos, 'IMG_2.heic'), original);
    const report = await ingest([bundle, photos], { out });
    expect(report.ordering).toBe('unordered');
    expect(report.inputs.map(({ candidates, kept }) => [candidates, kept])).toEqual([[1, 1], [2, 1]]);
    expect(report.inputs[1].frames).toEqual([{ source: 'IMG_1.heic', file: '2_IMG_1.heic' }]);
    expect(readFileSync(join(out, 'images', 'IMG_1.HEIC'))).toEqual(Buffer.from(original));
    expect(readFileSync(join(out, 'manifest.json'))).toEqual(manifest);
    expect(readFileSync(join(out, 'poses.json'))).toEqual(poses);
    const all = await ingest([photos], { out: join(root, 'all'), keepPhotos: true });
    expect(all.inputs[0].kept).toBe(2);
    await expect(ingest([photos], { out })).rejects.toThrow();
    expect(readFileSync(join(out, 'manifest.json'))).toEqual(manifest);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

const hasFfmpeg = spawnSync('ffmpeg', ['-version']).status === 0;

test.skipIf(!hasFfmpeg)('recording keeps sharp tracked frames and their original depth and poses', async () => {
  const jpeg = (pixels: Uint8Array) => {
    const result = spawnSync('ffmpeg', ['-v', 'error', '-f', 'rawvideo', '-pix_fmt', 'gray', '-video_size', '320x240',
      '-i', 'pipe:0', '-frames:v', '1', '-threads:v', '1', '-f', 'mjpeg', 'pipe:1'], { input: pixels });
    if (result.status !== 0) throw new Error(result.stderr.toString());
    return result.stdout;
  };
  const sharp = jpeg(Uint8Array.from({ length: 320 * 240 }, (_, i) => i % 16 < 8 ? 0 : 255));
  const blurry = jpeg(pixels(320 * 240, 90));
  const samples = [1, 2, 3, 4].map((id) => {
    const stem = `frame_0000${id}`;
    return {
      sample: id, file: `${stem}.jpg`, transform: IDENTITY, time: id / 4, tracking: id === 3 ? 'limited' : 'normal',
      camera: { width: 320, height: 240, fx: 250, fy: 250, cx: 160, cy: 120 },
      depth: { file: `depth/${stem}.depth`, confidence: `${stem}.conf`, width: 2, height: 1 },
    };
  });
  const json = (value: unknown) => Buffer.from(JSON.stringify(value));
  const root = mkdtempSync(join(tmpdir(), 'reconstruct-recording-'));
  try {
    const bundle = join(root, 'recording.bikecapture.zip');
    const out = join(root, 'out');
    const depth = Buffer.alloc(8);
    depth.writeFloatLE(1.5);
    const entries = {
      'Capture/manifest.json': json({ schema: 'bike-capture/1', mode: 'recording', model: null, depth: 'depth/' }),
      'Capture/poses.json': json({ schema: 'bike-poses/1', samples }),
      'Capture/images/frame_00001.jpg': sharp,
      'Capture/images/frame_00002.jpg': blurry,
      'Capture/images/frame_00004.jpg': sharp,
      'Capture/depth/frame_00001.depth': depth,
      'Capture/depth/frame_00004.depth': depth,
      'Capture/depth/frame_00001.conf': Uint8Array.of(2, 0),
      'Capture/depth/frame_00004.conf': Uint8Array.of(2, 0),
    };
    writeFileSync(bundle, zipSync(entries));
    const report = await ingest([bundle], { out });
    expect(report.ordering).toBe('sequential');
    expect(report.inputs[0]).toMatchObject({
      kind: 'recording', candidates: 4, kept: 2, depthFrames: 2,
      dropped: { blurry: 1, limited: 1, nearDuplicate: 0, timeWindow: 0 },
    });
    expect(JSON.parse(readFileSync(join(out, 'poses.json'), 'utf8')).samples).toEqual([samples[0], samples[3]]);
    expect(readFileSync(join(out, 'depth/frame_00004.depth'))).toEqual(depth);
    expect(readFileSync(join(out, 'depth/frame_00001.conf'))).toEqual(Buffer.from([2, 0]));
    expect(readFileSync(join(out, 'images/frame_00001.jpg'))).toEqual(sharp);

    writeFileSync(bundle, zipSync({ ...entries, 'Capture/depth/frame_00004.depth': depth.subarray(0, 4) }));
    await expect(ingest([bundle], { out: join(root, 'invalid') })).rejects.toThrow('invalid depth byte count');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
