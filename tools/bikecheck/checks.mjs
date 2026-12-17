// The bike check's measurements. Each takes the welded mesh of load.mjs (model-root space, meters) and returns numbers and
// findings; nothing here reads a file or needs the photos. docs/PIPELINE.md#the-bike-check says how to read them.

import { BufferAttribute, BufferGeometry, DoubleSide, Ray } from 'three';
import { MeshBVH } from 'three-mesh-bvh';

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a, b, s = 1) => [a[0] + s * b[0], a[1] + s * b[1], a[2] + s * b[2]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a) => {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};
const median = (list) => {
  const s = Float64Array.from(list).sort();
  return s.length ? (s[(s.length - 1) >> 1] + s[s.length >> 1]) / 2 : NaN;
};
const point = (P, i) => [P[3 * i], P[3 * i + 1], P[3 * i + 2]];
const det3 = (m) => m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1]) - m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0]) + m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0]);

/** Eigenvectors of a symmetric 3×3 matrix (rows of numbers), smallest eigenvalue first. Jacobi sweeps. */
export function eigen3(m) {
  const a = m.map((r) => [...r]);
  const v = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  for (let sweep = 0; sweep < 24; sweep++) {
    for (const [p, q] of [[0, 1], [0, 2], [1, 2]]) {
      if (Math.abs(a[p][q]) < 1e-15) continue;
      const theta = (a[q][q] - a[p][p]) / (2 * a[p][q]);
      const t = Math.sign(theta || 1) / (Math.abs(theta) + Math.sqrt(theta * theta + 1));
      const c = 1 / Math.sqrt(t * t + 1);
      const s = t * c;
      for (let k = 0; k < 3; k++) {
        [a[k][p], a[k][q]] = [c * a[k][p] - s * a[k][q], s * a[k][p] + c * a[k][q]];
      }
      for (let k = 0; k < 3; k++) {
        [a[p][k], a[q][k]] = [c * a[p][k] - s * a[q][k], s * a[p][k] + c * a[q][k]];
        [v[k][p], v[k][q]] = [c * v[k][p] - s * v[k][q], s * v[k][p] + c * v[k][q]];
      }
    }
  }
  return [0, 1, 2].map((k) => ({ value: a[k][k], vector: [v[0][k], v[1][k], v[2][k]] })).sort((x, y) => x.value - y.value);
}

/** Least-squares circle through 2D points (Kåsa): centre and radius. */
export function fitCircle(xs, ys) {
  const n = xs.length;
  let sx = 0, sy = 0, sxx = 0, syy = 0, sxy = 0, sxz = 0, syz = 0, sz = 0;
  for (let i = 0; i < n; i++) {
    const x = xs[i], y = ys[i], z = x * x + y * y;
    sx += x; sy += y; sxx += x * x; syy += y * y; sxy += x * y; sxz += x * z; syz += y * z; sz += z;
  }
  // Solve [sxx sxy sx; sxy syy sy; sx sy n] · [A B C] = [sxz syz sz], with x² + y² = A x + B y + C.
  const M = [[sxx, sxy, sx], [sxy, syy, sy], [sx, sy, n]];
  const rhs = [sxz, syz, sz];
  const d = det3(M);
  if (!n || Math.abs(d) < 1e-18) return null;
  const [A, B, C] = [0, 1, 2].map((k) => det3(M.map((row, i) => row.map((x, j) => (j === k ? rhs[i] : x)))) / d);
  return { x: A / 2, y: B / 2, r: Math.sqrt(Math.max(C + (A * A + B * B) / 4, 0)) };
}

/**
 * A circle through most of the 2D points, whatever the rest do: the best of the circles through three spread-out points,
 * counted by the points within `tolerance` of it, then fitted to those. `residual` is their median distance from it.
 */
export function robustCircle(points, tolerance) {
  const n = points.length;
  let best = null;
  const near = (c) => points.filter((p) => Math.abs(Math.hypot(p[0] - c.x, p[1] - c.y) - c.r) <= tolerance);
  for (const [a, b] of [[1 / 3, 2 / 3], [1 / 4, 1 / 2], [1 / 6, 1 / 3]]) {
    for (let i = 0; i < n; i++) {
      const three = [points[i], points[(i + Math.round(a * n)) % n], points[(i + Math.round(b * n)) % n]];
      const c = fitCircle(three.map((p) => p[0]), three.map((p) => p[1]));
      const count = c ? near(c).length : 0;
      if (c && (!best || count > best.count)) best = { ...c, count };
    }
  }
  if (!best || best.count < 3) return null;
  let inliers = near(best);
  const circle = fitCircle(inliers.map((p) => p[0]), inliers.map((p) => p[1]));
  inliers = near(circle).length >= 3 ? near(circle) : inliers;
  return { ...circle, count: inliers.length, residual: median(inliers.map((p) => Math.abs(Math.hypot(p[0] - circle.x, p[1] - circle.y) - circle.r))) };
}

