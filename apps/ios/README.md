# Bike Capture (iOS)

SwiftUI app that captures a bike with Apple Object Capture and reconstructs it on device.

For a full-detail rebuild from the original HEIC photos, see [Object Capture on the Mac](../../docs/RECONSTRUCTION.md#object-capture-on-the-mac).

Requirements: iPhone/iPad **with LiDAR** (Pro models), iOS 18+, and the newest Xcode (16 is the floor; new iPhones need the current release). Command-line setup is [below](#command-line-setup).

```sh
brew install xcodegen
cd apps/ios
xcodegen generate
open BikeCapture.xcodeproj   # pick your team under Signing & Capabilities, run on the phone
```

## Command-line setup

**Tools.** The project has no CocoaPods or Swift packages; everything comes from Apple's SDK.

| Tool | Why | Install |
|---|---|---|
| **Xcode** (newest release) | SDK, signing, `xcodebuild`, `devicectl`, Simulator. The newest iPhones need the newest Xcode: README's "16+" is the floor, not enough for an iPhone 18 Pro | `xcodes` below, or the Mac App Store |
| `xcodes` + `aria2` | install and switch Xcode versions from the terminal (aria2 makes the download much faster) | `brew install xcodes aria2` |
| `xcodegen` | generates `BikeCapture.xcodeproj` from `project.yml` (the project file is not committed) | `brew install xcodegen` |
| `xcbeautify` | readable `xcodebuild` output | `brew install xcbeautify` |

**One-time setup:**

```sh
brew install xcodes aria2 xcodegen xcbeautify
xcodes install --latest                  # asks for your Apple ID; installs to /Applications/Xcode-<version>.app
sudo xcode-select -s "$(ls -d /Applications/Xcode*.app | sort -V | tail -1)"
xcodebuild -runFirstLaunch
xcodebuild -downloadPlatform iOS         # device support + the iOS Simulator runtime
```

Then open Xcode once, add your Apple ID (Settings → **Apple Accounts** in Xcode 27, or Signing & Capabilities → Team → **Add an Account…**), and copy your **Team ID** from there. Free
"Personal Team" accounts work. Put it in your shell profile, so command-line builds sign without touching
`project.yml`:

```sh
# ~/.zshrc
export BIKE_TEAM_ID=XXXXXXXXXX                    # Xcode → Settings → Apple Accounts → your team
export BIKE_BUNDLE_ID=com.<yourname>.bikecapture  # must be unique to your team
export BIKE_DEVICE="<your iPhone's name>"         # as shown by `xcrun devicectl list devices`
```

**Phone, once:** connect it by cable, tap **Trust**, and turn on Settings → Privacy & Security → **Developer
Mode**. After that first pairing, `devicectl` also works over Wi-Fi when the phone and the Mac are on the
same network.

**Build, install and launch from the terminal:**

```sh
cd apps/ios && xcodegen generate
xcrun devicectl list devices                       # the phone should show as available (paired)
xcodebuild -project BikeCapture.xcodeproj -scheme BikeCapture -configuration Debug \
  -destination "platform=iOS,name=$BIKE_DEVICE" -derivedDataPath build -allowProvisioningUpdates \
  DEVELOPMENT_TEAM="$BIKE_TEAM_ID" PRODUCT_BUNDLE_IDENTIFIER="$BIKE_BUNDLE_ID" build | xcbeautify
xcrun devicectl device install app --device "$BIKE_DEVICE" build/Build/Products/Debug-iphoneos/BikeCapture.app
xcrun devicectl device process launch --device "$BIKE_DEVICE" "$BIKE_BUNDLE_ID"
```

The first install from a free account still needs Settings → General → VPN & Device Management → **Trust**
on the phone. Free-account apps stop opening after 7 days; run the three commands again to renew.

**Copy captures off the phone without AirDrop.** Bikes live in the app's `Documents/Bikes/<id>/`:

```sh
xcrun devicectl device info files --device "$BIKE_DEVICE" --domain-type appDataContainer \
  --domain-identifier "$BIKE_BUNDLE_ID" --subdirectory Documents/Bikes
xcrun devicectl device copy from --device "$BIKE_DEVICE" --domain-type appDataContainer \
  --domain-identifier "$BIKE_BUNDLE_ID" --source Documents/Bikes/<id> --destination ~/Downloads/<name>
```

That folder holds `model.usdz`, `poses.json` and the HEIC `images/`. You can drop `model.usdz` straight onto the
viewer. For close-up photos, use the app's **Export capture bundle**: it adds the manifest and JPEG `photos/`.
Keep captures outside the repo.

## Testing

- **The Simulator cannot capture.** Object Capture needs the camera and LiDAR, which the iOS Simulator does not
  have (`ObjectCaptureSession.isSupported` is false there). The capture → build-model path can only be tested on
  a real Pro iPhone.
- **Simulator unit tests** cover checklist bookkeeping and voice cue timing. From `apps/ios`, run:
  ```sh
  xcodegen generate
  xcrun simctl list devices available
  xcodebuild test -project BikeCapture.xcodeproj -scheme BikeCapture \
    -destination "platform=iOS Simulator,name=<simulator name>"
  ```
- **Planned Simulator UI tests** will seed a synthetic bike with a model, poses, and photos, then drive
  the library, bike detail screen, and bundle export. See *iOS UI tests on the Simulator* in the roadmap.
- **On your iPhone**, follow the manual capture steps in [docs/DEMO-CAPTURE.md](../../docs/DEMO-CAPTURE.md).

## Capturing a bike

1. Set up the bike on a plain matte floor with soft, even light. A trainer or stand can anchor
   the rear wheel. Leave space on both sides and in front. Expect less coverage behind the bike.
2. Tap **+**, name the bike, and choose **Object mode** for automatic background removal or **Area mode** to crop later in the viewer.
3. In Object mode, fit the box around the bike and keep the stand outside it. Tap **Start capture**.
   Make three horseshoe passes at hub height, at saddle height, and from above. Start beside the
   rear wheel on one side, walk slowly around the front, and finish beside the rear wheel on the other side.
4. Tap **✓ Pass … done** after each pass, or check it in **Checklist**. Tap a checked row to undo
   it. Use the same checklist for close-ups of the fork crown, dropouts, rear derailleur, and
   cockpit. The app speaks directions and capture feedback by default. Tap the speaker icon to
   mute or unmute it. **Finish** is always available during capture and asks for confirmation below 20 shots.
5. **Build 3D model** (keep the app in the foreground for a few minutes).
6. **View in 3D / AR**, or **Export capture bundle** → AirDrop to your computer → drop the
   zip / `model.usdz` onto the web viewer to add areas and sales comments.

Shiny paint and chrome reconstruct poorly; a light dulling/scanning spray helps if allowed, as
does a polarizing filter and diffuse light. No turntable: on-device Object Capture tracks the
camera against the room, so the bike must stay still (a turntable set needs the Mac pipeline).

The exported zip also holds `photos/*.jpg`, 2048 px upright JPEG copies of the HEICs, so the web
viewer shows close-ups without decoding HEIC.

Status: written in a Linux cloud session and compiled in CI (`.github/workflows/ios.yml`);
not yet run on a device. See `docs/ARCHITECTURE.md` → Open questions.

For capture diagnostics, tap the shot counter to show the phase, total shots, Object Capture and
manual pass counts, and camera tracking state. On a connected device, stream the capture logs with:

```sh
log stream --predicate 'subsystem == "com.bike3dbrew.capture"'
```

If a capture fails or is cancelled after photos were taken, it remains in the library as a failed
record; **Build 3D model** can still reconstruct from its saved images.
