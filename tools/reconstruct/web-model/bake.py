"""Dense capture mesh → web mesh with baked maps. Run by tools/reconstruct/web-model.mjs:

    blender --background --factory-startup --python bake.py -- job.json
    blender --background --factory-startup --python bake.py -- --self-test

job.json (written by web-model.mjs; positions in meters, frames Y-up like the input file and glTF):
  in, out (GLB: low mesh + UVs, no textures), workDir (color.png, normal.png, ao.png, report.json)
  transform {R 3x3 (may carry a uniform scale), t} input frame → bike frame (x forward, y up, z drive side)
  box {min, max} in the bike frame, ground (drop faces entirely below this height), hollow [{hub, axis, inner, outer, half
  | flanges, flangeRadius, rim}] (spoke zones to empty where web-model.mjs adds spokes), tyres [{hub, axis, rim}] (wheels
  whose hidden underside is rebuilt: tyre_repair), keepNear {points .f32,
  distance}, minComponent (fraction of the largest connected part kept), groundCleanup {cell, band, slope, rise,
  up} (ground that isn't level: ground_faces), triangles, colorSize, normalSize, aoSize, aoDistance, aoSamples,
  cage, rayDistance, margin
"""

import json
import math
import sys
import time

import bmesh  # type: ignore[import-not-found]
import bpy  # type: ignore[import-not-found]
import numpy as np

T0 = time.time()


def log(*args):
    print("[web-model %5.1fs]" % (time.time() - T0), *args, flush=True)


def to_file(co):
    """Blender Z-up → the input's Y-up frame (what the USD and glTF importers converted from)."""
    return np.stack([co[:, 0], co[:, 2], -co[:, 1]], axis=1)


def to_blender(p):
    return np.stack([p[:, 0], -p[:, 2], p[:, 1]], axis=1)


def components(nv, tri):
    """Connected-component label per vertex over the given triangles (min-label hooking + pointer jumping)."""
    lab = np.arange(nv)
    while True:
        old = lab.copy()
        corner = lab[tri]
        low = corner.min(axis=1)
        for k in range(3):
            np.minimum.at(lab, corner[:, k], low)
        while True:
            nxt = lab[lab]
            if np.array_equal(nxt, lab):
                break
            lab = nxt
        if np.array_equal(lab, old):
            return lab


def face_normals(pts, tri):
    """Unit normal (zero for a degenerate triangle) and centroid per triangle."""
    a, b, c = (pts[tri[:, k]] for k in range(3))
    n = np.cross(b - a, c - a)
    length = np.linalg.norm(n, axis=1, keepdims=True)
    return np.divide(n, length, out=np.zeros_like(n), where=length > 0), (a + b + c) / 3


def floor_heights(cen, upward, cell, slope):
    """The local floor height under each centroid, or None when nothing faces up. Per cell of an XZ grid the lowest
    upward-facing triangle is a floor sample; the floor is the lower envelope of the samples rising at most `slope`
    (m per m) away from each, so a cell whose lowest upward face is part of the bike (the rim bed over a tyre's
    contact patch, a chainstay over ground the box already cut) takes its neighbours' floor instead of its own."""
    ij = np.floor(cen[:, [0, 2]] / cell).astype(np.int64)
    ij -= ij.min(axis=0)
    shape = tuple(ij.max(axis=0) + 1)
    floor = np.full(shape, np.inf)
    np.minimum.at(floor, (ij[upward, 0], ij[upward, 1]), cen[upward, 1])
    if not np.isfinite(floor).any():
        return None
    # Chamfer passes until nothing changes: an octagonal cone, within 8% of a round one.
    steps = [(di, dj, slope * cell * math.hypot(di, dj)) for di in (-1, 0, 1) for dj in (-1, 0, 1) if di or dj]
    while True:
        nxt = floor.copy()
        for di, dj, rise in steps:
            dst = nxt[max(0, di) : shape[0] + min(0, di), max(0, dj) : shape[1] + min(0, dj)]
            np.minimum(dst, floor[max(0, -di) : shape[0] - max(0, di), max(0, -dj) : shape[1] - max(0, dj)] + rise, out=dst)
        if np.array_equal(nxt, floor):
            return floor[ij[:, 0], ij[:, 1]]
        floor = nxt


def ground_faces(pts, tri, opts):
    """Ground that isn't level, for groundCleanup: (upward-facing triangles within `band` of the local floor, every
    triangle's height above that floor). Tyres stay: their bottoms face down or sideways."""
    n, cen = face_normals(pts, tri)
    upward = n[:, 1] > opts["up"]
    floor = floor_heights(cen, upward, opts["cell"], opts["slope"])
    if floor is None:
        return np.zeros(len(tri), dtype=bool), np.full(len(tri), np.inf)
    height = cen[:, 1] - floor
    return upward & (height < opts["band"]), height


def wheel_frame(wheel):
    """A wheel's hub, unit axle, and unit forward and up across it (for a level axle)."""
    axis = np.asarray(wheel["axis"], float) / np.linalg.norm(wheel["axis"])
    fwd = np.cross([0.0, 1.0, 0.0], axis)
    fwd /= np.linalg.norm(fwd)
    return np.asarray(wheel["hub"], float), axis, fwd, np.cross(axis, fwd)


