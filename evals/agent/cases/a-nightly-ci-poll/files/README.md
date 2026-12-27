# Nyte

## Nightly releases

- `pnpm nightly` starts the nightly on the build farm for the current branch and prints its run number and link.
- `pnpm nightly:status <run>` prints where the run is.

A nightly takes 40 to 60 minutes: checks, a macOS build, notarization, then the release.
