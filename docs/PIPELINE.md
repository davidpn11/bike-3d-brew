# The model pipeline in five stages

A bike becomes a web model in five stages: 1 Record, 2 Rebuild (2a prepare, 2b cameras, 2c shape), 3 Web model, 4 Surface from the photos and 5 Show. The splat
is a side path. This page says what each stage does, which checks it has and what limits it today, and it holds the numbers of the current model. A quality
request names one stage ("step two has to be improved"), and that stage's numbers before and after show whether the change worked.

To use it, find what bothers you in [What you see and which stage causes it](#what-you-see-and-which-stage-causes-it) and read off the stage. Change that
stage and nothing else. Then run [the scorecard](#the-scorecard) and compare that stage's rows with the [baseline](#baseline-bombtrack-hook-v24).

The baseline's numbers for stages 1, 2b, 2c and 3 come from the scorecard. The other numbers come from the
[pipeline investigation](features/pipeline-baseline/investigation-model-pipeline.md) of 2026-12-15, which measured the owner's alpha.2 recording of the Bombtrack
Hook, and from the code lines cited next to them. The recording and every image made from it stay on the owner's Mac, so this page
has numbers and no pictures. [How it works](HOW-IT-WORKS.md) tells the same pipeline as questions and answers, and
[Capture quality](CAPTURE-QUALITY.md) has the history of every version.

Words used below:

- **Dense model and web model.** The dense model is RealityKit's full mesh of the recording, `model.usdz`, with 1,228,113 triangles for alpha.2. The web model
  is that mesh cleaned, cut down to 150,000 triangles and textured, as a GLB the browser loads.
- **Bike frame.** The web model's coordinates. x points to the front wheel, y is up, and z is 0 on the rear wheel's plane with the drive side positive.
- **Cut-out.** A mask per photo that marks the bike and leaves out the garage, made by the BiRefNet model on the Mac.
- **Texel.** One pixel of the model's texture. On v2.4 a texel covers 0.52 mm of the bike.
- **Outline overlap.** The mesh's outline drawn from a photo's camera, compared with that photo's cut-out. It is the area both cover divided by the area either
  covers (IoU), so 1 is a perfect match.
- **Published run.** The rebuild of 2026-12-14 that picker versions v2 to v2.5 use. Picker v2.4 is web model v9 in
  [Capture quality](CAPTURE-QUALITY.md#web-model-v9-the-bike-cut-out-of-every-photo-published).

## Stage 1. Record

The Bike Capture app (`apps/ios`, version `0.1.0-alpha.8` in `apps/ios/project.yml:33`) records one walk around the bike on an iPhone with LiDAR. It saves a 12
MP photo each time the phone is steady and has moved 4 cm or 3° since the last photo, with the phone's pose and LiDAR depth
(`apps/ios/BikeCapture/Capture/FrameSelection.swift:8-24`, `RecordingSession.swift:297`, `:315`). From alpha.4 the walk has passes and then close-up
parts of 5 photos each. Alpha.8 has four passes, walked in full circles from the high one down to the low one, and eleven parts
(`CaptureGuide.swift:38-70`). Alpha.4 to alpha.7 had five passes, with a rear pass that alpha.8 removed, and six parts until alpha.5 and eight from alpha.6.
The app asks for three loops in each pass, each a step closer, and counts them from the camera poses of the saved photos (`CaptureGuide.swift:32-35`,
`LoopCounter.swift`). From alpha.8 a loop is a full circle, and a phone that stays in one place for 2 s gets a photo whatever the other rules say, at
most 3 in one place (`CaptureGuide.swift:232-264`).

- **In and out.** A bike that stands still goes in. `<name>.bikecapture.zip` comes out, with the photos, depth and confidence per photo, `poses.json`, browser
  copies and a manifest with the checklist ([Architecture](ARCHITECTURE.md#bike-capture1-ios-export-zip-or-toolsreconstruct-package)).
- **Checks.** The device log, `imageCount` and the photo count per segment in the manifest. The scorecard adds coverage per part. From alpha.7 the review on
  the phone shows the loops per pass and marks a pass with fewer than 2 in orange (`CaptureScreen.swift:223-238`). The loop count is not written to the bundle
  (`CaptureGuide.swift:168-175`).
- **Limits today.**
  - Nothing in the app checks how well each part was covered. A close-up part ends itself after 5 photos (`CaptureGuide.swift:69`, `:151-158`), so the three
    drivetrain parts, which are the rear derailleur, the crankset and from alpha.8 the cassette, add 15 photos, and the alpha.2 recording already has 10 of the chainring and 8 of the cassette from under 0.45 m.
  - The photos carry no exposure or ISO tags. The first real recording with the segmented flow is the alpha.5 test of 2026-12-15 (212 photos in 7.5 minutes,
    picker v3). Its five derailleur close-ups were taken from a median 0.73 m, at the far edge of the app's 0.4 to 0.7 m band.
  - The app does not notice when ARKit's frame jumps. In that test it moved 1.11 m and 51° between two photos 2.9 s apart, with tracking reported as normal on
    both, and the recording went on.
  - The first recording of the whole bike with three loops in each pass is the owner's alpha.7 recording of 2026-12-16, with 721 photos in 24 min 45 s. It has
    54 gaps of 4 s or more between two photos, and its cockpit part got 1 photo of 5. Alpha.8's 2 s rule and its two cockpit parts answer that
    ([Recording workflow](RECORDING-WORKFLOW.md#a-still-phone-always-gets-a-photo)).
  - A close-up reads its distance from the centre of the picture. Above thin parts such as the bars the centre can see the floor, and then the ring does not
    fill. Alpha.8's 2 s rule saves the photo anyway, and the reading itself is unchanged.
  - Alpha.8's loop count is checked by 7 unit tests on made-up walks and on the alpha.7 recording, where it counts 3, 4, 3 and 3 loops in the four passes.
    Nobody has run alpha.8 on a phone, so the 2 s rule, the tick sound, the close-up wording and the count on a real walk are unseen
    ([Recording workflow](RECORDING-WORKFLOW.md#what-alpha8-checked-and-what-it-did-not)).
  - [Recording workflow](RECORDING-WORKFLOW.md#recording-the-whole-bike-up-close-app-010-alpha8) has a protocol of three loops per pass that covers the whole
    bike up close with the app as built.

## Stage 2. Rebuild

One command on the Mac, `bun run rebuild` (`tools/reconstruct/cli.mjs`, `build.mjs`), turns the bundle into a dense `model.usdz`, a `poses.json` and
`<out>.report.json`. It has three sub-steps, and each can fail on its own. The alpha.2 rebuild took 21 minutes on an M4 Pro
([Capture quality](CAPTURE-QUALITY.md#web-model-v6-the-alpha2-recording-published)).

### 2a. Prepare

`ingest.mjs` unpacks the bundle and drops photos with limited tracking or a sharpness under 20 on a 320 px copy (`tools/reconstruct/ingest.mjs:247-268`).
`box.mjs` works out the bike box from the poses and the depth (`tools/reconstruct/box.mjs:94-202`), so RealityKit rebuilds the bike and not the room.

- **Checks.** `ingest.json` (kept, dropped, sharpness, angular coverage) and `report.box`.
- **Limits today.** Nothing in the rebuild reads the `segment` and `closeUp` labels the app writes since alpha.3. That is open as "Use the close-up flags in the
  rebuild and the viewer" in the [roadmap](../ROADMAP.md). The bike box comes from one fit between all of ARKit's cameras and all of RealityKit's
  (`tools/reconstruct/macos/Sources/BikeReconstruct/Box.swift:34-61`), so a tracking jump in the recording puts the box in the wrong place. The alpha.5 test
  lost the wheels' bottoms that way until its first 62 cameras were moved into the later frame by hand.

### 2b. Cameras

RealityKit solves its own pose (position and direction) for every photo. The tool hands it each photo with gravity, a focal-length hint and the high-confidence
depth, and it cannot hand it ARKit's poses or intrinsics (`tools/reconstruct/macos/Sources/BikeReconstruct/Recording.swift:119-126`). The result is `poses.json`
in RealityKit's frame, which stage 4 and the splat use to project every photo.

- **Checks.** Photos used and skipped, and the scale and median residual of one fit between all of ARKit's cameras and all of RealityKit's, with a warning when
  the scale is off by more than 2% (`BikeReconstruct.swift:338-343`, `tools/reconstruct/build.mjs:247-253`). The scorecard adds a check per camera.
- **Limits today.**
  - The rebuild has no check of one camera against its own photo. ARKit's cameras sit a median 63 mm from RealityKit's, which is more than the 18 mm of a
    misplaced close-up, so the fit's one median cannot show it.
  - In the published run, 63 of 472 cameras land more than 5 mm away in a second rebuild of the same photos, and 49 of the 63 are close photos. Four of the five
    batches they come in look at the front end from low in front, straight ahead or above. The bars did not turn while recording. The steering angle read from
    the photos stays within 1.2° from the first photo to the last, so the solver misplaced those photos on a still bike.
  - Placing those photos again against the steady ones and the dense model fixes most of them. 50 got a new camera and 14 were left out, and the close ones
    that were kept went from an outline overlap of 0.60 to 0.79. The repainted model changed in 5% of its texels, because those photos carry only 2.6 to 6.0% of
    the paint weight at the front end.
  - A camera that stays put between two rebuilds can still be wrong. 35 of the 409 steady photos have under 15% of their tracked corners within 8 px of where
    the model puts them, the front hub's close-ups among them. No check in the repo sees that yet.
  - `poses.json` carries no focal length from RealityKit, so stage 4 and the splat project with ARKit's (2865 to 3062 px per photo, median 2882). That is about
    2% short for the far photos. With one shared 2938 px the far photos' outline overlap goes from 0.76 to 0.82 and the close photos' stays at 0.77. In a
    separate test on 24 steady photos, corner matches within 8 px went from 16,896 to 37,542 with a shared 2925 px. Whether the app's value or RealityKit's own
    solve is off is not known.
  - RealityKit's frame and scale change from run to run. One rebuild of the same photos came out 1.30 times the size of the published run, so stand boxes,
    spokes, areas and pins belong to one run's frame.
  - RealityKit can place a photo on the wrong side of the bike, upside down. On the alpha.7 recording it did that to 130 of 721 photos, 49 of the hub-height
    loop's 113 and 81 of the low pass's 147. A wheel fills much of each of them, and a wheel looks the same from the other side turned over. Each of those
    cameras is rolled 180° against the phone's own gravity reading and sits a median 0.83 m from where ARKit has it. The tool's only message was "scale differs
    by -17.3%", and the bike box it fitted through those cameras cut the wheels' bottoms off. Nothing in the rebuild compares a camera's roll with the
    phone's gravity ([roadmap](../ROADMAP.md)). v4 was rebuilt without those photos, so they add nothing to its shape or its colour.

### 2c. Shape

RealityKit builds the dense mesh inside the bike box, with sequential ordering, normal feature sensitivity and its own object masking on
(`BikeReconstruct.swift:61-63`, `:158`). The default detail is `custom` at 250,000 polygons (`tools/reconstruct/build.mjs:39-47`), and the Hook's alpha.2 run
used `raw`.

- **Checks.** Triangles, median edge length and size (`tools/reconstruct/inspect-usdz.mjs:68-76`), a warning when the cameras leave a gap of more than 90°
  around the bike (`build.mjs:264-266`) and a verdict in `<out>.report.json` (`build.mjs:28-37`). The scorecard adds the shape against the cut-outs, per part.
- **Limits today.**
  - Thin and small parts fuse. On the alpha.2 dense model the chainring is a solid disc with the crank fused to it, and the cassette and derailleur are one
    lump, at triangles 1.8 mm across.
  - Photogrammetry drops the spokes in every setting, so stage 3 adds them ([Added spokes](RECONSTRUCTION.md#added-spokes)).
  - Two reruns of the same photos did not help. RealityKit with the cut-outs as its masks raised the cassette's filled share from 11.6% to 23.3%, and a box
    around the drivetrain alone left the chainring's overlap at 0.84.
  - Nobody has compared feature sensitivity, sample ordering or object masking on a real recording, and nobody has measured how much the shape changes between
    two runs with the same settings.
  - A part rebuild of one box does not get finer. Four runs of the alpha.7 rear box made the cassette one cone with a 2.1 to 2.2 mm edge whatever the
    photos or the depth. v4.1's rear box comes from one of them (181 photos) and moved the cassette's overlap from 0.7558 to 0.7658 and the rear rotor's
    from 0.7716 to 0.7791. The part rebuild and the merge are one-off scripts outside the repo.

## Stage 3. Web model

`tools/reconstruct/web-model.mjs` drives Blender (`web-model/bake.py`) to turn the dense model into a GLB a phone can load, in about 100 s on an M4 Pro
([Reconstruction](RECONSTRUCTION.md#web-model)). It moves the mesh into the bike frame (`bake.py:300-302`) and removes the ground, the `remove` boxes (stands,
racks), the broken spoke stubs and small loose pieces (`bake.py:103-141`). It cuts the mesh down to 150,000 triangles and bakes colour at 4096² and normals and
ambient occlusion at 2048² from the dense model (`web-model.mjs:110-113`). Then it adds the spokes as new geometry and compresses with Meshopt and KTX2
(`web-model.mjs:284-285`).

- **In and out.** The dense `model.usdz` and a `crop.json` go in. The `crop.json` holds the bike-frame transform, the stand boxes and each wheel's hub and rim.
  A GLB comes out.
- **Checks.** `report.json` and `summary.json` in the work dir hold the triangles in, cropped and out, the atlas use and the download and GPU bytes
  (`web-model.mjs:288-289`).
- **Limits today.**
  - A person or a one-off script writes `crop.json`, and the repo has none. "Fit wheels automatically" and "Bike frame for the web step from the rebuild" are
    open in the [roadmap](../ROADMAP.md).
  - The 150,000 triangles spread evenly, at a 4.9 mm median edge where the dense model has 1.8 mm.
  - More triangles did not change any part's outline on v4. Scored like the dense model, the web model reads the same at 300,000 and at 600,000 triangles,
    and within 0.01 of the dense model for every part.
  - The spokes are added geometry, and the stand boxes cut the floor rack where it touches the tyre, which leaves a gap and a ragged edge under the rear tyre.
  - Since v4.1 the bake rebuilds the tyre arc the floor hid from a clean arc of the same tyre ([Round tyres](RECONSTRUCTION.md#added-spokes)). The copies
    are not welded to the tyre, so the bike check lists each as a loose piece, and a fifth of their texels have no photo (19.5% rear, 22.4% front), so
    stage 4 colours them from their neighbours. From below the front sidewall shows a thin dark ragged line with a few see-through specks.
  - Since v4.1 thin sheets between the spoke cones go. One thin strand left of v4.1's front caliper stays, and why the rule misses it is not measured.
  - A dense model written as GLB splits at every texture seam, and the crop then drops whole atlas islands as loose pieces (on v4.1's merged model it
    kept 761,611 triangles where v4 kept 1,020,893). Give stage 3 a USDZ.
  - When the floor is inside the rebuild's box, as on the alpha.7 recording, the ground cleanup leaves a fringe of floor under each tyre, and the rack's
    rails where the rear tyre stands on them. v4's crop removes both with 240 boxes of 4 mm that follow each tyre's outline from below, written by a one-off
    script.
  - The one-off wheel fit can put a hub in the wrong place. On v4 its rim step ran away on the front wheel (its residual grew from 9.3 to 13.5 mm in three
    rounds) and left the hub 29 mm from the centre of the tyre's outline. The spoke clean-up then removed 39,691 triangles. With the hub on the outline's
    centre it removed 8,442 (the crop's boxes also changed between the two runs).
    No test runs a whole Blender bake.

## Stage 4. Surface from the photos

This stage puts colour and materials on the web model from the photos. It runs from one-off scripts outside the repo, in
`~/Downloads/bombtrack-build/genai/scripts/` on the owner's Mac. They made picker versions v2.1 to v2.5, which all have v2's shape.

| Step | Script | What it does |
|---|---|---|
| 4a. Cut-outs | `mask.py` | BiRefNet marks the bike in each photo. Since v2.4. |
| 4b. Colour | `project.py`, `blend.py` | Projects the 12 MP photos onto the web model through stage 2b's poses, keeps the 6 best views per texel and blends the views that agree. Since v2.1. Since v4.1 two guards: a photo whose texel lies more than 2 cm behind the nearest surface within 16 px weighs 0.15, and a jury of every photo that sees a 4 x 4 block vetoes a sample more than 112 levels from their median. |
| 4c. Materials | `orm.py` | Marigold, a diffusion model run on the Mac, removes the garage's shading. The script writes a roughness map and the material goes matte. v2.2 and v2.3. |
| 4d. Holes | `alpha.py` | Cuts texels that most photos see background through. v2.4. |
| 4e. Repack | `repack.mjs` | Writes the GLB with KTX2 textures. |

- **In and out.** The web model, the photos and stage 2b's poses go in. The published GLB comes out.
- **Checks.** The scripts print the texel size, the share of texels with three or more photos, the brightness against the photos and the share of holes. No file
  keeps those numbers.
- **Limits today.**
  - No agent and no CI run can rerun this stage, because its scripts are not in the repo. That is open as "Photo texture in the web step" in the
    [roadmap](../ROADMAP.md).
  - It cannot repair stage 2. Photos projected onto a wrong surface (2c) or through a misplaced camera (2b) land in different places, and the blend averages
    them.
  - v4.1's two guards cost coverage. On v4's mesh texels with 3 or more photos went from 96.7% to 95.9%, and 4.97% of the texels moved by more than 30
    levels, darker by 10 to 25 levels in the five largest places.
  - De-lighting (4c) can wash out dark parts. On the alpha.5 test it brightened the cassette by a median 1.85 times and the derailleur by 1.72, so v3 is painted
    without it. One strength for the whole bike is all the script has.
  - It projects with ARKit's focal length for each photo, which is about 2% short for the far photos (stage 2b's limits). `FOCAL_JSON` in the scripts'
    `common.py` takes another value per photo.
  - A texel is 0.52 mm and the atlas is 38.6% used.

## Stage 5. Show

Stage 5 has two parts. In 5a, publish, someone copies the GLB and a `scene.bike.json` into `apps/web/public/scenes/<id>/` and adds an entry to
`scenes/index.json`. In 5b, display, the three.js viewer draws the model with ACES tone mapping, the `RoomEnvironment` map, one directional light and one
hemisphere light (`apps/web/src/viewer/Viewer.ts:87`, `:114-125`).

- **Checks.** `apps/web/e2e/perf.spec.ts` opens every published version and checks its triangle count, its compressed colour, normal and AO maps, its spokes and
  its cut-out flag. The repack step prints the download size and the phone GPU memory, to compare with the version before and with the 20 MB model in
  [Goals](GOALS.md).
- **Limits today.**
  - No script moves a web model into `scenes/`. `tools/publish-scene.mjs` installs share packages only (`tools/publish-scene.mjs:51-55`).
  - Every bike shares the viewer's lighting. v2.3 matched its texture and materials to the photos under that lighting (median brightness 69 on both,
    [Capture quality](CAPTURE-QUALITY.md#web-model-v8-matched-to-the-photos-in-the-viewer-published)), so a change to the tone mapping means checking that
    match again ("Neutral tone mapping in the viewer" in the roadmap).

## Side path. Splat

Brush trains a Gaussian splat from stage 1's photos, stage 2b's poses and stage 4a's cut-outs. A splat is a cloud of coloured blobs trained to look like the
photos, and it has no surface. Its own page, `splat.html`, shows it, and PR #65 adds that page together with `docs/SPLATS.md`. The training scripts are
outside the repo.

- **Checks.** None with a number. The published splat held back no photos to score it against.
- **Limits today.** The published splat is a first run at half resolution (2016 px of 4032) with 694,323 of the 2,000,000 splats allowed, and its edges are
  fuzzy and spiky. It trained on stage 2b's cameras, so the misplaced close-ups reach it too. Nobody has tried a splat on a phone.

## What you see and which stage causes it

| What you see | Stage | Evidence |
|---|---|---|
| Chainring a solid disc, crank fused to it, cassette and derailleur one lump | 2c | The dense model already shows it in a grey render with no texture. Its triangles are 1.8 mm across, and a cassette cog is about 2 mm thick with 2 mm gaps. For v4.1 a built 10-cog cassette with a plain material was tried and looked worse than the lump from normal viewing distance. |
| Smeared, glassy texture on those same parts | 4b, because of 2c | Photos projected onto a wrong surface land in different places and the blend averages them (inferred). Where the shape is right the lettering is sharp, as on the crank arm and the rim decals. |
| Fork, front wheel and cockpit soft or doubled up close | 2c, then 4b | The dense model has the left bar twice, two lobes a bar's width apart, and no repaint removes that. Placing the 63 moved cameras again (2b) changed 5% of the texels and little you can see. A shared focal length of 2938 px in the texture step raised the cockpit's detail number by 14 to 19% and left the fork, hubs and drivetrain within 2%. |
| Ragged undersides of both tyres | 3, because of 1 | The crop removes the floor and the stand from the contact area. On v4 the 245° to 295° rear arc averages 2.8 mm off its usual section and the 255° to 295° front arc averages 3.3 mm. v4.1 rebuilds the arc in stage 3, and the bike check's 245° to 295° mean goes from 2.57 to 0.36 mm (rear) and 2.73 to 0.32 mm (front). |
| Dark ragged line and specks along v4.1's front sidewall, from below | 4, because of 1 | A fifth of the rebuilt arc's texels have no photo, because the floor hid that surface, and take their neighbours' colour. |
| Ribbons outside the front brake rotor | 3 | The closed sheets on v4 lie 85 to 119 mm from the front hub axis and 10 to 17 mm off the wheel plane. v4.1's thin-sheet rule removes them (thin sheets near a rotor 4 to 0) and leaves one strand left of the caliper. |
| Lump on the drive-side seat stay | 2c, inferred | The v4 surface measures 14.0 mm wide 20 to 70 mm below the tyre crossing and 15.8 to 16.9 mm wide 80 to 130 mm below it. Unchanged in v4.1. |
| Blue streak on the rear tyre | 4b | In the v4 GLB the colour differs by up to 71 chroma levels at the rear stay crossing. v4.1's occluder guard took the rear tyre's frame-blue texels from 5,199 to 38 on v4's mesh. |
| Head-tube logo smeared behind the cable | 4b, and 2c for the cable | v4.1's jury took the dark share on the head tube from 57.0% to 39.6% on v4's mesh. The logo stays blurred behind the cable, which is a flat ribbon in the dense model. |
| Spokes look drawn | 3 | They are added geometry. |
| White patches in the chainring's holes | 4d | v2.4 fixed them. |
| A layer of wax, milky tyres | 4c and 5b | v2.3 fixed it in the texture. Part of the cause is the viewer's lighting, still open as "Neutral tone mapping in the viewer". |
| Soft when zoomed in close | 4 and 1 | A texel is 0.52 mm, and the median drivetrain photo has 0.42 mm per pixel. |
| Bars turned 48° | 1 | The bike stood that way in the recording. |
| Splat edges fuzzy and spiky | Side path | A first run with near-default settings. |
| Pedal light grey and glassy, or with a white patch | 4b on the alpha.5 test, not known on v2.x | On the test 3.6% of the texels are seen by no photo and kept the rebuild's baked colour, white on the pedal. v3 colours them from the nearest painted surface. Nobody has checked v2.x for the same cause. |
| Dark drivetrain parts washed out, grey-brown | 4c | On the alpha.5 test the de-lighting brightened the cassette by a median 1.85 times. Without it the black parts read 20 / 42 / 87 against the photo's 13 / 46 / 76. v3 is painted without it. |

## Baseline: Bombtrack Hook v2.4

The tables for stages 1, 2b, 2c and 3 are the scorecard's own output for the alpha.2 recording and the published run, so a later build compares row by row
with the same command. The last table has the checks the scorecard does not print, with their sources.

**Stage 1, record.** A photo sees a part when at least a quarter of it is in the frame and not hidden. These counts differ from the investigation's because
the scorecard counts every vertex of the dense mesh in a part's box, where the investigation sampled the web mesh.

| Check | Value |
| --- | --- |
| Photos | 474 |
| Camera height, 10th / 50th / 90th percentile (m) | 0.29 / 0.83 / 1.39 |

| Part | Photos that see it | Distance, 10th / 50th / 90th percentile (m) | mm per pixel, best 10% / median | Under 0.45 m | Under 0.6 m | From below |
| --- | --- | --- | --- | --- | --- | --- |
| chainring + crank | 250 | 0.74 / 1.20 / 1.58 | 0.25 / 0.42 | 10 | 18 | 13 |
| cassette + rear mech | 221 | 0.62 / 1.21 / 1.85 | 0.21 / 0.42 | 8 | 22 | 8 |
| rear rotor + caliper | 222 | 0.57 / 1.23 / 1.78 | 0.20 / 0.43 | 7 | 26 | 23 |
| front hub + rotor | 265 | 0.56 / 1.03 / 1.42 | 0.19 / 0.36 | 16 | 31 | 20 |
| fork + head tube | 237 | 0.69 / 0.99 / 1.15 | 0.24 / 0.34 | 3 | 10 | 39 |
| cockpit | 258 | 0.51 / 0.95 / 1.61 | 0.17 / 0.33 | 24 | 34 | 65 |
| frame (main tubes) | 291 | 0.79 / 1.13 / 1.40 | 0.27 / 0.39 | 4 | 5 | 45 |

**Stage 2b, cameras.** The other run is a second rebuild of the same photos. A photo is close when the bike it sees is under 0.6 m away.

| Check | Value |
| --- | --- |
| Cameras posed | 473 of 474 photos |
| Outline overlap, far photos (visible bike over 0.6 m away) | 0.76 (median of 355) |
| Outline overlap, close photos | 0.77 (median of 118) |
| Cameras moved over 5 mm in the other run | 63 of 472 |
| Movement of the moved cameras | median 18 mm, largest 55 mm |
| Outline overlap of the moved cameras | 0.63 with `--run`, 0.72 with `--other-run` |

| Photos | Count | Outline overlap, `--run` | Outline overlap, `--other-run` |
| --- | --- | --- | --- |
| Far, camera steady | 341 | 0.76 | 0.76 |
| Far, camera moved | 14 | 0.67 | 0.74 |
| Close, camera steady | 68 | 0.82 | 0.82 |
| Close, camera moved | 49 | 0.60 | 0.71 |

**Stage 2c, shape.** For each part the scorecard compares about 40 photos that look at it from within 1.3 m. "Filled" is where the mesh covers what the
cut-out calls background. "Missing" is where the cut-out says bike and the mesh has nothing there. Both are a share of the part's pixels.

| Part | Photos compared | Filled | Missing | Overlap (IoU) |
| --- | --- | --- | --- | --- |
| chainring + crank | 49 | 8.5% | 7.8% | 0.84 |
| cassette + rear mech | 41 | 11.6% | 19.4% | 0.69 |
| rear rotor + caliper | 47 | 8.7% | 11.8% | 0.80 |
| front hub + rotor | 44 | 13.9% | 16.6% | 0.69 |
| fork + head tube | 44 | 13.7% | 10.7% | 0.76 |
| cockpit | 44 | 8.8% | 12.7% | 0.78 |
| frame (main tubes) | 41 | 7.6% | 7.3% | 0.85 |

The frame's 0.85 is the floor of this check, because the frame's shape is right and its 7% on each side comes from mask edges and small pose errors (the
investigation's reading). The check sees outlines only. It rates the chainring at 0.84, as high as the frame, because a crank fused onto a solid ring has almost
the same outline as the real parts.

**Stage 3, web model.**

| Check | Value |
| --- | --- |
| Triangles | 150,767 |
| Median edge of low.glb | 4.9 mm |
| Atlas used | 38.6% |

**Checks the scorecard does not print.** The scripts named here are on the owner's Mac, outside the repo.

| Stage | Check | Value | Source |
|---|---|---|---|
| 1 | Photo size and recording time | 4032×3024, 9 min 51 s | [Recording workflow](RECORDING-WORKFLOW.md#what-went-wrong-in-the-owners-alpha2-recording) |
| 1 | Soft photos | 15 under 0.7× their neighbours' sharpness | Recording workflow |
| 1 | Exposure and ISO per photo | not recorded, the JPEGs carry no exposure tags | the investigation's EXIF read of one photo |
| 2b | ARKit against RealityKit cameras | median 63 mm apart after a plain fit | the investigation's `part_box.py` |
| 2c | Dense model | 1,228,113 triangles, 1.8 mm median edge | [Capture quality](CAPTURE-QUALITY.md#web-model-v6-the-alpha2-recording-published) |
| 4 | Texel size | 0.52 mm median | `project.py` log |
| 4 | Texels with 3 or more photos | 97.7% | `blend.py` log |
| 4 | Brightness against the photos | 67 against 69 | [Capture quality](CAPTURE-QUALITY.md#web-model-v9-the-bike-cut-out-of-every-photo-published) |
| 4 | Holes cut | 2.38% of texels | `alpha.py` log |
| 5 | Download, phone GPU memory | 8.74 MB, 18.7 MB | `repack.mjs` output |

## Since the baseline

| Version | Stage changed | Its rows, before and after | What you see |
|---|---|---|---|
| v2.5 (re-aligned photos) | 2b, as stage 4b uses it: 50 close-up cameras placed again, 14 left out, one focal length of 2938 px for the 409 steady photos | Outline overlap of far photos 0.76 to 0.82, of close photos 0.77 to 0.82 | Bar tape, stem cap and front tyre tread crisper. Drivetrain unchanged. [Capture quality, v10](CAPTURE-QUALITY.md#web-model-v10-the-photos-re-aligned-with-the-model-published) |

| v3 (alpha.5 test recording) | 1: a new recording, 212 photos. 2: its first 62 ARKit cameras moved into the later tracking frame. 3: a crop that follows the rear tyre. 4: one focal length of 2940 px, no de-lighting, unseen texels coloured from their neighbours | Against v2.5: chainring overlap 0.86 to 0.91, cassette and derailleur 0.75 to 0.83 with missing 17.9% to 8.3%, cockpit 0.85 to 0.76 | Chainring teeth and windows, a whole pedal, a derailleur cage; dark drivetrain parts match the photos. Cassette still a lump, cockpit worse. [Capture quality, v11](CAPTURE-QUALITY.md#web-model-v11-the-alpha5-test-recording-published) |
| v3.1 (alpha.5 test 8K texture) | 3: 300,000 triangles and an 8192² colour atlas, v3's crop. 4: v3's settings on the new atlas | Against v3: texel 0.54 to 0.26 mm; edge strength on the chainring close-up 6.6 to 10.1, where the photo has 16.0; download 8.46 to 16.89 MB, GPU memory 18.7 to 50.7 MB | Readable print on the crank and derailleur, single chain links. Same shape. Not checked on a phone. [Capture quality, v11](CAPTURE-QUALITY.md#web-model-v11-the-alpha5-test-recording-published) |
| v4 (alpha.7 recording) | 1: a new recording, 721 photos. 2: rebuilt without 132 photos, 130 of which RealityKit had placed upside down on the other side of the bike. 3: v3.1's settings, with a crop that follows both tyres from below and a front hub moved 29 mm onto the tyre's centre. 4: v3.1's settings | Against v3: cockpit overlap 0.76 to 0.86 with missing 18.1% to 10.2%, chainring 0.91 to 0.88, front hub missing 9.5% to 15.5%. Against v3.1: texels with 3 or more photos 95.3% to 96.7%, holes 2.19% to 1.49%, download 16.89 to 15.30 MB, GPU memory 50.7 MB in both | The first whole cockpit with straight bars; frame, rim and crank print readable; a derailleur with both pulleys. Cassette still a lump, lever blades thin. Not checked on a phone. [Capture quality, v12](CAPTURE-QUALITY.md#web-model-v12-the-alpha7-recording-published) |
| v4.1 (alpha.7 recording, repaired) | 2c: the rear box from a part rebuild of 181 photos, merged into v4's model as USDZ; a built 10-cog cassette tried and not kept. 3: tyre undersides the floor hid rebuilt from each tyre's clean arc, thin sheets between the spoke cones removed. 4: two guards against colour from an occluder (a 16 px margin and a jury of all photos) | Against v4: cassette overlap 0.7558 to 0.7658, rear rotor 0.7716 to 0.7791, the rest within 0.01. Bike check: rear wheel slices flagged 11 to 1, front 8 to 0, thin sheets near a rotor 4 to 0, tyre colour 4 to 0, findings 56 to 44. Texels with 3 or more photos 96.7% to 94.1%, holes 1.49% to 1.07%, download 15.30 to 17.20 MB, GPU memory 50.7 MB in both | Round tyres from below, no ribbons under the front caliper, no blue on the rear tyre, a lighter head tube logo. Cassette still a lump; a step where the rear box's edge crosses the seat stay. Not checked on a phone. [Capture quality, v13](CAPTURE-QUALITY.md#web-model-v13-v4-repaired-stage-by-stage-published) |

The stage 2c rows of the baseline read 0.02 to 0.07 higher through v2.5's cameras with the same shape (cockpit 0.78 to 0.85, cassette 0.69 to 0.75). Compare a
new shape through the same cameras as the old one.

## The scorecard

One command prints the scripted checks for any build, with one heading per stage and tables under it:

```sh
bun run scorecard -- --capture <dir> --run <dir> --mesh <file> --crop <crop.json> [--masks <dir>] [--parts <parts.json>] [--other-run <dir>] [--web <dir>] [--out <scorecard.json>]
bun run scorecard -- --self-test
```

| Option | What to give it |
|---|---|
| `--capture` | The unpacked recording, for the intrinsics in its `poses.json` |
| `--run` | A rebuild's folder with its `poses.json` |
| `--mesh` | The rebuild's dense mesh in the run's frame, as a GLB from `tools/usdz-to-glb.py`, a PLY or an OBJ, or a `<name>-pts.npy` file with its `<name>-tri.npy` twin beside it |
| `--crop` | The web step's params file, with the transform to the bike frame and the stand boxes |
| `--masks` | The bike cut-outs, named `<photo stem>.png` with the bike in white. Without them the scorecard skips the outline and shape checks |
| `--parts` | Part boxes in the bike frame (example: `tools/scorecard/parts.example.json`, the Hook's seven parts). Without them the scorecard skips the per-part rows |
| `--other-run` | A second rebuild of the same photos, for the camera comparison |
| `--web` | The web step's work dir, for stage 3 |
| `--out` | Where to write the same numbers as JSON, under the keys `stage1`, `stage2b`, `stage2c` and `stage3` |

It needs Python with `tools/scorecard/requirements.txt` installed, and `SCORECARD_PYTHON` picks the interpreter. Without the packages it exits with code 1 and
an install hint. `--self-test` runs on a synthetic scene and reads no file. The scorecard's v2.4 run takes about 30 s.

These two commands made the baseline above, with placeholders for the private paths:

```sh
blender --background --python tools/usdz-to-glb.py -- <published run>/model.usdz <dense>.glb
bun run scorecard -- --capture <unpacked recording> --run <published run> --mesh <dense>.glb --crop <crop.json> --masks <cut-outs> --parts tools/scorecard/parts.example.json --other-run <second rebuild> --web <web step work dir> --out scorecard-v2-4.json
```

| Stage heading | Rows | How to read them |
|---|---|---|
| Stage 1 Record | Photos, camera height, and with `--parts` the photos that see each part, their distance, mm per pixel, and the counts under 0.45 m, under 0.6 m and from below | A part is thin when few photos see it from under 0.45 m. Fewer mm per pixel means more detail to rebuild from. A part is the mesh's vertices inside its box, so the counts move by a few photos when the mesh changes. |
| Stage 2b Cameras | Cameras posed. With `--masks`, the outline overlap of far and of close photos. With `--other-run`, the cameras that moved over 5 mm and how far. With both, the overlap of far and close, steady and moved photos in each run | A camera that moves between two rebuilds of the same photos is suspect. On v2.4 the steady close photos overlap at 0.82 and the moved ones at 0.60. Both runs' cameras are scored against the mesh of `--run`, which favours `--run`. |
| Stage 2c Shape | With `--masks` and `--parts`, the photos compared, filled, missing and overlap per part | Compare each part with the frame's 0.85. The check sees outlines only, so a fused part can still score high. |
| Stage 3 Web model | With `--web`, the triangles, the median edge and the atlas use | The edge shows how much of the dense model's 1.8 mm is left after the cut to 150,000 triangles. |

What has no script yet:

- **Stage 4.** Its numbers come from the texture scripts' logs until that step is in the repo.
- **Stage 5.** Its numbers are the download size and the GPU memory that the repack step prints, read against the size budgets.
- **A photo-match check.** A render from each photo's camera compared with the photo would score stages 2 to 4 together and would see surfaces, not only
  outlines. It does not exist.

## The bike check

After stage 4, measure the GLB and inspect 3 contact sheets through the stage 5 viewer:

```sh
bun run bikecheck -- apps/web/public/scenes/bombtrack-hook-v4/bombtrack-hook.glb --out /tmp/bike-check-v4 --hints tools/bikecheck/hints/bombtrack-hook-v4.json
```

Any published-style GLB can be the input. Wheel fitting expects an upright mesh in metres, front towards +X, drive side towards +Z. The CLI uses the installed Playwright Chromium or `PW_CHROMIUM_PATH`. It writes 2 reports and a pair of views per flagged box. When Chromium is unavailable it writes the numbers and reports that the pictures are missing. The [model-review skill](../.agents/skills/model-review/SKILL.md) gives the inspection order.

| Check | Starting threshold | What to compare |
|---|---|---|
| Tyre and rim section | 2 mm average deviation across 10° of wheel | Compare the same 5° slices. 0° is forward and 270° is the underside. |
| Loose mesh | 0.5 cm² | The largest group of connected shown triangles supplies the reference. Check whether detached pieces are intentional. |
| Thin sheet | Faces within 2.5 mm, with at least 1 cm² and 10 mm span | Look at the red box. Within the rotor clearance the area threshold is 0.09 cm². Real brake and drivetrain parts can trigger this check. |
| Tyre colour | 50 chroma levels over at least 0.4 cm² | Compare the difference between the red and green channels and between the blue and green channels against the median at the same radial depth and side of the tread. This check reads a single Basis KTX2 base-colour atlas. |
| Tube shape | 4 mm local centre deviation, diameter change above 2 mm or 12% of width, or radial spread increase above 3 mm or 10% of width | Compare against the sections 30 to 60 mm either side. Use the larger limit for width and spread. The JSON also holds the width, radial spread and centre distance from the end-to-end chord at each 10 mm station. Smooth bends can have a large chord distance. |

Without `--hints`, round patches with 5 to 32 mm radius seed automatic tube candidates. Use hints when the candidate cannot be identified or where a bag, a bottle or merging surfaces make the trace ambiguous. The v4 hint file gives 11 named sections. Each entry provides a `part`, a `radius` in metres and an ordered `points` array of 2 or more approximate centres in model-root coordinates. Intermediate points follow intentional curves. Stop short of joints and welds. A station needs visible surface across at least half of its 16 angular bins. Compare the count of measured stations as well as the measurements.

The check uses geometry and texture already in the GLB. Look at the cassette, brake calipers, cable shapes and lettering in the standard views. A 3 to 5 mm triangle can hide a tooth or gap. Intended taper, oval tubes, decals and accessories can look unusual to these checks.

## How to ask for an improvement

1. Describe what you see ("the cassette is one lump") or name the stage ("step two has to be improved").
2. The reply starts with the stage and its evidence, which is the row of the table above or a new measurement when the symptom is not in it.
3. One stage changes. Later stages rerun unchanged on its new output.
4. The scorecard runs before and after, and the reply compares that stage's rows with the baseline.
5. The result ships as a new Bike picker version next to the old ones, so you can compare them on the site.

### Point at the spot with review marks

Review marks replace a screenshot with a red box drawn on it. You mark the spot on the model itself, and the agent gets the spot's position, your camera
and your words. The owner's half is steps 1 to 3 and the agent's half is steps 4 to 6:

1. Open the model on the site and choose **Review** in the top bar, next to View, Edit and Present. It works on a phone and on a laptop.
2. Turn and zoom until the fault fills the view, tap it, write what is wrong and choose **Save**. A red ring with a number marks the spot and the panel
   lists the text. **Edit** changes the text and **Delete** removes the mark.
3. When every fault is marked, choose **Copy JSON** and paste it into the chat, or choose **Download** and send the file. The marks stay in that browser,
   so a reload keeps them, and they never show to a customer.
4. The agent saves the JSON as a file and runs `node tools/review-shots.mjs --scene scenes/<id>/scene.bike.json --review <file> --out <dir>`. It writes
   one picture per mark from the view you had, and `marks.txt` with each mark's number, text and position on the model. The agent reads the pictures.
5. The agent names the stage for each mark, and steps 2 to 5 of the list above apply to it.
6. To see the marks in the viewer, the agent or the owner opens the same file with **Open…** or drops it on the bike, and selects a mark in the list
   to fly to its view.

The format is `bike-review/1` in [Architecture](ARCHITECTURE.md#bike-review1-review-marks-reviewjson). It names the scene and the model's triangle count, so
the agent can tell which version was marked. It works the same for any bike, because a mark only holds a point on the model and a camera. Marks from one
recording do not line up on another recording of the same bike. Whether they line up on a rebuild of the same recording is not tested, because no such
pair of versions has marks yet.
