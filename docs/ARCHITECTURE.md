# Architecture

```
 iPhone (LiDAR, iOS 18+)                         Browser (desktop / iPad / iPhone)
 ┌──────────────────────────────┐                ┌────────────────────────────────────────┐
 │ BikeCapture app              │  .bikecapture  │ Viewer / editor (three.js)             │
 │  ObjectCaptureSession        │  .zip, .usdz   │  load model (GLB / USDZ / PLY / demo)  │
 │   └ images/*.HEIC (+depth)   │ ─────────────▶ │  background: clear · green · studio    │
 │  PhotogrammetrySession       │   AirDrop /    │  areas = saved camera views            │
 │   └ model.usdz (masked)      │   Files        │  comments = pins on the surface        │
 │   └ poses.json               │                │  present mode · export bike.json       │
 └──────────────────────────────┘                └────────────────────────────────────────┘
```

## Why Object Capture instead of Wes Bos' room pipeline

`wesbos/3d-model-anything` records RoomPlan + LiDAR mesh + posed photos, then an AI agent
rebuilds the room in three.js. A bike is one object with thin tubes, spokes and cables, so we
use Apple's Object Capture: guided orbits, **automatic object masking** (the background is
removed during reconstruction; no green screen needed) and a textured USDZ. We keep Wes's
key idea of **posed photos**: `poses.json` tells us where each photo was taken, so the viewer
can show real close-up photos for an area (e.g. the fork crown) next to the 3D view.

Fallbacks when Object Capture struggles with a bike (thin spokes are the classic failure):
area mode + a crop box, or a gaussian splat (Scaniverse/Polycam/Luma) for photoreal paint.
The green background mode exists for compositing snapshots/videos in other tools. Exports
(`Viewer.snapshot` / `recordTurntable`, decisions in `scene/exportMedia.ts`) re-render the model with a
transparent clear onto a 2D canvas over the chosen backdrop (CSS gradients redrawn, chroma green, or
nothing) and optionally the pins (`PinLayer.drawInto`); video goes through `canvas.captureStream` + MediaRecorder.

**Update (owner decision, 2026-12-11): continuous recording.** On a real device, Object Capture
only shot when it decided to and stopped shooting once it judged an area covered, which made
captures unreliable. The iOS app now records the way Wes Bos' app does: one ARKit session with
LiDAR that saves posed frames **plus depth** for the whole walk, until the user taps Finish or
Cancel. Nothing is reconstructed on the phone. The Mac rebuild (`bun run rebuild`, Apple's
`PhotogrammetrySession`) builds the model from the frames, their depth and gravity, because 256×192
LiDAR depth alone is too coarse for spokes and cables. Object Capture zips (`mode: "object"|"area"`)
stay readable.

## Contracts

### `bike-capture/1` (iOS export zip, or `tools/reconstruct` package)

