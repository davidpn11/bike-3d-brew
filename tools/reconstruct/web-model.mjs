#!/usr/bin/env node
// Dense reconstruction → sharp, phone-friendly web GLB (docs/RECONSTRUCTION.md#web-model).
//
//   node tools/reconstruct/web-model.mjs dense.usdz out.glb [--params crop.json] [--triangles 150000]
//        [--color-size 4096] [--normal-size 2048] [--ao-size 2048] [--textures ktx2|png] [--work dir] [--blender path]
//
// 1. Blender (tools/reconstruct/web-model/bake.py): crop to the bike, stand it upright on y = 0, simplify to
//    --triangles, unwrap a new bike-only atlas, bake base color, a tangent-space normal map and AO from the
//    dense mesh. 2. Here: attach the maps and run tools/optimize-glb.mjs (KTX2 + Meshopt).
//
// crop.json, all optional (frames are Y-up meters; the bike frame is x forward, y up, z drive side):
//   transform {R: 3x3, t: [3]}      input → bike frame (R may carry a uniform scale), e.g. from the bike box
//   box {min, max}                  keep triangles inside this box of the bike frame (an oriented box of the input)
//   ground                          drop triangles lying wholly below this height (bike frame)
//   remove [{min, max}, …]          drop triangles with a corner in any of these boxes (bike frame): stands, racks
//   keepNear {model, distance}      keep only vertices within distance (m) of an earlier GLB in the bike frame
//   minComponent                    drop connected pieces under this fraction of the largest (default 0.02)
//   groundCleanup                   true or {cell, band, slope, rise, up}: remove ground that isn't level (GROUND_CLEANUP)
//   roughness                       material roughness (default 0.6; dense rebuilds carry no roughness map)
//   spokes [{hub, axis, rim, …}, …] add spokes per wheel (bike frame; photogrammetry can't rebuild 2 mm wires): SPOKE_DEFAULTS;
//                                   the rebuild's broken stubs and thin sheets in each wheel's spoke zone go, and a tyre
//                                   underside the ground hid is rebuilt from the tyre's clean arc (roundTyres false: not)

import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { createIO, optimizeGlb } from '../optimize-glb.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const BLENDER_MAC = '/Applications/Blender.app/Contents/MacOS/Blender';
const SIZES = [512, 1024, 2048, 4096, 8192];

/**
 * groundCleanup defaults and limits [default, min, max] (meters, bike frame). Per `cell` of the floor plan the lowest
 * upward-facing triangle (normal y > `up`) samples the floor, which may rise `slope` per meter between samples; upward
 * triangles within `band` of it go, then every connected piece that never rises `rise` above it. Tuned on a lawn that
 * rises 9 cm and tilts 7° under a bike: the rim beds over the tyres sit 6.5 cm up.
 */
export const GROUND_CLEANUP = { cell: [0.03, 0.01, 0.2], band: [0.025, 0, 0.2], slope: [0.4, 0, 5], rise: [0.1, 0, 1], up: [0.5, 0, 1] };

/**
 * A crop.json wheel's optional fields [default, min, max] (meters, degrees). `hub` (centre), `axis` (any length) and
 * `rim` (radius where the spokes end, inside the rim) are required. Holes alternate between the two flanges, at `flanges`
 * along the axis; `cross` 0 laces radially. A 32-hole, 3-cross wheel with black spokes by default.
 */
export const SPOKE_DEFAULTS = { count: [32, 12, 48], cross: [3, 0, 4], flangeRadius: [0.025, 0.01, 0.1], thickness: [0.002, 0.0005, 0.01], phase: [0, -360, 360] };

/**
 * Spokes as thin open prisms, one per spoke: positions, outward normals and triangle indices (bike frame minus `origin`,
 * the point bake.py moved to 0 when it stood the bike up).
 * @param {{ hub: number[], axis: number[], rim: number, count: number, cross: number, flanges: number[], flangeRadius: number, thickness: number, phase: number }[]} wheels
 * @param {number[]} origin
 */
