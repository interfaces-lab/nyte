#!/bin/sh
set -eu

tags=$(go run tailscale.com/cmd/featuretags --min --tsnet --add=acme,ipnbus,nattraversal,portmapper,dns,health,bakedroots,tailnetlock)
exec sh scripts/vt.sh go build -tags "$tags" -ldflags "-s -w -X main.version=${NYTE_RELEASE_VERSION:-dev}" "$@" ./cmd/nyte