| Path            | Content |
| --------------- | ------- |
| `manifest.json` | `{ schema, name, createdAt, device, systemVersion, app?, mode: "object"\|"area"\|"recording", model, poses, images, photos?, depth?, imageCount, checklist?: [{ id, label, done, kind?, startedAt?, checkedAt?, frames? }], source?: "photos"\|"video", backend?, detail?: "custom"\|"full"\|"raw"\|"medium"\|"reduced"\|"preview" }` (`app` is the iOS app version that wrote the bundle, e.g. `"0.1.0-alpha.0"`. `checklist` is optional and written by iOS; from app 0.1.0-alpha.3 each item has `kind: "pass"\|"closeUp"`, and `startedAt`, `checkedAt` (seconds since the recording started, the clock of poses `time`) and `frames`: in alpha.3 set on ticked items, `frames` being the frames the tick claimed; from alpha.4 `startedAt` is when the segment first started, `checkedAt` its tick (omitted when unticked) and `frames` the frames saved in it. `tools/reconstruct` adds `source` and `backend`. A Mac rebuild uses `backend: "object-capture-mac"` and records the reconstruction level in `detail`.) |
| `model.usdz`    | reconstruction, meters, +Y up (`tools/reconstruct` writes `model.glb`, or `.usdz` / `.ply`). **Absent in `mode: "recording"`** (`manifest.model: null`): the Mac rebuild makes it |
| `poses.json`    | `{ schema: "bike-poses/1", samples: [{ sample, file, transform[16], camera?, time?, depth?, tracking?, highRes?, segment?, closeUp? }] }` (column-major camera→model; `camera: { model, width, height, fx, fy, cx, cy }` in pixels from COLMAP; `width`/`height`/`fx`/`fy` set each photo's field of view in close-up ranking, invalid values are ignored). `mode: "recording"` writes ARKit's camera→world transform (meters, +Y up = gravity, camera looks down −Z), `camera` from `ARCamera.intrinsics` at the image resolution, `time` (seconds since the recording started), `depth: { file, confidence, width, height }` and `tracking: "normal"\|"limited"`; `highRes?: true` marks a frame saved from `ARSession.captureHighResolutionFrame` (larger image, its own `camera`): every frame from app 0.1.0-alpha.2, only close-ups before; omitted when the stream frame was saved instead. A recording frame has `segment`, a checklist id, and `closeUp: true` when that item is a close-up. The ids are not a fixed list. App 0.1.0-alpha.8 writes `orbit-top`, `orbit-saddle`, `orbit-hub` and `pass-low` for its four passes and `derailleur`, `crankset`, `front-hub`, `cockpit-top`, `cockpit-front`, `fork-crown`, `head-tube`, `front-brake`, `rear-brake`, `rear-hub` and `cassette` for its eleven close-ups, and older bundles carry others, such as `pass-rear`, `cockpit` and `dropouts`. Nothing in `apps/web` or `tools/` reads an id by name. From app 0.1.0-alpha.4 it is the segment the frame was saved in (also in the checkpoint journal). In alpha.3 it was the id whose tick claimed the frame (a tick claimed the frames saved since the earlier ticks), omitted on frames no tick claimed |
| `images/`       | Object Capture HEIC photos (reconstruction input); `tools/reconstruct`: the JPEG frames; `mode: "recording"`: `frame_00001.jpg`… JPEGs in sensor orientation (landscape), quality ≈ 0.9, in capture order. From app 0.1.0-alpha.2 each is a full-resolution still from `ARSession.captureHighResolutionFrame` (4032×3024 in the first alpha.2 recording), and the stream frame is saved only when the still fails; before alpha.2, frames straight from the ARKit camera stream (4K when the device supports it, else 1920×1440) |
| `depth/`        | `mode: "recording"` only, listed as `manifest.depth`: per frame `frame_00001.depth` (LiDAR `sceneDepth`, little-endian **Float32 meters**, row-major, `width`×`height` from the pose sample, typically 256×192) and `frame_00001.conf` (UInt8 per pixel, ARKit confidence 0 low, 1 medium, 2 high). Same stem as the image |
| `photos/`       | optional: JPEG copies of `images/`, same file stems, ≤ 2048 px long edge, EXIF orientation baked into the pixels (orientation 1). Listed as `manifest.photos` |
| `record.json`   | app-internal record |

Importing in the browser (`apps/web/src/scene/capture.ts`): dropping a `*.bikecapture.zip`
unzips it in memory with fflate; nothing is uploaded. The iOS exporter zips its staging folder
(`NSFileCoordinator .forUploading`), so files usually sit under one top-level directory: the
shallowest `manifest.json` defines the bundle root and `__MACOSX/` / `._*` entries are ignored.
Only `manifest.json`, the model and `poses.json` are decompressed (size-capped); images are just
listed; when `manifest.photos` names a non-empty folder, its JPEGs are used instead of the HEICs
(pose `file` names like `IMG_0007.HEIC` match `IMG_0007.jpg` by stem), so no browser needs the
WASM HEIC decoder. If `manifest.model` is missing, a `glb`/`gltf`/`usdz`/`ply` next to the manifest is used
(GLB first, e.g. after `tools/usdz-to-glb.py`). A broken `poses.json` is a warning, not an error.

The resulting scene gets a stable id (`capture-<name>-<createdAt digits>`) so dropping the same
bundle again restores its saved areas and comments, and a model URL `bundle:<zip name>/<path>`,
which is never fetched: it is resolved from memory or from the capture cache below, and only
when neither has it does the viewer ask for that zip to be dropped again.

### Capture cache (browser storage)

So a capture scene survives a reload, every successfully opened bundle is kept in the browser
(`apps/web/src/scene/captureCache.ts`, pure logic; `apps/web/src/storage/backends.ts`, storage):

- **What**: the model bytes, `manifest.json`, `poses.json` and the image list. Lazily extracted
  files (photos, thumbnails) can be added to an entry later (`putFile`) and are evicted with it.
  The zip itself is not kept (HEIC photos make it hundreds of MB).
- **Where**: OPFS (`navigator.storage.getDirectory()`, folder `bike-captures/`, flat
  percent-encoded file names), falling back to IndexedDB (`bike-3d-brew` / `files`) when OPFS is
  missing, has no `createWritable()` (older Safari) or refuses a probe write. Neither → no cache,
  the old "drop the zip again" behavior. `navigator.storage.persist()` is requested once per page
  load, on the first store.
- **Keys**: one entry per `bundle:` model URL; files live under `cap-<slug>-<fnv1a(url)>/…` and an
  `index.json` lists entries (validated on read). An entry remembers the scene id it was opened
  as, so a different bike exported with the same zip filename never loads the wrong model.
- **Budget**: LRU by last use, `min(500 MB, 50% of the quota − other usage)` from
  `navigator.storage.estimate()`. A bundle larger than the whole budget is simply not cached.
- **Failure**: every call is best effort. Any storage error leaves the app as if the cache did
  not exist; entries whose files vanished (browser eviction) are dropped from the index.
- **UI**: "Open…" becomes a small menu once something is stored: "Choose a file…" plus the stored
  captures (name, size, × to forget).

### USDZ loading (`apps/web/src/viewer/usd/`)

Object Capture writes a USDZ whose root layer is **binary USDC (crate)**: one baked triangle
mesh, indexed face-varying `primvars:st` and normals, a `UsdPreviewSurface` fed by
`UsdUVTexture` PNGs in `0/` (diffuse, normal with scale 2 / bias -1, occlusion),
`metersPerUnit = 1`, `upAxis = "Y"`.

three.js r186 can read this: `USDLoader` (the old `USDZLoader` is a deprecated alias) has a crate
parser with LZ4 + integer decoding (`usd/USDCParser.js`) and a composer that handles xforms,
GeomSubsets, indexed/face-varying primvars, UsdPreviewSurface textures, `metersPerUnit` and Z-up.
We reuse those parsers and patch what fails on real-world files:

- `crate.ts` (`CrateParser`): values the crate stores **inline** that r186 misreads: small integral
  `double2/3/4` and `half3/4` (packed int8, e.g. `xformOp:translate = (0, 0, 5)` became a number and
  crashed the transform), negative `int`, `half`; plus scalar `half3/4`, `quath`, `int4`, `matrix2d/3d`.
- `composer.ts` (`FastUSDComposer`): typed-array fast path for all-triangle meshes. Stock three took
  ~1.4–2.2 s to build a 1M-triangle mesh (JS arrays per index); this takes ~0.2 s, same output.
- `usdz.ts` (`loadUsd`): unzips only USD layers and images, takes the first layer as root (falls back
  to the first USD layer anywhere), composes, welds the face-varying expansion back into an indexed
  mesh (`../weld.ts`: 2.9M → 0.49M vertices for 1M triangles), waits for textures (blob URLs created and revoked by
  three per image), halves three's normal-map strength for the standard scale 2 / bias -1 decode,
  and reports undecodable textures as warnings instead of failing.

Measured on a synthetic 23 MB USDZ (972k triangles, 2048² texture; `tools/fixtures/make-usdc.py
--detail 90 --tex 2048`), Chromium: unzip 16 ms, parse 183 ms, build 206 ms, textures 24 ms. Parsing
stays on the main thread: a worker would save the ~0.2 s parse but pay ~0.07 s structured-clone of
the spec table back, and the build step needs three.js objects on the main thread anyway. The USD
code (~70 KB min) is a lazy chunk loaded on the first USDZ. Anything that still fails shows an error
pointing to `tools/usdz-to-glb.py`. Fixtures are synthetic (`apps/web/test/fixtures/README.md`).

### Rendering and performance (`apps/web/src/viewer/`)

Details and measurements: [PERFORMANCE.md](PERFORMANCE.md).

- **Render on demand** (`renderScheduler.ts`): the animation loop only runs while something changes.
  Viewer methods (`setModel`, `setView`, `applyTransform`, `setBackground`, resize, controls input,
  fly-to) call `viewer.requestRender()`; **code that mutates the three.js scene directly must call it
  too**. The shadow map is redrawn only on `requestRender()` (scene changes), never for camera-only
  frames. Frame listeners (`onFrame`, pins) run after drawn frames only.
- **Quality** (`quality.ts`): pixel ratio ≤ 2 (1.5 on phones for captures over 400k triangles),
  MSAA only at 1×, smaller hard shadows on phones; `?quality=low|high` overrides.
- **Raycasts** (`bvh.ts`): after the first frame of a model, meshes over 5k triangles get a
  three-mesh-bvh hierarchy (built in `bvh.worker.ts` for big meshes, indirect so the GPU index buffer
  is untouched). `viewer.raycastReady` tells the pins when occlusion tests are cheap.
- **Pins** (`pins.ts`): allocation-free projection against a cached viewport size, transform-only
  writes for pins that moved, `offscreen` class for pins behind the camera or off the stage,
  occlusion raycasts under a 3 ms per-frame budget that finish on idle animation frames.
- **GLB decoders** (`loaders.ts`, `gltfInfo.ts`): `extensionsUsed` decides which of Meshopt, Draco
  and KTX2/Basis is imported; their WASM ships in the build (no CDN).

### `bike-scene/1` (viewer JSON, `*.bike.json`)

See `apps/web/src/scene/schema.ts`. A scene references its model by URL (relative to the
scene file), lists **hotspots** (named camera views: the zoomable areas) and **annotations**
(surface point + normal, title, body, kind `feature|spec|upgrade|note`, optional price and area).
All coordinates are in model-root space.

**Model transform.** The loader wraps the model so its native bounding box is centered on X/Z
and rests on y = 0 (`centerOnGround`, deterministic per file); that frame is *model-root space*.
`model.scale`, `model.rotation` (Euler XYZ, three.js convention) and `model.offset` are then
applied to the root as `world = offset + R · (scale · p)`. Annotations and hotspot views stay in
model-root space, so re-orienting a capture never detaches a comment. The overview camera is
framed in world space (camera up is world +Y) and converted back.

**Spec sheet** (`specs?: { label, value }[]`, free text, optional and lenient like the crop: rows
that are not two strings are dropped, text is trimmed and capped, at most 40 rows; `scene/specs.ts`).
Rows keep the order staff typed. Present mode shows rows with a value on the first card
(`PresentView`, so the customer link gets it too); a row with an empty value is kept for staff only.

**Crop box** (`crop?: { min, max, enabled }`, model-root space, optional and lenient: a
malformed crop is dropped, swapped corners are reordered). The viewer turns it into six world
clipping planes on the model's own materials (local clipping, shadows clipped too), recomputed only
when the model transform or the box changes. Raycasts skip hits outside the box (no comments on
cropped-away parts, no occlusion by them), pins outside it are hidden, and exact bounds (framing,
on-ground, auto-orient samples) only count kept vertices. Edit mode shows the box with one handle
per face (`viewer/cropBox.ts`): pointer events in the capture phase, so mouse and touch drags never
orbit the camera; the face moves along its axis to the point nearest the pointer ray, clipping
live, and the store is updated once on release. "Fit to bike" (`scene/crop.ts`, pure) samples
points along triangle edges, cuts above the floor slab (a dense, wide band in the lower third of
the up axis) and keeps the largest 26-connected voxel cluster with a 2% margin. Area-mode captures
get that box pre-computed but disabled, a hint in the toast, and auto-orient waits until the crop
is on. Turning the crop on/off or fitting it re-grounds the visible part.

**Auto-orient** (`apps/web/src/scene/orient.ts`, pure, unit-tested). Target frame: +X front,
+Y up, +Z drive side, tyres on y = 0. Up to 50k strided vertices (≈3 ms for 1M vertices):

1. PCA: smallest-variance axis = the bike's width, middle axis = candidate up.
2. Up sign by votes: the centroid sits below mid-height (wheels), and the top band (handlebar) is
   wider across than the bottom band (two tyre contact patches).
3. Ground line: the longest downward-facing edge of the side-view convex hull (tangent across
   both tyres) fixes the 5–15° tilt PCA leaves.
4. Object Capture output is gravity-aligned, so if that up is within 6° of ±Y, Y is kept exactly
   and only yaw changes (horizontal PCA).
5. Front sign: the wide handlebar sits ahead of centre (plus a small vote for the drivetrain mass
   behind it). Drive side follows from the right-handed frame.

It runs once when a scene is opened with a non-demo model, no comments and no `model.rotation`
(`shouldAutoOrient`); the offset is then recomputed from exact bounds so the bike stands on the
ground. Edit → Model exposes the result plus manual rotate/flip/scale/nudge, each one store
update and so one step of the scene's undo history (`SceneStore`: every edit pushes the previous
scene, edits with the same merge key less than a second apart share a step, `replace` is not a
step and a new scene id clears the history; Ctrl/Cmd+Z in Edit mode). Generate tilted test bundles with
`node tools/fixtures/make-bike-capture.mjs --rotate 70,25,-40` (ASCII USD mesh in `model.usdz`).

