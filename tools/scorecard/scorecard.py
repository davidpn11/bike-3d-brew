#!/usr/bin/env python3
"""Per-stage quality numbers for one bike build, so a change to one pipeline stage can be compared before and after.

    bun run scorecard -- --capture <dir> --run <dir> --mesh <file> --crop <crop.json> [--masks <dir>] [--parts <parts.json>]
                         [--other-run <dir>] [--web <dir>] [--out <scorecard.json>]
    bun run scorecard -- --self-test        (synthetic scene, reads no file)

  --capture    the unpacked recording: poses.json with samples[].file and .camera {fx, fy, cx, cy, width, height}
  --run        a rebuild: poses.json with samples[].file and .transform (16 numbers, column-major camera → world, camera looks along -Z)
  --mesh       the rebuild's dense mesh in the run's frame: what open3d reads (.glb, .ply, .obj), or <name>-pts.npy with <name>-tri.npy beside it
  --crop       {"transform": {"R", "t"}} from the run's frame to the bike frame (R carries the scale) and, optionally,
               "remove": [{"min", "max"}] boxes in the bike frame whose triangles are ignored (the stand)
  --masks      cut-outs named <photo stem>.png, white = bike; without them the outline and shape checks are skipped
  --parts      {"<part>": {"min": [x, y, z], "max": [x, y, z]}} in the bike frame (see parts.example.json); without it the per-part rows are skipped
  --other-run  a second rebuild of the same photos, aligned to --run through the camera centres they share
  --web        the web step's work dir (summary.json or report.json, low.glb)

Prints Markdown tables grouped by stage; --out writes the same numbers as JSON. Everything is measured in the bike frame, in meters.
Needs requirements.txt; SCORECARD_PYTHON=<python> runs it with an interpreter other than python3.

What the numbers lean on:
  - The mesh stands in for the bike. A part is the mesh's vertices inside its box, so stage 1 counts move by a few photos when the mesh
    changes (a part next to a wheel includes the spoke stubs RealityKit leaves there). Compare stage 1 between builds of one recording
    with that in mind.
  - Both runs' cameras are scored against --run's mesh, which favours --run.
  - A GLB that tools/usdz-to-glb.py makes from the run's model.usdz is in the run's frame: it gave the same numbers as a raw vertex dump.
"""

import argparse
import json
import os
import sys

try:
    import cv2
    import numpy as np
    import open3d as o3d
except ImportError as e:
    sys.exit(f"{e}. Install tools/scorecard/requirements.txt, or set SCORECARD_PYTHON to a Python that has it.")

MOVED = 0.005  # m: a camera that lands further than this from its place in the other run has moved
CLOSE = 0.6  # m: a photo is close when the bike it sees is nearer than this (median over the mesh pixels)


def cameras(samples, intr, R, t):
    """Per posed photo: centre, right/up/back axes and intrinsics in the bike frame."""
    Q = R / np.cbrt(np.linalg.det(R))
    cams = {}
    for s in samples:
        if s["file"] in intr:
            m = np.array(s["transform"], float).reshape(4, 4).T
            cams[s["file"]] = {"c": R @ m[:3, 3] + t, "right": Q @ m[:3, 0], "up": Q @ m[:3, 1], "back": Q @ m[:3, 2], "K": intr[s["file"]]}
    return cams


def project(cam, X):
    """Bike-frame points → pixel (u, v) and depth along the view axis."""
    d, K = X - cam["c"], cam["K"]
    depth = -(d @ cam["back"])
    with np.errstate(divide="ignore", invalid="ignore"):
        return K["cx"] + K["fx"] * (d @ cam["right"]) / depth, K["cy"] - K["fy"] * (d @ cam["up"]) / depth, depth


def raycaster(P, F):
    scene = o3d.t.geometry.RaycastingScene()
    scene.add_triangles(o3d.core.Tensor(P.astype(np.float32)), o3d.core.Tensor(F.astype(np.uint32)))
    return scene


