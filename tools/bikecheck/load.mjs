// Reads a GLB (Meshopt, Draco and KTX2 too) into what the bike check measures: one welded triangle mesh in the viewer's
// model-root space, with a colour and a shown / hidden flag per triangle from the base colour texture.

import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname } from 'node:path';
import { createIO } from '../optimize-glb.mjs';

const ATLAS_SIDE = 2048; // px: the colour texture is read at the first mip level this small (1 mm per texel on an 8192² atlas of v4)

/**
 * @param {Uint8Array} bytes GLB
 * @returns {Promise<Mesh>} positions as the viewer shows them (centred in x and z, lowest point at y = 0: loaders.ts centerOnGround)
 */
export async function loadGlb(bytes) {
  const doc = await (await createIO()).readBinary(bytes);
  const pos = [];
  const tri = [];
  const uv = [];
  const added = [];
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  let texture = null;
  let hasUv = true;
  const v = [0, 0, 0];
  for (const node of doc.getRoot().listNodes()) {
    const m = node.getWorldMatrix();
    for (const prim of node.getMesh()?.listPrimitives() ?? []) {
      const position = prim.getAttribute('POSITION');
      if (!position || prim.getMode() !== 4) continue;
      // The spokes the web step adds are drawn, not rebuilt: they count for the model's bounds and are not checked.
      const drawn = node.getName().startsWith('spokes');
      const base = pos.length / 3;
      const out = drawn ? added : pos;
      for (let i = 0; i < position.getCount(); i++) {
        position.getElement(i, v);
        const p = [m[0] * v[0] + m[4] * v[1] + m[8] * v[2] + m[12], m[1] * v[0] + m[5] * v[1] + m[9] * v[2] + m[13], m[2] * v[0] + m[6] * v[1] + m[10] * v[2] + m[14]];
        for (let k = 0; k < 3; k++) {
          lo[k] = Math.min(lo[k], p[k]);
          hi[k] = Math.max(hi[k], p[k]);
        }
        out.push(p[0], p[1], p[2]);
      }
      if (drawn) continue;
      const tex = prim.getAttribute('TEXCOORD_0');
      const map = prim.getMaterial()?.getBaseColorTexture() ?? null;
      // shortcut: one colour texture for the whole mesh (what the web step writes); a second one is read as untextured.
      texture ??= map;
      hasUv &&= !!tex && map === texture;
      for (let i = 0; i < position.getCount(); i++) uv.push(...(tex ? tex.getElement(i, [0, 0]) : [0, 0]));
      const indices = prim.getIndices();
      for (let i = 0; i < (indices?.getCount() ?? position.getCount()); i++) tri.push(base + (indices ? indices.getScalar(i) : i));
    }
  }
  if (!tri.length) throw new Error('no triangles in the GLB');
  const origin = [(lo[0] + hi[0]) / 2, lo[1], (lo[2] + hi[2]) / 2];
  for (const list of [pos, added]) for (let i = 0; i < list.length; i++) list[i] -= origin[i % 3];
  const mesh = weld(new Float64Array(pos), new Uint32Array(tri), new Float32Array(uv));
  mesh.added = new Float64Array(added);
  const image = hasUv && texture ? await decodeTexture(texture.getImage(), texture.getMimeType()) : null;
  mesh.textured = !!image;
  paint(mesh, image);
  return mesh;
}

/**
 * Merges vertices at one position (a GLB splits them on UV seams) and drops triangles without area.
 * @returns {Mesh} P xyz per vertex, F vertex ids per triangle, uv per triangle corner
 */