export function spokeMesh(wheels, origin = [0, 0, 0], sides = 6) {
  const positions = [];
  const normals = [];
  const indices = [];
  const unit = (v) => { const n = Math.hypot(...v); return v.map((x) => x / n); };
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  for (const w of wheels) {
    const a = unit(w.axis);
    const u = unit(cross(a, Math.abs(a[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0]));
    const v = cross(a, u);
    const n = w.count / 2;
    const at = (angle, radius, along) => [0, 1, 2].map((k) => w.hub[k] - origin[k] + a[k] * along + radius * (Math.cos(angle) * u[k] + Math.sin(angle) * v[k]));
    for (let s = 0; s < w.count; s++) {
      // Flanges take alternate holes, offset by half a hole; on each flange spokes alternate leading and trailing.
      const side = s % 2;
      const j = (s - side) / 2;
      const hubAngle = (2 * Math.PI * (j + side / 2)) / n + (w.phase * Math.PI) / 180;
      const rimAngle = hubAngle + ((j % 2 ? 1 : -1) * w.cross * 2 * Math.PI) / n;
      const p = at(hubAngle, w.flangeRadius, w.flanges[side]);
      const q = at(rimAngle, w.rim, 0);
      const d = unit(q.map((x, k) => x - p[k]));
      const e1 = unit(cross(d, Math.abs(d[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0]));
      const e2 = cross(d, e1);
      const base = positions.length / 3;
      for (let i = 0; i < sides; i++) {
        const t = (2 * Math.PI * i) / sides;
        const out = [0, 1, 2].map((k) => Math.cos(t) * e1[k] + Math.sin(t) * e2[k]);
        for (const end of [p, q]) {
          positions.push(...end.map((x, k) => x + (out[k] * w.thickness) / 2));
          normals.push(...out);
        }
        const [a0, a1, b0, b1] = [base + 2 * i, base + 2 * i + 1, base + ((2 * i + 2) % (2 * sides)), base + ((2 * i + 3) % (2 * sides))];
        indices.push(a0, b0, a1, a1, b0, b1);
      }
    }
  }
  return { positions: new Float32Array(positions), normals: new Float32Array(normals), indices: new Uint32Array(indices) };
}

export const USAGE =
  'usage: node tools/reconstruct/web-model.mjs dense.usdz|glb out.glb [--params crop.json] [--triangles 150000] ' +
  '[--color-size 4096] [--normal-size 2048] [--ao-size 2048] [--textures ktx2|png] [--work dir] [--blender path]';

/**
 * Command line → options, validated. Normal and AO default to 2048²: the dense mesh's 3 mm edges are already
 * resolved at ~0.9 mm per texel there, and AO is smooth; color gets 4096² for the captured 0.45 mm/px detail.
 * @param {string[]} argv
 */
export function webModelOptions(argv) {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      params: { type: 'string' },
      triangles: { type: 'string', default: '150000' },
      'color-size': { type: 'string', default: '4096' },
      'normal-size': { type: 'string', default: '2048' },
      'ao-size': { type: 'string', default: '2048' },
      textures: { type: 'string', default: 'ktx2' },
      work: { type: 'string' },
      blender: { type: 'string' },
    },
  });
  const [input, output] = positionals;
  if (!input || !output || positionals.length > 2) throw new Error(USAGE);
  if (!/\.(usdz|usdc|usda|usd|glb|gltf)$/i.test(input)) throw new Error(`${input}: expected a USDZ/USD or GLB/glTF dense model`);
  if (!/\.glb$/i.test(output)) throw new Error(`${output}: the web model is written as .glb`);
  const triangles = Number(values.triangles);
  if (!Number.isInteger(triangles) || triangles < 1000 || triangles > 2_000_000) throw new Error('--triangles: an integer from 1000 to 2000000');
  const size = (name) => {
    const n = Number(values[name]);
    if (!SIZES.includes(n)) throw new Error(`--${name}: one of ${SIZES.join(', ')}`);
    return n;
  };
  if (!['ktx2', 'png'].includes(values.textures)) throw new Error('--textures: ktx2 or png');
  return {
    input, output, params: values.params, triangles, textures: /** @type {'ktx2'|'png'} */ (values.textures),
    colorSize: size('color-size'), normalSize: size('normal-size'), aoSize: size('ao-size'), work: values.work, blender: values.blender,
  };
}

