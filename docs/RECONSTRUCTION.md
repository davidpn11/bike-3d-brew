# Photos & video → 3D: reconstruction options for bikes

> "We can have the best 3D experience, but if it doesn't come from a collection of photos and
> videos of a bike, it's not useful." (owner)

Goal: **any photo set or video of a bike (any camera) → a `bike-capture/1` bundle the viewer
opens**: a model (GLB preferred), `poses.json`, `images/` and `manifest.json`. The iOS app exports
bundles directly. The command-line tools can reconstruct photos on a Mac and package finished models.

**Status of the facts below (2026-10-27).** This first pass comes from the author's own knowledge
of these tools. It was **not** re-checked against vendor pages in this session because the budget
was cut short. Prices, limits and terms of cloud services change often: check each `verify:` item
before anyone commits money or customer photos. What was checked in the sandbox: Ubuntu 24.04
ships `colmap 3.9.1` in `universe` (`apt-get install colmap` works, CPU build without CUDA). There
is no Docker daemon and no GPU here, so OpenMVS and dense reconstruction were not run.

## Why bikes are hard

| Property | Effect on photogrammetry | Mitigation |
| --- | --- | --- |
| Thin parts (spokes ~2 mm, cables, chain) | Few pixels wide, so few features. Dense MVS fills them in or drops them. Meshes come out with webbed wheels or no spokes. | Close passes at the wheels; accept "disc" wheels or model spokes procedurally later; splats handle them better than meshes. |
| Glossy / metallic paint, chrome | Highlights move with the viewpoint, which breaks feature matching and creates holes and bumps. | Diffuse, overcast-like light (softboxes, cloudy day, shade); polarizer; dulling / 3D-scanning spray (AESUB Blue vanishes in about 4 h) on matte-safe parts only, never without the shop's OK. |
| Black tyres, black carbon | Low texture, so few features. | More light; textured backdrop and floor so the camera poses still solve. |
| Size ~1.7 × 1 m, open structure | Background visible through the frame; masking matters. | Plain backdrop or a turntable; object masking (Object Capture does it, COLMAP does not). |
| Symmetric sides | Matching can confuse the left and right sides. | Overlapping rings, top-down ring, markers/props on the floor. |

## Options

| Option | Input | Runs on | Thin parts | Gloss | Output | Cost | Verdict |
| --- | --- | --- | --- | --- | --- | --- | --- |
| **Apple Object Capture** (`PhotogrammetrySession`, RealityKit) | Any folder of JPEG/HEIC/PNG (not only iPhone photos); depth and gravity help if present | macOS 12+ (detail levels `.reduced` … `.raw`; Apple silicon or a Mac with a capable GPU), iOS 17+ on device | Fair; better with close passes | Fair | USDZ (textured), poses via `.poses` request (macOS 14 / iOS 17+), automatic object masking | Free with a Mac | **Default** |
| **COLMAP** (SfM + MVS) + **OpenMVS** (densify, mesh, refine, texture) | Any images; video via frames | Linux/macOS/Windows; Docker; SfM fine on CPU; COLMAP dense *needs* CUDA, OpenMVS dense runs on CPU (slow: tens of minutes to hours for 150 × 12 MP) | Poor to fair | Poor | PLY/OBJ + texture; camera poses (`cameras/images/points3D`) | Free (BSD / AGPL for OpenMVS) | **Fallback** (Linux, server, no Mac) |
| **Meshroom / AliceVision** | Images | Linux/Windows, CUDA needed for depth maps | Poor to fair | Poor | OBJ + texture | Free (MPL2) | Worse than COLMAP + OpenMVS for automation; skip |
| **Gaussian splatting** (nerfstudio `splatfacto`, gsplat, Postshot; apps: Polycam, Luma, Scaniverse, KIRI Engine) | Video or images, plus SfM poses (COLMAP) | NVIDIA GPU for training (minutes); phone apps do it in the cloud or on device (Scaniverse) | **Good** (looks right, not a clean mesh) | **Good** (view-dependent color) | `.ply` / `.spz` splats; no clean mesh | Free (open source) / app plans | **Photoreal option**: needs splat viewer support (ROADMAP M6) |
| **Cloud photogrammetry APIs**: KIRI Engine API (photo scan + 3DGS), Luma API, Polycam, RealityCapture / RealityScan (Epic) | Upload photos/video | Vendor cloud / Windows desktop | Varies | Varies | GLB/OBJ/USDZ/PLY | Per-scan credits or seat plans. verify: current price per model, upload limits (images, video length, resolution), commercial-use and data-retention terms, whether customer photos may train their models | Good for "no Mac, no GPU"; needs account + budget + terms review |
| **AI image-to-3D**: TRELLIS (Microsoft, MIT), Hunyuan3D 2.x (Tencent), Tripo, Meshy | 1–4 photos | GPU (open models) or SaaS | **Invents** geometry | Invents | GLB | Free / SaaS credits | Not for a sales model of *this* bike. OK for placeholders, catalog thumbnails or "illustrative" models clearly labeled as such |