/** Unit normal per vertex, each triangle weighted by its area. */
export function vertexNormals(mesh) {
  const { P, F } = mesh;
  const N = new Float64Array(P.length);
  for (let t = 0; t < F.length; t += 3) {
    if (!mesh.shown[t / 3]) continue;
    const a = point(P, F[t]);
    const n = cross(sub(point(P, F[t + 1]), a), sub(point(P, F[t + 2]), a));
    for (let k = 0; k < 3; k++) for (let j = 0; j < 3; j++) N[3 * F[t + k] + j] += n[j];
  }
  for (let i = 0; i < N.length; i += 3) {
    const l = Math.hypot(N[i], N[i + 1], N[i + 2]) || 1;
    N[i] /= l;
    N[i + 1] /= l;
    N[i + 2] /= l;
  }
  return N;
}

const VOTE_CELL = 0.02; // m: grid for the first guess of a hub
const WHEEL_RADIUS = [0.15, 0.45]; // m: tyre outer radius of anything from a kids' bike to a 29er

/**
 * Finds the two wheels from the mesh alone: hub centre, hub axis (pointing to +z) and the tyre's outer radius.
 * First guess: a tyre's crown lies on a sphere around the hub that touches the floor (y = 0), and its normals point away from
 * the hub, so each vertex names one hub and one radius and the wheels are where most vertices agree. That holds for a steered
 * front wheel too. Then a plane through the tyre and a circle through its crown, four rounds.
 * @returns {{ hub: number[], axis: number[], radius: number, residual: number }[]} rear wheel first (lower x)
 */
export function fitWheels(mesh, normals = vertexNormals(mesh)) {
  const { P } = mesh;
  const votes = new Map();
  const cell = (x) => Math.round(x / VOTE_CELL);
  for (let i = 0; i < P.length / 3; i++) {
    const r = P[3 * i + 1] / (1 + normals[3 * i + 1]);
    if (!(r > WHEEL_RADIUS[0] && r < WHEEL_RADIUS[1])) continue;
    const key = `${cell(P[3 * i] - r * normals[3 * i])},${cell(P[3 * i + 2] - r * normals[3 * i + 2])},${cell(r)}`;
    votes.set(key, (votes.get(key) ?? 0) + 1);
  }
  // A vertex normal is a few degrees off, which moves its vote by centimeters: count each cell with its neighbours.
  const score = (key) => {
    const [x, z, r] = key.split(',').map(Number);
    let sum = 0;
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (let k = -1; k <= 1; k++) sum += votes.get(`${x + i},${z + j},${r + k}`) ?? 0;
    return sum;
  };
  const ranked = [...votes.keys()].map((key) => ({ key, score: score(key) })).sort((a, b) => b.score - a.score);
  const wheels = [];
  for (const { key } of ranked) {
    const [x, z, r] = key.split(',').map((v) => Number(v) * VOTE_CELL);
    if (wheels.some((o) => Math.abs(o.hub[0] - x) < o.radius)) continue; // two wheels do not overlap in the side view
    const wheel = refineWheel(P, { hub: [x, r, z], axis: [0, 0, 1], radius: r });
    if (wheel) wheels.push(wheel);
    if (wheels.length === 2) break;
  }
  return wheels.sort((a, b) => a.hub[0] - b.hub[0]);
}

/** In-plane axes of a wheel: forward (the model's +x, flattened into the wheel plane) and up. Angles run from forward through up. */
export function wheelFrame(wheel) {
  const forward = unit(add([1, 0, 0], wheel.axis, -wheel.axis[0]));
  return { forward, up: cross(wheel.axis, forward) };
}

function refineWheel(P, guess) {
  let wheel = guess;
  for (let round = 0; round < 4; round++) {
    const band = round ? 0.03 : 0.06; // m: how far from the guessed crown a tyre vertex may be
    const { forward, up } = wheelFrame(wheel);
    const picked = [];
    for (let i = 0; i < P.length / 3; i++) {
      const d = sub(point(P, i), wheel.hub);
      // First round: the axis is not known yet, and a tyre lies in a shell around its hub whichever way the wheel is turned.
      const r = round ? Math.hypot(dot(d, forward), dot(d, up)) : Math.hypot(d[0], d[1], d[2]);
      if ((round ? Math.abs(dot(d, wheel.axis)) < 0.05 : true) && r > wheel.radius - band && r < wheel.radius + band / 2) picked.push(i);
    }
    if (picked.length < 200) return null;
    // The tyre is a thin ring: its plane is the two widest directions of its vertices.
    const c = [0, 0, 0];
    for (const i of picked) for (let k = 0; k < 3; k++) c[k] += P[3 * i + k] / picked.length;
    const cov = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
    for (const i of picked) {
      const d = sub(point(P, i), c);
      for (let j = 0; j < 3; j++) for (let k = 0; k < 3; k++) cov[j][k] += d[j] * d[k];
    }
    let axis = eigen3(cov)[0].vector;
    if (axis[2] < 0) axis = axis.map((x) => -x);
    const frame = wheelFrame({ axis });
    // Crown: the outermost vertex of each 5° of the ring, then a circle through those that agree.
    const bins = Array.from({ length: 72 }, () => null);
    for (const i of picked) {
      const d = sub(point(P, i), c);
      const u = dot(d, frame.forward), v = dot(d, frame.up);
      const b = Math.min(71, Math.floor(((Math.atan2(v, u) + Math.PI) / (2 * Math.PI)) * 72));
      if (!bins[b] || u * u + v * v > bins[b][0] ** 2 + bins[b][1] ** 2) bins[b] = [u, v];
    }
    const crown = bins.filter(Boolean);
    const circle = robustCircle(crown, 0.003);
    if (!circle) return null;
    wheel = { hub: add(add(c, frame.forward, circle.x), frame.up, circle.y), axis, radius: circle.r, residual: circle.residual };
    // The hub sits in the middle of the tyre's width, not at the centroid of whatever else was picked.
    const along = picked.map((i) => dot(sub(point(P, i), wheel.hub), axis)).filter((a) => Math.abs(a) < 0.05);
    wheel.hub = add(wheel.hub, axis, median(along));
  }
  return wheel;
}

