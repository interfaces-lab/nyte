#!/bin/sh
# Builds the desktop renderer with redesign.patch, captures each scene, and writes the boards. Run it after a clone,
# and after changing apps/desktop, the patch or a scene. One scene: node capture.mjs <scene>.
set -e
cd "$(dirname "$0")"
[ -e node_modules ] || ln -s ../../../../apps/desktop/node_modules node_modules
./node_modules/.bin/vite build --config vite.config.mjs --configLoader native
node capture.mjs
node boards.mjs
node changes-review/board.mjs
