// Experiment: the bike as a Gaussian splat trained from the recording's photos, instead of a textured mesh, so thin and
// see-through parts (spokes, chainring teeth and holes) and gloss look like the photos. A page of its own: the mesh
// viewer is untouched. The splat sits in the published scene's model-root frame, so that scene's area views fit it.
import { SparkRenderer, SplatMesh } from '@sparkjsdev/spark';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { easeInOutCubic, lerpView } from '../scene/camera';
import { type CameraView, parseScene } from '../scene/schema';
import { h } from '../ui/dom';
import './splat.css';

const SPLAT = 'splats/bombtrack-hook-v2/bike.spz';
const SCENE = 'scenes/bombtrack-hook-v2-3/scene.bike.json';

const root = document.getElementById('splat')!;
const status = h('div', { class: 's-status' }, 'Loading the splat…');
const renderer = new THREE.WebGLRenderer({ antialias: false, alpha: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
root.append(renderer.domElement, status);

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(40, 1, 0.01, 50);
camera.position.set(0, 0.9, 2.6);
const controls = new OrbitControls(camera, renderer.domElement);
controls.target.set(0, 0.5, 0);
controls.enableDamping = true;
scene.add(new SparkRenderer({ renderer }));
const bike = new SplatMesh({ url: SPLAT });
scene.add(bike);

function resize(): void {
  renderer.setSize(root.clientWidth, root.clientHeight, false);
  camera.aspect = root.clientWidth / Math.max(root.clientHeight, 1);
  camera.updateProjectionMatrix();
}
addEventListener('resize', resize);
resize();

let fly: { from: CameraView; to: CameraView; t0: number } | null = null;
function flyTo(to: CameraView): void {
  fly = { from: { position: camera.position.toArray(), target: controls.target.toArray() }, to, t0: performance.now() };
}

renderer.setAnimationLoop((now) => {
  if (fly) {
    const t = Math.min((now - fly.t0) / 700, 1);
    const v = lerpView(fly.from, fly.to, easeInOutCubic(t));
    camera.position.fromArray(v.position);
    controls.target.fromArray(v.target);
    if (t === 1) fly = null;
  }
  controls.update();
  renderer.render(scene, camera);
});

const bar = h('div', { class: 's-bar' }, h('strong', {}, 'Bombtrack Hook v2 · splat (experiment)'));
root.append(bar);
try {
  const res = await fetch(SCENE);
  const areas = parseScene(await res.json()).hotspots;
  for (const a of areas) bar.append(h('button', { type: 'button', onclick: () => flyTo(a.view) }, a.name));
  const first = areas.find((a) => a.id === 'area-frame') ?? areas[0];
  if (first) flyTo(first.view);
} catch {
  // The area buttons are a convenience; the splat still loads and orbits without them.
}
bar.append(h('a', { href: `./?scene=${SCENE}` }, 'Mesh viewer'));

try {
  await bike.initialized;
  status.textContent = 'Drag to orbit, pinch or scroll to zoom.';
  root.dataset.ready = 'true';
} catch {
  status.textContent = 'The splat could not be loaded.';
  root.dataset.ready = 'error';
}

// E2E: render and read back in one task (the drawing buffer isn't preserved), as the mesh viewer's screenshot does.
Object.assign(window, {
  __splat: {
    snapshot: () => {
      renderer.render(scene, camera);
      return renderer.domElement.toDataURL('image/png');
    },
  },
});
