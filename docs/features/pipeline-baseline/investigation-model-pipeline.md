# How the bike model pipeline works today

Sources and provenance:

- Repo `davidpn11/bike-3d-brew` at `6c068f34` (branch `claude/splat-viewer`, which holds the open stack through PR #65), read on 2026-12-15. Two read-only helpers traced the code and the docs. I opened the lines this report depends on.
- The owner's alpha.2 recording and its build files in `~/Downloads/bombtrack-build/`. They are not in the repo. A number marked "measured" comes from a script in `~/Downloads/bombtrack-build/genai/scripts/investigation/`, run on 2026-12-15.
- Three rebuilds of that recording, run on the owner's Mac on 2026-12-15: `run-masked`, `run-drivetrain` and a mesh fused from the splat. `run-cMpv0C` is the rebuild of 2026-12-14 that v2 to v2.4 and the splat use. This report calls it the published run.

Planned change: write the pipeline down as numbered stages with a check per stage, so a quality request names the stage it changes. Then decide how to get a truer drivetrain.

Confidence tags: `[Direct]` a doc or code line says it, `[Measured]` a script printed it, `[Inferred]` my reading, `[Unknown]` looked and could not find out.

## Overview

A bike goes through five stages. The phone records it. The Mac solves the cameras and builds a dense shape. A web step cleans and simplifies that shape. A surface step puts colour and materials on it from the photos. The viewer shows it.

Stages 1, 2, 3 and 5 are code in the repo, and each run writes a report. Stage 4 made picker versions v2.1 to v2.4 and exists only as one-off scripts on the owner's Mac `[Direct, docs/CAPTURE-QUALITY.md:273-277, 327-328]`. No document lists the stages with a pass mark for each. The only quality number in the docs compares each version with a different earlier version `[Direct, docs/CAPTURE-QUALITY.md:139-142 and the per-version sections]`.

Every version from v2 to v2.4 has the same shape. v2.1 to v2.4 changed stage 4 only `[Direct, docs/CAPTURE-QUALITY.md:284-411]`. The blobby drivetrain the owner sees is made in stage 2. The dense shape already has it, and the rebuild put the cameras of 40 of the 79 closest photos in the wrong place `[Measured]`. Those are mostly close-ups of the fork, front wheel and cockpit. The drivetrain's own close-ups were placed correctly. Stage 1 feeds the problem, because each drivetrain part has only 10 or 11 photos from under 0.45 m `[Measured]`. Stage 4 cannot repair it.

## Key concepts

- **Recording.** One walk around the bike with the Bike Capture app. It saves photos, LiDAR depth and the phone's pose per photo in a `*.bikecapture.zip`.
- **Dense model.** RealityKit's full mesh of the recording, `model.usdz`. The alpha.2 one has 1,228,113 triangles.
- **Web model.** The dense model cleaned, cut down to 150,000 triangles and textured, as a GLB the browser loads.
- **Bike frame.** The coordinate system of the web model. x points to the front wheel, y is up, z is 0 on the rear wheel's plane with the drive side positive.
- **Cut-out.** A mask per photo that marks the bike and leaves out the garage, made by the BiRefNet model on the Mac.
- **Splat.** A cloud of coloured blobs trained to look like the photos. It has no surface. It lives on its own page, `splat.html`.
- **Picker version and web model version.** The Bike picker's v2.4 is web model v9 in `docs/CAPTURE-QUALITY.md`.

## How it works

Five stages. A letter marks a sub-step that can fail on its own.

### Stage 1. Record (iPhone, `apps/ios`)

1. ARKit tracks the phone with gravity alignment and LiDAR depth. Every saved photo is a 12 MP still from `captureHighResolutionFrame`, written as JPEG at quality 0.9 (`apps/ios/BikeCapture/Capture/RecordingSession.swift:295`, `RecordingFrameWriter.swift:79`).
2. A photo saves when tracking is normal, the phone is steady (under 0.1 rad/s and 0.1 m/s) and it has moved 4 cm or 3° since the last one (`FrameSelection.swift:8-24`).
3. Exposure and white balance lock 1 s after the start. The shutter is capped at 1/125 s. Focus stays continuous (`RecordingSession.swift:383-421`).
4. From app alpha.4 the recording runs in segments: five passes, then six close-up parts (rear derailleur, crankset, cockpit, fork crown, front brake, dropouts). A part takes 5 photos between 0.4 and 0.7 m and then ticks itself and moves on (`CaptureGuide.swift:21-44`, `:100-102`, `:138-139`).
5. Output: `<name>.bikecapture.zip` with schema `bike-capture/1`. It holds `images/`, `depth/` (256×192 depth and confidence per photo), `poses.json` (`bike-poses/1`: pose, intrinsics, time, `segment`, `closeUp`), `photos/` (copies up to 2048 px) and a manifest with the checklist (`BundleExporter.swift:8-19`, `:65-113`).

Checks today: the device log, `imageCount`, and the photo count per segment in the manifest. Nothing checks how well each part was covered.

### Stage 2. Rebuild (Mac, `bun run rebuild`, `tools/reconstruct`)

**2a. Prepare.** `ingest.mjs` unpacks the bundle and drops photos with limited tracking or a sharpness under 20 on a 320 px copy (`tools/reconstruct/ingest.mjs:247-268`). `box.mjs` works out the bike box from the poses and the depth (`tools/reconstruct/box.mjs:94-202`). Checks: `ingest.json` (kept, dropped, sharpness, angular coverage) and `report.box`.

**2b. Cameras.** RealityKit solves its own camera poses. The tool gives it each photo with gravity, a focal-length hint and the high-confidence depth. It cannot give it ARKit's poses or intrinsics (`tools/reconstruct/macos/Sources/BikeReconstruct/Recording.swift:119-126`). Output: `poses.json` in RealityKit's frame. Checks: photos used and skipped, and the scale and median residual of the fit between ARKit's cameras and RealityKit's, with a warning past 2% (`BikeReconstruct.swift:338-364`, `build.mjs:249-251`). Nothing checks one camera against its own photo.

**2c. Shape.** RealityKit builds the dense mesh inside the bike box, with sequential ordering, normal feature sensitivity and its own object masking on. The default detail is `custom` at 250,000 polygons. The Hook's alpha.2 run used `raw` (`tools/reconstruct/build.mjs:41-48`; the run's `settings.json`). Output: `model.usdz`. Checks: triangles, median edge length and size (`tools/reconstruct/inspect-usdz.mjs:70-76`), an azimuth-gap warning and a verdict in `<out>.report.json` (`build.mjs:28-37`, `:264-294`).

