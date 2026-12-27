# Nyte

A desktop app (`apps/desktop`) over a Go server (`server`).

`pnpm install:local` builds both and installs them into `.install`, or into the folder in `NYTE_INSTALL_DIR`. A running app picks the new files up when it restarts; `--direct` replaces the app's files in place, for an app too old to do that.
