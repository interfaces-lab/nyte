import { watch } from "node:fs";
import type { FSWatcher } from "node:fs";
import { lstat, readFile, readdir } from "node:fs/promises";
import { basename, dirname, join, sep } from "node:path";
import { dev } from "@nyte-ai/core";
import type { Disposer } from "@nyte-ai/schema";
import ignore from "ignore";
import { readErrorCode } from "../../fs-errors.ts";

type TreeEntry =
  | { readonly path: string; readonly kind: "directory"; readonly size: null }
  | {
      readonly path: string;
      readonly kind: "file" | "symlink";
      readonly size: number;
      readonly mtimeMs: number;
      readonly ino: number;
    };

export type WalkFrame =
  | { readonly kind: "entries"; readonly entries: readonly TreeEntry[] }
  | { readonly kind: "complete" }
  | { readonly kind: "incomplete"; readonly reason: "limit" | "permission" };

export interface Ignores {
  matches(path: string, directory: boolean): boolean | Promise<boolean>;
  ignored(path: string, directory: boolean): Promise<boolean>;
  forget(directory: string): void;
}

export const WALK_LIMIT = 50_000;

const WALK_PAGE = 500;

const WALK_LOOKAHEAD = 8;

type Matcher = ReturnType<typeof ignore>;

export function createIgnores(root: string): Ignores {
  const rules = new Map<string, Promise<Matcher | null>>();
  const resolved = new Map<string, Matcher | null>();

  const loadRules = (directory: string): Promise<Matcher | null> => {
    const known = rules.get(directory);

    if (known !== undefined) return known;
    const sources = [join(root, directory, ".gitignore")];

    if (directory === "") sources.push(join(root, ".git", "info", "exclude"));

    const loaded = Promise.all(
      sources.map((source) => readFile(source, "utf8").catch(() => null)),
    ).then((texts) => {
      const found = texts.filter((text) => text !== null);

      const matcher =
        found.length === 0
          ? null
          : found.reduce((accumulator: Matcher, text) => accumulator.add(text), ignore());

      if (rules.get(directory) === loaded) resolved.set(directory, matcher);

      return matcher;
    });

    rules.set(directory, loaded);

    return loaded;
  };

  const matches = (path: string, directory: boolean): boolean | Promise<boolean> => {
    const segments = path.split("/");

    if (segments.includes(".git")) return true;
    const prefixes = [""];

    for (let depth = 1; depth < segments.length; depth += 1) {
      const segment = segments[depth - 1] ?? "";
      prefixes.push(depth === 1 ? segment : `${prefixes[depth - 1] ?? ""}/${segment}`);
    }

    const known = prefixes.map((prefix) => resolved.get(prefix));

    if (known.every((matcher) => matcher !== undefined)) {
      return verdict(path, directory, prefixes, known);
    }

    return Promise.all(prefixes.map(loadRules)).then((matchers) =>
      verdict(path, directory, prefixes, matchers),
    );
  };

  return {
    matches,
    async ignored(path, directory) {
      const segments = path.split("/");
      let prefix = "";

      for (let depth = 1; depth < segments.length; depth += 1) {
        const segment = segments[depth - 1] ?? "";
        prefix = prefix === "" ? segment : `${prefix}/${segment}`;

        if (await matches(prefix, true)) return true;
      }

      return matches(path, directory);
    },
    forget(directory) {
      rules.delete(directory);
      resolved.delete(directory);
    },
  };
}

export async function* walkTree(
  root: string,
  options: {
    readonly directory?: string;
    readonly ignored: "exclude" | "include";
    readonly ignores?: Ignores;
    readonly limit?: number;
    readonly page?: number;
  },
): AsyncGenerator<WalkFrame> {
  const ignores = options.ignores ?? createIgnores(root);
  const limit = options.limit ?? WALK_LIMIT;
  const size = options.page ?? WALK_PAGE;
  const queue = [trimSlashes(options.directory ?? "")];
  const listings = new Map<number, Promise<Listing>>();
  let head = 0;
  let page: TreeEntry[] = [];
  let count = 0;
  let denied = false;

  const list = (index: number): Promise<Listing> =>
    listDirectory(root, queue[index] ?? "", options.ignored, ignores);

  while (head < queue.length) {
    const next = listings.get(head) ?? list(head);
    listings.delete(head);
    head += 1;

    for (let ahead = head; ahead < Math.min(queue.length, head + WALK_LOOKAHEAD); ahead += 1) {
      if (!listings.has(ahead)) listings.set(ahead, list(ahead));
    }

    const listing = await next;
    denied ||= listing.denied;

    for (const entry of listing.entries) {
      page.push(entry);
      count += 1;

      if (entry.kind === "directory") queue.push(entry.path);

      if (count >= limit) {
        yield { kind: "entries", entries: page };
        yield { kind: "incomplete", reason: "limit" };

        return;
      }

      if (page.length >= size) {
        yield { kind: "entries", entries: page };
        page = [];
      }
    }
  }

  if (page.length > 0) yield { kind: "entries", entries: page };
  yield denied ? { kind: "incomplete", reason: "permission" } : { kind: "complete" };
}