def cast(scene, origin, dirs):
    """Distance to the mesh along each unit direction from one origin (inf where the ray misses)."""
    rays = np.concatenate([np.broadcast_to(origin, dirs.shape), dirs], -1).astype(np.float32)
    return scene.cast_rays(o3d.core.Tensor(rays.reshape(-1, 6)))["t_hit"].numpy().reshape(dirs.shape[:-1])


def size(cam, f):
    return round(cam["K"]["width"] * f), round(cam["K"]["height"] * f)


def draw(scene, cam, f, x0, y0, x1, y1):
    """Distance to the mesh for the pixels [x0, x1) × [y0, y1) of the photo shrunk by f."""
    K = cam["K"]
    xs, ys = np.meshgrid(np.arange(x0, x1), np.arange(y0, y1))
    dx, dy = ((xs + 0.5) / f - 0.5 - K["cx"]) / K["fx"], -((ys + 0.5) / f - 0.5 - K["cy"]) / K["fy"]
    d = dx[..., None] * cam["right"] + dy[..., None] * cam["up"] - cam["back"]
    return cast(scene, cam["c"], d / np.linalg.norm(d, axis=-1, keepdims=True))


def load_mesh(path):
    if path.endswith("-pts.npy"):
        return np.load(path).astype(np.float64), np.load(path[: -len("-pts.npy")] + "-tri.npy")
    mesh = o3d.io.read_triangle_mesh(path)
    if not len(mesh.triangles):
        sys.exit(f"no triangles read from {path}")
    return np.asarray(mesh.vertices), np.asarray(mesh.triangles)


def percentiles(a, q, digits):
    return [round(float(x), digits) for x in np.percentile(a, q)]


def median(a):
    a = np.asarray(a, float)
    a = a[np.isfinite(a)]
    return float(np.median(a)) if len(a) else None


def coverage(P, F, scene, cams, parts):
    """Stage 1, per part. A photo counts for a part when at least a quarter of the part is in the frame and not hidden."""
    used = P[np.unique(F)]
    out = {}
    for name, (lo, hi) in parts.items():
        # Every mesh vertex in the box stands for the part: a sample of 1500 moved the counts by up to 6 photos from one draw to the next.
        # Counted once each, because a GLB repeats the vertices on its UV seams.
        X = np.unique(used[np.all((used >= lo) & (used <= hi), 1)], axis=0)
        cen = X.mean(0) if len(X) else None
        rows = []
        for cam in cams.values() if len(X) else ():
            u, v, depth = project(cam, X)
            K = cam["K"]
            inside = (depth > 0.05) & (u > 0) & (u < K["width"]) & (v > 0) & (v < K["height"])
            if inside.mean() < 0.25:
                continue
            d = X[inside] - cam["c"]
            dist = np.linalg.norm(d, axis=1)
            if (cast(scene, cam["c"], d / dist[:, None]) > dist - 0.004).sum() < 0.25 * len(X):
                continue
            w = cam["c"] - cen
            r = np.linalg.norm(w)
            rows.append((r, r / K["fx"] * 1000, w[1] / r))
        out[name] = {"photos": len(rows)}
        if rows:
            dist, mm, rise = np.array(rows).T
            out[name].update(
                distance=percentiles(dist, [10, 50, 90], 3),
                mmPerPixel=percentiles(mm, [10, 50], 3),
                under045=int((dist < 0.45).sum()),
                under06=int((dist < 0.6).sum()),
                fromBelow=int((rise < np.sin(np.radians(-5))).sum()),  # the camera sits more than 5° under the part
            )
    return out


def outline(scene, cam, mask, f=0.125):
    """Overlap (IoU) of a photo's cut-out with the mesh drawn from its camera, and how far the bike it sees is."""
    W, H = size(cam, f)
    t = draw(scene, cam, f, 0, 0, W, H)
    hit = np.isfinite(t)
    dist = float(np.median(t[hit])) if hit.any() else np.nan
    if mask is None:
        return np.nan, dist
    m = cv2.resize(mask, (W, H), interpolation=cv2.INTER_AREA) > 128
    return (hit & m).sum() / max((hit | m).sum(), 1), dist


