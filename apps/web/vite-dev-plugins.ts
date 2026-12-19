import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Plugin, PluginOption } from "vite";

const WEB_DIR = fileURLToPath(new URL(".", import.meta.url));
const REPO_DIR = fileURLToPath(new URL("../..", import.meta.url));
const CACHE_DIR = join(WEB_DIR, "node_modules/.cache/nyte-web");
const STYLEX_SERVE_CACHE_FILE = join(CACHE_DIR, "stylex-serve-v1.json");
const MDX_SERVE_CACHE_FILE = join(CACHE_DIR, "mdx-serve-v1.json");
const SOURCE_CONFIG_FILE = join(WEB_DIR, "source.config.ts");

const STYLEX_TOKEN_FILE =
  /(?:(?:tokens|theme|vars|schema|roles|marker)\.stylex\.tsx?|\/packages\/ui\/src\/styles\/[^/]+\.stylex\.tsx?|\/apps\/web\/src\/[^?]+\.stylex\.tsx?)$/u;
const STYLEX_ID_FILTER = {
  include: /\.[cm]?[jt]sx?(?:\?|$)/u,
  exclude: /\/node_modules\/(?!@nyte-ai\/)/u,
};

const CENTRAL_VIRTUAL_PREFIX = "virtual:nyte-central-icons/";
const CENTRAL_BASE_RE =
  /^import (\w+) from"react";(.*?);export\{(\w+) as CentralIconBase\};(?:\s*\/\/#[^\n]*)?\s*$/su;
const CENTRAL_ICON_RE =
  /^import (\w+) from"react";import \w+ from"react";.*?;(\w+)\.displayName="CentralIconBase";.*?;(var (\w+)=\1\.memo\()/su;
const CENTRAL_EXPORT_TAIL_RE = /;export\{[^}]+\};(?:\s*\/\/#[^\n]*)?\s*$/u;
const CENTRAL_BARREL_IMPORT_RE =
  /import\s*\{([^}]+)\}\s*from\s*["'](central-icons(?:-filled|-site)?)["'];?/gu;

interface IconExport {
  readonly subpath: string;
  readonly exported: string;
}

function sha256(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

function plainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseCentralBarrel(dir: string): ReadonlyMap<string, IconExport> {
  const barrel = join(dir, "index.mjs");
  const exports = new Map<string, IconExport>();

  if (!existsSync(barrel)) return exports;

  const source = readFileSync(barrel, "utf8");
  const pattern = /export\s*\{([^}]+)\}\s*from\s*"\.\/([^"]+)"/gu;

  for (const match of source.matchAll(pattern)) {
    const specifiers = match[1];
    const subpath = match[2];

    if (specifiers === undefined || subpath === undefined) continue;

    for (const part of specifiers.split(",")) {
      const trimmed = part.trim();

      if (trimmed === "") continue;
      const [rawExported, rawAlias] = trimmed.split(/\s+as\s+/u);

      if (rawExported === undefined) continue;
      exports.set((rawAlias ?? rawExported).trim(), {
        subpath,
        exported: rawExported.trim(),
      });
    }
  }

  return exports;
}

function buildCentralVirtualModule(
  dir: string,
  table: ReadonlyMap<string, IconExport>,
  names: readonly string[],
): string {
  const basePath = join(dir, "CentralIconBase/index.mjs");
  const baseSource = existsSync(basePath) ? readFileSync(basePath, "utf8") : "";
  const baseMatch = CENTRAL_BASE_RE.exec(baseSource);

  const lines: string[] = ['import __R from "react";'];

  if (baseMatch !== null) {
    const [, reactVar, baseBody, baseExportVar] = baseMatch;

    lines.push(
      `const __B = /* @__PURE__ */ (() => { const ${reactVar} = __R; ${baseBody}; return ${baseExportVar}; })();`,
    );
  } else {
    lines.push(`import { CentralIconBase as __B } from ${JSON.stringify(basePath)};`);
  }

  for (const name of names) {
    if (name === "CentralIconBase") {
      lines.push("export { __B as CentralIconBase };");
      continue;
    }

    const target = table.get(name);

    if (target === undefined) continue;

    const file = join(dir, target.subpath);
    const source = readFileSync(file, "utf8");
    const match = CENTRAL_ICON_RE.exec(source);

    if (match !== null && CENTRAL_EXPORT_TAIL_RE.test(source)) {
      const [prefix, reactVar, baseVar, declStart, glyphVar] = match;
      const body = `${declStart}${source.slice(prefix.length).replace(CENTRAL_EXPORT_TAIL_RE, "")}`;

      lines.push(
        `export const ${name} = /* @__PURE__ */ (() => { const ${reactVar} = __R, ${baseVar} = __B; ${body}; return ${glyphVar}; })();`,
      );
    } else if (target.exported === "default") {
      lines.push(`export { default as ${name} } from ${JSON.stringify(file)};`);
    } else if (target.exported === name) {
      lines.push(`export { ${target.exported} } from ${JSON.stringify(file)};`);
    } else {
      lines.push(`export { ${target.exported} as ${name} } from ${JSON.stringify(file)};`);
    }
  }

  return `${lines.join("\n")}\n`;
}

