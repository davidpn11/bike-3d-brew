import { arcs, findTubes, fitWheels, loosePieces, ringColour, thinSheets, tubeShape, vertexNormals, wheelFrame, wheelSection } from './checks.mjs';

export const THRESHOLDS = {
  sectionDeviation: 0.002,
  sectionArc: 10,
  pieceArea: 0.5e-4,
  sheetDepth: 0.0025,
  sheetArea: 1e-4,
  rotorSheetArea: 0.09e-4,
  colourDistance: 50,
  colourArea: 0.4e-4,
  tubeCentre: 0.004,
  tubeWidth: 0.002,
  tubeRound: 0.003,
};

const mm = (x, digits = 1) => (x * 1000).toFixed(digits);
const round = (x, digits = 4) => Number(x.toFixed(digits));
const vec = (v) => v.map((x) => round(x));
const add = (a, b, s = 1) => a.map((x, i) => x + s * b[i]);
const boxAround = (positions, pad = 0) => ({
  min: [0, 1, 2].map((i) => Math.min(...positions.map((p) => p[i])) - pad),
  max: [0, 1, 2].map((i) => Math.max(...positions.map((p) => p[i])) + pad),
});

/**
 * @param {import('./load.mjs').Mesh} mesh
 * @param {{part: string, points: number[][], radius: number}[]} hints
 * @typedef {{ id: string, check: string, part: string, place: number[], box: { min: number[], max: number[] }, value: number, unit: string, threshold: number, comparison: 'above' | 'below', text: string, look?: number[][] }} Finding
 */
