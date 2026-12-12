import { readFileSync } from "node:fs";
import { Type } from "typebox";
import type { Static } from "typebox";
import { Compile } from "typebox/compile";
import type { BrowserShieldChange } from "../../shared/browser-contract.ts";
import { writeAtomically } from "../write-atomically.ts";

const settingsType = Type.Object({
  blockAds: Type.Boolean(),
  adblockAllowedHosts: Type.Array(Type.String({ minLength: 1 })),
});

const settingsFile = Compile(settingsType);

/** The ad blocker's switches, the old app's `desktop.blockAds` and `desktop.adblockAllowedHosts`. */
export type BrowserShieldSettings = Static<typeof settingsType>;

const DEFAULT_SETTINGS: BrowserShieldSettings = { blockAds: true, adblockAllowedHosts: [] };

/** Applies a shield menu change for the page at `url`, returning the settings to keep. */
export function changeShield(
  settings: BrowserShieldSettings,
  url: string,
  change: BrowserShieldChange,
): BrowserShieldSettings {
  if (change.kind === "everywhere") return { ...settings, blockAds: change.block };
  const host = URL.parse(url)?.hostname ?? "";

  if (host === "") return settings;
  const allowed = settings.adblockAllowedHosts;

  return {
    ...settings,
    adblockAllowedHosts: change.block
      ? allowed.filter((entry) => host !== entry && !host.endsWith(`.${entry}`))
      : [...allowed.filter((entry) => entry !== host), host],
  };
}

/** The ad blocker's switches, kept in a file beside the app's other state. */
export class BrowserShieldStore {
  private readonly path: string;
  private current: BrowserShieldSettings;

  constructor(path: string) {
    this.path = path;

    try {
      this.current = settingsFile.Parse(JSON.parse(readFileSync(path, "utf8")));
    } catch {
      this.current = DEFAULT_SETTINGS;
    }
  }

  settings(): BrowserShieldSettings {
    return this.current;
  }

  async change(url: string, change: BrowserShieldChange): Promise<void> {
    const next = changeShield(this.current, url, change);

    if (next === this.current) return;
    this.current = next;
    await writeAtomically(this.path, JSON.stringify(next));
  }
}
