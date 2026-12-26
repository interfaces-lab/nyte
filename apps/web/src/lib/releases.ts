import { createServerFn } from "@tanstack/react-start";
import { releaseCache } from "./mac-release";
import type { CachedRelease } from "./mac-release";
import { gitConfig, githubUrl } from "./shared";

export const releasesUrl = `${githubUrl}/releases`;

const hour = 60 * 60 * 1000;

const releases = releaseCache(
  `https://api.github.com/repos/${gitConfig.user}/${gitConfig.repo}/releases/latest`,
  import.meta.env.DEV ? 24 * hour : hour,
  import.meta.env.DEV ? 3000 : 4000,
);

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

export const latestMacRelease = createServerFn().handler(async () => {
  if (import.meta.env.DEV) {
    releases.seed(await readDevCache());
    void releases.refresh().then((entry) => entry && writeDevCache(entry));
  } else {
    await releases.refresh();
  }

  return releases.known();
});