def umeyama(X, Y):
    """Y ≈ s·Q·X + t."""
    mx, my = X.mean(0), Y.mean(0)
    U, S, Vt = np.linalg.svd((Y - my).T @ (X - mx) / len(X))
    D = np.diag([1, 1, np.sign(np.linalg.det(U @ Vt))])
    Q = U @ D @ Vt
    s = np.trace(np.diag(S) @ D) / ((X - mx) ** 2).sum(1).mean()
    return s, Q, my - s * Q @ mx


def align(X, Y):
    """Similarity (R with scale, t) from one run's camera centres to the other's."""
    # A few cameras one run placed badly would drag a plain fit: refit on the inliers until they settle.
    # shortcut: a quarter of the cameras moving together still drags it (3 of 12 did in a test), switch to RANSAC if two runs disagree that much.
    inl = np.ones(len(X), bool)
    for _ in range(10):
        s, Q, t = umeyama(X[inl], Y[inl])
        res = np.linalg.norm(s * X @ Q.T + t - Y, axis=1)
        new = res < max(3 * np.median(res[inl]), MOVED)
        if (new == inl).all():
            break
        inl = new
    return s * Q, t


def camera_check(scene, cams, mask, photos, other, intr):
    """Stage 2b. A photo whose camera is off overlaps its cut-out less than its neighbours do."""
    files = list(cams)
    theirs = {}
    if other:
        centre = {s["file"]: np.array(s["transform"], float).reshape(4, 4).T[:3, 3] for s in other}
        shared = [f for f in files if f in centre]
        theirs = cameras(other, intr, *align(np.array([centre[f] for f in shared]), np.array([cams[f]["c"] for f in shared])))
    iou, dist, iou2 = [], [], []
    for file in files:
        m = mask(file)
        a = outline(scene, cams[file], m)
        iou.append(a[0])
        dist.append(a[1])
        iou2.append(outline(scene, theirs[file], m)[0] if file in theirs else np.nan)
    iou, dist, iou2 = np.array(iou), np.array(dist), np.array(iou2)
    close = dist < CLOSE
    out = {
        "photos": photos,
        "posed": len(cams),
        "overlapFar": {"photos": int((~close).sum()), "median": median(iou[~close])},
        "overlapClose": {"photos": int(close.sum()), "median": median(iou[close])},
    }
    if other:
        both = np.array([f in theirs for f in files])
        mm = np.array([np.linalg.norm(cams[f]["c"] - theirs[f]["c"]) * 1000 if f in theirs else np.nan for f in files])
        moved = both & (mm > MOVED * 1000)

        def group(sel):
            return {"photos": int(sel.sum()), "run": median(iou[sel]), "otherRun": median(iou2[sel])}

        out["otherRun"] = {
            "shared": int(both.sum()),
            "moved": int(moved.sum()),
            "movedMedianMm": median(mm[moved]),
            "movedMaxMm": float(mm[moved].max()) if moved.any() else None,
            "steadyMedianMm": median(mm[both & ~moved]),
            "overlapMoved": group(moved),
            "groups": {
                "Far, camera steady": group(both & ~close & ~moved),
                "Far, camera moved": group(~close & moved),
                "Close, camera steady": group(both & close & ~moved),
                "Close, camera moved": group(close & moved),
            },
        }
    return out


