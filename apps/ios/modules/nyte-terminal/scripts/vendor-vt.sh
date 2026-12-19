#!/bin/sh
# After updating ghostty-vt.json, run this on a Mac and commit ios/Vendor.
set -eu

module=$(cd "$(dirname "$0")/.." && pwd)
pin="$module/../../../../ghostty-vt.json"
tag=$(plutil -extract tag raw "$pin")
version=${tag#vt-}
sha=$(plutil -extract xcframeworkSha256 raw "$pin")
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

cd "$work"
curl -fsSL --retry 3 -o vt.zip \
  "https://release.files.ghostty.org/libghostty-vt/$version/ghostty-vt-$version.xcframework.zip"
printf '%s  vt.zip\n' "$sha" | shasum -a 256 -c -

# Rebuild only the wrapper so its Info.plist doesn't advertise the macOS slice.
unzip -q vt.zip 'ghostty-vt.xcframework/ios-arm64/*' 'ghostty-vt.xcframework/ios-arm64-simulator/*'
device=ghostty-vt.xcframework/ios-arm64
simulator=ghostty-vt.xcframework/ios-arm64-simulator
xcodebuild -create-xcframework \
  -library "$device/libghostty-vt-fat.a" -headers "$device/Headers" \
  -library "$simulator/libghostty-vt-fat.a" -headers "$simulator/Headers" \
  -output GhosttyVt.xcframework

mkdir -p "$module/ios/Vendor"
rsync -a --delete GhosttyVt.xcframework/ "$module/ios/Vendor/GhosttyVt.xcframework/"
