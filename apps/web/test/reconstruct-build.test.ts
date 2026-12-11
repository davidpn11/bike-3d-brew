import { unzipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { buildVerdict, mapMacPoses } from '../../../tools/reconstruct/build.mjs';
import { packageCapture } from '../../../tools/reconstruct/package.mjs';
import { POSES_SCHEMA, readCaptureBundle } from '../src/scene/capture';
import { IDENTITY, imageForSample } from '../src/scene/photos';

describe('Mac capture rebuild', () => {
  it('keeps phone metadata and JPEG bytes and updates the manifest to describe the rebuilt contents', async () => {
    const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]);
    const poses = { schema: POSES_SCHEMA, samples: [{ sample: 1, file: 'IMG_0007.jpg', transform: IDENTITY }] };
    const checklist = [{ id: 'fork', label: 'Fork', done: true }];
    const zip = packageCapture({
      name: 'Shop bike', createdAt: '2026-04-05T06:07:08Z', source: 'photos', backend: 'object-capture-mac', detail: 'reduced',
      original: {
        name: 'Phone name', device: 'iPhone', mode: 'area', createdAt: '2026-01-02T03:04:05Z', checklist,
        model: 'legacy.usdz', photos: 'legacy/', imageCount: 900,
      },
      model: { name: 'reconstructed.usdz', data: new Uint8Array([1]) },
      poses, images: [{ name: 'IMG_0007.HEIC', data: new Uint8Array([2]) }],
      photos: [{ name: 'IMG_0007.jpg', data: jpeg }],
    });
    const files = unzipSync(zip);
    expect(JSON.parse(new TextDecoder().decode(files['manifest.json']))).toMatchObject({
      name: 'Shop bike', device: 'iPhone', mode: 'area', createdAt: '2026-04-05T06:07:08Z', checklist,
      source: 'photos', backend: 'object-capture-mac', detail: 'reduced', model: 'model.usdz', poses: 'poses.json',
      photos: 'photos/', images: 'images/', imageCount: 1,
    });
    expect(files['photos/IMG_0007.jpg']).toEqual(jpeg);
    const bundle = await readCaptureBundle(zip);
    expect(imageForSample(bundle.poses!.samples[0], bundle.images)).toBe('photos/IMG_0007.jpg');
  });

  it('preserves recording metadata and publishes only the rebuilt model and posed JPEGs', async () => {
    const file = 'frame_00001.jpg';
    const jpeg = Uint8Array.of(255, 216, 255, 217);
    const checklist = [{ id: 'pass', label: 'Pass', done: true }];
    const zip = packageCapture({
      name: 'Recorded bike', source: 'photos', backend: 'object-capture-mac', detail: 'reduced',
      original: { mode: 'recording', model: null, depth: 'depth/', app: '0.1.0-alpha.0', checklist },
      model: { name: 'model.usdz', data: Uint8Array.of(1) },
      images: [{ name: file, data: jpeg }], photos: [{ name: file, data: jpeg }],
      poses: { schema: POSES_SCHEMA, samples: [{ sample: 0, file, transform: IDENTITY }] },
    });
    const manifest = JSON.parse(new TextDecoder().decode(unzipSync(zip)['manifest.json']));
    expect(manifest).toMatchObject({ mode: 'recording', model: 'model.usdz', app: '0.1.0-alpha.0', checklist });
    expect(manifest).not.toHaveProperty('depth');
    const bundle = await readCaptureBundle(zip);
    expect(imageForSample(bundle.poses!.samples[0], bundle.images)).toBe(`photos/${file}`);
  });

  it('keeps Mac transforms and maps staged names back to their browser copies by name', () => {
    const transform = IDENTITY.slice();
    transform[12] = 2.5;
    const poses = {
      schema: POSES_SCHEMA,
      samples: [
        { sample: 0, file: '2_IMG_007.HEIC', transform },
        { sample: 7, file: 'missing.jpg', transform },
        { sample: 8, transform },
      ],
    };
    expect(mapMacPoses(poses, new Map([['2_img_007.heic', 'IMG_007.jpg'], ['img_008.heic', 'IMG_008.jpg']]))).toEqual({
      schema: POSES_SCHEMA,
      samples: [{ sample: 0, file: 'IMG_007.jpg', transform }],
    });
  });

  it('warns about dimensions and texture gaps and fails on invalid geometry', () => {
    const valid = { triangles: 8000, vertices: 24000, sizeMeters: [0.2, 0.5, 3], textures: 1 };
    expect(buildVerdict(valid, [])).toBe('ready');
    expect(buildVerdict({ ...valid, sizeMeters: [0.2, 0.49, 3.01], textures: 0 }, ['stitching incomplete']))
      .toBe('usable with warnings: stitching incomplete; no packed texture bound to the mesh; bike length or height is outside 0.5–3 m');
    expect(buildVerdict({ ...valid, triangles: 0 }, [])).toBe('failed: USDZ has no valid mesh triangles');
    expect(buildVerdict({ ...valid, sizeMeters: [NaN, 1, 1] }, [])).toBe('failed: USDZ has invalid bounds');
    expect(buildVerdict(undefined, [], 'no photos')).toBe('failed: no photos');
  });
});