/** Seven points per shown triangle (corners, edge middles, centre), so a 2.5 mm grid sees a surface made of 3 to 5 mm triangles. */
function* surfaceSamples(mesh) {
  const { P, F, shown } = mesh;
  for (let t = 0; t < shown.length; t++) {
    if (!shown[t]) continue;
    const [a, b, c] = [point(P, F[3 * t]), point(P, F[3 * t + 1]), point(P, F[3 * t + 2])];
    const mid = (p, q) => [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2, (p[2] + q[2]) / 2];
    for (const p of [a, b, c, mid(a, b), mid(b, c), mid(c, a), [(a[0] + b[0] + c[0]) / 3, (a[1] + b[1] + c[1]) / 3, (a[2] + b[2] + c[2]) / 3]]) yield { p, t };
  }
}

const SECTION_BIN = 0.0025; // m: step along a wheel's cross-section
const SECTION_ARC = 5; // degrees of the wheel in one slice
const SECTION_DEPTH = 0.075; // m: how far in from the crown the section is read (tyre and rim, not the spokes)
const SECTION_HALF = 0.05; // m: and how far to each side of the wheel's plane
const SECTION_CLIP = 0.01; // m: a step of the section with no surface this near is missing there

/**
 * A tyre and a rim are solids of revolution about the hub axis, so their cross-section is the same at every angle.
 * Slices the wheel every 5° and reads three outlines of each slice: the crown (outermost radius per step along the axle)
 * and the two sides (outermost point along the axle per step of radius). The median over all slices is the wheel's own
 * section. Per slice: `deviation`, the mean distance from that section to the nearest surface (a step with none within
 * SECTION_CLIP counts as SECTION_CLIP), and `missing`, the share of such steps. Angles: 0° forward, 90° top, 180° back, 270° on the floor.
 * The fitted hub is first moved onto the section itself (`settle` rounds): a hub that is off by a millimeter or an axis that is
 * off by half a degree shows as a deviation that swings once around the wheel, and that swing is the fit's error, not the tyre's.
 */
export function wheelSection(mesh, wheel, settle = 2) {
  const { forward, up } = wheelFrame(wheel);
  const slices = 360 / SECTION_ARC;
  const across = Math.round((2 * SECTION_HALF) / SECTION_BIN); // crown steps
  const deep = Math.round(SECTION_DEPTH / SECTION_BIN); // steps of each side
  const steps = across + 2 * deep;
  const located = [];
  for (const { p } of surfaceSamples(mesh)) {
    const d = sub(p, wheel.hub);
    const a = dot(d, wheel.axis);
    const u = dot(d, forward), v = dot(d, up);
    const r = Math.hypot(u, v) - wheel.radius;
    if (Math.abs(a) >= SECTION_HALF || r < -SECTION_DEPTH || r > 0.02) continue;
    const slice = Math.floor(((Math.atan2(v, u) * 180) / Math.PI + 360) / SECTION_ARC) % slices;
    const side = Math.floor((r + SECTION_DEPTH) / SECTION_BIN);
    // Each sample is a candidate for the crown outline and for the outline of its own side; "outward" is positive in all three.
    located.push([slice * steps + Math.floor((a + SECTION_HALF) / SECTION_BIN), r]);
    if (side < deep) located.push([slice * steps + across + (a < 0 ? deep : 0) + side, Math.abs(a)]);
  }
  const column = (value, step) => Array.from({ length: slices }, (_, s) => value[s * steps + step]).filter((v) => !Number.isNaN(v));
  // The wheel's own section: the outermost surface of each step, where most slices have one, at their median.
  const outer = new Float64Array(slices * steps).fill(NaN);
  for (const [k, v] of located) if (!(v <= outer[k])) outer[k] = v;
  const own = Float64Array.from({ length: steps }, (_, step) => (column(outer, step).length >= 0.6 * slices ? median(column(outer, step)) : NaN));
  const size = own.filter((v) => !Number.isNaN(v)).length;
  // Per slice and step: the surface nearest to the section. The frame and the brake pass a few millimeters from a tyre, and
  // the outermost surface would be theirs.
  const value = new Float64Array(slices * steps).fill(NaN);
  for (const [k, v] of located) {
    const off = Math.abs(v - own[k % steps]);
    if (!(off <= SECTION_CLIP)) continue;
    if (!(off >= Math.abs(value[k] - own[k % steps]))) value[k] = v;
  }
  const out = [];
  const swing = { crown: [], side: [] }; // per slice: how far its outlines sit outward and to the +axis side of the section
  for (let s = 0; s < slices; s++) {
    let total = 0, missing = 0;
    const shift = [[], [], []]; // crown, +axis side, -axis side
    for (let step = 0; step < steps; step++) {
      if (Number.isNaN(own[step])) continue;
      const v = value[s * steps + step];
      if (Number.isNaN(v)) missing++;
      else shift[step < across ? 0 : step < across + deep ? 1 : 2].push(v - own[step]);
      total += Number.isNaN(v) ? SECTION_CLIP : Math.min(Math.abs(v - own[step]), SECTION_CLIP);
    }
    out.push({ angle: s * SECTION_ARC, deviation: size ? total / size : 0, missing: size ? missing / size : 0 });
    const whole = missing < 0.1 * size && shift.every((list) => list.length);
    swing.crown.push(whole ? median(shift[0]) : NaN);
    swing.side.push(whole ? (median(shift[1]) - median(shift[2])) / 2 : NaN);
  }
  if (settle > 0) {
    const [, rc, rs] = firstHarmonic(swing.crown, SECTION_ARC);
    const [along, ac, as] = firstHarmonic(swing.side, SECTION_ARC);
    const lever = wheel.radius - SECTION_DEPTH / 2;
    const tilt = add(add([0, 0, 0], forward, ac / lever), up, as / lever);
    const hub = add(add(add(wheel.hub, forward, rc), up, rs), wheel.axis, along);
    return wheelSection(mesh, { ...wheel, hub, axis: unit(sub(wheel.axis, tilt)) }, settle - 1);
  }
  return { wheel, slices: out, size, steps, own };
}

