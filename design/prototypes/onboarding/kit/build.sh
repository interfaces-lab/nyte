#!/bin/sh
# Builds the desktop renderer, reads its themes, and captures each scene. Run it after a clone, and after changing
# apps/desktop or a scene. One scene: node capture.mjs <scene>.
set -e
cd "$(dirname "$0")"
[ -e node_modules ] || ln -s ../../../../apps/desktop/node_modules node_modules
./node_modules/.bin/vite build --config vite.config.mjs --configLoader native
node looks.mjs
node capture.mjs