def wheel_coords(p, wheel):
    """Points about a wheel's axle (`hub`, `axis`): distance from it, offset along it, and angle around it in degrees
    (0 forward, -90 straight down)."""
    hub, axis, fwd, up = wheel_frame(wheel)
    d = p - hub
    return np.hypot(d @ fwd, d @ up), d @ axis, np.degrees(np.arctan2(d @ up, d @ fwd))


def spin(p, wheel, degrees):
    """Points turned about a wheel's axle, towards larger wheel_coords angles."""
    hub, axis, _, _ = wheel_frame(wheel)
    d = p - hub
    t = math.radians(degrees)
    return hub + d * math.cos(t) + np.cross(axis, d) * math.sin(t) + np.outer(d @ axis, axis) * (1 - math.cos(t))


SECTORS = 36  # 10° each: thousands of dense triangles of tyre per sector


def tyre_sections(pts, tri, keep, wheel):
    """A wheel's tyre and rim by 10° sector: (surface area over the median sector's, outer edge of the tread minus the
    median sector's in m, the kept faces of the tyre and rim, their angles), or None when under half the sectors hold a
    tread. The tyre and rim start 2 cm inside `rim` (where the spokes end) and end 3 cm outside the tread and 6 mm beside
    the median sector's sidewalls: stays and a chain pass outside that, a fork crown or a bridge over the tread don't."""
    faces = np.flatnonzero(keep)
    corner = pts[tri[faces]]
    radius, along, angle = wheel_coords(corner.mean(axis=1), wheel)
    near = (radius > wheel["rim"] - 0.02) & (radius < wheel["rim"] + 0.12) & (np.abs(along) < 0.05)
    faces, corner, radius, along, angle = faces[near], corner[near], radius[near], np.abs(along[near]), angle[near]
    sector = np.floor((angle + 180) / (360 / SECTORS)).astype(int) % SECTORS
    top = lambda values, where: np.array([np.percentile(values[where & (sector == k)], 99) if np.any(where & (sector == k)) else np.nan for k in range(SECTORS)])
    tread = (along < 0.02) & (radius > wheel["rim"])
    edge = top(radius, tread)
    if np.isnan(edge).sum() > SECTORS / 2:
        return None
    outer = np.nanmedian(edge)
    edge = top(radius, tread & (radius < outer + 0.03))
    tyre = (radius < outer + 0.03) & (along < np.nanmedian(top(along, (radius > wheel["rim"] + 0.015) & (radius < outer))) + 0.006)
    area = np.linalg.norm(np.cross(corner[:, 1] - corner[:, 0], corner[:, 2] - corner[:, 0]), axis=1) / 2
    share = np.bincount(sector[tyre], area[tyre], SECTORS)
    return share / np.median(share), edge - outer, faces[tyre], angle[tyre]


def tyre_repair(pts, tri, keep, wheel, area=0.07, edge=0.003, low=60, lap=0.3):
    """A tyre is a solid of revolution about its axle, so an arc of it can stand in for any other. Where the ground hid
    the underside (sectors within `low` degrees of straight down with `area` less surface than the median sector, or a
    tread ending `edge` m short of it), the arc, one sector wider each side, is rebuilt from the cleanest arc of the same
    length: {drop: faces to remove, copy: faces to duplicate, turn: degrees to spin the copies by, …}, or None when
    nothing is missing or no arc is clean (a fork crown or a mudguard over the tread counts as not clean).
    Copies reach `lap` degrees past each end, so the triangle-sized zigzag of the two cuts leaves no gaps."""
    step = 360 / SECTORS
    mid = -180 + step * (np.arange(SECTORS) + 0.5)
    given = wheel_frame(wheel)
    for again in (True, False):
        sections = tyre_sections(pts, tri, keep, wheel)
        if sections is None:
            return None
        share, off_edge, faces, angle = sections
        clean = (np.abs(share - 1) <= area) & (np.abs(off_edge) < edge)
        if again and clean.sum() >= SECTORS / 4:
            # The tyre's own axle, from its clean sectors: crop.json's comes from the spoke ends, and half a degree off
            # puts a copied arc 4 mm beside the tyre it joins.
            radius, along, _ = wheel_coords(pts[tri[faces]].mean(axis=1), wheel)
            sector = np.floor((angle + 180) / step).astype(int) % SECTORS
            side = np.array([np.percentile(along[sector == k], (2, 98)).mean() if clean[k] else 0 for k in range(SECTORS)])  # between the sidewalls
            wave = np.stack([np.ones(SECTORS), np.cos(np.radians(mid)), np.sin(np.radians(mid))], axis=1)[clean]
            (_, tilt_f, tilt_u), (_, off_f, off_u) = (np.linalg.lstsq(wave, v[clean], rcond=None)[0] for v in (side, off_edge))
            hub, axis, fwd, up = wheel_frame(wheel)
            wheel = {**wheel, "hub": (hub + off_f * fwd + off_u * up).tolist(), "axis": (axis - (tilt_f * fwd + tilt_u * up) / radius.mean()).tolist()}
    bad = np.flatnonzero((np.abs(mid + 90) < low) & ((share < 1 - area) | ~(off_edge > -edge)))
    if not len(bad):
        return None
    first, n = bad.min() - 1, bad.max() - bad.min() + 3
    arc = (first + np.arange(n)) % SECTORS
    donors = [(np.abs(share[w] - 1).sum(), s) for s in range(SECTORS) for w in [(s + np.arange(n)) % SECTORS] if clean[w].all() and not np.isin(w, arc).any()]
    if not donors:
        return None
    donor = min(donors)[1]
    start = lambda sector: -180 + step * sector
    return {
        "drop": faces[(angle - start(first)) % 360 < n * step],
        "copy": faces[(angle - start(donor) + lap) % 360 < n * step + 2 * lap],
        "turn": step * (first - donor),
        "wheel": wheel,
        "summary": {"from": start(first), "to": start(first) + n * step, "donor": start(donor), "leastArea": round(float(share[bad].min()), 3),
                    "shortBy": round(float(-np.nanmin(np.append(off_edge[bad], 0))), 4),
                    "axleTilt": round(math.degrees(math.acos(min(1.0, float(given[1] @ wheel_frame(wheel)[1])))), 2),
                    "hubShift": round(float(np.linalg.norm(given[0] - wheel_frame(wheel)[0])), 4)},
    }