### Stage 3. Web model (`tools/reconstruct/web-model.mjs` and Blender's `web-model/bake.py`)

1. Move the mesh into the bike frame (`bake.py:300-302`).
2. Remove the ground, the boxes listed under `remove` (stands, racks), the broken spoke stubs and small loose pieces (`bake.py:103-141`).
3. Weld and decimate to 150,000 triangles (`web-model.mjs:110`, `bake.py:352-381`).
4. Unwrap, then bake colour at 4096² and normals and ambient occlusion at 2048² from the dense model (`web-model.mjs:111-113`, `bake.py:385-390`, `:464-511`).
5. Add the spokes as new geometry and compress with Meshopt and KTX2 (`web-model.mjs:201`, `:284-285`, `tools/optimize-glb.mjs:37-90`).

The step needs a `crop.json` that a person or a one-off script writes: the bike-frame transform, the stand boxes and each wheel's hub and rim. None is checked in `[Direct, docs/HOW-IT-WORKS.md:164-166, ROADMAP.md:139]`. Checks: `report.json` and `summary.json` (triangles in, cropped and out, atlas use, download and GPU bytes) (`web-model.mjs:288-289`).

### Stage 4. Surface from the photos (one-off scripts, outside the repo)

The scripts are in `~/Downloads/bombtrack-build/genai/scripts/`.

- **4a. Cut-outs.** BiRefNet marks the bike in each photo (`mask.py`). Since v2.4.
- **4b. Colour.** `project.py` projects the 12 MP photos onto the web model through RealityKit's poses and keeps the 6 best views per texel. `blend.py` blends the views that agree. Since v2.1.
- **4c. Materials.** Marigold removes the garage's shading, `orm.py` writes a roughness map, and the material goes matte. v2.2 and v2.3.
- **4d. Holes.** `alpha.py` cuts texels that most photos see background through. v2.4.
- **4e. Repack.** `repack.mjs` writes the GLB with KTX2 textures.

Checks: the scripts print the texel size, the share of texels with three or more photos, detail against v2, brightness against the photos and the share of holes. No file keeps them.