export function bikeCheck(mesh, hints = []) {
  const findings = [];
  const finding = ({ box, value, threshold, comparison = 'above', ...rest }) => findings.push({
    ...rest, value: round(value, 2), threshold, comparison,
    place: vec(box.min.map((lo, c) => (lo + box.max[c]) / 2)), box: { min: vec(box.min), max: vec(box.max) },
  });
  const normals = vertexNormals(mesh);
  const sections = fitWheels(mesh, normals).map((w) => wheelSection(mesh, w));
  const wheels = sections.map((section, w) => {
    const name = sections.length === 2 ? ['rear', 'front'][w] : 'wheel';
    const { wheel, slices, size } = section;
    const { forward, up } = wheelFrame(wheel);
    const at = (degrees, radius) => add(add(wheel.hub, forward, radius * Math.cos((degrees * Math.PI) / 180)), up, radius * Math.sin((degrees * Math.PI) / 180));
    const arcStep = 360 / slices.length;
    arcs(slices.map((s) => s.deviation > THRESHOLDS.sectionDeviation), arcStep, THRESHOLDS.sectionArc / arcStep).forEach((arc, k) => {
      const flagged = arc.slices.map((i) => slices[i]);
      const span = (arc.to - arc.from + 360) % 360 || 360;
      const middle = (arc.from + span / 2) % 360;
      const deviation = flagged.reduce((sum, s) => sum + s.deviation, 0) / flagged.length;
      const missing = flagged.reduce((sum, s) => sum + s.missing, 0) / flagged.length;
      const corners = Array.from({ length: arc.slices.length + 1 }, (_, i) => arc.from + i * arcStep)
        .flatMap((a) => [wheel.radius + 0.005, wheel.radius - 0.06].flatMap((r) => [-0.03, 0.03].map((side) => add(at(a, r), wheel.axis, side))));
      finding({
        id: `${name}-wheel-${k + 1}`, check: 'wheel section', part: `${name} tyre and rim`, box: boxAround(corners),
        value: deviation * 1000, unit: 'mm', threshold: THRESHOLDS.sectionDeviation * 1000,
        text: `The ${name} wheel section from ${arc.from}° to ${arc.to}° is off by ${mm(deviation)} mm on average, with ${Math.round(missing * 100)}% of its profile missing.`,
        ...(middle > 225 && middle < 315 ? { look: [[0.5, -0.3, 1], [0.5, -0.3, -1]] } : {}),
      });
    });
    ringColour(mesh, section, THRESHOLDS.colourDistance, THRESHOLDS.colourArea).forEach((patch, k) => {
      const centre = patch.box.min.map((lo, i) => (lo + patch.box.max[i]) / 2);
      const delta = add(centre, wheel.hub, -1);
      const axial = delta.reduce((sum, x, i) => sum + x * wheel.axis[i], 0);
      const outward = add(delta, wheel.axis, -axial).map((x) => x / wheel.radius);
      finding({
        id: `${name}-colour-${k + 1}`, check: 'tyre colour', part: `${name} tyre`, box: patch.box,
        value: patch.peak, unit: 'chroma levels', threshold: THRESHOLDS.colourDistance,
        text: `This ${(patch.area * 1e4).toFixed(1)} cm² patch differs from the usual tread colour by up to ${patch.peak.toFixed(0)} chroma levels.`,
        look: [add(outward, wheel.axis, 0.4), add(outward, wheel.axis, -0.4)],
      });
    });
    return { name, hub: vec(wheel.hub), axis: vec(wheel.axis), radius: round(wheel.radius), fitResidualMm: round(wheel.residual * 1000, 2), sectionSteps: size,
      slices: slices.map((s) => ({ angle: s.angle, deviationMm: round(s.deviation * 1000, 2), missing: round(s.missing, 3) })) };
  });

  const loose = loosePieces(mesh);
  loose.filter((p) => p.area >= THRESHOLDS.pieceArea).forEach((p, k) => {
    finding({
      id: `loose-${k + 1}`, check: 'loose pieces', part: 'loose piece', box: p.box,
      value: p.area * 1e4, unit: 'cm²', threshold: THRESHOLDS.pieceArea * 1e4,
      text: `This ${(p.area * 1e4).toFixed(1)} cm² piece has ${p.triangles} triangles and is detached from the largest shown mesh.`,
    });
  });
  const fittedWheels = sections.map((s) => s.wheel);
  thinSheets(mesh, fittedWheels, THRESHOLDS, normals).forEach((p, k) => {
    finding({
      id: `sheet-${k + 1}`, check: 'thin sheet', part: p.rotor ? 'near a brake rotor' : 'thin surface', box: p.box,
      value: p.depth * 1000, unit: 'mm', threshold: THRESHOLDS.sheetDepth * 1000, comparison: 'below',
      ...(p.rotor ? { look: [[-0.55, 0.15, -1], [0.55, 0.1, -1]] } : {}),
      text: `A surface spanning ${mm(p.extent, 0)} mm has ${(p.area * 1e4).toFixed(2)} cm² of opposing faces a median ${mm(p.depth)} mm apart.`,
    });
  });

  const tubes = findTubes(mesh, normals, fittedWheels, hints).map((tube, i) => {
    const part = tube.part ?? `tube candidate ${i + 1}`;
    const stations = tubeShape(tube);
    const flagged = stations.map((s) => [
      { key: 'centre', value: s.centreDeviation, threshold: THRESHOLDS.tubeCentre, text: `The tube centre departs ${mm(s.centreDeviation)} mm from the nearby centre line.` },
      { key: 'width', value: Math.abs(s.widthChange ?? 0), threshold: round(Math.max(THRESHOLDS.tubeWidth, 0.24 * s.radius), 5), text: `The tube is ${mm(Math.abs(s.widthChange ?? 0))} mm ${s.widthChange < 0 ? 'narrower' : 'wider'} than nearby sections.` },
      { key: 'round', value: s.roundChange, threshold: round(Math.max(THRESHOLDS.tubeRound, 0.2 * s.radius), 5), text: `The tube's radial spread increases by ${mm(s.roundChange)} mm relative to nearby sections.` },
    ].filter((m) => m.value > m.threshold));
    // Score adjacent stations as one finding when their suspect sections overlap.
    let run = [];
    const flush = () => {
      if (!run.length) return;
      const [peak, at] = run.flatMap((j) => flagged[j].map((metric) => [metric, j]))
        .sort(([a], [b]) => b.value / b.threshold - a.value / a.threshold)[0];
      const station = stations[at];
      finding({
        id: `tube-${i + 1}-${run[0] + 1}`, check: `tube ${peak.key}`, part,
        box: boxAround(run.map((j) => stations[j].centre), station.radius + 0.006),
        value: peak.value * 1000, unit: 'mm', threshold: peak.threshold * 1000, text: peak.text,
      });
      run = [];
    };
    flagged.forEach((metrics, j) => {
      if (run.length && stations[j].at - stations[run.at(-1)].at > 0.021) flush();
      if (metrics.length) run.push(j);
    });
    flush();
    const length = Math.hypot(...tube.to.map((v, k) => v - tube.from[k])) || 1;
    const chord = tube.to.map((v, k) => (v - tube.from[k]) / length);
    return { part, source: tube.source, from: vec(tube.from), to: vec(tube.to), stations: stations.map((s) => {
      const delta = add(s.centre, tube.from, -1);
      const projection = delta.reduce((sum, x, k) => sum + x * chord[k], 0);
      return {
        atMm: round(s.at * 1000, 1), centre: vec(s.centre), widthMm: round(s.radius * 2000, 2), radialSpreadMm: round(s.round * 1000, 2),
        covered: s.cover, centreFromChordMm: round(Math.hypot(...add(delta, chord, -projection)) * 1000, 2),
        localCentreDeviationMm: s.centreDeviation === null ? null : round(s.centreDeviation * 1000, 2),
        widthChangeMm: s.widthChange === null ? null : round(s.widthChange * 1000, 2),
      };
    }) };
  });

  return { thresholds: THRESHOLDS, wheels, tubes, pieces: { loose: loose.length, specks: loose.filter((p) => p.area < THRESHOLDS.pieceArea).length }, findings };
}

