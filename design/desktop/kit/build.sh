#!/bin/sh
# Compiles the kit and resolves its colours. Run after changing the kit or the renderer.
cd "$(dirname "$0")" && ./node_modules/.bin/vite build --config vite.config.mjs --configLoader native && node tokens.mjs
