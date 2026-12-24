#!/bin/sh
# Builds the shipped renderer against the sample server, captures every scene, and writes their boards. Run it after
# a clone, and after changing apps/desktop. For a scene you are working on: node capture.mjs <file or scene>.
set -e
cd "$(dirname "$0")"
[ -e node_modules ] || ln -s ../../../../apps/desktop/node_modules node_modules
./node_modules/.bin/vite build --config vite.config.mjs --configLoader native
node capture.mjs
node boards.mjs