/** Least-squares c0 + c1·cos + c2·sin through values given every `arc` degrees; NaN values are left out. */
export function firstHarmonic(values, arc) {
  // Normal equations of the three-term fit, solved by Cramer's rule.
  const m = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  const rhs = [0, 0, 0];
  values.forEach((v, i) => {
    if (Number.isNaN(v)) return;
    const basis = [1, Math.cos((i * arc * Math.PI) / 180), Math.sin((i * arc * Math.PI) / 180)];
    for (let j = 0; j < 3; j++) {
      rhs[j] += basis[j] * v;
      for (let k = 0; k < 3; k++) m[j][k] += basis[j] * basis[k];
    }
  });
  const d = det3(m);
  if (Math.abs(d) < 1e-9) return [0, 0, 0];
  return [0, 1, 2].map((k) => det3(m.map((row, i) => row.map((x, j) => (j === k ? rhs[i] : x)))) / d);
}

/** Runs of flagged slices around a circle, as { from, to } in degrees (to is past the last slice). A gap of one slice does not split a run. */
export function arcs(flags, arc, minSlices = 2) {
  const n = flags.length;
  const start = flags.findIndex((f, i) => !f && !flags[(i + 1) % n]); // a quiet place to start counting, so a run across 0° stays whole
  if (start < 0) return flags.some(Boolean) ? [{ from: 0, to: 360, slices: flags.map((_, i) => i) }] : [];
  const out = [];
  let run = [];
  for (let k = 1; k <= n; k++) {
    const i = (start + k) % n;
    if (flags[i] || (run.length && flags[(i + 1) % n])) run.push(i);
    else {
      if (run.length >= minSlices) out.push({ from: run[0] * arc, to: ((run.at(-1) + 1) * arc) % 360 || 360, slices: run });
      run = [];
    }
  }
  return out;
}

const triangleArea = (P, F, t) => {
  const a = point(P, F[3 * t]);
  const n = cross(sub(point(P, F[3 * t + 1]), a), sub(point(P, F[3 * t + 2]), a));
  return Math.hypot(n[0], n[1], n[2]) / 2;
};

/** Smallest box around the given vertices. */
export function boxOf(P, vertices) {
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (const i of vertices) {
    for (let k = 0; k < 3; k++) {
      min[k] = Math.min(min[k], P[3 * i + k]);
      max[k] = Math.max(max[k], P[3 * i + k]);
    }
  }
  return { min, max };
}

/** Groups triangles that share a vertex, among those `keep(t)` accepts. Returns the groups as triangle lists, largest first. */
export function components(mesh, keep) {
  const { F } = mesh;
  const parent = new Int32Array(mesh.P.length / 3).fill(-1);
  const find = (x) => {
    while (parent[x] >= 0 && parent[x] !== x) {
      parent[x] = parent[parent[x]] >= 0 ? parent[parent[x]] : parent[x];
      x = parent[x];
    }
    return x;
  };
  for (let t = 0; t < F.length / 3; t++) {
    if (!keep(t)) continue;
    for (let k = 0; k < 3; k++) if (parent[F[3 * t + k]] < 0) parent[F[3 * t + k]] = F[3 * t + k];
    const a = find(F[3 * t]);
    parent[find(F[3 * t + 1])] = a;
    parent[find(F[3 * t + 2])] = a;
  }
  const groups = new Map();
  for (let t = 0; t < F.length / 3; t++) {
    if (!keep(t)) continue;
    const root = find(F[3 * t]);
    if (!groups.has(root)) groups.set(root, []);
    groups.get(root).push(t);
  }
  return [...groups.values()].sort((a, b) => b.length - a.length);
}

/**
 * Pieces that hang in the air: every group of shown triangles that is not joined to the largest one, with its area and how
 * far it floats from the rest (up to 30 mm).
 */
