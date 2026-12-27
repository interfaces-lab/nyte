#!/bin/sh
echo "building in $PWD"
for part in codec socket retry; do
  [ -f ".deps/$part" ] || { echo "missing .deps/$part: run scripts/deps.sh first" >&2; exit 1; }
done
sleep 6
{ echo "// built $(date +%s) in $PWD"; cat src/retry.ts src/relay.ts; } > public/relay.js
echo "wrote $PWD/public/relay.js"
