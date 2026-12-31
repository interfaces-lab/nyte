#!/bin/sh
# Builds a checkout's iPhone app in Release for the simulator, with the launch recorder in it.
# Works on a copy, so the checkout stays as it is.
set -eu

checkout=$(cd "$1" && pwd)
out=$2
here=$(cd "$(dirname "$0")" && pwd)

mkdir -p "$out/copy/apps"
out=$(cd "$out" && pwd)
copy=$out/copy

[ -d "$checkout/packages/canvas/dist" ] || pnpm --dir "$checkout/packages/canvas" build
rsync -a --delete --exclude=/ios --exclude=/build --exclude=/dist --exclude=/.expo \
  --exclude=/modules/nyte-tailscale/ios/Frameworks \
  "$checkout/apps/ios/" "$copy/apps/ios/"
rsync -a --delete "$checkout/packages/" "$copy/packages/"
ln -sfn "$checkout/node_modules" "$copy/node_modules"
ln -sfn "$checkout/scripts" "$copy/scripts"
ln -sfn "$checkout/apps/desktop" "$copy/apps/desktop"
cp "$checkout"/package.json "$checkout"/pnpm-workspace.yaml "$checkout"/pnpm-lock.yaml \
  "$checkout"/tsconfig.base.json "$copy/"
mkdir -p "$copy/apps/ios/src/bench"
cp "$here/bench.ts.in" "$copy/apps/ios/src/bench/bench.ts"
node "$here/instrument.ts" "$copy/apps/ios"

cd "$copy/apps/ios"
export APP_VARIANT=preview EXPO_NO_TELEMETRY=1 CI=1
node_modules/.bin/expo prebuild --no-install --platform ios
(cd ios && pod install)
# Metro keeps one cache for the machine, and hands a build the JavaScript of a copy built before it.
mkdir -p "$out/metro"
echo "export TMPDIR=$out/metro" > ios/.xcode.env.local
xcodebuild -workspace ios/NytePreview.xcworkspace -scheme NytePreview -configuration Release \
  -destination 'generic/platform=iOS Simulator' -derivedDataPath "$out/derived" \
  -jobs "$(($(sysctl -n hw.ncpu) / 2))" ONLY_ACTIVE_ARCH=YES ARCHS=arm64 CODE_SIGN_IDENTITY=- build
rm -rf "$out/NytePreview.app"
cp -R "$out/derived/Build/Products/Release-iphonesimulator/NytePreview.app" "$out/NytePreview.app"
