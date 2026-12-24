#!/bin/sh
# Builds what the NDS boards draw: NDS and its examples as one module, and its tokens. Run it after a clone,
# and after changing packages/ui or apps/web/src/components/components/examples.
set -e
cd "$(dirname "$0")"
[ -e node_modules ] || ln -s ../../../apps/desktop/node_modules node_modules
node generate.mjs
./node_modules/.bin/vite build --config vite.config.mjs --configLoader native
node prerender.mjs
node tokens.mjs
node boards.mjs
node foundations.mjs

# Elyx's own formatting, when its CLI is about.
elyx=$(command -v elyx || echo /Applications/Elyx.app/Contents/Resources/bin/elyx)
[ -x "$elyx" ] || exit 0
for file in ../tokens/*.elyx ../foundations/*.elyx ../guidelines/*.elyx ../boards/*.elyx; do
  "$elyx" normalize -w "$file" > /dev/null
done