### `bike-review/1` (review marks, `*.review.json`)

A review holds the spots the owner marked on a model and what is wrong at each one, for the agent that
rebuilds the model. See `apps/web/src/scene/review.ts`. In Review mode a tap on the model makes a mark
the way Edit mode pins a comment, and the panel copies the review as JSON or downloads it. A review is its
own document. Marks are never written into `bike-scene/1`, the scene export or a share package, the
customer link does not load them, and the stage shows them only in Review mode.

```json
{
  "schema": "bike-review/1",
  "scene": {
    "id": "bombtrack-hook-v4",
    "name": "Bombtrack Hook v4 (alpha.7 recording)",
    "model": "bombtrack-hook.glb",
    "triangles": 300767,
    "page": "https://davidpn11.github.io/bike-3d-brew/app/?scene=scenes/bombtrack-hook-v4/scene.bike.json"
  },
  "createdAt": "2026-12-17T18:40:51.785Z",
  "marks": [
    {
      "id": "mark-mxrwn8y7vvihdu",
      "position": [0.556, 0.353, -0.0331],
      "normal": [0.0763, 0.0868, 0.9933],
      "view": { "position": [1.2, 0.8, 0.58], "target": [0.42, 0.56, 0] },
      "text": "Thin ribbons stick out next to the front brake rotor"
    }
  ]
}
```

