import { createHash } from "node:crypto";
import { existsSync, statSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";

/** The pieces a staged build can bring, in the order staged.json lists them. */
export const PARTS = ["app", "server", "engine", "tui"];

/** The pieces that ship as the CLI files beside the app, under one version. */
export const CLI_PARTS = ["server", "engine", "tui"];

const PART_TASKS = {
  server: "server#build",
  engine: "@nyte-ai/agent#build",
  tui: "@nyte-ai/tui#build",
};

// WARNING: the server embeds the renderer, so a path listed here must never reach it, or a renderer change ships under the old server version.
const NOT_RENDERER = [
  "src/main/",
  "src/preload/",
  "scripts/",
  "build/",
  "resources/",
  "bench/",
  "parity/",
  "electron-builder.config.ts",
  "vitest.config.ts",
];

// WARNING: mirrors positionalLimit in server/store/migrate.go.
const POSITIONAL_LIMIT = 21;

const RELEASE_VERSION = "NYTE_RELEASE_VERSION=";

/** Matches the name of a staged build's folder, as {@link stagedFolder} writes it. */
export const STAGED_FOLDER = /^nyte-.+-\d{8}T\d{6}Z$/u;

/** The help text the install script prints for an unknown option. */
export const USAGE = `Usage:
  pnpm install:desktop [--head]  build the app around the installed server, engine and TUI, and stage it
  pnpm install:server [--head]   build the app, server, engine and TUI, and stage them

Nothing stops. Settings → General restarts the app into the staged build, and
Settings → Server restarts the server into its new version. With no app or no
server running, the build goes straight to /Applications.

--head  build the last commit, in a worktree kept at ~/.nyte/build/head, instead of the working tree`;

/**
 * Reads the install script's options. A lone `--`, which pnpm passes through, is skipped.
 *
 * @param {readonly string[]} argv
 * @returns {{ server: boolean, head: boolean } | undefined} undefined for an unknown or repeated
 *   option
 */
export function parseOptions(argv) {
  const options = argv.filter((argument) => argument !== "--");
  const known = new Set(["--server", "--head"]);

  if (options.some((option) => !known.has(option)) || new Set(options).size !== options.length) {
    return undefined;
  }

  return { server: options.includes("--server"), head: options.includes("--head") };
}

/**
 * Hashes the sources each CLI piece builds from, as turbo's dry run lists them, leaving out the
 * release version so that a rebuild of the same sources hashes the same.
 *
 * @param {{ globalCacheInputs: any, tasks: readonly any[] }} dry `turbo build --dry=json`
 * @returns {Record<"server" | "engine" | "tui", string>}
 */
export function sourceHashes(dry) {
  const tasks = new Map(dry.tasks.map((task) => [task.taskId, task]));
  const global = dry.globalCacheInputs;

  return Object.fromEntries(
    CLI_PARTS.map((part) => {
      const hash = createHash("sha256");
      hash.update(
        JSON.stringify([
          sorted(global.files),
          global.hashOfExternalDependencies,
          settings(global.environmentVariables),
        ]),
      );

      for (const task of closure(tasks, PART_TASKS[part])) {
        const inputs = sorted(task.inputs).filter(([path]) => counts(part, task.taskId, path));
        hash.update(
          JSON.stringify([
            task.taskId,
            task.hashOfExternalDependencies,
            task.resolvedTaskDefinition,
            settings(task.environmentVariables),
            inputs,
          ]),
        );
      }

      return [part, hash.digest("hex")];
    }),
  );
}

function closure(tasks, id) {
  const found = new Map();
  const visit = (taskId) => {
    if (found.has(taskId)) return;
    const task = tasks.get(taskId);

    if (task === undefined) throw new Error(`turbo's dry run has no ${taskId}.`);
    found.set(taskId, task);

    for (const dependency of task.dependencies ?? []) visit(dependency);
  };

  visit(id);

  return [...found.values()].toSorted((left, right) => left.taskId.localeCompare(right.taskId));
}

function counts(part, taskId, path) {
  if (part !== "server") return true;

  if (taskId === "server#build") return !path.startsWith("../apps/desktop/out/");

  if (taskId === "@nyte-ai/desktop#build") {
    return !NOT_RENDERER.some((excluded) => path.startsWith(excluded));
  }

  return true;
}

function settings(variables) {
  return [...(variables?.configured ?? []), ...(variables?.inferred ?? [])]
    .filter((setting) => !setting.startsWith(RELEASE_VERSION))
    .toSorted((left, right) => (left < right ? -1 : 1));
}

function sorted(record) {
  return Object.entries(record ?? {}).toSorted(([left], [right]) => (left < right ? -1 : 1));
}

/**
 * Decides whether a build keeps the CLI version it builds on, and which pieces it brings.
 * install:desktop always keeps it; install:server keeps it when the sources recorded for that
 * version match. Server and engine share one version, since `engine.hello` turns away any other.
 * A staged baseline's parts still differ from what's installed, so the new build brings them too.
 *
 * @param {{
 *   server: boolean,
 *   baseline: { version: string, parts?: readonly string[] } | undefined,
 *   recorded: Record<string, Record<string, string>>,
 *   hashes: Record<string, string>,
 * }} build
 * @returns {{ keep: boolean, parts: string[] }}
 */
export function versionPlan({ server, baseline, recorded, hashes }) {
  const before = baseline === undefined ? undefined : recorded[baseline.version];
  const changed = server ? CLI_PARTS.filter((part) => before?.[part] !== hashes[part]) : [];
  const parts = PARTS.filter(
    (part) => part === "app" || changed.includes(part) || baseline?.parts?.includes(part),
  );

  return { keep: !server || (baseline !== undefined && changed.length === 0), parts };
}

/**
 * Reads sources.json, which maps each CLI version built here to its source hashes. Text that
 * isn't a JSON object reads as no versions.
 *
 * @param {string} text
 * @returns {Record<string, Record<string, string>>}
 */
export function parseSources(text) {
  try {
    const parsed = JSON.parse(text);

    return typeof parsed === "object" && parsed !== null && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

/**
 * Records the source hashes `version` was built from, replacing any older entry for it. It keeps
 * the most recent `limit` versions and returns a new record.
 *
 * @param {Record<string, Record<string, string>>} recorded
 * @param {string} version
 * @param {Record<string, string>} hashes
 */
export function rememberSources(recorded, version, hashes, limit = 20) {
  const kept = Object.entries(recorded).filter(([known]) => known !== version);
  const entry = Object.fromEntries(CLI_PARTS.map((part) => [part, hashes[part]]));

  return Object.fromEntries([...kept, [version, entry]].slice(-limit));
}

/**
 * Builds the staged.json the app reads to find a staged build. `parts` keeps the order of
 * {@link PARTS}.
 *
 * @param {{
 *   version: string,
 *   app: string,
 *   builtAt: Date,
 *   commit: string,
 *   dirty: boolean,
 *   parts: readonly string[],
 * }} build
 */
export function stagedManifest({ version, app, builtAt, commit, dirty, parts }) {
  return {
    version,
    app,
    built_at: builtAt.toISOString(),
    source: { commit, dirty },
    parts: PARTS.filter((part) => parts.includes(part)),
  };
}

/**
 * Reads staged.json, or returns undefined when it is missing a field, names an app by a relative
 * path, or lists an unknown part.
 *
 * @param {string} text
 * @returns {ReturnType<typeof stagedManifest> | undefined}
 */
export function parseStaged(text) {
  try {
    const parsed = JSON.parse(text);
    const valid =
      typeof parsed?.version === "string" &&
      typeof parsed.app === "string" &&
      parsed.app.startsWith("/") &&
      typeof parsed.built_at === "string" &&
      typeof parsed.source?.commit === "string" &&
      typeof parsed.source.dirty === "boolean" &&
      Array.isArray(parsed.parts) &&
      parsed.parts.every((part) => PARTS.includes(part));

    return valid ? parsed : undefined;
  } catch {
    return undefined;
  }
}

/** Names the folder under ~/.nyte/updates that holds a staged Nyte.app, by version and build time. */
export function stagedFolder(version, builtAt) {
  const stamp = builtAt.toISOString().slice(0, 19).replaceAll(/[-:]/gu, "");

  return `nyte-${version.replaceAll(/[^\w.-]/gu, "-")}-${stamp}Z`;
}

/**
 * Stages unless nothing would have to stop: no app running, and no app installed or no server
 * running. A server that didn't answer counts as running.
 *
 * @param {{ installed: boolean, appRunning: boolean, serverState: string | undefined }} state
 * @returns {"direct" | "stage"}
 */
export function installMode({ installed, appRunning, serverState }) {
  return !appRunning && (!installed || serverState === "stopped") ? "direct" : "stage";
}

/**
 * Says why a server built with `available` migrations would refuse the database, as the store's
 * refuseNewer does, or undefined when it would open it.
 *
 * @param {{ applied: readonly string[] | undefined, userVersion: number } | undefined} database
 *   applied is undefined for a database without schema_migrations
 * @param {readonly string[]} available
 */
export function migrationRefusal(database, available) {
  if (database === undefined) return undefined;

  if (database.applied === undefined) {
    return database.userVersion > POSITIONAL_LIMIT
      ? `its schema version ${database.userVersion} is newer than this build's server reads`
      : undefined;
  }
  const unknown = database.applied.filter((name) => !available.includes(name));

  return unknown.length === 0
    ? undefined
    : `it has applied ${unknown.join(", ")}, which this build's server/store/migrations doesn't have`;
}

/**
 * Reads which migrations the database at file has applied, read-only, or undefined when there's
 * no database yet.
 *
 * @param {string} file
 * @returns {{ applied: string[] | undefined, userVersion: number } | undefined}
 */
export function readDatabase(file) {
  if (!existsSync(file) || statSync(file).size === 0) return undefined;
  const database = new DatabaseSync(file, { readOnly: true });

  try {
    const { user_version: userVersion } = database.prepare("PRAGMA user_version").get();
    const ledgered =
      database
        .prepare("SELECT count(*) AS count FROM sqlite_schema WHERE type = 'table' AND name = ?")
        .get("schema_migrations").count > 0;
    const applied = ledgered
      ? database
          .prepare("SELECT name FROM schema_migrations ORDER BY name")
          .all()
          .map((row) => String(row.name))
      : undefined;

    return { applied, userVersion: Number(userVersion) };
  } finally {
    database.close();
  }
}
