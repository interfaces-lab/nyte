import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it } from "vitest";
import {
  installMode,
  migrationRefusal,
  parseOptions,
  parseSources,
  parseStaged,
  readDatabase,
  rememberSources,
  sourceHashes,
  STAGED_FOLDER,
  stagedFolder,
  stagedManifest,
  versionPlan,
} from "./install-plan.mjs";

const folders = [];

afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

function task(taskId, inputs, dependencies = [], configured = []) {
  return {
    taskId,
    inputs,
    dependencies,
    hashOfExternalDependencies: `${taskId} deps`,
    resolvedTaskDefinition: { outputs: [] },
    environmentVariables: { configured, inferred: [] },
  };
}

function dry(change = {}) {
  const file = (path) => change[path] ?? `${path} v1`;

  return {
    globalCacheInputs: {
      files: { "tsconfig.base.json": file("tsconfig.base.json") },
      hashOfExternalDependencies: "root deps",
      environmentVariables: { configured: [] },
    },
    tasks: [
      task("@nyte-ai/sdk#build", { "src/index.ts": file("sdk/src/index.ts") }),
      task("@nyte-ai/ui#build", { "src/button.tsx": file("ui/src/button.tsx") }),
      task(
        "@nyte-ai/desktop#build",
        {
          "src/renderer/app.tsx": file("desktop/src/renderer/app.tsx"),
          "src/shared/splash.ts": file("desktop/src/shared/splash.ts"),
          "src/main/index.ts": file("desktop/src/main/index.ts"),
          "src/preload/index.ts": file("desktop/src/preload/index.ts"),
          "scripts/install-desktop.mjs": file("desktop/scripts/install-desktop.mjs"),
          "vite.config.ts": file("desktop/vite.config.ts"),
        },
        ["@nyte-ai/sdk#build", "@nyte-ai/ui#build"],
      ),
      task(
        "server#build",
        {
          "store/store.go": file("server/store/store.go"),
          "../go.work": file("go.work"),
          "../apps/desktop/out/renderer/index.html": file("desktop/out/renderer/index.html"),
        },
        ["@nyte-ai/desktop#build"],
        change.version === undefined ? [] : [`NYTE_RELEASE_VERSION=${change.version}`],
      ),
      task("@nyte-ai/agent#build", { "src/engine.ts": file("agent/src/engine.ts") }, [
        "@nyte-ai/sdk#build",
      ]),
      task("@nyte-ai/tui#build", { "src/index.ts": file("tui/src/index.ts") }, [
        "@nyte-ai/sdk#build",
      ]),
    ],
  };
}

function changed(change) {
  const before = sourceHashes(dry());
  const after = sourceHashes(dry(change));

  return ["server", "engine", "tui"].filter((part) => before[part] !== after[part]);
}

describe("parseOptions", () => {
  it("reads the two entry points and --head", () => {
    expect(parseOptions([])).toEqual({ server: false, head: false });
    expect(parseOptions(["--", "--server"])).toEqual({ server: true, head: false });
    expect(parseOptions(["--server", "--head"])).toEqual({ server: true, head: true });
  });

  it("turns away anything else", () => {
    expect(parseOptions(["--restart"])).toBeUndefined();
    expect(parseOptions(["--head", "--head"])).toBeUndefined();
  });
});

describe("sourceHashes", () => {
  it("hashes the same sources the same", () => {
    expect(sourceHashes(dry())).toEqual(sourceHashes(dry()));
  });

  it("counts a renderer change toward the server that embeds it, and nothing else", () => {
    expect(changed({ "desktop/src/renderer/app.tsx": "edited" })).toEqual(["server"]);
    expect(changed({ "desktop/src/shared/splash.ts": "edited" })).toEqual(["server"]);
    expect(changed({ "desktop/vite.config.ts": "edited" })).toEqual(["server"]);
  });

  it("leaves the CLI alone when only the app's main process, preload or scripts change", () => {
    expect(changed({ "desktop/src/main/index.ts": "edited" })).toEqual([]);
    expect(changed({ "desktop/src/preload/index.ts": "edited" })).toEqual([]);
    expect(changed({ "desktop/scripts/install-desktop.mjs": "edited" })).toEqual([]);
  });

  it("ignores the built renderer the server's task lists, and the release version", () => {
    expect(changed({ "desktop/out/renderer/index.html": "rebuilt" })).toEqual([]);
    expect(changed({ version: "0.4.2-nightly.20261218.190655" })).toEqual([]);
  });

  it("counts each piece's own sources and the packages they share", () => {
    expect(changed({ "server/store/store.go": "edited" })).toEqual(["server"]);
    expect(changed({ "go.work": "edited" })).toEqual(["server"]);
    expect(changed({ "agent/src/engine.ts": "edited" })).toEqual(["engine"]);
    expect(changed({ "tui/src/index.ts": "edited" })).toEqual(["tui"]);
    expect(changed({ "ui/src/button.tsx": "edited" })).toEqual(["server"]);
    expect(changed({ "sdk/src/index.ts": "edited" })).toEqual(["server", "engine", "tui"]);
    expect(changed({ "tsconfig.base.json": "edited" })).toEqual(["server", "engine", "tui"]);
  });

  it("names a task the dry run lacks", () => {
    const { globalCacheInputs, tasks } = dry();

    expect(() =>
      sourceHashes({
        globalCacheInputs,
        tasks: tasks.filter(({ taskId }) => taskId !== "@nyte-ai/sdk#build"),
      }),
    ).toThrow("turbo's dry run has no @nyte-ai/sdk#build.");
  });
});