/**
 * Rewrites each import from the `central-icons` packages to a virtual module that holds only the
 * icons it names and one shared `CentralIconBase`. The packages' index files export over two
 * thousand icons, so this cuts the icons the browser loads from about 30 MB to about 80 KB, and
 * Vite no longer pre-bundles the whole set.
 *
 * `packages` maps each package name to its folder on disk. An import that names anything the
 * package's index doesn't export is left as it is.
 */
export function bundleUsedCentralIcons(packages: Readonly<Record<string, string>>): Plugin {
  const tables = new Map<string, ReadonlyMap<string, IconExport>>();

  for (const [name, dir] of Object.entries(packages)) {
    tables.set(name, parseCentralBarrel(dir));
  }

  const bundles = new Map<string, { readonly pkg: string; readonly names: readonly string[] }>();
  const generated = new Map<string, string>();

  return {
    name: "nyte:central-icons-virtual",
    enforce: "pre",
    transform: {
      filter: {
        id: /(?:\/packages\/ui\/src\/glyphs\/central\.tsx|\/apps\/web\/src\/lib\/icon-set\/central\.ts)(?:\?|$)/u,
      },
      handler(code) {
        let changed = false;

        const next = code.replaceAll(
          CENTRAL_BARREL_IMPORT_RE,
          (full, specifiers: string, pkg: string) => {
            const table = tables.get(pkg);
            const dir = packages[pkg];

            if (table === undefined || dir === undefined || table.size === 0) return full;

            const names: string[] = [];

            for (const part of specifiers.split(",")) {
              const trimmed = part.trim();

              if (trimmed === "") continue;
              const [rawImported] = trimmed.split(/\s+as\s+/u);

              if (rawImported === undefined) continue;
              const imported = rawImported.trim();

              if (imported !== "CentralIconBase" && !table.has(imported)) return full;
              names.push(imported);
            }

            if (names.length === 0) return full;

            const sorted = [...new Set(names)].sort();
            const hash = sha256(`${pkg}\0${dir}\0${sorted.join(",")}`).slice(0, 12);
            const virtualId = `${CENTRAL_VIRTUAL_PREFIX}${pkg}/${hash}.mjs`;

            bundles.set(virtualId, { pkg, names: sorted });
            changed = true;

            return `import {${specifiers}} from ${JSON.stringify(virtualId)};`;
          },
        );

        return changed ? { code: next, map: null } : null;
      },
    },
    resolveId: {
      filter: { id: /^virtual:nyte-central-icons\//u },
      handler(id) {
        if (bundles.has(id)) return `\0${id}`;
        return null;
      },
    },
    load: {
      filter: { id: /^\0virtual:nyte-central-icons\//u },
      handler(id) {
        const key = id.slice(1);
        const cached = generated.get(key);

        if (cached !== undefined) return cached;

        const spec = bundles.get(key);

        if (spec === undefined) return null;

        const dir = packages[spec.pkg];
        const table = tables.get(spec.pkg);

        if (dir === undefined || table === undefined) return null;

        const code = buildCentralVirtualModule(dir, table, spec.names);

        generated.set(key, code);
        return code;
      },
    },
  };
}

interface StylexSharedStore {
  readonly rulesById: Map<string, unknown[]>;
  version: number;
}

interface StylexCachedEntry {
  readonly hash: string;
  readonly code: string | null;
  readonly rules: unknown[];
}

function readSharedStore(plugin: object): (() => StylexSharedStore) | undefined {
  if (!("__stylexGetSharedStore" in plugin)) return undefined;
  const getter: unknown = plugin.__stylexGetSharedStore;

  if (typeof getter !== "function") return undefined;

  return () => {
    const store: unknown = getter();

    if (
      !plainRecord(store) ||
      !(store.rulesById instanceof Map) ||
      typeof store.version !== "number"
    ) {
      throw new Error("Unexpected StyleX shared store shape.");
    }

    const rulesById: Map<string, unknown[]> = store.rulesById;

    return {
      rulesById,
      get version(): number {
        return typeof store.version === "number" ? store.version : 0;
      },
      set version(next: number) {
        store.version = next;
      },
    };
  };
}

function transformedCode(result: unknown): string | undefined {
  return plainRecord(result) && typeof result.code === "string" ? result.code : undefined;
}

function sameRules(previous: unknown[] | undefined, next: unknown[]): boolean {
  if (previous === next) return true;
  if (previous === undefined || previous.length !== next.length) return false;

  return JSON.stringify(previous) === JSON.stringify(next);
}

function collectStylexFiles(dir: string, out: string[]): void {
  if (!existsSync(dir)) return;

  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name === "dist" || entry.name.startsWith(".")) {
      continue;
    }
    const full = join(dir, entry.name);

    if (entry.isDirectory()) {
      collectStylexFiles(full, out);
    } else if (entry.name.endsWith(".stylex.ts") || entry.name.endsWith(".stylex.tsx")) {
      out.push(full);
    }
  }
}