### Stage 5. Show

- **5a. Publish.** Someone copies the GLB and a `scene.bike.json` into `apps/web/public/scenes/<id>/` and adds a line to `scenes/index.json`. `tools/publish-scene.mjs:51` installs share bundles only. No script moves a web model there.
- **5b. Display.** The three.js viewer uses ACES tone mapping, the `RoomEnvironment` map, one directional light and a hemisphere light (`apps/web/src/viewer/Viewer.ts:87`, `:114-125`).

Checks: `apps/web/e2e/perf.spec.ts` (triangle count, cut-out flag) and the size budgets.

### Side path. Splat

Brush trains a Gaussian splat from stage 1's photos, stage 2b's poses and stage 4a's cut-outs. `apps/web/src/splat/main.ts:12-28` shows it on `splat.html`. The training scripts are outside the repo `[Direct, docs/SPLATS.md:41-42]`.

## Where things live

| Concern | Path | Notes |
| --- | --- | --- |
| Capture rules, close-up counts | `apps/ios/BikeCapture/Capture/CaptureGuide.swift`, `FrameSelection.swift`, `RecordingSession.swift` | App version label `0.1.0-alpha.5` in `apps/ios/project.yml:33` |
| Bundle format | `docs/ARCHITECTURE.md:46-51` | `segment` and `closeUp` exist since alpha.3 |
| Rebuild command | `tools/reconstruct/cli.mjs`, `build.mjs`, `ingest.mjs`, `box.mjs` | One command for stages 2a to 2c |
| RealityKit tool | `tools/reconstruct/macos/Sources/BikeReconstruct/` | Swift, no test target |
| Web model | `tools/reconstruct/web-model.mjs`, `web-model/bake.py` | Needs `crop.json` |
| Surface scripts | `~/Downloads/bombtrack-build/genai/scripts/` | Not in the repo |
| Splat scripts | same folder, `splat_*.py` | Not in the repo |
| Published bikes | `apps/web/public/scenes/` | GLB and scene JSON only |
| Viewer lighting | `apps/web/src/viewer/Viewer.ts:85-127` | |
| Quality history | `docs/CAPTURE-QUALITY.md` | Web models v1 to v9 |
| Measurements for this report | `~/Downloads/bombtrack-build/genai/scripts/investigation/` | `coverage.py`, `camera_check.py`, `silhouette.py`, `part_box.py`, `splat_depth.py`, `splat_tsdf.py` |

## The baseline today: Bombtrack Hook v2.4

One row per check, by stage. A later build can be compared row by row.

| Stage | Check | Value | Source |
| --- | --- | --- | --- |
| 1 | Photos | 474 at 4032×3024 in 9 min 51 s | `docs/RECORDING-WORKFLOW.md:47` |
| 1 | Soft photos | 15 under 0.7× their neighbours' sharpness | `docs/RECORDING-WORKFLOW.md:47-48` |
| 1 | Camera height | 0.29 / 0.83 / 1.39 m (10th, 50th, 90th percentile); 72 photos below hub height | Measured, `coverage.py` |
| 1 | Distance to the drivetrain | median 1.2 m, which is 0.41 mm per pixel | Measured, `coverage.py` |
| 1 | Photos within 0.45 m | chainring 10, cassette and derailleur 11, front brake 14, fork 4 | Measured, `coverage.py` |
| 1 | Exposure and ISO per photo | not recorded: the JPEGs carry no exposure tags | Measured, EXIF read of `frame_00016.jpg` |
| 2b | Cameras posed | 473 of 474 | `run-cMpv0C/poses.json` |
| 2b | ARKit against RealityKit cameras | median 63 mm apart after a plain fit | Measured, `part_box.py` |
| 2b | Cameras in the same place in a second rebuild | 409 of 472 within 5 mm; the other 63 moved a median 18 mm | Measured, `camera_check.py` |
| 2b | Close photos (bike under 0.6 m) whose camera moved | 49 of 117; under 0.45 m, 40 of 79 | Measured, `camera_check.py` |
| 2b | Outline overlap, photo against the mesh from its camera | far photos 0.76; close and steady 0.82; close and moved 0.60 | Measured, `camera_check.py` |
| 2c | Dense model | 1,228,113 triangles, 1.8 mm median edge | `docs/CAPTURE-QUALITY.md:255` |
| 2c | Shape against the cut-outs | see the next table | Measured, `silhouette.py` |
| 3 | Web model | 150,767 triangles, 4.9 mm median edge, atlas 38.6% used | `summary.json`; edge measured |
| 4 | Texel size | 0.52 mm median | `project.py` log |
| 4 | Texels with 3 or more photos | 97.7% | `blend.py` log |
| 4 | Brightness against the photos | 67 against 69 | `docs/CAPTURE-QUALITY.md:379-411` |
| 4 | Holes cut | 2.38% of texels | `alpha.py` log |
| 5 | Download, phone GPU memory | 8.74 MB, 18.7 MB | `repack.mjs` output |