export function weld(positions, indices, uvs) {
  const ids = new Map();
  const P = [];
  const remap = new Uint32Array(positions.length / 3);
  for (let i = 0; i < remap.length; i++) {
    const key = `${positions[3 * i]},${positions[3 * i + 1]},${positions[3 * i + 2]}`;
    let id = ids.get(key);
    if (id === undefined) {
      id = P.length / 3;
      ids.set(key, id);
      P.push(positions[3 * i], positions[3 * i + 1], positions[3 * i + 2]);
    }
    remap[i] = id;
  }
  const F = [];
  const uv = [];
  for (let t = 0; t < indices.length; t += 3) {
    const [a, b, c] = [remap[indices[t]], remap[indices[t + 1]], remap[indices[t + 2]]];
    if (a === b || b === c || a === c) continue;
    F.push(a, b, c);
    for (let k = 0; k < 3; k++) uv.push(uvs ? uvs[2 * indices[t + k]] : 0, uvs ? uvs[2 * indices[t + k] + 1] : 0);
  }
  const n = F.length / 3;
  return { P: new Float64Array(P), F: new Uint32Array(F), uv: new Float32Array(uv), color: new Uint8Array(3 * n).fill(128), shown: new Uint8Array(n).fill(1), textured: false, added: new Float64Array(0) };
}

/** Colour and alpha of each triangle at the middle of its UVs. A triangle under the viewer's alpha cut-off (0.5) is hidden. */
export function paint(mesh, image) {
  if (!image) return;
  const { width, height, rgba } = image;
  for (let t = 0; t < mesh.shown.length; t++) {
    const u = (mesh.uv[6 * t] + mesh.uv[6 * t + 2] + mesh.uv[6 * t + 4]) / 3;
    const w = (mesh.uv[6 * t + 1] + mesh.uv[6 * t + 3] + mesh.uv[6 * t + 5]) / 3;
    const x = Math.min(width - 1, Math.max(0, Math.floor((u - Math.floor(u)) * width)));
    const y = Math.min(height - 1, Math.max(0, Math.floor((w - Math.floor(w)) * height)));
    const o = 4 * (y * width + x);
    mesh.color.set(rgba.subarray(o, o + 3), 3 * t);
    mesh.shown[t] = rgba[o + 3] >= 128 ? 1 : 0;
  }
}

const RGBA32 = 13; // basis_transcoder's uncompressed target format

let basis; // the transcoder module, loaded once

/**
 * RGBA pixels of a Basis KTX2 texture, at the first mip level no larger than ATLAS_SIDE.
 * shortcut: PNG, JPEG and WebP textures are not decoded (null: every triangle counts as shown and the colour check is skipped);
 * the web step and the texture step write KTX2. Add a decoder when a pipeline stage hands over another format.
 * @returns {Promise<{ width: number, height: number, rgba: Uint8Array } | null>}
 */
export async function decodeTexture(bytes, mimeType) {
  if (mimeType !== 'image/ktx2') return null;
  if (!basis) {
    // three.js ships the Basis transcoder as a classic script for its worker; in Node it asks for require and __dirname.
    const require = createRequire(import.meta.url);
    const js = require.resolve('three/examples/jsm/libs/basis/basis_transcoder.js');
    const BASIS = new Function('require', '__dirname', `${readFileSync(js, 'utf8')}; return BASIS;`)(require, dirname(js));
    basis = await BASIS({ wasmBinary: readFileSync(js.replace(/js$/, 'wasm')) });
    basis.initializeBasis();
  }
  const file = new basis.KTX2File(bytes);
  try {
    if (!file.isValid() || !file.startTranscoding()) throw new Error('the colour texture is not a Basis KTX2 file');
    let level = 0;
    while (level < file.getLevels() - 1 && Math.max(file.getWidth(), file.getHeight()) >> level > ATLAS_SIDE) level++;
    const { origWidth: width, origHeight: height } = file.getImageLevelInfo(level, 0, 0);
    // An atlas without mips is read whole; 8192² is the largest the web step writes.
    if (!(width > 0 && height > 0 && width * height <= 8192 * 8192)) throw new Error(`colour texture of ${width}×${height} px: too large to read`);
    const rgba = new Uint8Array(width * height * 4);
    if (!file.transcodeImage(rgba, level, 0, 0, RGBA32, 0, -1, -1)) throw new Error('the colour texture did not transcode');
    return { width, height, rgba };
  } finally {
    file.close();
    file.delete();
  }
}

/**
 * @typedef {{ P: Float64Array, F: Uint32Array, uv: Float32Array, color: Uint8Array, shown: Uint8Array, textured: boolean, added: Float64Array }} Mesh
 */