| Field | Meaning |
| ----- | ------- |
| `scene.id`, `scene.name` | The scene the marks were made on. `id` is required. |
| `scene.model` | The scene's `model.url`. |
| `scene.triangles` | Triangles of the model the viewer had loaded. A model rebuilt under the same scene id shows as another count. Optional. |
| `scene.page` | The address of the page the marks were made on, which tells the live site from a PR preview or a local build. Optional. |
| `createdAt` | When this JSON was written. |
| `marks[].id` | Unique within the review. |
| `marks[].position` | The tapped point on the surface, in model-root space (see the model transform above), in metres. |
| `marks[].normal` | The surface normal at the hit, in model-root space. Left out when the hit has none, as on a point cloud. |
| `marks[].view` | The camera the owner had when tapping, `{ position, target }` in model-root space like a hotspot view. |
| `marks[].text` | What the owner wrote. |

The viewer rounds positions, normals and views to 0.1 mm. A review of three marks on the Hook v4 is 899 characters when copied.

`parseReview` validates every review the viewer reads, from a file or from browser storage. It rejects another
`schema`, a missing `scene.id`, `marks` that is not an array, a mark without an `id`, a `position` or a `view`, and
two marks with one id. A missing name becomes the id, a missing model or text becomes empty, and a missing time
becomes the epoch.