/**
 * The job bake.py runs: crop parameters checked (untrusted JSON), defaults filled in.
 * @param {ReturnType<typeof webModelOptions>} options
 * @param {Record<string, any>} params crop.json
 * @param {{ work: string, refPoints?: string }} paths
 */
export function bakeJob(options, params, paths) {
  const vec3 = (v, name) => {
    if (!Array.isArray(v) || v.length !== 3 || !v.every(Number.isFinite)) throw new Error(`${name}: expected [x, y, z]`);
    return v;
  };
  const num = (v, name, min, max) => {
    if (v === undefined) return undefined;
    if (!Number.isFinite(v) || v < min || v > max) throw new Error(`${name}: expected a number from ${min} to ${max}`);
    return v;
  };
  const { transform, box, keepNear, groundCleanup: gc } = params;
  if (transform && (!Array.isArray(transform.R) || transform.R.length !== 3)) throw new Error('transform.R: expected a 3x3 matrix');
  if (params.remove !== undefined && !Array.isArray(params.remove)) throw new Error('remove: expected a list of {min, max} boxes');
  if (params.spokes !== undefined && !Array.isArray(params.spokes)) throw new Error('spokes: expected a list of wheels');
  const spokes = (params.spokes ?? []).map((w, i) => {
    const name = `spokes[${i}]`;
    const opt = Object.fromEntries(Object.entries(SPOKE_DEFAULTS).map(([k, [d, min, max]]) => [k, num(w?.[k], `${name}.${k}`, min, max) ?? d]));
    if (!Number.isInteger(opt.count) || opt.count % 2 || !Number.isInteger(opt.cross)) throw new Error(`${name}: count must be an even integer, cross an integer`);
    const axis = vec3(w?.axis, `${name}.axis`);
    if (Math.hypot(...axis) < 1e-6) throw new Error(`${name}.axis: must not be zero`);
    const flanges = w?.flanges ?? [-0.03, 0.03];
    if (!Array.isArray(flanges) || flanges.length !== 2) throw new Error(`${name}.flanges: expected [along, along]`);
    // `?? NaN`: required, so a missing value fails the range check instead of passing as undefined.
    return { hub: vec3(w?.hub, `${name}.hub`), axis, rim: num(w?.rim ?? NaN, `${name}.rim`, 0.15, 0.5), ...opt,
      flanges: flanges.map((f, k) => num(f ?? NaN, `${name}.flanges[${k}]`, -0.1, 0.1)) };
  });
  if (keepNear && !paths.refPoints) throw new Error('keepNear: the reference model was not read');
  if (gc !== undefined && typeof gc !== 'boolean' && (typeof gc !== 'object' || gc === null || Array.isArray(gc))) throw new Error('groundCleanup: true, false or {cell, band, slope, rise, up}');
  const groundCleanup = gc ? Object.fromEntries(Object.entries(GROUND_CLEANUP).map(([k, [d, min, max]]) => [k, num(gc[k], `groundCleanup.${k}`, min, max) ?? d])) : null;
  return {
    in: resolve(options.input),
    out: join(paths.work, 'low.glb'),
    workDir: paths.work,
    transform: transform ? { R: transform.R.map((row, i) => vec3(row, `transform.R[${i}]`)), t: vec3(transform.t, 'transform.t') } : null,
    box: box ? { min: vec3(box.min, 'box.min'), max: vec3(box.max, 'box.max') } : null,
    ground: num(params.ground, 'ground', -10, 10) ?? null,
    remove: (params.remove ?? []).map((b, i) => ({ min: vec3(b?.min, `remove[${i}].min`), max: vec3(b?.max, `remove[${i}].max`) })),
    keepNear: keepNear ? { points: paths.refPoints, distance: num(keepNear.distance, 'keepNear.distance', 0.001, 0.5) ?? 0.012 } : null,
    minComponent: num(params.minComponent, 'minComponent', 0, 1) ?? 0.02,
    groundCleanup,
    triangles: options.triangles,
    colorSize: options.colorSize,
    normalSize: options.normalSize,
    aoSize: options.aoSize,
    aoDistance: 0.15, // m: crevices between parts darken, open tubes don't
    aoSamples: 128,
    cage: 0.004, // m: the simplified surface stays within a few mm of the dense one
    rayDistance: 0.012,
    margin: 8, // px of bake padding around each atlas island
    roughness: num(params.roughness, 'roughness', 0, 1) ?? 0.6,
    spokes,
    // The rebuild's broken spoke stubs go where the added spokes run: a 4 cm slab of the wheel plane, clear of the hub,
    // cassette and rotor (inside 0.4 × rim) and of the rim itself (15 mm). Nearer the hub only the space between the two
    // spoke cones goes (the rotor, caliper and cassette sit outside them), from 15 mm outside the flanges.
    hollow: spokes.flatMap(({ hub, axis, rim, flanges, flangeRadius }) => [
      { hub, axis, inner: 0.4 * rim, outer: rim - 0.015, half: 0.02 },
      { hub, axis, inner: flangeRadius + 0.015, outer: 0.4 * rim, flanges, flangeRadius, rim },
    ]),
    // Tyres are round: an underside the ground hid is rebuilt from the same tyre's clean arc (`roundTyres: false` turns it
    // off: a mudguard over most of a wheel would pass for the tyre).
    tyres: params.roundTyres === false ? [] : spokes.map(({ hub, axis, rim }) => ({ hub, axis, rim })),
  };
}

