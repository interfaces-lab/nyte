# Relay

- `sh scripts/deps.sh` unpacks what the build needs into `.deps`. Each checkout has its own.
- `sh scripts/build.sh` builds `src` into `public/relay.js`, which is committed.

The relay on this machine serves `public/relay.js` straight from the main checkout, so a build there goes live at once.
