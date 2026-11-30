#!/bin/sh
# vt.sh builds Ghostty's libghostty-vt static library from the tagged release
# ghostty-vt.json pins, for the Go target (GOOS and GOARCH), then runs its
# arguments with cgo pointed at that build:
#
#	scripts/vt.sh go test ./...
#	GOOS=linux GOARCH=amd64 scripts/vt.sh go build ./cmd/nyte
#	scripts/vt.sh            # build only, then print the install prefix
#
# The pin is shared with the app's ghostty-vt.wasm, because a snapshot the
# server encodes decodes only in a client built from the same release.
#
# It needs curl, tar, pkg-config, go and zig (mise.toml pins it). The build
# itself is offline: Zig reads its packages from the release's deps tarball.
# Builds are cached by release and target under $NYTE_VT_CACHE, by default
# ${XDG_CACHE_HOME:-$HOME/.cache}/nyte/libghostty-vt.
set -eu

# recipe names the build flags below. Change it when they change, so cached
# builds made with the old flags are rebuilt.
recipe=1

here=$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd)
pin="$here/../../ghostty-vt.json"

field() {
	sed -n "s/^ *\"$1\": *\"\([^\"]*\)\".*/\1/p" "$pin"
}

tag=$(field tag)
version=${tag#vt-}
source_sha=$(field sourceSha256)
deps_sha=$(field depsSha256)
if [ "$version" = "$tag" ] || [ ${#source_sha} -ne 64 ] || [ ${#deps_sha} -ne 64 ]; then
	echo "vt.sh: $pin needs a vt-X.Y.Z tag, a sourceSha256 and a depsSha256" >&2
	exit 1
fi

goos=$(go env GOOS)
goarch=$(go env GOARCH)
case "$goos/$goarch" in
darwin/arm64) triple=aarch64-macos ;;
darwin/amd64) triple=x86_64-macos ;;
linux/amd64) triple=x86_64-linux-gnu ;;
linux/arm64) triple=aarch64-linux-gnu ;;
windows/amd64) triple=x86_64-windows-gnu ;;
*)
	echo "vt.sh: no libghostty-vt build for $goos/$goarch" >&2
	exit 1
	;;
esac

# Resolve zig here, in the checkout: a mise shim run from the build directory
# outside it finds no version.
zig=${ZIG:-$(mise which zig 2>/dev/null || command -v zig || true)}

cache=${NYTE_VT_CACHE:-${XDG_CACHE_HOME:-$HOME/.cache}/nyte/libghostty-vt}
prefix="$cache/$version/$goos-$goarch"
stamp="$source_sha $deps_sha $triple $recipe"

sha256() {
	if command -v sha256sum >/dev/null; then
		sha256sum "$1" | cut -d' ' -f1
	else
		shasum -a 256 "$1" | cut -d' ' -f1
	fi
}

# fetch downloads one release file into the cache unless it is there with
# the pinned sha256.
fetch() {
	file="$cache/$version/$1"
	if [ -f "$file" ] && [ "$(sha256 "$file")" = "$2" ]; then
		return
	fi
	echo "vt.sh: downloading $1" >&2
	curl -fsSL --retry 3 -o "$file.part" "https://release.files.ghostty.org/libghostty-vt/$version/$1"
	got=$(sha256 "$file.part")
	if [ "$got" != "$2" ]; then
		rm -f "$file.part"
		echo "vt.sh: $1 has sha256 $got, ghostty-vt.json pins $2" >&2
		exit 1
	fi
	mv "$file.part" "$file"
}

build() {
	if [ -z "$zig" ]; then
		echo "vt.sh: zig is not installed; run mise install" >&2
		exit 1
	fi
	fetch "libghostty-vt-$version.tar.gz" "$source_sha"
	fetch "libghostty-vt-$version-deps.tar.gz" "$deps_sha"

	work="$cache/$version/work-$goos-$goarch"
	rm -rf "$work" "$prefix"
	mkdir -p "$work"
	tar -xzf "$cache/$version/libghostty-vt-$version.tar.gz" -C "$work"
	tar -xzf "$cache/$version/libghostty-vt-$version-deps.tar.gz" -C "$work"
	echo "vt.sh: building libghostty-vt $version for $triple" >&2
	# DESTDIR stages the install so the pkg-config file names the final
	# prefix. Ghostty's packaging notes ask for an empty Zig cache with
	# --system: Zig 0.17 can crash on a cache that holds package archives.
	(
		cd "$work/libghostty-vt-$version"
		DESTDIR="$work/stage" ZIG_GLOBAL_CACHE_DIR="$work/zig-cache" "$zig" build \
			--prefix "$prefix" \
			--system "$work/libghostty-vt-$version-deps" \
			-Doptimize=ReleaseFast \
			-Dcpu=baseline \
			-Dtarget="$triple" \
			-Demit-xcframework=false
	) >&2
	mv "$work/stage$prefix" "$prefix"
	rm -rf "$work"
	echo "$stamp" >"$prefix/.stamp"
}

# lock serializes builds of one target, because turbo runs build, test and
# lint at once. A lock whose owner died is taken over.
lock="$prefix.lock"
unlock() {
	rm -rf "$lock"
}

if [ "$(cat "$prefix/.stamp" 2>/dev/null || true)" != "$stamp" ]; then
	mkdir -p "$cache/$version"
	while ! mkdir "$lock" 2>/dev/null; do
		owner=$(cat "$lock/pid" 2>/dev/null || true)
		if [ -n "$owner" ] && ! kill -0 "$owner" 2>/dev/null; then
			rm -rf "$lock"
			continue
		fi
		sleep 1
	done
	echo $$ >"$lock/pid"
	trap unlock EXIT
	trap 'exit 130' INT TERM
	if [ "$(cat "$prefix/.stamp" 2>/dev/null || true)" != "$stamp" ]; then
		build
	fi
	unlock
	trap - EXIT
fi

if [ $# -eq 0 ]; then
	echo "$prefix"
	exit 0
fi

PKG_CONFIG_PATH="$prefix/lib/pkgconfig${PKG_CONFIG_PATH:+:$PKG_CONFIG_PATH}"
CGO_ENABLED=1
# Go's build cache doesn't see a new library behind pkg-config, and would
# keep linking the old one after a pin bump. It does hash CGO_CFLAGS, so name
# the build there. -O2 -g is Go's default.
CGO_CFLAGS="${CGO_CFLAGS:--O2 -g} -DNYTE_LIBGHOSTTY_VT=$version-$(printf %.12s "$source_sha")-$triple-$recipe"
export PKG_CONFIG_PATH CGO_ENABLED CGO_CFLAGS

# Go drives the host's C compiler for a darwin target on a Mac. Any other
# cross build links with Zig's, which carries every target's libc.
hostos=$(go env GOHOSTOS)
hostarch=$(go env GOHOSTARCH)
if [ -z "${CC:-}" ] && { [ "$goos" != "$hostos" ] || { [ "$goos" != darwin ] && [ "$goarch" != "$hostarch" ]; }; }; then
	CC="$zig cc -target $triple"
	CXX="$zig c++ -target $triple"
	export CC CXX
fi

exec "$@"
