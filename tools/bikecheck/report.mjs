// Runs the bike check's measurements on a mesh and turns them into a report: numbers per check and a list of findings, each
// with a place and a box in model-root space, a number, the threshold it crossed and a plain sentence.

import { arcs, fitWheels, loosePieces, vertexNormals, wheelFrame, wheelSection } from './checks.mjs';

/** Thresholds picked on the Bombtrack Hook's models v2.5, v3.1 and v4 (docs/PIPELINE.md#the-bike-check). */
export const THRESHOLDS = {
  sectionDeviation: 0.002, // m: a 5° slice of a wheel whose section is off by more than this on average is flagged (a sound slice reads under 1 mm)
  sectionArc: 10, // degrees: and only where at least this much of the wheel in a row is flagged
  pieceArea: 0.5e-4, // m²: a loose piece smaller than this is a speck and only counted
};

const WHERE = [[45, 'at the front'], [135, 'on top'], [225, 'at the back'], [315, 'under the wheel'], [360, 'at the front']];
const mm = (x, digits = 1) => (x * 1000).toFixed(digits);
const round = (x, digits = 4) => Number(x.toFixed(digits));
const vec = (v) => v.map((x) => round(x));
const add = (a, b, s = 1) => [a[0] + s * b[0], a[1] + s * b[1], a[2] + s * b[2]];

/**
 * @param {import('./load.mjs').Mesh} mesh
 * @returns {{ wheels: object[], pieces: object, findings: Finding[] }}
 * @typedef {{ id: string, check: string, part: string, place: number[], box: { min: number[], max: number[] }, value: number, unit: string, threshold: number, text: string, look?: number[][] }} Finding
 */
export function bikeCheck(mesh) {
  const findings = [];
  const normals = vertexNormals(mesh);
  const wheels = fitWheels(mesh, normals).map((fitted, w, all) => {
    const name = all.length === 2 ? ['rear', 'front'][w] : `wheel ${w + 1}`;
    const section = wheelSection(mesh, fitted);
    const { wheel } = section;
    const { forward, up } = wheelFrame(wheel);
    const at = (degrees, radius) => add(add(wheel.hub, forward, radius * Math.cos((degrees * Math.PI) / 180)), up, radius * Math.sin((degrees * Math.PI) / 180));
    arcs(section.slices.map((s) => s.deviation > THRESHOLDS.sectionDeviation), 360 / section.slices.length, THRESHOLDS.sectionArc / (360 / section.slices.length)).forEach((arc, k) => {
      const slices = arc.slices.map((i) => section.slices[i]);
      const span = (arc.to - arc.from + 360) % 360 || 360;
      const middle = (arc.from + span / 2) % 360;
      const deviation = slices.reduce((sum, s) => sum + s.deviation, 0) / slices.length;
      const missing = slices.reduce((sum, s) => sum + s.missing, 0) / slices.length;
      // The box holds the arc's tyre and rim: its ends and middle, at the crown and 6 cm in, 3 cm to each side.
      const corners = [arc.from, middle, arc.from + span].flatMap((a) => [wheel.radius + 0.005, wheel.radius - 0.06].flatMap((r) => [-0.03, 0.03].map((side) => add(at(a, r), wheel.axis, side))));
      const under = middle > 225 && middle < 315;
      findings.push({
        id: `${name}-wheel-${k + 1}`, check: 'wheel section', part: `${name} tyre and rim`, place: vec(at(middle, wheel.radius - 0.02)),
        box: { min: [0, 1, 2].map((c) => round(Math.min(...corners.map((p) => p[c])))), max: [0, 1, 2].map((c) => round(Math.max(...corners.map((p) => p[c])))) },
        value: round(deviation * 1000, 1), unit: 'mm', threshold: THRESHOLDS.sectionDeviation * 1000,
        text: `The ${name} wheel's cross-section is off by ${mm(deviation)} mm on average from ${arc.from}° to ${arc.to}° (${WHERE.find(([end]) => middle < end)[1]}), and ${Math.round(missing * 100)}% of it has no surface there. A tyre and a rim are the same all the way round.`,
        ...(under ? { look: [[0.5, -0.3, 1], [0.5, -0.3, -1]] } : {}),
      });
    });
    return { name, hub: vec(wheel.hub), axis: vec(wheel.axis), radius: round(wheel.radius), fitResidualMm: round(wheel.residual * 1000, 2), sectionSteps: section.size,
      slices: section.slices.map((s) => ({ angle: s.angle, deviationMm: round(s.deviation * 1000, 2), missing: round(s.missing, 3) })) };
  });

  const loose = loosePieces(mesh);
  loose.filter((p) => p.area >= THRESHOLDS.pieceArea).forEach((p, k) => {
    findings.push({
      id: `loose-${k + 1}`, check: 'loose pieces', part: 'loose piece', place: vec(p.box.min.map((lo, c) => (lo + p.box.max[c]) / 2)), box: { min: vec(p.box.min), max: vec(p.box.max) },
      value: round(p.area * 1e4, 2), unit: 'cm²', threshold: THRESHOLDS.pieceArea * 1e4,
      text: `A piece of ${(p.area * 1e4).toFixed(1)} cm² (${p.triangles} triangles) is not joined to the bike and floats ${p.gap >= 0.03 ? 'more than 30' : mm(p.gap, 0)} mm from it.`,
    });
  });
  return { wheels, pieces: { loose: loose.length, specks: loose.filter((p) => p.area < THRESHOLDS.pieceArea).length }, findings };
}

