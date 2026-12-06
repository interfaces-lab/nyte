# Releasing

Nyte ships one version. The TUI, the desktop app and the iOS app share it. `release.packages` in the root
`package.json` lists them. The workflow reads the version from git tags, not from the checked-in
manifests. A release adds a bump to the highest stable `v<x.y.z>` tag.

## Contributors

You have nothing to do. Pull requests carry no release metadata. The release notes start from
commit messages and pull request descriptions, so write them to say what changed for users.

## Maintainers

From a checkout with `gh` signed in, start the Release workflow on `main`:

```sh
gh workflow run release.yml --ref main -f bump=patch
gh workflow run release.yml --ref main -f bump=minor -f release_notes="$(cat notes.md)"
gh workflow run release.yml --ref main -f version=<version>
```

`bump` is `patch`, `minor` or `major`. `version` overrides it. `release_notes` is optional
Markdown for the GitHub release and `CHANGELOG.md`. Without it, the GitHub release gets generated
notes. Write the notes from the commits since the last stable tag.

`.github/workflows/release.yml` then does the following:

1. Resolves the version. It uses `version` as given, or else the latest stable tag plus `bump`.
2. For a stable version, it commits `release: v<version> [skip ci]` on top of the commit the run
   started from and pushes it to `main`. The commit sets the version in every release package.
   When the run has release notes, the commit also adds them to the top of `CHANGELOG.md` under
   a `## v<version>` heading with the date. If `main` moved in the meantime, the push fails.
   Start the release again.
3. Checks out that commit and checks that the release packages share one version. It stops if a
   signing secret is empty. Then it builds the web app and canvas bundles once, for every
   desktop target to share.
4. Builds the `nyte` binaries and the desktop app for every target in `scripts/release-targets.mjs`,
   each on its own Blacksmith runner. It signs and notarizes the macOS binaries. With
   `platforms: darwin` it builds Apple silicon macOS alone, as nightlies do. At the same time, it
   runs format, lint, typecheck, build and tests on a GitHub-hosted Linux runner, unless
   `skip_verify` is set.
5. Once those pass, uploads the binaries and the desktop app to a draft GitHub release `v<version>`.
6. Tags the release commit `v<version>` and publishes the GitHub release. The body is the reviewed
   notes when given, and generated notes otherwise. The desktop updater picks up the release from
   here.

For a stable release, `v<version>` names the commit whose package manifests say `<version>`.

Versions with a `-` are prereleases and skip step 2. They build the commit the run started from,
write the version into the manifests only at publish time, and tag that commit. They publish as a
GitHub prerelease. `nyte update` and the desktop updater follow the installation's
channel, which is stable unless the user switched to nightly.

You can run every step again. Step 2 reuses the commit the `v<version>` tag names, or else the
`release: v<version> [skip ci]` commit on `main`, so a rerun never makes a second one. The tag
and release steps check what exists. To resume a failed run, re-run it from the Actions page, or start **Release** by hand
with `version` set. A new run with only `bump` picks the same version until the tag exists, and
the next version after that.

Nightly builds go through the same workflow. See
[Nightly releases](scripts/README.md#nightly-releases).

To build the Mac desktop app without Actions or publication, see
[Build desktop assets on another OS](scripts/README.md#build-desktop-assets-on-another-os).

## Continuous integration

CI runs format, lint and typecheck on every pull request and on every push to `main` and
`release/**`. A push to `main` runs these checks alone.

Pull requests and pushes to `release/**` also test the affected packages. They run unit tests on
Linux and build the compiled `nyte` binary for its targets. They run the web and desktop end-to-end tests when the app or the desktop
package changed. Pushes to `release/**` also run unit tests on macOS.

The daily scheduled run and a manual run test every package, on macOS as well. For a native
check on one OS, start **Test on one OS** by hand.

## One-time setup

- **GitHub App for the commit to `main`.** `main` is protected, so the workflow's own token can't
  push to it. Create a GitHub App owned by `interfaces-lab` with **Contents: Read and write**,
  install it on `interfaces-lab/nyte` only, and add it to the bypass list of the `main` ruleset or
  branch protection. Save its App ID as the `RELEASE_APP_ID` repository variable and a private key
  as the `RELEASE_APP_PRIVATE_KEY` repository secret.
- **Other secrets.** The release workflow also needs the `CSC_LINK`,
  `CSC_KEY_PASSWORD`, `APPLE_API_KEY`, `APPLE_API_KEY_ID`, `APPLE_API_ISSUER` and
  `CENTRAL_LICENSE_KEY` secrets. Without the signing secrets, step 3 stops the release.