def with_copies(pts, tri, keep, plans):
    """Points and triangles of the kept mesh with each tyre_repair plan's copies added (crop() makes the same change to
    the Blender mesh, where the copies keep their texture coordinates)."""
    pts, tris = [pts], [tri[keep]]
    for plan in plans:
        tris.append(sum(len(p) for p in pts) + np.arange(3 * len(plan["copy"])).reshape(-1, 3))
        pts.append(spin(pts[0][tri[plan["copy"]]].reshape(-1, 3), plan["wheel"], plan["turn"]))
    return np.concatenate(pts), np.concatenate(tris)


def thin(pts, tri, size=0.008):
    """Which triangles belong to a thin sheet or wire: in the `size` cube around them the area-weighted normals mostly
    cancel, because both faces of something thinner than the cube are in it (one face of a solid part adds up
    instead). Two grids half a cube apart, so a sheet lying on a cube wall of one still counts."""
    a, b, c = (pts[tri[:, k]] for k in range(3))
    normal = np.cross(b - a, c - a)
    out = np.zeros(len(tri), dtype=bool)
    for shift in (0.0, 0.5):
        _, cube = np.unique(np.floor((a + b + c) / 3 / size + shift).astype(np.int64), axis=0, return_inverse=True)
        cube = cube.ravel()
        total = np.stack([np.bincount(cube, normal[:, k]) for k in range(3)], axis=1)
        out |= (np.linalg.norm(total, axis=1) / np.maximum(np.bincount(cube, np.linalg.norm(normal, axis=1)), 1e-30))[cube] < 0.5
    return out


def face_mask(pts, tri, box=None, ground=None, near=None, min_component=0.0, remove=(), ground_cleanup=None, hollow=()):
    """Which triangles stay: every corner inside the box, outside every remove box (stands, racks) and every hollow
    (a wheel's spoke zone, `inner` to `outer` from the axle through `hub` along `axis`, where photogrammetry leaves broken
    spoke stubs and sheets: everything within `half` of the wheel plane, or with `flanges` the thin sheets between the two
    cones the spokes run on, from each flange at `flangeRadius` to the wheel plane at `rim`: a caliper is solid and stays), near the
    reference, not lying wholly below the ground, and part of a connected piece with at least min_component of the largest piece's triangles. With
    ground_cleanup, the floor's upward faces go too, and so does every piece that never rises `rise` above it."""
    keep_v = np.ones(len(pts), dtype=bool)
    if box:
        keep_v &= np.all((pts >= np.asarray(box["min"])) & (pts <= np.asarray(box["max"])), axis=1)
    for b in remove or ():
        keep_v &= ~np.all((pts >= np.asarray(b["min"])) & (pts <= np.asarray(b["max"])), axis=1)
    cones = np.zeros(len(pts), dtype=bool)
    for h in hollow or ():
        radius, along, _ = wheel_coords(pts, h)
        ring = (radius > h["inner"]) & (radius < h["outer"])
        if "flanges" in h:
            t = np.clip((h["rim"] - radius) / (h["rim"] - h["flangeRadius"]), 0, 1)
            cones |= ring & (along > min(h["flanges"]) * t) & (along < max(h["flanges"]) * t)
        else:
            keep_v &= ~(ring & (np.abs(along) < h["half"]))
    if near is not None:
        keep_v &= near
    keep = np.all(keep_v[tri], axis=1)
    if cones.any():
        keep &= ~(np.any(cones[tri], axis=1) & thin(pts, tri))
    if ground is not None:
        keep &= ~np.all(pts[tri][:, :, 1] < ground, axis=1)
    height = None
    if ground_cleanup and keep.any():
        idx = np.flatnonzero(keep)
        flat, h = ground_faces(pts, tri[idx], ground_cleanup)
        height = np.full(len(tri), np.inf)
        height[idx] = h
        keep[idx[flat]] = False
    if (min_component > 0 or height is not None) and keep.any():
        root = components(len(pts), tri[keep])[tri[keep][:, 0]]
        labels, inverse, counts = np.unique(root, return_inverse=True, return_counts=True)
        inverse = inverse.ravel()
        big = counts >= min_component * counts.max()
        if height is not None:
            top = np.full(len(labels), -np.inf)
            np.maximum.at(top, inverse, height[keep])
            big &= top >= ground_cleanup["rise"]
        keep[np.flatnonzero(keep)[~big[inverse]]] = False
    return keep


