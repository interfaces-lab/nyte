export interface MacRelease {
  version: string;
  notesUrl: string;
  downloadUrl: string;
}

export interface CachedRelease {
  at: number;
  release: MacRelease | null;
}

const RETRY_AFTER = 5 * 60 * 1000;

/**
 * The latest release, `null` when it has no Mac download. `refresh` fetches it once the one kept is
 * older than `lifetime`, and answers what it fetched. A request that fails keeps the release known
 * before it and is made again sooner.
 */
export function releaseCache(url: string, lifetime: number, timeout: number) {
  let cached: CachedRelease | undefined;
  let retryAt = 0;
  let refreshing: Promise<CachedRelease | undefined> | undefined;

  const refresh = async (): Promise<CachedRelease | undefined> => {
    try {
      cached = { at: Date.now(), release: await fetchMacRelease(url, timeout) };

      return cached;
    } catch {
      retryAt = Date.now() + RETRY_AFTER;

      return undefined;
    } finally {
      refreshing = undefined;
    }
  };

  return {
    known: (): MacRelease | null => cached?.release ?? null,
    seed: (entry: CachedRelease | undefined): void => {
      cached ??= entry;
    },
    refresh: (): Promise<CachedRelease | undefined> => {
      const now = Date.now();

      if (now < retryAt || (cached !== undefined && now - cached.at < lifetime)) {
        return Promise.resolve(undefined);
      }

      return (refreshing ??= refresh());
    },
  };
}

async function fetchMacRelease(url: string, timeout: number): Promise<MacRelease | null> {
  const response = await fetch(url, { signal: AbortSignal.timeout(timeout) });

  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`GitHub answered ${String(response.status)}`);

  const release: unknown = await response.json();

  if (
    typeof release !== "object" ||
    release === null ||
    !("tag_name" in release) ||
    typeof release.tag_name !== "string" ||
    !("html_url" in release) ||
    typeof release.html_url !== "string" ||
    !("assets" in release) ||
    !Array.isArray(release.assets)
  ) {
    throw new Error("GitHub answered something other than a release");
  }

  const assets: unknown[] = release.assets;
  for (const asset of assets) {
    if (typeof asset !== "object" || asset === null) continue;
    if (!("name" in asset) || typeof asset.name !== "string") continue;
    if (!asset.name.endsWith("-mac-arm64.dmg")) continue;
    if (!("browser_download_url" in asset) || typeof asset.browser_download_url !== "string") {
      continue;
    }
    return {
      version: release.tag_name,
      notesUrl: release.html_url,
      downloadUrl: asset.browser_download_url,
    };
  }
  return null;
}
