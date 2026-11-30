# Release assembly

These scripts build, package and install the `nyte` binary and the desktop app.

## Install a local build

`install-nyte.sh` copies `apps/tui/dist/nyte` to
`~/.nyte/bin`. To build the TUI and install it, run this from the root:

```sh
pnpm install:tui
```

Other builds and packaging leave the installed binary alone. Put `~/.nyte/bin`
first on your `PATH` so another installation doesn't shadow it.

`pnpm install:desktop` updates the installed desktop app to a build of the checkout through its
own updater. [Desktop updates](../apps/desktop/UPDATES.md#install-a-local-build) explains
how.

## Package the terminal client

```sh
pnpm package:tui
```

`package.sh` builds the binary through `pnpm build` in `apps/tui`, which ad-hoc signs it on
macOS. Then it calls `assemble-release.sh` on `apps/tui/dist/nyte`. The assembly step copies
the executable and `apps/tui/docs`. It writes `VERSION`, from `apps/tui/package.json` or
`NYTE_RELEASE_VERSION`, and creates `dist/nyte-v<version>-<target>.tar.gz` with a `.sha256` file
beside it. It never downloads or publishes.

`release-targets.mjs` lists the platforms Nyte ships. The `nyte` binary ships for `darwin-arm64`,
`linux-x64` and `linux-arm64`. The desktop app ships for macOS and Linux x64. Releases don't
include Windows. A Windows desktop app already installed keeps the version it has. `pnpm package`
builds only the target of the machine it runs on. `package.sh` asks `release-targets.mjs` for the
binary's target. The desktop build adds the machine's platform flags unless you pass one. No Intel
build ships, so an Intel Mac or a shell under Rosetta stops with an error. The release workflow
builds its matrices from the same list. Each target runs on its own Blacksmith runner.

## Nightly releases

The **Nightly** workflow runs hourly. It builds `main` when it has moved since the latest `v*`
tag, nightly or stable. Start it by hand to build `main` anyway, or to build the tip of another
branch. It derives a version such as `0.0.25-nightly.20261023.123` from the patch after the latest
stable tag, the UTC date and the run number. It builds Apple silicon macOS only and skips the
quality checks and tests. It publishes a GitHub prerelease. Checked-in
package versions stay as they are. Stable installations keep following stable releases.

To follow nightlies in the desktop app, open **Settings > Developer**, turn on **Developer Mode**,
and set **Update channel** to **Nightly**. On that channel, Nyte checks for updates 30 seconds
after startup and then hourly. It downloads them in the background and installs them when you quit.
**Restart to Update** installs sooner. Choose **Stable** to return to stable releases. The setting
applies to this installation only.

You can also download a nightly installer from GitHub Releases. To switch an installed terminal client to nightlies, and back to stable, run:

```sh
nyte update nightly
nyte update stable
```

`nyte update stable` installs the newest stable release even when it is older than the installed
nightly. Afterwards the client follows the channel it switched to. The desktop setting doesn't
change the terminal client.

To package a nightly locally, set `NYTE_RELEASE_VERSION` to a nightly version before you run the
packaging command. It sets the desktop package, bundled CLI and release archive versions together.

## Build desktop assets on another OS

Build the browser assets once, then package them on each target OS. Use clean checkouts at the
same commit and lockfile, with the same `VITE_` environment variables. Leave no `.env` files in
`apps/app` or `packages/canvas`. The packaging step refuses assets that don't match. The
destination must not exist and must be outside the checkout.

On Linux:

```sh
node apps/desktop/scripts/assets.mjs build /tmp/nyte-desktop-assets
```

Copy that directory to the target OS through a trusted channel, then run:

```sh
node apps/desktop/scripts/build.mjs --assets /tmp/nyte-desktop-assets --package --publish never --mac --arm64
```

The release workflow uses this handoff for every desktop target. Only the browser assets are
shared. Native dependencies, Electron compilation, TUI binaries and caches stay on their target
OS.

## Release versions

`release.packages` in the root `package.json` lists the packages that share the release version.
`release-version.mjs` resolves that version and writes it into each of them. A stable release
commits the version to `main` before it builds. A prerelease or nightly writes it only at publish
time. The workflow installs dependencies from the frozen lockfile. The TUI and desktop app bundle
their core and built-in plugins from that checkout. They never load a separately upgraded core at
runtime.

Pin the app release, not individual internal workspace packages. A plugin loaded from a user or
project directory uses the running host's API. The API has no compatibility layer, so update that
plugin's source together with the host when the plugin API changes. An older app keeps its bundled
API and may not run plugins written for a newer release.

## Archive contents

To inspect the assembly with a harmless fixture, without compiling:

```sh
fixture=$(mktemp -d)
version=$(node -p "require('./apps/tui/package.json').version")
printf '#!/bin/sh\nexit 0\n' > "$fixture/nyte"
sh scripts/assemble-release.sh "$fixture/nyte" "$fixture/release" darwin-arm64
tar -tzf "$fixture/release/nyte-v$version-darwin-arm64.tar.gz"
```

The archive name carries the manifest version, or `NYTE_RELEASE_VERSION` when it is set. Use the
target you need. The archive layout is:

```text
nyte
VERSION
docs/
  README.md
  examples/
    README.md
    ask.sh
    prompt-file.sh
```

`apps/web/public/install`
copies the docs into `<install-directory>/../share/nyte/<version>/docs`. Releases without docs
still install the binary.