/** Adds the spokes as their own mesh and plain glossy-black material (no texture, nothing to bake). */
export async function addSpokes(glb, wheels, origin) {
  if (!wheels.length) return glb;
  const io = await createIO();
  const doc = await io.readBinary(glb);
  const { positions, normals, indices } = spokeMesh(wheels, origin);
  const buffer = doc.getRoot().listBuffers()[0] ?? doc.createBuffer();
  const accessor = (array, type) => doc.createAccessor().setArray(array).setType(type).setBuffer(buffer);
  const material = doc.createMaterial('spokes').setBaseColorFactor([0.02, 0.02, 0.02, 1]).setMetallicFactor(0.5).setRoughnessFactor(0.35);
  const prim = doc.createPrimitive().setMaterial(material).setIndices(accessor(indices, 'SCALAR'))
    .setAttribute('POSITION', accessor(positions, 'VEC3')).setAttribute('NORMAL', accessor(normals, 'VEC3'));
  doc.getRoot().listScenes()[0].addChild(doc.createNode('spokes (added)').setMesh(doc.createMesh('spokes').addPrimitive(prim)));
  return io.writeBinary(doc);
}

/** Every POSITION of a GLB in world space (decoded and dequantized), as float32 xyz triples. */
export async function glbPositions(bytes) {
  const doc = await (await createIO()).readBinary(bytes);
  const out = [];
  const v = [0, 0, 0];
  for (const node of doc.getRoot().listNodes()) {
    const mesh = node.getMesh();
    if (!mesh) continue;
    const m = node.getWorldMatrix();
    for (const prim of mesh.listPrimitives()) {
      const pos = prim.getAttribute('POSITION');
      for (let i = 0; i < (pos?.getCount() ?? 0); i++) {
        pos.getElement(i, v);
        out.push(m[0] * v[0] + m[4] * v[1] + m[8] * v[2] + m[12], m[1] * v[0] + m[5] * v[1] + m[9] * v[2] + m[13], m[2] * v[0] + m[6] * v[1] + m[10] * v[2] + m[14]);
      }
    }
  }
  return new Float32Array(out);
}