export function loosePieces(mesh) {
  const { P, F } = mesh;
  const [main, ...rest] = components(mesh, (t) => mesh.shown[t]);
  if (!main) return [];
  const CELL = 0.01;
  const key = (p) => `${Math.floor(p[0] / CELL)},${Math.floor(p[1] / CELL)},${Math.floor(p[2] / CELL)}`;
  const grid = new Map();
  for (const t of main) {
    for (let k = 0; k < 3; k++) {
      const p = point(P, F[3 * t + k]);
      if (!grid.has(key(p))) grid.set(key(p), []);
      grid.get(key(p)).push(p);
    }
  }
  return rest.map((triangles) => {
    const vertices = [...new Set(triangles.flatMap((t) => [F[3 * t], F[3 * t + 1], F[3 * t + 2]]))];
    let gap = 0.03;
    for (const i of vertices) {
      const p = point(P, i);
      for (let dx = -3; dx <= 3; dx++) for (let dy = -3; dy <= 3; dy++) for (let dz = -3; dz <= 3; dz++) {
        for (const q of grid.get(key(add(p, [dx, dy, dz], CELL))) ?? []) gap = Math.min(gap, Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]));
      }
    }
    return { triangles: triangles.length, area: triangles.reduce((sum, t) => sum + triangleArea(P, F, t), 0), gap, box: boxOf(P, vertices) };
  });
}

function visibleBVH(mesh) {
  const shown = [];
  for (let t = 0; t < mesh.shown.length; t++) if (mesh.shown[t]) shown.push(mesh.F[3 * t], mesh.F[3 * t + 1], mesh.F[3 * t + 2]);
  if (!shown.length) return null;
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(mesh.P), 3));
  geometry.setIndex(new BufferAttribute(new Uint32Array(shown), 1));
  return new MeshBVH(geometry);
}

const GRID = 0.01; // m: cell of the vertex grid
const cellKey = (x, y, z) => `${x},${y},${z}`;
const cell = (x) => Math.floor(x / GRID);

/** Vertices by 1 cm cell, for "everything within a few centimeters of here". Only the vertices `keep(i)` accepts. */
function vertexGrid(P, keep) {
  const cells = new Map();
  for (let i = 0; i < P.length / 3; i++) {
    if (!keep(i)) continue;
    const k = cellKey(cell(P[3 * i]), cell(P[3 * i + 1]), cell(P[3 * i + 2]));
    if (!cells.has(k)) cells.set(k, []);
    cells.get(k).push(i);
  }
  /** Calls visit(i) for the vertices in the cells a ball of `radius` around p touches (a superset of the ball). */
  const near = (p, radius, visit) => {
    const n = Math.ceil(radius / GRID);
    const [x, y, z] = p.map(cell);
    for (let dx = -n; dx <= n; dx++) for (let dy = -n; dy <= n; dy++) for (let dz = -n; dz <= n; dz++) {
      for (const i of cells.get(cellKey(x + dx, y + dy, z + dz)) ?? []) visit(i);
    }
  };
  return { cells, near, positions: P };
}

