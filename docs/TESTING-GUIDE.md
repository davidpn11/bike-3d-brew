# How to test

A short guide for the owner: how to try what the agents built, on a phone or a laptop. Every
PR that adds something testable extends the "What each PR adds" table at the bottom.

## On your phone (no setup)

1. Open the live demo: **https://davidpn11.github.io/bike-3d-brew/app/**
   (this site lives one level up: https://davidpn11.github.io/bike-3d-brew/).
2. The procedural demo bike loads with sample areas and comments.
   - **View**: drag to orbit, pinch to zoom, tap an area chip (Fork, Drivetrain, Cockpit…) to fly there.
   - **Edit**: tap the bike to drop a comment pin; save the current camera as a new area.
   - **Present**: steps through the areas one by one, as you would with a customer.
   - The background buttons switch between clear, chroma green, studio and dark.
3. To try a capture bundle without the iPhone app, download the synthetic one:
   **https://davidpn11.github.io/bike-3d-brew/app/samples/synthetic-bike.bikecapture.zip**,
   then in the viewer tap **Open…** and pick it from Files. A red low-poly bike replaces the demo
   and the scene is named "Synthetic test bike".
4. Try what a customer gets: open
   **https://davidpn11.github.io/bike-3d-brew/app/?scene=scenes/demo/scene.bike.json&view=present**
   on the phone. Only the bike, its name and price, and the Present card: swipe the card or tap
   ‹ › to change area, tap a pin or a comment to fly to it, tap **Share** for the share sheet.
   Add `&area=hs-fork` to open on the fork, or `&kiosk=1&interval=4` for auto-play.
5. Embedding on a shop's site: **https://davidpn11.github.io/bike-3d-brew/app/embed-demo.html**
   shows the bike in an iframe driven by the buttons under it, and as a `<bike-viewer>` element.

The site is republished automatically on every push to the stack tip (the newest open PR nothing else is stacked on, or `develop` when none is open). Each open PR also gets its
own copy at `https://davidpn11.github.io/bike-3d-brew/pr/<n>/` (viewer at `/pr/<n>/app/`),
listed under **PR previews** on the home and Progress pages, so you can try a PR before
merging it. Each PR also gets a comment with Docs and Viewer links; closed previews are removed
daily when their PR is no longer open. The home page says which commit and branch it was built from.

## On a laptop

```sh
bun install --frozen-lockfile
bun run dev          # viewer at http://localhost:5190 (also reachable from your phone on the same Wi-Fi)
bun run docs:dev     # this docs site at http://localhost:5191/bike-3d-brew/
```

Checks the agents run on every PR (CI runs them too):

```sh
bun run typecheck && bun run test:coverage && bun run build
bun run e2e          # Playwright end-to-end suite (see Testing)
bun run docs:build   # static docs site → apps/docs/out/
```

How the automated tests work and how to add them: [Testing](TESTING.md).

## Make a synthetic capture bundle

The iPhone app exports `*.bikecapture.zip` (format `bike-capture/1`, see
[Architecture](ARCHITECTURE.md)). To test the import path without a phone:

```sh
node tools/fixtures/make-capture-bundle.mjs --sample /tmp/test.bikecapture.zip --name "My test bike"
```

It writes a low-poly bike as `model.glb`, a `manifest.json`, an orbit of camera poses in
`poses.json` and no photos, all nested in one folder like the real export. Drag the file onto
the viewer (or use **Open…**). Dropping the same file again later restores the comments you
added to it.

With a real capture: AirDrop the `.bikecapture.zip` from the iPhone to the laptop and drop it on
the viewer. If the model does not show, note what the viewer says and add it to
[Manual steps](MANUAL-STEPS.md).

## What each PR adds

| PR | What to try |
| -- | ----------- |
| #1 Foundation | Demo bike, areas, comments, Edit and Present modes, background switcher, Export JSON. |
| #2 Capture bundle import | **Open…** the synthetic bundle above (or drop it on desktop): it loads and is named from the manifest. Add a comment, reload, open the same file again: the comment is back. |
| Docs site | This site: the home page shows roadmap progress; **Progress** lists every item. |
| #7 Test system | Nothing new to click: `bun run e2e` drives the real viewer through every flow above (demo, edit, present, export/import, capture bundles, stored captures, photo close-ups, error toasts) at desktop and iPhone sizes; `bun run test:coverage` shows unit coverage. The suite found and fixed a bug where a tap right after jumping to an area (with reduced motion on) missed the bike. |
| #9 Auto-orient | Make a tilted bundle (`node tools/fixtures/make-bike-capture.mjs --out tilted.bikecapture.zip`) and **Open…** it: the bike stands up facing right and the toast says "Auto-oriented". In **Edit** try ↶ Undo at the top of the panel (back to lying on its side), then in **Edit → Model**, Auto-orient, the rotate ±90° buttons, Turn 180°, and type a real length in cm. Pin a comment first: it stays on the same spot through every rotation. |
| #10 Crop box | Make an area-mode bundle with a floor and clutter (`node tools/fixtures/make-bike-capture.mjs --out area.bikecapture.zip --rotate 0,0,0 --offset 0,0,0 --ground --mode area`) and **Open…** it: the toast suggests cropping. In **Edit → Model → Crop** turn the crop on, press **Fit to bike** (floor and crate disappear), then drag a face handle with the mouse or a finger: the camera must not orbit while dragging. Comments can't be pinned on cropped-away parts, and pins outside the box hide. |
| #8 Share with customers | Open the published demo as a customer: `/bike-3d-brew/app/?scene=scenes/demo/scene.bike.json&view=present` (on your phone too). Swipe between areas, tap a pin (leader line to its card), add `&kiosk=1&interval=4` for auto-play that pauses when you touch it. In the editor, **Share** on a published scene copies the link; on a local capture it exports a `.bikeshare.zip` that `node tools/publish-scene.mjs <zip>` installs. In Edit mode, drag comments to reorder them and use **bold**, *italic* and `- ` lists in bodies. |
| #12 Performance | Orbit the demo, then let go: the camera glides to a stop and the page goes quiet (DevTools → Performance shows no frames while idle). Pins slide with the bike and dim when the bike is in front of them. On a phone, open a large capture: it appears, then picking a comment point is instant. Add `?quality=low` to the URL for the cheapest rendering. A GLB made with `node tools/optimize-glb.mjs in.glb out.glb` opens like any other. |
| #21 One fixture generator + E2E coverage | Nothing new to click. `bun run fixture:photos` renders the fixture bike from every pose and writes `tools/fixtures/out/fixture-photos.bikecapture.zip`: **Open…** it, save an area and the close-ups show the bike from each camera. `bun run test:coverage && bun run e2e:coverage && bun run coverage:merge`, then open `coverage-all/index.html`: `ui/app.ts`, `Viewer.ts` and `main.ts` are in the report. On a PR, the CI `coverage` job's summary has the merged numbers. |
| #14 iOS capture guidance + JPEG photos | On the iPhone: during a capture tap **Checklist**: orbits tick themselves after each completed pass, close-ups tick on tap, the top bar shows shots for the current pass. Export a bundle: the zip has `photos/*.jpg` next to `images/*.HEIC` and `manifest.json` has `"photos": "photos/"`. Open it in desktop Chrome: close-up photos appear without the HEIC decoder (no `heic` worker request in DevTools → Network). Web side alone: `bun run test` (capture.test.ts covers the `photos/` preference). |
| #16 WebKit E2E | Nothing new to click. On a Mac: `bunx playwright install webkit && bun run e2e:webkit` runs the iPhone flows in Safari's engine (45 tests). Open the customer link in Safari on your phone: no console error when the Present card changes height. |
| #19 Reconstruct: COLMAP → poses + package | Nothing to click yet. `node tools/reconstruct/cli.mjs --help`; with a COLMAP sparse model in TXT (`colmap model_converter … --output_type TXT`): `node tools/reconstruct/cli.mjs package --model model.glb --images frames --colmap sparse_txt --source video --backend colmap --name "My bike"`, then drop `My-bike.bikecapture.zip` on the viewer: the model loads and the close-up filmstrip shows the frames. `bun run test` runs `reconstruct.test.ts` (round-trip and reprojection checks). |
| #22 Snapshot / video export | Click **Snapshot**: pick 4×, Transparent, Show pins, **Save PNG**: the file opens with a see-through background and numbered pins. Chroma green gives a solid key color with no floor shadow. **Record 360° WebM** turns the camera once around the bike (8 s) and downloads a video; the view returns to where it was. In Safari the button says MP4. |
| #13 Spec sheet | In **Edit**, the **Spec sheet** section lists the demo's specs: change a value, remove a row, **+ Add spec** and Tab from the name to the value. Clear a value: that row disappears from **Present** but stays in the editor. **Present** shows a "Key specs" table on the first card only; **Export** has a `specs` array. The customer link (`?scene=scenes/demo/scene.bike.json&view=present`) shows it too, on a phone as part of the bottom sheet. |
| #24 Prune stale previews + preview link | Open the PR on GitHub: a sticky comment (one per PR, updated on each push) links to its Docs and Viewer at `/bike-3d-brew/pr/<n>/`. Nothing else to click: the daily **Prune previews** run (Actions → "Prune PR previews", or *Run workflow*) removes previews of closed PRs; close a PR and check that `/pr/<n>/` is gone after the next run. |
| #25 COLMAP binary models | Nothing to click in the viewer. Locally, with a COLMAP sparse model in binary form (`cameras.bin`, `images.bin`, no `model_converter` step): `node tools/reconstruct/cli.mjs poses --colmap sparse_bin -o poses.json` writes the same poses as the TXT model. `bun run test` runs `reconstruct.test.ts` on both formats, including truncated binary files. |
| #26 Real intrinsics in close-ups | Nothing new to click. Close-up ranking now uses each photo's own `camera` from `poses.json`, so a bundle packaged from a COLMAP model (`cli.mjs poses` then `package`) ranks with its real focal length. Bundles without `camera` keep the 65° iPhone default. `bun run test` runs `photos.test.ts`, including the fallback for bad camera values. |
| #28 Save the capture checklist | On the iPhone: during a capture tap **Checklist** and tick a few close-ups, then export the bundle. In the zip, `manifest.json` has `"checklist": [{ "id", "label", "done" }]` with your ticks; it is left out when the bike has no checklist items. The viewer does not read it yet. The app itself is only compiled by the iOS CI check (no simulator run here). |
| #27 Spec sheet on short screens | Open the preview viewer, add 6+ rows in Edit → Spec sheet, switch to Present on a laptop-size window: the first card shows 4 specs in two columns and **All specs (k)**; the bike sits fully above the card. On a phone the card is a bottom sheet as before. |
| #15 Auto-publish + PR previews | Open the home page: **PR previews** lists open PRs with Viewer and Docs links; open `/bike-3d-brew/pr/15/app/` and the demo bike loads. Push to a PR and its preview updates a few minutes later (Actions → "PR preview"); close it and it disappears from the list. Merging into `develop` updates the main site (Actions → "Publish site"). |
| #17 Site follows the stack tip | The home page has no credits box any more. Push to the top PR of the stack (or press *Run workflow* on Actions → "Publish site" from it): the main site shows that branch a few minutes later (the footer names it). Pushes to other branches skip publishing. |
| #20 Embeddable viewer + share docs | Open `/bike-3d-brew/app/embed-demo.html` (also on the phone): the top bike is an iframe; **Next ›**, **Drivetrain**, **Green screen**, **Get state** drive it and the events show up in the log. The bottom one is a `<bike-viewer>` element opening on the Cockpit: it looks the same as the customer link while the page around it keeps its own serif font. Copy a snippet from the page into any HTML file to embed on another site. Customer links now take `&area=hs-fork`. |
| #18 Undo/redo for the whole scene | In **Edit**, add a comment, move it with ↑, delete it, save a view as an area, then press Ctrl/Cmd+Z (or ↶ Undo at the top of the panel) step by step: each change comes back in order; Shift+Ctrl/Cmd+Z, Ctrl+Y or ↷ Redo replays them. Ctrl/Cmd+Z inside a text field only undoes your typing. Click the 1 cm nudge buttons quickly: one Undo puts them all back. Reload: the scene is as you left it (the history itself starts fresh). |
| #36 Clickable prototype | Open `/pr/36/app/proto.html` on a laptop, an iPad and a phone. **Studio**: filter the library, open Messages, click a bike → **Bike workspace**, Publish. **Bike page**: tap a component or upgrade → the 3D flies there; **Talk to a salesperson** → pick Text message (keyboard and STOP line change) → Send. **Show customer**: area buttons, Compare, QR, Done. Add `?lite=1` to the bike page hash to see the "View in 3D" path. All data is made up. |
| #33 Area views with depth + long specs | In Edit: scroll to zoom toward the pointer, double-click the top tube, then orbit: the bike turns around that tube. Press **Set view** on an area: a "View saved" toast shows and the area is selected; click another area and back to see the saved view. In Spec sheet type a 3-line value: the field grows. In Present the value is cut at 3 lines until **All specs** is opened. |
| #53 Rebuilds in a garage | Nothing new in the viewer. On a Mac: `bun run rebuild` an iPhone recording made in a garage or next to shelving: the report's `box` is 2.1 m long unless a real wall stands within 1.05 m of the bike's centre. Add `"remove": [{"min": [...], "max": [...]}]` to a web-model crop.json and the triangles in those boxes (a stand, a rack) are gone from the GLB. |
| #54 Bombtrack Hook v4 | The Bike picker lists **Bombtrack Hook v0 (alpha.0)** and **Bombtrack Hook v1 (alpha.1)**. Pick v1 (or open `/pr/54/app/?scene=scenes/bombtrack-hook/scene.bike.json`), on desktop and phone, then v0, and compare: the frame bag, bar tape and tyres have sharper edges, the rear tyre is whole, both pedals are there, the tyre lettering reads. Tap each of the six areas: each still frames its part. The front brake rotor still looks melted. |
| #55 iOS 0.1.0-alpha.2 | Install the build (label **0.1.0-alpha.2**). Record a bike: walking continuously saves nothing and shows **Hold still for each photo**; stop for a moment and the phone taps once, the frame count rises. Indoors the preview may look a bit darker or grainier after the first second (shorter shutter). Export the bundle: `images/` holds 4:3 photos bigger than 3840×2160, and every `poses.json` sample has `highRes: true`. |
| #56 Bombtrack Hook v1.1 + spokes | The Bike picker lists **Bombtrack Hook v1.1 (alpha.1 rebuilt)** after v0 and v1. Pick it (or open `/pr/56/app/?scene=scenes/bombtrack-hook-v1-1/scene.bike.json`) on desktop and phone: both wheels have thin black spokes (32 per wheel, crossing) instead of stubs. Open **Drivetrain** and **Fork**, then switch to v1 and compare: v2's chainring shows its spider cutouts and the front rotor is a round disc. The crank arms and cassette are still soft (that needs an alpha.2 recording). |
| #57 Recording workflow + app design spec | Nothing to install. Read **Recording workflow** in the docs: the step-by-step table should match what alpha.2 did for you, and the open questions at the end need your answers before the app work starts. Open the [app design spec](https://claude.ai/artifact/8Mh4owkPYzeaRqSB87x2MX): the current screens (library, ready, recording, checklist, bike detail) and the proposed corner guide for the low pass and a close-up. |
| #58 Bombtrack Hook v2 (alpha.2) | The Bike picker lists **Bombtrack Hook v2 (alpha.2)** after v1.1. Pick it (or open `/pr/58/app/?scene=scenes/bombtrack-hook-v2/scene.bike.json`) on desktop and phone. Open **Drivetrain**, then switch to v1.1 and compare: v2 shows the crank arm's lettering and the chainring and cassette teeth. Open **Cockpit**: the bars (turned during the recording) read across the view. Known: a slit in the rear tyre near the chainstay where the stand hid it; the fork blades and derailleur are still soft. |
| #59 iOS 0.1.0-alpha.3: tick times and close-up flags | Reinstall the app (label **0.1.0-alpha.3**). Record as before: the passes, then for each close-up hold the phone near the part, let a few frames save, and tick the part. Export the bundle and send it over. Its `poses.json` frames carry `segment` (the part or pass they belong to) and `closeUp: true` for the close-up photos, and the manifest checklist has a time and a frame count per tick. Nothing changes on screen. |
| #60 iOS 0.1.0-alpha.4: segmented recording, guided close-ups | Reinstall the app (label **0.1.0-alpha.4**). Start recording: a card shows *Pass 1 · hub height* for 4 s (tap it to start sooner) while the voice explains the step-and-pause rhythm. Tick each pass with the big button; the voice says "Pass done." and the next card shows. Pass 4 now asks for the phone upright at knee height. After the rear pass (or *Skip*), the close-ups start with the rear derailleur: hold the phone about half a metre from the part. The ring fills while you hold still and a photo saves when it closes; move about 10 cm and hold again. After 5 photos the part ticks itself (a success buzz, "Done.") and the next part starts. Under 0.4 m the hint says "Too close for focus"; over 0.7 m, "Move closer". *Finish* shows the review: tap *Go back* on a part in orange, or *Finish* to save. Send the bundle over: each frame's `segment` should match the part it shows. |
| #63 iOS 0.1.0-alpha.5: corner guide | Reinstall the app (label **0.1.0-alpha.5**). Before *Start recording*, a small card at the top left shows a dot walking around the front of a bike seen from above. Each step's intro now shows a large drawing above the text (Pass 1: the phone at hub height, stepping, stopping, a pulse for the tap), which shrinks into the corner when saving starts. Check that the low pass shows the phone low and tilted with a crossed-out upside-down phone, the high pass a phone above a head, and each close-up its part circled and the phone moving through a plus. Tap the small card to replay it. With Settings → Accessibility → Motion → Reduce Motion on, it is a still. With VoiceOver on, the step is read out instead of the voice clip. |
| #68 iOS 0.1.0-alpha.6: close-up names, hold wording | Reinstall the app (label **0.1.0-alpha.6**) with `bun run ios:install`. Record a short test: when you move during a pass and no photo has saved for 2 s, the hint and the voice say *Stop until the tap, then step*. After the passes the close-ups run in this order: rear derailleur, crankset, cockpit, fork crown, **front hub**, front brake, **rear brake**, **rear hub**; the header counts *Close-up 1 of 8*, each has its own voice line and a dot on the corner drawing at that part, and the caption under the drawing says *Hold until the tap, then 10 cm*. |
| #61 How it works | Nothing to install. Open **How it works** in the docs (`/pr/61/docs/how-it-works/`): the pipeline diagram at the top shows as a code block, and the links go to other docs pages or to files on GitHub. Then page through the [deck](https://claude.ai/artifact/9QHMRTKAjxm8xxmzVDdASD) (15 slides, private to you); its pictures are screenshots of the public viewer and docs site only. |
| #62 Bombtrack Hook v2.1 + v2.2 + v2.3 | The Bike picker lists **Bombtrack Hook v2.1 (alpha.2 4K texture)**, **v2.2 (alpha.2 + AI)** and **v2.3 (photo-matched)** after v2. Pick v2, then v2.1 (or open `/pr/62/app/?scene=scenes/bombtrack-hook-v2-1/scene.bike.json`) on desktop and phone: in **Fork** and **Wheels** the rim decals read "DT SWISS" and "GR 531 db", and the rotor and caliper are sharp. Then v2.2: turn the bike and the blue paint and black fork catch the light while the tyres stay matte. Say whether v2.2's AI part looks natural or too much. Then **v2.3 (photo-matched)**: next to v2.2 the tyres and fork are black, not milky grey, the blue is deeper, and the tyres, bar tape and bottle look matte. Say whether it looks like the real bike. Known: some grey on the tyre tread (part of it real mud); the bar tape keeps the photos' highlights. |
| #64 Bombtrack Hook v2.4 (cut-out photos) | The Bike picker lists **Bombtrack Hook v2.4 (cut-out photos)** after v2.3 (or open `/pr/64/app/?scene=scenes/bombtrack-hook-v2-4/scene.bike.json`). Open **Drivetrain** in v2.3, then in v2.4, and zoom into the chainring: v2.3 has white patches in the chainring's holes and around the derailleur, v2.4 doesn't. The teeth and cage are still blobby (the shape, not the texture). Check the bar tape and tyres for stray holes. |
| #67 Bombtrack Hook v2.5 (re-aligned photos) | The Bike picker lists **Bombtrack Hook v2.5 (re-aligned photos)** after v2.4 (or open `/pr/67/app/?scene=scenes/bombtrack-hook-v2-5/scene.bike.json`). Open **Cockpit** in v2.4, then in v2.5, and zoom into the bar tape and the stem cap: v2.5 shows the tape's wraps and one clean cap. Open **Fork** and look at the front tyre's tread, which is crisper. **Drivetrain** should look the same in both. The left bar has a false second copy in both (the shape), and on v2.5 it is patchier. |
| #66 Pipeline baseline | Nothing new in the viewer. Open **The model pipeline in five stages** in the docs (`/pr/66/docs/pipeline/`). Pick something that bothers you on v2.4, find it in "What you see and which stage causes it" and check that the stage it names makes sense to you. On a Mac with Python and `tools/scorecard/requirements.txt` installed, `bun run scorecard -- --self-test` passes without any capture. Before the next recording, read "Recording the whole bike up close" in **Recording workflow**. |