function computeStylexEpoch(): string {
  const hash = createHash("sha256");

  hash.update("v1:serve\n");

  const files = [join(REPO_DIR, "packages/ui/stylex.mjs")];

  collectStylexFiles(join(REPO_DIR, "packages/ui/src"), files);
  collectStylexFiles(join(WEB_DIR, "src"), files);
  files.sort();

  for (const file of files) {
    if (!existsSync(file)) continue;
    hash.update(file);
    hash.update("\0");
    hash.update(readFileSync(file));
    hash.update("\0");
  }

  return hash.digest("hex");
}

function loadStylexCache(epoch: string): Record<string, StylexCachedEntry> {
  try {
    const raw: unknown = JSON.parse(readFileSync(STYLEX_SERVE_CACHE_FILE, "utf8"));

    if (!plainRecord(raw) || raw.epoch !== epoch || !plainRecord(raw.entries)) return {};

    const parsed: Record<string, StylexCachedEntry> = {};

    for (const [id, entry] of Object.entries(raw.entries)) {
      if (
        !plainRecord(entry) ||
        typeof entry.hash !== "string" ||
        (entry.code !== null && typeof entry.code !== "string") ||
        !Array.isArray(entry.rules)
      ) {
        return {};
      }
      parsed[id] = { hash: entry.hash, code: entry.code, rules: entry.rules };
    }

    return parsed;
  } catch {
    return {};
  }
}

function saveJsonCache(file: string, payload: unknown): void {
  try {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, JSON.stringify(payload));
  } catch {
    void 0;
  }
}

/**
 * Speeds up StyleX's Vite plugin on the dev server. It skips files that never mention
 * `"stylex"`, keeps each transform in a disk cache keyed by the file's hash, and loads the
 * cached CSS rules when the server starts. Server and browser transforms then share the work,
 * and a restart doesn't redo it. Use it only for `vite dev`.
 */
