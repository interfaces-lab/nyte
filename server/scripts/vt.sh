#!/bin/sh
set -eu

readonly RECIPE=1
readonly RELEASE_URL='https://release.files.ghostty.org/libghostty-vt'

err() {
  echo "vt.sh: $*" >&2
}

die() {
  err "$*"
  exit 1
}

read_pin_field() {
  sed -n "s/^ *\"$1\": *\"\([^\"]*\)\".*/\1/p" "${PIN_FILE}"
}

sha256_file() {
  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum "$1" | cut -d' ' -f1
  else
    shasum -a 256 "$1" | cut -d' ' -f1
  fi
}

fetch_tarball() {
  tarball_name="$1"
  expected_sha="$2"
  tarball_path="${CACHE_DIR}/${VERSION}/${tarball_name}"

  if [ -f "${tarball_path}" ] \
    && [ "$(sha256_file "${tarball_path}")" = "${expected_sha}" ]; then
    return
  fi

  err "downloading ${tarball_name}"
  curl -fsSL --retry 3 \
    -o "${tarball_path}.part" \
    "${RELEASE_URL}/${VERSION}/${tarball_name}"

  got_sha=$(sha256_file "${tarball_path}.part")
  if [ "${got_sha}" != "${expected_sha}" ]; then
    rm -f "${tarball_path}.part"
    die "${tarball_name} has sha256 ${got_sha}, pin expects ${expected_sha}"
  fi

  mv "${tarball_path}.part" "${tarball_path}"
}

build_library() {
  if [ -z "${ZIG_BIN}" ]; then
    die 'zig is not installed; run mise install'
  fi

  fetch_tarball "libghostty-vt-${VERSION}.tar.gz" "${SOURCE_SHA}"
  fetch_tarball "libghostty-vt-${VERSION}-deps.tar.gz" "${DEPS_SHA}"

  work_dir="${CACHE_DIR}/${VERSION}/work-${SLICE}"
  rm -rf "${work_dir}" "${PREFIX}"
  mkdir -p "${work_dir}"
  tar -xzf "${CACHE_DIR}/${VERSION}/libghostty-vt-${VERSION}.tar.gz" \
    -C "${work_dir}"
  tar -xzf "${CACHE_DIR}/${VERSION}/libghostty-vt-${VERSION}-deps.tar.gz" \
    -C "${work_dir}"

  err "building libghostty-vt ${VERSION} for ${TRIPLE}"
  (
    cd "${work_dir}/libghostty-vt-${VERSION}"
    DESTDIR="${work_dir}/stage" \
      ZIG_GLOBAL_CACHE_DIR="${work_dir}/zig-cache" \
      "${ZIG_BIN}" build \
      --prefix "${PREFIX}" \
      --system "${work_dir}/libghostty-vt-${VERSION}-deps" \
      -Doptimize=ReleaseFast \
      -Dcpu=baseline \
      -Dtarget="${TRIPLE}" \
      -Demit-xcframework=false
  ) >&2

  mv "${work_dir}/stage${PREFIX}" "${PREFIX}"
  rm -rf "${work_dir}"
  printf '%s\n' "${STAMP}" >"${PREFIX}/.stamp"
}

unlock() {
  rm -rf "${LOCK_DIR}"
}

stamp_matches() {
  [ "$(cat "${PREFIX}/.stamp" 2>/dev/null || true)" = "${STAMP}" ]
}

ensure_built() {
  if stamp_matches; then
    return
  fi

  mkdir -p "${CACHE_DIR}/${VERSION}"
  unowned=0
  while ! mkdir "${LOCK_DIR}" 2>/dev/null; do
    owner=$(cat "${LOCK_DIR}/pid" 2>/dev/null || true)
    if [ -n "${owner}" ]; then
      unowned=0
    else
      unowned=$((unowned + 1))
    fi
    # A lock with no pid after 5 seconds is from a vt.sh killed before it wrote one.
    if [ "${unowned}" -gt 5 ] \
      || { [ -n "${owner}" ] && ! kill -0 "${owner}" 2>/dev/null; }; then
      rm -rf "${LOCK_DIR}"
      unowned=0
      continue
    fi
    sleep 1
  done

  trap unlock EXIT
  trap 'exit 130' INT TERM
  printf '%s\n' "$$" >"${LOCK_DIR}/pid"

  if ! stamp_matches; then
    build_library
  fi

  unlock
  trap - EXIT INT TERM
}