The browser keeps one review per scene in `localStorage` under `bike-review:<scene id>`, written on every change and
read through the same parser. When the browser cannot store it, the viewer says so and the two exports still work.

Open… and a file drop take a `.json` whose `schema` is `bike-review/1`. Its marks join the ones already there, a mark
with a known id is replaced, Review mode opens, and selecting a mark flies to its `view`. Marks from another scene id
load with a warning that they may sit on the wrong spot. Loaded on the Hook v3.1, which is another recording, two of
three marks made on v4 float beside the bike.

`tools/review-shots.mjs` is how an agent reads a review. `node tools/review-shots.mjs --scene scenes/<id>/scene.bike.json
--review <file> --out <dir>` opens the scene in headless Chromium, loads the review through the viewer, and writes
`mark-<n>.png` for each mark from its saved view plus `marks.txt` with number, id, position, image and text. It warns
when the review was made on another scene id or on a model with another triangle count. Without `--app <url>` it builds
this checkout and serves `dist/`, as the E2E suite does.

### `bike-share/1` (share package, `*.bikeshare.zip`) and the customer link

Share → "Export share package" turns a local capture into a self-contained zip
(`apps/web/src/scene/share.ts`):

| Path               | Content |
| ------------------ | ------- |
| `bike-share.json`  | `{ schema: "bike-share/1", id, name, createdAt, scene, model, photos }` |
| `scene.bike.json`  | the `bike-scene/1` scene, model URL rewritten to the packaged file |
| `model.glb\|usdz\|…` | the 3D model |
| `photos/*.jpg`     | the close-ups referenced by `Hotspot.photos` |