export function accelerateStylexServe(plugins: PluginOption): PluginOption {
  let epoch = computeStylexEpoch();
  let entries = loadStylexCache(epoch);
  let dirty = false;
  let saveTimer: ReturnType<typeof setTimeout> | undefined;

  const flushSave = (): void => {
    if (saveTimer !== undefined) {
      clearTimeout(saveTimer);
      saveTimer = undefined;
    }

    if (dirty) {
      saveJsonCache(STYLEX_SERVE_CACHE_FILE, { epoch, entries });
      dirty = false;
    }
  };

  const scheduleSave = (): void => {
    dirty = true;
    if (saveTimer !== undefined) clearTimeout(saveTimer);
    saveTimer = setTimeout(flushSave, 400);
    saveTimer.unref();
  };

  const wrap = (entry: PluginOption): PluginOption => {
    if (Array.isArray(entry)) return entry.map(wrap);

    if (
      entry !== null &&
      entry !== undefined &&
      typeof entry === "object" &&
      "transform" in entry &&
      typeof entry.transform === "function"
    ) {
      const originalTransform = entry.transform;
      const originalBuildEnd = "buildEnd" in entry ? entry.buildEnd : undefined;
      const originalHandleHotUpdate =
        "handleHotUpdate" in entry ? entry.handleHotUpdate : undefined;
      const originalConfigureServer =
        "configureServer" in entry ? entry.configureServer : undefined;
      const getSharedStore = readSharedStore(entry);

      const wrapped: Plugin = {
        ...entry,
        configureServer(server) {
          server.httpServer?.once("close", flushSave);

          if (getSharedStore !== undefined) {
            const shared = getSharedStore();
            let hydrated = false;

            for (const [id, cached] of Object.entries(entries)) {
              if (cached.rules.length > 0 && !shared.rulesById.has(id)) {
                shared.rulesById.set(id, cached.rules);
                hydrated = true;
              }
            }

            if (hydrated) shared.version += 1;
          }

          if (typeof originalConfigureServer === "function") {
            return originalConfigureServer.call(this, server);
          }

          if (originalConfigureServer !== undefined && "handler" in originalConfigureServer) {
            return originalConfigureServer.handler.call(this, server);
          }
        },
        handleHotUpdate(context) {
          if (STYLEX_TOKEN_FILE.test(context.file)) {
            epoch = computeStylexEpoch();
            entries = {};
            scheduleSave();
          } else {
            let removed = false;

            for (const key of Object.keys(entries)) {
              if (key === context.file || key.startsWith(`${context.file}?`)) {
                delete entries[key];
                removed = true;
              }
            }

            if (removed) scheduleSave();
          }

          if (typeof originalHandleHotUpdate === "function") {
            return originalHandleHotUpdate.call(this, context);
          }

          if (originalHandleHotUpdate !== undefined && "handler" in originalHandleHotUpdate) {
            return originalHandleHotUpdate.handler.call(this, context);
          }
        },
        buildEnd(...args) {
          flushSave();

          if (typeof originalBuildEnd === "function") {
            return originalBuildEnd.apply(this, args);
          }
        },
        transform: {
          filter: { id: STYLEX_ID_FILTER },
          async handler(code, id, options) {
            if (getSharedStore === undefined) {
              return originalTransform.call(this, code, id, options);
            }

            const shared = getSharedStore();

            if (!code.includes("stylex")) {
              if (!shared.rulesById.has(id)) return null;

              if (id in entries) {
                delete entries[id];
                scheduleSave();
              }

              return originalTransform.call(this, code, id, options);
            }

            const hash = sha256(code);
            const cached = entries[id];

            if (cached !== undefined && cached.hash === hash) {
              if (cached.rules.length > 0) {
                if (!sameRules(shared.rulesById.get(id), cached.rules)) {
                  shared.rulesById.set(id, cached.rules);
                  shared.version += 1;
                }
              } else if (shared.rulesById.delete(id)) {
                shared.version += 1;
              }

              return cached.code === null ? null : { code: cached.code, map: null };
            }

            const result = await originalTransform.call(this, code, id, options);
            const nextCode = transformedCode(result);

            if (nextCode !== undefined) {
              const rules = getSharedStore().rulesById.get(id) ?? [];

              entries[id] = { hash, code: nextCode, rules };
              scheduleSave();
            } else if (result === null || result === undefined) {
              entries[id] = { hash, code: null, rules: [] };
              scheduleSave();
            }

            return result;
          },
        },
      };

      return wrapped;
    }

    return entry;
  };

  return wrap(plugins);
}

interface MdxCachedEntry {
  readonly hash: string;
  readonly code: string;
}

const MDX_EPOCH_FILES = [
  SOURCE_CONFIG_FILE,
  join(WEB_DIR, "src/lib/shared.ts"),
  join(WEB_DIR, "src/lib/docs.ts"),
];

function computeMdxEpoch(): string {
  const hash = createHash("sha256");

  hash.update("v1:mdx-serve\n");

  for (const file of MDX_EPOCH_FILES) {
    if (!existsSync(file)) continue;
    hash.update(file);
    hash.update("\0");
    hash.update(readFileSync(file));
    hash.update("\0");
  }

  return hash.digest("hex");
}

function loadMdxCache(epoch: string): Record<string, MdxCachedEntry> {
  try {
    const raw: unknown = JSON.parse(readFileSync(MDX_SERVE_CACHE_FILE, "utf8"));

    if (!plainRecord(raw) || raw.epoch !== epoch || !plainRecord(raw.entries)) return {};

    const parsed: Record<string, MdxCachedEntry> = {};

    for (const [id, entry] of Object.entries(raw.entries)) {
      if (plainRecord(entry) && typeof entry.hash === "string" && typeof entry.code === "string") {
        parsed[id] = { hash: entry.hash, code: entry.code };
      }
    }

    return parsed;
  } catch {
    return {};
  }
}

