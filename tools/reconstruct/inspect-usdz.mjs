import { unzipSync } from 'fflate';
import { Box3, Quaternion, Texture, Vector3 } from 'three';

const USD = /\.(usd|usda|usdc)$/i;
const IMAGE = /\.(png|jpe?g|avif|webp)$/i;
const MAPS = ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'aoMap', 'emissiveMap', 'alphaMap'];

const EDGE_SAMPLES = 100_000;

/** `orientation` ([x, y, z, w], model space) also measures the mesh along those axes, e.g. the bike box's. */
export async function inspectUsdz(bytes, { orientation } = {}) {
  const { parseLayer } = await import('../../apps/web/src/viewer/usd/usdz.ts');
  const { FastUSDComposer } = await import('../../apps/web/src/viewer/usd/composer.ts');
  let unpacked = 0;
  const files = unzipSync(bytes, { filter: ({ name, originalSize }) => {
    if (!(USD.test(name) || IMAGE.test(name))) return false;
    unpacked += originalSize;
    if (unpacked > 2 ** 30) throw new Error('USDZ layers and textures exceed 1 GiB unpacked');
    return true;
  } });
  const root = Object.keys(files).find((name) => USD.test(name));
  if (!root) throw new Error('USDZ has no USD layer');

  const assets = Object.create(null);
  for (const [name, data] of Object.entries(files)) assets[name] = USD.test(name) ? await parseLayer(data) : data;
  // The viewer's composer resolves real material bindings. Node has no HTML Image decoder;
  // count referenced, nonempty packed textures without decoding pixels.
  class NodeComposer extends FastUSDComposer {
    _createTextureFromData(data) {
      return data instanceof Uint8Array && data.length ? new Texture(data) : null;
    }
  }
  const object = new NodeComposer().compose(assets[root], assets, {}, root.slice(0, root.lastIndexOf('/') + 1));
  const bounds = new Box3().setFromObject(object, true);
  const sizeMeters = bounds.getSize(new Vector3()).toArray();
  let triangles = 0;
  let vertices = 0;
  const textures = new Set();
  const meshes = [];
  object.updateMatrixWorld(true);
  object.traverse((mesh) => {
    if (!mesh.isMesh) return;
    const count = mesh.geometry.getAttribute('position')?.count ?? 0;
    vertices += count;
    triangles += (mesh.geometry.index?.count ?? count) / 3;
    if (count) meshes.push(mesh);
    for (const mat of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
      for (const key of MAPS) if (mat[key]) textures.add(mat[key].image);
    }
  });
  // Median edge length over an even sample of triangles, and the extent along the given axes.
  const step = Math.max(1, Math.floor(triangles / EDGE_SAMPLES));
  const edges = [];
  const corners = [new Vector3(), new Vector3(), new Vector3()];
  const toAxes = orientation && new Quaternion(...orientation).invert();
  const oriented = new Box3();
  for (const mesh of meshes) {
    const position = mesh.geometry.getAttribute('position');
    const index = mesh.geometry.index;
    const corner = (i, v) => v.fromBufferAttribute(position, index ? index.getX(i) : i).applyMatrix4(mesh.matrixWorld);
    for (let t = 0; t < (index?.count ?? position.count) / 3; t += step) {
      const [a, b, c] = corners.map((v, k) => corner(3 * t + k, v));
      edges.push(a.distanceTo(b), b.distanceTo(c), c.distanceTo(a));
    }
    if (toAxes) for (let i = 0; i < position.count; i++) oriented.expandByPoint(corners[0].fromBufferAttribute(position, i).applyMatrix4(mesh.matrixWorld).applyQuaternion(toAxes));
  }
  edges.sort((a, b) => a - b);
  return {
    inspection: 'viewer USD parser and composer (texture presence only)',
    triangles, vertices, sizeMeters, textures: textures.size,
    medianEdgeMeters: edges.length ? edges[edges.length >> 1] : null,
    ...(toAxes && { orientedSizeMeters: oriented.getSize(new Vector3()).toArray() }),
    bounds: { min: bounds.min.toArray(), max: bounds.max.toArray() },
    sourceTransform: object.matrix.toArray(),
  };
}
