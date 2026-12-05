#!/bin/sh
# Builds ios/Frameworks/NyteTailscaleCore.xcframework from go/: Tailscale's
# tsnet as a static library for the iPhone and for both Simulator
# architectures.
#
# It needs Xcode and Go. Without Go on PATH, as on an EAS builder, it
# downloads the pinned toolchain and checks its SHA-256 first.
#
# The build is skipped when nothing it depends on has changed. FORCE=1
# builds anyway.
#
#   sh modules/nyte-tailscale/scripts/build-core.sh
set -eu

GO_VERSION=1.27.4
GO_SHA256_ARM64=91a44a2b8a716600ad94a4f143e156116620db8828086a6e3602291be9bd0bb4
GO_SHA256_AMD64=2b799377704ef12db39bd254995d5c348c9cc8d86562ca817724390e56c38f43

# The app's deployment target, from app.json.
IOS_MIN=26.0

# Parts of Tailscale a phone that only dials out never runs. Leaving them
# out makes the library smaller.
OMIT="ts_omit_aws ts_omit_bird ts_omit_capture ts_omit_completion ts_omit_drive \
ts_omit_kube ts_omit_ssh ts_omit_synology ts_omit_systray ts_omit_taildrop \
ts_omit_tap ts_omit_tpm ts_omit_webclient ts_omit_wakeonlan ts_omit_relayserver \
ts_omit_appconnectors ts_omit_serve ts_omit_cloud ts_omit_debugportmapper \
ts_omit_doctor ts_omit_clientupdate ts_omit_logtail ts_omit_netlog \
ts_omit_portlist ts_omit_outboundproxy ts_omit_oauthkey ts_omit_identityfederation"

NAME=NyteTailscaleCore
MODULE="$(cd "$(dirname "$0")/.." && pwd)"
OUT="$MODULE/ios/Frameworks"
STAMP="$OUT/.built"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

fail() {
  echo "build-core: $1" >&2
  exit 1
}

# Prints the Go to build with, downloading the pinned one when PATH has none.
find_go() {
  if command -v go >/dev/null 2>&1; then
    command -v go
    return
  fi

  case "$(uname -m)" in
    arm64) arch=arm64 sum=$GO_SHA256_ARM64 ;;
    x86_64) arch=amd64 sum=$GO_SHA256_AMD64 ;;
    *) fail "no Go on PATH, and no pinned Go for $(uname -m)" ;;
  esac

  cache="${NYTE_GO_CACHE:-$HOME/Library/Caches/nyte/go}/$GO_VERSION-$arch"

  if [ ! -x "$cache/go/bin/go" ]; then
    echo "build-core: no Go on PATH, downloading go$GO_VERSION" >&2
    mkdir -p "$cache"
    archive="$WORK/go.tar.gz"
    curl --fail --silent --show-error --location \
      "https://go.dev/dl/go$GO_VERSION.darwin-$arch.tar.gz" --output "$archive"
    echo "$sum  $archive" | shasum -a 256 --check --status ||
      fail "go$GO_VERSION.darwin-$arch.tar.gz doesn't match its pinned SHA-256"
    tar -xzf "$archive" -C "$cache"
  fi

  echo "$cache/go/bin/go"
}

# Hashes everything the framework is built from.
fingerprint() {
  {
    echo "$GO_TOOLCHAIN $IOS_MIN $OMIT"
    xcrun --sdk iphoneos --show-sdk-version
    find "$MODULE/go" "$MODULE/include" "$MODULE/scripts" -type f ! -name '*_test.go' |
      LC_ALL=C sort | xargs shasum -a 256
  } | shasum -a 256 | cut -d ' ' -f 1
}

# build_slice <sdk> <GOARCH> <clang arch> <clang version flag> <output>
build_slice() {
  sdk_path="$(xcrun --sdk "$1" --show-sdk-path)"
  clang="$(xcrun --sdk "$1" --find clang)"

  (
    cd "$MODULE/go"
    GOWORK=off GOFLAGS=-mod=readonly CGO_ENABLED=1 GOOS=ios GOARCH="$2" \
      CC="$clang -arch $3 -isysroot $sdk_path $4" \
      "$GO" build -buildmode=c-archive -trimpath -buildvcs=false \
      -ldflags='-s -w' -tags "ios $OMIT" -o "$5" .
  )
}

# framework <static library> <platform> <directory>
framework() {
  mkdir -p "$3/$NAME.framework/Headers" "$3/$NAME.framework/Modules"
  cp "$1" "$3/$NAME.framework/$NAME"
  cp "$MODULE/include/$NAME.h" "$3/$NAME.framework/Headers/"
  cp "$MODULE/include/module.modulemap" "$3/$NAME.framework/Modules/"
  cat >"$3/$NAME.framework/Info.plist" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleExecutable</key><string>$NAME</string>
  <key>CFBundleIdentifier</key><string>dev.nyte.tailscale.core</string>
  <key>CFBundleInfoDictionaryVersion</key><string>6.0</string>
  <key>CFBundleName</key><string>$NAME</string>
  <key>CFBundlePackageType</key><string>FMWK</string>
  <key>CFBundleShortVersionString</key><string>1.0</string>
  <key>CFBundleVersion</key><string>1</string>
  <key>CFBundleSupportedPlatforms</key><array><string>$2</string></array>
  <key>MinimumOSVersion</key><string>$IOS_MIN</string>
</dict>
</plist>
EOF
}

command -v xcrun >/dev/null 2>&1 || fail "Xcode's command line tools aren't installed"

GO="$(find_go)"
GO_TOOLCHAIN="$("$GO" env GOVERSION)"
WANT="$(fingerprint)"

if [ "${FORCE:-}" != 1 ] && [ -d "$OUT/$NAME.xcframework" ] &&
  [ "$(cat "$STAMP" 2>/dev/null)" = "$WANT" ]; then
  echo "build-core: $NAME.xcframework is current"
  exit 0
fi

echo "build-core: building $NAME.xcframework with $GO_TOOLCHAIN"

build_slice iphoneos arm64 arm64 "-mios-version-min=$IOS_MIN" "$WORK/device.a"
build_slice iphonesimulator arm64 arm64 "-mios-simulator-version-min=$IOS_MIN" "$WORK/sim-arm64.a"
build_slice iphonesimulator amd64 x86_64 "-mios-simulator-version-min=$IOS_MIN" "$WORK/sim-x86_64.a"
lipo -create "$WORK/sim-arm64.a" "$WORK/sim-x86_64.a" -output "$WORK/simulator.a"

framework "$WORK/device.a" iPhoneOS "$WORK/device"
framework "$WORK/simulator.a" iPhoneSimulator "$WORK/simulator"

rm -rf "$OUT"
mkdir -p "$OUT"
xcodebuild -create-xcframework \
  -framework "$WORK/device/$NAME.framework" \
  -framework "$WORK/simulator/$NAME.framework" \
  -output "$OUT/$NAME.xcframework" >/dev/null
echo "$WANT" >"$STAMP"

echo "build-core: wrote $OUT/$NAME.xcframework"
