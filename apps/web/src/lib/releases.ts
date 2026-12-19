import { createServerFn } from "@tanstack/react-start";
import { gitConfig, githubUrl } from "./shared";

export const releasesUrl = `${githubUrl}/releases`;

interface MacRelease {
  version: string;
  notesUrl: string;
  downloadUrl: string;
}

const hour = 60 * 60 * 1000;
const devTtl = 24 * hour;

interface CachedRelease {
  at: number;
  release: MacRelease | null;
}

let cached: CachedRelease | undefined;
let refreshing: Promise<void> | undefined;

function parseCachedRelease(value: unknown): CachedRelease | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  if (!("at" in value) || typeof value.at !== "number") return undefined;
  if (!("release" in value)) return undefined;
  if (value.release === null) return { at: value.at, release: null };
  if (typeof value.release !== "object") return undefined;
  const rel = value.release;
  if (
    !("version" in rel) ||
    typeof rel.version !== "string" ||
    !("notesUrl" in rel) ||
    typeof rel.notesUrl !== "string" ||
    !("downloadUrl" in rel) ||
    typeof rel.downloadUrl !== "string"
  ) {
    return undefined;
  }

  return {
    at: value.at,
    release: { version: rel.version, notesUrl: rel.notesUrl, downloadUrl: rel.downloadUrl },
  };
}

async function readDevCache(): Promise<CachedRelease | undefined> {
  try {
    const [{ readFile }, { join }] = await Promise.all([
      import("node:fs/promises"),
      import("node:path"),
    ]);
    const file = join(process.cwd(), "node_modules/.cache/nyte-web/mac-release.json");
    const raw: unknown = JSON.parse(await readFile(file, "utf8"));
    return parseCachedRelease(raw);
  } catch {
    return undefined;
  }
}

async function writeDevCache(entry: CachedRelease): Promise<void> {
  try {
    const [{ mkdir, writeFile }, { dirname, join }] = await Promise.all([
      import("node:fs/promises"),
      import("node:path"),
    ]);
    const file = join(process.cwd(), "node_modules/.cache/nyte-web/mac-release.json");
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, JSON.stringify(entry));
  } catch {
    void 0;
  }
}

/**
 * The latest Mac release on GitHub, or `null` when there is none or GitHub
 * doesn't answer. The server keeps the answer for an hour. In development it
 * keeps it for a day in a file under `node_modules/.cache`, and refreshes it
 * in the background so pages never wait on GitHub.
 */
export const latestMacRelease = createServerFn().handler(async () => {
  if (import.meta.env.DEV) {
    cached ??= await readDevCache();
    if (cached && Date.now() - cached.at < devTtl) return cached.release;

    if (!refreshing) {
      refreshing = fetchMacRelease(3000)
        .then(async (release) => {
          cached = { at: Date.now(), release };
          await writeDevCache(cached);
        })
        .finally(() => {
          refreshing = undefined;
        });
    }

    return cached?.release ?? null;
  }

  if (cached && Date.now() - cached.at < hour) return cached.release;
  const release = await fetchMacRelease(4000);
  cached = { at: Date.now(), release };
  return release;
});

async function fetchMacRelease(timeoutMs: number): Promise<MacRelease | null> {
  const response = await fetch(
    `https://api.github.com/repos/${gitConfig.user}/${gitConfig.repo}/releases/latest`,
    { signal: AbortSignal.timeout(timeoutMs) },
  ).catch(() => null);
  if (!response?.ok) return null;

  const release: unknown = await response.json();
  if (typeof release !== "object" || release === null) return null;
  if (!("tag_name" in release) || typeof release.tag_name !== "string") return null;
  if (!("html_url" in release) || typeof release.html_url !== "string") return null;
  if (!("assets" in release) || !Array.isArray(release.assets)) return null;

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