describe("versionPlan", () => {
  const hashes = { server: "s1", engine: "e1", tui: "t1" };

  const baseline = { version: "0.4.1-nightly.20261218.101010" };

  it("keeps the installed CLI for install:desktop whatever changed", () => {
    expect(
      versionPlan({ server: false, baseline, recorded: {}, hashes: { server: "s2" } }),
    ).toEqual({ keep: true, parts: ["app"] });
  });

  it("keeps the version when the sources recorded for it match", () => {
    const recorded = { [baseline.version]: hashes };

    expect(versionPlan({ server: true, baseline, recorded, hashes })).toEqual({
      keep: true,
      parts: ["app"],
    });
  });

  it("stamps a new version for the server and engine together when either changed", () => {
    const recorded = { [baseline.version]: hashes };

    expect(
      versionPlan({ server: true, baseline, recorded, hashes: { ...hashes, server: "s2" } }),
    ).toEqual({ keep: false, parts: ["app", "server"] });
    expect(
      versionPlan({ server: true, baseline, recorded, hashes: { ...hashes, engine: "e2" } }),
    ).toEqual({ keep: false, parts: ["app", "engine"] });
  });

  it("brings the parts a staged baseline brings, since they aren't installed yet", () => {
    const staged = { ...baseline, parts: ["app", "server", "engine", "tui"] };
    const recorded = { [baseline.version]: hashes };

    expect(versionPlan({ server: false, baseline: staged, recorded: {}, hashes })).toEqual({
      keep: true,
      parts: ["app", "server", "engine", "tui"],
    });
    expect(versionPlan({ server: true, baseline: staged, recorded, hashes })).toEqual({
      keep: true,
      parts: ["app", "server", "engine", "tui"],
    });
  });

  it("rebuilds everything when the installed version wasn't built here, or nothing is installed", () => {
    expect(versionPlan({ server: true, baseline, recorded: {}, hashes })).toEqual({
      keep: false,
      parts: ["app", "server", "engine", "tui"],
    });
    expect(versionPlan({ server: true, baseline: undefined, recorded: {}, hashes })).toEqual({
      keep: false,
      parts: ["app", "server", "engine", "tui"],
    });
  });
});

describe("sources.json", () => {
  it("records each version's hashes, newest last, and forgets the oldest past the limit", () => {
    const recorded = rememberSources(
      { a: { server: "1", engine: "1", tui: "1" }, b: { server: "2", engine: "2", tui: "2" } },
      "c",
      { server: "3", engine: "3", tui: "3", extra: "x" },
      2,
    );

    expect(recorded).toEqual({
      b: { server: "2", engine: "2", tui: "2" },
      c: { server: "3", engine: "3", tui: "3" },
    });
    expect(Object.keys(rememberSources(recorded, "b", { server: "4" }))).toEqual(["c", "b"]);
  });

  it("reads a broken file as empty", () => {
    expect(parseSources("{")).toEqual({});
    expect(parseSources("[]")).toEqual({});
  });
});