Shape against the cut-outs. For each part, up to 40 photos that look at it from under 1.3 m. "Filled" is where the mesh covers pixels the cut-out calls background. "Missing" is where the cut-out says bike and the mesh has nothing. Both are a share of the part's pixels `[Measured, silhouette.py]`.

| Part | Filled | Missing | Overlap (IoU) |
| --- | --- | --- | --- |
| Frame, main tubes | 7.6% | 7.3% | 0.85 |
| Chainring and crank | 8.5% | 7.8% | 0.84 |
| Rear rotor and caliper | 8.7% | 11.8% | 0.80 |
| Cockpit | 8.8% | 12.7% | 0.78 |
| Fork and head tube | 13.7% | 10.7% | 0.76 |
| Cassette and rear derailleur | 11.6% | 19.4% | 0.69 |
| Front hub and rotor | 13.9% | 16.6% | 0.69 |

The frame's 0.85 is the floor of this check. The frame's shape is right, so its 7% on each side comes from mask edges and small pose errors `[Inferred]`. The check sees outlines only. It rates the chainring as high as the frame because a crank fused onto a solid ring has almost the same outline as the real parts. A second check has to look at the surface. The candidate is a render from each photo's pose compared with the photo itself `[Inferred]`.

## Which stage causes what you see

| What you see | Stage | Evidence |
| --- | --- | --- |
| Chainring a solid disc, crank fused to it, cassette and derailleur one lump | 2c | The dense model, rendered in grey from the owner's viewpoint, already shows it. Its triangles are 1.8 mm across. A cassette cog is about 2 mm thick with 2 mm gaps `[Inferred]`. |
| Smeared, glassy texture on those same parts | 4b, because of 2c | Photos projected onto a wrong surface land in different places and the blend averages them `[Inferred]`. Where the shape is right the lettering is sharp (crank arm, rim decals) `[Direct, docs/CAPTURE-QUALITY.md:284-328]`. |
| Fork, front wheel and cockpit soft or doubled up close | 4b, because of 2b | 61 photos of the front end (49 of them from straight ahead or above) have a camera that is off by a median 18 mm, so their detail lands in the wrong place or loses to the far photos `[Measured for the cameras, camera_check.py; inferred for the texture]`. |
| Gap and ragged edge under the rear tyre | 3, because of 1 | The stand boxes in `crop.json` cut the floor rack that touches the tyre `[Direct, docs/CAPTURE-QUALITY.md:268-271]`. v2.3 has the same gap. |
| Spokes look drawn | 3 | They are added geometry `[Direct, ROADMAP.md, "Synthetic spokes"]`. |
| White patches in the chainring's holes | 4d | Fixed in v2.4. |
| A layer of wax, milky tyres | 4c and 5b | v2.3 fixed it in the texture. Part of the cause is the viewer's lighting, which is still open as "Neutral tone mapping in the viewer" in `ROADMAP.md`. |
| Soft when zoomed in close | 4 and 1 | A texel is 0.52 mm. The median drivetrain photo has 0.41 mm per pixel `[Measured]`. |
| Bars turned 48° | 1 | The bike stood that way `[Direct, docs/CAPTURE-QUALITY.md:270]`. |
| Splat edges fuzzy and spiky | Side path | A first run with near-default settings, see below. |
| Pedal light grey and glassy | `[Unknown]` | Not looked into. |

## Why it is this way

