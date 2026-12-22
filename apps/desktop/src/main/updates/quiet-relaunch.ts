import { spawn } from "node:child_process";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { Type } from "typebox";
import { Value } from "typebox/value";
import { fitBounds, insideRect } from "../code-window-layout.ts";
import type { Rect } from "../code-window-layout.ts";

export const OPEN_HIDDEN: readonly string[] = ["-g", "-j"];

const NOTE_LASTS_MS = 10 * 60_000;

const Note = Type.Object({
  at: Type.Number(),
  window: Type.Optional(
    Type.Object({
      x: Type.Number(),
      y: Type.Number(),
      width: Type.Number(),
      height: Type.Number(),
    }),
  ),
});

export function noteQuietLaunch(path: string, window: Rect | undefined): void {
  writeFileSync(
    path,
    JSON.stringify({ at: Date.now(), ...(window === undefined ? {} : { window }) }),
    {
      mode: 0o600,
    },
  );
}

export function forgetQuietLaunch(path: string): void {
  rmSync(path, { force: true });
}

export function takeQuietLaunch(
  path: string,
  launch: {
    readonly hidden: boolean;
    readonly workAreas: readonly Rect[];
  },
): { readonly window: Rect | undefined } | undefined {
  let note: unknown;

  try {
    note = JSON.parse(readFileSync(path, "utf8"));
  } catch {
    note = undefined;
  }
  forgetQuietLaunch(path);
  if (!launch.hidden || !Value.Check(Note, note)) return undefined;
  if (Date.now() - note.at > NOTE_LASTS_MS) return undefined;
  const { window } = note;

  if (window === undefined) return { window: undefined };
  const centre = { x: window.x + window.width / 2, y: window.y + window.height / 2 };
  const area = launch.workAreas.find((each) => insideRect(centre, each)) ?? launch.workAreas[0];

  return { window: area === undefined ? window : fitBounds(window, area) };
}

// WARNING: Squirrel puts the update in place after the app has exited, so the helper waits for that build before it opens the app.
const REOPEN = String.raw`
pid="$1"; bundle="$2"; version="$3"; tries="$4"; shift 4
opener="$NYTE_SWAP_OPEN"
[ -n "$opener" ] || opener=open
while kill -0 "$pid" 2>/dev/null; do sleep 0.2; done
while [ "$tries" -gt 0 ]; do
  found=$(/usr/libexec/PlistBuddy -c 'Print :CFBundleShortVersionString' "$bundle/Contents/Info.plist" 2>/dev/null)
  if [ "$found" = "$version" ] && /usr/bin/codesign --verify "$bundle" >/dev/null 2>&1; then break; fi
  tries=$((tries - 1)); sleep 0.5
done
"$opener" "$@" "$bundle"
`;

export function reopenQuietly(
  { bundle, version, pid = process.pid }: { bundle: string; version: string; pid?: number },
  run: (script: string, args: readonly string[]) => void = (script, args) => {
    spawn("/bin/sh", ["-c", script, "nyte-reopen", ...args], {
      detached: true,
      stdio: "ignore",
    }).unref();
  },
): void {
  run(REOPEN, [String(pid), bundle, version, "240", ...OPEN_HIDDEN]);
}
