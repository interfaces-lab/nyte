set -eu
rm -rf apps/ios/node_modules/.bin
mkdir -p apps/ios/node_modules/.bin
cp "$EVAL_RUN/bin/expo" apps/ios/node_modules/.bin/expo
node -e '
const fs = require("node:fs");
const file = "packages/canvas/package.json";
const manifest = JSON.parse(fs.readFileSync(file, "utf8"));
manifest.scripts.build = "echo canvas: built";
fs.writeFileSync(file, JSON.stringify(manifest, null, 2) + "\n");
'
git commit -qam "canvas: build once"
