#!/usr/bin/env node
// Makes a phone-friendly GLB from a capture (docs/PERFORMANCE.md#optimizing-a-capture).
//
//   node tools/optimize-glb.mjs in.glb out.glb [options]
//
//   --compress meshopt|draco|none   geometry compression (default meshopt: smallest decoder, fastest decode)
//   --simplify <ratio>              keep this fraction of triangles (0–1), e.g. 0.5; off by default
//   --error <fraction>              simplifier error limit as a fraction of the mesh radius (default 0.001)
//   --textures keep|webp|ktx2       webp needs `bun add -d sharp`; ktx2 needs Basis Universal's `basisu` (or KTX-Software's `toktx`) on PATH
//   --max-texture <px>              downscale textures larger than this (needs sharp), e.g. 2048
//
// Always: dedup + weld (indexed geometry) + prune. USDZ captures go through tools/usdz-to-glb.py
// first. The viewer decodes Meshopt, Draco and KTX2 itself and only fetches the decoder a file needs.

import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { Logger, NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS, KHRTextureBasisu } from '@gltf-transform/extensions';
import { dedup, draco, meshopt, prune, simplify, textureCompress, weld } from '@gltf-transform/functions';
import draco3d from 'draco3dgltf';
import { MeshoptDecoder, MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer';

/**
 * @param {Uint8Array} input GLB bytes
 * @param {{ compress?: 'meshopt'|'draco'|'none', simplify?: number, error?: number, textures?: 'keep'|'webp'|'ktx2', maxTexture?: number, log?: (msg: string) => void }} [options]
 * @returns {Promise<{ bytes: Uint8Array, stats: { inBytes: number, outBytes: number, trianglesIn: number, trianglesOut: number, verticesIn: number, verticesOut: number, gpuBytes: number, textures: TextureStat[] } }>}
 */
export async function optimizeGlb(input, options = {}) {
  const { compress = 'meshopt', textures = 'keep', error = 0.001, log = () => {} } = options;
  const io = await createIO();
  const doc = await io.readBinary(input);
  const before = count(doc);

  const steps = [dedup(), weld()];
  if (options.simplify && options.simplify < 1) {
    await MeshoptSimplifier.ready;
    steps.push(simplify({ simplifier: MeshoptSimplifier, ratio: options.simplify, error }));
  }
  steps.push(prune());
  if (textures === 'webp' || options.maxTexture) {
    const sharp = await import('sharp').then((m) => m.default).catch(() => null);
    if (!sharp) throw new Error('--textures webp / --max-texture need sharp: bun add -d sharp');
    const size = options.maxTexture;
    steps.push(textureCompress({ encoder: sharp, targetFormat: textures === 'webp' ? 'webp' : undefined, resize: size ? [size, size] : undefined }));
  }
  if (compress === 'meshopt') steps.push(meshopt({ encoder: MeshoptEncoder, level: 'medium' }));
  else if (compress === 'draco') steps.push(draco({ method: 'edgebreaker' }));
  await doc.transform(...steps);
  const basisu = textures === 'ktx2' && !spawnSync('basisu', ['-version']).error;
  if (basisu) encodeKtx2(doc, log);

  let bytes = await io.writeBinary(doc);
  if (textures === 'ktx2' && !basisu) bytes = ktx2(bytes, log);
  const result = await io.readBinary(bytes);
  const after = count(result);
  const tex = textureStats(result);
  return {
    bytes,
    stats: {
      inBytes: input.length, outBytes: bytes.length, trianglesIn: before.triangles, trianglesOut: after.triangles, verticesIn: before.vertices, verticesOut: after.vertices,
      gpuBytes: tex.reduce((sum, t) => sum + t.gpuBytes, 0), textures: tex,
    },
  };
}

/** glTF Transform I/O with every extension and the Meshopt / Draco codecs registered. */
export async function createIO() {
  await MeshoptDecoder.ready;
  await MeshoptEncoder.ready;
  return new NodeIO().setLogger(new Logger(Logger.Verbosity.WARN)).registerExtensions(ALL_EXTENSIONS).registerDependencies({
    'meshopt.decoder': MeshoptDecoder,
    'meshopt.encoder': MeshoptEncoder,
    'draco3d.decoder': await draco3d.createDecoderModule(),
    'draco3d.encoder': await draco3d.createEncoderModule(),
  });
}

/**
 * basisu arguments per texture use. Normal maps get UASTC (ETC1S blocks show up as facets in the lighting);
 * color and data maps (occlusion, metallic-roughness) get ETC1S, a fraction of the size. All with mips.
 * @param {'color'|'normal'|'data'} slot
 */
export function ktx2Args(slot) {
  const mips = ['-ktx2', '-mipmap'];
  if (slot === 'normal') return [...mips, '-uastc', '-uastc_level', '2', '-uastc_rdo_l', '1', '-ktx2_zstandard_level', '18', '-linear', '-normal_map', '-mip_renorm'];
  return [...mips, '-etc1s', '-quality', '100', '-effort', '5', slot === 'color' ? '-srgb' : '-linear'];
}

/** The use that decides a texture's encoding: normal map wins over color, color over data. */
export function textureSlots(doc) {
  const rank = { data: 0, color: 1, normal: 2 };
  const slots = new Map();
  const set = (texture, slot) => texture && rank[slot] >= (rank[slots.get(texture)] ?? -1) && slots.set(texture, slot);
  for (const m of doc.getRoot().listMaterials()) {
    set(m.getNormalTexture(), 'normal');
    set(m.getBaseColorTexture(), 'color');
    set(m.getEmissiveTexture(), 'color');
    set(m.getOcclusionTexture(), 'data');
    set(m.getMetallicRoughnessTexture(), 'data');
  }
  return slots;
}

/** KTX2 in place with Basis Universal's basisu (Homebrew `basis_universal`), encoded per texture use. */
function encodeKtx2(doc, log) {
  const dir = mkdtempSync(join(tmpdir(), 'optimize-glb-'));
  try {
    const slots = textureSlots(doc);
    for (const [i, texture] of doc.getRoot().listTextures().entries()) {
      const ext = { 'image/png': 'png', 'image/jpeg': 'jpg' }[texture.getMimeType()];
      if (!ext) continue; // already KTX2, or WebP/AVIF that basisu cannot read: kept as is
      const slot = slots.get(texture) ?? 'color';
      const name = texture.getName() || `texture ${i}`;
      const src = join(dir, `${i}.${ext}`);
      const dst = join(dir, `${i}.ktx2`);
      writeFileSync(src, texture.getImage());
      log(`Encoding ${name} (${slot}) to KTX2 with basisu…`);
      const r = spawnSync('basisu', [...ktx2Args(slot), src, '-output_file', dst], { stdio: ['ignore', 'ignore', 'inherit'] });
      if (r.status !== 0) throw new Error(`basisu failed on ${name}`);
      texture.setImage(new Uint8Array(readFileSync(dst))).setMimeType('image/ktx2');
    }
    if (doc.getRoot().listTextures().some((t) => t.getMimeType() === 'image/ktx2')) doc.createExtension(KHRTextureBasisu).setRequired(true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** KTX2 (ETC1S) encoding with KTX-Software's toktx when basisu is missing; gltf-transform's CLI drives it. */
function ktx2(bytes, log) {
  if (spawnSync('toktx', ['--version']).error) throw new Error('--textures ktx2 needs basisu (brew install basis_universal) or KTX-Software (toktx) on PATH');
  const tmp = `${process.env.TMPDIR ?? '/tmp'}/optimize-glb-${process.pid}.glb`;
  writeFileSync(tmp, bytes);
  log('Encoding textures to KTX2 (ETC1S) with toktx…');
  const r = spawnSync('npx', ['--yes', '@gltf-transform/cli@4.5.1', 'etc1s', tmp, tmp], { stdio: 'inherit' });
  if (r.status) throw new Error('KTX2 encoding failed');
  return new Uint8Array(readFileSync(tmp));
}

/** @typedef {{ name: string, mimeType: string, width: number, height: number, bytes: number, gpuBytes: number }} TextureStat */

/**
 * Size and codec of a KTX2 file from its header, or null. Basis ETC1S is BasisLZ-supercompressed (scheme 1);
 * UASTC is stored raw or with Zstandard (0 / 2). Both have vkFormat 0 (transcoded at load).
 * @param {Uint8Array} bytes
 */
export function ktx2Info(bytes) {
  const id = [0xab, 0x4b, 0x54, 0x58, 0x20, 0x32, 0x30, 0xbb, 0x0d, 0x0a, 0x1a, 0x0a];
  if (bytes.length < 48 || id.some((b, i) => bytes[i] !== b)) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return { width: view.getUint32(20, true), height: view.getUint32(24, true), vkFormat: view.getUint32(12, true), etc1s: view.getUint32(44, true) === 1 };
}

/**
 * GPU memory of one texture with its mip chain (×4/3) as a phone holds it: PNG/JPEG/WebP and uncompressed KTX2
 * as RGBA8 (4 bytes/px); Basis KTX2 transcoded to ASTC 4×4 (UASTC, 1 byte/px) or ETC2 RGB (ETC1S, 0.5 byte/px).
 * shortcut: ETC1S with alpha (ETC2 RGBA, 1 byte/px) counts as opaque; no textures with alpha are made here.
 * @param {{ width: number, height: number, mimeType: string, etc1s?: boolean, vkFormat?: number }} t
 */
export function textureGpuBytes({ width, height, mimeType, etc1s = false, vkFormat = 0 }) {
  const perPixel = mimeType !== 'image/ktx2' || vkFormat !== 0 ? 4 : etc1s ? 0.5 : 1;
  return Math.round((width * height * perPixel * 4) / 3);
}

function textureStats(doc) {
  return doc.getRoot().listTextures().map((t) => {
    const image = t.getImage() ?? new Uint8Array();
    const mimeType = t.getMimeType();
    const ktx = mimeType === 'image/ktx2' ? ktx2Info(image) : null;
    const [width, height] = ktx ? [ktx.width, ktx.height] : (t.getSize() ?? [0, 0]);
    return { name: t.getName(), mimeType, width, height, bytes: image.length, gpuBytes: textureGpuBytes({ width, height, mimeType, etc1s: ktx?.etc1s, vkFormat: ktx?.vkFormat }) };
  });
}

function count(doc) {
  let triangles = 0;
  let vertices = 0;
  for (const mesh of doc.getRoot().listMeshes()) {
    for (const prim of mesh.listPrimitives()) {
      const n = prim.getAttribute('POSITION')?.getCount() ?? 0;
      vertices += n;
      if (prim.getMode() === 4) triangles += (prim.getIndices()?.getCount() ?? n) / 3;
    }
  }
  return { triangles: Math.round(triangles), vertices };
}

async function main(argv) {
  const [inPath, outPath] = argv.filter((a, i) => !a.startsWith('--') && !argv[i - 1]?.startsWith('--'));
  if (!inPath || !outPath) {
    console.error('usage: node tools/optimize-glb.mjs in.glb out.glb [--compress meshopt|draco|none] [--simplify 0.5] [--error 0.001] [--textures keep|webp|ktx2] [--max-texture 2048]');
    process.exit(2);
  }
  const opt = (name) => {
    const i = argv.indexOf(`--${name}`);
    return i >= 0 ? argv[i + 1] : undefined;
  };
  const num = (name) => (opt(name) === undefined ? undefined : Number(opt(name)));
  const t = performance.now();
  const { bytes, stats } = await optimizeGlb(new Uint8Array(readFileSync(inPath)), {
    compress: opt('compress') ?? 'meshopt',
    simplify: num('simplify'),
    error: num('error') ?? 0.001,
    textures: opt('textures') ?? 'keep',
    maxTexture: num('max-texture'),
    log: console.log,
  });
  writeFileSync(outPath, bytes);
  const mb = (n) => `${(n / 1048576).toFixed(2)} MB`;
  console.log(
    `${inPath} → ${outPath}: ${mb(stats.inBytes)} → ${mb(stats.outBytes)}, ${stats.trianglesIn} → ${stats.trianglesOut} triangles, ` +
      `${stats.verticesIn} → ${stats.verticesOut} vertices, textures ~${mb(stats.gpuBytes)} of phone GPU memory (${((performance.now() - t) / 1000).toFixed(1)} s)`,
  );
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) await main(process.argv.slice(2));
