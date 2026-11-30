#!/bin/sh
set -eu

run=$(date -u +%H%M%S | sed 's/^0*//')
GITHUB_RUN_NUMBER="${run:-1}" node "$(dirname "$0")/../../../scripts/release-version.mjs" resolve --nightly | sed 's/^version=//'
