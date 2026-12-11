#!/bin/bash
set -euo pipefail

tool_dir="$(cd -- "$(dirname -- "$0")" && pwd)"
voice_dir="$tool_dir/../../apps/ios/BikeCapture/Resources/Voice"
scratch="$(mktemp -d)"
trap 'rm -rf -- "$scratch"' EXIT

mkdir -p "$voice_dir"
while IFS=$'\t' read -r name phrase; do
    say -v "${BIKE_CAPTURE_VOICE:-Samantha}" -r 175 -o "$scratch/$name.aiff" "$phrase"
    afconvert -f m4af -d aac -b 64000 "$scratch/$name.aiff" "$scratch/$name.m4a"
    mv "$scratch/$name.m4a" "$voice_dir/$name.m4a"
done < "$tool_dir/voice-phrases.tsv"
