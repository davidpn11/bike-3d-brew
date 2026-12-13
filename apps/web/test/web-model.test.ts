import { spawnSync } from 'node:child_process';
import { Document } from '@gltf-transform/core';
import { describe, expect, it } from 'vitest';
import { makeKtx2 } from '../../../tools/fixtures/make-compressed-glb.mjs';
import { createIO, ktx2Args, ktx2Info, optimizeGlb, textureGpuBytes, textureSlots } from '../../../tools/optimize-glb.mjs';
import { GROUND_CLEANUP, attachMaps, bakeJob, glbPositions, webModelOptions } from '../../../tools/reconstruct/web-model.mjs';

// tools/reconstruct/web-model.mjs (dense capture → web GLB) and the KTX2 / GPU-memory parts of tools/optimize-glb.mjs.
// The Blender bake itself runs as `blender --background --python tools/reconstruct/web-model/bake.py -- --self-test`.

// 4×4 PNGs, distinct so the optimizer's dedup keeps three textures.
const png = (b64: string) => Uint8Array.from(Buffer.from(b64, 'base64'));
const PNG = png('iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAIAAAAmkwkpAAAALElEQVQIHTXBQQEAMAwCMXAzOUhA2kmojMraq4nJ60DawdLqmLwOpB0src4HmLUNJXgi3mgAAAAASUVORK5CYII=');
const MAPS = {
  color: png('iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAIAAAAmkwkpAAAAL0lEQVQIHWOUE+FqspGrO/KoyUaOcUGABgMMMMqJcDXZyNUdedRkI8e4IECDAQYAN8UKZWbw0r4AAAAASUVORK5CYII='),
  normal: png('iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAIAAAAmkwkpAAAAMElEQVQIHWOUE+FKyvk6bwp3Us5XxoaG/wwwwCgnwpWU83XeFO6knK+MDQ3/GWAAAJcrDgH6IIMqAAAAAElFTkSuQmCC'),
  ao: png('iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAIAAAAmkwkpAAAAMElEQVQIHTXBoQEAMAgDMGrRaI5BozmyGo3uWVNLkOHcmy7uQZJ9yHDuTRf3IMm+B79lD2VRL8UrAAAAAElFTkSuQmCC'),
};

/** One triangle under a node moved by (1, 2, 3), with a plain material. */
async function triangleGlb(): Promise<Uint8Array> {
  const doc = new Document();
  const buffer = doc.createBuffer();
  const position = doc.createAccessor().setType('VEC3').setArray(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0])).setBuffer(buffer);
  const uv = doc.createAccessor().setType('VEC2').setArray(new Float32Array([0, 0, 1, 0, 0, 1])).setBuffer(buffer);
  const prim = doc.createPrimitive().setAttribute('POSITION', position).setAttribute('TEXCOORD_0', uv).setMaterial(doc.createMaterial('low'));
  const node = doc.createNode('bike').setMesh(doc.createMesh().addPrimitive(prim)).setTranslation([1, 2, 3]);
  doc.createScene().addChild(node);
  return (await createIO()).writeBinary(doc);
}

describe('web-model options', () => {
  it('defaults to 150k triangles, a 4096² color atlas, 2048² normal and AO maps, KTX2', () => {
    expect(webModelOptions(['dense.usdz', 'web.glb'])).toEqual({
      input: 'dense.usdz', output: 'web.glb', params: undefined, triangles: 150000, textures: 'ktx2',
      colorSize: 4096, normalSize: 2048, aoSize: 2048, work: undefined, blender: undefined,
    });
    expect(webModelOptions(['d.glb', 'o.glb', '--triangles', '100000', '--normal-size', '4096', '--textures', 'png', '--params', 'crop.json'])).toMatchObject({
      triangles: 100000, normalSize: 4096, textures: 'png', params: 'crop.json',
    });
  });

  it('rejects what the bake cannot use', () => {
    expect(() => webModelOptions(['dense.usdz'])).toThrow(/usage/);
    expect(() => webModelOptions(['a.usdz', 'b.glb', 'c.glb'])).toThrow(/usage/);
    expect(() => webModelOptions(['dense.obj', 'web.glb'])).toThrow(/USDZ/);
    expect(() => webModelOptions(['dense.usdz', 'web.gltf'])).toThrow(/\.glb/);
    expect(() => webModelOptions(['dense.usdz', 'web.glb', '--triangles', '12.5'])).toThrow(/--triangles/);
    expect(() => webModelOptions(['dense.usdz', 'web.glb', '--triangles', '10'])).toThrow(/--triangles/);
    expect(() => webModelOptions(['dense.usdz', 'web.glb', '--color-size', '3000'])).toThrow(/--color-size/);
    expect(() => webModelOptions(['dense.usdz', 'web.glb', '--textures', 'webp'])).toThrow(/--textures/);
  });
});