describe("staged.json", () => {
  const builtAt = new Date("2026-12-18T19:07:02.123Z");

  const app = `/Users/me/.nyte/updates/${stagedFolder("0.4.2-nightly.20261218.190655", builtAt)}/Nyte.app`;

  it("writes the fields the app reads, the parts in their fixed order", () => {
    const manifest = stagedManifest({
      version: "0.4.2-nightly.20261218.190655",
      app,
      builtAt,
      commit: "bfde91fd51ddfe0643cb212949da3c9d1a72e190",
      dirty: true,
      parts: ["engine", "app", "server"],
    });

    expect(JSON.stringify(manifest, null, 2)).toBe(`{
  "version": "0.4.2-nightly.20261218.190655",
  "app": "/Users/me/.nyte/updates/nyte-0.4.2-nightly.20261218.190655-20261218T190702Z/Nyte.app",
  "built_at": "2026-12-18T19:07:02.123Z",
  "source": {
    "commit": "bfde91fd51ddfe0643cb212949da3c9d1a72e190",
    "dirty": true
  },
  "parts": [
    "app",
    "server",
    "engine"
  ]
}`);
    expect(parseStaged(JSON.stringify(manifest))).toEqual(manifest);
  });

  it("names a staged folder it can find again to replace", () => {
    expect(STAGED_FOLDER.test(stagedFolder("0.4.2", builtAt))).toBe(true);
    expect(STAGED_FOLDER.test("staged.json")).toBe(false);
    expect(STAGED_FOLDER.test("sources.json")).toBe(false);
  });

  it("ignores a manifest it can't trust", () => {
    expect(parseStaged("")).toBeUndefined();
    expect(parseStaged(JSON.stringify({ version: "0.4.2", app: "Nyte.app" }))).toBeUndefined();
    expect(
      parseStaged(
        JSON.stringify({
          version: "0.4.2",
          app,
          built_at: builtAt.toISOString(),
          source: { commit: "abc", dirty: false },
          parts: ["renderer"],
        }),
      ),
    ).toBeUndefined();
  });
});

describe("installMode", () => {
  it("installs straight away only when nothing would have to stop", () => {
    expect(installMode({ installed: false, appRunning: false, serverState: undefined })).toBe(
      "direct",
    );
    expect(installMode({ installed: true, appRunning: false, serverState: "stopped" })).toBe(
      "direct",
    );
    expect(installMode({ installed: true, appRunning: false, serverState: "running" })).toBe(
      "stage",
    );
    expect(installMode({ installed: true, appRunning: false, serverState: "unresponsive" })).toBe(
      "stage",
    );
    expect(installMode({ installed: true, appRunning: false, serverState: undefined })).toBe(
      "stage",
    );
    expect(installMode({ installed: true, appRunning: true, serverState: "stopped" })).toBe(
      "stage",
    );
  });
});

describe("migrations", () => {
  const available = ["0001_schema.sql", "0021_review_files.sql", "0022_deleting_chats.sql"];

  function database(setup) {
    const folder = mkdtempSync(join(tmpdir(), "nyte-install-plan-"));
    folders.push(folder);
    const file = join(folder, "nyte.db");
    const writable = new DatabaseSync(file);
    writable.exec(setup);
    writable.close();

    return file;
  }

  it("refuses a database that applied a migration the build lacks", () => {
    const file = database(`
      CREATE TABLE schema_migrations (name TEXT PRIMARY KEY, applied_at TEXT NOT NULL) STRICT;
      INSERT INTO schema_migrations VALUES
        ('0001_schema.sql', 'then'), ('0022_deleting_chats.sql', 'then'), ('0022_withdrawn_run.sql', 'then');
      PRAGMA user_version = 3;
    `);

    expect(readDatabase(file)).toEqual({
      applied: ["0001_schema.sql", "0022_deleting_chats.sql", "0022_withdrawn_run.sql"],
      userVersion: 3,
    });
    expect(migrationRefusal(readDatabase(file), available)).toBe(
      "it has applied 0022_withdrawn_run.sql, which this build's server/store/migrations doesn't have",
    );
  });

  it("opens a database behind the build, which the server migrates itself", () => {
    expect(
      migrationRefusal({ applied: ["0001_schema.sql"], userVersion: 1 }, available),
    ).toBeUndefined();
  });

  it("reads a database from before the ledger by its schema version", () => {
    const file = database("PRAGMA user_version = 21;");

    expect(readDatabase(file)).toEqual({ applied: undefined, userVersion: 21 });
    expect(migrationRefusal(readDatabase(file), available)).toBeUndefined();
    expect(migrationRefusal({ applied: undefined, userVersion: 22 }, available)).toBe(
      "its schema version 22 is newer than this build's server reads",
    );
  });

  it("has nothing to refuse without a database", () => {
    expect(readDatabase(join(tmpdir(), "nyte-install-plan-missing.db"))).toBeUndefined();
    expect(migrationRefusal(undefined, available)).toBeUndefined();
  });
});
