#!/bin/sh
mkdir -p .deps
for part in codec socket retry; do
  echo "unpacking $part"
  sleep 3
  echo "$part" > ".deps/$part"
done
echo "deps ready in $PWD/.deps"