def self_test():
    # Two triangles sharing an edge + one far triangle + one tiny floater; a box and a ground cut.
    pts = np.array([[0, 0.5, 0], [1, 0.5, 0], [0, 1.5, 0], [1, 1.5, 0], [5, 1, 0], [6, 1, 0], [5, 2, 0], [0, -1, 0], [1, -1, 0], [0, -0.5, 0]], float)
    tri = np.array([[0, 1, 2], [1, 3, 2], [4, 5, 6], [7, 8, 9]])
    assert components(len(pts), tri)[[0, 1, 2, 3]].tolist() == [0, 0, 0, 0]
    assert len(set(components(len(pts), tri)[[0, 4, 7]].tolist())) == 3
    assert face_mask(pts, tri).tolist() == [True] * 4
    assert face_mask(pts, tri, box={"min": [-1, -2, -1], "max": [2, 3, 1]}).tolist() == [True, True, False, True]
    assert face_mask(pts, tri, ground=0.0).tolist() == [True, True, True, False]
    stand = {"min": [4, 0, -1], "max": [7, 3, 1]}
    assert face_mask(pts, tri, remove=[stand]).tolist() == [True, True, False, True]
    # Only triangles with a corner inside go: one corner of the shared edge's pair, not its neighbour.
    assert face_mask(pts, tri, remove=[{"min": [0.5, 1, -1], "max": [2, 2, 1]}]).tolist() == [True, False, True, True]
    # A wheel facing z, hub 0.2 m left of vertex 0: vertex 0 is in its spoke zone, every other vertex beyond `outer`.
    wheel = {"hub": [-0.2, 0.5, 0], "axis": [0, 0, 2], "inner": 0.1, "outer": 0.35, "half": 0.05}
    assert face_mask(pts, tri, hollow=[wheel]).tolist() == [False, True, True, True]
    assert face_mask(pts, tri, hollow=[dict(wheel, inner=0.25)]).all()  # nearer the hub than `inner`
    assert face_mask(pts, tri, hollow=[dict(wheel, axis=[1, 0, 0])]).all()  # 0.2 m off the wheel plane
    # Between the spoke cones instead of a slab: 16 mm either side of the wheel plane at vertex 0, so 20 mm off stays.
    cones = {"hub": [-0.2, 0.5, 0], "axis": [0, 0, 2], "inner": 0.1, "outer": 0.35, "flanges": [-0.03, 0.03], "flangeRadius": 0.025, "rim": 0.4}
    # Only thin things go there. Triangles 0 and 1 are one face; with their backs 2 mm behind they are a sheet.
    assert face_mask(pts, tri, hollow=[cones]).all() and not thin(pts, tri).any()
    sheet_pts, sheet = np.concatenate([pts, pts[:4] + [0, 0, 0.002]]), np.concatenate([tri, [[10, 12, 11], [11, 12, 13]]])
    assert thin(sheet_pts, sheet).tolist() == [True, True, False, False, True, True]
    assert face_mask(sheet_pts, sheet, hollow=[cones]).tolist() == [False, True, True, True, False, True]
    assert face_mask(sheet_pts, sheet, hollow=[dict(cones, hub=[-0.2, 0.5, 0.02])]).all()
    assert not face_mask(pts, tri, hollow=[dict(wheel, hub=[-0.2, 0.5, 0.02])])[0]
    assert face_mask(pts, tri, min_component=0.6).tolist() == [True, True, False, False]
    near = np.ones(len(pts), dtype=bool)
    near[3] = False
    assert face_mask(pts, tri, near=near).tolist() == [True, False, True, True]
    # A long strip converges (labels all reach the minimum).
    n = 2000
    strip = np.array([[i, i + 1, i + 2] for i in range(n - 2)])
    assert np.all(components(n, strip) == 0)
    ground_self_test()
    tyre_self_test()
    print("self-test ok")


def tyre_self_test():
    # A wheel facing z (torus: 0.3 m radius, 5 cm tube, 2° columns of triangles) and a fork crown over the tread at the top.
    big, tube, nu, nv = 0.3, 0.025, 180, 24
    th, ph = np.meshgrid(np.linspace(0, 2 * np.pi, nu, endpoint=False), np.linspace(0, 2 * np.pi, nv, endpoint=False), indexing="ij")
    ring = big + tube * np.cos(ph)
    pts = np.stack([(np.cos(th) * ring).ravel(), (0.4 + np.sin(th) * ring).ravel(), (tube * np.sin(ph)).ravel()], 1)
    tri = np.array(grid_triangles(nu, nv, True))
    wheel = {"hub": [0, 0.4, 0], "axis": [0, 0, 3], "rim": 0.28}
    assert np.allclose(wheel_coords(np.array([[0.1, 0.4, 0.02], [0, 0.1, -0.01]]), wheel), [[0.1, 0.3], [0.02, -0.01], [0, -90]])
    assert np.allclose(spin(np.array([[0.1, 0.4, 0.02]]), wheel, 90), [[0, 0.5, 0.02]])
    whole = np.ones(len(tri), dtype=bool)
    assert tyre_repair(pts, tri, whole, wheel) is None, "a whole tyre is left alone"
    assert tyre_sections(pts, tri, pts[tri].mean(axis=1)[:, 0] > 0.1, wheel) is None, "a third of a wheel is no tyre to measure"
    tri = np.concatenate([tri, [[len(pts), len(pts) + 1, len(pts) + 2]]])
    pts = np.concatenate([pts, [[-0.03, 0.7, 0.0], [0.03, 0.7, 0.0], [-0.001, 0.76, 0.0]]])
    assert tyre_repair(pts, tri, np.ones(len(tri), dtype=bool), wheel) is None, "a crown over the top is not damage"
    # The ground cut the bottom 12 mm away: the arc around straight down is rebuilt from an arc clear of the crown.
    keep = pts[tri].mean(axis=1)[:, 1] > 0.4 - big - tube + 0.012
    share, off_edge, _, _ = tyre_sections(pts, tri, keep, wheel)
    assert share.min() < 0.9 and off_edge.min() < -0.005
    plan = tyre_repair(pts, tri, keep, wheel)
    s = plan["summary"]
    assert s["from"] <= -110 and s["to"] >= -70 and s["to"] - s["from"] <= 80, s
    assert not (s["donor"] - 10 < 90 < s["donor"] + s["to"] - s["from"]), "the donor arc holds the crown"
    assert len(plan["copy"]) == nv * (s["to"] - s["from"]), "whole 2° columns of the torus, two triangles per quad"
    keep[plan["drop"]] = False
    pts2, tri2 = with_copies(pts, tri, keep, [plan])
    mended = np.ones(len(tri2), dtype=bool)
    share, off_edge, _, _ = tyre_sections(pts2, tri2, mended, wheel)
    crown = np.arange(SECTORS) == 27  # 90° to 100°
    assert np.all(np.abs(share[~crown] - 1) < 1e-6) and np.all(np.abs(off_edge) < 1e-3) and share[crown] > 1.07, (share, off_edge)
    assert tyre_repair(pts2, tri2, mended, wheel) is None, "nothing left to rebuild"


