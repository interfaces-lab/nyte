import { deepEqual, equal } from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const oxlintBin = fileURLToPath(
  new URL("../../../node_modules/oxlint/bin/oxlint", import.meta.url),
);
const pluginPath = fileURLToPath(new URL("./index.ts", import.meta.url));

const importsOfTheLab = `import { Stage } from "@nyte-ai/lab";
import { AppWindow } from "@nyte-ai/lab/src/kit/window.tsx";
export * from "@nyte-ai/lab/kit";
const later = await import("@nyte-ai/lab/studio");
const required = require("@nyte-ai/lab");`;

const otherImports = `import { Button } from "@nyte-ai/ui/button";
import { label } from "@nyte-ai/laboratory";
import { local } from "./lab.ts";`;

await test("only the lab imports the lab", async () => {
  const directory = await mkdtemp(join(tmpdir(), "nyte-no-lab-imports-"));

  try {
    const packages = { app: "@nyte-ai/app", lab: "@nyte-ai/lab" };

    for (const [folder, name] of Object.entries(packages)) {
      await mkdir(join(directory, folder, "src", "deep"), { recursive: true });
      await writeFile(join(directory, folder, "package.json"), JSON.stringify({ name }));
    }

    const files = {
      outside: join(directory, "app", "src", "deep", "outside.ts"),
      allowed: join(directory, "app", "src", "allowed.ts"),
      inside: join(directory, "lab", "src", "deep", "inside.ts"),
    };

    await writeFile(files.outside, importsOfTheLab);
    await writeFile(files.allowed, otherImports);
    await writeFile(files.inside, importsOfTheLab);

    const config = join(directory, "oxlintrc.json");

    await writeFile(
      config,
      JSON.stringify({
        categories: { correctness: "off" },
        jsPlugins: [pluginPath],
        rules: { "nyte-code/no-lab-imports": "error" },
      }),
    );

    const result = spawnSync(
      process.execPath,
      [oxlintBin, "--config", config, "-f", "json", ...Object.values(files)],
      { encoding: "utf8" },
    );

    equal(result.error, undefined);
    const diagnostics = JSON.parse(result.stdout).diagnostics;
    const lines = (file) =>
      diagnostics
        .filter((diagnostic) => diagnostic.filename === file)
        .map((diagnostic) => diagnostic.labels[0]?.span.line ?? 0)
        .toSorted((left, right) => left - right);

    deepEqual(lines(files.outside), [1, 2, 3, 4, 5]);
    deepEqual(lines(files.allowed), []);
    deepEqual(lines(files.inside), []);
    equal(
      diagnostics[0]?.message,
      '"@nyte-ai/lab" imports the lab, and nothing outside packages/lab may. Move what you need into the package that owns it and import it from there.',
    );
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
