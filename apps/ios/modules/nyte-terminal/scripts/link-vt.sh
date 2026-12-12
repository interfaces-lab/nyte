#!/bin/sh
# Copies libghostty-vt for iOS into ios/Frameworks, where the podspec links it.
# server/scripts/vt.sh builds it from the pin in ghostty-vt.json and caches it,
# so this is quick after the first build. It needs Go, Zig (mise install) and
# Xcode.
#
#   sh modules/nyte-terminal/scripts/link-vt.sh
set -eu

MODULE="$(cd "$(dirname "$0")/.." && pwd)"
REPO="$(cd "$MODULE/../../../.." && pwd)"
OUT="$MODULE/ios/Frameworks/GhosttyVt.xcframework"

built="$(cd "$REPO/server" && sh scripts/vt.sh --xcframework)"

if [ -d "$OUT" ] && [ "$(cat "$OUT.stamp" 2>/dev/null || true)" = "$(cat "$built.stamp")" ]; then
  exit 0
fi

rm -rf "$OUT" "$OUT.stamp"
mkdir -p "$(dirname "$OUT")"
cp -R "$built" "$OUT"
cp "$built.stamp" "$OUT.stamp"
