#!/usr/bin/env node
// Renders the fixture bike from every fixture camera pose, so the synthetic capture bundle has
// "photos" that really show what each pose sees (useful to eyeball the close-up ranking):
//
//   node tools/fixtures/render-photos.mjs [outDir] && node tools/fixtures/make-capture-bundle.mjs --photos out.zip --images outDir
//
// Also importable: `renderPhotos(poses, { executablePath })` returns JPEG bytes per pose (the E2E
// global setup uses it to build `bike-photos.bikecapture.zip`).
//
// Uses headless Chromium through Playwright (not a project dependency: it resolves a local or
// global install) with three.js from node_modules. Intrinsics match the ranking's assumption
// (src/scene/photos.ts IPHONE_WIDE: 65° horizontal, 4:3, landscape).

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { MODEL_ORIGIN, capturePoses, createFixtureBike } from './make-capture-bundle.mjs';

const require = createRequire(import.meta.url);
function playwright() {
  return require('playwright');
}

const here = fileURLToPath(new URL('.', import.meta.url));
const threeDir = resolve(here, '../../node_modules/three/build');
const W = 640;
const H = 480;
const H_FOV = 65;
const DEPTH_WIDTH = 256;
const DEPTH_HEIGHT = 192;

export const recordingCamera = {
  width: 1280, height: 960, cx: 640, cy: 480,
  fx: 640 / Math.tan(H_FOV * Math.PI / 360),
  fy: 640 / Math.tan(H_FOV * Math.PI / 360),
};

/** Convert the GPU's RGBA float bits into top-down Float32 LE meters and ARKit confidence. */
export function encodeRecordingDepth(rgba, width, height) {
  if (rgba.length !== width * height * 4) throw new Error('invalid rendered depth size');
  const depth = Buffer.alloc(rgba.length);
  const confidence = Buffer.alloc(width * height);
  const rowBytes = width * 4;
  for (let y = 0; y < height; y++) {
    depth.set(rgba.subarray((height - y - 1) * rowBytes, (height - y) * rowBytes), y * rowBytes);
  }
  for (let i = 0; i < confidence.length; i++) {
    const meters = depth.readFloatLE(i * 4);
    if (Number.isFinite(meters) && meters > 0) confidence[i] = 2;
    else depth.writeFloatLE(0, i * 4);
  }
  return { depth, confidence };
}

const page = `<!doctype html><html><body style="margin:0">
<script type="importmap">{"imports":{"three":"./three.module.js"}}</script>
<script type="module">
import * as THREE from 'three';
window.render = (meshes, poses, w, h, hFov, textured, depthWidth, depthHeight) => {
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
  renderer.setSize(w, h);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  document.body.append(renderer.domElement);
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0xd9dbe0);
  scene.add(new THREE.HemisphereLight(0xffffff, 0x8a8f99, 2.2));
  const sun = new THREE.DirectionalLight(0xffffff, 2);
  sun.position.set(2, 4, 3);
  scene.add(sun);
  let minY = Infinity;
  for (const m of meshes) {
    for (let i = 1; i < m.position.length; i += 3) minY = Math.min(minY, m.position[i]);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(m.position, 3));
    g.setIndex(m.index);
    g.computeVertexNormals();
    const material = new THREE.MeshStandardMaterial({ color: new THREE.Color().setRGB(...m.color, THREE.SRGBColorSpace), roughness: 0.55, side: THREE.DoubleSide });
    if (textured) material.onBeforeCompile = (shader) => {
      shader.vertexShader = 'varying vec3 fixturePoint;\\n' + shader.vertexShader
        .replace('#include <begin_vertex>', '#include <begin_vertex>\\nfixturePoint = position;');
      shader.fragmentShader = 'varying vec3 fixturePoint;\\n' + shader.fragmentShader
        .replace('#include <color_fragment>', \`#include <color_fragment>
          vec3 cell = floor(fixturePoint * 74.0);
          float speckle = fract(sin(dot(cell, vec3(12.9898, 78.233, 34.728))) * 43758.5453);
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(speckle, 0.35 + 0.3 * speckle, 1.0 - speckle), 0.65);\`);
    };
    scene.add(new THREE.Mesh(g, material));
  }
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(8, 8), new THREE.MeshStandardMaterial({ color: 0xa7abb3, roughness: 0.9 }));
  floor.rotation.x = -Math.PI / 2;
  floor.position.y = minY;
  scene.add(floor);
  const vFov = 2 * Math.atan(Math.tan((hFov * Math.PI) / 360) / (w / h)) * 180 / Math.PI;
  const camera = new THREE.PerspectiveCamera(vFov, w / h, 0.01, 50);
  camera.matrixAutoUpdate = false;
  const depthTarget = depthWidth ? new THREE.WebGLRenderTarget(depthWidth, depthHeight) : null;
  const depthMaterial = depthTarget && new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    side: THREE.DoubleSide,
    vertexShader: \`
      out float meters;
      void main() {
        vec4 eye = modelViewMatrix * vec4(position, 1.0);
        meters = -eye.z;
        gl_Position = projectionMatrix * eye;
      }\`,
    fragmentShader: \`
      in highp float meters;
      out vec4 packedDepth;
      void main() {
        highp uint bits = floatBitsToUint(meters);
        packedDepth = vec4(uvec4(bits, bits >> 8u, bits >> 16u, bits >> 24u) & uvec4(255u)) / 255.0;
      }\`,
  });
  const label = document.createElement('canvas');
  label.width = w;
  label.height = h;
  const ctx = label.getContext('2d');
  return poses.map((p) => {
    // Pose = camera→model, camera looking down -Z: exactly a three.js camera's world matrix.
    camera.matrix.fromArray(p.transform);
    camera.matrixWorld.copy(camera.matrix);
    camera.matrixWorldInverse.copy(camera.matrix).invert();
    renderer.render(scene, camera);
    if (textured) {
      const photo = renderer.domElement.toDataURL('image/jpeg', 0.91);
      if (!depthTarget) return { photo };
      const background = scene.background;
      scene.background = null;
      scene.overrideMaterial = depthMaterial;
      renderer.setRenderTarget(depthTarget);
      renderer.render(scene, camera);
      const rgba = new Uint8Array(depthWidth * depthHeight * 4);
      renderer.readRenderTargetPixels(depthTarget, 0, 0, depthWidth, depthHeight, rgba);
      renderer.setRenderTarget(null);
      scene.overrideMaterial = null;
      scene.background = background;
      let bytes = '';
      for (let offset = 0; offset < rgba.length; offset += 32768) {
        bytes += String.fromCharCode(...rgba.subarray(offset, offset + 32768));
      }
      return { photo, rgba: btoa(bytes) };
    }
    ctx.drawImage(renderer.domElement, 0, 0);
    ctx.fillStyle = 'rgba(0,0,0,.55)';
    ctx.fillRect(10, h - 40, 150, 30);
    ctx.fillStyle = '#fff';
    ctx.font = '600 18px system-ui, sans-serif';
    ctx.fillText(p.file.split('.')[0], 20, h - 18);
    return { photo: label.toDataURL('image/jpeg', 0.85) };
  });
};
window.ready = true;
</script></body></html>`;

