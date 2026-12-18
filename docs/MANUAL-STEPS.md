# Manual steps

Things an agent cannot do (hardware, accounts, decisions). Newest first.

- **Check 0.1.0-alpha.8 on the phone** (needs the LiDAR iPhone): install it with `bun run ios:install` and go
  through row #71 of the [testing guide](TESTING-GUIDE.md#what-each-pr-adds). Nobody has run this build on a phone.
  First check that a photo saves with a tap you can feel and a tick you can hear, and that standing still after a
  photo gives another one after about 2 s with the hint *Take a step*. Then walk one full circle in pass 1. The
  hint should go to *Loop 2 of 3* when you are back where you began. In the close-ups, say whether each part's
  place to start and direction are clear, and whether any part leaves you standing without a photo. Two of the
  eleven are new, the head tube and the cassette. For the cassette you raise the phone over the rear wheel and do
  not step, so say whether the ring fills on the way up. Export the
  recording and note how long it took, so the estimate of about 25 minutes and the loop count can be checked on
  its camera poses.

- **Check 0.1.0-alpha.7 on the phone** (needs the LiDAR iPhone): install it with `bun run ios:install` and go
  through row #70 of the [testing guide](TESTING-GUIDE.md#what-each-pr-adds). Nobody has run this build on a phone.
  First check that the text is upright when the phone is upright. Then, in pass 1, walk around the front of the
  bike, turn and walk back a step closer. The hint should go to *Loop 2 of 3* and the voice should say "Loop two"
  within about a metre of turning. Report a loop that is counted late, early or twice, and export the recording, so
  the counter can be replayed on its camera poses.

- **Record with 0.1.0-alpha.2** (needs the LiDAR iPhone): install the new build (version label bottom left),
  record the Hook with the step-pause-tap rhythm, and export. Check: the phone taps once per photo, "Hold still
  for each photo" appears if you keep walking, frames are 4:3 photos larger than 3840×2160, and the bundle size
  (a 48 MP still would make it several GB). Rebuild with `bun run rebuild` and compare with v1.

- **Customer link on a real phone**: open the published demo link
  (`…/app/?scene=scenes/demo/scene.bike.json&view=present`) on an iPhone, check swiping, the
  bottom sheet, pin taps and the share sheet. Real customer captures should be published to a
  host you control with `node tools/publish-scene.mjs <zip> --out <folder>`, not committed here.

- **Crop on a real area-mode capture**: capture a bike in area mode, open the bundle, turn on
  Edit → Model → Crop and check "Fit to bike" removes the floor and the room. Note scans where the
  bike touches a wall or stand (the box then includes it; drag the faces to fix).

- **Auto-orient on a real capture** (needs the real-capture test below): open a real `.bikecapture.zip`
  and check the bike stands upright, front to the right (+X), drive side towards the default camera.
  If not, note which button fixed it (Flip / Turn 180° / rotate) so the heuristics can be tuned.

- **Decide on the HEIC decoder license**: photo close-ups decode HEIC in Chrome/Firefox with
  `libheif-js` (LGPL-3.0), shipped as a separate, lazily loaded worker chunk. Fine for a private
  tool; before a public release, either confirm LGPL compliance (unmodified library in its own
  file, notice in the about/credits) or remove it once the iOS app exports JPEGs (see ROADMAP).
- **Close-ups on a real capture**: open a real `.bikecapture.zip` with a few areas and check that
  each area's first photos really show it, in Chrome (WASM HEIC path) and iPhone Safari (native).
- **Real Object Capture USDZ in the viewer** (needs a real capture): drop the `model.usdz` (or
  the `.bikecapture.zip`) on the viewer and compare with Quick Look on the Mac/iPhone: textures
  present and not flipped, size in meters, bike upright, normal-map bumps not exaggerated. The
  browser console logs `USDZ …: N triangles, unzip/parse/build ms`; note those numbers in the
  PR. If anything is off, describe the file structure (`usdcat model.usdz | head -80` without
  sharing the capture) so an agent can re-create it in `tools/fixtures/make-usdc.py`.
- **Real iPhone capture test** (needs an iPhone with LiDAR, iOS 18+): build `apps/ios`, capture a
  bike, export the `.bikecapture.zip`, drop it on the viewer. Report whether the USDZ loads.
- **Capture guidance + JPEG export on a device** (needs an iPhone with LiDAR): capture a horseshoe
  with the bike anchored at the rear wheel. Check a pass with **✓ Pass … done**, undo it in the
  checklist, and confirm the shot count returns to the open pass. Check a close-up. Confirm voice
  cues are audible in silent mode, duck music during speech, and stop immediately when muted.
  Leave and reopen capture to check that the speaker setting persists. Export a bundle and check
  (a) export of ~150 photos finishes in reasonable time with the spinner, (b)
  `photos/IMG_*.jpg` are 2048 px on the long edge and **upright** for portrait and landscape
  shots (open a few on the Mac), (c) the zip grew by roughly 0.5 MB per photo, (d) close-ups in
  desktop Chrome load without the `heic` worker.
- **GitHub Pages**: done by the owner on 2026-10-27 (Settings → Pages → Deploy from branch
  `gh-pages`). The site is published from this repo by `tools/publish-pages.sh`.
- **Let Actions publish the site** (auto-publish on `develop` and PR previews): Settings →
  Actions → General → Workflow permissions → **Read and write permissions**, so the
  `GITHUB_TOKEN` of `pages.yml` and `pr-preview.yml` may push to `gh-pages`. If `gh-pages` has a
  branch protection rule, allow GitHub Actions to push to it. Check after the first run: the
  "Publish site" / "PR preview" run is green and Settings → Pages shows a new deployment. PRs
  only get a preview once their branch contains `pr-preview.yml` (it runs from the PR's own
  code), so PRs below this one in the stack get theirs after they are rebased or merged.

## Photos & video → 3D

Owner decisions for turning any photo set or video into a model (details in [RECONSTRUCTION.md](RECONSTRUCTION.md)):

- **Mac for the default path**: is an Apple silicon Mac (macOS 14+) available to run Object Capture
  (`PhotogrammetrySession`) on photo folders? Without one, the fallback is COLMAP + OpenMVS on Linux.
- **GPU box**: rent (per-hour cloud GPU) or own an NVIDIA machine for COLMAP dense and Gaussian splats? Budget?
- **Cloud API**: use a paid service (KIRI Engine API, Luma, Polycam…)? Which one, monthly budget,
  and are its data terms acceptable for customer bikes? Needs an account and an API key stored as a secret, never in the repo.
- **Dulling spray**: acceptable on customer bikes, or only polarizer + diffuse light?
- **Test capture**: shoot one bike with the photo protocol and one 4K video with the video protocol,
  so the pipeline can be measured on real input (keep the files out of the repo).
