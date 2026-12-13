import { describe, expect, it } from 'vitest';
import { depthPoints, estimateBikeBox, lookAtPoint, obbArgument, type BikeBox } from '../../../tools/reconstruct/box.mjs';
import { reconstructionSettings } from '../../../tools/reconstruct/build.mjs';
import { inspectUsdz } from '../../../tools/reconstruct/inspect-usdz.mjs';
import { bikeToUsdz, createFixtureBike, lookAtTransform } from '../../../tools/fixtures/make-capture-bundle.mjs';

// A recording scene in ARKit's frame (meters, +Y up): a bike heading 30° in the XZ plane on a floor at y = 0,
// a wall 16 cm past its rear tyre, and cameras that look at a point 4 cm off the bike's centre plane.
const HEADING = 30 * Math.PI / 180;
const AXIS = [Math.cos(HEADING), Math.sin(HEADING)];
const BIKE = [0.4, -0.3];
const at = (along: number, across: number, y: number) =>
  [BIKE[0] + along * AXIS[0] - across * AXIS[1], y, BIKE[1] + along * AXIS[1] + across * AXIS[0]];

function bikePoints() {
  const points: number[] = [];
  for (const hub of [-0.5, 0.5]) {
    for (let degree = 0; degree < 360; degree += 2) {
      const a = degree * Math.PI / 180;
      for (const across of [-0.02, 0, 0.02]) points.push(...at(hub + 0.34 * Math.cos(a), across, 0.34 + 0.34 * Math.sin(a)));
    }
  }
  for (let s = 0; s <= 1; s += 0.01) {
    points.push(...at(-0.22 + 0.58 * s, 0, 0.84), ...at(-0.08 + 0.48 * s, 0, 0.27 + 0.43 * s), ...at(-0.5 + 0.42 * s, 0, 0.34 - 0.07 * s));
  }
  for (let across = -0.25; across <= 0.25; across += 0.01) points.push(...at(0.46, across, 0.9));
  return points;
}

const floor = () => {
  const points: number[] = [];
  for (let x = -1.9; x <= 1.9; x += 0.05) for (let z = -1.9; z <= 1.9; z += 0.05) if (Math.hypot(x, z) < 1.9) points.push(BIKE[0] + x, 0, BIKE[1] + z);
  return points;
};
const wall = () => {
  const points: number[] = [];
  for (let across = -1; across <= 1; across += 0.03) for (let y = 0; y <= 2.2; y += 0.03) points.push(...at(1.0, across, y));
  return points;
};
const cameras = () => {
  const target = at(0.05, 0.04, 0.55);
  return Array.from({ length: 24 }, (_, i) => {
    const a = i / 24 * 2 * Math.PI;
    return { transform: lookAtTransform([target[0] + 1.6 * Math.cos(a), 0.5 + (i % 3) * 0.5, target[2] + 1.6 * Math.sin(a)], target) };
  });
};

/** A point in the box's own axes; RealityKit's yaw turns +X toward −Z. */
function local(box: BikeBox, [x, y, z]: number[]) {
  const yaw = box.yawDegrees * Math.PI / 180;
  const [dx, dz] = [x - box.center[0], z - box.center[2]];
  return [dx * Math.cos(yaw) - dz * Math.sin(yaw), y - box.center[1], dx * Math.sin(yaw) + dz * Math.cos(yaw)];
}
const inside = (box: BikeBox, point: number[]) => local(box, point).every((v, k) => Math.abs(v) <= box.size[k] / 2);
const triples = (flat: number[]) => Array.from({ length: flat.length / 3 }, (_, i) => flat.slice(3 * i, 3 * i + 3));

