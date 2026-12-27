# Nyte desktop

`pnpm install:desktop` builds the nightly and replaces the one in `Applications/`. It takes about five minutes from a cold cache.

Step 5 checks the size of the startup bundles against `scripts/budgets.mjs`. With `--warn-budgets` a bundle over its budget is a warning and the build goes on.