def grid_triangles(nu, nv, wrap, start=0):
    """Two triangles per quad of an nu × nv vertex grid (vertex u * nv + v), wrapping both ways if asked. Facing +y
    for a grid with u along +x and v along +z."""
    out = []
    for i in range(nu if wrap else nu - 1):
        for j in range(nv if wrap else nv - 1):
            a, b, c, d = (start + (i2 % nu) * nv + j2 % nv for i2, j2 in ((i, j), (i, j + 1), (i + 1, j), (i + 1, j + 1)))
            out += [(a, b, c), (b, d, c)]
    return out


def wheel_on_lawn():
    """Synthetic ground cleanup case: a wheel (torus, 0.3 m radius, 8 cm tube) sunk 1 cm into a bumpy lawn that slopes
    6% along x and 12% along z, with no lawn under the tyre (hidden there in a capture) and grass triangles fusing the
    tyre to it; a loose 2 cm tuft on the lawn and a separate part 0.5 m up. Returns points, triangles, part names."""
    lawn = lambda x, z: 0.06 * x + 0.12 * z + 0.01 * np.sin(9 * x) * np.cos(7 * z)
    xs, zs = np.linspace(-0.8, 0.8, 81), np.linspace(-0.4, 0.4, 41)
    gx, gz = np.meshgrid(xs, zs, indexing="ij")
    pts = [np.stack([gx.ravel(), lawn(gx, gz).ravel(), gz.ravel()], 1)]
    tri = np.array(grid_triangles(len(xs), len(zs), False))
    cen = pts[0][tri].mean(axis=1)
    tri = tri[~((np.abs(cen[:, 0]) < 0.12) & (np.abs(cen[:, 2]) < 0.04))]
    parts = ["lawn"] * len(tri)
    tris = [tri]
    big, tube, nu, nv = 0.3, 0.04, 180, 24
    th, ph = np.meshgrid(np.linspace(0, 2 * np.pi, nu, endpoint=False), np.linspace(0, 2 * np.pi, nv, endpoint=False), indexing="ij")
    ring = big + tube * np.cos(ph)
    cy = lawn(0, 0) - 0.01 + big + tube
    wheel = np.stack([(np.cos(th) * ring).ravel(), (cy + np.sin(th) * ring).ravel(), (tube * np.sin(ph)).ravel()], 1)
    start = len(pts[0])
    pts.append(wheel)
    tris.append(np.array(grid_triangles(nu, nv, True, start))[:, [0, 2, 1]])  # outward normals
    parts += ["wheel"] * len(tris[-1])
    # Grass: each lawn vertex on the edge of the hole joined to the two nearest tyre vertices.
    edge = np.flatnonzero((np.abs(gx.ravel()) < 0.1) & (np.abs(np.abs(gz.ravel()) - 0.04) < 1e-9))
    grass = []
    for v in edge:
        near = start + np.argsort(np.linalg.norm(wheel - pts[0][v], axis=1))[:2]
        grass.append((v, near[0], near[1]))
    tris.append(np.array(grass))
    parts += ["grass"] * len(grass)
    for name, (x, y, z), size in (("tuft", (0.5, lawn(0.5, 0.2) + 0.005, 0.2), 0.02), ("high", (0.0, 0.5, 0.3), 0.05)):
        s = len(np.concatenate(pts))
        pts.append(np.array([x, y, z]) + size * np.array([[0, 0, 0], [1, 0, 0], [0, 0, 1], [0.3, 1, 0.3]]))
        tris.append(s + np.array([[0, 2, 1], [0, 1, 3], [1, 2, 3], [2, 0, 3]]))
        parts += [name] * 4
    return np.concatenate(pts), np.concatenate(tris), np.array(parts)


