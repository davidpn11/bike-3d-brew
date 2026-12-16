# Recording workflow: segmented passes, guided close-ups, a corner guide

A proposal for the iPhone app's recording screen, from the owner's first recording with app 0.1.0-alpha.2.
App versions 0.1.0-alpha.3 to alpha.7 built it, with the differences listed under [What alpha.4 built](#what-alpha4-built),
[What alpha.5 built](#what-alpha5-built), [What alpha.6 changed](#what-alpha6-changed) and
[What alpha.7 changed](#what-alpha7-changed), and the [roadmap](../ROADMAP.md#milestone-4-ios-app-depth) has the items still open.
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

From alpha.7 pass 1 says "Pass one. Phone at hub height, level. Three loops, each a step closer." and pass 4 says
"Pass four. Crouch, phone at knee height, tilted up. Flipping it lens down is fine. Three loops again." Passes 2
and 3 keep their lines and end with "Three loops again." too
(`tools/ios/voice-phrases.tsv:3-6`, [What alpha.7 changed](#what-alpha7-changed)).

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
([What alpha.6 changed](#what-alpha6-changed)).

**Distance 0.4–0.7 m** (LiDAR median at the image centre). The 0.4 m floor comes from alpha.0's video frames (the
soft ones were cockpit close-ups at 0.2–0.35 m); alpha.2's photos under 0.4 m look sharp, so the floor may come down
after a check on those frames (decision 4). Over 0.7 m it's another pass frame. At this distance
the rest of the bike stays in view, which keeps tracking; Scaniverse's advice is the same: *"Avoid capturing only
tight close-ups without wider references."*

**Five photos in a plus:** the part centred, then the phone about 10 cm left, right, up and down, the part
kept centred (about 11° apart at 0.5 m). The existing rule (≥ 4 cm or 3° from the last photo) stops repeats.

**Timed by holding still, not by a countdown:** a ring around a centre reticle fills while the phone is steady
(today's thresholds). After **0.6 s** steady the photo is taken, with the usual tap. Moving empties the ring.
Under 0.4 m the ring doesn't start and the hint says "Too close for focus"; it no longer needs a second tap to override.

**How the app knows a close-up is done:** the part has 5 photos tagged with its segment, each steady and between
0.4 and 0.7 m. Then the part ticks itself, a success haptic plays, the voice says "Done. Next, the cockpit.", and
the next part's intro starts. *Next part* ends early (the part stays unticked if it has fewer than 3 photos),
*Skip* moves on without ticking it.

**What the app shows:** the corner guide (the part highlighted on a bike outline, the plus pattern), the
reticle and ring in the centre, and the hint "Close-up 2 of 6 · Crankset · 3 of 5". Buttons: *Next part* and
*Finish*. The separate *Close-up* shutter goes (decision 2).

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
| `holdStill` | – | – | ✓ | – | **–** | – | the ring shows it |
| `slowDown` | – | – | – | – | – | – | dropped (can't fire) |
| `moveBack` (< 0.4 m) | – | – | ✓ | – | **–** | – | `tooCloseForFocus` before saving instead |
| `moveCloser` | – | – | ✓ > 3.8 m | – | ✓ > 0.7 m | – | threshold per segment |
| `keepInView` (no centre depth) | – | – | ✓ | – | **–** | – | small glossy parts give no depth |
| `tooCloseForFocus` | – | – | – | – | ✓ < 0.4 m | – | |
| `turnToPortrait` *(alpha.7)* | – | ✓ | ✓ | ✓ | ✓ | – | after 1 s in landscape; saving goes on ([What alpha.7 changed](#what-alpha7-changed)) |
| `loopTwo`, `loopThree`, `loopFour` *(alpha.7)* | – | – | ✓ a loop ends | – | – | – | passes 1 to 4 only; "Loop two. A step closer." and so on ([Loops in passes 1 to 4](#loops-in-passes-1-to-4)) |
| `trackingLost` | – | ✓ | ✓ | ✓ | → | – | in close-ups: "Tracking lost. Step back so more of the bike shows." |
| `trackingBack` | – | ✓ | ✓ | ✓ | ✓ | – | |
| `lowStorage` | – | ✓ | ✓ | ✓ | ✓ | – | |
| `stop` | – | – | – | – | – | ✓ Finish | |
| Light tap per photo | – | – | ✓ | – | ✓ | – | |
| Success haptic *(new)* | – | – | ✓ pass tick | – | ✓ part done | – | `UINotificationFeedbackGenerator(.success)` |

Saving is paused during intros, Setup and Review, so walk and hold cues can't fire there. `turnToPortrait` does not
depend on saving, so it can fire in an intro, after the step's clip (`RecordingSession.swift:398`,
`VoiceCues.swift:11-22`).

From alpha.7 the voice has six priority levels, and a clip never interrupts one of the same or a higher level
(`VoiceCues.swift:11-22`, `:53-56`). From the top they are:

1. `stop`
2. `trackingLost` and `lowStorage`
3. `start` and `trackingBack`
4. the step clips, `passDone`, the part's "Done." and `allPassesDone`
5. the loop clips
6. the hints, such as `holdStill`, `moveBack` and `turnToPortrait`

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
  steady, in a close-up after 0.6 s in range, when the ring is full. There is nothing to wait for after it.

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
  pose with normal tracking counts (`RecordingSession.swift:248-249`).
- **Landscape gets a hint, and saving goes on.** After 1 s in landscape during a pass or a close-up, the hint says
  *Turn the phone to portrait* and the new clip `turnToPortrait` says the same, at most every 6 s like the other
  cues (`RecordingSession.swift:397-401`, `CaptureScreen.swift:51-52`, `VoiceCues.swift:55`). The 1 s wait is there
  because turning the phone lens-down passes through landscape. A landscape photo is valid data and is saved like
  any other. Setup, the review and a flat phone get no hint.
- **Lens-down is fine, and the screen follows.** On an iPhone held lens-down the overlay turns by 180° so it reads
  the right way up, with the hints, the buttons, the checklist, the review and the corner guide
  (`RecordingSession.swift:395-396`, `CaptureScreen.swift:28-63`). The camera preview does not turn, and the
  close-up ring still starts at the top (`CaptureScreen.swift:206`). An iPad turns its whole interface itself
  (`apps/ios/project.yml:40`).
- **Pass 4 no longer asks for an upright phone.** The voice says "Pass four. Crouch, phone at knee height, tilted
  up. Flipping it lens down is fine. Three loops again." The checklist says "Crouch, phone at knee height, tilted up. Flipping it
  lens-down is fine. The lenses sit about 10 cm lower." (`CaptureGuide.swift:34`). The corner caption says *Knee
  height, tilt up / Lens-down is fine*, and the crossed-out upside-down phone in the drawing is now a plain small
  lens-down phone (`CornerGuideView.swift:53`, `:200-201`). The 10 cm is an estimate from the phone's size, with the
  lenses near the top edge of a phone about 15 to 16 cm tall, and is not measured.

The proposal kept the phone upright because no other capture app turns it over
([How other capture apps coach](#how-other-capture-apps-coach)). The owner's alpha.2 low pass was shot lens-down
anyway, and its poses carry the orientation ([What went wrong](#what-went-wrong-in-the-owners-alpha2-recording)).
So alpha.7 allows the hold and makes the screen readable in it.

### Loops in passes 1 to 4

The owner asked for the app to count loops and to suggest three, with two to four being fine. A loop is one walk
around the front of the bike, from beside the rear wheel on one side to beside it on the other. The walk back is
the next loop, a step closer to the bike.

- **The app asks for three and shows the count.** In passes 1 to 4 the hint starts with the loop being walked. It
  reads *Loop 1 of 3*, then *Loop 2 of 3*, then *Loop 3 of 3, then tick the pass*, and *Loop 4, then tick the
  pass* if you go on (`CaptureGuide.swift:95-101`, `CaptureScreen.swift:307`). The text of each of those passes ends
  with *Three loops, each a step closer.*, and the pass 1 clip says it too. The clips of passes 2 to 4 end with "Three loops again."
  (`CaptureGuide.swift:27-34`, `tools/ios/voice-phrases.tsv:3-6`). The rear pass is one arc and the close-ups are holds, so they have no loops
  (`CaptureGuide.swift:51-52`).
- **The voice names each new loop.** When a loop ends the app says "Loop two. A step closer.", then "Loop three,
  the last one. Closer again.", then "Loop four. Tick the pass after this one.", and nothing after that
  (`tools/ios/voice-phrases.tsv:25-27`, `VoiceCues.swift:24-28`). These clips sit one level under the step clips
  and one over the hints, so "Move back" cannot swallow them (`VoiceCues.swift:11-22`). If a louder clip is
  playing, the app tries again on the next photos (`RecordingSession.swift:404-409`).
- **The tick stays manual.** You can tick a pass at any count (`CaptureGuide.swift:109-117`). The review shows
  *N frames · K loops* for each of passes 1 to 4. A pass ticked with fewer than 2 loops shows in orange with
  *Go back*, and going back unticks it, so its button ticks it again (`CaptureScreen.swift:223-238`, `:252-257`,
  `CaptureGuide.swift:89`, `:139-143`). The review counts a loop as soon as it is wide enough, and the hint and the
  voice move on only when the loop ends (`CaptureGuide.swift:87-93`).
- **The count is not saved.** It is shown and spoken, and the checklist in the bundle has no loop field
  (`CaptureGuide.swift:145-152`).

The numbers are `suggestedLoops` 3, `enoughLoops` 2 and `voicedLoops` 4 (`CaptureGuide.swift:22-26`).

**How it counts.** The counter is `LoopCounter.swift`. It uses only the ARKit camera pose of each saved photo
(`RecordingSession.swift:320`) and does not know where the bike is. It follows the direction the phone faces in the
floor plane and how far the phone has walked sideways. Photos that look nearly straight down or up are skipped.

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
  unit test (`RecordingSession.swift:392-402`). The alert for under 20 frames is a system alert outside the overlay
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
`loopThree` and `loopFour` are new. The pass 4 clip is now 6.7 s long, and the pass 1 clip 4.8 s, so both talk past
the 4 s intro, and a hint such as "Move back" waits until they end (`tools/ios/voice-phrases.tsv:3-6`, `:21`, `:25-27`, with the audio in
`apps/ios/BikeCapture/Resources/Voice/`).

## Recording the whole bike up close (app 0.1.0-alpha.5)

This is a way to record with app 0.1.0-alpha.5 or later as built, so that the whole bike gets close photos and not
only the close-up parts. Alpha.5 has six close-up parts and alpha.6 has eight
([What alpha.6 changed](#what-alpha6-changed)), and the counts below are for eight. It is stage 1 of
[the pipeline](PIPELINE.md#stage-1-record). The alpha.2 recording is a walk at
about 1.2 m with 10 photos of the chainring and 8 of the cassette from under 0.45 m
([pipeline baseline](PIPELINE.md#baseline-bombtrack-hook-v24)).

**Setup:**

- Take the bike out of the floor rack. Hold it with something small that does not touch the tyres, such as an axle
  stand or a prop on the non-drive side. The rack in the alpha.2 recording left a gap under the rear tyre.
- Keep 1.5 m free on every side, behind the bike too.
- Set the bars straight, the front wheel in line and the drive-side crank forward and level. The alpha.2 recording
  has the bars turned 48°.
- Use even light with no sun patches, and keep the same light from the first photo to the last. The app locks
  exposure and white balance 1 s after the start (`apps/ios/BikeCapture/Capture/RecordingSession.swift:415-423`).
- Nothing may move until the recording ends.

**A test first.** Record for one minute, export the bundle and open it on the Mac before the full walk. The
segmented flow has one real recording in these docs so far, the alpha.5 test of 2026-12-15 with 212 photos in 7.5
minutes ([What alpha.6 changed](#what-alpha6-changed)). The phone needs about 6 GB free. That is an estimate, scaled
from the alpha.2 bundle of 2.8 GB for 474 photos
([Capture quality](CAPTURE-QUALITY.md#web-model-v6-the-alpha2-recording-published)), which gives about 5.5 GB for
the 932 photos estimated below.

**The walk.** Walk each of passes 1 to 4 in three loops before you tick it. A loop is one walk around the front of
the bike, and the walk back is the next loop. Alpha.7 asks for the three loops and counts them
([Loops in passes 1 to 4](#loops-in-passes-1-to-4)). With alpha.5 or alpha.6, count them yourself. Walk the first
loop at about 1 m, the second at about 0.75 m and the third at about 0.5 m in steps of 10 cm, with a stop for the
tap at each step. When a photo saves from under 0.4 m the app says "Move back"
(`RecordingSession.swift:477-480`), so stay just outside that.

| Pass | What the third loop, at about 0.5 m, covers |
|---|---|
| 1, hub height | wheels, hubs, brakes and drivetrain |
| 2, saddle height | frame, saddle and the side of the cockpit |
| 3, high, looking down | cockpit, top tube and the top of the saddle |
| 4, low, looking up | bottom bracket, the underside and the derailleur from below |

Then walk pass 5 (rear) and the eight close-up parts as the app guides. Expect about 930 photos and about 25
minutes. Both are estimates, from four numbers:

- The alpha.2 walk saved 372 photos in its five passes (the table under
  [What went wrong](#what-went-wrong-in-the-owners-alpha2-recording)). That stands for the first loops and the rear
  pass.
- The third loops, at about 0.5 m, add about 260 (investigation, suggestion 2).
- The second loops, at about 0.75 m, are not measured. The estimate assumes they add about as many as the third
  loops, so about 260.
- The eight parts add 40, at 5 photos each (`CaptureGuide.swift:39-55`).

That makes 372 + 260 + 260 + 40 = 932, or 922 with alpha.5's six parts. At the alpha.2 pace of 474 photos in
9 min 51 s, which is 1.25 s a photo, 932 photos alone take about 19 minutes. The total of about 25 minutes adds
6 minutes for everything between the photos, and that margin is an estimate, not measured.

**The front end rule.** Do not shoot the fork, the front wheel or the cockpit only from straight ahead or from
straight above. Come around from the side in small steps, so each photo shares most of its view with the one
before, and keep some frame or wheel in the picture. In the alpha.2 recording a second rebuild of the same photos
put 63 cameras in a different place, a median 18 mm away. 49 of them are three batches of close-ups taken from
straight ahead or from above, at 0.26 to 0.44 m, and 12 more look at the front wheel from low in front. The 40
drivetrain close-ups taken from the drive side at 0.44 m kept their cameras (investigation, "Camera check"). The
bars did not turn during that recording. The steering angle read from the photos stays within 1.2° from start to
end, so the solver misplaced those photos on a still bike. The investigation's reading, still untested, is that a
photo of a thin wheel, bars and floor gives the solver too little to tie it to the rest.

**Why the app allows it.** In a pass the app saves a photo whenever the phone is steady and has moved 4 cm or 3°
since the last one, at most one every 0.5 s (`RecordingSession.swift:261-264`, `:289`, `FrameSelection.swift:8-13`).
A pass has no photo limit and no timer. It ends only when you tick it (`CaptureGuide.swift:109-115`), and only the
close-up parts tick themselves, after 5 photos (`CaptureGuide.swift:126-135`). So every loop inside the same pass
keeps saving, and its photos carry that pass's `segment` (`RecordingSession.swift:314-315`).

**What is unproven.** No recording with three loops exists, so nobody has measured how much the shape gains. The
loops at about 0.5 m give about 0.17 mm per pixel (investigation, suggestion 2), where the median photo of the
drivetrain has 0.42 today ([pipeline baseline](PIPELINE.md#baseline-bombtrack-hook-v24)).
That is more detail in the photos, and not yet a measured gain in the model. The app's loop count has not been
tried on a phone either ([What is checked and what is not](#what-is-checked-and-what-is-not)).

**Afterwards,** while the bike is still set up:

1. Export the bundle and AirDrop it to the Mac.
2. Rebuild it with `bun run rebuild`. The alpha.2 rebuild took 21 minutes. The last step, the output zip, fails on
   bundles over 2 GB after the model and the report are on disk ("Bundles over 2 GB" in the
   [roadmap](../ROADMAP.md)).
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

1. **Close-up parts:** all six above, including the new `crankset` and `front-brake`. (Eight from alpha.6.)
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
