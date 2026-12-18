# Capture quality: why the Bombtrack Hook looks like melted wax

An investigation of the first real bike: an iPhone 18 Pro recording made with app 0.1.0-alpha.0, rebuilt on an
M4 Pro Mac, and published as the Bombtrack Hook in the bike picker (#49). The size, scale and performance are
right; the model looks soft ("melted wax"), has holes, and has no spokes. This page says where each of those
comes from, with measurements, and what to change.

How it was done:
- **Measured on the real data:** a Claude Opus agent analysed per-frame sharpness, exposure, distance, coverage
  per part and depth, and rendered the same views from every stage of the pipeline. It also ran two extra
  rebuilds, one at raw detail and one without depth.
- **Researched in primary sources:** Apple's Object Capture and ARKit documentation, plus the splat tools
  listed in the sources.
- **Private material stays out of the repo:** the comparison images show where the bike was recorded. They
  stay in the owner's `~/Downloads/bombtrack-build/quality/`, and only the numbers are here.

## Short answer

**The recording is mostly fine. The softness is made during reconstruction, and the spokes are dropped there.**

- **The source frames are sharp.**
  - The median edge rise is 1.94 px.
  - At the median distance the frames resolve 0.45 mm per pixel, so a 2 mm spoke is about 4.4 px wide.
  - Spokes are crisp in 114–128 frames.
- **The shape is already melted before any texture.** An untextured render of the raw mesh looks melted:
  - At **full** detail the bike gets about 78–90k triangles, with a 6.5 mm median edge.
  - A **raw**-detail rebuild gives 471k triangles on the bike (3.0 mm edges) and is visibly crisper: chainring
    teeth, cassette, rotor holes, fork edges.
- **No setting brings the spokes back.** Apple's photogrammetry drops wire-thin parts. Neither full nor raw has
  spokes, only stubs at the nipples. A better recording won't fix this.
- **The web step costs detail on top.**
  - The bike fills only 40% of the texture atlas.
  - At 2048² that's 1.0 mm per texel, against 0.45 mm captured; close views keep 54–62% of their fine detail at
    2048 and 75–80% at 4096.
  - The ambient-occlusion and displacement maps were dropped at the crop step.
  - **Fixed for the web model** (v2, [measured below](#web-model-v2-measured)): close views now keep about all of
    the dense rebuild's texture detail, against about half in v1.

## Causes, ranked

| Symptom | Cause | Evidence | Fix |
|---|---|---|---|
| Soft "wax" | **Triangle budget of `full` detail** | 78k tris, 6.5 mm edges vs 471k / 3.0 mm at `raw`; untextured `full` mesh already melted | Rebuild at `raw` (or `.custom` with a high polygon count), then simplify for the web and bake a normal map from the dense mesh |
| Soft "wax" | Glossy paint and black parts under sun | Same point's brightness varies 2.8× (blue paint) and 3.9× (black parts) across views, vs 1.3× for the matte bag, tape and saddle, which look best | Overcast light or shade; lock exposure and white balance |
| Soft "wax" | Web texture size and atlas | Bike uses 40% of the atlas; 2048² keeps 54–62% of close-view detail, 4096² keeps 75–80% | Re-bake a bike-only atlas; ship 4096² (KTX2 to save phone memory). **Done (v2)** |
| Soft "wax" (minor) | Out-of-focus close-ups | 44 of 309 frames soft, mostly cockpit close-ups at 0.2–0.35 m; motion blur is negligible (exposure ≈ 1/1400 s) | Keep close-ups ≥ 0.4 m, or lock focus for close-ups |
| Holes | **Crop cuts** at the ground and the wall | 3.5 of 4.4 m of open edges are at the tyre bottoms; the wall cut removed 830 faces from the rear tyre | Bike ≥ 1 m from walls; automatic bike box instead of a manual crop |
| Holes | Coverage gaps | No frames within ±30° of directly behind; 59% of downward- and 24% of rear-facing surfaces have < 3 views | Add a low pass and a rear pass (if the stand allows) |
| Holes | Thin parts collapse | Cables, lower chain run and levers had 27–60 views each and still collapsed | Reconstruction limit: see spokes |
| No spokes | **Photogrammetry drops wire-thin parts** | Spokes 3.7–4.7 px wide in 114–128 frames; absent in `full` and `raw` | Synthetic spokes from the fitted wheel circles, or Gaussian splats for display |
| Drips on fork and disc | Thin rotor, caliper and fork leg fuse | Rotor rebuilt 3.4–4.2 mm thick (real ~1.8 mm) with 13–18 mm blobs, in every run | Glossy black + no fork close-ups; better light and fork close-ups help; splats render it best |
| Drips (small part) | Wrong LiDAR depth at the fork | Only 2.2% of fork pixels get depth, 81% of it wrong; without depth the blob spread drops from 17.7 to 13.4 mm | Use high-confidence depth only. Depth is still needed for scale: without it the model is 1.52× off |

Checks on the measurements:
- ARKit and Mac poses agree to 6.9 mm and 0.43° (median).
- The projected bike outlines line up with the photos.
- The part masks are hand-drawn boxes, and the exposure estimate is rough. Apple's rebuild may vary between runs;
  that wasn't tested.

## What to change

### Model creation (biggest effect, no new recording needed)
1. **Rebuild at `raw` or a high `.custom` detail**, then make the web model by simplifying that dense mesh and
   **baking a normal map** from it, plus the AO map we were dropping. This keeps the sharper silhouette and
   surface detail at a phone-friendly triangle count. Apple's `.custom` (macOS 14+) sets
   `maximumPolygonCount`, `maximumTextureDimension` and the texture maps.
   - **Rebuild side: done.** Recordings rebuild at `custom` by default, with 250k triangles and 8K diffuse,
     normal and AO maps. 250k is the most `.custom` makes: asked for 1.5M, RealityKit returned exactly 250,000.
     Inside the bike box all of them land on the bike: 250k triangles and a 4.4 mm median edge, against ~80k
     and 6.5 mm before. `--detail raw` in the same box gives 551k triangles and a 3.1 mm edge, without normal
     or AO maps.
   - **Web side: done.** `tools/reconstruct/web-model.mjs` ([RECONSTRUCTION.md](RECONSTRUCTION.md#web-model))
     simplifies and bakes normal and AO from the dense mesh, so a `raw` source works too.
2. **A bike-only texture atlas at 4096²**, in KTX2, so close views keep most of the captured detail without
   256 MB of GPU memory on phones. **Done:** RealityKit now textures only what is inside the bike box, and
   the web step re-bakes a bike-only 4096² atlas in KTX2 (v2 below).
3. **An automatic bike box** from the poses, so nothing is cut at the ground or the wall and runs are bike-only.
   - **Done:** from ARKit poses and LiDAR, mapped into RealityKit's frame once the cameras are posed
     ([how](RECONSTRUCTION.md#recordings-dense-mesh-bike-box-high-confidence-depth)).
   - On the Hook the yard and the wall are gone and the tyre bottoms stay. The rear tyre touches the wall and
     loses its last ~4–5 cm.
   - The yard isn't level: it is 5–9 cm higher under and in front of the front wheel and 1–4 cm higher
     behind the rear one, so a ground sheet stays there. A flat box bottom can't follow that. **Done:** the
     web step's `groundCleanup` follows the local floor and removes it
     ([how](RECONSTRUCTION.md#ground-cleanup), [v3 below](#web-model-v3-measured-not-published)).
4. **High-confidence depth only.** Keep depth for scale, but drop the low-confidence fork and rotor pixels that
   cause drips.
   - **Done:** confidence-2 depth only by default (`--depth-confidence`).
   - The scale stays metric: ARKit and RealityKit cameras agree to a 0.991 scale with an 8.4 mm median
     residual.
5. **Synthetic spokes in the viewer:** draw the spokes as thin cylinders between the fitted hub and rim circles
   (the hub radius is 0.345 m on this bike). It's honest geometry the photos show and photogrammetry can't
   produce. It should be labelled as added, not scanned.

### Recording (app and how-to)
6. **Light:** shade or an overcast day, no direct sun. Glossy paint and black parts are where the wax and the
   whitish streaks come from.
7. **Coverage:**
   - Keep the bike ≥ 1 m from walls and the front wheel straight.
   - Add a **low pass** (undersides) and, if the stand allows, a **rear pass**.
     *App 0.1.0-alpha.1: both are checklist passes (`pass-low`, `pass-rear`) with voice cues, and the checklist opens with this setup tip.*
   - Tick the **close-ups**, especially the fork, which had none.
8. **Close-ups in focus:** stay ≥ 0.4 m, or lock focus and exposure during close-ups. A
   `captureHighResolutionFrame` still on the shutter button would add about 12 MP stills for details
   (iOS 16+; unverified on the 18 Pro).
   *App 0.1.0-alpha.1: below 0.4 m (LiDAR median at the image centre) the shutter warns and saves nothing unless tapped again within
   5 s; otherwise it saves a `captureHighResolutionFrame` still (`highRes: true`) on the existing 4K stream, falling back to the stream
   frame. The still's real size on the 18 Pro is logged and still to be checked.*
9. **Lock exposure and white balance** for the walk (`configurableCaptureDeviceForPrimaryCamera`), so glossy
   parts don't change brightness between frames.
   *App 0.1.0-alpha.1: one second after recording starts, exposure and white balance lock (focus stays continuous) and release on
   Finish or Cancel; diagnostics show "Exposure locked". Nothing happens if the device does not expose a configurable camera.*

### Representation (the only route to real spokes and gloss)
10. **Gaussian splats for display**, with the current mesh kept invisible for pins and areas.
    - **Viewer:** Spark (`@sparkjsdev/spark`) renders splats inside three.js next to meshes.
    - **Training:** Brush or OpenSplat train on Apple silicon from nerfstudio-format input. We can write our
      ARKit poses there, which is untested and risks pose drift.
    - **Cropping and size:** `splat-transform` crops and converts to SOG for the web.
    - **Try it first:** scan the bike with Scaniverse or Polycam in splat mode (an afternoon) to see whether
      splats handle this bike before building the pipeline.

## Web model v2 (measured)

The Bombtrack Hook was re-published from the existing `raw` rebuild with `tools/reconstruct/web-model.mjs`,
using v1's crop and upright transform (the raw rebuild lines up with v1 to 1.25 mm median). Same file name and
scene; the model frame moved by under 4 mm, so the areas and views still fit.

| | v1 (published before) | v2 |
|---|---|---|
| Source | `full` rebuild, 78k triangles on the bike | `raw` rebuild, 420k triangles after the crop |
| Triangles shipped | 77,966 | **150,000** (normal map from the dense mesh) |
| Maps | color, Apple's normal map, roughness: 2048² WebP; no AO | **color 4096² (ETC1S), normal 2048² (UASTC), AO 2048² (ETC1S)**, KTX2 with mips |
| Atlas | Apple's, bike on 40%: ~1.0 mm per texel | bike-only, 40% used at 4096²: **~0.5 mm per texel** (4× the texels) |
| Download | 1.9 MB | **8.3 MB** (budget ≲ 10 MB) |
| Texture GPU memory | 64 MB (three RGBA8 2048² with mips) | **18.7 MB** on phones (ASTC / ETC2); ≤ 32 MB where ETC1S becomes BC7 |
| Close-view texture detail kept | **0.54** (0.46–0.62) | **0.96** (0.84–1.02) |

How detail was measured: the same close views (drivetrain, fork, cockpit, front wheel) at 1440×900 in the built
site, texture only (unlit), Laplacian energy on pixels that are bike in every version, divided by the same for the
cropped dense mesh with its own two 8K textures. v2's number is for its lossless maps; the shipped KTX2 scores
1.01 because ETC1S block noise adds energy of its own. Side by side, v2 shows the chainring teeth, crank and
caliper lettering, cassette cogs, rotor holes and chain links that v1 smears, on phone views too
(images in the owner's `~/Downloads/bombtrack-build/v2-web/compare/`). Loading in the E2E browser took about the
same time.

Left as is: the bike still fills 40% of the atlas (Blender's packer; 56% at best with no gutters), the dense
rebuild has no roughness map (constant 0.6 instead of Apple's map), a few dark specks remain on the front rotor,
and the crop holes at the tyre bottoms and the rear tyre stay until the automatic bike box lands.

## Web model v3 (measured, not published)

v3 was built from the bike-box rebuilds with the web step and its new `groundCleanup`. It was compared with v2 in
the built site, from the same views and positioned relative to the bike: side, drivetrain, fork, cockpit, front
wheel, tyre contacts, the six areas, phone views, and untextured renders. **v2 stays published.** v3 fixes the
ground but is softer where buyers look closest, and its rear tyre is visibly cut.

| | v2 (published) | v3 from `raw` in the box | v3 from `custom` in the box |
|---|---|---|---|
| Source → on the bike | earlier `raw` run, hand crop: 420k | 551k → **ground cleanup −133k** → 418k | 250k → ground cleanup −65k → 185k |
| Shipped | 150k triangles, 4096² color + 2048² normal and AO, KTX2 | same | same |
| Download / phone GPU | 8.3 MB / 18.7 MB | **7.7 MB** / 18.7 MB | 7.7 MB / 18.7 MB |
| Lawn sheet, holes at the front tyre | yes | **gone, tyre bottoms whole** | gone |
| Rear tyre | whole | **last 5.7 cm cut** (it touched the wall) | cut |
| Rotor and fork drips | large blob on the rotor | smaller, rotor arms and holes open | smaller |
| Texture detail vs v2 (drivetrain, fork, cockpit, front wheel) | 1 | **0.70, 0.94, 0.85, 1.26** | 0.70, 0.85, 0.73, 0.96 |

What the numbers mean:
- **The softness comes from the rebuild, not the web step.** The v3 web model keeps all the detail of its own
  dense source: 1.06 by the [v2 measure](#web-model-v2-measured). The new `raw` rebuild's own texture is softer
  than the earlier run's: 0.69 at the drivetrain and 0.72 at the cockpit. Both have the same texel density
  (0.22 vs 0.24 mm per texel), so RealityKit's texturing of the boxed run is the difference.
- **Up close it is visible.** On v3, the crank lettering, the "3" badge and the chainring teeth blur.
- **The lower chain run breaks near the derailleur in both new rebuilds.**
- **The areas fit both models unchanged.** v3 stands in v2's frame (the bike box's orientation, then ICP, 2.9 mm
  median), with the wheels on y = 0. Gravity is 7.8° off that frame: the bike leans 7.3° on its stand and the
  uneven yard pitches it 2.7°. Centring moves v3 by 2.9 cm, so all six areas still frame the same parts.

A v3 that beats v2 needs a rebuild with textures as sharp as the earlier run's and a rear tyre clear of the
wall. That likely means a re-capture with the bike ≥ 1 m from walls ([recording](#recording-app-and-how-to)),
then the default rebuild plus `groundCleanup`.

## Web model v4: the alpha.1 recording (published)

The owner re-recorded the Hook with app 0.1.0-alpha.1, in a garage with the bike in a floor rack: 551 4K frames in
5 min 19 s, all with normal tracking, the low and rear passes done, no close-ups ticked. It was rebuilt with the
default `bun run rebuild` (after #53), then run through the web step with a crop made from the rebuild's own
geometry. **v4 is published next to v2**, one Bike picker entry per recording so they can be compared:
*Bombtrack Hook v1 (alpha.1)* is v4 (`scenes/bombtrack-hook/`, the existing links), *Bombtrack Hook v0 (alpha.0)*
is v2 (`scenes/bombtrack-hook-v0/`, its own scene id so local edits don't mix). A later recording gets its own
`scenes/bombtrack-hook-v<N>/` folder and picker entry; the GLBs live in git, about 8 MB each.

| | v2 (published before) | v4 |
|---|---|---|
| Recording | alpha.0: 309 frames, nothing within ±30° of the rear | alpha.1: 551 frames, 355° around, largest gap 5° |
| Rebuild | earlier `raw` run, hand crop | default: `custom` in the automatic bike box (2.1 × 1.35 × 0.8 m), 28 min |
| Dense mesh on the bike | 420k triangles | 250k triangles, 3.9 mm median edge (the alpha.0 box run: 4.4 mm) |
| Cleanup | lawn left at the tyres | floor rack (four `remove` boxes) and 2k triangles of floor |
| Shipped | 150k triangles; 4096² color, 2048² normal and AO; KTX2 | same |
| Download / phone GPU | 8.3 MB / 18.7 MB | **7.4 MB** / 18.7 MB |
| Texture detail vs v2 (drivetrain, fork, cockpit, front wheel) | 1 | **0.89, 0.97, 0.99, 1.09** |

- **The gain is the shape.** Untextured, v4's frame bag, tubes, bar tape, tyres and crank have edges where v2
  looks like wax. The rear tyre is whole, both pedals are there, and the tyre lettering reads.
- **Texture detail is v2's level.** The close-view mean is 0.99, against 0.70–0.94 for v3. It's a rough measure
  here: the masks only count pixels that are bike in both models, and the cranks and front wheel sit differently.
- **Not better:** the front rotor and caliper still drip, since no fork close-ups were recorded. The spokes are
  still stubs.
- **Bike frame.** The crop's transform comes from the rebuild itself:
  - the front is the end with the 0.49 m wide bars;
  - z is the rear wheel's plane;
  - "up" is gravity, made square to that plane, which removes the bike's 2.4° lean in the rack.

  Aligning to v2 (ICP) couldn't tell front from back: both orientations scored within 0.001, because the stand,
  steering and crank angle differ. The six areas still frame the same parts, on desktop and phone.
- **Scale.** RealityKit's cameras sit 2.2% closer together than ARKit's. The model is 1.67 m long, against 1.66 m
  for v1, so RealityKit's scale was kept.
- **Pipeline fixes from this capture (#53):** the first bike box came out 1.60 m long, because shelves and bikes
  hung on the wall counted as walls. The floor rack needed the web step's new `remove` boxes.

## Web model v5: the alpha.1 recording reprocessed (published)

The owner found v4 still waxy, with spokes that barely show. Every candidate went through the same steps: the
alpha.1 recording, a crop from its own geometry, then the web step (150k triangles, 4096 KTX2, 32-hole 3-cross
spokes). Scores are close-view detail against v4 (drivetrain, fork, cockpit, front wheel), textured and untextured.
*Bombtrack Hook v1.1 (alpha.1 rebuilt)* is the sharp + raw row (`scenes/bombtrack-hook-v1-1/`, 7.8 MB).

| Candidate | Texture | Shape |
|---|---|---|
| v4 (picker v1): `custom` 250k, all 551 frames | 1 | 1 |
| v4's mesh, texture uncompressed 4096² / 8192² | 0.97 / 0.94 | |
| No LiDAR depth | not comparable: 18% too small, front wheel fit off | |
| Sharp frames only (419: the 132 under 0.7× their neighbours' sharpness dropped) | 1.09 | 1.05 |
| `raw` (663k triangles), all frames | 1.02 | 0.99 |
| **Sharp frames + `raw`** (581k) | **1.09** | **1.14** (drivetrain 1.31) |

- **The web step isn't the wax.** An uncompressed or 8K texture scores the same as the KTX2 one.
- **Blurred frames are.** RealityKit blends them into the texture and the surface, so dropping them helps both.
  Raw detail only pays off once they're gone.
- **Better now:** the chainring spider has its cutouts, the derailleur and front rotor read as parts, and the fork
  and stem are cleaner.
- **Still soft:** dark, glossy small parts (crank arms, cassette, caliper). The 4K video frames are smeared by
  video noise reduction, and no processing gets that back. App 0.1.0-alpha.2 saves a full-resolution photo per
  frame for the next recording.
- **Spokes:** added geometry, and the rebuild's stubs are cleared ([Added spokes](RECONSTRUCTION.md#added-spokes)).

## Web model v6: the alpha.2 recording (published)

The owner re-recorded the Hook with app 0.1.0-alpha.2. *Bombtrack Hook v2 (alpha.2)* is `scenes/bombtrack-hook-v2/`
(8.1 MB, 150k triangles, the same web step as v5).

- **Recording:** 474 full-resolution photos (4032×3024, each with its pose and LiDAR depth) and all nine checklist
  items ticked. The bundle is 2.8 GB: 2.1 GB of photos, 0.5 GB of browser copies and 111 MB of depth.
- **Rebuild:** `raw` detail, high-confidence depth, the automatic bike box. RealityKit used 473 photos, all with
  depth. The mesh has 1.23M triangles with 1.8 mm median edges (3.0 mm for alpha.0 at `raw`), covers 344° around
  the bike (largest gap 16°) and took 21 min on the M4 Pro.
- **Against v1.1** (same camera views, textured; a different recording, so only a rough guide): drivetrain 1.32×,
  fork 0.83×, side 0.94×. The front wheel isn't comparable: it was steered, so its view sees the rim edge-on. The
  untextured scores are lower (0.64–0.80), mostly because v1.1's surfaces are lumpier and the metric counts lumps
  as detail. The call is visual.
- **Better now:** the crank arm's lettering, the chainring and cassette teeth, the front rotor's cutouts, and the
  frame bag's logo.
- **Still soft:** the rear derailleur and the fork blades. The tyre bottoms are rough where they met the floor and
  the stand.
- **Texture size still isn't the limit.** An uncompressed 4096² texture scores 1.01× the KTX2 one, and 8192² scores
  0.95×.
- **Clean-up:**
  - Seven `remove` boxes take out the stand.
  - 1 cm strips that stop 3 mm under the tyre circle cut its two pieces under the rear tyre.
  - The rear tyre keeps a slit near the chainstay, where the stand's arm hid it from every photo.
- **Bars turned about 48°:** the bike was recorded that way, so the Cockpit area looks from the front-left, where
  the bars read across the view.
- **One-off scripts again:**
  - v5's plane fit caught the chainring, so the wheels came from RANSAC tyre rings plus a fit of the rim's inner
    edge.
  - The ring centres were 6–12 mm off, which left the spokes short of the rim.
  - Both belong in "Fit wheels automatically" (ROADMAP).
- **`build` failed at the very end:** it zips the 2.9 GB output bundle in memory, past Node's 2 GB buffer limit.
  The model and report were already written (ROADMAP: "Bundles over 2 GB").
- **Close-ups:** the owner held the phone near each part before ticking it, without the Close-up button. Those
  photos go into the rebuild with the rest, and nothing marks them yet ([tick times and close-up
  flags](RECORDING-WORKFLOW.md#metadata-tick-times-and-close-up-frames)).

## Web model v7: texture straight from the 4K photos, materials from a local diffusion model (published)

v6's colour is RealityKit's texture, baked again into the web atlas, and RealityKit blends its views softly. v7 keeps
v6's mesh, normal map, AO and spokes, and only replaces the colour. The owner asked for "a little image generation"
that doesn't look AI-made, run on the Mac. Every step ran locally, and no photo left the machine (the diffusion
model's weights were downloaded from Hugging Face).

Two picker entries, so the AI part can be judged on its own:

| Entry | Colour | Roughness | Close-view texture detail vs v6 |
|---|---|---|---|
| *v2 (alpha.2)*, v6 | RealityKit's texture | 0.6 everywhere | 1 |
| *v2.1 (alpha.2 4K texture)* | the photos, projected | 0.6 everywhere | 2.07× (fork 2.80×, front wheel 2.49×) |
| *v2.2 (alpha.2 + AI)* | the photos, delit with Marigold-IID | a map: highlights across views + Marigold | 2.38× (fork 3.26×) |

**Projection (v2.1, no AI):**
- RealityKit's refined pose for each photo, with ARKit's intrinsics, puts the photos on the mesh within a few pixels
  (checked by overlaying the projected texture on the photos).
- Each of the 6.48M texels of the 4096² atlas keeps its 6 best photos. The score rewards photo pixels per texel,
  a square-on angle, distance from the silhouette and the image centre, and the frame's sharpness.
- Occlusion comes from a ray cast against the web mesh.
- Samples more than 36 levels from the texel's median drop out (21% of them): a spoke or the stand in front, or a
  highlight. The rest blend, weighted towards the best photo.
- 98.1% of the texels are seen by 3 or more photos. The 1.3% no photo sees keep RealityKit's colour, tone-matched.
- The result is the real thing at the texel limit: the rim decals, crank lettering, mud on the fork and the
  rotor's cutouts.

**Materials (v2.2):**
- [Marigold-IID](https://huggingface.co/prs-eth/marigold-iid-appearance-v1-1), a diffusion model, ran on the
  240 photos that carry most of the texture, about 3.5 s each on the M4 Pro's GPU. It predicts albedo, roughness
  and metalness.
- **Delighting:** per photo, the low-frequency ratio of Marigold's albedo to the photo, normalised per view, so
  only the garage's shading goes and the 4K detail stays. It's blended like the colour.
- **Roughness:** 60% the spread of each texel's brightness across all 473 photos (glossy paint shows moving
  highlights, matte rubber doesn't) and 40% Marigold's roughness, each rescaled by percentiles. It's packed with
  the AO as glTF ORM, so the GPU memory is the same.
- **Not used:** Marigold's metalness. It put the garage wall at 0.82 and the tyres at 0.76.
- **What it looks like:** the blue paint and the black fork catch the viewer's studio light, while the tyres and
  bag stay matte.

**Limits:**
- A faint light edge where a few silhouette texels picked up background.
- The bar tape keeps the photos' highlights.
- The scripts are one-offs outside the repo, like v6's crop and wheel fit ("Photo texture in the web step" in the
  ROADMAP).

## Web model v8: matched to the photos in the viewer (published)

The owner on v2.2: "still needs a little color processing, closer to the reality… it shouldn't look like it has a
layer of wax." v8 is picker **v2.3 (photo-matched)**. v2.2 stays in the picker for comparison.

**Measuring it:**
- The viewer renders the model from 12 of the photos' own poses: RealityKit's pose and ARKit's intrinsics become
  the three.js camera, at 1008×756.
- Only the model's pixels are compared with the photo.

| On the model's pixels (0–255) | Photos | v2.2 | v2.3 |
|---|---|---|---|
| Brightness, median | 69 | 87 | 69 |
| Darkest 10% | 24 | 40 | 28 |
| Brightest 10% | 144 | 167 | 154 |
| Saturation, mean | 83 | 61 | 77 |

Close-view texture detail is 2.75× v2 (v2.2: 2.38×), partly from the higher contrast. The download is the same
size (8.6 MB).

**What caused the wax:**
- Nearly all the viewer's light comes from its studio environment map. With the map off, the bike renders at
  21/255.
- That light goes through ACES tone mapping and glTF's default 4% reflectance at roughness 0.4–0.8, which puts a
  grey sheen on every surface.
- Dark parts suffer most: the tyres and the black fork turned milky grey.
- The colour also kept highlights on the paint and fork, blended in from many photos.
- Some silhouette texels on the tyres picked up the light concrete floor.

**What v2.3 changes.** The mesh, normal map, AO and spokes are unchanged.
- **Matte by default:** roughness now spans 0.45–0.95 (was 0.3–0.85) from the same map, plus
  `KHR_materials_specular` 0.5 (2% reflectance, not 4%).
  - The tyres, bar tape, bottle and bag lose the wet look.
  - The paint still catches the light.
- **No baked highlights:** a highlight only shows from some angles. So among each texel's agreeing photos, the
  blend favours the darker ones (weight e^(−ΔL/10)).
- **Wider silhouette margin:** 24 px instead of 12, weighted 3% instead of 15%.
  - 2.8% of texels now fall back to RealityKit's colour (was 1.3%).
  - These are mostly tyre edges that no photo sees square-on.
- **No colour curve:** a correction fitted through the viewer's own response, from unlit renders of the texture,
  was tried. With the matte materials it wasn't needed, so v2.3 has none.

**Limits:**
- The geometry is unchanged, so the fork blades, rotor and derailleur stay soft.
- Some grey stays on the tyre tread. Part of it is real mud.
- ACES still lifts the shadows a little (darkest 10%: 28 vs 24).
- The viewer's lighting is shared by every bike. A neutral tone mapping would help all of them, but it would change
  the older versions' look. It's a ROADMAP item.

## Web model v9: the bike cut out of every photo (published)

The owner zoomed into v2.3's chainring and the rim's inner edge: white patches, a glassy look, "not really high
definition". The white patches were background. The rebuild had stretched a skin over the chainring's holes and
the rim bed between the spoke holes, and the texture step painted it with the floor and wall seen through them.
v9 is picker **v2.4 (cut-out photos)**. v2.3 stays.

**Cut-outs:**
- [BiRefNet](https://huggingface.co/ZhengPeng7/BiRefNet), a segmentation model built for thin structures, cut
  the bike out of all 474 photos on the Mac's GPU. That's about 0.85 s per photo, 6.6 minutes in all.
- The chainring's holes, the chain links and the spokes come out clean.
- The photos stayed on the Mac, as with v7 and v8. Only the model weights were downloaded.

**What v2.4 changes.** The mesh, normal map, AO, spokes and v2.3's matte material are unchanged.
- **No background in the colour:** a photo sample that falls on background never enters the blend.
- **Holes:** each texel counts how many of the photos that see it see background through it. Where it's over 60%
  (and at least 4 photos), the texel is cut with the colour texture's alpha (glTF `alphaMode: MASK`). That's 2.4%
  of the texels. At 45% the bar tape started to get holes.
- **Colour:** still matched to the photos. Median brightness is 67 (photos 69, v2.3 69), the darkest 10% 27, the
  brightest 10% 146 (photos 144, v2.3 154).
- The download is 8.7 MB, and the GPU memory is the same.
- Close-view texture detail measures 2.38× v2 (v2.3: 2.73×). The measure counted the white patches as detail.
  The crank lettering and rim decals are as sharp as in v2.3. A tighter silhouette margin (v2.3's) measured the
  same (2.41×), so v2.4 keeps the default margin and its better coverage.

**Limits:**
- The white patches in the chainring and around the derailleur are gone. Most chainring holes show the bike
  behind them, though, and aren't open: from many angles the frame sits behind them, so those texels aren't
  clearly background.
- The shapes are the rebuild's, so the chainring teeth, the derailleur cage and the rim's inner edge stay
  blobby. A texture can't fix a shape. The [splat experiment](../ROADMAP.md) tries a different representation for
  that.
- Comments can still pin to a cut-out hole, because the raycast ignores alpha.

## Web model v10: the photos re-aligned with the model (published)

The owner wants the whole bike sharp up close: cockpit, wheels, fork and drivetrain. The
[pipeline investigation](PIPELINE.md#2b-cameras) found two errors in how the texture step aims the photos at the
model, both in stage 2b's output. v10 is picker **v2.5 (re-aligned photos)**. v2.4 stays. The shape, normal map,
AO, spokes, cut-outs and material are v2.4's. Only the colour texture differs.

**What v2.5 changes:**
- **Close-up cameras.** 64 photos, nearly all close-ups of the front end, had cameras that a second rebuild of
  the same photos put a median 18 mm elsewhere. Each was placed again against the steady photos and the dense
  model. 50 got a new camera. The 14 that found no reliable one are left out of the paint.
- **Focal length.** The texture step used ARKit's focal length for each photo (median 2882 px), which is about
  2% short for the far photos. The 409 steady photos now share 2938 px. The 50 placed again keep ARKit's value,
  because their new cameras were solved with it.

**Against the v2.4 baseline.** The stage 2b rows are `bun run scorecard` on the same dense model and cut-outs.

| Stage | Row | v2.4 | v2.5 |
|---|---|---|---|
| 2b | Cameras used | 473 | 459 |
| 2b | Outline overlap, far photos | 0.76 | 0.82 |
| 2b | Outline overlap, close photos | 0.77 | 0.82 |
| 4 | Texels with 3 or more photos | 97.7% | 97.6% |
| 4 | Holes cut | 2.38% | 1.73% |
| 5 | Download | 8.74 MB | 8.69 MB |

- The stage 2c rows read higher too, with the same shape, because the photos they compare it with are aimed
  better: cockpit 0.78 to 0.85, fork 0.76 to 0.83, front hub 0.69 to 0.76, cassette 0.69 to 0.75, chainring 0.84
  to 0.86 and frame 0.85 to 0.88. The v2.4 baseline understated the shape by that much.
- Texture detail in eight renders from the same viewpoints (variance of the Laplacian, v2.5 over v2.4) is 1.14
  and 1.19 at the two cockpit views and 0.98 to 1.02 at the fork, hubs and drivetrain. Between 37% and 69% of
  the pixels changed.
- Brightness is unchanged. The median over those renders is 67 against v2.4's 68.

**What you see.** The bar tape shows its wraps, the stem cap is one clean disc and the front tyre's tread blocks
are crisper. The drivetrain, the hubs and the fork legs look the same as in v2.4.

**Limits:**
- It is a small step. The shapes are still the rebuild's, so the chainring, cassette and derailleur stay blobby.
- The dense model has the left bar twice, two lobes a bar's width apart. v2.4 painted the false one like tape,
  and on v2.5 it is patchy. The bars did not turn while recording (the steering angle stays within 1.2°), so it
  comes from the rebuild.
- Holes cut fell from 2.38% to 1.73% of the texels. That is probably fewer false cuts along tube edges, and
  nobody checked it hole by hole.
- 35 of the 409 steady photos still register badly with the model, the front hub's close-ups among them, and
  they paint as before.
- One focal length for 409 photos is a first fit. A value per pass was not tried, and the splat still uses
  ARKit's.
- The scripts ran once on the Mac, outside the repo, like v7 to v9. No photo left the Mac.

## Web model v11: the alpha.5 test recording (published)

The owner's first recording with the segmented flow, app 0.1.0-alpha.5, on 2026-12-15. It is a quick test, with
the garage light and the bike's stand not as the owner wants them, and the rear tyre against a cabinet. It has 212
photos in 7.5 minutes (passes of 40, 34, 21, 75 and 12 photos, then six close-ups of 5), against 474 for alpha.2.
v11 is picker **v3 (alpha.5 test recording)**. The owner asked for the drivetrain first, in high definition and
without the waxy look.

**What each stage did, and what it had to work around:**
- **Stage 1, record.** The app saved and exported every photo at 4032 x 3024 with its segment label and depth.
  Between photos 62 and 63, 2.9 s apart in pass 2, the phone's tracking moved its whole frame by 1.11 m and 51.0°
  about the vertical, and reported tracking as normal on both. The app showed nothing.
- **Stage 2, rebuild.** The tool places the bike box with one fit between all of ARKit's cameras and all of
  RealityKit's, so the first rebuild cut the wheels' bottoms off (537,754 triangles, 1.42 m long, "scale differs
  by -15.2%"). RealityKit's own cameras were consistent, so a one-off script moved the first 62 ARKit cameras
  into the later frame through them (residual median 10 mm) in a copy of the bundle. The second rebuild is whole:
  735,529 triangles, 1.79 m long, scale 1.0009.
- **Stage 3, web model.** The crop removes the cabinet with boxes that follow the tyre's outer circle, measured
  on the tyre's clean upper arc (radius 0.353 m, 0.6 mm rms). A first straight cut flattened the tyre by 3 cm.
- **Stage 4, surface from the photos.** Three settings differ from v2.5.
  - One focal length of 2940 px for all 212 photos, where ARKit's is about 2% short. A scan from 2910 to 2970 px
    peaks there, 2 px from alpha.2's 2938.
  - No de-lighting. In this garage light the de-lighting step brightened the dark drivetrain parts, the cassette
    by a median 1.85 times, which is the washed, waxy look. The plain blend of the photos matches them.
  - Texels no photo sees (3.6%) take the colour of the nearest painted surface. They used to keep the rebuild's
    baked colour, which put a white patch on the pedal.

**Stage 4 against the photos.** Brightness of the black drivetrain parts (0 to 255; 10th, 50th and 90th
percentile) in a close-up photo and in the model's colour seen from that photo's camera:

| Part | Photo | De-lit, as v2.5 | Photo colour (v3) |
|---|---|---|---|
| Cassette and rear derailleur | 13 / 46 / 76 | 32 / 65 / 114 | 20 / 42 / 87 |
| Chainring and crank | 8 / 41 / 76 | 19 / 42 / 92 | 14 / 33 / 80 |

**Against v2.5.** `bun run scorecard` on each recording's dense model and cut-outs, both with their shared focal
length. The part boxes are v2.5's, moved by the rear hub's offset between the two bike frames.

| Stage | Row | v2.5 (474 photos) | v3 (212 photos) |
|---|---|---|---|
| 1 | Photos that see the chainring / the cassette | 247 / 217 | 123 / 84 |
| 1 | Cassette, mm per pixel, best 10% / median | 0.20 / 0.41 | 0.16 / 0.48 |
| 2b | Outline overlap, far photos | 0.82 | 0.85 (0.77 with ARKit's focal length) |
| 2b | Outline overlap, close photos | 0.82 | 0.86 |
| 2c | Chainring + crank, overlap / missing | 0.86 / 5.8% | 0.91 / 2.4% |
| 2c | Cassette + rear derailleur | 0.75 / 17.9% | 0.83 / 8.3% |
| 2c | Rear rotor + caliper | 0.81 / 11.3% | 0.83 / 7.7% |
| 2c | Front hub + rotor | 0.76 / 13.8% | 0.79 / 9.5% |
| 2c | Fork + head tube | 0.83 / 6.3% | 0.87 / 6.9% |
| 2c | Cockpit | 0.85 / 8.3% | 0.76 / 18.1% |
| 2c | Frame, main tubes | 0.88 / 4.9% | 0.93 / 3.9% |
| 3 | Triangles, atlas used | 150,767, 38.6% | 150,768, 36.0% |
| 4 | Texels with 3 or more photos | 97.6% | 96.1% |
| 4 | Holes cut | 1.73% | 2.16% |
| 5 | Download | 8.69 MB | 8.46 MB |

**What you see.** The chainring has teeth and open windows, the crank reads "BOMBTRACK", the whole pedal is
there, and the derailleur has its cage and lower pulley. The cassette and the black parts are dark steel again,
not grey-brown. The rear tyre is round and the cabinet is gone.

**v3.1, the same recording with an 8K texture.** v3's colour atlas limits print and chain links. Its texel is
0.54 mm, and the best drivetrain photos hold 0.16 mm per pixel. v3.1 is stage 3 run again with 300,000 triangles
and an 8192² colour atlas, then the same stage 4. Stages 1 and 2 are v3's, so the shape is the same.

| Row | v3 | v3.1 |
|---|---|---|
| Triangles | 150,768 | 300,768 |
| Colour atlas, texels used | 4096², 6.03 million (36.0%) | 8192², 26.93 million (40.1%) |
| Texel size, median | 0.54 mm | 0.26 mm |
| Texels with 3 or more photos | 96.1% | 95.3% |
| Holes cut | 2.16% | 2.19% |
| Edge strength, derailleur close-up (photo 17.0) | 12.9 | 15.6 |
| Edge strength, chainring and crank close-up (photo 16.0) | 6.6 | 10.1 |
| Download | 8.46 MB | 16.89 MB |
| GPU memory, from `repack.mjs` | 18.7 MB | 50.7 MB |

Edge strength is the mean absolute Laplacian of the grey image, in a close-up photo and in each model rendered
from that photo's camera, over the pixels both models cover. In v3.1 the crank reads "BOMBTRACK BICYCLE COMPANY"
and "BCD104 mm", the derailleur reads "SHIMANO" and the chain shows single links. v3 smears all of those.
The earlier sections found that texture size was not the limit. The colour was the rebuild's bake then. Stage 4
now paints from 12 MP photos, and on the drivetrain the atlas holds less than they do.

**Limits:**
- v3.1's 8192² texture needs a browser that accepts that size. It renders in Chrome on the Mac and in the test
  browser. Nobody has opened it on a phone, and the viewer has no smaller texture to fall back to, which is why
  v3 stays in the picker.
- The cassette is still one lump with the chain painted on it, and fins of mesh stand between the spokes at
  the rear hub. That is the rebuild's shape (stage 2c), fed by the photos (stage 1). The five derailleur close-ups
  were taken from a median 0.73 m, where a pixel covers about 0.25 mm, and the app's close-up band is 0.4 to
  0.7 m.
- The cockpit is worse than v2.5, 0.76 against 0.85, with 18.1% of it missing. Its five close-ups are the
  softest of the recording (median sharpness 204 against 317 for all photos) and it has 95 photos against 247.
- The bars are turned about 46°, as in alpha.2.
- No de-lighting means the garage's light and shadows stay in the colour. That suits this recording's dark
  parts. Whether it suits a recording in better light is not known.
- The position fix and the tyre-shaped crop were made by hand for this recording. The app does not flag a
  tracking jump and the rebuild tool does not bridge one ([roadmap](../ROADMAP.md)).
- The scripts ran once on the Mac, outside the repo, like v7 to v10. No photo left the Mac.

## Web model v12: the alpha.7 recording (published)

A recording by the owner with app 0.1.0-alpha.7, on 2026-12-16. It has 721 photos in 24.7 minutes, against 212
for the alpha.5 test. The passes have 113, 265, 144, 147 and 16 photos, and the eight close-ups have 5 each,
except the cockpit's, which has 1. The bike stands in the garage with the door open and the rear wheel in the
floor rack of alpha.2. The bars are straight for the first time. v12 is picker **v4 (alpha.7 recording)**. The
owner asked for the highest quality so far, realistic and not waxy, with the known recipe first and every
difference written down. The recipe is v3.1's. What differs is marked "new" below.

**What each stage did, and what it had to work around:**
- **Stage 1, record.** Every photo is 4032 x 3024 with its segment label and depth. Tracking is normal on all
  721, the rebuild's blur test drops none, and the phone's tracking did not jump (the check that finds the
  alpha.5 jump finds none here). 61 photos are softer than 0.7 times their neighbours. The low pass was held
  lens-down for 136 of its 147 photos. The cockpit close-up has 1 photo, from 1.12 m, and the next photo comes
  70 s later. The close-up labelled fork crown shows the bars, the stem and the head tube from the front, from a
  median 0.84 m. The other six close-ups were taken from a median 0.45 to 0.60 m, inside the app's 0.4 to 0.7 m
  band.
- **Stage 2, rebuild.** The first rebuild, with the usual settings, is wrong. It is 1.68 x 0.82 x 0.64 m with
  the wheels' bottoms cut off, the tool says "scale differs by -17.3%", and ARKit's cameras sit a median
  315.7 mm from RealityKit's. This time ARKit is right and RealityKit is not. It placed 130 photos on the other
  side of the bike, upside down, 49 of the hub-height loop's 113 and 81 of the low pass's 147. A wheel fills much
  of each of them, and a wheel looks the same from the other side turned over.
  - New: a check that compares each camera's roll with the phone's gravity reading. The 130 are rolled 180° and
    sit a median 0.83 m from ARKit's place, at most 1.33 m. The photos placed right sit a median 23 mm away. The
    same check finds no such photo in alpha.2 (462 photos) or in the alpha.5 test (195).
  - New: the second rebuild leaves out the 130 and 2 more that sat over 0.1 m off. It has 589 photos, 586 of
    them placed and none rolled, a scale of 0.9956 and a median 22.5 mm between the two sets of cameras. The
    model is whole, with 1,298,139 triangles and a 2.1 mm median edge.
  - The box reaches the floor this time, so the floor and the rack are in the model.
  - Both rebuilds ended with the known error for bundles over 2 GB, after the model and the cameras were
    written.
- **Stage 3, web model.** v3.1's settings, 300,000 triangles and an 8192² colour atlas. The crop is made for
  each rebuild, and this one needed three new things.
  - Eight boxes remove the rack. They end 0.2 m ahead of the rear hub, before the left pedal, because the left
    crank points back in this recording. The rack's inner hoop touches the tyre, so its boxes end 2 mm outside
    the tyre's side.
  - The ground cleanup removes the floor (74,541 triangles). A fringe of floor stayed under each tyre, and so
    did the rails the rear tyre stands on. 240 boxes of 4 mm follow each tyre's outline from below and remove
    both. The outline is a circle fitted to the tyre's outer edge, 0.345 m with a 0.6 mm residual at the rear
    and 0.348 m with 0.4 mm at the front.
  - The one-off wheel fit put the front hub 29 mm from that circle's centre. Its rim step ran away, with a
    residual that grew from 9.3 to 13.5 mm in three rounds, so the hub now sits on the circle's centre. With
    the hub off, the spoke clean-up removed 39,691 triangles, and with it in place 8,442.
- **Stage 4, surface from the photos.** v3.1's settings, unchanged. They are one focal length of 2940 px, no
  de-lighting, and unseen texels coloured from their neighbours. The focal scan was run again on this recording
  and peaks at 2940 px again.

**The focal scan.** Outline overlap of the cut-outs with the dense model, on every fifth photo (98 far and 20
close):

| Focal length | Far photos | Close photos |
|---|---|---|
| ARKit's own, per photo (median 2887 px) | 0.794 | 0.820 |
| 2900 px for all | 0.820 | 0.810 |
| 2940 px for all | 0.856 | 0.829 |
| 2980 px for all | 0.822 | 0.821 |
| ARKit's own times 1.02, per photo | 0.852 | 0.825 |

**Against v2.5, v3 and v3.1.** `bun run scorecard` on the second rebuild, with the shared focal length. The
part boxes are v2.5's, moved by each hub's offset between the bike frames. The dense model is scored after the
same floor and rack cut as the web model. The stage 1 rows count the 586 placed photos.

| Stage | Row | v2.5 (474 photos) | v3 and v3.1 (212 photos) | v4 (721 photos, 589 used) |
|---|---|---|---|---|
| 1 | Photos that see the chainring / the cassette | 247 / 217 | 123 / 84 | 255 / 312 |
| 1 | Photos that see the cockpit | 247 | 95 | 237 |
| 1 | Cassette, mm per pixel, best 10% / median | 0.20 / 0.41 | 0.16 / 0.48 | 0.23 / 0.38 |
| 2b | Outline overlap, far photos | 0.82 | 0.85 | 0.85 |
| 2b | Outline overlap, close photos | 0.82 | 0.86 | 0.82 |
| 2c | Chainring + crank, overlap / missing | 0.86 / 5.8% | 0.91 / 2.4% | 0.88 / 6.3% |
| 2c | Cassette + rear derailleur | 0.75 / 17.9% | 0.83 / 8.3% | 0.76 / 20.1%, and 0.82 / 9.9% with the rack left in |
| 2c | Rear rotor + caliper | 0.81 / 11.3% | 0.83 / 7.7% | 0.77 / 18.0%, and 0.85 / 8.2% with the rack left in |
| 2c | Front hub + rotor | 0.76 / 13.8% | 0.79 / 9.5% | 0.79 / 15.5% |
| 2c | Fork + head tube | 0.83 / 6.3% | 0.87 / 6.9% | 0.86 / 9.1% |
| 2c | Cockpit | 0.85 / 8.3% | 0.76 / 18.1% | 0.86 / 10.2% |
| 2c | Frame, main tubes | 0.88 / 4.9% | 0.93 / 3.9% | 0.91 / 4.9% |
| 3 | Triangles, atlas used | 150,767, 38.6% | v3.1: 300,768, 40.2% | 300,767, 36.3% |
| 3 | Median edge | 4.9 mm | v3.1: 3.5 mm | 3.4 mm |
| 4 | Texel size, median | not recorded | v3: 0.54 mm, v3.1: 0.26 mm | 0.26 mm |
| 4 | Texels with 3 or more photos | 97.6% | v3.1: 95.3% | 96.7% |
| 4 | Holes cut | 1.73% | v3.1: 2.19% | 1.49% |
| 5 | Download | 8.69 MB | v3.1: 16.89 MB | 15.30 MB |
| 5 | GPU memory, from `repack.mjs` | 18.7 MB (v2.4) | v3.1: 50.7 MB | 50.7 MB |

The cut-outs keep the rack in many photos, and the check counts it as bike that the model lacks. That is why
the cassette and the rear rotor read 20.1% and 18.0% missing. Scored with the rack left in the model they read
0.82 and 0.85, level with v3. v2.5 has the same rack.

**Edge strength against the close-up photos.** It is the mean absolute Laplacian of the grey image, in a
close-up photo and in the model rendered from that photo's camera, over the pixels the model covers. The
published v11 numbers used a crop that was not recorded, so v3.1 is measured again here with the same script on
the whole photo. Each recording has its own photos, so compare the share of the photo that the model holds. Edge
strength counts every edge, a wrong one too.

| Close-up | Photo | Model | Share |
|---|---|---|---|
| v3.1, derailleur | 17.4 | 8.9 | 51% |
| v3.1, chainring and crank | 15.7 | 7.0 | 45% |
| v4, derailleur | 22.1 | 16.5 | 75% |
| v4, crankset | 12.8 | 11.3 | 88% |
| v4, cockpit (the one photo) | 18.5 | 15.9 | 86% |
| v4, bars and stem from the front | 17.7 | 17.1 | 97% |
| v4, front hub | 16.6 | 14.9 | 90% |
| v4, rear brake | 19.5 | 14.8 | 76% |

**What you see.** Judged by eye on renders from 22 viewpoints, and from two close-up cameras beside their photos.
- **Frame.** The paint, "BOMBTRACK" on the down tube and the "BIKE & BREW" patch on the frame bag are readable.
  The bottle's small print is smeared.
- **Wheels.** Round tyres with their tread, and "GR 531 db" and "DT SWISS" on the rims. The spokes are added
  geometry, as before. The rear tyre has a ragged edge at the bottom where the rails touched it, and the front
  rotor lacks parts of its arms.
- **Drivetrain.** The chainring has teeth and windows, the crank reads "BOMBTRACK", the pedal is whole, the
  derailleur has its cage and both pulleys, and the chain shows links. The cassette is still one lump with the
  sprockets painted on it. Some drivetrain surfaces carry blue from the frame behind them.
- **Cockpit.** The whole bar with the tape's wraps, both hoods, the stem and the phone mount. It scores 0.86
  with 10.2% missing, against 0.85 and 8.3% for v2.5 and 0.76 and 18.1% for v3, and it is the first with
  straight bars. The brake lever blades are thin and look melted, the parts on the stem are lumps, and the
  cables are flat strips.
- **Fork.** Whole legs and crown, with the tyre's tread behind them. The black fork and stem are smooth and
  shiny, which is the nearest thing to waxy left in this model.

**Tried and not kept:**
- The first rebuild, with all 721 photos. It is the one with the wheels cut off.
- ARKit's own focal length times 1.01 or 1.02 for each photo, in place of one shared value. It reaches 0.852
  on the far photos where 2940 px reaches 0.856. On the alpha.5 test the mean over all photos is 0.823 against
  0.830.
- The tracking-jump fix of v3. This recording has no jump.
- alpha.2's rack boxes, the same rack. They reach 0.15 m further forward and would have cut the left pedal.
- A web model with the rack boxes only. It kept the rails' ends and a floor fringe under the tyres, and it had
  the front hub 29 mm off.
- De-lighting stays off, as in v3. The ratio it would apply here has a median of 1.05, with 5% of the texels
  under 0.34 and 5% over 2.55.
- 600,000 triangles in stage 3 with stage 4 unchanged, as a possible v4.1. Scored like the dense model, the web
  model's outline is the same for every part at 300,000 and at 600,000 triangles (cockpit 0.86, cassette 0.75,
  front hub 0.79), and within 0.01 of the dense model's. So the cut to 300,000 triangles costs no outline. The
  median edge goes from 3.4 to 2.4 mm and edge strength rises by 2 to 5% (derailleur 16.5 to 16.9, rear brake
  14.8 to 15.6). The download goes from 15.30 to 21.23 MB, over the 20 MB goal. Side by side the lever blades,
  the cassette and the front rotor look the same, so it is not published.
- A stronger pull towards the best view in stage 4's blend (power 8 where the recipe has 4). Edge strength moves
  by 0.3 at most (derailleur 16.5 to 16.8).

**Limits:**
- 132 of the 721 photos are not used, in the shape or in the colour. All of them are from the hub-height loop
  and the low pass, which are the passes that look at the drivetrain and the hubs from the side and from below.
  Placing them again is open in the [roadmap](../ROADMAP.md).
- The cockpit has one close-up photo, so its detail comes from the passes (44 photos from under 0.6 m).
- The 8192² texture has not been opened on a phone, as for v3.1.
- The cassette lump, the lever blades and the front rotor are the rebuild's shape (stage 2c).
- Behind the derailleur, between the cassette and the chainstay, a patch is painted in flat facets and some
  drivetrain surfaces carry the frame's blue. The view from hub height on the drive side belongs to the loops
  whose photos were left out, which is the likely cause (estimate, not checked per texel).
- The crop, the wheel fit and the roll check were made by hand for this recording. The scripts ran once on the
  Mac, outside the repo, like v7 to v11. No photo left the Mac.

## Web model v13: v4 repaired stage by stage (published)

The same recording and the same rebuild as v12, repaired where the owner marked v4 on 2026-12-17. He liked v4's
colour, and he marked six things: the cassette is one lump and he wants to count the cogs, the tyre undersides look
exploded, ribbons hang beside the front rotor, a blob sits at the front hub, a seat stay has a lump and the rear
tyre has frame blue on it, and the head tube logo is smeared behind a cable. Each repair went into the stage that
makes the defect, and each stage was compared with v4 on its own before the stages were put together. v13 is picker
**v4.1 (alpha.7 recording, repaired)**. v4 stays as it was.

**What changed, by stage:**
- **Stage 2c, shape.** Four part rebuilds and five other approaches were tried on the rear and front of the bike
  (listed under "tried and not kept"). One is kept.
  - The rear box (cassette, derailleur, rear rotor and caliper) comes from a part rebuild, `rear2`. It used 181
    photos: the 110 that a first part rebuild placed right, 25 of them from the 132 that v4 left out, and 71 farther
    ones. It has 79,343 triangles with a 2.20 mm median edge, and its cameras sit a median 0.7 mm from v4's. Its
    76,663 triangles inside a 0.23 x 0.32 x 0.18 m box replace v4's 87,138 there.
  - The cassette is still the scanned one, now from `rear2`. A built cassette with countable plates was made and
    checked in the textured viewer, and it looked worse than the scan from the normal viewing distance (see "tried
    and not kept").
  - The front hub stays as v4's. Its part rebuild, `front1`, moved the overlap from 0.7947 to 0.7941.
  - New: the merged dense model is written as USDZ. A first try wrote it as GLB, and glTF keeps one texture
    coordinate per vertex, so the file split the mesh at every seam of RealityKit's texture atlas. Stage 3 then saw
    each atlas island as a loose piece and its ground cleanup took the tyre bottoms (761,611 triangles kept where v4
    kept 1,020,893, and no tyre repair ran). The USDZ keeps all 645,093 vertices joined.
- **Stage 3, web model.** Two repairs in `tools/reconstruct/web-model/bake.py`, on for every wheel in `crop.json`.
  - A tyre is round, so the arc the floor hid is rebuilt from a clean arc of the same tyre, turned about the tyre's
    own axle. The axle is fitted first from the clean sectors (0.87° and 0.52° off the wheel fit's), so the copy
    meets the tyre within 0.6 mm sideways. On the rear wheel the arc from -130° to -50° (straight down is -90°) comes
    from the arc at 150°, and on the front wheel -120° to -50° comes from 170°. The copies keep the dense model's
    texture coordinates.
  - Between the two spoke cones, from 15 mm outside each flange to 0.4 times the rim radius, thin sheets go and
    solid parts stay. A part counts as thin when the normals in an 8 mm cube cancel out, because both of its faces
    are in the cube. On v4's dense model that removed 2,553 triangles (34 cm²), beside the old spoke cleanup.
- **Stage 4, surface from the photos.** The colour fix of `stage4-fix`, two guards in the projection before a photo
  may colour a texel. A photo whose texel lies more than 2 cm behind the mesh's nearest surface within 16 px gets the
  weight of a sample beside the outline (0.15), so the seat stay that is a few millimetres thin in the mesh no longer
  lets its blue onto the tyre. A jury of every photo that sees a 4 x 4 block of texels vetoes a sample more than 112
  levels from their median, which catches the cable the mesh lacks in front of the head tube. Nothing in it is set by
  hand for this bike.

**Stage 3 alone against v4.** The repairs on v4's own dense model, painted with v4's unchanged stage 4:

| Check | v4 | Stage 3 alone |
|---|---|---|
| Triangles after the crop / out | 1,020,893 / 300,767 | 1,081,727 / 300,768 |
| Atlas used, texels | 36.3%, 24,270,057 | 39.9%, 26,719,687 |
| Bike check, rear wheel: 5° slices over 2 mm | 11 of 72 | 1 of 72 |
| Rear wheel 245° to 295°: mean deviation, profile missing | 2.57 mm, 23% | 0.36 mm, 1% |
| Bike check, front wheel: 5° slices over 2 mm | 8 of 72 | 0 of 72 |
| Front wheel 245° to 295°: mean deviation, profile missing | 2.73 mm, 21% | 0.32 mm, 1% |
| Thin sheets near a rotor | 4, 2.6 cm² | 0 |
| Other thin sheets | 32, 106.5 cm² | 29, 105.0 cm² |
| Texels with 3 or more photos / with none | 96.7% / 2.1% | 95.0% / 3.8% |
| Holes cut | 1.49% | 1.10% |
| Download, GPU memory | 15.30 MB, 50.7 MB | 16.70 MB, 50.7 MB |

The rebuilt arcs are surface no photo saw well, because the floor hid it: 19.7% of the rear arc's texels and 22.5%
of the front arc's have no photo, against 0.7% and 0.4% on the rest of each tyre, and they take the colour of the
nearest painted surface. The download grows by 9% because the atlas holds 10% more texels for that surface. The
bike check lists each rebuilt arc as a loose piece (718 and 641 cm²), because the copies overlap the cut by 0.3° and
are not welded to the tyre. No seam shows in the renders.

**v4.1 against v4.** `bun run scorecard` on the dense model with the same cameras, cut-outs and part boxes as v12, and
the bike check on the published GLBs.

| Stage | Row | v4 | v4.1 |
|---|---|---|---|
| 2b | Outline overlap, far / close photos | 0.85 / 0.82 | 0.85 / 0.82 |
| 2c | Chainring + crank, overlap / missing | 0.88 / 6.3% | 0.88 / 6.2% |
| 2c | Cassette + rear derailleur | 0.7558 / 20.1% | 0.7658 / 19.1% |
| 2c | Rear rotor + caliper | 0.7716 / 18.0% | 0.7791 / 17.2% |
| 2c | Front hub + rotor | 0.79 / 15.5% | 0.79 / 15.5% |
| 2c | Fork + head tube, cockpit | 0.86 / 9.1%, 0.86 / 10.2% | the same |
| 2c | Frame, main tubes | 0.91 / 4.9% | 0.91 / 4.8% |
| 3 | Triangles after the crop / out | 1,020,893 / 300,767 | 1,070,269 / 300,767 |
| 3 | Median edge, atlas used | 3.4 mm, 36.3% | 3.4 mm, 42.9% |
| 4 | Texels | 24,270,057 | 28,731,087 |
| 4 | Texels with 3 or more photos / with none | 96.7% / 2.1% | 94.1% / 4.2% |
| 4 | Texels no photo sees, coloured from neighbours | 4.9% | 8.0% |
| 4 | Holes cut | 1.49% | 1.07% |
| 5 | Download, GPU memory | 15.30 MB, 50.7 MB | 17.20 MB, 50.7 MB |
| Check | Bike check findings | 56 | 44 |
| Check | Rear wheel: 5° slices over 2 mm; 245° to 295° mean, missing | 11 of 72; 2.57 mm, 23% | 1 of 72; 0.36 mm, 1% |
| Check | Front wheel: the same | 8 of 72; 2.73 mm, 21% | 0 of 72; 0.32 mm, 1% |
| Check | Wheel sections, tyre colour | 2, 4 | 0, 0 |
| Check | Thin sheets near a rotor / others | 4, 2.6 cm² / 32, 106.5 cm² | 0 / 26, 85.2 cm² |
| Check | Loose pieces over 0.5 cm² | 0 | 3: the two rebuilt arcs (720 and 641 cm²) and the rear box (1,411 cm²) |
| Check | Tube findings | 14 | 15, with a new one where the rear box's edge crosses the drive-side seat stay (centre 4.4 mm off) |

The 2c rows for the cassette and the rear rotor are the four-digit values from the part rebuild's own scoring. The
rebuilt arcs have no photo on 19.5% (rear) and 22.4% (front) of their texels, against 0.7% and 0.4% on the rest of
each tyre, and holes on 1.3% and 1.8%. The download grows 12% because the atlas holds 18% more texels: the rebuilt
undersides add 10% (stage 3 alone) and `rear2`'s box adds 7.5%. It stays under the 20 MB goal, and the GPU memory
holds.

The colour fix on its own, on v4's mesh (from `stage4-fix`): frame-blue texels on the rear tyre 5,199 to 38, dark
texels on the head tube's traced set 57.0% to 39.6%, tyre-colour findings in the bike check 4 to 0, texels with 3
or more photos 96.7% to 95.9%, holes 1.49% in both. It moved 4.97% of the texels by more than 30 levels, and the five
largest places it changed got darker by 10 to 25 levels and look the same or better.

**What you see.** Judged by eye on renders through the viewer from the same 16 cameras for both versions.
- **Tyres from below: fixed.** Both undersides are round and whole, where v4's are torn. The rebuilt bottoms show
  vertical streaks from below, and the front sidewall a thin dark ragged line with a few see-through specks, on the
  surface the floor hid (stage 4). An orange streak along the front tyre's tan sidewall, in v4 too, is a little longer.
- **Ribbons by the front rotor: better.** The strand and the flap hanging under the caliper are gone, and the rotor
  and caliper look the same. One thin strand left of the caliper stays (stage 3).
- **Blue on the rear tyre: fixed.** The seat stay's blue patch is gone (stage 4b).
- **Head tube logo: better, not fixed.** It is lighter and the dark cable streak across it is fainter. It is still
  blurred behind the cable, which is a flat ribbon in the dense model (stage 2c).
- **Cassette: unchanged.** Still the scanned lump, with no cogs to count. The frame-blue drips on it and the spiky
  ribbons left of the derailleur are gone.
- **Seat stay lump and front hub blob: unchanged** (stage 2c).
- **New, close up only.** A small step in the drive-side seat stay where the rear box's top edge crosses it (stage
  2c, the merge), and one window of the rear rotor's spider shows background where v4 shows the cassette's dark back.
- **Colour.** The whole bike from the drive side looks like v4.

**Tried and not kept:**
- Stage 2c, a part rebuild with every close photo of the rear, the left-out ones too (`rear1`, 145 photos). It
  turned 26 photos over and grew membranes around the derailleur (filled 7.2% against 4.3%).
- Stage 2c, LiDAR depth multiplied by 4 (`rear2`) and no depth (`rear3`), to make RealityKit's mesh finer. The
  median edge stayed at 2.20 and 2.10 mm.
- Stage 2c, a part rebuild of the front hub and rotor (`front1`, 144 photos): overlap 0.7941 against 0.7947, missing
  14.4% against 15.5%, filled 6.2% against 5.0%.
- Stage 2c, carving the rear rotor with the cut-outs (3 or 6 photos that see background empty a 0.6 mm voxel). The
  overlap fell from 0.772 to 0.731 and 0.756, because it removed a quarter to a half of the solid.
- Stage 2c, reading every cog's tooth count from a full turn of the side photo (only 15 and 17 came out clean) and
  the cog count from the cut-outs' outline (a smooth cone).
- Stage 2c, the cassette built, not scanned, as added geometry like the spokes. Made and checked, not published.
  - Why: RealityKit made one smooth cone of the cassette in all four runs, with a 2.1 to 2.2 mm mesh edge whatever
    the box, the photos or the depth, where the plates are 1.6 mm thick and 2.35 mm apart.
  - What: three photos along the cogs' plane (0.57 to 0.59 m away) show 10 plates 3.95 mm apart, 28.5 mm from the
    hub point to the largest. The largest has 34 teeth (tips 10.5° apart, 70 to 71 mm tip radius), the smallest 11,
    and cogs of 15 and 17 show in a side photo. The other counts (30, 26, 23, 21, 19, 13) are Shimano's 10-speed
    11-34 list, inferred. The chain lies on the second cog from 88° to 215°. 16,632 triangles; the scanned cone was
    cut out first (11,687 triangles whose three corners lie inside the stack's envelope).
  - Material: plain, because built teeth sit up to half a tooth from the photographed ones (the stack's turn is not
    known). The colour came from the photos through v4: the 328,774 texels of v4's GLB inside the envelope have a
    median of sRGB 51 / 43 / 30. The plates took the median of the brighter half, 70 / 61 / 49, the chain the
    darkest quarter, 22 / 15 / 9, roughness v4's 0.71, metalness 0, and each plate face an occlusion term w / (w +
    depth) for its depth in the 2.35 mm slot.
  - Seen: from behind and from the rear quarter the plates step and can be counted. From the normal viewing
    distance it reads as a flat grey-brown fan with straight-edged dark cones, where the scan reads as a dirty
    cassette with its chain. Through the rear rotor's spider the back of the largest cog is a flat plain disc. Three
    other looks were rendered over it (the median colour with half the occlusion, the same as steel at metalness
    0.6 and roughness 0.45, and no received shadow); none got past the fan. A ring of the scanned cone stayed
    outside the built teeth from the drive side.
  - Scores with it (stage 2c, cassette and rear mech): overlap 0.7660, missing 18.99%, against 0.7658 and 19.07%
    with the scanned `rear2` cassette. The bike check took the largest cog for the rear wheel (radius 99.9 mm, 72 of
    72 slices flagged) and switched its colour checks off, because it skips only nodes named `spokes`.
- Stage 2c, an 11-cog cassette 3.74 mm apart from Shimano's 11-speed list. The photos along the cogs' plane showed
  10 cogs 3.95 mm apart, so it was rebuilt.
- Stage 2c, the merged dense model as a GLB (see above).
- Stage 3, removing everything between the spoke cones, not only thin sheets. It took 7,108 triangles and cut 21 cm²
  of the front caliper's inner face.
- Stage 3, finding the ribbons as open sheets. The cropped mesh has 1,529 open border edges in 1,532,104, so the
  ribbons are closed and the test finds nothing.
- Stage 4, a jury vote at 64 levels in place of 112. It cleared the tyre (blue texels 5,184 to 156) but moved more
  than 30 levels on 4 to 6% of the texels and darkened the light "BOMBTRACK" letters on the down tube, which are
  light in a median 16% of the photos that see them.
- Stage 4, a hard occluder margin (no colour at all from a photo within 16 px of an occluder's outline). Texels with
  no photo went from 0.03% to 1.20% on the wheel.
- Stage 4, LiDAR as the occluder test, measured and not built: it would catch 61 to 100% of the tyre's wrong samples
  and 0 to 1% of the head tube's, at 15.75 photo pixels per depth pixel.

**Limits:**
- The cassette is one lump (stage 2c). The built one is there to try again with a better look (roadmap).
- The rear box joins v4's mesh only at the box's faces, so it is a loose piece and leaves a step where a tube
  crosses the box's edge.
- The rebuilt tyre arcs are not welded to the tyre, and a fifth of their texels no photo saw.
- The front hub, the seat stay lump, the flat cables and the thin lever blades are v4's.
- The download is 12% over v4's. The 8192² texture has not been opened on a phone.
- `rear2` ran on a binary with an uncommitted `--depth-scale` flag (a run without depth scored the same). The part
  rebuilds, the merge and stage 4 are one-off scripts on the Mac, outside the repo. No photo left the Mac.

## Suggested order

1. **Model-side quick win (1–2 days):** `raw` / `.custom` rebuild with a normal and AO bake, a bike-only 4096
   KTX2 atlas, high-confidence depth, and the automatic bike box. Re-publish the Bombtrack Hook from the
   **existing recording** and compare. *Normal and AO bake, the 4096 KTX2 atlas and the re-publish are done
   ([above](#web-model-v2-measured)).*
2. **Recording how-to and app tweaks (1 day):** light and placement guidance, a low and a rear pass, close-up
   distance, exposure and white-balance lock, and high-res stills on the shutter. Then **re-capture** the bike.
   *Done: app 0.1.0-alpha.1, re-captured and published as [v4](#web-model-v4-the-alpha1-recording-published).*
3. **Synthetic spokes (½–1 day)**, behind a viewer option. *Done in the web step instead (#56), published in
   [v5](#web-model-v5-the-alpha1-recording-reprocessed-published).*
4. **Splat experiment (an afternoon with Scaniverse, then 2–4 days for our own pipeline),** if spokes and gloss
   matter enough.

## Sources
- Apple, [Capturing photographs for RealityKit Object Capture](https://developer.apple.com/documentation/realitykit/capturing-photographs-for-realitykit-object-capture):
  diffuse light, avoid thin and reflective objects, ≥ 70% overlap, highest resolution.
- Apple, [PhotogrammetrySession.Request.Detail](https://developer.apple.com/documentation/realitykit/photogrammetrysession/request/detail)
  and [CustomDetailSpecification](https://developer.apple.com/documentation/realitykit/photogrammetrysession/configuration-swift.struct/customdetailspecification-swift.struct).
- Apple, [ARSession.captureHighResolutionFrame](https://developer.apple.com/documentation/arkit/arsession/capturehighresolutionframe(completion:)).
- [Spark](https://github.com/sparkjsdev/spark), [Brush](https://github.com/ArthurBrussee/brush), [OpenSplat](https://github.com/pierotofy/OpenSplat),
  [PlayCanvas splat-transform / SOG](https://developer.playcanvas.com/user-manual/splat-transform/).
