import { spawn } from "node:child_process";
import { existsSync, readFileSync, unwatchFile, watchFile } from "node:fs";
import type { ShellStagedBuild } from "../../shared/bridge-contract.ts";

/** What `pnpm install:desktop` staged in `~/.nyte/updates/staged.json`, and the bundle it staged. */
export interface StagedBuild extends ShellStagedBuild {
  /** The staged `Nyte.app`, an absolute path. */
  readonly app: string;
}

const PARTS: ReadonlySet<string> = new Set(["app", "server", "engine", "tui"]);

const WATCH_INTERVAL_MS = 2000;

function record(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Reads `text` as `staged.json`, or nothing when it isn't one. */
export function parseStagedBuild(text: string): StagedBuild | undefined {
  let parsed: unknown;

  try {
    parsed = JSON.parse(text);
  } catch {
    return undefined;
  }
  if (!record(parsed) || !record(parsed["source"])) return undefined;
  const { version, app, built_at: builtAt, parts } = parsed;
  const { commit, dirty } = parsed["source"];

  if (
    typeof version !== "string" ||
    typeof app !== "string" ||
    !app.startsWith("/") ||
    typeof builtAt !== "string" ||
    typeof commit !== "string" ||
    typeof dirty !== "boolean" ||
    !Array.isArray(parts)
  ) {
    return undefined;
  }
  const named = parts.filter((part): part is string => typeof part === "string" && PARTS.has(part));

  return { version, app, builtAt, source: { commit, dirty }, parts: named };
}

/** The build staged at `stagedJson`, when its bundle is still there. */
export function readStagedBuild(
  stagedJson: string,
  exists: (path: string) => boolean = existsSync,
): StagedBuild | undefined {
  let text: string;

  try {
    text = readFileSync(stagedJson, "utf8");
  } catch {
    return undefined;
  }
  const staged = parseStagedBuild(text);

  return staged !== undefined && exists(staged.app) ? staged : undefined;
}

/** What the update card shows of a staged build: everything but where it lies. */
export function shownStagedBuild(staged: StagedBuild | undefined): ShellStagedBuild | undefined {
  if (staged === undefined) return undefined;
  const { app: _app, ...shown } = staged;

  return shown;
}

/**
 * Follows `stagedJson`, which an install writes and a restart into it removes: `onChange` hears the
 * staged build each time it changes, or nothing once there is none. Answers a function that stops.
 */
export function watchStagedBuild(
  stagedJson: string,
  onChange: (staged: StagedBuild | undefined) => void,
  intervalMs = WATCH_INTERVAL_MS,
): () => void {
  let seen = JSON.stringify(readStagedBuild(stagedJson) ?? null);

  const changed = (): void => {
    const staged = readStagedBuild(stagedJson);
    const now = JSON.stringify(staged ?? null);

    if (now === seen) return;
    seen = now;
    onChange(staged);
  };

  watchFile(stagedJson, { interval: intervalMs, persistent: false }, changed);

  return () => unwatchFile(stagedJson, changed);
}

// WARNING: it runs after the app has quit, so it can't ask anything; a failed swap puts the old bundle back.
const SWAP = String.raw`
pid="$1"; bundle="$2"; app="$3"; json="$4"; shift 4
while kill -0 "$pid" 2>/dev/null; do sleep 0.2; done
old="$bundle.replaced-$$"
opener="$NYTE_SWAP_OPEN"
[ -n "$opener" ] || opener=open
if [ -e "$bundle" ]; then mv "$bundle" "$old" || { "$opener" "$@" "$bundle"; exit 1; }; fi
if mv "$app" "$bundle"; then
  rm -rf "$old"
  folder="$(dirname "$app")"
  if [ "$(dirname "$folder")" = "$(dirname "$json")" ]; then rm -rf "$folder"; fi
  if grep -qF "\"$app\"" "$json" 2>/dev/null; then rm -f "$json"; fi
elif [ -e "$old" ]; then
  mv "$old" "$bundle"
fi
"$opener" "$@" "$bundle"
`;

export interface StagedInstall {
  readonly staged: StagedBuild;
  /** The bundle the staged one replaces, `/Applications/Nyte.app` for an installed copy. */
  readonly bundle: string;
  readonly stagedJson: string;
  /** Quits the app; the helper swaps the bundles once this process has exited. */
  readonly quit: () => void;
  /** Options for `open`, such as those that bring the app back hidden. */
  readonly openOptions?: readonly string[];
  readonly pid?: number;
  readonly run?: (script: string, args: readonly string[]) => void;
}

function runDetached(script: string, args: readonly string[]): void {
  spawn("/bin/sh", ["-c", script, "nyte-swap", ...args], {
    detached: true,
    stdio: "ignore",
  }).unref();
}

/**
 * Restarts into a staged build: a detached helper waits for this app to exit, swaps the staged
 * bundle in for `bundle`, removes `staged.json` and opens the new app. The server keeps running.
 */
export function installStagedBuild({
  staged,
  bundle,
  stagedJson,
  quit,
  openOptions = [],
  pid = process.pid,
  run = runDetached,
}: StagedInstall): void {
  run(SWAP, [String(pid), bundle, staged.app, stagedJson, ...openOptions]);
  quit();
}