def ground_self_test():
    pts, tri, part = wheel_on_lawn()
    n, cen = face_normals(pts, tri)
    wheel = part == "wheel"
    bottom = wheel & (cen[:, 1] < cen[wheel, 1].min() + 0.005)
    assert np.all(n[bottom, 1] < -0.9), "the tyre's tread faces down"
    opts = {"cell": 0.03, "band": 0.025, "slope": 0.4, "rise": 0.1, "up": 0.5}
    # The floor follows the lawn (within its bumps) and runs under the tyre from the lawn around it.
    flat, height = ground_faces(pts, tri, opts)
    assert np.all(flat[part == "lawn"]) and not np.any(flat[wheel])
    assert np.all(np.abs(height[part == "lawn"]) < 0.02)
    # Without the cleanup the lawn stays: it is fused to the tyre, the largest piece.
    assert face_mask(pts, tri, min_component=0.02)[part == "lawn"].all()
    keep = face_mask(pts, tri, ground_cleanup=opts)
    for name, kept in (("lawn", False), ("tuft", False), ("wheel", True), ("high", True)):
        assert np.all(keep[part == name] == kept), f"{name}: expected kept={kept}"
    # One floor sample in a line of cells: the floor rises from it at `slope` and never above a cell's own sample.
    cen = np.array([[0.015, 0.0, 0.0], [0.315, 0.3, 0.0], [0.615, 0.05, 0.0], [0.915, 1.0, 0.0]])
    assert np.allclose(floor_heights(cen, np.array([True, True, True, False]), 0.03, 0.4), [0.0, 0.12, 0.05, 0.17])
    assert floor_heights(cen, np.zeros(4, dtype=bool), 0.03, 0.4) is None


def load(path):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    ext = path.lower().rsplit(".", 1)[-1]
    if ext in ("usdz", "usdc", "usda", "usd"):
        bpy.ops.wm.usd_import(filepath=path)
    elif ext in ("glb", "gltf"):
        bpy.ops.import_scene.gltf(filepath=path)
    else:
        raise SystemExit(f"unsupported input {path}: use USDZ/USD or GLB/glTF")
    meshes = [o for o in bpy.data.objects if o.type == "MESH"]
    if not meshes:
        raise SystemExit("no mesh in the input")
    # Bake the importers' Y-up → Z-up parent rotations into the vertices, keep one mesh object.
    for o in bpy.data.objects:
        o.select_set(True)
    bpy.context.view_layer.objects.active = meshes[0]
    bpy.ops.object.parent_clear(type="CLEAR_KEEP_TRANSFORM")
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    for o in list(bpy.data.objects):
        if o.type != "MESH":
            bpy.data.objects.remove(o)
    if len(meshes) > 1:
        bpy.ops.object.select_all(action="SELECT")
        bpy.context.view_layer.objects.active = meshes[0]
        bpy.ops.object.join()
    return bpy.context.view_layer.objects.active


def triangles(me):
    starts = np.empty(len(me.polygons), dtype=np.int64)
    totals = np.empty(len(me.polygons), dtype=np.int64)
    me.polygons.foreach_get("loop_start", starts)
    me.polygons.foreach_get("loop_total", totals)
    loops = np.empty(len(me.loops), dtype=np.int64)
    me.loops.foreach_get("vertex_index", loops)
    assert np.all(totals == 3), "expected triangles"
    return loops[starts[:, None] + np.arange(3)[None, :]]


def positions(me):
    co = np.empty(len(me.vertices) * 3)
    me.vertices.foreach_get("co", co)
    return co.reshape(-1, 3)


