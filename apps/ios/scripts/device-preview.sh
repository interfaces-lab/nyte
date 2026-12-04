#!/bin/sh
# Builds Nyte Preview in Release, with its JavaScript embedded, and installs it on an iPhone
# over a cable or Wi-Fi. Run `pnpm --dir apps/ios device:preview --help` for the options.
set -u

cd "$(dirname "$0")/.."

PRODUCT=ios/build/Build/Products/Release-iphoneos/NytePreview.app
LOG=ios/build/device-preview.log
BUNDLE_ID=dev.nyte.ios.preview
COMMAND="pnpm --dir apps/ios device:preview"

export DEVELOPER_DIR=${DEVELOPER_DIR:-/Applications/Xcode.app/Contents/Developer}

# Output follows .agents/skills/cli-design: results on stdout, everything else on stderr.
rich=false
if [ -t 2 ] && [ "${TERM:-dumb}" != dumb ]; then rich=true; fi
colored=$rich
if [ -n "${NO_COLOR:-}" ]; then
  colored=false
elif [ -n "${FORCE_COLOR:-}" ] && [ "$FORCE_COLOR" != 0 ] && [ "$FORCE_COLOR" != false ]; then
  colored=true
fi

paint() {
  if $colored; then printf '\033[%sm%s\033[0m' "$1" "$2"; else printf '%s' "$2"; fi
}

note() { printf '  %s\n' "$1" >&2; }

row() { printf '  %-16s%s\n' "$1" "$2" >&2; }

done_line() {
  if $rich; then printf '%s %s\n' "$(paint 32 ✓)" "$(paint 1 "$1")" >&2; else printf '%s\n' "$1" >&2; fi
}

warn() {
  if $rich; then printf '%s %s\n' "$(paint 33 !)" "$1" >&2; else printf 'Warning: %s\n' "$1" >&2; fi
}

fail_line() {
  if $rich; then printf '%s %s\n' "$(paint 31 ✗)" "$1" >&2; else printf 'Error: %s\n' "$1" >&2; fi
}

next_step() {
  printf '\n  %s:\n    %s\n' "$1" "$(paint 36 "$2")" >&2
}

elapsed() {
  seconds=$(($(date +%s) - started))
  if [ "$seconds" -ge 60 ]; then printf '%dm %ds' $((seconds / 60)) $((seconds % 60)); else printf '%ds' "$seconds"; fi
}

usage() {
  cat <<EOF
Usage: $COMMAND [options]

Build Nyte Preview in Release and install it on an iPhone

Options:
  --device <NAME_OR_UDID>   iPhone to install on (default: the only paired iPhone)
  -h, --help                Show this help
  --install-only            Install the last build without building again
  --prebuild                Regenerate the native project before building

Examples:
  Build and install on the only paired iPhone:
    $COMMAND

  Install on a named iPhone:
    $COMMAND --device O2

  Install the last build again, after a failed install:
    $COMMAND --install-only

Notes:
  The phone needs Developer Mode, and must be unlocked and either on the same
  Wi-Fi as this Mac or on a cable. DEVICE=<NAME_OR_UDID> works like --device.
  The native project and the canvas bundle are generated when they're missing.
  Pass --prebuild after changing native modules, config plugins or app.config.ts.
  The build log is in apps/ios/$LOG.
EOF
}

device=${DEVICE:-}
install_only=false
prebuild=false

while [ $# -gt 0 ]; do
  case $1 in
    -h | --help | help)
      usage
      exit 0
      ;;
    --device=*) device=${1#--device=} ;;
    --device)
      if [ $# -lt 2 ] || [ -z "$2" ]; then
        fail_line "Can't build without a device name after --device."
        next_step "See the options" "$COMMAND --help"
        exit 2
      fi
      device=$2
      shift
      ;;
    --install-only) install_only=true ;;
    --prebuild) prebuild=true ;;
    *)
      fail_line "Unknown option $1."
      next_step "See the options" "$COMMAND --help"
      exit 2
      ;;
  esac
  shift
done

if $install_only && $prebuild; then
  fail_line "Can't use --prebuild with --install-only, which doesn't build."
  next_step "See the options" "$COMMAND --help"
  exit 2
fi

