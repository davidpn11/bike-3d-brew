// Automatic bike box for iOS recordings: ARKit poses + LiDAR depth → an oriented box in the recording's frame
// (meters, +Y up = gravity). The Mac tool maps it into RealityKit's frame once the cameras are posed (Box.swift).

import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/** Box defaults around a bike: up to ~1.9 m long, ~1.2 m tall, ~0.7 m wide with the bars, plus margins. */
export const BIKE_BOX = { halfLength: 1.05, halfWidth: 0.4, height: 1.35, clearance: 0.01 };
const SEARCH = { radius: 1.0, halfLength: 0.85, halfWidth: 0.06, maxOffset: 0.3, minHeight: 0.25, maxHeight: 1.2 };
const TALL = { below: 1.2, from: 1.4, to: 2.5, minPoints: 10, endBand: 0.15, keepAlong: 0.6, minHalfLength: 0.75, keepAcross: 0.3, gap: 0.01 };
const CELL = 0.1;
const BIN = 0.02;

/** Least-squares point closest to every camera's optical axis (camera −Z), or null if the axes are parallel. */
export function lookAtPoint(samples) {
  const A = [0, 0, 0, 0, 0, 0, 0, 0, 0];
  const b = [0, 0, 0];
  for (const { transform: m } of samples) {
    const d = [-m[8], -m[9], -m[10]];
    const length = Math.hypot(...d);
    if (!(length > 0)) continue;
    for (let i = 0; i < 3; i++) {
      for (let j = 0; j < 3; j++) {
        const v = (i === j ? 1 : 0) - d[i] * d[j] / length ** 2;
        A[i * 3 + j] += v;
        b[i] += v * m[12 + j];
      }
    }
  }
  const det = (M) => M[0] * (M[4] * M[8] - M[5] * M[7]) - M[1] * (M[3] * M[8] - M[5] * M[6]) + M[2] * (M[3] * M[7] - M[4] * M[6]);
  const D = det(A);
  if (!(Math.abs(D) > 1e-9 * samples.length ** 3)) return null;
  return [0, 1, 2].map((k) => det(A.map((v, i) => (i % 3 === k ? b[Math.floor(i / 3)] : v))) / D);
}

/**
 * Back-projects one ARKit depth map (row-major, top row first, Float32 meters along the view axis) into world
 * points, keeping pixels at or above `minConfidence` within `radius` of `center` horizontally. Appends x, y, z.
 */
export function depthPoints(sample, depth, confidence, { minConfidence = 1, stride = 2, center, radius = 2 }, out = []) {
  const { width, height } = sample.depth;
  const { camera: cam, transform: m } = sample;
  const sx = cam.width / width;
  const sy = cam.height / height;
  for (let v = 0; v < height; v += stride) {
    for (let u = 0; u < width; u += stride) {
      const i = v * width + u;
      const z = depth[i];
      if (confidence[i] < minConfidence || !(z > 0) || !Number.isFinite(z)) continue;
      const X = ((u + 0.5) * sx - cam.cx) / cam.fx * z;
      const Y = -((v + 0.5) * sy - cam.cy) / cam.fy * z;
      const x = m[0] * X + m[4] * Y - m[8] * z + m[12];
      const y = m[1] * X + m[5] * Y - m[9] * z + m[13];
      const w = m[2] * X + m[6] * Y - m[10] * z + m[14];
      if (Math.hypot(x - center[0], w - center[2]) < radius) out.push(x, y, w);
    }
  }
  return out;
}

const quantile = (sorted, q) => sorted[Math.min(sorted.length - 1, Math.max(0, Math.floor(q * (sorted.length - 1))))];
const cellKey = (x, z) => `${Math.floor(x / CELL)},${Math.floor(z / CELL)}`;

