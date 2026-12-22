import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it } from "vitest";
import {
  installMode,
  migrationRefusal,
  parseOptions,
  readDatabase,
  sourceHashes,
  STAGED_FOLDER,
  stagedFolder,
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
      task(
        "server#build",
        {
          "store/store.go": file("server/store/store.go"),
          "../go.work": file("go.work"),
        },
        [],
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
  });
});

describe("sourceHashes", () => {
  it("ignores the release version", () => {
    expect(changed({ version: "0.4.2-nightly.20261218.190655" })).toEqual([]);
  });

  it("counts each piece's own sources and the packages they share", () => {
    expect(changed({ "server/store/store.go": "edited" })).toEqual(["server"]);
    expect(changed({ "go.work": "edited" })).toEqual(["server"]);
    expect(changed({ "agent/src/engine.ts": "edited" })).toEqual(["engine"]);
    expect(changed({ "tui/src/index.ts": "edited" })).toEqual(["tui"]);
    expect(changed({ "sdk/src/index.ts": "edited" })).toEqual(["engine", "tui"]);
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

it("names a staged folder it can find again to replace", () => {
  expect(STAGED_FOLDER.test(stagedFolder("0.4.2", new Date()))).toBe(true);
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
