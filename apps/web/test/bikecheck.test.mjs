import { BoxGeometry } from 'three';
import { describe, expect, it } from 'vitest';
import { arcs, findTubes, loosePieces, ringColour, thinSheets, tubeShape, vertexNormals, wheelSection } from '../../../tools/bikecheck/checks.mjs';
import { weld } from '../../../tools/bikecheck/load.mjs';

function surface(rows, cols, getPoint) {
  const points = [], indices = [];
  for (let j = 0; j <= rows; j++) {
    for (let i = 0; i < cols; i++) points.push(...getPoint(j, i * 2 * Math.PI / cols));
  }
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      const a = j * cols + i, b = j * cols + (i + 1) % cols;
      indices.push(a, b, a + cols, b, b + cols, a + cols);
    }
  }
  return weld(Float64Array.from(points), Uint32Array.from(indices));
}

function tube(shape) {
  return surface(80, 32, (j, a) => {
    const x = j * 0.005;
    const [bend, radius] = shape(x, a);
    return [x, bend + radius * Math.cos(a), radius * Math.sin(a)];
  });
}

const wheel = { hub: [0, 0.34, 0], axis: [0, 0, 1], radius: 0.34 };
function tyre(ragged = false) {
  return surface(144, 32, (j, a) => {
    const angle = (j % 144) * 2 * Math.PI / 144;
    const lip = ragged && j > 100 && j < 116 ? 0.011 + 0.006 * Math.sin(j * 2) : 0;
    const r = 0.318 + 0.022 * Math.cos(a) - lip;
    return [r * Math.cos(angle), 0.34 + r * Math.sin(angle), 0.022 * Math.sin(a)];
  });
}

const measure = (mesh, hinted = true) => {
  const hints = hinted ? [{ part: 'tube', points: [[0, 0, 0], [0.4, 0, 0]], radius: 0.015 }] : [];
  return findTubes(mesh, vertexNormals(mesh), [], hints).flatMap(tubeShape);
};

describe('bike check on generated geometry', () => {
  it('finds a straight tube without hints', () => {
    const stations = measure(tube(() => [0, 0.015]), false);
    expect(stations.length).toBeGreaterThan(25);
    expect(Math.max(...stations.map((s) => s.centreDeviation ?? 0))).toBeLessThan(0.0001);
  });

  it('measures a local kink while tolerating a smooth bend', () => {
    const kink = measure(tube((x) => [0.009 * Math.max(0, 1 - Math.abs(x - 0.2) / 0.025), 0.015]));
    const curve = measure(tube((x) => [0.007 * Math.sin(Math.PI * x / 0.4), 0.015]));
    expect(Math.max(...kink.map((s) => s.centreDeviation ?? 0))).toBeGreaterThan(0.006);
    expect(Math.max(...curve.map((s) => s.centreDeviation ?? 0))).toBeLessThan(0.001);
  });

  it('measures a dent as a dip and an increase in radial spread', () => {
    const stations = measure(tube((x, a) => [0, 0.015 - 0.006 * Math.max(0, Math.cos(a)) * Math.max(0, 1 - Math.abs(x - 0.2) / 0.03)]));
    expect(Math.min(...stations.map((s) => s.widthChange ?? 0))).toBeLessThan(-0.002);
    expect(Math.max(...stations.map((s) => s.roundChange ?? 0))).toBeGreaterThan(0.002);
  });

  it('reports the ragged tyre as an underside arc', () => {
    expect(wheelSection(tyre(), wheel, 0).slices.every((s) => s.deviation < 0.002)).toBe(true);
    const flags = wheelSection(tyre(true), wheel, 0).slices.map((s) => s.deviation > 0.002);
    const runs = arcs(flags, 5);
    expect(runs).toHaveLength(1);
    expect(runs[0].from).toBeLessThan(270);
    expect(runs[0].to).toBeGreaterThan(270);
  });

  it('measures a loose closed ribbon in addition to a solid block', () => {
    const block = new BoxGeometry(0.06, 0.06, 0.06);
    const ribbon = new BoxGeometry(0.04, 0.011, 0.001).translate(0.07, 0, 0);
    const offset = block.attributes.position.count;
    const mesh = weld(Float64Array.from([...block.attributes.position.array, ...ribbon.attributes.position.array]),
      Uint32Array.from([...block.index.array, ...Array.from(ribbon.index.array, (i) => i + offset)]));
    expect(loosePieces(mesh)).toHaveLength(1);
    const sheets = thinSheets(mesh, [], { sheetDepth: 0.0025, sheetArea: 0.35e-4, rotorSheetArea: 0.09e-4 });
    expect(sheets[0].depth).toBeCloseTo(0.001, 5);
    expect(sheets[0].box.min[0]).toBeCloseTo(0.05, 5);
  });

  it('locates a colour patch against the rest of the tyre', () => {
    const mesh = tyre();
    mesh.textured = true;
    expect(ringColour(mesh, { wheel }, 50, 0.4e-4)).toHaveLength(0);
    for (let t = 32 * 2 * 20; t < 32 * 2 * 24; t++) mesh.color.set([20, 95, 170], 3 * t);
    const patches = ringColour(mesh, { wheel }, 50, 0.4e-4);
    expect(patches).toHaveLength(1);
    expect(patches[0].peak).toBeGreaterThan(100);
    expect(patches[0].box.min[1]).toBeGreaterThan(0.55);
  });
});