/**
 * Renders the fixture bike once per pose. Returns `{ file, data }` JPEGs in pose order.
 * `executablePath` lets callers use a preinstalled Chromium (PW_CHROMIUM_PATH).
 */
export async function renderPhotos(poses, { executablePath, textured = false, depth = false } = {}) {
  const { chromium } = playwright();
  const browser = await chromium.launch({ executablePath: executablePath || undefined, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  try {
    const tab = await browser.newPage();
    await tab.route('https://fixture.local/**', (route) => {
      const name = new URL(route.request().url()).pathname.slice(1);
      if (name === 'index.html') return route.fulfill({ contentType: 'text/html', body: page });
      return route.fulfill({ contentType: 'text/javascript', body: readFileSync(join(threeDir, name)) });
    });
    await tab.goto('https://fixture.local/index.html');
    await tab.waitForFunction(() => window.ready);
    // The same bike, at the same off-origin spot, as the photo bundle's model.usdz.
    const meshes = createFixtureBike(MODEL_ORIGIN).children.map(({ geometry: g }) => ({ color: [...g.attributes.color.array.slice(0, 3)], position: [...g.attributes.position.array], index: [...g.index.array] }));
    const shots = await tab.evaluate((args) => window.render(...args), [meshes, poses,
      textured ? recordingCamera.width : W, textured ? recordingCamera.height : H, H_FOV, textured,
      depth ? DEPTH_WIDTH : 0, DEPTH_HEIGHT]);
    return shots.map(({ photo, rgba }, i) => ({
      file: poses[i].file, data: new Uint8Array(Buffer.from(photo.split(',')[1], 'base64')),
      ...(rgba && { ...encodeRecordingDepth(Buffer.from(rgba, 'base64'), DEPTH_WIDTH, DEPTH_HEIGHT), width: DEPTH_WIDTH, height: DEPTH_HEIGHT }),
    }));
  } finally {
    await browser.close();
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const outDir = resolve(process.argv[2] ?? 'tools/fixtures/out/photos');
  const photos = await renderPhotos(capturePoses().samples, { executablePath: process.env.PW_CHROMIUM_PATH });
  mkdirSync(outDir, { recursive: true });
  for (const { file, data } of photos) writeFileSync(join(outDir, file.replace(/\.\w+$/, '.jpg')), data);
  console.log(`wrote ${photos.length} photos to ${outDir}`);
}