def crop(obj, job, report):
    me = obj.data
    if any(len(p.vertices) != 3 for p in me.polygons):
        bm = bmesh.new()
        bm.from_mesh(me)
        bmesh.ops.triangulate(bm, faces=bm.faces)
        bm.to_mesh(me)
        bm.free()
    pts = to_file(positions(me))
    tf = job.get("transform")
    if tf:
        pts = pts @ np.asarray(tf["R"], float).T + np.asarray(tf["t"], float)
    tri = triangles(me)
    report["trianglesIn"] = len(tri)
    near = None
    if job.get("keepNear"):
        ref = np.fromfile(job["keepNear"]["points"], dtype=np.float32).reshape(-1, 3)
        from mathutils import kdtree  # type: ignore[import-not-found]

        tree = kdtree.KDTree(len(ref))
        for i, p in enumerate(ref):
            tree.insert(p, i)
        tree.balance()
        dist = job["keepNear"]["distance"]
        near = np.array([tree.find(p)[2] <= dist for p in pts])
        log(f"keepNear: {int(near.sum())} of {len(pts)} vertices within {dist * 1000:.0f} mm of {len(ref)} reference points")
    args = (pts, tri, job.get("box"), job.get("ground"), near, job.get("minComponent", 0.0), job.get("remove"))
    hollow = job.get("hollow") or ()
    keep = face_mask(*args, job.get("groundCleanup"), hollow=hollow)
    if job.get("groundCleanup"):
        report["groundRemoved"] = int(face_mask(*args, hollow=hollow).sum() - keep.sum())
        log(f"groundCleanup: {report['groundRemoved']} triangles of ground removed")
    if hollow:
        report["spokeStubsRemoved"] = int(face_mask(*args, job.get("groundCleanup")).sum() - keep.sum())
        log(f"hollow: {report['spokeStubsRemoved']} triangles of broken spokes removed")
    log(f"crop: {len(tri)} → {int(keep.sum())} triangles")
    if not keep.any():
        raise SystemExit("the crop removed every triangle: check transform/box/keepNear")
    plans = []
    for wheel in job.get("tyres") or ():
        plan = tyre_repair(pts, tri, keep, wheel)
        if plan:
            keep[plan["drop"]] = False
            plans.append(plan)
            log(f"tyre: arc {plan['summary']['from']:.0f}° to {plan['summary']['to']:.0f}° rebuilt from the arc at {plan['summary']['donor']:.0f}°: {len(plan['drop'])} triangles out, {len(plan['copy'])} in")
    if plans:
        report["tyresRebuilt"] = [p["summary"] for p in plans]
        # Ground fringe that hung on a removed arc is loose now.
        keep[np.flatnonzero(keep)[~face_mask(pts, tri[keep], min_component=job.get("minComponent", 0.0))]] = False
    # Stand it in the bike frame: centred on X/Z, lowest kept point on y = 0.
    kept, kept_tri = with_copies(pts, tri, keep, plans)
    kept = kept[np.unique(kept_tri)]
    lo, hi = kept.min(axis=0), kept.max(axis=0)
    origin = np.array([(lo[0] + hi[0]) / 2, lo[1], (lo[2] + hi[2]) / 2])
    pts -= origin
    report["origin"] = origin.round(6).tolist()  # bike frame → output: web-model.mjs places added spokes with it
    me.vertices.foreach_set("co", to_blender(pts).ravel())
    bm = bmesh.new()
    bm.from_mesh(me)
    bm.faces.ensure_lookup_table()
    gone = [bm.faces[i] for i in np.flatnonzero(~keep)]
    donors = [[bm.faces[i] for i in plan["copy"]] for plan in plans]
    for plan, faces in zip(plans, donors):
        # Duplicates keep the dense mesh's texture coordinates, so the rebuilt arc bakes with real tyre colour and tread.
        verts = [g for g in bmesh.ops.duplicate(bm, geom=faces)["geom"] if isinstance(g, bmesh.types.BMVert)]
        turned = spin(to_file(np.array([v.co for v in verts])) + origin, plan["wheel"], plan["turn"]) - origin
        for v, co in zip(verts, to_blender(turned)):
            v.co = co
    bmesh.ops.delete(bm, geom=gone, context="FACES_ONLY")
    bmesh.ops.delete(bm, geom=[v for v in bm.verts if not v.link_faces], context="VERTS")
    bm.to_mesh(me)
    bm.free()
    # Imported custom normals don't follow the moved vertices: shade from the geometry instead.
    for name in ("custom_normal", "sharp_edge", "sharp_face"):
        if name in me.attributes:
            me.attributes.remove(me.attributes[name])
    me.update()
    report["trianglesCropped"] = len(me.polygons)
    report["size"] = (hi - lo).round(4).tolist()


def simplify(high, target, report):
    low = high.copy()
    low.data = high.data.copy()
    low.name = "web"
    bpy.context.collection.objects.link(low)
    me = low.data
    while me.uv_layers:
        me.uv_layers.remove(me.uv_layers[0])
    me.materials.clear()
    if "material_index" in me.attributes:
        me.attributes.remove(me.attributes["material_index"])
    # Importers split vertices along UV seams; weld them so the simplifier sees one surface.
    bm = bmesh.new()
    bm.from_mesh(me)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-6)
    bm.to_mesh(me)
    bm.free()
    for o in bpy.context.view_layer.objects:
        o.select_set(o is low)
    bpy.context.view_layer.objects.active = low
    n = len(me.polygons)
    if target < n:
        mod = low.modifiers.new("simplify", "DECIMATE")
        mod.decimate_type = "COLLAPSE"
        mod.ratio = target / n
        mod.use_collapse_triangulate = True
        bpy.ops.object.modifier_apply(modifier=mod.name)
    me.shade_smooth()
    report["trianglesOut"] = len(me.polygons)
    log(f"simplify: {n} → {len(me.polygons)} triangles")
    return low


def unwrap(low, margin_px, size, report):
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.uv.smart_project(angle_limit=math.radians(66), island_margin=0.0, area_weight=0.0, correct_aspect=True, scale_to_bounds=False)
    # Gutters in pixels of the color atlas, so mip levels 0–2 don't bleed between islands.
    bpy.ops.uv.pack_islands(rotate=True, margin_method="FRACTION", margin=margin_px / size, shape_method="CONCAVE")
    bpy.ops.object.mode_set(mode="OBJECT")
    me = low.data
    uv = np.empty(len(me.loops) * 2)
    me.uv_layers.active.data.foreach_get("uv", uv)
    t = uv.reshape(-1, 3, 2)
    a, b = t[:, 1] - t[:, 0], t[:, 2] - t[:, 0]
    area = np.abs(a[:, 0] * b[:, 1] - a[:, 1] * b[:, 0]).sum() / 2
    report["atlasUsed"] = round(float(area), 4)
    log(f"unwrap: atlas used {area * 100:.1f}%")


def setup_cycles(samples):
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    prefs = bpy.context.preferences.addons["cycles"].preferences
    for kind in ("METAL", "OPTIX", "CUDA", "HIP", "ONEAPI"):
        try:
            prefs.compute_device_type = kind
        except TypeError:
            continue
        prefs.get_devices()
        gpus = [d for d in prefs.devices if d.type != "CPU"]
        if gpus:
            for d in prefs.devices:
                d.use = d.type != "CPU"
            scene.cycles.device = "GPU"
            log(f"cycles on {gpus[0].name}")
            break
    scene.cycles.samples = samples
    if scene.world is None:
        scene.world = bpy.data.worlds.new("World")


