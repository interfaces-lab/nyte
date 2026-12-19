import { codeThemes } from "@nyte-ai/ui/code-themes";
import { createHighlighter } from "@nyte-ai/ui/highlights/core";
import type { ThemedToken } from "@nyte-ai/ui/highlights/core";
import { tsx } from "@nyte-ai/ui/highlights/langs/tsx";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Plugin } from "vite";

const QUERY = "?example";
const WEB_DIR = fileURLToPath(new URL(".", import.meta.url));
const CACHE_FILE = join(WEB_DIR, "node_modules/.cache/nyte-web/example-source-v1.json");
const EPOCH = createHash("sha256").update(JSON.stringify(codeThemes)).digest("hex");

const escapes: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;" };

function escapeHtml(text: string) {
  return text.replaceAll(/[&<>]/g, (char) => escapes[char] ?? char);
}

function tokenHtml(token: ThemedToken) {
  const style = Object.entries(token.htmlStyle ?? (token.color ? { color: token.color } : {}))
    .map(([property, value]) => `${property}:${value}`)
    .join(";");

  return style
    ? `<span style="${escapeHtml(style)}">${escapeHtml(token.content)}</span>`
    : escapeHtml(token.content);
}

interface CachedExample {
  readonly hash: string;
  readonly html: string;
}

function plainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function loadCache(): Record<string, CachedExample> {
  try {
    const raw: unknown = JSON.parse(readFileSync(CACHE_FILE, "utf8"));
    if (!plainRecord(raw) || raw.epoch !== EPOCH || !plainRecord(raw.entries)) return {};

    const entries: Record<string, CachedExample> = {};
    for (const [key, value] of Object.entries(raw.entries)) {
      if (plainRecord(value) && typeof value.hash === "string" && typeof value.html === "string") {
        entries[key] = { hash: value.hash, html: value.html };
      }
    }
    return entries;
  } catch {
    return {};
  }
}

function saveCache(entries: Record<string, CachedExample>): void {
  try {
    mkdirSync(dirname(CACHE_FILE), { recursive: true });
    writeFileSync(CACHE_FILE, JSON.stringify({ epoch: EPOCH, entries }));
  } catch {
    void 0;
  }
}

/**
 * Serves `file.tsx?example` as `{ code, html }`: the file's text and its lines as highlighted
 * HTML. A file is highlighted the first time it is asked for, and the result is kept in a disk
 * cache keyed by the file's hash. Pages ship no highlighter, and the dev server starts without
 * loading one.
 */
export function exampleSource(): Plugin {
  const cache = loadCache();
  let highlighterPromise: ReturnType<typeof createHighlighter> | undefined;
  let dirty = false;
  let saveTimer: ReturnType<typeof setTimeout> | undefined;

  const getHighlighter = () => {
    highlighterPromise ??= createHighlighter({
      langs: [tsx],
      themes: [codeThemes.light, codeThemes.dark],
    });
    return highlighterPromise;
  };

  const flush = () => {
    if (saveTimer !== undefined) {
      clearTimeout(saveTimer);
      saveTimer = undefined;
    }
    if (dirty) {
      saveCache(cache);
      dirty = false;
    }
  };

  const scheduleSave = () => {
    dirty = true;
    if (saveTimer !== undefined) clearTimeout(saveTimer);
    saveTimer = setTimeout(flush, 300);
    saveTimer.unref();
  };

  return {
    name: "nyte:example-source",
    enforce: "pre",
    configureServer(server) {
      server.httpServer?.once("close", flush);
    },
    buildEnd: flush,
    async load(id) {
      if (!id.endsWith(QUERY)) return null;

      const file = id.slice(0, -QUERY.length);
      this.addWatchFile(file);
      const code = (await readFile(file, "utf8")).trimEnd();
      const hash = createHash("sha256").update(code).digest("hex");
      const cached = cache[file];

      if (cached !== undefined && cached.hash === hash) {
        return `export default ${JSON.stringify({ code, html: cached.html })};`;
      }

      const { tokens } = (await getHighlighter()).codeToTokens(code, {
        lang: "tsx",
        themes: codeThemes,
        defaultColor: "light-dark()",
      });
      const html = tokens
        .map((line) => `<span class="line">${line.map(tokenHtml).join("")}</span>`)
        .join("\n");

      cache[file] = { hash, html };
      scheduleSave();

      return `export default ${JSON.stringify({ code, html })};`;
    },
  };
}
