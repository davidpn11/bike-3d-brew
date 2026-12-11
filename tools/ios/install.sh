#!/usr/bin/env bash
# Build Bike Capture, sign it for your phone and install it (bun run ios:install).
# Settings come from apps/ios/.local.env (gitignored) or the environment:
#   BIKE_TEAM_ID    your Personal Team ID (Xcode → Settings → Apple Accounts → your team)
#   BIKE_BUNDLE_ID  a bundle id unique to your team, e.g. com.<you>.bikecapture
#   BIKE_DEVICE     optional device UDID; default: the first available paired iPhone
set -euo pipefail
cd "$(dirname "$0")/../../apps/ios"
[[ -f .local.env ]] && source .local.env
: "${BIKE_TEAM_ID:?set BIKE_TEAM_ID in apps/ios/.local.env}"
: "${BIKE_BUNDLE_ID:?set BIKE_BUNDLE_ID in apps/ios/.local.env}"
device="${BIKE_DEVICE:-$(xcrun devicectl list devices 2>/dev/null | awk '/physical/ && /available|connected/ { for (i = 1; i <= NF; i++) if ($i ~ /^[0-9A-F]{8}-[0-9A-F]{16}$/) { print $i; exit } }')}"
[[ -n "$device" ]] || { echo "No iPhone found: plug it in, unlock it and trust this Mac." >&2; exit 1; }

label=$(awk '/BikeCaptureVersionLabel/ { print $2 }' project.yml)
echo "==> Building Bike Capture ${label:-} for $device"
xcodegen generate --quiet
xcodebuild -project BikeCapture.xcodeproj -scheme BikeCapture -configuration Debug \
  -destination "id=$device" -derivedDataPath build -allowProvisioningUpdates \
  DEVELOPMENT_TEAM="$BIKE_TEAM_ID" PRODUCT_BUNDLE_IDENTIFIER="$BIKE_BUNDLE_ID" build -quiet
echo "==> Installing"
xcrun devicectl device install app --device "$device" build/Build/Products/Debug-iphoneos/BikeCapture.app >/dev/null
# Launching fails while the phone is locked; the app is installed either way.
xcrun devicectl device process launch --device "$device" "$BIKE_BUNDLE_ID" >/dev/null 2>&1 \
  && echo "==> Installed and opened ${label:-}" || echo "==> Installed ${label:-}. Unlock the phone and open Bike Capture."