export function watchTree(
  root: string,
  options: {
    readonly delay: number;
    readonly poll: number | null;
    readonly unwatched?: () => void;
  },
  changed: (paths: ReadonlySet<string>) => void,
): Disposer {
  let pending = new Set<string>();
  let timer: ReturnType<typeof setTimeout> | null = null;
  let polling: ReturnType<typeof setTimeout> | null = null;
  let watcher: FSWatcher | null = null;
  let fellBack = false;
  let stopped = false;

  const flush = (): void => {
    timer = null;
    const paths = pending;
    pending = new Set();

    if (!stopped && paths.size > 0) changed(paths);
  };

  const note = (path: string): void => {
    pending.add(path);
    timer ??= setTimeout(flush, options.delay);
  };

  const poll = (every: number): void => {
    let known: Map<string, string> | null = null;

    const tick = async (): Promise<void> => {
      const seen = new Map<string, string>();

      for await (const frame of walkTree(root, { ignored: "include" })) {
        if (frame.kind !== "entries") continue;

        const stamps = await Promise.all(
          frame.entries.map((entry) =>
            entry.kind === "directory"
              ? lstat(join(root, entry.path)).then(
                  (stats) => `${stats.size}:${stats.mtimeMs}`,
                  () => "",
                )
              : Promise.resolve(`${entry.size}:${entry.mtimeMs}`),
          ),
        );

        for (const [index, entry] of frame.entries.entries()) {
          seen.set(entry.path, stamps[index] ?? "");
        }
      }

      if (known !== null) {
        for (const [path, stamp] of seen) if (known.get(path) !== stamp) note(path);

        for (const path of known.keys()) if (!seen.has(path)) note(path);
      }

      known = seen;
    };

    const again = (): void => {
      if (stopped) return;
      polling = setTimeout(() => {
        tick().then(again, again);
      }, every);
    };

    tick().then(again, again);
  };

  const fallback = (): void => {
    watcher?.close();
    watcher = null;

    if (stopped || fellBack) return;
    fellBack = true;
    options.unwatched?.();

    if (options.poll !== null) poll(options.poll);
  };

  try {
    watcher = watch(
      root,
      { recursive: true, ignore: (path) => path.split(/[\\/]/).includes("node_modules") },
      (_event, filename) => note(filename === null ? "" : filename.split(sep).join("/")),
    );
    watcher.on("error", fallback);
  } catch {
    fallback();
  }

  return () => {
    stopped = true;
    watcher?.close();

    if (timer !== null) clearTimeout(timer);

    if (polling !== null) clearTimeout(polling);
  };
}