/** What no check here measures, so a clean report is not read as a clean model. Printed in every report.md. */
export const CANNOT_SEE = [
  'Whether a part looks like the real one. No photo is read, so a wrong colour, a blurred logo or a smeared texture is only seen in the pictures.',
  'Parts too small for the mesh: at 3 to 5 mm per triangle a cog, a chain link, a cable or a bolt has no shape of its own to measure.',
  'Anything a bike can have or not have (a bag, a bottle, mudguards, a rack). The check knows wheels and tubes.',
];

/** report.md: the findings and the numbers behind them, short enough to read in one go. */
export function markdown(report) {
  const { model, wheels, findings } = report;
  const table = (head, rows) => ['| ' + head.join(' | ') + ' |', '|' + head.map(() => ' --- ').join('|') + '|', ...rows.map((r) => '| ' + r.join(' | ') + ' |')].join('\n');
  const out = [`# Bike check: ${model.file}`, ''];
  out.push(`${model.triangles.toLocaleString('en-US')} triangles, ${model.hidden.toLocaleString('en-US')} of them hidden by the texture's cut-out and left out. ${findings.length} findings. Places are in model-root space, in meters.`, '');
  if (!model.textured) out.push('The colour texture was not read (no KTX2 base colour texture), so every triangle counts as shown and the colour check did not run.', '');
  out.push('## Findings', '');
  out.push(findings.length ? table(['Id', 'Part', 'Check', 'Number', 'Flagged over', 'Place', 'What'], findings.map((f) => [f.id, f.part, f.check, `${f.value} ${f.unit}`, `${f.threshold} ${f.unit}`, f.place.map((x) => x.toFixed(3)).join(', '), f.text])) : 'None.', '');
  out.push('## Wheels', '');
  out.push(wheels.length ? table(['Wheel', 'Hub', 'Tyre radius', 'Section deviation, median / worst 5° slice', 'Slices flagged'], wheels.map((w) => {
    const sorted = w.slices.map((s) => s.deviationMm).sort((a, b) => a - b);
    return [w.name, w.hub.map((x) => x.toFixed(3)).join(', '), `${(w.radius * 1000).toFixed(0)} mm`, `${sorted[sorted.length >> 1].toFixed(1)} / ${sorted.at(-1).toFixed(1)} mm`, `${w.slices.filter((s) => s.deviationMm > THRESHOLDS.sectionDeviation * 1000).length} of ${w.slices.length}`];
  })) : 'No wheel found, so the wheel checks and the standard views did not run.', '');
  out.push('## Pictures', '');
  if (report.views) {
    for (const v of report.views) out.push(`- \`${v.file}\`: ${v.title} (${v.views.join(', ')})`);
    if (findings.length) out.push('- `closeups/<id>.jpg`: each finding from the drive side and from the other side, its box in red');
  } else out.push('None: the viewer could not be started.');
  out.push('', '## What this check cannot see', '', ...CANNOT_SEE.map((line) => `- ${line}`), '');
  return out.join('\n');
}