function findPluginByName(plugins: readonly PluginOption[], name: string): Plugin | undefined {
  for (const item of plugins) {
    if (Array.isArray(item)) {
      const nested = findPluginByName(item, name);

      if (nested !== undefined) return nested;
      continue;
    }

    if (
      item !== null &&
      item !== undefined &&
      typeof item === "object" &&
      "name" in item &&
      item.name === name
    ) {
      return item;
    }
  }

  return undefined;
}

/**
 * Adds a disk cache, keyed by each file's hash, to the `fumadocs-mdx:mdx` plugin on the dev
 * server. Fumadocs caches only in production builds. With the cache, a restart neither starts
 * Shiki nor compiles MDX pages that haven't changed. `plugins` is what `fumadocsMdx()`
 * returns. Anything else passes through unchanged.
 */
export function accelerateMdxServe(plugins: PluginOption): PluginOption {
  if (!Array.isArray(plugins)) return plugins;

  const corePlugin = findPluginByName(plugins, "fumadocs-mdx");
  const mdxPlugin = findPluginByName(plugins, "fumadocs-mdx:mdx");

  if (corePlugin === undefined || mdxPlugin === undefined) return plugins;

  let epoch = computeMdxEpoch();
  let entries = loadMdxCache(epoch);
  let dirty = false;
  let saveTimer: ReturnType<typeof setTimeout> | undefined;

  const flushSave = (): void => {
    if (saveTimer !== undefined) {
      clearTimeout(saveTimer);
      saveTimer = undefined;
    }

    if (dirty) {
      saveJsonCache(MDX_SERVE_CACHE_FILE, { epoch, entries });
      dirty = false;
    }
  };

  const scheduleSave = (): void => {
    dirty = true;
    if (saveTimer !== undefined) clearTimeout(saveTimer);
    saveTimer = setTimeout(flushSave, 400);
    saveTimer.unref();
  };

  const wrapMdxTransform = (): void => {
    const original = mdxPlugin.transform;

    if (original === undefined) return;

    const invoke = typeof original === "function" ? original : original.handler;
    const base = typeof original === "function" ? {} : original;

    mdxPlugin.transform = {
      ...base,
      async handler(code, id, options) {
        if (id.includes("virtual:vite-rsc")) return null;

        const hash = sha256(code);
        const cached = entries[id];

        if (cached !== undefined && cached.hash === hash) {
          if (existsSync(SOURCE_CONFIG_FILE)) this.addWatchFile(SOURCE_CONFIG_FILE);
          return { code: cached.code, map: null };
        }

        const result = await invoke.call(this, code, id, options);
        const nextCode = transformedCode(result);

        if (nextCode !== undefined) {
          entries[id] = { hash, code: nextCode };
          scheduleSave();
        }

        return result;
      },
    };
  };

  const originalConfig = corePlugin.config;
  const originalConfigureServer = corePlugin.configureServer;

  corePlugin.config = async function config(userConfig, env) {
    const result =
      typeof originalConfig === "function"
        ? await originalConfig.call(this, userConfig, env)
        : originalConfig !== undefined && "handler" in originalConfig
          ? await originalConfig.handler.call(this, userConfig, env)
          : undefined;

    wrapMdxTransform();
    return result;
  };

  corePlugin.configureServer = function configureServer(server) {
    server.httpServer?.once("close", flushSave);

    if (typeof originalConfigureServer === "function") {
      return originalConfigureServer.call(this, server);
    }

    if (originalConfigureServer !== undefined && "handler" in originalConfigureServer) {
      return originalConfigureServer.handler.call(this, server);
    }
  };

  const cacheLifecycle: Plugin = {
    name: "nyte:mdx-cache-lifecycle",
    handleHotUpdate(context) {
      if (MDX_EPOCH_FILES.includes(context.file)) {
        epoch = computeMdxEpoch();
        entries = {};
        scheduleSave();
        return;
      }

      if (context.file.endsWith(".mdx") || context.file.endsWith(".md")) {
        let removed = false;

        for (const key of Object.keys(entries)) {
          if (key === context.file || key.startsWith(`${context.file}?`)) {
            delete entries[key];
            removed = true;
          }
        }

        if (removed) scheduleSave();
      }
    },
    buildEnd: flushSave,
  };

  return [...plugins, cacheLifecycle];
}