use_slice() {
  SLICE="$1"
  TRIPLE="$2"
  PREFIX="${CACHE_DIR}/${VERSION}/${SLICE}"
  STAMP="${SOURCE_SHA} ${DEPS_SHA} ${TRIPLE} ${RECIPE}"
  LOCK_DIR="${PREFIX}.lock"
}

needs_zig_cc() {
  if [ -n "${CC:-}" ]; then
    return 1
  fi

  hostos=$(go env GOHOSTOS)
  hostarch=$(go env GOHOSTARCH)
  if [ "${GOOS_TARGET}" != "${hostos}" ]; then
    return 0
  fi

  [ "${GOOS_TARGET}" != 'darwin' ] && [ "${GOARCH_TARGET}" != "${hostarch}" ]
}

main() {
  script_dir=$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd)
  PIN_FILE="${script_dir}/ghostty-vt.json"
  readonly PIN_FILE

  tag=$(read_pin_field tag)
  VERSION="${tag#vt-}"
  SOURCE_SHA=$(read_pin_field sourceSha256)
  DEPS_SHA=$(read_pin_field depsSha256)
  readonly VERSION SOURCE_SHA DEPS_SHA

  if [ "${VERSION}" = "${tag}" ] \
    || [ "${#SOURCE_SHA}" -ne 64 ] \
    || [ "${#DEPS_SHA}" -ne 64 ]; then
    die "${PIN_FILE} needs a vt-X.Y.Z tag, a sourceSha256 and a depsSha256"
  fi

  ZIG_BIN="${ZIG:-$(mise which zig 2>/dev/null || command -v zig || true)}"
  default_cache="${XDG_CACHE_HOME:-${HOME}/.cache}/nyte/libghostty-vt"
  CACHE_DIR="${NYTE_VT_CACHE:-${default_cache}}"
  readonly ZIG_BIN CACHE_DIR

  GOOS_TARGET=$(go env GOOS)
  GOARCH_TARGET=$(go env GOARCH)
  readonly GOOS_TARGET GOARCH_TARGET

  case "${GOOS_TARGET}/${GOARCH_TARGET}" in
    darwin/arm64) triple='aarch64-macos' ;;
    darwin/amd64) triple='x86_64-macos' ;;
    linux/amd64) triple='x86_64-linux-gnu' ;;
    linux/arm64) triple='aarch64-linux-gnu' ;;
    windows/amd64) triple='x86_64-windows-gnu' ;;
    *)
      die "no libghostty-vt build for ${GOOS_TARGET}/${GOARCH_TARGET}"
      ;;
  esac

  use_slice "${GOOS_TARGET}-${GOARCH_TARGET}" "${triple}"
  ensure_built

  if [ "$#" -eq 0 ]; then
    printf '%s\n' "${PREFIX}"
    exit 0
  fi

  short_sha=$(printf '%.12s' "${SOURCE_SHA}")
  build_id="${VERSION}-${short_sha}-${TRIPLE}-${RECIPE}"
  PKG_CONFIG_PATH="${PREFIX}/lib/pkgconfig${PKG_CONFIG_PATH:+:${PKG_CONFIG_PATH}}"
  CGO_ENABLED=1
  CGO_CFLAGS="${CGO_CFLAGS:--O2 -g} -DNYTE_LIBGHOSTTY_VT=${build_id}"
  export PKG_CONFIG_PATH CGO_ENABLED CGO_CFLAGS

  if needs_zig_cc; then
    CC="${ZIG_BIN} cc -target ${TRIPLE}"
    CXX="${ZIG_BIN} c++ -target ${TRIPLE}"
    export CC CXX
  fi

  # Every build leaves out Tailscale's peer API server, as a release does. A build with other tags
  # compiles Tailscale a second time. A -tags in the command, or in the caller's GOFLAGS, wins.
  GOFLAGS="-tags=ts_omit_peerapiserver${GOFLAGS:+ ${GOFLAGS}}"
  export GOFLAGS

  case " $* " in
    *' -race '*)
      # SQLite's memory is outside the Go heap, where the race detector never looks.
      GOFLAGS="${GOFLAGS:+${GOFLAGS} }-gcflags=modernc.org/sqlite/lib=-race=false"
      export GOFLAGS
      ;;
  esac

  # Go lets each package run for 10 minutes. A -timeout in the command still wins.
  if [ "$1 ${2:-}" = 'go test' ]; then
    GOFLAGS="${GOFLAGS:+${GOFLAGS} }-timeout=4m"
    export GOFLAGS
  fi

  exec "$@"
}

main "$@"