- The owner's feedback from v2 onward was about colour, wax and patches. Each answer changed stage 4, the cheapest stage to rerun (minutes, no new recording) `[Direct, docs/CAPTURE-QUALITY.md:284-411]`.
- Stage 2c had its tuning earlier. The alpha.0 and alpha.1 rebuilds compared detail levels, the bike box, depth on and off and high-confidence depth `[Direct, docs/CAPTURE-QUALITY.md:26-27, 52, 88-90, 232-234]`. No one compared feature sensitivity, sample ordering or object masking on a real recording `[Direct: no such run in docs/RECONSTRUCTION.md:136-137, 197, 450-451]`.
- Stage 1's close-up rules come from the alpha.0 recording, where close-ups at 0.2 to 0.35 m were soft (`CaptureGuide.swift:137`). In the alpha.2 recording the 19 photos under 0.4 m were as sharp as their neighbours `[Direct, docs/RECORDING-WORKFLOW.md:55-60]`. The 0.4 m floor may be stricter than the lens needs `[Inferred]`.
- No check looks at one camera at a time. The rebuild fits all of ARKit's cameras to all of RealityKit's and reports one median (`BikeReconstruct.swift:338-364`). ARKit's 63 mm of drift is larger than the 18 mm error of a misplaced close-up, so that number cannot show it `[Inferred]`.
- App versions alpha.3, alpha.4 and alpha.5 have never made a real recording `[Direct: ROADMAP.md:103, 105; no alpha.3 to alpha.5 recording in any doc]`.

## What the alpha.2 recording contains

Measured with `coverage.py`. A photo counts for a part when at least a quarter of the part is in the frame and not hidden. These counts used a 1,500-point sample of the web mesh. The scorecard (`tools/scorecard/scorecard.py`) counts every vertex of the dense mesh and is the reference from now on. It gives 250 photos for the chainring and 221 for the cassette, with 10 and 8 from under 0.45 m.

| Part | Photos | Distance, 10th / 50th / 90th percentile (m) | mm per pixel, best 10% / median | Under 0.45 m | Under 0.6 m | From below |
| --- | --- | --- | --- | --- | --- | --- |
| Chainring and crank | 248 | 0.74 / 1.20 / 1.58 | 0.25 / 0.41 | 10 | 18 | 14 |
| Cassette and rear derailleur | 217 | 0.54 / 1.18 / 1.84 | 0.19 / 0.41 | 11 | 25 | 14 |
| Rear rotor and caliper | 222 | 0.57 / 1.23 / 1.78 | 0.20 / 0.42 | 7 | 26 | 23 |
| Front hub and rotor | 230 | 0.54 / 1.02 / 1.32 | 0.19 / 0.35 | 14 | 29 | 20 |
| Fork and head tube | 237 | 0.69 / 0.98 / 1.15 | 0.24 / 0.34 | 4 | 11 | 39 |
| Cockpit | 265 | 0.51 / 0.95 / 1.61 | 0.18 / 0.33 | 23 | 32 | 71 |
| Frame, main tubes | 299 | 0.82 / 1.15 / 1.40 | 0.28 / 0.40 | 1 | 2 | 54 |

What this says:

- The recording is a walk at about 1.2 m. It sees every part in more than 200 photos, at about 0.4 mm per pixel.
- Close photos of any one part are few. The chainring has 10 from under 0.45 m and the cassette 11. At 0.4 m a pixel covers 0.14 mm, three times finer.
- The close photos all come at the end. The last 173 photos move in from 0.72 m to 0.33 m. Counted by how far the visible bike is, 117 of them are under 0.6 m and 79 under 0.45 m `[Measured, camera_check.py]`.
- Only 14 photos see the drivetrain from below, and 26 see the chainring from the non-drive side.
- The photos themselves are good. Only 15 of 474 are soft.

The app does not fix this yet. alpha.5 takes 5 photos per close-up part and then moves on, so its two drivetrain parts add 10 photos (`CaptureGuide.swift:43`, `:100-102`). That is the number the alpha.2 recording already has. The count is an open item, "Tune the close-ups from the alpha.4 recording" in `ROADMAP.md`.

How many a part needs is not measured for this pipeline `[Unknown]`. A common photogrammetry practice is an arc around the part in steps of 10 to 15°, at three heights, which is 30 to 40 photos per part `[Inferred, from general practice, not from a test here]`.

## Shape experiments on the same recording

All three used the alpha.2 photos as they are.