Notes:

- Object Capture is the only option with **automatic object masking** built in, which matters for
  the "background-free" goal. With COLMAP the bundle needs masking (rembg / U²-Net on the
  photos before MVS, or cropping the mesh to the dominant cluster after).
- `PhotogrammetrySession` takes a folder URL of images from any camera. EXIF focal length helps.
  Depth and gravity metadata (iPhone LiDAR HEIC) improve scale and orientation. Without them the
  scale is arbitrary and the model may come out tilted, so auto-orient (ROADMAP M2) becomes required.
- COLMAP poses are world→camera with OpenCV axes (+X right, +Y down, +Z forward). The viewer
  wants camera→model with camera looking down -Z, +Y up. So:
  `T_c2w = inverse([R|t]) = [Rᵀ | -Rᵀt]`, then flip the camera's Y and Z axes:
  `pose = T_c2w · diag(1, -1, -1, 1)`. COLMAP quaternions are `QW QX QY QZ` (Hamilton,
  world→camera).
- Splats need a viewer path (Spark / `@sparkjsdev/spark`) and a crop box; pins and areas still work
  because they only need a surface to raycast against (a proxy mesh or splat-depth picking).

## Recommendation

1. **Default: Object Capture on a Mac** (`tools/reconstruct/macos/` Swift CLI over an image folder,
   then package to `bike-capture/1` with `poses.json` from the `.poses` request). It is free, gives the
   best masked, textured mesh for this object class, and works with photos from any camera and
   with frames pulled from a video. Detail `.raw` then [`web-model.mjs`](#web-model) for the sharpest web model; `.full` when there is no time to bake.
2. **Fallback: COLMAP + OpenMVS in Docker** (Linux / CI / a rented GPU box) for when no Mac is
   available: same `ingest` → `reconstruct` → `package` flow, plus mesh cropping to the bike.
   Expect worse wheels and paint.
3. **Photoreal later: Gaussian splats** from the same video (COLMAP poses + gsplat/nerfstudio, or
   Polycam/Luma/Scaniverse export) once the viewer loads `.spz`/`.ply` splats.
4. **Cloud API** only after the owner picks a vendor, a budget and accepts its data terms.
5. **AI image-to-3D**: never as "the bike". Only for placeholders, clearly labeled.

## Capture protocol (photos)

- **Setup**: bike on a stand or a turntable, wheels off the ground or the kickstand hidden; plain
  matte backdrop that differs from the paint; textured floor or newspaper so the poses solve;
  soft, even light (two softboxes at 45°, or overcast outdoors), no direct sun, no flash.
- **Camera**: any camera ≥ 12 MP; fixed zoom (no zooming between shots); f/8–f/11 for depth of
  field; ISO as low as possible; shutter ≥ 1/125 s handheld (tripod: anything); lock focus and
  exposure per ring; RAW+JPEG or high-quality JPEG; no portrait mode or beauty filters.
- **Shots: 120–200** total, 70–80 % overlap between neighbors:
  - Ring 1, hub height (~0.35 m), distance ~1.5–2 m: 36–48 shots (every 7.5–10°).
  - Ring 2, saddle height (~0.9 m), looking slightly down: 36–48 shots.
  - Ring 3, high (~1.6 m), looking down at 45°: 24–36 shots.
  - Close-ups (0.4–0.6 m), 4–6 shots each, overlapping each other: drivetrain (both sides of the
    rear derailleur, chainring), fork crown and dropouts, cockpit (bar, stem, shifters), saddle and
    seat clamp, each wheel hub and a sector of spokes from both sides.
- **Turntable vs walk-around**: turntable with a fixed camera is fastest and steadiest, but the
  background must stay out of frame or be masked (static background + rotating bike confuses SfM).
  Walk-around works anywhere and is better for the floor features. Object Capture handles both.
- **Reflective paint**: polarizer on the lens (and ideally on the lights), more diffuse light, or a
  removable dulling spray if the shop agrees. Record which one you used in the manifest notes.

## Capture protocol (video)

- **4K (3840×2160) at 30 fps**, or 60 fps if the light allows a fast shutter; HEVC or H.264,
  **not** HDR / Dolby Vision (tone mapping varies between decoders); lock exposure and focus;
  stabilization on; no zooming.
- **Shutter speed ≥ 1/250 s** (set it in a pro camera app such as Blackmagic Camera; the stock iOS app
  picks it automatically), otherwise motion blur kills features on spokes and cables.
- **Slow orbit**: about 60–90 s per ring (≈ 4–6°/s), three rings as above, then slow passes over
  the close-up areas. 3–5 minutes of footage in total.
- The `ingest` step extracts frames, keeps the sharpest frame per short time window (variance of the
  Laplacian) and only adds a frame when the view has changed enough, aiming for 80–200 frames.

## Ingest

```sh
node tools/reconstruct/cli.mjs ingest bike.mov -o work/bike --target 150
node tools/reconstruct/cli.mjs ingest bike.bikecapture.zip extra-photos/ -o work/photos
```

Use Node 22.18 or later. Recording and video input need `ffmpeg` on PATH. Video also needs
`ffprobe`. Choose a new or empty output directory. The CLI writes frames to `<out>/images/`
and the report to `<out>/ingest.json`.

- **MOV or MP4.** Ingest samples up to 8 frames per second at low resolution. It splits the
  clip into even time windows and keeps the sharpest candidate in each window that clears
  the Laplacian variance threshold and looks different from the last kept frame.
  `--target` is the maximum per video (150 by default, clamped to 80–250).
  `--min-sharpness` adjusts the cutoff (default 20). Ingest saves the selected frames as
  full-resolution, upright JPEGs named `frame_00001.jpg` and up.
- **Photo folder.** Ingest copies HEIC, HEIF and JPEG files as supplied. It skips byte-identical
  repeats across photo folders by default. `--keep-photos` includes those repeats.
- **iOS capture ZIP.** Ingest copies the original `images/` files byte for byte, preserving any
  depth and gravity data in the HEICs. It copies `manifest.json` and any `poses.json` to the
  output root for one bundle or to `inputs/<input number>/` for several bundles.
- **iOS recording ZIP.** Give the recording as the sole input. Ingest keeps every normally
  tracked JPEG above the sharpness threshold (default 20), even if two views look alike.
  It drops limited-tracking frames and reports both drop counts. It stages the kept frames,
  their original depth and confidence bytes in `depth/`, and their unchanged pose samples
  in a filtered `poses.json`. `--target` applies only to video.

The report lists candidate and kept counts per input, drops by reason, and the minimum,
maximum and mean candidate sharpness for video and recordings. It records kept frame times
and shows the filename mapping if input photo names overlap. Bundle poses also give an
estimated horizontal angle span based on camera headings, with the widest gap between headings.
For the Mac backend, use the report's `ordering` value with `--ordering`. Use `sequential`
for video-only runs and recording bundles, and `unordered` for still photo inputs.

Record at 4K and 30 fps with exposure locked if possible. Walk a slow horseshoe around
the bike and keep it in frame. Cover the remaining side with another slow pass so adjacent views
overlap. If ingest reports too few sharp frames, walk slower or record a longer clip.

## Pipeline (`tools/reconstruct/`)

```
ingest      photos/ and/or videos → frames/ (sharp, deduplicated, EXIF-upright JPEG ≤ 3000 px) + coverage report
reconstruct --backend object-capture|colmap   frames/ → model + camera poses
package     → bike-capture/1 zip: model.glb (or .usdz), poses.json (viewer convention), images/*.jpg, manifest.json
            (source: "photos"|"video", backend), optional mesh crop to the dominant object
```

**Built so far** (`node tools/reconstruct/cli.mjs --help`):

- `reconstruct --images <dir> -o <model.usdz>` runs [Object Capture on the Mac](#object-capture-on-the-mac).
- `poses --colmap <sparse_model> [-o poses.json]` (`colmap.mjs`): reads COLMAP's TXT or binary model directly (TXT wins when both are present; no `model_converter` step needed) and writes
  `bike-poses/1`. Samples are ordered by image name, `file` is the image basename, and each sample
  keeps the real intrinsics as `camera` (pixels; `SIMPLE_*`/`RADIAL*` models give fx = fy = f;
  distortion is not kept). The model frame is COLMAP's world frame (arbitrary scale and up), which
  OpenMVS keeps for the mesh, so the viewer's auto-orient stands the bike up.
- `package --model <glb|usdz|ply> --images <frames> (--colmap <dir> | --poses <file>) --source photos|video --backend <b> [--name] [-o]`
  (`package.mjs`): flat zip with `manifest.json`, `model.<ext>`, `poses.json`, `images/*.jpg`
  (stored, not deflated). It refuses non-JPEG frames, duplicate names and poses whose image is missing.
- Tests (`apps/web/test/reconstruct.test.ts`): COLMAP text synthesized from the fixture's ground-truth
  cameras (via COLMAP's own `x = R·X + t` definition, with shuffled image ids and sign-flipped
  quaternions) must convert back to the same transforms, project points to the same pixels in the
  converted three.js camera, and package into a zip that the viewer's `readCaptureBundle` opens with
  every pose matched to its photo.

Status and the next steps are in [ROADMAP.md](../ROADMAP.md) (Milestone 1.5). For the commands to try
COLMAP on Linux today (a CPU-only sparse model, enough to check the poses):

```sh
sudo apt-get install colmap ffmpeg            # Ubuntu 24.04: colmap 3.9.1
ffmpeg -i bike.mp4 -vf "fps=2,scale=1920:-2" frames/%05d.jpg
colmap automatic_reconstructor --workspace_path work --image_path frames --dense 0 --use_gpu 0
node tools/reconstruct/cli.mjs poses --colmap work/sparse/0 -o work/poses.json
```

For a dense textured mesh use OpenMVS (`InterfaceCOLMAP` → `DensifyPointCloud` → `ReconstructMesh`
→ `RefineMesh` → `TextureMesh`) from its Docker image, or COLMAP's dense steps on a CUDA machine.

## One-command rebuild

Run this from the repo after installing dependencies. You need Node 22.18 or later and a Mac
that supports Apple Object Capture, running macOS 14 or later with Xcode selected. Install
`ffmpeg` for recording bundles and video. Video also needs `ffprobe`.

```sh
bun run rebuild -- capture.bikecapture.zip -o capture-full.bikecapture.zip
# Video or photo folders work too.
node tools/reconstruct/cli.mjs build orbit.mov -o orbit.bikecapture.zip --target 150
```

The command stages original photos or selects sharp recording or video frames, then runs RealityKit at
`full` detail. Choose `--detail reduced` for a smaller bundle, or `--detail raw` for offline
processing or archiving. Use `--name` to set the viewer title, `--sensitivity high` for
low-feature photos, or `--no-masking` to let background features contribute. Use
`--min-sharpness` to adjust the cutoff for recording or video frames.

For an iPhone bundle, the rebuild keeps its name, device, capture mode, checklist, original
photos, and browser JPEGs. It gives the new bundle its own timestamp so the viewer opens
it as a fresh scene.

A recording bundle starts with JPEGs and LiDAR data from the iPhone. In sequential mode the Mac
passes each aligned Float32 depth map and camera-frame gravity vector to RealityKit. It masks out
low-confidence and invalid depth pixels. RealityKit can use depth to recover metric scale.
Use `--no-depth` to compare the same frames and gravity without LiDAR depth. Keep the source ZIP
if you need the original ARKit poses and depth again. The rebuilt ZIP contains the new model,
posed JPEGs and the original recording's app version, mode and checklist. [Apple's depth input reference](https://developer.apple.com/documentation/realitykit/photogrammetrysample/depthdatamap)

The Mac model has its own coordinate frame. The rebuilt `poses.json` uses the Mac camera
transforms and matches them to the original JPEGs by filename. For photos without a browser
copy, the command makes an upright JPEG at up to 2048 pixels on the long edge.

The report at `<out>.report.json` includes the viewer's bundle-reading check, mesh triangle
and vertex counts, X/Y/Z bounds in meters, and the number of packed textures bound to the mesh.
It also gives the input and pose counts, Object Capture warnings, and estimated azimuth
coverage. For recordings, it counts depth maps and valid pixels supplied to RealityKit
and how many of those frames have output poses. RealityKit reports poses but exposes no
per-pixel depth contribution. Texture inspection checks the asset bindings. Open the bundle
to check the texture appearance and the completeness of thin parts such as spokes. A **usable with
warnings** verdict still writes the bundle. **Failed** exits nonzero.

Use `--work <dir>` to retain staged photos and checkpoints. To resume an interrupted run,
repeat the command with the same inputs and settings, pointing `--work` at the path printed
when the run started. Resume uses the staged copies. Choose a new work directory for changed
inputs or concurrent runs. By default, the command cleans up its temporary work directory
after success. `--keep-work` retains it.

## Web model

`tools/reconstruct/web-model.mjs` turns a dense rebuild (a `raw` or high `.custom` USDZ, or a GLB) into the
model the site publishes: sharp up close, light enough for a phone. It needs Blender (`/Applications/Blender.app`,
`--blender <path>` or `BLENDER`) and, for KTX2, Basis Universal's `basisu` (`brew install basis_universal`).

```sh
node tools/reconstruct/web-model.mjs model.usdz bike.glb --params crop.json        # 150k triangles, KTX2
node tools/reconstruct/web-model.mjs model.usdz bike.glb --triangles 100000 --work /tmp/wm   # keep the maps
```

What it does (Blender part: `tools/reconstruct/web-model/bake.py`):

1. **Crop and stand up.** `crop.json` (all optional) holds a `transform` `{R, t}` from the file's frame to the
   bike frame (x forward, y up, z drive side; `R` may carry a uniform scale), a `box` `{min, max}` in that frame
   (so an oriented box of the input), a `ground` height below which triangles are dropped, and
   `keepNear` `{model, distance}`: keep only what lies within `distance` meters of an earlier model in the bike
   frame, which re-uses a crop that was already checked. Small loose pieces go (`minComponent`, default 2% of
   the largest). The result is centred on X/Z with its lowest point on y = 0.
2. **Simplify** to `--triangles` (default 150k) with Blender's edge-collapse decimation, after welding the
   importer's UV-seam splits. UVs are thrown away first, so seams don't constrain the silhouette.
3. **New bike-only atlas and bakes.** Smart UV Project, then a tight pack (2 px gutters at the color size).
   From the dense mesh: base color at `--color-size` (4096²), a tangent-space normal map at `--normal-size`
   (2048²; the dense mesh's 3 mm edges are already resolved at ~1 mm per texel), and ambient occlusion at
   `--ao-size` (2048², 15 cm reach). Rays start 4 mm out from the simplified surface; texels that missed get a
   second pass from 16 mm out. Normals still turned more than 84° are flattened, and AO is computed on the
   simplified mesh itself, ignoring texels occluded within 2 mm (thin rotors and chainrings rebuilt as
   overlapping layers): both used to show up as black blotches.
4. **Encode** with `tools/optimize-glb.mjs`: KTX2 per texture use (UASTC for the normal map, ETC1S for color
   and AO, all with mips), Meshopt geometry, tangents kept. It prints the download size and the GPU memory a
   phone needs for the textures; `--textures png` skips KTX2.

The work directory keeps `job.json`, the low mesh, the three PNG maps, `report.json` (triangles at each step,
atlas use, re-baked texels) and `summary.json` (adds download bytes and per-texture GPU memory).

Measured on the Bombtrack Hook (`raw` rebuild, 1.27M triangles, 471k on the bike; Blender 5.1 on an M4 Pro,
about 100 s): see [CAPTURE-QUALITY.md](CAPTURE-QUALITY.md#web-model-v2-measured). 100k, 150k and 250k
triangles looked the same at the close views once the normal map was on (250k used less of the atlas, 35%, and
baked one bad patch), so 150k is the default.

Known limits: Blender's packer fills about 40% of the atlas on a photogrammetry mesh (56% with no gutters), so
a 4096² atlas gives the bike ~0.5 mm per texel, not the 0.4 mm a tighter packer (xatlas) would. Dense rebuilds
have no roughness map: the material gets a constant `roughness` (crop.json, default 0.6).

## Object Capture on the Mac

Use macOS 14 or later on a Mac that supports Object Capture, with Xcode 15 or later selected for
command-line builds. Point the tool at the extracted `images/` directory from the iPhone capture.
Keep the original HEIC files so RealityKit can use their embedded depth and gravity metadata.
A folder of JPEGs from another camera or an ordered set of video frames also works.

```sh
node tools/reconstruct/cli.mjs reconstruct --images capture/images -o rebuilt/model.usdz \
  --poses-out rebuilt/poses.json --checkpoint rebuilt/checkpoint
```

The wrapper builds the Swift executable on first use. Use new output paths when you run it again.
Pass `--help` to see the same options on the standalone `bike-reconstruct` executable.

| Option | Effect |
| --- | --- |
| `--images <dir>` | Folder of source photos for the Node wrapper. Pass this as the first positional argument when running `bike-reconstruct` directly. |
| `-o <model.usdz>` | Where to write the textured USDZ. The wrapper also accepts `--out`. |
| `--recording` | Point `--images` at a staged recording folder with `images/`, `depth/` and `poses.json`. Uses sequential ordering and gravity from ARKit. |
| `--no-depth` | Runs the recording path with gravity and no depth input. |
| `--backend object-capture` | Selects the wrapper's default reconstruction backend. |
| `--detail preview\|reduced\|medium\|full\|raw` | Defaults to `full`. Use `preview` for a quick check, `full` as the web source before GLB conversion and optimization, and `raw` only for archiving. |
| `--ordering unordered\|sequential` | Defaults to `unordered`. Use `sequential` for video frames with filenames in capture order. |
| `--sensitivity normal\|high` | Defaults to `normal`. Try `high` when photos have few distinct features. |
| `--no-masking` | Disables automatic object masking and lets background features contribute to the reconstruction. |
| `--poses-out <poses.json>` | Writes `bike-poses/1` camera-to-model transforms and image basenames. RealityKit's pose result exposes transforms and URLs. |
| `--checkpoint <dir>` | Stores RealityKit checkpoints. Reuse the directory with the same input photos and settings to try another detail level. |
| `--json` | Writes one event per line to stdout, followed by a summary. Progress and diagnostics go to stderr. |

In the summary, `images` counts source files and `skipped` counts unique IDs in invalid or skipped
sample events. With `--poses-out`, `used` counts recovered poses. Otherwise a successful run estimates
`used` as `images - skipped`. The stitching warning can indicate additional photos without poses.

An M4 Pro Mac with 24 GB RAM, macOS 26.7.3 and Xcode 27.2 reconstructed 72 rendered bike photos
at 1600 × 1200 with masking and pose export enabled. Preview and reduced used JPEGs. For the
full-detail run, six of the same views were encoded as HEIC.

| Detail | Reconstruction | Peak process memory | USDZ size | Skipped |
| --- | ---: | ---: | ---: | ---: |
| `preview` | 21.7 s | 1.30 GB | 1.73 MB | 0 |
| `reduced` | 22.7 s | 1.31 GB | 9.02 MB | 0 |
| `full` | 22.1 s | 1.42 GB | 17.83 MB | 0 |

Peak process memory comes from `/usr/bin/time -l`. Full-resolution iPhone sets can take longer
and use more memory, especially at `full` or `raw`. See [Apple's detail-level reference](https://developer.apple.com/documentation/realitykit/photogrammetrysession/request/detail).

## Owner decisions

See [MANUAL-STEPS.md](MANUAL-STEPS.md#photos--video--3d). In short: a Mac (Apple silicon) for the default path;
whether to pay for a cloud API (which vendor, monthly budget, OK with its data terms for
customer bikes); a GPU box (rented or owned) for COLMAP dense / splats; whether dulling spray is
acceptable on customer bikes.
