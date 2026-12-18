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
   with frames pulled from a video. iOS recordings rebuild at a dense `.custom` detail inside an automatic bike box
   ([below](#recordings-dense-mesh-bike-box-high-confidence-depth)); other photo sets at `.full`. For the sharpest web
   model, rebuild at `.raw` (551k triangles in the box on the Bombtrack Hook) and run [`web-model.mjs`](#web-model),
   which simplifies it and bakes normal and AO maps.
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

The command stages original photos or selects sharp recording or video frames, then runs RealityKit.
iOS recordings default to `custom` detail inside an automatic bike box ([below](#recordings-dense-mesh-bike-box-high-confidence-depth));
other inputs default to `full`. Choose `--detail reduced` for a smaller bundle, or `--detail raw` for offline
processing or archiving. Use `--name` to set the viewer title, `--sensitivity high` for
low-feature photos, or `--no-masking` to let background features contribute. Use
`--min-sharpness` to adjust the cutoff for recording or video frames.

For an iPhone bundle, the rebuild keeps its name, device, capture mode, checklist, original
photos, and browser JPEGs. It gives the new bundle its own timestamp so the viewer opens
it as a fresh scene.

A recording bundle starts with JPEGs and LiDAR data from the iPhone. In sequential mode the Mac
passes each aligned Float32 depth map and camera-frame gravity vector to RealityKit. It masks out
depth pixels below the chosen confidence and invalid ones. RealityKit can use depth to recover metric scale.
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
per-pixel depth contribution. Each run records its settings (`detail`, `custom`, `depthConfidence`),
the `box` it used, and for the model the median edge length (`medianEdgeMeters`), the size along the box's
axes (`orientedSizeMeters`: length, height, width) and `trianglesOnObject` (all of them when the box
cropped the run). Texture inspection checks the asset bindings. Open the bundle
to check the texture appearance and the completeness of thin parts such as spokes. A **usable with
warnings** verdict still writes the bundle. **Failed** exits nonzero.

Use `--work <dir>` to retain staged photos and checkpoints. To resume an interrupted run,
repeat the command with the same inputs and settings, pointing `--work` at the path printed
when the run started. Resume uses the staged copies. Choose a new work directory for changed
inputs or concurrent runs. By default, the command cleans up its temporary work directory
after success. `--keep-work` retains it. `--resume` (with `--work`) also reuses a model that
RealityKit already finished in that work directory with the same settings, see [checkpoints](#checkpoints-and---resume).

### Recordings: dense mesh, bike box, high-confidence depth

These defaults come from the first real bike ([CAPTURE-QUALITY.md](CAPTURE-QUALITY.md)): `full` detail
melted it, the whole yard was rebuilt around it, and wrong LiDAR depth added drips.

**Detail.** `custom` with `--max-polygons 250000`, `--texture-size 8192` and diffuse, normal and
ambient-occlusion maps (`--texture-maps`, also `roughness`, `displacement` or `all`), written as PNG
(RealityKit's `CustomDetailSpecification`, macOS 14+). `full` spreads its 250k triangles over the whole
reconstruction: the Bombtrack Hook got about 80k of them (6.5 mm edges) and looked melted. With the bike box
all 250k land on the bike, and RealityKit bakes normal and AO maps from its dense internal mesh. 250k is also
the most `custom` makes: asked for 1,500,000 on macOS 26.7.3, RealityKit returned exactly 250,000 triangles,
while a 5,000 budget gave exactly 5,000. For the densest geometry use `--detail raw` (the box applies too),
which keeps RealityKit's undecimated mesh but bakes only diffuse textures. The web step simplifies either
for phones.

**Bike box.** Before RealityKit starts, `box.mjs` estimates an oriented box from the recording's ARKit
poses and LiDAR depth (medium and high confidence, every second pixel), in ARKit's frame (meters, +Y up):

- *Centre*: the point closest to every camera's optical axis, moved onto the bike's centre plane.
- *Heading*: the 1° step and 2 cm offset whose 12 cm wide, 1.7 m long band holds the most depth points
  25 cm to 1.2 m above the floor within 1 m of the centre. Points next to a wall don't count.
- *Floor*: the densest 1 cm level layer of depth below the centre that reaches more than 1 m from it;
  gravity makes it level. With no floor in view, the bottom goes 2 cm under the lowest depth point.
- *Size*: 2.1 × 1.35 × 0.8 m (length × height × width) with its bottom 1 cm above the floor, so tyre
  bottoms stay. Each end and side stops 1 cm before the nearest wall, but never shorter than 1.5 m or
  narrower than 0.6 m.
- *Walls*: 10 cm cells with depth both 1.4–2.5 m up and 1.2–1.4 m up, so they come down past the top of
  any bike. Shelves and bikes hung on a garage wall only show above that, and don't count: in the first
  alpha.1 recording (a garage) they ended the box at ±0.80 m and cut both tyres of a 1.67 m bike.

The Mac tool asks RealityKit for the camera poses first, fits ARKit → RealityKit from the camera pairs
(rotation from the pose pairs, scale and offset from the camera centres), turns the box into RealityKit's
frame and requests the model with `Request.Geometry(orientedBounds:)` on the same session. RealityKit turns
an oriented box about the box's own centre, which a synthetic run confirmed. The report has the box in both
frames, the fit (`scale` should be 1.00: the model is metric) and the `--obb` value.

Override it with `--obb=cx,cy,cz,length,height,width,yawDegrees` in the ARKit frame (meters; the yaw turns
the box's length axis from +X toward −Z about +Y; write `--obb=` because values can start with `-`), or
rebuild the whole scene with `--no-auto-box`. Limits: a tyre touching a wall loses its tip or keeps a sliver
of wall, anything lower than 1.2 m beside the bike stays in the box (a stand or floor rack: the web step's
`remove` boxes take it out), ground higher than the floor around the
bike stays as a sheet (the web step's [ground cleanup](#ground-cleanup) removes it), and a bike on a stand
higher than about 20 cm needs `--obb`.

**Depth confidence.** `--depth-confidence high` (default) passes only ARKit's confidence-2 pixels, the
others become NaN. `medium` adds confidence 1 (the old behaviour) and `off` passes all valid depth. On the
Bombtrack Hook 88% of the bike's depth pixels were low confidence and 81% of the fork's depth was wrong.
High-confidence depth lands mostly on the floor and walls, which is enough for metric scale: the fit's
`scale` checks it, and the build warns when it is more than 2% off.

**Measured on the Bombtrack Hook** (309 frames at 3840 × 2160, M4 Pro with 24 GB, macOS 26.7.3). The box came
out as `--obb=-0.6231,-0.6256,-0.2223,1.8,1.35,0.6665,35`: heading within 1° of the hand crop, and the rear end
trimmed by the wall.

| Run | RealityKit time | Triangles on the bike | Median edge | Maps | Bundle |
| --- | ---: | ---: | ---: | --- | ---: |
| Before: `full`, no box, medium + high depth | 18.4 min | ~80k (250k over a 4.9 × 2.6 × 5.0 m yard) | 6.5 mm | diffuse, normal, AO, roughness, displacement | 1.42 GB |
| Default: `custom`, box, high depth | 15.8 min (6.2 posing) | 250,000 | 4.4 mm | 8K diffuse, normal, AO | 1.25 GB |
| `--detail raw`, box, high depth | 17.7 min (6.3 posing) | 551,038 | 3.1 mm | 2 diffuse atlases | 1.21 GB |

In both boxed runs the ARKit → RealityKit fit has a scale of 0.991–0.992 with an 8.3–8.4 mm median camera
residual: RealityKit's scale agrees with ARKit's to within 1%. The bars measure 0.51 m and the bike stands about 1.1 m tall.

- **Wall:** gone. The rear tyre touches it and loses its last ~4–5 cm.
- **Floor:** cut cleanly under the middle of the bike, and the tyre bottoms stay.
- **Lawn:** the yard is 5–9 cm higher under and in front of the front wheel and 1–4 cm higher behind the
  rear one, so a ground sheet stays there until the web step's [ground cleanup](#ground-cleanup).

### Checkpoints and `--resume`

RealityKit writes checkpoints only for folder inputs. A recording reaches it as a sequence of
`PhotogrammetrySample`s (each with its depth map and gravity), and for such a session RealityKit leaves
`checkpointDirectory` empty, which is why the first rebuild's checkpoint folder was empty. Measured with
synthetic recordings (empty after 6 runs) and the real one. So a recording rerun at other settings
reconstructs from scratch: the `raw` rerun above repeated all 6.3 minutes of posing. The build no longer
passes a checkpoint for recordings.

For photo and video folders the build keeps one `checkpoint/` per work directory, since RealityKit keys
its entries by input and settings. A folder session fills it during preprocessing and alignment and keeps
it after success. In a test with the 309 real frames as a folder, a second session at another detail level
still repeated preprocessing and image alignment, so it doesn't save time across detail levels.

`--resume` needs `--work`. It reuses the staged frames and, when an earlier attempt in that work directory
finished RealityKit with exactly the same settings (`run-*/settings.json`), that model and its poses: a run
that failed after RealityKit, or a re-package, takes seconds instead of 20 minutes. Re-packaging the
Bombtrack Hook that way took 31 s. Other settings reconstruct again.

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
   frame, which re-uses a crop that was already checked. `remove` is a list of `{min, max}` boxes in the bike
   frame whose triangles go, for a stand or a floor rack the bike box keeps. Small loose pieces go
   (`minComponent`, default 2% of the largest), which takes the rack's feet once the boxes cut them off. `groundCleanup` removes ground that isn't level ([below](#ground-cleanup)). The result is
   centred on X/Z with its lowest point on y = 0.
2. **Simplify** to `--triangles` (default 150k) with Blender's edge-collapse decimation, after welding the
   importer's UV-seam splits. UVs are thrown away first, so seams don't constrain the silhouette.
3. **New bike-only atlas and bakes.** Smart UV Project, then a tight pack (2 px gutters at the color size).
   From the dense mesh: base color at `--color-size` (4096²), a tangent-space normal map at `--normal-size`
   (2048²; the dense mesh's 3 mm edges are already resolved at ~1 mm per texel), and ambient occlusion at
   `--ao-size` (2048², 15 cm reach). Rays start 4 mm out from the simplified surface; texels that missed get a
   second pass from 16 mm out. Normals still turned more than 84° are flattened, and AO is computed on the
   simplified mesh itself, ignoring texels occluded within 2 mm (thin rotors and chainrings rebuilt as
   overlapping layers): both used to show up as black blotches.
4. **Spokes** (optional, [below](#added-spokes)): a separate glossy-black mesh with no textures.
5. **Encode** with `tools/optimize-glb.mjs`: KTX2 per texture use (UASTC for the normal map, ETC1S for color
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

### Added spokes

Photogrammetry can't rebuild wire spokes: they are 2 mm thin and seen against a different background in every
photo. The rebuild leaves hollow wheels with broken stubs on the rim. `spokes` in `crop.json` replaces those
stubs with real spoke geometry, one entry per wheel, in the bike frame:

```json
"spokes": [{ "hub": [-0.491, 0.344, -0.015], "axis": [-0.03, 0.01, 1], "rim": 0.29, "flanges": [-0.034, 0.019] }]
```

- **Required:** `hub` (the axle centre), `axis` (toward the drive side, any length) and `rim` (where spokes end:
  about 1 cm past the rim's inner surface, so they disappear into it).
- **Optional:** `count` (32), `cross` (3; 0 laces radially), `flanges` (the two flanges' positions along the axis,
  relative to the rim plane, default ±3 cm; a rear wheel's drive-side flange sits nearer the middle),
  `flangeRadius` (25 mm), `thickness` (2 mm) and `phase` (degrees, turns the pattern).
- **Lacing:** holes alternate between the flanges, half a hole apart, and on each flange spokes alternate
  leading and trailing. Every rim hole gets exactly one spoke.
- **Stub cleanup:** the bake first empties each wheel's spoke zone: a 4 cm slab of the wheel plane, from
  0.4 × `rim` to 15 mm inside it. Hubs, cassettes and rotors sit inside 0.4 × `rim` or outside the slab.
  Nearer the hub, from 15 mm outside the flanges to 0.4 × `rim`, it removes only thin sheets between the two
  spoke cones (the normals in an 8 mm cube cancel out), so a rotor or caliper outside the cones stays.
- **Round tyres:** a tyre underside the floor or a stand hid is rebuilt from a clean arc of the same tyre, turned
  about the tyre's own axle (fitted from the clean sectors). Only sectors within 60° of straight down that lack
  surface or end short are replaced, and the copies keep the dense model's texture coordinates. `"roundTyres":
  false` in `crop.json` turns it off, for a mudguard over most of a wheel.
- **Output:** spokes are their own node, `spokes (added)`, so they can be told apart from captured geometry.
  A 32-spoke wheel adds 384 triangles.

Read the values off the rebuild: fit the tyre ring for the hub and wheel plane (a steered front wheel has its own
axis), find the rim's inner surface as the radius where the wheel-plane slab fills up, and count spokes in a
photo (a quarter wheel against a plain wall is enough).

### Ground cleanup

A flat box bottom can't follow a yard that isn't level, so a sheet of lawn stays around the tyres.
`"groundCleanup": true` in `crop.json` removes it in the bike frame (so the `transform` has to stand the bike
upright first). How it works:

- **Floor samples.** In each 3 cm cell of the floor plan, the lowest triangle facing up (normal y > 0.5) is a
  floor sample.
- **Local floor.** The floor is the lower envelope of the samples, rising at most 0.4 m per m away from each
  one. A cell whose lowest upward face belongs to the bike takes its neighbours' floor instead of its own. That
  covers the rim bed above a tyre's contact patch, where the grass is hidden, and a chainstay over ground the box
  already cut.
- **Removal.** Upward-facing triangles within 2.5 cm of that floor go. Then every connected piece that never
  rises 10 cm above the floor goes too, which takes the grass tufts and the lawn's sides.
- **Tyres stay.** Their bottoms face down or sideways, and the rim bed sits 6.5 cm or more up.

The defaults can be overridden as `{cell, band, slope, rise, up}` (meters, normal y). The Blender self-test
checks this on a synthetic wheel sunk into a bumpy, sloping lawn with no lawn under the tyre.

On the Bombtrack Hook's `raw` rebuild in the bike box, the lawn was up to 9 cm high and tilted 7° against the
bike's own frame, because the bike leans on its stand. The cleanup removed 132,768 of 551,038 triangles in
1 s, and nothing more than 12 cm up. What stays below 3 cm is all within the tyres' width.

Limits:
- Walls and objects beside the bike aren't ground; the bike box removes those.
- A rim bed lower than `band` above the ground (tyres under ~30 mm) needs a smaller `band`.
- Lawn fused to a tyre's side stays as a small fringe.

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
| `--depth-confidence high\|medium\|off` | Recording depth to pass: confidence 2 only (default), 1 and 2, or all valid pixels. |
| `--obb=cx,cy,cz,length,height,width,yaw` | Recording only: poses the cameras first, then crops the model to this box, given in the ARKit frame ([bike box](#recordings-dense-mesh-bike-box-high-confidence-depth)). |
| `--backend object-capture` | Selects the wrapper's default reconstruction backend. |
| `--detail preview\|reduced\|medium\|full\|raw\|custom` | Defaults to `full` here (`build` uses `custom` for recordings). Use `preview` for a quick check and `raw` for archiving. |
| `--max-polygons`, `--texture-size`, `--texture-maps` | `custom` only: polygon budget (default 250,000, the most RealityKit makes), texture edge 1024–8192 (default 8192), and maps `diffuse,normal,ao` (default), `roughness`, `displacement` or `all`. |
| `--ordering unordered\|sequential` | Defaults to `unordered`. Use `sequential` for video frames with filenames in capture order. |
| `--sensitivity normal\|high` | Defaults to `normal`. Try `high` when photos have few distinct features. |
| `--no-masking` | Disables automatic object masking and lets background features contribute to the reconstruction. |
| `--poses-out <poses.json>` | Writes `bike-poses/1` camera-to-model transforms and image basenames. RealityKit's pose result exposes transforms and URLs. |
| `--checkpoint <dir>` | Stores RealityKit checkpoints for folder inputs. RealityKit writes nothing here for `--recording` ([why](#checkpoints-and---resume)). |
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