describe('web-model bake job', () => {
  const options = webModelOptions(['dense.usdz', 'web.glb']);

  it('fills in the defaults', () => {
    const job = bakeJob(options, {}, { work: '/w' });
    expect(job).toMatchObject({ out: '/w/low.glb', workDir: '/w', transform: null, box: null, ground: null, keepNear: null, minComponent: 0.02, roughness: 0.6, triangles: 150000 });
    expect(job.in).toMatch(/dense\.usdz$/);
  });

  it('passes a checked crop: transform, oriented box, ground, reference model', () => {
    const transform = { R: [[1, 0, 0], [0, 1, 0], [0, 0, 1]], t: [0, -0.1, 0] };
    const job = bakeJob(options, { transform, box: { min: [-1, 0, -0.5], max: [1, 1.4, 0.5] }, ground: 0, keepNear: { model: 'v1.glb', distance: 0.02 }, roughness: 0.4 }, { work: '/w', refPoints: '/w/ref.f32' });
    expect(job).toMatchObject({ transform, ground: 0, keepNear: { points: '/w/ref.f32', distance: 0.02 }, roughness: 0.4 });
    expect(bakeJob(options, { keepNear: { model: 'v1.glb' } }, { work: '/w', refPoints: '/w/ref.f32' }).keepNear?.distance).toBe(0.012);
  });

  it('passes the boxes to remove (stands, racks), none by default', () => {
    const rack = { min: [-2, -1, 0.09], max: [-0.15, 0.32, 2] };
    expect(bakeJob(options, { remove: [rack] }, { work: '/w' }).remove).toEqual([rack]);
    expect(bakeJob(options, {}, { work: '/w' }).remove).toEqual([]);
  });

  it('passes ground cleanup with its defaults filled in', () => {
    const defaults = { cell: 0.03, band: 0.025, slope: 0.4, rise: 0.1, up: 0.5 };
    expect(bakeJob(options, { groundCleanup: true }, { work: '/w' }).groundCleanup).toEqual(defaults);
    expect(bakeJob(options, { groundCleanup: { band: 0.015, slope: 0.6 } }, { work: '/w' }).groundCleanup).toEqual({ ...defaults, band: 0.015, slope: 0.6 });
    expect(bakeJob(options, { groundCleanup: false }, { work: '/w' }).groundCleanup).toBeNull();
    expect(Object.fromEntries(Object.entries(GROUND_CLEANUP).map(([k, [d]]) => [k, d]))).toEqual(defaults);
  });

  it('rejects malformed crop JSON instead of handing it to Blender', () => {
    const bad = (params: Record<string, unknown>) => () => bakeJob(options, params, { work: '/w', refPoints: '/w/ref.f32' });
    expect(bad({ transform: { R: [[1, 0, 0]], t: [0, 0, 0] } })).toThrow(/transform\.R/);
    expect(bad({ transform: { R: [[1, 0, 0], [0, 1, 0], [0, 0, 'x']], t: [0, 0, 0] } })).toThrow(/transform\.R\[2\]/);
    expect(bad({ transform: { R: [[1, 0, 0], [0, 1, 0], [0, 0, 1]] } })).toThrow(/transform\.t/);
    expect(bad({ box: { min: [0, 0], max: [1, 1, 1] } })).toThrow(/box\.min/);
    expect(bad({ ground: '0' })).toThrow(/ground/);
    expect(bad({ remove: { min: [0, 0, 0], max: [1, 1, 1] } })).toThrow(/remove: expected a list/);
    expect(bad({ remove: [{ min: [0, 0, 0], max: [1, 1, 1] }, null] })).toThrow(/remove\[1\]\.min/);
    expect(bad({ minComponent: 2 })).toThrow(/minComponent/);
    expect(bad({ roughness: -1 })).toThrow(/roughness/);
    expect(bad({ keepNear: { model: 'v1.glb', distance: 5 } })).toThrow(/keepNear\.distance/);
    expect(() => bakeJob(options, { keepNear: { model: 'v1.glb' } }, { work: '/w' })).toThrow(/reference model/);
    expect(bad({ groundCleanup: 'yes' })).toThrow(/groundCleanup: true/);
    expect(bad({ groundCleanup: [0.03] })).toThrow(/groundCleanup: true/);
    expect(bad({ groundCleanup: { cell: 0 } })).toThrow(/groundCleanup\.cell/);
    expect(bad({ groundCleanup: { up: 1.5 } })).toThrow(/groundCleanup\.up/);
    expect(bad({ groundCleanup: { band: '0.02' } })).toThrow(/groundCleanup\.band/);
  });

  // The crop, ground cleanup (a wheel sunk into a bumpy, sloping lawn) and component tests in bake.py, when Blender is here.
  const blender = [process.env.BLENDER, '/Applications/Blender.app/Contents/MacOS/Blender', 'blender'].find((b) => b && !spawnSync(b, ['--version']).error);
  it.skipIf(!blender)('passes the Blender-side self-test (when Blender is installed)', () => {
    const bake = new URL('../../../tools/reconstruct/web-model/bake.py', import.meta.url).pathname;
    const r = spawnSync(blender!, ['--background', '--factory-startup', '--python-exit-code', '1', '--python', bake, '--', '--self-test'], { encoding: 'utf8' });
    expect(r.stdout).toContain('self-test ok');
    expect(r.status).toBe(0);
  }, 60_000);
});