`tools/publish-scene.mjs` validates a package (size limits: zip 300 MB, model 250 MB, JSON 2 MB,
8 MB × 64 photos; JPEG only; no paths outside the package; `parseScene`) and installs it under
`apps/web/public/scenes/<id>/`. The customer link is
`…/app/?scene=scenes/<id>/scene.bike.json&view=present` (`kiosk=1&interval=<s>&idle=<s>` for a
shop screen). Scene, model and photo URLs must be same-origin or https.

`src/entry.ts` loads only `present/BikePresenter.ts` for `?view=present`, so customers never
download editing code. `&area=<hotspot id or index>` opens the link on an area.

#### `bike-scenes/1` (published bikes index, `scenes/index.json`)

The editor's **Bike** picker (top bar) lists the published bikes from
`apps/web/public/scenes/index.json`:

```json
{ "schema": "bike-scenes/1",
  "bikes": [ { "id": "demo", "name": "Demo Road Bike", "scene": "scenes/demo/scene.bike.json", "default": true } ] }
```

`parseBikeIndex` (`src/scene/bikes.ts`) treats it as untrusted: a wrong schema means no picker;
entries are dropped when `id` is not a package id (lowercase, digits, dashes), `scene` is not exactly
`scenes/<folder>/<file>.json` (same-origin and relative: no scheme, host, `..` or query) or the name is
empty. Duplicate ids keep the first, names are trimmed and capped at 40 characters, at most 50 bikes,
and exactly one is the default (the first `default: true`, else the first). Unknown keys are ignored,
so `$comment` notes are fine.

Choosing a bike opens its scene through the same path as a `?scene=` link (`App.openPublished`:
`loadPublishedScene`, local edits win unless `?fresh`) and rewrites the URL in place to
`?scene=<scene>` with the other parameters kept, so the address bar is the shareable link. Nothing
local is touched: edits stay saved per scene id, captures stay in browser storage. The picker is hidden
with fewer than two bikes and in Present mode; customer links never load it. A page without `?scene=`
still opens the last *local* scene or the demo: published scenes are not remembered as the last scene,
since their relative model URLs only resolve against their link. To add a bike, publish its folder
under `scenes/<id>/` and append `{ "id", "name", "scene": "scenes/<id>/scene.bike.json" }`.

#### BikePresenter controller API

`mountPresenter(container, options)` (`present/BikePresenter.ts`) renders the customer view into
an element or a shadow root and sizes itself from it. Options: `scene` (a `bike-scene/1` object or
a scene URL, checked by `loadPublishedScene`), `pageHref`, `header`, `share`, `background`,
`kiosk: { interval, idle, autoplay }`, `autofocus`, `area`. The returned controller:

| Member | |
| ------ | - |
| `ready` | promise, resolves once the model is shown or the error is displayed (never rejects) |
| `scene`, `areas`, `areaIndex`, `playing` | state; `areas[0]` is the whole bike |
| `goToArea(index \| hotspotId \| null)`, `next()`, `prev()` | fly between areas (indexes wrap) |
| `play()`, `pause()` | auto-advance |
| `setBackground(mode)`, `openComment(id)` | |
| `on(event, fn)` → unsubscribe | `ready {scene}`, `error {message}`, `areachange {index, id, name}`, `commentopen {id, title}` |
| `destroy()` | stops rendering, frees WebGL, removes the DOM |

It imports no CSS: a page brings `styles.css`, `ui/present.css` and `present/present.css`.
Their custom properties are declared on `:root, :host` and every other rule is class-scoped, so
the same files work in a shadow root.

#### Embedding on a shop's site

Two ways, both read-only, both on the published scene's URL rules (same origin as the embed or
https). `embed-demo.html` (`/app/embed-demo.html`) shows both.