/** Two unit vectors square to `axis` and to each other. */
function planeOf(axis) {
  const u = unit(cross(axis, Math.abs(axis[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0]));
  return [u, cross(axis, u)];
}

export const TUBE = {
  ball: 0.025, // m: neighbourhood in which a piece of surface is tested for being part of a cylinder
  radius: [0.005, 0.032], // m: tube radii looked for, from a thin seat stay to a fat down tube (a bottle is 37 mm)
  flat: 0.06, // largest share of the normals' spread that may lie along the axis
  fit: 0.35, // largest RMS difference between observed and fitted unit normals
  join: 15, // degrees: two pieces of one tube point the same way within this
  length: 0.1, // m: shortest tube reported
  station: 0.01, // m: step along a tube
  cover: 0.5, // a station is measured when the tube's own surface shows around at least this share of it
};

/**
 * Finds the round tubes of the frame from the mesh alone. A patch of a cylinder has normals that all lie square to one
 * direction (the axis) and point away from one line; patches that agree on axis, line and radius are one tube.
 * Then walks along each tube in 1 cm stations and fits a circle to the tube's own surface at each.
 * @returns {{ from: number[], to: number[], radius: number, stations: Station[] }[]}
 * @typedef {{ at: number, centre: number[], radius: number, round: number, cover: number }} Station `round`: spread of the surface's distance from the centre
 */
export function findTubes(mesh, normals, wheels, hints = []) {
  const { P, F } = mesh;
  const used = new Uint8Array(P.length / 3);
  for (let t = 0; t < mesh.shown.length; t++) if (mesh.shown[t]) for (let k = 0; k < 3; k++) used[F[3 * t + k]] = 1;
  // A tyre is a bent tube: leave the wheels' rings out.
  for (let i = 0; i < used.length; i++) {
    for (const w of wheels) {
      const d = sub(point(P, i), w.hub);
      const a = dot(d, w.axis);
      const r = Math.sqrt(Math.max(dot(d, d) - a * a, 0));
      if (Math.abs(a) < 0.045 && r > w.radius - 0.085 && r < w.radius + 0.01) used[i] = 0;
    }
  }
  const grid = vertexGrid(P, (i) => used[i]);
  // A rebuilt surface is rough at the scale of one triangle: each normal becomes the mean of itself and its neighbours'.
  const smooth = Float64Array.from(normals);
  for (let t = 0; t < F.length; t += 3) for (let k = 0; k < 3; k++) for (let j = 0; j < 3; j++) if (j !== k) for (let c = 0; c < 3; c++) smooth[3 * F[t + k] + c] += normals[3 * F[t + j] + c] / 2; // each edge is in two triangles
  const normal = (i) => unit([smooth[3 * i], smooth[3 * i + 1], smooth[3 * i + 2]]);

  if (hints.length) {
    // A hint labels and replaces the automatic search for this run. This avoids double-reporting the same surface.
    const shown = vertexGrid(P, (i) => !!(normals[3 * i] || normals[3 * i + 1] || normals[3 * i + 2]));
    return hints.map((hint) => {
      const segments = hint.points.slice(1).map((to, i) => ({ from: hint.points[i], to }));
      const stations = [];
      let length = 0;
      for (const { from, to } of segments) {
        const measured = measureTube(from, to, shown, normal, (_, centre) => ({ centre, radius: hint.radius }), 0.3);
        for (const station of measured) stations.push({ ...station, at: length + station.at });
        length += Math.hypot(...sub(to, from));
      }
      return { part: hint.part, from: hint.points[0], to: hint.points.at(-1), radius: hint.radius, stations, source: 'hint' };
    });
  }

  // 1. Patches: one try per grid cell.
  const patches = [];
  for (const list of grid.cells.values()) {
    const p0 = point(P, list[0]);
    const near = [];
    grid.near(p0, TUBE.ball, (i) => {
      const d = sub(point(P, i), p0);
      if (dot(d, d) < TUBE.ball ** 2) near.push(i);
    });
    if (near.length < 20) continue;
    const cov = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
    for (const i of near) {
      const n = normal(i);
      for (let j = 0; j < 3; j++) for (let k = 0; k < 3; k++) cov[j][k] += n[j] * n[k] / near.length;
    }
    const [along, , wide] = eigen3(cov);
    if (along.value > TUBE.flat || wide.value > 0.85) continue; // not a cylinder, or a flat wall
    const axis = along.vector;
    const [u, v] = planeOf(axis);
    // Centre c and radius r with n = (p - c) / r for every vertex, in the plane square to the axis. Positions are exact and
    // normals are rough, so the normals are fitted to the positions and not the other way round (which reads r too small).
    const q = near.map((i) => [dot(sub(point(P, i), p0), u), dot(sub(point(P, i), p0), v)]);
    const m = near.map((i) => {
      const n = normal(i);
      const l = Math.hypot(dot(n, u), dot(n, v)) || 1;
      return [dot(n, u) / l, dot(n, v) / l];
    });
    const mean = (list2, k) => list2.reduce((sum, x) => sum + x[k], 0) / list2.length;
    const [qx, qy, mx, my] = [mean(q, 0), mean(q, 1), mean(m, 0), mean(m, 1)];
    let top = 0, bottom = 0;
    for (let k = 0; k < q.length; k++) {
      top += (q[k][0] - qx) ** 2 + (q[k][1] - qy) ** 2;
      bottom += (q[k][0] - qx) * (m[k][0] - mx) + (q[k][1] - qy) * (m[k][1] - my);
    }
    const r = top / bottom;
    if (!(r >= TUBE.radius[0] && r <= TUBE.radius[1])) continue;
    const c = [qx - r * mx, qy - r * my];
    let misfit = 0;
    for (let k = 0; k < q.length; k++) misfit += (m[k][0] - (q[k][0] - c[0]) / r) ** 2 + (m[k][1] - (q[k][1] - c[1]) / r) ** 2;
    if (Math.sqrt(misfit / q.length) > TUBE.fit) continue;
    patches.push({ centre: add(add(p0, u, c[0]), v, c[1]), axis, radius: r });
  }

  // 2. Tubes: patches that agree.
  const parent = patches.map((_, i) => i);
  const find = (x) => {
    while (parent[x] !== x) x = parent[x] = parent[parent[x]];
    return x;
  };
  const cosJoin = Math.cos((TUBE.join * Math.PI) / 180);
  const byCell = new Map();
  const big = (p) => p.map((x) => cell(x / 6)); // 6 cm cells
  patches.forEach((p, i) => {
    const key = cellKey(...big(p.centre));
    if (!byCell.has(key)) byCell.set(key, []);
    byCell.get(key).push(i);
  });
  patches.forEach((p, i) => {
    const [x, y, z] = big(p.centre);
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (let dz = -1; dz <= 1; dz++) {
      for (const j of byCell.get(cellKey(x + dx, y + dy, z + dz)) ?? []) {
        const o = patches[j];
        if (j <= i || Math.abs(dot(p.axis, o.axis)) < cosJoin || Math.abs(p.radius - o.radius) > 0.3 * Math.max(p.radius, o.radius)) continue;
        const d = sub(o.centre, p.centre);
        const far = Math.hypot(d[0], d[1], d[2]);
        const off = Math.sqrt(Math.max(far * far - dot(d, p.axis) ** 2, 0));
        if (far < Math.max(0.03, 2 * p.radius) && off < Math.max(0.004, 0.3 * p.radius)) parent[find(j)] = find(i);
      }
    }
  });
  const groups = new Map();
  patches.forEach((p, i) => {
    if (!groups.has(find(i))) groups.set(find(i), []);
    groups.get(find(i)).push(p);
  });

  const tubes = [];
  for (const group of groups.values()) {
    if (group.length < 8) continue;
    const c = [0, 1, 2].map((k) => group.reduce((sum, p) => sum + p.centre[k], 0) / group.length);
    const cov = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
    for (const p of group) {
      const d = sub(p.centre, c);
      for (let j = 0; j < 3; j++) for (let k = 0; k < 3; k++) cov[j][k] += d[j] * d[k];
    }
    let axis = eigen3(cov)[2].vector;
    if (axis[1] < 0) axis = axis.map((x) => -x);
    const along = group.map((p) => dot(sub(p.centre, c), axis));
    const [lo, hi] = [Math.min(...along), Math.max(...along)];
    if (hi - lo < TUBE.length) continue;
    const radius = median(group.map((p) => p.radius));
    const from = add(c, axis, lo), to = add(c, axis, hi);
    const stations = measureTube(from, to, grid, normal, (at, guess) => {
      const close = group.filter((p, k) => Math.abs(along[k] - lo - at) < 0.02);
      if (!close.length) return null;
      const centre = [0, 1, 2].map((k) => close.reduce((sum, p) => sum + p.centre[k], 0) / close.length);
      return { centre: add(centre, axis, dot(sub(guess, centre), axis)), radius: median(close.map((p) => p.radius)) };
    });
    tubes.push({ from, to, radius, stations, source: 'automatic' });
  }

  return tubes.sort((a, b) => a.from[0] - b.from[0]);
}


function measureTube(from, to, grid, normal, seed, radiusTolerance = 0.55) {
  const axis = unit(sub(to, from));
  const [u, v] = planeOf(axis);
  const length = Math.hypot(...sub(to, from));
  const stations = [];
  for (let at = TUBE.station / 2; at < length; at += TUBE.station) {
    const start = seed(at, add(from, axis, at));
    if (!start) continue;
    const { centre, radius } = start;
    let circle = { x: 0, y: 0, r: radius };
    let own = [];
    for (let pass = 0; pass < 2 && circle; pass++) {
      own = [];
      grid.near(centre, 2 * radius + 0.012, (i) => {
        const d = sub(point(grid.positions, i), centre);
        if (Math.abs(dot(d, axis)) > TUBE.station / 2 + 0.002) return;
        const x = dot(d, u), y = dot(d, v);
        const qx = x - circle.x, qy = y - circle.y;
        const far = Math.hypot(qx, qy);
        const n = normal(i);
        const tolerance = pass ? Math.max(0.004, 0.45 * radius) : Math.max(0.009, 0.65 * radius);
        if (Math.abs(far - circle.r) < tolerance && dot(n, u) * qx + dot(n, v) * qy > 0.65 * far) own.push([x, y]);
      });
      circle = own.length >= 8 ? fitCircle(own.map((q) => q[0]), own.map((q) => q[1])) : null;
    }
    if (!circle || !(Math.abs(circle.r - radius) <= radiusTolerance * radius)) continue;
    const distances = own.map((q) => Math.hypot(q[0] - circle.x, q[1] - circle.y)).sort((a, b) => a - b);
    const sectors = new Set(own.map((q) => Math.floor(((Math.atan2(q[1] - circle.y, q[0] - circle.x) + Math.PI) / (2 * Math.PI)) * 16) % 16));
    if (sectors.size < TUBE.cover * 16) continue;
    stations.push({
      at, centre: add(add(centre, u, circle.x), v, circle.y), radius: circle.r,
      round: distances[Math.floor(0.95 * (distances.length - 1))] - distances[Math.floor(0.05 * (distances.length - 1))], cover: sectors.size / 16,
    });
  }
  return stations;
}

const verticesOf = (mesh, triangles) => [...new Set(triangles.flatMap((t) => [mesh.F[3 * t], mesh.F[3 * t + 1], mesh.F[3 * t + 2]]))];
const areaOf = (mesh, triangles) => triangles.reduce((sum, t) => sum + triangleArea(mesh.P, mesh.F, t), 0);
const wheelPosition = (p, wheel) => {
  const d = sub(p, wheel.hub);
  const side = dot(d, wheel.axis);
  return { side, radius: Math.sqrt(Math.max(0, dot(d, d) - side * side)) };
};
const centreOf = (mesh, t) => {
  const { P, F } = mesh;
  return add(add(point(P, F[3 * t]), point(P, F[3 * t + 1])), point(P, F[3 * t + 2])).map((v) => v / 3);
};

/** Patches with opposing faces closer together than a round cable, including closed geometry. */
export function thinSheets(mesh, wheels, { sheetDepth: maxDepth, sheetArea: minArea, rotorSheetArea }, normals = vertexNormals(mesh)) {
  const bvh = visibleBVH(mesh);
  if (!bvh) return [];
  const ray = new Ray();
  const inset = 0.00005;
  const opposed = (p, normal, inset) => {
    ray.origin.set(...add(p, normal, -inset));
    ray.direction.set(...normal.map((x) => -x));
    const hit = bvh.raycastFirst(ray, DoubleSide, 0, maxDepth - inset);
    return hit && ray.direction.dot(hit.face.normal) > 0.65 ? hit.distance + inset : 0;
  };
  const vertexDepth = new Float32Array(mesh.P.length / 3).fill(-1);
  const scores = new Float32Array(mesh.shown.length);
  const nearRotor = new Uint8Array(mesh.shown.length);
  const { P, F } = mesh;
  for (let t = 0; t < scores.length; t++) {
    if (!mesh.shown[t]) continue;
    const centre = centreOf(mesh, t);
    if (wheels.some((w) => {
      const { radius, side } = wheelPosition(centre, w);
      // Keep the rotor's circular track and the tyre out of the search for ribbons.
      return (Math.abs(side) < 0.07 && radius > w.radius - 0.083 && radius < w.radius + 0.02) ||
        (radius <= 0.083 && side < -0.019 && side > -0.075);
    })) continue;
    nearRotor[t] = wheels.some((w) => {
      const { radius, side } = wheelPosition(centre, w);
      return radius > 0.083 && radius < 0.14 && side < -0.004 && side > -0.025;
    }) ? 1 : 0;
    const [a, b, c] = [point(P, F[3 * t]), point(P, F[3 * t + 1]), point(P, F[3 * t + 2])];
    const normal = unit(cross(sub(b, a), sub(c, a)));
    scores[t] = opposed(centre, normal, inset);
    if (!scores[t] && nearRotor[t]) {
      // A ribbon pinches near its edge, where a vertex normal can see a wall the face normal misses.
      const depths = [F[3 * t], F[3 * t + 1], F[3 * t + 2]].map((i) => {
        if (vertexDepth[i] < 0) vertexDepth[i] = opposed(point(P, i), point(normals, i), 0.0002);
        return vertexDepth[i];
      }).filter(Boolean);
      if (depths.length >= 2) scores[t] = median(depths);
    }
  }
  const regions = [
    ...components(mesh, (t) => scores[t] > 0 && !nearRotor[t]).map((triangles) => ({ triangles, rotor: false })),
    ...components(mesh, (t) => nearRotor[t]).map((triangles) => ({ triangles, rotor: true })),
  ];
  return regions.flatMap(({ triangles, rotor }) => {
    const measured = triangles.filter((t) => scores[t] > 0);
    const area = areaOf(mesh, measured);
    if (area < (rotor ? rotorSheetArea : minArea)) return [];
    const box = boxOf(P, verticesOf(mesh, triangles));
    const extent = Math.hypot(...sub(box.max, box.min));
    const depth = median(measured.map((t) => scores[t]));
    if (extent < 0.01 || extent < 7 * depth || (rotor && extent > 0.08)) return [];
    return [{ box, depth, area, extent, rotor }];
  });
}

/** Compare tyre crown colours against the usual chroma at the same radial depth and distance across the tread. */
export function ringColour(mesh, section, threshold, minArea) {
  if (!mesh.textured) return [];
  const { wheel } = section;
  const bands = new Map();
  for (let t = 0; t < mesh.shown.length; t++) {
    if (!mesh.shown[t]) continue;
    const { radius, side } = wheelPosition(centreOf(mesh, t), wheel);
    const depth = wheel.radius - radius;
    if (depth < -0.005 || depth > 0.025 || Math.abs(side) > 0.026) continue;
    const key = `${Math.floor(depth / 0.005)},${Math.floor(side / 0.006)}`;
    if (!bands.has(key)) bands.set(key, []);
    bands.get(key).push(t);
  }
  // RGB differences suppress lighting changes while retaining a saturated paint streak on a neutral tyre.
  const chroma = (t) => {
    const i = 3 * t;
    return [mesh.color[i] - mesh.color[i + 1], mesh.color[i + 2] - mesh.color[i + 1]];
  };
  const scores = new Float32Array(mesh.shown.length);
  for (const list of bands.values()) {
    if (list.length < 60) continue;
    const values = list.map(chroma);
    const typical = [0, 1].map((c) => median(values.map((v) => v[c])));
    list.forEach((t, i) => {
      const score = Math.hypot(values[i][0] - typical[0], values[i][1] - typical[1]);
      if (score >= threshold) scores[t] = score;
    });
  }
  return components(mesh, (t) => scores[t] > 0).flatMap((triangles) => {
    const area = areaOf(mesh, triangles);
    if (area < minArea) return [];
    const box = boxOf(mesh.P, verticesOf(mesh, triangles));
    const peak = triangles.reduce((largest, t) => Math.max(largest, scores[t]), 0);
    return [{ box, peak, area }];
  });
}

/** Measure local shape against the measured stations 3–6 cm to either side. */
export function tubeShape(tube) {
  const { stations } = tube;
  return stations.map((station) => {
    const before = stations.filter((s) => station.at - s.at >= 0.029 && station.at - s.at <= 0.061);
    const after = stations.filter((s) => s.at - station.at >= 0.029 && s.at - station.at <= 0.061);
    let centreDeviation = null, widthChange = null, roundChange = null;
    if (before.length >= 2 && after.length >= 2) {
      const fraction = (station.at - median(before.map((s) => s.at))) /
        (median(after.map((s) => s.at)) - median(before.map((s) => s.at)));
      const baseline = (value) => median(before.map(value)) * (1 - fraction) + median(after.map(value)) * fraction;
      centreDeviation = Math.hypot(...station.centre.map((x, k) => x - baseline((s) => s.centre[k])));
      widthChange = 2 * (station.radius - baseline((s) => s.radius));
      roundChange = station.round - baseline((s) => s.round);
    }
    return { ...station, centreDeviation, widthChange, roundChange };
  });
}