# Resolve the iPhone before doing any work. Prints "name<TAB>udid<TAB>model<TAB>transport" per
# paired physical iPhone.
list_iphones() {
  listing=$(mktemp)
  if ! xcrun devicectl list devices --json-output "$listing" -q >/dev/null 2>&1; then
    rm -f "$listing"
    return 1
  fi
  node -e '
    const { result } = JSON.parse(require("node:fs").readFileSync(process.argv[1], "utf8"));
    for (const d of result.devices) {
      if (d.hardwareProperties?.reality !== "physical" || d.hardwareProperties?.platform !== "iOS") continue;
      if (d.connectionProperties?.pairingState !== "paired") continue;
      console.log([d.deviceProperties?.name, d.hardwareProperties?.udid, d.hardwareProperties?.marketingName, d.connectionProperties?.transportType ?? ""].join("\t"));
    }
  ' "$listing"
  status=$?
  rm -f "$listing"
  return $status
}

if ! iphones=$(list_iphones); then
  fail_line "Couldn't list iPhones: devicectl didn't answer."
  next_step "Check that Xcode can see devices" "xcrun devicectl list devices"
  exit 1
fi

count=$(printf '%s' "$iphones" | grep -c . || true)

if [ -n "$device" ]; then
  match=$(printf '%s\n' "$iphones" | awk -F '\t' -v want="$device" '$1 == want || $2 == want' | head -n 1)
  if [ -z "$match" ]; then
    fail_line "Can't find a paired iPhone named $device."
    printf '%s\n' "$iphones" | head -n 5 | awk -F '\t' 'NF { printf "  %-16s%s\n", "Paired", $1 " (" $3 ")" }' >&2
    next_step "List the devices Xcode can see" "xcrun devicectl list devices"
    exit 1
  fi
elif [ "$count" -eq 0 ]; then
  fail_line "Can't find a paired iPhone."
  note "Connect it with a cable once and trust this Mac, then Wi-Fi works too."
  next_step "List the devices Xcode can see" "xcrun devicectl list devices"
  exit 1
elif [ "$count" -gt 1 ]; then
  fail_line "Can't choose between $count paired iPhones."
  printf '%s\n' "$iphones" | head -n 5 | awk -F '\t' 'NF { printf "  %-16s%s\n", "Paired", $1 " (" $3 ")" }' >&2
  first=$(printf '%s\n' "$iphones" | head -n 1 | cut -f 1)
  next_step "Install on one of them" "$COMMAND --device $first"
  exit 2
else
  match=$iphones
fi

name=$(printf '%s' "$match" | cut -f 1)
udid=$(printf '%s' "$match" | cut -f 2)
model=$(printf '%s' "$match" | cut -f 3)
case $(printf '%s' "$match" | cut -f 4) in
  wired) link="cable" ;;
  localNetwork) link="Wi-Fi" ;;
  *) link="not connected" ;;
esac

started=$(date +%s)
child=
installed=false

stop() {
  if [ -n "$child" ]; then kill "$child" 2>/dev/null; fi
  printf '\n' >&2
  if $installed; then note "Stopped."; else note "Stopped. Nothing was installed on $name."; fi
  exit 130
}
trap stop INT TERM