describe('automatic bike box', () => {
  it('finds the point every camera looks at, and nothing for parallel cameras', () => {
    const [x, y, z] = lookAtPoint(cameras())!;
    expect([x, y, z].map((n, i) => n - at(0.05, 0.04, 0.55)[i]).every((d) => Math.abs(d) < 1e-6)).toBe(true);
    const ahead = [0, 1, 2].map((i) => ({ transform: lookAtTransform([i, 1, 2], [i, 1, 0]) }));
    expect(lookAtPoint(ahead)).toBeNull();
  });

  it('back-projects ARKit depth: top row is +Y, the camera looks down −Z, low confidence and far points are dropped', () => {
    const sample = { transform: lookAtTransform([0, 0, 0], [0, 0, -1]), camera: { width: 8, height: 6, fx: 4, fy: 4, cx: 4, cy: 3 }, depth: { width: 4, height: 3 } };
    const depth = new Float32Array(12).fill(2);
    depth[1] = NaN;
    const confidence = Uint8Array.from([2, 2, 0, 2, 2, 2, 2, 2, 2, 2, 2, 2]);
    const points = triples(depthPoints(sample, depth, confidence, { center: [0, 0, -2], stride: 1, minConfidence: 1 }));
    expect(points).toHaveLength(10);
    expect(points[0].map((n) => Number(n.toFixed(6)))).toEqual([-1.5, 1, -2]);
    expect(points.every(([, , z]) => Math.abs(z + 2) < 1e-6)).toBe(true);
    expect(depthPoints(sample, depth, confidence, { center: [0, 0, -2], stride: 1, radius: 1 })).toHaveLength(3 * 4);
  });

  it('boxes the bike from the floor up, along its heading, and stops just before a wall at its rear', () => {
    const bike = bikePoints();
    const box = estimateBikeBox(cameras(), [...floor(), ...bike, ...wall()])!;
    expect(box.floorFound).toBe(true);
    expect(Math.abs(box.ground)).toBeLessThan(0.01);
    expect(Math.abs(box.yawDegrees + 30)).toBeLessThanOrEqual(2);
    expect(box.center[1] - box.size[1] / 2).toBeCloseTo(box.ground + 0.01, 6);
    // Everything but the 1 cm of tyre on the floor is kept; none of the wall is.
    expect(triples(bike).filter(([, y]) => y > box.ground + 0.012).every((p) => inside(box, p))).toBe(true);
    expect(triples(wall()).some((p) => inside(box, p))).toBe(false);
    const rearEnd = local(box, at(0.84, 0, 0.34))[0];
    expect(box.size[0] / 2 - rearEnd).toBeGreaterThan(0);
    expect(box.size[0] / 2 - rearEnd).toBeLessThan(0.16);
    expect(obbArgument(box).split(',')).toHaveLength(7);
  });

  it('ignores shelves and bikes hung on a garage wall: only walls that come down past the bike cut the box', () => {
    const overhead: number[] = [];
    for (const along of [-1.3, -1.1, -0.9, 0.9, 1.1, 1.3]) {
      for (let across = -0.8; across <= 0.8; across += 0.03) for (let y = 2.0; y <= 2.45; y += 0.03) overhead.push(...at(along, across, y));
    }
    const box = estimateBikeBox(cameras(), [...floor(), ...bikePoints(), ...overhead])!;
    expect(box.size).toEqual([2.1, 1.35, 0.8].map((n) => expect.closeTo(n, 6)));
    expect(box.wallPoints).toBe(0);
  });

  it('keeps the tyres when no floor is in view, and gives up without depth on the bike', () => {
    const bike = bikePoints();
    const box = estimateBikeBox(cameras(), bike)!;
    expect(box.floorFound).toBe(false);
    expect(triples(bike).every((p) => inside(box, p))).toBe(true);
    expect(box.size).toEqual([2.1, 1.35, 0.8].map((n) => expect.closeTo(n, 6)));
    expect(estimateBikeBox(cameras(), floor())).toBeNull();
    expect(estimateBikeBox(cameras(), bike.slice(0, 300))).toBeNull();
  });

  it('formats the --obb value the Mac tool parses', () => {
    expect(obbArgument({ center: [-0.62314, -0.6, 0.1], size: [1.8, 1.35, 0.66654], yawDegrees: 35 })).toBe('-0.6231,-0.6,0.1,1.8,1.35,0.6665,35');
  });
});

describe('rebuild settings', () => {
  it('defaults recordings to a dense custom model with high-confidence depth, other inputs to full', () => {
    expect(reconstructionSettings({}, true)).toEqual({
      detail: 'custom', depthConfidence: 'high',
      custom: { 'max-polygons': '250000', 'texture-size': '8192', 'texture-maps': 'diffuse,normal,ao' },
      args: ['--detail', 'custom', '--max-polygons', '250000', '--texture-size', '8192', '--texture-maps', 'diffuse,normal,ao', '--depth-confidence', 'high'],
    });
    expect(reconstructionSettings({}, false)).toEqual({ detail: 'full', custom: null, depthConfidence: null, args: ['--detail', 'full'] });
    expect(reconstructionSettings({ detail: 'raw', 'depth-confidence': 'medium', obb: '-1,0,0,2,1.3,0.8,-20' }, true).args)
      .toEqual(['--detail', 'raw', '--depth-confidence', 'medium']);
    expect(reconstructionSettings({ 'max-polygons': '400000', 'texture-size': '4096', 'texture-maps': 'all' }, true).args.slice(0, 8))
      .toEqual(['--detail', 'custom', '--max-polygons', '400000', '--texture-size', '4096', '--texture-maps', 'all']);
  });

  it('refuses settings that cannot apply', () => {
    expect(() => reconstructionSettings({ detail: 'ultra' }, true)).toThrow("unknown detail 'ultra'");
    expect(() => reconstructionSettings({ detail: 'full', 'max-polygons': '1000000' }, true)).toThrow('--max-polygons requires --detail custom');
    expect(() => reconstructionSettings({ 'max-polygons': '1.5e6' }, true)).toThrow('--max-polygons must be an integer');
    expect(() => reconstructionSettings({ 'texture-size': '16384' }, true)).toThrow('--texture-size must be');
    expect(() => reconstructionSettings({ obb: '0,0,0,2,1,1,0' }, false)).toThrow('--obb requires an iOS recording bundle');
    expect(() => reconstructionSettings({ 'no-auto-box': true, obb: '0,0,0,2,1,1,0' }, true)).toThrow('not both');
    expect(() => reconstructionSettings({ obb: '0,0,0,2,0,1,0' }, true)).toThrow('--obb needs');
    expect(() => reconstructionSettings({ 'depth-confidence': 'low' }, true)).toThrow("unknown depth confidence 'low'");
  });
});

describe('USDZ inspection', () => {
  it('reports the median edge length and the size along given axes', async () => {
    const usdz = bikeToUsdz(createFixtureBike());
    const plain = await inspectUsdz(usdz);
    expect(plain.orientedSizeMeters).toBeUndefined();
    expect(plain.medianEdgeMeters).toBeGreaterThan(0.001);
    expect(plain.medianEdgeMeters).toBeLessThan(0.2);
    const turned = await inspectUsdz(usdz, { orientation: [0, Math.SQRT1_2, 0, Math.SQRT1_2] });
    const [x, y, z] = plain.sizeMeters;
    expect(turned.orientedSizeMeters!.map((n) => Number(n.toFixed(6)))).toEqual([z, y, x].map((n) => Number(n.toFixed(6))));
  });
});