export function watchPath(
  target: string,
  options: { readonly delay: number },
  changed: (paths: ReadonlySet<string>) => void,
): Disposer {
  let pending = new Set<string>();
  let timer: ReturnType<typeof setTimeout> | null = null;
  let watchers: FSWatcher[] = [];
  let generation = 0;
  let moved = false;
  let stopped = false;

  const flush = (): void => {
    timer = null;
    const paths = pending;
    pending = new Set();

    if (stopped) return;

    if (!moved) {
      if (paths.size > 0) changed(paths);

      return;
    }

    moved = false;
    void arm().then(() => {
      if (!stopped && paths.size > 0) changed(paths);
    });
  };

  const note = (path: string, replaced: boolean): void => {
    pending.add(path);
    moved ||= replaced;
    timer ??= setTimeout(flush, options.delay);
  };

  const listen = (
    at: string,
    recursive: boolean,
    heard: (event: string, name: string | null) => void,
  ): void => {
    try {
      const watcher = watch(at, { recursive, persistent: false }, (event, name) =>
        heard(event, name === null ? null : name.split(sep).join("/")),
      );

      watcher.on("error", () => note("", true));
      watchers.push(watcher);
      dev("files", "watching", { path: at, recursive });
    } catch {}
  };

  const arm = async (): Promise<void> => {
    generation += 1;
    const armed = generation;

    for (const watcher of watchers) watcher.close();
    watchers = [];
    let existing = target;
    let missing: string | null = null;
    let stats = await lstat(existing).catch(() => null);

    while (stats === null) {
      const parent = dirname(existing);

      if (parent === existing) return;
      missing = basename(existing);
      existing = parent;
      stats = await lstat(existing).catch(() => null);
    }

    if (stopped || armed !== generation) return;

    if (missing !== null) {
      const awaited = missing;

      if (!stats.isDirectory()) return;
      listen(existing, false, (_event, name) => {
        if (name === null || name === awaited) note("", true);
      });
      const appeared = await lstat(join(existing, awaited)).catch(() => null);

      if (appeared !== null && !stopped && armed === generation) note("", true);

      return;
    }

    if (!stats.isDirectory()) {
      listen(target, false, (event) => note("", event === "rename"));

      return;
    }

    const own = basename(target);
    listen(target, true, (_event, name) => note(name ?? "", false));
    listen(dirname(target), false, (event, name) => {
      if (name === null || name === own) note("", event === "rename");
    });
  };

  void arm();

  return () => {
    stopped = true;
    generation += 1;

    for (const watcher of watchers) watcher.close();
    watchers = [];

    if (timer !== null) clearTimeout(timer);
  };
}

function verdict(
  path: string,
  directory: boolean,
  prefixes: readonly string[],
  matchers: readonly (Matcher | null | undefined)[],
): boolean {
  let result = false;

  for (let depth = 0; depth < prefixes.length; depth += 1) {
    const matcher = matchers[depth];
    const prefix = prefixes[depth] ?? "";

    if (matcher === null || matcher === undefined) continue;
    const tail = depth === 0 ? path : path.slice(prefix.length + 1);

    if (!ignore.isPathValid(tail)) continue;
    const test = matcher.test(directory ? `${tail}/` : tail);

    if (test.ignored) result = true;
    else if (test.unignored) result = false;
  }

  return result;
}

interface Listing {
  readonly entries: readonly TreeEntry[];
  readonly denied: boolean;
}

async function listDirectory(
  root: string,
  directory: string,
  ignored: "exclude" | "include",
  ignores: Ignores,
): Promise<Listing> {
  let denied = false;

  const listed = await readdir(join(root, directory), { withFileTypes: true }).catch(
    (error: unknown) => {
      if (readErrorCode(error) === "EACCES" || readErrorCode(error) === "EPERM") denied = true;

      return null;
    },
  );

  if (listed === null) return { entries: [], denied };
  listed.sort((left, right) => (left.name < right.name ? -1 : left.name > right.name ? 1 : 0));

  const candidates = listed.flatMap((dirent): { path: string; kind: TreeEntry["kind"] }[] => {
    const path = directory === "" ? dirent.name : `${directory}/${dirent.name}`;

    const kind = dirent.isSymbolicLink()
      ? "symlink"
      : dirent.isDirectory()
        ? "directory"
        : dirent.isFile()
          ? "file"
          : null;

    return kind === null || dirent.name === ".git" ? [] : [{ path, kind }];
  });

  const verdicts =
    ignored === "include"
      ? []
      : candidates.map((candidate) =>
          ignores.matches(candidate.path, candidate.kind === "directory"),
        );

  const excluded = verdicts.every((answer): answer is boolean => typeof answer === "boolean")
    ? verdicts
    : await Promise.all(verdicts.map((answer) => Promise.resolve(answer)));

  const entries = await Promise.all(
    candidates
      .filter((_candidate, index) => !excluded[index])
      .map(({ path, kind }): Promise<TreeEntry | null> =>
        kind === "directory"
          ? Promise.resolve({ path, kind, size: null })
          : lstat(join(root, path)).then(
              (stats) => ({ path, kind, size: stats.size, mtimeMs: stats.mtimeMs, ino: stats.ino }),
              () => null,
            ),
      ),
  );

  return { entries: entries.filter((entry) => entry !== null), denied: false };
}

function trimSlashes(path: string): string {
  return path
    .replaceAll("\\", "/")
    .replaceAll(/^\.?\/+|\/+$/g, "")
    .replace(/^\.$/, "");
}