**iframe** `…/app/embed.html?scene=<url>[&area=…][&kiosk=1…][&origin=https://shop.example]`:
the customer view (`present/embed.ts` reuses `customer.ts`, without taking focus) plus a
`postMessage` bridge, protocol `bike-embed/1` (`scene/embed.ts`):

- Parent → embed: `{ type: "bike-embed/1", cmd, … }` with `cmd` one of `next`, `prev`, `play`,
  `pause`, `getState`, `goToArea` (`area`: integer index, hotspot id or `null`), `setBackground`
  (`background`: a background mode), `openComment` (`id`). `parseEmbedCommand` validates every
  message; anything else is ignored (never evaluated).
- Embed → parent: `{ type: "bike-embed/1", event, detail }` for `ready` and `state`
  (`{ index, areas, playing, id, name }`), `areachange`, `commentopen` and `error` (the
  presenter's details).
- Only messages whose `source` is the framing window are read. With `?origin=` the embed accepts
  commands only from that origin and posts events only to it; an origin that does not parse
  matches nothing. Without it, any framing page may drive the bike and events are posted to `*`
  (they only carry the public scene's names and ids).

**Custom element** `<script type="module" src="…/app/bike-viewer.js">` (a fixed-name build entry,
`present/element.ts`) then `<bike-viewer src="…/scene.bike.json" area="hs-fork" kiosk>`. It
renders in an open shadow root with its own copy of the CSS (Vite `?inline`), so neither page
leaks styles into the other; the host is `display: block; height: 480px` by default (style it
from the page). `src` (required; changing it reloads), `area` and `kiosk` are observed attributes;
the presenter's events are re-dispatched as DOM `CustomEvent`s on the element; `element.presenter`
is the controller above. Share is off (it would link the shop's page with our query string).

### Photo close-ups

For the active area (its view target, preferring cameras on the side its saved view looks from),
the active comment (its pin, preferring cameras in front of its surface normal) and each Present
step, the viewer shows a filmstrip of the capture photos that best show that point; tapping one
opens a full-screen viewer (arrows / swipe, pinch / wheel / double-tap zoom, Esc).

- **Spaces.** A pose is a column-major camera→reconstruction matrix, camera looking down -Z,
  +Y up. Scene positions are in model-root space. `Viewer.setModel` adds `centerOnGround(object)`
  to the model root, so `modelRoot ⟵ reconstruction` is the loaded object's local matrix (the
  centering shift plus any root transform the loader applied) times the identity wrapper:
  `src/viewer/captureSpace.ts`. The scene's `model.rotation/scale/offset` sit on the model root
  itself and never enter the mapping. A unit test runs the fixture USDZ through three's
  `USDLoader` + `centerOnGround` and checks the expected close-ups win.
- **Ranking** (`src/scene/photos.ts`, pure): keep photos whose frustum contains the target
  (per-sample `camera` intrinsics when present, else an assumed iPhone wide camera, 65° × 51°, landscape sensor), drop
  cameras behind the surface (`side` hint), score `0.45·centered + 0.35·closeness + 0.2·facing`
  (closeness relative to the nearest usable photo, so units do not matter), and skip near-duplicate
  viewpoints. Occlusion is not tested.
- **Photos** (`src/ui/photoLibrary.ts`): extracted one at a time from the dropped zip via its
  central directory (`src/scene/zipIndex.ts`: the `File` stays on disk, nothing else is inflated),
  decoded natively (`createImageBitmap`, then `<img>`; Safari reads HEIC), else HEIC goes to a
  module worker that lazily loads libheif (`libheif-js`, WASM, ~2 MB, LGPL-3.0, only fetched when a
  HEIC photo is shown). Results are downscaled to JPEG (360 px thumbnails, 2048 px full) and added
  to the capture cache entry, so after a reload the photos already seen still show without the zip.

## Open questions (verify on device)

- Does `PhotogrammetrySession.Poses` return camera→model transforms in the same frame as the
  USDZ? (Assumed, and the photo close-ups depend on it; validate by checking that an area's top
  close-up really shows that area on a real capture.)
- ~~Does three.js read Object Capture USDZ (binary USDC)?~~ Yes, with the fixes above, verified on
  synthetic Object-Capture-like files. Still to confirm on a real capture (docs/MANUAL-STEPS.md).
- Bike size vs. Object Capture's bounding box limits: area mode is the fallback.