/** The floor's height: the densest level 1 cm layer below the bike that also extends past a bike's length. */
function findGround(points, center) {
  const counts = new Map();
  for (let i = 0; i < points.length; i += 3) {
    if (points[i + 1] < center[1] && Math.hypot(points[i] - center[0], points[i + 2] - center[2]) < 1.5) {
      const bin = Math.round(points[i + 1] * 100);
      counts.set(bin, (counts.get(bin) ?? 0) + 1);
    }
  }
  const [bin, count] = [...counts].reduce((best, entry) => (entry[1] > best[1] ? entry : best), [0, 0]);
  const layer = [];
  const outer = new Set();
  for (let i = 0; i < points.length && count; i += 3) {
    const r = Math.hypot(points[i] - center[0], points[i + 2] - center[2]);
    if (r >= 1.5 || points[i + 1] >= center[1] || Math.abs(points[i + 1] - bin / 100) > 0.015) continue;
    layer.push(points[i + 1]);
    if (r > 1) outer.add(cellKey(points[i], points[i + 2]));
  }
  // A bike's own parts never reach 1 m from its centre at one height across 20 cells; a visible floor does.
  if (outer.size >= 20) return { height: quantile(layer.sort((a, b) => a - b), 0.5), floor: true };
  const ys = [];
  for (let i = 1; i < points.length; i += 3) ys.push(points[i]);
  return ys.length ? { height: quantile(ys.sort((a, b) => a - b), 0.005), floor: false } : null;
}

/**
 * Estimates the bike's box from recording poses and world depth points (flat x, y, z). Returns null when the
 * cameras or depth say too little. The box is level (gravity), its bottom just above the floor, and its ends
 * and sides stop short of anything taller than a bike (walls) found inside it.
 */