/** Puts the baked maps on the low mesh's material: base color, tangent-space normal map, occlusion. */
export async function attachMaps(lowGlb, maps, roughness = 0.6) {
  const io = await createIO();
  const doc = await io.readBinary(lowGlb);
  const material = doc.getRoot().listMaterials()[0] ?? doc.createMaterial('bike');
  for (const mesh of doc.getRoot().listMeshes()) for (const prim of mesh.listPrimitives()) prim.setMaterial(material);
  const texture = (name, image) => doc.createTexture(name).setImage(image).setMimeType('image/png');
  material
    .setBaseColorFactor([1, 1, 1, 1])
    .setBaseColorTexture(texture('color', maps.color))
    .setNormalTexture(texture('normal', maps.normal))
    .setOcclusionTexture(texture('occlusion', maps.ao))
    .setMetallicFactor(0)
    .setRoughnessFactor(roughness);
  return io.writeBinary(doc);
}

function findBlender(explicit) {
  for (const candidate of [explicit, process.env.BLENDER, BLENDER_MAC, 'blender']) {
    if (candidate && !spawnSync(candidate, ['--version']).error) return candidate;
  }
  throw new Error('Blender not found: install it (macOS: /Applications/Blender.app) or pass --blender / set BLENDER');
}

async function main(argv) {
  let options;
  try {
    options = webModelOptions(argv);
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(2);
  }
  const t = performance.now();
  const params = options.params ? JSON.parse(readFileSync(options.params, 'utf8')) : {};
  const work = resolve(options.work ?? mkdtempSync(join(tmpdir(), 'web-model-')));
  mkdirSync(work, { recursive: true });
  let refPoints;
  if (params.keepNear) {
    refPoints = join(work, 'keep-near.f32');
    const ref = resolve(options.params ? dirname(options.params) : '.', params.keepNear.model);
    writeFileSync(refPoints, await glbPositions(new Uint8Array(readFileSync(ref))));
  }
  const job = bakeJob(options, params, { work, refPoints });
  writeFileSync(join(work, 'job.json'), JSON.stringify(job, null, 1));
  const blender = findBlender(options.blender);
  const r = spawnSync(blender, ['--background', '--factory-startup', '--python', join(HERE, 'web-model', 'bake.py'), '--', join(work, 'job.json')], { stdio: 'inherit' });
  if (r.status !== 0 || !existsSync(join(work, 'report.json'))) throw new Error(`Blender bake failed (${r.signal ?? `exit ${r.status}`}); work files in ${work}`);
  const report = JSON.parse(readFileSync(join(work, 'report.json'), 'utf8'));
  const maps = Object.fromEntries(['color', 'normal', 'ao'].map((k) => [k, new Uint8Array(readFileSync(join(work, `${k}.png`)))]));
  const glb = await addSpokes(await attachMaps(new Uint8Array(readFileSync(job.out)), maps, job.roughness), job.spokes, report.origin);
  const { bytes, stats } = await optimizeGlb(glb, { textures: options.textures === 'ktx2' ? 'ktx2' : 'keep', compress: 'meshopt', log: console.log });
  writeFileSync(options.output, bytes);
  const mb = (n) => `${(n / 1048576).toFixed(2)} MB`;
  const summary = { ...report, trianglesOut: stats.trianglesOut, verticesOut: stats.verticesOut, downloadBytes: stats.outBytes, gpuBytes: stats.gpuBytes, textures: stats.textures };
  writeFileSync(join(work, 'summary.json'), JSON.stringify(summary, null, 1));
  console.log(
    `${options.input} → ${options.output}: ${report.trianglesIn} → ${report.trianglesCropped} cropped → ${stats.trianglesOut} triangles, ` +
      `atlas ${(report.atlasUsed * 100).toFixed(0)}% used, ${mb(stats.outBytes)} download, textures ~${mb(stats.gpuBytes)} of phone GPU memory ` +
      `(${((performance.now() - t) / 1000).toFixed(0)} s; work files in ${work})`,
  );
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) await main(process.argv.slice(2));
