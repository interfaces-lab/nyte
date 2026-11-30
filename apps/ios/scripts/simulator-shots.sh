#!/bin/sh
# Builds Nyte Preview in Release for the Simulator with its JavaScript embedded, so no Metro runs,
# and helps capture design screenshots from it.
#
#   sh scripts/simulator-shots.sh build     # canvas, prebuild --clean, xcodebuild, install, launch
#   sh scripts/simulator-shots.sh install   # install and launch the last build
#   sh scripts/simulator-shots.sh forward   # serve the host's socket on 127.0.0.1:$PORT until stopped
#   sh scripts/simulator-shots.sh open /settings
#   sh scripts/simulator-shots.sh shot 01-inbox
#
# UDID picks the Simulator, PORT the loopback port the app connects to as http://127.0.0.1:$PORT.
# `build` rewrites ios/. Run it only while no other xcodebuild for this app runs.
set -eu

cd "$(dirname "$0")/.."

UDID=${UDID:-FE800A27-488B-4B8B-B8A7-51BC507EADA9}
PORT=${PORT:-7421}
SOCKET=${SOCKET:-$HOME/.nyte/server/nyte.sock}
BUNDLE_ID=dev.nyte.ios.preview
SCHEME=nyte-preview
DERIVED=ios/build-sim
APP="$DERIVED/Build/Products/Release-iphonesimulator/NytePreview.app"
SHOTS=design/shots

export DEVELOPER_DIR=${DEVELOPER_DIR:-/Applications/Xcode.app/Contents/Developer}

build() {
  if pgrep -f "xcodebuild.*NytePreview|xcodebuild.*Nyte(Dev)?\.xcworkspace" >/dev/null; then
    echo "Another xcodebuild for this app is running. Wait for it, then run build again." >&2
    exit 1
  fi

  export APP_VARIANT=preview LANG=en_US.UTF-8 LC_ALL=en_US.UTF-8
  NYTE_RELEASE_VERSION=$(sh scripts/preview-version.sh)
  export NYTE_RELEASE_VERSION
  echo "Building Nyte Preview $NYTE_RELEASE_VERSION for the Simulator"

  pnpm canvas:build
  pnpm exec expo prebuild --platform ios --clean

  # The embedded bundle is the point of the build, so a published preview update must not replace it.
  plutil -replace EXUpdatesEnabled -bool NO ios/NytePreview/Supporting/Expo.plist

  # Ad hoc signing lets the app use the Keychain, where it saves the host.
  xcodebuild -workspace ios/NytePreview.xcworkspace -scheme NytePreview -configuration Release \
    -sdk iphonesimulator -destination "platform=iOS Simulator,id=$UDID" \
    -derivedDataPath "$DERIVED" CODE_SIGNING_ALLOWED=YES CODE_SIGN_IDENTITY=- \
    DEVELOPMENT_TEAM= CODE_SIGN_STYLE=Manual PROVISIONING_PROFILE_SPECIFIER= build

  install
}

install() {
  xcrun simctl bootstatus "$UDID" -b >/dev/null
  xcrun simctl install "$UDID" "$APP"
  xcrun simctl terminate "$UDID" "$BUNDLE_ID" >/dev/null 2>&1 || true

  # A privacy change terminates the app, so grant photos before the launch.
  xcrun simctl privacy "$UDID" grant photos "$BUNDLE_ID"
  xcrun simctl status_bar "$UDID" override --time 9:41 --batteryState charged --batteryLevel 100 \
    --cellularBars 4 --wifiBars 3
  xcrun simctl launch "$UDID" "$BUNDLE_ID"
}

# The nyte server listens on a user-only socket. This exposes it on loopback for the Simulator,
# which shares the Mac's network. Any process on this Mac can reach the port while it runs.
forward() {
  echo "Forwarding http://127.0.0.1:$PORT to $SOCKET. Stop with Ctrl-C."
  node -e '
    const net = require("node:net");
    const [port, socket] = process.argv.slice(1);
    net.createServer((client) => {
      const host = net.connect(socket);
      client.pipe(host).on("error", () => host.destroy());
      host.pipe(client).on("error", () => client.destroy());
      client.on("error", () => host.destroy());
      host.on("error", () => client.destroy());
    }).listen(Number(port), "127.0.0.1");
  ' "$PORT" "$SOCKET"
}

open_route() {
  xcrun simctl openurl "$UDID" "$SCHEME://${1#/}"
}

shot() {
  mkdir -p "$SHOTS"
  xcrun simctl io "$UDID" screenshot --type=png "$SHOTS/$1.png" >/dev/null 2>&1
  echo "$SHOTS/$1.png"
}

case "${1:-build}" in
  build) build ;;
  install) install ;;
  forward) forward ;;
  open) open_route "${2:?Pass a route, such as /settings}" ;;
  shot) shot "${2:?Pass a file name without .png}" ;;
  *)
    echo "Usage: simulator-shots.sh [build | install | forward | open <route> | shot <name>]" >&2
    exit 2
    ;;
esac
