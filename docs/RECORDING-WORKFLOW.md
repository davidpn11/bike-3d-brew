# Recording workflow: segmented passes, guided close-ups, a corner guide

A proposal for the iPhone app's recording screen, from the owner's first recording with app 0.1.0-alpha.2.
App versions 0.1.0-alpha.3 to alpha.8 built it, with the differences listed under [What alpha.4 built](#what-alpha4-built),
[What alpha.5 built](#what-alpha5-built), [What alpha.6 changed](#what-alpha6-changed),
[What alpha.7 changed](#what-alpha7-changed) and [What alpha.8 changed](#what-alpha8-changed), and the
[roadmap](../ROADMAP.md#milestone-4-ios-app-depth) has the items still open. The app as it is today is in
[What alpha.8 changed](#what-alpha8-changed) and in
[Recording the whole bike up close](#recording-the-whole-bike-up-close-app-010-alpha8). The proposal below is kept as
it was written, with a note wherever a later version changed it.
The app's current screens, components, tokens, voice and haptics are drawn in the
[app design spec](https://claude.ai/artifact/8Mh4owkPYzeaRqSB87x2MX) (a private Claude design canvas, open to the owner), with the proposed corner guide.

## Short version

- **Keep:** the voice cues, the checklist, step, pause, wait for the tap.
- **Split the recording into segments** the app walks through one at a time: setup, five passes, then
  guided close-ups part by part, then a review. Each segment starts by showing how it's done.
- **A corner guide:** a small looping drawing of the current move, top left. It expands for 4 s when a
  segment starts, then shrinks into the corner. The low pass shows the phone upright at knee height,
  tilted, never turned over. (Alpha.7 allows lens-down there, [What alpha.7 changed](#what-alpha7-changed).)
- **Close-ups become guided and timed:** one part at a time, 0.4–0.7 m away, 5 photos, each taken
  automatically once the phone has held still for 0.6 s (a ring fills while you hold).
  The app moves on by itself after the fifth photo.
- **Every frame says which segment it belongs to**, and every tick gets a time, so the rebuild and the
  viewer can find the close-ups.

From alpha.8 the recording has four passes and eleven close-ups. The passes run from the high one down to the low
one and are walked in full circles, the rear pass is gone, each close-up says where to stand and which way to step,
and a phone that stays in one place for 2 s gets a photo anyway ([What alpha.8 changed](#what-alpha8-changed)).

## Today's flow (0.1.0-alpha.2)

Library → **+** → name the bike → **Start recording** → passes and close-ups in any order, ticked by hand →
**Finish** → bike detail → **Export capture bundle**.

| Step | On screen | Voice | Haptic |
|---|---|---|---|
| Ready | Camera, *Cancel*, speaker, *Checklist 0/9*. Hint "Fit the whole bike in view. Start beside the rear wheel." *Start recording* | none | none |
| Start | Frame counter and timer (tap: diagnostics). Hint: the current pass's text. *✓ Pass 1 · hub height done*, *Close-up*, *Finish* | "Recording started." then "First pass, hub height. Walk slowly around the front." | none |
| 1 s in | Exposure and white balance lock, shutter at most 1/125 s | none | none |
| Each frame | Count goes up. At most 2 per second, only after moving ≥ 4 cm or 3°, only while the phone is steady (under 0.1 m/s and about 6°/s) | none | one light tap |
| Moving when a frame is due, none saved for 2 s | "Hold still for each photo" | same | none |
| After a frame | "Move back" under 0.4 m, "Move closer" over 3.8 m, "Keep the bike in view" when the LiDAR centre has no reliable depth | same | none |
| Tracking lost / back | "Saving paused. <reason>" | "Tracking lost. Hold still." / "Tracking back." | none |
| Tick a pass | Checkbox, frames per pass | "Pass done." then the next pass | none |
| Tick a close-up | Checkbox only (not logged) | none | none |
| *Close-up* tap | Saves even while moving. Under 0.4 m: "Too close for focus, step back" and nothing saved, unless tapped again within 5 s | "Close-up saved." / "Too close for focus. Step back." | one light tap |
| All passes ticked | "All passes done. Do the close-ups, or tap Finish." | "All passes done. Do the close-ups, or finish." | none |
| Finish | Under 20 frames: an alert. Then "Saving recording…" | "Recording stopped." | none |

Voice rules: a clip never repeats within 6 s, and never interrupts one of equal or higher priority
(stop > tracking lost and low storage > start and tracking back > step clips > feedback).

### What went wrong in the owner's alpha.2 recording

The recording: 474 photos (4032 × 3024) in 9 min 51 s, every one saved with normal tracking (nothing saves while it's limited). Only 15 frames score under 0.7×
their neighbours' sharpness (alpha.1: 132 of 551), so the steadiness gate works. The segments, read back from
camera height and direction (photos stay in the owner's `~/Downloads/bombtrack-build/alpha2/`):

| Frames | Segment | Time | Distance (LiDAR centre) | Notes |
|---|---|---|---|---|
| 1–216 | passes 1 and 2 | 0–205 s | 0.72–3.9 m, median 1.43 | |
| 217–300 | pass 3, high | 205–297 s | 1.23–1.73 m | |
| 301–348 | pass 4, low | 300–376 s | 0.28–3.7 m, median 0.92 | 48 frames in 76 s, two gaps of 9 and 14 s; phone upside down |
| 349–372 | pass 5, rear | 377–430 s | 0.81–2.05 m | |
| 373–474 | close-ups | 434–591 s | 0.18–3.1 m, median 0.84 | 19 frames under 0.4 m |

`record.json` has `pass: 6` for all four close-ups: they were all ticked after the rear pass, and nothing says
which of the 102 close-up frames shows which part. The close-up photos are sharp (the crank lettering reads), and the
19 under 0.4 m don't score worse than their neighbours (median 1.04×): holding still near a part works. What's
missing is guidance and labels, not image quality.

- **The low pass was unclear.** "Crouch, look up at the underside" made the owner turn the phone upside down to
  aim up. The app is portrait-only, so the screen and buttons were upside down too. The data survives (poses carry
  the orientation) but the move is awkward and the screen unreadable. Apple's sample says it plainly:
  *"Move down to be level with the base of your object and capture again."*
- **The step clips contradict the rhythm.** Every pass clip says "Walk slowly around the front", while alpha.2
  only saves when you stop. Nothing on screen explains step, pause, wait for the tap.
- **The close-up button went unused.** The owner held the phone still near each part, let the automatic frames
  fire (one tap each), then ticked the part. That works, but the bundle can't tell: frames carry no segment,
  ticks carry no time, and close-up ticks aren't even logged.
- **Walk cues fire during close-ups, and the focus check doesn't.** Moving between parts triggers "Hold still for
  each photo". The "Too close for focus" check only runs on the shutter, so automatic frames under 0.4 m are saved
  anyway, followed at most by a generic "Move back". "Keep the bike in view" fires when glossy black parts give no
  confident depth.
  The owner also heard "Tracking lost. Hold still." near parts: a camera that sees one tube has few features to
  track, and holding still doesn't help there; stepping back does.
- **"Slow down" can't fire on automatic frames.** A frame is only saved when the phone is steady, so the
  "moving fast" check after it is always false. It only runs after shutter close-ups.
- **The checklist covers the camera.** It is a 420 pt panel, and ticking a close-up means opening it.

## Proposed flow

A fixed order of segments. The app always knows which segment it's in and shows one thing to do.
The checklist stays as the overview and the manual override (tick, untick, skip).

| # | Segment | Ends when | Length (alpha.2) |
|---|---|---|---|
| 0 | **Setup**: light, ≥ 1 m from walls, front wheel straight, bike still; how saving works | *Start recording* | |
| 1 | **Pass 1 · hub height**, phone level | *✓ Pass done* | ~100 s |
| 2 | **Pass 2 · saddle height**, phone level | *✓ Pass done* | ~100 s |
| 3 | **Pass 3 · high**, phone above the head, tilted down | *✓ Pass done* | 92 s |
| 4 | **Pass 4 · low**, phone at knee height, upright, tilted up | *✓ Pass done* | 76 s |
| 5 | **Pass 5 · rear**, behind the bike if the stand allows | *✓ Pass done* or *Skip* | 53 s |
| 6–11 | **Close-ups**, one part each (below) | 5th photo, *Next part* or *Skip* | 157 s for all; aim for 20–30 s a part |
| 12 | **Review**: frames per pass, photos per part, gaps in orange | *Finish*, or go back to a gap | |

From alpha.8 the segments are setup, four passes, eleven close-ups and the review. Pass 1 is the high pass, pass 2
saddle height, pass 3 hub height and pass 4 the low pass. There is no rear pass and no *Skip* button
([The passes run from the top down](#the-passes-run-from-the-top-down), [Loops are full circles](#loops-are-full-circles)).

Every segment starts with a **4 s intro**: the corner guide expands, the step clip plays, and saving waits
until the guide shrinks (tap to start sooner). Apple's sample does the same between scan passes: a short
clip with one line of text, then capture resumes after 4 s. The pause also gives each segment a clean first
frame, which the metadata below relies on.

### Passes

Same horseshoe as today: start beside the rear wheel, step around the front, finish beside the rear wheel on the
other side. New copy, shorter and about the rhythm:

| Pass | Voice and hint (proposed) |
|---|---|
| Intro, once | "Take a step, stop, and wait for the tap. Then the next step." |
| 1 · hub | "Pass one. Phone at hub height, level." |
| 2 · saddle | "Pass two. Phone at saddle height, level." |
| 3 · high | "Pass three. Hold the phone above your head and tilt it down." |
| 4 · low | "Pass four. Crouch, phone at knee height. Keep it upright and tilt the top toward you." |
| 5 · rear | "Last pass. Behind the bike, if the stand allows." |

In alpha.7 pass 1 said "Pass one. Phone at hub height, level. Three loops, each a step closer." and pass 4 said
"Pass four. Crouch, phone at knee height, tilted up. Flipping it lens down is fine. Three loops again." Passes 2
and 3 kept their lines and ended with "Three loops again." too ([What alpha.7 changed](#what-alpha7-changed)).

From alpha.8 the horseshoe is gone. Every pass is walked in full circles around the bike, and the high pass comes
first. The lines as they are now are in [The passes run from the top down](#the-passes-run-from-the-top-down)
(`tools/ios/voice-phrases.tsv:3-6`).

### Guided close-ups

The close-ups the rebuild needs most are the parts that drip or blur today: the front rotor and caliper, the fork,
the dark glossy crankset and cassette ([CAPTURE-QUALITY](CAPTURE-QUALITY.md#causes-ranked)). Ordered so the walk
stays short, starting on the drive side where the passes end:

| # | id | Part | Where | Photos |
|---|---|---|---|---|
| 1 | `derailleur` | Rear derailleur and cassette | drive side, phone at hub height | 5 |
| 2 | `crankset` *(new)* | Crankset and chainring | drive side | 5 |
| 3 | `cockpit` | Bars, stem, levers | above the bars, looking down | 5 |
| 4 | `fork-crown` | Fork crown and head tube | in front, then each side | 5 |
| 5 | `front-brake` *(new)* | Front rotor and caliper | brake side (usually non-drive) | 5 |
| 6 | `dropouts` | Front and rear axles | each side, low | 5 |

From alpha.6 the list has eight parts: `dropouts` is split into `front-hub` and `rear-hub`, and `rear-brake` is new
([What alpha.6 changed](#what-alpha6-changed)). From alpha.8 it has eleven, in a new order. `cockpit` is split into
`cockpit-top` and `cockpit-front`, `head-tube` and `cassette` are new, and every part has a place to start, a
distance and a direction
([Close-ups say where to stand and which way to step](#close-ups-say-where-to-stand-and-which-way-to-step)).

**Distance 0.4–0.7 m** (LiDAR median at the image centre). The 0.4 m floor comes from alpha.0's video frames (the
soft ones were cockpit close-ups at 0.2–0.35 m); alpha.2's photos under 0.4 m look sharp, so the floor may come down
after a check on those frames (decision 4). Over 0.7 m it's another pass frame. At this distance
the rest of the bike stays in view, which keeps tracking; Scaniverse's advice is the same: *"Avoid capturing only
tight close-ups without wider references."*

**Five photos in a plus:** the part centred, then the phone about 10 cm left, right, up and down, the part
kept centred (about 11° apart at 0.5 m). The existing rule (≥ 4 cm or 3° from the last photo) stops repeats.
From alpha.8 the guide asks for five photos on an arc around the part, a small step apart, and not in a plus.

**Timed by holding still, not by a countdown:** a ring around a centre reticle fills while the phone is steady
(today's thresholds). After **0.6 s** steady the photo is taken, with the usual tap. Moving empties the ring.
Under 0.4 m the ring doesn't start and the hint says "Too close for focus"; it no longer needs a second tap to override.
From alpha.8 a phone that stays in one place for 2 s gets its photo even when the ring has not started
([A still phone always gets a photo](#a-still-phone-always-gets-a-photo)).

**How the app knows a close-up is done:** the part has 5 photos tagged with its segment, each steady and between
0.4 and 0.7 m. Then the part ticks itself, a success haptic plays, the voice says "Done. Next, the cockpit.", and
the next part's intro starts. *Next part* ends early (the part stays unticked if it has fewer than 3 photos),
*Skip* moves on without ticking it.

**What the app shows:** the corner guide (the part highlighted on a bike outline, the plus pattern), the
reticle and ring in the centre, and the hint "Close-up 2 of 6 · Crankset · 3 of 5". Buttons: *Next part* and
*Finish*. The separate *Close-up* shutter goes (decision 2). From alpha.8 the hint has two lines, such as
*Close-up 2 of 11 · Crankset* and under it *Photo 3 of 5 · small step to the right*.

### Review

A sheet over the camera: each pass with its frame count, each part with its photo count, anything missing in
orange with a *Go back* button. *Finish* saves as today (the under-20-frames alert stays).

## Cue matrix

✓ plays · – off · → changed. "Walk" is a pass after its intro; "Hold" is a close-up after its intro.

| Cue | Setup | Pass intro | Walk | Close-up intro | Hold | Review | Change |
|---|---|---|---|---|---|---|---|
| `start` "Recording started." | – | ✓ first | – | – | – | – | |
| Step clip (pass or part) | – | ✓ | – | ✓ | – | – | → new copy, a clip per part |
| `passDone` "Pass done." | – | – | ✓ on tick | – | – | – | |
| "Done. Next, …" *(new)* | – | – | – | – | ✓ 5th photo | – | replaces `closeUpSaved` |
| `allPassesDone` | – | – | – | ✓ first part | – | – | → "Passes done. Now the close-ups." |
| `holdStill` | – | – | ✓ | – | **–** | – | the ring shows it; from alpha.8 it says "Stop for a photo." |
| `takeStep` *(alpha.8)* | – | – | ✓ a photo taken in one place | – | – | – | "Take a step." ([A still phone always gets a photo](#a-still-phone-always-gets-a-photo)) |
| `stepRight`, `stepLeft`, `raisePhone` *(alpha.8)* | – | – | – | – | ✓ after a photo | – | "Small step to the right.", "Small step to the left." or, for the cassette, "Raise the phone a little.", the part's move |
| `slowDown` | – | – | – | – | – | – | dropped (can't fire) |
| `moveBack` (< 0.4 m) | – | – | ✓ | – | **–** | – | `tooCloseForFocus` before saving instead |
| `moveCloser` | – | – | ✓ > 3.8 m | – | ✓ > 0.7 m | – | threshold per segment |
| `keepInView` (no centre depth) | – | – | ✓ | – | **–** | – | small glossy parts give no depth |
| `tooCloseForFocus` | – | – | – | – | ✓ < 0.4 m | – | |
| `turnToPortrait` *(alpha.7)* | – | ✓ | ✓ | ✓ | ✓ | – | after 1 s in landscape; saving goes on ([What alpha.7 changed](#what-alpha7-changed)) |
| `loopTwo`, `loopThree`, `loopFour` *(alpha.7)* | – | – | ✓ a loop ends | – | – | – | "Loop two. A step closer." and so on; from alpha.8 a loop is a full circle ([Loops are full circles](#loops-are-full-circles)) |
| `trackingLost` | – | ✓ | ✓ | ✓ | → | – | in close-ups: "Tracking lost. Step back so more of the bike shows." |
| `trackingBack` | – | ✓ | ✓ | ✓ | ✓ | – | |
| `lowStorage` | – | ✓ | ✓ | ✓ | ✓ | – | |
| `stop` | – | – | – | – | – | ✓ Finish | |
| Tap per photo | – | – | ✓ | – | ✓ | – | light until alpha.7, heavy from alpha.8 |
| Tick sound per photo *(alpha.8)* | – | – | ✓ | – | ✓ | – | 40 ms, made in code, on with the speaker button ([The tap and the tick](#the-tap-and-the-tick)) |
| Success haptic *(new)* | – | – | ✓ pass tick | – | ✓ part done | – | `UINotificationFeedbackGenerator(.success)` |

Saving is paused during intros, Setup and Review, so walk and hold cues can't fire there. `turnToPortrait` does not
depend on saving, so it can fire in an intro, after the step's clip (`RecordingSession.swift:419`,
`VoiceCues.swift:11-23`).

From alpha.7 the voice has six priority levels, and a clip never interrupts one of the same or a higher level
(`VoiceCues.swift:11-23`, `:65-68`). From the top they are:

1. `stop`
2. `trackingLost` and `lowStorage`
3. `start` and `trackingBack`
4. the step clips, `passDone`, the part's "Done." and `allPassesDone`
5. the loop clips
6. the hints, such as `holdStill`, `moveBack` and `turnToPortrait`, and from alpha.8 `takeStep`, `stepRight`, `stepLeft` and `raisePhone`

## Corner guide

### How other capture apps coach

- **Apple, Object Capture sample** (WWDC23): between scan passes it plays a short transparent video per pass
  (`ScanPasses-iPhone-FixedHeight-1/2/3`, `…-unflippable-low/high`) with one line of text, then resumes capture
  after 4 s. During capture: a capture dial that fills as angles are covered, and short feedback ("Move Closer",
  "Move Farther Away", "More Light Required", "Move slower", "Aim at your object"). Apple recommends three
  passes, at three heights when the object can't be flipped. `ObjectCaptureView` can be taken down to show
  "an app's custom tutorial pages".
- **Apple HIG, Augmented reality:** "Hide unnecessary app UI while people are using a coaching view", "If
  necessary, offer a custom coaching experience", plain words ("Try moving your phone more slowly", not
  "Excessive motion detected"). **Motion:** "Make motion optional … avoid using it as the only way to
  communicate important information." **Haptics:** "Avoid overusing haptics."
- **Polycam:** a Guided Mode with a live point cloud; its Object Mode guide starts 3–5 ft away, then closer rings,
  plus a high ring looking down and a low ring looking up.
- **Luma AI:** guided capture with rings at three heights around the subject (high, middle, low), with a mark on
  each ring where a shot is due.
- **Scaniverse:** live meshing feedback while scanning; "Move slowly when changing elevation"; close-ups need
  wider context.
- **KIRI Engine:** a Timer Mode takes a photo every few seconds along a path you walk.

What we take from them: **everyone uses three heights and nobody turns the phone over** (low = knee height,
tilted up). **Show, then do:** the clip belongs at the start of a step, not on screen all the time. Live coverage
(dial, rings, mesh) is the common signal while capturing; we have none yet (a later item, from the poses).

### Design

**Placement and size.** Top left, under *Cancel*, 16 pt from the edge: a 112 × 112 pt drawing plus a
two-line caption, on `.regularMaterial` with 14 pt corners (the checklist's). The top-left column is the only free
corner: the right holds the speaker, the checklist and the counter, and the bottom holds the hint and buttons.
At each segment start it **expands** to 280 × 280 pt in the upper third for the 4 s intro, then shrinks into the
corner.

**Content per step** (a 2.4 s loop, drawn in strokes, the phone in the app's orange):

| Step | View | Loop |
|---|---|---|
| Setup | top-down bike | a dot walks the horseshoe from the rear wheel around the front, stopping at each step with a pulse (the tap) |
| Pass 1 | side view | phone at hub height, level, sight line to the hub; step, stop, pulse |
| Pass 2 | side view | phone at saddle height, level |
| Pass 3 | side view | phone above a head outline, tilting 30–45° down at the top tube |
| Pass 4 | side view | a crouching figure, phone at knee height, upright, its top tilting toward the figure, sight line up to the bottom bracket. A small ✕ over an upside-down phone |
| Pass 5 | top-down bike | a dot on an arc behind the rear wheel |
| Close-up | side view, part highlighted | the phone at 0.5 m visits the plus: centre, left, right, up, down; a ring fills at each stop |

From alpha.7 the pass 4 drawing has no ✕. A small lens-down phone in the corner shows that the flipped hold works
too ([What alpha.7 changed](#what-alpha7-changed)).

From alpha.8 the setup drawing shows a dot walking a full circle around the bike, and there is no rear pass
drawing. Each close-up is drawn from above, and the cassette from the side. It shows the part with a ring around it, the arc of five photo spots,
an arrow for the direction and the label *2 ft*, and its caption says how high to hold the phone
([The corner drawings](#the-corner-drawings)).

**When it shows and hides.**
- Expanded for the 4 s intro (tap to skip), then compact.
- Compact: loops 3 times, then holds on its key frame. Tap it to replay. It replays once by itself when a cue
  about that move fires (for example tracking lost in the low pass).
- Hidden while the checklist or the review sheet is open, and while tracking is lost (the HIG's advice for
  coaching: hide what doesn't help).

**Accessibility.**
- **VoiceOver:** the guide is one element, labelled with the step's full instruction, hint "Double-tap to replay".
  At a step change the app posts an announcement (`AccessibilityNotification.Announcement`, iOS 17+) and skips that
  step's voice clip, so the two don't talk over each other.
- **Reduce Motion** (`accessibilityReduceMotion`): no loop. A still of the key pose with a motion arrow, and a
  cross-fade instead of the expand and shrink.
- **Not colour alone:** the highlighted part also gets a thicker stroke.
- **Dynamic Type:** the caption is `.caption` semibold, two lines at most. The card widens to 160 pt at accessibility
  sizes, and the bottom hint keeps the full text.

### Building it natively

**Recommended: SwiftUI-drawn loops.** One `CaptureGuideView(step:)` with a `TimelineView(.animation)` driving a
`Canvas` (or `KeyframeAnimator`, iOS 17+; the app targets 18). Each step is a small value: keyframes for the phone's
position and tilt, the highlighted part, the caption. The bike outline is a few paths (two wheels, the frame
triangle, fork, bars); the phone is the `iphone` SF Symbol. No assets, no dependencies, tinted, sharp at every
size, Reduce Motion is a flag, and a copy change is a code change. Pause the timeline when the guide is hidden.

**Alternative: bundled video loops** (Apple's sample: transparent MP4s in an `AVPlayerLooper`). Richer pictures,
but someone has to animate about 12 clips, re-render them for every wording change, and they can't follow Dynamic
Type or the tint. Only worth it if an illustrator makes them.

Tests: a unit test that every segment has a guide, a caption and a voice clip (next to the existing `VoiceCues`
tests), and an Xcode preview per step.

## Metadata: tick times and close-up frames

Today `manifest.json` `checklist` holds `{ id, label, done }`, `record.json` adds `pass`, and the frame count per pass
lives only in `CaptureGuide` and the device log. Close-up ticks aren't logged, and since alpha.2 every frame is
`highRes`, so nothing marks a close-up. Proposed, all optional and additive (same schemas, `bike-capture/1` and
`bike-poses/1`; the Mac ingest and the viewer ignore fields they don't know):

```jsonc
// poses.json, per sample
{ "sample": 212, "file": "frame_00212.jpg", "time": 341.9, "highRes": true,
  "segment": "derailleur",   // checklist id of the segment the frame was saved in
  "closeUp": true }          // saved in a close-up segment; omitted otherwise

// manifest.json checklist (record.json keeps the same plus `pass`)
{ "id": "derailleur", "label": "Rear derailleur", "done": true, "kind": "closeUp",
  "startedAt": 338.4,        // seconds since recording start, the clock of poses.json `time`
  "checkedAt": 352.0,        // last tick; omitted when unticked
  "frames": 5 }              // frames tagged with this segment
```

- Log every tick, close-ups too: `Check <id> checked=… t=… frames=…`.
- **Mac rebuild:** compare close-ups' sharpness with close-ups only (the planned blur filter compares a frame with
  its neighbours); list photos per part in `.report.json`.
- **Viewer:** an area's photo strip prefers `closeUp` frames whose `segment` matches the area (Fork, Drivetrain…).
- **The owner's alpha.2 recording has none of this.** Its close-up segment can be found from the poses (frames
  373–474, after the rear pass), but not which part each frame shows: all four ticks say `pass: 6`.
- **Shipped in app 0.1.0-alpha.3**, before the segmented flow. Until segments exist, a tick closes one: it claims
  every frame saved since the earlier ticks that no other ticked item holds, and those frames get its id. Unticking
  releases them to the next tick, whose `startedAt` is the latest tick still standing. Holding the phone near a part,
  letting the automatic frames fire and ticking the part (what the owner did in alpha.2) now tags those frames with
  the part. The [ARCHITECTURE](ARCHITECTURE.md) bundle table has the fields.
- **From app 0.1.0-alpha.4** a frame gets the segment it was saved in, when it is saved (so an interrupted recording
  keeps it too). `startedAt` is when the segment first started and `frames` counts the frames saved in it.

## What alpha.4 built

The flow above, with these differences found while building it:

- **The step-and-pause rhythm is in the start clip** ("Recording started. Take a step, stop…"), not a clip of its own.
- **"Done." then the next part's clip** ("Close-up three. The bars and stem, from above.") instead of one clip per
  pair of parts.
- **The ring measures drift from where the hold began**: within 6 cm and 3.4° over the 0.6 s, today's 0.1 m/s and
  0.1 rad/s averaged over the hold. Measured between two stream frames, as for passes, hand tremor would empty it
  every few frames.
- **Buttons:** *Skip* only on the rear pass, *Next part* on close-ups (it ticks the part from 3 photos). *Finish*
  opens the review; the review's *Finish* saves.
- **No clip for the review.** The intro is a card with the step's title, what to do and "Tap to start now".

## What alpha.5 built

The corner guide as designed, in `CornerGuideView.swift` (a `Canvas` in a `TimelineView`, no assets), with these
choices:

- **Side views put the phone left of the bike**, at the pass's height, with a dashed sight line to what it should
  see (hub, saddle, top tube, bottom bracket). The high pass adds a head under the phone. The low pass has no
  crouching figure: the phone is low and tilted, and a crossed-out upside-down phone sits in the corner.
- **The setup guide shows before *Start recording***, and the intro card stays under the expanded guide with the
  full text.
- **Replays** on a tap, when a new hint shows (*Hold still*, *Too close for focus*…), and when tracking comes back
  (the guide hides while it's lost).
- **Short screens:** the expanded drawing shrinks (up to 280 pt) so the intro card still fits; the caption keeps
  both lines.
- **VoiceOver:** the guide is one button labelled with the step's instruction. At a step change the app announces
  it and skips the step's voice clip.

## What alpha.6 changed

The owner's first real recording with the segmented flow (alpha.5, 212 photos in 7.5 minutes, 2026-12-15) gave two
pieces of feedback, and alpha.6 answers both.

- **Eight close-up parts, named by wheel.** *Dropouts* asked for both axles in one step and did not say which end
  to start with. The parts are now, in walking order: rear derailleur, crankset, cockpit, fork crown, **front hub**,
  front brake, **rear brake**, **rear hub**. The ids `front-hub`, `rear-brake` and `rear-hub` are new in `poses.json`
  and `record.json`, and `dropouts` is gone. Nothing reads these ids by name.
- **The hold ends at the tap.** *Hold still for each photo* did not say for how long. The hint and its voice clip now
  say *Stop until the tap, then step*, and the close-up caption says *Hold until the tap, then 10 cm*. The tap is the
  photo being saved (`RecordingSession.swift`, `haptic.impactOccurred()`): in a pass it comes as soon as the phone is
  steady, in a close-up after 0.6 s in range, when the ring is full. There is nothing to wait for after it. Alpha.8
shortened the hint to *Stop for a photo* and replaced *then 10 cm* with a direction
([What alpha.8 changed](#what-alpha8-changed)).

The voice clips for the changed lines were made again with `tools/ios/make-voice-clips.sh`'s commands (Samantha, 175
words a minute): `holdStill`, `partFrontHub`, `partFrontBrake`, `partRearBrake`, `partRearHub`.

## What alpha.7 changed

On 2026-12-15 the owner asked whether flipping the phone upside down is still fine, and then said: "if it's in
landscape mode, you should move to portrait mode. And feel free to think if you should suggest to hold the phone
with the lens upside down." Alpha.7 answers both from the camera pose. The owner also asked for the app to count
loops, and alpha.7 does that from the camera pose too ([Loops in passes 1 to 4](#loops-in-passes-1-to-4)). None of
it changes what is saved.

- **The app reads how the phone is held.** `PhoneRoll` is upright, upside down, landscape or flat, from the
  world-up part of the camera's long and short edges in `ARCamera.transform` (`PhoneRoll.swift:12-24`). Flat is a
  look nearly straight down or up, more than about 66° from level, where the roll means nothing. Between two clear
  holds (rolled 27° to 63°, or tilted 57° to 66°) the state before stays, so the screen does not flicker. Only a
  pose with normal tracking counts (`RecordingSession.swift:250-251`).
- **Landscape gets a hint, and saving goes on.** After 1 s in landscape during a pass or a close-up, the hint says
  *Turn the phone to portrait* and the new clip `turnToPortrait` says the same, at most every 6 s like the other
  cues (`RecordingSession.swift:418-422`, `CaptureScreen.swift:51-52`, `VoiceCues.swift:67`). The 1 s wait is there
  because turning the phone lens-down passes through landscape. A landscape photo is valid data and is saved like
  any other. Setup, the review and a flat phone get no hint.
- **Lens-down is fine, and the screen follows.** On an iPhone held lens-down the overlay turns by 180° so it reads
  the right way up, with the hints, the buttons, the checklist, the review and the corner guide
  (`RecordingSession.swift:416-417`, `CaptureScreen.swift:28-63`). The camera preview does not turn, and the
  close-up ring still starts at the top (`CaptureScreen.swift:206`). An iPad turns its whole interface itself
  (`apps/ios/project.yml:40`).
- **Pass 4 no longer asks for an upright phone.** The voice says "Pass four. Crouch, phone at knee height, tilted
  up. Flipping it lens down is fine. Three loops again." The checklist says "Crouch, phone at knee height, tilted up. Flipping it
  lens-down is fine. The lenses sit about 10 cm lower." (`CaptureGuide.swift:42`). The corner caption says *Knee
  height, tilt up / Lens-down is fine*, and the crossed-out upside-down phone in the drawing is now a plain small
  lens-down phone (`CornerGuideView.swift:65`, `:212-213`). The 10 cm is an estimate from the phone's size, with the
  lenses near the top edge of a phone about 15 to 16 cm tall, and is not measured.

The proposal kept the phone upright because no other capture app turns it over
([How other capture apps coach](#how-other-capture-apps-coach)). The owner's alpha.2 low pass was shot lens-down
anyway, and its poses carry the orientation ([What went wrong](#what-went-wrong-in-the-owners-alpha2-recording)).
So alpha.7 allows the hold and makes the screen readable in it.

### Loops in passes 1 to 4

Alpha.8 changed what a loop is. A loop is now a full circle around the bike, every pass has loops, and the rule
that ended a loop when you turned back is gone ([Loops are full circles](#loops-are-full-circles)). This section
describes alpha.7 as it was built. Its file and line references point at today's code where that code still exists.

The owner asked for the app to count loops and to suggest three, with two to four being fine. In alpha.7 a loop was
one walk around the front of the bike, from beside the rear wheel on one side to beside it on the other. The walk
back was the next loop, a step closer to the bike.

- **The app asks for three and shows the count.** In passes 1 to 4 the hint starts with the loop being walked. It
  reads *Loop 1 of 3*, then *Loop 2 of 3*, then *Loop 3 of 3, then tick the pass*, and *Loop 4, then tick the
  pass* if you go on (`CaptureGuide.swift:109-114`, `CaptureScreen.swift:307`). The text of each of those passes ends
  with *Three loops, each a step closer.*, and the pass 1 clip says it too. The clips of passes 2 to 4 end with "Three loops again."
  (`CaptureGuide.swift:35-42`, `tools/ios/voice-phrases.tsv:3-6`). In alpha.7 the rear pass was one arc and had no
  loops. The close-ups are holds and have none (`CaptureGuide.swift:102`).
- **The voice names each new loop.** When a loop ends the app says "Loop two. A step closer.", then "Loop three,
  the last one. Closer again.", then "Loop four. Tick the pass after this one.", and nothing after that
  (`tools/ios/voice-phrases.tsv:31-33`, `VoiceCues.swift:25-29`). These clips sit one level under the step clips
  and one over the hints, so "Move back" cannot swallow them (`VoiceCues.swift:11-23`). If a louder clip is
  playing, the app tries again on the next photos (`RecordingSession.swift:425-430`).
- **The tick stays manual.** You can tick a pass at any count (`CaptureGuide.swift:132-140`). The review shows
  *N frames · K loops* for each pass. A pass ticked with fewer than 2 loops shows in orange with
  *Go back*, and going back unticks it, so its button ticks it again (`CaptureScreen.swift:223-238`, `:252-257`,
  `CaptureGuide.swift:103`, `:162-166`). In alpha.7 the review counted a loop as soon as it was wide enough. From
  alpha.8 it counts a loop from 300° of the circle. In both, the hint and the voice move on only when the loop ends
  (`CaptureGuide.swift:101-106`).
- **The count is not saved.** It is shown and spoken, and the checklist in the bundle has no loop field
  (`CaptureGuide.swift:168-175`).

The numbers are `suggestedLoops` 3, `enoughLoops` 2 and `voicedLoops` 4 (`CaptureGuide.swift:32-34`).

**How alpha.7 counted.** The counter is `LoopCounter.swift`. It uses only the ARKit camera pose of each saved photo
(`RecordingSession.swift:330`) and does not know where the bike is. It follows the direction the phone faces in the
floor plane and how far the phone has walked sideways. Photos that look nearly straight down or up are skipped.
Those three things are the same in alpha.8. The rules below are alpha.7's, and alpha.8 replaced them with the
full-circle rule.

- A loop counts once the facing has swept 120° and the phone has walked 0.5 m sideways.
- A loop ends when the phone has walked 0.8 m sideways in the other direction, which means you turned back.
- A loop also ends after a full 360° turn one way, which is a free-standing bike walked in circles.
- A loop also ends when the facing jumps more than 100° between two photos, which is a stretch walked without
  photos.
- A step of more than 1 m between two photos is treated as a tracking jump and adds no sideways walking.
- Looking back or panning while the phone stays in one spot counts nothing, because the phone has not walked
  sideways.

### What is checked and what is not

- **Tests.** Before the loop counting was added, `xcodebuild test` on an iPhone simulator ran 20 tests with 0
  failures, 3 of them new in `PhoneRollTests.swift`, and the unsigned device build that CI runs compiled. With
  the loop counting the same run has 31 tests with 0 failures, 8 of them in `LoopCounterTests.swift`, and the
  unsigned device build still compiles.
- **Phone hold on recorded data, measured.** The same rule was run over the saved camera poses of the two real
  recordings on the owner's Mac. It classifies all 212 photos of the alpha.5 test as upright. In the alpha.2
  recording it classifies one unbroken run of 33 photos, 307 to 339, as upside down, inside the low pass the owner
  shot that way (photos 301 to 348 in the [table above](#what-went-wrong-in-the-owners-alpha2-recording)), and the
  other 441 as upright. Neither recording has a photo classified as landscape. So the sign of the axis is right on
  recorded data.
- **Loop count on made-up walks.** The counter was checked on 18 made-up walks, and 17 pass. Those 17 are unit
  tests in `LoopCounterTests.swift`. The one that fails has photos 1.2 m apart, which is over the 1 m that counts
  as a tracking jump. The median gap between photos in the two real recordings is 0.04 to 0.11 m.
- **Loop count on recorded data, measured.** `LoopCounter.swift` itself was compiled on the owner's Mac and run
  over the saved camera poses. On the alpha.5 test recording it counts 1 loop in each of the four
  passes, where the facing sweeps 177°, 252°, 209° and 196°. On the alpha.2 recording it counts 2 loops for passes 1
  and 2, which were walked together, 1 for pass 3 and 1 for pass 4. The largest sideways walk back inside a real
  loop was 0.22 m, against the 0.8 m that ends a loop.
- **Not checked on a phone.** Nobody has run alpha.7 on a phone, so the overlay turn, taps on the turned buttons,
  the landscape hint and the loop count are unseen. The 1 s wait and the rule that the review gets no hint have no
  unit test (`RecordingSession.swift:413-423`). The alert for under 20 frames is a system alert outside the overlay
  (`CaptureScreen.swift:79-84`), so it is expected to stay unturned.
- **Turning back on replayed recordings, measured.** Neither real recording has a walk back and forth. To test
  turning back on real camera poses, each real pass was replayed there, back and there again, which is its saved
  photos in order, then reversed, then in order, through `LoopCounter.swift` on the owner's Mac. Every pass of both
  recordings then counts three times its recorded loops, and the counter notices each turn 3 to 25 photos after
  it, which is the 0.8 m of walking back.
- **Known gap in the loop count.** A replay walks back on the same path at the same distance. A real walk back, a
  step closer to the bike, is checked on made-up walks only.
- **Known limits of the loop count, from made-up walks.** The counter can be wrong in three ways:
  - Turning on the spot with the phone held out moves the phone sideways, so it can count. With the phone 0.4 m
    in front of the body, a turn of 130° counts one loop.
  - Stepping back more than 0.8 m sideways to redo a part ends the loop, so "Loop two" comes early. At 1 m from
    the bike that is a step back of about 50° around it.
  - One saved photo that faces more than 100° away from the one before ends a loop that is already wide enough.

The clips `passHub`, `passSaddle`, `passTop` and `passLow` were made again, and `turnToPortrait`, `loopTwo`,
`loopThree` and `loopFour` are new. In alpha.7 the pass 4 clip was 6.7 s long and the pass 1 clip 4.8 s, so both
talked past the 4 s intro, and a hint such as "Move back" waited until they ended
(`tools/ios/voice-phrases.tsv:3-6`, `:27`, `:31-33`, with the audio in `apps/ios/BikeCapture/Resources/Voice/`).
The lengths of alpha.8's clips are under [The voice clips](#the-voice-clips).

## What alpha.8 changed

On 2026-12-16 the owner recorded the whole bike with alpha.7, 721 photos in 24 min 45 s, and came back with five
requests. Alpha.8 builds all five. The recording stays on the owner's Mac. The numbers from it on this page are
counts, timings and measurements read from its saved camera poses and depth maps on that Mac.

### The passes run from the top down

The owner asked to "start with the over-the-top, to the saddle, to the hub, to the underpass", because that is
"friendlier to the body". The segment ids are older than this order and stay as they are, because recordings carry
them (`CaptureGuide.swift:37-43`).

| Pass | Id | Title on screen | Voice | Clip |
|---|---|---|---|---|
| 1 | `orbit-top` | *Pass 1 · high, looking down* | "Pass one. Phone above your head, tilted down. Full circles around the bike. Three loops, each a step closer." | 6.8 s |
| 2 | `orbit-saddle` | *Pass 2 · saddle height* | "Pass two. Phone at saddle height, level. Three loops again." | 3.8 s |
| 3 | `orbit-hub` | *Pass 3 · hub height* | "Pass three. Phone at hub height, level. Three loops again." | 3.7 s |
| 4 | `pass-low` | *Pass 4 · low, looking up* | "Pass four. Crouch, phone at knee height, tilted up. Flipping it lens down is fine. Three loops again." | 6.7 s |

When pass 4 is ticked the voice says "Passes done. Now the close-ups. Two feet from each part. Hold still for the
tap, then a small step." (6.6 s) in place of "Pass done.", and then the first close-up's own line
(`RecordingSession.swift:367-371`, `:378-379`, `tools/ios/voice-phrases.tsv:3-6`, `:36`).

In `record.json` a ticked pass has a `pass` number, which is its place in this list. So `orbit-top` now gets 1 where
alpha.7 wrote 3, and `orbit-hub` gets 3 where alpha.7 wrote 1 (`CaptureGuide.swift:168-175`). The exported manifest
has no `pass` field.

### A still phone always gets a photo

The owner said "I had lots of moments where I was stopped and couldn't hear any tap. Maybe the tap already
happened." He asked the app to take a photo in such a moment and not to analyse, in the words "take a frame, take
a step".

**What the recording shows.** It has 54 gaps of 4 s or more between two saved photos. 29 are inside a pass, 13
inside a close-up part and 12 at a change of step.

**Why a still phone saved nothing in a pass.** Two things in alpha.7 caused it.

- **The app waited for a step and said nothing.** After a photo, the next one needs the phone to have moved 4 cm
  or turned 3° (`FrameSelection.swift:8-13`). A phone that stays where its photo was taken never meets that rule.
  Alpha.7 then saved nothing and showed no hint. So the app waited for a step while the person waited for a tap.
- **The cue could hide the tap.** The hint said *Stop until the tap, then step*, and its voice clip was 3.3 s
  long. A photo is saved as soon as the phone is steady, so the tap came while the voice was still asking to wait
  for it. The tap was the lightest of the three impact strengths iOS offers, and the hint went away at the save.

The recording agrees with the first cause. In 6 of the 29 pass gaps, the photo that ends the gap was taken within
4 cm of the photo before it, after 4.8 to 6.9 s. In 5 of those 6 the phone had turned 2.7° to 3.8°, which is a
hand drifting until it reached the 3° rule, and in the sixth it had turned 11.9°. A recording holds only its saved
photos, so where the phone was during the other 23 gaps is not checked. All 721 saved photos report normal
tracking. Whether tracking dropped between two photos is not in the bundle (not checked).

**Why a still phone saved nothing in a close-up.** Three things caused it.

- **The centre of the picture saw the floor.** The ring fills only while the distance at the centre of the picture
  is between 0.4 and 0.7 m (`CaptureGuide.swift:193-230`). That distance is the middle value of the depth readings
  in the centre of the picture, the middle quarter of its width and of its height
  (`RecordingFrameWriter.swift:108-123`). Bars are thin, so from above part of that centre sees the bars and part
  sees the floor. In the one cockpit photo that did save, 61% of the centre readings were on the bars, at 0.56 to
  0.64 m, and 39% were on the floor, at 1.64 to 1.84 m. The middle value was 0.64 m, just inside the band. Once
  the floor has more than half of the readings, the middle value jumps to about 1.6 m, the app says *Move closer*
  and the ring does not start. The cockpit got 1 photo 12.8 s after it began and then nothing for 54.8 s, until
  the owner tapped *Next part*. The first three photos of the fork crown had 36% to 44% of floor readings too.
  The frames that were refused are not in the bundle, so what their centre read is not checked.
- **The owner stood at the near edge of the band.** 16 of the 36 close-up photos were taken with a centre distance
  of 0.45 m or less, and the 36 range from 0.41 to 0.65 m. A few centimetres closer and the app says *Too close
  for focus* and the ring does not start. Alpha.7 asked for "about half a metre", which is 10 cm from that edge.
- **The 4 cm rule applies in a close-up too.** After a close-up photo the ring stayed empty until the phone had
  moved 4 cm or turned 3°. Alpha.7 then showed *Move the phone about 10 cm, keep the part centred*, on screen only,
  with no voice and no direction.

Inside a part, the middle gap between two photos was 3.95 s, and 13 of the 28 gaps were 4 s or more. The first
photo of a part came 7.1 to 18.4 s after the part began, and 4 s of that is the intro.

**The rule.** Alpha.8 adds one rule for passes and close-ups, `StillPhoto`
(`CaptureGuide.swift:232-264`, `RecordingSession.swift:270-274`).

- A photo is saved when the phone has stayed in one place for 2 s without a photo, whatever the other rules say.
  The other rules are the 4 cm or 3° since the last photo, the close-up's distance band and the ring.
- The photo comes with the usual tap and tick. In a close-up it counts toward the part's 5 photos.
- One place means within 20 cm and 11.5° of where the wait began. The wait begins at every saved photo, at the end
  of an intro, when tracking comes back and whenever the phone leaves the place.
- The phone must also be steady at that moment, under 0.1 m/s and 0.1 rad/s like for every photo, so the photo is
  sharp (`FrameSelection.swift:15-24`).
- Recording must be on, tracking normal and LiDAR depth present. Nothing is saved in an intro or in the review
  (`RecordingSession.swift:263-268`).
- At most 3 such photos are saved in one place. The count starts again once the phone has moved 4 cm or turned 3°
  from the last photo, which is the app's usual rule for a new photo.

| Constant | Value | Why |
|---|---|---|
| `StillPhoto.seconds` | 2 s | Longer than the usual time between two pass photos, which was 1.4 s in the alpha.7 recording (the middle of 680 gaps). So a normal step and stop gets its photo first, and nobody stands for long |
| `StillPhoto.meters` and `.radians` | 20 cm and 11.5° | What "one place" means. They are the steadiness limits of 0.1 m/s and 0.1 rad/s over the 2 s. A shaky hold stays inside, and a close-up step of 26 cm does not |
| `StillPhoto.limit` | 3 | A phone left on a table stops after 3 photos. With the photo that began the stop that makes 4 in one place, one fewer than a close-up's 5, so a part cannot fill from a phone that does not move |

**Known limits of the rule.**

- A hand that drifts 4 cm or 3° counts as moved, so a hand-held phone can get more than 3 photos from nearly the
  same place. In a close-up that is outside the distance band, that can fill the part with 5 photos taken a few
  centimetres apart.
- A photo taken under 0.4 m may be soft. The owner chose a photo over an analysis, and the Mac rebuild drops blurry
  photos.
- The centre distance is read as before. Above the bars the app can still say *Move closer* while the floor fills
  the centre. The photo now comes after 2 s anyway. Reading the distance from the nearest part of the centre is an
  open item in the [roadmap](../ROADMAP.md#milestone-4-ios-app-depth).

**The words.** No hint tells a person who is already still to wait. *Stop for a photo* shows only while the phone
is moving (`RecordingSession.swift:297-303`).

| When | Alpha.7 | Alpha.8 |
|---|---|---|
| Before *Start recording* | *Fit the whole bike in view. Start beside the rear wheel. Take a step, stop, and wait for the tap. Then the next step.* | *Fit the whole bike in view. Every pass is full circles around it. Take a step and stop. At the tap, take the next step.* |
| Start clip | "Recording started. Take a step, stop, and wait for the tap. Then the next step." | "Recording started. Take a step and stop. At the tap, take the next step." (4.8 s) |
| Moving in a pass, no photo for 2 s | *Stop until the tap, then step*, and the voice "Stop until you feel the tap. Then take the next step." (3.3 s) | *Stop for a photo*, and the voice "Stop for a photo." (1.2 s) |
| A photo saved by the 2 s rule in a pass | nothing | *Take a step*, and the voice "Take a step." (0.8 s) (`RecordingSession.swift:346-349`) |
| After each close-up photo | *Move the phone about 10 cm, keep the part centred*, on screen only | the hint names the next photo and its move, and the voice says "Small step to the right." (1.3 s), "Small step to the left." (1.4 s) or, for the cassette, "Raise the phone a little." (1.1 s), at most every 6 s (`RecordingSession.swift:340-343`) |

### The tap and the tick

The owner said "hear" the tap. Until alpha.7 the tap was felt only.

- **The tap is stronger.** It is now the heaviest of the three impact strengths, where alpha.7 used the lightest
  (`RecordingSession.swift:55-56`, `:334`). Nothing in the app switches the tap off. By Apple's documentation iOS
  mutes haptics while an app records sound, and this app plays sound and records none (`CaptureSpeech.swift:23`).
  The phone's own setting for system haptics can switch the tap off, and the tick covers that case. None of this
  is checked on a phone.
- **A tick sounds with every saved photo.** It is a click of 40 ms at 2000 Hz, made in code with no sound file
  (`CaptureSpeech.swift:67-93`, `RecordingSession.swift:335`).
  - It has its own player. So it sounds over a voice clip, and no clip can hold it back.
  - It follows the speaker button. With the voice switched off there is no tick, and the tap stays.
  - It plays with the silent switch on, like the voice, and follows the volume buttons.
  - It mixes with music from other apps and does not stop it.
  - Nobody has heard it on a phone. How loud it is, and whether it can be heard over a voice clip, is not checked.

### Close-ups say where to stand and which way to step

The owner said "For the close-ups I'm not understanding the angle." He asked for a line such as "start from the
rear end of the wheel, stand a foot away, take a step to the right". About the cockpit he said "We should do two
recordings, from the top and from the front of the bike."

Every close-up now says five things on screen, by voice or in its corner drawing.

- **Where to start.** For example *Start behind the rear wheel, on the chain side*.
- **How far.** *About 2 feet (60 cm)*. The ring fills between 0.4 and 0.7 m, so 60 cm is inside the band and away
  from its near edge, where the owner's alpha.7 photos crowded. A foot is 30 cm, which is under the 0.4 m floor.
  Two feet are 61 cm. The band itself did not change (`CaptureGuide.swift:193-200`).
- **Which way to move.** *Small steps to the right, around the part*. Two parts step left, and for the cassette the
  phone goes up.
- **Which photo is next.** *Photo 2 of 5 · small step to the right*.
- **How high.** The caption under the drawing says how high to hold the phone, for example *Phone at bar height*
  ([The corner drawings](#the-corner-drawings)).

The eleven parts make one more walk around the bike. Each part starts about where the one before ended
(`CaptureGuide.swift:45-64`). The walk turns back twice, for the second look at the cockpit and for the head tube.
After the head tube it goes around the front wheel to the brake side, about 1 m, which is an estimate. The chain
side is the side with the chain, and the brake side is the other one.

| # | Id | Title | Where to start | Step | The arc | Why this arc |
|---|---|---|---|---|---|---|
| 1 | `derailleur` | *Rear derailleur* | behind the rear wheel, on the chain side | right | from straight behind to beside the wheel | From behind, the photos see the cage and its two small wheels edge on, in line with the cassette. From the side they see the cage flat |
| 2 | `crankset` | *Crankset* | beside the rear wheel, on the chain side | right | across the chain side, 50° to each side of square on | The chainring is a flat disc that faces the chain side. The middle photo sees it square on, and the outer ones see the teeth and the crank arm at an angle, which gives them depth |
| 3 | `front-hub` | *Front hub* | between the pedals and the front wheel, on the chain side | right | across the chain side, 50° to each side of square on | The middle photo looks along the axle at the end of the hub. The outer ones see the flange and the spoke heads from behind and from ahead. The other end of the hub is in the front brake's photos |
| 4 | `cockpit-top` *(new)* | *Cockpit from above* | beside the front wheel, on the chain side, phone high above the bars and tilted down | right | around the front, from the chain side to the brake side | From above the photos see the tops of the bars, the stem and the levers. Coming in from the side keeps the front wheel and the frame in the picture, which is the front end rule below |
| 5 | `cockpit-front` *(new)* | *Cockpit from the front* | beside the front wheel, on the brake side, phone at bar height | left | the same arc walked back | At bar height the photos see what the high ones cannot, which is the front of the bars, the faces of the levers and the cables. Walking the arc back means no walk between the two cockpit parts |
| 6 | `fork-crown` | *Fork crown* | beside the front wheel, on the chain side, phone just above the tyre | right | around the front, from the chain side to the brake side | The crown sits behind the tyre, between the fork legs. From just above the tyre the photos look over it, and the arc shows both fork legs, one at a time |
| 7 | `head-tube` *(new)* | *Head tube* | beside the front wheel, on the brake side, phone just below the bars | left | the fork crown's arc walked back, a little higher | The logo is on the front of the head tube and the cables hang in front of it. The photos at the two ends of the arc look past the cables from the brake side and from the chain side, so each sees what a cable hides from the other |
| 8 | `front-brake` | *Front brake* | in front of the front wheel, on the brake side | right | along the brake side, 50° to each side of square on | The rotor is a flat disc that faces the brake side, and the caliper sits on the fork leg behind it. The middle photo sees the rotor square on, and the outer ones see the caliper from ahead and from behind |
| 9 | `rear-brake` | *Rear brake* | between the pedals and the rear wheel, on the brake side | right | along the brake side, 50° to each side of square on | As for the front brake. The caliper sits inside the rear of the frame, so the outer photos see it past the frame tubes from two sides |
| 10 | `rear-hub` | *Rear hub* | behind the rear wheel, on the brake side | right | around the back of the wheel, from the brake side to the chain side | The rotor and the cassette hide the hub from the sides, so the arc goes around the back, where the axle ends show. It ends behind the wheel on the chain side, where the cassette starts |
| 11 | `cassette` *(new)* | *Cassette* | behind the rear wheel, on the chain side, phone at hub height | up | from behind the wheel, up and over it, in line with the cogs | The cogs are flat rings stacked along the axle. The gaps between them show only to a phone that is in line with the rings, and on this arc all five photos are |

The reasons come from the shape of the parts. No rebuild has tested them (not checked).

**The head tube.** The owner asked for it after seeing the model from the alpha.7 recording, where the logo on the
head tube is smeared and a cable hangs in front of it in every photo. This page did not check the photos (not
checked). He asked for "a parabolic recording of that as well", which is the arc the other close-ups use. The arc
is 100° wide, 50° to each side of straight ahead. For a cable 4 cm in front of the logo, the photo at each end sees
the cable 4.8 cm to one side of where the middle photo sees it (4 cm × tan 50°). A head tube is 4 to 5 cm wide. Both
numbers are estimates. So the cable covers a different part of the logo in each photo. The fork crown's photos and
the front cockpit's photos have the head tube in view as well, from the same arc a little lower and a little
higher. Whether five photos are enough for the rebuild to keep the logo and drop the cable is not checked.

**The cassette.** The owner said the rear cassette "is one of the most important ones", because "people do wanna
see how many cogs there are", and that it "has to be a very high definition". In the model from the alpha.7
recording the cogs are one lump. The cogs are flat rings stacked along the axle, and a photo sees the gaps between
them only from in line with the rings, which is from behind the wheel, from above it or from below it. The rear
derailleur's arc already stands behind and beside the cassette at hub height, at 60 cm. Only its first photo is in
line with the cogs. The other four look from the side, 25° to 100° off that line, where each cog covers the gap
behind it. The rear hub's arc is at hub height too. So a second arc at hub height would repeat photos the recording
already has, and a wider derailleur arc would not help either. The cassette is a close-up of its own, and its arc
goes up. It starts where the derailleur's arc starts, and each photo is taken a little higher, up and over the
wheel, until the phone looks down on the cogs. The phone stays on the chain side of the tyre, so all five photos
look along the cogs. It is the last close-up, because the rear hub's arc ends where it starts.

**The distance stays at 2 feet.** A closer photo would show the cogs larger, and it was not taken. The ring fills
from 0.4 m, because alpha.0's photos from 0.2 to 0.35 m were soft (`CaptureGuide.swift:193-200`). Asking for 45 cm
would leave 5 cm to that floor, and 16 of the 36 close-up photos of the alpha.7 recording were already at 0.45 m or
less, where *Too close for focus* stops the ring. At 60 cm one pixel of the photo covers about 0.2 mm of the
cassette, so a gap of about 2 mm between two cogs is about 10 pixels wide. That is an estimate from a photo 4032
pixels wide, a field of view of about 70° and an 11-speed cassette. Whether that is enough for the rebuild is not
checked. One distance for every part also keeps the label *2 ft* in each drawing true.

**The size of the arcs.** Every arc is 100° around its part, so the five photo spots are 25° apart, which at
60 cm is a step of 26 cm (`CornerGuideView.swift:31-50`). The cassette's arc is the same 100° stood upright, so its
last photo is taken about 60 cm above the hub. Alpha.7 asked for 10 cm between photos, which at 50 cm
is 11°. The 25° is this page's reading of "clearly different angles" and is an estimate. Whether photos 25° apart
still match each other in the rebuild is not checked. The app does not measure the arc. It saves a photo when its
usual rules are met, so the arc is guidance.

**On screen.** The intro card of the first part reads as follows (`CaptureScreen.swift:265-281`).

- *Close-up 1 of 11 · Rear derailleur*
- *Start behind the rear wheel, on the chain side. Small steps to the right, around the part.*
- *Phone about 2 feet (60 cm) from the part. Hold still for the tap, then move a little. 5 photos.*
- *Starts in a moment. Tap to start now.*

After the intro the hint has the same heading and, under it, the photo that is next
(`CaptureGuide.swift:116-124`, `CaptureScreen.swift:299`).

- Before the first photo it reads *Photo 1 of 5 · about 2 feet (60 cm) away*, with the line that says where to
  start under it.
- After the first photo it reads *Photo 2 of 5 · small step to the right*, and so on to *Photo 5 of 5*. For the
  cassette it reads *Photo 2 of 5 · raise the phone a little*.
- Outside the band it reads *Too close for focus, step back* or *Move closer, about 2 feet (60 cm)*
  (`RecordingSession.swift:281-291`).

**By voice.** Each part's line gives the part, the start, the distance, the count and the direction
(`tools/ios/voice-phrases.tsv:7-17`).

| Part | Voice | Clip |
|---|---|---|
| Rear derailleur | "Rear derailleur. Behind the rear wheel, chain side, two feet away. Five photos, stepping right." | 6.4 s |
| Crankset | "Crankset. Beside the rear wheel, chain side, two feet away. Five photos, stepping right." | 6.3 s |
| Front hub | "Front hub. Between the pedals and the front wheel, chain side, two feet away. Five photos, stepping right." | 7.0 s |
| Cockpit from above | "Cockpit from above. Beside the front wheel, chain side, phone high, two feet away. Five photos, stepping right." | 7.7 s |
| Cockpit from the front | "Cockpit from the front. Beside the front wheel, brake side, at bar height, two feet away. Five photos, stepping left." | 7.8 s |
| Fork crown | "Fork crown. Beside the front wheel, chain side, just above the tyre, two feet away. Five photos, stepping right." | 8.0 s |
| Head tube | "Head tube. Beside the front wheel, brake side, just below the bars, two feet away. Five photos, stepping left." | 7.7 s |
| Front brake | "Front brake. In front of the front wheel, brake side, two feet away. Five photos, stepping right." | 6.6 s |
| Rear brake | "Rear brake. Between the pedals and the rear wheel, brake side, two feet away. Five photos, stepping right." | 6.9 s |
| Rear hub | "Rear hub. Behind the rear wheel, brake side, two feet away. Five photos, stepping right." | 6.1 s |
| Cassette | "Last one, the cassette. Behind the rear wheel, chain side, hub height, two feet away. Five photos along the cogs, raising the phone." | 8.8 s |

**The new ids.** `cockpit-top`, `cockpit-front`, `head-tube` and `cassette` are new in `poses.json`, `record.json`
and the manifest. `cockpit`
and `pass-rear` are no longer written, and older recordings still carry them. Nothing reads a segment id by name.
A search of `apps/web/src` and `tools/` finds no list of segment ids and no reader of the `segment` field. The word
"cockpit" there is a part of the demo bike and a box in the scorecard example, which are other things.

### The corner drawings

Each close-up is now drawn from above, with the front wheel at the top and the chain side on the right. A short
line for the chainring marks that side (`CornerGuideView.swift:218-229`). The cassette is the exception. Its arc
goes up, which a drawing from above cannot show, so it is drawn on the side view that the passes use, with the rear
wheel on the left (`CornerGuideView.swift:172-185`). The drawing shows these things
(`CornerGuideView.swift:276-297`).

- The part, with a ring around it.
- The arc, as a dashed line that ends in an arrowhead, with a dot for each of the five photos.
- A dashed line from the first dot to the part, labelled *2 ft*.
- A dot that walks the arc and stops at each photo dot with a pulse, like the tap.

The caption under the drawing has two lines. A drawing from above cannot show how high the phone is, so the first
line says it. The second line reads *5 photos, step right*, *step left* for the cockpit from the front and the
head tube, or *move up* for the cassette (`CornerGuideView.swift:34-50`, `:66-72`). The distance stays in the drawing as *2 ft*, and in full in the hint and
in the voice.

| Part | First line of the caption |
|---|---|
| Rear derailleur, crankset, front hub, front brake, rear brake and rear hub | *Phone at hub height* |
| Cockpit from above | *Above, tilted down* |
| Cockpit from the front | *Phone at bar height* |
| Fork crown | *Just above the tyre* |
| Head tube | *Just below the bars* |
| Cassette | *Look along the cogs* |

Without that line the two cockpit cards, the fork crown card and the head tube card look alike, because all four
arcs go around the front of the bike. The head tube's card is the fork crown's card mirrored, and it differs from
the front cockpit's card only in its caption. The cassette's card is the only close-up with a bike seen from the
side. The centre of the crankset is a few centimetres under hub height on most bikes, which is an
estimate, and its caption says hub height too. VoiceOver reads the same line with the step's instruction.

Each first line has to fit the small card, which gives the caption 112 pt. The longest, *Phone at hub height*, is
118 pt wide at the caption's size and is shrunk by 5% to fit. *Look along the cogs* is 118 pt wide too, and *Just
below the bars* 115 pt. *From above, tilted down* was tried first. It is
142 pt wide, wrapped onto a second line and cut the line about the photos. Larger text sizes are not checked.

The setup drawing shows a dot walking one full circle around the bike with the caption *Full circles / Around the
bike* (`CornerGuideView.swift:55-56`, `:265-274`). The four pass drawings are as before, and the rear pass drawing
is gone.

### Loops are full circles

The owner said "Now that we're doing the loops, we're going fully around the bike. Let's not handle that C shape
anymore." About the rear pass he said "If you think keeping the rear recording would benefit the model, keep it.
Otherwise feel free to remove it."

**The words.** Every pass asks for full circles. Pass 1 reads *Hold the phone above your head and tilt it down.
Walk full circles around the bike. Three loops, each a step closer.*, and passes 2 to 4 say *Full circles again.*
(`CaptureGuide.swift:38-43`). The setup tip reads *Leave room to walk all the way round the bike. A small stand can
hold it up. Crop the stand out after rebuilding.* (`CaptureGuide.swift:24`).

**How a loop is counted.** `LoopCounter.swift` still uses only the camera pose of each saved photo and does not
know where the bike is. It follows the direction the phone faces in the floor plane, with its sign, and how far the
phone has walked sideways.

- A loop ends when the facing has turned 360° one way and the phone has walked 1.5 m sideways, around what it
  faces (`LoopCounter.swift:50-55`).
- The hint and the voice follow ended loops. *Loop 2 of 3* and "Loop two. A step closer." come when the first
  circle closes (`CaptureGuide.swift:105-114`, `RecordingSession.swift:425-430`).
- The review counts ended loops, plus the loop in progress once it has turned 300° (`LoopCounter.swift:8-9`,
  `:51`, `CaptureGuide.swift:101-103`).
- Turning back no longer ends a loop. Walking back the other way takes the turn off again, so half a circle and
  back is 0°. Each loop has to be walked in one direction, and the direction can be either one.
- Turning on the spot counts nothing. A phone held to the body walks nowhere. A phone held out at arm's length
  walks sideways the wrong way round for a circle around what it faces, and the counter checks that direction
  (`LoopCounter.swift:49-54`).
- A turn of more than 100° between two photos is a stretch that saved none and adds no turn. So a loop is 360° of
  the circle with photos (`LoopCounter.swift:10-11`, `:41`).
- A step of more than 1 m between two photos is a tracking jump and adds no sideways walking
  (`LoopCounter.swift:12-13`, `:44`).
- Photos that look nearly straight down or up, more than about 66° from level, are skipped
  (`LoopCounter.swift:28-29`).

| Constant | Value | Why |
|---|---|---|
| `fullTurn` | 360° | A loop is a full circle |
| `nearlyFull` | 300° | See below |
| `travel` | 1.5 m | Alpha.7 asked for 0.5 m of sideways walking for each 120°, which is 1.5 m for a circle |
| `gap` | 100° | As in alpha.7. No walk with photos turns that far between two of them |
| `jump` | 1 m | As in alpha.7. The middle step between two photos in the real recordings is 0.04 to 0.11 m |

`suggestedLoops` 3, `enoughLoops` 2 and `voicedLoops` 4 did not change (`CaptureGuide.swift:32-34`).

**Why the review counts from 300°.** A person closes a circle by eye and can stop a few steps early. In the
alpha.7 recording two of the four passes were ticked within 13° of a whole circle. The hub-height pass was 1° past
its third circle, and the low pass was 13° short of its third. With a strict 360° the review would show 2 loops
for that low pass, which was walked three times. 300° leaves a margin of 60°, a sixth of the circle. The cost is
that the last loop can miss up to 60° of the circle. The earlier loops of the same pass have photos there. The
hint and the voice still wait for the full 360°, so "Loop two" never comes early.

**The new counter on the alpha.7 recording, measured.** `LoopCounter.swift` was compiled on the owner's Mac and run
over the saved camera poses. The owner walked full circles.

| Pass | Photos | Loops ended | Review count | Each loop ended at photo | Distance from where that loop began |
|---|---|---|---|---|---|
| Hub height | 113 | 3 | 3 | 56, 82, 107 | 0.22, 0.18 and 0.24 m |
| Saddle height | 265 | 4 | 4 | 39, 116, 197, 254 | 0.33, 0.45, 0.20 and 0.19 m |
| High | 144 | 3 | 3 | 51, 95, 140 | 0.47, 0.39 and 0.15 m |
| Low | 147 | 2 | 3 | 57, 92 | 0.96 and 0.32 m |

The low pass was ticked with its third loop at 347°, so its review count of 3 comes from the 300° rule. Alpha.7's
counter gives 3, 4, 3 and 3 on the same poses. 2 of the 144 photos of the high pass look too far down to have a
heading and were skipped.

**The rear pass is gone.** It came in with alpha.1, when the walk was a horseshoe that left no photo within 30° of
straight behind the bike ([Capture quality](CAPTURE-QUALITY.md#causes-ranked)). Full circles see the rear in every
loop. On the alpha.7 recording, with the bike's long axis read from where the close-up photos look, the numbers
are as follows.

| | Hub height | Saddle height | High | Low | Four passes | Rear pass |
|---|---|---|---|---|---|---|
| Photos within 45° of straight behind | 34 | 77 | 48 | 46 | 205 | 16 |
| Photos within 30° of straight behind | 22 | 51 | 29 | 36 | 138 | 10 |
| Largest hole within 60° of straight behind | 12° | 6° | 10° | 12° | | 26° |

Every twelfth of the circle around the bike has at least 4 photos in every one of the four passes. So the rear pass
added 16 photos to a direction that already had 205, and it is removed with its *Skip* button, its voice clip and
its drawing. The "Passes done" clip now plays after pass 4.

### The voice clips

20 clips were made with `tools/ios/make-voice-clips.sh`'s commands (Samantha, 175 words a minute). 8 are new,
which are `partCockpitTop`, `partCockpitFront`, `partHeadTube`, `partCassette`, `takeStep`, `stepRight`, `stepLeft`
and `raisePhone`. 12 were made again, which are `start`, `passTop`, `passHub`, `holdStill`, `allPassesDone` and the
seven other part clips. `passRear` and `partCockpit` are deleted. The app has 37 clips, one for each line of
`tools/ios/voice-phrases.tsv`.

Saving waits for the 4 s intro, and a step's clip can be longer. The part clips are 6.1 to 8.8 s long and the pass
clips 3.7 to 6.8 s. At the first close-up the "Passes done" clip and the part's clip play one after the other,
13.0 s together. While a step's clip plays, the voice of a hint such as "Move closer" cannot start
(`VoiceCues.swift:11-23`, `:65-68`). The hint still shows on screen, and the tick has its own player.

### What alpha.8 checked and what it did not

- **Tests.** `xcodebuild test` on an iPhone 18 Pro simulator runs 37 tests with 0 failures, and the unsigned device
  build that CI runs compiles. The new rules have these tests.
  - `StillPhotoTests` has 3. They cover the photo after 2 s in one place, the stop after 3 with a new start when the
    phone moves, and the wait starting again after a step, an intro or lost tracking.
  - `LoopCounterTests` has 7. They cover a full circle either way, the C shape counting nothing, the review
    counting from 300°, a stretch without photos, looking back, turning on the spot with the phone at the body and
    held out 0.4 m, a walk close around the bike and a photo that looks down.
  - `CaptureGuideTests` checks the order of the four passes and eleven parts with their ids, that the fourth pass
    leads to the close-ups, that every close-up says where to start, how far and which way, and the *Photo 2 of 5*
    line.
  - `VoiceCuesTests` checks that every step has a drawing, a caption and a clip, the first line of each close-up's
    caption, that all 37 clips are in the app and can be decoded, that each close-up's move has a clip, and that
    the tick is a short sound made in code.
- **The drawings, looked at.** All 16 were drawn to PNG files in the simulator by `testEveryGuideDraws` and looked
  at. They are the setup, the four passes and the eleven close-ups, each as the small card with its caption, as the
  large still and at a moment in the loop. On the small cards every caption is on two lines and none is cut.
- **The recording, measured.** The loop counter, the rear coverage, the gaps and the centre readings above were
  measured on the alpha.7 recording on the owner's Mac.
- **Not checked on a phone.** Nobody has run alpha.8 on a phone. Unseen or unheard are the 2 s photo in a real
  hand, the cap of 3, the stronger tap, the tick and its loudness, the wording of each close-up while standing at
  the bike, the drawings at their real size and the loop count on a walk in full circles. Nobody has raised a phone
  over the rear wheel for the cassette either, so whether the ring fills on the way up is not checked.
- **Not tested by a unit test.** The 2 s rule is tested as a rule. Its place in the recording session, which
  decides when it may fire and what the hint and the voice say, has no unit test
  (`RecordingSession.swift:262-353`).
- **Not checked on a rebuild.** Nobody has rebuilt a recording with arcs of 25° between close-up photos, with
  photos from the 2 s rule or without a rear pass. Whether the head tube's arc keeps its logo and the cassette's arc
  keeps the gaps between its cogs is not checked.

## Recording the whole bike up close (app 0.1.0-alpha.8)

This is how to record with app 0.1.0-alpha.8 so that the whole bike gets close photos and not only the close-up
parts. It is stage 1 of [the pipeline](PIPELINE.md#stage-1-record). The owner walked it once with alpha.7, in full
circles, on 2026-12-16, and the measured numbers below come from that recording. The
[pipeline baseline](PIPELINE.md#baseline-bombtrack-hook-v24) is still the alpha.2 recording, a walk at about 1.2 m
with 10 photos of the chainring and 8 of the cassette from under 0.45 m.

**Setup:**

- Take the bike out of the floor rack. Hold it with something small that does not touch the tyres, such as an axle
  stand or a prop on the non-drive side. The rack in the alpha.2 recording left a gap under the rear tyre.
- Keep 1.5 m free all the way round the bike, because every pass is a full circle.
- Set the bars straight, the front wheel in line and the drive-side crank forward and level. The alpha.2 recording
  has the bars turned 48°.
- Use even light with no sun patches, and keep the same light from the first photo to the last. The app locks
  exposure and white balance 1 s after the start (`apps/ios/BikeCapture/Capture/RecordingSession.swift:438-445`).
- Nothing may move until the recording ends.

**A test first.** Record for one minute, export the bundle and open it on the Mac before the full walk. The phone
needs about 6 GB free, which is an estimate. The alpha.7 recording is 4.05 GB for 721 photos, which is 5.6 MB a
photo, and the 724 to about 950 photos estimated below come to 4.1 to 5.3 GB.

**The walk.** Walk each of the four passes in three full circles before you tick it. The app asks for the three
loops, counts them and says "Loop two. A step closer." when a circle closes
([Loops are full circles](#loops-are-full-circles)). Walk the first loop at about 1 m, the second at about 0.75 m
and the third at about 0.5 m. Take a step and stop, and at the tap or the tick take the next step. When a photo
saves from under 0.4 m the app says "Move back" (`RecordingSession.swift:498-501`), so stay just outside that.

| Pass | What the third loop, at about 0.5 m, covers |
|---|---|
| 1, high, looking down | cockpit, top tube and the top of the saddle |
| 2, saddle height | frame, saddle and the side of the cockpit |
| 3, hub height | wheels, hubs, brakes and drivetrain |
| 4, low, looking up | bottom bracket, the underside and the derailleur from below |

Then come the eleven close-up parts as the app guides them. Stand about 2 feet (60 cm) from each part, start
where the app says and take small steps to the right, or to the left for the cockpit from the front and the head
tube. For the cassette, raise the phone a little for each photo
([Close-ups say where to stand and which way to step](#close-ups-say-where-to-stand-and-which-way-to-step)).

Expect about 725 photos or more and about 25 minutes. The numbers for the passes are measured, with alpha.7, and
the rest are estimates.

- **The four passes, measured.** The alpha.7 recording has 669 photos in 19 min 36 s in its four passes, walked in
  3, 4, 3 and 3 loops. That is 144 photos in 4 min 18 s in the high pass, 265 in 6 min 1 s at saddle height, 113
  in 4 min 14 s at hub height and 147 in 5 min 2 s in the low pass.
- **The eleven parts, estimate.** They add 55 photos at 5 each (`CaptureGuide.swift:47-70`). They take about 5 min
  42 s. That is scaled from the seven parts the owner finished with alpha.7, which took 18 to 43 s each and 31 s
  on average. Alpha.8's lines for the parts are longer, so this is not measured.
- **Photos from the 2 s rule, estimate.** A phone that stays in one place now gets a photo every 2 s, up to 3
  ([A still phone always gets a photo](#a-still-phone-always-gets-a-photo)). In the passes of the alpha.7
  recording that could add between 0 and about 230 photos. The upper end assumes the phone stood still through
  every gap of 2 s or more, which is not known.

That makes 669 + 55 = 724 photos and 19 min 36 s + 5 min 42 s = 25 min 18 s without the photos of the 2 s rule.
The alpha.7 recording itself, with its rear pass and eight parts, has 721 photos in 24 min 45 s.

**The front end rule.** Do not shoot the fork, the front wheel or the cockpit only from straight ahead or from
straight above. Come around from the side in small steps, so each photo shares most of its view with the one
before, and keep some frame or wheel in the picture. In the alpha.2 recording a second rebuild of the same photos
put 63 cameras in a different place, a median 18 mm away. 49 of them are three batches of close-ups taken from
straight ahead or from above, at 0.26 to 0.44 m, and 12 more look at the front wheel from low in front. The 40
drivetrain close-ups taken from the drive side at 0.44 m kept their cameras (investigation, "Camera check"). The
bars did not turn during that recording. The steering angle read from the photos stays within 1.2° from start to
end, so the solver misplaced those photos on a still bike. The investigation's reading, still untested, is that a
photo of a thin wheel, bars and floor gives the solver too little to tie it to the rest. Alpha.8's two cockpit
close-ups, its fork crown close-up and its head tube close-up start beside the front wheel and come around the
front in small steps for this reason.

**Why the app allows it.** In a pass the app saves a photo whenever the phone is steady and has moved 4 cm or 3°
since the last one, at most one every 0.5 s (`RecordingSession.swift:268-271`, `:297`, `FrameSelection.swift:8-13`).
From alpha.8 it also saves one when the phone has stayed in one place for 2 s (`RecordingSession.swift:272-273`).
A pass has no photo limit and no timer. It ends only when you tick it (`CaptureGuide.swift:132-140`), and only the
close-up parts tick themselves, after 5 photos (`CaptureGuide.swift:149-158`). So every loop inside the same pass
keeps saving, and its photos carry that pass's `segment` (`RecordingSession.swift:323-324`).

**What is unproven.** The alpha.7 recording of 2026-12-16 is the first with three loops in each pass. This page
has no rebuild of it, so how much the shape gains is not measured here. The loops at about 0.5 m give about
0.17 mm per pixel (investigation, suggestion 2), where the median photo of the drivetrain has 0.42 in the
[pipeline baseline](PIPELINE.md#baseline-bombtrack-hook-v24). That is more detail in the photos, and not yet a
measured gain in the model. Alpha.8 itself has not been tried on a phone
([What alpha.8 checked and what it did not](#what-alpha8-checked-and-what-it-did-not)).

**Afterwards,** while the bike is still set up:

1. Export the bundle and AirDrop it to the Mac.
2. Rebuild it with `bun run rebuild`. The alpha.2 rebuild took 21 minutes. The last step, the output zip, fails on
   bundles over 2 GB after the model and the report are on disk ("Bundles over 2 GB" in the
   [roadmap](../ROADMAP.md)). The alpha.7 recording's bundle is 4.05 GB.
3. Run [the scorecard](PIPELINE.md#the-scorecard). Its stage 1 rows show a part with few close photos, and its
   stage 2b rows show a batch of misplaced close-ups, before the bike goes back in the rack. The scorecard needs a
   `crop.json` for the new rebuild and, for the outline rows, cut-outs. Both still come from one-off steps
   ([pipeline, stage 3](PIPELINE.md#stage-3-web-model) and [stage 4](PIPELINE.md#stage-4-surface-from-the-photos)).

## Order of work

1. **Tick times and close-up flags** (smallest; the rebuild can use them right away).
2. **Segmented flow and guided close-ups**, with the new copy, clips and cue rules.
3. **Corner guide.**

Each ships as its own alpha (`0.1.0-alpha.3`, …), so the owner can record between them.

## Decisions (owner, 2026-12-14)

1. **Close-up parts:** all six above, including the new `crankset` and `front-brake`. (Eight from alpha.6, eleven from alpha.8.)
2. **The *Close-up* shutter goes.** Timed close-ups replace it.
3. **Saving pauses during the 4 s intros.**
4. **Start with 5 photos per part, a 0.6 s hold and a 0.4 m floor**, then tune them on the next recording.
5. **The corner guide is line drawings in code**, not video loops.

## Sources

- Apple, [Meet Object Capture for iOS](https://developer.apple.com/videos/play/wwdc2023/10191/) (WWDC23) and the
  [Scanning objects using Object Capture](https://developer.apple.com/documentation/realitykit/scanning-objects-using-object-capture)
  sample (its tutorial views and clips read from a public fork,
  [sfomuseum/ios-guided-capture](https://github.com/sfomuseum/ios-guided-capture): `TutorialVideoView.swift`,
  `OnboardingTutorialView+LocalizedString.swift`, `FeedbackMessages.swift`).
- Apple, [ObjectCaptureView](https://developer.apple.com/documentation/realitykit/objectcaptureview).
- Apple HIG: [Augmented reality](https://developer.apple.com/design/human-interface-guidelines/augmented-reality),
  [Motion](https://developer.apple.com/design/human-interface-guidelines/motion),
  [Playing haptics](https://developer.apple.com/design/human-interface-guidelines/playing-haptics).
- Apple, [accessibilityReduceMotion](https://developer.apple.com/documentation/swiftui/environmentvalues/accessibilityreducemotion),
  [AccessibilityNotification.Announcement](https://developer.apple.com/documentation/accessibility/accessibilitynotification/announcement),
  [PhaseAnimator](https://developer.apple.com/documentation/swiftui/phaseanimator),
  [AVPlayerLooper](https://developer.apple.com/documentation/avfoundation/avplayerlooper).
- Polycam: [How to Use Guided Mode](https://learn.poly.cam/hc/en-us/articles/35619450890132-How-to-Use-Guided-Mode-in-Polycam),
  [How to Use Object Mode](https://learn.poly.cam/photo-mode).
- Luma AI: [Fabbaloo hands-on](https://www.fabbaloo.com/news/hands-on-with-the-luma-nerf-3d-scanner-app) (2022, rings at three heights),
  [Tom's Guide walkthrough](https://www.tomsguide.com/how-to/how-to-take-3d-captures-smartphone-luma-ai).
- Scaniverse (Niantic Spatial): [Scanning techniques](https://nianticspatial.com/docs/scaniverse/techniques/).
- KIRI Engine: [Timer Mode](https://www.kiriengine.app/blog/kiri-engine-launches-the-timer-mode-to-automate-3d-scanning).