1. **Cut-outs as RealityKit's object masks** (`run-masked`). Worse. The cassette's filled share went from 11.6% to 23.3%, the rear rotor's from 8.7% to 22.4%, the front hub's from 13.9% to 27.3% `[Measured, silhouette.py]`. RealityKit posed 447 photos, down from 473.
2. **A mesh fused from the splat** (`splat_depth.py`, `splat_tsdf.py`). The splat's depth from all 473 poses, with the cut-outs carving the background, gives the right shape: the chainring is a ring with open windows, the derailleur cage hangs free and the rack is gone. The surface is bumpy and has holes, so it is not usable as it is `[Measured by eye on grey renders; no number]`.
3. **A drivetrain-only box** (`run-drivetrain`). No gain. RealityKit rebuilt a box of 0.92 × 0.59 × 0.37 m around the drivetrain at `raw` detail. Inside that box it made 479,823 triangles where the published run has 374,912, and the cassette's median edge went from 2.10 to 1.83 mm. Against the cut-outs the cassette scored 9.9% filled, 20.0% missing and 0.70 overlap, where the published run scores 11.6%, 19.4% and 0.69. The chainring stayed at 0.84 `[Measured, silhouette.py --patch]`. Grey renders from the owner's viewpoint show the same solid chainring and the same lump `[by eye]`.

None of the three gives a better drivetrain shape from the same photos. A smaller box and RealityKit's masks are ruled out. The cut-outs do carve the right openings, which suggestion 4 below uses.

## Camera check on the same recording

The drivetrain-only run solved all the cameras again from the same photos, so the two runs can be compared camera by camera. `camera_check.py` also draws the mesh outline from each camera and measures how much it overlaps that photo's cut-out `[Measured]`.

| Photos | Count | Outline overlap, published run | Outline overlap, second run |
| --- | --- | --- | --- |
| Far (bike over 0.6 m away), camera steady | 341 | 0.76 | 0.76 |
| Far, camera moved over 5 mm | 14 | 0.67 | 0.74 |
| Close (bike under 0.6 m), camera steady | 68 | 0.82 | 0.82 |
| Close, camera moved over 5 mm | 49 | 0.60 | 0.71 |

- 409 of 472 cameras land within 5 mm in both runs, with a median difference of 0.2 mm.
- The other 63 moved by a median 18 mm and up to 55 mm. 49 of them are close photos. Of the 79 photos under 0.45 m, 40 moved.
- 59 of the 63 fit their cut-out better with the second run's camera and 3 fit worse. The published run placed them worse.
- The check uses the published run's own mesh, which favours the published run's cameras.

The moved cameras come in five runs of consecutive photos `[Measured]`.

| Photos | Count | Camera | Looks at | Distance | Outline overlap, published run |
| --- | --- | --- | --- | --- | --- |
| 307 to 308 | 2 | low, non-drive side | rear hub | 0.29 m | 0.55 |
| 319 to 330 | 12 | low, in front, non-drive side | front wheel and fork | 0.70 m | 0.68 |
| 375 to 389 | 15 | straight in front, bar height | head tube and front of the cockpit | 0.44 m | 0.52 |
| 399 to 415 | 15 | straight in front, hub height | front wheel and fork | 0.26 m | 0.55 |
| 456 to 474 | 19 | above the bars | cockpit from above | 0.43 m | 0.65 |

The close photos between those runs stayed in place. That includes the 40 drivetrain close-ups from the drive side (photos 416 to 455, 0.44 m, overlap 0.82), the bottom bracket from below and the front hub from the drive side.

What follows from this `[Inferred, not measured]`. The texture step projects each photo through its camera, so a close photo with a camera 18 mm off paints its detail in the wrong place or loses to the far photos in the blend. That affects the fork, front wheel and cockpit. The splat trained on the same cameras.

Why those runs move is not known (the bars turning is ruled out, see "Follow-up results"). Four of the five look at the front end from straight ahead or from above, where the photo shows a thin wheel, bars and floor and little of the frame. The bars were turned 48° in this recording. My reading is that the solver has too little to tie such a photo to `[Speculative]`.

## Impact of the planned change

What a stage-by-stage baseline needs that does not exist yet:

