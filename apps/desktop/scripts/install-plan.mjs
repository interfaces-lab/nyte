import { createHash } from "node:crypto";
import { existsSync, statSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";

export const PARTS = ["app", "server", "engine", "tui"];

export const CLI_PARTS = ["server", "engine", "tui"];

const PART_TASKS = {
  server: "server#build",
  engine: "@nyte-ai/agent#build",
  tui: "@nyte-ai/tui#build",
};

const POSITIONAL_LIMIT = 21;

const RELEASE_VERSION = "NYTE_RELEASE_VERSION=";

export const STAGED_FOLDER = /^nyte-.+-\d{8}T\d{6}Z$/u;

export const USAGE = `Usage:
  pnpm install:desktop [--head]  build the app around the installed server, engine and TUI, and stage it
  pnpm install:server [--head]   build the app, server, engine and TUI, and stage them

Nothing stops. Settings → General restarts the app into the staged build, and
Settings → Server restarts the server into its new version. With no app or no
server running, the build goes straight to /Applications.

--head  build the last commit, in a worktree kept at ~/.nyte/build/head, instead of the working tree`;

/**
 * @param {readonly string[]} argv
 * @returns {{ server: boolean, head: boolean } | undefined}
 */
export function parseOptions(argv) {
  const options = argv.filter((argument) => argument !== "--");
  const known = new Set(["--server", "--head"]);

  if (options.some((option) => !known.has(option))) return undefined;

  return { server: options.includes("--server"), head: options.includes("--head") };
}

/**
 * @param {{ globalCacheInputs: any, tasks: readonly any[] }} dry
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
        hash.update(
          JSON.stringify([
            task.taskId,
            task.hashOfExternalDependencies,
            task.resolvedTaskDefinition,
            settings(task.environmentVariables),
            sorted(task.inputs),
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

function settings(variables) {
  return [...(variables?.configured ?? []), ...(variables?.inferred ?? [])]
    .filter((setting) => !setting.startsWith(RELEASE_VERSION))
    .toSorted((left, right) => (left < right ? -1 : 1));
}

function sorted(record) {
  return Object.entries(record ?? {}).toSorted(([left], [right]) => (left < right ? -1 : 1));
}

/**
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

export function stagedFolder(version, builtAt) {
  const stamp = builtAt.toISOString().slice(0, 19).replaceAll(/[-:]/gu, "");

  return `nyte-${version.replaceAll(/[^\w.-]/gu, "-")}-${stamp}Z`;
}

/**
 * @param {{ installed: boolean, appRunning: boolean, serverState: string | undefined }} state
 * @returns {"direct" | "stage"}
 */
export function installMode({ installed, appRunning, serverState }) {
  return !appRunning && (!installed || serverState === "stopped") ? "direct" : "stage";
}

/**
 * @param {{ applied: readonly string[] | undefined, userVersion: number } | undefined} database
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
