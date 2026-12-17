# Testing

Three layers, cheapest first. CI (`.github/workflows/ci.yml`) runs all of them on every PR.

| Layer | Where | Runs in | Command |
| --- | --- | --- | --- |
| Unit | `apps/web/test/*.test.ts` | Vitest, Node (happy-dom per file where needed) | `bun run test` |
| Coverage | same tests, V8 coverage | Vitest | `bun run test:coverage` |
| End-to-end | `apps/web/e2e/*.spec.ts` | Playwright, Chromium + SwiftShader WebGL | `bun run e2e` |
| Merged coverage | unit + E2E V8 coverage | Playwright + `tools/coverage/e2e-coverage.mjs` | `bun run e2e:coverage && bun run coverage:merge` |

Fixtures for both come from one generator: `tools/fixtures/make-capture-bundle.mjs`.

The pipeline scorecard (`tools/scorecard/`, Python) has its own self-test on a synthetic scene, which reads no
capture and is not part of CI: `bun run scorecard -- --self-test`. It needs Python with
`tools/scorecard/requirements.txt` installed, and `SCORECARD_PYTHON` picks the interpreter. What its rows mean is in
[Pipeline](PIPELINE.md#the-scorecard).

## Unit tests

- Pure logic lives in `apps/web/src/scene/` (scene format, store, camera math, capture bundles,
  UI helpers in `helpers.ts`) and is tested in plain Node. When UI code grows a decision (a
  default, a message, a URL rule), move it into `src/scene/helpers.ts` and test it there.
- three.js code that needs no WebGL (loaders, `centerOnGround`, the demo bike's geometry) is
  tested in Node too (`viewer-node.test.ts`). three's `FileLoader` needs a `ProgressEvent`
  stub in Node; the test file installs one. Models are passed as `data:` URLs.
- DOM code (`ui/dom.ts`, `viewer/pins.ts`, `ui/photoViewer.ts`, `ui/photoLibrary.ts`,
  `ui/photoDecode.ts`) opts into happy-dom with a first-line comment
  `// @vitest-environment happy-dom`. Browser APIs happy-dom lacks are stubbed per test:
  `createImageBitmap`, `<img>.decode`, `OffscreenCanvas`, `Worker` (photoDecode), pointer capture
  (lightbox gestures), a fake `Viewer` (pins). Decoding itself is mocked in `photoLibrary.test.ts`.
- Storage: `storage/backends.ts` runs against `fake-indexeddb` and a small in-memory OPFS
  (`FakeDir` in `backends.test.ts`); `navigator` is replaced with `vi.stubGlobal`.
- Zip parsing: `zipIndex.test.ts` hand-builds zips byte by byte (zip64 records and extra fields,
  foreign extras, odd methods, lying sizes), branches fflate never writes.
- USD: `usdz.test.ts` loads the committed binary USDC fixtures (`apps/web/test/fixtures/`, made
  by `tools/fixtures/make-usdc.py` with Pixar USD); `usd-units.test.ts` drives the crate
  decoders and composer fast paths directly for encodings the fixtures do not contain.

### What is not unit-tested, and why

Excluded from unit coverage in `apps/web/vite.config.ts`, each covered by the E2E suite instead
(and counted in the merged report, see "E2E coverage" below):

| File | Why it cannot run in Node |
| --- | --- |
| `src/main.ts` | page bootstrap: the whole DOM plus WebGL |
| `src/ui/app.ts` | UI controller driving the WebGL `Viewer` |
| `src/viewer/Viewer.ts` | `WebGLRenderer`, `OrbitControls`, `ResizeObserver` |
| `src/ui/heic.worker.ts` | a Web Worker running libheif WASM |
| `src/**/*.d.ts` | type declarations only |

### Coverage

`bun run test:coverage` writes `coverage/` (text summary, HTML report, `coverage-summary.json`).
Thresholds in `apps/web/vite.config.ts` are a ratchet set just under the current numbers,
globally and for `src/scene/**`; CI fails when coverage drops below them (and the web job
prints the totals in its step summary). At the time of writing: lines 99.8%, statements 98.9%,
functions 98%, branches 92.8%. When you raise
coverage, raise the thresholds in the same PR. Never lower them to make a PR pass.

### E2E coverage

`E2E_COVERAGE=1` (`bun run e2e:coverage`) makes the suite measure what the browser runs:

- the build keeps source maps and skips minification (`apps/web/vite.config.ts`), so coverage
  maps back to `src/` line by line;
- every Chromium test starts `page.coverage` (`apps/web/e2e/test.ts`, the `test` all specs import;
  WebKit has no V8 coverage and is skipped); each worker merges its tests' V8 data and writes one
  file to `coverage-e2e/raw/`;
- the global teardown converts it with `ast-v8-to-istanbul` (the converter Vitest uses) to
  `coverage-e2e/coverage-final.json`, `src/` files only.

`bun run coverage:merge` then merges `coverage/coverage-final.json` (unit, needs
`bun run test:coverage` first) with every `coverage-e2e/**/coverage-final.json` into
`coverage-all/` (text summary, HTML, `coverage-summary.json`). For files both runs measure, the
E2E counts are kept only on the statements, functions and branches the unit report has: the
production bundler and Vitest's transform place a few of them differently, and unmatched
locations would count twice. Files only the browser runs (`ui/app.ts`, `viewer/Viewer.ts`,
`main.ts`, `entry.ts`, the customer presenter) come from E2E alone. At the time of writing:
lines 97.3%, statements 95.9%, functions 92.9%, branches 90.5% (`ui/app.ts` 87% lines,
`Viewer.ts` 96%). `THRESHOLDS` in `tools/coverage/e2e-coverage.mjs` is the merged ratchet, set
just under those; same rule as the unit thresholds. Code that gets tree-shaken out of the build
is absent from the E2E data rather than counted as uncovered, and the Web Worker
(`heic.worker.ts`) is not measured.

CI runs both E2E shards with `E2E_COVERAGE`, uploads each shard's `coverage-final.json`, and a
`coverage` job merges them with a fresh unit run, checks the merged thresholds, prints the totals
(and `app.ts` / `Viewer.ts` / `main.ts`) in its step summary and uploads `coverage-all/`. So CI's
E2E runs the unminified build; a local `bun run e2e` still tests the minified production build.

## Fixtures

All output is synthetic; no real capture is ever committed.

| Generator | Output | Used by |
| --- | --- | --- |
| `tools/fixtures/make-capture-bundle.mjs` | one bike geometry and one pose layout, as: the bundle variants below (USDZ, GLB, flat, broken…); the photo bundle (`--photos`, `buildPhotoBundle()`); the Pages sample (`--sample`, `buildSampleBundle()`). Deterministic | E2E (global setup), `fixtures.test.ts`, `photos.test.ts`, `capture.test.ts`, `viewer-node.test.ts`, `bun run fixtures`, `tools/publish-pages.sh` |
| `tools/fixtures/render-photos.mjs` | JPEG renders of the photo bundle's bike from each of its poses | E2E photo close-ups (`bike-photos.bikecapture.zip`), `bun run fixture:photos` |
| `tools/fixtures/make-bike-capture.mjs` | tilted and area-mode bundles of the demo bike | E2E auto-orient and crop (`tilted-bike`, `area-bike`) |
| `tools/fixtures/make-usdc.py` | binary USDC (crate) packages in `apps/web/test/fixtures/` (committed, small) | `usdz.test.ts`, E2E "binary USDC loads textured"; needs Pixar USD to regenerate |

### `make-capture-bundle.mjs`

```sh
bun run fixtures                      # writes apps/web/e2e/.fixtures/ (gitignored)
node tools/fixtures/make-capture-bundle.mjs /some/dir
```

`buildFixtures()` returns every fixture as bytes and is also imported by unit tests. Output is
byte-for-byte deterministic (fixed zip timestamps, rounded floats), so nothing binary is
committed. What it makes:

| File | What it exercises |
| --- | --- |
| `bike.bikecapture.zip` | iOS layout (everything under one folder): manifest, ASCII-USD `model.usdz` of a low-poly vertex-colored bike (wheels, frame tubes, fork, cockpit, saddle, drivetrain as named meshes), `poses.json` with 32 cameras on three rings looking at the bike, 32 tiny placeholder PNG photos, `record.json` |
| `bike-glb.bikecapture.zip` | same bike as GLB (three's `GLTFExporter` in Node, vertex colors) |
| `bike-flat.bikecapture.zip` | flat zip with Finder `__MACOSX` junk |
| `bike-broken-poses.bikecapture.zip` | invalid `poses.json`: opens with a warning |
| `bike-no-model.bikecapture.zip` | capture never reconstructed: error |
| `not-a-zip.bikecapture.zip` | text with a `.zip` name: error |
| `bike.usdz`, `bike.glb` | bare model files |

The photos are PNG stand-ins: real captures have HEIC, which Node cannot encode.

Two more variants, written on request:

```sh
node tools/fixtures/make-capture-bundle.mjs --photos out.zip [--images <dir>]   # bun run fixture:capture
node tools/fixtures/make-capture-bundle.mjs --sample out.zip [--name "…"]      # the Pages sample
```

- `--photos`: the same bike moved off-origin by `MODEL_ORIGIN` (like a real reconstruction, which
  is never centered: the viewer's `centerOnGround` undoes it), the orbit poses plus 8 close-ups
  (fork crown, front hub, chainring, rear hub, cockpit, saddle, and two non-drive-side shots), and
  one photo per pose: placeholders, or the files of `--images` in sorted order (40 needed).
- `--sample`: the bike as GLB, the orbit poses and no photos, in a `synthetic-export/` folder;
  `createdAt` comes from `SOURCE_DATE_EPOCH` when set (`tools/publish-pages.sh` sets the commit
  time).

### Rendered-photo bundle

The E2E global setup (`apps/web/e2e/global-setup.ts`) also renders the `--photos` variant's bike
from each of its poses with `render-photos.mjs` (headless Chromium, three.js, the iPhone wide
camera's field of view) and writes `bike-photos.bikecapture.zip`, so photo close-ups are ranked
and shown from real images of the fixture.

## End-to-end tests

Playwright drives the **production build** (`vite build` + `vite preview` on port 4190, started
by the config's `webServer`) in two projects: `desktop` (1280×800, every spec) and `mobile`
(iPhone 14 viewport with touch, DPR 1 to keep CPU rendering fast; only the specs where layout and
touch matter: view, edit, present, photos, share, embed, review). WebGL runs on SwiftShader
(`--use-angle=swiftshader --enable-unsafe-swiftshader`), so no GPU is needed. CI splits the
suite into two parallel shards (`--shard=1/2`, `2/2`).

A third project, `webkit`, runs the iPhone 14 profile in Playwright's WebKit (the engine of iPhone
Safari) over the view, edit, present, photos, share and files specs. It is opt-in
(`bun run e2e:webkit`, after `bunx playwright install webkit`; the global setup also needs Chromium, which renders the photo fixtures) and local-only for now: on GitHub's
GPU-less macOS runners every WebKit page load timed out (WebGL), see ROADMAP. It found two
Safari-only issues: a "ResizeObserver loop" page error from the Present card's height update
(now applied on the next frame), and test contexts without OPFS, where captures use the
IndexedDB fallback.

```sh
bun run e2e                                   # desktop + mobile (Chromium)
bun run e2e:webkit                            # iPhone profile in WebKit (Safari's engine)
bun run e2e -- --project=desktop files.spec   # one project, one file
bun run e2e -- -g "present mode"              # by title
bun run e2e:ui                                # Playwright UI mode
bun run e2e:coverage                          # with V8 coverage (see "E2E coverage"); then bun run coverage:merge
E2E_SKIP_BUILD=1 bun run e2e                  # reuse an existing dist/
E2E_PORT=4290 bun run e2e                     # another port: give each parallel worktree its own (a busy port fails fast)
E2E_REUSE=1 bun run e2e                       # reuse a server already running on the port
bunx playwright show-report                    # HTML report after a run
```

Browser: CI runs `bunx playwright install --with-deps --only-shell chromium`. On a machine with a
preinstalled Chromium (e.g. the agent containers: `/opt/pw-browsers/chromium`), do not run
`playwright install`; set `PW_CHROMIUM_PATH=/opt/pw-browsers/chromium` and the config uses it as
`launchOptions.executablePath`. `@playwright/test` is pinned to the version whose browsers are
preinstalled there.

### The `window.__bike` test hook

`main.ts` exposes `window.__bike = { app, store, viewer, ready }` only in the dev server or when
the URL has `?e2e` (the suite always adds it). Tests use it to:

- wait for state instead of sleeping: `ready` (boot finished), a model in `viewer.modelRoot`,
  `viewer.flying` (camera animation running);
- find a point on the model to tap: `modelPoint()` in `e2e/helpers.ts` asks the app's own
  `viewer.pick()` and checks `document.elementFromPoint` so the tap lands on the canvas, not a pin;
- read the scene for assertions (`store.scene`).

`tools/review-shots.mjs` uses the same hook to read `app.marks` and to call `app.focusMark(id)` before each screenshot.

Everything else goes through the real UI: clicks, taps, keys, the file picker
(`setInputFiles`), real `DragEvent` drops with a `DataTransfer`, dialogs and downloads. Keep the
hook read-mostly; if a test needs to mutate app state through it, that is a sign a UI path is
missing.

### Writing reliable E2E tests

- Never `waitForTimeout`. Wait on app state (`waitForFunction`, `expect.poll`) or on web-first
  assertions (`toHaveText`, `toHaveCount`, `toHaveAttribute`).
- Camera flights are instant because the suite emulates `prefers-reduced-motion: reduce`, which
  the viewer honors; a test that wants the animation calls
  `page.emulateMedia({ reducedMotion: 'no-preference' })` and waits for `viewer.flying === false`.
- Use `collectErrors(page)` and assert it is empty where a flow should be clean.
- Screenshots are for humans: `snap(page, testInfo, name)` saves to `test-results/` and attaches
  to the HTML report. Do not add pixel-diff assertions; SwiftShader output differs across
  machines.
- Tests run in parallel across fresh browser contexts, so each test starts from an empty
  `localStorage` and the seeded demo.
- On CI a failing run uploads `playwright-report/` and `test-results/` (traces, screenshots) as
  the `playwright-report` artifact. CI retries once; a test that only passes on retry is reported
  as flaky and should be fixed, not ignored.

### What the suite covers

- `view.spec.ts`: demo loads with seeded areas/comments/pins and no console errors; fly to an
  area and back; comment focus; background modes (and the chroma-green opaque clear); Reset view.
- `export.spec.ts`: the Snapshot menu saves a 2× transparent PNG (IHDR size, RGBA, see-through
  corner, opaque bike) and a 1× chroma-green one, restores the drawing buffer and clear color;
  records a turntable WebM (EBML header) and puts the camera back.
- `edit.spec.ts`: add/edit/delete a comment picked on the canvas; persistence across reload;
  Cancel/Escape; default area; save/rename/set view/delete areas; bike details.
- `present.spec.ts`: keys (←, →, space, Esc) and ‹ › buttons with wrap-around; `?mode=present`.
- `files.spec.ts`: export JSON → re-import; `?scene=` published scene (routed); capture bundles
  via picker and drag-and-drop (USDZ, GLB, flat); re-drop after reload restores comments;
  broken poses warning; bare model drop; error toasts for seven kinds of bad files.
- `storage.spec.ts`: everything still works with `localStorage` throwing.
- `capture-cache.spec.ts`: a reload reopens the last capture from OPFS with its comments; the
  Open menu lists stored captures (most recent first, size, current one marked), switches between
  them, closes on Esc / outside click, "Choose a file…", forgets them; forgotten means a reload
  asks for the zip again. `files.spec.ts` keeps the re-drop flow with capture storage blocked
  (`blockCaptureStorage()`).
- `photos.spec.ts`: a saved area shows its best photos (all thumbnails decode), the lightbox
  steps with ←/→ and ‹ › with wrap-around, Esc closes only the lightbox; Present mode shows the
  strip; after a reload the thumbnails come from browser storage.
- `specs.spec.ts`: edit the spec sheet (change, remove, add a row, Tab between fields keeps focus), Present shows only
  rows with a value and only on the first card, Export carries them; the customer link shows the published sheet.
- `files.spec.ts` also drops the committed binary USDC fixture and checks it renders with its
  diffuse and normal textures decoded.
- `share.spec.ts`: the customer link (`?view=present`, `&area=`), Share, the share package →
  `publish-scene` → `?scene` round trip, kiosk and comment polish; on desktop and mobile.
- `embed.spec.ts`: on `embed-demo.html`, the iframe's `bike-embed/1` bridge (commands move the
  bike, events come back, malformed messages are ignored) and the `<bike-viewer>` element
  (attributes, events, styles kept inside its shadow root, teardown on removal); desktop and mobile.
- `review.spec.ts`: Review mode marks a tapped spot with a ring where the tap was, the editor fits the phone's bottom sheet, a mark is
  edited and deleted, survives a reload, and is in neither the scene JSON nor the pins of another mode; Copy JSON and Download give
  the same `bike-review/1` marks with the camera the owner had; Open… loads the file back and selecting the mark flies to that
  camera, as does its ring; a review that does not validate shows an error and one from another scene a warning; with local storage and
  the clipboard blocked the viewer says so and Download still works. Desktop and mobile.
- `perf.spec.ts`: an idle stage renders 0 frames, orbiting renders and stops again with pins moved, canvas snapshots work without a preserved drawing buffer, and Meshopt / Draco / KTX2 GLBs (from `tools/fixtures/make-compressed-glb.mjs`) open with self-hosted decoders and no foreign requests.

The viewer renders on demand: to wait for a picture to settle use `viewer.rendering === false`; `viewer.renderCount` counts drawn frames.
