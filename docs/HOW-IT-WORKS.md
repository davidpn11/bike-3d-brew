# How it works: questions and answers

Short answers to the questions people ask about bike-3d-brew. Each answer links to the page with the full
detail. The same story as a slide deck: [How bike-3d-brew works](https://claude.ai/artifact/9QHMRTKAjxm8xxmzVDdASD)
(a private Claude artifact, open to the owner).

```text
iPhone: the Bike Capture app
  walk around the bike; each photo keeps its camera pose and LiDAR depth
  output: <name>.bikecapture.zip, AirDropped to the Mac
        |
        v
Mac: bun run rebuild (Apple RealityKit photogrammetry, 20 to 30 min)
  rebuilds the bike inside an automatic bike box
  output: a dense model.usdz, up to 1.2M triangles
        |
        v
Mac: tools/reconstruct/web-model.mjs + Blender (about 2 min)
  crop to the bike, cut the stand, simplify to 150k triangles,
  bake color, normal and AO maps, add the spokes
  output: bike.glb, about 8 MB
        |
        v
Repo: apps/web/public/scenes/<bike>/ plus an entry in the Bike picker
  a push to the stack tip republishes GitHub Pages
        |
        v
Browser: the three.js viewer at /app/
  Bike picker, areas, pinned comments, Present, Share link, embed
```

[The model pipeline in five stages](PIPELINE.md) describes the same path as numbered stages, with the checks of each
stage and the numbers of the current model.

## What is it?

### What is bike-3d-brew?

A way to show a real bike as a 3D model in the browser. You record the bike with an iPhone, a Mac turns the
recording into a model, and a web viewer shows it without a background. Viewers zoom into named areas (fork,
drivetrain, cockpit) and read sales comments pinned on the parts. The idea started from
[wesbos/3d-model-anything](https://github.com/wesbos/3d-model-anything), which does the same for rooms.

### Who is it for?

Bike shops selling new bikes. Sales staff use it on the shop floor, and customers open a shared link. The
customer page is a showroom with no checkout. Its one action is "Talk to a salesperson" by email or SMS, US
market first. That plan and the screens it needs are in [Product views](PRODUCT-VIEWS.md). Today the viewer,
the capture app and the Mac tools exist, and the shop screens exist only as a clickable prototype at
`/app/proto.html`.

### Where can I see it?

- The docs and progress site: https://davidpn11.github.io/bike-3d-brew/
- The viewer: https://davidpn11.github.io/bike-3d-brew/app/. The **Bike** picker in the top bar switches
  between the demo bike and every published Bombtrack Hook.
- Each open PR: `/bike-3d-brew/pr/<n>/`, with its own viewer at `/pr/<n>/app/`.

[How to test](TESTING-GUIDE.md) lists what to try on a phone and on a laptop.

### What is in the repo?

| Folder | What it holds |
|---|---|
| `apps/ios` | Bike Capture, the SwiftUI recording app |
| `tools/reconstruct` | the Mac rebuild (`bun run rebuild`) and the web-model step |
| `apps/web` | the three.js viewer and editor, with unit and Playwright tests |
| `apps/docs` | this site, generated from the repo's markdown |
| `docs/` | the deeper pages this one links to |

[Architecture](ARCHITECTURE.md) has the file formats that connect them.

## Recording a bike

### What do I need?

An iPhone or iPad Pro with LiDAR on iOS 18 or later, a Mac with Xcode, and the Bike Capture app. A free Apple
ID can sign it, and `bun run ios:install` builds and installs it on the phone. [Demo: capture a real bike](DEMO-CAPTURE.md) walks through the whole
path from installing the app to opening the result in the viewer.

### How does a recording go?

App 0.1.0-alpha.8 walks you through 15 steps, each with a 4 s intro, a voice line and a small drawing of the
move (`apps/ios/BikeCapture/Capture/CaptureGuide.swift:38-59`, `RecordingSession.swift:383-385`). First come four
passes, each walked in full circles around the bike. They run from the top down, which is high, saddle height, hub
height and low. The app asks for three loops in each pass, each a step closer, and counts them
(`CaptureGuide.swift:32-35`). The rhythm is to take a step and stop, and to take the next step at the tap. A tick
sounds with the tap, and a phone that stays in one place for 2 s gets a photo anyway. Then come eleven close-ups,
from the rear derailleur to the cassette, with the cockpit taken twice, from above and from the front. For each, the
app says where to start, to stand about 2 feet (60 cm) away and which way to move. Hold still until the ring fills
and you feel the tap, then take a small step and hold again. For the cassette you raise the phone a little each
time and do not step. A part is done after 5 photos.
[How does the app know what it is looking at?](#how-does-the-app-know-what-it-is-looking-at) says what sets off
the tap, and [Recording workflow](RECORDING-WORKFLOW.md#what-alpha8-changed) has every step, cue and threshold.

### Why does the app make me hold still?

Blur made the model soft. App alpha.1 saved 4K video frames, which video noise reduction smeared, and 132 of
its 551 frames were motion-blurred (under 0.7× the sharpness of their neighbours). Alpha.2 saves a
full-resolution 4032×3024 photo per frame instead, only while the phone is steady. In the first alpha.2
recording, 15 of 474 photos fell under that sharpness mark.

### How does the app know what it is looking at?

It does not. App 0.1.0-alpha.8 never recognises a bike or a part while it records. No file in `apps/ios` imports
Vision or Core ML (checked with `grep`), and its ARKit session asks only for world tracking and LiDAR depth
(`apps/ios/BikeCapture/Capture/RecordingSession.swift:78-80`). The app reads three things:

- **Where the phone is and how it is turned.** ARKit's camera pose, on every frame (`RecordingSession.swift:258`).
  From the same pose it reads whether the phone is held upright, lens-down, in landscape or flat
  (`PhoneRoll.swift:12-24`). From the poses of the saved photos it counts the loops you walk in each pass
  (`LoopCounter.swift`).
- **Whether tracking is healthy.** ARKit's tracking state, on every frame (`RecordingSession.swift:248`, `:508-518`).
- **How far away the middle of the picture is.** The median of the LiDAR depth values with medium or high
  confidence in the centre of the picture, the middle quarter of its width and of its height
  (`RecordingFrameWriter.swift:108-123`). The app reads it from each pass photo it saves and while a close-up photo
  is due (`RecordingSession.swift:281`, `:351`).

Everything you see, hear and feel follows from those:

| What happens | What the app measured |
|---|---|
| A pass photo is saved | Tracking is normal, depth is ready, 0.5 s have passed, the phone has moved 4 cm or turned 3° since the last photo, and it is steady, under 0.1 m/s and 0.1 rad/s (`FrameSelection.swift:8-24`, `RecordingSession.swift:263-271`, `:297`) |
| The ring fills and a close-up photo is saved | The same 0.5 s and 4 cm or 3°, then 0.6 s within 6 cm and 3.4° of where the hold began, with the centre distance from 0.4 to 0.7 m. No depth reading counts as in range (`CaptureGuide.swift:192-230`, `RecordingSession.swift:268-296`) |
| A photo is saved though you did not move, in a pass or a close-up | The phone has stayed within 20 cm and 11.5° of one place for 2 s with no photo, and it is steady. The 4 cm, the distance band and the ring do not count then. At most 3 in one place (`CaptureGuide.swift:232-264`, `RecordingSession.swift:272-273`) |
| The tap and the tick | One photo was saved (`RecordingSession.swift:334-335`) |
| "Move back" or "Move closer" in a pass | The centre distance of the photo just saved is under 0.4 m or over 3.8 m (`RecordingSession.swift:498-502`) |
| "Too close for focus, step back" or "Move closer, about 2 feet (60 cm)" in a close-up | The centre distance is under 0.4 m or over 0.7 m (`RecordingSession.swift:281-291`) |
| "Keep the bike in view" | The pass photo just saved had fewer than 5 usable depth values in its centre (`RecordingFrameWriter.swift:121`, `RecordingSession.swift:503`). The app did not look for a bike |
| "Stop for a photo" | A pass photo is due, the phone is moving and no photo has been saved for over 2 s (`RecordingSession.swift:297-303`) |
| "Take a step" | A pass photo was just saved by the 2 s rule, so the phone has been in one place (`RecordingSession.swift:346-349`) |
| "Photo 2 of 5 · small step to the right" in a close-up, and the voice "Small step to the right." | The number of photos saved in this part so far (`CaptureGuide.swift:116-124`, `RecordingSession.swift:340-343`). The app does not measure which way you stepped |
| "Turn the phone to portrait" | The camera pose has read as landscape for 1 s during a pass or a close-up (`PhoneRoll.swift:12-24`, `RecordingSession.swift:413-422`, `CaptureScreen.swift:51-52`). Photos keep saving |
| The hint goes from "Loop 1 of 3" to "Loop 2 of 3" and the voice says "Loop two. A step closer." | The poses of the saved photos show that a full circle closed. The direction the phone faces turned 360° one way while the phone walked at least 1.5 m sideways around what it faces (`LoopCounter.swift:50-55`, `RecordingSession.swift:425-430`, `CaptureScreen.swift:307`). The app does not know where the bike is |
| "Tracking lost" by voice, "Saving paused. Moving too fast" on screen | ARKit's tracking state left normal (`RecordingSession.swift:492`, `:508-518`, `CaptureScreen.swift:47-48`) |

The part names (rear derailleur, crankset, front hub and so on) come from the order of the checklist. Each photo
gets the id of the step that is current when it is saved (`CaptureGuide.swift:47-59`, `RecordingSession.swift:263`,
`:323-324`). If you point at the wrong part, the app does not notice. It does not know where you stand either, so
the place to start and the direction of the steps in a close-up are advice. A part ticks itself after 5 photos, and
**Next part** ticks it from 3 (`CaptureGuide.swift:68-70`, `:142-158`).

Holding the phone lens-down is fine, and its photos are saved like any other. On an iPhone the app then turns its
text and buttons by 180° so they stay readable (`RecordingSession.swift:416-417`, `CaptureScreen.swift:61-63`).
That turn has unit tests for the pose rule and has not been seen on a phone yet
([What alpha.7 changed](RECORDING-WORKFLOW.md#what-alpha7-changed)).

The loops of each pass are counted without any idea of where the bike is. From alpha.8 a loop is a full circle. It
ends when the direction the phone faces has turned 360° one way and the phone has walked 1.5 m sideways around what
it faces, so looking back or turning on the spot counts nothing (`LoopCounter.swift`). The count is checked by 7
unit tests on made-up walks and on the owner's alpha.7 recording of 2026-12-16, which was walked in full circles.
There it counts 3, 4, 3 and 3 loops in the four passes. Nobody has tried alpha.8's count on a phone
([Loops are full circles](RECORDING-WORKFLOW.md#loops-are-full-circles)).

### Does it only work for this bike?

No. Nothing in the app is specific to one bike, because it measures the phone and distances and never the bike
([the answer above](#how-does-the-app-know-what-it-is-looking-at)). Its checklist does assume a rear derailleur, a
cassette and disc brakes (`apps/ios/BikeCapture/Capture/CaptureGuide.swift:47-59`), and **Next part** moves past a part
the bike does not have (`CaptureGuide.swift:142-147`). Further down [the pipeline](PIPELINE.md), three things depend
on the bike:

- **The bike box.** The rebuild keeps a box 2.1 m long, 0.8 m wide and 1.35 m tall, sized for a bike up to about
  1.9 m long and 0.7 m wide at the bars (`tools/reconstruct/box.mjs:7-8`). A tandem, a cargo bike or bars wider
  than 0.8 m are expected to be cut off (not tested). They need a box of their own, passed as `--obb=<box>`
  (`tools/reconstruct/cli.mjs:25-26`).
- **Hand work for each recording.** A person or a one-off script writes `crop.json`, which holds the bike frame,
  the stand boxes and each wheel's hub and rim for the spokes. The photo texture also runs from one-off scripts
  outside the repo ([stage 3](PIPELINE.md#stage-3-web-model) and
  [stage 4](PIPELINE.md#stage-4-surface-from-the-photos), "Limits today").
- **Quality on another bike is unproven.** Only the Bombtrack Hook has been through the pipeline. Every recorded
  bike in `apps/web/public/scenes/index.json` is a Hook. Apple's Object Capture guidance says to avoid thin and
  reflective objects ([Capture quality, sources](CAPTURE-QUALITY.md#sources)), so a glossy black or chrome bike is
  expected to come out worse. That is expected, not measured.

### What is in a capture bundle?

A `*.bikecapture.zip` in the `bike-capture/1` format: the photos, each photo's camera pose, LiDAR depth and
its confidence per photo, smaller JPEG copies for the browser, the checklist and a manifest. The first alpha.2
bundle is 2.8 GB: 2.1 GB of photos, 0.5 GB of browser copies and 111 MB of depth. The format is in
[Architecture](ARCHITECTURE.md#bike-capture1-ios-export-zip-or-toolsreconstruct-package).

### How should I set up the bike?

Shade or an overcast day, the bike at least 1 m from walls, the front wheel straight and the bike still. In
the first recording, glossy paint and black parts under direct sun changed brightness up to 3.9× between views,
and the rear tyre touched a wall and lost its last few centimetres in the rebuild
([Capture quality](CAPTURE-QUALITY.md#causes-ranked)).

### Why not let Apple's Object Capture take the photos?

The first app did. On a real device Object Capture shot only when it decided to, and stopped once it judged an
area covered, so captures were unreliable. Since alpha.0 the app records the way Wes Bos' app does. One ARKit
session saves posed frames with depth for the whole walk, and nothing is rebuilt on the phone
([Architecture](ARCHITECTURE.md#why-object-capture-instead-of-wes-bos-room-pipeline)).

## From photos to a 3D model

### How do photos become a 3D model?

On a Mac, `bun run rebuild -- <bundle>.bikecapture.zip -o <out>.bikecapture.zip` feeds the photos, their
LiDAR depth and gravity to Apple's RealityKit photogrammetry (`PhotogrammetrySession`). For the alpha.2
recording it ran at `raw` detail and took 21 minutes on an M4 Pro. The result is a 1.23M-triangle mesh with
1.8 mm median edges. The rebuild also writes a report with triangle counts, size in metres and coverage
([Reconstruction](RECONSTRUCTION.md#one-command-rebuild)).

### What is the bike box?

A box around the bike that the rebuild works out from the camera poses and depth. Without it, the first full
run rebuilt the whole yard, 4.9 × 2.6 × 5.0 m. With it, RealityKit spends its triangles and texture on the bike
alone. In a garage it now ignores shelves and bikes hung on the wall. It used to take them for walls and cut
both tyres
([Reconstruction](RECONSTRUCTION.md#recordings-dense-mesh-bike-box-high-confidence-depth)).

### Why record LiDAR depth?

It gives the model its real size. Without depth, the alpha.0 model came out 1.52× off. The rebuild uses only
high-confidence depth. At the fork, 81% of the depth pixels were wrong and added drips to the rotor
([Capture quality](CAPTURE-QUALITY.md#causes-ranked)).

### What does the web-model step do?

`tools/reconstruct/web-model.mjs` drives Blender to turn the dense rebuild into a model a phone can load:

1. Crop to the bike and stand it upright. `remove` boxes cut a stand or floor rack, and an optional ground
   cleanup takes uneven lawn away.
2. Simplify to 150k triangles.
3. Bake a bike-only 4096² color map and 2048² normal and ambient-occlusion maps from the dense mesh, so the
   surface detail survives the simplification.
4. Add the spokes.
5. Compress: KTX2 textures and Meshopt geometry.

The result is about 8 MB to download and 18.7 MB of texture memory on a phone. It takes about 100 s on an M4
Pro ([Reconstruction](RECONSTRUCTION.md#web-model)).

### Where do the spokes come from?

They are added. Spokes are 2 mm wires, and Apple's photogrammetry drops them in every setting, so the rebuild
leaves hollow wheels with broken stubs. For each wheel, `crop.json` gives the hub, the wheel's axis and the rim
radius. The web step clears the stubs and draws 32 spokes in a 3-cross lacing as a separate mesh named
`spokes (added)`, so added geometry is never mistaken for captured geometry
([Added spokes](RECONSTRUCTION.md#added-spokes)).

### Is any of this still done by hand?

Yes. The bike's upright frame in `crop.json` and the wheel fit for the spokes came from one-off scripts for
each version. "Fit wheels automatically" and "Bike frame for the web step from the rebuild" are open
[roadmap](../ROADMAP.md#milestone-5-backend--multi-bike-catalog) items.

## The web viewer

### What can I do in the viewer?

- **View**: orbit, zoom toward the pointer, tap an area to fly to it, switch the background between clear,
  chroma green, studio and dark.
- **Edit**: tap the bike to pin a comment, save the current camera as an area, fill in the spec sheet, stand a
  scan upright or crop it, undo and redo.
- **Present**: step through the areas one at a time, as you would with a customer.

**Snapshot** saves a PNG or a 360° turntable video. [How to test](TESTING-GUIDE.md) has a walkthrough.

### What are areas and comments?

An area is a saved camera view, such as Drivetrain or Cockpit. A comment is a pin on the model's surface with a
title, a body, a kind (feature, spec, upgrade or note) and an optional price. Both are stored in the model's own
frame, so turning or rescaling the model keeps every comment on its part. The scene format is `bike-scene/1`
([Architecture](ARCHITECTURE.md#bike-scene1-viewer-json-bikejson)).

### How does a customer see a bike?

Through a read-only link such as `/app/?scene=scenes/demo/scene.bike.json&view=present`. It shows the bike, the
spec sheet and the Present cards, with no editing. `&area=hs-fork` opens on one area and `&kiosk=1` plays the
areas on a loop. A shop can put the same view on its own site with an iframe or the `<bike-viewer>` element
([README](../README.md)).

### Can I open my own capture without publishing it?

Yes. Drag the `*.bikecapture.zip` onto the viewer or use **Open…**. The browser unzips it in memory and keeps
a copy in its own storage, so a reload reopens it. Nothing is uploaded. When a bundle has photos and camera poses,
each area also shows a strip of the capture photos that look at that part most directly.

### Does it run well on a phone?

It is built for that. The viewer draws a frame only when something moves, compresses textures for the phone's
GPU and picks points on the model in a worker. The goal is the first view in under 3 s on iPhone Safari over 4G
for a 20 MB model ([Goals](GOALS.md)). So far it has been measured only in headless Chromium with a CPU renderer,
not on a real iPhone ([Performance](PERFORMANCE.md#known-gaps)).

## Versions and quality

### Why did the first model look like melted wax?

Measurements on the first recording found the source frames sharp and put the blame on the rebuild
([Capture quality](CAPTURE-QUALITY.md#short-answer)):

- At `full` detail the bike got about 80k triangles with 6.5 mm edges. The shape was melted before any texture.
  A `raw` rebuild gave 471k triangles with 3.0 mm edges.
- The web model used a 2048² texture in which the bike filled 40%. Close views kept about half of the
  captured detail.
- Glossy paint and black parts under direct sun changed brightness from view to view.

Later recordings added a fourth cause: blurred and smeared video frames (see "Why does the app make me hold
still?").

### What fixed what?

| Problem | Fix | First in |
|---|---|---|
| Too few triangles | `raw` or dense `custom` rebuild, then a baked normal map on 150k triangles | v0 republished (#51) |
| Soft web texture | bike-only 4096² atlas in KTX2: close views keep 0.96 of the dense rebuild's detail, up from 0.54 | v0 republished (#51) |
| Yard and walls in the model | automatic bike box, ground cleanup, `remove` boxes | #51, #53 |
| Holes underneath and behind | low and rear passes in the app. From alpha.8 every pass is full circles, which see the rear in each loop, and the rear pass is gone | v1 (alpha.1) |
| Blurred frames | dropped before the rebuild; then one steady photo per frame | v1.1, then v2 (alpha.2) |
| No spokes | spokes added as geometry | v1.1 |

### What are v0, v1, v1.1, v2, v2.1 to v2.5, v3, v3.1, v4 and v4.1?

One Bike picker entry per recording, so each can be compared with the last:

| Picker entry | Recording | Rebuild | Download | What it added |
|---|---|---|---|---|
| v0 (alpha.0) | 309 4K frames, in a yard | `raw`, crop by hand | 8.3 MB | the first real bike |
| v1 (alpha.1) | 551 4K video frames, in a garage | `custom` 250k in the bike box | 7.4 MB | crisper shape, the whole rear tyre and both pedals |
| v1.1 (alpha.1 rebuilt) | the same, 132 blurred frames dropped | `raw` | 7.8 MB | texture 1.09× v1, shape 1.14×, spokes |
| v2 (alpha.2) | 474 full-resolution photos | `raw`, 1.23M triangles | 8.1 MB | crank lettering, chainring and cassette teeth, rotor cutouts (drivetrain texture 1.32× v1.1) |
| v2.1 (alpha.2 4K texture) | the same | v2's mesh, colour projected from the photos | 8.4 MB | rim decals, crank lettering and mud at the texel limit (close-view texture 2.07× v2) |
| v2.2 (alpha.2 + AI) | the same | v2.1 plus Marigold-IID, run on the Mac | 8.6 MB | the garage's lighting taken out, glossy paint and matte tyres (2.38× v2) |
| v2.3 (photo-matched) | the same | v2.2 checked against the photos in the viewer | 8.6 MB | no wax: black tyres and fork, the photos' brightness, matte rubber (2.75× v2) |
| v2.4 (cut-out photos) | the same | v2.3 with the bike cut out of every photo | 8.7 MB | no background in the texture: the white patches in the chainring and derailleur are gone |
| v2.5 (re-aligned photos) | the same | v2.4 with 50 close-up cameras placed again and the photos' focal length corrected | 8.7 MB | bar tape wraps, stem cap and front tyre tread crisper; the drivetrain is unchanged |
| v3 (alpha.5 test recording) | a 7.5 minute test with app alpha.5, 212 photos | rebuilt after correcting a tracking jump, cropped around the rear tyre, painted without de-lighting | 8.5 MB | chainring teeth, a whole pedal, a derailleur cage and dark steel drivetrain parts; the cassette is still a lump and the cockpit is softer than v2.5 |
| v3.1 (alpha.5 test 8K texture) | the same test recording | v3 with 300,768 triangles and an 8192² colour texture, a 0.26 mm texel where v3 has 0.54 mm | 16.9 MB | the print on the crank and the derailleur is readable and the chain shows single links; the shape is v3's. Not checked on a phone |
| v4 (alpha.7 recording) | 721 photos with app 0.1.0-alpha.7, bars straight, rear wheel in the floor rack | 589 of the photos, because RealityKit placed 130 upside down on the other side of the bike; v3.1's settings, 300,767 triangles and an 8192² colour texture | 15.3 MB | the first whole cockpit with straight bars; readable print on the frame, the rims and the crank; a derailleur with both pulleys. The cassette is still a lump. Not checked on a phone |
| v4.1 (alpha.7 recording, repaired) | the same recording | v4 repaired stage by stage: the rear from a second rebuild of 181 photos, the tyre undersides the floor hid rebuilt from each tyre's clean arc, the ribbons by the front rotor gone, and a colour fix that keeps the seat stay's blue off the tyre | 17.2 MB | round tyres from below, no ribbons under the front caliper, no frame blue on the rear tyre, a lighter head tube logo. The cassette is still a lump: a built one with 10 plates looked worse from normal distance. The seat stay lump, the front hub blob and the flat cables are still there. Not checked on a phone |

Each version keeps its own folder under `apps/web/public/scenes/`, and no version replaces another.

### Why do the docs also say v2, v4, v5 and v6?

Those number the web models, not the recordings. [Capture quality](CAPTURE-QUALITY.md) counts every web model
it built. Web v1 was the first 1.9 MB upload, web v2 is picker v0, web v3 was measured and not published, web
v4 is picker v1, web v5 is picker v1.1, web v6 is picker v2 and web v7 is picker v2.1 and v2.2, web v8 is picker v2.3, web v9 is picker v2.4, web v10 is picker v2.5, web v11 is picker v3 and v3.1, web v12 is picker v4 and web v13 is picker v4.1. Older CHANGELOG lines use the web numbers.

### What still looks wrong?

On v2, the rear derailleur and the fork blades are soft, and the tyre bottoms are rough where they met the floor
and the stand. The rebuild has no roughness map, so the whole bike shares one roughness value (0.6), the same
sheen on paint, rubber and metal. The bars were turned about 48° during the recording, so the Cockpit area
looks at them from the front-left ([Capture quality](CAPTURE-QUALITY.md#web-model-v6-the-alpha2-recording-published)).

### What fixed the wax look on v2?

Three picker entries on v2's mesh (#62).
- **v2.1** takes its colour straight from the 4K photos: each texel uses its best views, and spokes or the stand
  in front drop out.
- **v2.2** also runs Marigold-IID, a diffusion model, locally on the Mac. Its albedo guides the removal of the
  garage's lighting, and its roughness joins the highlights seen across the photos in a roughness map. The paint
  ends up glossy and the tyres matte.
- **v2.3** fixes what still looked like wax on v2.2. Rendered in the viewer from the photos' own poses, v2.2
  was 26% brighter than the photos, and the viewer's studio light turned the tyres and fork milky grey. v2.3
  drops the highlights baked into the colour, keeps the floor off the tyre edges and is matte by default.
  It now matches the photos' brightness ([Capture quality](CAPTURE-QUALITY.md#web-model-v8-matched-to-the-photos-in-the-viewer-published)).

Marigold's metal predictions weren't used, because they called the garage wall metal. Splats are a later option
for spokes and gloss
([Capture quality](CAPTURE-QUALITY.md#representation-the-only-route-to-real-spokes-and-gloss)).

## Privacy

### What stays on the Mac?

The recording bundle, its photos and depth, and every comparison image. They show the owner's home and
garage, so they live in a folder on the Mac outside the repo and are never committed or published. The quality
docs carry numbers only. Marigold-IID runs on the Mac too, so the photos it reads don't leave it.

### What gets published?

For each bike version: the cropped `.glb` model, its `scene.bike.json` (areas, comments, spec sheet) and its
entry in the Bike picker. The model's texture comes from the photos, but the web step bakes only the bike's own
surface into it and crops away everything around it. The repo allows generated fixtures only, never customer
captures, photos or secrets ([AGENTS.md](../AGENTS.md#conventions)).

### Does the viewer upload anything?

No. A bundle dropped on the viewer is unzipped and stored in that browser only. Sharing a local capture means
exporting a share package and publishing it to a host on purpose (`tools/publish-scene.mjs`).

## How the agents build it

### Who writes the code?

AI agents in Claude Code and Codex, one role per task. The owner reviews and merges.

| Role | Owns | Runs on |
|---|---|---|
| architect | splits roadmap items into tasks, opens PRs | the Claude main session |
| web-engineer, quality-engineer | viewer UI, tests | Claude subagents |
| viewer-engineer, ios-engineer, security-engineer, junior-engineer | three.js and tools, the iOS app, audits, small fully specified edits | Codex workers through Orca |
| docs-engineer, scout, runner | docs, lookups, running commands | cheaper Claude models |
| reviewer | a read-only review of a finished diff | the other family from the author |

The full table is in [AGENTS.md](../AGENTS.md#agents-who-does-what). When Orca isn't reachable, a Claude
subagent plays the Codex role.

### Why two model families?

So code is never reviewed by the family that wrote it. Claude reviews Codex diffs and Codex reviews Claude
diffs, and a Codex security engineer audits the code that reads untrusted files.

### What is a stacked PR?

Each PR builds on the one below it: `develop ← PR1 ← PR2 ← PR3`. Agents keep working while PRs wait for
review, and they never merge. The owner merges from the bottom up, and GitHub retargets the next PR when a
merged branch is deleted ([AGENTS.md](../AGENTS.md#branching-stacked-prs-humans-merge)).

### What does CI check?

On every PR: TypeScript, unit tests with coverage thresholds that only go up, the production build, the
Playwright suite at desktop and iPhone sizes in two shards, merged unit and end-to-end coverage, and the docs
site build. PRs that touch `apps/ios` also compile the app unsigned on a macOS runner, which is the only Swift
compiler a Linux agent has ([Testing](TESTING.md)).

### How do I try a PR before merging it?

Open its preview at `/bike-3d-brew/pr/<n>/`. Every PR gets a comment with the Docs and Viewer links, and the
preview goes away when the PR closes. The main site republishes whenever the top of the stack is pushed.

### How does an agent session pick its work?

It fetches, fixes any red or conflicting PR in the stack first, then takes the first open item in
[ROADMAP.md](../ROADMAP.md) that no PR covers. It claims it with a draft PR, builds it with tests, runs the
checks, updates the docs and marks the PR ready
([AGENTS.md](../AGENTS.md#autonomous-session-protocol)).

## What's next

### What is being built right now?

- *In review:* the segmented recording, following the
  [recording workflow](RECORDING-WORKFLOW.md#proposed-flow) proposal.
  - PR #59 (app alpha.3) tags every frame with its checklist segment and every tick with a time, so the rebuild
    and the viewer can find the close-ups.
  - PR #60 (alpha.4) walks the recording one segment at a time, with guided, timed close-ups part by part.
  - PR #63 (alpha.5) adds the corner guide, a small looping drawing of each move.
  - PR #68 (alpha.6) names the close-ups by wheel (front hub, rear hub, front brake, rear brake) and ties the hold to the tap.
  - PR #70 (alpha.7) asks for portrait when the phone is held in landscape, turns the screen's text and buttons
    when the phone is held lens-down, and counts the loops of passes 1 to 4.
  - PR #71 (alpha.8) runs the passes from the top down in full circles, drops the rear pass, takes a photo when the
    phone has stayed in one place for 2 s, adds a tick sound to the tap, tells you where to stand and which way to
    step in each close-up, and takes the cockpit twice.
- *In review:* v2.1, v2.2 and v2.3 (PR #62): texture from the 4K photos, Marigold-IID materials, and the
  photo-matched look.

### What comes after that?

From the [roadmap](../ROADMAP.md):

- Fitting the wheels automatically, and rebuilding bundles over 2 GB (the alpha.2 bundle's final zip fails).
- A splat experiment for spokes and gloss.
- Hosting and storage for shops, then a catalog page, following the phases in
  [Product views](PRODUCT-VIEWS.md#8-phases).
