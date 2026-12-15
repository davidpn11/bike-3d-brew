# Splat experiment: the Bombtrack Hook as a Gaussian splat

An experiment on its own page, separate from the viewer. The Bombtrack Hook from the alpha.2 recording is
trained as a Gaussian splat on the Mac and shown at `splat.html`, next to the app (`/app/splat.html` on the site).
The viewer, the Bike picker, scenes, pins and embeds don't change. To drop the experiment, delete `apps/web/splat.html`,
`apps/web/src/splat/`, `apps/web/public/splats/`, the `splat` input in `apps/web/vite.config.ts`,
`apps/web/e2e/splat.spec.ts` and the `@sparkjsdev/spark` dependency.

## Why

v2.4 textures the mesh straight from the photos, but the mesh is the ceiling. The chainring teeth and the derailleur
cage are blobs, the rotor is too thick, the spokes are added geometry, and a texture can't fix a shape
([CAPTURE-QUALITY](CAPTURE-QUALITY.md#web-model-v9-the-bike-cut-out-of-every-photo-published)). A splat has no surface:
it is a cloud of small coloured, semi-transparent blobs that a GPU optimiser moves, resizes and recolours until
renders from the photos' poses match the photos. Thin and shiny parts come out the way the photos show them.

## What's on the page

- **The splat:** 678,163 splats, a 16.5 MB `.spz`, trained for 30,000 steps by
  [Brush](https://github.com/ArthurBrussee/brush) 0.3 on the Mac's GPU (about an hour).
- **Input:** the alpha.2 recording's 473 photos at 2016×1512, RealityKit's poses and ARKit's intrinsics, moved into
  the web model's frame. The BiRefNet cut-outs made for v2.4 are the photos' alpha, so the splat learns the bike
  and leaves the garage transparent. It starts from 300k points sampled on v2's mesh, coloured from the photo-projected texture.
- **Cleanup:** splats inside the web step's stand boxes (`remove` in the build's `job.json`) and nearly transparent
  ones (opacity under 0.02) are dropped. PlayCanvas `splat-transform` converts the result to SPZ.
- **Viewer:** [Spark](https://github.com/sparkjsdev/spark) 2.4 draws the splat inside three.js. The splat is in the
  web model's frame, so the area buttons reuse v2.4's hotspot views as they are. *Mesh viewer* opens v2.4.

## How to rebuild it

The scripts live with the Bombtrack build notes, next to v7–v9's, not in the repo, because they read the
recording's photos.

1. `splat_data.py <dir> <colour atlas>` writes `images/` (RGBA, the cut-out as alpha), `transforms.json`
   (nerfstudio format) and `points.ply` (the starting points).
2. `brush_app <dir> --total-steps 30000 --max-resolution 2016 --max-splats 2000000 --export-every 5000 --export-path out --export-name 'bike_{iter}.ply'`
3. `splat_clean.py out/bike_30000.ply clean.ply`
4. `npx @playcanvas/splat-transform -w clean.ply apps/web/public/splats/bombtrack-hook-v2/bike.spz`

Things that cost time:

- Brush reads `transform_matrix` as camera to world in OpenGL axes (x right, y up, z back), row-major. RealityKit's
  poses are already in those axes.
- At half resolution the principal point is `(c + 0.5) / 2 - 0.5`, not `c / 2`.
- `splat-transform -B` (box filter) dropped almost every splat in our frame. The stand boxes are applied in
  `splat_clean.py` instead.
- Under SwiftShader (CI) the full splat is too slow to screenshot, so `e2e/splat.spec.ts` serves a 2,000-splat
  synthetic one. Local screenshots ran on the Mac's GPU (Chromium with `--use-angle=metal`).

## Results

At the six areas, on the Mac's GPU, next to v2.4 at the same views:

- **Drivetrain:** the chainring teeth and holes, the cassette's sprockets and the chain's links come out as the
  photos show them. On v2.4 they are blobs with the photo painted on.
- **Wheels:** real spokes, thin and straight, with the rim decals ("DT SWISS", "GR 531") and the tyre tread sharp.
  v2.4's spokes are added geometry.
- **Fork:** the tread blocks, the down tube's lettering and the frame bag's patch read clearly.
- **Cockpit:** soft and streaky. Few photos look down at the bars, so the view from above has little to match.
- **Size:** 694,323 splats after training, 678,163 after the cleanup, 16.5 MB as SPZ (v2.4's GLB is 8.7 MB).

## Known gaps

- **Stand remnants:** a stand leg under the rear hub and a curve behind the derailleur stay. They lie outside the
  stand boxes, and v2's mesh has them too, so a distance-to-mesh filter can't tell them apart (it dropped the spokes
  instead, because the mesh has none).
- **Fuzzy tyre edges:** spiky splats along the tread, where the cut-outs disagree on the tyre's edge.
- **No pins or comments:** the page has the areas only. Pins need a surface to raycast; the plan is v2.4's mesh,
  kept invisible under the splat.
- **Size and phones:** the splat is 16.5 MB plus Spark's 2.7 MB script. Not tried on a phone yet.
- **Lighting is baked in:** the splat shows the garage's light as the photos saw it. There's no relighting and no
  environment reflections.
