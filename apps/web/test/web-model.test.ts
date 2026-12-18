import { spawnSync } from 'node:child_process';
import { Document } from '@gltf-transform/core';
import { describe, expect, it } from 'vitest';
import { makeKtx2 } from '../../../tools/fixtures/make-compressed-glb.mjs';
import { createIO, ktx2Args, ktx2Info, optimizeGlb, textureGpuBytes, textureSlots } from '../../../tools/optimize-glb.mjs';
import { GROUND_CLEANUP, SPOKE_DEFAULTS, addSpokes, attachMaps, bakeJob, glbPositions, spokeMesh, webModelOptions } from '../../../tools/reconstruct/web-model.mjs';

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

  it('passes wheels for added spokes with their defaults, none by default', () => {
    const wheel = { hub: [-0.5, 0.35, 0], axis: [0, 0, 2], rim: 0.3 };
    expect(bakeJob(options, { spokes: [wheel] }, { work: '/w' }).spokes).toEqual([
      { ...wheel, count: 32, cross: 3, flanges: [-0.03, 0.03], flangeRadius: 0.025, thickness: 0.002, phase: 0 },
    ]);
    expect(bakeJob(options, { spokes: [{ ...wheel, count: 28, cross: 2, flanges: [-0.035, 0.02] }] }, { work: '/w' }).spokes[0]).toMatchObject({ count: 28, cross: 2, flanges: [-0.035, 0.02] });
    expect(bakeJob(options, {}, { work: '/w' }).spokes).toEqual([]);
    // Bake.py empties each wheel's spoke zone of the rebuild's broken stubs.
    // …and, nearer the hub, of the thin sheets between the two spoke cones.
    expect(bakeJob(options, { spokes: [wheel] }, { work: '/w' }).hollow).toEqual([
      { hub: wheel.hub, axis: wheel.axis, inner: 0.12, outer: 0.285, half: 0.02 },
      { hub: wheel.hub, axis: wheel.axis, inner: 0.04, outer: 0.12, flanges: [-0.03, 0.03], flangeRadius: 0.025, rim: 0.3 },
    ]);
    // A tyre's hidden underside is rebuilt for every wheel, unless switched off.
    expect(bakeJob(options, { spokes: [wheel] }, { work: '/w' }).tyres).toEqual([wheel]);
    expect(bakeJob(options, { spokes: [wheel], roundTyres: false }, { work: '/w' }).tyres).toEqual([]);
    expect(bakeJob(options, {}, { work: '/w' }).tyres).toEqual([]);
    expect(Object.fromEntries(Object.entries(SPOKE_DEFAULTS).map(([k, [d]]) => [k, d]))).toEqual({ count: 32, cross: 3, flangeRadius: 0.025, thickness: 0.002, phase: 0 });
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
    const wheel = { hub: [0, 0.35, 0], axis: [0, 0, 1], rim: 0.3 };
    expect(bad({ spokes: wheel })).toThrow(/spokes: expected a list/);
    expect(bad({ spokes: [{ ...wheel, rim: undefined }] })).toThrow(/spokes\[0\]\.rim/);
    expect(bad({ spokes: [{ ...wheel, axis: [0, 0, 0] }] })).toThrow(/spokes\[0\]\.axis/);
    expect(bad({ spokes: [wheel, { ...wheel, hub: [0, 1] }] })).toThrow(/spokes\[1\]\.hub/);
    expect(bad({ spokes: [{ ...wheel, count: 31 }] })).toThrow(/even integer/);
    expect(bad({ spokes: [{ ...wheel, count: 64 }] })).toThrow(/spokes\[0\]\.count/);
    expect(bad({ spokes: [{ ...wheel, flanges: [0.03] }] })).toThrow(/spokes\[0\]\.flanges/);
    expect(bad({ spokes: [{ ...wheel, flanges: [0.03, 'x'] }] })).toThrow(/spokes\[0\]\.flanges\[1\]/);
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

describe('added spokes', () => {
  const wheel = { hub: [-0.5, 0.35, 0.01] as [number, number, number], axis: [0, 0, 1] as [number, number, number], rim: 0.3, count: 32, cross: 3, flanges: [-0.03, 0.035] as [number, number], flangeRadius: 0.025, thickness: 0.002, phase: 0 };
  /** Each spoke is 12 vertices, alternating hub end and rim end around a 6-sided prism: its two centre points. */
  const ends = (positions: Float32Array) => Array.from({ length: positions.length / 36 }, (_, s) => {
    const mean = (odd: number) => [0, 1, 2].map((k) => Array.from({ length: 6 }, (_, i) => positions[36 * s + 3 * (2 * i + odd) + k]).reduce((a, b) => a + b) / 6);
    return { hub: mean(0), rim: mean(1) };
  });

  it('runs every spoke from a flange hole to a rim hole, rim holes evenly spaced and never shared', () => {
    const { positions, normals, indices } = spokeMesh([wheel]);
    expect(positions.length / 3).toBe(32 * 12);
    expect(indices.length / 3).toBe(32 * 12);
    expect(normals.length).toBe(positions.length);
    const spokes = ends(positions);
    const rimHoles = new Set<number>();
    for (const [s, { hub, rim }] of spokes.entries()) {
      expect(Math.hypot(hub[0] + 0.5, hub[1] - 0.35)).toBeCloseTo(0.025, 6);
      expect(hub[2] - 0.01).toBeCloseTo(s % 2 ? 0.035 : -0.03, 6);
      expect(Math.hypot(rim[0] + 0.5, rim[1] - 0.35)).toBeCloseTo(0.3, 6);
      expect(rim[2]).toBeCloseTo(0.01, 6);
      const hole = (Math.atan2(rim[1] - 0.35, rim[0] + 0.5) / (2 * Math.PI)) * 32;
      expect(hole - Math.round(hole)).toBeCloseTo(0, 4);
      rimHoles.add((Math.round(hole) + 32) % 32);
    }
    expect(rimHoles.size).toBe(32);
    // 3-cross: the rim hole sits 3 flange holes (3 × 22.5°) round from the hub hole.
    const turn = (p: number[]) => Math.atan2(p[1] - 0.35, p[0] + 0.5);
    const offsets = spokes.map(({ hub, rim }) => Math.abs(((turn(rim) - turn(hub) + 3 * Math.PI) % (2 * Math.PI)) - Math.PI));
    for (const o of offsets) expect(o).toBeCloseTo((3 * 2 * Math.PI) / 16, 6);
  });

  it('gives spokes their thickness and moves them with the model origin', () => {
    const { positions } = spokeMesh([wheel]);
    const [first] = ends(positions);
    expect(Math.hypot(positions[0] - first.hub[0], positions[1] - first.hub[1], positions[2] - first.hub[2])).toBeCloseTo(0.001, 6);
    const moved = spokeMesh([wheel], [0.1, -0.2, 0.3]).positions;
    expect(moved[0]).toBeCloseTo(positions[0] - 0.1, 6);
    expect(moved[1]).toBeCloseTo(positions[1] + 0.2, 6);
    expect(moved[2]).toBeCloseTo(positions[2] - 0.3, 6);
  });

  it('adds them to the GLB as their own untextured mesh, leaving the bike alone', async () => {
    const bike = await attachMaps(await triangleGlb(), MAPS);
    expect(await addSpokes(bike, [], [0, 0, 0])).toBe(bike);
    const doc = await (await createIO()).readBinary(await addSpokes(bike, [wheel, { ...wheel, hub: [0.5, 0.35, 0] }], [0, 0, 0]));
    const node = doc.getRoot().listNodes().find((n) => n.getName() === 'spokes (added)')!;
    const prim = node.getMesh()!.listPrimitives()[0];
    expect(prim.getIndices()!.getCount()).toBe(2 * 32 * 12 * 3);
    expect(prim.getMaterial()!.getBaseColorTexture()).toBeNull();
    expect(doc.getRoot().listMaterials().find((m) => m.getName() !== 'spokes')!.getBaseColorTexture()?.getName()).toBe('color');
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