describe('web-model GLB steps', () => {
  it('reads reference positions in world space (node transforms applied)', async () => {
    expect([...(await glbPositions(await triangleGlb()))]).toEqual([1, 2, 3, 2, 2, 3, 1, 3, 3]);
  });

  it('puts the baked color, normal and occlusion maps on the material', async () => {
    const doc = await (await createIO()).readBinary(await attachMaps(await triangleGlb(), MAPS, 0.5));
    const [material] = doc.getRoot().listMaterials();
    expect(material.getBaseColorTexture()?.getName()).toBe('color');
    expect(material.getNormalTexture()?.getName()).toBe('normal');
    expect(material.getOcclusionTexture()?.getName()).toBe('occlusion');
    expect([material.getMetallicFactor(), material.getRoughnessFactor()]).toEqual([0, 0.5]);
    expect(textureSlots(doc).get(material.getNormalTexture()!)).toBe('normal');
    expect(textureSlots(doc).get(material.getOcclusionTexture()!)).toBe('data');
  });
});

describe('optimize-glb textures', () => {
  it('encodes normal maps as UASTC and color / data maps as ETC1S, all with mips', () => {
    expect(ktx2Args('normal')).toEqual(expect.arrayContaining(['-ktx2', '-mipmap', '-uastc', '-normal_map', '-linear']));
    expect(ktx2Args('color')).toEqual(expect.arrayContaining(['-ktx2', '-mipmap', '-etc1s', '-srgb']));
    expect(ktx2Args('data')).toEqual(expect.arrayContaining(['-etc1s', '-linear']));
  });

  it('lets a normal-map use win over color, and color over data', async () => {
    const doc = new Document();
    const shared = doc.createTexture('shared');
    const other = doc.createTexture('other');
    doc.createMaterial().setOcclusionTexture(shared).setBaseColorTexture(other);
    doc.createMaterial().setNormalTexture(shared).setMetallicRoughnessTexture(other);
    const slots = textureSlots(doc);
    expect([slots.get(shared), slots.get(other)]).toEqual(['normal', 'color']);
  });

  it('reads KTX2 headers and estimates phone GPU memory with mips', () => {
    expect(ktx2Info(new Uint8Array(10))).toBeNull();
    expect(ktx2Info(PNG)).toBeNull();
    const rgba = makeKtx2();
    expect(ktx2Info(rgba)).toMatchObject({ width: 4, height: 4, etc1s: false });
    const etc1s = rgba.slice();
    new DataView(etc1s.buffer).setUint32(12, 0, true); // vkFormat 0: transcoded at load
    new DataView(etc1s.buffer).setUint32(44, 1, true); // BasisLZ
    expect(ktx2Info(etc1s)).toMatchObject({ vkFormat: 0, etc1s: true });
    const mb = (t: Parameters<typeof textureGpuBytes>[0]) => textureGpuBytes(t) / 2 ** 20;
    expect(mb({ width: 4096, height: 4096, mimeType: 'image/webp' })).toBeCloseTo(85.33, 2); // RGBA8
    expect(mb({ width: 4096, height: 4096, mimeType: 'image/ktx2', etc1s: true })).toBeCloseTo(10.67, 2); // ETC2 RGB
    expect(mb({ width: 2048, height: 2048, mimeType: 'image/ktx2' })).toBeCloseTo(5.33, 2); // UASTC → ASTC 4×4
    expect(mb({ width: 2048, height: 2048, mimeType: 'image/ktx2', vkFormat: 43 })).toBeCloseTo(21.33, 2); // uncompressed KTX2
  });

  it('reports texture sizes and GPU memory in its stats', async () => {
    const glb = await attachMaps(await triangleGlb(), MAPS);
    const { stats } = await optimizeGlb(glb, { compress: 'none' });
    expect(stats.textures.map((t) => [t.name, t.width, t.mimeType])).toEqual([['color', 4, 'image/png'], ['normal', 4, 'image/png'], ['occlusion', 4, 'image/png']]);
    expect(stats.gpuBytes).toBe(3 * Math.round((4 * 4 * 4 * 4) / 3));
  });

  const basisu = !spawnSync('basisu', ['-version']).error;
  it.skipIf(!basisu)('encodes KTX2 per texture use with basisu (when installed)', async () => {
    const glb = await attachMaps(await triangleGlb(), MAPS);
    const { bytes, stats } = await optimizeGlb(glb, { compress: 'none', textures: 'ktx2' });
    const doc = await (await createIO()).readBinary(bytes);
    expect(doc.getRoot().listExtensionsUsed().map((e) => e.extensionName)).toContain('KHR_texture_basisu');
    const info = doc.getRoot().listTextures().map((t) => [t.getName(), ktx2Info(t.getImage()!)?.etc1s]);
    expect(info).toEqual([['color', true], ['normal', false], ['occlusion', true]]);
    expect(stats.gpuBytes).toBeLessThan(3 * 4 * 4 * 4);
  });
});
