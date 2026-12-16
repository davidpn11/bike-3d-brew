# Bike Capture (iOS)

SwiftUI app that records posed camera frames and LiDAR depth for a 3D rebuild on the Mac.

For a full-detail rebuild from the capture bundle, see [Object Capture on the Mac](../../docs/RECONSTRUCTION.md#object-capture-on-the-mac).

Requirements: iPhone/iPad **with LiDAR** (Pro models), iOS 18+, and the newest Xcode (16 is the floor; new iPhones need the current release). Command-line setup is [below](#command-line-setup).

```sh
brew install xcodegen
cd apps/ios
xcodegen generate
open BikeCapture.xcodeproj   # pick your team under Signing & Capabilities, run on the phone
```

## Install on your iPhone (one command)

Plug the phone in (or have it on the same Wi-Fi after the first pairing), unlock it, then from the repo root:

```sh
bun run ios:install
```

It generates the project, builds and signs Bike Capture for the first available iPhone, installs it and opens it. Your
signing settings live in `apps/ios/.local.env` (gitignored), created once:

```sh
BIKE_TEAM_ID=XXXXXXXXXX                    # Xcode → Settings → Apple Accounts → your team
BIKE_BUNDLE_ID=com.<yourname>.bikecapture  # unique to your team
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

A recording folder holds JPEGs in `images/`, LiDAR depth and confidence in `depth/`, camera poses in
`poses.json`, and `manifest.json`. **Export capture bundle** adds browser-sized JPEGs in `photos/`.
Keep captures outside the repo.

## Testing

- The Simulator can open the library and run unit tests. Recording needs a real iPhone or iPad with LiDAR.
- Simulator tests cover frame selection, the manual checklist, how the phone is held (upright, lens-down, landscape
  or flat), the loop count of a pass, and voice cue timing and assets. From `apps/ios`, run the following commands.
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

1. Put the bike on a plain matte floor in shade or overcast light, at least 1 m from walls, front wheel straight. A stand can anchor the rear wheel.
   Leave room on both sides and in front. Keep the bike still throughout the recording.
2. Tap **+**, name the bike, then tap **Start recording**. The app saves JPEG frames with LiDAR
   depth and camera poses about twice per second while you move and tracking is good. When tracking
   is limited, saving pauses and the screen tells you why. Keep walking after tracking returns.
3. Walk three horseshoe passes at hub height, at saddle height, and from above. Start beside the
   rear wheel on one side, walk slowly around the front, and finish beside the rear wheel on the other side.
   Then walk a **low pass** (crouch, look up at the underside) and, if the stand allows, a **rear pass**.
   From 0.1.0-alpha.7 the app asks for three loops in each of the first four passes, each a step closer, and
   counts them on screen and by voice.
   Tap **✓ Pass … done** or check the matching row in **Checklist**. Tap a checked row to undo it.
   About a second after recording starts the app locks exposure and white balance (autofocus stays
   continuous) and releases them on Finish or Cancel. Diagnostics show "Exposure locked".
4. Use **Close-up** to save an extra frame of the fork crown, dropouts, rear derailleur, or cockpit.
   The shutter takes a full-resolution still (`captureHighResolutionFrame`, `"highRes": true` in `poses.json`),
   falling back to the stream frame if that fails. Closer than 0.4 m (LiDAR median at the image centre) it
   warns "Too close for focus, step back" and saves nothing; tap again within 5 s to save anyway.
   Check each part off yourself. Recorded voice clips play by default. Use the speaker icon to mute them.
5. Tap **Finish** when you're done. It asks for confirmation below 20 frames. You can also tap **Cancel**
   and keep the frames already saved. Tap the counter to see tracking and LiDAR diagnostics.
6. Choose **Export capture bundle** and AirDrop the zip to your Mac. Follow the demo guide to rebuild
   it on the Mac, then open the rebuilt bundle in the viewer. [Demo capture and Mac rebuild](../../docs/DEMO-CAPTURE.md#4-rebuild-at-full-detail-on-the-mac)

The bottom-left label shows the installed app version. Keep `MARKETING_VERSION` numeric and bump
the alpha number in `BikeCaptureVersionLabel` in `project.yml` for every new build handed to the owner
(`0.1.0-alpha.0`, `0.1.0-alpha.1`, `0.1.0-alpha.2`, and so on). Regenerate and commit `BikeCapture/Info.plist`.
Exported recordings include the capture version in `manifest.app`.

Voice clips are generated from `tools/ios/voice-phrases.tsv`. After editing the phrases, run
`tools/ios/make-voice-clips.sh` from the repo root on a Mac and commit the updated AAC clips.

Use the `com.bike3dbrew.capture` subsystem in Console on a connected device to see capture and voice logs.