def shape(scene, cams, mask, parts, f=0.25):
    """Stage 2c, per part: the mesh's silhouette against the cut-outs, from the photos' own cameras.

    filled = the mesh covers pixels the cut-out calls background (membranes, blobs, fused gaps); missing = the cut-out says bike and
    the mesh has nothing there (thin parts lost). Both are a share of the part's pixels (cut-out plus filled)."""
    out = {}
    for name, (lo, hi) in parts.items():
        corners = np.array([[x, y, z] for x in (lo[0], hi[0]) for y in (lo[1], hi[1]) for z in (lo[2], hi[2])])
        cen = corners.mean(0)
        # photos that look at the part from within 1.3 m, about 40 of them spread over the recording
        cand = [k for k, c in cams.items() if np.linalg.norm(cen - c["c"]) < 1.3 and -c["back"] @ (cen - c["c"]) / np.linalg.norm(cen - c["c"]) > 0.85]
        tot, used = np.zeros(4), 0
        for file in cand[:: max(1, len(cand) // 40)]:
            cam = cams[file]
            u, v, depth = project(cam, corners)
            W, H = size(cam, f)
            if (depth < 0.1).any():
                continue
            x0, x1, y0, y1 = int(max(u.min() * f, 0)), int(min(u.max() * f, W)), int(max(v.min() * f, 0)), int(min(v.max() * f, H))
            if x1 - x0 < 20 or y1 - y0 < 20:
                continue
            m = mask(file)
            if m is None:
                continue
            m = cv2.resize(m, (W, H), interpolation=cv2.INTER_AREA)[y0:y1, x0:x1]
            hit = np.isfinite(draw(scene, cam, f, x0, y0, x1, y1))
            fg, bg = m > 160, m < 96  # the cut-out's soft edge counts for neither
            tot += [(hit & bg).sum(), (~hit & fg).sum(), (hit & fg).sum(), fg.sum() + (hit & bg).sum()]
            used += 1
        out[name] = {"photos": used, **({"filled": tot[0] / tot[3], "missing": tot[1] / tot[3], "iou": tot[2] / tot[3]} if tot[3] else {})}
    return out


def web_model(folder):
    """Stage 3, from the web step's work dir."""
    out = {}
    for name in ("summary.json", "report.json"):  # summary.json counts the final file (spokes added); report.json is Blender's own
        if os.path.exists(os.path.join(folder, name)):
            report = json.load(open(os.path.join(folder, name)))
            out = {k: report[key] for k, key in (("triangles", "trianglesOut"), ("atlasUsed", "atlasUsed")) if key in report}
            break
    low = os.path.join(folder, "low.glb")
    if os.path.exists(low):
        P, F = load_mesh(low)
        out.setdefault("triangles", len(F))
        out["medianEdgeMm"] = float(np.median(np.linalg.norm(P[F] - P[np.roll(F, 1, axis=1)], axis=2))) * 1000
    return out


def scorecard(photos, intr, samples, P, F, crop, mask=None, parts=None, other=None):
    """The numbers of stages 1 to 2c. mask(file) returns a photo's cut-out (uint8, white = bike) or None."""
    R, t = np.array(crop["transform"]["R"], float), np.array(crop["transform"]["t"], float)
    P = P @ R.T + t
    cen = P[F].mean(1)
    keep = np.ones(len(F), bool)
    for b in crop.get("remove") or ():
        keep &= ~np.all((cen >= b["min"]) & (cen <= b["max"]), 1)
    F = F[keep]
    scene = raycaster(P, F)
    cams = cameras(samples, intr, R, t)
    parts = {k: (np.array(b["min"], float), np.array(b["max"], float)) for k, b in (parts or {}).items()}
    res = {"stage1": {"photos": photos, "cameraHeight": percentiles([c["c"][1] for c in cams.values()], [10, 50, 90], 3)}}
    if parts:
        res["stage1"]["parts"] = coverage(P, F, scene, cams, parts)
    res["stage2b"] = camera_check(scene, cams, mask or (lambda file: None), photos, other, intr)
    if mask and parts:
        res["stage2c"] = shape(scene, cams, mask, parts)
    return res


def table(head, rows):
    return "\n".join("| " + " | ".join(str(c) for c in r) + " |" for r in [head, ["---"] * len(head), *rows]) + "\n"


def markdown(res, masks):
    def num(x, digits=2, unit=""):
        return "n/a" if x is None else f"{x:.{digits}f}{unit}"

    def trio(a):
        return " / ".join(f"{x:.2f}" for x in a)

    rec, cam = res["stage1"], res["stage2b"]
    out = ["## Stage 1 Record\n"]
    out.append(table(["Check", "Value"], [["Photos", rec["photos"]], ["Camera height, 10th / 50th / 90th percentile (m)", trio(rec["cameraHeight"])]]))
    if "parts" in rec:
        head = ["Part", "Photos that see it", "Distance, 10th / 50th / 90th percentile (m)", "mm per pixel, best 10% / median"]
        rows = []
        for k, p in rec["parts"].items():
            seen = [trio(p["distance"]), trio(p["mmPerPixel"]), p["under045"], p["under06"], p["fromBelow"]] if p["photos"] else ["n/a"] * 5
            rows.append([k, p["photos"], *seen])
        out.append(table([*head, "Under 0.45 m", "Under 0.6 m", "From below"], rows))
        out.append("A photo sees a part when at least a quarter of it is in the frame and not hidden.\n")
    else:
        out.append("Per-part rows skipped: no --parts.\n")

    out.append("## Stage 2b Cameras\n")
    far, near, other = cam["overlapFar"], cam["overlapClose"], cam.get("otherRun")
    rows = [["Cameras posed", f"{cam['posed']} of {cam['photos']} photos"]]
    if masks:
        rows.append([f"Outline overlap, far photos (visible bike over {CLOSE} m away)", f"{num(far['median'])} (median of {far['photos']})"])
        rows.append(["Outline overlap, close photos", f"{num(near['median'])} (median of {near['photos']})"])
    else:
        rows.append([f"Photos with the visible bike over / under {CLOSE} m away", f"{far['photos']} / {near['photos']}"])
    if other:
        moved = other["overlapMoved"]
        rows.append([f"Cameras moved over {MOVED * 1000:.0f} mm in the other run", f"{other['moved']} of {other['shared']}"])
        rows.append(["Movement of the moved cameras", f"median {num(other['movedMedianMm'], 0, ' mm')}, largest {num(other['movedMaxMm'], 0, ' mm')}"])
        if masks:
            rows.append(["Outline overlap of the moved cameras", f"{num(moved['run'])} with --run, {num(moved['otherRun'])} with --other-run"])
    out.append(table(["Check", "Value"], rows))
    if other and masks:
        rows = [[k, g["photos"], num(g["run"]), num(g["otherRun"])] for k, g in other["groups"].items()]
        out.append(table(["Photos", "Count", "Outline overlap, --run", "Outline overlap, --other-run"], rows))
    if not masks:
        out.append("Outline overlap skipped: no --masks.\n")

    out.append("## Stage 2c Shape\n")
    if "stage2c" in res:
        rows = []
        for k, s in res["stage2c"].items():
            scores = [f"{s['filled'] * 100:.1f}%", f"{s['missing'] * 100:.1f}%", f"{s['iou']:.2f}"] if "iou" in s else ["n/a"] * 3
            rows.append([k, s["photos"], *scores])
        out.append(table(["Part", "Photos compared", "Filled", "Missing", "Overlap (IoU)"], rows))
        out.append("Filled: the mesh covers what the cut-out calls background. Missing: the cut-out says bike and the mesh has nothing there.\n")
    else:
        out.append("Skipped: needs --masks and --parts.\n")

    if "stage3" in res:
        web = res["stage3"]
        rows = [["Triangles", f"{web['triangles']:,}"]] if "triangles" in web else []
        rows += [["Median edge of low.glb", f"{web['medianEdgeMm']:.1f} mm"]] if "medianEdgeMm" in web else []
        rows += [["Atlas used", f"{web['atlasUsed'] * 100:.1f}%"]] if "atlasUsed" in web else []
        out += ["## Stage 3 Web model\n", table(["Check", "Value"], rows) if rows else "Nothing found: no summary.json, report.json or low.glb.\n"]
    return "\n".join(out)


def self_test():
    """A plate with a badge on its +z face and a knob floating above it; 16 photos on two rings 1 m away and 4 from 0.4 m in front of the badge."""
    geo = o3d.geometry.TriangleMesh
    mesh = geo.create_box(0.4, 0.3, 0.02).translate([-0.2, 0.4, -0.01])
    mesh += geo.create_sphere(0.04, 16).translate([0, 0.55, 0.05])  # badge: hidden from behind the plate
    mesh += geo.create_sphere(0.05, 16).translate([0, 0.9, 0])  # knob: in every ring photo's outline
    P, F = np.asarray(mesh.vertices), np.asarray(mesh.triangles)
    parts = {"badge": {"min": [-0.05, 0.5, 0.02], "max": [0.05, 0.6, 0.1]}, "knob": {"min": [-0.08, 0.82, -0.08], "max": [0.08, 0.98, 0.08]}}
    K = {"fx": 1000.0, "fy": 1000.0, "cx": 640.0, "cy": 480.0, "width": 1280, "height": 960}
    centre, badge = np.array([0, 0.55, 0]), np.array([0, 0.55, 0.05])
    views = [(np.array([np.cos(a), y, np.sin(a)]), centre) for y in (0.55, 0.75) for a in np.radians(22.5 + 45 * np.arange(8))]
    views += [(badge + [dx, dy, 0.4], badge + [dx, dy, 0]) for dx, dy in ((-0.05, 0), (0.05, 0), (0, -0.03), (0, 0.03))]
    files = [f"photo_{i:02d}.jpg" for i in range(len(views))]
    intr = {f: K for f in files}

    def axes(c, target):
        back = (c - target) / np.linalg.norm(c - target)
        right = np.cross([0, 1, 0], back)
        right /= np.linalg.norm(right)
        return right, np.cross(back, right), back

    def run(R, t, shift=()):
        """poses.json samples in the frame that (R, t) maps to the bike frame; the photos in `shift` stand 3 cm to the side."""
        Q, out = R / np.cbrt(np.linalg.det(R)), []
        for i, (c, target) in enumerate(views):
            m = np.eye(4)
            m[:3, :3] = Q.T @ np.stack(axes(c, target), 1)
            m[:3, 3] = np.linalg.solve(R, c + [0.03 * (i in shift), 0, 0] - t)
            out.append({"file": files[i], "transform": m.T.ravel().tolist()})
        return out

    def turn(axis, deg, scale):
        return scale * cv2.Rodrigues(np.array(axis, float) / np.linalg.norm(axis) * np.radians(deg))[0]

    R, t = turn([1, 2, 3], 40, 0.8), np.array([0.3, -0.2, 0.1])
    crop = {"transform": {"R": R.tolist(), "t": t.tolist()}}
    samples, other = run(R, t), run(turn([3, 1, -2], 70, 1.7), np.array([1.0, 2.0, 3.0]), shift=(16, 17, 18))
    truth = [dict(zip(("right", "up", "back"), axes(c, target)), c=c, K=K) for c, target in views]
    for cam, true in zip(cameras(samples, intr, R, t).values(), truth):
        assert all(np.allclose(cam[k], true[k], atol=1e-9) for k in ("c", "right", "up", "back")), "poses → bike frame"
    full = raycaster(P, F)
    cutout = {f: (np.isfinite(draw(full, cam, 1, 0, 0, 1280, 960)) * 255).astype(np.uint8) for f, cam in zip(files, truth)}
    in_run = np.linalg.solve(R, (P - t).T).T  # the mesh as the rebuild would write it

    res = scorecard(len(files), intr, samples, in_run, F, crop, cutout.get, parts, other)
    rec, cam, shp = res["stage1"], res["stage2b"], res["stage2c"]
    assert rec["photos"] == 20 and abs(rec["cameraHeight"][1] - 0.55) < 1e-6, rec
    seen = rec["parts"]
    assert (seen["badge"]["photos"], seen["badge"]["under045"], seen["badge"]["under06"]) == (12, 4, 4), seen  # 8 ring photos in front of the plate + 4 close
    assert (seen["knob"]["photos"], seen["knob"]["under045"], seen["knob"]["fromBelow"]) == (16, 0, 16), seen  # the close photos frame it out
    assert cam["posed"] == 20 and cam["overlapFar"]["photos"] == 16 and cam["overlapClose"]["photos"] == 4, cam
    assert cam["overlapFar"]["median"] > 0.9 and cam["overlapClose"]["median"] > 0.9, cam
    moved = cam["otherRun"]
    assert moved["shared"] == 20 and moved["moved"] == 3 and abs(moved["movedMedianMm"] - 30) < 0.5 and moved["steadyMedianMm"] < 0.01, moved
    assert moved["groups"]["Close, camera moved"]["photos"] == 3 and moved["overlapMoved"]["otherRun"] < moved["overlapMoved"]["run"] - 0.05, moved
    assert shp["knob"]["iou"] > 0.8 and shp["knob"]["missing"] < 0.1 and shp["knob"]["filled"] < 0.1, shp

    crop["remove"] = [parts["knob"]]
    gone = scorecard(len(files), intr, samples, in_run, F, crop, cutout.get, parts)
    assert gone["stage2c"]["knob"]["missing"] > 0.9 and gone["stage2c"]["knob"]["iou"] < 0.1, gone["stage2c"]
    assert gone["stage1"]["parts"]["knob"]["photos"] == 0 and abs(gone["stage2c"]["badge"]["iou"] - shp["badge"]["iou"]) < 1e-9, gone
    for r in (res, gone, scorecard(len(files), intr, samples, in_run, F, crop)):
        json.dumps(r)
        markdown(r, "stage2c" in r)
    print(f"self-test ok: 20 photos, 3 shifted cameras found at {moved['movedMedianMm']:.1f} mm (overlap {moved['overlapMoved']['run']:.2f} → "
          f"{moved['overlapMoved']['otherRun']:.2f}), knob overlap {shp['knob']['iou']:.2f}, removed knob {gone['stage2c']['knob']['missing'] * 100:.0f}% missing")


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0], epilog="Details: the header of this file.")
    for flag in ("capture", "run", "mesh", "crop", "masks", "parts", "other-run", "web", "out"):
        ap.add_argument("--" + flag)
    ap.add_argument("--self-test", action="store_true")
    a = ap.parse_args()
    if a.self_test:
        return self_test()
    if not (a.capture and a.run and a.mesh and a.crop):
        ap.error("--capture, --run, --mesh and --crop are required")

    def poses(folder):
        return json.load(open(os.path.join(folder, "poses.json")))["samples"]

    def mask(file):
        return cv2.imread(os.path.join(a.masks, os.path.splitext(file)[0] + ".png"), cv2.IMREAD_GRAYSCALE)

    capture = poses(a.capture)
    intr = {s["file"]: s["camera"] for s in capture if "camera" in s}
    res = scorecard(len(capture), intr, poses(a.run), *load_mesh(a.mesh), json.load(open(a.crop)), mask if a.masks else None,
                    json.load(open(a.parts)) if a.parts else None, poses(a.other_run) if a.other_run else None)
    if a.web:
        res["stage3"] = web_model(a.web)
    print(markdown(res, bool(a.masks)))
    if a.out:
        with open(a.out, "w") as f:
            json.dump(json.loads(json.dumps(res), parse_float=lambda x: round(float(x), 4)), f, indent=1)  # 4 decimals: a diff shows changes, not float noise


if __name__ == "__main__":
    main()