const CANNOT_SEE = [
  'The renders are the evidence for lettering, cable routing, part identity, and whether cogs and other small parts look separate.',
  'A 3–5 mm triangle can hide a cable, tooth, bolt, or narrow gap. Intended oval tubes, shaped junctions, decals, or fittings can trigger findings.',
  'Occlusion and incomplete sections leave gaps in the tube measurements. Automatic tube candidates can include handlebars, accessories and partial runs.',
  'The GLB alone cannot identify the cause of a defect or establish what the real bike looks like.',
];

export function markdown(report) {
  const { model, wheels, tubes, findings } = report;
  const table = (head, rows) => ['| ' + head.join(' | ') + ' |', '|' + head.map(() => ' --- ').join('|') + '|', ...rows.map((r) => '| ' + r.join(' | ') + ' |')].join('\n');
  const out = [`# Bike check for ${model.file}`, ''];
  out.push(`${model.triangles.toLocaleString('en-US')} measured triangles, ${model.hidden.toLocaleString('en-US')} hidden by the texture's cut-out. ${findings.length} findings. Places use model-root coordinates in metres.`, '');
  if (!model.textured) out.push('The tyre-colour check needs one Basis KTX2 base-colour atlas. All triangles count as visible for this run.', '');
  out.push('## Findings', '');
  out.push(findings.length ? table(['Id', 'Part', 'Check', 'Number', 'Cut-off', 'Place', 'What'], findings.map((f) => [
    f.closeUp ? `[${f.id}](${f.closeUp})` : f.id, f.part, f.check, `${f.value} ${f.unit}`, `${f.comparison} ${f.threshold} ${f.unit}`, f.place.map((x) => x.toFixed(3)).join(', '), f.text,
  ])) : 'None.', '');
  out.push('## Wheels', '');
  out.push(wheels.length ? table(['Wheel', 'Hub', 'Tyre radius', 'Section deviation, median / worst 5° slice', 'Slices flagged'], wheels.map((w) => {
    const sorted = w.slices.map((s) => s.deviationMm).sort((a, b) => a - b);
    return [w.name, w.hub.map((x) => x.toFixed(3)).join(', '), `${(w.radius * 1000).toFixed(0)} mm`, `${sorted[sorted.length >> 1].toFixed(1)} / ${sorted.at(-1).toFixed(1)} mm`, `${w.slices.filter((s) => s.deviationMm > THRESHOLDS.sectionDeviation * 1000).length} of ${w.slices.length}`];
  })) : 'No wheel fitted. Use the overview pictures.', '');
  out.push('## Tubes', '');
  out.push(tubes.length ? table(['Part', 'Source', 'Measured stations', 'Width range', 'Worst local centre deviation'], tubes.map((t) => {
    const widths = t.stations.map((s) => s.widthMm);
    const centres = t.stations.map((s) => s.localCentreDeviationMm).filter((v) => v !== null);
    return [t.part, t.source, widths.length, widths.length ? `${Math.min(...widths).toFixed(1)}–${Math.max(...widths).toFixed(1)} mm` : 'unmeasured', centres.length ? `${Math.max(...centres).toFixed(1)} mm` : 'unmeasured'];
  })) : 'No tube measured. Supply named tube hints for areas you can locate visually.', '');
  out.push('## Pictures', '');
  if (report.views) {
    for (const v of report.views) out.push(`- [${v.title}](${v.file}) (${v.views.join(', ')})`);
    if (findings.length) out.push('- Each linked finding has 2 views and a red box.');
  } else out.push('Pictures unavailable.');
  out.push('', '## What this check cannot see', '', ...CANNOT_SEE.map((line) => `- ${line}`), '');
  return out.join('\n');
}