- **One stage document.** The pipeline is described in a 5-box diagram, a Q&A and a per-version story (`docs/HOW-IT-WORKS.md:7-30`, `docs/CAPTURE-QUALITY.md:123-411`). The stage list and the "what you see" table in this report are a draft of it.
- **One scorecard per build with a fixed reference.** Today's detail number compares each version with a different earlier one. The photos are the fixed reference every build shares. Three checks exist as scripts since today: coverage per part for stage 1, each camera against its cut-out for stage 2b, and shape against the cut-outs for stage 2c. A fourth is missing: a render from each photo's pose against the photo, per part, which scores stages 2 to 4 together.
- **Stage 4 in the repo.** The scripts that made v2.1 to v2.4 run only on the owner's Mac. Open as "Photo texture in the web step" in `ROADMAP.md`.
- **No hand-made `crop.json`.** Open as "Fit wheels automatically" and "Bike frame for the web step from the rebuild" in `ROADMAP.md`.
- **Close-up labels used.** The app writes `segment` and `closeUp` per photo since alpha.3. Nothing reads them: `tools/` and `apps/web/src` only mention them in fixture writers. Open as "Use the close-up flags in the rebuild and the viewer".
- **Tests.** The Swift rebuild tool has no test target. CI builds the iOS tests and does not run them (`.github/workflows/ios.yml:26-30`). No test runs a whole Blender bake.

## Suggested improvements, by stage

Ordered by what they should do for the drivetrain per unit of work `[Inferred throughout; none is tested]`.

1. **Stage 2b, the close-up cameras.** Correct the cameras of the close photos, then rerun stage 4 and the splat with them. It needs no new recording. Three ways, cheapest first. Take each camera from whichever run fits its cut-out better. Refine each close camera against the mesh and the cut-out. Solve the cameras with COLMAP, whose output the repo already converts (`tools/reconstruct/colmap.mjs`), and score it with the same check. This should sharpen the fork, front wheel and cockpit texture. The drivetrain's close-ups were already placed correctly, so expect little change there. It does not change RealityKit's shape, because RealityKit solves cameras and shape in one run and takes no cameras from outside (`Recording.swift:119-126`).
2. **Stage 1, the recording.** The owner wants the whole bike sharp (cockpit, wheels, fork, drivetrain), so the close photos have to cover the whole bike. Walk each of passes 1 to 4 twice before ticking it, once at about 1 m and once at about 0.5 m in 10 cm steps. That adds about 260 photos at 0.17 mm per pixel, where the median photo today has 0.41. Come around the front end from the side in small steps, and keep a wheel or a frame tube in every close photo. The bike held by something small that does not touch the tyres, 1.5 m clear on every side, bars straight. alpha.5 allows this as built, because a pass saves a photo at every step and ends only when ticked (`CaptureGuide.swift:82-88`, `:98-104`, `RecordingSession.swift:250-253`). A guided version needs an app change, which is an inner-lap prompt with a count, plus exposure and ISO written per photo.
3. **Stages 1 and 2b, checks on the day.** Run `coverage.py` and `camera_check.py` on a new recording while the bike is still set up, so a thin part or a batch of misplaced close-ups shows before the bike is put away.
4. **Stage 2c, the shape.** Carve the dense model with the cut-outs by removing what several photos see background through. Experiment 2 shows the cut-outs open the chainring. Using RealityKit's smooth surface in place of the splat's depth should avoid the bumps.
5. **Stage 2c, flat parts.** Chainring and rotors are flat discs. Replace their lumps with a disc that carries the photo and the cut-out's outline, the way the spokes were added.
6. **Stage 3, triangle budget by part.** The web model spends its 150,000 triangles evenly, at 4.9 mm. Keep the dense model's 1.8 mm on drivetrain and brakes and go coarser on tubes and the bag.
7. **Stage 4, texel budget.** The atlas is 38.6% used at 0.52 mm per texel. Better packing or more texels for drivetrain and decals would hold what the close photos have.
8. **Stage 5, real photos per area.** The scene format already has `photos` per area (`apps/web/src/scene/schema.ts:35-36`). Showing a few cut-out close-ups beside the 3D view puts the real drivetrain on screen with no reconstruction in between. It needs the owner's word on publishing cut-out photos, since the rule today is no capture photos (`AGENTS.md:66-68`).
9. **Side path, a tuned splat.** The published splat was a first run: half resolution (2016 px of 4032), growth stopped at step 15,000 by default, 694,323 of the 2,000,000 splats allowed, and no held-out photos to score it (`brush_app --help`: `--max-resolution`, `--growth-stop-iter`, `--eval-split-every`). One overnight run, with the corrected close cameras from suggestion 1, would show its ceiling.

## Gotchas

