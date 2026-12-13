# Roadmap

The backlog autonomous sessions work through, top to bottom. Each item is sized for one
session / one PR. Protocol is in [AGENTS.md](AGENTS.md#autonomous-session-protocol).

Markers: `[ ]` open · `[~]` in progress (draft PR open) · `[x]` done (in an open or merged PR).

## Milestone 0: Project ops

- [x] **Docs & progress site**: Fumadocs static site (`apps/docs`) generated from the repo's markdown, with a roadmap progress dashboard and a "How to test" guide, published with the viewer to GitHub Pages by `tools/publish-pages.sh` (site at `/bike-3d-brew/`, viewer at `/bike-3d-brew/app/`).
- [x] **Auto-publish on develop**: a workflow (`contents: write`) that runs `tools/publish-pages.sh --source develop` on every push to `develop`, so the site stays current even when no agent session runs.
- [x] **PR previews**: publish each open stack PR under `/bike-3d-brew/pr/<n>/` (docs + viewer) and link them from the Progress page, so the owner can test a PR before merging it.
- [x] **Prune stale previews**: a scheduled job that removes `/pr/<n>/` for PRs that are no longer open (a missed or failed close run leaves them behind), and squashes gh-pages history once it grows large (each preview adds a full site copy to the branch). Done: `prune-previews.yml` runs daily and removes the preview of every closed PR; when gh-pages passes 200 commits it squashes the history, pushing with `--force-with-lease` on the base it read.
- [x] **Preview link on the PR**: comment (or update one sticky comment) on each PR with its preview URL, so the owner can open it from the GitHub app. Done: `pr-preview.yml` keeps one sticky comment (marker `<!-- pr-preview -->`) with the Docs and Viewer links on each PR.
- [x] **Bun as package manager**: Bun 1.4.4 with frozen root and docs locks, Bun scripts in CI/Pages/Orca and repo docs; Node 22 stays the runtime. Done: [docs/BUN-MIGRATION.md](docs/BUN-MIGRATION.md).

## Milestone 1: Foundation (PR 1)

- [x] Web viewer: three.js, orbit, fly-to areas, background modes (clear / chroma green / studio / dark)
- [x] Scene format `bike-scene/1` with validation, local persistence, import/export
- [x] Areas (hotspots) and sales comments pinned to the model surface, edit + present modes
- [x] Procedural demo bike with seeded areas and comments
- [x] iOS app skeleton: Object Capture (object + area mode), on-device reconstruction, poses, bundle export
- [x] CI: web typecheck/test/build, unsigned iOS build on macOS, Pages deploy workflow

## Milestone 1.5: Photos & video → 3D

Top priority: any photo set or video of a bike (any camera) must become a `bike-capture/1` bundle the viewer opens. Research and recommendation: [docs/RECONSTRUCTION.md](docs/RECONSTRUCTION.md).

- [x] **Reconstruction research**: options for bikes (Object Capture on macOS, COLMAP + OpenMVS, Meshroom, Gaussian splats, cloud APIs, AI image-to-3D), recommendation, photo and video capture protocols, owner decisions (docs/MANUAL-STEPS.md). Vendor prices/terms still to verify against current pages.
- [x] **`ingest` CLI** (`tools/reconstruct/`, Node/TS + ffmpeg): photos and videos → sharp, deduplicated, EXIF-upright JPEG frames (variance-of-Laplacian sharpness + novelty selection, 80–200 frames), HEIC → JPEG, coverage report; unit-tested scoring. Done: `cli.mjs ingest` takes videos, photo folders or an iPhone bundle; video frames are chosen by variance-of-Laplacian sharpness plus novelty (default 150, 80–250) and extracted upright at full resolution; bundle HEICs are copied byte-for-byte; `ingest.json` reports kept/dropped, coverage and warnings.
- [x] **COLMAP → `bike-poses/1` conversion**: parse `cameras.txt`/`images.txt`/`points3D.txt`, world→camera OpenCV axes → camera→model −Z/+Y, with tests on synthetic COLMAP output generated from ground truth. Done: `tools/reconstruct/colmap.mjs` (`cli.mjs poses`), round-trip + reprojection tests in `apps/web/test/reconstruct.test.ts`; each sample also carries the COLMAP intrinsics as `camera`.
- [x] **COLMAP binary models**: read `cameras.bin`/`images.bin`/`points3D.bin` directly (skip `model_converter`); TXT wins when both exist; points are optional and a missing or bad `points3D` gives a warning, not a failure. Done: `tools/reconstruct/colmap.mjs` reads the binary records with bounds checks, `apps/web/test/reconstruct.test.ts` checks that binary and TXT give the same poses and rejects truncated records.
- [ ] **Real COLMAP run**: check the converter on a real `colmap automatic_reconstructor` run over rendered fixture photos (part of the synthetic end-to-end eval).
- [x] **Real intrinsics in close-ups**: use `poses.json` `samples[].camera` (fx, fy, width, height) in `scene/photos.ts` ranking instead of the 65° iPhone assumption when present. Done: `sampleIntrinsics()` gives each sample its own horizontal FOV and aspect, bounds-checked (bad values fall back to 65°); the halo/frame test per photo uses that sample's diagonal. Tested in `apps/web/test/photos.test.ts`.
- [ ] **`reconstruct --backend colmap`**: COLMAP + OpenMVS via `tools/reconstruct/docker/` (and native), dense mesh + texture, crop the mesh to the dominant object, optional photo masking (rembg).
- [x] **`reconstruct --backend object-capture`**: Swift CLI `tools/reconstruct/macos/` (`PhotogrammetrySession` over an image folder → `model.usdz` + poses), built by a path-filtered macos-latest CI job. Done: `tools/reconstruct/macos/` Swift CLI `bike-reconstruct` (PhotogrammetrySession: detail preview…raw, sequential/unordered, feature sensitivity, object masking, checkpoints, bike-poses/1 output), wrapped by `cli.mjs reconstruct`; 72 synthetic views → full-detail model in ~22 s on an M4 Pro.
- [x] **`package`**: result → `bike-capture/1` zip (GLB model, `poses.json`, `images/*.jpg`, manifest with `source: photos|video` and `backend`). Done: `tools/reconstruct/package.mjs` (`cli.mjs package`), the zip is checked through the viewer's own `readCaptureBundle` in a unit test; the web manifest parser keeps `source`/`backend`.
- [x] **One-command rebuild** (`cli.mjs build`): iPhone `*.bikecapture.zip`, video(s) or photo folder → ingest → Object Capture on the Mac at full detail → validated, viewer-ready `*.bikecapture.zip` (keeps the iPhone poses and photos), with a quality report. Done: `bun run rebuild -- <zip|video|folder> -o <out>.bikecapture.zip` chains ingest → Object Capture on the Mac (full detail by default, checkpointed) → package with Mac poses mapped to browser JPEGs → validation through the viewer’s own reader, with a verdict and `<out>.report.json`.
- [ ] **`package` polish**: convert OpenMVS OBJ/PLY to GLB (gltf-transform) and decimate for the web (`tools/optimize-glb.mjs`), crop the mesh to the dominant object, resize frames to ≤ 2048 px; show `source`/`backend` in the viewer's capture info.
- [ ] **Synthetic end-to-end eval**: render the fixture bike with texture + textured floor from 60–120 posed cameras and as an orbit video (`tools/fixtures/render-photos.mjs`), run ingest → reconstruct → package, measure pose error after similarity alignment, Chamfer distance / completeness vs ground truth and close-up ranking; report in `docs/RECONSTRUCTION-EVAL.md`.
- [ ] **Web upload flow**: drop a folder of photos or a video on the viewer, send it to a reconstruction backend, open the result.
- [ ] **Cloud backend**: one paid API behind `reconstruct --backend <vendor>` once the owner picks a vendor and budget.
- [ ] **Splats from video**: COLMAP poses + gsplat/nerfstudio → `.spz`, opened through the M6 splat support.

## Milestone 2: Real captures into the viewer

- [x] **Capture bundle import**: drop `*.bikecapture.zip` on the viewer, unzip in the browser (fflate), load `model.usdz`, read `manifest.json` and `poses.json`, name the scene from the manifest. Unit-test the bundle parser with a synthetic zip.
- [x] **Keep captures across reloads**: cache the unzipped model of the last opened bundles in IndexedDB/OPFS (best effort, quota-aware) so a reload reopens a capture scene without re-dropping the `.bikecapture.zip`.
- [ ] **Capture cache on real Safari / iOS**: verify OPFS `createWritable()` vs. the IndexedDB fallback, quota numbers and `persist()` behavior on iPhone Safari and a home-screen web app; tune the 500 MB budget for phones.
- [ ] **Cache large models without a main-thread copy**: write models to OPFS from a worker (`createSyncAccessHandle`) or straight from the dropped `File` stream, so a 300 MB capture does not briefly double memory on phones.
- [x] **USDZ robustness**: three r186 reads binary USDC; `apps/web/src/viewer/usd/` fixes its inline-value decoding, speeds up large meshes ~10×, waits for packed textures and falls back to a `tools/usdz-to-glb.py` hint. Synthetic Object-Capture-like fixtures from `tools/fixtures/make-usdc.py`.
- [ ] **Verify a real Object Capture USDZ**: load a real `model.usdz` (owner's iPhone, see docs/MANUAL-STEPS.md), compare against Quick Look; turn anything off into a fixture-based test (synthetic re-creation, never the capture itself).
- [x] **Weld USDZ meshes**: three expands face-varying meshes to 3 vertices per triangle (~3M vertices for a 1M-triangle capture); identical corners are merged into an indexed geometry (hash-based, typed arrays, O(n)): 2.9M → 0.49M vertices, 89 → 26 MB of geometry on the 1M-triangle fixture. Decimation stays offline (`tools/optimize-glb.mjs --simplify`). See [docs/PERFORMANCE.md](docs/PERFORMANCE.md).
- [x] **Auto-orient captures**: detect the ground plane / longest horizontal axis so a scanned bike stands upright facing +X; expose rotate/scale/offset controls in Edit mode (writes `model.rotation/scale/offset`).
- [ ] **Auto-orient on real scans**: check the up/front heuristics (`scene/orient.ts`) against real Object Capture bikes (flat bars, kids' bikes, e-bikes with a battery, kickstands); tune the vote weights and add the cases as generated test fixtures.
- [x] **Crop box for area-mode / splat captures**: draggable box in Edit mode that clips everything outside (clipping planes), saved in the scene, so area-mode scans get a clean background.
- [ ] **Crop polish**: a rotatable (oriented) crop box for scans whose model-root axes are tilted; a floor-height handle that also re-grounds; show how many comments the crop hides.
- [x] **Photo close-ups per area**: use `poses.json` to find the capture photos that look most directly at each area target (angle + distance score) and show them as a filmstrip under the area; tap to open full screen. HEIC → JPEG conversion at export time on iOS if browsers can't decode HEIC.
- [x] **iOS JPEG photo export**: write `images/*.jpg` (or a `photos/` folder of 2048 px JPEGs) next to the HEICs in the bundle so Chrome/Firefox skip the 2 MB WASM HEIC decoder and decoding is instant; the web side already prefers whatever decodes natively. Done: `photos/*.jpg` (2048 px, upright) + `manifest.photos`; the web reader uses them when present.
- [ ] **Drop the WASM HEIC decoder**: once every exported bundle has `photos/`, remove `libheif-js` (LGPL) or keep it only for old bundles; also check the exported zip size growth (~0.5 MB per photo) on a real capture.
- [ ] **Validate close-ups on a real capture**: confirm Object Capture poses share the USDZ frame and the 65° landscape intrinsics assumption (portrait captures, EXIF rotation); read real intrinsics if the iOS app can export them.
- [ ] **Portrait captures in close-ups**: test and handle rotated/portrait sample cameras in `scene/photos.ts` ranking (the horizontal FOV comes from `width` and `fx`; a portrait frame may need its axes swapped).
- [ ] **Flag missing close-ups**: read the bundle manifest `checklist` in the viewer and warn about unticked close-ups (e.g. "no derailleur photos").
- [ ] **Occlusion-aware close-ups**: raycast from each candidate camera to the target against the loaded mesh and drop photos where the bike hides it.
- [ ] **Pin favourite close-ups**: let staff star photos for an area (the schema already has `Hotspot.photos`) and show starred ones first, also in shared links.

## Milestone 3: Sales experience

- [x] **Shareable read-only link**: `?scene=` URL loads a published scene in Present mode with editing hidden; "Copy share link" button. Scenes + models served from `apps/web/public/scenes/<id>/`.
- [x] **Comment polish**: leader lines from pin to card in Present mode, auto-advance/kiosk mode, comment ordering (drag to reorder), markdown-lite (bold, bullet lists) in bodies.
- [x] **Embeddable viewer** (was also listed as *Embed packaging*): an `embed.html` page + `postMessage` bridge and a `<bike-viewer>` custom element around `mountPresenter` (`present/BikePresenter.ts`), so shops can put a bike on their own site; scope the `styles.css` base rules first so it works inside Shadow DOM.
- [x] **Share docs**: ARCHITECTURE (`bike-share/1`, BikePresenter controller API for the embed), TESTING-GUIDE (try the customer link on a phone), README; mobile E2E run of `share.spec.ts`.
- [ ] **Cross-origin embed check**: an E2E run that loads `bike-viewer.js` and `embed.html` from a second origin (two preview ports) to prove CORS module loading, the `?origin=` lock end to end, and the BVH build falling back to the main thread when the worker cannot start cross-origin (shop pages); add `interval`/`idle` attributes to `<bike-viewer>`.
- [ ] **Hotspot auto-suggest**: for captures, propose default areas (Fork, Drivetrain, Cockpit, Wheels, Saddle) by letting the user tap each part once; camera view computed from tapped point + local bounds.
- [x] **Spec sheet**: per-bike key specs table (frame material, groupset, weight, sizes) shown in Present mode intro and exported.
- [x] **Spec sheet on short screens**: with 6+ rows the first Present card covers the lower half of the bike on a laptop; collapse the table to a few rows with "All specs" (or a two-column layout on wide cards). Done: 4 rows plus an "All specs (k)" toggle, two columns on cards ≥ 500 px, and on wide stages the viewport ends above the card (as on phones) so the bike is never behind it.
- [x] **Area views with depth + long specs** (owner review): Set view saved correctly but gave no feedback, and the camera always orbited and zoomed around the bike's center. Done: zoom toward the pointer, double-click / double-tap a part to orbit around it (no comment is pinned), Set view confirms with a toast and selects the area; spec values are auto-growing textareas in Edit and clamp to 3 lines on the collapsed Present card.
- [ ] **Present backdrop under the card**: on wide stages the viewport now ends above the card, so the bike renders smaller and a dark band shows behind the card; extend the stage backdrop under the card or let the card sit beside the bike on landscape screens.
- [ ] **Branding**: shop logo, accent color and font in scene settings; applied to Present mode.
- [x] **Snapshot / video export**: high-res PNG with transparent or green background; 360° turntable WebM via MediaRecorder for social posts. Done: **Snapshot** menu in the top bar (1× / 2× / 4× the stage, capped by the GPU and 16.7 MP; as shown / transparent / chroma green; pins on or off), 8 s turntable in WebM (MP4 where only that records, hidden where neither does).
- [ ] **Square / vertical video formats**: the turntable records the stage's aspect; offer 1:1 and 9:16 framings (refit the camera to the bike) and a duration choice for Reels/Stories.
- [ ] **Turntable in WebKit E2E**: check the MP4 path (Safari's MediaRecorder) in `bun run e2e:webkit`; the Chromium suite only covers WebM.
- [x] **Undo/redo for the whole scene**: Edit → Model has its own undo stack; extend it to comments and areas (store-level history, Ctrl/Cmd+Z).
- [ ] **Accessibility & i18n pass**: keyboard navigation for pins, focus states, screen-reader labels, number/currency formatting.

## Milestone 4: iOS app depth

- [x] **Capture fallbacks** (owner's first device test): orbits never ticked and there was no way to finish, because Finish / Another pass only appeared after Object Capture reported a completed scan pass. Done: Finish always available (confirm under 20 shots), "Mark orbit done" fallback alongside the automatic tick, stall hints, a diagnostics line (tap the shot counter) and `os.Logger` logs, captures kept on failure or cancel (rebuildable with 10+ photos).
- [x] **Capture: manual checklist, voice cues, horseshoe path** (owner feedback): every checklist row is a checkbox the user ticks (passes and close-ups; un-ticking gives the shots back); a "✓ Pass done" button for the current pass; spoken cues (Object Capture feedback, next step, stall hints) via AVSpeechSynthesizer with throttling and a mute toggle (on by default); passes rewritten as a horseshoe around a bike anchored at the rear wheel. First XCTest target (`BikeCaptureTests`) for the checklist and voice-cue logic.
- [x] **Continuous recording with depth (0.1.0-alpha.0)** (owner decision, Wes Bos style): replace Object Capture's own shots with one ARKit session that saves posed frames + LiDAR depth for the whole walk until Finish/Cancel; manual checklist; pre-generated voice clips; app version shown on screen; Mac rebuild uses the depth. Done: one ARKit session (4K when available, sceneDepth) saves a JPEG frame + Float32 depth + confidence + camera pose/intrinsics about every 0.5 s while tracking is normal, plus a close-up shutter, until Finish/Cancel; per-frame checkpoints; voice clips pre-generated with macOS `say` (tools/ios/make-voice-clips.sh) played with AVAudioPlayer; `0.1.0-alpha.0` shown bottom-left and written to `manifest.app`.
- [ ] **iOS UI tests on the Simulator**: XCUITest target + `-UITestFixture` launch argument that seeds a synthetic bike (from `tools/fixtures`), tests for library → detail → Export capture bundle (manifest checked), `xcodebuild test` in `ios.yml` on a Simulator. Capture itself needs LiDAR and stays a device test.
- [ ] **In-app viewer**: RealityKit/SceneKit view of `model.usdz` with the same areas and comments (read `bike-scene/1` JSON), so sales staff can present from the phone offline.
- [x] **Capture guidance for bikes**: checklist overlay (3 orbits: hub height, saddle height, top-down; close-ups of fork crown, dropouts, rear derailleur, cockpit), shot counter per pass, tips for reflective paint (dulling spray / polarizer), turntable support. Done: checklist in the capture screen (orbits ticked by Object Capture's pass detection, close-ups ticked by hand, shots per pass). Turntable: not possible with `ObjectCaptureSession` (ARKit world tracking needs the object still); documented in the app and README.
- [ ] **Turntable capture via the Mac**: a fixed-camera photo mode (plain `AVCapturePhotoOutput` shots while the bike spins on a turntable) reconstructed by `PhotogrammetrySession` on the Mac (see Mac high-detail reconstruction), which accepts turntable sets.
- [x] **Save the capture checklist**: store ticked close-ups and shots per pass in `record.json` / the manifest so the web side can flag missing close-ups (e.g. "no derailleur photos"). Done: the app keeps each checklist item (`id`, `label`, `done`, `pass`) in the bike's `record.json`; the exported manifest gets an optional `checklist: [{id, label, done}]` (left out when empty). Simulator build checked by iOS CI only.
- [ ] **Mac high-detail reconstruction**: `tools/mac-reconstruct` Swift CLI running `PhotogrammetrySession` at `.full` / `.raw` detail from an exported bundle, writing `model.usdz` + `poses.json` back.
- [ ] **On-device GLB export**: convert the USDZ to GLB (ModelIO → glTF writer) so the web viewer never needs conversion.
- [ ] **Upload to viewer**: share sheet target / direct upload of bundles to the web app storage (see Milestone 5).

## Milestone 5: Backend & multi-bike catalog

Commercial plan (screens for shops, the shop floor and customers; phases; owner decisions): [docs/PRODUCT-VIEWS.md](docs/PRODUCT-VIEWS.md).

- [x] **Product views plan**: Studio, Bike page, Show customer / Window mode, Storefront, Embed, Request form, Leads, Captures, Platform console; wireframes, data model, phases 0–3, owner decisions.
- [x] **Clickable prototype (phase 0)**: `/app/proto.html` with tabs Studio · Bike workspace · Bike page · Show customer · Storefront · Talk to a salesperson, for new bikes in the US (English, USD, email/SMS), on the demo bike with made-up data (`src/proto/data.ts`). Done: real 3D on the bike page, workspace and Show customer; components and upgrades fly the camera to their area; contact sheet with email/SMS (TCPA line) and call; 3D deferred on Save-Data, 2G/3G or < 4 GB memory with a timeout and Retry; E2E on desktop and phone.
- [ ] **Prototype polish from owner review**: whatever the owner flags after clicking through the prototype; known: Show customer's stage is short on a 1024×768 iPad (bike small next to its touch-size pins), the bike page poster is a placeholder (use a Snapshot export), Compare's second bike has no capture.
- [ ] **Hosting cost spike**: tenant auth, signed upload, public reads and the cost of 1,000 views of a 20 MB model on Cloudflare (R2/Workers/D1) vs Supabase; result in docs/PRODUCT-VIEWS.md section 9.

- [x] **Real bike on the site: Bombtrack Hook** (owner request): a bike picker in the viewer (Demo Road Bike stays the default) that loads published scenes from `scenes/index.json`; first real bike: the owner's Bombtrack Hook, rebuilt on the Mac from his alpha.0 recording (model only, no photos). Done: Bike picker in the top bar (`scenes/index.json`, `bike-scenes/1`); the Bombtrack Hook rebuilt on the Mac from the alpha.0 recording (309 4K frames + depth; one full run, one cropped run, cleaned in Blender), published as a 1.9 MB GLB (78k triangles, 2048² WebP) with six proposed areas.
- [x] **Sharper rebuilds** ([CAPTURE-QUALITY](docs/CAPTURE-QUALITY.md)): rebuild at `raw` / high `.custom` detail, simplify for the web with a baked normal + AO map, bike-only 4096² KTX2 atlas, high-confidence depth only; re-publish the Bombtrack Hook from the existing recording and compare. Done: `tools/reconstruct/web-model.mjs` (crop, ground cleanup, simplify to ~150k, bake a bike-only 4096 color atlas + 2048 normal/AO, KTX2). Bombtrack Hook v2 published: close-view detail 0.54 → 0.96 of the dense source, 8.3 MB, 18.7 MB phone GPU. A v3 from the bike-box rebuild removed the lawn but was softer, so v2 stays. `custom` detail is capped by RealityKit at 250k triangles; `raw` gives 551k.
- [ ] **Synthetic spokes**: draw spokes between the fitted hub and rim circles in the viewer (photogrammetry drops them), labelled as added, behind an option.
- [x] **Recording for glossy, thin bikes**: lock exposure/white balance, close-ups ≥ 0.4 m or focus lock, high-res stills on the shutter, a low pass and a rear pass, light/placement guidance in the app. Done in iOS 0.1.0-alpha.1: exposure + white balance locked 1 s after recording starts; close-ups under 0.4 m warn ("Too close for focus") and save only on a second tap; shutter close-ups use ARKit high-res stills; Low and Rear passes in the checklist with voice clips; setup tip (shade, ≥ 1 m from walls, front wheel straight). Untested on a real capture.
- [ ] **Splat experiment**: Scaniverse/Polycam splat of the same bike first; then ARKit poses → Brush/OpenSplat → SOG in Spark, mesh kept invisible for pins.
- [x] **Automatic bike box for recordings**: recording mode gives RealityKit no object bounds, so the first full run rebuilt the whole yard (4.9 × 2.6 × 5.0 m). Add `--obb` to `bike-reconstruct` (`Request.Geometry(orientedBounds:)`, patch in the Bombtrack build notes) and compute the box automatically (request `.poses` first, take the cameras' look-at point, then model) so runs are bike-only and faster. Done: `build` derives an oriented bike box from the poses and depth and passes it to RealityKit (wall and yard gone, tyre bottoms kept, scale within 1%); `--obb=` / `--no-auto-box` override; high-confidence depth by default; RealityKit writes no checkpoints for sample-sequence input, so `--resume` reuses finished models only.
- [x] **Rebuilds in a garage** (first alpha.1 capture): the automatic bike box took bikes hanging on the wall (2.0–2.5 m up) for walls and cut both tyres; a floor rack fused to the rear wheel. Count only walls that come down past the bike's top, and let the web-model step remove stands and racks. Done: walls need depth 1.2–1.4 m up as well as above 1.4 m (the garage box grows from 1.60 × 0.61 m to 2.1 × 0.8 m; the alpha.0 yard box still stops at its wall); crop.json `remove` boxes drop stands and racks in the web step.
- [~] **Bombtrack Hook from the alpha.1 recording**: re-publish the site's Hook from the owner's alpha.1 garage recording (551 frames, all around the bike) rebuilt with the default command, floor rack removed, same six areas; compare with v2.
- [ ] **Rebuild checkpoints that resume**: `work/checkpoint-*` was empty after a successful run, so a rerun repeats the full 20–26 min reconstruction.
- [ ] **Capture tips from the first real bike**: stand away from walls (the rear tyre touched the garage wall), front wheel straight, even light (65% of depth was low-confidence outdoors on snow), tick the close-ups; then re-capture the Bombtrack Hook.
- [ ] **Catalog page**: list of bikes (cards with turntable thumbnails), search/filter, each opening its scene.
- [ ] **Storage**: decide (Cloudflare R2 + Workers, or Supabase) and document; upload bundles, store scenes, auth for editors, public read for shared links.
- [ ] **Collaborative comments**: multiple staff editing comments; history.

## Milestone 6: Quality

- [ ] **Gaussian splat support**: load `.spz` / splat `.ply` (Scaniverse, Polycam, Luma) via Spark (`@sparkjsdev/spark`) for photoreal paint and chrome; crop box + pins work the same.
- [x] **Performance**: Draco/Meshopt compression, KTX2 textures, lazy loading, 60 fps on iPhone Safari with 50 pins. Lazily loaded, self-hosted decoders; `tools/optimize-glb.mjs`; BVH picking/occlusion in a worker; budgeted pin updates; device-aware quality (`?quality=low|high`); `tools/bench/` benchmark. See [docs/PERFORMANCE.md](docs/PERFORMANCE.md).
- [ ] **Measure on a real iPhone**: first model visible, fps while orbiting with 50 pins and idle CPU in iPhone Safari over 4G (Web Inspector timeline), for a real 20 MB capture and its `optimize-glb` output; record them in docs/PERFORMANCE.md next to the SwiftShader numbers.
- [ ] **Runtime decimation for phones**: lazy-load meshoptimizer's simplifier (in a worker) and simplify captures above ~500k triangles on handhelds behind the quality setting, if real-device numbers show the GPU, not fill rate, is the limit.
- [ ] **KTX2/Basis E2E**: an ETC1S/UASTC fixture (needs a Basis encoder in Node, e.g. a WASM build) so the transcoder path is exercised in CI, not only raw KTX2.
- [ ] **Progressive capture loading**: show a coarse proxy (or the GLB's first LOD) while a big USDZ parses, and parse/weld it in a worker so the page stays responsive on phones.
- [x] **E2E tests**: Playwright suite (desktop + iPhone viewport, SwiftShader WebGL) covering view, edit, present, export/import, capture-bundle drop and re-drop, stored captures (reload, Open menu, forget), photo close-ups and lightbox, binary USDC with textures, error toasts, blocked storage, snapshot; synthetic capture-bundle fixtures; unit coverage with ratcheting thresholds; sharded CI job. See [docs/TESTING.md](docs/TESTING.md).
- [x] **E2E coverage for app code**: collect V8 coverage from Chromium during the Playwright run (`page.coverage`) and merge it with the unit report, so `ui/app.ts`, `Viewer.ts` and `main.ts` count toward the coverage ratchet.
- [ ] **Raise app.ts coverage**: the merged report has `ui/app.ts` at ~87% lines / 79% branches; cover its untested paths (see `coverage-all/`) and raise the merged thresholds in `tools/coverage/e2e-coverage.mjs`.
- [ ] **E2E coverage of the minified build**: E2E in CI now runs the unminified, source-mapped build (`E2E_COVERAGE`); add a periodic run over the exact production build, or map coverage through the minifier's source maps.
- [x] **Render on demand**: only render when the camera, model or pins change (idle stage at 0 fps). Saves phone battery and makes the E2E suite much faster on SwiftShader (today every frame costs ~150–250 ms on CPU).
- [x] **WebKit E2E project**: run the suite in Playwright WebKit (closest to iPhone Safari) on a macOS runner or with WebKit's Linux deps; the `mobile` project is Chromium with an iPhone viewport today.
- [ ] **WebKit E2E in CI**: on GitHub's macOS runners (no GPU) every WebKit `page.goto` timed out while the same 45 tests pass locally in 17 s; find a WebGL path that works headless there (or a Linux runner with WebKit deps) and add the job back.
- [ ] **Real Safari storage in E2E**: WebKit test contexts have no OPFS, so the WebKit project only exercises the IndexedDB capture cache; cover OPFS in Safari on a real device (see the "Capture cache on real Safari / iOS" item).
- [x] **One fixture generator**: fold `tools/make-test-bundle.mjs` (GLB bundle for the Pages sample) and `tools/fixtures/make-capture.mjs` (USDZ bundle with photo poses) into `tools/fixtures/make-capture-bundle.mjs` as variants, so there is one bike geometry and one pose layout to maintain.
- [ ] **Tilted/area bundles from the same generator**: `tools/fixtures/make-bike-capture.mjs` (auto-orient and crop fixtures) still uses the demo bike; make it a `make-capture-bundle.mjs` variant too.
- [ ] **HEIC in E2E**: a small synthetic HEIC photo fixture (needs an encoder at generation time) so the libheif worker path is exercised in Chromium.
- [ ] **Docs**: end-to-end guide with screenshots: capture → build → export → annotate → share.

## Ideas parking lot

- AR "place the bike in your room" via Quick Look (`model.usdz` + `<a rel="ar">`).
- Compare two bikes side by side.
- Size guide overlay (rider silhouette to scale).
- Measure tool (tap two points → distance in mm).
