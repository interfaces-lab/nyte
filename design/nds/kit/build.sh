#!/bin/sh
# Builds the NDS controls Elyx places, its tokens, and the boards that show them. Run it after a clone, and after
# changing packages/ui.
set -e
cd "$(dirname "$0")"
[ -e node_modules ] || ln -s ../../../apps/desktop/node_modules node_modules
./node_modules/.bin/vite build --config vite.config.mjs --configLoader native
node tokens.mjs
node foundations.mjs

# Elyx's own formatting, when its CLI is about.
elyx=$(command -v elyx || echo /Applications/Elyx.app/Contents/Resources/bin/elyx)
[ -x "$elyx" ] || exit 0
for file in ../tokens/*.elyx ../foundations/*.elyx; do
  "$elyx" normalize -w "$file" > /dev/null
done