def bake(low, high, kind, size, path, job, report):
    scene = bpy.context.scene
    img = bpy.data.images.new(f"web_{kind}", size, size, alpha=False)
    img.colorspace_settings.name = "sRGB" if kind == "color" else "Non-Color"
    mat = low.data.materials[0]
    node = mat.node_tree.nodes["bake target"]
    node.image = img
    mat.node_tree.nodes.active = node
    margin = dict(margin=job["margin"], margin_type="EXTEND", target="IMAGE_TEXTURES", use_clear=True)
    if kind == "ao":
        # AO of the simplified mesh itself: at the AO distance it matches the dense one, and it can't pick up the
        # inside of a thin part, as rays from a cage that ended up inside the dense surface do (black blotches).
        high.hide_render = True
        for o in bpy.context.view_layer.objects:
            o.select_set(o is low)
        bpy.context.view_layer.objects.active = low
        scene.cycles.samples = job["aoSamples"]
        layers = []
        for distance in (job["aoDistance"], 0.002):
            scene.world.light_settings.distance = distance
            bpy.ops.object.bake(type="AO", **margin)
            px = np.empty(size * size * 4, dtype=np.float32)
            img.pixels.foreach_get(px)
            layers.append(px.reshape(-1, 4))
        high.hide_render = False
        # Half occluded within 2 mm means the texel sits inside the mesh (a thin rotor or chainring rebuilt as
        # overlapping layers), not in a crevice (cassette gaps are wider): those read as black blotches, so they
        # get no occlusion.
        ao, near = layers
        ao[near[:, 0] < 0.5, :3] = 1.0
        img.pixels.foreach_set(ao.ravel())
    else:
        for o in bpy.context.view_layer.objects:
            o.select_set(o in (low, high))
        bpy.context.view_layer.objects.active = low
        scene.cycles.samples = 1  # color and normals are deterministic
        result = bad = None
        # A tight cage first, so rays don't land on a neighbouring part (chain over chainstay); then a 4× looser one
        # for the texels it got wrong, where simplification moved the surface further: misses (written as exact
        # black) and, for normals, rays that started inside a thin part and hit its far side (normal turned > 84°).
        for scale in (1, 4):
            kw = dict(use_selected_to_active=True, cage_extrusion=job["cage"] * scale, max_ray_distance=job["rayDistance"] * scale, **margin)
            if kind == "color":
                bpy.ops.object.bake(type="DIFFUSE", pass_filter={"COLOR"}, **kw)
            else:
                bpy.ops.object.bake(type="NORMAL", normal_space="TANGENT", **kw)
            px = np.empty(size * size * 4, dtype=np.float32)
            img.pixels.foreach_get(px)
            px = px.reshape(-1, 4)
            wrong = np.all(px[:, :3] == 0, axis=1) | ((px[:, 2] < 0.55) if kind == "normal" else False)
            if result is None:
                result, bad = px, wrong
            else:
                fill = bad & ~wrong
                result[fill] = px[fill]
                islands = max(1.0, report["atlasUsed"] * size * size)
                report.setdefault("looseCage", {})[kind] = round(int(fill.sum()) / islands, 5)
                if kind == "normal":
                    left = bad & wrong  # (color can't tell a miss from the cleared space between islands)
                    result[left, :3] = (0.5, 0.5, 1.0)  # still wrong: flat beats a black hole
                    report["normalsFlattened"] = round(int(left.sum()) / islands, 5)
        img.pixels.foreach_set(result.ravel())
    img.filepath_raw = path
    img.file_format = "PNG"
    img.save()
    log(f"bake {kind} {size}² → {path}")


def main():
    argv = sys.argv[sys.argv.index("--") + 1 :]
    if argv == ["--self-test"]:
        return self_test()
    job = json.load(open(argv[0]))
    report = {}
    high = load(job["in"])
    log(f"loaded {len(high.data.polygons)} triangles")
    crop(high, job, report)
    low = simplify(high, job["triangles"], report)
    unwrap(low, 2, job["colorSize"], report)
    mat = bpy.data.materials.new("bike")
    if mat.node_tree is None:  # Blender < 5 creates materials without nodes
        mat.use_nodes = True
    mat.node_tree.nodes.new("ShaderNodeTexImage").name = "bake target"
    low.data.materials.append(mat)
    setup_cycles(job["aoSamples"])
    wd = job["workDir"]
    for kind, size in (("color", job["colorSize"]), ("normal", job["normalSize"]), ("ao", job["aoSize"])):
        bake(low, high, kind, size, f"{wd}/{kind}.png", job, report)
    # Export the low mesh alone; web-model.mjs attaches the baked maps.
    mat.node_tree.nodes.remove(mat.node_tree.nodes["bake target"])
    for o in bpy.context.view_layer.objects:
        o.select_set(o is low)
    bpy.ops.export_scene.gltf(filepath=job["out"], export_format="GLB", use_selection=True, export_yup=True, export_apply=True, export_tangents=True, export_materials="EXPORT")
    report["vertices"] = len(low.data.vertices)
    report["seconds"] = round(time.time() - T0, 1)
    json.dump(report, open(f"{wd}/report.json", "w"), indent=1)
    log("done", json.dumps(report))


if __name__ == "__main__":
    main()
