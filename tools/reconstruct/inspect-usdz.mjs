import { unzipSync } from 'fflate';
import { Box3, Texture, Vector3 } from 'three';

const USD = /\.(usd|usda|usdc)$/i;
const IMAGE = /\.(png|jpe?g|avif|webp)$/i;
const MAPS = ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'aoMap', 'emissiveMap', 'alphaMap'];

export async function inspectUsdz(bytes) {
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
  object.traverse((mesh) => {
    if (!mesh.isMesh) return;
    const count = mesh.geometry.getAttribute('position')?.count ?? 0;
    vertices += count;
    triangles += (mesh.geometry.index?.count ?? count) / 3;
    for (const mat of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
      for (const key of MAPS) if (mat[key]) textures.add(mat[key].image);
    }
  });
  return {
    inspection: 'viewer USD parser and composer (texture presence only)',
    triangles, vertices, sizeMeters, textures: textures.size,
    bounds: { min: bounds.min.toArray(), max: bounds.max.toArray() },
    sourceTransform: object.matrix.toArray(),
  };
}