- RealityKit's frame and scale can change from run to run. The masked run came out 1.30 times the size of the published run, and the drivetrain-only run 0.999 times `[Measured, align-run.py]`. Stand boxes, spokes, areas and pins belong to one run's frame. `~/Downloads/bombtrack-build/alpha2/scripts/align-run.py` moves a new run into the old frame through the cameras both runs share.
- ARKit's poses sit a median 63 mm from RealityKit's `[Measured]`. Texture and splat need RealityKit's.
- v2.3 made the texture darker to cancel the viewer's lighting. A change to the viewer's tone mapping will need the texture's correction taken back out.
- The docs disagree in places: `ROADMAP.md:122` and `:130` call alpha.1 and alpha.2 untested while `docs/CAPTURE-QUALITY.md:185` and `:249` describe their recordings, and `docs/ARCHITECTURE.md:49` describes recording frames as stream frames while the code saves stills.
- `docs/GOALS.md:11` sets capture to viewer in under 15 minutes with no desktop software. Today's path needs a Mac, about an hour of compute and a hand-made `crop.json`.

## What we don't know

- How much a close drivetrain orbit improves RealityKit's shape. No recording has one. This is the main unknown behind "record again".
- Whether any mesh from phone photos separates cassette cogs. My expectation is no `[Speculative]`.
- Which run has the moved close cameras right. The second run fits the cut-outs better and still scores 0.71 where the steady close photos score 0.82.
- Whether corrected close cameras sharpen the drivetrain texture or the splat. Not run.
- Run-to-run variation of the shape. `docs/CAPTURE-QUALITY.md:57-58` says it wasn't tested. No two runs here had the same settings, since one had masks and one a smaller box.
- A tuned splat's quality, and any splat on a phone.
- Shutter and ISO of each photo.
- Which app version is on the owner's phone.
- Why the pedal renders light grey.

## Follow-up results (2026-12-15)

The owner approved suggestion 1 and the baseline. These results came after the report above and correct two of its readings.

- **Suggestion 1 was built and its gain is small `[Measured]`.** Each of the 64 suspect photos was placed again against the steady photos and the dense model. 50 got a new camera and 14 were left out. The kept close-ups went from an outline overlap of 0.60 to 0.79. The repainted model changed in 5% of its texels, because the suspect photos carry 2.6% of the paint weight at the fork, 5.5% at the front hub and 6.0% at the cockpit. The inference under "Camera check" that these cameras hold the front end back was wrong.
- **The bars did not turn `[Measured]`.** The steering angle read from the photos stays within 1.23° over the whole recording (5th to 95th percentile -0.75° to +0.66°, from 129 clear readings, 19 of them after photo 300). A steering turn explains more than half of a camera's correction in only 20 of 50 cases, and the angles it would need scatter from -3.3° to +13°. The dense model still has the left bar twice, so that comes from the rebuild (stage 2c).
- **A steady camera is not always right `[Measured]`.** 35 of the 409 steady photos have under 15% of their tracked corners within 8 px at their published camera, the front hub close-ups 390 to 398 among them. The two-rebuild check cannot see an error both rebuilds share.
- **The focal length is about 2% short for the far photos `[Measured]`.** The texture step projects with ARKit's value per photo (2865 to 3062 px, median 2882). On the scorecard, one shared 2938 px moves the far photos' outline overlap from 0.76 to 0.82 and leaves the close photos at 0.77. Shape overlap over the parts goes from a mean 0.772 to 0.792 with a shared 2925 px. A separate test on 24 steady photos counts 16,896 corner matches within 8 px with ARKit's values and 37,542 with a shared 2925 px. The splat trained with ARKit's values too.
- **A repaint with both changes `[Measured]`.** Corrected cameras, 2938 px for the 409 steady photos and ARKit's value for the 50 placed again. Against v2.4 the detail number (variance of the Laplacian of a render) is 1.14 and 1.19 at the two cockpit views and between 0.98 and 1.02 at the fork, hubs and drivetrain. By eye the bar tape's wraps, the stem cap and the front tyre's tread are crisper, the false second left bar is patchier, and the drivetrain looks the same.
- **Not known.** Whether the app's intrinsics or RealityKit's solve is off, whether a focal length per pass fits better than a shared one, and why 35 steady photos register badly.

The working files are in `~/Downloads/bombtrack-build/alpha2/work/run-refined/` on the owner's Mac (`REPORT.md`, `frontend-motion/`, `compare/`).