if ! $install_only; then
  NYTE_RELEASE_VERSION=$(sh scripts/preview-version.sh)
  export NYTE_RELEASE_VERSION APP_VARIANT=preview LANG=en_US.UTF-8 LC_ALL=en_US.UTF-8

  note "Building Nyte Preview $NYTE_RELEASE_VERSION for ${name}…"
  row Device "$name ($model), $link"
  row Log "apps/ios/$LOG"
  printf '\n' >&2

  if [ "$link" = "not connected" ]; then
    warn "$name isn't connected. Unlock it and keep it on this Mac's Wi-Fi, or use a cable, before the build ends."
  fi

  mkdir -p ios/build
  : >"$LOG"

  if [ ! -f ../../packages/canvas/dist/shell-inline.js ] && [ ! -d ../../packages/canvas/dist ]; then
    note "Building the canvas bundle…"
    if ! pnpm canvas:build >>"$LOG" 2>&1; then
      fail_line "Couldn't build the canvas bundle the app embeds."
      next_step "Read the build log" "less apps/ios/$LOG"
      exit 1
    fi
  fi

  if $prebuild || [ ! -d ios/NytePreview.xcworkspace ]; then
    note "Generating the native project…"
    # Prebuild rewrites .xcode.env.local, which holds this machine's build settings.
    local_env=$(cat ios/.xcode.env.local 2>/dev/null || true)
    if ! pnpm exec expo prebuild --platform ios >>"$LOG" 2>&1; then
      fail_line "Couldn't generate the native project."
      next_step "Read the build log" "less apps/ios/$LOG"
      exit 1
    fi
    if [ -n "$local_env" ]; then printf '%s\n' "$local_env" >ios/.xcode.env.local; fi
  fi

  xcodebuild -workspace ios/NytePreview.xcworkspace -scheme NytePreview -configuration Release \
    -destination "generic/platform=iOS" -derivedDataPath ios/build -allowProvisioningUpdates build \
    >>"$LOG" 2>&1 &
  child=$!

  # Name each build phase once as the log reaches it, and say once if compiling runs long.
  phase=0
  told_long=false
  while kill -0 "$child" 2>/dev/null; do
    reached=$phase
    if [ "$reached" -lt 4 ] && grep -q '^CodeSign .*NytePreview.app' "$LOG"; then
      reached=4
    elif [ "$reached" -lt 3 ] && grep -qF 'PhaseScriptExecution Bundle\ React' "$LOG"; then
      reached=3
    elif [ "$reached" -lt 2 ] && grep -qE '^(CompileC|SwiftCompile|CompileSwift) ' "$LOG"; then
      reached=2
    elif [ "$reached" -lt 1 ] && grep -q '^PhaseScriptExecution' "$LOG"; then
      reached=1
    fi
    while [ "$phase" -lt "$reached" ]; do
      phase=$((phase + 1))
      case $phase in
        1) note "Preparing the native project…" ;;
        2) note "Compiling native code…" ;;
        3) note "Bundling JavaScript…" ;;
        4) note "Signing…" ;;
      esac
    done
    if [ "$phase" -eq 2 ] && ! $told_long && [ $(($(date +%s) - started)) -ge 300 ]; then
      note "Still compiling after $(elapsed). A first build compiles every native library."
      told_long=true
    fi
    sleep 2
  done
  wait "$child"
  built=$?
  child=

  if [ "$built" -ne 0 ]; then
    found=$(grep -E ' error: |^error: ' "$LOG" | sed -e 's/^.*error: //' -e 's#/[^ ]*/node_modules/\.pnpm/[^/]*/node_modules/#node_modules/#g' -e "s#$PWD/##g" | awk '!seen[$0]++')
    errors=$(printf '%s\n' "$found" | head -n 5)
    total=$(printf '%s' "$found" | grep -c . || true)
    if [ "$total" -eq 0 ]; then
      fail_line "Couldn't build Nyte Preview: Xcode stopped without naming an error."
    elif [ "$total" -eq 1 ]; then
      fail_line "Couldn't build Nyte Preview: Xcode reported 1 error."
    else
      fail_line "Couldn't build Nyte Preview: Xcode reported $total errors."
    fi
    printf '%s\n' "$errors" | awk 'NF { printf "  %-16s%s\n", "Xcode reported", $0 }' >&2
    if ! $prebuild && printf '%s' "$found" | grep -q 'node_modules/.*No such file or directory'; then
      next_step "Regenerate the native project after a dependency change" "$COMMAND --prebuild"
    fi
    next_step "Read the build log" "less apps/ios/$LOG"
    exit 1
  fi
  printf '\n' >&2
fi

if [ ! -d "$PRODUCT" ]; then
  fail_line "Can't install: there's no build yet."
  next_step "Build and install" "$COMMAND"
  exit 1
fi

note "Installing on ${name}…"
attempt=$(xcrun devicectl device install app --device "$udid" "$PRODUCT" 2>&1)
if ! printf '%s' "$attempt" | grep -q 'App installed'; then
  if printf '%s' "$attempt" | grep -qE '4016|4000|could not be established|not able to fulfill'; then
    fail_line "Couldn't install on $name: it isn't reachable."
    note "Unlock it and keep it on this Mac's Wi-Fi, or use a cable."
  else
    fail_line "Couldn't install on $name."
    printf '%s\n' "$attempt" | grep -i 'error' | head -n 3 | cut -c 1-160 | awk 'NF { printf "  %-16s%s\n", "devicectl said", $0 }' >&2
  fi
  next_step "Install this build once $name is reachable" "$COMMAND --install-only --device $name"
  exit 1
fi
installed=true

version=$(/usr/libexec/PlistBuddy -c 'Print :CFBundleShortVersionString' "$PRODUCT/Info.plist" 2>/dev/null || printf 'unknown')
done_line "Installed Nyte Preview $version on $name"
row Device "$name ($model), $link"
row Took "$(elapsed)"

if ! xcrun devicectl device process launch --device "$udid" "$BUNDLE_ID" >/dev/null 2>&1; then
  warn "Couldn't open it: $name is probably locked. Unlock it and open Nyte Preview."
fi

printf '%s\n' "$PWD/$PRODUCT"
