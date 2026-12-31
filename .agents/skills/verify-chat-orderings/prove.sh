#!/bin/sh
set -eu

model=$(cd -P "$(dirname "$0")/../../../server/chats/testdata/queue" && pwd)
work=$(mktemp -d "${TMPDIR:-/tmp}/nyte-queue.XXXXXXXX")
trap 'rm -rf "$work"' EXIT
cd -P "$work"

# The translator writes its own Lake project and generated modules here.
export GOWORK=off
cp "$model/queue.go" "$model/queue_proofs.lean" .
go mod init nyte/queue
GOBIN="$PWD" go install github.com/frederik-jatzkowski/go-lean/cmd/go-lean@v0.0.0-20261230115828-42101c5290cd
./go-lean setup

if ! command -v lake >/dev/null || ! lean --version | grep -q 'version 4\.36\.0,'; then
  case "$(uname -s)-$(uname -m)" in
    Darwin-arm64)
      platform=darwin_aarch64
      sha=49acada8749ad1343eff1224a3d2510ac61ed53363d37b5e738e8c587e7deabd
      ;;
    Linux-x86_64)
      platform=linux
      sha=2b7ab1ed8b92d2e6abfaf41344823b510064dbc9c0260cac73eb496ab2dea6eb
      ;;
    *)
      echo "Put Lean 4.36.0 and Lake on PATH to check the queue proofs." >&2
      exit 1
      ;;
  esac
  archive="lean-4.36.0-$platform"
  curl -fsSL --retry 2 --max-time 360 -o lean.tar.zst "https://github.com/leanprover/lean4/releases/download/v4.36.0/$archive.tar.zst"
  printf '%s  lean.tar.zst\n' "$sha" | shasum -a 256 -c -
  zstd -dc lean.tar.zst | tar xf -
  export PATH="$PWD/$archive/bin:$PATH"
fi

./go-lean verify .
test -s .lake/build/lib/lean/queue_verify.olean
