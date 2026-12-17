// Where the bike check's cameras stand: the fixed set of standard views and one close-up per finding. Pure numbers in
// model-root space, from the fitted wheels and the model's bounds, so the same views come out for any bike.

const FOV = 35; // degrees, vertical: the viewer's camera (Viewer.ts)
const add = (a, b, s = 1) => [a[0] + s * b[0], a[1] + s * b[1], a[2] + s * b[2]];

/** Camera distance at which a sphere of `radius` fills a tile of aspect 4:3 with a little air. */
const distance = (radius) => (1.15 * radius) / Math.sin((FOV * Math.PI) / 360);

/**
 * @param {{ hub: number[], axis: number[], radius: number }[]} wheels rear first
 * @param {{ min: number[], max: number[] }} bounds of the model
 * @returns {{ label: string, position: number[], target: number[], up?: number[] }[][]} three sheets of four to five views
 */
export function standardViews([rear, front], bounds, hints = []) {
  const centre = bounds.min.map((lo, k) => (lo + bounds.max[k]) / 2);
  const far = distance(Math.hypot(...bounds.max.map((hi, k) => hi - bounds.min[k])) / 2) * 0.8; // a bike is a flat thing: its diagonal overstates it
  const from = (label, target, offset, up) => ({ label, target, position: add(target, offset), ...(up ? { up } : {}) });
  const overview = [
    from('drive side', centre, [0, 0.1, far * 0.8]),
    from('other side', centre, [0, 0.1, -far * 0.8]),
    from('front', centre, [far * 0.65, 0.15, 0]),
    from('back', centre, [-far * 0.65, 0.15, 0]),
    from('top', centre, [0, far * 0.8, 0], [1, 0, 0]),
  ];
  if (!front || !rear) return [overview];
  const r = rear.radius;
  // The front wheel may be steered: its own forward and sideways.
  const side = front.axis;
  const ahead = [side[2], 0, -side[0]];
  const head = hints.find((h) => h.part === 'head tube');
  const headTube = head ? head.points[0].map((v, i) => (v + head.points.at(-1)[i]) / 2)
    : [front.hub[0] - 0.52 * r, 2.21 * r, rear.hub[2]];
  const bars = [front.hub[0] - 0.4 * r, bounds.max[1] - 0.06, rear.hub[2]];
  return [
    overview,
    [
      from('drivetrain', add(rear.hub, [0.65 * r, -0.1 * r, 0.05]), [0.05, 0.12, 0.8]),
      from('cassette', add(rear.hub, rear.axis, 0.035), [-0.16, 0.05, 0.24]),
      from('rear brake', add(rear.hub, rear.axis, -0.04), [-0.16, 0.1, -0.4]),
      from('under rear tyre', [rear.hub[0], 0.03, rear.hub[2]], [0.3, -0.16, 0.42]),
    ],
    [
      from('front hub and rotor', add(front.hub, side, -0.03), add(add([0, 0.04, 0], side, -0.4), ahead, 0.14)),
      from('head tube', headTube, [0.29, 0.03, 0.16]),
      from('cockpit', bars, [-0.6, 0.38, 0.22]),
      from('under front tyre', [front.hub[0], 0.03, front.hub[2]], add(add([0, -0.16, 0], side, 0.42), ahead, 0.3)),
    ],
  ];
}

/**
 * Two cameras on a finding's box: from the drive side and from the other side, a little above and ahead, or as the finding
 * asks (`look`: directions from the place to the camera).
 */
export function closeUp(finding) {
  const { min, max } = finding.box;
  const target = min.map((lo, k) => (lo + max[k]) / 2);
  const reach = distance(Math.max(Math.hypot(...max.map((hi, k) => hi - min[k])) / 2, 0.05) * 1.6);
  return (finding.look ?? [[0.45, 0.35, 1], [0.45, 0.35, -1]]).map((dir) => {
    const l = Math.hypot(...dir);
    return { label: finding.id, target, position: add(target, dir, reach / l), box: finding.box };
  });
}
