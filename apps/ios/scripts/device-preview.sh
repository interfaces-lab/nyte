#!/bin/sh
# Builds the preview variant in Release and installs it on a connected iPhone, over a cable or Wi-Fi.
# DEVICE is the iPhone's name or UDID from `xcrun devicectl list devices`.
set -eu

: "${DEVICE:?Set DEVICE to the iPhone name or UDID from xcrun devicectl list devices}"

export APP_VARIANT=preview LANG=en_US.UTF-8 LC_ALL=en_US.UTF-8

NYTE_RELEASE_VERSION=$(sh scripts/preview-version.sh)
export NYTE_RELEASE_VERSION
echo "Building Nyte Preview $NYTE_RELEASE_VERSION"

pnpm canvas:build
expo prebuild --platform ios --clean

if printf '%s' "$DEVICE" | grep -Eq '^[0-9A-Fa-f]{8}-[0-9A-Fa-f]{16}$|^[0-9A-Fa-f-]{36}$'; then
  destination="id=$DEVICE"
else
  destination="platform=iOS,name=$DEVICE"
fi

xcodebuild -workspace ios/NytePreview.xcworkspace -scheme NytePreview -configuration Release \
  -destination "$destination" -derivedDataPath ios/build -allowProvisioningUpdates build

xcrun devicectl device install app --device "$DEVICE" ios/build/Build/Products/Release-iphoneos/NytePreview.app
xcrun devicectl device process launch --device "$DEVICE" dev.nyte.ios.preview >/dev/null 2>&1 ||
  echo "Installed. Unlock the iPhone and open Nyte Preview."