export function estimateBikeBox(samples, points, options = {}) {
  const { halfLength, halfWidth, height, clearance } = { ...BIKE_BOX, ...options };
  const center = lookAtPoint(samples);
  if (!center || points.length < 3 * 200) return null;
  const ground = findGround(points, center);
  if (!ground) return null;
  // A wall is tall and also comes down past the bike's top (TALL.below–TALL.from). Shelves and bikes hanging
  // on a garage wall are only tall, so they neither steer the heading nor cut the box.
  const tallPoints = [];
  const tallKeys = [];
  const tallCounts = new Map();
  const belowCounts = new Map();
  for (let i = 0; i < points.length; i += 3) {
    const h = points[i + 1] - ground.height;
    if (h <= TALL.below || h >= TALL.to) continue;
    const key = cellKey(points[i], points[i + 2]);
    const counts = h > TALL.from ? tallCounts : belowCounts;
    counts.set(key, (counts.get(key) ?? 0) + 1);
    if (h > TALL.from) {
      tallPoints.push(points[i] - center[0], points[i + 2] - center[2]);
      tallKeys.push(key);
    }
  }
  const tallCells = new Set([...tallCounts].filter(([key, n]) => n >= TALL.minPoints && (belowCounts.get(key) ?? 0) >= TALL.minPoints).map(([key]) => key));
  const nearTall = (x, z) => {
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) if (tallCells.has(cellKey(x + i * CELL, z + j * CELL))) return true;
    return false;
  };
  const candidates = [];
  for (let i = 0; i < points.length; i += 3) {
    const [x, y, z] = [points[i], points[i + 1] - ground.height, points[i + 2]];
    const dx = x - center[0];
    const dz = z - center[2];
    if (y > SEARCH.minHeight && y < SEARCH.maxHeight && Math.hypot(dx, dz) < SEARCH.radius && !nearTall(x, z)) candidates.push(dx, dz);
  }
  if (candidates.length < 2 * 200) return null;

  // The bike's heading and centre plane: the 1° step and 2 cm offset whose thin band (the wheels and frame,
  // seen from above) holds the most points. The cameras' look-at point is rarely exactly on that plane.
  const bins = new Uint32Array(Math.round(2 * SEARCH.maxOffset / BIN));
  const window = Math.round(2 * SEARCH.halfWidth / BIN);
  let best = { count: -1, angle: 0, offset: 0 };
  for (let degree = 0; degree < 180; degree++) {
    const angle = degree * Math.PI / 180;
    const [c, s] = [Math.cos(angle), Math.sin(angle)];
    bins.fill(0);
    for (let i = 0; i < candidates.length; i += 2) {
      if (Math.abs(candidates[i] * c + candidates[i + 1] * s) > SEARCH.halfLength) continue;
      const bin = Math.floor((candidates[i + 1] * c - candidates[i] * s + SEARCH.maxOffset) / BIN);
      if (bin >= 0 && bin < bins.length) bins[bin]++;
    }
    let count = 0;
    for (let k = 0; k < bins.length; k++) {
      count += bins[k] - (k >= window ? bins[k - window] : 0);
      if (count > best.count) best = { count, angle, offset: (k + 1 - window / 2) * BIN - SEARCH.maxOffset };
    }
  }
  const axis = [Math.cos(best.angle), Math.sin(best.angle)];
  const origin = [center[0] - best.offset * axis[1], center[2] + best.offset * axis[0]];

  // Walls: stop each end just before tall things in line with the bike, then each side before tall things
  // beside what is left. Neither goes inside a small bike's extent, where a tall point is more likely noise.
  const tall = [];
  for (let i = 0; i < tallPoints.length; i += 2) {
    if (!tallCells.has(tallKeys[i / 2])) continue;
    const x = tallPoints[i] + center[0] - origin[0];
    const z = tallPoints[i + 1] + center[2] - origin[1];
    tall.push([x * axis[0] + z * axis[1], z * axis[0] - x * axis[1]]);
  }
  const extent = { along: [-halfLength, halfLength], across: [-halfWidth, halfWidth] };
  // The nearest wall is where TALL.minPoints tall points have been passed, so a few stray ones don't count.
  const nearest = (values, limit, keep) => {
    values.sort((a, b) => a - b);
    return values.length >= TALL.minPoints ? Math.max(keep, Math.min(limit, values[TALL.minPoints - 1] - TALL.gap)) : limit;
  };
  for (const sign of [1, -1]) {
    const ahead = tall.filter(([along, across]) => Math.abs(across) <= TALL.endBand && sign * along > TALL.keepAlong).map(([along]) => sign * along);
    extent.along[sign > 0 ? 1 : 0] = sign * nearest(ahead, halfLength, TALL.minHalfLength);
  }
  for (const sign of [1, -1]) {
    const beside = tall.filter(([along, across]) => along > extent.along[0] && along < extent.along[1] && sign * across > TALL.keepAcross)
      .map(([, across]) => sign * across);
    extent.across[sign > 0 ? 1 : 0] = sign * nearest(beside, halfWidth, TALL.keepAcross);
  }
  const mid = (range) => (range[0] + range[1]) / 2;
  const [a, c] = [mid(extent.along), mid(extent.across)];
  const bottom = ground.floor ? ground.height + clearance : ground.height - 0.02;
  const box = {
    center: [origin[0] + a * axis[0] - c * axis[1], bottom + height / 2, origin[1] + a * axis[1] + c * axis[0]],
    size: [extent.along[1] - extent.along[0], height, extent.across[1] - extent.across[0]],
    // RealityKit's yaw turns +X toward −Z, so the heading angle in the XZ plane is negated.
    yawDegrees: -best.angle * 180 / Math.PI,
    ground: ground.height,
    floorFound: ground.floor,
    lookAt: center,
    wallPoints: tall.length,
    points: points.length / 3,
  };
  if (box.yawDegrees <= -90) box.yawDegrees += 180;
  return box;
}

/** The `--obb` value for a box: cx,cy,cz,length,height,width,yawDegrees (recording frame). */
export function obbArgument({ center, size, yawDegrees }) {
  return [...center, ...size, yawDegrees].map((n) => Number(n.toFixed(4))).join(',');
}

/** Reads a staged recording (`poses.json` + `depth/`) and estimates its bike box. */
export function recordingBikeBox(stage, posesFile = 'poses.json') {
  const { samples } = JSON.parse(readFileSync(join(stage, posesFile), 'utf8'));
  const center = lookAtPoint(samples);
  if (!center) return null;
  const points = [];
  for (const sample of samples) {
    const { width, height } = sample.depth;
    const stem = sample.file.slice(0, -4);
    const bytes = readFileSync(join(stage, 'depth', `${stem}.depth`));
    const confidence = readFileSync(join(stage, 'depth', `${stem}.conf`));
    if (bytes.length !== width * height * 4 || confidence.length !== width * height) throw new Error(`invalid depth size: ${sample.file}`);
    const depth = new Float32Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length));
    depthPoints(sample, depth, confidence, { center }, points);
  }
  return estimateBikeBox(samples, points);
}
